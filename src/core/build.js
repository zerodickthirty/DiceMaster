// Build a printable die mesh: body + engraved/embossed labels.
// All solid modeling goes through manifold-3d, whose booleans are
// guaranteed to produce watertight, manifold output.

import { buildDie, defaultLabels, d4VertexLabels, shrunkSolid, v3 } from './dice.js';
import { buildLabel, buildGraphicLabel, rotateLabel, needsOrientationMark } from './text.js';
import { draftedSolid } from './draft.js';
import { reliefOf, reliefPlacement, reliefCutter, faceRelief, projectionOf, projectionFrame, projectionPlacement, facesViewer } from './relief.js';
import {
  analyzeLabel, placeLabel, clampTranslation, directionVector, nearestCorner, polygonCentroid, sub, insetPolygon, convexHull, maxScaleAnywhere,
} from './layout.js';

export const DEFAULT_LAYOUT = {
  mode: 'box',           // 'center' | 'box' | 'justify'
  margin: 0.8,           // mm from flat-face edge
  sizeMode: 'fit',       // 'fixed' | 'fit'
  size: 6,               // character (cap) height in mm when fixed
  fill: 1,               // fraction of max size when fitting
  uniform: true,         // same size on every face
  direction: 'top',      // justify direction (compass name or degrees)
  snapCorner: false,     // justify toward the nearest face corner
  orient: 'upright',     // 'upright' | 'toward' (rotate to face justify dir)
  rotation: 0,           // extra rotation, degrees
  offsetX: 0, offsetY: 0, // mm nudge (center mode)
  centerOn: 'ink',       // 'ink' | 'cap'
};

export const DEFAULT_SETTINGS = {
  type: 'd20',
  size: 20,
  edges: 'sharp',        // 'rounded' | 'sharp' | 'chamfer'
  rounding: 0.8,         // mm edge fillet radius (when rounded)
  chamfer: 0.6,          // mm bevel width on each face (when chamfered)
  engraveStyle: 'standard', // 'standard' | 'vgroove' | 'outline'
  vAngle: 30,            // degrees from vertical, each V-groove wall
  outlineWidth: 0.45,    // mm line width of outline (hollow) characters
  balance: false,        // vary depth per face so every face removes the same volume
  border: 'none',        // 'none' | 'line' | 'double': ring around each face
  borderWidth: 0.3,      // mm line width (stroke)
  borderGap: 0.3,        // mm between the two lines of a double border
  borderClearance: 0.3,  // mm kept clear between the border and the numbers
  borderInset: 0.4,      // mm from the face's flat edge to the border
  d10Height: 1.809,
  d8Height: 1,           // D8 pole height (1 = regular octahedron)
  drawing: null,         // { strokes, contours (in face radii), faces: {fi: {rot, mirror, off}}, clear, margin }
  style: 'engrave',      // 'engrave' | 'emboss'
  depth: 0.6,            // mm
  draftAngle: 0,         // degrees; tapers engraving/emboss walls
  strokeAdjust: 0,       // mm outline offset (+ bolder, - thinner)
  tracking: 0.04,        // extra glyph spacing in cap heights
  kerning: true,
  orientationMark: 'underline', // 'none' | 'underline' | 'dot'
  orientationMarkOn: 'ambiguous', // 'ambiguous' (6/9 and the like) | 'all' (every number)
  dotScale: 1.25,        // upright dot width × the numbers' stroke width
  d4Style: 'vertex',     // 'vertex' (corners, read top) | 'edge' (edges, read bottom) | 'face'
  crystalLength: 2.6,    // D4 Crystal overall length, × width
  crystalTip: 0.5,       // D4 Crystal height of each pointed end, × width
  barrelSides: 6,        // Barrel: number of numbered sides
  coinThickness: 0.16,   // D2: thickness × diameter
  prismHeight: 0.62,     // D7: end-to-end height × width
  curveTolerance: 0.005, // mm chord error for glyph curves
  sphereDetail: 8,       // edge-rounding subdivisions per face-pair arc
  labels: null,          // per-face text overrides (array) or null for default
  layout: { ...DEFAULT_LAYOUT },
  faceOverrides: {},     // { [faceIndex]: partial layout + {text, mark, graphic, scale} }
  glyphs: {},            // set-wide, per value: { [value]: { text, graphic, mark, scale } }
  setScale: 0,           // when > 0, caps the uniform base height (match a whole set)
  graphics: {},          // { [id]: { name, contours (normalized), aspect } }
  pictures: {},          // { [id]: { name, w, h, data (base64 gray bytes) } } for picture reliefs
  reliefRes: 0.2,        // mm between height samples of a picture relief
  weight: null,          // { number, strength %, wall mm }: a hidden pocket that makes `number` come up more often
  core: {                // blank core: the die shrunk to sit inside the numbers
    enabled: false,
    offset: 0.6,         // mm from the backs of the numbers to the core
  },
};

/**
 * Key for a value in the set-wide glyph table. Percentile values ("20" on a
 * d00 means 20%) get their own keys so they don't collide with plain numbers.
 */
export function glyphKey(type, value) {
  return type === 'd00' ? `d00:${value}` : String(value);
}

/** Values a die shows, in face order (d4 corner style: its corner numbers). */
export function dieValues(die, settings) {
  if (settings.type === 'd4' && settings.d4Style !== 'face') return ['1', '2', '3', '4'];
  const labels = settings.labels && settings.labels.length === die.faces.length ? settings.labels : defaultLabels(die);
  return labels.filter((v) => v != null);
}

/** Edge radius actually used. */
export function effectiveRounding(settings) {
  return settings.edges === 'rounded' || !settings.edges ? Math.max(0, settings.rounding || 0) : 0;
}

/** Bevel width used (0 unless edges are chamfered). */
export function effectiveChamfer(settings) {
  return settings.edges === 'chamfer' ? Math.max(0, settings.chamfer || 0) : 0;
}

/** How far in from the flat edge a face border reaches (0 = no border). */
export function borderReach(settings) {
  if (!settings.border || settings.border === 'none') return 0;
  const w = Math.max(0.1, settings.borderWidth || 0);
  const rings = settings.border === 'double' ? 2 : 1;
  return Math.max(0, settings.borderInset || 0) + w * rings + borderGap(settings) * (rings - 1);
}
const borderGap = (settings) => Math.max(0.05, settings.borderGap ?? settings.borderWidth ?? 0.3);

/** Mat4 (column-major) taking face-frame coordinates to die coordinates. */
function faceMatrix(f) {
  const { u, v, normal: n, origin: o } = f;
  return [u[0], u[1], u[2], 0, v[0], v[1], v[2], 0, n[0], n[1], n[2], 0, o[0], o[1], o[2], 1];
}

/**
 * Rounded body: hull of spheres (radius r) at the shrunken vertices. Sphere
 * sample directions are built from the face normals around each vertex, so
 * face flats land exactly on the original planes and edge arcs are true
 * cylinders, instead of the lumpy facets of a generic UV sphere.
 */
