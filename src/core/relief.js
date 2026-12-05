/**
 * Picture relief: a grayscale image cut into a face with varying depth
 * (dark = deeper by default), like a lithophane.
 *
 * Pictures are stored with the set as { name, w, h, data } where data is a
 * base64 string of w*h gray bytes (0 = black, 255 = white), row 0 at the top.
 * A face's relief settings (faceOverrides[fi].relief):
 *   { id, number: 'behind' | 'replace', depth, invert, fit: 'cover' | 'contain',
 *     rot (degrees), zoom, clear (mm kept around the number), margin (mm),
 *     soften (blur radius in picture pixels), ox, oy (offset in face radii) }
 */
export const RELIEF_DEFAULTS = { number: 'behind', depth: 0.8, invert: false, fit: 'cover', rot: 0, zoom: 1, clear: 0.4, margin: 0.4, contrast: 1, soften: 1, ox: 0, oy: 0 };
export const reliefOf = (ov, pictures) => {
  const r = ov?.relief;
  if (!r?.id || !pictures?.[r.id]?.data) return null;
  return { ...RELIEF_DEFAULTS, ...r };
};
/** Does this face's picture take the place of its number? */
export const reliefReplacesNumber = (ov, pictures) => reliefOf(ov, pictures)?.number === 'replace';

const grayCache = new Map();
function grayOf(pic) {
  let g = grayCache.get(pic.data);
  if (!g) {
    const bin = typeof atob === 'function' ? atob(pic.data) : Buffer.from(pic.data, 'base64').toString('binary');
    g = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) g[i] = bin.charCodeAt(i);
    if (grayCache.size > 16) grayCache.delete(grayCache.keys().next().value);
    grayCache.set(pic.data, g);
  }
  return g;
}

/** Box blur, run 3 times (close to a Gaussian), of radius r pixels. */
function blur(src, w, h, r) {
  let a = Float32Array.from(src), b = new Float32Array(w * h);
  const R = Math.max(0, Math.round(r));
  if (!R) return a;
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let x = -R; x <= R; x++) acc += a[y * w + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        b[y * w + x] = acc / (2 * R + 1);
        acc += a[y * w + Math.min(w - 1, x + R + 1)] - a[y * w + Math.max(0, x - R)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -R; y <= R; y++) acc += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = acc / (2 * R + 1);
        acc += b[Math.min(h - 1, y + R + 1) * w + x] - b[Math.max(0, y - R) * w + x];
      }
    }
  }
  return a;
}
const softCache = new Map();
/** Gray values (0..255) after softening, as used for cutting and the preview. */
export function grayFor(pic, soften = RELIEF_DEFAULTS.soften) {
  const key = `${pic.data.length}:${pic.data.slice(0, 48)}:${pic.data.slice(-48)}:${soften}`;
  let g = softCache.get(key);
  if (!g) {
    g = blur(grayOf(pic), pic.w, pic.h, soften);
    if (softCache.size > 16) softCache.delete(softCache.keys().next().value);
    softCache.set(key, g);
  }
  return g;
}

const inside = (poly, [x, y]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};

/**
 * Where the picture sits on a face: center c (face mm), rotation, and size
 * (half width/height in mm). 'cover' fills the whole allowed area; 'contain'
 * is the largest picture that fits entirely inside it.
 */
export function reliefPlacement(area, c, pic, r) {
  const a = (r.rot * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const toPic = ([x, y]) => { const dx = x - c[0], dy = y - c[1]; return [dx * cos + dy * sin, -dx * sin + dy * cos]; };
  const fromPic = ([u, v]) => [c[0] + u * cos - v * sin, c[1] + u * sin + v * cos];
  const aspect = pic.w / pic.h;
  let hh; // half height
  if (r.fit === 'contain') {
    let lo = 0, hi = 1e3;
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2;
      const ok = [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([sx, sy]) => inside(area, fromPic([sx * m * aspect, sy * m])));
      if (ok) lo = m; else hi = m;
    }
    hh = lo;
  } else {
    let need = 0;
    for (const p of area) { const [u, v] = toPic(p); need = Math.max(need, Math.abs(u) / aspect, Math.abs(v)); }
    hh = need;
  }
  hh /= Math.max(0.05, r.zoom);
  // Dragged position: moves the picture without resizing it.
  const R = r.R || 1;
  const c2 = [c[0] + (r.ox || 0) * R, c[1] + (r.oy || 0) * R];
  const toPic2 = ([x, y]) => { const dx = x - c2[0], dy = y - c2[1]; return [dx * cos + dy * sin, -dx * sin + dy * cos]; };
  return { c: c2, cos, sin, hw: hh * aspect, hh, toPic: toPic2 };
}

