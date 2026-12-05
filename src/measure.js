/**
 * Small "what is being measured" drawings for the Size and shape-length
 * fields: the die drawn from its real geometry, with a dimension line.
 *
 * measureDiagram(geo, type, kind, { tip, fmt }) → { svg, caption } | null
 *   geo:  buildDie() result (vertices in mm, centered on the origin)
 *   kind: 'size' | 'height' (tip to tip, along the die's axis) | 'tip'
 *         (crystal tip height) — 'size' follows the die's sizeMeaning.
 */
import { DICE } from './core/dice.js';

const W = 250, H = 190, PAD = 14, GAP = 12, LABEL = 62;
/** Distance from the center to a face's plane. */
const distOf = (f) => Math.abs(f.normal[0] * f.verts3[0][0] + f.normal[1] * f.verts3[0][1] + f.normal[2] * f.verts3[0][2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
const scale = (a, k) => a.map((x) => x * k);
const add = (a, b) => a.map((x, i) => x + b[i]);
const sub = (a, b) => a.map((x, i) => x - b[i]);
/** Any unit vector at right angles to n. */
const perp = (n) => norm(cross(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
/** v turned by angle a around unit axis k (Rodrigues). */
const turn = (v, k, a) => add(add(scale(v, Math.cos(a)), scale(cross(k, v), Math.sin(a))), scale(k, dot(k, v) * (1 - Math.cos(a))));

function hull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const c = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length > 1 && c(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (hi.length > 1 && c(hi.at(-2), hi.at(-1), q) <= 0) hi.pop(); hi.push(q); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}

/**
 * The view and the measurement for one field.
 * Returns { right, up, dir: 'v'|'h', a, b (3D end points of the measured
 * span), mark: [[p, q]] (3D segments to highlight), half, caption }.
 */
function plan(geo, type, kind, tip) {
  const verts = geo.faces.flatMap((f) => f.verts3);
  const Z = [0, 0, 1];
  const zs = verts.map((v) => v[2]);
  const zMax = Math.max(...zs), zMin = Math.min(...zs);
  const sideView = (tilt = 0.45) => { const toward = turn([0, -1, 0], Z, tilt); return { right: norm(cross(Z, toward)), up: Z }; };
  if (kind === 'height' || kind === 'tip') {
    const v = sideView(type === 'd2' ? 0 : 0.45);
    if (kind === 'tip') return { ...v, dir: 'v', a: [0, 0, zMax - tip], b: [0, 0, zMax], caption: 'Height of each pointed end' };
    const caption = { d2: 'Thickness, face to face', d7: 'Height, end to end', d4crystal: 'Length, tip to tip', d3: 'Length, tip to tip', dbarrel: 'Length, tip to tip' }[type] || 'Height, from the top point to the bottom point';
    return { ...v, dir: 'v', a: [0, 0, zMin], b: [0, 0, zMax], caption };
  }
  const meaning = DICE[type].sizeMeaning;
  if (meaning === 'diameter') {
    const toward = norm([0, -0.55, 1]);
    return { right: [1, 0, 0], up: norm(cross(toward, [1, 0, 0])), dir: 'h', a: [Math.min(...verts.map((v) => v[0])), 0, 0], b: [Math.max(...verts.map((v) => v[0])), 0, 0], caption: 'Size: the diameter' };
  }
  if (meaning === 'edge length') {
    // Stand one edge upright on the right-hand outline.
    const f = geo.faces[0];
    const [p, q] = [f.verts3[0], f.verts3[1]];
    const up = norm(sub(q, p));
    const mid = scale(add(p, q), 0.5);
    const out = norm(sub(mid, scale(up, dot(mid, up))));
    const toward = turn(out, up, -1.08);
    return { right: norm(cross(up, toward)), up, dir: 'v', a: p, b: q, mark: [[p, q]], caption: 'Size: the length of an edge' };
  }
  // Across faces. Long dice (crystals, prisms) are measured across the sides, seen from the side.
  const general = DICE[type].general;
  const face = general ? geo.faces.find((f) => Math.abs(f.normal[2]) < 1e-6) : geo.faces[0];
  const n = face.normal, d = distOf(face);
  const opposite = geo.faces.find((g) => dot(g.normal, n) < -0.9999);
  const marks = geo.faces.filter((g) => Math.abs(Math.abs(dot(g.normal, n)) - 1) < 1e-4);
  const ring = (g) => g.verts3.map((p, i) => [p, g.verts3[(i + 1) % g.verts3.length]]);
  if (general) {
    const v = { right: n, up: Z, dir: 'h', mark: marks.flatMap(ring) };
    return opposite
      ? { ...v, a: scale(n, -distOf(opposite)), b: scale(n, d), caption: 'Size: the width across two opposite sides' }
      : { ...v, a: [0, 0, 0], b: scale(n, d), half: true, axis: [[0, 0, zMin], [0, 0, zMax]], caption: 'Half the size: from the center line to a side' };
  }
  const right = turn(perp(n), n, 0.5);
  return { right, up: n, dir: 'v', a: scale(n, -(opposite ? distOf(opposite) : d)), b: scale(n, d), mark: marks.flatMap(ring), caption: 'Size: the distance between two opposite faces' };
}

/**
 * Tip the view a little about its horizontal axis so a top face shows. Side
 * views look down from above; others take whichever way shows more faces.
 * Lengths along the tipped axis shrink by cos(e) (< 3%); labels give the true value.
 */
function tilt(P, geo, e) {
  const toward = cross(P.right, P.up);
  const pick = [e, -e].map((a) => {
    const up = turn(P.up, P.right, a), tw = turn(toward, P.right, a);
    return { up, score: P.up[2] === 1 || P.dir === 'h' ? tw[2] : geo.faces.filter((f) => dot(f.normal, tw) > 1e-3).length };
  }).sort((a, b) => b.score - a.score)[0];
  return { ...P, up: pick.up };
}

export function measureDiagram(geo, type, kind, { tip = 0, fmt = (v) => `${v.toFixed(1)} mm` } = {}) {
  if (!geo?.faces?.length) return null;
  let P = plan(geo, type, kind, tip);
  // Faces measured edge-on stay edge-on, and the coin's top view is already tipped; the rest get a little depth.
  const meaning = DICE[type].sizeMeaning;
  const acrossFaces = kind === 'size' && !DICE[type].general && meaning !== 'edge length';
  if (!acrossFaces && !(kind === 'size' && meaning === 'diameter')) P = tilt(P, geo, kind === 'size' && meaning === 'edge length' ? 0.38 : 0.24);
  const toward = cross(P.right, P.up);
  const pr = (p) => [dot(p, P.right), -dot(p, P.up)];
  const verts = geo.faces.flatMap((f) => f.verts3);
  const pts = verts.map(pr);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  // Room for the dimension line and its label on the right (vertical) or below (horizontal).
  const vert = P.dir === 'v';
  const boxW = W - 2 * PAD - (vert ? GAP + LABEL : 0), boxH = H - 2 * PAD - (vert ? 0 : GAP + 22);
  const k = Math.min(boxW / Math.max(x1 - x0, 1e-6), boxH / Math.max(y1 - y0, 1e-6));
  const ox = PAD + (boxW - (x1 - x0) * k) / 2 - x0 * k, oy = PAD + (boxH - (y1 - y0) * k) / 2 - y0 * k;
  const px = (p) => { const [x, y] = pr(p); return [ox + x * k, oy + y * k]; };
  const f2 = (v) => v.toFixed(1);
  const line = ([ax, ay], [bx, by], cls) => `<line class="${cls}" x1="${f2(ax)}" y1="${f2(ay)}" x2="${f2(bx)}" y2="${f2(by)}"/>`;
  const out = [];
  // Silhouette, then the edges of the faces turned toward us.
  const sil = hull(verts.map(px));
  out.push(`<polygon class="m-body" points="${sil.map((p) => p.map(f2).join(',')).join(' ')}"/>`);
  if (geo.faces.length <= 30) {
    for (const f of geo.faces) {
      if (dot(f.normal, toward) <= 1e-3) continue;
      out.push(`<polygon class="m-edge" points="${f.verts3.map((p) => px(p).map(f2).join(',')).join(' ')}"/>`);
    }
  }
  out.push(`<polygon class="m-outline" points="${sil.map((p) => p.map(f2).join(',')).join(' ')}"/>`);
  for (const [p, q] of P.mark || []) out.push(line(px(p), px(q), 'm-mark'));
  if (P.axis) out.push(line(px(P.axis[0]), px(P.axis[1]), 'm-axis'));
  // The dimension: extension lines from the die out to a line with arrows.
  const A = px(P.a), B = px(P.b);
  const silMax = vert ? Math.max(...sil.map((p) => p[0])) : Math.max(...sil.map((p) => p[1]));
  const at = silMax + GAP;
  // Each extension starts at the die's outermost corner on that level (in 3D, so tipped views work).
  const axis = norm(sub(P.b, P.a));
  const startAt = (E3, E) => {
    const lvl = dot(E3, axis);
    const near = verts.filter((v) => Math.abs(dot(v, axis) - lvl) < 1e-3 * (1 + Math.abs(lvl))).map(px);
    if (!near.length) return E;
    return near.reduce((m, p) => ((vert ? p[0] : p[1]) > (vert ? m[0] : m[1]) ? p : m));
  };
  const ends = [A, B].map((E) => (vert ? [at, E[1]] : [E[0], at]));
  [A, B].forEach((E, i) => {
    const s = startAt(i ? P.b : P.a, E);
    const from = vert ? [s[0] + 2, s[1]] : [s[0], s[1] + 2];
    const to = vert ? [at + 4, E[1]] : [E[0], at + 4];
    out.push(line(from, to, 'm-ext'));
  });
  out.push(line(ends[0], ends[1], 'm-dim'));
  const arrow = (tipP, other) => {
    const dx = other[0] - tipP[0], dy = other[1] - tipP[1], l = Math.hypot(dx, dy) || 1;
    const ux = dx / l, uy = dy / l, s = Math.min(6, l / 2.5);
    return `<polygon class="m-arrow" points="${f2(tipP[0])},${f2(tipP[1])} ${f2(tipP[0] + ux * s - uy * s * 0.45)},${f2(tipP[1] + uy * s + ux * s * 0.45)} ${f2(tipP[0] + ux * s + uy * s * 0.45)},${f2(tipP[1] + uy * s - ux * s * 0.45)}"/>`;
  };
  out.push(arrow(ends[0], ends[1]), arrow(ends[1], ends[0]));
  const length = Math.hypot(...sub(P.b, P.a));
  const shown = fmt(length);
  const mx = (ends[0][0] + ends[1][0]) / 2, my = (ends[0][1] + ends[1][1]) / 2;
  out.push(vert
    ? `<text class="m-label" x="${f2(at + 7)}" y="${f2(my + 4)}">${shown}</text>`
    : `<text class="m-label" x="${f2(mx)}" y="${f2(at + 17)}" text-anchor="middle">${shown}</text>`);
  const svg = `<svg class="measure-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${P.caption}: ${shown}">${out.join('')}</svg>`;
  return { svg, caption: P.half ? `${P.caption} (Size ${fmt(length * 2)})` : P.caption };
}
