import Module from 'manifold-3d';
import { parse } from 'opentype.js/dist/opentype.mjs';
import { readFileSync } from 'node:fs';
import { buildDieMesh, DEFAULT_SETTINGS } from '../src/core/build.js';
import { DICE } from '../src/core/dice.js';

const wasm = await Module(); wasm.setup();
const buf = readFileSync(new URL('../node_modules/@fontsource/roboto-condensed/files/roboto-condensed-latin-700-normal.woff', import.meta.url));
const font = parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const modes = process.argv[2] ? [process.argv[2]] : ['center', 'box', 'justify'];
let fail = 0;
for (const type of Object.keys(DICE)) for (const mode of modes) for (const sizeMode of ['fixed','fit']) {
  const s = { ...DEFAULT_SETTINGS, type, size: DICE[type].defaultSize, layout: { ...DEFAULT_SETTINGS.layout, mode, sizeMode, snapCorner: mode==='justify', direction: 'bottom' } };
  const t0 = performance.now();
  const r = buildDieMesh(wasm, s, font);
  const ms = (performance.now() - t0).toFixed(0);
  const ok = r.stats.status === 'NoError' && r.stats.genus === 0;
  if (!ok) fail++;
  const sc = r.plan.items.map(i=>i.scale);
  console.log(`${type.padEnd(4)} ${mode.padEnd(8)} ${sizeMode.padEnd(5)} ${ok?'OK ':'BAD'} tris=${r.stats.triangles} genus=${r.stats.genus} vol=${r.stats.volume.toFixed(0)} h=${Math.min(...sc).toFixed(2)}-${Math.max(...sc).toFixed(2)}mm ${ms}ms ${r.plan.warnings.join(' | ')}`);
}
process.exit(fail ? 1 : 0);
