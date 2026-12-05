// Turn a string into label outlines using real glyph geometry.
//
// Output units: 1 unit = the font's cap height, baseline at y = 0, y up.
// That makes "scale" equal to character height in mm, so a fixed size means
// the same visual height on every face, whatever the string is.

import { convexHull, rot } from './layout.js';

/** Font cap height in font units, measured from real outlines when possible. */
export function capHeight(font) {
  const os2 = font.tables.os2;
  if (os2 && os2.sCapHeight > 0) return os2.sCapHeight;
  for (const ch of ['H', '0', 'I']) {
    const g = font.charToGlyph(ch);
    if (g && g.index !== 0) {
      const bb = g.getBoundingBox();
      if (bb.y2 > 0) return bb.y2;
    }
  }
  return font.unitsPerEm * 0.7;
}

/**
 * Shape a string into path commands.
 * opts.tracking: extra space between glyphs, in cap heights
 * opts.kerning: apply the font's kerning pairs
 * Returns { contours: [[cmd...]...] } with commands in cap-height units.
 */
export function shapeText(font, text, opts = {}) {
  const tracking = opts.tracking ?? 0;
  const kerning = opts.kerning ?? true;
  const cap = capHeight(font);
  const k = 1 / cap;
  let glyphs;
  try {
    glyphs = font.stringToGlyphs(text);
  } catch {
    // Some fonts use GSUB lookups opentype.js can't apply; map chars directly.
    glyphs = Array.from(text, (ch) => font.charToGlyph(ch));
  }
  const elements = []; // one element per glyph; each is a list of contours
  let x = 0;
  glyphs.forEach((g, i) => {
    // getPath uses y-down screen coordinates; flip to y-up.
    const path = g.getPath(0, 0, font.unitsPerEm);
    const contours = [];
    let cur = null;
    for (const c of path.commands) {
      if (c.type === 'M') {
        if (cur && cur.length > 1) contours.push(cur);
        cur = [{ type: 'M', x: (c.x + x) * k, y: -c.y * k }];
      } else if (c.type === 'L') {
        cur.push({ type: 'L', x: (c.x + x) * k, y: -c.y * k });
      } else if (c.type === 'Q') {
        cur.push({ type: 'Q', x1: (c.x1 + x) * k, y1: -c.y1 * k, x: (c.x + x) * k, y: -c.y * k });
      } else if (c.type === 'C') {
        cur.push({
          type: 'C',
          x1: (c.x1 + x) * k, y1: -c.y1 * k,
          x2: (c.x2 + x) * k, y2: -c.y2 * k,
          x: (c.x + x) * k, y: -c.y * k,
        });
      } else if (c.type === 'Z') {
        if (cur && cur.length > 1) contours.push(cur);
        cur = null;
      }
    }
    if (cur && cur.length > 1) contours.push(cur);
    if (contours.length) elements.push(contours);
    x += g.advanceWidth || 0;
    if (i < glyphs.length - 1) {
      if (kerning) x += font.getKerningValue(g, glyphs[i + 1]) || 0;
      x += tracking * cap;
    }
  });
  return { elements };
}

/**
 * Flatten path commands into polygons. Curves are subdivided adaptively so
 * the chord error stays under `tol` (in output units), which gives smooth
 * glyphs without wasting triangles on straight-ish segments.
 */
export function flatten(contours, tol) {
  const polys = [];
  for (const cmds of contours) {
    const pts = [];
    let px = 0, py = 0;
    for (const c of cmds) {
      if (c.type === 'M' || c.type === 'L') {
        pts.push([c.x, c.y]);
      } else if (c.type === 'Q') {
        // Convert to cubic for one subdivision routine.
        const x1 = px + (2 / 3) * (c.x1 - px), y1 = py + (2 / 3) * (c.y1 - py);
        const x2 = c.x + (2 / 3) * (c.x1 - c.x), y2 = c.y + (2 / 3) * (c.y1 - c.y);
        cubic(pts, px, py, x1, y1, x2, y2, c.x, c.y, tol, 0);
      } else if (c.type === 'C') {
        cubic(pts, px, py, c.x1, c.y1, c.x2, c.y2, c.x, c.y, tol, 0);
      }
      px = c.x; py = c.y;
    }
    const clean = cleanRing(pts, tol * 0.05);
    if (clean.length >= 3) polys.push(clean);
  }
  return polys;
}

