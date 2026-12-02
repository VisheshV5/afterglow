// Accounts: one person, several crews, several phones, clean leaving, old cookies still work.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { testDb } from "./db.ts";
import { ADOPT_ORPHANS, type Db } from "../server/db.ts";
import { openStorage } from "../server/storage.ts";
import { createApp, Hub } from "../server/app.ts";

let server: http.Server, base = "", db: Db;
before(async () => {
  db = await testDb();
  server = http.createServer(createApp({ db, storage: await openStorage({ dir: null }), hub: new Hub(), demo: false, publicUrl: () => base }));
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

test("one person in two crews, switching between them", async () => {
  const ava = phone(), ben = phone();
  const a = (await ava("POST", "/api/groups", { groupName: "Soccer", name: "Ava" })).body.code;
  const b = (await ben("POST", "/api/groups", { groupName: "Band", name: "Ben" })).body.code;
  // Ava joins Ben's crew without retyping her name.
  assert.equal((await ava("POST", "/api/join", { code: b })).status, 200);
  let me = (await ava("GET", "/api/me")).body;
  assert.equal(me.group.name, "Band");
  assert.equal(me.account.crews.length, 2);
  assert.equal(me.me.name, "Ava");
  // Joining a crew you're already in just switches to it.
  assert.equal((await ava("POST", "/api/join", { code: a })).body.already, true);
  assert.equal((await ava("GET", "/api/me")).body.group.name, "Soccer");
  const band = me.account.crews.find((c: any) => c.name === "Band");
  await ava("POST", "/api/switch", { groupId: band.id });
  assert.equal((await ava("GET", "/api/me")).body.group.name, "Band");
  assert.equal((await ben("POST", "/api/switch", { groupId: me.account.crews[0].id })).status, 404, "can't switch into a crew you're not in");
  // Renaming updates every crew.
  await ava("POST", "/api/me/name", { name: "Ava K" });
  me = (await ben("GET", "/api/me")).body;
  assert.ok(me.members.some((m: any) => m.name === "Ava K"));
});

test("sign in on another phone with a one-time code", async () => {
  const first = phone(), second = phone(), thief = phone();
  await first("POST", "/api/groups", { groupName: "Crew", name: "Cy" });
  const code = (await first("POST", "/api/login-code", {})).body;
  assert.match(code.url, new RegExp(`/#/signin/${code.code}$`));
  assert.equal((await second("POST", "/api/login", { code: code.code.toLowerCase() })).status, 200);
  const me = (await second("GET", "/api/me")).body;
  assert.equal(me.me.name, "Cy");
  assert.equal(me.group.name, "Crew");
  assert.equal((await thief("POST", "/api/login", { code: code.code })).status, 400, "codes work once");
  // Logging out on one phone keeps the other signed in.
  await second("POST", "/api/logout", {});
  assert.equal((await second("GET", "/api/me")).body.me, null);
  assert.equal((await first("GET", "/api/me")).body.me.name, "Cy");
});

test("guessing codes gets rate limited", async () => {
  const p = phone();
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await p("POST", "/api/login", { code: "WRONG" + i })).status;
  assert.equal(last, 429);
});

test("leaving your last crew deletes the account", async () => {
  const p = phone(), q = phone();
  const code = (await p("POST", "/api/groups", { groupName: "One", name: "Dee" })).body.code;
  await q("POST", "/api/groups", { groupName: "Two", name: "Eve" });
  const two = (await q("GET", "/api/me")).body.group.code;
  await p("POST", "/api/join", { code: two });
  assert.equal((await p("DELETE", "/api/me")).body.crewsLeft, 1);
  assert.equal((await p("GET", "/api/me")).body.group.code, code, "falls back to the other crew");
  assert.equal((await p("DELETE", "/api/me")).body.crewsLeft, 0);
  const after = (await p("GET", "/api/me")).body;
  assert.equal(after.me, null);
  assert.equal(after.account, null);
  assert.equal((await db.q("select 1 from ag_groups where code = $1", [code])).length, 0, "the last one out closes the crew");
  assert.equal((await db.q("select 1 from ag_groups where code = $1", [two])).length, 1, "a crew with people left stays");
});

test("cookies from before accounts existed still work", async () => {
  await db.q("insert into ag_groups (id, name, code) values ('g-old', 'Old crew', 'OLDOLD')");
  await db.q("insert into ag_members (id, group_id, name, color, token) values ('m-old', 'g-old', 'Old Timer', '#2DA44E', 'legacy-token')");
  await db.exec(ADOPT_ORPHANS);
  const res = await fetch(base + "/api/me", { headers: { cookie: "ag=legacy-token" } });
  const me = await res.json();
  assert.equal(me.me.name, "Old Timer");
  assert.equal(me.account.crews[0].name, "Old crew");
});
