// Notifications: real Web Push encryption, sent to the right people, dead phones cleaned up.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { testDb } from "./db.ts";
import { type Db } from "../server/db.ts";
import { openStorage } from "../server/storage.ts";
import { createApp, Hub } from "../server/app.ts";
import { createPush, loadVapid, encrypt } from "../server/push.ts";

// A fake phone: its own P-256 key pair and auth secret, and the decryption a browser does.
function fakeBrowser(endpoint: string) {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    sub: { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } },
    decrypt(body: Buffer) {
      const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
      const shared = ecdh.computeSecret(asPublic);
      const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, auth, Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic]), 32));
      const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
      const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
      const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
      d.setAuthTag(ct.subarray(ct.length - 16));
      const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
      return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString("utf8"));
    },
  };
}

let server: http.Server, base = "", db: Db;
const inbox: { endpoint: string; headers: any; body: Buffer }[] = [];
const gone = new Set<string>();
const vapid = loadVapid(null);
before(async () => {
  db = await testDb();
  const send = (async (url: string, init: any) => {
    inbox.push({ endpoint: url, headers: init.headers, body: Buffer.from(init.body) });
    return new Response(null, { status: gone.has(url) ? 410 : 201 });
  }) as any;
  const push = createPush(db, vapid, "mailto:test@example.com", send);
  server = http.createServer(createApp({ db, storage: await openStorage({ dir: null }), hub: new Hub(), demo: false, publicUrl: () => base, push }));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as any).port}`;
});
after(() => void (server?.closeAllConnections(), server?.close()));

function phone() {
  const jar = new Map<string, string>();
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(";")[0].split("=");
      v ? jar.set(k, v) : jar.delete(k);
    }
    return { status: res.status, body: await res.json() };
  };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Pushes go out in the background; wait for them instead of guessing a delay (a remote database is slower).
const until = async (done: () => boolean | Promise<boolean>, ms = 5000) => {
  for (const end = Date.now() + ms; !(await done()) && Date.now() < end; ) await sleep(50);
};

test("encryption round-trips the way a browser decrypts it", () => {
  const b = fakeBrowser("https://push.example/x");
  const msg = { title: "hi", body: "there" };
  assert.deepEqual(b.decrypt(encrypt(Buffer.from(JSON.stringify(msg)), b.sub.keys.p256dh, b.sub.keys.auth)), msg);
});

test("crew gets told when a roll starts and develops, but not the person who started it", async () => {
  const host = phone(), friend = phone();
  const code = (await host("POST", "/api/groups", { groupName: "Pushers", name: "Hana" })).body.code;
  await friend("POST", "/api/join", { code, name: "Finn" });
  assert.ok((await host("GET", "/api/push/key")).body.key);
  const hb = fakeBrowser("https://push.example/hana"), fb = fakeBrowser("https://push.example/finn");
  assert.equal((await host("POST", "/api/push/subscribe", hb.sub)).status, 200);
  assert.equal((await friend("POST", "/api/push/subscribe", fb.sub)).status, 200);
  assert.equal((await friend("POST", "/api/push/subscribe", { endpoint: "http://evil/", keys: {} })).status, 400);

  inbox.length = 0;
  const roll = (await host("POST", "/api/rolls", { name: "Beach day" })).body.id;
  await until(() => inbox.length >= 1);
  assert.deepEqual(inbox.map((m) => m.endpoint), ["https://push.example/finn"]);
  const got = fb.decrypt(inbox[0].body);
  assert.match(got.title, /Hana started a roll/);
  assert.match(inbox[0].headers.Authorization, /^vapid t=.+, k=/);

  inbox.length = 0;
  await host("POST", `/api/rolls/${roll}/develop`, {});
  await until(() => inbox.length >= 2);
  assert.deepEqual(inbox.map((m) => m.endpoint).sort(), ["https://push.example/finn", "https://push.example/hana"]);
  assert.match(hb.decrypt(inbox.find((m) => m.endpoint.endsWith("hana"))!.body).title, /Beach day developed/);
});

test("phones that unsubscribed or vanished stop getting pushes", async () => {
  const a = phone(), b = phone();
  const code = (await a("POST", "/api/groups", { groupName: "Gone", name: "Ari" })).body.code;
  await b("POST", "/api/join", { code, name: "Bo" });
  const bb = fakeBrowser("https://push.example/bo");
  await b("POST", "/api/push/subscribe", bb.sub);
  gone.add(bb.sub.endpoint);
  await a("POST", "/api/rolls", { name: "One" });
  await until(async () => !(await db.q("select 1 from ag_push_subs where endpoint = $1", [bb.sub.endpoint])).length);
  assert.equal((await db.q("select * from ag_push_subs where endpoint = $1", [bb.sub.endpoint])).length, 0, "410 removes the subscription");
  inbox.length = 0;
  await a("POST", "/api/rolls", { name: "Two" });
  await sleep(1500);
  assert.equal(inbox.length, 0);
});