function cubic(out, x0, y0, x1, y1, x2, y2, x3, y3, tol, depth) {
  // Flatness: max distance of control points from the chord.
  const dx = x3 - x0, dy = y3 - y0;
  const len = Math.hypot(dx, dy);
  let d;
  if (len < 1e-12) {
    d = Math.max(Math.hypot(x1 - x0, y1 - y0), Math.hypot(x2 - x0, y2 - y0));
  } else {
    d = Math.max(
      Math.abs((x1 - x0) * dy - (y1 - y0) * dx),
      Math.abs((x2 - x0) * dy - (y2 - y0) * dx),
    ) / len;
  }
  // Control-point distance bounds curve deviation by 3/4.
  if (d * 0.75 <= tol || depth > 16) {
    out.push([x3, y3]);
    return;
  }
  const x01 = (x0 + x1) / 2, y01 = (y0 + y1) / 2;
  const x12 = (x1 + x2) / 2, y12 = (y1 + y2) / 2;
  const x23 = (x2 + x3) / 2, y23 = (y2 + y3) / 2;
  const xa = (x01 + x12) / 2, ya = (y01 + y12) / 2;
  const xb = (x12 + x23) / 2, yb = (y12 + y23) / 2;
  const xm = (xa + xb) / 2, ym = (ya + yb) / 2;
  cubic(out, x0, y0, x01, y01, xa, ya, xm, ym, tol, depth + 1);
  cubic(out, xm, ym, xb, yb, x23, y23, x3, y3, tol, depth + 1);
}

/** Drop duplicate and near-collinear points (closed ring). */
function cleanRing(pts, tol) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > tol) out.push(p);
  }
  while (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol) out.pop();
    else break;
  }
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const a = out[(i - 1 + out.length) % out.length], b = out[i], c = out[(i + 1) % out.length];
      const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (l > 0 && Math.abs(cr) / l < tol) { out.splice(i, 1); changed = true; i--; }
    }
  }
  return out;
}

function ringArea(r) {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function circle(cx, cy, r, tol) {
  const n = Math.max(12, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - tol / r))));
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

/** Rotate180-ambiguous digit pairs, used to auto-mark 6/9 style labels. */
const ROT180 = { 0: '0', 1: '1', 6: '9', 8: '8', 9: '6' };
export function needsOrientationMark(text, allTexts) {
  let r = '';
  for (let i = text.length - 1; i >= 0; i--) {
    const m = ROT180[text[i]];
    if (m === undefined) return false;
    r += m;
  }
  return r !== text && allTexts.includes(r);
}

const stems = new WeakMap();
/**
 * Stroke weight of the font's numbers, in cap heights: the width of the
 * upright stroke of "1" halfway up (falling back to "l" or "I").
 */
function strokeWidth(font, tol) {
  if (stems.has(font)) return stems.get(font);
  let w = 0;
  for (const ch of ['1', 'l', 'I']) {
    let rings;
    try { rings = shapeText(font, ch, { kerning: false }).elements.flatMap((c) => flatten(c, tol)); } catch { continue; }
    const y = 0.5, xs = [];
    for (const r of rings) for (let i = 0; i < r.length; i++) {
      const [a, b] = [r[i], r[(i + 1) % r.length]];
      if ((a[1] <= y) !== (b[1] <= y)) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) w = Math.max(w, xs[i + 1] - xs[i]);
    if (w > 0.03 && w < 0.6) break;
    w = 0;
  }
  stems.set(font, w);
  return w;
}

/** The font's period ('.') as rings in cap-height units, or null if it has none worth using. */
function periodGlyph(font, tol) {
  let els;
  try { ({ elements: els } = shapeText(font, '.', { kerning: false })); } catch { return null; }
  const rings = els.flatMap((contours) => flatten(contours, tol));
  const pts = rings.flat();
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const b = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  // Something period-like: small, and near the baseline (not a missing-glyph box).
  if (b.maxX - b.minX > 0.45 || b.maxY - b.minY > 0.45 || b.maxY - b.minY < 0.03 || b.minY > 0.2) return null;
  return { rings, ...b };
}

/**
 * Build a full label: polygons (scale 1) plus layout metrics.
 * opts.mark: 'none' | 'underline' | 'dot'; opts.dotScale: dot width × the numbers' stroke width
 * opts.tol: flattening tolerance in cap heights
 */
