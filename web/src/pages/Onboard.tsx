import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowRight } from "lucide-react";
import { api, refresh } from "../lib";
import { Avatars, Logo, Print } from "../ui";
import { nightPhoto } from "../../../shared/photo.ts";

const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export function Welcome() {
  const [code, setCode] = useState("");
  const [askCode, setAskCode] = useState(false);
  const pics = useMemo(() => [11, 29, 47].map((s) => svgUrl(nightPhoto(s * 7919))), []);
  return (
    <div className="welcome">
      <Logo />
      <div className="stack-prints" aria-hidden="true">
        <Print id="w1" src={pics[0]} date="2026-11-08T21:00:00" style={{ left: "4%", top: 34, transform: "rotate(-9deg)" }} />
        <Print id="w2" src={pics[1]} date="2026-10-18T21:00:00" style={{ right: "4%", top: 10, transform: "rotate(7deg)" }} />
        <Print id="w3" src={pics[2]} date="2026-12-01T21:00:00" style={{ left: "calc(50% - 85px)", top: 60, transform: "rotate(-1deg)", zIndex: 2 }} />
      </div>
      <div className="stack">
        <h1 className="hero-title">Your friends. Your spots. <em>One roll.</em></h1>
        <p className="muted" style={{ fontSize: 17 }}>A shared camera that develops the next morning, notes you can only open in the right place, and a map of everywhere your crew hangs.</p>
      </div>
      <div className="stack">
        <a className="btn block" href="#/create">Start a crew</a>
        {askCode ? (
          <form className="row" onSubmit={(e) => (e.preventDefault(), code.trim() && (location.hash = `#/join/${code.trim().toUpperCase()}`))}>
            <input className="input grow" autoFocus placeholder="Invite code" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" aria-label="Invite code" />
            <button className="btn" style={{ width: 54, padding: 0 }} aria-label="Continue"><ArrowRight /></button>
          </form>
        ) : (
          <button className="btn ghost block" onClick={() => setAskCode(true)}>I have an invite code</button>
        )}
      </div>
    </div>
  );
}

export function Join({ code, atVenue }: { code: string; atVenue: boolean }) {
  const [invite, setInvite] = useState<any>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api(`/api/invite/${code}`).then(setInvite, (e) => setErr(e.message));
  }, [code]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("/api/join", { body: { code, name: new FormData(e.currentTarget).get("name"), atVenue } });
      location.hash = "#/map";
      await refresh();
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  }

  if (err && !invite) return <div className="welcome"><Logo /><div className="stack"><h1 className="title">Hmm.</h1><p className="muted">{err}</p></div><a className="btn ghost block" href="#/">Back</a></div>;
  if (!invite) return null;
  const n = invite.members.length;
  const names = invite.members.slice(0, 2).map((m: any) => m.name).join(", ");
  return (
    <form className="welcome" onSubmit={submit}>
      <Logo />
      <div className="stack-lg">
        <div className="stack">
          <Avatars people={invite.members} max={6} />
          <p className="muted">{n === 1 ? `${names} is in` : n <= 2 ? `${names} are in` : `${names} and ${n - 2} others are in`}</p>
          <h1 className="hero-title" style={{ fontSize: 40 }}>Join <em>{invite.name}</em></h1>
        </div>
        <div className="field">
          <label className="label" htmlFor="nm">What do your friends call you?</label>
          <input id="nm" className="input" name="name" required maxLength={24} autoComplete="given-name" placeholder="Your name" autoFocus />
        </div>
      </div>
      <div className="stack">
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn block" disabled={busy}>Join {invite.name}</button>
        <p className="tiny muted center">No password. This phone stays signed in.</p>
      </div>
    </form>
  );
}

export function Create() {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setErr("");
    try {
      await api("/api/groups", { body: { groupName: f.get("group"), name: f.get("name") } });
      location.hash = "#/crew";
      await refresh();
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  }
  return (
    <form className="welcome" onSubmit={submit}>
      <a href="#/"><Logo /></a>
      <div className="stack-lg">
        <h1 className="hero-title" style={{ fontSize: 40 }}>Start your <em>crew.</em></h1>
        <div className="field">
          <label className="label" htmlFor="g">Crew name</label>
          <input id="g" className="input" name="group" required maxLength={32} placeholder="The Club, Room 214, the group chat…" autoFocus />
        </div>
        <div className="field">
          <label className="label" htmlFor="n">Your name</label>
          <input id="n" className="input" name="name" required maxLength={24} autoComplete="given-name" placeholder="What friends call you" />
        </div>
      </div>
      <div className="stack">
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn block" disabled={busy}>Create crew</button>
        <p className="tiny muted center">You'll get a link to invite your friends next.</p>
      </div>
    </form>
  );
}
