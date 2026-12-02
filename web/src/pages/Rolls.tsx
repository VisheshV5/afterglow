import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, CalendarDays, Camera, ChevronLeft, ChevronRight, Download, Film, Lock, Sparkles, Trash2, X } from "lucide-react";
import { api, refresh, shortDate, toast, until, useLiveEvent, useNow } from "../lib";
import { Avatar, HereNow, Print } from "../ui";

export function Rolls({ world }: { world: any }) {
  useNow(30000);
  const [bump, setBump] = useState(0);
  useLiveEvent((e) => e.type === "shot" && setBump(Date.now()));
  const open = world.rolls.filter((r: any) => r.status === "open");
  const done = world.rolls.filter((r: any) => r.status === "developed");

  return (
    <div className="stack-lg">
      <div className="top"><h1 className="title">Rolls</h1></div>
      <HereNow world={world} />
      {open.map((r: any) => <LiveRoll key={r.id} roll={r} bump={bump} />)}
      {!open.length && (
        <div className="card mint stack" style={{ padding: 20 }}>
          <div className="h2">No roll going right now</div>
          <p className="muted small">Start one when you're out together. Everyone shoots into it, nobody sees anything until it develops.</p>
          <a className="btn" href="#/roll/new"><Camera size={20} />Start a roll</a>
        </div>
      )}
      {done.length > 0 && (
        <section className="stack">
          <h2 className="h2">Developed</h2>
          <div className="rolls">
            {done.map((r: any, i: number) => (
              <a key={r.id} className="roll-card" data-c={i % 5} href={`#/roll/${r.id}`}>
                <div className={`cover ${r.cover ? "" : "empty"}`}>{r.cover ? <img src={r.cover} alt="" loading="lazy" style={{ filter: "sepia(.14) saturate(1.18) contrast(1.06)" }} /> : <span><Film size={28} />No photos</span>}</div>
                <div className="n">{r.name}</div>
                <div className="tiny muted">{shortDate(r.developedAt ?? r.createdAt)} · {r.shots} photos</div>
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function LiveRoll({ roll, bump }: { roll: any; bump: number }) {
  const [busy, setBusy] = useState(false);
  const total = roll.perPerson ?? 27;
  const used = total - roll.left;
  async function develop() {
    if (!confirm(`Develop ${roll.name} now? Nobody can shoot into it after this.`)) return;
    setBusy(true);
    try {
      await api(`/api/rolls/${roll.id}/develop`, { body: {} });
      location.hash = `#/roll/${roll.id}`;
      refresh();
    } catch (e: any) {
      toast(e.message, "bad");
      setBusy(false);
    }
  }
  return (
    <div className="roll-hero stack">
      <div className="row between">
        <span className="name">{roll.name}</span>
        <span className="pill live" style={{ background: "rgba(155,233,168,.16)", color: "var(--mint)" }}>Rolling</span>
      </div>
      <div>
        <div key={bump} className={`count ${bump ? "bump" : ""}`}>{roll.shots}</div>
        <div className="sub">{roll.shots === 1 ? "shot" : "shots"} on the roll from {roll.shooters} {roll.shooters === 1 ? "person" : "people"}. Develops {until(roll.developsAt)}.</div>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <div className="tiny" style={{ color: "rgba(255,255,255,.72)" }}>Your shots: {used} of {total} used</div>
        <div className={`film ${total > 27 ? "long" : ""}`} aria-hidden="true">{Array.from({ length: total }, (_, i) => <i key={i} className={i < used ? "used" : ""} />)}</div>
      </div>
      <div className="row" style={{ gap: 8, position: "relative", zIndex: 1 }}>
        <button className="btn mint grow" onClick={() => (document.querySelector(".shutter") as HTMLButtonElement)?.click()} disabled={roll.left === 0}><Camera size={20} />Shoot</button>
        {roll.isHost && <button className="btn ghost" style={{ background: "transparent", color: "#fff", borderColor: "rgba(255,255,255,.3)" }} onClick={develop} disabled={busy}><Sparkles size={18} />Develop now</button>}
      </div>
    </div>
  );
}

const IDEAS = ["Friday night", "Birthday", "Game night", "Road trip", "Beach day", "Spring break"];
// Develop times, worked out on the phone so "morning" means the phone's own morning.
const morning = (daysAhead: number) => {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(10, 0, 0, 0);
  return d;
};
const inHours = (h: number) => new Date(Date.now() + h * 3600000);
const WHEN: { label: string; at: () => Date }[] = [
  { label: "In 1 hour", at: () => inHours(1) },
  { label: "In 3 hours", at: () => inHours(3) },
  { label: "Tomorrow morning", at: () => morning(new Date().getHours() < 4 ? 0 : 1) },
];
const TRIP: { label: string; at: () => Date }[] = [
  { label: "In 3 days", at: () => morning(3) },
  { label: "In a week", at: () => morning(7) },
  { label: "In 2 weeks", at: () => morning(14) },
];
const MAX_DAYS = 30;
// Mirrors the server: trips get more shots each.
const shotsFor = (at: Date) => {
  const days = (at.getTime() - Date.now()) / 86400000;
  return days <= 1.5 ? 27 : 27 * Math.min(4, 1 + Math.ceil(days / 4));
};
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function NewRoll({ world }: { world: any }) {
  const [name, setName] = useState("");
  const [when, setWhen] = useState("Tomorrow morning");
  const [date, setDate] = useState(() => ymd(morning(5)));
  const picked = when === "date" ? new Date(`${date}T10:00`) : [...WHEN, ...TRIP].find((w) => w.label === when)!.at();
  const valid = !isNaN(picked.getTime()) && picked.getTime() > Date.now() && picked.getTime() <= Date.now() + MAX_DAYS * 86400000;
  const chip = (w: { label: string }) => <button type="button" key={w.label} className="chip" aria-pressed={when === w.label} onClick={() => setWhen(w.label)}>{w.label}</button>;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("/api/rolls", { body: { name, developAt: picked.toISOString() } });
      toast("Roll started. Everyone can shoot now.", "good");
      location.hash = "#/roll";
      refresh();
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  }
  return (
    <form className="stack-lg" onSubmit={submit}>
      <div className="top"><a className="icon-btn" href="#/roll" aria-label="Back"><ArrowLeft size={20} /></a><span /></div>
      <div className="stack">
        <h1 className="title">Start a roll</h1>
        <p className="muted">Everyone in {world.group.name} can shoot into it. Nobody sees a single photo until it develops, not even their own.</p>
      </div>
      <div className="field">
        <label className="label" htmlFor="rn">What's tonight?</label>
        <input id="rn" className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} placeholder="Name the roll" />
        <div className="chips">{IDEAS.map((i) => <button type="button" key={i} className="chip" aria-pressed={name === i} onClick={() => setName(i)}>{i}</button>)}</div>
      </div>
      <div className="field">
        <span className="label">Develops</span>
        <div className="chips">{WHEN.map(chip)}</div>
        <span className="small muted" style={{ marginTop: 6 }}>Going away for a while?</span>
        <div className="chips">
          {TRIP.map(chip)}
          <button type="button" className="chip" aria-pressed={when === "date"} onClick={() => setWhen("date")}><CalendarDays size={16} style={{ verticalAlign: -3, marginRight: 6 }} />Pick a date</button>
        </div>
        {when === "date" && (
          <input type="date" className="input" aria-label="Develop on" value={date} min={ymd(morning(1))} max={ymd(morning(MAX_DAYS - 1))} onChange={(e) => setDate(e.target.value)} />
        )}
        <div className={`card develop-summary ${valid ? "" : "bad"}`}>
          {valid ? (
            <>
              <b>Develops {when.startsWith("In ") && picked.getTime() - Date.now() < 86400000 ? when.toLowerCase() : until(picked.toISOString())}</b>
              <span className="small muted">Everyone gets {shotsFor(picked)} shots. You can always develop it early.</span>
            </>
          ) : (
            <b>Pick a day within the next {MAX_DAYS} days.</b>
          )}
        </div>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <button className="btn block" disabled={busy || !name.trim() || !valid}><Camera size={20} />Start the roll</button>
    </form>
  );
}

export function Album({ id }: { id: string }) {
  const [roll, setRoll] = useState<any>(null);
  const [err, setErr] = useState("");
  const [view, setView] = useState<number | null>(null);
  const seenKey = `ag-seen-${id}`;
  const [fresh] = useState(() => !localStorage.getItem(seenKey));
  const load = () => api(`/api/rolls/${id}`).then(setRoll, (e) => setErr(e.message));
  useEffect(() => void load(), [id]);
  useLiveEvent((e) => (e.type === "developed" || e.type === "shot") && load());
  useEffect(() => {
    if (roll?.status === "developed") localStorage.setItem(seenKey, "1");
  }, [roll?.status]);
  useNow(30000);

  const back = <div className="top"><a className="icon-btn" href="#/roll" aria-label="Back"><ArrowLeft size={20} /></a><span /></div>;
  if (err) return <div className="stack-lg">{back}<div className="card stack"><div className="h2">Couldn't open this roll</div><p className="small muted">{err}</p></div></div>;
  if (!roll)
    return (
      <div className="stack-lg" aria-busy="true">
        {back}
        <div className="skeleton" style={{ height: 34, width: "60%" }} />
        <div className="prints">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ aspectRatio: "4 / 5.6" }} />)}</div>
      </div>
    );

  if (roll.status !== "developed")
    return (
      <div className="stack-lg">
        {back}
        <div className="lock-hero">
          <div className="big"><Lock size={40} /></div>
          <h1 className="title">{roll.name}</h1>
          <p className="muted">{roll.count} shots, sealed. Develops {until(roll.developsAt)}.</p>
        </div>
      </div>
    );

  const people = new Set(roll.shots.map((s: any) => s.by)).size;
  return (
    <div className="stack-lg">
      {back}
      <div className="stack" style={{ gap: 6 }}>
        <h1 className="title">{roll.name}</h1>
        <p className="muted">{shortDate(roll.developedAt)} · {roll.shots.length ? `${roll.shots.length} photos by ${people} ${people === 1 ? "person" : "people"}` : "No photos"}</p>
        <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 6 }}>
          {roll.shooters.map((s: any) => <span key={s.name} className="pill grey"><Avatar name={s.name} color={s.color} size="sm" />{s.name} · {s.shots}</span>)}
        </div>
      </div>
      {roll.shots.length === 0 && (
        <div className="card mint stack center" style={{ padding: 24 }}>
          <div className="h2">Nobody took a photo on this one</div>
          <p className="small muted">Next time, tap the big shutter button while the roll is open.</p>
          <a className="btn" href="#/roll/new"><Camera size={18} />Start a new roll</a>
        </div>
      )}
      <div className="prints">
        {roll.shots.map((s: any, i: number) => <Print key={s.id} id={s.id} src={s.url} date={s.takenAt} by={s.by} developing={fresh} delay={i * 180} onClick={() => setView(i)} />)}
      </div>
      {view != null && <Viewer shots={roll.shots} index={view} setIndex={setView} isHost={roll.isHost} onRemoved={load} />}
    </div>
  );
}

