/**
 * The Design page's Unfolded view: the active die laid flat (the same net as
 * the Graphics page), with the numbers exactly as they're cut. Click a face to
 * select it; on the selected face, drag a number to move it.
 *
 * createNetView(host, { onSelect(face), onLabelDrag({ phase, face, k, offset }) })
 *   → { update({ result, color, ink, selected, overlays }), resize() }
 */
import { unfold } from './core/net.js';

const ap = (M, [x, y]) => [M.a * x + M.c * y + M.e, M.b * x + M.d * y + M.f];
const compose = (A, B) => ({
  a: A.a * B.a + A.c * B.b, b: A.b * B.a + A.d * B.b,
  c: A.a * B.c + A.c * B.d, d: A.b * B.c + A.d * B.d,
  e: A.a * B.e + A.c * B.f + A.e, f: A.b * B.e + A.d * B.f + A.f,
});
const invert = (M) => {
  const det = M.a * M.d - M.b * M.c;
  return { a: M.d / det, b: -M.b / det, c: -M.c / det, d: M.a / det, e: (M.c * M.f - M.d * M.e) / det, f: (M.b * M.e - M.a * M.f) / det };
};
const inside = (poly, [x, y]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
/** Distance from p to a convex polygon (0 inside). */
function distTo(poly, p) {
  if (inside(poly, p)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / (ex * ex + ey * ey || 1)));
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * ex, p[1] - a[1] - t * ey));
  }
  return best;
}
const shade = (hex, k) => {
  const n = parseInt((hex || '#e8e4dc').slice(1), 16);
  const ch = (v) => Math.round(Math.max(0, Math.min(255, v * k)));
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
};

