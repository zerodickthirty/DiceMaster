// Layout + mesh-quality tests. Run: node test/layout.test.mjs
import Module from 'manifold-3d';
import { parse } from 'opentype.js/dist/opentype.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { planLabels, labelOutlines, buildDieMesh, DEFAULT_SETTINGS, rollOdds } from '../src/core/build.js';
import { buildLabel } from '../src/core/text.js';
import { insetPolygon, halfPlanes, polygonCentroid, convexHull } from '../src/core/layout.js';
import { DICE, buildDie } from '../src/core/dice.js';
import { draftedSolid } from '../src/core/draft.js';
import { standPose, dieTopology } from '../src/core/supports.js';
import { traceField, ringArea } from '../src/core/trace.js';
import { unfold, faceAdjacency } from '../src/core/net.js';
import { projectionFrame, projectionPlacement, PROJECTION_DEFAULTS } from '../src/core/relief.js';
import * as localFonts from '../src/localfonts.js';

const buf = readFileSync(new URL('../node_modules/@fontsource/roboto-condensed/files/roboto-condensed-latin-700-normal.woff', import.meta.url));
const font = parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const wasm = await Module(); wasm.setup();

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`ok   ${name}`); } catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); process.exitCode = 1; }
};
const settingsFor = (type, layout = {}, extra = {}) => ({
  ...structuredClone(DEFAULT_SETTINGS), type, size: DICE[type].defaultSize, ...extra,
  layout: { ...DEFAULT_SETTINGS.layout, ...layout },
});

/** Max signed distance a point set pokes outside a convex polygon. */
function maxViolation(poly, pts) {
  let worst = -Infinity;
  for (const { n, d } of halfPlanes(poly)) for (const p of pts) worst = Math.max(worst, n[0] * p[0] + n[1] * p[1] - d);
  return worst;
}

const LAYOUTS = [
  { mode: 'center', sizeMode: 'fit' },
  { mode: 'center', sizeMode: 'fixed', size: 4 },
  { mode: 'box', sizeMode: 'fit' },
  { mode: 'box', sizeMode: 'fixed', size: 4 },
  { mode: 'justify', sizeMode: 'fixed', size: 3, direction: 'bottom-right' },
  { mode: 'justify', sizeMode: 'fixed', size: 3, direction: 'top', snapCorner: true, orient: 'toward' },
];

for (const type of Object.keys(DICE)) {
  for (const L of LAYOUTS) {
    test(`${type} ${JSON.stringify(L)}: every label stays inside the margin`, () => {
      const s = settingsFor(type, L);
      const plan = planLabels(s, font);
      assert.ok(plan.items.length > 0);
      for (const it of plan.items) {
        assert.ok(it.pos, `face ${it.fi} not placed`);
        const region = insetPolygon(it.face.flat, it.Li.margin);
        const pts = labelOutlines(it, font, s).flat(2);
        const v = maxViolation(region, pts);
        assert.ok(v < 0.01, `face ${it.fi} "${it.inst.text}" crosses margin by ${v.toFixed(4)} mm`);
      }
    });
  }
}

test('uniform fixed sizing gives identical character height on every face, even when it has to shrink', () => {
  const plan = planLabels(settingsFor('d20', { mode: 'box', sizeMode: 'fixed', size: 6, uniform: true }), font);
  const sizes = new Set(plan.items.map((it) => it.scale.toFixed(6)));
  assert.equal(sizes.size, 1);
  assert.ok(plan.items[0].scale < 6);
});

for (const type of ['d4', 'd6', 'd8', 'd10', 'd12', 'd20']) {
  test(`${type} fit to space: every label grows until it touches the edge margin (uniform ignored)`, () => {
    for (const uniform of [true, false]) {
      const s = settingsFor(type, { mode: 'box', sizeMode: 'fit', uniform });
      const plan = planLabels(s, font);
      for (const it of plan.items) {
        const hull = convexHull(labelOutlines(it, font, s).flat(2));
        const gap = -maxViolation(it.face.flat, hull);
        assert.ok(Math.abs(gap - it.lopts.margin) < 0.05, `${type} "${it.inst.text}" gap ${gap.toFixed(3)} vs margin ${it.lopts.margin.toFixed(3)}`);
      }
    }
  });
}

test('fit lets single digits grow larger than double digits', () => {
  const plan = planLabels(settingsFor('d20', { mode: 'box', sizeMode: 'fit', uniform: true }), font);
  const one = plan.items.find((it) => it.inst.text === '1').scale;
  const twenty = plan.items.find((it) => it.inst.text === '20').scale;
  assert.ok(one > twenty * 1.1, `1:${one} 20:${twenty}`);
});

test('fixed size is honored exactly when it fits', () => {
  const plan = planLabels(settingsFor('d6', { mode: 'center', sizeMode: 'fixed', size: 5 }), font);
  for (const it of plan.items) assert.equal(it.scale, 5);
  assert.equal(plan.warnings.length, 0);
});

test('fixed size that does not fit shrinks and warns', () => {
  const plan = planLabels(settingsFor('d20', { mode: 'center', sizeMode: 'fixed', size: 9 }), font);
  assert.ok(plan.items.every((it) => it.scale < 9));
  assert.ok(plan.warnings.some((w) => /reduced/.test(w)));
});

test('center mode puts the ink box center on the face centroid', () => {
  const s = settingsFor('d6', { mode: 'center', sizeMode: 'fixed', size: 5 });
  const plan = planLabels(s, font);
  for (const it of plan.items) {
    const pts = labelOutlines(it, font, s).flat(2);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const c = polygonCentroid(it.face.flat);
    assert.ok(Math.hypot(cx - c[0], cy - c[1]) < 0.01, `face ${it.fi} off by ${Math.hypot(cx - c[0], cy - c[1])}`);
  }
});

test('justify bottom-right on a d6 touches both the bottom and right margins', () => {
  const s = settingsFor('d6', { mode: 'justify', sizeMode: 'fixed', size: 4, direction: 'bottom-right', margin: 1 });
  const plan = planLabels(s, font);
  for (const it of plan.items) {
    const region = insetPolygon(it.face.flat, 1);
    const pts = labelOutlines(it, font, s).flat(2);
    const maxX = Math.max(...pts.map((p) => p[0])), minY = Math.min(...pts.map((p) => p[1]));
    const rMaxX = Math.max(...region.map((p) => p[0])), rMinY = Math.min(...region.map((p) => p[1]));
    assert.ok(Math.abs(maxX - rMaxX) < 0.02 && Math.abs(minY - rMinY) < 0.02, `face ${it.fi}: ${maxX} vs ${rMaxX}, ${minY} vs ${rMinY}`);
  }
});

test('d4 vertex style: three labels per face, one per corner cell, no overlaps', () => {
  const s = settingsFor('d4', {}, { d4Style: 'vertex' });
  const plan = planLabels(s, font);
  assert.equal(plan.items.length, 12);
  for (let f = 0; f < 4; f++) {
    const hulls = plan.items.filter((it) => it.fi === f).map((it) => convexHull(labelOutlines(it, font, s).flat(2)));
    assert.equal(hulls.length, 3);
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      // Separating-axis check between convex hulls.
      const sep = [hulls[i], hulls[j]].some((h) => halfPlanes(h).some(({ n, d }) => hulls[h === hulls[i] ? j : i].every((p) => n[0] * p[0] + n[1] * p[1] >= d - 1e-6)));
      assert.ok(sep, `face ${f}: labels ${i} and ${j} overlap`);
    }
  }
});