function roundedBodyPoints(die, r, detail) {
  const pts = [];
  // die.roundCenters: corners of the solid shrunk by r, each with the
  // normals of the faces meeting there (see buildDie).
  for (const { center, normals } of die.roundCenters) {
    // Order adjacent face normals around the corner's outward direction.
    const axis = v3.norm(normals.reduce(v3.add, [0, 0, 0]));
    const t = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = v3.norm(v3.cross(t, axis)), e2 = v3.cross(axis, e1);
    const ns = normals.slice()
      .sort((a, b) => Math.atan2(v3.dot(a, e2), v3.dot(a, e1)) - Math.atan2(v3.dot(b, e2), v3.dot(b, e1)));
    const c = axis;
    const N = detail;
    for (let i = 0; i < ns.length; i++) {
      const a = ns[i], b = ns[(i + 1) % ns.length];
      // Barycentric grid on spherical triangle (c, a, b).
      for (let p = 0; p <= N; p++) for (let q = 0; q <= N - p; q++) {
        const w = N - p - q;
        const d = v3.norm(v3.add(v3.add(v3.mul(a, p), v3.mul(b, q)), v3.mul(c, w)));
        pts.push(v3.add(center, v3.mul(d, r)));
      }
    }
  }
  return pts;
}

/**
 * Coplanar faces between hull pieces can leave zero-volume flaps after a
 * boolean. They're valid manifolds but useless (and they'd confuse slicers),
 * so drop any component without real volume.
 */
function dropSlivers(Manifold, m, keep) {
  const parts = m.decompose();
  if (parts.length <= 1) { parts.forEach((p) => p.delete()); return m; }
  const good = parts.filter((p) => Math.abs(p.volume()) > 2e-3); // < a 0.13 mm cube: unprintable crumbs
  if (good.length === parts.length) { parts.forEach((p) => p.delete()); return m; }
  parts.filter((p) => !good.includes(p)).forEach((p) => p.delete());
  good.forEach(keep);
  // Sealed hollows (a weighting pocket) come out as inside-out shells, which
  // compose would drop: put the solids back together, then cut the hollows.
  const solid = good.filter((p) => p.volume() > 0), hollow = good.filter((p) => p.volume() < 0);
  let out = solid.length === 1 ? solid[0] : keep(Manifold.compose(solid));
  for (const h of hollow) {
    const hm = h.getMesh(), tv = hm.triVerts.slice();
    for (let i = 0; i < tv.length; i += 3) { const t = tv[i + 1]; tv[i + 1] = tv[i + 2]; tv[i + 2] = t; }
    const Mesh = h.getMesh().constructor;
    out = keep(out.subtract(keep(new Manifold(new Mesh({ numProp: hm.numProp, vertProperties: hm.vertProperties, triVerts: tv })))));
  }
  return out;
}

/**
 * Map per-triangle label flags from one mesh to a simplified version of it.
 * Simplification only removes vertices (survivors keep exact positions), so
 * identical triangles match by position; a reshaped one takes the flag of the
 * touching source triangle that faces the same way.
 */
function transferLabels(src, srcFlags, dst) {
  const key = (m, i) => `${m.vertProperties[i * 3]},${m.vertProperties[i * 3 + 1]},${m.vertProperties[i * 3 + 2]}`;
  const triKey = (m, t) => [key(m, m.triVerts[t]), key(m, m.triVerts[t + 1]), key(m, m.triVerts[t + 2])].sort().join('|');
  const byTri = new Map();
  const srcAt = new Map(); // position -> source triangles touching it
  for (let t = 0; t < src.triVerts.length; t += 3) {
    const f = srcFlags[t / 3];
    byTri.set(triKey(src, t), f);
    for (let k = 0; k < 3; k++) {
      const pk = key(src, src.triVerts[t + k]);
      if (!srcAt.has(pk)) srcAt.set(pk, []);
      srcAt.get(pk).push(t);
    }
  }
  const out = new Uint8Array(dst.triVerts.length / 3);
  for (let t = 0; t < dst.triVerts.length; t += 3) {
    const hit = byTri.get(triKey(dst, t));
    if (hit !== undefined) { out[t / 3] = hit; continue; }
    // Reshaped triangle: take the flag of the touching source triangle
    // facing the same way (a face-plane sliver between two label outlines
    // is body, a wall sliver is label).
    const nd = triNormal(dst, t);
    let best = -2, flag = 0;
    for (let k = 0; k < 3; k++) {
      for (const st of srcAt.get(key(dst, dst.triVerts[t + k])) || []) {
        const d = v3.dot(nd, triNormal(src, st));
        if (d > best) { best = d; flag = srcFlags[st / 3]; }
      }
    }
    out[t / 3] = flag;
  }
  return out;
}

function triNormal(m, t) {
  const p = (i) => [m.vertProperties[i * 3], m.vertProperties[i * 3 + 1], m.vertProperties[i * 3 + 2]];
  const a = p(m.triVerts[t]), b = p(m.triVerts[t + 1]), c = p(m.triVerts[t + 2]);
  const n = v3.cross(v3.sub(b, a), v3.sub(c, a));
  const l = Math.hypot(...n) || 1;
  return n.map((x) => x / l);
}

// Balancing scales each face's depth by at most this range.
export const BALANCE_RANGE = [0.5, 1.5];

