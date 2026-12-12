/**
 * Fin supports for printing a die master in resin: the die stands on a corner
 * (or an edge) above a raft, held by thin vertical fins.
 *
 * - Edge fins run under every edge whose two faces both point down. They only
 *   ever touch edges, so they never land on a number.
 * - Face fins (optional) run up the middle of each steep downward face, along
 *   its steepest line, to hold the far side of big faces.
 * - Fins stop just short of the die; small tapered teeth bridge the gap, so
 *   each contact is a pinpoint that sands away. Teeth that would land on (or
 *   near) a number are left out.
 * - The raft has sloped sides so a scraper gets under it.
 *
 * Everything is measured against the convex hull of the finished die, so
 * embossed numbers and rounded edges are accounted for.
 */
import { v3 } from './dice.js';

export const SUPPORT_DEFAULTS = {
  enabled: false,
  stand: 'corner',     // 'corner' | 'edge'
  lift: 4,             // mm from the raft (or plate) to the die's lowest point
  fin: 0.8,            // mm fin thickness
  faceFins: true,      // fins under steep faces as well as edges
  raft: true,
  raftThickness: 1.2,  // mm
};
const GAP = 0.8;       // mm between a fin's top and the die (bridged by teeth)
const PEN = 0.15;      // mm a tooth tip sinks into the die (so they join)
const PITCH = 1.6;     // mm between teeth
const TIP = 0.3;       // mm tooth tip width
const CLEAR = 0.4;     // mm a tooth keeps from any number
const STEP = 0.25;     // mm sampling along a fin
const WIN = 3.2;       // mm window width in tall fins
const LEG = 1.4;       // mm of fin left standing between windows

const key3 = (p) => p.map((x) => Math.round(x * 1e4)).join(',');

/** Corners and edges of the die's (sharp) polyhedron, with the faces at each edge. */
export function dieTopology(die) {
  const verts = [], idx = new Map();
  const vid = (p) => { const k = key3(p); if (!idx.has(k)) { idx.set(k, verts.length); verts.push(p); } return idx.get(k); };
  const edges = new Map();
  die.faces.forEach((f, fi) => {
    const ids = f.verts3.map(vid);
    ids.forEach((a, i) => {
      const b = ids[(i + 1) % ids.length];
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (!edges.has(k)) edges.set(k, { a: Math.min(a, b), b: Math.max(a, b), faces: [] });
      edges.get(k).faces.push(fi);
    });
  });
  return { verts, edges: [...edges.values()].filter((e) => e.faces.length === 2) };
}

/** Rotation (3×3, rows) taking unit vector a onto unit vector b. */
function rotationTo(a, b) {
  const c = v3.dot(a, b);
  if (c > 1 - 1e-9) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (c < -1 + 1e-9) { // half turn about any axis square to a
    const t = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const k = v3.norm(v3.cross(a, t));
    return [0, 1, 2].map((i) => [0, 1, 2].map((j) => 2 * k[i] * k[j] - (i === j ? 1 : 0)));
  }
  const k = v3.cross(a, b), s = Math.hypot(...k);
  const K = [[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]];
  const KK = [0, 1, 2].map((i) => [0, 1, 2].map((j) => K[i][0] * K[0][j] + K[i][1] * K[1][j] + K[i][2] * K[2][j]));
  const f = (1 - c) / (s * s);
  return [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + K[i][j] + KK[i][j] * f));
}
const mulR = (R, p) => [R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2], R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2], R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2]];
const mulRT = (R, p) => [R[0][0] * p[0] + R[1][0] * p[1] + R[2][0] * p[2], R[0][1] * p[0] + R[1][1] * p[1] + R[2][1] * p[2], R[0][2] * p[0] + R[1][2] * p[1] + R[2][2] * p[2]];
/** Column-major 4×4 for manifold: p → R·p + t. */
const mat4 = (R, t) => [R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, t[0], t[1], t[2], 1];

