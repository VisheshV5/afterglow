import { useEffect, useState } from "react";
import { flag, refresh, startLive, useLocationSync, useWorld } from "./lib";
import { DesktopAside, Flash, LiveBanner, Nav, Toaster } from "./ui";
import { Create, Join, Loading, SignIn, Setup, Welcome, needsSetup, setupKey } from "./pages/Onboard";
import { MapPage, NewDrop } from "./pages/Map";
import { Album, NewRoll, Rolls } from "./pages/Rolls";
import { Crew, Haunts } from "./pages/People";
import { Demo, Screen } from "./pages/Screen";

function useHash() {
  const [h, setH] = useState(location.hash);
  useEffect(() => {
    const on = () => {
      setH(location.hash);
      window.scrollTo(0, 0);
      document.querySelector(".app")?.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const [path, query = ""] = h.replace(/^#\/?/, "").split("?");
  return { parts: path.split("/").filter(Boolean), query: new URLSearchParams(query) };
}

function Shell({ bare, children }: { bare?: boolean; children: React.ReactNode }) {
  return (
    <div className="shell">
      <DesktopAside />
      <div className="frame-phone">
        <div className={`app ${bare ? "bare" : ""}`}>{children}</div>
      </div>
    </div>
  );
}

const TONE: Record<string, string> = { map: "sky", drop: "sky", roll: "pink", album: "pink", haunts: "sun", crew: "lilac" };

export default function App() {
  const world = useWorld();
  const { parts, query } = useHash();
  const loc = useLocationSync(world);
  const [, rerender] = useState(0);
  useEffect(() => void refresh(), []);
  useEffect(() => {
    if (world?.me) startLive(world.group.id);
  }, [world?.me?.id, world?.group?.id]);

  const [p0, p1] = parts;
  if (p0 === "demo") return <Demo />;
  if (world === undefined) return <Shell bare><Loading /></Shell>;
  if (p0 === "signin") return <Shell bare><SignIn code={p1} /><Toaster /></Shell>;

  // Not in a crew yet
  if (!world.me) {
    let page = <Welcome />;
    if (p0 === "join" && p1) page = <Join code={p1} atVenue={query.get("venue") === "1"} account={world.account} />;
    if (p0 === "create") page = <Create account={world.account} />;
    return <Shell bare>{page}<Toaster /></Shell>;
  }
  if (p0 === "screen") return <><Screen /><Toaster /></>;
  // Joining or starting another crew while signed in.
  if (p0 === "join" && p1 && p1.toUpperCase() !== world.group.code) return <Shell bare><Join code={p1} atVenue={query.get("venue") === "1"} account={world.account} /><Toaster /></Shell>;
  if (p0 === "create") return <Shell bare><Create account={world.account} /><Toaster /></Shell>;
  if (needsSetup(world)) {
    const done = () => {
      flag.set(setupKey(world.account));
      if (world.members.length === 1 && world.me.isHost) location.hash = "#/crew";
      rerender((x) => x + 1);
    };
    return <Shell bare><Setup world={world} loc={loc} onDone={done} /><Toaster /></Shell>;
  }

  let view = "map", page;
  if (p0 === "roll" && p1 === "new") (view = "roll"), (page = <NewRoll world={world} />);
  else if (p0 === "roll" && p1) (view = "album"), (page = <Album id={p1} />);
  else if (p0 === "roll") (view = "roll"), (page = <Rolls world={world} />);
  else if (p0 === "haunts") (view = "haunts"), (page = <Haunts world={world} />);
  else if (p0 === "crew") (view = "crew"), (page = <Crew world={world} loc={loc} />);
  else if (p0 === "drop" && p1 === "new") (view = "drop"), (page = <NewDrop world={world} loc={loc} />);
  else page = <MapPage world={world} loc={loc} />;

  return (
    <Shell>
      <LiveBanner world={world} />
      <main key={view + (p1 ?? "")} className="page" data-tone={TONE[view] ?? "sky"}>{page}</main>
      <Nav view={view} world={world} />
      <Flash />
      <Toaster />
    </Shell>
  );
}