test('6 and 9 get orientation marks; 16 and 19 do not', () => {
  const plan = planLabels(settingsFor('d20'), font);
  const mark = (t) => plan.items.find((it) => it.inst.text === t).opts.mark;
  assert.equal(mark('6'), 'underline');
  assert.equal(mark('9'), 'underline');
  assert.equal(mark('16'), 'none');
  assert.equal(mark('19'), 'none');
});

test('upright marker: every number when asked; the dot is the font\'s own period', () => {
  const all = planLabels(settingsFor('d20', {}, { orientationMarkOn: 'all', orientationMark: 'dot' }), font);
  assert.ok(all.items.every((it) => it.opts.mark === 'dot'), 'every number marked');
  // D4 corners carry three numbers per face: left unmarked even with Every Number.
  const d4 = planLabels(settingsFor('d4', {}, { orientationMarkOn: 'all', d4Style: 'vertex' }), font);
  assert.ok(d4.items.every((it) => it.opts.mark === 'none'), 'multi-number faces unmarked');
  // The dot is the period glyph, sitting on the baseline after the number.
  const plain = buildLabel(font, '6', {}), dotted = buildLabel(font, '6', { mark: 'dot' });
  const period = buildLabel(font, '.', {});
  const extra = dotted.parts.at(-1).flat();
  const w = (pts) => Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0]));
  const h = (pts) => Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]));
  const pp = period.parts.flat(2);
  assert.ok(Math.abs(w(extra) - w(pp)) < 1e-9 && Math.abs(h(extra) - h(pp)) < 1e-9, 'same size as the period');
  assert.ok(Math.abs(Math.min(...extra.map((p) => p[1])) - Math.min(...pp.map((p) => p[1]))) < 1e-9, 'on the baseline like the period');
  assert.ok(Math.min(...extra.map((p) => p[0])) > plain.bbox.maxX, 'after the number');
  // Dot Size: the period's shape, sized from the stroke of "1" (same proportions, on the baseline, after the number).
  const one = buildLabel(font, '1', {}).parts.flat();
  const xsAt = []; for (const r of one) for (let i = 0; i < r.length; i++) { const [p, q] = [r[i], r[(i + 1) % r.length]]; if ((p[1] <= 0.5) !== (q[1] <= 0.5)) xsAt.push(p[0] + ((0.5 - p[1]) / (q[1] - p[1])) * (q[0] - p[0])); }
  xsAt.sort((p, q) => p - q);
  let stem = 0; for (let i = 0; i + 1 < xsAt.length; i += 2) stem = Math.max(stem, xsAt[i + 1] - xsAt[i]);
  for (const k of [1, 1.25, 2]) {
    const big = buildLabel(font, '6', { mark: 'dot', dotScale: k }).parts.at(-1).flat();
    assert.ok(Math.abs(w(big) - k * stem) < 1e-6, `${k}× stroke wide (${w(big)} vs ${k * stem})`);
    assert.ok(Math.abs(w(big) / h(big) - w(pp) / h(pp)) < 1e-6, 'keeps the period\'s shape');
    assert.ok(Math.abs(Math.min(...big.map((p) => p[1])) - Math.min(...pp.map((p) => p[1]))) < 1e-9, 'on the baseline');
    assert.ok(Math.min(...big.map((p) => p[0])) > plain.bbox.maxX, 'after the number');
  }
});

test('upright marker: number untouched when there\'s room; otherwise it slides over, and the mark stays inside the margin', () => {
  for (const layout of [{ mode: 'center', sizeMode: 'fit' }, { mode: 'box', sizeMode: 'fit' }, { mode: 'justify', sizeMode: 'fit' }, { mode: 'box', sizeMode: 'fit', fill: 0.6 }, { mode: 'center', sizeMode: 'fixed', size: 5 }]) {
    const tag = JSON.stringify(layout);
    const at = (orientationMark) => planLabels(settingsFor('d20', layout, { orientationMark }), font).items.find((it) => it.inst.text === '6');
    const center = (it) => [it.pos[0] + it.analysis.c[0] * it.scale, it.pos[1] + it.analysis.c[1] * it.scale];
    const none = at('none');
    for (const m of [at('dot'), at('underline')]) {
      assert.ok(m.scale <= none.scale + 1e-9, `${tag}: never larger`);
      // With room to spare the number is exactly the same: same size, same place.
      if (layout.sizeMode === 'fixed' || layout.fill < 1) {
        const [a, b] = [center(m), center(none)];
        assert.ok(Math.abs(m.scale - none.scale) < 1e-9 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6, `${tag} ${m.opts.mark}: untouched when there's room`);
      }
      const pts = [...m.label.hull, ...m.label.markHull].map(([x, y]) => [m.pos[0] + x * m.scale, m.pos[1] + y * m.scale]);
      const v = maxViolation(m.analysis.region, pts);
      assert.ok(v < 1e-5, `${tag} ${m.opts.mark}: inside the margin (pokes out ${v} mm)`);
      assert.ok(m.label.parts.length > none.label.parts.length, 'the mark is still cut');
    }
  }
});

test('opposite faces sum to n+1', () => {
  for (const type of ['d6', 'd8', 'd12', 'd20']) {
    const plan = planLabels(settingsFor(type), font);
    const n = plan.die.faces.length;
    plan.die.faces.forEach((f, i) => assert.equal(+plan.texts[i] + +plan.texts[f.opposite], n + 1));
  }
});