/**
 * How the die stands: the corner or edge (by index, wrapping) that points
 * down. Returns { R, down, count } where R turns the die so `down` faces -z.
 */
export function standPose(die, stand = 'corner', which = 0) {
  const { verts, edges } = dieTopology(die);
  const c = verts.reduce((a, p) => v3.add(a, p), [0, 0, 0]).map((x) => x / verts.length);
  const spots = stand === 'edge' ? edges.map((e) => v3.mul(v3.add(verts[e.a], verts[e.b]), 0.5)) : verts;
  const n = spots.length;
  const i = ((Math.round(which) % n) + n) % n;
  const down = v3.norm(v3.sub(spots[i], c));
  return { R: rotationTo(down, [0, 0, -1]), down, count: n, index: i };
}

/** Lower and upper bounding planes of a convex mesh, for vertical ray casts. */
function hullPlanes(mesh) {
  const P = mesh.vertProperties, T = mesh.triVerts, np = mesh.numProp || 3;
  const lower = [], upper = [], side = [];
  const seen = new Set();
  for (let t = 0; t < T.length; t += 3) {
    const p = (i) => [P[T[t + i] * np], P[T[t + i] * np + 1], P[T[t + i] * np + 2]];
    const a = p(0), b = p(1), cc = p(2);
    const nn = v3.cross(v3.sub(b, a), v3.sub(cc, a));
    const l = Math.hypot(...nn);
    if (l < 1e-12) continue;
    const n = nn.map((x) => x / l), d = v3.dot(n, a);
    const k = `${n.map((x) => x.toFixed(5))},${d.toFixed(4)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    (n[2] < -1e-7 ? lower : n[2] > 1e-7 ? upper : side).push([n[0], n[1], n[2], d]);
  }
  return { lower, upper, side };
}
/** Lowest z of the hull above (x, y), or null if the vertical line misses it. */
function bottomAt(H, x, y) {
  for (const [nx, ny, , d] of H.side) if (nx * x + ny * y > d + 1e-9) return null;
  let lo = -Infinity, hi = Infinity;
  for (const [nx, ny, nz, d] of H.lower) lo = Math.max(lo, (d - nx * x - ny * y) / nz);
  for (const [nx, ny, nz, d] of H.upper) hi = Math.min(hi, (d - nx * x - ny * y) / nz);
  return lo <= hi + 1e-9 ? lo : null;
}

function insideConvex(poly, [x, y]) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (Math.abs(c) < 1e-12) continue;
    if (!sign) sign = Math.sign(c); else if (Math.sign(c) !== sign) return false;
  }
  return true;
}
function distToPoly(poly, p) {
  if (insideConvex(poly, p)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / (ex * ex + ey * ey || 1)));
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * ex, p[1] - a[1] - t * ey));
  }
  return best;
}

/**
 * Supports for one die.
 * result: the finished die (Manifold, die coordinates).
 * Returns { master (die + supports, print pose, z = 0 on the plate),
 *   supports (supports alone, die coordinates, for the preview), info } or null.
 */
export function buildSupports(wasm, { result, die, plan, settings, which = 0, keep }) {
  const { Manifold, CrossSection } = wasm;
  const s = { ...SUPPORT_DEFAULTS, ...(settings.supports || {}) };
  const t = Math.max(0.3, Math.min(3, Number(s.fin) || 0.8));
  const raftT = s.raft ? Math.max(0.4, Number(s.raftThickness) || 1.2) : 0;
  const lift = Math.max(GAP + 1, Number(s.lift) || 4);
  const pose = standPose(die, s.stand, which);
  const { R } = pose;

  // Pose: rotate, then lift so the lowest point sits `lift` above the raft.
  const hullDie = keep(result.hull());
  const hm0 = hullDie.getMesh();
  let zmin = Infinity;
  for (let i = 0; i < hm0.vertProperties.length; i += hm0.numProp) zmin = Math.min(zmin, mulR(R, [hm0.vertProperties[i], hm0.vertProperties[i + 1], hm0.vertProperties[i + 2]])[2]);
  const shift = [0, 0, raftT + lift - zmin];
  const M = mat4(R, shift);
  const toPrint = (p) => v3.add(mulR(R, p), shift);
  const toDie = (p) => mulRT(R, v3.sub(p, shift));
  const H = hullPlanes(keep(hullDie.transform(M)).getMesh());

  // Numbers on each face, for keeping teeth off them.
  const labelPolys = new Map();
  for (const it of plan.items || []) {
    if (!it.pos || !(it.scale > 0)) continue;
    const poly = it.label.hull.map(([x, y]) => [it.pos[0] + x * it.scale, it.pos[1] + y * it.scale]);
    if (!labelPolys.has(it.fi)) labelPolys.set(it.fi, []);
    labelPolys.get(it.fi).push(poly);
  }
  const faceAt = (pDie) => {
    let best = -1, bd = Infinity;
    die.faces.forEach((f, fi) => { const d = Math.abs(v3.dot(f.normal, v3.sub(pDie, f.origin))); if (d < bd) { bd = d; best = fi; } });
    return best;
  };
  const onNumber = (pPrint) => {
    const p = toDie(pPrint), fi = faceAt(p), f = die.faces[fi];
    const q = [v3.dot(v3.sub(p, f.origin), f.u), v3.dot(v3.sub(p, f.origin), f.v)];
    return (labelPolys.get(fi) || []).some((poly) => distToPoly(poly, q) < CLEAR + TIP);
  };

  const solids = [], foot = [];
  let teeth = 0, fins = 0, skipped = 0, windows = 0;
  /**
   * A fin under the horizontal segment a→b (print coordinates, xy only),
   * plus its teeth. `avoidNumbers`: drop teeth that would land on a number.
   */
  const fin = (a, b, avoidNumbers) => {
    const ex = b[0] - a[0], ey = b[1] - a[1], L = Math.hypot(ex, ey);
    if (L < 0.6) return;
    const e = [ex / L, ey / L, 0], side = [e[1], -e[0], 0]; // e × z = side: a right-handed frame
    const n = Math.max(2, Math.ceil(L / STEP) + 1);
    const pts = [];
    for (let i = 0; i < n; i++) {
      const sx = (L * i) / (n - 1);
      const z = bottomAt(H, a[0] + e[0] * sx, a[1] + e[1] * sx);
      pts.push(z == null ? null : [sx, z]);
    }
    // The longest run that hits the die.
    let run = [], cur = [];
    for (const p of pts) { if (p) cur.push(p); else { if (cur.length > run.length) run = cur; cur = []; } }
    if (cur.length > run.length) run = cur;
    if (run.length < 2 || run[run.length - 1][0] - run[0][0] < 0.6) return;
    const s0 = run[0][0], s1 = run[run.length - 1][0];
    // Profile in the fin's plane (s along it, z up), counter-clockwise.
    const prof = [[s0, 0], [s1, 0], ...run.slice().reverse().map(([sx, z]) => [sx, Math.max(0.2, z - GAP)])];
    let cs = keep(new CrossSection([prof], 'Positive'));
    // Arched windows through tall fins: fins that meet in a ring would
    // otherwise seal a chamber between die, fins and raft, which traps
    // resin and pulls like a suction cup on every layer. Legs stay on the
    // raft and a solid band stays under the die.
    const floor = raftT + 0.8, band = 1.6;
    const topAt = (sx) => { let z = Infinity; for (const [x, zz] of run) if (Math.abs(x - sx) <= WIN / 2 + 0.3) z = Math.min(z, zz - GAP); return z; };
    const nWin = Math.floor((s1 - s0 - LEG) / (WIN + LEG));
    if (nWin > 0) {
      const used = nWin * WIN + (nWin + 1) * LEG, start = s0 + (s1 - s0 - used) / 2 + LEG;
      const holes = [];
      for (let i = 0; i < nWin; i++) {
        const x0 = start + i * (WIN + LEG), x1 = x0 + WIN;
        const zTop = Math.min(topAt(x0), topAt(x1), topAt((x0 + x1) / 2)) - band;
        if (zTop - floor < 1) continue;
        // A rectangle with a pointed top, so the window prints without sagging.
        const peak = Math.min(zTop, floor + (zTop - floor) * 0.75 + WIN / 2);
        holes.push([[x0, floor], [x1, floor], [x1, Math.min(zTop, peak - WIN / 2)], [(x0 + x1) / 2, peak], [x0, Math.min(zTop, peak - WIN / 2)]]);
      }
      if (holes.length) { cs = keep(cs.subtract(keep(new CrossSection(holes, 'Positive')))); windows += holes.length; }
    }
    const slab = keep(keep(cs.extrude(t)).translate([0, 0, -t / 2]));
    const place = [e[0], e[1], 0, 0, 0, 0, 1, 0, side[0], side[1], 0, 0, a[0], a[1], 0, 1];
    solids.push(keep(slab.transform(place)));
    fins++;
    for (const sx of [s0, s1]) for (const k of [-t / 2, t / 2]) foot.push([a[0] + e[0] * sx + side[0] * k, a[1] + e[1] * sx + side[1] * k]);
    // Teeth, evenly spread along the run.
    const span = s1 - s0, count = Math.max(1, Math.floor(span / PITCH) + 1), off = (span - (count - 1) * PITCH) / 2;
    const zAt = (sx) => { // interpolate the sampled surface
      for (let i = 1; i < run.length; i++) if (run[i][0] >= sx) { const [x0, z0] = run[i - 1], [x1, z1] = run[i]; return z0 + ((z1 - z0) * (sx - x0)) / ((x1 - x0) || 1); }
      return run[run.length - 1][1];
    };
    const half = Math.min(0.6, PITCH / 2 - 0.05), tip = Math.min(TIP, t) / 2, w = t / 2;
    for (let i = 0; i < count; i++) {
      const sx = s0 + off + i * PITCH, z = zAt(sx);
      const at = (u, v, zz) => [a[0] + e[0] * u + side[0] * v, a[1] + e[1] * u + side[1] * v, zz];
      const contact = at(sx, 0, z);
      if (avoidNumbers && onNumber(contact)) { skipped++; continue; }
      const sa = Math.max(s0, sx - half), sb = Math.min(s1, sx + half);
      const base = Math.max(0.2, Math.min(zAt(sa), zAt(sb)) - GAP) - 0.3;
      const pts8 = [
        at(sa, -w, base), at(sb, -w, base), at(sa, w, base), at(sb, w, base),
        at(sx - tip, -tip, z + PEN), at(sx + tip, -tip, z + PEN), at(sx - tip, tip, z + PEN), at(sx + tip, tip, z + PEN),
      ];
      solids.push(keep(Manifold.hull(pts8)));
      teeth++;
    }
  };

  // Edge fins: under every edge whose two faces both point down.
  const { verts, edges } = dieTopology(die);
  const P = verts.map(toPrint);
  const nz = die.faces.map((f) => mulR(R, f.normal)[2]);
  for (const ed of edges) {
    if (!ed.faces.every((fi) => nz[fi] < -0.05)) continue;
    fin(P[ed.a], P[ed.b], false);
  }
  // Face fins: up the steepest line of each steep downward face (one per
  // ~8 mm of width), kept inside its flat area.
  if (s.faceFins) {
    die.faces.forEach((f, fi) => {
      if (nz[fi] > -0.25 || !(f.flat?.length >= 3)) return;
      if (die.def.labelFaces && !die.def.labelFaces(f)) return;
      const n = mulR(R, f.normal);
      let g = [n[0], n[1]];
      const gl = Math.hypot(...g);
      g = gl > 1e-6 ? [g[0] / gl, g[1] / gl] : [1, 0];
      const perp = [-g[1], g[0]];
      // The flat area in print coordinates, projected to xy, shrunk a little.
      const flat3 = f.flat.map(([x, y]) => toPrint(v3.add(f.origin, v3.add(v3.mul(f.u, x), v3.mul(f.v, y)))));
      const c = flat3.reduce((a, p) => [a[0] + p[0] / flat3.length, a[1] + p[1] / flat3.length], [0, 0]);
      const across = flat3.map((p) => (p[0] - c[0]) * perp[0] + (p[1] - c[1]) * perp[1]);
      const along = flat3.map((p) => (p[0] - c[0]) * g[0] + (p[1] - c[1]) * g[1]);
      const wid = Math.max(...across) - Math.min(...across);
      const k = Math.max(1, Math.round(wid / 8));
      const poly = flat3.map((p) => [p[0], p[1]]);
      const shrink = 0.6;
      for (let j = 0; j < k; j++) {
        const o = Math.min(...across) + (wid * (j + 0.5)) / k;
        const base = [c[0] + perp[0] * o, c[1] + perp[1] * o];
        // Clip the steepest line through `base` to the (shrunk) flat area.
        const lo = Math.min(...along) - 1, hi = Math.max(...along) + 1;
        let a = null, b = null;
        for (let sx = lo; sx <= hi; sx += STEP) {
          const p = [base[0] + g[0] * sx, base[1] + g[1] * sx];
          if (insideConvex(poly, p) && edgeDist(poly, p) >= shrink) { if (!a) a = p; b = p; }
        }
        if (a && b) fin([a[0], a[1], 0], [b[0], b[1], 0], true);
      }
    });
  }
  if (!solids.length) return null;

  // Raft: everything the fins stand on, plus a border, with sloped sides.
  if (raftT > 0 && foot.length) {
    const ring = [];
    for (const [x, y] of foot) for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      ring.push([x + 2 * Math.cos(ang), y + 2 * Math.sin(ang), 0]);
      ring.push([x + 1 * Math.cos(ang), y + 1 * Math.sin(ang), raftT]);
    }
    solids.push(keep(Manifold.hull(ring)));
  }
  // Where many fins meet under the lowest corner, the union can leave
  // zero-volume specks; keep only real solid pieces.
  const clean = (m) => {
    const parts = m.decompose();
    const good = parts.filter((p) => p.volume() > 1e-3);
    parts.filter((p) => !good.includes(p)).forEach((p) => p.delete());
    good.forEach(keep);
    return good.length === parts.length ? m : good.length === 1 ? good[0] : keep(Manifold.compose(good));
  };
  const sup = clean(keep(Manifold.union(solids)));
  const diePrint = keep(result.transform(M));
  const master = clean(keep(Manifold.union([diePrint, sup])));
  // Back to die coordinates for the preview: undo the pose.
  const back = mat4([[R[0][0], R[1][0], R[2][0]], [R[0][1], R[1][1], R[2][1]], [R[0][2], R[1][2], R[2][2]]], mulRT(R, v3.mul(shift, -1)));
  const supDie = keep(sup.transform(back));
  return {
    master, supports: supDie,
    info: { fins, teeth, skipped, windows, corner: pose.index, count: pose.count, height: raftT + lift + (Math.max(...P.map((p) => p[2])) - Math.min(...P.map((p) => p[2]))) },
  };
}

/** Distance from p to the nearest side of a convex polygon (p inside). */
function edgeDist(poly, p) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0], ey = b[1] - a[1], l = Math.hypot(ex, ey) || 1;
    best = Math.min(best, Math.abs((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / l);
  }
  return best;
}
