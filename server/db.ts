import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// One SQL dialect (Postgres) everywhere:
// - SUPABASE_DB_URL / DATABASE_URL set  -> Supabase Postgres (or any Postgres)
// - not set                              -> embedded Postgres (PGlite) on local disk
export interface Db {
  kind: "supabase" | "postgres" | "local" | "memory";
  q<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

const SCHEMA = path.join(path.dirname(fileURLToPath(import.meta.url)), "schema.sql");

export async function openDb(opts: { url?: string; dir?: string | null }): Promise<Db> {
  let db: Db;
  if (opts.url) {
    const { default: postgres } = await import("postgres");
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(opts.url);
    // prepare:false keeps it compatible with Supabase's connection pooler.
    const sql = postgres(opts.url, { max: 5, prepare: false, ssl: local ? false : "require", onnotice: () => {} });
    db = {
      kind: opts.url.includes("supabase") ? "supabase" : "postgres",
      q: (text, params = []) => sql.unsafe(text, params as any[]) as any,
      exec: async (text) => void (await sql.unsafe(text)),
      close: () => sql.end(),
    };
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    if (opts.dir) fs.mkdirSync(opts.dir, { recursive: true });
    const pg = opts.dir ? new PGlite(opts.dir) : new PGlite();
    db = {
      kind: opts.dir ? "local" : "memory",
      q: async (text, params = []) => (await pg.query(text, params as any[])).rows as any,
      exec: async (text) => void (await pg.exec(text)),
      close: () => pg.close(),
    };
  }
  await db.exec(fs.readFileSync(SCHEMA, "utf8"));
  return db;
}