// ------------------------------------------------------------ mesh quality --
function meshReport(positions, indices) {
  const edges = new Map();
  let degenerate = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const tri = [indices[t], indices[t + 1], indices[t + 2]];
    const [a, b, c] = tri.map((i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    if (area < 1e-10) degenerate++;
    for (let k = 0; k < 3; k++) {
      const p = tri[k], q = tri[(k + 1) % 3];
      const key = `${p},${q}`;
      edges.set(key, (edges.get(key) || 0) + 1);
    }
  }
  let bad = 0;
  for (const [key, count] of edges) {
    const [p, q] = key.split(',');
    if (count !== 1 || edges.get(`${q},${p}`) !== 1) bad++;
  }
  return { degenerate, badEdges: bad };
}

for (const type of Object.keys(DICE)) {
  for (const style of ['engrave', 'emboss']) {
    test(`${type} ${style}: closed 2-manifold, consistent winding, no degenerate triangles`, () => {
      const r = buildDieMesh(wasm, settingsFor(type, {}, { style }), font);
      assert.equal(r.stats.status, 'NoError');
      assert.equal(r.stats.genus, 0);
      const q = meshReport(r.positions, r.indices);
      assert.equal(q.badEdges, 0, `${q.badEdges} non-manifold or mis-wound edges`);
      assert.equal(q.degenerate, 0, `${q.degenerate} zero-area triangles`);
      assert.ok(r.triLabel.some((x) => x === 1), 'label triangles tracked');
    });
  }
}

for (const [type, style, draftAngle] of [['d20', 'engrave', 15], ['d6', 'emboss', 20], ['d10', 'engrave', 30], ['d4', 'engrave', 10]]) {
  test(`${type} ${style} with ${draftAngle}° draft: single watertight body, clean edges`, () => {
    const r = buildDieMesh(wasm, settingsFor(type, {}, { style, draftAngle }), font);
    assert.equal(r.stats.status, 'NoError');
    assert.equal(r.stats.genus, 0, `genus ${r.stats.genus}`);
    const q = meshReport(r.positions, r.indices);
    assert.equal(q.badEdges, 0);
    assert.equal(q.degenerate, 0);
  });
}

test('steep sharp edges: engravings and borders on neighboring faces never meet inside an edge', () => {
  for (const type of ['d3', 'd4', 'd4crystal', 'd6', 'd8', 'd7']) {
    for (const extra of [{ depth: 1.0 }, { border: 'double' }, { depth: 0.8, balance: true, border: 'line' }]) {
      const r = buildDieMesh(wasm, settingsFor(type, {}, { edges: 'sharp', style: 'engrave', ...extra }), font);
      assert.equal(r.stats.genus, 0, `${type} ${JSON.stringify(extra)}: genus ${r.stats.genus} (engravings joined through an edge)`);
    }
  }
  // Only steep dice need extra room; a cube keeps the margin you set.
  const m = (type) => Math.max(...planLabels(settingsFor(type, {}, { edges: 'sharp' }), font).items.map((i) => i.lopts.margin));
  assert.ok(m('d4') > DEFAULT_SETTINGS.layout.margin + 0.1, `d4 margin ${m('d4')}`);
  assert.equal(m('d6'), DEFAULT_SETTINGS.layout.margin);
  assert.equal(m('d20'), DEFAULT_SETTINGS.layout.margin);
});

test('drawing: engraved on every numbered face, per-face turn/mirror/off, kept inside the face and clear of numbers', () => {
  const ring = (cx, cy, r, n, rev) => Array.from({ length: n }, (_, i) => { const a = (rev ? -1 : 1) * i / n * Math.PI * 2; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
  // A ring off-center (so turning it moves it) and a bar wider than any face (so clipping shows).
  const contours = [ring(0.5, 0.5, 0.3, 32), ring(0.5, 0.5, 0.18, 24, true), [[-3, -0.8], [3, -0.8], [3, -0.6], [-3, -0.6]]];
  const vol = (drawing, type = 'd6') => {
    const r = buildDieMesh(wasm, settingsFor(type, {}, { drawing }), font);
    assert.equal(r.stats.genus, 0, `${type} genus ${r.stats.genus}`);
    return r.stats.volume;
  };
  const plain = vol(null), all = vol({ contours }), oneOff = vol({ contours, faces: { 2: { off: true } } });
  const perFace = (plain - all) / 6;
  assert.ok(perFace > 1, `drawing removes material (${perFace})`);
  assert.ok(Math.abs((plain - oneOff) - 5 * perFace) < perFace * 0.3, 'turning one face off removes about one face less'); // shares differ a little: trimmed around different numbers
  // Turning or mirroring a face's copy changes that face (the drawing meets
  // the number differently) but keeps it on the face.
  const turned = vol({ contours, faces: { 0: { rot: 90 }, 1: { mirror: true } } });
  assert.ok(Math.abs(turned - all) > 0.01 && Math.abs(turned - all) < perFace, `turned ${turned} vs ${all}`);
  // Clearing around numbers cuts less than letting the drawing run through them.
  assert.ok(vol({ contours, clear: 0 }) < all);
  for (const type of ['d4', 'd20', 'd7']) vol({ contours, faces: { 1: { rot: 45, mirror: true } } }, type);
});

test('drawing depth: own depth cuts deeper/shallower, edges stay sound, limits grow with depth', () => {
  const bars = []; for (let y = -3; y < 3; y += 0.5) bars.push([[-4, y], [4, y], [4, y + 0.2], [-4, y + 0.2]]);
  const vol = (type, drawing) => {
    const r = buildDieMesh(wasm, settingsFor(type, {}, { drawing }), font);
    assert.equal(r.stats.genus, 0, `${type} genus ${r.stats.genus} (${JSON.stringify(drawing && drawing.depth)})`);
    return r.stats.volume;
  };
  const plain = vol('d6', null);
  const same = plain - vol('d6', { contours: bars, margin: 0 });
  const deep = plain - vol('d6', { contours: bars, margin: 0, depth: DEFAULT_SETTINGS.depth * 2 });
  const shallow = plain - vol('d6', { contours: bars, margin: 0, depth: DEFAULT_SETTINGS.depth / 2 });
  assert.ok(deep > same * 1.2 && shallow < same * 0.7, `same ${same} deep ${deep} shallow ${shallow}`);
  for (const type of ['d4', 'd8', 'd10', 'd20']) vol(type, { contours: bars, margin: 0, depth: 1.5 });
  const floor = (depth) => Math.max(...planLabels(settingsFor('d8', {}, { drawing: { contours: bars, depth } }), font).drawMinMargin);
  assert.ok(floor(1.5) > floor(0.3), 'deeper drawing stays further from sharp edges');
});

test('drawing: strokes only where drawn go on just those faces, even blank ones, alongside the repeated drawing', () => {
  const ring = (cx, cy, r, n, rev) => Array.from({ length: n }, (_, i) => { const a = (rev ? -1 : 1) * i / n * Math.PI * 2; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
  const blob = [ring(-0.62, -0.62, 0.14, 24)];
  const build = (drawing) => {
    const r = buildDieMesh(wasm, settingsFor('d6', {}, { drawing }), font);
    assert.equal(r.stats.genus, 0);
    return r.stats.volume;
  };
  const plain = build(null);
  const one = plain - build({ contours: [], free: { 0: blob } });
  const two = plain - build({ contours: [], free: { 0: blob, 3: blob } });
  assert.ok(one > 0.5 && Math.abs(two - 2 * one) < one * 0.2, `one ${one} two ${two}`);
  // A blank face (for the repeated drawing) still gets its own strokes.
  const blank = plain - build({ contours: [], free: { 0: blob }, faces: { 0: { off: true } } });
  assert.ok(Math.abs(blank - one) < 1e-6);
  // Together with a repeated drawing.
  const rep = plain - build({ contours: [ring(0.4, 0.4, 0.15, 24)] });
  const both = plain - build({ contours: [ring(0.4, 0.4, 0.15, 24)], free: { 0: blob } });
  assert.ok(Math.abs(both - rep - one) < one * 0.2, `both ${both} rep ${rep} one ${one}`);
  for (const type of ['d4', 'd20']) buildDieMesh(wasm, settingsFor(type, {}, { drawing: { free: { 1: blob, 2: blob } } }), font);
});

test('picture relief: darker cuts deeper, invert flips it, number on top or replaced, always solid', () => {
  const W = 40, H = 30;
  const picOf = (f) => { const g = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = f(x, y); return { name: 't', w: W, h: H, data: Buffer.from(g).toString('base64') }; };
  const pictures = { black: picOf(() => 0), white: picOf(() => 255), grad: picOf((x) => Math.round((255 * x) / (W - 1))), dots: picOf((x, y) => ((x >> 2) + (y >> 2)) % 2 ? 0 : 255) };
  const run = (type, relief, extra = {}) => {
    const s = settingsFor(type, {}, { pictures, faceOverrides: relief ? { 0: { relief } } : {}, ...extra });
    const r = buildDieMesh(wasm, s, font);
    assert.equal(r.stats.genus, 0, `${type} ${JSON.stringify(relief)} genus ${r.stats.genus}`);
    return { vol: r.stats.volume, plan: planLabels(s, font) };
  };
  const plain = run('d6', null).vol;
  const cut = (relief, type = 'd6') => plain - run(type, relief).vol;
  const black = cut({ id: 'black' }), grad = cut({ id: 'grad' }), white = cut({ id: 'white' });
  assert.ok(white < 0.01, `white cuts nothing (${white})`);
  assert.ok(black > grad * 1.6 && grad > 5, `black ${black} > gradient ${grad}`);
  assert.ok(Math.abs(cut({ id: 'white', invert: true }) - black) < black * 0.02, 'invert: white cuts like black');
  { const deep = cut({ id: 'black', depth: 1.6 }); assert.ok(deep > black * 1.15, `deeper setting cuts more (${deep} vs ${black})`); }
  // Replace: the face loses its number; on top: the number stays.
  assert.equal(run('d6', { id: 'dots', number: 'replace' }).plan.items.length, 5);
  assert.equal(run('d6', { id: 'dots' }).plan.items.length, 6);
  // A deep picture only pushes in the numbers next to it, not the face opposite.
  {
    const a = run('d6', null).plan, b = run('d6', { id: 'black', depth: 2 }).plan;
    const n0 = a.die.faces[0].normal;
    const opp = a.die.faces.findIndex((f) => f.normal[0] * n0[0] + f.normal[1] * n0[1] + f.normal[2] * n0[2] < -0.99);
    const sc = (p) => p.items.find((it) => it.fi === opp).scale;
    assert.ok(Math.abs(sc(a) - sc(b)) < 1e-9, `opposite face number unchanged (${sc(a)} vs ${sc(b)})`);
  }
  for (const type of ['d4', 'd8', 'd20']) {
    run(type, { id: 'dots', fit: 'contain', rot: 30, depth: 1.2 });
    run(type, { id: 'grad', number: 'replace' }, { style: 'emboss' });
  }
});

test('projected picture: one picture across chosen faces, seamless at edges, not mirrored, skips faces turned away', () => {
  const W = 40, H = 30;
  const picOf = (f) => { const g = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = f(x, y); return { name: 't', w: W, h: H, data: Buffer.from(g).toString('base64') }; };
  const pictures = { black: picOf(() => 0), grad: picOf((x) => Math.round((255 * x) / (W - 1))) };
  const die = buildDie('d6', { ...DEFAULT_SETTINGS, size: DICE.d6.defaultSize, rounding: 0, chamfer: 0 });
  // Three faces meeting at a corner.
  const dotv = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const corner = [1, 1, 1].map((x) => x / Math.sqrt(3));
  const trio = die.faces.map((f, i) => i).filter((i) => dotv(die.faces[i].normal, corner) > 0.5);
  assert.equal(trio.length, 3);
  const run = (extra) => {
    const s = settingsFor('d6', {}, { pictures, ...extra });
    const r = buildDieMesh(wasm, s, font);
    assert.equal(r.stats.genus, 0);
    return { vol: r.stats.volume, warnings: r.plan.warnings };
  };
  const plain = run({}).vol;
  const one = plain - run({ faceOverrides: { [trio[0]]: { relief: { id: 'black' } } } }).vol;
  const three = plain - run({ projection: { id: 'black', faces: trio } }).vol;
  assert.ok(three > one * 2.2 && three < one * 3.3, `three faces cut (${three} vs one ${one})`);
  // Seamless: a point on an edge two chosen faces share lands on the same picture spot from both.
  const F = projectionFrame(die.faces, { ...PROJECTION_DEFAULTS, faces: trio }, pictures.grad);
  const fa = die.faces[trio[0]], fb = die.faces[trio[1]];
  const to2 = (f, P) => { const d = [0, 1, 2].map((i) => P[i] - f.origin[i]); return [dotv(d, f.u), dotv(d, f.v)]; };
  const v3 = (f, [x, y]) => [0, 1, 2].map((i) => f.origin[i] + x * f.u[i] + y * f.v[i]);
  const shared = fa.flat.map((q) => v3(fa, q)).filter((A) => fb.flat.some((q) => { const B = v3(fb, q); return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]) < 1e-6; }));
  assert.equal(shared.length, 2, 'two shared corners');
  const P3 = [0, 1, 2].map((i) => (shared[0][i] + shared[1][i]) / 2);
  const pa = projectionPlacement(fa, F).toPic(to2(fa, P3)), pb = projectionPlacement(fb, F).toPic(to2(fb, P3));
  assert.ok(Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) < 1e-9, `edge point ${pa} vs ${pb}`);
  // Seen from the viewing side, the picture isn't mirrored on any chosen face.
  for (const fi of trio) {
    const pl = projectionPlacement(die.faces[fi], F);
    const o = pl.toPic([0, 0]), ex = pl.toPic([1, 0]), ey = pl.toPic([0, 1]);
    assert.ok((ex[0] - o[0]) * (ey[1] - o[1]) - (ex[1] - o[1]) * (ey[0] - o[0]) > 0, `face ${fi} mirrored`);
  }
  // Covers every chosen face (cover fit), and the view looks along the corner.
  assert.ok(dotv(F.dir, corner) > 0.999);
  // A face on the far side is skipped, with a warning.
  const far = die.faces.findIndex((f) => dotv(f.normal, corner) < -0.5);
  const w = run({ projection: { id: 'black', faces: [...trio, far] } });
  assert.ok(plain - w.vol < three * 1.02, 'far face not cut');
  assert.ok(w.warnings.some((x) => /turned away/.test(x)), 'warns about the far face');
  // A face's own picture wins over the projection.
  const own = plain - run({ projection: { id: 'black', faces: trio }, faceOverrides: { [trio[0]]: { relief: { id: 'grad' } } } }).vol;
  assert.ok(own < three * 0.95, `own picture replaces the projection on that face (${own} vs ${three})`);
  // Aim nudges and other shapes still build solid.
  run({ projection: { id: 'grad', faces: trio, turn: 20, tilt: -15, rot: 30, zoom: 1.3, number: 'replace' } });
  // Pinned to a face: looks straight along its normal, upright with its number, and ignores the aim sliders.
  const Fp = projectionFrame(die.faces, { ...PROJECTION_DEFAULTS, faces: trio, aimFace: trio[1], turn: 25, tilt: -10 }, pictures.grad);
  assert.ok(dotv(Fp.dir, die.faces[trio[1]].normal) > 0.999999, 'looks along the pinned face');
  assert.ok(dotv(Fp.right, die.faces[trio[1]].u) > 0.999999, 'upright with the face');
  const flat = projectionPlacement(die.faces[trio[1]], Fp);
  const o = flat.toPic([0, 0]), ex = flat.toPic([1, 0]), ey = flat.toPic([0, 1]);
  assert.ok(Math.abs(Math.hypot(ex[0] - o[0], ex[1] - o[1]) - Math.hypot(ey[0] - o[0], ey[1] - o[1])) < 1e-9, 'no stretch on the pinned face');
  // A pinned face that's no longer chosen falls back to the adjustable aim.
  const Fb = projectionFrame(die.faces, { ...PROJECTION_DEFAULTS, faces: trio, aimFace: far }, pictures.grad);
  assert.ok(dotv(Fb.dir, corner) > 0.999, 'unpinned when the face is not chosen');
  run({ projection: { id: 'grad', faces: trio, aimFace: trio[0] } });
  for (const type of ['d8', 'd20']) buildDieMesh(wasm, settingsFor(type, {}, { pictures, projection: { id: 'grad', faces: [0, 1, 2, 3] } }), font);
});

test('unfolded net: every face placed, no overlaps, shared edges line up, nothing mirrored', () => {
  for (const type of Object.keys(DICE)) {
    const die = buildDie(type, { ...DEFAULT_SETTINGS, size: DICE[type].defaultSize, rounding: 0, chamfer: 0 });
    const { T, edges, clash } = unfold(die.faces);
    assert.ok(T.every(Boolean), `${type}: all faces placed`);
    assert.equal(clash, 0, `${type}: overlaps`);
    assert.equal(edges.length, die.faces.length - 1, `${type}: spanning tree`);
    for (const M of T) assert.ok(M.a * M.d - M.b * M.c > 0.999, `${type}: rigid, not mirrored`);
    // Each fold edge is the same segment seen from both faces.
    const adj = faceAdjacency(die.faces);
    for (const [i, j, a, b] of edges) {
      const e = adj[i].find((x) => x.j === j);
      const Pj = die.faces[j].poly;
      const ap = (M, [x, y]) => [M.a * x + M.c * y + M.e, M.b * x + M.d * y + M.f];
      const q0 = ap(T[j], Pj[(e.ej + 1) % Pj.length]), q1 = ap(T[j], Pj[e.ej]);
      assert.ok(Math.hypot(q0[0] - a[0], q0[1] - a[1]) < 1e-6 && Math.hypot(q1[0] - b[0], q1[1] - b[1]) < 1e-6, `${type}: edge ${i}-${j}`);
    }
  }
});

test('draft keeps the surface outline (sharp corners) and narrows the floor', () => {
  const sq = new wasm.CrossSection([[[0, 0], [4, 0], [4, 4], [0, 4]]]);
  const ang = 20 * Math.PI / 180;
  const { solid } = draftedSolid(wasm, sq, { z0: -1, zs: 0, z1: 0.5, angle: ang, tol: 0.002 });
  const surf = solid.slice(0).area(), floor = solid.slice(-0.999).area();
  assert.ok(Math.abs(surf - 16) < 0.01, `surface ${surf}`);
  const w = 4 - 2 * Math.tan(ang) * 0.999;
  assert.ok(Math.abs(floor - w * w) < 0.02, `floor ${floor} vs ${w * w}`);
});

test('sharp edges (no rounding) and heavy stroke adjust still produce valid meshes', () => {
  for (const extra of [{ rounding: 0 }, { edges: 'sharp' }, { rounding: 3 }, { strokeAdjust: 0.25 }, { strokeAdjust: -0.15 }, { tracking: -0.25 }]) {
    const r = buildDieMesh(wasm, settingsFor('d12', {}, extra), font);
    assert.equal(r.stats.status, 'NoError', JSON.stringify(extra));
    assert.equal(meshReport(r.positions, r.indices).badEdges, 0, JSON.stringify(extra));
  }
});

// ---------------------------------------------------------------- tracing --
function ringImage(size, rOut, rIn) {
  // Anti-aliased annulus via 4x4 supersampling.
  const f = new Float32Array(size * size), c = size / 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let cov = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const d = Math.hypot(x + (sx + 0.5) / 4 - c, y + (sy + 0.5) / 4 - c);
      if (d <= rOut && d >= rIn) cov++;
    }
    f[y * size + x] = cov / 16;
  }
  return f;
}

