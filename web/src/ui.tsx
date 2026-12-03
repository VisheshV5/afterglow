import { useEffect, useRef, useState, type ReactNode } from "react";
import QRCode from "qrcode";
import { Map as MapIcon, Film, MapPin, Users, Camera, X, Sparkles, Lock, LockOpen } from "lucide-react";
import { api, hash, onToast, refresh, shotTime, shrink, stamp, toast, useLiveEvent, vibrate } from "./lib";

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <span className="logo">
      <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
        <rect width="512" height="512" rx="116" fill="#2DA44E" />
        <circle cx="256" cy="268" r="132" fill="#9BE9A8" />
        <circle cx="256" cy="268" r="78" fill="#0D1F14" />
        <circle cx="286" cy="240" r="22" fill="#DAFBE1" />
        <rect x="330" y="96" width="76" height="40" rx="14" fill="#DAFBE1" />
      </svg>
      Afterglow
    </span>
  );
}

export function Avatar({ name, color, size }: { name: string; color: string; size?: "sm" | "lg" }) {
  return (
    <span className={`avatar ${size ?? ""}`} style={{ background: color }} aria-hidden="true">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

export function Avatars({ people, max = 5 }: { people: { name: string; color: string }[]; max?: number }) {
  return (
    <span className="avatars">
      {people.slice(0, max).map((p, i) => <Avatar key={i} name={p.name} color={p.color} size="sm" />)}
    </span>
  );
}

// A film print: warm grade, grain, vignette, an occasional light leak, the orange date stamp.
export function Print({ id, src, date, by, developing, delay = 0, onClick, style, chips }: { id: string; src: string; date: string; by?: string; developing?: boolean; delay?: number; onClick?: () => void; style?: React.CSSProperties; chips?: ReactNode }) {
  const h = hash(id);
  const leak = h > 0.62;
  const corner = h > 0.81 ? "100% 0%" : "0% 100%";
  const tilt = (hash(id + "t") - 0.5) * 4;
  const Tag = onClick ? "button" : "div";
  return (
    <Tag className={`print ${developing ? "developing" : ""}`} onClick={onClick} style={{ transform: `rotate(${tilt}deg)`, ...style }} aria-label={onClick ? `Photo${by ? ` by ${by}` : ""}, ${shotTime(date)}` : undefined}>
      <div className="frame">
        <img src={src} alt="" loading="lazy" style={developing ? { animationDelay: `${delay}ms` } : undefined} />
        {leak && <div className="leak" style={{ background: `radial-gradient(circle at ${corner}, rgba(255,120,60,0.75), rgba(255,60,90,0.35) 28%, transparent 55%)` }} />}
        <span className="date">{stamp(date)}</span>
      </div>
      {chips && <span className="print-chips">{chips}</span>}
      <span className="caption">
        {by && <span className="by">{by}</span>}
        <time className="when" dateTime={date}>{shotTime(date)}</time>
      </span>
    </Tag>
  );
}

export function Sheet({ onClose, children, label }: { onClose: () => void; children: ReactNode; label: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", k);
      document.body.style.overflow = "";
    };
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={label}>
        <div className="grab" />
        <button className="icon-btn" style={{ position: "absolute", right: 16, top: 14 }} onClick={onClose} aria-label="Close"><X size={20} /></button>
        {children}
      </div>
    </>
  );
}

export function Toaster() {
  const [items, setItems] = useState<{ id: number; text: string; tone?: string }[]>([]);
  useEffect(
    () =>
      onToast((t) => {
        setItems((s) => [...s.slice(-2), t]);
        setTimeout(() => setItems((s) => s.filter((x) => x.id !== t.id)), 2800);
      }),
    [],
  );
  return (
    <div className="toasts" aria-live="polite">
      {items.map((t) => <div key={t.id} className={`toast ${t.tone ?? ""}`}>{t.text}</div>)}
    </div>
  );
}

let flashSet: ((n: number) => void) | null = null;
export function flash() {
  flashSet?.(Date.now());
}
export function Flash() {
  const [k, setK] = useState(0);
  flashSet = setK;
  return k ? <div key={k} className="flash" /> : null;
}

// The shutter: one tap opens the camera and the shot goes straight into the open roll.
export function Nav({ view, world }: { view: string; world: any }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const open = world.rolls.find((r: any) => r.status === "open");
  const tab = (href: string, label: string, icon: ReactNode, match: string[], tone: string) => (
    <a href={href} data-tone={tone} aria-current={match.includes(view) ? "page" : undefined}>
      <span className="nav-blob">{icon}</span>
      {label}
    </a>
  );

  async function shoot(files: FileList | null) {
    const file = files?.[0];
    if (!file || !open) return;
    setBusy(true);
    flash();
    vibrate(22);
    try {
      const out = await api(`/api/rolls/${open.id}/shots`, { raw: await shrink(file) });
      toast(out.left > 0 ? `Shot ${out.mine} on ${open.name}. ${out.left} left.` : `That was your last shot on ${open.name}.`, "good");
      refresh();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <nav className="nav" aria-label="Main">
      {tab("#/map", "Map", <MapIcon size={24} />, ["map", "drop"], "sky")}
      {tab("#/roll", "Rolls", <Film size={24} />, ["roll", "album"], "pink")}
      <button
        className={`shutter ${open ? "" : "idle"}`}
        disabled={busy}
        aria-label={open ? `Take a photo for ${open.name}` : "Start a roll"}
        onClick={() => (open ? (open.left > 0 ? input.current?.click() : toast(`You've used all your shots on ${open.name}.`)) : (location.hash = "#/roll/new"))}
      >
        <Camera size={30} strokeWidth={2.2} />
        {open && <span className="count">{open.left}</span>}
      </button>
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => shoot(e.target.files)} />
      {tab("#/haunts", "Haunts", <MapPin size={24} />, ["haunts"], "sun")}
      {tab("#/crew", "Crew", <Users size={24} />, ["crew"], "lilac")}
    </nav>
  );
}

export function HereNow({ world }: { world: any }) {
  const h = world.hereNow;
  if (!h) return null;
  const people = world.members.filter((m: any) => m.here && !m.isMe);
  return (
    <div className="here" role="status">
      <Avatars people={people} max={4} />
      <div className="grow">
        <b>{h.count} of you are {h.place ? `at ${h.place}` : "together"}</b>
        <div className="small" style={{ opacity: 0.85 }}>{h.includesMe ? "You're here too. Start a roll?" : "Go say hi."}</div>
      </div>
    </div>
  );
}

// Something just happened in the crew: a banner that drops in from the top. Tap to go there.
type News = { id: number; icon: ReactNode; title: string; body: string; href: string; tone?: "dark" };
export function LiveBanner({ world }: { world: any }) {
  const [news, setNews] = useState<News | null>(null);
  const meId = world.me.id;
  useLiveEvent((e) => {
    let n: Omit<News, "id"> | null = null;
    if (e.type === "developed") n = { icon: <Sparkles size={20} />, title: `${e.name ?? "Your roll"} developed`, body: "The prints are ready. Tap to see them.", href: `#/roll/${e.rollId}`, tone: "dark" };
    else if (e.type === "roll" && e.byId !== meId) n = { icon: <Film size={20} />, title: `${e.by} started a roll`, body: `${e.name ?? "It"} is open. Tap the shutter to shoot.`, href: `#/roll/${e.rollId}` };
    else if (e.type === "drop" && e.byId && e.byId !== meId) n = { icon: <Lock size={20} />, title: `${e.by} left a drop`, body: `At ${e.place}. Go there to open it.`, href: "#/map" };
    else if (e.type === "opened" && e.authorId === meId) n = { icon: <LockOpen size={20} />, title: `${e.by} found your drop`, body: `At ${e.place}.`, href: "#/map" };
    if (!n) return;
    vibrate(30);
    setNews({ ...n, id: Date.now() });
  });
  useEffect(() => {
    if (!news) return;
    const t = setTimeout(() => setNews(null), 6000);
    return () => clearTimeout(t);
  }, [news]);
  if (!news) return null;
  return (
    <a key={news.id} className={`banner ${news.tone ?? ""}`} href={news.href} onClick={() => setNews(null)} role="status">
      <span className="banner-icon">{news.icon}</span>
      <span className="grow"><b>{news.title}</b><span className="small">{news.body}</span></span>
    </a>
  );
}

// On a laptop the app sits in a phone-sized column; the space beside it says how to get it on a phone.
export function DesktopAside() {
  const [qr, setQr] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!matchMedia("(min-width: 960px)").matches) return;
    api("/api/health").then((h) => {
      const u = (h.url || location.origin) + "/";
      setUrl(u.replace(/^https?:\/\//, "").replace(/\/$/, ""));
      return QRCode.toDataURL(u, { margin: 1, width: 360, color: { dark: "#0D1F14", light: "#FFFFFF" } });
    }).then(setQr, () => {});
  }, []);
  return (
    <aside className="aside" aria-label="Get Afterglow on your phone">
      <Logo size={36} />
      <h2 className="aside-title">Made for the phone in your pocket.</h2>
      <p className="muted">Scan this to open Afterglow on your phone, then add it to your home screen. Your crew, your rolls and your drops come with you.</p>
      {qr && (
        <div className="aside-qr">
          <img src={qr} alt="QR code to open Afterglow on your phone" />
          <span className="tiny muted">{url}</span>
        </div>
      )}
    </aside>
  );
}

