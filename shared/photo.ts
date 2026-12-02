// Shared by the server seed and the web app (no Node imports here).
export function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

// An out-of-focus night photo: warm lights, bokeh, a colour cast. Looks like a real
// disposable-camera shot once the film effect is on top.
export function nightPhoto(seed: number) {
  const r = rng(seed);
  const portrait = r() > 0.4, w = portrait ? 900 : 1200, h = portrait ? 1200 : 900;
  const casts = [["#1d1430", "#5a2a3a"], ["#0f2420", "#2f5a3c"], ["#26160c", "#7a3f18"], ["#141a33", "#3d2f6b"], ["#2a1010", "#8a3a22"]];
  const [c1, c2] = casts[Math.floor(r() * casts.length)];
  const warm = ["#ffd27a", "#ff9b5a", "#ffe6b0", "#ff6f61", "#ffc94d", "#9be9a8", "#ffb3c7"];
  let dots = "";
  for (let i = 0; i < 34; i++) {
    const cx = r() * w, cy = r() * h * 0.85, rad = 14 + r() ** 2 * 120, col = warm[Math.floor(r() * warm.length)];
    dots += `<circle cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" r="${rad.toFixed(0)}" fill="${col}" opacity="${(0.25 + r() * 0.6).toFixed(2)}"/>`;
  }
  let crowd = "";
  for (let i = 0; i < 5; i++) {
    const cx = r() * w, base = h * (0.72 + r() * 0.12), s = 90 + r() * 120;
    crowd += `<ellipse cx="${cx.toFixed(0)}" cy="${(base - s * 0.9).toFixed(0)}" rx="${(s * 0.32).toFixed(0)}" ry="${(s * 0.4).toFixed(0)}"/><rect x="${(cx - s * 0.6).toFixed(0)}" y="${(base - s * 0.45).toFixed(0)}" width="${(s * 1.2).toFixed(0)}" height="${h}" rx="${(s * 0.5).toFixed(0)}"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0.3" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient><filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${(6 + r() * 10).toFixed(0)}"/></filter><filter id="c"><feGaussianBlur stdDeviation="10"/></filter><radialGradient id="f" cx="0.5" cy="0.45" r="0.7"><stop offset="0" stop-color="#fff2d6" stop-opacity="0.35"/><stop offset="1" stop-color="#fff2d6" stop-opacity="0"/></radialGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><g filter="url(#b)">${dots}</g><rect width="${w}" height="${h}" fill="url(#f)"/><g fill="#0a0806" opacity="0.82" filter="url(#c)">${crowd}</g></svg>`;
}