test('tracer: anti-aliased ring → 2 smooth contours with sub-pixel accurate area', () => {
  const size = 200, R = 80, r = 40;
  const t = traceField(ringImage(size, R, r), size, size, { threshold: 0.5, smooth: 0, simplify: 0.05 });
  assert.equal(t.contours.length, 2);
  // Normalized to height 1 → scale back to pixels.
  const k = 2 * R;
  const areas = t.contours.map((c) => Math.abs(ringArea(c)) * k * k).sort((a, b) => b - a);
  assert.ok(Math.abs(areas[0] - Math.PI * R * R) / (Math.PI * R * R) < 0.005, `outer ${areas[0]}`);
  assert.ok(Math.abs(areas[1] - Math.PI * r * r) / (Math.PI * r * r) < 0.01, `inner ${areas[1]}`);
  assert.ok(Math.abs(t.aspect - 1) < 0.01);
});

test('tracer: specks below min area are dropped; empty image gives no contours', () => {
  const size = 64, f = new Float32Array(size * size);
  f[10 * size + 10] = 1; // single-pixel speck
  assert.equal(traceField(f, size, size, { minArea: 4, smooth: 0 }).contours.length, 0);
  assert.equal(traceField(new Float32Array(size * size), size, size).contours.length, 0);
});

