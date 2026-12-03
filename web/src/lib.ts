import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; raw?: Blob } = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined || opts.raw ? "POST" : "GET");
  const res = await fetch(path, {
    method,
    headers: opts.raw ? { "Content-Type": opts.raw.type } : opts.body !== undefined ? { "Content-Type": "application/json" } : {},
    body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    credentials: "same-origin",
  });
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) throw Object.assign(new Error(data?.error ?? "Something went wrong."), { status: res.status });
  return data as T;
}

// ---------- tiny global store: the member's whole world, refreshed on live events ----------
export type State = any;
type Listener = () => void;
let current: State | undefined;
const listeners = new Set<Listener>();
let inflight: Promise<void> | null = null;
let again = false;

export async function refresh() {
  if (inflight) {
    again = true;
    return inflight;
  }
  inflight = (async () => {
    try {
      current = await api("/api/me");
    } catch {
      /* keep the last good state */
    }
    listeners.forEach((l) => l());
  })().finally(() => {
    inflight = null;
    if (again) (again = false), refresh();
  });
  return inflight;
}

export function useWorld(): State | undefined {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => current,
  );
}

// ---------- live events ----------
type LiveEvent = { type: string; [k: string]: any };
const eventListeners = new Set<(e: LiveEvent) => void>();
let source: EventSource | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

let liveFor = "";
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let liveMode: Promise<"stream" | "poll"> | null = null;
// The server says how it delivers live updates: a stream (always-on server) or polling (serverless).
const mode = () => (liveMode ??= api<{ live?: "stream" | "poll" }>("/api/health").then((h) => h.live ?? "stream", () => "stream"));

function deliver(e: LiveEvent) {
  eventListeners.forEach((l) => l(e));
  if (e.type === "hello") return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(refresh, 150);
}

// One stream (or poll loop) per crew: switching crews reconnects to the new crew.
export function startLive(groupId = liveFor) {
  if ((source || pollTimer) && groupId === liveFor) return;
  stopLive();
  liveFor = groupId;
  void mode().then((m) => (liveFor === groupId ? (m === "poll" ? poll(groupId) : stream()) : undefined));
}

function stream() {
  source = new EventSource("/api/events");
  source.onmessage = (m) => deliver(JSON.parse(m.data) as LiveEvent);
  source.onerror = () => {
    source?.close();
    source = null;
    setTimeout(() => startLive(), 3000);
  };
}

function poll(groupId: string) {
  let after: number | null = null;
  const tick = async () => {
    if (liveFor !== groupId) return;
    // Hidden tabs check rarely; open ones every few seconds.
    const wait = document.hidden ? 30000 : 4000;
    try {
      const r = await api<{ events: LiveEvent[]; last: number }>(`/api/live${after == null ? "" : `?after=${after}`}`);
      if (after != null) r.events.forEach(deliver);
      after = r.last;
    } catch {
      /* offline or signed out: try again next tick */
    }
    if (liveFor === groupId) pollTimer = setTimeout(tick, wait);
  };
  pollTimer = setTimeout(tick, 0);
  const wake = () => {
    if (!document.hidden && liveFor === groupId && pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = setTimeout(tick, 0);
    }
  };
  document.addEventListener("visibilitychange", wake);
}

export function stopLive() {
  source?.close();
  source = null;
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
}
export function useLiveEvent(fn: (e: LiveEvent) => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const l = (e: LiveEvent) => ref.current(e);
    eventListeners.add(l);
    return () => void eventListeners.delete(l);
  }, []);
}

// ---------- location ----------
// Phones only allow GPS on https pages. On plain http (local Wi-Fi), joining at the venue
// counts as being there, and we keep that fresh instead.
export const canUseGps = () => typeof window !== "undefined" && window.isSecureContext && "geolocation" in navigator;

export function useLocationSync(world: State | undefined) {
  const [status, setStatus] = useState<"off" | "asking" | "on" | "venue" | "denied">("off");
  const last = useRef(0);
  const ghost = world?.me?.ghost;
  const locSource = world?.me?.locSource;
  const enabled = typeof localStorage !== "undefined" && localStorage.getItem("ag-loc") === "on";

  const start = useCallback(() => {
    localStorage.setItem("ag-loc", "on");
    if (!canUseGps()) {
      setStatus(world?.group?.hasVenue ? "venue" : "denied");
      return;
    }
    setStatus("asking");
    navigator.geolocation.getCurrentPosition(
      () => setStatus("on"),
      () => setStatus("denied"),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }, [world?.group?.hasVenue]);

  useEffect(() => {
    if (!world?.me || ghost) return;
    if (locSource === "venue" && !canUseGps()) {
      setStatus("venue");
      const ping = () => api("/api/location", { body: { venue: true } }).catch(() => {});
      ping();
      const t = setInterval(ping, 60000);
      return () => clearInterval(t);
    }
    if (!enabled || !canUseGps()) return;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setStatus("on");
        const now = Date.now();
        if (now - last.current < 15000) return;
        last.current = now;
        api("/api/location", { body: { lat: p.coords.latitude, lng: p.coords.longitude } }).then(refresh).catch(() => {});
      },
      () => setStatus("denied"),
      { enableHighAccuracy: true, maximumAge: 10000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [world?.me?.id, ghost, locSource, enabled]);

  return { status: world?.me?.ghost ? ("off" as const) : status === "off" && locSource === "venue" ? ("venue" as const) : status, start };
}

// ---------- photos ----------
// Shrink on the phone before upload: fast on venue Wi-Fi, and strips camera metadata.
export async function shrink(file: Blob, max = 1600, quality = 0.82): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as any);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("Couldn't read that photo."))), "image/jpeg", quality));
}
export const blobToDataUrl = (b: Blob) =>
  new Promise<string>((ok) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.readAsDataURL(b);
  });

