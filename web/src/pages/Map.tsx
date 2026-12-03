import { lazy, Suspense, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Check, ChevronRight, Film, ImagePlus, Lock, LockOpen, MapPin, Navigation, Plus, Trash2, UserPlus, X } from "lucide-react";
import { api, ago, blobToDataUrl, distance, flag, hash, refresh, shrink, toast, vibrate } from "../lib";
import { Avatar, HereNow, Reactions, Sheet } from "../ui";
import { HauntDetails } from "./People";

type Loc = { status: string; start: () => void };

// The street map loads on its own; phones that can't draw it (no WebGL) keep the radar.
const RealMap = lazy(() => import("./RealMap"));
const canDrawMap = (() => {
  let ok: boolean | null = null;
  return () => {
    if (ok === null) {
      try {
        const c = document.createElement("canvas");
        ok = !!(c.getContext("webgl2") || c.getContext("webgl"));
      } catch {
        ok = false;
      }
    }
    return ok;
  };
})();

// Position relative to me, in meters (east, north).
function rel(me: any, lat: number, lng: number) {
  const north = (lat - me.lat) * 111320;
  const east = (lng - me.lng) * 111320 * Math.cos((me.lat * Math.PI) / 180);
  return { east, north, d: Math.hypot(east, north) };
}