test('image graphic on faces: fits margin, valid mesh, engrave + emboss + draft', () => {
  const size = 160;
  const g = traceField(ringImage(size, 70, 30), size, size, { smooth: 1 });
  for (const extra of [{}, { style: 'emboss' }, { draftAngle: 15 }]) {
    const s = settingsFor('d20', {}, { ...extra, graphics: { logo: { name: 'logo', ...g } }, faceOverrides: { 3: { graphic: 'logo' }, 7: { graphic: 'logo', mode: 'justify', direction: 'top', sizeMode: 'fixed', size: 3 } } });
    const plan = planLabels(s, font);
    const gi = plan.items.filter((it) => it.inst.graphic);
    assert.equal(gi.length, 2);
    for (const it of gi) {
      const v = maxViolation(insetPolygon(it.face.flat, it.Li.margin), labelOutlines(it, font, s).flat(2));
      assert.ok(v < 0.01, `graphic crosses margin by ${v}`);
    }
    const r = buildDieMesh(wasm, s, font);
    assert.equal(r.stats.status, 'NoError');
    assert.equal(r.stats.genus, 0);
    assert.equal(meshReport(r.positions, r.indices).badEdges, 0);
    assert.equal(meshReport(r.positions, r.indices).degenerate, 0);
  }
});

test('per-face partial override: only the overridden key differs', () => {
  const s = settingsFor('d6', { mode: 'center', sizeMode: 'fixed', size: 4, uniform: false }, { faceOverrides: { 2: { mode: 'justify', direction: 'top-left' } } });
  const plan = planLabels(s, font);
  const f2 = plan.items.find((it) => it.fi === 2), f1 = plan.items.find((it) => it.fi === 1);
  assert.equal(f2.Li.mode, 'justify');
  assert.equal(f2.Li.size, 4);
  assert.equal(f1.Li.mode, 'center');
});