/**
 * Cutter for one face, in face coordinates (z = 0 is the face, +z out):
 * a box over the area's bounding box whose floor follows the picture.
 * Returns a Manifold (caller clips it to the allowed area).
 */
export function reliefCutter(wasm, area, pic, r, place, { res = 0.2, top = 0.3 } = {}) {
  const { Manifold, Mesh } = wasm;
  const gray = grayFor(pic, r.soften);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of area) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  x0 -= res; y0 -= res; x1 += res; y1 += res;
  const nx = Math.max(2, Math.ceil((x1 - x0) / res)), ny = Math.max(2, Math.ceil((y1 - y0) / res));
  const above = -0.05; // "no cut": just above the face, so nothing is coplanar with it
  const k = Math.max(0.1, r.contrast || 1);
  const heightAt = (x, y) => {
    const [u, v] = place.toPic([x, y]);
    const s = (u / place.hw + 1) / 2, t = (1 - v / place.hh) / 2; // image coords, row 0 at top
    if (s < 0 || s > 1 || t < 0 || t > 1) return above;
    const fx = s * (pic.w - 1), fy = t * (pic.h - 1);
    const ix = Math.min(pic.w - 2, Math.floor(fx)), iy = Math.min(pic.h - 2, Math.floor(fy));
    const ax = fx - ix, ay = fy - iy;
    const g = (i, j) => gray[j * pic.w + i];
    const lum = ((g(ix, iy) * (1 - ax) + g(ix + 1, iy) * ax) * (1 - ay) + (g(ix, iy + 1) * (1 - ax) + g(ix + 1, iy + 1) * ax) * ay) / 255;
    let dark = r.invert ? lum : 1 - lum;
    dark = Math.min(1, Math.max(0, (dark - 0.5) * k + 0.5));
    return above + (r.depth - above) * dark;
  };
  const W = nx + 1;
  const nBottom = W * (ny + 1);
  const ring = [];
  for (let i = 0; i < nx; i++) ring.push(i);                       // j = 0, left to right
  for (let j = 0; j < ny; j++) ring.push(j * W + nx);              // i = nx, bottom to top
  for (let i = nx; i > 0; i--) ring.push(ny * W + i);              // j = ny, right to left
  for (let j = ny; j > 0; j--) ring.push(j * W);                   // i = 0, top to bottom
  const nv = nBottom + ring.length + 1;
  const vp = new Float32Array(nv * 3);
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + ((x1 - x0) * i) / nx, y = y0 + ((y1 - y0) * j) / ny, q = (j * W + i) * 3;
    vp[q] = x; vp[q + 1] = y; vp[q + 2] = -heightAt(x, y);
  }
  ring.forEach((b, n) => { const q = (nBottom + n) * 3; vp[q] = vp[b * 3]; vp[q + 1] = vp[b * 3 + 1]; vp[q + 2] = top; });
  const C = nv - 1;
  vp[C * 3] = (x0 + x1) / 2; vp[C * 3 + 1] = (y0 + y1) / 2; vp[C * 3 + 2] = top;
  const tris = new Uint32Array((nx * ny * 2 + ring.length * 3) * 3);
  let t = 0;
  const tri = (a, b, c) => { tris[t++] = a; tris[t++] = b; tris[t++] = c; };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * W + i, b = a + 1, c = a + W + 1, d = a + W;
    tri(a, c, b); tri(a, d, c); // floor faces down
  }
  const L = ring.length;
  for (let n = 0; n < L; n++) {
    const p = ring[n], q = ring[(n + 1) % L], P = nBottom + n, Q = nBottom + ((n + 1) % L);
    tri(p, q, Q); tri(p, Q, P); // walls face out
    tri(C, P, Q);               // lid faces up
  }
  return new Manifold(new Mesh({ numProp: 3, vertProperties: vp, triVerts: tris }));
}

// ---------------------------------------------------------- projection --
/**
 * Projected picture: one picture cast across several faces along a viewing
 * direction, so it lines up when the die is seen from that angle (like a
 * pavement drawing). Stored per die as settings.projection:
 *   { id, faces: [fi...], turn, tilt (degrees, aim nudges from the faces' mean
 *     direction), rot, zoom, ox, oy (fraction of the picture), depth, invert,
 *     contrast, soften, number, clear, margin }
 * A face with its own picture keeps that instead.
 */