export const REACTIONS = ["❤️", "😂", "🔥", "😮", "🥹"];

// A row of reactions under a photo or drop. Tap one to react, tap it again to take it back.
export function Reactions({ kind, id, value, onChange }: { kind: "shot" | "drop"; id: string; value?: { counts: Record<string, number>; mine: string | null } | null; onChange?: () => void }) {
  const [v, setV] = useState(value ?? { counts: {}, mine: null });
  useEffect(() => setV(value ?? { counts: {}, mine: null }), [JSON.stringify(value), id]);
  async function react(e: string) {
    const counts = { ...v.counts };
    if (v.mine) counts[v.mine] = Math.max(0, (counts[v.mine] ?? 1) - 1);
    const mine = v.mine === e ? null : e;
    if (mine) counts[mine] = (counts[mine] ?? 0) + 1;
    setV({ counts, mine });
    vibrate(10);
    try {
      setV(await api("/api/reactions", { body: { kind, id, emoji: e } }));
      onChange?.();
    } catch (err: any) {
      setV(v);
      toast(err.message, "bad");
    }
  }
  return (
    <div className="reacts" role="group" aria-label="Reactions">
      {REACTIONS.map((e) => {
        const n = v.counts[e] ?? 0;
        return (
          <button key={e} type="button" className={`react ${v.mine === e ? "on" : ""}`} aria-pressed={v.mine === e} aria-label={`${e} ${n}`} onClick={() => react(e)}>
            <span className="emoji">{e}</span>{n > 0 && <span className="n">{n}</span>}
          </button>
        );
      })}
    </div>
  );
}
