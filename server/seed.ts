import crypto from "node:crypto";
import type { Db } from "./db.ts";
import type { Storage } from "./storage.ts";
import { nightPhoto } from "../shared/photo.ts";
import { ADOPT_ORPHANS } from "./db.ts";

// A believable friend group for the demo, placed around the venue so it works anywhere.
// Idempotent: does nothing if the demo group already exists.
export const DEMO_CODE = "GLOW26";

function offset(lat: number, lng: number, north: number, east: number) {
  return [lat + north / 111320, lng + east / (111320 * Math.cos((lat * Math.PI) / 180))] as const;
}

export async function seedDemo(db: Db, storage: Storage, opts: { venue?: string } = {}) {
  const [exists] = await db.q("select id from ag_groups where code = $1", [DEMO_CODE]);
  if (exists) return false;
  const [vLat, vLng] = (opts.venue ?? "40.7295,-73.9965").split(",").map(Number);
  const id = () => crypto.randomUUID();
  const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);

  const gid = id();
  await db.q("insert into ag_groups (id, name, code, venue_lat, venue_lng) values ($1,$2,$3,$4,$5)", [gid, "The Club", DEMO_CODE, vLat, vLng]);

  const people: [string, string, number, number][] = [
    ["Alex", "#2DA44E", 0, 0],
    ["Maya", "#E8743B", 0, 8],
    ["Jayden", "#8250DF", 6, -4],
    ["Priya", "#0969DA", 340, 30],
    ["Leo", "#D63384", 360, 10],
    ["Zoe", "#BF8700", -520, 240],
    ["Sam", "#1B7C83", 2300, -900],
  ];
  const ids: Record<string, string> = {};
  for (const [name, color, n, e] of people) {
    ids[name] = id();
    const [lat, lng] = offset(vLat, vLng, n, e);
    await db.q(
      "insert into ag_members (id, group_id, name, color, token, is_host, lat, lng, loc_source, seen_at) values ($1,$2,$3,$4,$5,$6,$7,$8,'gps', now())",
      [ids[name], gid, name, color, crypto.randomBytes(24).toString("base64url"), name === "Alex", lat, lng],
    );
  }

  const haunts: [string, number, number, number, string, string][] = [
    ["Club Room", 0, 0, 8, "2026-09-04", "2026-11-27"],
    ["Joe's Pizza", 350, 20, 14, "2026-09-06", "2026-11-29"],
    ["Library Steps", -520, 240, 9, "2026-09-10", "2026-11-25"],
    ["Boba Spot", 700, -380, 5, "2026-09-21", "2026-11-14"],
    ["Riverside Park", -1600, -700, 6, "2026-09-13", "2026-11-09"],
    ["Sam's Basement", 2300, -900, 11, "2026-09-12", "2026-11-28"],
  ];
  const hid: Record<string, string> = {};
  for (const [name, n, e, visits, first, last] of haunts) {
    hid[name] = id();
    const [lat, lng] = offset(vLat, vLng, n, e);
    await db.q("insert into ag_haunts (id, group_id, name, lat, lng, visits, first_visit, last_visit) values ($1,$2,$3,$4,$5,$6,$7,$8)", [hid[name], gid, name, lat, lng, visits, day(first), day(last)]);
  }

  const drops: [string, string, string, number, number, string][] = [
    ["Maya", "Club Room", "You found the first drop. Shoot anything tonight. Nobody sees a single photo until we develop the roll at the end.", 4, 2, "2026-12-01"],
    ["Leo", "Joe's Pizza", "Order the garlic knots, not the slice. Trust me. Also Jayden owes me $6.", 352, 18, "2026-11-20"],
    ["Priya", "Library Steps", "Third step from the top is where we all met in September. Look how far we've come.", -518, 244, "2026-11-02"],
    ["Zoe", "Boba Spot", "Brown sugar with oat milk, 50% sweet. You're welcome.", 698, -376, "2026-11-14"],
    ["Sam", "Riverside Park", "Sunset from the bench by the big tree is unreal around 4:30. Bring a jacket.", -1605, -690, "2026-11-09"],
    ["Jayden", "Sam's Basement", "The couch has eaten at least 3 phones. Check under the cushion before you leave.", 2298, -905, "2026-11-28"],
    ["Priya", "Art building", "Someone painted a tiny frog on the 2nd floor stairwell. Find it.", -180, 520, "2026-11-22"],
  ];
  for (const [who, place, note, n, e, when] of drops) {
    const [lat, lng] = offset(vLat, vLng, n, e);
    await db.q("insert into ag_drops (id, group_id, member_id, note, place, lat, lng, haunt_id, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [id(), gid, ids[who], note, place, lat, lng, hid[place] ?? null, day(when)]);
  }

  const rolls: [string, string, string, string, number][] = [
    ["Sam's 17th", "Sam", "2026-11-08T20:00:00", "Sam's Basement", 18],
    ["Homecoming", "Maya", "2026-10-18T19:00:00", "Club Room", 14],
  ];
  let seed = 7;
  for (const [name, host, start, haunt, count] of rolls) {
    const rid = id(), t0 = day(start).getTime();
    await db.q("insert into ag_rolls (id, group_id, name, host_id, status, develops_at, developed_at, haunt_id, created_at) values ($1,$2,$3,$4,'developed',$5,$5,$6,$7)", [rid, gid, name, ids[host], new Date(t0 + 14 * 3600000), hid[haunt], new Date(t0)]);
    const shooters = ["Maya", "Jayden", "Priya", "Leo", "Zoe", "Sam"];
    for (let i = 0; i < count; i++) {
      const sid = id(), key = `shots/${gid}/${rid}/${sid}.svg`;
      await storage.put(key, Buffer.from(nightPhoto(seed++ * 7919)), "image/svg+xml");
      await db.q("insert into ag_shots (id, roll_id, member_id, file_key, content_type, taken_at) values ($1,$2,$3,$4,'image/svg+xml',$5)", [sid, rid, ids[shooters[i % shooters.length]], key, new Date(t0 + i * 11 * 60000)]);
    }
  }
  await db.exec(ADOPT_ORPHANS);
  return true;
}
