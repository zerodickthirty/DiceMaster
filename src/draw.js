/**
 * Draw page: draw once and the drawing goes on every numbered face of the
 * die. Each face's copy can be turned and/or mirrored (or left blank).
 * Everything here is a draft kept with the die (drawing.draft); "Apply to
 * Die" traces it into outlines that the main tool engraves.
 *
 * Coordinates: the drawing lives in a shared space measured in face radii
 * (R = centre of a face's flat area to its nearest edge), so one drawing
 * fits faces of any size. On face f a point p lands at
 *   c_f + R_f · Rot(rot_f) · Mirror_f · p      (face 2D frame, v = up).
 */
import { traceField } from './core/trace.js';
import { faceDrawFrame, drawingHas } from './core/build.js';
import { insetPolygon } from './core/layout.js';
import { DICE } from './core/dice.js';
import { unfold, faceAdjacency, hinge } from './core/net.js';
import { reliefOf, reliefPlacement, greyFor, faceRelief, projectionOf, projectionFrame, projectionPlacement, facesViewer } from './core/relief.js';

const TRACE_PX = 1024;

export function createDrawPage(ctx) {
  // ctx: { panel, stage, ui: { section, num, check, seg, field },
  //        state() -> { type, name, result, drawing, dice:[{id,name}], activeId, color, ink },
  //        commit(), activateDie(id), apply(applied|null), back() }
  const st = { tool: 'pen', width: 0.8, sel: null, symmetric: false, stroke: null, view: 'face', where: 'all', mode: 'draw', pmode: 'face', angleDrag: 'turn' };
  try { if (localStorage.getItem('dicemaster.drawView') === 'net') st.view = 'net'; } catch {}
  let geo = null; // { faces, frames, drawable, glyphs, names, key }

  // ------------------------------------------------------------- data ----
  const drawing = () => {
    const s = ctx.state();
    return s.drawing;
  };
  const draft = () => drawing()?.draft;
  const ensureDraft = () => {
    const s = ctx.state();
    if (!s.drawing) ctx.setDrawing({});
    const d = ctx.state().drawing;
    if (!d.draft) {
      // Start from what's applied (its turns/mirrors), with no strokes we can't recover.
      d.draft = { strokes: [], faces: structuredClone(d.faces || {}), clear: d.clear ?? 0.4, margin: d.margin ?? 0.6, ...(d.depth != null ? { depth: d.depth } : {}) };
    }
    d.draft.strokes ||= []; d.draft.faces ||= {};
    d.draft.clear ??= 0.4; d.draft.margin ??= 0.6;
    return d.draft;
  };
  const ft = (fi) => draft()?.faces?.[fi] || {};
  const draftKey = (d) => JSON.stringify({ s: d.strokes, f: d.faces, c: d.clear, m: d.margin, ...(d.depth != null ? { d: d.depth } : {}) });

  function computeGeo() {
    const s = ctx.state();
    const r = s.result;
    if (!r?.faces?.length) { geo = null; return; }
    const def = DICE[s.type];
    const faces = r.faces;
    const drawable = faces.map((f, i) => i).filter((i) => (!def?.labelFaces || def.labelFaces(faces[i])) && faces[i].flat?.length >= 3);
    const frames = faces.map((f) => (f.flat?.length >= 3 ? faceDrawFrame(f) : null));
    const glyphs = faces.map(() => []);
    for (const g of r.glyphs || []) glyphs[g.face]?.push(...g.rings);
    geo = { faces, frames, drawable, glyphs, names: r.faceNames || [], floor: faces.map((_, i) => r.drawFloor?.[i] || 0), reliefFloor: faces.map((_, i) => r.reliefFloor?.[i] || 0), adj: faceAdjacency(faces), hinges: new Map() };
    if (!drawable.includes(st.sel)) st.sel = drawable[0] ?? null;
  }

  // Face transform: shared space -> face mm, and back.
  const fwd = (fi) => {
    const { c, R } = geo.frames[fi];
    const t = ft(fi);
    const a = ((t.rot || 0) * Math.PI) / 180, m = t.mirror ? -1 : 1;
    const cos = Math.cos(a), sin = Math.sin(a);
    // [[cos·m, -sin], [sin·m, cos]] · R, then + c
    return { a: R * cos * m, b: R * sin * m, c: -R * sin, d: R * cos, e: c[0], f: c[1] };
  };
  const apply2 = (M, [x, y]) => [M.a * x + M.c * y + M.e, M.b * x + M.d * y + M.f];
  const invert = (M) => {
    const det = M.a * M.d - M.b * M.c;
    return { a: M.d / det, b: -M.b / det, c: -M.c / det, d: M.a / det, e: (M.c * M.f - M.d * M.e) / det, f: (M.b * M.e - M.a * M.f) / det };
  };

  // Strokes drawn "only where I draw": points are [face, x, y] relative to
  // that face (centre c, radius R) and are never copied or turned.
  const hingeOf = (f, g) => {
    const k = `${f},${g}`;
    if (!geo.hinges.has(k)) geo.hinges.set(k, hinge(geo.faces, geo.adj, f, g));
    return geo.hinges.get(k);
  };
  /** The parts of free strokes that touch face f, in f's mm frame (neighbours folded flat onto f). */
  function freePieces(f, strokes) {
    const out = [];
    for (const s of strokes) {
      if (!s.pts.length) continue;
      const w = s.w * (geo.frames[s.pts[0][0]]?.R || 1);
      let run = [], prev = null, on = false;
      // Keep only runs that actually reach f (neighbours' bits just over the edge are trimmed anyway).
      const flush = () => { if (run.length && on) out.push({ tool: s.tool, w, pts: run }); run = []; on = false; };
      for (const [g, x, y] of s.pts) {
        const fr = geo.frames[g];
        if (!fr) { flush(); prev = null; continue; }
        // Moving between two other faces: they fold onto f about different edges, so break the line.
        if (prev != null && g !== prev && g !== f && prev !== f) flush();
        const q = [fr.c[0] + x * fr.R, fr.c[1] + y * fr.R];
        if (g === f) { run.push(q); on = true; }
        else { const H = hingeOf(f, g); if (H) run.push(apply2(H, q)); else flush(); }
        prev = g;
      }
      flush();
    }
    return out;
  }
  const isFree = (x) => !!x.free;

  // ------------------------------------------------------------ render ----
  // View of one face in a canvas: face mm -> pixels (y up).
  function viewFor(fi, w, h, pad = 0.1) {
    const flat = geo.faces[fi].flat;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of flat) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const k = Math.min(w / ((x1 - x0) * (1 + 2 * pad)), h / ((y1 - y0) * (1 + 2 * pad)));
    const bx = (x0 + x1) / 2, by = (y0 + y1) / 2;
    return { k, toPx: ([x, y]) => [w / 2 + (x - bx) * k, h / 2 - (y - by) * k], toMm: ([px, py]) => [bx + (px - w / 2) / k, by - (py - h / 2) / k], M: { a: k, b: 0, c: 0, d: -k, e: w / 2 - bx * k, f: h / 2 + by * k } };
  }
  const compose = (V, F) => ({ a: V.a * F.a + V.c * F.b, b: V.b * F.a + V.d * F.b, c: V.a * F.c + V.c * F.d, d: V.b * F.c + V.d * F.d, e: V.a * F.e + V.c * F.f + V.e, f: V.b * F.e + V.d * F.f + V.f });
  const pathOf = (g, pts, toPx) => { pts.forEach((p, i) => { const [x, y] = toPx(p); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.closePath(); };

  function strokesInto(g, M, strokes, color) {
    g.save();
    g.setTransform(M.a, M.b, M.c, M.d, M.e, M.f);
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const s of strokes) {
      if (!s.pts.length) continue;
      g.globalCompositeOperation = s.tool === 'erase' ? 'destination-out' : 'source-over';
      g.strokeStyle = color; g.fillStyle = color;
      g.lineWidth = s.w;
      if (s.pts.length === 1) { g.beginPath(); g.arc(s.pts[0][0], s.pts[0][1], s.w / 2, 0, Math.PI * 2); g.fill(); continue; }
      g.beginPath();
      s.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    }
    g.restore();
  }

  /** Size canvas cv for its CSS box; returns { g, w, h, dpr } or null. */
  function setup(cv) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return null;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    return { g, w, h, dpr };
  }
  /** View of face fi in a canvas: face mm -> CSS pixels (y up). */
  const toPxOf = (P) => (p) => apply2(P, p);

  /**
   * Paint face fi with P (face mm -> CSS px): face, number guides, this face's
   * copy of the drawing (solid inside the trim line), and the trim line.
   */
  function paintFace(g, dpr, fi, P, { big = false, faint = true, label = '', clipTo = null } = {}) {
    const s = ctx.state();
    const face = geo.faces[fi];
    const toPx = toPxOf(P);
    const k = Math.sqrt(Math.abs(P.a * P.d - P.b * P.c));
    const d = draft() || { strokes: [], margin: 0.6, clear: 0.4 };
    const t = ft(fi);
    // Face
    g.beginPath(); pathOf(g, face.flat, toPx);
    g.fillStyle = s.color; g.fill();
    g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 1; g.stroke();
    // Numbers (guides)
    g.beginPath();
    for (const ring of geo.glyphs[fi]) pathOf(g, ring, toPx);
    g.fillStyle = hexA(s.ink, t.off ? 0.55 : 0.28); g.fill('evenodd');
    if (label) {
      const c = toPx(geo.frames[fi].c);
      g.save(); g.fillStyle = 'rgba(0,0,0,.45)'; g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'center';
      g.fillText(label, c[0], c[1] + 4); g.restore();
    }
    if (t.off) {
      if (big) {
        const [cx, cy] = clipTo ? toPx(geo.frames[fi].c) : [g.canvas.width / dpr / 2, g.canvas.height / dpr - 14];
        g.save(); g.fillStyle = 'rgba(0,0,0,.45)'; g.font = `600 ${clipTo ? 11 : 14}px system-ui, sans-serif`; g.textAlign = 'center'; g.fillText('Blank', cx, cy + (clipTo ? 4 : 0)); g.restore();
      }
    }
    paintRelief(g, dpr, fi, P);
    markProjected(g, fi, P);
    // Drawing: faint everywhere, solid where it will be engraved (inside the margin).
    const layer = scratch(g.canvas.width, g.canvas.height);
    const lg = layer.getContext('2d');
    lg.setTransform(1, 0, 0, 1, 0, 0); lg.clearRect(0, 0, layer.width, layer.height);
    const M = compose({ a: dpr, b: 0, c: 0, d: dpr, e: 0, f: 0 }, compose(P, fwd(fi)));
    const strokes = st.stroke && big ? [...d.strokes, ...st.stroke.list] : d.strokes;
    if (!t.off) strokesInto(lg, M, strokes.filter((x) => !isFree(x)), s.ink);
    const own = freePieces(fi, strokes.filter(isFree));
    if (own.length) {
      // Own layer, so a free eraser only rubs out free strokes (and vice versa), as on the die.
      const fl = scratch(g.canvas.width, g.canvas.height, 'free');
      const fg = fl.getContext('2d');
      fg.setTransform(1, 0, 0, 1, 0, 0); fg.clearRect(0, 0, fl.width, fl.height);
      strokesInto(fg, compose({ a: dpr, b: 0, c: 0, d: dpr, e: 0, f: 0 }, P), own, s.ink);
      lg.save(); lg.setTransform(1, 0, 0, 1, 0, 0); lg.globalCompositeOperation = 'source-over'; lg.drawImage(fl, 0, 0); lg.restore();
    }
    // Show the space kept around the numbers (the die leaves it uncut).
    const clear = Math.max(0, d.clear ?? 0.4);
    if (clear > 0 && geo.glyphs[fi].length) {
      lg.save();
      lg.setTransform(dpr, 0, 0, dpr, 0, 0);
      lg.globalCompositeOperation = 'destination-out';
      lg.beginPath();
      for (const ring of geo.glyphs[fi]) pathOf(lg, ring, toPx);
      lg.fill('evenodd');
      lg.lineJoin = 'round'; lg.lineWidth = 2 * clear * k; lg.stroke();
      lg.restore();
    }
    // Same trim line the die uses: the chosen distance, or the die's minimum if larger.
    const inner = insetPolygon(face.flat, Math.max(geo.floor[fi] || 0, d.margin ?? 0.6));
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (big && faint) {
      // Faint copy outside the trim line (in the net, kept to this face's own polygon).
      g.save();
      if (clipTo) { g.beginPath(); pathOf(g, clipTo, (p) => toPx(p).map((v) => v * dpr)); g.clip(); }
      g.globalAlpha = 0.22; g.drawImage(layer, 0, 0); g.globalAlpha = 1; g.restore();
    }
    if (inner?.length >= 3) {
      g.beginPath(); pathOf(g, inner, (p) => toPx(p).map((v) => v * dpr)); g.clip();
      g.drawImage(layer, 0, 0);
    }
    g.restore();
    if (big && inner?.length >= 3) {
      g.save(); g.setLineDash([5, 4]); g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1;
      g.beginPath(); pathOf(g, inner, toPx); g.stroke(); g.restore();
    }
  }

  // Picture relief preview: the picture as ink, stronger where it's cut deeper.
  const inkCache = new Map();
  function inkImage(pic, r, ink) {
    const key = `${pic.data.length}:${pic.data.slice(0, 64)}:${r.invert}:${r.contrast}:${r.soften}:${ink}`;
    let c = inkCache.get(key);
    if (c) return c;
    c = document.createElement('canvas'); c.width = pic.w; c.height = pic.h;
    const g = c.getContext('2d'); const im = g.createImageData(pic.w, pic.h);
    const grey = greyFor(pic, r.soften);
    const n = parseInt((ink || '#1f2a44').slice(1), 16);
    const k = Math.max(0.1, r.contrast || 1);
    for (let i = 0; i < pic.w * pic.h; i++) {
      const lum = grey[i] / 255;
      let dark = r.invert ? lum : 1 - lum;
      dark = Math.min(1, Math.max(0, (dark - 0.5) * k + 0.5));
      im.data[i * 4] = (n >> 16) & 255; im.data[i * 4 + 1] = (n >> 8) & 255; im.data[i * 4 + 2] = n & 255; im.data[i * 4 + 3] = Math.round(dark * 235);
    }
    g.putImageData(im, 0, 0);
    if (inkCache.size > 12) inkCache.delete(inkCache.keys().next().value);
    inkCache.set(key, c);
    return c;
  }
  function paintRelief(g, dpr, fi, P) {
    const s = ctx.state();
    const r = faceRelief(s, fi);
    if (!r) return;
    const face = geo.faces[fi];
    const m = Math.max(geo.reliefFloor[fi] || 0, Math.max(0, r.margin));
    const area = insetPolygon(face.flat, m);
    if (!area || area.length < 3) return;
    const pic = s.pictures[r.id];
    let T;
    if (r.projected) {
      const F = projFrame();
      if (!F || !facesViewer(face, F)) return;
      // Face mm -> picture pixels is affine (a plane seen straight on); invert it.
      const tp = projectionPlacement(face, F).toPic;
      const px = (q) => { const [U, V] = tp(q); return [(U / F.hw + 1) / 2 * pic.w, (1 - V / F.hh) / 2 * pic.h]; };
      const o = px([0, 0]), ex = px([1, 0]), ey = px([0, 1]);
      T = invert({ a: ex[0] - o[0], b: ex[1] - o[1], c: ey[0] - o[0], d: ey[1] - o[1], e: o[0], f: o[1] });
    } else {
      const pl = reliefPlacement(area, geo.frames[fi].c, pic, { ...r, R: geo.frames[fi].R });
      // picture pixel (x, y) -> face mm: c + Rot · ((x / w · 2 − 1) · hw, (1 − y / h · 2) · hh)
      const A = { a: pl.cos * (2 * pl.hw / pic.w), b: pl.sin * (2 * pl.hw / pic.w), c: pl.sin * (2 * pl.hh / pic.h), d: -pl.cos * (2 * pl.hh / pic.h) };
      T = { ...A, e: pl.c[0] - pl.cos * pl.hw - pl.sin * pl.hh, f: pl.c[1] - pl.sin * pl.hw + pl.cos * pl.hh };
    }
    const layer = scratch(g.canvas.width, g.canvas.height, 'relief');
    const lg = layer.getContext('2d');
    lg.setTransform(1, 0, 0, 1, 0, 0); lg.clearRect(0, 0, layer.width, layer.height);
    const toPx = toPxOf(P);
    lg.save();
    lg.setTransform(dpr, 0, 0, dpr, 0, 0);
    lg.beginPath(); pathOf(lg, area, toPx); lg.clip();
    const M = compose({ a: dpr, b: 0, c: 0, d: dpr, e: 0, f: 0 }, compose(P, T));
    lg.setTransform(M.a, M.b, M.c, M.d, M.e, M.f);
    lg.imageSmoothingEnabled = true;
    lg.drawImage(inkImage(pic, r, s.ink), 0, 0);
    lg.restore();
    // Uncut gap around the number.
    if (r.number === 'behind' && geo.glyphs[fi].length) {
      const k = Math.sqrt(Math.abs(P.a * P.d - P.b * P.c));
      lg.save(); lg.setTransform(dpr, 0, 0, dpr, 0, 0); lg.globalCompositeOperation = 'destination-out';
      lg.beginPath(); for (const ring of geo.glyphs[fi]) pathOf(lg, ring, toPx);
      lg.fill('evenodd'); lg.lineJoin = 'round'; lg.lineWidth = 2 * Math.max(0, r.clear) * k; lg.stroke(); lg.restore();
    }
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(layer, 0, 0); g.restore();
  }

  const across = () => st.mode === 'picture' && st.pmode === 'across';
  /** Viewing frame of this die's projected picture (null if none). */
  function projFrame() {
    const s = ctx.state();
    const p = projectionOf(s);
    return p && geo ? projectionFrame(geo.faces, p, s.pictures[p.id]) : null;
  }
  /** Starting faces for a new projection: the selected face and neighbours that face roughly the same way (or a corner). */
  function suggestFaces() {
    computeGeo();
    if (!geo || st.sel == null) return [];
    const n0 = geo.faces[st.sel].normal;
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const nb = geo.adj[st.sel].map((x) => x.j).filter((j) => geo.drawable.includes(j));
    const near = nb.filter((j) => dot(geo.faces[j].normal, n0) > 0.2);
    if (near.length) return [st.sel, ...near].sort((a, b) => a - b);
    for (const a of nb) for (const b of nb) if (a < b && geo.adj[a].some((x) => x.j === b)) return [st.sel, a, b].sort((x, y) => x - y);
    return [st.sel];
  }
  /** Outline the faces the projection is on (and mark ones turned away). */
  function markProjected(g, fi, P) {
    if (!across()) return;
    const p = projectionOf(ctx.state()) || ctx.state().projection;
    if (!p?.faces?.includes(fi)) return;
    const F = projFrame();
    const away = F && !facesViewer(geo.faces[fi], F);
    g.save();
    g.strokeStyle = away ? '#c0392b' : (getComputedStyle(document.body).getPropertyValue('--accent') || '#2a6df4');
    g.lineWidth = 2; g.setLineDash(away ? [4, 3] : []);
    g.beginPath(); pathOf(g, geo.faces[fi].flat, toPxOf(P)); g.stroke();
    if (away) { const c = apply2(P, geo.frames[fi].c); g.fillStyle = '#c0392b'; g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('faces away', c[0], c[1] + 18); }
    g.restore();
  }

  /**
   * The die as seen from the projection's viewing angle (orthographic), with
   * the picture where it will be cut. Returns a view for dragging.
   */
  let angleView = null;
  function renderAngle(cv) {
    angleView = null;
    const S = cv && setup(cv);
    if (!S || !geo) return;
    const s = ctx.state();
    const p = projectionOf(s);
    const F = projFrame();
    if (!p || !F) return;
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const to3 = (f, [x, y]) => [0, 1, 2].map((i) => f.origin[i] + x * f.u[i] + y * f.v[i]);
    const vis = geo.faces.map((f, i) => i).filter((i) => geo.faces[i].poly?.length >= 3 && dot(geo.faces[i].normal, F.dir) > 1e-3);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of vis) for (const q of geo.faces[i].poly) { const P = to3(geo.faces[i], q); const X = dot(P, F.right), Y = dot(P, F.up); x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y); }
    const k = Math.min(S.w / ((x1 - x0) * 1.12), S.h / ((y1 - y0) * 1.12));
    // View plane (right, up) mm -> CSS px.
    const V = { a: k, b: 0, c: 0, d: -k, e: S.w / 2 - ((x0 + x1) / 2) * k, f: S.h / 2 + ((y0 + y1) / 2) * k };
    // Face mm -> view plane: affine.
    const faceToView = (f) => { const o = to3(f, [0, 0]), U = to3(f, [1, 0]), W = to3(f, [0, 1]); const pr = (P) => [dot(P, F.right), dot(P, F.up)]; const po = pr(o), pu = pr(U), pw = pr(W); return { a: pu[0] - po[0], b: pu[1] - po[1], c: pw[0] - po[0], d: pw[1] - po[1], e: po[0], f: po[1] }; };
    const g = S.g;
    const col = parseInt((s.color || '#e8e4dc').slice(1), 16);
    const pic = s.pictures[p.id];
    for (const i of vis) {
      const f = geo.faces[i];
      const M = compose(V, faceToView(f));
      const lit = 0.55 + 0.45 * dot(f.normal, F.dir);
      g.beginPath(); pathOf(g, f.poly, toPxOf(M));
      g.fillStyle = `rgb(${((col >> 16) & 255) * lit | 0},${((col >> 8) & 255) * lit | 0},${(col & 255) * lit | 0})`; g.fill();
      g.strokeStyle = 'rgba(0,0,0,.3)'; g.lineWidth = 1; g.stroke();
      const r = faceRelief(s, i);
      if (r?.projected && facesViewer(f, F)) {
        const area = insetPolygon(f.flat, Math.max(geo.reliefFloor[i] || 0, Math.max(0, r.margin)));
        if (area?.length >= 3) {
          g.save();
          g.beginPath(); pathOf(g, area, toPxOf(M)); g.clip();
          // Picture pixel -> view plane: straight onto the picture's own plane.
          const T = { a: 2 * F.hw / pic.w, b: 0, c: 0, d: -2 * F.hh / pic.h, e: F.cx - F.hw, f: F.cy + F.hh };
          const Q = compose({ a: S.dpr, b: 0, c: 0, d: S.dpr, e: 0, f: 0 }, compose(V, T));
          g.setTransform(Q.a, Q.b, Q.c, Q.d, Q.e, Q.f);
          g.drawImage(inkImage(pic, r, s.ink), 0, 0);
          g.restore();
        }
      }
      if (geo.glyphs[i].length) {
        g.beginPath(); for (const ring of geo.glyphs[i]) pathOf(g, ring, toPxOf(M));
        g.fillStyle = hexA(s.ink, r?.projected && r.number === 'replace' ? 0.12 : 0.45); g.fill('evenodd');
      }
    }
    // Picture frame (dashed), to show what's cropped.
    g.save(); g.setLineDash([4, 4]); g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1;
    const c0 = apply2(V, [F.cx - F.hw, F.cy + F.hh]), c1 = apply2(V, [F.cx + F.hw, F.cy - F.hh]);
    g.strokeRect(c0[0], c0[1], c1[0] - c0[0], c1[1] - c0[1]); g.restore();
    angleView = { k, F };
  }

  /** One face filling canvas cv. Returns the view (for pointer mapping). */
  function renderFace(cv, fi, { big = false } = {}) {
    const S = setup(cv);
    if (!S) return null;
    const V = viewFor(fi, S.w, S.h, big ? 0.12 : 0.08);
    paintFace(S.g, S.dpr, fi, V.M, { big });
    return { ...V, faceAt: () => fi, P: () => V.M };
  }

  /** The unfolded die filling canvas cv. Returns a view with faceAt(px) and P(fi). */
  function renderNet(cv) {
    const S = setup(cv);
    if (!S) return null;
    const net = netLayout();
    if (!net) return null;
    const { x0, y0, x1, y1 } = net.bbox;
    const pad = 0.05;
    const top = 40; // room for the view switch
    const k = Math.min(S.w / ((x1 - x0) * (1 + 2 * pad)), (S.h - top) / ((y1 - y0) * (1 + 2 * pad)));
    const N = { a: k, b: 0, c: 0, d: -k, e: S.w / 2 - ((x0 + x1) / 2) * k, f: top + (S.h - top) / 2 + ((y0 + y1) / 2) * k };
    const P = (fi) => (net.T[fi] ? compose(N, net.T[fi]) : null);
    const g = S.g;
    // Whole faces (incl. rounded/bevelled rim) as the paper the net is cut from.
    for (let fi = 0; fi < geo.faces.length; fi++) {
      const Pf = P(fi), poly = geo.faces[fi].poly;
      if (!Pf || !poly) continue;
      g.beginPath(); pathOf(g, poly, toPxOf(Pf));
      g.fillStyle = hexA(s0().color, 0.55); g.fill();
      g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1; g.stroke();
    }
    for (const fi of geo.drawable) {
      const Pf = P(fi);
      if (Pf) paintFace(g, S.dpr, fi, Pf, { big: true, clipTo: geo.faces[fi].poly || geo.faces[fi].flat });
    }
    // Fold lines, then the selected face on top.
    g.save(); g.setLineDash([2, 3]); g.strokeStyle = 'rgba(0,0,0,.3)'; g.lineWidth = 1;
    for (const [, , a, b] of net.edges) { const A = apply2(N, a), B = apply2(N, b); g.beginPath(); g.moveTo(...A); g.lineTo(...B); g.stroke(); }
    g.restore();
    if (st.sel != null && P(st.sel)) {
      g.save(); g.strokeStyle = getComputedStyle(document.body).getPropertyValue('--accent') || '#2a6df4'; g.lineWidth = 2.5;
      g.beginPath(); pathOf(g, geo.faces[st.sel].poly || geo.faces[st.sel].flat, toPxOf(P(st.sel))); g.stroke(); g.restore();
    }
    const faceAt = ([px, py]) => {
      for (const fi of geo.drawable) {
        const Pf = P(fi);
        if (!Pf) continue;
        const q = apply2(invert(Pf), [px, py]);
        if (inside(geo.faces[fi].poly || geo.faces[fi].flat, q)) return fi;
      }
      return null;
    };
    return { k, faceAt, P, toMm: null };
  }
  const s0 = () => ctx.state();
  const inside = (poly, [x, y]) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  let netCache = null;
  function netLayout() {
    if (!geo) return null;
    const key = geo.faces.map((f) => (f.poly || []).flat().map((x) => x.toFixed(2)).join(',')).join('|') + geo.faces.map((f) => f.origin.map((x) => x.toFixed(2))).join('|');
    if (netCache?.key !== key) {
      const r = canvas.getBoundingClientRect();
      netCache = { key, ...unfold(geo.faces, { aspect: r.width && r.height ? r.width / r.height : 1.6 }) };
    }
    return netCache;
  }

  const scratchCache = new Map();
  function scratch(w, h, tag = '') {
    const k = `${w}x${h}${tag}`;
    let c = scratchCache.get(k);
    if (!c) { c = document.createElement('canvas'); c.width = w; c.height = h; scratchCache.set(k, c); if (scratchCache.size > 6) scratchCache.delete(scratchCache.keys().next().value); }
    return c;
  }
  const hexA = (hex, a) => {
    const n = parseInt((hex || '#1f2a44').slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };

  // -------------------------------------------------------------- stage ----
  const stage = ctx.stage;
  stage.innerHTML = `
    <div class="draw-main"><canvas class="draw-canvas" aria-label="Drawing canvas"></canvas><div class="draw-empty muted"></div>
      <div class="draw-view seg" role="group" aria-label="View"><button type="button" data-v="face">One Face</button><button type="button" data-v="net">Unfolded</button></div></div>
    <div class="draw-strip" role="listbox" aria-label="Faces"></div>`;
  const canvas = stage.querySelector('.draw-canvas');
  const empty = stage.querySelector('.draw-empty');
  const strip = stage.querySelector('.draw-strip');
  canvas.style.touchAction = 'none';
  let view = null;
  new ResizeObserver(() => { if (active) drawBig(); }).observe(canvas);

  const viewBtns = stage.querySelectorAll('.draw-view button');
  for (const b of viewBtns) b.onclick = () => { st.view = b.dataset.v; try { localStorage.setItem('dicemaster.drawView', st.view); } catch {} renderAll({ panel: false }); };
  function drawBig() {
    for (const b of viewBtns) b.classList.toggle('on', b.dataset.v === st.view);
    stage.classList.toggle('draw-net', st.view === 'net');
    canvas.style.cursor = st.mode === 'picture' ? (st.drag ? 'grabbing' : 'grab') : 'crosshair';
    if (!geo || st.sel == null) { view = null; return; }
    view = st.view === 'net' ? renderNet(canvas) : renderFace(canvas, st.sel, { big: true });
  }
  function renderStrip() {
    strip.innerHTML = '';
    if (!geo) return;
    for (const fi of geo.drawable) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'draw-thumb'; b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(fi === st.sel));
      if (fi === st.sel) b.classList.add('on');
      const t = ft(fi);
      const tags = [t.rot ? `${Math.round(t.rot)}°` : '', t.mirror ? '⇋' : '', t.off ? '∅' : ''].filter(Boolean).join(' ');
      b.innerHTML = `<canvas></canvas><span>${escape(geo.names[fi] ?? fi + 1)}${tags ? ` <em>${tags}</em>` : ''}</span>`;
      b.title = `Face ${geo.names[fi] ?? fi + 1}`;
      b.onclick = () => { st.sel = fi; renderAll(); };
      strip.append(b);
      requestAnimationFrame(() => renderFace(b.querySelector('canvas'), fi));
    }
    strip.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  const escape = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Pointer drawing on the big canvas.
  const pxOf = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  // Pointer -> shared drawing space, through the face being drawn on.
  const toShared = (e, fi = st.sel) => {
    const mm = apply2(invert(view.P(fi)), pxOf(e));
    return apply2(invert(fwd(fi)), mm);
  };
  const mirrorShared = (p) => {
    // Mirror left/right about the selected face's centre line (as seen on that face).
    const F = fwd(st.sel);
    const q = apply2(F, p);
    const c = geo.frames[st.sel].c;
    return apply2(invert(F), [2 * c[0] - q[0], q[1]]);
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!view || e.button > 0) return;
    // In the unfolded view, draw on whichever face the pointer is on (it becomes the selected face).
    const hit = view.faceAt(pxOf(e));
    if (hit == null) return;
    if (across()) {
      st.sel = hit;
      if (ctx.state().projection?.id) ctx.pictures.toggleFace(hit); else renderAll();
      return;
    }
    if (st.mode === 'picture') {
      if (hit !== st.sel) { st.sel = hit; renderAll(); return; }
      // Drag the selected face's picture to move it.
      const S0 = ctx.state();
      const r = reliefOf(S0.faceOverrides?.[hit], S0.pictures);
      if (!r) return;
      canvas.setPointerCapture(e.pointerId);
      st.drag = { id: e.pointerId, fi: hit, start: apply2(invert(view.P(hit)), pxOf(e)), ox: r.ox || 0, oy: r.oy || 0 };
      return;
    }
    if (hit !== st.sel) { st.sel = hit; renderPanel(); renderStrip(); }
    if (ft(st.sel).off && st.where !== 'here') { drawBig(); return; }
    ensureDraft();
    canvas.setPointerCapture(e.pointerId);
    if (st.where === 'here') {
      const px = pxOf(e);
      const tool = st.tool === 'erase' ? 'erase' : 'pen';
      st.stroke = { id: e.pointerId, free: true, line: st.tool === 'line', startPx: px, lastPx: px,
        list: [{ tool, free: 1, w: st.width / geo.frames[hit].R, pts: [freePt(hit, px)] }] };
      drawBig();
      return;
    }
    const p = toShared(e);
    const w = st.width / geo.frames[st.sel].R;
    const main = { tool: st.tool === 'erase' ? 'erase' : 'pen', w, pts: [p] };
    const list = [main];
    if (st.symmetric) list.push({ ...main, pts: [mirrorShared(p)], mirrorOf: true });
    st.stroke = { id: e.pointerId, start: p, list, line: st.tool === 'line' };
    drawBig();
  });
  // Pointer -> [face, x, y] on whatever face is under it (the selected face in One Face view).
  function freePt(fi, px) {
    const mm = apply2(invert(view.P(fi)), px);
    const fr = geo.frames[fi];
    return [fi, (mm[0] - fr.c[0]) / fr.R, (mm[1] - fr.c[1]) / fr.R];
  }
  const freeAt = (px) => { const fi = view.faceAt(px); return fi == null || !geo.frames[fi] ? null : freePt(fi, px); };
  /** Points every ~2 px from a to b (b included), skipping gaps between faces. */
  function freeAlong(a, b, withStart) {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
    const out = [];
    for (let i = withStart ? 0 : 1; i <= n; i++) {
      const q = freeAt([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
      if (q) out.push(q);
    }
    return out;
  }
  canvas.addEventListener('pointermove', (e) => {
    if (st.drag && st.drag.id === e.pointerId) {
      const D = st.drag, R = geo.frames[D.fi].R;
      const q = apply2(invert(view.P(D.fi)), pxOf(e));
      const ox = Math.round((D.ox + (q[0] - D.start[0]) / R) * 1000) / 1000, oy = Math.round((D.oy + (q[1] - D.start[1]) / R) * 1000) / 1000;
      ctx.pictures.move(D.fi, ox, oy, false);
      drawBig();
      return;
    }
    if (!st.stroke || st.stroke.id !== e.pointerId) return;
    if (st.stroke.free) {
      const px = pxOf(e), S = st.stroke, main = S.list[0];
      if (S.line) main.pts = freeAlong(S.startPx, px, true);
      else {
        if (Math.hypot(px[0] - S.lastPx[0], px[1] - S.lastPx[1]) < 1.5) return;
        main.pts.push(...freeAlong(S.lastPx, px, false));
        S.lastPx = px;
      }
      drawBig();
      return;
    }
    const p = toShared(e);
    const [main, mir] = st.stroke.list;
    if (st.stroke.line) {
      main.pts = [st.stroke.start, p];
      if (mir) mir.pts = [mirrorShared(st.stroke.start), mirrorShared(p)];
    } else {
      const last = main.pts[main.pts.length - 1];
      const Pk = view.P(st.sel); const minStep = 1.5 / (Math.sqrt(Math.abs(Pk.a * Pk.d - Pk.b * Pk.c)) * geo.frames[st.sel].R); // ~1.5 px
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < minStep) return;
      main.pts.push(p);
      if (mir) mir.pts.push(mirrorShared(p));
    }
    drawBig();
  });
  const finish = (e) => {
    if (st.drag && st.drag.id === e.pointerId) {
      const D = st.drag; st.drag = null;
      const r = reliefOf(ctx.state().faceOverrides?.[D.fi], ctx.state().pictures);
      if (r) ctx.pictures.move(D.fi, r.ox || 0, r.oy || 0, true);
      return;
    }
    if (!st.stroke || st.stroke.id !== e.pointerId) return;
    const d = ensureDraft();
    const round = (p) => [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];
    const roundF = ([f, x, y]) => [f, Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4];
    if (st.stroke.free) {
      const m = st.stroke.list[0];
      if (m.pts.length) d.strokes.push({ tool: m.tool, free: 1, w: Math.round(m.w * 1e4) / 1e4, pts: m.pts.map(roundF) });
    } else for (const s of st.stroke.list) d.strokes.push({ tool: s.tool, w: Math.round(s.w * 1e4) / 1e4, pts: s.pts.map(round), ...(s.mirrorOf ? { m: 1 } : {}) });
    st.stroke = null;
    ctx.commit();
    renderAll();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);

  // -------------------------------------------------------------- panel ----
  function renderPanel() {
    const { ui } = ctx;
    const s = ctx.state();
    const p = ctx.panel;
    p.innerHTML = '';
    const d = draft() || { strokes: [], faces: {}, clear: 0.4, margin: 0.6 };
    const applied = drawing();
    const hasApplied = drawingHas(applied);

    const intro = document.createElement('div');
    intro.className = 'draw-intro';
    intro.append(ui.seg(st, 'mode', [['draw', 'Drawing'], ['picture', 'Pictures']], { label: '', onChange: () => renderAll() }));
    const introText = document.createElement('p');
    introText.className = 'muted small';
    introText.innerHTML = st.mode === 'picture'
      ? `Cut a photo or picture into faces of the ${escape(s.name)}, deeper where it's darker. Click a face (in the strip below, or in the Unfolded view) to choose it. Picture changes go on the die straight away.`
      : `Draw on a face and it appears on every numbered face of the ${escape(s.name)}. Pick a face (in the strip below, or in the Unfolded view) to turn or mirror its copy. Nothing changes on the die until you press <b>Apply to Die</b>.`;
    intro.append(introText);
    if (s.dice.length > 1) {
      const sel = document.createElement('select');
      sel.setAttribute('aria-label', 'Die to draw on');
      sel.innerHTML = s.dice.map((x) => `<option value="${x.id}">${escape(x.name)}</option>`).join('');
      sel.value = s.activeId;
      sel.onchange = () => ctx.activateDie(sel.value);
      intro.append(ui.field('Die', sel));
    }
    p.append(intro);
    if (st.mode === 'picture') { renderPicturePanel(p); return; }

    // Tools
    const [dT, bT] = ui.section('Pen');
    bT.append(
      ui.seg(st, 'tool', [['pen', 'Pen'], ['line', 'Line'], ['erase', 'Eraser']], { label: 'Tool', onChange: () => {} }),
      ui.num(st, 'width', { label: 'Width', min: 0.3, max: 3, step: 0.05, unit: 'mm', onChange: () => {},
        hint: 'Stroke width on the face you draw on (faces of another size scale with the drawing). Below about 0.4 mm, lines may not survive printing.' }),
      ui.seg(st, 'where', [['all', 'Every face'], ['here', 'Only where I draw']], { label: 'Strokes go on', onChange: () => renderPanel(),
        hint: 'Every face: what you draw is copied to every numbered face (turned or mirrored per face).\nOnly where I draw: the stroke is engraved just where you put it, and in the Unfolded view it can carry on across edges onto neighbouring faces. Turning or mirroring a face doesn\'t move these strokes.' }),
      ...(st.where === 'all' ? [ui.check(st, 'symmetric', { label: 'Mirror left/right as I draw', onChange: () => {} })] : []),
    );
    const row = document.createElement('div');
    row.className = 'row-btns';
    const undoLast = btn('Undo Stroke', () => { const dd = draft(); if (dd?.strokes.length) { if (dd.strokes.pop().m) dd.strokes.pop(); ctx.commit(); renderAll(); } }, 'Remove the last stroke (with its mirror image, if any)');
    undoLast.disabled = !d.strokes.length;
    const clear = btn('Clear Drawing', () => { if (!draft()?.strokes.length || !confirm('Clear the whole drawing? (Undo brings it back.)')) return; draft().strokes = []; ctx.commit(); renderAll(); });
    clear.disabled = !d.strokes.length;
    row.append(undoLast, clear);
    bT.append(row);

    // Selected face: turn / mirror / blank
    const [dF, bF] = ui.section('This face');
    if (geo && st.sel != null) {
      const fi = st.sel;
      const t = { rot: ft(fi).rot || 0, mirror: !!ft(fi).mirror, off: !!ft(fi).off };
      const set = (patch) => {
        const dd = ensureDraft();
        const next = { ...(dd.faces[fi] || {}), ...patch };
        if (!next.rot) delete next.rot; if (!next.mirror) delete next.mirror; if (!next.off) delete next.off;
        if (Object.keys(next).length) dd.faces[fi] = next; else delete dd.faces[fi];
        ctx.commit(); renderAll();
      };
      const sides = geo.faces[fi].flat.length;
      const step = sides >= 3 && sides <= 8 ? 360 / sides : 90;
      const head = document.createElement('p');
      head.className = 'draw-face-head';
      head.innerHTML = `<strong>Face ${escape(geo.names[fi] ?? fi + 1)}</strong> <span class="muted small">(${geo.drawable.indexOf(fi) + 1} of ${geo.drawable.length})</span>`;
      const turns = document.createElement('div');
      turns.className = 'row-btns';
      const norm = (a) => { a = ((a % 360) + 540) % 360 - 180; return Math.round(a * 100) / 100; };
      turns.append(
        btn(`⟲ ${Math.round(step)}°`, () => set({ rot: norm(t.rot + step) }), 'Turn this face\'s copy anticlockwise'),
        btn(`⟳ ${Math.round(step)}°`, () => set({ rot: norm(t.rot - step) }), 'Turn this face\'s copy clockwise'),
        btn('⇋ Mirror', () => set({ mirror: !t.mirror }), 'Flip this face\'s copy left to right'),
      );
      if (t.mirror) turns.lastChild.classList.add('primary');
      bF.append(head, turns,
        ui.num(t, 'rot', { label: 'Turn', min: -180, max: 180, step: 1, unit: '°', onChange: () => set({ rot: norm(t.rot) }),
          hint: 'Anticlockwise, as you look at the face. The buttons turn by one side of the face.' }),
        ui.check(t, 'off', { label: 'Leave this face blank', onChange: () => set({ off: t.off }) }),
      );
      const all = document.createElement('div');
      all.className = 'row-btns';
      all.append(
        btn('Use This on Every Face', () => {
          const dd = ensureDraft();
          const mine = { ...(dd.faces[fi] || {}) }; delete mine.off;
          for (const j of geo.drawable) { const keepOff = dd.faces[j]?.off; dd.faces[j] = { ...mine, ...(keepOff ? { off: true } : {}) }; if (!Object.keys(dd.faces[j]).length) delete dd.faces[j]; }
          ctx.commit(); renderAll();
        }, 'Give every face this face\'s turn and mirror'),
        btn('Reset All Faces', () => { ensureDraft().faces = {}; ctx.commit(); renderAll(); }, 'No turns or mirrors; every face drawn'),
      );
      bF.append(all);
    } else {
      bF.append(Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'Waiting for the die to build…' }));
    }

    // How it's engraved
    const [dE, bE] = ui.section('On the die', false);
    const opts = { clear: d.clear ?? 0.4, margin: d.margin ?? 0.6 };
    const note = document.createElement('div');
    const emb = s.style === 'emboss';
    const dep = { same: d.depth == null, depth: d.depth ?? s.depth };
    const depthBox = document.createElement('div');
    const renderDepth = () => {
      depthBox.replaceChildren(
        ui.check(dep, 'same', { label: `Same ${emb ? 'height' : 'depth'} as the numbers`, onChange: () => {
          const dd = ensureDraft();
          if (dep.same) delete dd.depth; else dd.depth = dep.depth = s.depth;
          ctx.commit(); renderDepth(); renderAll({ panel: false });
        } }),
        ...(dep.same ? [] : [ui.num(dep, 'depth', { label: emb ? 'Drawing height' : 'Drawing depth', min: 0.1, max: 3, step: 0.05, unit: 'mm',
          onChange: () => { ensureDraft().depth = dep.depth; ctx.commit(); renderAll({ panel: false }); },
          hint: emb ? 'How far the drawing stands out from the face.' : 'How deep the drawing is cut. Deeper cuts keep the drawing (and the numbers) a little further from sharp edges.' })]),
      );
    };
    renderDepth();
    bE.append(depthBox);
    bE.append(
      ui.num(opts, 'clear', { label: 'Space around numbers', min: 0, max: 2, step: 0.05, unit: 'mm', onChange: () => { ensureDraft().clear = opts.clear; ctx.commit(); renderAll({ panel: false }); },
        hint: 'The drawing stops this far from the numbers so they stay readable. 0 lets it run into them.' }),
      ui.num(opts, 'margin', { label: 'Distance from edge', min: 0, max: 3, step: 0.05, unit: 'mm', onChange: () => { ensureDraft().margin = opts.margin; ctx.commit(); renderAll({ panel: false }); note.replaceChildren(floorNote(opts.margin)); },
        hint: 'The drawing is trimmed to the dashed line. Inside a face border, or near steep sharp edges, it is trimmed further in so edges stay strong.' }),
      note,
      Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'It is engraved (or embossed) in the same style as the numbers.' }),
    );

    note.replaceChildren(floorNote(opts.margin));
    const [dC, bC] = ui.section('Copy to other dice', false);
    ctx.copyTo(bC, 'drawing');
    p.append(dT, dF, dE, dC);
    function floorNote(margin) {
      const floor = geo ? Math.max(0, ...geo.drawable.map((i) => geo.floor[i] || 0)) : 0;
      if (floor <= Math.max(0, margin) + 0.005) return '';
      const S = ctx.state();
      const why = S.border && S.border !== 'none'
        ? 'The face border and its space to the numbers'
        : 'On sharp edges, engravings must leave solid material between neighbouring faces, which';
      return Object.assign(document.createElement('p'), { className: 'muted small draw-floor',
        textContent: `Closest allowed on this die: ${(Math.ceil(floor * 100) / 100).toFixed(2)} mm. ${why} keeps the drawing that far in. Rounded or chamfered edges, a shallower depth or embossing let it come closer.` });
    }

    // Apply bar
    const bar = document.createElement('div');
    bar.className = 'actions draw-actions';
    const pending = d.strokes.length || hasApplied ? draftKey(d) !== applied?.src : false;
    const status = document.createElement('p');
    status.className = 'muted small draw-status';
    status.textContent = !hasApplied
      ? (d.strokes.length ? 'Not on the die yet.' : 'Draw something to start.')
      : pending ? 'Changed since you last applied it.' : 'This drawing is on the die.';
    const applyBtn = btn('Apply to Die', () => doApply(), 'Engrave this drawing on the die and go back to the 3D view');
    applyBtn.classList.add('primary');
    applyBtn.disabled = !d.strokes.length || (hasApplied && !pending);
    bar.append(status, applyBtn);
    if (hasApplied) bar.append(btn('Remove from Die', () => { ctx.apply(null); renderAll(); }, 'Take the drawing off the die (your drawing stays here)', 'link'));
    bar.append(btn('Back to Design', () => ctx.back(), '', 'link'));
    p.append(bar);
  }
  function renderPicturePanel(p) {
    const { ui } = ctx;
    const ms = document.createElement('div');
    ms.className = 'draw-intro';
    ms.append(ui.seg(st, 'pmode', [['face', 'One Face Each'], ['across', 'Across Faces']], { label: '',
      onChange: () => renderAll(), hint: 'One Face Each: a picture fits a single face.\nAcross Faces: one picture is projected over several faces, so it lines up when the die is seen from one angle (each face stays flat; the picture is stretched to match).' }));
    p.append(ms);
    if (st.pmode === 'across') { renderAcrossPanel(p); return; }
    const [dF, bF] = ui.section('Picture on this face');
    if (geo && st.sel != null) ctx.pictures.controls(bF, st.sel);
    else bF.append(Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'Waiting for the die to build…' }));
    const [dL, bL] = ui.section('Pictures', true);
    ctx.pictures.library(bL, st.sel);
    ctx.pictures.detail(bL);
    const [dC, bC] = ui.section('Copy to other dice', false);
    ctx.copyTo(bC, 'pictures');
    p.append(dF, dL, dC);
    const bar = document.createElement('div');
    bar.className = 'actions draw-actions';
    bar.append(btn('Back to Design', () => ctx.back(), '', 'link'));
    p.append(bar);
  }
  function renderAcrossPanel(p) {
    const { ui } = ctx;
    const s = ctx.state();
    const has = !!projectionOf(s) || !!(s.projection?.id && s.pictures[s.projection.id]);
    if (has) {
      const [dV, bV] = ui.section('Seen from the viewing angle');
      const cv = document.createElement('canvas');
      cv.className = 'angle-canvas';
      cv.style.touchAction = 'none';
      const dragSeg = ui.seg(st, 'angleDrag', [['turn', 'Turn Die'], ['move', 'Move Picture']], { label: 'Drag to', onChange: () => { note.textContent = dragNote(); },
        hint: 'Turn Die: drag the die to turn it under the picture, which changes the viewing angle and where the picture lands on the faces.\nMove Picture: drag to slide the picture over the die.' });
      const dragNote = () => (st.angleDrag === 'move' ? 'Drag to slide the picture over the die.' : 'Drag the die to turn it under the picture.');
      const note = Object.assign(document.createElement('p'), { className: 'muted small', textContent: dragNote() });
      bV.append(cv, dragSeg, note);
      p.append(dV);
      angleCanvas = cv;
      let drag = null;
      cv.addEventListener('pointerdown', (e) => {
        if (!angleView) return;
        const pr = ctx.state().projection;
        cv.setPointerCapture(e.pointerId);
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: pr.ox || 0, oy: pr.oy || 0, turn: pr.turn || 0, tilt: pr.tilt || 0, F: angleView.F, k: angleView.k, mode: st.angleDrag };
        cv.style.cursor = 'grabbing';
      });
      cv.addEventListener('pointermove', (e) => {
        if (!drag || drag.id !== e.pointerId) return;
        if (drag.mode === 'turn') {
          // The die follows the pointer: swing the viewing direction the other way.
          const lim = (v) => Math.max(-60, Math.min(60, Math.round(v)));
          ctx.pictures.aimProjection(lim(drag.turn - (e.clientX - drag.x) * 0.4), lim(drag.tilt - (e.clientY - drag.y) * 0.4), false);
        } else {
          const dx = (e.clientX - drag.x) / drag.k, dy = -(e.clientY - drag.y) / drag.k;
          const r3 = (v) => Math.round(v * 1000) / 1000;
          ctx.pictures.moveProjection(r3(drag.ox + dx / (2 * drag.F.hw)), r3(drag.oy + dy / (2 * drag.F.hh)), false);
        }
        renderAngle(cv); drawBig();
      });
      const end = (e) => {
        if (!drag || drag.id !== e.pointerId) return;
        const mode = drag.mode; drag = null; cv.style.cursor = '';
        const pr = ctx.state().projection;
        if (mode === 'turn') ctx.pictures.aimProjection(pr.turn || 0, pr.tilt || 0, true);
        else ctx.pictures.moveProjection(pr.ox || 0, pr.oy || 0, true);
      };
      cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
      requestAnimationFrame(() => renderAngle(cv));
    } else angleCanvas = null;
    const [dP, bP] = ui.section('Projected picture');
    if (!has) bP.append(Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'Choose a picture, then click faces (here or in the Unfolded view) to add or remove them. It starts on the selected face and the faces around it.' }));
    ctx.pictures.projection(bP);
    const [dL, bL] = ui.section('Pictures', !has);
    ctx.pictures.library(bL, st.sel, { projection: true });
    ctx.pictures.detail(bL);
    const [dC, bC] = ui.section('Copy to other dice', false);
    ctx.copyTo(bC, 'pictures');
    p.append(dP, dL, dC);
    const bar = document.createElement('div');
    bar.className = 'actions draw-actions';
    bar.append(btn('Back to Design', () => ctx.back(), '', 'link'));
    p.append(bar);
  }
  let angleCanvas = null;
  function btn(text, onclick, title = '', cls = '') {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text; if (title) b.title = title; if (cls) b.className = cls;
    b.onclick = onclick;
    return b;
  }

  // --------------------------------------------------------------- apply ----
  /** Trace the drawing (in the shared space) into outlines. */
  function traceDrawing(d) {
    const E = Math.max(1.2, ...geo.drawable.map((fi) => geo.frames[fi].ext)) * 1.05;
    const N = TRACE_PX;
    const c = document.createElement('canvas'); c.width = N; c.height = N;
    const g = c.getContext('2d');
    const k = N / (2 * E);
    strokesInto(g, { a: k, b: 0, c: 0, d: -k, e: E * k, f: E * k }, d.strokes.filter((x) => !isFree(x)), '#000');
    const px = g.getImageData(0, 0, N, N).data;
    const field = new Float32Array(N * N);
    for (let i = 0; i < N * N; i++) field[i] = px[i * 4 + 3] / 255;
    const t = traceField(field, N, N, { threshold: 0.5, smooth: 1, minArea: 6, simplify: 0.3, raw: true });
    return t.contours.map((ring) => ring.map(([x, y]) => [Math.round(((x + 0.5) / k - E) * 1e4) / 1e4, Math.round((E - (y + 0.5) / k) * 1e4) / 1e4]));
  }
  /** Trace the "only where I draw" strokes face by face: { face: contours relative to that face }. */
  function traceFree(d) {
    const strokes = d.strokes.filter(isFree);
    const out = {};
    if (!strokes.length) return out;
    const N = 768;
    for (const f of geo.drawable) {
      const pieces = freePieces(f, strokes);
      if (!pieces.some((x) => x.tool !== 'erase')) continue;
      const fr = geo.frames[f];
      const E = fr.ext * fr.R * 1.05;
      const k = N / (2 * E);
      const c = document.createElement('canvas'); c.width = N; c.height = N;
      const g = c.getContext('2d');
      strokesInto(g, { a: k, b: 0, c: 0, d: -k, e: (E - fr.c[0]) * k, f: (E + fr.c[1]) * k }, pieces, '#000');
      const px = g.getImageData(0, 0, N, N).data;
      const field = new Float32Array(N * N);
      for (let i = 0; i < N * N; i++) field[i] = px[i * 4 + 3] / 255;
      const t = traceField(field, N, N, { threshold: 0.5, smooth: 1, minArea: 4, simplify: 0.3, raw: true });
      const rings = t.contours.map((ring) => ring.map(([x, y]) => [Math.round((((x + 0.5) / k - E) / fr.R) * 1e4) / 1e4, Math.round(((E - (y + 0.5) / k) / fr.R) * 1e4) / 1e4]));
      if (rings.length) out[f] = rings;
    }
    return out;
  }
  function doApply() {
    const d = draft();
    if (!d?.strokes.length || !geo) return;
    const contours = d.strokes.some((x) => !isFree(x)) ? traceDrawing(d) : [];
    const free = traceFree(d);
    if (!drawingHas({ contours, free })) { ctx.status('err', 'Nothing to engrave: the drawing is empty (or all erased).'); return; }
    ctx.apply({ contours, ...(Object.keys(free).length ? { free } : {}), faces: structuredClone(d.faces || {}), clear: d.clear ?? 0.4, margin: d.margin ?? 0.6, ...(d.depth != null ? { depth: d.depth } : {}), src: draftKey(d) });
  }

  // -------------------------------------------------------------- public ----
  let active = false;
  function renderAll({ panel = true } = {}) {
    if (!active) return;
    computeGeo();
    empty.textContent = geo ? '' : 'Building the die…';
    if (panel) renderPanel();
    drawBig();
    if (!panel && angleCanvas?.isConnected) renderAngle(angleCanvas);
    renderStrip();
  }
  return {
    show() { active = true; renderAll(); },
    hide() { active = false; st.stroke = null; },
    refresh(opts = {}) {
      // A result arriving while a control has focus (e.g. a slider mid-drag) shouldn't rebuild the panel under it.
      if (opts.soft && ctx.panel.contains(document.activeElement)) opts = { ...opts, panel: false };
      renderAll(opts);
    },
    openPictures(fi, pmode) { st.mode = 'picture'; if (pmode) st.pmode = pmode; if (fi != null) st.sel = fi; renderAll(); },
    suggestFaces,
    get active() { return active; },
    // for tests
    _trace() { computeGeo(); return draft() ? traceDrawing(draft()) : []; },
  };
}
