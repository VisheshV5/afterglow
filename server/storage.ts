import fs from "node:fs";
import path from "node:path";

// Photo storage:
// - SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY set -> a private Supabase Storage bucket
// - not set                                      -> local disk
export interface Storage {
  kind: "supabase" | "local" | "memory";
  put(key: string, data: Buffer, type: string): Promise<void>;
  get(key: string): Promise<{ data: Buffer; type: string } | null>;
  del(key: string): Promise<void>;
}

export async function openStorage(opts: { supabaseUrl?: string; serviceKey?: string; bucket?: string; dir?: string | null }): Promise<Storage> {
  if (opts.supabaseUrl && opts.serviceKey) return supabaseStorage(opts.supabaseUrl.replace(/\/$/, ""), opts.serviceKey, opts.bucket ?? "afterglow");
  if (!opts.dir) return memoryStorage();
  const root = opts.dir;
  fs.mkdirSync(root, { recursive: true });
  const file = (key: string) => {
    const p = path.resolve(root, key);
    if (!p.startsWith(path.resolve(root) + path.sep)) throw new Error("bad key");
    return p;
  };
  return {
    kind: "local",
    async put(key, data, type) {
      fs.mkdirSync(path.dirname(file(key)), { recursive: true });
      fs.writeFileSync(file(key), data);
      fs.writeFileSync(file(key) + ".type", type);
    },
    async get(key) {
      if (!fs.existsSync(file(key))) return null;
      return { data: fs.readFileSync(file(key)), type: fs.readFileSync(file(key) + ".type", "utf8") };
    },
    async del(key) {
      fs.rmSync(file(key), { force: true });
      fs.rmSync(file(key) + ".type", { force: true });
    },
  };
}

function memoryStorage(): Storage {
  const m = new Map<string, { data: Buffer; type: string }>();
  return { kind: "memory", put: async (k, data, type) => void m.set(k, { data, type }), get: async (k) => m.get(k) ?? null, del: async (k) => void m.delete(k) };
}

async function supabaseStorage(url: string, key: string, bucket: string): Promise<Storage> {
  const headers = { Authorization: `Bearer ${key}`, apikey: key };
  // Create the private bucket on first run; "already exists" is fine.
  await fetch(`${url}/storage/v1/bucket`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ id: bucket, name: bucket, public: false }) }).catch(() => {});
  const obj = (k: string) => `${url}/storage/v1/object/${bucket}/${k.split("/").map(encodeURIComponent).join("/")}`;
  return {
    kind: "supabase",
    async put(k, data, type) {
      const r = await fetch(obj(k), { method: "POST", headers: { ...headers, "Content-Type": type, "x-upsert": "true" }, body: new Uint8Array(data) });
      if (!r.ok) throw new Error(`storage upload failed (${r.status}): ${await r.text()}`);
    },
    async get(k) {
      const r = await fetch(obj(k), { headers });
      if (!r.ok) return null;
      return { data: Buffer.from(await r.arrayBuffer()), type: r.headers.get("content-type") ?? "application/octet-stream" };
    },
    async del(k) {
      await fetch(`${url}/storage/v1/object/${bucket}`, { method: "DELETE", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: [k] }) });
    },
  };
}
