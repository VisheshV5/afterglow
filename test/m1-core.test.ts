// M1 done-when: a script can join 3 members, shoot 10 photos, develop the roll, and open a
// drop within 50 m (and fail to open one from 500 m). Plus the seal, Here Now and haunts.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { testDb } from "./db.ts";
import { openStorage } from "../server/storage.ts";
import { createApp, Hub, RULES } from "../server/app.ts";

let server: http.Server, base = "";
const VENUE = { lat: 40.7295, lng: -73.9965 };
const north = (m: number) => VENUE.lat + m / 111320;

before(async () => {
  const db = await testDb();
  const storage = await openStorage({ dir: null });
  server = http.createServer(createApp({ db, storage, hub: new Hub(), demo: false, publicUrl: () => base }));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as any).port}`;
});
after(() => void (server?.closeAllConnections(), server?.close()));

export function client() {
  let cookie = "";
  return async (method: string, path: string, body?: unknown, type = "application/json") => {
    const res = await fetch(base + path, {
      method,
      headers: { cookie, ...(body !== undefined ? { "Content-Type": type } : {}) },
      body: (body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body)) as any,
    });
    const jar = new Map(cookie.split("; ").filter(Boolean).map((c) => c.split("=") as [string, string]));
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(";")[0].split("=");
      if (v) jar.set(k, v);
      else jar.delete(k);
    }
    cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const ct = res.headers.get("content-type") ?? "";
    return { status: res.status, body: ct.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer()) } as { status: number; body: any };
  };
}
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

test("M1: full core loop", async () => {
  const host = client(), b = client(), c = client();
  const g = await host("POST", "/api/groups", { groupName: "Test Crew", name: "Ava" });
  assert.equal(g.status, 200);
  assert.equal((await b("POST", "/api/join", { code: g.body.code, name: "Ben" })).status, 200);
  assert.equal((await c("POST", "/api/join", { code: g.body.code.toLowerCase(), name: "Cy" })).status, 200);
  const me = await c("GET", "/api/me");
  assert.equal(me.body.members.length, 3);

  // Everyone at the venue -> Here Now fires and a haunt is created.
  for (const [who, off] of [[host, 0], [b, 20], [c, 40]] as const) assert.equal((await who("POST", "/api/location", { lat: north(off), lng: VENUE.lng })).status, 200);
  const s1 = await b("GET", "/api/me");
  assert.equal(s1.body.hereNow.count, 3);
  assert.equal(s1.body.haunts.length, 1);

  // Roll: 10 shots across 3 people, sealed until developed.
  const roll = await host("POST", "/api/rolls", { name: "Friday" });
  const rid = roll.body.id;
  const shooters = [host, b, c];
  let last: any;
  for (let i = 0; i < 10; i++) last = await shooters[i % 3]("POST", `/api/rolls/${rid}/shots`, JPEG, "image/jpeg");
  assert.equal(last.body.count, 10);
  const sealed = await b("GET", `/api/rolls/${rid}`);
  assert.equal(sealed.body.count, 10);
  assert.equal(sealed.body.shots.length, 0, "no photos listed before developing");

  // Only the starter can develop early.
  assert.equal((await b("POST", `/api/rolls/${rid}/develop`)).status, 403);
  assert.equal((await host("POST", `/api/rolls/${rid}/develop`)).status, 200);
  const album = await c("GET", `/api/rolls/${rid}`);
  assert.equal(album.body.shots.length, 10);
  const photo = await c("GET", album.body.shots[0].url);
  assert.equal(photo.status, 200);
  assert.deepEqual(new Uint8Array(photo.body), JPEG);
  assert.equal((await c("POST", `/api/rolls/${rid}/shots`, JPEG, "image/jpeg")).status, 409, "no shooting into a developed roll");

  // Drops: Ben leaves one here; Cy (40 m away) opens it; at 500 m it refuses.
  const drop = await b("POST", "/api/drops", { note: "secret", place: "Venue" });
  assert.equal(drop.status, 200);
  const locked = (await host("GET", "/api/me")).body.drops[0];
  assert.equal(locked.note, null, "locked drops never carry their content");
  await host("POST", "/api/location", { lat: north(500), lng: VENUE.lng });
  const far = await host("POST", `/api/drops/${drop.body.id}/open`);
  assert.equal(far.status, 403);
  assert.match(far.body.error, /m away/);
  const near = await c("POST", `/api/drops/${drop.body.id}/open`);
  assert.equal(near.status, 200);
  assert.equal(near.body.note, "secret");
  const unlocked = (await c("GET", "/api/me")).body.drops[0];
  assert.equal(unlocked.unlocked, true);
  assert.equal(unlocked.note, "secret");

  // Host walked away -> the gathering drops to 2 -> no Here Now.
  assert.equal((await b("GET", "/api/me")).body.hereNow, null);
});

test("M1: the seal holds before developing, and outsiders see nothing", async () => {
  const a = client(), b = client(), outsider = client();
  const g = await a("POST", "/api/groups", { groupName: "Seal", name: "A" });
  await b("POST", "/api/join", { code: g.body.code, name: "B" });
  await outsider("POST", "/api/groups", { groupName: "Other", name: "O" });
  const rid = (await a("POST", "/api/rolls", { name: "Night" })).body.id;
  await b("POST", `/api/rolls/${rid}/shots`, JPEG, "image/jpeg");
  // Find the shot id the only way an attacker could: guess. The server never hands it out
  // before developing, so we develop a copy to learn the id pattern, then check both cases.
  await a("POST", `/api/rolls/${rid}/develop`);
  const shot = (await b("GET", `/api/rolls/${rid}`)).body.shots[0];
  assert.equal((await outsider("GET", shot.url)).status, 404, "other groups can't read it");
  const rid2 = (await a("POST", "/api/rolls", { name: "Night 2" })).body.id;
  await b("POST", `/api/rolls/${rid2}/shots`, JPEG, "image/jpeg");
  assert.equal((await b("GET", `/api/rolls/${rid2}`)).body.shots.length, 0);
  assert.equal((await a("GET", "/api/me")).body.rolls.find((r: any) => r.id === rid2).cover, null);
});

test("M1: per-person shot limit and bad uploads", async () => {
  const a = client();
  await a("POST", "/api/groups", { groupName: "Limit", name: "A" });
  const rid = (await a("POST", "/api/rolls", { name: "Lots" })).body.id;
  for (let i = 0; i < RULES.shotsPerPerson; i++) assert.equal((await a("POST", `/api/rolls/${rid}/shots`, JPEG, "image/jpeg")).status, 200);
  assert.equal((await a("POST", `/api/rolls/${rid}/shots`, JPEG, "image/jpeg")).status, 409);
  assert.equal((await a("POST", `/api/rolls/${rid}/shots`, JPEG, "text/html")).status, 415);
  assert.equal((await client()("GET", "/api/me")).body.me, null);
  assert.equal((await client()("GET", `/api/rolls/${rid}`)).status, 401);
});
