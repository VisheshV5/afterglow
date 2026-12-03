import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { Db } from "./db.ts";
import type { Storage } from "./storage.ts";
import { DEMO_CODE } from "./seed.ts";
import type { Push, PushMessage } from "./push.ts";

// ---------- rules (the PRD's numbers, in one place) ----------
export const RULES = {
  dropUnlockMeters: 50,
  gatherMeters: 100,
  gatherMinPeople: 3,
  freshMinutes: 10,
  hauntMeters: 150,
  visitGapHours: 3,
  shotsPerPerson: 27,
  maxDevelopDays: 30,
  noteMax: 280,
  commentMax: 280,
  reactions: ["❤️", "😂", "🔥", "😮", "🥹"],
  maxPhotoBytes: 8 * 1024 * 1024,
};

const COLORS = ["#2DA44E", "#FF6B3D", "#8B5CF6", "#1D8CF8", "#EC4899", "#E5A100", "#14B8A6", "#EF4444", "#6366F1", "#84CC16"];

export function meters(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000, toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat), dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const id = () => crypto.randomUUID();
const token = () => crypto.randomBytes(24).toString("base64url");
const inviteCode = () => Array.from(crypto.randomBytes(6), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("");

export class HttpError extends Error {
  status: number;
  constructor(status: number, msg: string) {
    super(msg);
    this.status = status;
  }
}

type User = { id: string; name: string };
type Member = { id: string; group_id: string; name: string; color: string; is_host: boolean; lat: number | null; lng: number | null; loc_source: string | null; seen_at: Date | null; ghost: boolean };

// ---------- live updates (server-sent events, per group) ----------
type Client = { res: http.ServerResponse; memberId: string };
export class Hub {
  groups = new Map<string, Set<Client>>();
  add(groupId: string, c: Client) {
    if (!this.groups.has(groupId)) this.groups.set(groupId, new Set());
    this.groups.get(groupId)!.add(c);
    return () => this.groups.get(groupId)?.delete(c);
  }
  emit(groupId: string, type: string, data: Record<string, unknown> = {}) {
    const msg = `data: ${JSON.stringify({ type, ...data })}\n\n`;
    for (const c of this.groups.get(groupId) ?? []) c.res.write(msg);
  }
}

/** One disposable's worth for a night out; trips get more: 3 days 54, a week 81, longer 108. */
export function shotsFor(developsAt: Date, now = new Date()) {
  const days = (developsAt.getTime() - now.getTime()) / 86400000;
  return days <= 1.5 ? RULES.shotsPerPerson : RULES.shotsPerPerson * Math.min(4, 1 + Math.ceil(days / 4));
}

export function nextMorning(now = new Date()) {
  const d = new Date(now);
  d.setHours(10, 0, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d;
}

// ---------- the app ----------
export type Ctx = {
  db: Db; storage: Storage; hub: Hub; demo: boolean; publicUrl: () => string; webDir?: string; push?: Push;
  // "stream": server-sent events (one long-running server). "poll": phones poll /api/live (serverless, e.g. Vercel).
  live?: "stream" | "poll";
  secureCookies?: boolean;
};

export function createApp(ctx: Ctx) {
  const { db, storage, hub } = ctx;
  // Background work (pushes, event log) never blocks or breaks a request, but settle() lets a
  // serverless host wait for it before the function is frozen.
  const pending = new Set<Promise<unknown>>();
  const later = (p: Promise<unknown> | undefined) => {
    if (!p) return;
    const q: Promise<unknown> = p.catch(() => {}).finally(() => pending.delete(q));
    pending.add(q);
  };
  const notify = (groupId: string, msg: PushMessage, exceptUserId?: string) => later(ctx.push?.toGroup(groupId, msg, exceptUserId));
  const notifyUser = (userId: string, msg: PushMessage) => later(ctx.push?.toUsers([userId], msg));
  // Live events go to open streams and, in poll mode, to a short-lived log phones read from.
  const emit = (groupId: string, type: string, data: Record<string, unknown> = {}) => {
    hub.emit(groupId, type, data);
    if (ctx.live !== "poll") return;
    later(db.q("insert into ag_events (group_id, data) values ($1, $2::jsonb)", [groupId, JSON.stringify({ type, ...data })]));
    if (Math.random() < 0.05) later(db.q("delete from ag_events where at < now() - interval '1 day'"));
  };
  const userOf = async (memberId: string) => (await db.q("select user_id from ag_members where id = $1", [memberId]))[0]?.user_id as string | undefined;

  // A session cookie (ag) identifies the person; a crew cookie (agg) picks which crew they're looking at.
  async function resolve(tok: string | undefined, groupId: string | undefined): Promise<{ u: User | null; m: Member | null }> {
    if (!tok) return { u: null, m: null };
    const [u] = await db.q<User>("select u.* from ag_sessions s join ag_users u on u.id = s.user_id where s.token = $1", [tok]);
    if (!u) return { u: null, m: null };
    const ms = await db.q<Member>("select * from ag_members where user_id = $1 order by (group_id = $2) desc, created_at desc limit 1", [u.id, groupId ?? ""]);
    return { u, m: ms[0] ?? null };
  }

  const YEAR = 60 * 60 * 24 * 365;
  function cookies(res: http.ServerResponse, set: { session?: string | null; group?: string | null }) {
    const out: string[] = [];
    const sec = ctx.secureCookies ? "; Secure" : "";
    if (set.session !== undefined) out.push(set.session ? `ag=${set.session}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${YEAR}${sec}` : `ag=; Path=/; Max-Age=0${sec}`);
    if (set.group !== undefined) out.push(set.group ? `agg=${set.group}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${YEAR}${sec}` : `agg=; Path=/; Max-Age=0${sec}`);
    res.setHeader("Set-Cookie", out);
  }

  async function newUser(name: string) {
    const u = { id: id(), session: token() };
    await db.q("insert into ag_users (id, name) values ($1,$2)", [u.id, name]);
    await db.q("insert into ag_sessions (token, user_id) values ($1,$2)", [u.session, u.id]);
    return u;
  }
  async function newSession(userId: string) {
    const t = token();
    await db.q("insert into ag_sessions (token, user_id) values ($1,$2)", [t, userId]);
    return t;
  }

  async function fresh(groupId: string) {
    return db.q<Member>(
      `select * from ag_members where group_id = $1 and ghost = false and lat is not null and seen_at > now() - interval '${RULES.freshMinutes} minutes'`,
      [groupId],
    );
  }

  async function nearestHaunt(groupId: string, lat: number, lng: number) {
    const haunts = await db.q("select * from ag_haunts where group_id = $1", [groupId]);
    let best: any = null, bestD = Infinity;
    for (const h of haunts) {
      const d = meters(lat, lng, h.lat, h.lng);
      if (d < bestD) (best = h), (bestD = d);
    }
    return bestD <= RULES.hauntMeters ? best : null;
  }

  // Count a visit (at most once per gap) or create a new haunt at this spot.
  async function visit(groupId: string, lat: number, lng: number, nameIfNew: string) {
    const h = await nearestHaunt(groupId, lat, lng);
    if (h) {
      const counted = await db.q(
        `update ag_haunts set visits = visits + 1, last_visit = now() where id = $1 and last_visit < now() - interval '${RULES.visitGapHours} hours' returning id`,
        [h.id],
      );
      if (counted.length) emit(groupId, "haunt");
      return h.id as string;
    }
    const hid = id();
    await db.q("insert into ag_haunts (id, group_id, name, lat, lng) values ($1,$2,$3,$4,$5)", [hid, groupId, nameIfNew.slice(0, 40), lat, lng]);
    emit(groupId, "haunt");
    return hid;
  }

  // Here Now: the biggest set of fresh members within gatherMeters of one of them.
  async function hereNow(groupId: string) {
    const people = await fresh(groupId);
    let best: Member[] = [];
    for (const a of people) {
      const near = people.filter((b) => meters(a.lat!, a.lng!, b.lat!, b.lng!) <= RULES.gatherMeters);
      if (near.length > best.length) best = near;
    }
    if (best.length < RULES.gatherMinPeople) return null;
    const lat = best.reduce((s, m) => s + m.lat!, 0) / best.length;
    const lng = best.reduce((s, m) => s + m.lng!, 0) / best.length;
    const h = await nearestHaunt(groupId, lat, lng);
    return { count: best.length, memberIds: best.map((m) => m.id), place: h?.name ?? null, hauntId: h?.id ?? null, lat, lng };
  }

  const lastGathering = new Map<string, string>();
  async function afterMove(groupId: string) {
    const g = await hereNow(groupId);
    const sig = g ? `${g.count}:${g.hauntId}` : "none";
    if (g) await visit(groupId, g.lat, g.lng, "New spot");
    if (lastGathering.get(groupId) !== sig) {
      const before = lastGathering.get(groupId);
      lastGathering.set(groupId, sig);
      emit(groupId, "presence");
      // Tell the crew once when a gathering starts (not on every person who arrives).
      if (g && (!before || before === "none")) {
        const who = await db.q("select user_id from ag_members where id = any($1)", [g.memberIds]);
        const users = await db.q("select distinct user_id from ag_members where group_id = $1 and user_id is not null", [groupId]);
        const away = users.map((u: any) => u.user_id).filter((u: string) => !who.some((w: any) => w.user_id === u));
        later(ctx.push?.toUsers(away, { title: `${g.count} of the crew are together`, body: g.place ? `At ${g.place} right now.` : "Right now. Open the map to see where.", url: "/#/map", tag: `here-${groupId}` }));
      }
    }
  }

  async function developDue() {
    const done = await db.q("update ag_rolls set status = 'developed', developed_at = now() where status = 'open' and develops_at <= now() returning id, group_id, name");
    for (const r of done) {
      emit(r.group_id, "developed", { rollId: r.id, name: r.name });
      notify(r.group_id, { title: `${r.name} developed`, body: "Your prints are ready. Go see them.", url: `/#/roll/${r.id}`, tag: `roll-${r.id}` });
    }
  }

  // Reactions for a set of photos or drops: counts per emoji, plus which one is mine.
  async function reactionsFor(kind: "shot" | "drop", ids: string[], memberId: string) {
    const out = new Map<string, { counts: Record<string, number>; mine: string | null }>();
    for (const i of ids) out.set(i, { counts: {}, mine: null });
    if (!ids.length) return out;
    const rows = await db.q("select target_id, member_id, emoji from ag_reactions where kind = $1 and target_id = any($2) order by created_at", [kind, ids]);
    for (const r of rows) {
      const o = out.get(r.target_id);
      if (!o) continue;
      o.counts[r.emoji] = (o.counts[r.emoji] ?? 0) + 1;
      if (r.member_id === memberId) o.mine = r.emoji;
    }
    return out;
  }

  async function newMember(groupId: string, userId: string, name: string, isHost: boolean) {
    const n = (await db.q<{ n: number }>("select count(*)::int as n from ag_members where group_id = $1", [groupId]))[0].n;
    const m = { id: id(), token: token(), color: COLORS[n % COLORS.length] };
    await db.q("insert into ag_members (id, group_id, user_id, name, color, token, is_host) values ($1,$2,$3,$4,$5,$6,$7)", [m.id, groupId, userId, name, m.color, m.token, isHost]);
    return m;
  }

  function cleanName(v: unknown, max = 24) {
    const s = String(v ?? "").replace(/\s+/g, " ").trim();
    if (!s) throw new HttpError(400, "Add a name first.");
    return s.slice(0, max);
  }

  async function setVenueLocation(m: Member) {
    const [g] = await db.q("select venue_lat, venue_lng from ag_groups where id = $1", [m.group_id]);
    if (g?.venue_lat == null) return false;
    await db.q("update ag_members set lat = $1, lng = $2, loc_source = 'venue', seen_at = now() where id = $3", [g.venue_lat, g.venue_lng, m.id]);
    return true;
  }

  // ---------- state for one member ----------
  async function state(m: Member) {
    await developDue();
    const [group] = await db.q("select id, name, code, venue_lat, venue_lng from ag_groups where id = $1", [m.group_id]);
    const me = (await db.q<Member>("select * from ag_members where id = $1", [m.id]))[0];
    const here = await hereNow(m.group_id);
    const hasLoc = me.lat != null && me.lng != null;
    const dist = (lat: number, lng: number) => (hasLoc ? Math.round(meters(me.lat!, me.lng!, lat, lng)) : null);
    const freshCut = Date.now() - RULES.freshMinutes * 60000;

    const members = (await db.q<Member>("select * from ag_members where group_id = $1 order by created_at", [m.group_id])).map((x) => {
      const live = !x.ghost && x.lat != null && x.seen_at && new Date(x.seen_at).getTime() > freshCut;
      const d = live && x.id !== me.id ? dist(x.lat!, x.lng!) : null;
      return { id: x.id, name: x.name, color: x.color, isHost: x.is_host, isMe: x.id === me.id, here: !!here?.memberIds.includes(x.id), live: !!live, distance: d == null ? null : Math.max(10, Math.round(d / 10) * 10) };
    });

    const rolls = await db.q(
      `select r.*, (select count(*)::int from ag_shots s where s.roll_id = r.id and not s.hidden) as shots,
              (select count(distinct s.member_id)::int from ag_shots s where s.roll_id = r.id) as shooters,
              (select count(*)::int from ag_shots s where s.roll_id = r.id and s.member_id = $2) as mine,
              (select id from ag_shots s where s.roll_id = r.id and not s.hidden and r.status = 'developed' order by taken_at limit 1) as cover
         from ag_rolls r where r.group_id = $1 order by r.created_at desc`,
      [m.group_id, m.id],
    );

    const drops = (await db.q(
      `select d.*, a.name as author, a.color as author_color,
              exists(select 1 from ag_drop_opens o where o.drop_id = d.id and o.member_id = $2) as opened,
              (select count(*)::int from ag_drop_opens o where o.drop_id = d.id) as opens
         from ag_drops d join ag_members a on a.id = d.member_id where d.group_id = $1 order by d.created_at desc`,
      [m.group_id, m.id],
    )).map((d) => {
      const mine = d.member_id === me.id, unlocked = mine || d.opened;
      const distance = dist(d.lat, d.lng);
      return {
        id: d.id, place: d.place, author: d.author, authorColor: d.author_color, mine, unlocked, opens: d.opens, createdAt: d.created_at,
        distance, lat: d.lat, lng: d.lng, canOpen: !unlocked && distance != null && distance <= RULES.dropUnlockMeters, hauntId: d.haunt_id,
        // Content only ever leaves the server once it's unlocked.
        note: unlocked ? d.note : null, photo: unlocked && d.photo_key ? `/api/drops/${d.id}/photo` : null,
      };
    });
    const dropReacts = await reactionsFor("drop", drops.filter((d) => d.unlocked).map((d) => d.id), me.id);
    for (const d of drops as any[]) d.reactions = dropReacts.get(d.id) ?? null;

    const haunts = (await db.q(
      `select h.*, (select count(*)::int from ag_drops d where d.haunt_id = h.id) as drops, (select count(*)::int from ag_rolls r where r.haunt_id = h.id) as rolls
         from ag_haunts h where h.group_id = $1 order by h.visits desc, h.last_visit desc`,
      [m.group_id],
    )).map((h) => ({ id: h.id, name: h.name, visits: h.visits, firstVisit: h.first_visit, lastVisit: h.last_visit, drops: h.drops, rolls: h.rolls, lat: h.lat, lng: h.lng, distance: dist(h.lat, h.lng) }));

    return {
      me: { id: me.id, name: me.name, color: me.color, isHost: me.is_host, ghost: me.ghost, lat: me.lat, lng: me.lng, locSource: me.loc_source },
      group: { id: group.id, name: group.name, code: group.code, hasVenue: group.venue_lat != null },
      members,
      hereNow: here && { count: here.count, place: here.place, includesMe: here.memberIds.includes(me.id) },
      rolls: rolls.map((r) => ({
        id: r.id, name: r.name, status: r.status, developsAt: r.develops_at, developedAt: r.developed_at, createdAt: r.created_at,
        shots: r.shots, shooters: r.shooters, mine: r.mine, perPerson: r.shots_per_person, left: Math.max(0, r.shots_per_person - r.mine), isHost: r.host_id === me.id, hauntId: r.haunt_id,
        cover: r.cover ? `/api/shots/${r.cover}` : null,
      })),
      drops,
      haunts,
      rules: { dropUnlockMeters: RULES.dropUnlockMeters, shotsPerPerson: RULES.shotsPerPerson, noteMax: RULES.noteMax },
    };
  }

  // ---------- routes ----------
  type Req = { u: User | null; m: Member | null; body: any; raw: Buffer; params: Record<string, string>; query: URLSearchParams; req: http.IncomingMessage };
  type H = (r: Req, res: http.ServerResponse) => Promise<unknown>;
  const routes: { method: string; re: RegExp; keys: string[]; h: H; auth: boolean }[] = [];
  const on = (method: string, pattern: string, h: H, auth = true) => {
    const keys: string[] = [];
    const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "$");
    routes.push({ method, re, keys, h, auth });
  };
  const need = (r: Req) => r.m!;

  on("GET", "/api/health", async () => ({ ok: true, db: db.kind, storage: storage.kind, url: ctx.publicUrl(), live: ctx.live ?? "stream" }), false);

  async function account(u: User | null) {
    if (!u) return null;
    const crews = await db.q(
      "select g.id, g.name, g.code, (select count(*)::int from ag_members x where x.group_id = g.id) as members from ag_members m join ag_groups g on g.id = m.group_id where m.user_id = $1 order by m.created_at",
      [u.id],
    );
    return { id: u.id, name: u.name, crews };
  }

  on("GET", "/api/me", async (r) => {
    const acct = await account(r.u);
    return r.m ? { ...(await state(r.m)), account: acct } : { me: null, account: acct };
  }, false);

  on("POST", "/api/groups", async (r, res) => {
    const groupName = cleanName(r.body.groupName, 32);
    const name = r.u ? r.u.name : cleanName(r.body.name);
    const gid = id(), code = inviteCode();
    await db.q("insert into ag_groups (id, name, code) values ($1,$2,$3)", [gid, groupName, code]);
    const u = r.u ? { id: r.u.id, session: undefined } : await newUser(name);
    await newMember(gid, u.id, name, true);
    cookies(res, { session: u.session, group: gid });
    return { ok: true, code };
  }, false);

  on("POST", "/api/switch", async (r, res) => {
    if (!r.u) throw new HttpError(401, "Sign in first.");
    const [m] = await db.q("select group_id from ag_members where user_id = $1 and group_id = $2", [r.u.id, String(r.body.groupId ?? "")]);
    if (!m) throw new HttpError(404, "You're not in that crew.");
    cookies(res, { group: m.group_id });
    return { ok: true };
  }, false);

  on("POST", "/api/me/name", async (r) => {
    if (!r.u) throw new HttpError(401, "Sign in first.");
    const name = cleanName(r.body.name);
    await db.q("update ag_users set name = $1 where id = $2", [name, r.u.id]);
    const groups = await db.q("update ag_members set name = $1 where user_id = $2 returning group_id", [name, r.u.id]);
    for (const g of groups) emit(g.group_id, "member");
    return { ok: true };
  }, false);

  // Sign in on another phone: a short code (and QR link) that works once, for 15 minutes.
  on("POST", "/api/login-code", async (r) => {
    if (!r.u) throw new HttpError(401, "Sign in first.");
    const code = inviteCode() + inviteCode().slice(0, 2);
    const expires = new Date(Date.now() + 15 * 60000);
    await db.q("delete from ag_login_codes where user_id = $1 or expires_at < now()", [r.u.id]);
    await db.q("insert into ag_login_codes (code, user_id, expires_at) values ($1,$2,$3)", [code, r.u.id, expires]);
    return { code, url: `${ctx.publicUrl()}/#/signin/${code}`, expiresAt: expires };
  }, false);

  const tries = new Map<string, { n: number; at: number }>();
  on("POST", "/api/login", async (r, res) => {
    const ip = String(r.req.socket.remoteAddress ?? "");
    const t = tries.get(ip);
    if (t && Date.now() - t.at < 10 * 60000 && t.n >= 10) throw new HttpError(429, "Too many tries. Wait a few minutes.");
    const code = String(r.body.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const [c] = await db.q("update ag_login_codes set used = true where code = $1 and used = false and expires_at > now() returning user_id", [code]);
    if (!c) {
      tries.set(ip, { n: (t && Date.now() - t.at < 10 * 60000 ? t.n : 0) + 1, at: t?.at && Date.now() - t.at < 10 * 60000 ? t.at : Date.now() });
      throw new HttpError(400, "That code didn't work. Codes last 15 minutes and work once.");
    }
    const [last] = await db.q("select group_id from ag_members where user_id = $1 order by created_at desc limit 1", [c.user_id]);
    cookies(res, { session: await newSession(c.user_id), group: last?.group_id ?? null });
    return { ok: true };
  }, false);

  // Notifications
  on("GET", "/api/push/key", async () => ({ key: ctx.push?.publicKey ?? null }), false);
  on("POST", "/api/push/subscribe", async (r) => {
    if (!r.u) throw new HttpError(401, "Sign in first.");
    if (!ctx.push) throw new HttpError(404, "Notifications are off on this server.");
    try { await ctx.push.subscribe(r.u.id, r.body); } catch { throw new HttpError(400, "That didn't work. Try again."); }
    return { ok: true };
  }, false);
  on("POST", "/api/push/unsubscribe", async (r) => {
    if (r.u && ctx.push) await ctx.push.unsubscribe(r.u.id, String(r.body.endpoint ?? ""));
    return { ok: true };
  }, false);

  on("GET", "/api/invite/:code", async (r) => {
    const [g] = await db.q("select id, name from ag_groups where code = $1", [r.params.code.toUpperCase()]);
    if (!g) throw new HttpError(404, "That invite link doesn't work. Ask a friend for a new one.");
    const members = await db.q("select name, color from ag_members where group_id = $1 order by created_at", [g.id]);
    return { name: g.name, members };
  }, false);

  on("POST", "/api/join", async (r, res) => {
    const [g] = await db.q("select id from ag_groups where code = $1", [String(r.body.code ?? "").toUpperCase()]);
    if (!g) throw new HttpError(404, "That invite link doesn't work. Ask a friend for a new one.");
    if (r.u) {
      const [already] = await db.q("select id from ag_members where user_id = $1 and group_id = $2", [r.u.id, g.id]);
      if (already) {
        cookies(res, { group: g.id });
        return { ok: true, already: true };
      }
    }
    const name = r.u ? r.u.name : cleanName(r.body.name);
    const u = r.u ? { id: r.u.id, session: undefined } : await newUser(name);
    const nm = await newMember(g.id, u.id, name, false);
    cookies(res, { session: u.session, group: g.id });
    const [m] = await db.q<Member>("select * from ag_members where id = $1", [nm.id]);
    if (r.body.atVenue && (await setVenueLocation(m))) await afterMove(g.id);
    emit(g.id, "member");
    return { ok: true };
  }, false);

  on("POST", "/api/logout", async (r, res) => {
    const tok = /(?:^|;\s*)ag=([^;]+)/.exec(r.req.headers.cookie ?? "")?.[1];
    if (tok) await db.q("delete from ag_sessions where token = $1", [tok]);
    cookies(res, { session: null, group: null });
    return { ok: true };
  }, false);

  on("POST", "/api/demo/host", async (_r, res) => {
    if (!ctx.demo) throw new HttpError(404, "not found");
    const [m] = await db.q("select m.user_id, m.group_id from ag_members m join ag_groups g on g.id = m.group_id where g.code = $1 and m.is_host = true limit 1", [DEMO_CODE]);
    if (!m) throw new HttpError(404, "Run the demo seed first.");
    cookies(res, { session: await newSession(m.user_id), group: m.group_id });
    return { ok: true };
  }, false);

  on("DELETE", "/api/me", async (r, res) => {
    const m = need(r);
    // Every file the cascade removes: your shots, your drop photos, and all shots on rolls you started.
    const files = await db.q(
      `select file_key from ag_shots where member_id = $1
       union select s.file_key from ag_shots s join ag_rolls r on r.id = s.roll_id where r.host_id = $1
       union select photo_key from ag_drops where member_id = $1 and photo_key is not null`,
      [m.id],
    );
    await db.q("delete from ag_members where id = $1", [m.id]);
    // The last one out closes the crew.
    await db.q("delete from ag_groups g where g.id = $1 and not exists (select 1 from ag_members where group_id = $1)", [m.group_id]);
    for (const f of files) await storage.del(f.file_key).catch(() => {});
    // Leaving your last crew deletes the account too.
    const [left] = await db.q("select count(*)::int as n from ag_members where user_id = $1", [r.u!.id]);
    if (!left.n) {
      await db.q("delete from ag_users where id = $1", [r.u!.id]);
      cookies(res, { session: null, group: null });
    } else cookies(res, { group: null });
    emit(m.group_id, "member");
    return { ok: true, crewsLeft: left.n };
  });

  on("POST", "/api/location", async (r) => {
    const m = need(r);
    if (r.body.venue) {
      if (!(await setVenueLocation(m))) throw new HttpError(400, "This group has no venue set.");
    } else {
      const lat = Number(r.body.lat), lng = Number(r.body.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new HttpError(400, "bad location");
      await db.q("update ag_members set lat = $1, lng = $2, loc_source = 'gps', seen_at = now() where id = $3", [lat, lng, m.id]);
    }
    await afterMove(m.group_id);
    return { ok: true };
  });

  on("POST", "/api/ghost", async (r) => {
    const m = need(r);
    await db.q("update ag_members set ghost = $1 where id = $2", [!!r.body.on, m.id]);
    await afterMove(m.group_id);
    emit(m.group_id, "presence");
    return { ok: true };
  });

  on("POST", "/api/group/venue", async (r) => {
    const m = need(r);
    if (!m.is_host) throw new HttpError(403, "Only the host can set the venue.");
    if (m.lat == null) throw new HttpError(400, "Turn on location first.");
    await db.q("update ag_groups set venue_lat = $1, venue_lng = $2 where id = $3", [m.lat, m.lng, m.group_id]);
    return { ok: true };
  });

  // Rolls
  on("POST", "/api/rolls", async (r) => {
    const m = need(r);
    const name = cleanName(r.body.name, 40);
    // The phone sends the exact time (so "tomorrow morning" is in its own timezone); hours still work.
    const hours = Number(r.body.developInHours);
    const developsAt = r.body.developAt ? new Date(String(r.body.developAt)) : Number.isFinite(hours) && hours > 0 ? new Date(Date.now() + hours * 3600000) : nextMorning();
    if (isNaN(developsAt.getTime()) || developsAt.getTime() < Date.now() + 5 * 60000) throw new HttpError(400, "Pick a time to develop that's later than now.");
    if (developsAt.getTime() > Date.now() + RULES.maxDevelopDays * 86400000) throw new HttpError(400, `Rolls can stay open for up to ${RULES.maxDevelopDays} days.`);
    const perPerson = shotsFor(developsAt);
    const hauntId = m.lat != null ? await visit(m.group_id, m.lat, m.lng!, name) : null;
    const rid = id();
    await db.q("insert into ag_rolls (id, group_id, name, host_id, develops_at, haunt_id, shots_per_person) values ($1,$2,$3,$4,$5,$6,$7)", [rid, m.group_id, name, m.id, developsAt, hauntId, perPerson]);
    emit(m.group_id, "roll", { rollId: rid, by: m.name, byId: m.id, name });
    notify(m.group_id, { title: `${m.name} started a roll`, body: `"${name}" is open. Every shot stays sealed until it develops.`, url: `/#/roll/${rid}`, tag: `roll-${rid}` }, r.u?.id);
    return { id: rid };
  });

  async function rollFor(m: Member, rid: string) {
    const [roll] = await db.q("select * from ag_rolls where id = $1 and group_id = $2", [rid, m.group_id]);
    if (!roll) throw new HttpError(404, "Roll not found.");
    return roll;
  }

  on("POST", "/api/rolls/:id/shots", async (r) => {
    const m = need(r);
    await developDue();
    const roll = await rollFor(m, r.params.id);
    if (roll.status !== "open") throw new HttpError(409, "This roll already developed.");
    const type = String(r.req.headers["content-type"] ?? "");
    if (!/^image\/(jpeg|png|webp)$/.test(type)) throw new HttpError(415, "Send a photo.");
    if (!r.raw.length) throw new HttpError(400, "Empty photo.");
    const sid = id(), key = `shots/${m.group_id}/${roll.id}/${sid}.${type.split("/")[1]}`;
    // Insert only while under the per-person limit (checked in the same statement).
    const ok = await db.q(
      `insert into ag_shots (id, roll_id, member_id, file_key, content_type, lat, lng)
       select $1,$2,$3,$4,$5,$6,$7 where (select count(*) from ag_shots where roll_id = $2 and member_id = $3) < $8 returning id`,
      [sid, roll.id, m.id, key, type, m.lat, m.lng, roll.shots_per_person],
    );
    if (!ok.length) throw new HttpError(409, `You've used all ${roll.shots_per_person} shots on this roll.`);
    try {
      await storage.put(key, r.raw, type);
    } catch (e) {
      await db.q("delete from ag_shots where id = $1", [sid]);
      throw e;
    }
    const [c] = await db.q("select count(*)::int as n, (select count(*)::int from ag_shots where roll_id = $1 and member_id = $2) as mine from ag_shots where roll_id = $1", [roll.id, m.id]);
    emit(m.group_id, "shot", { rollId: roll.id, count: c.n, by: m.name, color: m.color });
    return { count: c.n, mine: c.mine, left: roll.shots_per_person - c.mine };
  });

  on("POST", "/api/rolls/:id/develop", async (r) => {
    const m = need(r);
    const roll = await rollFor(m, r.params.id);
    if (roll.host_id !== m.id) throw new HttpError(403, "Only whoever started the roll can develop it early.");
    if (roll.status === "developed") return { ok: true };
    await db.q("update ag_rolls set status = 'developed', developed_at = now() where id = $1", [roll.id]);
    emit(m.group_id, "developed", { rollId: roll.id, name: roll.name });
    notify(m.group_id, { title: `${roll.name} developed`, body: "Your prints are ready. Go see them.", url: `/#/roll/${roll.id}`, tag: `roll-${roll.id}` });
    return { ok: true };
  });

  on("GET", "/api/rolls/:id", async (r) => {
    const m = need(r);
    await developDue();
    const roll = await rollFor(m, r.params.id);
    const shooters = await db.q(
      "select a.name, a.color, count(*)::int as shots from ag_shots s join ag_members a on a.id = s.member_id where s.roll_id = $1 group by a.name, a.color order by shots desc",
      [roll.id],
    );
    const developed = roll.status === "developed";
    const shots = developed
      ? await db.q("select s.id, s.taken_at, s.member_id, a.name, a.color from ag_shots s join ag_members a on a.id = s.member_id where s.roll_id = $1 and not s.hidden order by s.taken_at", [roll.id])
      : [];
    const [count] = await db.q("select count(*)::int as n from ag_shots where roll_id = $1 and not hidden", [roll.id]);
    const comments = developed
      ? await db.q(
          `select c.id, c.shot_id, c.member_id, c.body, c.created_at, a.name, a.color from ag_comments c
             join ag_members a on a.id = c.member_id join ag_shots s on s.id = c.shot_id
            where s.roll_id = $1 order by c.created_at`,
          [roll.id],
        )
      : [];
    const reacts = await reactionsFor("shot", developed ? shots.map((s: any) => s.id) : [], m.id);
    const commentsFor = (sid: string) =>
      comments.filter((c) => c.shot_id === sid).map((c) => ({ id: c.id, body: c.body, at: c.created_at, by: c.name, color: c.color, mine: c.member_id === m.id }));
    return {
      id: roll.id, name: roll.name, status: roll.status, developsAt: roll.develops_at, developedAt: roll.developed_at, createdAt: roll.created_at,
      isHost: roll.host_id === m.id, count: count.n, shooters,
      shots: shots.map((s) => ({ id: s.id, url: `/api/shots/${s.id}`, takenAt: s.taken_at, by: s.name, color: s.color, mine: s.member_id === m.id, comments: commentsFor(s.id), reactions: reacts.get(s.id) })),
    };
  });

  // The seal: a shot's bytes are only served once its roll has developed.
  on("GET", "/api/shots/:id", async (r, res) => {
    const m = need(r);
    const [s] = await db.q(
      "select s.file_key, s.content_type, r.status from ag_shots s join ag_rolls r on r.id = s.roll_id where s.id = $1 and r.group_id = $2 and not s.hidden",
      [r.params.id, m.group_id],
    );
    if (!s) throw new HttpError(404, "Not found.");
    if (s.status !== "developed") throw new HttpError(403, "This roll hasn't developed yet.");
    const f = await storage.get(s.file_key);
    if (!f) throw new HttpError(404, "Not found.");
    res.writeHead(200, { "Content-Type": s.content_type, "Cache-Control": "private, max-age=86400", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "X-Content-Type-Options": "nosniff" });
    res.end(f.data);
    return undefined;
  });

  // Comments: only on developed photos in your own crew.
  on("POST", "/api/shots/:id/comments", async (r) => {
    const m = need(r);
    const body = String(r.body?.body ?? "").trim().replace(/\s+/g, " ");
    if (!body) throw new HttpError(400, "Write something first.");
    if (body.length > RULES.commentMax) throw new HttpError(400, `Keep it under ${RULES.commentMax} characters.`);
    const [s] = await db.q(
      `select s.id, s.roll_id, s.member_id, r.status, r.name as roll_name, a.user_id as owner_user from ag_shots s
         join ag_rolls r on r.id = s.roll_id join ag_members a on a.id = s.member_id
        where s.id = $1 and r.group_id = $2 and not s.hidden`,
      [r.params.id, m.group_id],
    );
    if (!s) throw new HttpError(404, "Photo not found.");
    if (s.status !== "developed") throw new HttpError(409, "You can comment once the roll develops.");
    const cid = id();
    await db.q("insert into ag_comments (id, shot_id, member_id, body) values ($1,$2,$3,$4)", [cid, s.id, m.id, body]);
    emit(m.group_id, "comment", { rollId: s.roll_id, shotId: s.id, by: m.name });
    if (s.member_id !== m.id && s.owner_user)
      notifyUser(s.owner_user, { title: `${m.name} commented on your photo`, body: body.length > 90 ? body.slice(0, 89) + "…" : body, url: `/#/roll/${s.roll_id}`, tag: `comment-${s.id}` });
    return { id: cid };
  });

  // React to a developed photo or a drop you've opened. Same emoji again (or none) takes it back.
  on("POST", "/api/reactions", async (r) => {
    const m = need(r);
    const kind = r.body?.kind, tid = String(r.body?.id ?? ""), emoji = r.body?.emoji ?? null;
    if (kind !== "shot" && kind !== "drop") throw new HttpError(400, "Unknown thing to react to.");
    if (emoji !== null && !RULES.reactions.includes(emoji)) throw new HttpError(400, "Pick one of the reactions.");
    let owner: string | null = null, url = "/#/map", what = "drop";
    if (kind === "shot") {
      const [s] = await db.q(
        `select s.id, s.roll_id, s.member_id, r.status from ag_shots s join ag_rolls r on r.id = s.roll_id
          where s.id = $1 and r.group_id = $2 and not s.hidden`,
        [tid, m.group_id],
      );
      if (!s) throw new HttpError(404, "Photo not found.");
      if (s.status !== "developed") throw new HttpError(409, "You can react once the roll develops.");
      owner = s.member_id; url = `/#/roll/${s.roll_id}`; what = "photo";
    } else {
      const [d] = await db.q(
        `select d.id, d.member_id, exists(select 1 from ag_drop_opens o where o.drop_id = d.id and o.member_id = $3) as opened
           from ag_drops d where d.id = $1 and d.group_id = $2`,
        [tid, m.group_id, m.id],
      );
      if (!d) throw new HttpError(404, "Drop not found.");
      if (d.member_id !== m.id && !d.opened) throw new HttpError(403, "Open the drop first.");
      owner = d.member_id;
    }
    const [had] = await db.q("select emoji from ag_reactions where kind = $1 and target_id = $2 and member_id = $3", [kind, tid, m.id]);
    if (emoji === null || had?.emoji === emoji) {
      await db.q("delete from ag_reactions where kind = $1 and target_id = $2 and member_id = $3", [kind, tid, m.id]);
    } else {
      await db.q(
        `insert into ag_reactions (kind, target_id, member_id, emoji) values ($1,$2,$3,$4)
           on conflict (kind, target_id, member_id) do update set emoji = excluded.emoji, created_at = now()`,
        [kind, tid, m.id, emoji],
      );
      if (!had && owner !== m.id) {
        const u = owner ? await userOf(owner) : null;
        if (u) notifyUser(u, { title: `${m.name} reacted ${emoji} to your ${what}`, body: "Tap to see it.", url, tag: `react-${tid}` });
      }
    }
    emit(m.group_id, "reaction", { kind, id: tid });
    return (await reactionsFor(kind, [tid], m.id)).get(tid);
  });

  on("DELETE", "/api/comments/:id", async (r) => {
    const m = need(r);
    const [c] = await db.q(
      `select c.id, c.member_id, s.roll_id, r.host_id from ag_comments c join ag_shots s on s.id = c.shot_id join ag_rolls r on r.id = s.roll_id
        where c.id = $1 and r.group_id = $2`,
      [r.params.id, m.group_id],
    );
    if (!c) throw new HttpError(404, "Comment not found.");
    if (c.member_id !== m.id && c.host_id !== m.id) throw new HttpError(403, "You can only delete your own comments.");
    await db.q("delete from ag_comments where id = $1", [c.id]);
    emit(m.group_id, "comment", { rollId: c.roll_id });
    return { ok: true };
  });

  on("DELETE", "/api/shots/:id", async (r) => {
    const m = need(r);
    const [s] = await db.q("select s.member_id, r.host_id, r.group_id from ag_shots s join ag_rolls r on r.id = s.roll_id where s.id = $1", [r.params.id]);
    if (!s || s.group_id !== m.group_id) throw new HttpError(404, "Not found.");
    if (s.member_id !== m.id && s.host_id !== m.id) throw new HttpError(403, "You can only remove your own shots.");
    await db.q("update ag_shots set hidden = true where id = $1", [r.params.id]);
    emit(m.group_id, "shot");
    return { ok: true };
  });

  // Drops
  on("POST", "/api/drops", async (r) => {
    const m = need(r);
    if (m.lat == null) throw new HttpError(400, "Turn on location so we know where to leave it.");
    const note = String(r.body.note ?? "").trim();
    if (!note) throw new HttpError(400, "Write something to leave here.");
    if (note.length > RULES.noteMax) throw new HttpError(400, `Keep it under ${RULES.noteMax} characters.`);
    const place = cleanName(r.body.place, 40);
    const did = id();
    let photoKey: string | null = null, photoType: string | null = null;
    const photo = String(r.body.photo ?? "");
    if (photo) {
      const match = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(photo);
      if (!match) throw new HttpError(400, "That photo didn't work.");
      photoType = match[1];
      photoKey = `drops/${m.group_id}/${did}.${photoType.split("/")[1]}`;
      await storage.put(photoKey, Buffer.from(match[2], "base64"), photoType);
    }
    const h = await nearestHaunt(m.group_id, m.lat, m.lng!);
    await db.q(
      "insert into ag_drops (id, group_id, member_id, note, place, lat, lng, photo_key, photo_type, haunt_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
      [did, m.group_id, m.id, note, place, m.lat, m.lng, photoKey, photoType, h?.id ?? null],
    );
    emit(m.group_id, "drop", { by: m.name, byId: m.id, place });
    notify(m.group_id, { title: `${m.name} left a drop`, body: `Somewhere at ${place}. Go there to open it.`, url: "/#/map", tag: `drop-${did}` }, r.u?.id);
    return { id: did };
  });

  on("POST", "/api/drops/:id/open", async (r) => {
    const m = need(r);
    const [d] = await db.q("select * from ag_drops where id = $1 and group_id = $2", [r.params.id, m.group_id]);
    if (!d) throw new HttpError(404, "Drop not found.");
    if (d.member_id !== m.id) {
      if (m.lat == null) throw new HttpError(400, "Turn on location to open drops.");
      const dist = meters(m.lat, m.lng!, d.lat, d.lng);
      if (dist > RULES.dropUnlockMeters) throw new HttpError(403, `You're ${Math.round(dist)} m away. Get within ${RULES.dropUnlockMeters} m to open it.`);
      const fresh = await db.q("insert into ag_drop_opens (drop_id, member_id) values ($1,$2) on conflict do nothing returning drop_id", [d.id, m.id]);
      if (fresh.length) {
        emit(m.group_id, "opened", { dropId: d.id, by: m.name, authorId: d.member_id, place: d.place });
        const author = await userOf(d.member_id);
        if (author) notifyUser(author, { title: `${m.name} found your drop`, body: `At ${d.place}.`, url: "/#/map", tag: `opened-${d.id}` });
      }
    }
    return { note: d.note, place: d.place, photo: d.photo_key ? `/api/drops/${d.id}/photo` : null };
  });

  on("GET", "/api/drops/:id/photo", async (r, res) => {
    const m = need(r);
    const [d] = await db.q(
      "select d.photo_key, d.photo_type, d.member_id, exists(select 1 from ag_drop_opens o where o.drop_id = d.id and o.member_id = $3) as opened from ag_drops d where d.id = $1 and d.group_id = $2",
      [r.params.id, m.group_id, m.id],
    );
    if (!d?.photo_key) throw new HttpError(404, "Not found.");
    if (d.member_id !== m.id && !d.opened) throw new HttpError(403, "Open this drop in person first.");
    const f = await storage.get(d.photo_key);
    if (!f) throw new HttpError(404, "Not found.");
    res.writeHead(200, { "Content-Type": d.photo_type, "Cache-Control": "private, max-age=86400" });
    res.end(f.data);
    return undefined;
  });

  on("DELETE", "/api/drops/:id", async (r) => {
    const m = need(r);
    const [d] = await db.q("delete from ag_drops where id = $1 and member_id = $2 returning photo_key", [r.params.id, m.id]);
    if (d) await db.q("delete from ag_reactions where kind = 'drop' and target_id = $1", [r.params.id]);
    if (!d) throw new HttpError(404, "Not found.");
    if (d.photo_key) await storage.del(d.photo_key).catch(() => {});
    emit(m.group_id, "drop");
    return { ok: true };
  });

  // Haunts
  on("POST", "/api/haunts/:id", async (r) => {
    const m = need(r);
    const name = cleanName(r.body.name, 40);
    const ok = await db.q("update ag_haunts set name = $1 where id = $2 and group_id = $3 returning id", [name, r.params.id, m.group_id]);
    if (!ok.length) throw new HttpError(404, "Not found.");
    emit(m.group_id, "haunt");
    return { ok: true };
  });

  // Projector (host's laptop on the big screen)
  on("GET", "/api/projector", async (r) => {
    const m = need(r);
    const s = await state(m);
    const base = ctx.publicUrl();
    const open = s.rolls.find((x: any) => x.status === "open") ?? null;
    return { ...s, joinUrl: `${base}/#/join/${s.group.code}`, venueJoinUrl: `${base}/#/join/${s.group.code}?venue=1`, activeRoll: open };
  });

  on("GET", "/api/events", async (r, res) => {
    const m = need(r);
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.write(`data: {"type":"hello"}\n\n`);
    const off = hub.add(m.group_id, { res, memberId: m.id });
    const ping = setInterval(() => res.write(": ping\n\n"), 25000);
    r.req.on("close", () => (off(), clearInterval(ping)));
    return undefined;
  });

  // Poll mode: everything that happened in your crew after event `after`.
  on("GET", "/api/live", async (r) => {
    const m = need(r);
    const after = Number(r.query.get("after") ?? "");
    if (!r.query.has("after") || !Number.isFinite(after) || after < 0) {
      const [last] = await db.q("select coalesce(max(id), 0)::text as id from ag_events where group_id = $1", [m.group_id]);
      return { events: [], last: Number(last.id) };
    }
    const rows = await db.q("select id::text as id, data from ag_events where group_id = $1 and id > $2 order by id limit 50", [m.group_id, after]);
    return { events: rows.map((e: any) => (typeof e.data === "string" ? JSON.parse(e.data) : e.data)), last: rows.length ? Number(rows[rows.length - 1].id) : after };
  });

  // ---------- http plumbing ----------
  const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".json": "application/json" };
  function serveStatic(pathname: string, res: http.ServerResponse) {
    if (!ctx.webDir) return false;
    const rel = pathname === "/" || !path.extname(pathname) ? "index.html" : pathname.slice(1);
    const file = path.resolve(ctx.webDir, rel);
    if (!file.startsWith(path.resolve(ctx.webDir) + path.sep) || !fs.existsSync(file)) return false;
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream", "Cache-Control": rel.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache" });
    fs.createReadStream(file).pipe(res);
    return true;
  }

  const timer = setInterval(() => developDue().catch(() => {}), 30000);
  timer.unref();

  const handle = async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://x");
    try {
      const route = routes.find((rt) => rt.method === req.method && rt.re.test(url.pathname));
      if (!route) {
        if (req.method === "GET" && !url.pathname.startsWith("/api/") && serveStatic(url.pathname, res)) return;
        throw new HttpError(404, "Not found.");
      }
      if (req.method !== "GET" && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw new HttpError(403, "Blocked.");
      const chunks: Buffer[] = [];
      let size = 0;
      if (req.method !== "GET") {
        for await (const c of req) {
          size += c.length;
          if (size > RULES.maxPhotoBytes + 1024 * 1024) throw new HttpError(413, "That photo is too big.");
          chunks.push(c);
        }
      }
      const raw = Buffer.concat(chunks);
      const isJson = String(req.headers["content-type"] ?? "").includes("json");
      let body: any = {};
      if (isJson && raw.length) {
        try { body = JSON.parse(raw.toString("utf8")); } catch { throw new HttpError(400, "Bad request."); }
      }
      const tok = /(?:^|;\s*)ag=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
      const grp = /(?:^|;\s*)agg=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
      const { u, m } = await resolve(tok, grp);
      if (route.auth && !m) throw new HttpError(401, "Join a crew first.");
      const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(route.re.exec(url.pathname)![i + 1])]));
      const out = await route.h({ u, m, body, raw, params, query: url.searchParams, req }, res);
      if (out !== undefined && !res.headersSent) {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(out));
      }
    } catch (err: any) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (res.headersSent) return void res.end();
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: status === 500 ? "Something went wrong. Try again." : err.message }));
    }
  };
  // Wait for background work (pushes, event log) to finish.
  return Object.assign(handle, { settle: () => Promise.all([...pending]) });
}
