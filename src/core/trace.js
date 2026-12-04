// Raster → vector tracing for face graphics (pure JS, no DOM).
//
// Input is a coverage field in [0,1] (1 = part of the graphic). Contours are
// extracted with marching squares using linear interpolation along cell
// edges, so anti-aliased or blurred edges give sub-pixel-accurate, smooth
// outlines instead of pixel staircases. Contours are then simplified with
// Douglas–Peucker and tiny specks dropped.

/** Separable box blur (applied `passes` times ≈ gaussian). */
export function blur(field, w, h, radius, passes = 2) {
  if (radius <= 0) return field;
  let src = Float32Array.from(field);
  let tmp = new Float32Array(src.length);
  const r = Math.max(1, Math.round(radius));
  const norm = 1 / (2 * r + 1);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = acc * norm;
        acc += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        src[y * w + x] = acc * norm;
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
  }
  return src;
}

/**
 * Marching squares iso-contours at `threshold`. The field is treated as
 * padded with 0 so every contour closes. Returns rings in pixel coordinates
 * (x right, y down).
 */
export function marchingSquares(field, w, h, threshold = 0.5) {
  const W = w + 2, H = h + 2; // padded grid
  const val = (x, y) => (x <= 0 || y <= 0 || x > w || y > h ? 0 : field[(y - 1) * w + (x - 1)]);
  const pts = new Map(); // edge id -> [x, y]
  // Edge ids: horizontal edge (x,y)-(x+1,y) = 2*(y*W+x); vertical (x,y)-(x,y+1) = 2*(y*W+x)+1
  const point = (id, ax, ay, bx, by, va, vb) => {
    if (!pts.has(id)) {
      const t = (threshold - va) / (vb - va);
      pts.set(id, [ax + (bx - ax) * t - 1, ay + (by - ay) * t - 1]); // undo padding
    }
    return id;
  };
  const next = new Map(); // from edge id -> to edge id
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      // Corners clockwise (y down): TL, TR, BR, BL
      const v = [val(x, y), val(x + 1, y), val(x + 1, y + 1), val(x, y + 1)];
      const ins = v.map((q) => q >= threshold);
      if (ins[0] === ins[1] && ins[1] === ins[2] && ins[2] === ins[3]) continue;
      const cx = [x, x + 1, x + 1, x], cy = [y, y, y + 1, y + 1];
      const edgeId = [2 * (y * W + x), 2 * (y * W + x + 1) + 1, 2 * ((y + 1) * W + x), 2 * (y * W + x) + 1];
      // Crossings around the cell, clockwise; tag as exit (in→out) or enter.
      const cr = [];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        if (ins[i] !== ins[j]) {
          cr.push({ id: point(edgeId[i], cx[i], cy[i], cx[j], cy[j], v[i], v[j]), exit: ins[i] });
        }
      }
      // Saddle with an "outside" center: connect each exit to the previous
      // enter instead of the next one (keeps inside corners separate).
      const saddle = cr.length === 4;
      const centerIn = (v[0] + v[1] + v[2] + v[3]) / 4 >= threshold;
      for (let k = 0; k < cr.length; k++) {
        if (!cr[k].exit) continue;
        const partner = saddle && !centerIn ? cr[(k + cr.length - 1) % cr.length] : cr[(k + 1) % cr.length];
        next.set(cr[k].id, partner.id);
      }
    }
  }
  const rings = [];
  const seen = new Set();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const ring = [];
    let cur = start;
    while (cur !== undefined && !seen.has(cur)) {
      seen.add(cur);
      ring.push(pts.get(cur));
      cur = next.get(cur);
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

export function ringArea(r) {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Douglas–Peucker on a closed ring. */
export function simplifyRing(ring, tol) {
  if (ring.length < 4) return ring;
  // Split at the two most distant points so both halves are open polylines.
  let i0 = 0, i1 = 0, best = -1;
  for (let i = 0; i < ring.length; i++) {
    const d = (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2;
    if (d > best) { best = d; i1 = i; }
  }
  if (i1 === 0) return ring;
  const half = (a, b) => {
    const out = [];
    for (let i = a; i !== b; i = (i + 1) % ring.length) out.push(ring[i]);
    out.push(ring[b]);
    return out;
  };
  const dp = (pts) => {
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [s, e] = stack.pop();
      const [ax, ay] = pts[s], [bx, by] = pts[e];
      const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy);
      let md = -1, mi = -1;
      for (let i = s + 1; i < e; i++) {
        const d = l < 1e-12 ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay) : Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / l;
        if (d > md) { md = d; mi = i; }
      }
      if (md > tol) { keep[mi] = 1; stack.push([s, mi], [mi, e]); }
    }
    return pts.filter((_, i) => keep[i]);
  };
  const a = dp(half(i0, i1)), b = dp(half(i1, i0));
  return a.concat(b.slice(1, -1));
}

/**
 * Full tracing pipeline.
 * opts: threshold (0..1), smooth (px blur radius), minArea (px²),
 *       simplify (px tolerance)
 * Returns { contours (normalized: height = 1, y up, origin at bbox min),
 *           aspect, pointCount }
 */
export function traceField(field, w, h, opts = {}) {
  const { threshold = 0.5, smooth = 1, minArea = 4, simplify = 0.2 } = opts;
  const f = smooth > 0 ? blur(field, w, h, smooth) : field;
  let rings = marchingSquares(f, w, h, threshold)
    .filter((r) => Math.abs(ringArea(r)) >= minArea)
    .map((r) => simplifyRing(r, simplify))
    .filter((r) => r.length >= 3);
  if (!rings.length) return { contours: [], aspect: 1, pointCount: 0 };
  // raw: pixel coordinates as traced (y down), for callers that keep their own frame.
  if (opts.raw) return { contours: rings, aspect: 1, pointCount: rings.reduce((n, r) => n + r.length, 0) };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rings) for (const [x, y] of r) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const hgt = Math.max(maxY - minY, 1e-9);
  const k = 1 / hgt;
  // Flip y (image is y-down); round to keep stored data compact.
  const contours = rings.map((r) => r.map(([x, y]) => [
    Math.round((x - minX) * k * 1e5) / 1e5,
    Math.round((maxY - y) * k * 1e5) / 1e5,
  ]));
  return { contours, aspect: (maxX - minX) / hgt, pointCount: contours.reduce((s, r) => s + r.length, 0) };
}
