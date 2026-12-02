// M4 done-when: the seeded demo crew shows 6+ drops and 4+ haunts, and the venue drop unlocks
// for everyone who joined at the venue. Also: the seed is idempotent and past rolls are viewable.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { testDb } from "./db.ts";
import { openStorage } from "../server/storage.ts";
import { createApp, Hub } from "../server/app.ts";
import { seedDemo, DEMO_CODE } from "../server/seed.ts";

let server: http.Server, base = "";
before(async () => {
  const db = await testDb();
  const storage = await openStorage({ dir: null });
  assert.equal(await seedDemo(db, storage), true);
  assert.equal(await seedDemo(db, storage), false, "seeding twice is a no-op");
  server = http.createServer(createApp({ db, storage, hub: new Hub(), demo: true, publicUrl: () => base }));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as any).port}`;
});
after(() => void (server?.closeAllConnections(), server?.close()));

async function as(cookie: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method: body ? "POST" : "GET", headers: { cookie, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? await res.json() : null, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}

test("M4: seeded crew, venue drop unlocks for guests who join at the venue", async () => {
  const host = (await as("", "/api/demo/host", {})).cookie!;
  const world = (await as(host, "/api/me")).body;
  assert.ok(world.drops.length >= 6, `drops: ${world.drops.length}`);
  assert.ok(world.haunts.length >= 4, `haunts: ${world.haunts.length}`);
  assert.ok(world.rolls.filter((r: any) => r.status === "developed").length >= 2);

  const guests: string[] = [];
  for (const name of ["Gia", "Hal", "Ivy"]) guests.push((await as("", "/api/join", { code: DEMO_CODE, name, atVenue: true })).cookie!);
  for (const g of guests) {
    const w = (await as(g, "/api/me")).body;
    const venueDrop = w.drops.find((d: any) => d.place === "Club Room");
    assert.equal(venueDrop.canOpen, true);
    assert.equal(venueDrop.note, null);
    const opened = await as(g, `/api/drops/${venueDrop.id}/open`, {});
    assert.equal(opened.status, 200);
    assert.match(opened.body.note, /first drop/);
    const far = w.drops.find((d: any) => d.place === "Sam's Basement");
    assert.equal((await as(g, `/api/drops/${far.id}/open`, {})).status, 403);
  }
  const after = (await as(guests[0], "/api/me")).body;
  assert.ok(after.hereNow.count >= 3, "guests at the venue form a gathering");
  assert.equal(after.hereNow.place, "Club Room");

  // Past rolls render: their prints are served.
  const past = after.rolls.find((r: any) => r.status === "developed");
  const album = (await as(guests[0], `/api/rolls/${past.id}`)).body;
  assert.ok(album.shots.length >= 10);
  const img = await fetch(base + album.shots[0].url, { headers: { cookie: guests[0] } });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/svg+xml");
});

test("M5: demo login only works in demo mode", async () => {
  const db = await testDb();
  const s = http.createServer(createApp({ db, storage: await openStorage({ dir: null }), hub: new Hub(), demo: false, publicUrl: () => "" }));
  await new Promise<void>((r) => s.listen(0, r));
  const res = await fetch(`http://localhost:${(s.address() as any).port}/api/demo/host`, { method: "POST" });
  assert.equal(res.status, 404);
  s.close();
});
