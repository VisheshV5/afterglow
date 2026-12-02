import http from "node:http";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "./db.ts";
import { openStorage } from "./storage.ts";
import { createApp, Hub } from "./app.ts";
import { seedDemo } from "./seed.ts";
import { createPush, loadVapid } from "./push.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const PORT = Number(process.env.PORT ?? 4000);
const DATA = path.join(ROOT, "data");
const demo = process.env.AG_DEMO === "1";

function lanUrl() {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) return `http://${a.address}:${PORT}`;
  }
  return `http://localhost:${PORT}`;
}

const db = await openDb({ url: process.env.SUPABASE_DB_URL || process.env.DATABASE_URL, dir: path.join(DATA, demo ? "pg-demo" : "pg") });
const storage = await openStorage({
  supabaseUrl: process.env.SUPABASE_URL?.trim().replace(/\/(rest|storage)\/v1\/?$/, "").replace(/\/+$/, ""),
  serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  bucket: process.env.SUPABASE_BUCKET,
  dir: path.join(DATA, demo ? "files-demo" : "files"),
});

if (demo) await seedDemo(db, storage, { venue: process.env.AG_VENUE });

const push = createPush(db, loadVapid(DATA), process.env.VAPID_SUBJECT || "mailto:afterglow@example.com");
const handle = createApp({ db, storage, hub: new Hub(), demo, publicUrl: lanUrl, webDir: path.join(ROOT, "web", "dist"), push });
http.createServer(handle).listen(PORT, "0.0.0.0", () => {
  console.log(`Afterglow running`);
  console.log(`  on this computer: http://localhost:${PORT}`);
  console.log(`  on phones (same Wi-Fi): ${lanUrl()}`);
  console.log(`  database: ${db.kind}${db.kind === "local" ? " (set SUPABASE_DB_URL to use Supabase)" : ""}`);
  console.log(`  photo storage: ${storage.kind}${storage.kind === "local" ? " (set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY to use Supabase)" : ""}`);
  if (demo) console.log(`  demo mode: open http://localhost:${PORT}/#/demo on the laptop`);
});
