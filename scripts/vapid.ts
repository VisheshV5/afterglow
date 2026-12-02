// Prints a fresh set of Web Push (VAPID) keys as environment variables, for hosts like Vercel.
import { loadVapid } from "../server/push.ts";

const v = loadVapid(null);
console.log(`VAPID_PUBLIC_KEY=${v.publicKey}`);
console.log(`VAPID_PRIVATE_JWK=${JSON.stringify(v.privateJwk)}`);
console.log(`VAPID_SUBJECT=mailto:you@example.com`);
