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
import { faceDrawFrame } from './core/build.js';
import { insetPolygon } from './core/layout.js';
import { DICE } from './core/dice.js';

const TRACE_PX = 1024;

export function createDrawPage(ctx) {
  // ctx: { panel, stage, ui: { section, num, check, seg, field },
  //        state() -> { type, name, result, drawing, dice:[{id,name}], activeId, color, ink },
  //        commit(), activateDie(id), apply(applied|null), back() }
  const st = { tool: 'pen', width: 0.8, sel: null, symmetric: false, stroke: null };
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
      d.draft = { strokes: [], faces: structuredClone(d.faces || {}), clear: d.clear ?? 0.4, margin: d.margin ?? 0.6 };
    }
    d.draft.strokes ||= []; d.draft.faces ||= {};
    d.draft.clear ??= 0.4; d.draft.margin ??= 0.6;
    return d.draft;
  };
  const ft = (fi) => draft()?.faces?.[fi] || {};
  const draftKey = (d) => JSON.stringify({ s: d.strokes, f: d.faces, c: d.clear, m: d.margin });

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
    geo = { faces, frames, drawable, glyphs, names: r.faceNames || [], floor: faces.map((_, i) => r.drawFloor?.[i] || 0) };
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

  /** Draw face fi into canvas cv: face, margin, number guides, this face's copy of the drawing. */
  function renderFace(cv, fi, { big = false } = {}) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return null;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const s = ctx.state();
    const face = geo.faces[fi];
    const V = viewFor(fi, w, h, big ? 0.12 : 0.08);
    const d = draft() || { strokes: [], margin: 0.6, clear: 0.4 };
    const t = ft(fi);
    // Face
    g.beginPath(); pathOf(g, face.flat, V.toPx);
    g.fillStyle = s.color; g.fill();
    g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 1; g.stroke();
    // Numbers (guides)
    g.beginPath();
    for (const ring of geo.glyphs[fi]) pathOf(g, ring, V.toPx);
    g.fillStyle = hexA(s.ink, t.off ? 0.55 : 0.28); g.fill('evenodd');
    if (t.off) {
      if (big) { g.fillStyle = 'rgba(0,0,0,.45)'; g.font = '600 14px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('Left blank', w / 2, h - 14); }
      return V;
    }
    // Drawing: faint everywhere, solid where it will be engraved (inside the margin).
    const layer = scratch(cv.width, cv.height);
    const lg = layer.getContext('2d');
    lg.setTransform(1, 0, 0, 1, 0, 0); lg.clearRect(0, 0, layer.width, layer.height);
    const M = compose({ a: dpr, b: 0, c: 0, d: dpr, e: 0, f: 0 }, compose(V.M, fwd(fi)));
    const strokes = st.stroke && big ? [...d.strokes, ...st.stroke.list] : d.strokes;
    strokesInto(lg, M, strokes, s.ink);
    // Show the space kept around the numbers (the die leaves it uncut).
    const clear = Math.max(0, d.clear ?? 0.4);
    if (clear > 0 && geo.glyphs[fi].length) {
      lg.save();
      lg.setTransform(dpr, 0, 0, dpr, 0, 0);
      lg.globalCompositeOperation = 'destination-out';
      lg.beginPath();
      for (const ring of geo.glyphs[fi]) pathOf(lg, ring, V.toPx);
      lg.fill('evenodd');
      lg.lineJoin = 'round'; lg.lineWidth = 2 * clear * V.k; lg.stroke();
      lg.restore();
    }
    // Same trim line the die uses: the chosen distance, or the die's minimum if larger.
    const inner = insetPolygon(face.flat, Math.max(geo.floor[fi] || 0, d.margin ?? 0.6));
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (big) { g.globalAlpha = 0.22; g.drawImage(layer, 0, 0); g.globalAlpha = 1; }
    if (inner?.length >= 3) {
      g.beginPath(); pathOf(g, inner, (p) => V.toPx(p).map((v) => v * dpr)); g.clip();
      g.drawImage(layer, 0, 0);
    }
    g.restore();
    if (big && inner?.length >= 3) {
      g.save(); g.setLineDash([5, 4]); g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1;
      g.beginPath(); pathOf(g, inner, V.toPx); g.stroke(); g.restore();
    }
    return V;
  }
  const scratchCache = new Map();
  function scratch(w, h) {
    const k = `${w}x${h}`;
    let c = scratchCache.get(k);
    if (!c) { c = document.createElement('canvas'); c.width = w; c.height = h; scratchCache.set(k, c); if (scratchCache.size > 4) scratchCache.delete(scratchCache.keys().next().value); }
    return c;
  }
  const hexA = (hex, a) => {
    const n = parseInt((hex || '#1f2a44').slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };

  // -------------------------------------------------------------- stage ----
  const stage = ctx.stage;
  stage.innerHTML = `
    <div class="draw-main"><canvas class="draw-canvas" aria-label="Drawing canvas"></canvas><div class="draw-empty muted"></div></div>
    <div class="draw-strip" role="listbox" aria-label="Faces"></div>`;
  const canvas = stage.querySelector('.draw-canvas');
  const empty = stage.querySelector('.draw-empty');
  const strip = stage.querySelector('.draw-strip');
  canvas.style.touchAction = 'none';
  let view = null;
  new ResizeObserver(() => { if (active) drawBig(); }).observe(canvas);

  function drawBig() {
    if (!geo || st.sel == null) { view = null; return; }
    view = renderFace(canvas, st.sel, { big: true });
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
  const toShared = (e) => {
    const r = canvas.getBoundingClientRect();
    const mm = view.toMm([e.clientX - r.left, e.clientY - r.top]);
    return apply2(invert(fwd(st.sel)), mm);
  };
  const mirrorShared = (p) => {
    // Mirror left/right about the selected face's centre line (as seen on that face).
    const F = fwd(st.sel);
    const q = apply2(F, p);
    const c = geo.frames[st.sel].c;
    return apply2(invert(F), [2 * c[0] - q[0], q[1]]);
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!view || ft(st.sel).off || e.button > 0) return;
    ensureDraft();
    canvas.setPointerCapture(e.pointerId);
    const p = toShared(e);
    const w = st.width / geo.frames[st.sel].R;
    const main = { tool: st.tool === 'erase' ? 'erase' : 'pen', w, pts: [p] };
    const list = [main];
    if (st.symmetric) list.push({ ...main, pts: [mirrorShared(p)], mirrorOf: true });
    st.stroke = { id: e.pointerId, start: p, list, line: st.tool === 'line' };
    drawBig();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!st.stroke || st.stroke.id !== e.pointerId) return;
    const p = toShared(e);
    const [main, mir] = st.stroke.list;
    if (st.stroke.line) {
      main.pts = [st.stroke.start, p];
      if (mir) mir.pts = [mirrorShared(st.stroke.start), mirrorShared(p)];
    } else {
      const last = main.pts[main.pts.length - 1];
      const minStep = 1.5 / (view.k * geo.frames[st.sel].R); // ~1.5 px
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < minStep) return;
      main.pts.push(p);
      if (mir) mir.pts.push(mirrorShared(p));
    }
    drawBig();
  });
  const finish = (e) => {
    if (!st.stroke || st.stroke.id !== e.pointerId) return;
    const d = ensureDraft();
    const round = (p) => [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];
    for (const s of st.stroke.list) d.strokes.push({ tool: s.tool, w: Math.round(s.w * 1e4) / 1e4, pts: s.pts.map(round), ...(s.mirrorOf ? { m: 1 } : {}) });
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
    const hasApplied = !!applied?.contours?.length;

    const intro = document.createElement('div');
    intro.className = 'draw-intro';
    intro.innerHTML = `<p class="muted small">Draw on a face and it appears on every numbered face of the ${escape(s.name)}. Pick a face below the drawing to turn or mirror its copy. Nothing changes on the die until you press <b>Apply to Die</b>.</p>`;
    if (s.dice.length > 1) {
      const sel = document.createElement('select');
      sel.setAttribute('aria-label', 'Die to draw on');
      sel.innerHTML = s.dice.map((x) => `<option value="${x.id}">${escape(x.name)}</option>`).join('');
      sel.value = s.activeId;
      sel.onchange = () => ctx.activateDie(sel.value);
      intro.append(ui.field('Die', sel));
    }
    p.append(intro);

    // Tools
    const [dT, bT] = ui.section('Pen');
    bT.append(
      ui.seg(st, 'tool', [['pen', 'Pen'], ['line', 'Line'], ['erase', 'Eraser']], { label: 'Tool', onChange: () => {} }),
      ui.num(st, 'width', { label: 'Width', min: 0.3, max: 3, step: 0.05, unit: 'mm', onChange: () => {},
        hint: 'Stroke width on the face you draw on (faces of another size scale with the drawing). Below about 0.4 mm, lines may not survive printing.' }),
      ui.check(st, 'symmetric', { label: 'Mirror left/right as I draw', onChange: () => {} }),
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
    bE.append(
      ui.num(opts, 'clear', { label: 'Space around numbers', min: 0, max: 2, step: 0.05, unit: 'mm', onChange: () => { ensureDraft().clear = opts.clear; ctx.commit(); renderAll({ panel: false }); },
        hint: 'The drawing stops this far from the numbers so they stay readable. 0 lets it run into them.' }),
      ui.num(opts, 'margin', { label: 'Distance from edge', min: 0, max: 3, step: 0.05, unit: 'mm', onChange: () => { ensureDraft().margin = opts.margin; ctx.commit(); renderAll({ panel: false }); note.replaceChildren(floorNote(opts.margin)); },
        hint: 'The drawing is trimmed to the dashed line. Inside a face border, or near steep sharp edges, it is trimmed further in so edges stay strong.' }),
      note,
      Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'It is engraved (or embossed) with the same depth and style as the numbers.' }),
    );

    note.replaceChildren(floorNote(opts.margin));
    p.append(dT, dF, dE);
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
    strokesInto(g, { a: k, b: 0, c: 0, d: -k, e: E * k, f: E * k }, d.strokes, '#000');
    const px = g.getImageData(0, 0, N, N).data;
    const field = new Float32Array(N * N);
    for (let i = 0; i < N * N; i++) field[i] = px[i * 4 + 3] / 255;
    const t = traceField(field, N, N, { threshold: 0.5, smooth: 1, minArea: 6, simplify: 0.3, raw: true });
    return t.contours.map((ring) => ring.map(([x, y]) => [Math.round(((x + 0.5) / k - E) * 1e4) / 1e4, Math.round((E - (y + 0.5) / k) * 1e4) / 1e4]));
  }
  function doApply() {
    const d = draft();
    if (!d?.strokes.length || !geo) return;
    const contours = traceDrawing(d);
    if (!contours.length) { ctx.status('err', 'Nothing to engrave: the drawing is empty (or all erased).'); return; }
    ctx.apply({ contours, faces: structuredClone(d.faces || {}), clear: d.clear ?? 0.4, margin: d.margin ?? 0.6, src: draftKey(d) });
  }

  // -------------------------------------------------------------- public ----
  let active = false;
  function renderAll({ panel = true } = {}) {
    if (!active) return;
    computeGeo();
    empty.textContent = geo ? '' : 'Building the die…';
    if (panel) renderPanel();
    drawBig();
    renderStrip();
  }
  return {
    show() { active = true; renderAll(); },
    hide() { active = false; st.stroke = null; },
    refresh(opts) { renderAll(opts); },
    get active() { return active; },
    // for tests
    _trace() { computeGeo(); return draft() ? traceDrawing(draft()) : []; },
  };
}
