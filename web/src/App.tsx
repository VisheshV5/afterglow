import { useEffect, useState } from "react";
import { refresh, startLive, useLocationSync, useWorld } from "./lib";
import { Flash, Nav, Toaster } from "./ui";
import { Create, Join, Welcome } from "./pages/Onboard";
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
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const [path, query = ""] = h.replace(/^#\/?/, "").split("?");
  return { parts: path.split("/").filter(Boolean), query: new URLSearchParams(query) };
}

export default function App() {
  const world = useWorld();
  const { parts, query } = useHash();
  const loc = useLocationSync(world);
  useEffect(() => void refresh(), []);
  useEffect(() => {
    if (world?.me) startLive();
  }, [world?.me?.id]);

  const [p0, p1] = parts;
  if (p0 === "demo") return <Demo />;
  if (world === undefined) return null;

  // Not in a crew yet
  if (!world.me) {
    let page = <Welcome />;
    if (p0 === "join" && p1) page = <Join code={p1} atVenue={query.get("venue") === "1"} />;
    if (p0 === "create") page = <Create />;
    return <div className="app bare">{page}<Toaster /></div>;
  }
  if (p0 === "join" && p1 && p1.toUpperCase() !== world.group.code) {
    return (
      <div className="app bare stack-lg" style={{ paddingTop: 60 }}>
        <h1 className="title">You're already in {world.group.name}</h1>
        <p className="muted">Afterglow is one crew per phone for now. Leave {world.group.name} from the Crew tab to join a different one.</p>
        <a className="btn" href="#/map">Go to {world.group.name}</a>
      </div>
    );
  }
  if (p0 === "screen") return <><Screen /><Toaster /></>;

  let view = "map", page;
  if (p0 === "roll" && p1 === "new") (view = "roll"), (page = <NewRoll world={world} />);
  else if (p0 === "roll" && p1) (view = "album"), (page = <Album id={p1} />);
  else if (p0 === "roll") (view = "roll"), (page = <Rolls world={world} />);
  else if (p0 === "haunts") (view = "haunts"), (page = <Haunts world={world} />);
  else if (p0 === "crew") (view = "crew"), (page = <Crew world={world} loc={loc} />);
  else if (p0 === "drop" && p1 === "new") (view = "drop"), (page = <NewDrop world={world} loc={loc} />);
  else page = <MapPage world={world} loc={loc} />;

  return (
    <div className="app">
      {page}
      <Nav view={view} world={world} />
      <Flash />
      <Toaster />
    </div>
  );
}
