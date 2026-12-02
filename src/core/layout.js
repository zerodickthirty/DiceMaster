// Pure 2D layout math for placing labels on die faces.
//
// Conventions: polygons are arrays of [x, y], counter-clockwise. A convex
// region is described by half-planes {n:[x,y], d} meaning n·p <= d, with n a
// unit outward normal.
//
// A label is described (at scale 1, i.e. 1 unit = 1 cap height) by:
//   hull: convex hull of its ink, used for exact containment tests
//   bbox: {minX, minY, maxX, maxY}, used for centering
// Placing a label means choosing a scale s (mm per cap height) and a
// translation p (mm) such that p + s*h lies inside the allowed region for all
// hull points h.

const EPS = 1e-9;

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const mul = (a, s) => [a[0] * s, a[1] * s];
export const rot = (a, ang) => {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [a[0] * c - a[1] * s, a[0] * s + a[1] * c];
};

export function polygonArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function polygonCentroid(poly) {
  if (poly.length === 0) return [0, 0];
  const avg = () => mul(poly.reduce((acc, p) => add(acc, p), [0, 0]), 1 / poly.length);
  if (poly.length < 3) return avg();
  // Work relative to the first vertex to avoid cancellation on small or
  // far-from-origin polygons, and fall back to the vertex average when the
  // polygon is (nearly) degenerate, e.g. the single feasible point of a
  // label at its maximum size.
  const o = poly[0];
  let a = 0, cx = 0, cy = 0, ext = 0;
  for (let i = 1; i < poly.length - 1; i++) {
    const p = sub(poly[i], o), q = sub(poly[i + 1], o);
    const cr = p[0] * q[1] - q[0] * p[1];
    a += cr;
    cx += (p[0] + q[0]) * cr;
    cy += (p[1] + q[1]) * cr;
  }
  for (const p of poly) ext = Math.max(ext, Math.abs(p[0] - o[0]), Math.abs(p[1] - o[1]));
  if (Math.abs(a) <= 1e-6 * ext * ext || ext < 1e-9) return avg();
  return [o[0] + cx / (3 * a), o[1] + cy / (3 * a)];
}

/** Andrew's monotone chain. Returns CCW hull without collinear points. */
export function convexHull(points) {
  const pts = points
    .map((p) => [p[0], p[1]])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length <= 2) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= EPS) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= EPS) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

/** Half-planes of a CCW convex polygon. */
export function halfPlanes(poly) {
  const hp = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const e = sub(b, a);
    const len = Math.hypot(e[0], e[1]);
    if (len < EPS) continue;
    const n = [e[1] / len, -e[0] / len];
    hp.push({ n, d: dot(n, a) });
  }
  return hp;
}

/** Sutherland–Hodgman clip of a convex polygon by n·p <= d. */
export function clipHalfPlane(poly, n, d) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = dot(n, a) - d, db = dot(n, b) - d;
    const ina = da <= EPS, inb = db <= EPS;
    if (ina) out.push(a);
    if (ina !== inb) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/** Intersect half-planes into a convex polygon (may be empty). */
export function intersectHalfPlanes(hps, bound = 1e4) {
  let poly = [[-bound, -bound], [bound, -bound], [bound, bound], [-bound, bound]];
  for (const { n, d } of hps) {
    poly = clipHalfPlane(poly, n, d);
    if (poly.length === 0) return [];
  }
  return dedupe(poly);
}

function dedupe(poly, tol = 1e-7) {
  const out = [];
  for (const p of poly) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > tol) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol) out.pop();
  }
  return out;
}

/** Inset a convex polygon by distance m (positive = shrink). */
export function insetPolygon(poly, m) {
  return intersectHalfPlanes(halfPlanes(poly).map(({ n, d }) => ({ n, d: d - m })));
}

/** Translations p such that p + s*hull ⊂ region(hps). */
function feasibleTranslations(hps, hull, s) {
  return intersectHalfPlanes(
    hps.map(({ n, d }) => {
      let m = -Infinity;
      for (const h of hull) m = Math.max(m, dot(n, h));
      return { n, d: d - s * m };
    }),
  );
}

function nonEmpty(poly) {
  return poly.length > 0;
}

/**
 * Largest scale at which the label (anchored so that point `c` of the label
 * lands on `target`) fits inside region. Closed form, since every constraint
 * is linear in s.
 */
export function maxScaleAnchored(hps, hull, c, target) {
  let s = Infinity;
  for (const { n, d } of hps) {
    const slack = d - dot(n, target);
    if (slack < -EPS) return 0; // anchor itself is outside region
    let m = -Infinity;
    for (const h of hull) m = Math.max(m, dot(n, sub(h, c)));
    if (m > EPS) s = Math.min(s, slack / m);
  }
  return s;
}

/** Largest scale at which the label fits anywhere inside region. */
export function maxScaleAnywhere(hps, hull) {
  let lo = 0, hi = 1;
  while (nonEmpty(feasibleTranslations(hps, hull, hi)) && hi < 1e6) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (nonEmpty(feasibleTranslations(hps, hull, mid))) lo = mid;
    else hi = mid;
  }
  // Back off by 1 ppm so the feasible set keeps a little area: at the exact
  // limit it degenerates to a segment/point and clipping becomes unstable.
  return lo * (1 - 1e-6);
}

/** Point of convex polygon maximizing u·p; ties resolved to the middle. */
function extremePoint(poly, u) {
  let best = -Infinity;
  for (const p of poly) best = Math.max(best, dot(u, p));
  const tops = poly.filter((p) => dot(u, p) >= best - 1e-6);
  return polygonCentroid(convexHull(tops).length ? convexHull(tops) : tops);
}

