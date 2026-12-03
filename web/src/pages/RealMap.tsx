// A real street map: MapLibre with OpenFreeMap tiles (free, no key, no account).
// Loaded on its own (React.lazy) so the rest of the app stays light.
import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

const STYLE = "https://tiles.openfreemap.org/styles/liberty";

const icon = (paths: string, size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const LOCK = icon('<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>');
const OPEN = icon('<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>');
const FILM = icon('<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18M17 3v18M3 12h18"/>', 13);
const NAV = icon('<polygon points="3 11 22 2 13 21 11 13 3 11"/>', 18);

function el(tag: string, cls: string, html = "") {
  const e = document.createElement(tag);
  e.className = cls;
  e.innerHTML = html;
  return e;
}

export default function RealMap({ world, onPick }: { world: any; onPick: (k: string, id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const pins = useRef<maplibregl.Marker[]>([]);
  const fitted = useRef(false);
  const pick = useRef(onPick);
  pick.current = onPick;
  const [ready, setReady] = useState(false);
  const me = world.me;

  useEffect(() => {
    const m = new maplibregl.Map({
      container: box.current!,
      style: STYLE,
      center: [me.lng, me.lat],
      zoom: 14,
      attributionControl: { compact: true },
      // On a phone, one finger keeps scrolling the page; two fingers move the map.
      cooperativeGestures: true,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxZoom: 18.5,
    });
    m.touchZoomRotate.disableRotation();
    m.on("load", () => setReady(true));
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    for (const p of pins.current) p.remove();
    pins.current = [];
    const add = (node: HTMLElement, lng: number, lat: number, anchor: maplibregl.PositionAnchor) =>
      pins.current.push(new maplibregl.Marker({ element: node, anchor }).setLngLat([lng, lat]).addTo(m));

    // Haunts: one tag per spot, carrying badges for the drops and rolls left there,
    // so nothing stacks on top of the name.
    for (const h of world.haunts) {
      const rolls = world.rolls.filter((r: any) => r.hauntId === h.id);
      const drops = world.drops.filter((d: any) => d.hauntId === h.id);
      const tag = el("div", "mk-haunt");
      const name = el("button", "mk-haunt-name");
      (name as HTMLButtonElement).type = "button";
      name.textContent = h.name;
      name.setAttribute("aria-label", `${h.name}, ${h.visits} visits`);
      name.onclick = () => pick.current("haunt", h.id);
      tag.append(name);
      if (drops.length) {
        const ready = drops.find((d: any) => d.canOpen);
        const sealed = drops.filter((d: any) => !d.unlocked).length;
        const chip = el("button", `mk-badge drop ${ready ? "ready" : sealed ? "" : "open"}`, `${sealed ? LOCK : OPEN}<span>${drops.length > 1 ? drops.length : ""}</span>`);
        chip.setAttribute("aria-label", ready ? `A drop you can open at ${h.name}` : `${drops.length} ${drops.length === 1 ? "drop" : "drops"} at ${h.name}`);
        chip.onclick = () => (ready ? pick.current("drop", ready.id) : drops.length === 1 ? pick.current("drop", drops[0].id) : pick.current("haunt", h.id));
        tag.append(chip);
      }
      if (rolls.length) {
        const live = rolls.some((r: any) => r.status === "open");
        const chip = el("button", `mk-badge roll ${live ? "live" : ""}`, `${FILM}<span>${rolls.length > 1 ? rolls.length : ""}</span>`);
        chip.setAttribute("aria-label", `${rolls.length} ${rolls.length === 1 ? "roll" : "rolls"} at ${h.name}`);
        chip.onclick = () => pick.current("rolls", h.id);
        tag.append(chip);
      }
      add(tag, h.lng, h.lat, "center");
    }

    // Drops left somewhere that isn't a haunt get their own pin.
    world.drops.filter((d: any) => !d.hauntId || !world.haunts.some((h: any) => h.id === d.hauntId)).forEach((d: any) => {
      const state = d.unlocked ? "open" : d.canOpen ? "ready" : "locked";
      // Same round badge as on a haunt tag (and in the key), with the place name beside it.
      const wrap = el("div", "mk-haunt");
      const pin = el("button", `mk-badge drop ${state === "locked" ? "" : state}`, d.unlocked ? OPEN : LOCK);
      pin.setAttribute("aria-label", `${d.unlocked ? "Opened" : d.canOpen ? "Ready to open" : "Locked"} drop at ${d.place}`);
      pin.onclick = () => pick.current("drop", d.id);
      const label = el("span", "mk-drop-label");
      label.textContent = d.place;
      wrap.append(pin, label);
      add(wrap, d.lng, d.lat, "left");
    });

    add(el("div", "mk-me", "<i></i>"), me.lng, me.lat, "center");

    if (!fitted.current) {
      fitted.current = true;
      // Frame me plus everything within ~20 km, so a far-off trip spot doesn't zoom the map out to a country.
      const near = [...world.haunts, ...world.drops].filter((x: any) => Math.abs(x.lat - me.lat) < 0.18 && Math.abs(x.lng - me.lng) < 0.25);
      if (near.length) {
        const b = new maplibregl.LngLatBounds([me.lng, me.lat], [me.lng, me.lat]);
        for (const x of near) b.extend([x.lng, x.lat]);
        m.fitBounds(b, { padding: { top: 60, bottom: 60, left: 40, right: 40 }, maxZoom: 16, duration: 0 });
      }
    }
  }, [world]);

  return (
    <div className={`realmap ${ready ? "ready" : ""}`}>
      <div ref={box} className="realmap-canvas" role="region" aria-label="Map of drops, haunts and rolls around you" />
      <button
        type="button"
        className="map-me"
        aria-label="Center on me"
        onClick={() => map.current?.flyTo({ center: [me.lng, me.lat], zoom: Math.max(map.current.getZoom(), 15) })}
        dangerouslySetInnerHTML={{ __html: NAV }}
      />
    </div>
  );
}
