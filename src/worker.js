// Geometry worker: runs manifold-3d off the main thread.
//
// A request carries one job per die. Results are cached by the die's full
// settings, so editing one die (or toggling between single and set view)
// only rebuilds what changed. Dice are posted back one at a time so the
// viewer fills in progressively, and a newer request abandons an older one
// between dice.
import Module from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { parse } from 'opentype.js/dist/opentype.mjs';
import { labelOutlines, drawingFloor, buildDieMesh, planLabels } from './core/build.js';
import { v3 } from './core/dice.js';

let wasmPromise = null;
const fonts = new Map();
const cache = new Map(); // key -> result (kept small, LRU-ish)
const CACHE_MAX = 24;
// Newest request per lane: 'main' (the design) and 'compare' (an earlier
// version, on the Balance page) don't cancel each other.
const latest = {};

function getWasm() {
  if (!wasmPromise) {
    wasmPromise = Module({ locateFile: () => wasmUrl }).then((w) => { w.setup(); return w; });
  }
  return wasmPromise;
}

/** 3D line segments showing margin regions and label hulls for the preview. */
function overlays(plan) {
  const lift = 0.02;
  const toWorld = (f, [x, y]) => v3.add(v3.add(f.origin, v3.mul(f.u, x)), v3.add(v3.mul(f.v, y), v3.mul(f.normal, lift)));
  const loop = (f, poly, out) => {
    for (let i = 0; i < poly.length; i++) {
      out.push(...toWorld(f, poly[i]), ...toWorld(f, poly[(i + 1) % poly.length]));
    }
  };
  const regions = [];
  const boxes = [];
  const seen = new Set();
  for (const it of plan.items) {
    const key = `${it.fi}:${it.inst.cornerIdx}`;
    if (!seen.has(key) && it.analysis.region?.length >= 3) {
      seen.add(key);
      loop(it.face, it.analysis.region, regions);
    }
    if (it.pos && it.scale > 0) {
      const b = it.label.hull.map(([x, y]) => [it.pos[0] + x * it.scale, it.pos[1] + y * it.scale]);
      loop(it.face, b, boxes);
    }
  }
  return { regions: new Float32Array(regions), boxes: new Float32Array(boxes) };
}

function build(wasm, settings, font) {
  const t0 = performance.now();
  const r = buildDieMesh(wasm, settings, font);
  const ms = performance.now() - t0;
  const { plan } = r;
  return {
    positions: r.positions, indices: r.indices, triLabel: r.triLabel, core: r.core, supports: r.supports, master: r.master,
    stats: { ...r.stats, ms },
    warnings: plan.warnings,
    faces: plan.die.faces.map((f) => ({ normal: f.normal, origin: f.origin, u: f.u, v: f.v, flat: f.flat, poly: f.poly })),
    // Per-label outline in face coordinates, for picking / dragging in the viewer.
    labels: plan.items.map((it) => ({
      face: it.fi, k: it.inst.k, text: it.inst.text, scale: it.scale,
      // Effective offset from the automatic position (after margin clamping).
      offset: it.pos && it.autoPos ? [it.pos[0] - it.autoPos[0], it.pos[1] - it.autoPos[1]] : [0, 0],
      hull: it.pos ? it.label.hull.map(([x, y]) => [it.pos[0] + x * it.scale, it.pos[1] + y * it.scale]) : [],
    })),
    // Margin regions (face coordinates), for the Unfolded view's overlay.
    regions: (() => { const seen = new Set(); return plan.items.filter((it) => it.analysis.region?.length >= 3 && !seen.has(`${it.fi}:${it.inst.cornerIdx}`) && seen.add(`${it.fi}:${it.inst.cornerIdx}`)).map((it) => ({ face: it.fi, poly: it.analysis.region })); })(),
    // Number outlines in face coordinates (0.01 mm), for guides on the Draw page.
    glyphs: plan.items.map((it) => ({ face: it.fi, rings: labelOutlines(it, font, settings).flat().map((r) => r.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])) })),
    drawFloor: plan.die.faces.map((_, fi) => Math.round(drawingFloor(plan, settings, fi) * 1000) / 1000),
    reliefFloor: plan.die.faces.map((_, fi) => { const reach = plan.borderReachAt?.[fi] || 0; return Math.round(Math.max(plan.reliefMinMargin?.[fi] || 0, reach > 0 ? reach + Math.max(0, settings.borderClearance ?? 0.3) : 0) * 1000) / 1000; }),
    texts: plan.texts, values: plan.values, contents: plan.contents, faceNames: plan.faceNames,
    roundingMax: plan.die.roundingMax, rounding: plan.die.rounding,
    overlays: overlays(plan),
  };
}

