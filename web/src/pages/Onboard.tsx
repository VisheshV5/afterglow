import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Bell, Lock, Navigation, Smartphone } from "lucide-react";
import { api, enablePush, flag, refresh, usePushState } from "../lib";
import { Avatars, Logo, Print } from "../ui";
import { nightPhoto } from "../../../shared/photo.ts";

const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const usePics = (seeds: number[]) => useMemo(() => seeds.map((s) => svgUrl(nightPhoto(s * 7919))), []);

export function Welcome() {
  const [code, setCode] = useState("");
  const [askCode, setAskCode] = useState(false);
  const pics = usePics([11, 29, 47]);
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
        <p className="muted" style={{ fontSize: 17 }}>A shared camera that develops the next morning or at the end of the trip, notes you can only open in the right place, and a map of everywhere your crew hangs.</p>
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
        <a className="center small" href="#/signin" style={{ padding: 6, fontWeight: 600 }}>Already on Afterglow? Sign in with a code</a>
      </div>
    </div>
  );
}

function Back({ href = "#/" }: { href?: string }) {
  return <a className="icon-btn" href={href} aria-label="Back"><ArrowLeft size={20} /></a>;
}

export function Join({ code, atVenue, account }: { code: string; atVenue: boolean; account: any }) {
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

  if (err && !invite) return <div className="welcome"><Logo /><div className="stack"><h1 className="title">That link didn't work</h1><p className="muted">{err}</p></div><a className="btn ghost block" href="#/">Back</a></div>;
  if (!invite) return <Loading />;
  const n = invite.members.length;
  const names = invite.members.slice(0, 2).map((m: any) => m.name).join(", ");
  return (
    <form className="welcome" onSubmit={submit}>
      {account ? <div className="top"><Back href="#/crew" /><span /></div> : <Logo />}
      <div className="stack-lg">
        <div className="stack">
          <Avatars people={invite.members} max={6} />
          <p className="muted">{n === 1 ? `${names} is in` : n <= 2 ? `${names} are in` : `${names} and ${n - 2} others are in`}</p>
          <h1 className="hero-title" style={{ fontSize: 40 }}>Join <em>{invite.name}</em></h1>
        </div>
        {account ? (
          <p className="muted">You'll join as <b style={{ color: "var(--ink)" }}>{account.name}</b>. Switch between your crews any time from the Crew tab.</p>
        ) : (
          <div className="field">
            <label className="label" htmlFor="nm">What do your friends call you?</label>
            <input id="nm" className="input" name="name" required maxLength={24} autoComplete="given-name" placeholder="Your name" autoFocus />
          </div>
        )}
      </div>
      <div className="stack">
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn block" disabled={busy}>Join {invite.name}</button>
        {!account && <p className="tiny muted center">No password. This phone stays signed in.</p>}
      </div>
    </form>
  );
}

export function Create({ account }: { account: any }) {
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
      {account ? <div className="top"><Back href="#/crew" /><span /></div> : <a href="#/" aria-label="Afterglow home"><Logo /></a>}
      <div className="stack-lg">
        <h1 className="hero-title" style={{ fontSize: 40 }}>Start {account ? "another" : "your"} <em>crew.</em></h1>
        <div className="field">
          <label className="label" htmlFor="g">Crew name</label>
          <input id="g" className="input" name="group" required maxLength={32} placeholder="The Club, Room 214, the group chat…" autoFocus />
        </div>
        {!account && (
          <div className="field">
            <label className="label" htmlFor="n">Your name</label>
            <input id="n" className="input" name="name" required maxLength={24} autoComplete="given-name" placeholder="What friends call you" />
          </div>
        )}
      </div>
      <div className="stack">
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn block" disabled={busy}>Create crew</button>
        <p className="tiny muted center">You'll get a link to invite your friends next.</p>
      </div>
    </form>
  );
}