/** Center of mass of a closed triangle mesh (uniform density). */
export function centerOfMass(positions, indices) {
  let V = 0; const c = [0, 0, 0];
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, d = indices[t + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
    const cx = positions[d], cy = positions[d + 1], cz = positions[d + 2];
    const v = (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    V += v;
    c[0] += v * (ax + bx + cx) / 4; c[1] += v * (ay + by + cy) / 4; c[2] += v * (az + bz + cz) / 4;
  }
  return V ? c.map((x) => x / V) : [0, 0, 0];
}

/** Solid angle of a planar polygon (3D points) seen from point p. */
function solidAngle(poly, p) {
  let omega = 0;
  const a = v3.sub(poly[0], p), la = Math.hypot(...a);
  for (let i = 1; i < poly.length - 1; i++) {
    const b = v3.sub(poly[i], p), c = v3.sub(poly[i + 1], p);
    const lb = Math.hypot(...b), lc = Math.hypot(...c);
    const num = v3.dot(a, v3.cross(b, c));
    const den = la * lb * lc + v3.dot(a, b) * lc + v3.dot(a, c) * lb + v3.dot(b, c) * la;
    omega += 2 * Math.atan2(num, den);
  }
  return Math.abs(omega);
}

/**
 * How likely each number is to come up, before and after the numbers moved
 * the center of mass. Standard static model for loaded dice: a die settles on
 * a face with probability equal to that face's share of the solid angle seen
 * from the center of mass. The roll is the face pointing up (the most
 * opposite face); on a D4 it's read from the face that's down. Unnumbered
 * faces (crystal tips, barrel ends) count as rerolls.
 * Returns [{ name, fair, p }] sorted by name order, or null.
 */
export function rollOdds(die, settings, names, fairCom, com) {
  const faces = die.faces;
  if (!faces?.length || !faces.every((f) => f.verts3?.length >= 3)) return null;
  const readDown = settings.type === 'd4';
  // Faces that read when face i is down: the most opposite one, or the tied
  // most-opposite ones (odd prisms) sharing it equally.
  const up = faces.map((f, i) => {
    if (readDown) return [i];
    const d = faces.map((g) => v3.dot(f.normal, g.normal));
    const min = Math.min(...d);
    return d.map((x, j) => j).filter((j) => d[j] <= min + 1e-6);
  });
  const share = (p) => {
    const byName = new Map();
    faces.forEach((f, i) => {
      const x = solidAngle(f.verts3, p) / up[i].length;
      for (const j of up[i]) {
        const n = names[j];
        if (n == null || /^T\d+$/.test(n)) continue; // tip faces: reroll
        byName.set(n, (byName.get(n) || 0) + x);
      }
    });
    const total = [...byName.values()].reduce((s, x) => s + x, 0);
    return total > 0 ? new Map([...byName].map(([n, x]) => [n, x / total])) : null;
  };
  const fair = share(fairCom), now = share(com);
  if (!fair || !now) return null;
  return [...fair.keys()].map((name) => ({ name, fair: fair.get(name), p: now.get(name) }));
}

/**
 * Which way to move the center of mass so `number` comes up more: toward the
 * face that's down when it reads (the most opposite face; on a D4, its own
 * face). Returns { down: face index, dir: unit vector from the center toward
 * that face } or null if no face carries the number.
 */
export function weightDirection(die, settings, names, number) {
  const j = names.findIndex((n) => n != null && String(n) === String(number));
  if (j < 0) return null;
  const faces = die.faces;
  let down = j;
  if (settings.type !== 'd4') {
    const n = faces[j].normal;
    // Ties (odd prisms) share the reading: average their directions.
    const d = faces.map((g) => v3.dot(n, g.normal));
    const min = Math.min(...d);
    const tied = d.map((x, i) => i).filter((i) => d[i] <= min + 1e-6);
    down = tied[0];
    const sum = tied.reduce((a, i) => v3.add(a, faces[i].normal), [0, 0, 0]);
    const l = Math.hypot(...sum);
    if (l > 1e-9) return { down, dir: sum.map((x) => x / l) };
  }
  return { down, dir: faces[down].normal.slice() };
}

/**
 * The hidden pocket that weights a die: the die shrunk by the wall (plus the
 * deepest cut and any edge rounding, so nothing ever breaks into it), then
 * cut by a plane square to the weighting direction. Only the part on the
 * side of the number that should come up is kept: that side gets lighter, so
 * the opposite face settles down. Strength 1 puts the plane through the
 * center (the most a hollow can do); smaller values move it out, making a
 * smaller pocket. Returns { verts, dir, offset, t } or a { skip } reason.
 */
export function weightPlan(die, settings, names, center = [0, 0, 0]) {
  const w = settings.weight;
  if (!w || w.number == null || w.number === '') return null;
  const strength = Math.max(0, Math.min(1, Number(w.strength ?? 60) / 100));
  if (strength <= 0) return null;
  const wd = weightDirection(die, settings, names, w.number);
  if (!wd) return { skip: `Weighting skipped: no face shows "${w.number}".` };
  const deepest = Math.max(0, ...die.faces.map((f, i) => faceEngraveDepth(settings, i)));
  const t = Math.max(0.4, Number(w.wall ?? 1.2)) + deepest + (die.rounding || 0);
  if (t >= die.inradius * 0.9) return { skip: 'Weighting skipped: the walls leave no room inside this die. Make the wall thinner or the die bigger.' };
  const { verts } = shrunkSolid(die, t, 0);
  const up = wd.dir.map((x) => -x); // the pocket goes on the side away from the down face
  const along = verts.map((p) => v3.dot(p, up));
  const c = v3.dot(center, up), hi = Math.max(...along);
  if (!(hi > c + 1e-3)) return { skip: 'Weighting skipped: no room for a pocket on that side.' };
  return { verts, dir: up, offset: c + (1 - strength) * (hi - c), t, down: wd.down };
}

/** Core geometry for a die: how far in it sits (t) and its edge radius. */
export function corePlan(die, settings) {
  const c = { ...DEFAULT_SETTINGS.core, ...(settings.core || {}) };
  if (!c.enabled) return null;
  const engrave = settings.style !== 'emboss';
  // "Backs of the numbers": engraving floors, or the surface under embossing.
  const t = (engrave ? Math.max(0.05, settings.depth) * (settings.balance ? BALANCE_RANGE[1] : 1) : 0) + Math.max(0, c.offset);
  const rCore = Math.max(0, die.rounding - t);
  const tooDeep = t >= die.inradius * 0.85;
  return { t, rCore, tooDeep };
}

function solidFrom(Manifold, spec, detail) {
  if (spec.roundCenters) return Manifold.hull(roundedBodyPoints({ roundCenters: spec.roundCenters }, spec.r, detail));
  return Manifold.hull(spec.verts);
}

/** Resolve the effective layout for a face. */
function layoutFor(settings, faceIdx) {
  return { ...DEFAULT_LAYOUT, ...settings.layout, ...(settings.faceOverrides[faceIdx] || {}) };
}

/**
 * Where a drawing sits on a face, in the face's 2D frame (v = up, the way
 * its number reads): centered on the flat area, in units of R (center to the
 * nearest flat edge), so one drawing fits every face of a die, big or small.
 * ext: how far the corners reach, in R.
 */
export function faceDrawFrame(face) {
  const flat = face.flat;
  const c = polygonCentroid(flat);
  let R = Infinity, far = 0;
  for (let i = 0; i < flat.length; i++) {
    const a = flat[i], b = flat[(i + 1) % flat.length];
    const ex = b[0] - a[0], ey = b[1] - a[1], len = Math.hypot(ex, ey) || 1;
    R = Math.min(R, ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / len);
    far = Math.max(far, Math.hypot(a[0] - c[0], a[1] - c[1]));
  }
  R = Math.abs(R);
  return { c, R, ext: far / R };
}

/** Faces a drawing goes on: the numbered ones. */
/**
 * Closest a drawing may come to face fi's edge (mm): the steep-edge minimum
 * (see minFaceMargins) or, inside a face border, the border plus clearance.
 * The drawing's own "distance from edge" can only add to this.
 */
export function drawingFloor(plan, settings, fi) {
  const reach = plan.borderReachAt?.[fi] || 0;
  return Math.max((plan.drawMinMargin || plan.minMargin)?.[fi] || 0, reach > 0 ? reach + Math.max(0, settings.borderClearance ?? 0.3) : 0);
}

export const drawFaces = (die) => die.faces.map((f, i) => i).filter((i) => !die.def.labelFaces || die.def.labelFaces(die.faces[i]));

/**
 * Smallest margin each face needs so engravings can't meet another face's
 * engravings (or break through its surface) inside a steep edge. A label
 * x mm inside face A, cut D deep, comes within x·sin α − D·cos α of face B
 * (α = interior angle between the faces). Keep that at least D + wall when B
 * is engraved too, or wall when it isn't. Measured from the true edge, so
 * the flat area's own inset (rounding, chamfer) counts toward it. Only
 * matters for sharp edges at steep angles: a sharp D4 (70.5°) or D3 (60°).
 */
export const ENGRAVE_WALL = 0.2; // mm of material kept between engravings
/** Deepest number cut (balance can deepen some faces). */
const numberDepthMax = (settings) => Math.max(0.05, settings.depth) * (settings.balance ? BALANCE_RANGE[1] : 1);
/** Does a drawing have anything to engrave (repeated outlines or per-face strokes)? */
export const drawingHas = (dr) => !!(dr && (dr.contours?.length || Object.values(dr.free || {}).some((c) => c?.length)));
const hasDrawing = (settings) => drawingHas(settings.drawing);
/** Drawing cut depth: its own, or the numbers'. */
export const drawingDepth = (settings) => Math.max(0.05, settings.drawing?.depth ?? settings.depth);
/** Deepest picture relief on this die (0 if none). */
const reliefDepthMax = (settings) => Math.max(0, projectionOf(settings)?.depth || 0, ...Object.values(settings.faceOverrides || {}).map((ov) => reliefOf(ov, settings.pictures)?.depth || 0));

/** Deepest cut on face i (numbers, drawing, its picture relief). */
const faceEngraveDepth = (settings, i) => Math.max(settings.style === 'emboss' ? 0 : numberDepthMax(settings),
  hasDrawing(settings) ? drawingDepth(settings) : 0, faceRelief(settings, i)?.depth || 0);

/**
 * Dself: how deep this face's cut is; Dother: how deep each neighbor's is.
 * Either may be a number or a function of the face index.
 */
function minFaceMargins(die, settings, Dself = numberDepthMax(settings), Dother = (i) => faceEngraveDepth(settings, i), force = false) {
  const dS = typeof Dself === 'function' ? Dself : () => Dself;
  const dO = typeof Dother === 'function' ? Dother : () => Dother;
  const none = die.faces.map(() => 0);
  // Raised numbers can't meet anything inside an edge; picture reliefs are always cut (force).
  if (settings.style === 'emboss' && !force) return none;
  const labeled = (f) => !die.def.labelFaces || die.def.labelFaces(f);
  return die.faces.map((A, ai) => {
    if (!labeled(A)) return 0;
    const DA = dS(ai);
    // Each other face's plane as a line in A's 2D frame (g·q < c inside), and
    // how far inside that line any engraving must stay.
    const rules = [];
    die.faces.forEach((B, bi) => {
      if (B === A) return;
      const g = [v3.dot(B.normal, A.u), v3.dot(B.normal, A.v)];
      const sinA = Math.hypot(g[0], g[1]);
      if (sinA < 0.05) return; // (nearly) parallel: never meet
      const cosA = -v3.dot(A.normal, B.normal);
      rules.push({ g, sinA, c: v3.dot(B.normal, B.origin) - v3.dot(B.normal, A.origin),
        x: (DA * cosA + (labeled(B) ? dO(bi) : 0) + ENGRAVE_WALL) / sinA });
    });
    // The area labels may use is the flat face shrunk by the margin; find the
    // smallest margin whose area keeps clear of every line.
    const ok = (m) => {
      const area = m > 0 ? insetPolygon(A.flat, m) : A.flat;
      if (!area || area.length < 3) return true;
      return rules.every(({ g, sinA, c, x }) => area.every((q) => (c - g[0] * q[0] - g[1] * q[1]) / sinA >= x - 1e-6));
    };
    if (ok(0)) return 0;
    let lo = 0, hi = 0.5;
    while (!ok(hi) && hi < 20) { lo = hi; hi *= 2; }
    for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (ok(mid)) hi = mid; else lo = mid; }
    return hi;
  });
}

