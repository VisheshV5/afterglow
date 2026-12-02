import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Copy, Ghost, MapPin, Monitor, Pencil, QrCode, Share2 } from "lucide-react";
import { api, distance, refresh, shortDate, toast, ago } from "../lib";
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
        <div className="list">
          {world.haunts.map((h: any, i: number) => (
            <button key={h.id} className={`haunt item ${i === 0 ? "top" : ""}`} onClick={() => setEdit(h)}>
              <span className="rank"><span><b>{h.visits}</b><br /><small>{h.visits === 1 ? "visit" : "visits"}</small></span></span>
              <span className="grow">
                <span className="nm">{h.name}</span>
                <div className="meta">Since {shortDate(h.firstVisit)} · last {ago(h.lastVisit)}</div>
                <div className="meta">{[h.drops && `${h.drops} ${h.drops === 1 ? "drop" : "drops"}`, h.rolls && `${h.rolls} ${h.rolls === 1 ? "roll" : "rolls"}`, h.distance != null && `${distance(h.distance)} away`].filter(Boolean).join(" · ")}</div>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="card mint stack"><div className="h2">No haunts yet</div><p className="small muted">Start a roll or hang out with 2+ friends somewhere and it'll show up here.</p></div>
      )}
      {edit && <HauntSheet h={edit} onClose={() => setEdit(null)} />}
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
        <div className="row" style={{ gap: 10 }}>
          {[[h.visits, "visits"], [h.drops, "drops"], [h.rolls, "rolls"]].map(([n, l]) => (
            <div key={l} className="card grow center" style={{ padding: 12 }}><div style={{ fontSize: 26, fontWeight: 800 }}>{n}</div><div className="tiny muted">{l}</div></div>
          ))}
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
  const link = `${location.origin}/#/join/${world.group.code}`;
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
  async function leave() {
    if (!confirm(`Leave ${world.group.name}? Your photos and drops will be deleted.`)) return;
    await api("/api/me", { method: "DELETE" });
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

  const sorted = [...world.members].sort((a, b) => Number(b.isMe) - Number(a.isMe) || Number(b.here) - Number(a.here) || (a.distance ?? 1e9) - (b.distance ?? 1e9));
  return (
    <div className="stack-lg">
      <div className="top"><h1 className="title">{world.group.name}</h1><LocPill loc={loc} /></div>

      <div className="card mint stack" style={{ padding: 20 }}>
        <div className="row between">
          <div>
            <div className="label">Invite code</div>
            <div style={{ fontSize: 30, fontWeight: 800, letterSpacing: "0.08em" }}>{world.group.code}</div>
          </div>
          <button className="icon-btn" onClick={() => setShowQr(!showQr)} aria-label="Show QR code"><QrCode size={20} /></button>
        </div>
        {showQr && qr && <img src={qr} alt={`QR code to join ${world.group.name}`} style={{ borderRadius: 14, width: "100%", maxWidth: 260, alignSelf: "center" }} />}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn grow" onClick={share}><Share2 size={18} />Invite friends</button>
          <button className="btn ghost" style={{ width: 52, padding: 0 }} onClick={() => navigator.clipboard.writeText(link).then(() => toast("Link copied.", "good"))} aria-label="Copy invite link"><Copy size={18} /></button>
        </div>
      </div>

      <section className="stack">
        <h2 className="h2">{world.members.length} {world.members.length === 1 ? "person" : "people"}</h2>
        <div className="list">
          {sorted.map((m: any) => (
            <div key={m.id} className="item">
              <Avatar name={m.name} color={m.color} />
              <span className="grow">
                <b style={{ fontWeight: 700 }}>{m.name}{m.isMe && " (you)"}</b>
                <div className="small muted">{[m.isHost && "Started the crew", m.here ? "Here now" : m.isMe ? (world.me.ghost ? "Ghost mode" : "") : m.live ? `${distance(m.distance)} away` : "Not around"].filter(Boolean).join(" · ")}</div>
              </span>
              {m.here && <span className="pill live">Here</span>}
            </div>
          ))}
        </div>
      </section>

      <section className="stack">
        <h2 className="h2">You</h2>
        <div className="list">
          <button className="item" onClick={ghost} role="switch" aria-checked={world.me.ghost}>
            <Ghost size={22} />
            <span className="grow"><b style={{ fontWeight: 700 }}>Ghost mode</b><div className="small muted">Hide how far away you are</div></span>
            <span className="switch" aria-checked={world.me.ghost} />
          </button>
          {world.me.isHost && (
            <>
              <button className="item" onClick={setVenue}>
                <MapPin size={22} />
                <span className="grow"><b style={{ fontWeight: 700 }}>Set venue to here</b><div className="small muted">For events: scanning the venue code counts as being here</div></span>
              </button>
              <a className="item" href="#/screen">
                <Monitor size={22} />
                <span className="grow"><b style={{ fontWeight: 700 }}>Big screen mode</b><div className="small muted">Put the roll on a projector or TV</div></span>
              </a>
            </>
          )}
        </div>
        <button className="btn danger" onClick={leave}>Leave {world.group.name}</button>
      </section>
    </div>
  );
}
