/**
 * Picture relief: a greyscale image cut into a face with varying depth
 * (dark = deeper by default), like a lithophane.
 *
 * Pictures are stored with the set as { name, w, h, data } where data is a
 * base64 string of w*h grey bytes (0 = black, 255 = white), row 0 at the top.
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

const greyCache = new Map();
function greyOf(pic) {
  let g = greyCache.get(pic.data);
  if (!g) {
    const bin = typeof atob === 'function' ? atob(pic.data) : Buffer.from(pic.data, 'base64').toString('binary');
    g = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) g[i] = bin.charCodeAt(i);
    if (greyCache.size > 16) greyCache.delete(greyCache.keys().next().value);
    greyCache.set(pic.data, g);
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
/** Grey values (0..255) after softening, as used for cutting and the preview. */
export function greyFor(pic, soften = RELIEF_DEFAULTS.soften) {
  const key = `${pic.data.length}:${pic.data.slice(0, 48)}:${pic.data.slice(-48)}:${soften}`;
  let g = softCache.get(key);
  if (!g) {
    g = blur(greyOf(pic), pic.w, pic.h, soften);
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
 * Where the picture sits on a face: centre c (face mm), rotation, and size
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
  const grey = greyFor(pic, r.soften);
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
    const g = (i, j) => grey[j * pic.w + i];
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