function Viewer({ shots, index, setIndex, isHost, onRemoved }: { shots: any[]; index: number; setIndex: (i: number | null) => void; isHost: boolean; onRemoved: () => void }) {
  const s = shots[index];
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIndex(null);
      if (e.key === "ArrowRight") setIndex(Math.min(shots.length - 1, index + 1));
      if (e.key === "ArrowLeft") setIndex(Math.max(0, index - 1));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [index, shots.length]);
  if (!s) return null;
  async function remove() {
    if (!confirm("Remove this photo from the roll for everyone?")) return;
    await api(`/api/shots/${s.id}`, { method: "DELETE" });
    toast("Removed.");
    setIndex(null);
    onRemoved();
  }
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label="Photo">
      <div className="bar">
        <button className="icon-btn" onClick={() => setIndex(null)} aria-label="Close"><X size={20} /></button>
        <span className="small" style={{ opacity: 0.8 }}>{index + 1} of {shots.length} · by {s.by}</span>
        <div className="row" style={{ gap: 8 }}>
          <a className="icon-btn" href={s.url} download={`afterglow-${index + 1}.jpg`} aria-label="Save photo"><Download size={18} /></a>
          {(s.mine || isHost) && <button className="icon-btn" onClick={remove} aria-label="Remove photo"><Trash2 size={18} /></button>}
        </div>
      </div>
      <Print id={s.id} src={s.url} date={s.takenAt} style={{ transform: "none" }} />
      <div className="row between">
        <button className="icon-btn" onClick={() => setIndex(Math.max(0, index - 1))} disabled={index === 0} aria-label="Previous"><ChevronLeft /></button>
        <button className="icon-btn" onClick={() => setIndex(Math.min(shots.length - 1, index + 1))} disabled={index === shots.length - 1} aria-label="Next"><ChevronRight /></button>
      </div>
    </div>
  );
}