const yieldToQueue = () => new Promise((r) => setTimeout(r, 0));

// How long each die's last full build took, to spot slow picture builds.
const lastMs = new Map();
const hasPictures = (st) => !!(st.projection?.id || Object.values(st.faceOverrides || {}).some((o) => o?.relief?.id));
const COARSE_AFTER_MS = 1500;

self.onmessage = async (e) => {
  // jobs: every die in the set (used for matching sizes); build: ids to
  // actually build (defaults to all).
  // Each job names its font (dice can override the set's font); buffers
  // arrive once per font.
  const { id, lane = 'main', jobs, build: buildIds, fontBuffers: incoming = {}, matchSet } = e.data;
  latest[lane] = Math.max(latest[lane] || 0, id);
  const stale = () => id < latest[lane];
  try {
    const wasm = await getWasm();
    for (const [k, buf] of Object.entries(incoming)) if (!fonts.has(k)) fonts.set(k, parse(buf));
    const fontOf = (job) => {
      const f = fonts.get(job.fontKey);
      if (!f) throw new Error('Font not loaded');
      return f;
    };

    // Matching character height across a set: plan every die first (cheap,
    // no CSG) and cap all of them at the smallest uniform height.
    let setScale = 0;
    if (matchSet && jobs.length > 1) {
      const bases = jobs.map((j) => planLabels({ ...j.settings, setScale: 0 }, fontOf(j)).uniformBase).filter((b) => b > 0);
      if (bases.length) setScale = Math.min(...bases);
    }
    const toBuild = buildIds ? buildIds.map((d) => jobs.find((j) => j.dieId === d)).filter(Boolean) : jobs;
    for (const job of toBuild) {
      await yieldToQueue();
      if (stale()) return; // superseded
      const settings = { ...job.settings, setScale };
      const key = `${job.fontKey}|${JSON.stringify(settings)}`;
      const post = (res, cached, extra = {}) => {
        // Post copies: cached buffers must stay usable for the next request.
        const out = {
          ...res,
          positions: res.positions.slice(), indices: res.indices.slice(), triLabel: res.triLabel.slice(),
          core: res.core ? { ...res.core, positions: res.core.positions.slice(), indices: res.core.indices.slice() } : null,
          supports: res.supports ? { positions: res.supports.positions.slice(), indices: res.supports.indices.slice() } : null,
          master: res.master ? { ...res.master, positions: res.master.positions.slice(), indices: res.master.indices.slice() } : null,
          overlays: { regions: res.overlays.regions.slice(), boxes: res.overlays.boxes.slice() },
          stats: { ...res.stats, cached },
        };
        self.postMessage({ id, lane, ok: true, kind: 'die', dieId: job.dieId, setScale, ...extra, ...out },
          [out.positions.buffer, out.indices.buffer, out.triLabel.buffer, out.overlays.regions.buffer, out.overlays.boxes.buffer,
            ...(out.core ? [out.core.positions.buffer, out.core.indices.buffer] : []),
            ...(out.supports ? [out.supports.positions.buffer, out.supports.indices.buffer, out.master.positions.buffer, out.master.indices.buffer] : [])]);
      };
      let res = cache.get(key);
      const cached = !!res;
      if (!res) {
        // Pictures with fine detail can take a while: show a coarse version first.
        const prev = lastMs.get(job.dieId) || 0;
        if (hasPictures(settings) && prev > COARSE_AFTER_MS) {
          const res0 = settings.reliefRes || 0.2;
          const coarse = { ...settings, reliefRes: Math.min(0.6, res0 * 3) };
          const ckey = `${job.fontKey}|${JSON.stringify(coarse)}`;
          let cres = cache.get(ckey);
          if (!cres) { cres = build(wasm, coarse, fontOf(job)); cache.set(ckey, cres); if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value); }
          post(cres, false, { coarse: true, expectMs: prev });
          await yieldToQueue();
          if (stale()) return; // superseded while the coarse one was built
        }
        res = build(wasm, settings, fontOf(job));
        lastMs.set(job.dieId, res.stats.ms);
        cache.set(key, res);
        if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      } else {
        cache.delete(key); cache.set(key, res); // refresh LRU position
      }
      post(res, cached);
    }
    self.postMessage({ id, lane, ok: true, kind: 'done', setScale });
  } catch (err) {
    self.postMessage({ id, lane, ok: false, error: String(err?.message || err) });
  }
};