test('glyph table: replaces text, scales size, face edit wins, applies to d4 corners', () => {
  const glyphs = { 20: { text: 'XX' }, 1: { scale: 0.5 }, 7: { mark: 'dot' }, 3: { text: 'III' } };
  const s = settingsFor('d20', { mode: 'box', sizeMode: 'fixed', size: 3, uniform: true }, { glyphs, faceOverrides: {} });
  const plan = planLabels(s, font);
  const by = (v) => plan.items.find((it) => it.inst.value === v);
  assert.equal(by('20').inst.text, 'XX');
  assert.equal(by('7').opts.mark, 'dot');
  assert.ok(Math.abs(by('1').scale - by('2').scale * 0.5) < 1e-9, 'scale 0.5 relative to uniform');
  const fi = plan.values.indexOf('3');
  const s2 = { ...s, faceOverrides: { [fi]: { text: 'three' } } };
  assert.equal(planLabels(s2, font).items.find((it) => it.fi === fi).inst.text, 'three');
  const d4 = planLabels(settingsFor('d4', {}, { d4Style: 'vertex', glyphs: { 3: { text: 'C' } } }), font);
  assert.equal(d4.items.filter((it) => it.inst.text === 'C').length, 3);
});

test('glyph table image: value rendered as graphic on every die that has it', () => {
  const size = 120;
  const g = traceField(ringImage(size, 50, 20), size, size, { smooth: 1 });
  for (const type of ['d6', 'd20']) {
    const s = settingsFor(type, {}, { graphics: { gem: { name: 'gem', ...g } }, glyphs: { 6: { graphic: 'gem' } } });
    const plan = planLabels(s, font);
    assert.equal(plan.items.filter((it) => it.inst.graphic).length, 1, type);
    const r = buildDieMesh(wasm, s, font);
    assert.equal(r.stats.genus, 0);
  }
});

test('d00 glyph keys are separate from plain numbers', () => {
  const s = settingsFor('d00', {}, { glyphs: { 20: { text: 'XX' }, 'd00:20': { text: 'P' } } });
  const plan = planLabels(s, font);
  assert.equal(plan.items.find((it) => it.inst.value === '20').inst.text, 'P');
});

test('setScale caps uniform height so a set can match', () => {
  const L = { mode: 'box', sizeMode: 'fixed', size: 12 };
  const a = planLabels(settingsFor('d6', L), font);
  const b = planLabels(settingsFor('d20', L), font);
  const cap = Math.min(a.uniformBase, b.uniformBase);
  const a2 = planLabels(settingsFor('d6', L, { setScale: cap }), font);
  assert.ok(a2.items.every((it) => Math.abs(it.scale - cap) < 1e-9));
  assert.ok(a.uniformBase > cap * 1.5, 'd6 alone would be much bigger');
});

{
  const { ttcFonts, postScriptName, facesFromFile } = await import('../src/localfonts.js');
  const ttcPath = '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc';
  let buf = null;
  try { const b = readFileSync(ttcPath); buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } catch { /* not installed */ }
  test('ttc extraction', () => {
    if (!buf) { console.log('     (skipped: no .ttc on this system)'); return; }
    const subs = ttcFonts(buf);
    assert.ok(subs.length >= 2);
    const names = subs.map((sb) => postScriptName(parse(sb)));
    assert.equal(new Set(names).size, subs.length, names.join(','));
    const faces = facesFromFile(buf);
    assert.equal(faces.length, subs.length);
    assert.ok(faces.every((x) => x.fullName && x.postScriptName), JSON.stringify(faces.map((x) => x.fullName)));
    const f = parse(subs[1]);
    const lbl = planLabels(settingsFor('d6'), f);
    assert.ok(lbl.items.length === 6);
  });
}

test('faces are named by their default number (d4 corners: the number on top when that face is down)', () => {
  const d20 = planLabels(settingsFor('d20'), font);
  assert.deepEqual(d20.faceNames, d20.values.map(String));
  assert.deepEqual([...d20.faceNames].sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => String(i + 1)));
  const d00 = planLabels(settingsFor('d00'), font);
  assert.ok(d00.faceNames.includes('00') && d00.faceNames.includes('90'));
  const d4 = planLabels(settingsFor('d4', {}, { d4Style: 'vertex' }), font);
  assert.deepEqual([...d4.faceNames].sort(), ['1', '2', '3', '4']);
  d4.die.faces.forEach((f, i) => {
    const corners = d4.items.filter((it) => it.fi === i).map((it) => it.inst.text);
    assert.ok(!corners.includes(d4.faceNames[i]), `face ${d4.faceNames[i]} shows ${corners}`);
  });
  // Warnings use the same names.
  const tight = planLabels(settingsFor('d20', { mode: 'center', margin: 4 }), font);
  assert.ok(tight.warnings.some((w) => /^Face (1?\d|20):/.test(w)), tight.warnings[0]);
});

test('D20 Spindown: consecutive numbers share an edge, 1 sits beside 20, 20 on top', () => {
  const plan = planLabels(settingsFor('d20spin'), font);
  const { faces } = plan.die;
  const at = (v) => plan.values.indexOf(String(v));
  const touch = (i, j) => faces[i].vertIdx.filter((x) => faces[j].vertIdx.includes(x)).length >= 2;
  for (let v = 1; v < 20; v++) assert.ok(touch(at(v), at(v + 1)), `${v} and ${v + 1} not adjacent`);
  assert.ok(touch(at(1), at(20)), '1 not beside 20');
  const top = [...faces.keys()].reduce((a, b) => (faces[b].normal[2] > faces[a].normal[2] ? b : a));
  assert.equal(plan.values[top], '20');
  assert.deepEqual([...plan.values].sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => String(i + 1)));
});

test('D100: 100 faces tangent to one sphere, every label placed, ambiguous pairs marked', () => {
  const s = settingsFor('d100');
  const plan = planLabels(s, font);
  assert.equal(plan.die.faces.length, 100);
  for (const f of plan.die.faces) for (const p of f.verts3) {
    const d = f.normal[0] * p[0] + f.normal[1] * p[1] + f.normal[2] * p[2];
    assert.ok(Math.abs(d - plan.die.inradius) < 1e-6);
  }
  assert.equal(plan.items.length, 100);
  assert.ok(plan.items.every((it) => it.pos && it.scale > 1), `smallest ${Math.min(...plan.items.map((it) => it.scale))}`);
  const mark = (t) => plan.items.find((it) => it.inst.text === t).opts.mark;
  // Each reads as another label on the die when upside down.
  for (const t of ['6', '9', '16', '91', '18', '81', '66', '99', '86', '98']) assert.notEqual(mark(t), 'none', t);
  // "01" isn't a label, so 10 needs no mark.
  assert.equal(mark('10'), 'none');
});

test('D100 mesh is watertight', () => {
  const r = buildDieMesh(wasm, settingsFor('d100'), font);
  assert.equal(r.stats.status, 'NoError');
  assert.equal(r.stats.genus, 0);
  assert.equal(meshReport(r.positions, r.indices).badEdges, 0);
});

