// Long trips: a roll can stay open for up to 30 days, and longer rolls give everyone more shots.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { testDb } from "./db.ts";
import { openStorage } from "../server/storage.ts";
import { createApp, Hub, shotsFor } from "../server/app.ts";

let server: http.Server, base = "";
before(async () => {
  server = http.createServer(createApp({ db: await testDb(), storage: await openStorage({ dir: null }), hub: new Hub(), demo: false, publicUrl: () => base }));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as any).port}`;
});
after(() => void (server?.closeAllConnections(), server?.close()));

function phone() {
  const jar = new Map<string, string>();
  return async (method: string, path: string, body?: unknown, type = "application/json") => {
    const res = await fetch(base + path, {
      method,
      headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(body !== undefined ? { "Content-Type": type } : {}) },
      body: body === undefined ? undefined : body instanceof Uint8Array ? (body as any) : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(";")[0].split("=");
      v ? jar.set(k, v) : jar.delete(k);
    }
    return { status: res.status, body: await res.json() };
  };
}
const days = (n: number) => new Date(Date.now() + n * 86400000).toISOString();

test("shots per person grow with the length of the roll", () => {
  const now = new Date();
  const at = (d: number) => new Date(now.getTime() + d * 86400000);
  assert.equal(shotsFor(at(0.2), now), 27, "a night out");
  assert.equal(shotsFor(at(1), now), 27, "until tomorrow morning");
  assert.equal(shotsFor(at(3), now), 54, "a long weekend");
  assert.equal(shotsFor(at(7), now), 81, "a week");
  assert.equal(shotsFor(at(14), now), 108, "two weeks");
  assert.equal(shotsFor(at(30), now), 108, "capped");
});

test("a week-long trip roll: picked time is kept, everyone gets 81 shots", async () => {
  const p = phone();
  await p("POST", "/api/groups", { groupName: "Trip", name: "Tia" });
  const at = days(7);
  assert.equal((await p("POST", "/api/rolls", { name: "Lisbon", developAt: at })).status, 200);
  const roll = (await p("GET", "/api/me")).body.rolls[0];
  assert.equal(new Date(roll.developsAt).toISOString(), at);
  assert.equal(roll.perPerson, 81);
  assert.equal(roll.left, 81);
  const shot = await p("POST", `/api/rolls/${roll.id}/shots`, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), "image/jpeg");
  assert.equal(shot.body.left, 80);
});

test("develop times have to be in the future and within 30 days", async () => {
  const p = phone();
  await p("POST", "/api/groups", { groupName: "Bad times", name: "Bo" });
  assert.equal((await p("POST", "/api/rolls", { name: "Past", developAt: days(-1) })).status, 400);
  assert.equal((await p("POST", "/api/rolls", { name: "Forever", developAt: days(45) })).status, 400);
  assert.equal((await p("POST", "/api/rolls", { name: "Nonsense", developAt: "soon" })).status, 400);
  assert.equal((await p("POST", "/api/rolls", { name: "Old phones", developInHours: 3 })).status, 200, "hours still work");
  assert.equal((await p("GET", "/api/me")).body.rolls[0].perPerson, 27);
});

test("a roll knows the haunt it was started at, so the map and Haunts tab can show it there", async () => {
  const p = phone();
  await p("POST", "/api/groups", { groupName: "Mappers", name: "Max" });
  await p("POST", "/api/location", { lat: 40.7128, lng: -74.006 });
  await p("POST", "/api/rolls", { name: "Rooftop" });
  const w = (await p("GET", "/api/me")).body;
  assert.equal(w.haunts.length, 1);
  assert.equal(w.rolls[0].hauntId, w.haunts[0].id);
  assert.equal(w.haunts[0].rolls, 1);
});