/**
 * Build all label placements (pure JS: no WASM needed). Exposed separately so
 * the UI can preview layout boxes instantly.
 */
export function planLabels(settings, font) {
  const die = buildDie(settings.type, { ...settings, rounding: effectiveRounding(settings), chamfer: effectiveChamfer(settings) });
  const minMargin = minFaceMargins(die, settings);
  const drawMinMargin = hasDrawing(settings) ? minFaceMargins(die, settings, drawingDepth(settings)) : minMargin;
  const reliefMinMargin = reliefDepthMax(settings) > 0 ? minFaceMargins(die, settings, (i) => faceRelief(settings, i)?.depth || 0, undefined, true) : null;
  // Borders are engraved too: on steep sharp edges they move in just as far
  // as labels must (see minFaceMargins). reachAt = how far in it reaches.
  const baseReach = borderReach(settings);
  const baseInset = Math.max(0, settings.borderInset || 0);
  const borderInsets = die.faces.map((_, fi) => Math.max(baseInset, minMargin[fi]));
  const reachAt = (fi) => (baseReach > 0 ? baseReach - baseInset + borderInsets[fi] : 0);
  const graphics = settings.graphics || {};
  const glyphs = settings.glyphs || {};
  const faceOv = (fi) => settings.faceOverrides?.[fi] || {};
  const gfxById = (id) => (id && graphics[id]?.contours?.length ? graphics[id] : null);
  const texts = settings.labels && settings.labels.length === die.faces.length
    ? settings.labels
    : defaultLabels(die);
  const warnings = [];
  if (die.roundingClamped) {
    warnings.push(`Edge radius limited to ${die.rounding.toFixed(2)} mm: larger radii would leave almost no flat face.`);
  }
  const items = []; // one per label instance

  /**
   * What to draw for a value. Precedence: this face's own edits, then the
   * set-wide glyph table entry for the value, then the value itself.
   */
  const resolve = (value, ov = {}) => {
    const g = glyphs[glyphKey(settings.type, value)] || {};
    const graphic = ov.graphic ? gfxById(ov.graphic)
      : ov.text != null ? null
        : gfxById(g.graphic);
    const text = ov.text ?? (typeof g.text === 'string' && g.text !== '' ? g.text : value);
    return { value, text, graphic, mark: ov.mark ?? g.mark, scale: ov.scale ?? g.scale ?? 1 };
  };

  const vertexStyle = settings.type === 'd4' && settings.d4Style === 'vertex';
  const edgeStyle = settings.type === 'd4' && settings.d4Style === 'edge';
  const multi = vertexStyle || edgeStyle; // several numbers per face
  const d4v = vertexStyle ? d4VertexLabels(die) : null;
  const resolved = die.faces.map((_, i) => resolve(texts[i], faceOv(i)));
  // A face's name is the number it shows by default. On a corner-numbered
  // d4 that's the number which reads on top when the face is down: the one
  // corner number not printed on it.
  const defaults = defaultLabels(die);
  let blank = 0;
  const faceNames = die.faces.map((f, i) => (vertexStyle
    ? String([1, 2, 3, 4].find((n) => !f.vertIdx.includes(n - 1)))
    : defaults[i] != null ? String(defaults[i]) : `T${++blank}`)); // T = unnumbered tip faces
  const allTexts = resolved.map((r) => r.text);

  die.faces.forEach((face, fi) => {
    if (faceRelief(settings, fi)?.number === 'replace') return; // this face shows its picture instead
    const L = layoutFor(settings, fi);
    const flat = face.flat;
    const centroid = polygonCentroid(flat);
    const justifyDir = () => {
      let direction = directionVector(L.direction);
      if (L.mode === 'justify' && L.snapCorner) {
        const ci = nearestCorner(flat, direction);
        const d = sub(flat[ci], centroid);
        const l = Math.hypot(d[0], d[1]);
        direction = [d[0] / l, d[1] / l];
      }
      return direction;
    };
    const instances = [];
    const r = resolved[fi];
    if (edgeStyle && !faceOv(fi).graphic) {
      // Read-the-bottom D4: along each edge, the number of the face on the
      // other side of it. With the die resting on face B, all three visible
      // faces show B's number along their bottom edges.
      const poly = flat;
      poly.forEach((p, k) => {
        const q = poly[(k + 1) % poly.length];
        const a = face.vertIdx[k], b = face.vertIdx[(k + 1) % poly.length];
        const nb = die.faces.findIndex((g, j) => j !== fi && g.vertIdx.includes(a) && g.vertIdx.includes(b));
        if (nb < 0) return;
        const rc = resolve(String(defaults[nb]), { text: faceOv(fi).edgeTexts?.[k] });
        const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        const dir = sub(mid, centroid);
        const l = Math.hypot(dir[0], dir[1]);
        instances.push({
          ...rc, text: rc.graphic ? (rc.graphic.name || 'image') : rc.text,
          cornerIdx: null, cell: [p, q, centroid], direction: [dir[0] / l, dir[1] / l],
          // Upright when this edge is at the bottom: "up" points away from it.
          angle: Math.atan2(-dir[1], -dir[0]) - Math.PI / 2,
          L: { ...L, mode: 'justify' },
        });
      });
    } else if (vertexStyle && !faceOv(fi).graphic) {
      d4v[fi].forEach((value, ci) => {
        const rc = resolve(value, { text: faceOv(fi).cornerTexts?.[ci] });
        const dir = sub(flat[ci], centroid);
        const l = Math.hypot(dir[0], dir[1]);
        instances.push({
          ...rc, text: rc.graphic ? (rc.graphic.name || 'image') : rc.text,
          cornerIdx: ci, direction: [dir[0] / l, dir[1] / l],
          // Vertex-style d4 numbers always point at their corner.
          L: { ...L, mode: 'justify', orient: 'toward' },
        });
      });
    } else if (r.graphic) {
      instances.push({ ...r, text: r.graphic.name || 'image', cornerIdx: null, direction: justifyDir(), L });
    } else {
      if (r.text == null || r.text === '') return;
      // A lone label may use the whole face; only shared faces get cells.
      instances.push({ ...r, cornerIdx: null, direction: justifyDir(), L });
    }

    instances.forEach((inst, k) => { inst.k = k; });
    for (const inst of instances) {
      const { L: Li } = inst;
      const mark = inst.graphic ? 'none' : (inst.mark
        ?? ((settings.orientationMarkOn === 'all' ? !multi : needsOrientationMark(inst.text, multi ? [] : allTexts)) ? settings.orientationMark : 'none'));
      const opts = { tracking: settings.tracking, kerning: settings.kerning, mark, dotScale: settings.dotScale ?? 1.25, tol: 0.0005 };
      const base = inst.graphic ? buildGraphicLabel(inst.graphic) : buildLabel(font, inst.text, opts);
      if (!base) { warnings.push(`Face ${faceNames[fi]}: "${inst.text}" has no drawable glyphs in this font`); continue; }
      let ang = (Li.rotation * Math.PI) / 180;
      if (inst.angle != null) ang += inst.angle;
      else if (Li.mode === 'justify' && Li.orient === 'toward') {
        ang += Math.atan2(inst.direction[1], inst.direction[0]) - Math.PI / 2;
      }
      const label = rotateLabel(base, ang);
      const lopts = {
        mode: Li.mode, margin: Math.max(minMargin[fi], reachAt(fi) > 0 ? Math.max(Li.margin, reachAt(fi) + Math.max(0, settings.borderClearance ?? 0.3)) : Li.margin), offset: [Li.offsetX, Li.offsetY],
        direction: inst.direction, cornerIdx: inst.cornerIdx, cell: inst.cell, centerOn: Li.centerOn,
      };
      const analysis = analyzeLabel(flat, label, lopts);
      if (analysis.fit <= 0) {
        warnings.push(`Face ${faceNames[fi]}: no room for "${inst.text}" (${analysis.reason || 'margin too large'})`);
      }
      const g = Math.max(0.05, +inst.scale || 1);
      items.push({ face, fi, inst, Li, opts, ang, label, lopts, analysis, g });
    }
  });

  // Decide scales. Each label has a relative size g (from the glyph table or
  // a face edit). Sizes are worked out as a "base" height that g multiplies:
  //  - fixed: base = requested height
  //  - fit:   base = largest that fits inside the margin on its own face
  //           (g > 1 can't exceed the space). Every fitted label fills its
  //           face, so "same size on all faces" only applies to fixed sizes.
  // Uniform labels share one base: the largest every one of them can take.
  // settings.setScale caps that base so a whole set can match.
  const isUniform = (it) => it.Li.uniform && it.Li.sizeMode !== 'fit';
  const baseWant = (it) => (it.Li.sizeMode === 'fit'
    ? (it.analysis.fit * it.Li.fill) / Math.max(it.g, 1)
    : it.Li.size);
  const uniformItems = items.filter(isUniform);
  let uniformBase = uniformItems.length
    ? Math.min(...uniformItems.map((it) => Math.min(baseWant(it), it.analysis.fit / it.g)))
    : 0;
  const ownUniformBase = uniformBase;
  if (settings.setScale > 0 && uniformBase > settings.setScale) uniformBase = settings.setScale;
  for (const it of items) {
    const want = baseWant(it) * it.g;
    const s = isUniform(it) ? uniformBase * it.g : Math.min(want, it.analysis.fit);
    if (it.Li.sizeMode === 'fixed' && s < want - 1e-6 && !(settings.setScale > 0 && isUniform(it) && ownUniformBase * it.g >= want - 1e-6)) {
      it.shrunk = true;
    }
    it.scale = s;
    let p = placeLabel(it.analysis, it.label, s, it.lopts);
    if (!p && (it.lopts.cornerIdx != null || it.lopts.cell)) {
      // Too big for its corner/edge cell: fall back to the whole face.
      it.analysis = analyzeLabel(it.face.flat, it.label, { ...it.lopts, cornerIdx: null, cell: null });
      p = placeLabel(it.analysis, it.label, s, it.lopts);
    }
    // User drag / arrow-key offset for this label, kept inside the margin.
    it.autoPos = p;
    const nudge = settings.faceOverrides?.[it.fi]?.nudge?.[it.inst.k];
    if (p && nudge && (nudge[0] || nudge[1])) {
      p = clampTranslation(it.analysis, it.label, s, [p[0] + nudge[0], p[1] + nudge[1]]);
    }
    it.pos = p;
  }
  // Marks don't move the number when there's room: it's sized and placed on
  // its own and the mark is drawn beside it. Only when the mark would cross
  // the margin (a number filling its face) does the number slide the shortest
  // way that makes room for both, shrinking only if even that isn't enough.
  for (const it of items) {
    const mh = it.label.markHull, hps = it.analysis.hps;
    if (!it.pos || !mh || !hps) continue;
    const tol = 1e-6 * Math.max(1, it.scale);
    const fits = (sc, p) => mh.every(([x, y]) => hps.every(({ n, d }) => n[0] * (p[0] + x * sc) + n[1] * (p[1] + y * sc) <= d + tol));
    if (fits(it.scale, it.pos)) continue;
    const both = { hull: convexHull([...it.label.hull, ...mh]) };
    const s2 = Math.min(it.scale, maxScaleAnywhere(hps, both.hull) * (1 - 1e-9));
    if (!(s2 > 0)) continue;
    // Keep the number's center where it was, as near as the room allows.
    const c = it.analysis.c || [0, 0];
    const want = [it.pos[0] + c[0] * (it.scale - s2), it.pos[1] + c[1] * (it.scale - s2)];
    const p = clampTranslation({ hps }, both, s2, want);
    if (it.autoPos) it.autoPos = [it.autoPos[0] + p[0] - it.pos[0], it.autoPos[1] + p[1] - it.pos[1]];
    it.pos = p;
    it.scale = s2;
  }
  const shrunk = items.filter((it) => it.shrunk && it.scale > 0);
  if (shrunk.length) {
    const min = Math.min(...shrunk.map((it) => it.scale));
    warnings.push(
      `Requested ${items[0].Li.size} mm characters don't fit inside the margin on ${new Set(shrunk.map((x) => x.fi)).size} face(s); ` +
      `reduced to ${min.toFixed(2)} mm${isUniform(items[0]) ? ' on all faces (uniform)' : ''}.`,
    );
  }
  const contents = resolved.map((r, i) => (multi && !faceOv(i).graphic
    ? { text: plan_texts_for(i) }
    : r.graphic ? { graphic: r.graphic.name } : { text: r.text }));
  return { die, items, warnings, texts: allTexts, values: texts, contents, faceNames, uniformBase: ownUniformBase, borderInsets, minMargin, drawMinMargin, reliefMinMargin, borderReachAt: die.faces.map((_, fi) => reachAt(fi)) };

  function plan_texts_for(i) { return items.filter((it) => it.fi === i).map((it) => it.inst.text).join(' '); }
}

