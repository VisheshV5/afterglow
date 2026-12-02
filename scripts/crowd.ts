// Rehearsal helper: fake guests join the demo crew at the venue and shoot into the open roll,
// exactly like phones would (same API, real PNG uploads).
//   npm run ag:crowd -- [guests=12] [shots=30] [base=http://localhost:4000]
import zlib from "node:zlib";

const [guests = 12, shots = 30] = process.argv.slice(2, 4).map(Number);
const BASE = process.argv[4] ?? "http://localhost:4000";
const CODE = process.env.AG_CODE ?? "GLOW26";
const NAMES = ["Ari", "Bea", "Cal", "Dev", "Eli", "Fin", "Gia", "Hal", "Ivy", "Jo", "Kai", "Lux", "Mo", "Nia", "Oli", "Pax", "Quin", "Rio", "Sol", "Tia", "Uma", "Vi", "Wes", "Xan", "Yas", "Zed"];

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4), t = Buffer.from(type), sum = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, sum]);
};

// A small night-out "photo": dark gradient + soft warm bokeh.
function photo(seed: number) {
  let s = seed;
  const r = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const w = 480, h = 600;
  const top = [[30, 20, 50], [20, 40, 30], [45, 25, 15], [20, 25, 55]][seed % 4];
  const lights = Array.from({ length: 18 }, () => ({ x: r() * w, y: r() * h * 0.8, rad: 12 + r() * 60, c: [[255, 210, 122], [155, 233, 168], [255, 155, 90], [255, 179, 199]][Math.floor(r() * 4)], a: 0.25 + r() * 0.5 }));
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const t = y / h;
      let px = [top[0] * (1 - t), top[1] * (1 - t), top[2] * (1 - t)];
      for (const l of lights) {
        const d = Math.hypot(x - l.x, y - l.y) / l.rad;
        if (d < 1.2) {
          const a = l.a * Math.max(0, Math.min(1, (1.2 - d) / 0.4));
          px = px.map((v, i) => v * (1 - a) + l.c[i] * a);
        }
      }
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = px[0];
      raw[o + 1] = px[1];
      raw[o + 2] = px[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

async function join(name: string) {
  const res = await fetch(`${BASE}/api/join`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: CODE, name, atVenue: true }) });
  if (!res.ok) throw new Error(`join failed: ${(await res.json()).error}`);
  return res.headers.get("set-cookie")!.split(";")[0];
}

const people: string[] = [];
for (let i = 0; i < guests; i++) {
  people.push(await join(NAMES[i % NAMES.length]));
  await new Promise((r) => setTimeout(r, 250));
}
console.log(`${guests} guests joined`);
const me = await (await fetch(`${BASE}/api/me`, { headers: { cookie: people[0] } })).json();
const roll = me.rolls.find((r: any) => r.status === "open");
if (!roll) {
  console.log("No open roll. Start one on the big screen, then run this again.");
  process.exit(0);
}
for (let i = 0; i < shots; i++) {
  const res = await fetch(`${BASE}/api/rolls/${roll.id}/shots`, { method: "POST", headers: { cookie: people[i % people.length], "Content-Type": "image/png" }, body: photo(i * 977 + 13) });
  if (!res.ok) console.log("shot failed:", (await res.json()).error);
  await new Promise((r) => setTimeout(r, 400));
}
console.log(`${shots} shots taken on "${roll.name}"`);
