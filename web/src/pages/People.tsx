import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { ArrowRight, Bell, BellOff, CalendarDays, Camera, Check, ChevronDown, ChevronRight, Copy, Film, Ghost, Lock, LockOpen, LogOut, Mail, MapPin, Monitor, Pencil, Plus, QrCode, Share2, Smartphone } from "lucide-react";
import { api, distance, refresh, shortDate, toast, ago, usePushState, enablePush, disablePush } from "../lib";
import { Avatar, HereNow, Sheet } from "../ui";
import { LocPill } from "./Map";

export function Haunts({ world }: { world: any }) {
  const [edit, setEdit] = useState<any>(null);
  return (
    <div className="stack-lg">
      <div className="top"><h1 className="title">Haunts</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>The places {world.group.name} keeps coming back to. A visit counts when 3 or more of you are there, or someone starts a roll.</p>
      <HereNow world={world} />
      {world.haunts.length ? (
        <div className="stack">
          {world.haunts.map((h: any, i: number) => (
            <article key={h.id} className={`haunt-card ${i === 0 ? "first" : ""}`} data-c={i % 5}>
              <div className="haunt">
                <span className="rank"><span><b>{h.visits}</b><br /><small>{h.visits === 1 ? "visit" : "visits"}</small></span></span>
                <span className="grow">
                  <span className="nm">{h.name}</span>
                  <div className="meta">{[h.distance != null && `${distance(h.distance)} away`, `last together ${ago(h.lastVisit)}`].filter(Boolean).join(" · ")}</div>
                </span>
                <button className="icon-btn sm" onClick={() => setEdit(h)} aria-label={`Rename ${h.name}`}><Pencil size={15} /></button>
              </div>
              <HauntDetails h={h} world={world} />
            </article>
          ))}
        </div>
      ) : (
        <div className="card mint stack"><div className="h2">No haunts yet</div><p className="small muted">Start a roll or hang out with 2+ friends somewhere and it'll show up here.</p></div>
      )}
      {edit && <HauntSheet h={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

/** What happened at a haunt, shown right on the card: visits, drops and rolls. */
export function HauntDetails({ h, world, onGo, onDrop }: { h: any; world: any; onGo?: () => void; onDrop?: (id: string) => void }) {
  const drops = world.drops.filter((d: any) => d.hauntId === h.id);
  const rolls = world.rolls.filter((r: any) => r.hauntId === h.id);
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return (
    <div className="haunt-details">
      <div className="haunt-stats">
        <span className="stat sun"><CalendarDays size={14} />{onGo ? `${n(h.visits, "visit", "visits")} since` : "Coming here since"} {shortDate(h.firstVisit)}</span>
        {drops.length > 0 && <span className="stat sky"><Mail size={14} />{n(drops.length, "drop", "drops")}</span>}
        {rolls.length > 0 && <span className="stat pink"><Film size={14} />{n(rolls.length, "roll", "rolls")}</span>}
      </div>
      {drops.length > 0 && (
        <ul className="haunt-drops">
          {drops.map((d: any) => (
            <li key={d.id} className={`${d.unlocked ? "open" : ""} ${onDrop ? "tap" : ""}`} onClick={onDrop && (() => onDrop(d.id))} role={onDrop ? "button" : undefined} tabIndex={onDrop ? 0 : undefined}>
              {d.unlocked ? <LockOpen size={15} /> : <Lock size={15} />}
              <span className="grow">
                {d.unlocked && d.note ? <span className="note">“{d.note}”</span> : <span className="note">{d.canOpen ? "You’re here. Open it!" : "Sealed note"}</span>}
                <span className="by"> {d.mine ? "you" : d.author}, {ago(d.createdAt)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {rolls.length > 0 && (
        <div className="haunt-rolls">
          {rolls.map((r: any, i: number) => (
            <a key={r.id} href={`#/roll/${r.id}`} onClick={onGo} className="haunt-roll" data-c={(i + 1) % 5}>
              <span className="thumb">{r.cover ? <img src={r.cover} alt="" loading="lazy" /> : r.status === "open" ? <Camera size={18} /> : <Film size={18} />}</span>
              <span className="grow"><b>{r.name}</b><span className="tiny muted">{r.status === "open" ? "Rolling now" : `${r.shots} photos · ${shortDate(r.developedAt ?? r.createdAt)}`}</span></span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function HauntSheet({ h, onClose }: { h: any; onClose: () => void }) {
  const [name, setName] = useState(h.name);
  async function save() {
    try {
      await api(`/api/haunts/${h.id}`, { body: { name } });
      toast("Renamed.", "good");
      refresh();
      onClose();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  }
  return (
    <Sheet onClose={onClose} label={h.name}>
      <div className="stack-lg" style={{ paddingTop: 6 }}>
        <div className="stack" style={{ gap: 4 }}>
          <h2 className="title" style={{ fontSize: 28 }}>{h.name}</h2>
          <p className="muted">{h.visits} visits since {shortDate(h.firstVisit)}</p>
        </div>
        <div className="field">
          <label className="label" htmlFor="hn"><Pencil size={14} /> Rename</label>
          <input id="hn" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </div>
        <button className="btn" onClick={save} disabled={!name.trim() || name === h.name}>Save name</button>
      </div>
    </Sheet>
  );
}

export function Crew({ world, loc }: { world: any; loc: { status: string; start: () => void } }) {
  const [qr, setQr] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [sheet, setSheet] = useState<null | "crews" | "name" | "device">(null);
  const [push, setPush, checkPush] = usePushState();
  const link = `${location.origin}/#/join/${world.group.code}`;
  const crews: any[] = world.account?.crews ?? [];
  useEffect(() => {
    QRCode.toDataURL(link, { margin: 1, width: 520, color: { dark: "#0D1F14", light: "#FFFFFF" } }).then(setQr);
  }, [link]);

  async function share() {
    const text = `Join ${world.group.name} on Afterglow`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Afterglow", text, url: link });
      } catch {
        /* closed */
      }
    } else {
      await navigator.clipboard.writeText(link);
      toast("Invite link copied.", "good");
    }
  }
  async function ghost() {
    await api("/api/ghost", { body: { on: !world.me.ghost } });
    toast(world.me.ghost ? "You're visible to your crew again." : "Ghost mode on. Nobody can see where you are.");
    refresh();
  }
  async function togglePush() {
    try {
      if (push === "on") {
        await disablePush();
        toast("Notifications off on this phone.");
        checkPush();
      } else {
        const s = await enablePush();
        setPush(s);
        if (s === "on") toast("Notifications on. We'll tell you when rolls develop.", "good");
        else if (s === "blocked") toast("Notifications are blocked. Allow them for this site in your browser settings.", "bad");
      }
    } catch {
      toast("That didn't work. Try again.", "bad");
    }
  }
  async function leave() {
    const others = crews.length - 1;
    if (!confirm(`Leave ${world.group.name}? Your photos and drops in it will be deleted.${others ? "" : " This is your only crew, so your account goes too."}`)) return;
    const out = await api("/api/me", { method: "DELETE" });
    location.hash = out.crewsLeft ? "#/map" : "#/";
    await refresh();
    toast(`You left ${world.group.name}.`);
  }
  async function signOut() {
    if (!confirm("Sign out on this phone? You can sign back in with a code from another phone that's signed in.")) return;
    await disablePush().catch(() => {});
    await api("/api/logout", { body: {} });
    location.hash = "#/";
    location.reload();
  }
  async function setVenue() {
    try {
      await api("/api/group/venue", { body: {} });
      toast("Venue set to where you are. People who scan the venue code count as here.", "good");
      refresh();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  }

  const pushNote = push === "on" ? "On for this phone" : push === "blocked" ? "Blocked in browser settings" : push === "needs-install" ? "Add to Home Screen first" : push === "unsupported" ? "Needs https on this browser" : "Rolls developing, new drops, meetups";
  const sorted = [...world.members].sort((a, b) => Number(b.isMe) - Number(a.isMe) || Number(b.here) - Number(a.here) || (a.distance ?? 1e9) - (b.distance ?? 1e9));
  return (
    <div className="stack-lg">
      <div className="top">
        <button className="crew-switch" onClick={() => setSheet("crews")} aria-label={`${world.group.name}. Switch crew`}>
          <h1 className="title">{world.group.name}</h1>
          <ChevronDown size={22} />
        </button>
        <LocPill loc={loc} world={world} />
      </div>

      <div className="card mint stack" style={{ padding: 20 }}>
        <div className="row between">
          <div>
            <div className="label">Invite code</div>
            <div className="invite-code">{world.group.code}</div>
          </div>
          <button className="icon-btn" onClick={() => setShowQr(!showQr)} aria-label={showQr ? "Hide QR code" : "Show QR code"} aria-expanded={showQr}><QrCode size={20} /></button>
        </div>
        {showQr && qr && <img src={qr} alt={`QR code to join ${world.group.name}`} style={{ borderRadius: 14, width: "100%", maxWidth: 260, alignSelf: "center" }} />}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn grow" onClick={share}><Share2 size={18} />Invite friends</button>
          <button className="btn ghost" style={{ width: 52, padding: 0 }} onClick={() => navigator.clipboard.writeText(link).then(() => toast("Link copied.", "good"))} aria-label="Copy invite link"><Copy size={18} /></button>
        </div>
      </div>

      <section className="stack">
        <h2 className="h2">{world.members.length} {world.members.length === 1 ? "person" : "people"}</h2>
        {world.members.length === 1 && <p className="small muted">Just you so far. Send the invite link to your group chat.</p>}
        <div className="list">
          {sorted.map((m: any) => (
            <div key={m.id} className="item">
              <Avatar name={m.name} color={m.color} />
              <span className="grow">
                <b style={{ fontWeight: 700 }}>{m.name}{m.isMe && " (you)"}</b>
                <div className="small muted">{[m.isHost && "Started the crew", m.here ? "Here now" : m.isMe ? (world.me.ghost ? "Ghost mode" : "") : m.live ? (m.distance != null ? `${distance(m.distance)} away` : "Out and about") : "Not around"].filter(Boolean).join(" · ")}</div>
              </span>
              {m.here && <span className="pill live">Here</span>}
            </div>
          ))}
        </div>
      </section>

      <section className="stack">
        <h2 className="h2">You</h2>
        <div className="list">
          <button className="item" onClick={() => setSheet("name")}>
            <Avatar name={world.me.name} color={world.me.color} />
            <span className="grow"><b style={{ fontWeight: 700 }}>{world.me.name}</b><div className="small muted">Change your name</div></span>
            <Pencil size={18} className="chev" />
          </button>
          <button className="item" onClick={togglePush} role="switch" aria-checked={push === "on"} disabled={push === null}>
            {push === "on" ? <Bell size={22} /> : <BellOff size={22} />}
            <span className="grow"><b style={{ fontWeight: 700 }}>Notifications</b><div className="small muted">{pushNote}</div></span>
            <span className="switch" aria-checked={push === "on"} />
          </button>
          <button className="item" onClick={ghost} role="switch" aria-checked={world.me.ghost}>
            <Ghost size={22} />
            <span className="grow"><b style={{ fontWeight: 700 }}>Ghost mode</b><div className="small muted">Hide how far away you are</div></span>
            <span className="switch" aria-checked={world.me.ghost} />
          </button>
          <button className="item" onClick={() => setSheet("device")}>
            <Smartphone size={22} />
            <span className="grow"><b style={{ fontWeight: 700 }}>Sign in on another phone</b><div className="small muted">Get a one-time code</div></span>
          </button>
        </div>
      </section>

      {world.me.isHost && (
        <section className="stack">
          <h2 className="h2">Hosting</h2>
          <div className="list">
            <button className="item" onClick={setVenue}>
              <MapPin size={22} />
              <span className="grow"><b style={{ fontWeight: 700 }}>Set venue to here</b><div className="small muted">{world.group.hasVenue ? "Venue is set. Tap to move it to where you are" : "For events: scanning the venue code counts as being here"}</div></span>
            </button>
            <a className="item" href="#/screen">
              <Monitor size={22} />
              <span className="grow"><b style={{ fontWeight: 700 }}>Big screen mode</b><div className="small muted">Put the roll on a projector or TV</div></span>
            </a>
          </div>
        </section>
      )}

      <section className="stack">
        <button className="btn ghost" onClick={signOut}><LogOut size={18} />Sign out on this phone</button>
        <button className="btn danger" onClick={leave}>Leave {world.group.name}</button>
      </section>

      {sheet === "crews" && <CrewsSheet world={world} onClose={() => setSheet(null)} />}
      {sheet === "name" && <NameSheet world={world} onClose={() => setSheet(null)} />}
      {sheet === "device" && <DeviceSheet onClose={() => setSheet(null)} />}
    </div>
  );
}

function CrewsSheet({ world, onClose }: { world: any; onClose: () => void }) {
  const [code, setCode] = useState("");
  async function pick(c: any) {
    if (c.id === world.group.id) return onClose();
    await api("/api/switch", { body: { groupId: c.id } });
    onClose();
    location.hash = "#/map";
    await refresh();
    toast(`Switched to ${c.name}.`, "good");
  }
  return (
    <Sheet onClose={onClose} label="Your crews">
      <div className="stack-lg" style={{ paddingTop: 6 }}>
        <h2 className="title" style={{ fontSize: 28 }}>Your crews</h2>
        <div className="list">
          {world.account.crews.map((c: any) => (
            <button key={c.id} className="item" onClick={() => pick(c)} aria-current={c.id === world.group.id ? "true" : undefined}>
              <span className="crew-badge">{c.name.charAt(0).toUpperCase()}</span>
              <span className="grow"><b style={{ fontWeight: 700 }}>{c.name}</b><div className="small muted">{c.members} {c.members === 1 ? "person" : "people"}</div></span>
              {c.id === world.group.id ? <Check size={20} className="ok" /> : <ChevronRight size={20} className="chev" />}
            </button>
          ))}
        </div>
        <form className="row" onSubmit={(e) => (e.preventDefault(), code.trim() && (onClose(), (location.hash = `#/join/${code.trim().toUpperCase()}`)))}>
          <input className="input grow" placeholder="Join with an invite code" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" aria-label="Invite code" />
          <button className="btn" style={{ width: 54, padding: 0 }} aria-label="Join" disabled={!code.trim()}><ArrowRight /></button>
        </form>
        <a className="btn ghost" href="#/create" onClick={onClose}><Plus size={18} />Start another crew</a>
      </div>
    </Sheet>
  );
}

function NameSheet({ world, onClose }: { world: any; onClose: () => void }) {
  const [name, setName] = useState(world.me.name);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api("/api/me/name", { body: { name } });
      toast("Name updated in all your crews.", "good");
      refresh();
      onClose();
    } catch (err: any) {
      toast(err.message, "bad");
    }
  }
  return (
    <Sheet onClose={onClose} label="Change your name">
      <form className="stack-lg" style={{ paddingTop: 6 }} onSubmit={save}>
        <h2 className="title" style={{ fontSize: 28 }}>Your name</h2>
        <div className="field">
          <label className="label" htmlFor="yn">What do your friends call you?</label>
          <input id="yn" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoFocus />
        </div>
        <button className="btn" disabled={!name.trim() || name === world.me.name}>Save name</button>
      </form>
    </Sheet>
  );
}

function DeviceSheet({ onClose }: { onClose: () => void }) {
  const [c, setC] = useState<any>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api("/api/login-code", { body: {} })
      .then((c) => (setC(c), QRCode.toDataURL(c.url, { margin: 1, width: 440, color: { dark: "#0D1F14", light: "#FFFFFF" } })))
      .then(setQr, (e) => setErr(e.message));
  }, []);
  return (
    <Sheet onClose={onClose} label="Sign in on another phone">
      <div className="stack-lg" style={{ paddingTop: 6 }}>
        <div className="stack" style={{ gap: 6 }}>
          <h2 className="title" style={{ fontSize: 28 }}>Sign in on another phone</h2>
          <p className="muted">Scan this with the other phone's camera. Or open Afterglow there, tap <b>Sign in with a code</b>, and type the code.</p>
        </div>
        {err && <p className="error">{err}</p>}
        {c && (
          <div className="stack center" style={{ alignItems: "center" }}>
            {qr && <img src={qr} alt="QR code to sign in on another phone" style={{ width: 220, borderRadius: 14 }} />}
            <div className="invite-code" aria-label={`Code ${c.code.split("").join(" ")}`}>{c.code}</div>
            <p className="tiny muted">Works once, for 15 minutes. Only show it to yourself.</p>
          </div>
        )}
        {!c && !err && <div className="skeleton" style={{ height: 280 }} />}
      </div>
    </Sheet>
  );
}