export function vibrate(ms = 18) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* not supported */
  }
}

// ---------- formatting ----------
export function distance(m: number | null | undefined) {
  if (m == null) return "";
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function shortDate(iso: string) {
  const d = new Date(iso);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}
export function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  const d = Math.floor(s / 86400);
  return d < 7 ? `${d}d ago` : shortDate(iso);
}
export function until(iso: string) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "any second";
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
  if (h < 12) return h ? `in ${h}h ${m}m` : `in ${m}m`;
  const d = new Date(iso);
  const time = `${d.getHours() % 12 || 12}${d.getMinutes() ? `:${String(d.getMinutes()).padStart(2, "0")}` : ""} ${d.getHours() < 12 ? "am" : "pm"}`;
  const day = (x: Date) => Math.floor(new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime() / 86400000);
  const days = Math.round((day(d) - day(new Date())));
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  if (days < 7) return `${d.toLocaleDateString(undefined, { weekday: "long" })} at ${time}`;
  return `on ${d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} (${days} days)`;
}
export function stamp(iso: string) {
  const d = new Date(iso);
  return `'${String(d.getFullYear()).slice(2)} ${String(d.getMonth() + 1).padStart(2, " ")} ${String(d.getDate()).padStart(2, "0")}`;
}
// When a photo was taken, for the print's white border: "Fri 11:42 pm".
export function shotTime(iso: string) {
  const d = new Date(iso);
  const day = d.toLocaleDateString([], { weekday: "short" });
  const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?([AP])M$/i, (_, a) => ` ${a.toLowerCase()}m`);
  return `${day} ${t}`;
}

// Save photos to the phone. Phones get the share sheet ("Save Image" / "Save to Photos");
// computers get ordinary downloads. Returns false if the share sheet needs a fresh tap.
export async function fetchPhotos(shots: { url: string }[], name: string, first = 1) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "afterglow";
  return Promise.all(
    shots.map(async (s, i) => {
      const b = await (await fetch(s.url, { credentials: "same-origin" })).blob();
      const ext = b.type.includes("png") ? "png" : b.type.includes("webp") ? "webp" : "jpg";
      return new File([b], `${slug}-${String(first + i).padStart(2, "0")}.${ext}`, { type: b.type || "image/jpeg" });
    }),
  );
}
// Phones need the share sheet opened straight from a tap, so fetch first, then save on the next tap.
export const usesShareSheet = (files?: File[]) => matchMedia("(pointer: coarse)").matches && !!navigator.canShare?.(files ? { files } : { files: [new File([], "x.jpg", { type: "image/jpeg" })] });
export async function savePhotos(files: File[]): Promise<"saved" | "cancelled" | "tap-again"> {
  if (usesShareSheet(files)) {
    try {
      await navigator.share({ files });
      return "saved";
    } catch (e: any) {
      if (e?.name === "NotAllowedError") return "tap-again";
      if (e?.name === "AbortError") return "cancelled";
    }
  }
  for (const f of files) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    if (files.length > 1) await new Promise((r) => setTimeout(r, 250));
  }
  return "saved";
}

// Stable per-id pseudo-random number, for tilts and light leaks that don't jump around.
export function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

export function useNow(ms = 30000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

// ---------- toasts ----------
const toastL = new Set<(t: { id: number; text: string; tone?: string }) => void>();
let tid = 0;
export function toast(text: string, tone?: "good" | "bad") {
  toastL.forEach((l) => l({ id: ++tid, text, tone }));
}
export function onToast(fn: (t: { id: number; text: string; tone?: string }) => void) {
  toastL.add(fn);
  return () => void toastL.delete(fn);
}

// ---------- notifications (Web Push through our own service worker) ----------
export type PushState = "unsupported" | "needs-install" | "blocked" | "off" | "on";
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent);
const standalone = () => matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;

export async function pushState(): Promise<PushState> {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return "unsupported";
  if (!("PushManager" in window)) return isIos() && !standalone() ? "needs-install" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

const keyBytes = (b64: string) => {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

export async function enablePush(): Promise<PushState> {
  const state = await pushState();
  if (state === "unsupported" || state === "needs-install" || state === "blocked") return state;
  const { key } = await api<{ key: string | null }>("/api/push/key");
  if (!key) return "unsupported";
  if ((await Notification.requestPermission()) !== "granted") return "blocked";
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  await api("/api/push/subscribe", { body: sub.toJSON() });
  return "on";
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api("/api/push/unsubscribe", { body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe();
  }
}

export function usePushState() {
  const [s, set] = useState<PushState | null>(null);
  const check = useCallback(() => void pushState().then(set, () => set("unsupported")), []);
  useEffect(check, [check]);
  return [s, set, check] as const;
}

export function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext || import.meta.env.DEV) return;
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  // A tap on a notification while the app is open just navigates.
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.type === "open" && typeof e.data.url === "string") location.hash = e.data.url.replace(/^\/?#?/, "#");
  });
}

// Per-account flags that live on this phone (seen the intro, dismissed the checklist).
export const flag = {
  get: (k: string) => typeof localStorage !== "undefined" && localStorage.getItem(`ag-${k}`) === "1",
  set: (k: string) => localStorage.setItem(`ag-${k}`, "1"),
};