export function createNetView(host, { onSelect, onLabelDrag, onZoom } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'net-canvas';
  canvas.style.touchAction = 'none';
  canvas.setAttribute('aria-label', 'Unfolded die: click a face to edit it');
  host.append(canvas);
  let state = null, net = null, netKey = '', view = null, drag = null;
  let fixedK = 0, fixedFor = '', shapeKey = '', fitK = 0; // a chosen zoom (0: fit the window), kept while the die's shape is unchanged

  function layout() {
    const faces = state?.result?.faces;
    if (!faces?.length) return null;
    const key = faces.map((f) => (f.poly || []).flat().map((x) => x.toFixed(2)).join(',')).join('|') + faces.map((f) => f.origin.map((x) => x.toFixed(2))).join('|');
    if (key !== shapeKey) { shapeKey = key; if (fixedFor !== key) fixedK = 0; }
    if (key !== netKey) {
      const r = canvas.getBoundingClientRect();
      const wAvail = r.width - Math.max(0, Math.min(r.width * 0.5, state.leftInset || 0));
      net = unfold(faces, { aspect: wAvail && r.height ? wAvail / r.height : 1.6 });
      netKey = key;
    }
    return net;
  }

  function draw() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    view = null;
    const N0 = layout();
    if (!N0 || !state) return;
    const { result, color, ink, selected, overlays } = state;
    // Keep clear of the face editor when it sits over the left of the stage.
    const left = Math.max(0, Math.min(w * 0.5, state.leftInset || 0));
    const faces = result.faces;
    const { x0, y0, x1, y1 } = N0.bbox;
    const pad = 28, top = 52, bottom = 48;
    fitK = Math.min((w - left - 2 * pad) / (x1 - x0), (h - top - bottom) / (y1 - y0));
    const k = fixedK || fitK;
    const N = { a: k, b: 0, c: 0, d: -k, e: left + (w - left) / 2 - ((x0 + x1) / 2) * k, f: top + (h - top - bottom) / 2 + ((y0 + y1) / 2) * k };
    const P = (fi) => (N0.T[fi] ? compose(N, N0.T[fi]) : null);
    const path = (poly, M) => { poly.forEach((q, i) => { const [x, y] = ap(M, q); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.closePath(); };
    const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#c2410c';
    // Faces: the rounded rim a shade darker, the flat a little lighter.
    for (let fi = 0; fi < faces.length; fi++) {
      const M = P(fi), f = faces[fi];
      if (!M || !f.poly) continue;
      g.beginPath(); path(f.poly, M); g.fillStyle = shade(color, 0.86); g.fill();
      if (f.flat?.length >= 3) { g.beginPath(); path(f.flat, M); g.fillStyle = shade(color, 1.0); g.fill(); }
      g.beginPath(); path(f.poly, M); g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1; g.stroke();
    }
    // Fold lines.
    g.save(); g.setLineDash([3, 3]); g.strokeStyle = 'rgba(0,0,0,.28)'; g.lineWidth = 1;
    for (const [, , a, b] of N0.edges) { const A = ap(N, a), B = ap(N, b); g.beginPath(); g.moveTo(...A); g.lineTo(...B); g.stroke(); }
    g.restore();
    // Margins and label bounds, like the 3D view's overlay.
    if (overlays) {
      g.save(); g.lineWidth = 1;
      g.strokeStyle = 'rgba(43,108,255,.75)';
      for (const { face, poly } of result.regions || []) { const M = P(face); if (M) { g.beginPath(); path(poly, M); g.stroke(); } }
      g.strokeStyle = 'rgba(220,70,50,.75)';
      for (const l of result.labels || []) { const M = P(l.face); if (M && l.hull?.length >= 3) { g.beginPath(); path(l.hull, M); g.stroke(); } }
      g.restore();
    }
    // Numbers, exactly as cut (marks included).
    g.fillStyle = ink || '#1f2a44';
    for (const gl of result.glyphs || []) {
      const M = P(gl.face);
      if (!M || !gl.rings?.length) continue;
      g.beginPath();
      for (const ring of gl.rings) path(ring, M);
      g.fill('nonzero');
    }
    // Face names under unnumbered faces would clutter; the selected face gets an outline.
    if (selected != null && P(selected) && faces[selected]?.poly) {
      g.save(); g.strokeStyle = accent; g.lineWidth = 2.5;
      g.beginPath(); path(faces[selected].poly, P(selected)); g.stroke(); g.restore();
    }
    view = { P, faces, k };
  }

  /** Face under a canvas point, and the point in that face's coordinates. */
  function hit(e) {
    if (!view) return null;
    const r = canvas.getBoundingClientRect();
    const px = [e.clientX - r.left, e.clientY - r.top];
    for (let fi = 0; fi < view.faces.length; fi++) {
      const M = view.P(fi), poly = view.faces[fi].poly;
      if (!M || !poly) continue;
      const q = ap(invert(M), px);
      if (inside(poly, q)) return { face: fi, q };
    }
    return null;
  }
  function labelAt(e) {
    const sel = state?.selected;
    if (sel == null || !view) return null;
    const r = canvas.getBoundingClientRect();
    const M = view.P(sel);
    if (!M) return null;
    const q = ap(invert(M), [e.clientX - r.left, e.clientY - r.top]);
    let best = null, bestD = Math.max(0.8, 6 / view.k);
    for (const l of state.result.labels || []) {
      if (l.face !== sel || !(l.hull?.length >= 3)) continue;
      const d = distTo(l.hull, q);
      if (d < bestD || (d === 0 && bestD === 0)) { best = l; bestD = d; }
    }
    return best ? { label: best, q, M } : null;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const lh = onLabelDrag && labelAt(e);
    if (lh) {
      canvas.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, face: state.selected, k: lh.label.k, start: lh.q, base: lh.label.offset || [0, 0], M: lh.M, moved: false };
      canvas.style.cursor = 'grabbing';
      onLabelDrag({ phase: 'start', face: drag.face, k: drag.k, offset: drag.base });
      return;
    }
    const h = hit(e);
    onSelect?.(h ? h.face : null);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) {
      if (e.pointerType === 'mouse') canvas.style.cursor = labelAt(e) ? 'grab' : hit(e) ? 'pointer' : '';
      return;
    }
    if (e.pointerId !== drag.id) return;
    const r = canvas.getBoundingClientRect();
    const q = ap(invert(drag.M), [e.clientX - r.left, e.clientY - r.top]);
    drag.moved = true;
    onLabelDrag({ phase: 'move', face: drag.face, k: drag.k, offset: [drag.base[0] + q[0] - drag.start[0], drag.base[1] + q[1] - drag.start[1]] });
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { face, k } = drag;
    drag = null; canvas.style.cursor = '';
    onLabelDrag({ phase: 'end', face, k });
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  new ResizeObserver(() => { netKey = ''; if (state) draw(); }).observe(canvas);

  return {
    update(next) {
      // The net's best shape depends on the room it has.
      if (state && (next.leftInset || 0) !== (state.leftInset || 0)) netKey = '';
      state = { ...state, ...next }; draw();
    },
    resize() { netKey = ''; draw(); },
    /** CSS px per mm of the drawn net (0 before the first draw). */
    get pxPerMm() { return view?.k || 0; },
    /** Glide to `px` CSS pixels per mm (0: back to fitting the window). */
    zoomTo(px, ms = 450) {
      fixedFor = shapeKey;
      const back = !(px > 0); // back to fitting the window
      const to = back ? fitK : px, from = view?.k || to;
      if (!to) { fixedK = 0; draw(); onZoom?.(); return; }
      const t0 = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - t0) / ms), e = 1 - (1 - t) ** 3;
        fixedK = t < 1 ? from * (to / from) ** e : back ? 0 : to;
        draw(); onZoom?.();
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    },
    /** Where a point on a face (face coordinates, mm) is on screen, or null. */
    toScreen(face, q) { const M = view?.P(face); if (!M) return null; const r = canvas.getBoundingClientRect(); const [x, y] = ap(M, q); return [r.left + x, r.top + y]; },
  };
}
