// Geometry worker: runs manifold-3d off the main thread.
import Module from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { parse } from 'opentype.js';
import { buildDieMesh } from './core/build.js';
import { v3 } from './core/dice.js';

let wasmPromise = null;
const fonts = new Map();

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

self.onmessage = async (e) => {
  const { id, settings, fontKey, fontBuffer } = e.data;
  try {
    const wasm = await getWasm();
    if (fontBuffer && !fonts.has(fontKey)) fonts.set(fontKey, parse(fontBuffer));
    const font = fonts.get(fontKey);
    if (!font) throw new Error('Font not loaded');
    const t0 = performance.now();
    const r = buildDieMesh(wasm, settings, font);
    const ms = performance.now() - t0;
    const ov = overlays(r.plan);
    const faces = r.plan.die.faces.map((f) => ({ normal: f.normal, origin: f.origin }));
    const labels = r.plan.items.map((it) => ({ face: it.fi, text: it.inst.text, scale: it.scale }));
    self.postMessage({
      id, ok: true,
      positions: r.positions, indices: r.indices, triLabel: r.triLabel,
      stats: { ...r.stats, ms },
      warnings: r.plan.warnings,
      faces, labels, texts: r.plan.texts, contents: r.plan.contents,
      roundingMax: r.plan.die.roundingMax, rounding: r.plan.die.rounding,
      overlays: ov,
    }, [r.positions.buffer, r.indices.buffer, r.triLabel.buffer, ov.regions.buffer, ov.boxes.buffer]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