/**
 * Final label outlines (mm, face frame) for one planned item, re-flattened at
 * the real scale so curve error matches settings.curveTolerance in mm.
 */
export function labelOutlines(item, font, settings) {
  if (!item.pos || item.scale <= 0) return [];
  const tol = settings.curveTolerance / item.scale;
  // Graphics are already vectors; text is re-flattened at the final scale.
  const fine = item.inst.graphic
    ? item.label
    : rotateLabel(buildLabel(font, item.inst.text, { ...item.opts, tol }), item.ang);
  const { pos, scale } = item;
  return fine.parts.map((rings) => rings.map((ring) => ring.map(([x, y]) => [pos[0] + x * scale, pos[1] + y * scale])));
}

/** Build the final manifold. `wasm` is the initialized manifold-3d module. */
export function buildDieMesh(wasm, settings, font) {
  const { Manifold, CrossSection } = wasm;
  const plan = planLabels(settings, font);
  const { die } = plan;
  const trash = [];
  const keep = (m) => { trash.push(m); return m; };

  try {
    let body;
    if (die.rounding > 1e-4) {
      body = keep(Manifold.hull(roundedBodyPoints(die, die.rounding, Math.max(2, settings.sphereDetail | 0))));
    } else {
      body = keep(Manifold.hull(die.bodyVerts || die.verts));
    }
    // Tag the body so triangles can be traced back after booleans.
    body = keep(body.asOriginal());
    const bodyId = body.originalID();

    const solids = [];
    const draftLoss = [];
    const engrave = settings.style !== 'emboss';
    const depth = Math.max(0.05, settings.depth);
    const draft = (Math.max(0, Math.min(60, settings.draftAngle || 0)) * Math.PI) / 180;
    const over = 0.5;
    // Engrave: cutter from the floor (-depth) up through the surface into
    // air (+over). Emboss: from the top (+depth) down into the body
    // (-over). With draft, the narrow end is the floor/top and the outline
    // exactly matches the layout where it meets the face surface.
    const cutter = (cs, what, d = depth) => {
      const sgn = engrave ? -1 : 1;
      if (settings.engraveStyle === 'vgroove') return vGroove(wasm, cs, { depth: d, sgn, over, keep, settings });
      const { solid, lostArea } = draftedSolid(wasm, cs, { z0: sgn * d, zs: 0, z1: -sgn * over, angle: draft, tol: settings.curveTolerance });
      if (lostArea > 0.05) draftLoss.push(`${what}, ${(lostArea * 100).toFixed(0)}%)`);
      return solid ? keep(solid) : null;
    };
    const marks = []; // everything cut into (or raised on) a face, in face coordinates
    for (const item of plan.items) {
      const parts = labelOutlines(item, font, settings);
      if (!parts.length) continue;
      let cs = null;
      const fill = item.label.fill || 'NonZero';
      for (const rings of parts) {
        const piece = keep(new CrossSection(rings, fill));
        cs = cs ? keep(cs.add(piece)) : piece;
      }
      if (Math.abs(settings.strokeAdjust) > 1e-6) {
        cs = keep(cs.offset(settings.strokeAdjust, 'Round', 2, 24));
      }
      if (settings.engraveStyle === 'outline') {
        // Hollow characters: keep only a band just inside the outline.
        const w = Math.max(0.1, settings.outlineWidth || 0.45);
        cs = keep(cs.subtract(keep(cs.offset(-w, 'Miter', 4))));
      }
      // Remove points closer than a fraction of the curve tolerance.
      cs = keep(cs.simplify(settings.curveTolerance * 0.25));
      if (cs.isEmpty()) continue;
      // Balance groups: one per face, or per number when a face carries
      // several (D4 corner/edge numbering: each corner's number repeats on
      // three faces, so equal volume per number balances the corners).
      const multi = plan.items.filter((x) => x.fi === item.fi).length > 1;
      marks.push({ cs, fi: item.fi, face: item.face, group: multi ? `n:${item.inst.text}` : `f:${item.fi}`, what: `${item.inst.text} (face ${plan.faceNames[item.fi]}` });
    }

    // Face borders: rings following each flat face's outline.
    const reach = borderReach(settings);
    if (reach > 0) {
      const w = Math.max(0.1, settings.borderWidth || 0);
      const rings = settings.border === 'double' ? 2 : 1;
      die.faces.forEach((f, fi) => {
        const inset = plan.borderInsets?.[fi] ?? Math.max(0, settings.borderInset || 0);
        if (die.def.labelFaces && !die.def.labelFaces(f)) return; // e.g. crystal tips stay plain
        if (!f.flat || f.flat.length < 3) return;
        const flat = keep(new CrossSection([f.flat], 'NonZero'));
        let ring = null;
        const gap = borderGap(settings);
        for (let r = 0; r < rings; r++) {
          const from = inset + r * (w + gap);
          const outer = keep(flat.offset(-from, 'Miter', 4));
          const inner = keep(flat.offset(-(from + w), 'Miter', 4));
          const band = keep(outer.subtract(inner));
          ring = ring ? keep(ring.add(band)) : band;
        }
        if (!ring || ring.isEmpty()) return;
        marks.push({ cs: ring, fi, face: f, group: null, what: `border (face ${plan.faceNames[fi]}` }); // same on every face: not balanced
      });
    }

    // Balance: marks with more ink are cut shallower (and less ink deeper),
    // so every face removes about the same volume and the center of mass
    // stays put. V-grooves set their own depth, so they aren't adjusted.
    const faceDepth = new Map();
    plan.balance = null;
    // Drawing: one design on every numbered face, each face's copy turned
    // and/or mirrored as set, clipped to the flat area (inside any border)
    // and, if asked, kept clear of the numbers.
    const dr = settings.drawing;
    if (drawingHas(dr)) {
      const base = dr.contours?.length ? keep(new CrossSection(dr.contours, 'EvenOdd')) : null;
      const labelCs = new Map();
      for (const m of marks) {
        if (!m.group) continue; // borders
        labelCs.set(m.fi, labelCs.has(m.fi) ? keep(labelCs.get(m.fi).add(m.cs)) : m.cs);
      }
      const clear = Math.max(0, dr.clear ?? 0.4);
      for (const fi of drawFaces(plan.die)) {
        const face = plan.die.faces[fi];
        const ft = dr.faces?.[fi] || {};
        if (!face.flat || face.flat.length < 3) continue;
        const { c, R } = faceDrawFrame(face);
        let cs = null;
        // The repeated drawing (unless this face is left blank).
        if (base && !ft.off) {
          cs = keep(base.scale([R, R]));
          if (ft.mirror) cs = keep(cs.mirror([1, 0]));
          if (ft.rot) cs = keep(cs.rotate(ft.rot));
          cs = keep(cs.translate(c));
        }
        // Strokes drawn only on this face (they may continue onto neighbors),
        // stored relative to the face like the shared drawing but never turned.
        const own = dr.free?.[fi];
        if (own?.length) {
          const fcs = keep(keep(new CrossSection(own, 'EvenOdd')).scale([R, R]).translate(c));
          cs = cs ? keep(cs.add(fcs)) : fcs;
        }
        if (!cs) continue;
        const m = Math.max(drawingFloor(plan, settings, fi), Math.max(0, dr.margin ?? 0.6));
        const area = keep(keep(new CrossSection([face.flat], 'NonZero')).offset(-m, 'Miter', 4));
        cs = keep(cs.intersect(area));
        if (clear > 0 && labelCs.has(fi)) cs = keep(cs.subtract(keep(labelCs.get(fi).offset(clear, 'Round', 2, 24))));
        cs = keep(cs.simplify(settings.curveTolerance * 0.25));
        if (cs.isEmpty() || cs.area() < 1e-3) continue;
        marks.push({ cs, fi, face, group: null, depth: drawingDepth(settings), what: `drawing (face ${plan.faceNames[fi]}` });
      }
    }

    if (settings.balance && settings.engraveStyle !== 'vgroove') {
      const area = new Map();
      for (const m of marks) if (m.group) area.set(m.group, (area.get(m.group) || 0) + m.cs.area());
      const vals = [...area.values()].filter((a) => a > 1e-6);
      const mean = vals.reduce((a, b) => a + b, 0) / (vals.length || 1);
      let clamped = 0;
      for (const [g, a] of area) {
        const want = a > 1e-6 ? mean / a : 1;
        const f = Math.min(BALANCE_RANGE[1], Math.max(BALANCE_RANGE[0], want));
        if (Math.abs(f - want) > 1e-6) clamped++;
        faceDepth.set(g, depth * f);
      }
      plan.balance = { clamped, min: Math.min(...faceDepth.values()), max: Math.max(...faceDepth.values()) };
    }
    for (const m of marks) {
      const solid = cutter(m.cs, m.what, m.depth ?? faceDepth.get(m.group) ?? depth);
      if (solid) solids.push(keep(solid.transform(faceMatrix(m.face))));
    }

    if (draftLoss.length) {
      plan.warnings.push(
        `Draft angle is too steep for the stroke width: parts of ${draftLoss.slice(0, 4).join(', ')}` +
        `${draftLoss.length > 4 ? ` and ${draftLoss.length - 4} more` : ''} don't reach full depth. ` +
        'Reduce the draft angle or depth, or increase stroke weight.',
      );
    }
    const bodyMesh = body.getMesh();
    const bodyCom = centerOfMass(bodyMesh.vertProperties, bodyMesh.triVerts);
    let result = body;
    if (solids.length) {
      const all = keep(Manifold.union(solids));
      result = keep(engrave ? body.subtract(all) : body.add(all));
      result = dropSlivers(Manifold, result, keep);
    }
    // Picture reliefs: always cut into the face, deeper where the picture is darker.
    const reliefCuts = [];
    const reliefIds = new Set(); // provenance of picture cuts, for depth shading in the preview
    const proj = projectionOf(settings);
    const projF = proj ? projectionFrame(plan.die.faces, proj, settings.pictures[proj.id]) : null;
    const awayFaces = [];
    for (const fi of drawFaces(plan.die)) {
      const r = faceRelief(settings, fi);
      const face = plan.die.faces[fi];
      if (!r || !face.flat || face.flat.length < 3) continue;
      if (r.projected && (!projF || !facesViewer(face, projF))) { awayFaces.push(plan.faceNames?.[fi] ?? fi + 1); continue; }
      const reach = plan.borderReachAt?.[fi] || 0;
      const m = Math.max(plan.reliefMinMargin?.[fi] || 0, Math.max(0, r.margin), reach > 0 ? reach + Math.max(0, settings.borderClearance ?? 0.3) : 0);
      let areaCs = keep(keep(new CrossSection([face.flat], 'NonZero')).offset(-m, 'Miter', 4));
      if (r.number === 'behind') {
        let nums = null;
        for (const mk of marks) if (mk.group && mk.fi === fi) nums = nums ? keep(nums.add(mk.cs)) : mk.cs;
        if (nums) areaCs = keep(areaCs.subtract(keep(nums.offset(Math.max(0, r.clear), 'Round', 2, 24))));
      }
      if (areaCs.isEmpty()) continue;
      const area = insetPolygon(face.flat, m);
      if (!area || area.length < 3) continue;
      const pic = settings.pictures[r.id];
      const fr = faceDrawFrame(face);
      const place = r.projected ? projectionPlacement(face, projF) : reliefPlacement(area, fr.c, pic, { ...r, R: fr.R });
      const box = keep(reliefCutter(wasm, area, pic, r, place, { res: Math.max(0.05, settings.reliefRes || 0.2) }));
      const prism = keep(keep(keep(Manifold.extrude(areaCs, r.depth + 2)).translate([0, 0, -r.depth - 1])).asOriginal());
      const boxO = keep(box.asOriginal());
      reliefIds.add(boxO.originalID()); reliefIds.add(prism.originalID());
      const cut = keep(boxO.intersect(prism));
      if (!cut.isEmpty()) reliefCuts.push(keep(cut.transform(faceMatrix(face))));
    }
    if (awayFaces.length) plan.warnings.push(`Projected picture skips face${awayFaces.length > 1 ? 's' : ''} ${awayFaces.join(', ')}: turned away from the viewing angle.`);
    if (reliefCuts.length) {
      result = keep(result.subtract(keep(Manifold.union(reliefCuts))));
      result = dropSlivers(Manifold, result, keep);
      if (reliefCuts.length < drawFaces(plan.die).length) {
        plan.warnings.push(`Pictures on ${reliefCuts.length} face(s) remove material from those faces only, so the die may roll slightly unevenly.`);
      }
    }
    // Weighting: a sealed pocket inside, on the favored number's side.
    let pocketId = -1;
    plan.weight = null;
    const wp = weightPlan(die, settings, plan.faceNames, bodyCom);
    if (wp?.skip) plan.warnings.push(wp.skip);
    else if (wp && settings.core?.enabled) plan.warnings.push('Weighting skipped: it can\'t be combined with a blank core.');
    else if (wp) {
      const pocket = keep(keep(keep(Manifold.hull(wp.verts)).trimByPlane(wp.dir, wp.offset)).asOriginal());
      if (!pocket.isEmpty() && pocket.volume() > 1e-3) {
        pocketId = pocket.originalID();
        result = keep(result.subtract(pocket));
        plan.weight = { volume: pocket.volume(), wall: wp.t, number: String(settings.weight.number) };
      }
    }
    // Blank core: a separate solid (the numbered die itself stays solid).
    let core = null;
    const cp = corePlan(die, settings);
    if (cp?.tooDeep) {
      plan.warnings.push(`Core skipped: depth plus offset (${cp.t.toFixed(2)} mm) leaves almost nothing inside this die. Reduce the offset.`);
    } else if (cp) {
      const detail = Math.max(2, settings.sphereDetail | 0);
      const coreSolid = keep(solidFrom(Manifold, shrunkSolid(die, cp.t, cp.rCore), detail));
      const cm = coreSolid.getMesh();
      core = {
        positions: cm.vertProperties.slice(), indices: cm.triVerts.slice(),
        volume: coreSolid.volume(), triangles: coreSolid.numTri(), status: coreSolid.status(),
        t: cp.t,
      };
    }

    // Which triangles came from labels (for preview coloring), read from
    // manifold's provenance runs.
    const raw = result.getMesh();
    const rawLabel = new Uint8Array(raw.triVerts.length / 3);
    if (raw.runIndex && raw.runOriginalID) {
      for (let r = 0; r < raw.runOriginalID.length; r++) {
        if (raw.runOriginalID[r] === bodyId || raw.runOriginalID[r] === pocketId) continue;
        // 1: numbers and drawings (solid ink); 2: picture reliefs (shaded by depth).
        rawLabel.fill(reliefIds.has(raw.runOriginalID[r]) ? 2 : 1, raw.runIndex[r] / 3, raw.runIndex[r + 1] / 3);
      }
    }
    // Collapse zero-area triangles and redundant collinear vertices left at
    // coplanar junctions. Provenance boundaries block simplification, so do
    // it on a provenance-free copy. 10 nm is far below any printer's
    // resolution, and manifold guarantees the result stays watertight.
    const plain = keep(new Manifold(new wasm.Mesh({ numProp: 3, vertProperties: raw.vertProperties, triVerts: raw.triVerts })));
    result = keep(plain.simplify(1e-5));
    result = dropSlivers(Manifold, result, keep); // simplify can pinch off crumbs
    const mesh = result.getMesh();
    const triLabel = transferLabels(raw, rawLabel, mesh);
    const stats = {
      status: result.status(),
      genus: result.genus(),
      triangles: result.numTri(),
      vertices: result.numVert(),
      volume: result.volume(),
      surfaceArea: result.surfaceArea(),
    };
    // Balance report: how far the center of mass moved from the plain
    // body's, and toward which face (the heavy side).
    const com = centerOfMass(mesh.vertProperties, mesh.triVerts);
    const off = v3.sub(com, bodyCom);
    const offset = Math.hypot(...off);
    let lean = -1, best = 0;
    die.faces.forEach((f, i) => { const d = v3.dot(f.normal, off); if (d > best) { best = d; lean = i; } });
    stats.balance = {
      offset, vector: off, leanFace: lean >= 0 && offset > 1e-6 ? plan.faceNames[lean] : null,
      depths: plan.balance,
      weight: plan.weight,
      odds: rollOdds(die, settings, plan.faceNames, bodyCom, com),
    };
    return {
      positions: mesh.vertProperties.slice(), // numProp is 3: plain xyz
      indices: mesh.triVerts.slice(),
      triLabel,
      core,
      stats,
      plan,
    };
  } finally {
    for (const m of trash) { try { m.delete(); } catch { /* already freed */ } }
  }
}