function Radar({ world, onPick }: { world: any; onPick: (k: string, id: string) => void }) {
  const me = world.me;
  const C = 200, R = 178;
  const items = useMemo(() => {
    if (me.lat == null) return null;
    const all = [
      ...world.haunts.map((h: any) => ({ kind: "haunt", id: h.id, ...rel(me, h.lat, h.lng), h })),
      ...world.drops.map((d: any) => ({ kind: "drop", id: d.id, ...rel(me, d.lat, d.lng), dr: d })),
    ];
    return all;
  }, [world, me.lat, me.lng]);
  if (!items) return null;
  // Rolls sit at the haunt they were started at (never at anyone's exact shot spot).
  const rollSpots = items
    .filter((i: any) => i.kind === "haunt")
    .map((h: any) => ({ h, rolls: world.rolls.filter((r: any) => r.hauntId === h.id) }))
    .filter((x: any) => x.rolls.length);
  const far = Math.min(20000, Math.max(400, ...items.map((i: any) => i.d * 1.12)));
  const k = (d: number) => (R * Math.log(1 + d / 30)) / Math.log(1 + far / 30);
  const pos = (i: any) => {
    // Something right where you're standing sits just outside your dot instead of under it.
    const r = Math.max(k(i.d), i.kind === "drop" ? 30 : 0);
    const a = i.d < 3 ? hash(i.id) * Math.PI * 2 : Math.atan2(i.north, i.east);
    return { x: C + r * Math.cos(a), y: C - r * Math.sin(a) };
  };
  const rings = [50, 250, 1000, 5000].filter((d) => d < far * 0.95);
  // Friends who are right here are in the green banner; the radar shows the ones out and about.
  const friends = world.members.filter((m: any) => !m.isMe && !m.here && m.live && m.distance != null && m.distance > 60).slice(0, 10);

  return (
    <div className="radar">
      <svg viewBox="0 0 400 400" role="img" aria-label="Map of drops and haunts around you">
        {rings.map((d) => (
          <g key={d}>
            <circle className="ring" cx={C} cy={C} r={k(d)} />
            <text className="ring-label" x={C + 4} y={C - k(d) - 4}>{distance(d)}</text>
          </g>
        ))}
        {items.filter((i: any) => i.kind === "haunt").map((i: any) => {
          const p = pos(i);
          const label = i.h.name.length > 16 ? i.h.name.slice(0, 15) + "…" : i.h.name;
          const w = 16 + label.length * 6.3;
          const below = p.y < 360;
          return (
            <g key={i.id} className="pin" onClick={() => onPick("haunt", i.id)} transform={`translate(${p.x},${p.y})`}>
              <circle r="7" fill="#FFC22E" stroke="#fff" strokeWidth="2" />
              <g transform={`translate(${Math.max(-p.x + w / 2 + 2, Math.min(400 - p.x - w / 2 - 2, 0))},${below ? 26 : -26})`}>
                <rect x={-w / 2} y={-10} width={w} height={20} rx={10} fill="#FFF4CF" stroke="#FFDF85" strokeWidth="1.2" />
                <text x={0} y={4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#6E4A00">{label}</text>
              </g>
            </g>
          );
        })}
        {items.filter((i: any) => i.kind === "drop").map((i: any) => {
          const p = pos(i), d = i.dr;
          const fill = d.unlocked ? "#2DA44E" : d.canOpen ? "#2DA44E" : "#fff";
          return (
            <g key={i.id} className="pin" onClick={() => onPick("drop", i.id)} transform={`translate(${p.x},${p.y})`}>
              {d.canOpen && <circle r="13" className="me-pulse" />}
              <circle r="13" fill={fill} stroke={d.unlocked || d.canOpen ? "#fff" : "#2F9BFF"} strokeWidth="2.5" />
              {!d.unlocked && <path d="M-4 -1v-3a4 4 0 0 1 8 0v3M-5.5 -1h11v7h-11z" fill="none" stroke={d.canOpen ? "#fff" : "#0B4A85"} strokeWidth="1.8" strokeLinejoin="round" />}
              {d.unlocked && <circle r="4" fill="#fff" />}
            </g>
          );
        })}
        {rollSpots.map(({ h, rolls }) => {
          const p = pos(h);
          const open = rolls.some((r: any) => r.status === "open");
          return (
            <g key={"r" + h.id} className="pin" onClick={() => onPick("rolls", h.id)} transform={`translate(${Math.min(388, p.x + 27)},${p.y})`} aria-label={`${rolls.length} ${rolls.length === 1 ? "roll" : "rolls"} at ${h.h.name}`}>
              {open && <circle r="12" className="roll-pulse" />}
              <circle r="12" fill={open ? "#FF4F8B" : "#FFE5EE"} stroke={open ? "#fff" : "#FF4F8B"} strokeWidth="2.2" />
              <rect x="-5.5" y="-4.5" width="11" height="9" rx="1.6" fill="none" stroke={open ? "#fff" : "#8A1240"} strokeWidth="1.6" />
              <path d="M-2 -4.5v9M2 -4.5v9" stroke={open ? "#fff" : "#8A1240"} strokeWidth="1.2" />
              {rolls.length > 1 && (
                <g transform="translate(10,-9)">
                  <circle r="7" fill="#8A1240" stroke="#fff" strokeWidth="1.5" />
                  <text y="3" textAnchor="middle" fontSize="9" fontWeight="800" fill="#fff">{rolls.length}</text>
                </g>
              )}
            </g>
          );
        })}
        {friends.map((m: any, idx: number) => {
          // Friends' exact spots aren't sent; place them on their distance ring, spread out.
          const r = k(m.distance), a = (idx * 2.4) % (Math.PI * 2);
          return (
            <g key={m.id} transform={`translate(${C + r * Math.cos(a)},${C - r * Math.sin(a)})`}>
              <circle r="12" fill={m.color} stroke="#fff" strokeWidth="2.5" />
              <text y="4.5" textAnchor="middle" fontSize="12" fontWeight="800" fill="#fff">{m.name.charAt(0)}</text>
            </g>
          );
        })}
        <circle cx={C} cy={C} r="14" className="me-pulse" />
        <circle cx={C} cy={C} r="11" fill="#2DA44E" stroke="#fff" strokeWidth="3.5" />
      </svg>
    </div>
  );
}

export function MapPage({ world, loc }: { world: any; loc: Loc }) {
  const [pick, setPick] = useState<{ k: string; id: string } | null>(null);
  const hasLoc = world.me.lat != null;
  const drops = [...world.drops].sort((a, b) => Number(b.canOpen) - Number(a.canOpen) || Number(a.unlocked) - Number(b.unlocked) || (a.distance ?? 1e9) - (b.distance ?? 1e9));
  const ready = drops.filter((d) => d.canOpen).length;

  return (
    <div className="stack-lg">
      <div className="top">
        <div className="group"><b>{world.group.name}</b></div>
        <LocPill loc={loc} world={world} />
      </div>
      <HereNow world={world} />
      <GettingStarted world={world} />
      {!hasLoc && <LocationCard loc={loc} />}
      {hasLoc && (
        <>
          {canDrawMap() ? (
            <Suspense fallback={<div className="realmap skeleton" />}>
              <RealMap world={world} onPick={(k, id) => setPick({ k, id })} />
            </Suspense>
          ) : (
            <Radar world={world} onPick={(k, id) => setPick({ k, id })} />
          )}
          {canDrawMap() ? (
            // The key uses the same shapes as the map, so each one reads at a glance.
            <div className="legend map-key">
              <span><i className="key-me" />You</span>
              <span><i className="mk-haunt-name key" />Haunt</span>
              <span><i className="mk-badge drop key"><Lock size={12} strokeWidth={2.6} /></i>Sealed drop</span>
              <span><i className="mk-badge drop open key"><LockOpen size={12} strokeWidth={2.6} /></i>Can open / opened</span>
              <span><i className="mk-badge roll key"><Film size={12} strokeWidth={2.6} /></i>Roll</span>
            </div>
          ) : (
            <div className="legend">
              <span><i className="dot" style={{ background: "#fff", border: "2px solid #2F9BFF" }} />Locked drop</span>
              <span><i className="dot" style={{ background: "#2DA44E" }} />Opened</span>
              <span><i className="dot" style={{ background: "#FFC22E" }} />Haunt</span>
              {world.rolls.some((r: any) => r.hauntId) && <span><i className="dot" style={{ background: "#FF4F8B" }} />Roll</span>}
            </div>
          )}
        </>
      )}
      <a className="btn block" href="#/drop/new"><Plus size={20} />Leave a drop here</a>
      <section className="stack">
        <div className="row between">
          <h2 className="h2">Drops</h2>
          {ready > 0 && <span className="pill live">{ready} you can open</span>}
        </div>
        {drops.length ? (
          <div className="list">
            {drops.map((d, i) => (
              <button key={d.id} className="item" onClick={() => setPick({ k: "drop", id: d.id })}>
                <span className={`drop-icon ${d.unlocked ? "open" : d.canOpen ? "ready" : "locked"}`} data-c={d.unlocked || d.canOpen ? undefined : (i % 4) + 1}>{d.unlocked ? <LockOpen size={20} /> : <Lock size={20} />}</span>
                <span className="grow">
                  <b style={{ fontWeight: 700 }}>{d.place}</b>
                  <div className="small muted">{d.mine ? "You left this" : `From ${d.author}`} · {d.canOpen ? "You're here. Open it!" : d.unlocked ? `${d.opens} opened` : distance(d.distance) ? `${distance(d.distance)} away` : "Location off"}</div>
                </span>
                <ChevronRight className="chev" size={20} />
              </button>
            ))}
          </div>
        ) : (
          <p className="muted small">No drops yet. Leave the first one somewhere that matters.</p>
        )}
      </section>
      {pick?.k === "drop" && <DropSheet drop={world.drops.find((d: any) => d.id === pick.id)} onClose={() => setPick(null)} />}
      {(pick?.k === "haunt" || pick?.k === "rolls") && (() => {
        const h = world.haunts.find((x: any) => x.id === pick.id);
        return h ? (
          <Sheet onClose={() => setPick(null)} label={h.name}>
            <div className="stack-lg" style={{ paddingTop: 6 }}>
              <div className="stack" style={{ gap: 4 }}>
                <h2 className="title" style={{ fontSize: 26 }}>{h.name}</h2>
                <p className="muted">{distance(h.distance)} away · last together {ago(h.lastVisit)}</p>
              </div>
              <HauntDetails h={h} world={world} onGo={() => setPick(null)} onDrop={(id) => setPick({ k: "drop", id })} />
              <a className="btn ghost" href="#/haunts" onClick={() => setPick(null)}>See all haunts</a>
            </div>
          </Sheet>
        ) : null;
      })()}
    </div>
  );
}

export function LocPill({ loc, world }: { loc: Loc; world: any }) {
  if (world.me.ghost) return <a className="pill grey" href="#/crew">Ghost mode</a>;
  if (loc.status === "on") return <span className="pill live">Location on</span>;
  if (loc.status === "venue") return <span className="pill live">At the venue</span>;
  if (loc.status === "asking") return <span className="pill grey">Finding you…</span>;
  // We have a spot from earlier but aren't tracking right now: say so, and offer to refresh it.
  if (world.me.lat != null) return <button className="pill" onClick={loc.start}><Navigation size={14} />Last spot</button>;
  return <button className="pill grey" onClick={loc.start}><Navigation size={14} />Location off</button>;
}

// A new crew's first three things to do. Goes away once they're done (or dismissed).
function GettingStarted({ world }: { world: any }) {
  const key = `start-${world.group.id}`;
  const [hidden, setHidden] = useState(flag.get(key));
  const steps = [
    { done: world.members.length > 1, label: "Invite your friends", sub: "Send the link to the group chat", href: "#/crew", icon: <UserPlus size={18} /> },
    { done: world.rolls.length > 0, label: "Start your first roll", sub: "Everyone shoots, it develops tomorrow", href: "#/roll/new", icon: <Film size={18} /> },
    { done: world.drops.some((d: any) => d.mine), label: "Leave a drop", sub: "A note only friends here can open", href: "#/drop/new", icon: <MapPin size={18} /> },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (hidden || left === 0 || world.rolls.some((r: any) => r.status === "developed")) return null;
  return (
    <section className="card start stack" aria-label="Getting started">
      <div className="row between">
        <div className="h2">Get {world.group.name} going</div>
        <button className="icon-btn sm" onClick={() => (flag.set(key), setHidden(true))} aria-label="Hide getting started"><X size={16} /></button>
      </div>
      <div className="steps">
        {steps.map((s) => (
          <a key={s.label} href={s.href} className={`step ${s.done ? "done" : ""}`}>
            <span className="step-check">{s.done ? <Check size={16} strokeWidth={3} /> : s.icon}</span>
            <span className="grow"><b>{s.label}</b><span className="small muted">{s.sub}</span></span>
            {!s.done && <ChevronRight size={18} className="chev" />}
          </a>
        ))}
      </div>
    </section>
  );
}

export function LocationCard({ loc }: { loc: Loc }) {
  return (
    <div className="card mint stack" style={{ padding: 20 }}>
      <div className="h2">See what's around you</div>
      <p className="small muted">Drops only open when you're standing there, so Afterglow needs your location while the app is open. Never in the background, and friends only ever see how far away you are.</p>
      {loc.status === "denied" ? (
        <p className="small error">Location is blocked. Turn it on for this site in your browser settings{window.isSecureContext ? "" : " (this link needs https for GPS; scanning the venue code works too)"}.</p>
      ) : (
        <button className="btn" onClick={loc.start}><Navigation size={18} />Turn on location</button>
      )}
    </div>
  );
}

function DropSheet({ drop, onClose }: { drop: any; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [justOpened, setJustOpened] = useState(false);
  if (!drop) return null;
  async function open() {
    setBusy(true);
    try {
      await api(`/api/drops/${drop.id}/open`, { body: {} });
      vibrate(40);
      setJustOpened(true);
      await refresh();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!confirm("Delete this drop for everyone?")) return;
    await api(`/api/drops/${drop.id}`, { method: "DELETE" });
    onClose();
    refresh();
  }
  return (
    <Sheet onClose={onClose} label={`Drop at ${drop.place}`}>
      {drop.unlocked ? (
        <div className="stack-lg" style={{ paddingTop: 8 }}>
          <div className="row"><MapPin size={18} className="muted" /><b>{drop.place}</b></div>
          <div className="note-card" style={justOpened ? { animation: "reveal .55s cubic-bezier(.2,.9,.3,1.25)" } : undefined}>
            {drop.note}
            {drop.photo && <img src={drop.photo} alt="" style={{ marginTop: 14, borderRadius: 6 }} />}
            <div className="from">— {drop.mine ? "you" : drop.author}, {ago(drop.createdAt)}</div>
          </div>
          <Reactions kind="drop" id={drop.id} value={drop.reactions} onChange={refresh} />
          <p className="small muted center">{drop.opens ? `${drop.opens} ${drop.opens === 1 ? "friend has" : "friends have"} found this` : "Nobody's found it yet"}</p>
          {drop.mine && <button className="btn danger" onClick={remove}><Trash2 size={18} />Delete drop</button>}
        </div>
      ) : (
        <div className="stack-lg">
          <div className="lock-hero">
            <div className="big"><Lock size={40} /></div>
            <div className="dist">{drop.canOpen ? "You're here" : drop.distance != null ? distance(drop.distance) : "?"}</div>
            <p className="muted">{drop.canOpen ? `${drop.author} left something at ${drop.place}.` : `${drop.author} left something at ${drop.place}. Go there to open it.`}</p>
          </div>
          <button className="btn block" onClick={open} disabled={!drop.canOpen || busy}>{drop.canOpen ? <><LockOpen size={20} />Open it</> : "Get within 50 m to open"}</button>
          <div className="row" style={{ justifyContent: "center" }}><Avatar name={drop.author} color={drop.authorColor} size="sm" /><span className="small muted">Left {ago(drop.createdAt)}</span></div>
        </div>
      )}
    </Sheet>
  );
}

export function NewDrop({ world, loc }: { world: any; loc: Loc }) {
  const nearest = world.haunts.filter((h: any) => h.distance != null && h.distance <= 150).sort((a: any, b: any) => a.distance - b.distance)[0];
  const [place, setPlace] = useState(nearest?.name ?? "");
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const max = world.rules.noteMax;

  async function addPhoto(f: File | undefined) {
    if (!f) return;
    setPhoto(await blobToDataUrl(await shrink(f, 1200, 0.8)));
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("/api/drops", { body: { place, note, photo } });
      vibrate(30);
      toast(`Dropped at ${place}. Friends have to come here to open it.`, "good");
      location.hash = "#/map";
      refresh();
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  }
  const back = <div className="top"><a className="icon-btn" href="#/map" aria-label="Back"><ArrowLeft size={20} /></a><span /></div>;
  if (world.me.lat == null) return <div className="stack-lg">{back}<h1 className="title">Leave a drop</h1><LocationCard loc={loc} /></div>;
  return (
    <form className="stack-lg" onSubmit={submit}>
      {back}
      <div className="stack">
        <h1 className="title">Leave a drop</h1>
        <p className="muted">It stays pinned right here. Friends can only read it when they're standing within 50 m.</p>
      </div>
      <div className="field">
        <label className="label" htmlFor="pl">Where are you?</label>
        <input id="pl" className="input" value={place} onChange={(e) => setPlace(e.target.value)} required maxLength={40} placeholder="Joe's Pizza, the big tree, room 214…" />
      </div>
      <div className="field">
        <label className="label" htmlFor="nt">Your note</label>
        <textarea id="nt" className="textarea" value={note} onChange={(e) => setNote(e.target.value.slice(0, max))} required placeholder="A secret, a tip, an inside joke…" />
        <span className={`tiny ${note.length > max - 20 ? "error" : "muted"}`} style={{ alignSelf: "flex-end" }}>{note.length}/{max}</span>
      </div>
      {photo ? (
        <div style={{ position: "relative" }}>
          <img src={photo} alt="" style={{ borderRadius: 16, maxHeight: 240, width: "100%", objectFit: "cover" }} />
          <button type="button" className="icon-btn" style={{ position: "absolute", top: 10, right: 10 }} onClick={() => setPhoto(null)} aria-label="Remove photo"><Trash2 size={18} /></button>
        </div>
      ) : (
        <button type="button" className="btn ghost" onClick={() => file.current?.click()}><ImagePlus size={20} />Add a photo</button>
      )}
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => addPhoto(e.target.files?.[0])} />
      {err && <p className="error" role="alert">{err}</p>}
      <button className="btn block" disabled={busy || !note.trim() || !place.trim()}><MapPin size={20} />Drop it here</button>
    </form>
  );
}