export const bboxCenter = (b) => [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];

function orderCCWPoly(poly) {
  return polygonArea(poly) < 0 ? poly.slice().reverse() : poly;
}

/**
 * Region a label may occupy when justified toward a corner: the part of the
 * face closer to that corner than to the others (vertex, adjacent edge
 * midpoints, centroid). Keeps multiple per-corner labels from colliding.
 */
export function cornerCell(face, cornerIdx) {
  const n = face.length;
  const v = face[cornerIdx];
  const prev = face[(cornerIdx - 1 + n) % n];
  const next = face[(cornerIdx + 1) % n];
  const c = polygonCentroid(face);
  return [v, mul(add(v, next), 0.5), c, mul(add(v, prev), 0.5)];
}

/**
 * Compute the largest scale a label could use on a face under the given
 * layout. Returns {fit, region, anchor info} used later by placeLabel.
 *
 * opts:
 *   mode: 'center' | 'box' | 'justify'
 *   margin: mm distance from face edges
 *   offset: [x, y] mm user nudge (center mode)
 *   direction: [x, y] unit vector (justify mode)
 *   cornerIdx: number|null — when justifying to a specific corner, its index
 *   centerOn: 'ink' | 'cap' — which box is centered
 */
export function analyzeLabel(face, label, opts) {
  const region = insetPolygon(face, opts.margin);
  if (region.length < 3) return { fit: 0, region, reason: 'margin larger than face' };
  let hps = halfPlanes(region);
  // Labels arrive already rotated into the face frame, with their anchor
  // points (ink-box center / cap-box center) rotated alongside.
  const c = opts.centerOn === 'cap' ? label.capCenter : label.inkCenter;
  if (opts.mode === 'center') {
    const target = add(polygonCentroid(face), opts.offset || [0, 0]);
    return { fit: maxScaleAnchored(hps, label.hull, c, target), region, hps, c, target };
  }
  if (opts.mode === 'justify' && (opts.cornerIdx != null || opts.cell)) {
    // Restrict to the corner's (or edge's) cell so neighbouring labels on the
    // same face can't overlap.
    const cellPoly = opts.cell ? orderCCWPoly(opts.cell) : cornerCell(face, opts.cornerIdx);
    const cell = intersectHalfPlanes([...hps, ...halfPlanes(cellPoly)]);
    if (cell.length >= 3) {
      hps = halfPlanes(cell);
      return { fit: maxScaleAnywhere(hps, label.hull), region: cell, hps, c };
    }
  }
  return { fit: maxScaleAnywhere(hps, label.hull), region, hps, c };
}

/**
 * Place a label at scale s. Returns translation p (mm) or null if impossible.
 */
export function placeLabel(analysis, label, s, opts) {
  const { hps, c } = analysis;
  if (!hps) return null;
  let p;
  if (opts.mode === 'center') {
    p = sub(analysis.target, mul(c, s));
  } else {
    const F = feasibleTranslations(hps, label.hull, s);
    if (F.length === 0) return null;
    // Box: center the label within the space it can move in (a single point
    // when the label is at max size). Justify: push it as far as possible in
    // the requested direction.
    p = opts.mode === 'box' ? polygonCentroid(F) : extremePoint(F, opts.direction);
  }
  // Never return a placement that breaks the margin.
  const tol = 1e-6 * Math.max(1, s);
  for (const { n, d } of hps) {
    for (const h of label.hull) {
      if (n[0] * (p[0] + s * h[0]) + n[1] * (p[1] + s * h[1]) > d + tol) return null;
    }
  }
  return p;
}

/**
 * Nearest allowed position to p for a label at scale s: p itself if the label
 * fits there, otherwise the closest point at which it stays inside the
 * region (margin respected). Used for user drags / nudges.
 */
export function clampTranslation(analysis, label, s, p) {
  const { hps } = analysis;
  if (!hps) return p;
  const F = feasibleTranslations(hps, label.hull, s);
  if (F.length === 0) return p;
  if (F.length < 3) return polygonCentroid(F);
  const inside = halfPlanes(F).every(({ n, d }) => dot(n, p) <= d + 1e-9);
  if (inside) return p;
  let best = null, bestD = Infinity;
  for (let i = 0; i < F.length; i++) {
    const a = F[i], b = F[(i + 1) % F.length];
    const ab = sub(b, a);
    const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
    const q = add(a, mul(ab, t));
    const dd = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (dd < bestD) { bestD = dd; best = q; }
  }
  return best;
}

/** Map a compass name or angle in degrees to a unit vector (face frame). */
export function directionVector(dir) {
  const named = {
    top: 90, 'top-right': 45, right: 0, 'bottom-right': -45,
    bottom: -90, 'bottom-left': -135, left: 180, 'top-left': 135,
  };
  const deg = typeof dir === 'number' ? dir : named[dir] ?? 90;
  const r = (deg * Math.PI) / 180;
  return [Math.cos(r), Math.sin(r)];
}

/** Index of the polygon vertex whose direction from the centroid best matches u. */
export function nearestCorner(face, u) {
  const c = polygonCentroid(face);
  let best = -Infinity, idx = 0;
  face.forEach((v, i) => {
    const d = sub(v, c);
    const s = dot(d, u) / Math.hypot(d[0], d[1]);
    if (s > best) { best = s; idx = i; }
  });
  return idx;
}
