// Vercel entry: the same app as server/main.ts, run as a serverless function.
// Differences from the always-on server: Supabase is required (no local disk), live updates
// are polled instead of streamed, and background work finishes before the function returns.
import type http from "node:http";
import { openDb } from "./db.ts";
import { openStorage } from "./storage.ts";
import { createApp, Hub } from "./app.ts";
import { createPush, loadVapid } from "./push.ts";

const env = process.env;
const publicUrl = () =>
  (env.PUBLIC_URL || (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : env.VERCEL_URL ? `https://${env.VERCEL_URL}` : "")).replace(/\/$/, "");

const missing = ["SUPABASE_DB_URL", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_JWK"].filter((k) => !env[k]);

async function start() {
  const db = await openDb({ url: env.SUPABASE_DB_URL, pool: 3 });
  const storage = await openStorage({
    supabaseUrl: env.SUPABASE_URL!.trim().replace(/\/(rest|storage)\/v1\/?$/, "").replace(/\/+$/, ""),
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
    bucket: env.SUPABASE_BUCKET,
  });
  const push = createPush(db, loadVapid(null), env.VAPID_SUBJECT || "mailto:afterglow@example.com");
  return createApp({ db, storage, hub: new Hub(), demo: false, publicUrl, push, live: "poll", secureCookies: true });
}

let app: ReturnType<typeof start> | null = null;

export default async function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  if (missing.length) {
    res.writeHead(500, { "Content-Type": "application/json" });
    return void res.end(JSON.stringify({ error: `Afterglow isn't set up yet. Missing environment variables: ${missing.join(", ")}` }));
  }
  app ??= start().catch((e) => {
    app = null;
    throw e;
  });
  const handle = await app;
  await handle(req, res);
  await handle.settle();
}
