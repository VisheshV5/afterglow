import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { ArrowLeft, Camera, Images, Sparkles, X } from "lucide-react";
import { api, flag, toast, useLiveEvent } from "../lib";
import { Avatar, Flash, Logo, Print, flash } from "../ui";

// Big screen mode: the host's laptop on a projector. Join code, the live roll, the finale.
export function Screen() {
  const [p, setP] = useState<any>(null);
  const [qr, setQr] = useState("");
  const [ticks, setTicks] = useState<{ id: number; by: string; color: string }[]>([]);
  const [bump, setBump] = useState(0);
  const [finale, setFinale] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // Which roll is on the screen. Empty means the newest live one; remembered on this laptop.
  const [pick, setPick] = useState(() => localStorage.getItem("ag-screen-roll") ?? "");
  const choose = (id: string) => {
    setPick(id);
    id ? localStorage.setItem("ag-screen-roll", id) : localStorage.removeItem("ag-screen-roll");
  };

  const load = () => api("/api/projector").then(setP, (e) => setErr(e.message));
  useEffect(() => void load(), []);
  useEffect(() => {
    if (!p) return;
    const url = p.group.hasVenue ? p.venueJoinUrl : p.joinUrl;
    QRCode.toDataURL(url, { margin: 1, width: 640, color: { dark: "#0D1F14", light: "#FFFFFF" } }).then(setQr);
  }, [p?.joinUrl, p?.group?.hasVenue]);

  useLiveEvent((e) => {
    if (e.type === "shot" && e.by) {
      flash();
      setBump(Date.now());
      setTicks((t) => [{ id: Date.now() + Math.random(), by: e.by, color: e.color }, ...t].slice(0, 6));
      setP((x: any) => (x ? { ...x, rolls: x.rolls.map((r: any) => (r.id === e.rollId ? { ...r, shots: e.count } : r)) } : x));
    }
    if (e.type !== "hello") load();
  });

  async function startRoll() {
    setBusy(true);
    try {
      const made = await api("/api/rolls", { body: { name: "Club night", developInHours: 3 } });
      choose(made.id);
      await load();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  }
  async function develop() {
    setBusy(true);
    try {
      const id = roll.id;
      await api(`/api/rolls/${id}/develop`, { body: {} });
      setFinale(await api(`/api/rolls/${id}`));
      load();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  }
  async function replay(id: string) {
    setFinale(await api(`/api/rolls/${id}`));
  }

  if (err) return <div className="app stack" style={{ paddingTop: 60 }}><h1 className="title">Big screen mode</h1><p className="muted">{err}</p><a className="btn" href="#/">Back</a></div>;
  if (!p) return null;
  const live = p.rolls.filter((r: any) => r.status === "open");
  const chosen = pick ? p.rolls.find((r: any) => r.id === pick) : null;
  const roll = chosen ?? live[0] ?? null;
  const last = p.rolls.find((r: any) => r.status === "developed");
  // Live rolls first, then the most recent developed ones.
  const choices = [...live, ...p.rolls.filter((r: any) => r.status === "developed").slice(0, Math.max(3, 8 - live.length))];
  const here = p.members.filter((m: any) => m.here);

  return (
    <div className="screen">
      <Flash />
      <aside className="scr-side">
        <div className="scr-top">
          <Logo size={36} />
          <a className="icon-btn scr-back" href="#/map" aria-label="Back to the app"><ArrowLeft size={20} /></a>
        </div>
        <div className="qr-card">
          {qr && <img src={qr} alt="Scan to join" />}
          <div className="qr-title">Scan to join {p.group.name}</div>
          <div className="muted qr-code-line">or enter code <b>{p.group.code}</b></div>
        </div>
        {/* On a phone there's nothing to scan: just the code. */}
        <div className="scr-join">Join code <b>{p.group.code}</b></div>
        <div className="scr-crew">
          <span className="avatars">{p.members.slice(-8).map((m: any) => <Avatar key={m.id} name={m.name} color={m.color} />)}</span>
          <b>{p.members.length} in the crew</b>
        </div>
        {choices.length > 0 && (
          <div className="scr-pick" role="group" aria-label="Roll on the big screen">
            <div className="scr-pick-title">On the screen</div>
            {choices.map((r: any) => (
              <button key={r.id} type="button" className={`scr-pick-row ${roll?.id === r.id ? "on" : ""}`} aria-pressed={roll?.id === r.id} onClick={() => choose(r.id)}>
                {r.status === "open" ? <Camera size={18} /> : <Images size={18} />}
                <span className="scr-pick-name">{r.name}</span>
                <span className="scr-pick-meta">{r.status === "open" ? "Live" : `${r.shots} photos`}</span>
              </button>
            ))}
          </div>
        )}
      </aside>

      <main className="scr-main">
        {p.hereNow && <div className="here scr-here"><span className="pill live" style={{ background: "rgba(255,255,255,.18)", color: "#fff" }}>Live</span><b>{p.hereNow.count} of you are {p.hereNow.place ? `at ${p.hereNow.place}` : "here"}</b></div>}
        {roll && roll.status !== "open" ? (
          <>
            <div className="scr-roll-name"><Images color="var(--sky)" /><span>{roll.name}</span><span className="pill grey">Developed</span></div>
            <div>
              <div className="big-count">{roll.shots}</div>
              <div className="scr-sub">photos by {roll.shooters} {roll.shooters === 1 ? "person" : "people"}.</div>
            </div>
            <div className="scr-actions">
              <button className="btn scr-btn" onClick={() => replay(roll.id)} disabled={!roll.shots}><Sparkles />Show the photos</button>
              {!live.length && <button className="btn ghost scr-btn" onClick={startRoll} disabled={busy}><Camera />Start a new roll</button>}
            </div>
          </>
        ) : roll ? (
          <>
            <div className="scr-roll-name"><Camera color="var(--pink)" /><span>{roll.name}</span><span className="pill live">Rolling</span></div>
            <div>
              <div key={bump} className={`big-count ${bump ? "bump" : ""}`}>{roll.shots}</div>
              <div className="scr-sub">photos on the roll. Nobody's seen a single one.</div>
            </div>
            <div className="ticker">
              {ticks.map((t) => <div key={t.id} className="tick"><Avatar name={t.by} color={t.color} />{t.by} took a photo</div>)}
            </div>
            {roll.isHost && <button className="btn scr-btn" onClick={develop} disabled={busy || !roll.shots}><Sparkles />Develop the roll</button>}
          </>
        ) : (
          <div className="stack-lg">
            <h1 className="scr-title">Join, then shoot<br />anything tonight.</h1>
            <p className="scr-sub">Every photo goes on one shared roll. Nobody sees anything until we develop it.</p>
            <div className="scr-actions">
              <button className="btn scr-btn" onClick={startRoll} disabled={busy}><Camera />Start tonight's roll</button>
              {last && <button className="btn ghost scr-btn" onClick={() => replay(last.id)}>Show {last.name}</button>}
            </div>
          </div>
        )}
      </main>

      {finale && (
        <div className="darkroom" role="dialog" aria-label={`${finale.name}, developed`}>
          <div className="row between">
            <div>
              <h1>{finale.name}</h1>
              <p className="darkroom-sub">{finale.shots.length} photos by {new Set(finale.shots.map((s: any) => s.by)).size} people</p>
            </div>
            <button className="icon-btn" style={{ background: "rgba(255,255,255,.1)", borderColor: "rgba(255,255,255,.2)", color: "#fff" }} onClick={() => setFinale(null)} aria-label="Close"><X /></button>
          </div>
          <div className="wall">
            {finale.shots.map((s: any, i: number) => (
              <div key={s.id} style={{ animation: `fade .6s ${Math.min(i * 380, 24000)}ms both` }}>
                <Print id={s.id} src={s.url} date={s.takenAt} by={s.by} developing delay={Math.min(i * 380, 24000)} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function Demo() {
  const [err, setErr] = useState("");
  useEffect(() => {
    api("/api/demo/host", { body: {} }).then(
      async () => {
        // The presenter already knows the app: skip the first-run intro on this laptop.
        const me = await api("/api/me");
        if (me.account) flag.set(`hello-${me.account.id}`);
        location.hash = "#/screen";
        location.reload();
      },
      (e) => setErr(e.message),
    );
  }, []);
  return <div className="app"><p className="muted" style={{ paddingTop: 60 }}>{err || "Opening the demo…"}</p></div>;
}
