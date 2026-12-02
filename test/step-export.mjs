// Writes STEP files for every die type / style to a folder (argv[2]) plus a
// manifest of expected volumes, for validation by test/validate_step.py.
import Module from 'manifold-3d';
import { parse } from 'opentype.js/dist/opentype.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { buildDieMesh, DEFAULT_SETTINGS } from '../src/core/build.js';
import { DICE } from '../src/core/dice.js';
import { toSTEPText } from '../src/step.js';
import { plateLayout } from '../src/export.js';

const out = process.argv[2];
mkdirSync(out, { recursive: true });
const buf = readFileSync(new URL('../node_modules/@fontsource/roboto-condensed/files/roboto-condensed-latin-700-normal.woff', import.meta.url));
const font = parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const wasm = await Module(); wasm.setup();

const manifest = [];
const meshes = [];
const cases = [];
for (const type of Object.keys(DICE)) cases.push([type, {}]);
cases.push(['d20', { style: 'emboss' }], ['d6', { draftAngle: 20 }], ['d12', { edges: 'sharp' }], ['d10', { style: 'emboss', draftAngle: 15 }]);
for (const [type, extra] of cases) {
  const s = { ...structuredClone(DEFAULT_SETTINGS), type, size: DICE[type].defaultSize, ...extra };
  const r = buildDieMesh(wasm, s, font);
  const name = `${type}${extra.style ? `-${extra.style}` : ''}${extra.draftAngle ? `-draft${extra.draftAngle}` : ''}${extra.edges ? `-${extra.edges}` : ''}`;
  const t0 = performance.now();
  const { text, faceCount } = toSTEPText([{ name, positions: r.positions, indices: r.indices }], { name });
  const ms = performance.now() - t0;
  writeFileSync(`${out}/${name}.step`, text);
  manifest.push({ file: `${name}.step`, volume: r.stats.volume, triangles: r.stats.triangles, faces: faceCount, ms: Math.round(ms), kb: Math.round(text.length / 1024), solids: 1 });
  meshes.push({ name, positions: r.positions, indices: r.indices, volume: r.stats.volume });
}
// Hollow dice with blank cores: the shell alone (CAD must see the cavity),
// and shell + core together.
for (const [type, size] of [['d20', 20], ['d100', 45], ['d4crystal', 14]]) {
  const s = { ...structuredClone(DEFAULT_SETTINGS), type, size, core: { enabled: true, offset: 0.6, clearance: 0.1 } };
  const r = buildDieMesh(wasm, s, font);
  const shell = { name: `${type}-shell`, positions: r.positions, indices: r.indices };
  const core = { name: `${type}-core`, positions: r.core.positions, indices: r.core.indices };
  writeFileSync(`${out}/${type}-shell.step`, toSTEPText([shell], { name: `${type}-shell` }).text);
  manifest.push({ file: `${type}-shell.step`, volume: r.stats.volume, solids: 1 });
  writeFileSync(`${out}/${type}-with-core.step`, toSTEPText([shell, core], { name: `${type}-with-core` }).text);
  manifest.push({ file: `${type}-with-core.step`, volume: r.stats.volume + r.core.volume, solids: 2 });
}
// Whole set in one file, laid out flat.
const set = plateLayout(meshes.slice(0, 7));
const { text } = toSTEPText(set, { name: 'set' });
writeFileSync(`${out}/set.step`, text);
manifest.push({ file: 'set.step', volume: meshes.slice(0, 7).reduce((a, m) => a + m.volume, 0), solids: 7, kb: Math.round(text.length / 1024) });
writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 1));
console.log(manifest.map((m) => `${m.file.padEnd(26)} tris ${String(m.triangles ?? '').padStart(6)} → faces ${String(m.faces ?? '').padStart(6)}  ${m.kb} KB ${m.ms ?? ''}${m.ms != null ? ' ms' : ''}`).join('\n'));