export const PROJECTION_DEFAULTS = { ...RELIEF_DEFAULTS, faces: [], turn: 0, tilt: 0 };
export function projectionOf(settings) {
  const p = settings?.projection;
  if (!p?.id || !settings.pictures?.[p.id]?.data || !p.faces?.length) return null;
  return { ...PROJECTION_DEFAULTS, ...p };
}
/** The relief that applies to face fi: its own picture, else the projection's. */
export function faceRelief(settings, fi) {
  const own = reliefOf(settings?.faceOverrides?.[fi], settings?.pictures);
  if (own) return own;
  const p = projectionOf(settings);
  return p && p.faces.includes(fi) ? { ...p, projected: true } : null;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
const rotAbout = (v, k, ang) => { // Rodrigues
  const c = Math.cos(ang), s = Math.sin(ang), kv = cross(k, v), kd = dot(k, v);
  return [0, 1, 2].map((i) => v[i] * c + kv[i] * s + k[i] * kd * (1 - c));
};
const to3 = (f, [x, y]) => [0, 1, 2].map((i) => f.origin[i] + x * f.u[i] + y * f.v[i]);

/** The face a projection is pinned to look straight at, if it is still one of its faces. */
export function aimFaceOf(faces, p) {
  const f = p?.aimFace;
  return Number.isInteger(f) && p.faces?.includes(f) && faces[f]?.normal ? f : null;
}
/**
 * Viewing frame for a projection over die faces [{origin,u,v,normal,flat}]:
 * dir (from the die toward the viewer), right/up across the picture, and the
 * picture's half size hw/hh (mm) and center, so it covers every chosen face.
 * With p.aimFace set it looks straight at that face (turn/tilt are ignored).
 */
export function projectionFrame(faces, p, pic) {
  const chosen = p.faces.filter((fi) => faces[fi]?.flat?.length >= 3);
  if (!chosen.length) return null;
  const pinned = aimFaceOf(faces, p);
  let d0 = norm(chosen.reduce((s, fi) => s.map((x, i) => x + faces[fi].normal[i]), [0, 0, 0]));
  if (!Math.hypot(...d0)) d0 = faces[chosen[0]].normal;
  let dir, right, up;
  if (pinned != null) {
    // Pinned: look straight at that face, with the picture upright the way its number reads.
    const f = faces[pinned];
    dir = norm(f.normal); right = norm(f.u); up = norm(cross(dir, right));
  } else {
    // "Up" on screen: the world's +Z where possible, so the aim feels natural.
    const world = Math.abs(d0[2]) > 0.95 ? [0, 1, 0] : [0, 0, 1];
    const right0 = norm(cross(world, d0));
    const turn = ((p.turn || 0) * Math.PI) / 180, tilt = ((p.tilt || 0) * Math.PI) / 180;
    // Turn about the vertical (like orbiting the 3D view), then tilt about the new right-hand axis.
    const d1 = rotAbout(d0, world, turn);
    const c1 = cross(world, d1);
    const right1 = Math.hypot(...c1) > 1e-6 ? norm(c1) : rotAbout(right0, world, turn);
    dir = norm(rotAbout(d1, right1, tilt));
    up = norm(cross(dir, right1)); right = norm(cross(up, dir));
  }
  const a = ((p.rot || 0) * Math.PI) / 180;
  [right, up] = [right.map((x, i) => x * Math.cos(a) + up[i] * Math.sin(a)), up.map((x, i) => -right[i] * Math.sin(a) + x * Math.cos(a))];
  const aspect = pic.w / pic.h;
  let need = 0, cx = 0, cy = 0, n = 0;
  const pts = chosen.flatMap((fi) => faces[fi].flat.map((q) => to3(faces[fi], q)));
  for (const q of pts) { cx += dot(q, right); cy += dot(q, up); n++; }
  cx /= n; cy /= n;
  for (const q of pts) need = Math.max(need, Math.abs(dot(q, right) - cx) / aspect, Math.abs(dot(q, up) - cy));
  const hh = need / Math.max(0.05, p.zoom || 1), hw = hh * aspect;
  return { dir, right, up, hw, hh, cx: cx + (p.ox || 0) * hw * 2, cy: cy + (p.oy || 0) * hh * 2, chosen };
}
/** Placement (as reliefPlacement returns) of the projection on one face. */
export function projectionPlacement(face, F) {
  return { hw: F.hw, hh: F.hh, toPic: (q) => { const P = to3(face, q); return [dot(P, F.right) - F.cx, dot(P, F.up) - F.cy]; } };
}
/** Is the face turned toward the viewer enough to carry the picture? */
export const facesViewer = (face, F) => dot(face.normal, F.dir) > 0.08;