// Sign in on this phone with a one-time code from a phone that's already signed in.
export function SignIn({ code: fromLink }: { code?: string }) {
  const [code, setCode] = useState(fromLink ?? "");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function go(c: string) {
    setBusy(true);
    setErr("");
    try {
      await api("/api/login", { body: { code: c } });
      location.hash = "#/map";
      await refresh();
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  }
  useEffect(() => {
    if (fromLink) go(fromLink);
  }, [fromLink]);
  return (
    <form className="welcome" onSubmit={(e) => (e.preventDefault(), go(code))}>
      <div className="top"><Back /><span /></div>
      <div className="stack-lg">
        <div className="lock-hero" style={{ paddingTop: 0 }}><div className="big"><Smartphone size={38} /></div></div>
        <div className="stack">
          <h1 className="hero-title" style={{ fontSize: 38 }}>Sign in on <em>this phone.</em></h1>
          <p className="muted">On a phone where you're already in, open <b>Crew</b> and tap <b>Sign in on another phone</b>. Scan the code it shows, or type it here.</p>
        </div>
        <div className="field">
          <label className="label" htmlFor="sc">Sign-in code</label>
          <input id="sc" className="input code-input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={12} autoCapitalize="characters" autoComplete="one-time-code" placeholder="8 letters and numbers" autoFocus={!fromLink} />
        </div>
      </div>
      <div className="stack">
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn block" disabled={busy || code.replace(/\W/g, "").length < 6}>{busy ? "Signing in…" : "Sign in"}</button>
      </div>
    </form>
  );
}

export function Loading() {
  return (
    <div className="loading" role="status" aria-label="Loading">
      <div className="loading-mark"><Logo size={44} /></div>
    </div>
  );
}

// ---------- first run: how it works, then location, then notifications ----------
type Loc = { status: string; start: () => void };

function Slide({ art, title, children }: { art: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="slide">
      <div className="slide-art" aria-hidden="true">{art}</div>
      <div className="stack">
        <h1 className="hero-title" style={{ fontSize: 38 }}>{title}</h1>
        <p className="muted" style={{ fontSize: 17 }}>{children}</p>
      </div>
    </div>
  );
}

export function Setup({ world, loc, onDone }: { world: any; loc: Loc; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [push, setPush] = usePushState();
  const pics = usePics([5, 17, 23]);
  const first = world.members.length === 1;

  const slides = [
    <Slide key="roll" title="One camera for everyone." art={
      <div className="art-roll">
        <Print id="s1" src={pics[0]} date="2026-12-01T21:00:00" style={{ transform: "rotate(-8deg) translate(-40px, 10px)" }} />
        <Print id="s2" src={pics[1]} date="2026-12-01T21:00:00" style={{ transform: "rotate(6deg) translate(40px, 0)" }} />
        <div className="sealed-card"><Lock size={18} />Develops tomorrow, 10 am</div>
      </div>
    }>
      Start a roll and the whole crew shoots into it. Nobody sees a single photo until it develops: the next morning, or when the trip is over.
    </Slide>,
    <Slide key="drop" title="Leave notes in real places." art={
      <div className="art-drop">
        <div className="art-pin"><Lock size={26} /></div>
        <div className="art-note">meet me here at 4 <span>— Maya</span></div>
      </div>
    }>
      Pin a note or photo to where you're standing. Friends can only open it when they're there too.
    </Slide>,
    <Slide key="haunt" title="Your spots, ranked." art={
      <div className="art-haunts">
        {[["Joe's Pizza", 14], ["Club Room", 8], ["The bleachers", 5]].map(([n, v], i) => (
          <div key={n} className={`art-haunt ${i === 0 ? "first" : ""}`}><b>{v}</b><span>{n}</span></div>
        ))}
      </div>
    }>
      When 3 or more of you hang out somewhere, it counts as a visit. Afterglow keeps score of the places that are yours.
    </Slide>,
  ];

  const total = slides.length + 2;
  const next = () => (step + 1 >= total ? onDone() : setStep(step + 1));
  const locDone = loc.status === "on" || loc.status === "venue" || world.me.lat != null;

  async function turnOnPush() {
    try {
      setPush(await enablePush());
    } catch {
      setPush("blocked");
    }
  }
  useEffect(() => {
    if (step === slides.length + 1 && push === "on") {
      const t = setTimeout(next, 700);
      return () => clearTimeout(t);
    }
  }, [push, step]);
  useEffect(() => {
    if (step === slides.length && locDone && loc.status !== "off") {
      const t = setTimeout(next, 700);
      return () => clearTimeout(t);
    }
  }, [loc.status, step]);

  let body: ReactNode, actions: ReactNode;
  if (step < slides.length) {
    body = slides[step];
    actions = <button className="btn block" onClick={next}>{step === slides.length - 1 ? "Got it" : "Next"}</button>;
  } else if (step === slides.length) {
    body = (
      <Slide title="Turn on location." art={<div className="art-perm"><Navigation size={44} /></div>}>
        Drops only open when you're standing there. Location is only used while the app is open, and friends only ever see how far away you are.
      </Slide>
    );
    actions = locDone && loc.status !== "off" ? (
      <button className="btn block" onClick={next}>Location is on</button>
    ) : loc.status === "denied" ? (
      <>
        <p className="small error center">Location is blocked for this site. You can turn it on later in your browser settings.</p>
        <button className="btn block" onClick={next}>Continue</button>
      </>
    ) : (
      <>
        <button className="btn block" onClick={loc.start} disabled={loc.status === "asking"}><Navigation size={18} />{loc.status === "asking" ? "Waiting for your phone…" : "Turn on location"}</button>
        <button className="btn ghost block" onClick={next}>Not now</button>
      </>
    );
  } else {
    body = (
      <Slide title="Know when it develops." art={<div className="art-perm"><Bell size={44} /></div>}>
        Get a notification when a roll develops, a friend leaves a drop, or the crew ends up in the same place.
      </Slide>
    );
    actions =
      push === "on" ? (
        <button className="btn block" onClick={next}>Notifications are on</button>
      ) : push === "needs-install" ? (
        <>
          <p className="small muted center">On iPhone, tap <b>Share</b> then <b>Add to Home Screen</b>, open Afterglow from there, and turn notifications on in the Crew tab.</p>
          <button className="btn block" onClick={next}>Continue</button>
        </>
      ) : push === "unsupported" || push === "blocked" ? (
        <>
          <p className="small muted center">{push === "blocked" ? "Notifications are blocked for this site. You can allow them later in your browser settings." : "This browser can't do notifications here. You'll still see everything when the app is open."}</p>
          <button className="btn block" onClick={next}>Continue</button>
        </>
      ) : (
        <>
          <button className="btn block" onClick={turnOnPush}><Bell size={18} />Turn on notifications</button>
          <button className="btn ghost block" onClick={next}>Not now</button>
        </>
      );
  }

  return (
    <div className="welcome setup">
      <div className="row between">
        <Logo />
        <button className="small muted" style={{ padding: 8, fontWeight: 600 }} onClick={onDone}>Skip</button>
      </div>
      <div key={step} className="setup-body">{body}</div>
      <div className="stack">
        <div className="dots" aria-label={`Step ${step + 1} of ${total}`}>
          {Array.from({ length: total }, (_, i) => <i key={i} className={i === step ? "on" : i < step ? "done" : ""} />)}
        </div>
        {actions}
        {step === total - 1 && first && <p className="tiny muted center">Next: invite your friends to {world.group.name}.</p>}
      </div>
    </div>
  );
}

export const setupKey = (account: any) => `hello-${account?.id}`;
export const needsSetup = (world: any) => !!world?.account && !flag.get(setupKey(world.account));