test('D4 read-the-bottom: each edge shows the number of the face across it', () => {
  const s = settingsFor('d4', {}, { d4Style: 'edge' });
  const plan = planLabels(s, font);
  assert.equal(plan.items.length, 12);
  const { faces } = plan.die;
  for (const it of plan.items) {
    const f = it.face;
    // Which edge is this label nearest to?
    const pts = labelOutlines(it, font, s).flat(2);
    const c = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
    const dist = (p, q) => { const d = [q[0] - p[0], q[1] - p[1]]; const t = Math.max(0, Math.min(1, ((c[0] - p[0]) * d[0] + (c[1] - p[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2))); return Math.hypot(c[0] - p[0] - d[0] * t, c[1] - p[1] - d[1] * t); };
    let best = 0;
    for (let k = 1; k < 3; k++) if (dist(f.flat[k], f.flat[(k + 1) % 3]) < dist(f.flat[best], f.flat[(best + 1) % 3])) best = k;
    const a = f.vertIdx[best], b = f.vertIdx[(best + 1) % 3];
    const across = faces.findIndex((g) => g !== f && g.vertIdx.includes(a) && g.vertIdx.includes(b));
    assert.equal(it.inst.text, plan.values[across], `face ${plan.faceNames[it.fi]}`);
  }
  // Resting on any face, the three visible faces all show its number.
  for (let down = 0; down < 4; down++) {
    const shown = plan.items.filter((it) => it.fi !== down && it.inst.text === plan.values[down]);
    assert.equal(shown.length, 3);
  }
});

test('D4 Crystal: four numbered long faces (opposites sum to 5), rounded mesh watertight', () => {
  for (const rounding of [0, 0.8, 1.5]) {
    const s = settingsFor('d4crystal', {}, { rounding, crystalLength: 2.6 });
    const plan = planLabels(s, font);
    assert.equal(plan.die.faces.length, 12);
    const numbered = plan.die.faces.map((_, i) => i).filter((i) => plan.values[i] != null);
    assert.equal(numbered.length, 4);
    for (const i of numbered) assert.equal(+plan.values[i] + +plan.values[plan.die.faces[i].opposite], 5);
    assert.equal(plan.items.length, 4);
    for (const it of plan.items) {
      const v = maxViolation(insetPolygon(it.face.flat, it.Li.margin), labelOutlines(it, font, s).flat(2));
      assert.ok(v < 0.01, `crosses margin by ${v}`);
    }
    const r = buildDieMesh(wasm, s, font);
    assert.equal(r.stats.status, 'NoError');
    assert.equal(r.stats.genus, 0);
    assert.equal(meshReport(r.positions, r.indices).badEdges, 0);
  }
});

test('D4 Crystal tip height: pointed ends are the requested height; numbered faces shorten', () => {
  const size = 14;
  let prevFace = Infinity;
  for (const tip of [0.2, 0.5, 1.0]) {
    const s = settingsFor('d4crystal', {}, { size, crystalLength: 2.6, crystalTip: tip, rounding: 0 });
    const plan = planLabels(s, font);
    const zs = plan.die.verts.map((v) => v[2]);
    const top = Math.max(...zs);
    const baseTop = Math.max(...zs.filter((z) => z < top - 1e-6));
    assert.ok(Math.abs(top - baseTop - tip * size) < 1e-6, `tip ${tip}: ${top - baseTop} vs ${tip * size}`);
    assert.ok(Math.abs(2 * top - 2.6 * size) < 1e-6, 'overall length unchanged');
    const side = plan.die.faces.find((f) => Math.abs(f.normal[2]) < 1e-6);
    const len = Math.max(...side.poly.map((q) => q[1])) - Math.min(...side.poly.map((q) => q[1]));
    assert.ok(len < prevFace, 'numbered face shortens as tips grow');
    prevFace = len;
    assert.equal(plan.items.length, 4);
    const r = buildDieMesh(wasm, { ...s, rounding: 0.8 }, font);
    assert.equal(r.stats.genus, 0);
  }
  // Tips can't eat the whole numbered face.
  const extreme = planLabels(settingsFor('d4crystal', {}, { crystalLength: 1.6, crystalTip: 1.5 }), font);
  assert.ok(extreme.die.faces.filter((f) => Math.abs(f.normal[2]) < 1e-6).length === 4);
});

test('general rounding matches the inscribed-sphere method on regular dice', () => {
  for (const t of ['d6', 'd12']) {
    const a = buildDie(t, { size: 18, rounding: 1 });
    // Treat the same die as "general": rebuild through the plane-shrinking path.
    const def = { ...a.def, general: true, planes: () => a.faces.map((f) => ({ n: f.normal, d: (2 * f.normal.reduce((s2, x, k) => s2 + x * f.origin[k], 0)) / 18 })) };
    DICE.__tmp = def;
    const b = buildDie('__tmp', { size: 18, rounding: 1 });
    delete DICE.__tmp;
    const area = (p) => p.reduce((s2, q, i) => s2 + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1], 0) / 2;
    const fa = a.faces.map((f) => area(f.flat)).sort(), fb = b.faces.map((f) => area(f.flat)).sort();
    fa.forEach((x, i) => assert.ok(Math.abs(x - fb[i]) < 1e-6, `${t}: flat ${x} vs ${fb[i]}`));
  }
});

test('blank core: numbered die stays solid; core is a separate solid depth + offset below the faces', () => {
  for (const [type, extra] of [['d20', {}], ['d6', { rounding: 2 }], ['d4crystal', {}], ['d6', { style: 'emboss' }]]) {
    const base = settingsFor(type, {}, extra);
    const solid = buildDieMesh(wasm, base, font);
    const s = { ...base, core: { enabled: true, offset: 0.7 } };
    const r = buildDieMesh(wasm, s, font);
    // Numbered die unchanged by the core option.
    assert.equal(r.stats.genus, 0);
    assert.ok(Math.abs(r.stats.volume - solid.stats.volume) < 1e-6 * solid.stats.volume, `${type}: die changed`);
    assert.equal(r.core.status, 'NoError');
    assert.equal(meshReport(r.core.positions, r.core.indices).badEdges, 0);
    const t = (s.style === 'emboss' ? 0 : s.depth) + 0.7;
    assert.ok(Math.abs(r.core.t - t) < 1e-9);
    const plan = planLabels(s, font);
    for (const f of plan.die.faces) {
      const d = f.normal.reduce((a2, x, k) => a2 + x * f.origin[k], 0);
      let reach = -Infinity;
      for (let i = 0; i < r.core.positions.length; i += 3) reach = Math.max(reach, f.normal[0] * r.core.positions[i] + f.normal[1] * r.core.positions[i + 1] + f.normal[2] * r.core.positions[i + 2]);
      assert.ok(Math.abs(d - reach - t) < 1e-3, `${type}: core ${d - reach} below face, want ${t}`);
    }
  }
});

test('blank core: too deep a core is skipped with a warning', () => {
  const deep = buildDieMesh(wasm, settingsFor('d6', {}, { core: { enabled: true, offset: 20 } }), font);
  assert.equal(deep.core, null);
  assert.ok(deep.plan.warnings.some((w) => /Core skipped/.test(w)));
});

test('nudge: label moves by the offset when there is room, and is clamped to the margin otherwise', () => {
  const base = settingsFor('d6', { mode: 'center', sizeMode: 'fixed', size: 4, uniform: false });
  const plain = planLabels(base, font);
  const fi = plain.items[0].fi;
  const small = planLabels({ ...base, faceOverrides: { [fi]: { nudge: { 0: [1.5, -1] } } } }, font);
  const a = plain.items.find((x) => x.fi === fi).pos, b = small.items.find((x) => x.fi === fi).pos;
  assert.ok(Math.abs(b[0] - a[0] - 1.5) < 1e-9 && Math.abs(b[1] - a[1] + 1) < 1e-9, `moved ${b[0] - a[0]}, ${b[1] - a[1]}`);
  const far = { ...base, faceOverrides: { [fi]: { nudge: { 0: [50, 50] } } } };
  const big = planLabels(far, font);
  const it = big.items.find((x) => x.fi === fi);
  const v = maxViolation(insetPolygon(it.face.flat, it.Li.margin), labelOutlines(it, font, far).flat(2));
  assert.ok(v < 1e-3, `crosses margin by ${v}`);
  // Pushed into the top-right corner of the allowed area.
  const pts = labelOutlines(it, font, far).flat(2);
  const region = insetPolygon(it.face.flat, it.Li.margin);
  assert.ok(Math.abs(Math.max(...pts.map((q) => q[0])) - Math.max(...region.map((q) => q[0]))) < 0.02);
  assert.ok(Math.abs(Math.max(...pts.map((q) => q[1])) - Math.max(...region.map((q) => q[1]))) < 0.02);
  // Other faces untouched; per-label on multi-number D4 faces.
  assert.deepEqual(big.items.find((x) => x.fi !== fi).pos, plain.items.find((x) => x.fi !== fi).pos);
  const d4 = settingsFor('d4', { sizeMode: 'fixed', size: 3 }, { d4Style: 'vertex' });
  const d4a = planLabels(d4, font);
  // Corner numbers sit pushed into their corners; nudge one toward the middle.
  const dir = d4a.items.filter((x) => x.fi === 0)[1].inst.direction;
  const step = [-dir[0] * 0.3, -dir[1] * 0.3];
  const d4b = planLabels({ ...d4, faceOverrides: { 0: { nudge: { 1: step } } } }, font);
  const moved = d4b.items.filter((x) => x.fi === 0).map((x, i) => {
    const q = d4a.items.filter((y) => y.fi === 0)[i].pos;
    return Math.hypot(x.pos[0] - q[0], x.pos[1] - q[1]);
  });
  assert.deepEqual(moved.map((m) => +m.toFixed(6)), [0, 0.3, 0]);
});

test('font files: plain font gives one named face; WOFF2 gets a clear error', () => {
  const { facesFromFile: ff } = localFonts;
  const faces = ff(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.equal(faces.length, 1);
  assert.match(faces[0].fullName, /Roboto Condensed/);
  const w2 = new Uint8Array(64); w2.set([0x77, 0x4f, 0x46, 0x32]);
  assert.throws(() => ff(w2.buffer), /WOFF2/);
});

test('roll odds: fair die is even; a heavy face makes its opposite number likelier', () => {
  const die = buildDie('d6', { size: 16 });
  const names = die.faces.map((_, i) => String(i + 1));
  const fair = rollOdds(die, { type: 'd6' }, names, [0, 0, 0], [0, 0, 0]);
  for (const o of fair) assert.ok(Math.abs(o.fair - 1 / 6) < 1e-9 && Math.abs(o.p - o.fair) < 1e-12);
  const heavy = 0, opp = die.faces[0].opposite;
  const odds = rollOdds(die, { type: 'd6' }, names, [0, 0, 0], die.faces[heavy].normal.map((x) => x * 0.05));
  const by = Object.fromEntries(odds.map((o) => [o.name, o.p]));
  assert.ok(by[names[opp]] > 1 / 6 && by[names[heavy]] < 1 / 6);
  assert.ok(Math.abs(odds.reduce((s, o) => s + o.p, 0) - 1) < 1e-12);
  // D4 reads the face that's down: the heavy face's own number.
  const d4 = buildDie('d4', { size: 20 });
  const n4 = ['1', '2', '3', '4'];
  const o4 = rollOdds(d4, { type: 'd4' }, n4, [0, 0, 0], d4.faces[0].normal.map((x) => x * 0.05));
  assert.equal(o4.reduce((a, b) => (b.p > a.p ? b : a)).name, '1');
});

test('fin supports: one watertight master on the plate, fins never cut into the die', () => {
  for (const [type, stand, edges] of [['d20', 'corner', 'sharp'], ['d6', 'edge', 'rounded'], ['d10', 'corner', 'rounded'], ['d4', 'corner', 'sharp'], ['d12', 'edge', 'sharp']]) {
    const st = settingsFor(type, {}, { edges, supports: { ...DEFAULT_SETTINGS.supports, enabled: true, stand } });
    const plain = buildDieMesh(wasm, settingsFor(type, {}, { edges }), font);
    const r = buildDieMesh(wasm, st, font);
    assert.equal(r.stats.supports.status, 'NoError', `${type} master`);
    const M = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: r.master.positions, triVerts: r.master.indices }));
    const S = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: r.supports.positions, triVerts: r.supports.indices }));
    const parts = M.decompose();
    assert.equal(parts.length, 1, `${type}: die, fins and raft are one piece`);
    let zmin = Infinity;
    for (let i = 2; i < r.master.positions.length; i += 3) zmin = Math.min(zmin, r.master.positions[i]);
    assert.ok(Math.abs(zmin) < 1e-6, `${type}: rests on the plate`);
    // Only the tooth tips overlap the die (each sinks 0.15 mm, 0.3 mm wide).
    const overlap = plain.stats.volume + S.volume() - M.volume();
    assert.ok(overlap >= -1e-3 && overlap < 0.03 * r.stats.supports.teeth + 0.05, `${type}: overlap ${overlap.toFixed(3)} mm³`);
    // The preview supports sit outside the die, apart from those tips.
    const D = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: r.positions, triVerts: r.indices }));
    const both = D.intersect(S);
    assert.ok(both.volume() < 0.03 * r.stats.supports.teeth + 0.05, `${type}: preview overlap`);
    assert.ok(r.stats.supports.teeth > 0 && r.stats.supports.fins > 0);
    for (const x of [...parts, M, S, D, both]) x.delete();
  }
});

test('fin supports: stepping through corners and edges turns the die', () => {
  const die = planLabels(settingsFor('d20'), font).die;
  const { verts, edges } = dieTopology(die);
  assert.equal(verts.length, 12); assert.equal(edges.length, 30);
  const a = standPose(die, 'corner', 0), b = standPose(die, 'corner', 1), w = standPose(die, 'corner', 12);
  assert.equal(a.count, 12);
  assert.ok(Math.hypot(...a.down.map((x, i) => x - b.down[i])) > 0.1, 'next corner differs');
  assert.ok(Math.hypot(...a.down.map((x, i) => x - w.down[i])) < 1e-9, 'wraps around');
  assert.equal(standPose(die, 'edge', -1).index, 29);
  // The chosen corner ends up pointing straight down.
  const R = a.R, d = a.down;
  const z = R[2][0] * d[0] + R[2][1] * d[1] + R[2][2] * d[2];
  assert.ok(Math.abs(z + 1) < 1e-9);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
