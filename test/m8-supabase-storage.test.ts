// Supabase Storage: the exact REST calls Afterglow makes, checked against a stand-in server
// that behaves like Supabase's (service key required, private bucket, upsert, prefix delete).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { testDb } from "./db.ts";
import { openStorage } from "../server/storage.ts";
import { createApp, Hub } from "../server/app.ts";

const KEY = "service-role-test-key";
const buckets = new Map<string, { public: boolean }>();
const objects = new Map<string, { data: Buffer; type: string }>();
const calls: string[] = [];
let fake: http.Server, fakeUrl = "";

before(async () => {
  fake = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    calls.push(`${req.method} ${req.url}`);
    const send = (status: number, json: unknown) => (res.writeHead(status, { "Content-Type": "application/json" }), res.end(JSON.stringify(json)));
    if (req.headers.authorization !== `Bearer ${KEY}` || req.headers.apikey !== KEY) return send(401, { message: "Invalid JWT" });
    const url = new URL(req.url!, "http://x");
    if (req.method === "POST" && url.pathname === "/storage/v1/bucket") {
      const b = JSON.parse(body.toString());
      if (buckets.has(b.id)) return send(409, { message: "The resource already exists" });
      buckets.set(b.id, { public: b.public });
      return send(200, { name: b.id });
    }
    const m = /^\/storage\/v1\/object\/([^/]+)(?:\/(.+))?$/.exec(url.pathname);
    if (!m || !buckets.has(m[1])) return send(404, { message: "Bucket not found" });
    const key = m[2] ? decodeURIComponent(m[2]) : "";
    if (req.method === "POST" && key) {
      if (objects.has(key) && req.headers["x-upsert"] !== "true") return send(409, { message: "exists" });
      objects.set(key, { data: body, type: String(req.headers["content-type"]) });
      return send(200, { Key: `${m[1]}/${key}` });
    }
    if (req.method === "GET" && key) {
      const o = objects.get(key);
      if (!o) return send(404, { message: "Object not found" });
      res.writeHead(200, { "Content-Type": o.type });
      return res.end(o.data);
    }
    if (req.method === "DELETE" && !key) {
      const { prefixes } = JSON.parse(body.toString());
      for (const p of prefixes) objects.delete(p);
      return send(200, []);
    }
    send(400, { message: "unexpected call" });
  });
  await new Promise<void>((r) => fake.listen(0, r));
  fakeUrl = `http://localhost:${(fake.address() as any).port}`;
});
after(() => (fake.closeAllConnections(), fake.close()));

test("creates a private bucket once, and a wrong key is refused", async () => {
  await openStorage({ supabaseUrl: fakeUrl, serviceKey: KEY, bucket: "afterglow" });
  await openStorage({ supabaseUrl: fakeUrl + "/", serviceKey: KEY, bucket: "afterglow" });
  assert.deepEqual(buckets.get("afterglow"), { public: false });
  const bad = await openStorage({ supabaseUrl: fakeUrl, serviceKey: "anon-key", bucket: "afterglow" });
  await assert.rejects(bad.put("x.jpg", Buffer.from("x"), "image/jpeg"), /storage upload failed \(401\)/);
});

test("photos go to Supabase Storage, stay sealed, and are deleted when you leave", async () => {
  const storage = await openStorage({ supabaseUrl: fakeUrl, serviceKey: KEY, bucket: "afterglow" });
  assert.equal(storage.kind, "supabase");
  let base = "";
  const server = http.createServer(createApp({ db: await testDb(), storage, hub: new Hub(), demo: false, publicUrl: () => base }));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as any).port}`;
  const jar: string[] = [];
  const call = async (method: string, path: string, body?: unknown, raw?: { data: Uint8Array; type: string }) => {
    const res = await fetch(base + path, {
      method,
      headers: { cookie: jar.join("; "), ...(raw ? { "Content-Type": raw.type } : body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: raw ? (raw.data as any) : body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) jar.push(c.split(";")[0]);
    return res;
  };
  await call("POST", "/api/groups", { groupName: "Cloud", name: "Sky" });
  const roll = (await (await call("POST", "/api/rolls", { name: "Up there" })).json()).id;
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  assert.equal((await call("POST", `/api/rolls/${roll}/shots`, undefined, { data: png, type: "image/png" })).status, 200);
  const keys = [...objects.keys()].filter((k) => k.startsWith("shots/"));
  assert.equal(keys.length, 1);
  assert.deepEqual([...objects.get(keys[0])!.data], [...png]);

  const shot = async () => {
    const r = await (await call("GET", `/api/rolls/${roll}`)).json();
    return r.shots[0];
  };
  assert.equal(await shot(), undefined, "sealed: not even listed before developing");
  await call("POST", `/api/rolls/${roll}/develop`, {});
  const s = await shot();
  const img = await call("GET", s.url);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.deepEqual([...new Uint8Array(await img.arrayBuffer())], [...png]);

  await call("DELETE", "/api/me");
  assert.equal([...objects.keys()].filter((k) => k.startsWith("shots/")).length, 0, "leaving deletes your photos from the bucket");
  server.closeAllConnections();
  server.close();
});

test("when whoever started a roll leaves, nobody's photos from it are left in the bucket", async (t) => {
  const storage = await openStorage({ supabaseUrl: fakeUrl, serviceKey: KEY, bucket: "afterglow" });
  let base = "";
  const server = http.createServer(createApp({ db: await testDb(), storage, hub: new Hub(), demo: false, publicUrl: () => base }));
  t.after(() => (server.closeAllConnections(), server.close()));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as any).port}`;
  const phone = () => {
    const jar = new Map<string, string>();
    return async (method: string, path: string, body?: unknown, raw?: Uint8Array) => {
      const res = await fetch(base + path, {
        method,
        headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(raw ? { "Content-Type": "image/png" } : body !== undefined ? { "Content-Type": "application/json" } : {}) },
        body: raw ? (raw as any) : body !== undefined ? JSON.stringify(body) : undefined,
      });
      for (const c of res.headers.getSetCookie()) {
        const [k, v] = c.split(";")[0].split("=");
        v ? jar.set(k, v) : jar.delete(k);
      }
      return res;
    };
  };
  const host = phone(), friend = phone();
  const before = [...objects.keys()].filter((k) => k.startsWith("shots/")).length;
  const code = (await (await host("POST", "/api/groups", { groupName: "Roof", name: "Hana" })).json()).code;
  await friend("POST", "/api/join", { code, name: "Finn" });
  const roll = (await (await host("POST", "/api/rolls", { name: "Night" })).json()).id;
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 9]);
  assert.equal((await host("POST", `/api/rolls/${roll}/shots`, undefined, png)).status, 200);
  assert.equal((await friend("POST", `/api/rolls/${roll}/shots`, undefined, png)).status, 200);
  assert.equal([...objects.keys()].filter((k) => k.startsWith("shots/")).length, before + 2);
  await host("DELETE", "/api/me");
  assert.equal([...objects.keys()].filter((k) => k.startsWith("shots/")).length, before, "the friend's shot on the host's roll is gone from storage too");
});
