import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Db } from "./db.ts";

// Standard Web Push (RFC 8291 encryption + RFC 8292 VAPID), no third-party service.
// Works on Android/desktop browsers, and on iPhone once Afterglow is added to the home screen.
// Needs https in production (localhost is fine for testing).

const b64u = (b: Buffer) => b.toString("base64url");

export type Vapid = { publicKey: string; privateJwk: Record<string, any> };

export function loadVapid(dir: string | null): Vapid {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_JWK) return { publicKey: process.env.VAPID_PUBLIC_KEY, privateJwk: JSON.parse(process.env.VAPID_PRIVATE_JWK) };
  const file = dir ? path.join(dir, "vapid.json") : null;
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const v: Vapid = { publicKey: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")])), privateJwk: privateKey.export({ format: "jwk" }) };
  if (file) {
    fs.mkdirSync(dir!, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(v), { mode: 0o600 });
  }
  return v;
}

// aes128gcm content encoding for one push message.
export function encrypt(payload: Buffer, uaPublicB64: string, authB64: string, salt = crypto.randomBytes(16)) {
  const ephemeral = crypto.createECDH("prime256v1");
  ephemeral.generateKeys();
  const uaPublic = Buffer.from(uaPublicB64, "base64url");
  const auth = Buffer.from(authB64, "base64url");
  const asPublic = ephemeral.getPublicKey();
  const shared = ephemeral.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, auth, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

export function vapidHeader(endpoint: string, v: Vapid, subject: string) {
  const aud = new URL(endpoint).origin;
  const enc = (o: object) => b64u(Buffer.from(JSON.stringify(o)));
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })}`;
  const key = crypto.createPrivateKey({ key: v.privateJwk, format: "jwk" });
  const sig = crypto.sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64u(sig)}, k=${v.publicKey}`;
}

export type PushMessage = { title: string; body: string; url?: string; tag?: string };

export function createPush(db: Db, v: Vapid, subject: string, send: typeof fetch = fetch) {
  async function toUsers(userIds: string[], msg: PushMessage) {
    if (!userIds.length) return 0;
    const subs = await db.q("select * from ag_push_subs where user_id = any($1)", [userIds]);
    let sent = 0;
    await Promise.all(
      subs.map(async (s: any) => {
        try {
          const res = await send(s.endpoint, {
            method: "POST",
            headers: { "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(24 * 3600), Urgency: "normal", Authorization: vapidHeader(s.endpoint, v, subject) },
            body: new Uint8Array(encrypt(Buffer.from(JSON.stringify(msg)), s.p256dh, s.auth)),
          });
          if (res.status === 404 || res.status === 410) await db.q("delete from ag_push_subs where endpoint = $1", [s.endpoint]);
          else if (res.ok) sent++;
        } catch {
          /* a bad endpoint never breaks the app */
        }
      }),
    );
    return sent;
  }
  return {
    publicKey: v.publicKey,
    async subscribe(userId: string, sub: any) {
      const endpoint = String(sub?.endpoint ?? ""), p256dh = String(sub?.keys?.p256dh ?? ""), auth = String(sub?.keys?.auth ?? "");
      if (!/^https:\/\//.test(endpoint) || !p256dh || !auth) throw new Error("bad subscription");
      await db.q(
        "insert into ag_push_subs (endpoint, user_id, p256dh, auth) values ($1,$2,$3,$4) on conflict (endpoint) do update set user_id = $2, p256dh = $3, auth = $4",
        [endpoint, userId, p256dh, auth],
      );
    },
    async unsubscribe(userId: string, endpoint: string) {
      await db.q("delete from ag_push_subs where user_id = $1 and endpoint = $2", [userId, endpoint]);
    },
    toUsers,
    async toGroup(groupId: string, msg: PushMessage, exceptUserId?: string) {
      const users = await db.q("select distinct user_id from ag_members where group_id = $1 and user_id is not null", [groupId]);
      return toUsers(users.map((u: any) => u.user_id).filter((u: string) => u !== exceptUserId), msg);
    },
  };
}
export type Push = ReturnType<typeof createPush>;