export function buildLabel(font, text, opts = {}) {
  const tol = opts.tol ?? 0.002;
  const { elements } = shapeText(font, text, opts);
  // Each element (glyph) is filled with NonZero independently and unioned
  // later, so overlapping glyphs from tight tracking merge cleanly.
  const parts = elements.map((contours) => flatten(contours, tol)).filter((p) => p.length);
  let pts = parts.flat(2);
  if (pts.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  // Match the winding of the font's outer contours so NonZero fills marks too.
  const biggest = parts.flat().reduce((a, r) => (Math.abs(ringArea(r)) > Math.abs(ringArea(a)) ? r : a));
  const sign = Math.sign(ringArea(biggest)) || 1;
  const orient = (r) => (Math.sign(ringArea(r)) === sign ? r : r.slice().reverse());

  const inkMinX = minX, inkMaxX = maxX, inkMinY = minY, inkMaxY = maxY;
  // Layout sizes and places the number alone; a mark is drawn beside it afterwards.
  const numberHull = convexHull(pts);
  const nParts = parts.length;
  if (opts.mark === 'underline') {
    // As thick as the font's own underline (within reason), so it matches the lettering.
    const post = font.tables?.post, cap = capHeight(font);
    const ft = post?.underlineThickness > 0 ? post.underlineThickness / cap : 0.09;
    const w = (inkMaxX - inkMinX) * 0.9, t = Math.min(0.16, Math.max(0.06, ft)), gap = 0.12;
    const cx = (inkMinX + inkMaxX) / 2;
    const y1 = minY - gap, y0 = y1 - t;
    parts.push([orient([[cx - w / 2, y0], [cx + w / 2, y0], [cx + w / 2, y1], [cx - w / 2, y1]])]);
    minY = y0;
  } else if (opts.mark === 'dot') {
    // The font's own period, sized from the numbers' stroke weight (opts.dotScale
    // × stroke width wide; without it, as the font draws it), sitting on the
    // baseline just after the number. Periods vary a lot between fonts; the
    // strokes are what the dot should match.
    const dot = periodGlyph(font, tol);
    const stem = opts.dotScale ? strokeWidth(font, tol) : 0;
    const want = stem ? Math.max(0.3, Math.min(4, opts.dotScale)) * stem : 0;
    if (dot) {
      const k = want ? want / (dot.maxX - dot.minX) : 1;
      const x0 = inkMaxX + 0.08;
      const at = ([x, y]) => [x0 + (x - dot.minX) * k, dot.minY + (y - dot.minY) * k];
      parts.push(dot.rings.map((r) => orient(r.map(at))));
      maxX = x0 + (dot.maxX - dot.minX) * k;
      minY = Math.min(minY, dot.minY);
    } else {
      const r = want ? want / 2 : 0.085;
      const cx = inkMaxX + 0.08 + r;
      parts.push([orient(circle(cx, minY + r, r, tol))]);
      maxX = cx + r;
    }
  }
  const markPts = parts.slice(nParts).flat(2);
  return {
    text,
    parts, // [[ring, ring...] per element]
    // Orientation marks (underline/dot) never move or shrink the number: the
    // hull used for fitting and placing is the number's alone, and the anchor
    // is its ink box. markHull is kept to check the mark stays on the face.
    // The cap box variant keeps baselines consistent across faces.
    hull: numberHull,
    markHull: markPts.length ? convexHull(markPts) : null,
    bbox: { minX, minY, maxX, maxY },
    inkCenter: [(inkMinX + inkMaxX) / 2, (inkMinY + inkMaxY) / 2],
    capCenter: [(inkMinX + inkMaxX) / 2, 0.5],
  };
}

/** Rotate a label (about the origin) for placement in a face frame. */
export function rotateLabel(label, ang) {
  if (!ang) return label;
  const r = (p) => rot(p, ang);
  return {
    ...label,
    parts: label.parts.map((rings) => rings.map((ring) => ring.map(r))),
    hull: convexHull(label.hull.map(r)),
    markHull: label.markHull && label.markHull.map(r),
    inkCenter: r(label.inkCenter),
    capCenter: r(label.capCenter),
  };
}

/**
 * Label from a traced image. Contours are normalized to height 1, so the
 * layout's "size" means graphic height in mm, just like cap height for text.
 * Traced rings never cross, so EvenOdd fill handles holes regardless of the
 * winding the tracer produced.
 */
export function buildGraphicLabel(graphic) {
  const rings = graphic?.contours || [];
  if (!rings.length) return null;
  const pts = rings.flat();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const c = [(minX + maxX) / 2, (minY + maxY) / 2];
  return {
    text: graphic.name || 'image',
    graphic: true,
    fill: 'EvenOdd',
    parts: [rings],
    hull: convexHull(pts),
    bbox: { minX, minY, maxX, maxY },
    inkCenter: c,
    capCenter: c,
  };
}
