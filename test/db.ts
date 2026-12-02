import crypto from "node:crypto";
import { after } from "node:test";
import { openDb, type Db } from "../server/db.ts";

// Tests run on embedded Postgres by default. Set TEST_DATABASE_URL to run the same tests
// against a real Postgres (each test database gets its own throwaway schema).
const open: Db[] = [];
after(async () => {
  for (const db of open) await db.close().catch(() => {});
});
export async function testDb() {
  const url = process.env.TEST_DATABASE_URL;
  const db = url ? await openDb({ url, schema: `t_${crypto.randomBytes(5).toString("hex")}` }) : await openDb({ dir: null });
  open.push(db);
  return db;
}
