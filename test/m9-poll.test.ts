// Poll mode (Vercel): live events are logged per crew and read back with /api/live.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { testDb } from "./db.ts";
import { openStorage } from "../server/storage.ts";
import { createApp, Hub } from "../server/app.ts";

let server: http.Server, base = "";
before(async () => {
  const app = createApp({ db: await testDb(), storage: await openStorage({ dir: null }), hub: new Hub(), demo: false, publicUrl: () => base, live: "poll", secureCookies: true });
  // Like the Vercel entry: finish background work before the request is considered done.
  server = http.createServer(async (req, res) => (await app(req, res), await app.settle()));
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
    return { status: res.status, body: await res.json(), cookies: res.headers.getSetCookie() };
  };
}

test("health says to poll, and cookies are Secure", async () => {
  const p = phone();
  assert.equal((await p("GET", "/api/health")).body.live, "poll");
  const made = await p("POST", "/api/groups", { groupName: "Poll", name: "Pia" });
  assert.ok(made.cookies.length && made.cookies.every((c) => /; Secure/.test(c)));
});

test("a friend's phone sees what happened since it last checked, and only its own crew", async () => {
  const ava = phone(), ben = phone(), other = phone();
  const code = (await ava("POST", "/api/groups", { groupName: "Pollers", name: "Ava" })).body.code;
  await ben("POST", "/api/join", { code, name: "Ben" });
  await other("POST", "/api/groups", { groupName: "Elsewhere", name: "Oz" });

  const start = (await ben("GET", "/api/live")).body;
  assert.deepEqual(start.events, [], "first check only returns where to start");

  const roll = (await ava("POST", "/api/rolls", { name: "Pier" })).body.id;
  await other("POST", "/api/rolls", { name: "Not yours" });
  const got = (await ben("GET", `/api/live?after=${start.last}`)).body;
  assert.deepEqual(got.events.map((e: any) => [e.type, e.rollId, e.by]), [["roll", roll, "Ava"]]);
  assert.ok(got.last > start.last);

  const again = (await ben("GET", `/api/live?after=${got.last}`)).body;
  assert.deepEqual(again.events, [], "nothing new");
  assert.equal(again.last, got.last);
  assert.equal((await phone()("GET", "/api/live")).status, 401, "strangers can't read it");
});
