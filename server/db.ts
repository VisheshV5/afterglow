import crypto from "node:crypto";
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

// Memberships created before accounts existed each become their own user, and their old
// cookie keeps working as a session. Idempotent; runs on every start (and after seeding).
export const ADOPT_ORPHANS = `
insert into ag_users (id, name, created_at) select 'u_' || id, name, created_at from ag_members where user_id is null on conflict do nothing;
insert into ag_sessions (token, user_id) select token, 'u_' || id from ag_members where user_id is null on conflict do nothing;
update ag_members set user_id = 'u_' || id where user_id is null;`;

const SCHEMA = path.join(path.dirname(fileURLToPath(import.meta.url)), "schema.sql");

export async function openDb(opts: { url?: string; dir?: string | null; schema?: string; pool?: number }): Promise<Db> {
  let db: Db;
  if (opts.url) {
    const { default: postgres } = await import("postgres");
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(opts.url);
    // prepare:false keeps it compatible with Supabase's connection pooler.
    // An optional schema keeps test runs apart on one shared Postgres.
    if (opts.schema) {
      const admin = postgres(opts.url, { max: 1, ssl: local ? false : "require", onnotice: () => {} });
      await admin.unsafe(`create schema if not exists "${opts.schema.replace(/\W/g, "")}"`);
      await admin.end();
    }
    const sql = postgres(opts.url, {
      max: opts.pool ?? 5, prepare: false, ssl: local ? false : "require", onnotice: () => {},
      ...(opts.schema ? { connection: { search_path: opts.schema.replace(/\W/g, "") } } : {}),
    });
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
  await migrate(db);
  return db;
}

// Bring the tables up to date. On Vercel many copies of the server can cold-start at once,
// and running the schema in all of them at the same time deadlocks Postgres. So: skip it
// when this exact schema has already been applied, and otherwise let one copy at a time
// apply it (a transaction-scoped advisory lock, which also works through Supabase's pooler).
async function migrate(db: Db) {
  const text = fs.readFileSync(SCHEMA, "utf8") + "\n" + ADOPT_ORPHANS;
  const version = crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
  const applied = async () => {
    try {
      return (await db.q<{ v: string }>("select v from ag_meta where k = 'schema'"))[0]?.v === version;
    } catch {
      return false; // first run: no ag_meta yet
    }
  };
  if (await applied()) return;
  try {
    await apply();
  } catch (e: any) {
    // Never hang the whole app on setup: report what's in the way, then keep serving.
    console.error("Database setup didn't finish:", e?.message ?? e);
    try {
      const blockers = await db.q(
        `select pid, state, now() - xact_start as age, left(query, 160) as query from pg_stat_activity
          where datname = current_database() and pid <> pg_backend_pid() and (state <> 'idle' or xact_start is not null)
          order by xact_start nulls last limit 10`,
      );
      console.error("Database sessions:", JSON.stringify(blockers));
    } catch {}
  }
  async function apply() {
  await db.exec(`begin;
set local lock_timeout = '10s';
select pg_advisory_xact_lock(727274001);
${text};
create table if not exists ag_meta (k text primary key, v text not null);
alter table ag_meta enable row level security;
insert into ag_meta (k, v) values ('schema', '${version}') on conflict (k) do update set v = excluded.v;
commit;`);
  }
}