/**
 * V-groove (V-carve) cutter: walls slope at vAngle from vertical until they
 * meet, so wide strokes go deep and thin strokes stay shallow, capped at
 * `depth`. Built as the union of drafted cutters with floors at several
 * depths; each level's floor is the outline shrunk by depth·tan(angle).
 */
function vGroove(wasm, cs, { depth, sgn, over, keep, settings }) {
  const ang = (Math.max(10, Math.min(60, settings.vAngle || 30)) * Math.PI) / 180;
  const t = Math.tan(ang);
  // Deepest point: where the shrunk outline vanishes (bisection on offset).
  const alive = (d) => { const n = cs.offset(-d * t, 'Miter', 4); const ok = !n.isEmpty() && n.area() > 1e-6; n.delete(); return ok; };
  let lo = 0, hi = depth;
  if (alive(hi)) lo = hi;
  else for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (alive(m)) lo = m; else hi = m; }
  const dmax = lo;
  if (!(dmax > 1e-3)) return null;
  const tol = Math.max(settings.curveTolerance, 0.01);
  const full = (src, d) => {
    // Fewer outline points = far fewer hull pieces; 0.01 mm is invisible.
    const simple = src.simplify(0.01);
    const out = draftedSolid(wasm, simple, { z0: sgn * d, zs: 0, z1: -sgn * over, angle: ang, tol }).solid;
    simple.delete();
    return out;
  };
  const parts = [];
  const main = full(cs, dmax);
  if (main) parts.push(main);
  // Strokes too thin to reach dmax: their V bottoms out higher. Only those
  // regions (plus a skirt) get extra, shallower levels, so bold characters
  // cost one cutter and the final union stays small.
  const r = dmax * t;
  const opened = cs.offset(-r, 'Miter', 4).offset(r, 'Miter', 4);
  const lost = cs.subtract(opened);
  opened.delete();
  if (lost.area() > 1e-4) {
    const levels = Math.max(2, Math.min(6, Math.ceil(r / 0.08)));
    for (let i = levels - 1; i >= 1; i--) {
      const d = (dmax * i) / levels;
      const skirt = lost.offset(d * t + 0.1, 'Round', 2, 16);
      const sub = cs.intersect(skirt);
      skirt.delete();
      if (!sub.isEmpty()) { const s2 = full(sub, d); if (s2) parts.push(s2); }
      sub.delete();
    }
  }
  lost.delete();
  if (!parts.length) return null;
  const u = wasm.Manifold.union(parts);
  for (const p of parts) p.delete();
  // A V-carve never leaves the outline below the surface; clipping to the
  // outline's prism removes miter spikes at acute corners.
  // (2 µm outside the outline, so the clip never coincides with the face edge.)
  const grown = cs.offset(0.002, 'Miter', 4);
  const prism = wasm.Manifold.extrude(grown, depth + 2 * over).translate([0, 0, -depth - over]);
  grown.delete();
  const out = u.intersect(prism);
  u.delete(); prism.delete();
  return keep(out);
}
