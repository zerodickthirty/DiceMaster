// Engraving styles: V-groove, outline, borders, chamfered edges. Every
// combination must build a watertight, genus-0 solid.
import Module from 'manifold-3d';
import { parse } from 'opentype.js/dist/opentype.mjs';
import { readFileSync } from 'node:fs';
import { buildDieMesh, DEFAULT_SETTINGS } from '../src/core/build.js';
import { DICE } from '../src/core/dice.js';

const wasm = await Module(); wasm.setup();
const buf = readFileSync(new URL('../node_modules/@fontsource/roboto-condensed/files/roboto-condensed-latin-700-normal.woff', import.meta.url));
const font = parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const cases = [
  { engraveStyle: 'vgroove' },
  { engraveStyle: 'vgroove', style: 'emboss' },
  { engraveStyle: 'outline' },
  { engraveStyle: 'outline', style: 'emboss', draftAngle: 10 },
  { border: 'line' },
  { border: 'double', style: 'emboss' },
  { edges: 'chamfer', chamfer: 0.8 },
  { edges: 'chamfer', chamfer: 0.8, border: 'line', engraveStyle: 'vgroove', core: { enabled: true, offset: 0.5 } },
];
const types = process.argv[2] ? [process.argv[2]] : Object.keys(DICE);
let fail = 0;
for (const type of types) for (const c of cases) {
  const s = { ...DEFAULT_SETTINGS, type, size: DICE[type].defaultSize, ...c };
  const t0 = performance.now();
  const r = buildDieMesh(wasm, s, font);
  const ok = r.stats.status === 'NoError' && r.stats.genus === 0 && (!c.core || r.core?.status === 'NoError');
  if (!ok) fail++;
  console.log(`${type.padEnd(9)} ${JSON.stringify(c).padEnd(70)} ${ok ? 'OK ' : 'BAD'} tris=${r.stats.triangles} genus=${r.stats.genus} vol=${r.stats.volume.toFixed(0)} ${(performance.now() - t0).toFixed(0)}ms ${r.plan.warnings.join(' | ')}`);
}
process.exit(fail ? 1 : 0);
