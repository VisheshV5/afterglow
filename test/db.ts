import crypto from "node:crypto";
import { after } from "node:test";
import { openDb, type Db } from "../server/db.ts";

// Tests run on embedded Postgres by default. Set TEST_DATABASE_URL to run the same tests
// against a real Postgres (each test database gets its own throwaway schema, dropped afterwards).
const open: { db: Db; schema?: string }[] = [];
after(async () => {
  for (const { db, schema } of open) {
    if (schema) await db.exec(`drop schema if exists "${schema}" cascade`).catch(() => {});
    await db.close().catch(() => {});
  }
});
export async function testDb() {
  const url = process.env.TEST_DATABASE_URL;
  const schema = url ? `t_${crypto.randomBytes(5).toString("hex")}` : undefined;
  const db = url ? await openDb({ url, schema }) : await openDb({ dir: null });
  open.push({ db, schema });
  return db;
}
