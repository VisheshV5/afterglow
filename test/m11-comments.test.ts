// Comments on developed photos: crew-only, only after developing, delete your own.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { testDb } from "./db.ts";
import { openStorage } from "../server/storage.ts";
import { createApp, Hub } from "../server/app.ts";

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
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

test("friends comment on a developed photo; strangers and sealed rolls can't", async () => {
  const ava = phone(), ben = phone(), oz = phone();
  const code = (await ava("POST", "/api/groups", { groupName: "Pier", name: "Ava" })).body.code;
  await ben("POST", "/api/join", { code, name: "Ben" });
  await oz("POST", "/api/groups", { groupName: "Elsewhere", name: "Oz" });

  const rid = (await ava("POST", "/api/rolls", { name: "Boardwalk" })).body.id;
  await ava("POST", `/api/rolls/${rid}/shots`, JPEG, "image/jpeg");
  await ava("POST", `/api/rolls/${rid}/develop`);
  const sid = (await ava("GET", `/api/rolls/${rid}`)).body.shots[0].id;
  assert.equal((await ben("POST", `/api/shots/${sid}/comments`, { body: "   " })).status, 400);
  assert.equal((await ben("POST", `/api/shots/${sid}/comments`, { body: "x".repeat(281) })).status, 400);
  assert.equal((await oz("POST", `/api/shots/${sid}/comments`, { body: "hi" })).status, 404, "other crew");
  const c1 = await ben("POST", `/api/shots/${sid}/comments`, { body: "  look at  your face " });
  assert.equal(c1.status, 200);
  await ava("POST", `/api/shots/${sid}/comments`, { body: "rude" });

  const shot = (await ben("GET", `/api/rolls/${rid}`)).body.shots[0];
  assert.deepEqual(shot.comments.map((c: any) => [c.by, c.body, c.mine]), [["Ben", "look at your face", true], ["Ava", "rude", false]]);

  const avaComment = shot.comments[1].id;
  assert.equal((await ben("DELETE", `/api/comments/${avaComment}`)).status, 403, "not yours");
  assert.equal((await ben("DELETE", `/api/comments/${c1.body.id}`)).status, 200);
  assert.equal((await ben("GET", `/api/rolls/${rid}`)).body.shots[0].comments.length, 1);
});

test("reactions: one per person, change or take it back, and drops need opening first", async () => {
  const ava = phone(), ben = phone();
  const code = (await ava("POST", "/api/groups", { groupName: "Reacts", name: "Ava" })).body.code;
  await ben("POST", "/api/join", { code, name: "Ben" });
  const rid = (await ava("POST", "/api/rolls", { name: "Dock" })).body.id;
  await ava("POST", `/api/rolls/${rid}/shots`, JPEG, "image/jpeg");
  await ava("POST", `/api/rolls/${rid}/develop`);
  const sid = (await ava("GET", `/api/rolls/${rid}`)).body.shots[0].id;

  assert.equal((await ben("POST", "/api/reactions", { kind: "shot", id: sid, emoji: "🍕" })).status, 400);
  assert.deepEqual((await ben("POST", "/api/reactions", { kind: "shot", id: sid, emoji: "❤️" })).body, { counts: { "❤️": 1 }, mine: "❤️" });
  await ava("POST", "/api/reactions", { kind: "shot", id: sid, emoji: "❤️" });
  assert.deepEqual((await ben("POST", "/api/reactions", { kind: "shot", id: sid, emoji: "😂" })).body, { counts: { "❤️": 1, "😂": 1 }, mine: "😂" }, "changed");
  assert.deepEqual((await ben("POST", "/api/reactions", { kind: "shot", id: sid, emoji: "😂" })).body, { counts: { "❤️": 1 }, mine: null }, "same one again takes it back");
  assert.deepEqual((await ava("GET", `/api/rolls/${rid}`)).body.shots[0].reactions, { counts: { "❤️": 1 }, mine: "❤️" });

  await ava("POST", "/api/location", { lat: 40.7, lng: -74 });
  const did = (await ava("POST", "/api/drops", { note: "under the bench", place: "Pier 4", lat: 40.7, lng: -74 })).body.id;
  assert.equal((await ben("POST", "/api/reactions", { kind: "drop", id: did, emoji: "🔥" })).status, 403, "still sealed for Ben");
  assert.equal((await ava("POST", "/api/reactions", { kind: "drop", id: did, emoji: "🔥" })).status, 200, "the author can");
  const drop = (await ava("GET", "/api/me")).body.drops.find((d: any) => d.id === did);
  assert.deepEqual(drop.reactions, { counts: { "🔥": 1 }, mine: "🔥" });
});
