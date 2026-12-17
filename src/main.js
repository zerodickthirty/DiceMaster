import { createDrawPage } from './draw.js';
import { colorWheel } from './colorwheel.js';
import './style.css';
import { parse } from 'opentype.js/dist/opentype.mjs';
import { Viewer } from './viewer.js';
import { toSTL, to3MF, to3MFMulti, stlZip, plateLayout } from './export.js';
import { toSTEP } from './step.js';
import { DICE, buildDie } from './core/dice.js';
import { DEFAULT_SETTINGS, DEFAULT_LAYOUT, glyphKey, dieValues, drawingHas } from './core/build.js';
import { RELIEF_DEFAULTS, PROJECTION_DEFAULTS, projectionOf, projectionFrame } from './core/relief.js';
import { measureDiagram } from './measure.js';
import { createNetView } from './netview.js';
import { createUnits } from './units.js';
import { createControls } from './controls.js';
import { createBalancePage } from './balance.js';
import { createPresetsPanel, mergePresets } from './presets.js';
import { createHistory, VIEW_KEYS } from './history.js';
import { localFontsSupported, listLocalFonts, loadLocalFont, facesFromFile } from './localfonts.js';
import { rememberFont, savedFonts, forgetFont } from './fontstore.js';
import { DEFAULT_TRACE, readAsDataURL, traceImage, drawPreview } from './images.js';

import robotoCondensed from '@fontsource/roboto-condensed/files/roboto-condensed-latin-700-normal.woff?url';
import oswald from '@fontsource/oswald/files/oswald-latin-600-normal.woff?url';
import bebas from '@fontsource/bebas-neue/files/bebas-neue-latin-400-normal.woff?url';
import cinzel from '@fontsource/cinzel/files/cinzel-latin-700-normal.woff?url';
import orbitron from '@fontsource/orbitron/files/orbitron-latin-700-normal.woff?url';

const BUILTIN_FONTS = [
  { key: 'roboto-condensed', name: 'Roboto Condensed Bold', url: robotoCondensed },
  { key: 'oswald', name: 'Oswald SemiBold', url: oswald },
  { key: 'bebas', name: 'Bebas Neue', url: bebas },
  { key: 'cinzel', name: 'Cinzel Bold', url: cinzel },
  { key: 'orbitron', name: 'Orbitron Bold', url: orbitron },
];

// ---------------------------------------------------------------- state ----
// `settings` holds everything shared by the set plus the active die's own
// fields (DIE_KEYS). Each die in settings.dice keeps its own copy of those;
// switching dice swaps them in and out, so the rest of the UI only ever
// edits `settings`.
const STORAGE_KEY = 'dicemaster.settings.v1';
const IMAGES_KEY = 'dicemaster.images.v1';
const DIE_KEYS = ['type', 'size', 'd10Height', 'd8Height', 'drawing', 'd4Style', 'crystalLength', 'crystalTip', 'barrelSides', 'coinThickness', 'prismHeight', 'labels', 'faceOverrides', 'overrides', 'projection'];
// Shared settings a single die may override ("This Die" editing scope).
const OVERRIDABLE = ['fontKey', 'style', 'depth', 'draftAngle', 'tracking', 'kerning', 'strokeAdjust', 'engraveStyle', 'vAngle', 'outlineWidth', 'border', 'borderWidth', 'borderGap', 'borderInset', 'borderClearance', 'balance', 'edges', 'rounding', 'chamfer', 'bumpers'];
const UI_KEYS = ['units', 'fontKey', 'panelTab', 'presets', 'pictureWidth', 'pictureBg', 'pictureShape', 'pictureNames', 'editScope', 'color', 'ink', 'coreColor', 'showOverlay', 'showWire', 'finish', 'showBanana', 'showCore', 'autoLookAtFace', 'showBumpers', 'dice', 'activeDie', 'viewMode', 'matchSet', 'projectName'];
const STANDARD_SET = ['d4', 'd6', 'd8', 'd10', 'd00', 'd12', 'd20'];

const newId = () => `die${Math.random().toString(36).slice(2, 9)}`;
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, structuredClone(o[k])]));
const makeDie = (type) => ({ id: newId(), type, size: DICE[type].defaultSize, d10Height: 1.809, d8Height: 1, drawing: null, d4Style: 'vertex', crystalLength: 2.6, crystalTip: 0.5, barrelSides: 6, coinThickness: 0.16, prismHeight: 0.62, labels: null, faceOverrides: {}, overrides: {}, projection: null });

function freshSettings() {
  const s = structuredClone(DEFAULT_SETTINGS);
  Object.assign(s, { fontKey: 'roboto-condensed', color: '#e8e4dc', ink: '#1f2a44', finish: 'painted', showOverlay: true, showWire: false,
    viewMode: 'single', units: 'mm', matchSet: false, projectName: 'My dice set', autoLookAtFace: true, showBumpers: true, editScope: 'set', presets: mergePresets([]) });
  s.dice = STANDARD_SET.map(makeDie);
  s.activeDie = s.dice[s.dice.length - 1].id; // d20
  Object.assign(s, pick(s.dice[s.dice.length - 1], DIE_KEYS));
  return s;
}

/** Fill in anything missing (older saves were a single die, no set). */
function normalize(s) {
  const base = freshSettings();
  const out = { ...base, ...s, layout: { ...DEFAULT_LAYOUT, ...(s.layout || {}) } };
  out.graphics ||= {};
  out.pictures ||= {};
  out.glyphs ||= {};
  out.autoLookAtFace ??= true;
  out.showBumpers ??= true;
  out.core = { ...DEFAULT_SETTINGS.core, ...(s.core || {}) };
  out.faceOverrides ||= {};
  out.presets = mergePresets(out.presets);
  if (!Array.isArray(out.dice) || !out.dice.length) {
    out.dice = [{ id: newId(), ...pick(out, DIE_KEYS) }];
  }
  if (!out.dice.some((d) => d.id === out.activeDie)) out.activeDie = out.dice[0].id;
  Object.assign(out, pick(out.dice.find((d) => d.id === out.activeDie), DIE_KEYS));
  return out;
}

let settings = freshSettings();
const units = createUnits(() => settings.units);
const { INCH, inches, decimalsOf, niceStep, len, lenRange, smallLen, unitText } = units;
const {
  MINOR, titleCase, escapeHtml, fieldLabels, noteLabel, field, keyed, scoped, num, select, seg, check, compass, openState, section, advanced, toggleHint,
} = createControls({ units, getSearch: () => searchQuery });
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  if (saved) settings = normalize(saved);
} catch { /* storage unavailable */ }

const activeEntry = () => settings.dice.find((d) => d.id === settings.activeDie);
/** Copy the active die's fields from `settings` back into its entry. */
function syncActive() { Object.assign(activeEntry(), pick(settings, DIE_KEYS)); }
let storageWarned = false;
const save = () => {
  syncActive();
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); storageWarned = false; } catch {
    // Usually the browser's storage is full (pictures are the largest thing kept).
    if (!storageWarned) { storageWarned = true; setTimeout(() => setStatus('err', 'This browser\'s storage is full, so changes aren\'t being kept between visits. Save a project file, or remove unused pictures/images.'), 0); }
  }
  history.changed();
  refreshNet();
};

// ---------------------------------------------------------------- history --
const history = createHistory({
  DIE_KEYS, fieldLabels, escapeHtml, setStatus: (...a) => setStatus(...a),
  results: () => results,
  snapshot: () => { syncActive(); return JSON.stringify(settings); },
  restore: restoreSnapshot,
  afterRestore: () => { requestBuild(); if (drawPage?.active) drawPage.refresh(); },
});
/** Put an undo snapshot back, keeping the current view (colors, view mode). */
function restoreSnapshot(snap) {
  // Keep the current view (colors, view mode); restore everything else.
  const view = pick(settings, VIEW_KEYS.filter((k) => k !== 'activeDie'));
  settings = { ...normalize(snap), ...view };
  if (!settings.dice.some((d) => d.id === settings.activeDie)) settings.activeDie = settings.dice[0].id;
  settings.projection = null;
  Object.assign(settings, pick(settings.dice.find((d) => d.id === settings.activeDie), DIE_KEYS));
  selectedFace = null;
  viewer.setOrder(settings.dice.map((d) => d.id));
  viewer.setActive(settings.activeDie);
  const r = results.get(settings.activeDie);
  lastResult = r || null; lastTexts = r?.texts || []; lastContents = r?.contents || []; lastFaceNames = r?.faceNames || [];
  buildPanel();
  save();
}
// Source images (for re-tracing) live apart from settings; they can be big.
let imageSources = {};
try { imageSources = JSON.parse(localStorage.getItem(IMAGES_KEY) || '{}') || {}; } catch { /* ignore */ }
const saveImages = () => { try { localStorage.setItem(IMAGES_KEY, JSON.stringify(imageSources)); } catch { /* quota: keep in memory */ } };

const fontBuffers = new Map(); // key -> ArrayBuffer
const customFonts = [];        // {key, name, source: 'upload'|'local'|'project'}
let selectedFace = null;
const results = new Map();     // dieId -> latest worker result
let page = 'design';           // design | draw | balance
let balancePage = null;        // the Balance page (created at the end, once everything it uses exists)
let drawPage = null;           // the Draw page (created once the DOM helpers exist)
let lastResult = null;         // active die's result
let lastTexts = [];
let lastContents = [];
let lastFaceNames = [];
let lastRoundingMax = null;

/** Short display name, numbered when a set has several of one type. */
function dieName(d) {
  const same = settings.dice.filter((x) => x.type === d.type);
  const base = DICE[d.type]?.short || d.type.toUpperCase();
  return same.length > 1 ? `${base} #${same.indexOf(d) + 1}` : base;
}

/** A die's overrides of the shared settings (may be empty). */
const overridesOf = (entry) => (entry.id === settings.activeDie ? settings.overrides : entry.overrides) || {};

/** The font a die uses: its own override or the set's. */
const fontKeyOf = (entry) => overridesOf(entry).fontKey || settings.fontKey;

/**
 * Settings the worker needs for one die: shared settings, then the die's
 * own fields, then its overrides of shared settings.
 */
function dieSettings(entry, src = settings) {
  const shared = { ...src };
  for (const k of [...UI_KEYS, ...DIE_KEYS]) delete shared[k];
  const own = src === settings && entry.id === settings.activeDie ? pick(settings, DIE_KEYS) : pick(entry, DIE_KEYS);
  const ov = own.overrides || {};
  // The upright marker is set for the whole set; older projects may have per-die values.
  // Bumper height is one value for the whole set too.
  const { layout: ovLayout, fontKey: _f, orientationMark: _m, orientationMarkOn: _mo, bumperSize: _b, ...ovRest } = ov;
  delete own.overrides;
  // The Draw page's draft stays out of builds: only what was applied is engraved.
  if (own.drawing) { const { draft: _d, ...applied } = own.drawing; own.drawing = drawingHas(applied) ? applied : null; }
  return { ...shared, ...ovRest, ...own, layout: { ...shared.layout, ...(ovLayout || {}) }, faceOverrides: own.faceOverrides || {} };
}
/** What the preview builds: bumpers are left off while hidden (exports still get them). */
function previewSettings(entry, src = settings) {
  const s = dieSettings(entry, src);
  if (settings.showBumpers === false) s.bumpers = false; // the current choice, also for Balance page snapshots
  return s;
}
/** Does a die get bumpers in its exported file? */
const hasBumpers = (entry) => { const s = dieSettings(entry); return !!s.bumpers && s.edges === 'sharp'; };
const bumpersHidden = () => settings.showBumpers === false && settings.dice.some(hasBumpers);

// --------------------------------------------------------------- worker ----
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const sentFonts = new Set();
let reqId = 0;
let fitNext = true;
const doneWaiters = new Map(); // request id -> resolve

/**
 * Ask the worker for meshes. Single view builds the active die; set view
 * (or `all`) builds every die. All dice are always sent so "match height
 * across the set" can plan with the whole set either way.
 */
function requestBuild({ all = false } = {}) {
  syncActive();
  // Every font in use must be loaded first (dice can use their own font).
  const keys = [...new Set(settings.dice.map(fontKeyOf))];
  const missing = keys.filter((k) => !fontBuffers.has(k));
  if (missing.length) {
    Promise.all(missing.map((k) => loadFont(k).catch(() => null))).then(() => {
      if (keys.every((k) => fontBuffers.has(k))) requestBuild({ all });
      else setStatus('err', 'A font used by one of the dice is not available in this browser; pick another font for it.');
    });
    return Promise.resolve(false);
  }
  const id = ++reqId;
  const jobs = settings.dice.map((d) => ({ dieId: d.id, fontKey: fontKeyOf(d), settings: previewSettings(d) }));
  const buildAll = all || settings.viewMode === 'set' || page === 'balance';
  // Active die first, so the one being edited appears first.
  const build = buildAll
    ? [settings.activeDie, ...settings.dice.map((d) => d.id).filter((x) => x !== settings.activeDie)]
    : [settings.activeDie];
  const slow = build.reduce((t, d) => t + (buildMs.get(d) || 0), 0);
  const eta = slow > 1500 ? ` (about ${Math.round(slow / 1000)} s, judging by last time)` : '';
  setStatus('busy', (buildAll && settings.dice.length > 1 ? `Building ${settings.dice.length} dice…` : 'Building…') + eta);
  const msg = { id, jobs, build, fontBuffers: {}, matchSet: settings.matchSet };
  for (const k of keys) if (!sentFonts.has(k)) { msg.fontBuffers[k] = fontBuffers.get(k).slice(0); sentFonts.add(k); }
  worker.postMessage(msg);
  return new Promise((resolve) => doneWaiters.set(id, resolve));
}
let debounce = 0;
const buildMs = new Map(); // die id -> ms its last full build took
function rebuild() { save(); clearTimeout(debounce); debounce = setTimeout(requestBuild, 90); }

worker.onmessage = (e) => {
  const r = e.data;
  if (r.lane === 'compare') { balancePage?.onCompareMessage(r); return; }
  if (r.lane === 'export') { onExportMessage(r); return; }
  if (!r.ok) {
    doneWaiters.get(r.id)?.(false); doneWaiters.delete(r.id);
    if (r.id === reqId) setStatus('err', r.error);
    return;
  }
  if (r.kind === 'done') {
    doneWaiters.get(r.id)?.(true); doneWaiters.delete(r.id);
    if (r.id !== reqId) return;
    if (fitNext) { viewer.fit(); fitNext = false; }
    showStatus();
    return;
  }
  if (r.id !== reqId) return; // stale
  const entry = settings.dice.find((d) => d.id === r.dieId);
  if (!entry) return;
  results.set(r.dieId, r);
  viewer.setDie(r.dieId, r, dieName(entry));
  if (!r.coarse && !r.stats?.cached) buildMs.set(r.dieId, r.stats.ms);

  if (r.dieId === settings.activeDie) {
    if (settleNudges && r.id === reqId) {
      // A drag past the margin is held at the edge; keep the stored offset
      // equal to where the number actually is, so moving back responds
      // immediately and the face editor shows the real position.
      settleNudges = false;
      nudgeLimited = false;
      for (const l of r.labels) {
        const want = settings.faceOverrides[l.face]?.nudge?.[l.k];
        if (want && Math.hypot(want[0] - l.offset[0], want[1] - l.offset[1]) > 1e-3) {
          nudgeLimited = true;
          setNudge(l.face, l.k, l.offset);
        }
      }
      syncActive();
      setTimeout(renderFaceEditor, 0);
    }
    lastResult = r;
    lastTexts = r.texts;
    lastContents = r.contents || [];
    lastFaceNames = r.faceNames || [];
    lastRoundingMax = r.roundingMax;
    if (fitNext && settings.viewMode !== 'set') { viewer.fit(); fitNext = false; }
    $('#warnings').innerHTML = r.warnings.map((w) => `<li>${escapeHtml(unitText(w))}</li>`).join('');
    const rh = $('#roundingHint');
    if (rh) rh.textContent = `Up to ${len(r.roundingMax * 0.9)} for this die (flats shrink as the radius grows).`;
    renderFaceChips();
    refreshNet();
    if (drawPage?.active) drawPage.refresh({ soft: true });
  }
  balancePage?.render();
  if (r.coarse && r.dieId === settings.activeDie) setStatus('busy', `Quick preview with coarse picture detail. Building full detail (about ${Math.max(1, Math.round(r.expectMs / 1000))} s)…`);
  else showStatus();
};
worker.onerror = (e) => setStatus('err', e.message || 'Worker failed');

function showStatus() {
  const r = results.get(settings.activeDie);
  if (!r) return;
  const good = (x) => x.stats.status === 'NoError' && x.stats.genus === 0 && (!x.core || x.core.status === 'NoError');
  const sizes = r.labels.map((l) => l.scale).filter((x) => x > 0);
  const hmin = Math.min(...sizes), hmax = Math.max(...sizes);
  const hTxt = sizes.length ? (Math.abs(hmax - hmin) < 0.005 ? len(hmin) : lenRange(hmin, hmax)) : '—';
  let txt = `${dieName(activeEntry())}: ${good(r) ? (r.core ? 'watertight manifold, core ready' : 'watertight manifold') : `mesh problem (${r.stats.status}, genus ${r.stats.genus})`} · ` +
    `${r.stats.triangles.toLocaleString()} tris · char height ${hTxt}${r.stats.cached ? '' : ` · ${r.stats.ms.toFixed(0)} ms`}`;
  let ok = good(r);
  if (settings.viewMode === 'set' && settings.dice.length > 1) {
    const built = settings.dice.map((d) => results.get(d.id)).filter(Boolean);
    const bad = built.filter((x) => !good(x)).length;
    ok = ok && bad === 0;
    txt += ` · set: ${built.length}/${settings.dice.length} built${bad ? `, ${bad} with problems` : ', all watertight'}`;
  }
  if (r.setScale > 0 && settings.matchSet) txt += ` · set height ${len(r.setScale)}`;
  if (r.stats.bumpers) txt += ` · bumpers ${len(r.stats.bumpers.size)}`;
  else if (settings.showBumpers === false && hasBumpers(activeEntry())) txt += ' · bumpers hidden (still exported)';
  setStatus(ok ? 'ok' : 'err', txt);
}

// --------------------------------------------------------------- dice set ----
function activateDie(id, faceIdx = null) {
  if (id === settings.activeDie) { selectFace(faceIdx); return; }
  syncActive();
  settings.activeDie = id;
  settings.projection = null;
  Object.assign(settings, pick(activeEntry(), DIE_KEYS));
  const r = results.get(id);
  lastResult = r || null; lastTexts = r?.texts || []; lastContents = r?.contents || []; lastFaceNames = r?.faceNames || []; lastRoundingMax = r?.roundingMax ?? null;
  viewer.setActive(id);
  if (settings.viewMode !== 'set') fitNext = true;
  selectedFace = faceIdx;
  buildPanel();
  viewer.setSelected(faceIdx);
  rebuild();
}

function addDice(types) {
  syncActive();
  const added = types.map(makeDie);
  settings.dice.push(...added);
  viewer.setOrder(settings.dice.map((d) => d.id));
  fitNext = true;
  activateDie(added[added.length - 1].id);
}

function removeDie(id) {
  if (settings.dice.length < 2) return;
  syncActive();
  settings.dice = settings.dice.filter((d) => d.id !== id);
  results.delete(id);
  viewer.setOrder(settings.dice.map((d) => d.id));
  fitNext = true;
  if (settings.activeDie === id) {
    settings.activeDie = '';
    activateDie(settings.dice[0].id);
  } else { buildPanel(); rebuild(); }
}

function duplicateDie(id) {
  syncActive();
  const src = settings.dice.find((d) => d.id === id);
  const copy = { ...structuredClone(src), id: newId() };
  settings.dice.splice(settings.dice.indexOf(src) + 1, 0, copy);
  viewer.setOrder(settings.dice.map((d) => d.id));
  fitNext = true;
  activateDie(copy.id);
}

function setViewMode(mode) {
  settings.viewMode = mode;
  if (mode === 'set' && designView === 'net') setDesignView('3d');
  viewer.setMode(mode);
  fitNext = true;
  buildPanel();
  rebuild();
}

// ------------------------------------------------------------- projects ----
const b64 = {
  encode(buf) {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  },
  decode(str) {
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  },
};
const slug = (t) => (t || 'dice-set').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'dice-set';

/** Everything needed to reopen this project anywhere, as one JSON file. */
function saveProject() {
  syncActive();
  const fonts = [];
  // Embed every non-built-in font in use: the set's and any die's own.
  for (const key of new Set([settings.fontKey, ...settings.dice.map(fontKeyOf)])) {
    if (BUILTIN_FONTS.some((f) => f.key === key) || !fontBuffers.has(key)) continue;
    const meta = customFonts.find((f) => f.key === key);
    fonts.push({ key, name: meta?.name || key, data: b64.encode(fontBuffers.get(key)) });
  }
  const used = new Set(Object.keys(settings.graphics));
  const images = Object.fromEntries(Object.entries(imageSources).filter(([id]) => used.has(id)));
  const project = { app: 'DiceMaster', version: 1, savedAt: new Date().toISOString(), settings, imageSources: images, fonts };
  download(new Blob([JSON.stringify(project)], { type: 'application/json' }), `${slug(settings.projectName)}.dicemaster.json`);
  setStatus('ok', `Saved "${settings.projectName}" (${settings.dice.length} dice${fonts.length ? ', font embedded' : ''})`);
}

async function openProject(file) {
  try {
    const project = JSON.parse(await file.text());
    if (project?.app !== 'DiceMaster' || !project.settings) throw new Error('not a DiceMaster project file');
    for (const f of project.fonts || []) {
      const buf = b64.decode(f.data);
      parse(buf.slice(0));
      fontBuffers.set(f.key, buf);
      if (!customFonts.some((c) => c.key === f.key)) customFonts.push({ key: f.key, name: f.name, source: 'saved' });
      rememberFont({ key: f.key, name: f.name, data: buf, source: 'project' });
    }
    imageSources = { ...imageSources, ...(project.imageSources || {}) };
    saveImages();
    settings = normalize(project.settings);
    if (!BUILTIN_FONTS.some((f) => f.key === settings.fontKey) && !fontBuffers.has(settings.fontKey)) {
      settings.fontKey = BUILTIN_FONTS[0].key;
    }
    await loadFont(settings.fontKey);
    resetViewForProject();
    setStatus('ok', `Opened "${settings.projectName}"`);
  } catch (err) {
    setStatus('err', `Could not open project: ${err.message}`);
  }
}

// ----------------------------------------------------------- share link ----
// The whole set, deflated and base64url-encoded into the URL's #fragment
// (never sent to a server). Custom fonts are too big to include; dice using
// one fall back to the default font when opened elsewhere.
const SHARE_PREFIX = '#set=';
const b64url = {
  encode: (bytes) => b64.encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  decode: (t) => new Uint8Array(b64.decode(t.replace(/-/g, '+').replace(/_/g, '/'))),
};
async function deflate(text, mode) {
  const stream = new Blob([text]).stream().pipeThrough(new (mode === 'in' ? CompressionStream : DecompressionStream)('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function shareLink() {
  syncActive();
  const snap = JSON.parse(JSON.stringify(settings));
  for (const k of ['presets', 'showOverlay', 'showWire', 'showBanana', 'showCore', 'editScope', 'autoLookAtFace', 'showBumpers']) delete snap[k];
  // Only the images actually in use.
  const used = new Set();
  const scan = (o) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (k === 'graphic' && typeof v === 'string') used.add(v); else scan(v); } };
  scan(snap.faceOverrides); scan(snap.glyphs); snap.dice.forEach((d) => scan(d.faceOverrides));
  snap.graphics = Object.fromEntries(Object.entries(snap.graphics || {}).filter(([id]) => used.has(id)));
  const usedPics = new Set();
  const scanPics = (fo) => { for (const o of Object.values(fo || {})) if (o?.relief?.id) usedPics.add(o.relief.id); };
  scanPics(snap.faceOverrides); snap.dice.forEach((d) => scanPics(d.faceOverrides));
  for (const p of [snap.projection, ...snap.dice.map((d) => d.projection)]) if (p?.id) usedPics.add(p.id);
  // Links carry a smaller copy of each picture; project files keep full quality.
  snap.pictures = Object.fromEntries(Object.entries(snap.pictures || {}).filter(([id]) => usedPics.has(id)).map(([id, pic]) => [id, shrinkPicture(pic, SHARE_PICTURE_PX)]));
  const json = JSON.stringify({ app: 'DiceMaster', v: 1, settings: snap });
  const packed = typeof CompressionStream === 'function' ? 'z' + b64url.encode(await deflate(json, 'in')) : 'j' + b64url.encode(new TextEncoder().encode(json));
  return `${location.origin}${location.pathname}${SHARE_PREFIX}${packed}`;
}

const SHARE_PICTURE_PX = 128;
/** A picture scaled down (box average) so its longest side is at most max px. */
function shrinkPicture(pic, max) {
  const k = max / Math.max(pic.w, pic.h);
  if (k >= 1) return pic;
  const w = Math.max(2, Math.round(pic.w * k)), h = Math.max(2, Math.round(pic.h * k));
  const bin = atob(pic.data);
  let out = '';
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.floor((x * pic.w) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * pic.w) / w));
    const y0 = Math.floor((y * pic.h) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * pic.h) / h));
    let sum = 0, n = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { sum += bin.charCodeAt(yy * pic.w + xx); n++; }
    out += String.fromCharCode(Math.round(sum / n));
  }
  return { ...pic, w, h, data: btoa(out) };
}

async function shareProject() {
  try {
    const url = await shareLink();
    const custom = new Set([settings.fontKey, ...settings.dice.map(fontKeyOf)].filter((k) => !BUILTIN_FONTS.some((f) => f.key === k)));
    const fontNote = custom.size ? ' Custom fonts aren\'t included: those dice will use the default font unless the font is added there.' : '';
    const picNote = Object.values(settings.faceOverrides || {}).some((o) => o.relief?.id) || settings.dice.some((d) => Object.values(d.faceOverrides || {}).some((o) => o.relief?.id))
      ? ' Pictures go in the link at lower resolution; Save a project file to keep them sharp.' : '';
    const sizeNote = url.length > 30000 ? ' It\'s long (images make links big); some apps may cut it off, so Save a project file if it fails.' : '';
    let copied = false;
    try { await navigator.clipboard.writeText(url); copied = true; } catch { /* clipboard blocked */ }
    if (!copied && navigator.share) { try { await navigator.share({ title: settings.projectName, url }); copied = true; } catch { /* canceled */ } }
    if (!copied) prompt('Copy this link:', url);
    setStatus('ok', `${copied ? 'Link copied' : 'Link ready'} (${(url.length / 1024).toFixed(1)} KB).${fontNote}${picNote}${sizeNote}`);
  } catch (err) {
    setStatus('err', `Could not make a link: ${err.message}`);
  }
}

/** On startup: open a set passed in the URL, then tidy the address bar. */
async function openSharedLink() {
  if (!location.hash.startsWith(SHARE_PREFIX)) return false;
  const raw = location.hash.slice(SHARE_PREFIX.length);
  history_replace();
  try {
    const bytes = b64url.decode(raw.slice(1));
    const json = raw[0] === 'z' ? new TextDecoder().decode(await deflate(bytes, 'out')) : new TextDecoder().decode(bytes);
    const data = JSON.parse(json);
    if (data?.app !== 'DiceMaster' || !data.settings) throw new Error('not a DiceMaster link');
    const hadWork = !!localStorage.getItem(STORAGE_KEY);
    if (hadWork && !confirm(`Open the shared dice set "${data.settings.projectName || 'Untitled'}"? It replaces the set you have open (Save it first to keep it).`)) return false;
    const keepView = pick(settings, ['showOverlay', 'showWire', 'showBanana', 'autoLookAtFace', 'editScope']);
    settings = normalize({ ...data.settings, ...keepView });
    // Fonts this browser doesn't have: fall back to the default.
    let missing = false;
    if (!BUILTIN_FONTS.some((f) => f.key === settings.fontKey) && !fontBuffers.has(settings.fontKey) && !settings.fontKey.startsWith('local:')) { settings.fontKey = BUILTIN_FONTS[0].key; missing = true; }
    for (const d of settings.dice) {
      const k = d.overrides?.fontKey;
      if (k && !BUILTIN_FONTS.some((f) => f.key === k) && !fontBuffers.has(k) && !k.startsWith('local:')) { delete d.overrides.fontKey; missing = true; }
    }
    settings.projection = null;
    Object.assign(settings, pick(activeEntry(), DIE_KEYS));
    save();
    setTimeout(() => { history.reset('Opened shared set'); setStatus('ok', `Opened shared set "${settings.projectName}"${missing ? ' (a custom font wasn\'t included in the link, so the default font is used)' : ''}`); }, 0);
    return true;
  } catch (err) {
    setTimeout(() => setStatus('err', `Could not open the shared link: ${err.message}`), 0);
    return false;
  }
}
// A link pasted into a tab that already has DiceMaster open only changes the #.
window.addEventListener('hashchange', async () => {
  if (await openSharedLink()) { await loadFont(settings.fontKey); resetViewForProject(); }
});
function history_replace() {
  try { window.history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ }
}

function newProject() {
  if (!confirm('Start a new project? Unsaved changes to the current one will be lost (use Save first to keep them).')) return;
  const keep = { color: settings.color, ink: settings.ink, showOverlay: settings.showOverlay, showWire: settings.showWire, showBanana: settings.showBanana };
  settings = { ...freshSettings(), ...keep };
  loadFont(settings.fontKey).then(resetViewForProject);
}

function resetViewForProject() {
  setTimeout(() => history.reset(), 0);
  results.clear();
  lastResult = null; lastTexts = []; lastContents = []; lastFaceNames = [];
  selectedFace = null;
  viewer.setOrder([]);
  viewer.setOrder(settings.dice.map((d) => d.id));
  viewer.setActive(settings.activeDie);
  viewer.setBanana(!!settings.showBanana);
  viewer.setMode(settings.viewMode);
  viewer.setColor(settings.color); viewer.setInk(settings.ink);
  fitNext = true;
  buildPanel();
  rebuild();
}

// ------------------------------------------------------------------ dom ----
const $ = (s, el = document) => el.querySelector(s);

/** "Face 20": faces are named by the number they show by default. */
const faceLabel = (i) => `Face ${lastFaceNames[i] ?? i + 1}`;
function setStatus(kind, text) {
  const el = $('#status');
  el.className = `status ${kind}`;
  el.textContent = text;
}

const viewer = new Viewer($('#view'));
viewer.setColor(settings.color);
viewer.setInk(settings.ink || '#1f2a44');
viewer.setWireframe(settings.showWire);
viewer.setFinish(settings.finish || 'painted');
viewer.setBanana(!!settings.showBanana);
viewer.setOverlays(settings.showOverlay);
viewer.setCoreColor(settings.coreColor || '#d9a441');
viewer.setShowCore(!!(settings.showCore && settings.core?.enabled));
viewer.setOrder(settings.dice.map((d) => d.id));
viewer.setActive(settings.activeDie);
viewer.setMode(settings.viewMode);
viewer.onPick = (dieId, idx) => activateDie(dieId, idx);

// ---------------------------------------------------------- unfolded view --
// The Design page can show the active die laid flat instead of in 3D.
let designView = 'net' === (() => { try { return localStorage.getItem('dicemaster.designView'); } catch { return null; } })() ? 'net' : '3d';
let netView = null;
function setDesignView(v) {
  designView = v;
  try { localStorage.setItem('dicemaster.designView', v); } catch { /* storage unavailable */ }
  // The net shows one die; the whole-set view goes back to that die.
  if (v === 'net' && settings.viewMode === 'set') { settings.viewMode = 'single'; viewer.setMode('single'); fitNext = true; buildPanel(); rebuild(); }
  $('#view').classList.toggle('net-on', v === 'net');
  $('#netView').hidden = v !== 'net';
  for (const b of document.querySelectorAll('#designView button')) { const on = b.dataset.dv === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  refreshNet();
  updateScaleNote();
}
function refreshNet() {
  if (designView !== 'net' || !lastResult) return;
  netView ||= createNetView($('#netView'), {
    onSelect: (fi) => selectFace(fi, { look: false }),
    onLabelDrag: (e) => viewer.onLabelDrag(e),
    onZoom: () => updateScaleNote(),
  });
  // Leave room for the face editor where it floats over the left of the stage (not on phones, where it's a bottom sheet).
  const pop = $('#facePop'), stageBox = $('#netView').getBoundingClientRect();
  let leftInset = 0;
  if (!pop.hidden && innerWidth > 800) { const pr = pop.getBoundingClientRect(); if (pr.width && pr.left < stageBox.left + stageBox.width / 2) leftInset = pr.right - stageBox.left + 8; }
  netView.update({ result: lastResult, color: settings.color, ink: settings.ink || '#1f2a44', selected: selectedFace, overlays: !!settings.showOverlay, leftInset });
  updateScaleNote();
}
for (const b of document.querySelectorAll('#designView button')) b.onclick = () => setDesignView(b.dataset.dv);

// The note under the title gives the view's real scale, drafting style:
// on-screen size against true size, taking a CSS pixel as 1/96 inch (real
// screens differ, so it's approximate).
let px3d = 0;
const MM_PER_CSS_PX = 25.4 / 96;
function scaleText(s) {
  if (!(s > 0)) return '';
  const r = (x) => (x >= 10 ? String(Math.round(x)) : x.toFixed(1).replace(/\.0$/, ''));
  return s >= 0.95 ? `${r(s)}:1` : `1:${r(1 / s)}`;
}
function updateScaleNote() {
  const el = $('#sheetNote');
  if (!el) return;
  const onDesign = !document.body.classList.contains('page-draw') && !document.body.classList.contains('page-balance');
  const px = !onDesign ? 0 : designView === 'net' ? netView?.pxPerMm || 0 : px3d;
  const txt = scaleText(px * MM_PER_CSS_PX);
  el.textContent = txt ? `Dice design \u00b7 scale \u2248 ${txt}` : 'Dice design';
}
viewer.onScale = (px) => { px3d = px; if (designView !== 'net') updateScaleNote(); };
new MutationObserver(updateScaleNote).observe(document.body, { attributes: true, attributeFilter: ['class'] });
addEventListener('resize', () => setTimeout(updateScaleNote, 50));
// Easter egg: clicking the scale note zooms the view to true size (1:1);
// clicking again goes back to the zoom you had.
const zoomBefore = { '3d': 0, net: 0 };
$('#sheetNote').addEventListener('click', () => {
  if (document.body.classList.contains('page-draw') || document.body.classList.contains('page-balance')) return;
  const one = 1 / MM_PER_CSS_PX;
  const now = designView === 'net' ? netView?.pxPerMm || 0 : px3d;
  const atOne = Math.abs(now / one - 1) < 0.01;
  const want = atOne ? zoomBefore[designView] : one;
  if (!atOne) zoomBefore[designView] = designView === 'net' ? 0 : now; // the net goes back to fitting the window
  if (designView === 'net') netView?.zoomTo(want); else if (want) viewer.zoomTo(want);
});

// Dragging numbers on the selected face: stored as an offset from the
// automatic position (faceOverrides[face].nudge[k]); the build keeps it
// inside the margin. Builds are throttled while dragging.
let dragBuildAt = 0, dragTimer = 0, settleNudges = false;
let nudgeLimited = false;
function setNudge(face, k, offset) {
  const ov = settings.faceOverrides[face] = { ...(settings.faceOverrides[face] || {}) };
  const nudge = { ...(ov.nudge || {}) };
  if (offset && (Math.abs(offset[0]) > 1e-4 || Math.abs(offset[1]) > 1e-4)) nudge[k] = [+offset[0].toFixed(3), +offset[1].toFixed(3)];
  else delete nudge[k];
  if (Object.keys(nudge).length) ov.nudge = nudge; else delete ov.nudge;
  if (!Object.keys(ov).length) delete settings.faceOverrides[face];
}
viewer.onLabelDrag = ({ phase, face, k, offset }) => {
  viewer.lastDragK = k;
  if (phase === 'move') {
    setNudge(face, k, offset);
    const now = performance.now();
    clearTimeout(dragTimer);
    if (now - dragBuildAt > 140) { dragBuildAt = now; syncActive(); requestBuild(); }
    else dragTimer = setTimeout(() => { dragBuildAt = performance.now(); syncActive(); requestBuild(); }, 140);
  } else if (phase === 'end') {
    clearTimeout(dragTimer);
    settleNudges = true; // once the build lands, store where it really ended up
    rebuild();
    renderFaceEditor();
  }
};
// Arrow keys nudge the selected face's number (Shift = bigger steps).
document.addEventListener('keydown', (e) => {
  if (selectedFace == null || !e.key.startsWith('Arrow') || e.ctrlKey || e.metaKey || e.altKey) return;
  const el = document.activeElement;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
  e.preventDefault();
  const step = e.shiftKey ? 0.5 : 0.1;
  const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
  const lbl = (lastResult?.labels || []).find((l) => l.face === selectedFace && l.k === (viewer.lastDragK ?? 0))
    || (lastResult?.labels || []).find((l) => l.face === selectedFace);
  if (!lbl) return;
  const cur = lbl.offset || [0, 0];
  settleNudges = true;
  setNudge(selectedFace, lbl.k, [cur[0] + d[0], cur[1] + d[1]]);
  lbl.offset = [cur[0] + d[0], cur[1] + d[1]]; // keep stepping before the rebuild lands
  rebuild();
  renderFaceEditor();
});

// ---------------------------------------------------------------- units ----
function setUnits(u) {
  settings.units = u;
  save();
  renderUnitsToggle();
  buildPanel();
  showStatus();
  const r = results.get(settings.activeDie);
  if (r) $('#warnings').innerHTML = r.warnings.map((w) => `<li>${escapeHtml(unitText(w))}</li>`).join('');
  balancePage?.render();
  if (drawPage?.active) drawPage.refresh();
}
function renderUnitsToggle() {
  for (const b of document.querySelectorAll('#unitsToggle button')) {
    const on = b.dataset.units === (settings.units || 'mm');
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
  }
}





// Tapping a "?" shows its help under the label (hovering shows it as a tooltip).
document.addEventListener('click', (e) => {
  const i = e.target.closest?.('i.hint');
  if (!i) return;
  e.preventDefault(); e.stopPropagation();
  toggleHint(i);
}, true);
document.addEventListener('keydown', (e) => {
  const i = e.target.closest?.('i.hint');
  if (i && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleHint(i); }
});


/** Layout controls, reused for global layout and per-face overrides. */
function layoutControls(L, onChange, el) {
  const redraw = () => { el.innerHTML = ''; layoutControls(L, onChange, el); };
  const changed = () => onChange();
  el.append(
    seg(L, 'mode', [['center', 'Center'], ['box', 'Fit box'], ['justify', 'Justify']], {
      label: 'Placement',
      hint: 'Center: label centered on the face center.\nFit box: label centered in the largest box that fits inside the face, inset by the edge margin.\nJustify: label pushed toward a corner or edge.',
      onChange: () => { changed(); redraw(); },
    }),
    num(L, 'margin', { label: 'Edge margin', min: 0, max: 5, step: 0.05, unit: 'mm', onChange: changed,
      hint: 'Minimum distance between any part of a label and the edge of the flat face (after edge rounding). On steep sharp edges (a D4 or D3) engraved labels keep at least enough distance that they can\'t meet the engraving on the next face inside the edge, so the margin may be a little larger than set.' }),
  );
  if (L.mode === 'justify') {
    el.append(
      compass(L, 'direction', { label: 'Toward', onChange: changed,
        hint: 'Direction the label is pushed. It slides until it touches the margin.' }),
      check(L, 'snapCorner', { label: 'Snap to nearest corner', onChange: changed,
        hint: 'Aim at the face corner closest to the chosen direction (triangles, kites, pentagons).' }),
      seg(L, 'orient', [['upright', 'Upright'], ['toward', 'Point toward']], { label: 'Orientation', onChange: changed }),
    );
  }
  el.append(
    seg(L, 'sizeMode', [['fixed', 'Fixed height'], ['fit', 'Fit to space']], {
      label: 'Size', onChange: () => { changed(); redraw(); },
    }),
  );
  if (L.sizeMode === 'fixed') {
    el.append(
      num(L, 'size', { label: 'Character height', min: 1, max: 20, step: 0.1, unit: 'mm', onChange: changed,
        hint: 'Cap height of the font. "1" and "20" get the same height. Shrinks only if it would cross the margin.' }),
      check(L, 'uniform', { label: 'Same size on all faces', onChange: changed,
        hint: 'If the height has to shrink on any face to stay inside the margin, shrink every face to match.' }),
    );
  } else {
    el.append(num(L, 'fill', { label: 'Fill', min: 0.3, max: 1, step: 0.01, unit: '×', onChange: changed,
      hint: 'Each number grows to the largest size that fits inside the edge margin on its own face, so single digits end up bigger than double digits. Fill scales that down (1 = touching the margin).' }));
  }
  el.append(
    advanced('placement',
      num(L, 'rotation', { label: 'Rotation', min: -180, max: 180, step: 1, unit: '°', onChange: changed }),
      L.mode === 'center' && num(L, 'offsetX', { label: 'Offset X', min: -5, max: 5, step: 0.05, unit: 'mm', onChange: changed }),
      L.mode === 'center' && num(L, 'offsetY', { label: 'Offset Y', min: -5, max: 5, step: 0.05, unit: 'mm', onChange: changed }),
      seg(L, 'centerOn', [['ink', 'Glyph ink'], ['cap', 'Cap height']], {
        label: 'Center using', onChange: changed,
        hint: 'Glyph ink centers the visible shape. Cap height keeps every baseline at the same height.',
      })),
  );
}

let panelRefs = null;
let searchQuery = '';
const TABS = [['dice', 'Dice'], ['numbers', 'Numbers'], ['surface', 'Surface']];
// Old tab names (saved in projects and this browser) and where they went.
const TAB_MOVED = { set: 'dice', shape: 'dice', layout: 'numbers', output: 'dice' };
// Per-die override groups, one per section (each has its own "Reset to Set").
const FONT_KEYS = ['fontKey', 'tracking', 'kerning', 'strokeAdjust'];
const ENGRAVE_KEYS = ['style', 'depth', 'draftAngle', 'engraveStyle', 'vAngle', 'outlineWidth', 'balance'];
const BORDER_KEYS = ['border', 'borderWidth', 'borderGap', 'borderInset', 'borderClearance'];

function showTab(tab) {
  settings.panelTab = tab;
  for (const pane of document.querySelectorAll('#controls .pane')) pane.hidden = !searchQuery && pane.dataset.tab !== tab;
  for (const b of document.querySelectorAll('#tabs button')) {
    const on = b.dataset.tab === tab && !searchQuery;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  }
  try { localStorage.setItem('dicemaster.tab', tab); } catch { /* ignore */ }
}

function buildPanel() {
  const root = $('#controls');
  root.innerHTML = '';
  settings.panelTab = TAB_MOVED[settings.panelTab] || settings.panelTab;
  if (!TABS.some(([t]) => t === settings.panelTab)) {
    let saved = null;
    try { saved = localStorage.getItem('dicemaster.tab'); } catch { /* ignore */ }
    saved = TAB_MOVED[saved] || saved;
    settings.panelTab = TABS.some(([t]) => t === saved) ? saved : 'dice';
  }
  // In "This Die" scope, keep the override markers current as values change.
  const onChange = () => { rebuild(); if (settings.editScope === 'die') queueMicrotask(refreshOverrideUI); };

  settings.overrides ||= {};
  const ov = settings.overrides;
  const dieScope = settings.editScope === 'die' && settings.dice.length > 1;
  const S = dieScope ? scoped(settings, ov, OVERRIDABLE) : settings;
  const LAY = dieScope ? scoped(settings.layout, ov.layout ||= {}) : settings.layout;
  renderScopeStrip();

  // ---------------------------------------------------------------- Set --
  const [dSet, bSet] = section('Dice in this set');
  renderSet(bSet);
  const [dPre, bPre] = section('Style presets', false);
  presetsPanel().renderPresets(bPre, dieScope);

  // -------------------------------------------------------------- Shape --
  const [dDie, bDie] = section(`Die: ${dieName(activeEntry())}`);
  const [dEdge, bEdge] = section('Edges');
  bDie.append(
    select(settings, 'type', Object.entries(DICE).map(([k, d]) => [k, d.name]), {
      label: 'Type',
      onChange: () => {
        settings.size = DICE[settings.type].defaultSize;
        settings.labels = null;
        settings.faceOverrides = {};
        selectFace(null);
        fitNext = settings.viewMode !== 'set';
        syncActive();
        buildPanel(); rebuild();
      },
    }),
    withMeasure(num(settings, 'size', { label: `Size (${DICE[settings.type].sizeMeaning})`, min: 8, max: 60, step: 0.5, unit: 'mm',
      // The shape's other lengths are shown in mm too, so they follow the size.
      onChange: () => { onChange(); refreshShapeLengths(); } }), 'size'),
  );
  bEdge.append(seg(S, 'edges', [['sharp', 'Sharp'], ['rounded', 'Rounded'], ['chamfer', 'Chamfered']], {
    label: 'Edges', onChange: () => { buildPanel(); rebuild(); } }));
  if (S.edges === 'sharp') {
    bEdge.append(check(S, 'bumpers', {
      label: 'Bumpers', onChange: () => { buildPanel(); rebuild(); },
      hint: 'A thin rounded bead along every edge, standing out from the faces, with a small cap where beads meet at a corner. Print the master with its supports on the bumpers, then sand the faces flat: the bumpers take the support marks and the resin rounding, and the edges come out crisp.',
    }));
  }
  // One height for every die that has bumpers, shown while any of them does.
  const bumpersInSet = settings.dice.some((d) => {
    if (d.id === settings.activeDie) return S.bumpers && S.edges === 'sharp';
    const o = overridesOf(d);
    return (o.bumpers ?? settings.bumpers) && (o.edges ?? settings.edges) === 'sharp';
  });
  if (bumpersInSet) {
    bEdge.append(num(settings, 'bumperSize', { label: 'Bumper Height (Whole Set)', min: 0.2, max: 1, step: 0.05, unit: 'mm', onChange: () => rebuild(),
      hint: 'How far the beads stand out from the faces on every die with bumpers, which is also how much you sand off. Bigger bumpers protect the edges better; smaller ones are quicker to sand. The same on every die, so a set sands down evenly.' }));
    if (settings.showBumpers === false) bEdge.append(Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'Bumpers are hidden in the preview (⚙ Preferences) but still in exported files.' }));
  }
  if (S.edges === 'chamfer') {
    bEdge.append(num(S, 'chamfer', { label: 'Chamfer size', min: 0.1, max: 3, step: 0.05, unit: 'mm', onChange,
      hint: 'Width of the 45°-style bevel on each face along every edge. Faces stay flat and in place; margins are measured from where the bevel starts.' }));
  }
  if (S.edges === 'rounded' || !S.edges) {
    const rf = num(S, 'rounding', { label: 'Edge radius', min: 0.1, max: 4, step: 0.05, unit: 'mm', onChange,
      hint: 'True constant-radius fillet. Type any value; the slider covers common sizes. Faces stay flat and in place, and margins are measured from where the flat ends.' });
    const hintEl = document.createElement('span');
    hintEl.className = 'muted small'; hintEl.id = 'roundingHint';
    if (lastRoundingMax) hintEl.textContent = `Up to ${len(lastRoundingMax * 0.9)} for this die (flats shrink as the radius grows).`;
    rf.appendChild(hintEl);
    bEdge.append(rf);
  }
  if (['d10', 'd00', 'd14', 'd16'].includes(settings.type)) {
    const n = { d14: 7, d16: 8 }[settings.type] || 5;
    bDie.append(shapeLength('d10Height', (h) => trapezoHeight(h, n), { label: 'Height (Tip to Tip)', min: 1.1, max: 2.6, onChange,
      hint: `Distance from the top point to the bottom point. Size stays the distance across faces, so a taller die gets pointier. The standard shape is ${len(settings.size * trapezoHeight(1.809, n))} at this size.` }));
  }
  if (settings.type === 'd8') {
    settings.d8Height ??= 1;
    bDie.append(shapeLength('d8Height', (h) => Math.sqrt(2 * h * h + 1), { label: 'Height (Tip to Tip)', min: 0.7, max: 2.2, onChange,
      hint: `Distance from the top point to the bottom point. The standard D8 is ${len(settings.size * Math.sqrt(3))} at this size; taller makes a pointier die. All eight faces stay the same shape, so it stays fair. Size is still the distance across faces.` }));
  }
  if (settings.type === 'd4') {
    bDie.append(select(settings, 'd4Style', [
      ['vertex', 'Numbers at Corners (Read the Top)'],
      ['edge', 'Numbers at Edges (Read the Bottom)'],
      ['face', 'One Number per Face'],
    ], {
      label: 'D4 Numbering', onChange: () => { selectFace(null); buildPanel(); rebuild(); },
      hint: 'Corners: the number at the top point is the roll. Edges: the number along the bottom edge of each visible face is the roll. One per face: the number on the face that lands down (or up) is the roll.' }));
  }
  if (settings.type === 'dbarrel') {
    settings.barrelSides ??= 6;
    bDie.append(num(settings, 'barrelSides', { label: 'Number of sides', min: 3, max: 20, step: 1, unit: '', onChange: () => {
      settings.labels = null; settings.faceOverrides = {}; selectFace(null); onChange(); },
      hint: 'How many numbered faces run along the barrel. Changing it renumbers the faces.' }));
  }
  if (settings.type === 'd2') {
    settings.coinThickness ??= 0.16;
    bDie.append(shapeLength('coinThickness', (t) => t, { label: 'Thickness', min: 0.04, max: 0.5, onChange,
      hint: 'How thick the coin is, face to face.' }));
  }
  if (settings.type === 'd7') {
    settings.prismHeight ??= 0.62;
    bDie.append(shapeLength('prismHeight', (t) => t, { label: 'Height', min: 0.2, max: 1.5, onChange,
      hint: `Distance between the two pentagon ends. About ${len(settings.size * 0.62)} at this size lands on an end about as often as on each side (it varies with the surface).` }));
  }
  if (['d4crystal', 'd3', 'dbarrel'].includes(settings.type)) {
    settings.crystalLength ??= 2.6;
    settings.crystalTip ??= 0.5;
    bDie.append(shapeLength('crystalLength', (t) => t, { label: 'Length', min: 1.6, max: 4, onChange,
      hint: 'Overall length, tip to tip.' }));
    bDie.append(shapeLength('crystalTip', (t) => t, { label: 'Tip Height', min: 0.05, max: 1.5, onChange,
      hint: 'Height of each pointed (un-numbered) end. Taller tips shorten the numbered faces; overall length stays the same.' }));
  }


  // ------------------------------------------------------------ Numbers --
  const [dTxt, bTxt] = section('Font & text');
  const tagFor = (f) => (f.source === 'local' ? ' · installed' : f.source === 'saved' || f.source === 'upload' ? ' · saved' : '');
  const fontSel = select(S, 'fontKey', [...BUILTIN_FONTS, ...customFonts].map((f) => [f.key, `${f.name}${tagFor(f)}`]), {
    label: 'Font', onChange: () => loadFont(S.fontKey).then(onChange),
  });
  const up = document.createElement('input');
  up.type = 'file'; up.accept = FONT_EXTS.map((e) => `.${e}`).join(','); up.id = 'fontUpload';
  up.onchange = () => { const f = up.files[0]; up.value = ''; if (f) addFontFile(f); };
  const upLbl = document.createElement('label');
  upLbl.className = 'upload';
  upLbl.textContent = 'Upload font file (.ttf .otf .woff .ttc), or drop it anywhere';
  upLbl.appendChild(up);
  bTxt.append(
    fontSel, upLbl, facePicker(), savedFontList(), localFontPicker(),
    num(S, 'tracking', { label: 'Letter spacing', min: -0.3, max: 0.6, step: 0.01, unit: 'cap', onChange,
      hint: 'Extra space between characters, as a fraction of character height. Measured between glyph advances, after kerning.' }),
    num(S, 'strokeAdjust', { label: 'Stroke weight', min: -0.3, max: 0.3, step: 0.01, unit: 'mm', onChange,
      hint: 'Grow (+) or shrink (−) glyph outlines. Helps thin fonts survive printing.' }),
    // Whole set (never per die), so it reads the same on every die.
    select(settings, 'orientationMark', [['underline', 'Underline'], ['dot', 'Dot'], ['none', 'None']], {
      label: 'Upright Marker (Whole Set)', onChange: () => { buildPanel(); rebuild(); },
      hint: 'A mark under or beside a number that shows which way is up. The dot is the font\'s own period, and the underline matches the font\'s underline thickness. It applies to every die in the set; the Glyphs table can still change it for one value.' }),
    ...(settings.orientationMark === 'dot' ? [num(settings, 'dotScale', { label: 'Dot Size', min: 0.75, max: 3, step: 0.05, unit: '× stroke', onChange: () => rebuild(),
      hint: 'How wide the dot is, compared with the thickness of the numbers\' strokes, so it looks right in any font (some fonts draw a tiny period). 1.25× is a little bolder than the strokes, like a typical period. It keeps the shape of the font\'s period and sits on the baseline.' })] : []),
    ...(settings.orientationMark === 'none' ? [] : [seg(settings, 'orientationMarkOn', [['ambiguous', '6 / 9 Only'], ['all', 'Every Number']], {
      label: 'Mark', onChange: () => rebuild(),
      hint: '6 / 9 Only: just the numbers that read as another number upside down (6 and 9; on a D100 also pairs like 16 and 91).\nEvery Number: all of them, so every face shows which way is up. Faces with several numbers (like D4 corners) are left unmarked.' })]),
    advanced('font',
      check(S, 'kerning', { label: 'Use font kerning', onChange })),
  );
  const [dGly, bGly] = section('Glyphs (whole set)', false, 'One place to set what every value shows across the whole set: text, an image, a 6/9 marker or a size.');
  renderGlyphs(bGly);
  const [dImg, bImg] = section('Images', Object.keys(settings.graphics).length > 0);
  renderImages(bImg);

  // ------------------------------------------------------------ Surface --
  const [dEng, bEng] = section('Engraving');
  bEng.append(
    seg(S, 'style', [['engrave', 'Engrave'], ['emboss', 'Emboss']], { label: 'Style', onChange: () => { buildPanel(); rebuild(); } }),
    num(S, 'depth', { label: S.style === 'emboss' ? 'Height' : 'Depth', min: 0.1, max: 2, step: 0.05, unit: 'mm', onChange }),
    select(S, 'engraveStyle', [['standard', 'Solid'], ['vgroove', 'V-Groove (Chiseled)'], ['outline', 'Outline (Hollow)']], {
      label: 'Engraving style', onChange: () => { buildPanel(); rebuild(); },
      hint: 'Solid: flat floor (or flat top). V-Groove: walls slope until they meet, like a hand-cut chisel or V-bit; wide strokes go deeper, capped at the depth. Outline: only a band around each character\'s edge.' }),
    ...(S.engraveStyle === 'vgroove' ? [num(S, 'vAngle', { label: 'Wall angle', min: 10, max: 60, step: 1, unit: '°', onChange,
      hint: 'Angle of each groove wall from vertical. 30° matches a 60° V-bit; 45° a 90° bit. Larger angles make shallower grooves. Slower to build than solid engraving.' })] : []),
    ...(S.engraveStyle === 'outline' ? [num(S, 'outlineWidth', { label: 'Outline width', min: 0.1, max: 1.5, step: 0.05, unit: 'mm', onChange,
      hint: 'Width of the band traced inside each character outline.' })] : []),
    ...(S.engraveStyle === 'vgroove' ? [] : [num(S, 'draftAngle', { label: 'Draft angle', min: 0, max: 45, step: 0.5, unit: '°', onChange,
      hint: 'Tapers the walls of engravings (narrower at the floor) or embossing (narrower at the top). The outline on the face surface stays exactly as laid out. Helps paint-fill, cleaning, and resin/mold release.' })]),
  );
  const [dBorder, bBorder] = section('Face border', !!(S.border && S.border !== 'none'));
  bBorder.append(
    select(S, 'border', [['none', 'None'], ['line', 'Single Line'], ['double', 'Double Line']], {
      label: 'Border', onChange: () => { buildPanel(); rebuild(); },
      hint: 'A ring that follows the edge of every numbered face, engraved or embossed like the numbers. Labels automatically keep clear of it.' }),
    ...(S.border && S.border !== 'none' ? [
      num(S, 'borderWidth', { label: 'Line width (stroke)', min: 0.1, max: 2, step: 0.05, unit: 'mm', onChange,
        hint: 'Thickness of each border line. Engraved or embossed to the same depth as the numbers.' }),
      ...(S.border === 'double' ? [num(S, 'borderGap', { label: 'Gap between lines', min: 0.05, max: 3, step: 0.05, unit: 'mm', onChange,
        hint: 'Space between the outer and inner line of a double border.' })] : []),
      num(S, 'borderInset', { label: 'Distance from edge', min: 0, max: 4, step: 0.05, unit: 'mm', onChange,
        hint: 'From the edge of the flat face (where rounding or bevel ends) to the outside of the border. With sharp edges, engraved borders move in as far as needed to keep solid material inside each edge.' }),
      num(S, 'borderClearance', { label: 'Space to numbers', min: 0, max: 3, step: 0.05, unit: 'mm', onChange,
        hint: 'Numbers stay at least this far inside the border. Larger values make the numbers smaller.' }),
    ] : []),
  );
  // The option that evens out volume belongs with depth; the report is its own page.
  bEng.append(check(S, 'balance', {
    label: 'Even out engraving volume (balance)', onChange,
    hint: 'Faces with more ink (like "20") are cut a little shallower and faces with less (like "1") a little deeper, so every face removes about the same volume and the center of mass stays in the middle. Depth varies between half and one and a half times the set depth. Not used with V-grooves, which set their own depth. The Balance page shows the result for every die.',
  }));
  const toBal = document.createElement('button');
  toBal.type = 'button'; toBal.className = 'link'; toBal.textContent = 'See the Balance Page';
  toBal.onclick = () => setPage('balance');
  bEng.append(toBal);
  // Drawings and pictures are made and adjusted on the Graphics page; here, just what's on this die.
  const [dGfx, bGfx] = section('Graphics', true, 'Drawings and pictures are made and adjusted on the Graphics page.');
  renderGraphicsSummary(bGfx);

  // ------------------------------------------------------------- Layout --
  const [dLay, bLay] = section('Placement & scaling');
  layoutControls(LAY, onChange, bLay);
  const [dFace, bFace] = section('Faces', true, 'Click a face on the die, or a number below, to edit it: its text or image, and its own placement and size. The editor opens beside the 3D view.');
  bFace.innerHTML = '<div id="faceChips" class="chips"></div><button type="button" id="resetFaces" class="link">Reset All Face Edits</button>';
  $('#resetFaces', bFace).onclick = () => { settings.labels = null; settings.faceOverrides = {}; selectFace(null); rebuild(); };

  // --------------------------------------------------------------- Cores --
  const [dCore, bCore] = section('Blank cores', !!settings.core.enabled);
  const coreChanged = () => { viewer.setShowCore(!!(settings.showCore && settings.core.enabled)); rebuild(); };
  bCore.append(check(settings.core, 'enabled', {
    label: 'Make a blank core for every die',
    hint: 'A blank die of the same shape, shrunk to sit inside the numbers. The numbered dice stay solid; cores are exported separately from the Export menu.',
    onChange: () => { if (settings.core.enabled) settings.showCore ??= true; buildPanel(); coreChanged(); },
  }));
  if (settings.core.enabled) {
    const coreColor = colorWheel(settings.coreColor || '#d9a441', (c) => { settings.coreColor = c; viewer.setCoreColor(c); save(); }, { label: 'Core color' });
    bCore.append(
      num(settings.core, 'offset', { label: 'Offset from number backs', min: 0.2, max: 5, step: 0.05, unit: 'mm', onChange: coreChanged,
        hint: 'Distance from the bottom of the engraved numbers (or from the surface under embossed numbers) to the core. This is the thinnest wall of the numbered die.' }),
      check(settings, 'showCore', { label: 'X-ray preview (see core inside)', onChange: () => { viewer.setShowCore(!!(settings.showCore && settings.core.enabled)); save(); } }),
      field('Core color (preview only)', coreColor),
    );
    bCore.append(Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'Export cores from the Export menu (Blank Cores).' }));
  }


  const groups = {
    dice: [dSet, dDie, dEdge, dPre, dCore],
    numbers: [dTxt, dLay, dFace, dGly, dImg],
    surface: [dEng, dBorder, dGfx],
  };
  for (const [tab, title] of TABS) {
    const pane = document.createElement('div');
    pane.className = 'pane'; pane.dataset.tab = tab;
    pane.setAttribute('role', 'tabpanel');
    pane.innerHTML = `<h3 class="pane-title">${title}</h3>`;
    pane.append(...groups[tab]);
    root.append(pane);
  }
  const none = document.createElement('p');
  none.className = 'muted search-none'; none.textContent = 'No settings match.';
  root.append(none);

  const tabs = $('#tabs');
  tabs.innerHTML = '';
  for (const [tab, title] of TABS) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.tab = tab; b.textContent = title;
    b.setAttribute('role', 'tab');
    b.onclick = () => { if (searchQuery) clearSearch(); showTab(tab); $('.side').scrollTop = 0; };
    tabs.append(b);
  }
  showTab(settings.panelTab);

  balancePage?.render();
  panelRefs = {
    dieScope,
    groups: [
      { body: bEdge, keys: EDGE_KEYS }, { body: bTxt, keys: FONT_KEYS }, { body: bEng, keys: ENGRAVE_KEYS },
      { body: bBorder, keys: BORDER_KEYS },
      { body: bLay, keys: Object.keys(DEFAULT_LAYOUT), layout: true },
    ],
  };
  refreshOverrideUI();
  $('#projectName').value = settings.projectName || '';
  renderExportButtons();
  if (!document.getElementById('prefsPop')?.hidden) renderPrefs(); // keep it in step after undo etc.
  renderFaceChips();
  renderFaceEditor();
  if (searchQuery) applySearch();
  if (drawPage?.active) drawPage.refresh();
}

// ------------------------------------------------------- shape lengths --
// Shape proportions are stored relative to the die's size (so resizing keeps
// the shape), but shown and typed as lengths in mm: size × ratio(value).
/** Tip-to-tip height of an n-gonal trapezohedron (D10 family), per unit of distance across faces. */
function trapezoHeight(h, n = 5) {
  const c36 = Math.cos(Math.PI / n), c = (h * (1 - c36)) / (1 + c36);
  // Plane of one kite: the top point and the two ring corners beside it.
  const e = [1, 0, c - h], f = [Math.cos((2 * Math.PI) / n), Math.sin((2 * Math.PI) / n), c - h];
  const nn = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
  const ri = Math.abs(nn[2] * h) / Math.hypot(...nn);
  return h / ri;
}
function shapeLength(key, ratio, { min, max, label, hint, onChange }) {
  const mm = (v) => settings.size * ratio(v);
  // Invert the (increasing) ratio by bisection.
  const fromMm = (L) => {
    let lo = min, hi = max;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (mm(m) < L) lo = m; else hi = m; }
    return (lo + hi) / 2;
  };
  const proxy = {};
  Object.defineProperty(proxy, key, {
    get: () => Number(mm(settings[key]).toFixed(2)),
    set: (v) => { settings[key] = Number(fromMm(v).toFixed(5)); },
  });
  const lo = Math.ceil(mm(min) * 10) / 10, hi = Math.floor(mm(max) * 10) / 10;
  const el = num(proxy, key, { label, hint, min: lo, max: hi, step: 0.1, unit: 'mm', onChange });
  el.classList.add('shape-length');
  withMeasure(el, key === 'crystalTip' ? 'tip' : 'height');
  el.remake = () => shapeLength(key, ratio, { min, max, label, hint, onChange });
  return el;
}
// Hovering (or focusing) Size or a shape length shows a drawing of what it measures.
let measurePop = null, measureFor = null;
function withMeasure(el, kind) {
  if (!matchMedia('(hover: hover)').matches) return el;
  const show = () => { measureFor = { el, kind }; drawMeasure(); };
  const hide = () => { if (measureFor?.el === el && !el.matches(':hover') && !el.contains(document.activeElement)) { measureFor = null; measurePop?.classList.remove('on'); } };
  el.addEventListener('mouseenter', show);
  el.addEventListener('focusin', show);
  el.addEventListener('mouseleave', hide);
  el.addEventListener('focusout', () => setTimeout(hide));
  el.addEventListener('input', () => queueMicrotask(drawMeasure));
  el.addEventListener('change', () => queueMicrotask(drawMeasure));
  return el;
}
function drawMeasure() {
  if (!measureFor) return;
  let { el } = measureFor;
  if (!el.isConnected) {
    // Remade after a size change: follow the field with the same key.
    el = document.querySelector(`#controls [data-key="${el.dataset.key}"]`);
    if (!el) return;
    measureFor.el = el;
  }
  let geo;
  try { geo = buildDie(settings.type, { ...settings, rounding: 0 }); } catch { return; }
  const d = measureDiagram(geo, settings.type, measureFor.kind, { tip: (settings.crystalTip ?? 0.5) * settings.size, fmt: (v) => len(v) });
  if (!d) return;
  if (!measurePop) { measurePop = document.createElement('div'); measurePop.className = 'measure-pop'; measurePop.setAttribute('aria-hidden', 'true'); document.body.append(measurePop); }
  measurePop.innerHTML = `${d.svg}<div class="measure-cap">${escapeHtml(d.caption)}</div>`;
  const side = $('.side').getBoundingClientRect(), r = el.getBoundingClientRect();
  measurePop.style.left = `${side.right + 10}px`;
  measurePop.style.top = `${Math.max(8, Math.min(innerHeight - measurePop.offsetHeight - 8, r.top - 40))}px`;
  measurePop.classList.add('on');
}
/** After a size change, show the shape lengths for the new size (in place, so a dragged slider keeps working). */
function refreshShapeLengths() {
  for (const el of document.querySelectorAll('#controls .shape-length')) el.replaceWith(el.remake());
}

// ------------------------------------------------------------- search ----
/** Show only the settings whose label or help mentions the query, across all tabs. */
function applySearch() {
  const q = searchQuery.trim().toLowerCase();
  const root = $('#controls');
  root.classList.toggle('searching', !!q);
  root.classList.remove('no-results');
  for (const el of root.querySelectorAll('.search-hide')) el.classList.remove('search-hide');
  showTab(settings.panelTab);
  if (!q) return;
  let any = false;
  const textOf = (el) => `${el.textContent} ${[...el.querySelectorAll('[data-hint]')].map((x) => x.dataset.hint).join(' ')}`.toLowerCase();
  for (const pane of root.querySelectorAll('.pane')) {
    let paneHit = false;
    for (const d of pane.querySelectorAll(':scope > details')) {
      const title = d.querySelector(':scope > summary').textContent.toLowerCase();
      const body = d.querySelector(':scope > .body');
      const titleHit = title.includes(q);
      let hit = titleHit;
      for (const child of body.children) {
        if (child.classList.contains('adv')) {
          let advHit = false;
          for (const c of child.querySelector('.adv-body').children) {
            const ok = titleHit || textOf(c).includes(q);
            c.classList.toggle('search-hide', !ok);
            advHit ||= ok;
          }
          child.classList.toggle('search-hide', !advHit);
          if (advHit) child.open = true;
          hit ||= advHit;
        } else {
          const ok = titleHit || textOf(child).includes(q);
          child.classList.toggle('search-hide', !ok);
          hit ||= ok;
        }
      }
      d.classList.toggle('search-hide', !hit);
      if (hit) d.open = true;
      paneHit ||= hit;
    }
    pane.classList.toggle('search-hide', !paneHit);
    any ||= paneHit;
  }
  root.classList.toggle('no-results', !any);
}
function clearSearch() {
  searchQuery = '';
  $('#settingsSearch').value = '';
  buildPanel(); // restores each section's own open/closed state
}

/** Sticky strip: which die you're on, and whether edits go to the set or just this die. */
function renderScopeStrip() {
  const el = $('#scopeStrip');
  el.innerHTML = '';
  const multi = settings.dice.length > 1;
  if (!multi && settings.editScope === 'die') settings.editScope = 'set';
  const row = document.createElement('div');
  row.className = 'scope-row';
  const lbl = document.createElement('span');
  lbl.className = 'lbl'; lbl.textContent = 'Editing';
  row.append(lbl);
  if (multi) {
    const scope = document.createElement('select');
    scope.className = 'scope-select';
    scope.setAttribute('aria-label', 'Apply changes to');
    scope.innerHTML = `<option value="set">Whole Set</option><option value="die">Only ${escapeHtml(dieName(activeEntry()))}</option>`;
    scope.value = settings.editScope || 'set';
    scope.title = 'Whole Set: font, engraving, edges and placement changes apply to every die (except settings a die overrides). Only this die: changes apply to the selected die alone.';
    scope.onchange = () => { settings.editScope = scope.value; buildPanel(); save(); };
    const dieSel = document.createElement('select');
    dieSel.className = 'die-select';
    dieSel.setAttribute('aria-label', 'Die');
    dieSel.innerHTML = settings.dice.map((d) => `<option value="${d.id}">${escapeHtml(dieName(d))}</option>`).join('');
    dieSel.value = settings.activeDie;
    dieSel.onchange = () => activateDie(dieSel.value);
    const dot = document.createElement('span'); dot.className = 'muted'; dot.textContent = '·';
    row.append(scope, dot, dieSel);
  } else {
    const name = document.createElement('strong');
    name.textContent = dieName(activeEntry());
    row.append(name);
  }
  el.append(row);
  el.classList.toggle('die-scope', settings.editScope === 'die' && multi);
  if (settings.editScope === 'die' && multi) {
    const p = document.createElement('p');
    p.className = 'muted small scope-note';
    el.append(p);
  }
}

const EDGE_KEYS = ['edges', 'rounding', 'chamfer'];
const overrideCount = (o) => Object.keys(o || {}).filter((k) => k !== 'layout').length + Object.keys(o?.layout || {}).length;

/** Re-mark overrides in the current panel (idempotent). */
function refreshOverrideUI() {
  if (!panelRefs) return;
  for (const el of document.querySelectorAll('#controls .reset-set, #controls .own-note')) el.remove();
  for (const el of document.querySelectorAll('#controls .overridden')) el.classList.remove('overridden');
  markOverrides({ ...panelRefs, ov: settings.overrides || {} });
  // Chip dot and scope-bar summary for the active die.
  const n = overrideCount(settings.overrides);
  const chip = document.querySelector('.die-chip.on strong');
  if (chip) {
    chip.querySelector('i.own')?.remove();
    if (n) chip.insertAdjacentHTML('beforeend', ' <i class="own" title="Has its own settings">•</i>');
  }
  // Dot on tabs holding this die's own values.
  for (const b of document.querySelectorAll('#tabs button')) {
    const pane = document.querySelector(`#controls .pane[data-tab="${b.dataset.tab}"]`);
    b.classList.toggle('own', !!pane?.querySelector('.overridden'));
  }
  const note = document.querySelector('#scopeStrip .scope-note');
  if (note) {
    note.textContent = n
      ? `${dieName(activeEntry())} has its own value for ${n} setting${n > 1 ? 's' : ''} (marked •). Other dice follow the set.`
      : `Changes now apply to ${dieName(activeEntry())} only.`;
  }
}

/** Dot overridden fields; add "Reset to Set" links; note dice with their own values. */
function markOverrides({ dieScope, ov, groups }) {
  const sections = groups.map(({ body, keys, layout }) => (layout
    ? [body, keys, ov.layout || {}, (o) => { delete o.layout; }]
    : [body, keys, ov, (o) => keys.forEach((k) => delete o[k])]));
  for (const [body, keys, src, clear] of sections) {
    if (dieScope) {
      let count = 0;
      for (const el of body.querySelectorAll('[data-key]')) {
        if (el.closest('#faceEditor')) continue;
        if (keys.includes(el.dataset.key) && el.dataset.key in src && !el.classList.contains('overridden')) { el.classList.add('overridden'); count++; }
      }
      if (count) {
        const reset = document.createElement('button');
        reset.type = 'button'; reset.className = 'link reset-set';
        reset.textContent = `Reset to Set (${count})`;
        reset.title = 'Make this die follow the set again for the settings in this section';
        reset.onclick = () => { clear(ov); buildPanel(); rebuild(); };
        body.prepend(reset);
      }
    } else {
      // Whole-set editing: say which dice keep their own values here.
      syncActive();
      const who = settings.dice.filter((d) => {
        const o = d.overrides || {};
        return keys.some((k) => (src === ov ? k in o : k in (o.layout || {})));
      }).map(dieName);
      if (who.length) {
        const p = document.createElement('p');
        p.className = 'muted small own-note';
        p.textContent = `${who.join(', ')} ${who.length > 1 ? 'have their' : 'has its'} own values for some of these (pick that die and “Only” under Editing to see them).`;
        body.prepend(p);
      }
    }
  }
}

function renderSet(body) {
  body.append(seg(settings, 'viewMode', [['single', 'This die'], ['set', 'Whole set']], {
    label: 'View', onChange: () => setViewMode(settings.viewMode),
  }));
  const list = document.createElement('div');
  list.className = 'dice-list';
  for (const d of settings.dice) {
    const chip = document.createElement('div');
    chip.className = `die-chip${d.id === settings.activeDie ? ' on' : ''}`;
    const b = document.createElement('button');
    b.type = 'button';
    const entry = d.id === settings.activeDie ? settings : d;
    const own = overrideCount(entry.overrides);
    b.innerHTML = `<strong>${escapeHtml(dieName(d))}${own ? ' <i class="own" title="Has its own settings">•</i>' : ''}</strong><span>${len(entry.size, entry.size % 1 ? 1 : 0)}</span>`;
    b.title = `Edit ${dieName(d)}`;
    b.onclick = () => activateDie(d.id);
    chip.appendChild(b);
    if (settings.dice.length > 1) {
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'x'; x.textContent = '×'; x.title = `Remove ${dieName(d)}`;
      x.onclick = () => removeDie(d.id);
      chip.appendChild(x);
    }
    list.appendChild(chip);
  }
  body.appendChild(list);
  const row = document.createElement('div');
  row.className = 'row';
  const add = document.createElement('select');
  add.innerHTML = '<option value="">Add a Die…</option>' + Object.entries(DICE).map(([k, d]) => `<option value="${k}">${d.name}</option>`).join('');
  add.onchange = () => { if (add.value) addDice([add.value]); };
  const dup = document.createElement('button');
  dup.type = 'button'; dup.className = 'link'; dup.textContent = `Duplicate ${dieName(activeEntry())}`;
  dup.onclick = () => duplicateDie(settings.activeDie);
  row.append(add, dup);
  body.appendChild(row);
  const missing = STANDARD_SET.filter((t) => !settings.dice.some((d) => d.type === t));
  if (missing.length) {
    const std = document.createElement('button');
    std.type = 'button'; std.className = 'link';
    std.textContent = `Complete the standard set (add ${missing.join(', ')})`;
    std.onclick = () => addDice(missing);
    body.appendChild(std);
  }
  body.appendChild(check(settings, 'matchSet', {
    label: 'Match character height across the set',
    hint: 'Every die uses the same character height: the largest that fits on all of them. Applies to dice set to Fixed height with "Same size on all faces"; Fit to space always fills each face.',
    onChange: () => { rebuild(); },
  }));
}

/**
 * One table for every value in the set. An entry applies wherever that value
 * appears on any die; a face's own edits still win.
 */
function renderGlyphs(body) {
  syncActive();
  const rows = new Map(); // key -> { value, label, dice:Set }
  for (const d of settings.dice) {
    const die = buildDie(d.type, { size: d.size, d10Height: d.d10Height, d8Height: d.d8Height, rounding: 0 });
    for (const v of dieValues(die, d)) {
      const key = glyphKey(d.type, v);
      if (!rows.has(key)) rows.set(key, { value: v, label: d.type === 'd00' ? `${v}%` : v, dice: new Set(), pct: d.type === 'd00' });
      rows.get(key).dice.add(dieName(d));
    }
  }
  const sorted = [...rows.entries()].sort(([, a], [, b]) => (a.pct - b.pct) || (+a.value - +b.value) || a.value.localeCompare(b.value));
  const intro = document.createElement('p');
  intro.className = 'muted';
  intro.textContent = 'Change how each value looks on every die at once. Leave a field blank to keep the default. A face\'s own edits (Faces section) still take priority.';
  body.appendChild(intro);
  const table = document.createElement('div');
  table.className = 'glyph-table';
  table.innerHTML = '<span>Value</span><span>Show As</span><span>Image</span><span>Marker</span><span>Size</span>';
  const gIds = Object.keys(settings.graphics);
  const commit = (key, patch) => {
    const g = { ...(settings.glyphs[key] || {}), ...patch };
    for (const k of Object.keys(g)) if (g[k] === undefined || g[k] === '' || (k === 'scale' && g[k] === 1)) delete g[k];
    if (Object.keys(g).length) settings.glyphs[key] = g; else delete settings.glyphs[key];
    rebuild();
  };
  for (const [key, row] of sorted) {
    const g = settings.glyphs[key] || {};
    const v = document.createElement('span');
    v.className = 'glyph-value';
    v.textContent = row.label;
    v.title = `On ${[...row.dice].join(', ')}`;
    const t = document.createElement('input');
    t.type = 'text'; t.placeholder = row.value; t.value = g.text || '';
    t.disabled = !!g.graphic;
    t.oninput = () => commit(key, { text: t.value || undefined });
    const img = document.createElement('select');
    img.innerHTML = '<option value="">—</option>' + gIds.map((id) => `<option value="${id}">${escapeHtml(settings.graphics[id].name)}</option>`).join('');
    img.value = g.graphic || '';
    img.disabled = !gIds.length;
    img.title = gIds.length ? 'Use an imported image for this value' : 'Import an image in the Images section first';
    img.onchange = () => { commit(key, { graphic: img.value || undefined }); t.disabled = !!img.value; };
    const mk = document.createElement('select');
    mk.innerHTML = '<option value="">Auto</option><option value="none">None</option><option value="underline">Line</option><option value="dot">Dot</option>';
    mk.value = g.mark || '';
    mk.onchange = () => commit(key, { mark: mk.value || undefined });
    const sz = document.createElement('input');
    sz.type = 'number'; sz.min = 20; sz.max = 300; sz.step = 5; sz.value = Math.round((g.scale ?? 1) * 100);
    sz.title = 'Size relative to the other values, in %';
    sz.onchange = () => { const x = parseFloat(sz.value); if (x > 0) commit(key, { scale: x / 100 }); };
    table.append(v, t, img, mk, sz);
  }
  body.appendChild(table);
  if (Object.keys(settings.glyphs).length) {
    const rs = document.createElement('button');
    rs.type = 'button'; rs.className = 'link';
    rs.textContent = `Reset All Glyphs (${Object.keys(settings.glyphs).length} changed)`;
    rs.onclick = () => { settings.glyphs = {}; buildPanel(); rebuild(); };
    body.appendChild(rs);
  }
}

// ------------------------------------------------------------ font files --
const FONT_EXTS = ['ttf', 'otf', 'woff', 'woff2', 'ttc', 'otc'];
const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'];
let pendingFaces = null; // faces from a collection, waiting for the user to pick one

/** Upload or drop of a font file: single fonts apply at once; collections ask which face. */
async function addFontFile(file) {
  try {
    const faces = facesFromFile(await file.arrayBuffer());
    if (faces.length === 1) { await useFontFace(faces[0], 'upload'); return; }
    pendingFaces = { name: file.name, faces };
    openState.set('Font & text', true);
    settings.panelTab = 'numbers';
    buildPanel();
    setStatus('ok', `${file.name} holds ${faces.length} fonts: choose one under Numbers → Font & Text`);
  } catch (err) {
    setStatus('err', `Could not use ${file.name}: ${err.message}`);
  }
}

/** Make a face the current font and remember it in this browser. */
async function useFontFace(face, source) {
  const key = `upload:${face.postScriptName || face.fullName}`;
  fontBuffers.set(key, face.data);
  const existing = customFonts.find((f) => f.key === key);
  if (existing) existing.source = 'saved'; else customFonts.push({ key, name: face.fullName, source: 'saved' });
  settings.fontKey = key;
  pendingFaces = null;
  const stored = await rememberFont({ key, name: face.fullName, data: face.data, source });
  buildPanel(); rebuild();
  if (!stored) setStatus('ok', `Using ${face.fullName}. (This browser won't let DiceMaster remember it for next time, e.g. in a private window; save a project to keep it.)`);
}

/** Choose a face from an uploaded collection (.ttc/.otc). */
function facePicker() {
  const box = document.createElement('div');
  if (!pendingFaces) return box;
  box.className = 'face-picker';
  const sel = document.createElement('select');
  sel.size = Math.min(8, pendingFaces.faces.length);
  sel.innerHTML = pendingFaces.faces.map((f, i) => `<option value="${i}">${escapeHtml(f.fullName)}</option>`).join('');
  sel.onchange = () => useFontFace(pendingFaces.faces[+sel.value], 'upload');
  const cancel = document.createElement('button');
  cancel.type = 'button'; cancel.className = 'link'; cancel.textContent = 'Cancel';
  cancel.onclick = () => { pendingFaces = null; buildPanel(); };
  box.append(field(`Choose a font from ${escapeHtml(pendingFaces.name)}`, sel), cancel);
  return box;
}

/** Fonts remembered in this browser, with a way to forget them. */
function savedFontList() {
  const box = document.createElement('div');
  const saved = customFonts.filter((f) => f.source === 'saved');
  if (!saved.length) return box;
  const d = document.createElement('details');
  d.className = 'saved-fonts';
  d.innerHTML = `<summary class="muted small">${saved.length} Font${saved.length > 1 ? 's' : ''} Saved in This Browser</summary>`;
  for (const f of saved) {
    const row = document.createElement('div');
    row.className = 'row small';
    const name = document.createElement('span');
    name.textContent = f.name;
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'link danger'; x.textContent = 'Forget';
    x.onclick = async () => {
      await forgetFont(f.key);
      customFonts.splice(customFonts.indexOf(f), 1);
      fontBuffers.delete(f.key);
      if (settings.fontKey === f.key) { settings.fontKey = BUILTIN_FONTS[0].key; await loadFont(settings.fontKey); rebuild(); }
      buildPanel();
    };
    row.append(name, x);
    d.appendChild(row);
  }
  box.appendChild(d);
  return box;
}

let localFaces = null;
/** "Use a font installed on this computer" (Chrome/Edge desktop). */
function localFontPicker() {
  const box = document.createElement('div');
  box.className = 'local-fonts';
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'link';
  btn.textContent = 'Use a font installed on this computer';
  box.appendChild(btn);
  const render = () => {
    box.innerHTML = '';
    const filter = document.createElement('input');
    filter.type = 'search'; filter.placeholder = `Search ${localFaces.length} installed fonts…`;
    const sel = document.createElement('select');
    sel.size = 8;
    const fill = () => {
      const q = filter.value.trim().toLowerCase();
      const list = localFaces.filter((f) => !q || f.fullName.toLowerCase().includes(q)).slice(0, 400);
      sel.innerHTML = list.map((f) => `<option value="${escapeHtml(f.postscriptName)}">${escapeHtml(f.fullName)}</option>`).join('');
    };
    filter.oninput = fill;
    fill();
    sel.onchange = async () => {
      const face = localFaces.find((f) => f.postscriptName === sel.value);
      if (!face) return;
      try {
        setStatus('busy', `Loading ${face.fullName}…`);
        await useLocalFont(face);
        buildPanel(); rebuild();
      } catch (err) { setStatus('err', `Could not use ${face.fullName}: ${err.message}`); }
    };
    box.append(field('Installed fonts', filter), sel);
  };
  btn.onclick = async () => {
    if (!localFontsSupported()) {
      box.innerHTML = '<p class="muted small">This browser can\'t list installed fonts (Chrome and Edge on desktop can). Use "Upload font" with the font file instead: on Windows, fonts are in C:\\Windows\\Fonts; on macOS, open Font Book and choose Show in Finder.</p>';
      return;
    }
    try {
      localFaces ||= await listLocalFonts();
      if (!localFaces.length) throw new Error('no fonts were shared (permission denied?)');
      render();
    } catch (err) { setStatus('err', `Installed fonts unavailable: ${err.message}`); }
  };
  if (localFaces) render();
  return box;
}

async function useLocalFont(face) {
  const key = `local:${face.postscriptName}`;
  if (!fontBuffers.has(key)) fontBuffers.set(key, await loadLocalFont(face));
  if (!customFonts.some((f) => f.key === key)) customFonts.push({ key, name: face.fullName, source: 'local' });
  settings.fontKey = key;
}

function renderExportButtons() {
  const set = settings.dice.length > 1;
  $('#exportSet').hidden = !set;
  $('#emDieHead').textContent = set ? `This Die (${dieName(activeEntry())})` : 'This Die';
  const cores = $('#exportCores');
  cores.hidden = !settings.core?.enabled;
  cores.innerHTML = '';
  if (settings.core?.enabled) {
    cores.innerHTML = '<div class="em-head">Blank Cores</div>';
    const add = (text, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'menuitem'); b.textContent = text;
      b.onclick = () => { closeExportMenu(); fn(); };
      cores.append(b);
    };
    add(set ? `Core 3MF (${dieName(activeEntry())})` : 'Core 3MF', () => exportCore('3mf'));
    add(set ? `Core STL (${dieName(activeEntry())})` : 'Core STL', () => exportCore('stl'));
    add(set ? `Core STEP (${dieName(activeEntry())})` : 'Core STEP', () => exportCore('step'));
    if (set) {
      add('All Cores 3MF Plate', () => exportCores('3mf'));
      add('All Cores STLs (.zip)', () => exportCores('stl'));
      add('All Cores STEP', () => exportCores('step'));
    }
  }
}

// ------------------------------------------------------------ export menu --
function openExportMenu() {
  closeMenus();
  renderExportButtons();
  renderExportOptions();
  $('#exportMenu').hidden = false;
  $('#exportBtn').setAttribute('aria-expanded', 'true');
  $('#exportMenu button')?.focus();
}
function closeExportMenu() {
  $('#exportMenu').hidden = true;
  $('#exportBtn').setAttribute('aria-expanded', 'false');
}
$('#exportBtn').onclick = (e) => { e.stopPropagation(); if ($('#exportMenu').hidden) openExportMenu(); else closeExportMenu(); };
// Any choice in the menu closes it (the click handlers below still run).
$('#exportMenu').addEventListener('click', (e) => { if (e.target.closest('button')) closeExportMenu(); });
document.addEventListener('click', (e) => { if (!e.target.closest('.export-wrap')) closeExportMenu(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#exportMenu').hidden) { closeExportMenu(); $('#exportBtn').focus(); }
  else if (document.querySelector('.hint-pop')) document.querySelectorAll('.hint-pop').forEach((x) => x.remove());
  else if (selectedFace != null && !e.target.closest('input, textarea, select')) selectFace(null);
});

/** Export › Options: file detail and picture settings. */
function renderExportOptions() {
  const el = $('#exportOptsBody');
  el.innerHTML = '';
  settings.pictureWidth ??= '2400'; settings.pictureBg ??= 'transparent'; settings.pictureShape ??= 'view';
  const picSave = () => save();
  el.append(
    select(settings, 'pictureWidth', [['1200', '1200 px wide'], ['2400', '2400 px wide'], ['4000', '4000 px wide']], { label: 'Picture size', onChange: picSave }),
    select(settings, 'pictureBg', [['transparent', 'Transparent'], ['stage', 'Like the Preview'], ['white', 'White']], { label: 'Picture background', onChange: picSave }),
    select(settings, 'pictureShape', [['view', 'Same as the Preview'], ['fit', 'Cropped to the Dice'], ['square', 'Square, Cropped to the Dice']], { label: 'Picture shape', onChange: picSave }),
    num(settings, 'curveTolerance', { label: 'Curve tolerance', min: 0.001, max: 0.05, step: 0.001, unit: 'mm', onChange: () => rebuild(),
      hint: 'Max distance between true glyph curves and the mesh. Smaller = smoother, more triangles. Applies to the preview and every file.' }),
    num(settings, 'sphereDetail', { label: 'Edge detail', min: 2, max: 16, step: 1, unit: 'seg', onChange: () => rebuild(),
      hint: 'Segments across each rounded edge.' }),
    Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'Files are saved in millimeters.' }),
  );
}

// -------------------------------------------------- project & preferences --
// Small menus in the header. Clicking outside (or Escape) closes them.
const menus = [];
function closeMenus(except) {
  for (const m of menus) if (m.pop !== except && !m.pop.hidden) { m.pop.hidden = true; m.btn.setAttribute('aria-expanded', 'false'); }
}
function menu(btn, pop, render) {
  menus.push({ btn, pop });
  btn.onclick = (e) => {
    e.stopPropagation();
    const open = pop.hidden;
    closeMenus(); closeExportMenu();
    if (!open) return;
    render?.();
    pop.hidden = false; btn.setAttribute('aria-expanded', 'true');
  };
  pop.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeMenus(); });
}
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu-wrap, .cw-panel, .hint-pop')) closeMenus(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });

const prefsPop = $('#prefsPop');
/** Preferences: how the preview looks. Kept in this browser; not part of the design. */
function renderPrefs() {
  prefsPop.innerHTML = '<div class="em-head">Preferences</div>';
  const color = colorWheel(settings.color, (c) => { settings.color = c; viewer.setColor(c); save(); }, { label: 'Die color' });
  const ink = colorWheel(settings.ink || '#1f2a44', (c) => { settings.ink = c; viewer.setInk(c); save(); if (drawPage?.active) drawPage.refresh({ soft: true }); }, { label: 'Number color' });
  prefsPop.append(
    field('Die color', color),
    field('Number color (preview only)', ink),
    seg(settings, 'finish', [['painted', 'Painted'], ['plain', 'Unpainted']], { label: 'Finish', onChange: () => { viewer.setFinish(settings.finish); save(); },
      hint: 'Painted: cuts filled with the number color and the surface wiped clean, the usual way to finish dice. Picture cuts are shaded by depth, as paint pools deepest in the darkest parts.\nUnpainted: plain resin, so you can judge how the cuts read from their shadows alone.' }),
    check(settings, 'showOverlay', { label: 'Show margins & label bounds', onChange: () => { viewer.setOverlays(settings.showOverlay); save(); } }),
    check(settings, 'showBanana', { label: 'Banana for scale (Whole Set view)', onChange: () => { viewer.setBanana(settings.showBanana); save(); },
      hint: 'Lays an 18 cm banana under the dice in the Whole Set view, so you can see how big they really are. It also appears in pictures of the set.' }),
    check(settings, 'autoLookAtFace', { label: 'Turn to a face when selected', onChange: () => save(),
      hint: 'Selecting a face (chips or clicking the die) turns the view to look straight at it, numbers upright.' }),
    check(settings, 'showBumpers', { label: 'Show bumpers', onChange: () => { save(); buildPanel(); rebuild(); },
      hint: 'Off: the preview shows each die as it will be once the bumpers are sanded off. Exported files (STL, 3MF, STEP, whole-set exports) always include the bumpers.' }),
    check(settings, 'showWire', { label: 'Show wireframe', onChange: () => { viewer.setWireframe(settings.showWire); save(); } }),
    Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'These only change how the preview looks. Lengths: use the mm | in switch.' }),
  );
}
menu($('#prefsBtn'), prefsPop, renderPrefs);
menu($('#projectBtn'), $('#projectMenu'), () => renderStorage($('#storageBox')));
$('#openProject').addEventListener('change', () => closeMenus());

// ---------------------------------------------------------- settings search --
$('#settingsSearch').addEventListener('input', (e) => {
  const was = !!searchQuery;
  searchQuery = e.target.value;
  if (was && !searchQuery) { buildPanel(); return; }
  applySearch();
});
$('#settingsSearch').addEventListener('keydown', (e) => { if (e.key === 'Escape' && searchQuery) { e.stopPropagation(); clearSearch(); } });

function renderFaceChips() {
  const el = $('#faceChips');
  if (!el || !lastTexts.length) return;
  el.innerHTML = '';
  // Sorted by each face's default number, so "20" is easy to find.
  const order = lastTexts.map((_, i) => i).sort((a, b) => (+lastFaceNames[a] - +lastFaceNames[b]) || a - b);
  order.forEach((i) => {
    const t = lastTexts[i];
    const b = document.createElement('button');
    b.type = 'button';
    const multiD4 = settings.type === 'd4' && settings.d4Style !== 'face';
    b.textContent = lastContents[i]?.graphic ? '🖼' : multiD4 ? lastFaceNames[i] ?? `${i + 1}` : (t ?? lastFaceNames[i] ?? '·');
    if (t == null && !multiD4 && !lastContents[i]?.graphic) b.classList.add('blank');
    b.title = faceLabel(i);
    if (i === selectedFace) b.classList.add('on');
    if (settings.faceOverrides[i]) b.classList.add('edited');
    b.onclick = () => selectFace(i);
    el.appendChild(b);
  });
}

function selectFace(idx, { look = true } = {}) {
  const changed = idx !== selectedFace;
  selectedFace = idx;
  viewer.setSelected(idx);
  // Turn to face it (unless switched off in View).
  if (look && changed && idx != null && settings.autoLookAtFace !== false && settings.viewMode !== 'set') viewer.lookAtFace(idx);
  renderFaceChips();
  renderFaceEditor();
  refreshNet();
  const imgBody = document.querySelector('#imageUpload')?.closest('.body');
  if (imgBody) renderImages(imgBody);
}

function renderFaceEditor() {
  const el = $('#faceEditor');
  if (!el) return;
  el.innerHTML = '';
  $('#facePop').hidden = selectedFace == null;
  if (selectedFace == null) return;
  const i = selectedFace;
  const ov = settings.faceOverrides[i] ? { ...settings.faceOverrides[i] } : {};
  const commit = () => {
    const clean = Object.fromEntries(Object.entries(ov).filter(([, v]) => v !== undefined));
    if (Object.keys(clean).length) settings.faceOverrides[i] = clean;
    else delete settings.faceOverrides[i];
    rebuild();
  };
  const head = document.createElement('div');
  head.className = 'face-head';
  head.innerHTML = `<strong>${faceLabel(i)}</strong>`;
  const lookBtn = document.createElement('button');
  lookBtn.type = 'button'; lookBtn.className = 'link'; lookBtn.textContent = 'Look at Face';
  lookBtn.title = 'Turn the view to look straight at this face';
  lookBtn.onclick = () => viewer.lookAtFace(i);
  head.appendChild(lookBtn);
  const close = document.createElement('button');
  close.type = 'button'; close.className = 'link'; close.textContent = 'Done';
  close.onclick = () => selectFace(null);
  head.appendChild(close);
  el.appendChild(head);

  const gIds = Object.keys(settings.graphics);
  const content = { kind: ov.graphic && settings.graphics[ov.graphic] ? 'image' : 'text' };
  if (gIds.length) {
    el.appendChild(seg(content, 'kind', [['text', 'Text'], ['image', 'Image']], {
      label: 'Content',
      onChange: () => {
        ov.graphic = content.kind === 'image' ? (ov.graphic && settings.graphics[ov.graphic] ? ov.graphic : gIds[0]) : undefined;
        commit(); renderFaceEditor();
      },
    }));
  }
  if (content.kind === 'image') {
    const g = { id: ov.graphic };
    el.appendChild(select(g, 'id', gIds.map((id) => [id, settings.graphics[id].name]), {
      label: 'Image', onChange: () => { ov.graphic = g.id; commit(); },
    }));
  } else {
    if (!(settings.type === 'd4' && settings.d4Style !== 'face')) {
      const t = document.createElement('input');
      t.type = 'text'; t.value = ov.text ?? lastTexts[i] ?? '';
      t.oninput = () => { ov.text = t.value; commit(); };
      el.appendChild(field('Text', t, 'Any characters from the font. Leave empty for a blank face.'));
    }
    const m = { mark: ov.mark ?? 'auto' };
    el.appendChild(select(m, 'mark', [['auto', 'Automatic'], ['none', 'None'], ['underline', 'Underline'], ['dot', 'Dot']], {
      label: 'Marker', onChange: () => { ov.mark = m.mark === 'auto' ? undefined : m.mark; commit(); },
    }));
  }

  if (ov.relief?.id && settings.pictures?.[ov.relief.id]) {
    const p = document.createElement('div');
    p.className = 'face-head';
    p.innerHTML = `<span class="lbl">Picture · <b>${escapeHtml(settings.pictures[ov.relief.id].name)}</b>${ov.relief.number === 'replace' ? ' (instead of the number)' : ''}</span>`;
    const go = document.createElement('button');
    go.type = 'button'; go.className = 'link'; go.textContent = 'Edit on Graphics Page';
    go.onclick = () => openPictureOn(i);
    p.append(go);
    el.appendChild(p);
  } else {
    const go = document.createElement('button');
    go.type = 'button'; go.className = 'link'; go.textContent = 'Add a Picture to This Face…';
    go.title = 'Cut a photo or picture into this face (on the Graphics page)';
    go.onclick = () => openPictureOn(i);
    el.appendChild(go);
  }

  // Dragged / nudged position.
  const nudges = Object.entries(ov.nudge || {});
  const posRow = document.createElement('div');
  posRow.className = 'face-head';
  posRow.innerHTML = `<span class="lbl">${nudges.length
    ? `Position · <b>moved ${nudges.map(([, [x, y]]) => (inches() ? `${x >= 0 ? '+' : ''}${(x / INCH).toFixed(3)}, ${y >= 0 ? '+' : ''}${(y / INCH).toFixed(3)} in` : `${x >= 0 ? '+' : ''}${x.toFixed(2)}, ${y >= 0 ? '+' : ''}${y.toFixed(2)} mm`)).join('; ')}</b>`
    : 'Position · drag the number on the die, or use the arrow keys'}</span>`;
  if (nudgeLimited) {
    const tip = document.createElement('p');
    tip.className = 'muted small';
    tip.textContent = 'Held at the edge margin. Numbers sized "Fit to Space" fill the face; use Fixed Height, a smaller Fill, or a smaller margin to move them further.';
    el.appendChild(posRow); el.appendChild(tip);
  }
  if (nudges.length) {
    const rp = document.createElement('button');
    rp.type = 'button'; rp.className = 'link'; rp.textContent = 'Reset Position';
    rp.onclick = () => { delete ov.nudge; nudgeLimited = false; commit(); renderFaceEditor(); };
    posRow.appendChild(rp);
  }
  if (!posRow.parentNode) el.appendChild(posRow);

  const sc = { pct: Math.round((ov.scale ?? 1) * 100) };
  el.appendChild(num(sc, 'pct', { label: 'Size on this face', min: 20, max: 300, step: 5, unit: '%',
    hint: 'Relative to the other faces (100% = normal). Still never crosses the edge margin.',
    onChange: () => { ov.scale = sc.pct === 100 ? undefined : sc.pct / 100; commit(); } }));

  // Placement for this face. Only settings that differ from the global
  // placement are stored, so later global changes still flow through.
  const layoutKeys = Object.keys(DEFAULT_LAYOUT);
  const L = {};
  // A face starts from its die's placement (the set's, plus any die override).
  const baseLayout = { ...settings.layout, ...(settings.overrides?.layout || {}) };
  layoutKeys.forEach((k) => { L[k] = ov[k] ?? baseLayout[k]; });
  const diffCount = layoutKeys.filter((k) => k in ov).length;
  const ph = document.createElement('div');
  ph.className = 'face-head';
  ph.innerHTML = `<span class="lbl">Placement for This Face${diffCount ? ` · <b>${diffCount} custom</b>` : ' · same as die'}</span>`;
  if (diffCount) {
    const rs = document.createElement('button');
    rs.type = 'button'; rs.className = 'link'; rs.textContent = "Use Die's Placement";
    rs.onclick = () => { layoutKeys.forEach((k) => delete ov[k]); commit(); renderFaceEditor(); };
    ph.appendChild(rs);
  }
  el.appendChild(ph);
  const sub = document.createElement('div');
  sub.className = 'sub';
  layoutControls(L, () => {
    for (const k of layoutKeys) {
      if (L[k] !== baseLayout[k]) ov[k] = L[k];
      else delete ov[k];
    }
    commit();
    const n = layoutKeys.filter((k) => k in ov).length;
    ph.querySelector('.lbl').innerHTML = `Placement for This Face${n ? ` · <b>${n} custom</b>` : ' · same as die'}`;
  }, sub);
  el.appendChild(sub);
}

// --------------------------------------------------------------- images ----
async function importImageFile(file) {
  try {
    const src = await readAsDataURL(file);
    const id = `img${Date.now().toString(36)}`;
    const opts = { ...DEFAULT_TRACE };
    setStatus('busy', `Tracing ${file.name}…`);
    const t = await traceImage(src, opts);
    if (!t.contours.length) throw new Error('nothing to trace: try another source mode or threshold');
    imageSources[id] = { src, opts };
    saveImages();
    settings.graphics[id] = { name: file.name.replace(/\.[^.]+$/, ''), contours: t.contours, aspect: t.aspect, pointCount: t.pointCount };
    // Put it on the selected face right away, if any.
    if (selectedFace != null) {
      settings.faceOverrides[selectedFace] = { ...(settings.faceOverrides[selectedFace] || {}), graphic: id };
    }
    openState.set('Images', true);
    settings.panelTab = 'numbers';
    buildPanel(); rebuild();
  } catch (err) { setStatus('err', `Image import failed: ${err.message}`); }
}

// ------------------------------------------------------- picture relief --
const PICTURE_MAX_PX = 320; // longest side kept: plenty for a die face, small enough to save

/** Read an image file into a small grayscale picture { name, w, h, data }. */
async function loadPicture(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('not an image this browser can read')); i.src = url; });
    const k = Math.min(1, PICTURE_MAX_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(2, Math.round(img.naturalWidth * k)), h = Math.max(2, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); // transparent = white = not cut
    g.drawImage(img, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    let bin = '';
    for (let i = 0; i < w * h; i++) bin += String.fromCharCode(Math.round(0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]));
    return { name: file.name.replace(/\.[^.]+$/, ''), w, h, data: btoa(bin) };
  } finally { URL.revokeObjectURL(url); }
}
async function importPictureFile(file, faceIndex = selectedFace, target = 'face') {
  try {
    const pic = await loadPicture(file);
    const id = `pic${Date.now().toString(36)}`;
    settings.pictures[id] = pic;
    if (target === 'projection') {
      settings.projection = { ...(settings.projection || {}), id, faces: settings.projection?.faces?.length ? settings.projection.faces : drawPage.suggestFaces() };
      faceIndex = null;
    } else if (faceIndex != null) {
      settings.faceOverrides[faceIndex] = { ...(settings.faceOverrides[faceIndex] || {}), relief: { id } };
    }
    openState.set('Picture Relief', true);
    afterPictureChange(true);
    setStatus('ok', `Added picture "${pic.name}" (${pic.w}×${pic.h})${faceIndex != null ? ` on ${faceLabel(faceIndex)}` : ''}`);
  } catch (err) { setStatus('err', `Picture import failed: ${err.message}`); }
}
function picturePreview(pic, size = 120) {
  const c = document.createElement('canvas');
  const k = size / Math.max(pic.w, pic.h);
  c.width = Math.round(pic.w * k); c.height = Math.round(pic.h * k); c.className = 'pic-thumb';
  const src = document.createElement('canvas'); src.width = pic.w; src.height = pic.h;
  const sg = src.getContext('2d'); const im = sg.createImageData(pic.w, pic.h);
  const bin = atob(pic.data);
  for (let i = 0; i < pic.w * pic.h; i++) { const v = bin.charCodeAt(i); im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
  sg.putImageData(im, 0, 0);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}
function pictureUpload(onFile, text) {
  const up = document.createElement('input');
  up.type = 'file'; up.accept = 'image/png,image/jpeg,image/webp,image/gif';
  up.onchange = () => { const f = up.files[0]; up.value = ''; if (f) onFile(f); };
  const lbl = document.createElement('label');
  lbl.className = 'upload'; lbl.textContent = text; lbl.appendChild(up);
  return lbl;
}
// ------------------------------------------------------------- storage --
const STORAGE_BUDGET = 5 * 1024 * 1024; // what most browsers allow per site
function storageUsed() {
  let total = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('dicemaster')) total += (k.length + (localStorage.getItem(k) || '').length) * 2; } } catch { /* blocked */ }
  return total;
}
/** Pictures and traced images no die in the set uses. */
function unusedArt() {
  syncActive();
  const pics = new Set(), gfx = new Set();
  const scan = (o) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (k === 'graphic' && typeof v === 'string') gfx.add(v); else if (k === 'relief' && v?.id) pics.add(v.id); else scan(v); } };
  settings.dice.forEach((d) => { scan(d.faceOverrides); if (d.projection?.id) pics.add(d.projection.id); }); scan(settings.glyphs);
  return { pictures: Object.keys(settings.pictures || {}).filter((id) => !pics.has(id)), graphics: Object.keys(settings.graphics || {}).filter((id) => !gfx.has(id)) };
}
function renderStorage(body) {
  body.innerHTML = '';
  const used = storageUsed();
  const pct = Math.min(100, (used / STORAGE_BUDGET) * 100);
  const sizeOf = (o) => JSON.stringify(o || {}).length * 2;
  const mb = (b) => `${(b / 1024 / 1024).toFixed(b < 1024 * 1024 ? 2 : 1)} MB`;
  const bar = document.createElement('div');
  bar.className = 'storage-bar';
  bar.innerHTML = `<div style="width:${pct.toFixed(1)}%" class="${pct > 85 ? 'full' : ''}"></div>`;
  const p = document.createElement('p');
  p.className = 'muted small';
  p.textContent = `About ${mb(used)} of roughly ${mb(STORAGE_BUDGET)} used · pictures ${mb(sizeOf(settings.pictures))}, images ${mb(sizeOf(settings.graphics) + sizeOf(imageSources))}.`;
  body.append(bar, p);
  const un = unusedArt();
  const n = un.pictures.length + un.graphics.length;
  const clean = document.createElement('button');
  clean.type = 'button';
  clean.textContent = n ? `Remove ${n} Unused Picture${n > 1 ? 's' : ''}/Image${n > 1 ? 's' : ''}` : 'Nothing Unused to Remove';
  clean.disabled = !n;
  clean.title = n ? [...un.pictures.map((id) => settings.pictures[id].name), ...un.graphics.map((id) => settings.graphics[id].name)].join(', ') : '';
  clean.onclick = () => {
    for (const id of un.pictures) delete settings.pictures[id];
    for (const id of un.graphics) { delete settings.graphics[id]; delete imageSources[id]; }
    saveImages();
    rebuild(); buildPanel();
    setStatus('ok', `Removed ${n} unused picture${n > 1 ? 's' : ''}/image${n > 1 ? 's' : ''}. Undo brings them back.`);
  };
  body.append(clean);
}

/** After any picture change: rebuild, and redraw whichever page is showing. structural: controls changed too. */
function afterPictureChange(structural = false) {
  rebuild();
  if (drawPage?.active) drawPage.refresh({ panel: structural });
  else if (structural) { buildPanel(); renderFaceEditor(); }
}
/** Picture library. fi: the face "Use on" puts a picture on (null: none chosen). */
function renderPictures(body, fi = null, { projection = false } = {}) {
  body.innerHTML = '';
  const hint = document.createElement('p');
  hint.className = 'muted small';
  hint.textContent = 'Photos and drawings with clear contrast work best. Dark areas are cut deepest.';
  body.append(pictureUpload((f) => importPictureFile(f, fi, projection ? 'projection' : 'face'), 'Add picture (PNG, JPG)'), hint);
  for (const [id, pic] of Object.entries(settings.pictures || {})) {
    const card = document.createElement('div');
    card.className = 'img-card pic-card';
    const usedOn = Object.entries(settings.faceOverrides).filter(([, o]) => o.relief?.id === id).map(([f]) => lastFaceNames[+f] ?? +f + 1);
    if (settings.projection?.id === id) usedOn.push(`${(settings.projection.faces || []).map((f) => lastFaceNames[f] ?? f + 1).join('+')} (projected)`);
    const head = document.createElement('div');
    head.className = 'face-head';
    head.innerHTML = `<strong>${escapeHtml(pic.name)}</strong><span class="muted small">${pic.w}×${pic.h}${usedOn.length ? ` · ${settings.type.toUpperCase()} face ${usedOn.join(', ')}` : ' · not on this die'}</span>`;
    const row = document.createElement('div');
    row.className = 'row';
    const put = document.createElement('button');
    put.type = 'button'; put.className = 'link';
    put.textContent = projection ? 'Project Across Faces' : fi != null ? `Use on ${faceLabel(fi)}` : 'Pick a face to use it';
    put.disabled = !projection && fi == null;
    put.onclick = () => {
      if (projection) {
        settings.projection = { ...(settings.projection || {}), id, faces: settings.projection?.faces?.length ? settings.projection.faces : drawPage.suggestFaces() };
        afterPictureChange(true); return;
      } settings.faceOverrides[fi] = { ...(settings.faceOverrides[fi] || {}), relief: { ...(settings.faceOverrides[fi]?.relief || {}), id } }; afterPictureChange(true); };
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'link danger'; del.textContent = 'Remove';
    del.onclick = () => {
      delete settings.pictures[id];
      const strip = (fo) => { for (const o of Object.values(fo || {})) if (o.relief?.id === id) delete o.relief; };
      strip(settings.faceOverrides); settings.dice.forEach((d) => strip(d.faceOverrides));
      if (settings.projection?.id === id) settings.projection = null;
      settings.dice.forEach((d) => { if (d.projection?.id === id) d.projection = null; });
      afterPictureChange(true);
    };
    row.append(put, del);
    card.append(head, picturePreview(pic, 160), row);
    body.append(card);
  }
  if (Object.keys(settings.pictures || {}).length) {
    body.append(num(settings, 'reliefRes', { label: 'Picture detail', min: 0.08, max: 0.5, step: 0.01, unit: 'mm', onChange: () => rebuild(),
      hint: 'Distance between height samples. Smaller shows finer detail but makes bigger files and slower builds. Most printers can\'t show much below 0.1 mm.' }));
  }
}

/** Picture relief controls for face fi (on the Graphics page). */
function renderReliefControls(el, fi) {
  const ov = { ...(settings.faceOverrides[fi] || {}) };
  const commit = (structural = false) => {
    const clean = Object.fromEntries(Object.entries(ov).filter(([, v]) => v !== undefined));
    if (Object.keys(clean).length) settings.faceOverrides[fi] = clean; else delete settings.faceOverrides[fi];
    afterPictureChange(structural);
  };
  const pics = settings.pictures || {};
  const ids = Object.keys(pics);
  const box = document.createElement('div');
  box.className = 'relief-box';
  const head = document.createElement('div');
  head.className = 'face-head';
  head.innerHTML = `<strong>${escapeHtml(faceLabel(fi))}</strong>`;
  box.append(head);
  const r = { ...RELIEF_DEFAULTS, ...(ov.relief || {}) };
  const has = !!(ov.relief?.id && pics[ov.relief.id]);
  const set = (patch) => {
    const next = { ...(ov.relief || {}), ...patch };
    for (const [k, v] of Object.entries(next)) if (k !== 'id' && v === RELIEF_DEFAULTS[k]) delete next[k];
    ov.relief = next.id ? next : undefined;
    commit(false);
  };
  const pick = { id: has ? ov.relief.id : '' };
  const row = document.createElement('div');
  row.className = 'row';
  row.append(select(pick, 'id', [['', 'None'], ...ids.map((id) => [id, pics[id].name])], {
    label: 'Picture', onChange: () => { if (!pick.id) ov.relief = undefined; else ov.relief = { ...(ov.relief || {}), id: pick.id }; commit(true); },
  }));
  box.append(row);
  if (!ids.length) box.append(pictureUpload((f) => importPictureFile(f, fi), 'Add a picture (PNG, JPG)'));
  if (has) {
    const T = { ...r };
    box.append(
      seg(T, 'number', [['behind', 'Number on top'], ['replace', 'Picture only']], { label: 'Number', onChange: () => { set({ number: T.number }); afterPictureChange(true); },
        hint: 'Number on top: the picture fills the face around the number, with a small uncut gap so it stays readable.\nPicture only: this face shows the picture instead of its number.' }),
      num(T, 'depth', { label: 'Depth', min: 0.2, max: 2.5, step: 0.05, unit: 'mm', onChange: () => set({ depth: T.depth }),
        hint: 'How deep the darkest parts are cut. White stays at the surface. Deeper reliefs show more contrast but keep further from sharp edges.' }),
      num(T, 'contrast', { label: 'Contrast', min: 0.5, max: 3, step: 0.05, unit: '×', onChange: () => set({ contrast: T.contrast }),
        hint: 'Above 1 pushes mid-grays toward white and black for a punchier relief.' }),
      num(T, 'soften', { label: 'Soften', min: 0, max: 8, step: 1, unit: 'px', onChange: () => set({ soften: T.soften }),
        hint: 'Blurs the picture slightly before cutting, so hard edges come out as smooth slopes instead of steps. 0 keeps every pixel sharp.' }),
      check(T, 'invert', { label: 'Light parts deeper (invert)', onChange: () => set({ invert: T.invert }),
        hint: 'Cut light areas deepest instead, e.g. for a lithophane in translucent resin lit from behind.' }),
      seg(T, 'fit', [['cover', 'Fill face'], ['contain', 'Whole picture']], { label: 'Fit', onChange: () => set({ fit: T.fit }),
        hint: 'Fill face: the picture covers the whole face (edges of the picture may be cropped).\nWhole picture: all of it fits inside the face, leaving plain surface around it.' }),
      num(T, 'rot', { label: 'Turn', min: -180, max: 180, step: 1, unit: '°', onChange: () => set({ rot: T.rot }) }),
      num(T, 'zoom', { label: 'Zoom', min: 0.5, max: 4, step: 0.05, unit: '×', onChange: () => set({ zoom: T.zoom }),
        hint: 'Drag the picture on the face to move it.' }),
      ...((T.ox || T.oy) ? [Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'Reset Position', onclick: () => { ov.relief = { ...ov.relief }; delete ov.relief.ox; delete ov.relief.oy; commit(true); } })] : []),
      ...(T.number === 'behind' ? [num(T, 'clear', { label: 'Space around number', min: 0, max: 2, step: 0.05, unit: 'mm', onChange: () => set({ clear: T.clear }) })] : []),
      num(T, 'margin', { label: 'Distance from edge', min: 0, max: 3, step: 0.05, unit: 'mm', onChange: () => set({ margin: T.margin }),
        hint: 'On sharp edges the picture may be kept further in so neighboring faces don\'t meet inside the edge.' }),
    );
    const all = document.createElement('div');
    all.className = 'row';
    const every = document.createElement('button');
    every.type = 'button'; every.className = 'link';
    every.textContent = 'Use on Every Numbered Face';
    every.title = 'Put this picture, with these settings, on every numbered face of this die';
    every.onclick = () => {
      const rel = { ...ov.relief };
      for (const j of numberedFaces()) settings.faceOverrides[j] = { ...(settings.faceOverrides[j] || {}), relief: { ...rel } };
      afterPictureChange(true);
    };
    const off = document.createElement('button');
    off.type = 'button'; off.className = 'link danger'; off.textContent = 'Remove from This Face';
    off.onclick = () => { ov.relief = undefined; commit(true); };
    all.append(every, off);
    box.append(all);
  }
  el.append(box);
}
/** Projected picture controls (one picture across several faces of this die). */
function renderProjectionControls(el) {
  const pics = settings.pictures || {};
  const ids = Object.keys(pics);
  const cur = settings.projection || null;
  const has = !!(cur?.id && pics[cur.id]);
  const set = (patch, structural = false) => {
    const next = { ...(settings.projection || {}), ...patch };
    for (const [k, v] of Object.entries(next)) if (k !== 'id' && k !== 'faces' && (v === PROJECTION_DEFAULTS[k] || v === undefined)) delete next[k];
    settings.projection = next;
    afterPictureChange(structural);
  };
  const pick = { id: has ? cur.id : '' };
  el.append(select(pick, 'id', [['', 'None'], ...ids.map((id) => [id, pics[id].name])], {
    label: 'Picture', onChange: () => {
      if (!pick.id) { settings.projection = null; afterPictureChange(true); return; }
      // Start on the selected face and its neighbors that face the same way.
      set({ id: pick.id, faces: cur?.faces?.length ? cur.faces : drawPage.suggestFaces() }, true);
    },
  }));
  if (!ids.length) el.append(pictureUpload((f) => importPictureFile(f, null, 'projection'), 'Add a picture (PNG, JPG)'));
  if (!has) return;
  const T = { ...PROJECTION_DEFAULTS, ...cur };
  const names = (T.faces || []).map((f) => lastFaceNames[f] ?? f + 1);
  const info = document.createElement('p');
  info.className = 'muted small';
  info.innerHTML = names.length ? `On faces <b>${names.map(escapeHtml).join(', ')}</b>. Click a face to add or remove it.` : 'Click faces to put the picture on them.';
  el.append(info);
  // Look straight at one face (its normal points at the viewer), or aim freely.
  const pinned = Number.isInteger(T.aimFace) && T.faces.includes(T.aimFace);
  const aim = { v: pinned ? String(T.aimFace) : '' };
  el.append(select(aim, 'v', [['', 'Middle of the Faces (Adjustable)'], ...T.faces.map((f) => [String(f), `Face ${lastFaceNames[f] ?? f + 1}`])], {
    label: 'Look Straight At', onChange: () => set({ aimFace: aim.v === '' ? undefined : +aim.v }, true),
    hint: 'Pick a face to pin the viewing angle square to it: the picture is projected straight onto that face, upright the way its number reads, and spreads from there onto the other chosen faces. Middle of the Faces starts between the chosen faces and lets you swing the aim with the sliders.' }));
  el.append(
    ...(pinned ? [] : [
      num(T, 'turn', { label: 'Aim left/right', min: -60, max: 60, step: 1, unit: '°', onChange: () => set({ turn: T.turn }),
        hint: 'The picture lines up when you look at the die from this direction. It starts looking straight at the middle of the chosen faces; swing it left or right here.' }),
      num(T, 'tilt', { label: 'Aim up/down', min: -60, max: 60, step: 1, unit: '°', onChange: () => set({ tilt: T.tilt }) }),
    ]),
    num(T, 'rot', { label: 'Turn picture', min: -180, max: 180, step: 1, unit: '°', onChange: () => set({ rot: T.rot }) }),
    num(T, 'zoom', { label: 'Zoom', min: 0.5, max: 4, step: 0.05, unit: '×', onChange: () => set({ zoom: T.zoom }),
      hint: 'In the "Seen from the viewing angle" preview, drag the die to turn it under the picture, or switch to Move Picture to slide the picture.' }),
    ...((T.ox || T.oy) ? [Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'Reset Position', onclick: () => { const n = { ...settings.projection }; delete n.ox; delete n.oy; settings.projection = n; afterPictureChange(true); } })] : []),
    num(T, 'depth', { label: 'Depth', min: 0.2, max: 2.5, step: 0.05, unit: 'mm', onChange: () => set({ depth: T.depth }) }),
    num(T, 'contrast', { label: 'Contrast', min: 0.5, max: 3, step: 0.05, unit: '×', onChange: () => set({ contrast: T.contrast }) }),
    num(T, 'soften', { label: 'Soften', min: 0, max: 8, step: 1, unit: 'px', onChange: () => set({ soften: T.soften }) }),
    check(T, 'invert', { label: 'Light parts deeper (invert)', onChange: () => set({ invert: T.invert }) }),
    seg(T, 'number', [['behind', 'Numbers on top'], ['replace', 'Picture only']], { label: 'Numbers', onChange: () => set({ number: T.number }, true),
      hint: 'Numbers on top: the faces keep their numbers with a small uncut gap around them.\nPicture only: the chosen faces show just the picture.' }),
    ...(T.number === 'behind' ? [num(T, 'clear', { label: 'Space around numbers', min: 0, max: 2, step: 0.05, unit: 'mm', onChange: () => set({ clear: T.clear }) })] : []),
    num(T, 'margin', { label: 'Distance from edge', min: 0, max: 3, step: 0.05, unit: 'mm', onChange: () => set({ margin: T.margin }),
      hint: 'Each face stops this far from its edges (more on sharp edges, so cuts on neighboring faces don\'t meet inside the edge). The picture still lines up across the gap.' }),
  );
  const see = document.createElement('button');
  see.type = 'button'; see.textContent = 'See It on the Die';
  see.title = 'Go to the Design page and turn the 3D view to the viewing angle';
  see.onclick = () => viewFromProjection();
  el.append(see);
  const off = document.createElement('button');
  off.type = 'button'; off.className = 'link danger'; off.textContent = 'Remove Projected Picture';
  off.onclick = () => { settings.projection = null; afterPictureChange(true); };
  el.append(off);
}
/** Show the 3D die from the projected picture's viewing angle. */
function viewFromProjection() {
  const p = projectionOf(settings);
  const faces = (results.get(settings.activeDie) || lastResult)?.faces;
  const F = p && faces ? projectionFrame(faces, p, settings.pictures[p.id]) : null;
  if (!F) return;
  setPage('design');
  if (settings.viewMode === 'set') setViewMode('single');
  setTimeout(() => viewer.lookAlong(F.dir, F.up), 50);
}
const numberedFaces = () => {
  const def = DICE[settings.type];
  const faces = lastResult?.faces || [];
  return faces.map((f, i) => i).filter((i) => !def?.labelFaces || def.labelFaces(faces[i]));
};

function renderImages(body) {
  body.innerHTML = '';
  const up = document.createElement('input');
  up.type = 'file'; up.accept = 'image/png,image/jpeg,image/svg+xml,image/webp,image/gif,.svg'; up.id = 'imageUpload';
  up.onchange = () => { const f = up.files[0]; up.value = ''; if (f) importImageFile(f); };
  const lbl = document.createElement('label');
  lbl.className = 'upload';
  lbl.textContent = 'Import image (SVG, PNG, JPG), or drop it anywhere';
  lbl.appendChild(up);
  const hint = document.createElement('p');
  hint.className = 'muted';
  hint.textContent = 'Images are traced to smooth vector outlines. Logos with transparency or high contrast work best. Assign one to a face from the face editor.';
  body.append(lbl, hint);

  for (const [id, g] of Object.entries(settings.graphics)) {
    const card = document.createElement('div');
    card.className = 'img-card';
    const cv = document.createElement('canvas');
    cv.width = 240; cv.height = 140; cv.className = 'img-preview';
    const head = document.createElement('div');
    head.className = 'face-head';
    const usedOn = Object.entries(settings.faceOverrides).filter(([, o]) => o.graphic === id).map(([f]) => lastFaceNames[+f] ?? +f + 1);
    head.innerHTML = `<strong>${escapeHtml(g.name)}</strong><span class="muted small">${g.pointCount} pts${usedOn.length ? ` · face ${usedOn.join(', ')}` : ''}</span>`;
    card.append(head, cv);
    requestAnimationFrame(() => drawPreview(cv, g.contours, g.aspect));

    const srcInfo = imageSources[id];
    if (srcInfo) {
      const o = srcInfo.opts;
      let tracing = 0;
      const retrace = () => {
        clearTimeout(tracing);
        tracing = setTimeout(async () => {
          saveImages();
          const t = await traceImage(srcInfo.src, o);
          Object.assign(g, { contours: t.contours, aspect: t.aspect, pointCount: t.pointCount });
          drawPreview(cv, g.contours, g.aspect);
          head.querySelector('.small').textContent = `${g.pointCount} pts${usedOn.length ? ` · face ${usedOn.join(', ')}` : ''}`;
          if (t.contours.length) rebuild();
        }, 120);
      };
      card.append(
        select(o, 'source', [['auto', 'Automatic'], ['dark', 'Dark areas'], ['light', 'Light areas'], ['alpha', 'Opaque areas (alpha)']], {
          label: 'Use', onChange: retrace }),
        num(o, 'threshold', { label: 'Threshold', min: 0.05, max: 0.95, step: 0.01, unit: '', onChange: retrace }),
        num(o, 'smooth', { label: 'Smoothing', min: 0, max: 6, step: 0.5, unit: 'px', onChange: retrace,
          hint: 'Blurs before tracing: removes pixel staircases and noise, rounds tiny corners.' }),
        num(o, 'detail', { label: 'Simplify', min: 0.05, max: 2, step: 0.05, unit: 'px', onChange: retrace,
          hint: 'Max deviation when removing points. Lower keeps more detail.' }),
        num(o, 'minArea', { label: 'Remove specks under', min: 0, max: 200, step: 1, unit: 'px²', onChange: retrace }),
      );
    } else {
      const p = document.createElement('p');
      p.className = 'muted small';
      p.textContent = 'Source image not stored (too large for browser storage); re-import to adjust tracing.';
      card.append(p);
    }
    const row = document.createElement('div');
    row.className = 'row';
    const put = document.createElement('button');
    put.type = 'button'; put.className = 'link';
    put.textContent = selectedFace != null ? `Use on ${faceLabel(selectedFace)}` : 'Select a face to use it';
    put.disabled = selectedFace == null;
    put.onclick = () => {
      settings.faceOverrides[selectedFace] = { ...(settings.faceOverrides[selectedFace] || {}), graphic: id };
      rebuild(); renderFaceEditor(); renderImages(body);
    };
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'link danger'; del.textContent = 'Remove';
    del.onclick = () => {
      delete settings.graphics[id];
      delete imageSources[id];
      saveImages();
      for (const o of Object.values(settings.faceOverrides)) if (o.graphic === id) delete o.graphic;
      buildPanel(); rebuild();
    };
    row.append(put, del);
    card.append(row);
    body.append(card);
  }
}

// ---------------------------------------------------------------- fonts ----
async function loadFont(key) {
  if (fontBuffers.has(key)) return;
  if (key.startsWith('local:') && localFontsSupported()) {
    // Reopen an installed font from a previous visit (no prompt if the
    // permission was already granted).
    try {
      const ps = key.slice(6);
      const [face] = (await window.queryLocalFonts({ postscriptNames: [ps] })).map((f) => ({ postscriptName: f.postscriptName, fullName: f.fullName, data: f }));
      if (face) { await useLocalFont(face); return; }
    } catch { /* fall through to the default font */ }
  }
  const f = BUILTIN_FONTS.find((x) => x.key === key);
  if (!f) { settings.fontKey = BUILTIN_FONTS[0].key; return loadFont(settings.fontKey); }
  const res = await fetch(f.url);
  fontBuffers.set(key, await res.arrayBuffer());
}

// --------------------------------------------------------------- export ----
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const baseName = () => `${slug(settings.projectName)}-${dieName(activeEntry()).replace(/%/g, 'Pct').replace(/[^a-z0-9]+/gi, '')}-${settings.size}mm`;
// While bumpers are hidden the preview is built without them; exports ask the
// worker for the full dice on their own lane (cached, so repeats are quick).
let exportReq = null; // { id, results, resolve, reject }
let exportId = 0;      // own counter: the main lane's reqId marks stale previews
function onExportMessage(r) {
  const q = exportReq;
  if (!q || r.id !== q.id) return;
  if (!r.ok) { exportReq = null; q.reject(new Error(r.error)); return; }
  if (r.kind === 'done') { exportReq = null; q.resolve(q.results); return; }
  if (!r.coarse) q.results.set(r.dieId, r);
}
/** Meshes to export for these dice: with bumpers, even when the preview hides them. */
async function exportResults(ids) {
  syncActive();
  const need = settings.showBumpers === false && ids.some((id) => hasBumpers(settings.dice.find((d) => d.id === id)));
  if (!need) return new Map(ids.map((id) => [id, results.get(id) || (id === settings.activeDie ? lastResult : null)]));
  exportReq?.reject(new Error('superseded'));
  const id = ++exportId;
  const jobs = settings.dice.map((d) => ({ dieId: d.id, fontKey: fontKeyOf(d), settings: dieSettings(d) }));
  const msg = { id, lane: 'export', jobs, build: ids, fontBuffers: {}, matchSet: settings.matchSet };
  for (const k of new Set(jobs.map((j) => j.fontKey))) if (!sentFonts.has(k) && fontBuffers.has(k)) { msg.fontBuffers[k] = fontBuffers.get(k).slice(0); sentFonts.add(k); }
  setStatus('busy', `Adding bumpers for export${ids.length > 1 ? ` (${ids.length} dice)` : ''}…`);
  const p = new Promise((resolve, reject) => { exportReq = { id, results: new Map(), resolve, reject }; });
  worker.postMessage(msg);
  const out = await p;
  showStatus();
  return out;
}
async function activeExport() {
  if (!lastResult) return null;
  try { return (await exportResults([settings.activeDie])).get(settings.activeDie) || null; }
  catch (err) { if (err.message !== 'superseded') setStatus('err', `Export failed: ${err.message}`); return null; }
}
$('#exportStl').onclick = async () => { const r = await activeExport(); if (r) download(toSTL(r.positions, r.indices), `${baseName()}.stl`); };
$('#export3mf').onclick = async () => { const r = await activeExport(); if (r) download(to3MF(r.positions, r.indices, baseName()), `${baseName()}.3mf`); };

/** Build anything not yet built, then hand back every die's mesh. */
async function setMeshes() {
  syncActive();
  if (settings.dice.some((d) => !results.has(d.id)) || settings.viewMode !== 'set') {
    const ok = await requestBuild({ all: true });
    if (!ok) throw new Error('build failed');
  }
  const full = await exportResults(settings.dice.map((d) => d.id));
  return settings.dice.map((d) => ({ name: `${dieName(d).replace(/%/g, 'Pct')}-${d.id === settings.activeDie ? settings.size : d.size}mm`.replace(/[^a-z0-9-]+/gi, ''), ...(full.get(d.id) || results.get(d.id)) }));
}
/** STEP is written on the main thread; give the status a frame to paint first. */
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
$('#exportPng').onclick = exportPicture;
async function exportPicture() {
  const width = Number(settings.pictureWidth) || 2400;
  const rect = $('#view').getBoundingClientRect();
  const aspect = rect.width / Math.max(rect.height, 1);
  const shape = settings.pictureShape || 'view';
  const bg = settings.pictureBg === 'transparent' ? null : settings.pictureBg === 'white' ? '#ffffff' : getComputedStyle(document.body).getPropertyValue('--stage').trim() || '#dcdad4';
  try {
    let blob;
    if (shape === 'view') {
      blob = await viewer.snapshot({ width, height: Math.round(width / aspect), background: bg });
    } else {
      // Render large on transparent, crop to the dice, then pad (square or
      // a small margin) and scale to the requested width.
      const rw = Math.min(8192, width * 2), rh = Math.round(rw / aspect);
      const raw = await createImageBitmap(await viewer.snapshot({ width: rw, height: rh, background: null, grid: shape === 'square' }));
      const c = document.createElement('canvas'); c.width = rw; c.height = rh;
      const cx = c.getContext('2d'); cx.drawImage(raw, 0, 0);
      const px = cx.getImageData(0, 0, rw, rh).data;
      let x0 = rw, y0 = rh, x1 = -1, y1 = -1;
      for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
        if (px[(y * rw + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = rw - 1; y1 = rh - 1; }
      const cw = x1 - x0 + 1, ch = y1 - y0 + 1, pad = 0.06 * Math.max(cw, ch);
      let ow = cw + 2 * pad, oh = ch + 2 * pad;
      if (shape === 'square') ow = oh = Math.max(ow, oh);
      const k = width / ow;
      const out = document.createElement('canvas');
      out.width = width; out.height = Math.round(oh * k);
      const ox = out.getContext('2d');
      if (bg) { ox.fillStyle = bg; ox.fillRect(0, 0, out.width, out.height); }
      ox.imageSmoothingQuality = 'high';
      ox.drawImage(c, x0, y0, cw, ch, (out.width - cw * k) / 2, (out.height - ch * k) / 2, cw * k, ch * k);
      blob = await new Promise((res) => out.toBlob(res, 'image/png'));
      raw.close?.();
    }
    const img = await createImageBitmap(blob);
    const what = settings.viewMode === 'set' ? 'set' : dieName(activeEntry()).toLowerCase().replace(/[^a-z0-9]+/g, '-');
    download(blob, `${slug(settings.projectName)}-${what}.png`);
    setStatus('ok', `Saved a ${img.width} × ${img.height} picture`);
  } catch (err) {
    setStatus('err', `Could not save the picture: ${err.message}`);
  }
}
$('#exportStep').onclick = async () => {
  const r = await activeExport();
  if (!r) return;
  setStatus('busy', 'Writing STEP…');
  await nextFrame();
  download(toSTEP([{ name: baseName(), positions: r.positions, indices: r.indices }], { name: baseName() }), `${baseName()}.step`);
  showStatus();
};
$('#exportSetStep').onclick = async () => {
  try {
    const objs = plateLayout(await setMeshes());
    setStatus('busy', `Writing STEP for ${objs.length} dice…`);
    await nextFrame();
    download(toSTEP(objs, { name: `${slug(settings.projectName)}-set` }), `${slug(settings.projectName)}-set.step`);
    showStatus();
  } catch (err) { setStatus('err', `Export failed: ${err.message}`); }
};
$('#exportSet3mf').onclick = async () => {
  try {
    download(to3MFMulti(plateLayout(await setMeshes())), `${slug(settings.projectName)}-set.3mf`);
    showStatus();
  } catch (err) { setStatus('err', `Export failed: ${err.message}`); }
};
$('#exportSetStl').onclick = async () => {
  try {
    download(await stlZip(await setMeshes()), `${slug(settings.projectName)}-set-stl.zip`);
    showStatus();
  } catch (err) { setStatus('err', `Export failed: ${err.message}`); }
};

// ----------------------------------------------------------- core exports --
const coreOf = (m, name) => ({ name: `${name}-core`, positions: m.core.positions, indices: m.core.indices });
async function exportCore(kind) {
  if (!lastResult?.core) { setStatus('err', 'No core yet: wait for the build to finish.'); return; }
  const part = coreOf(lastResult, baseName());
  if (kind === 'stl') download(toSTL(part.positions, part.indices), `${part.name}.stl`);
  else if (kind === '3mf') download(to3MF(part.positions, part.indices, part.name), `${part.name}.3mf`);
  else {
    setStatus('busy', 'Writing STEP…');
    await nextFrame();
    download(toSTEP([part], { name: part.name }), `${part.name}.step`);
    showStatus();
  }
}
async function exportCores(kind) {
  try {
    const parts = (await setMeshes()).filter((m) => m.core).map((m) => coreOf(m, m.name));
    if (!parts.length) throw new Error('no cores built');
    const base = `${slug(settings.projectName)}-cores`;
    if (kind === 'stl') download(await stlZip(parts), `${base}-stl.zip`);
    else if (kind === '3mf') download(to3MFMulti(plateLayout(parts)), `${base}.3mf`);
    else {
      setStatus('busy', `Writing STEP for ${parts.length} cores…`);
      await nextFrame();
      download(toSTEP(plateLayout(parts), { name: base }), `${base}.step`);
    }
    showStatus();
  } catch (err) { setStatus('err', `Export failed: ${err.message}`); }
}
$('#resetAll').onclick = () => {
  if (!confirm('Reset placement, character and edge settings to defaults? Your dice, face edits, glyphs and images are kept.')) return;
  const keepKeys = [...UI_KEYS, ...DIE_KEYS, 'graphics', 'glyphs', 'pictures'];
  const keep = pick(settings, keepKeys);
  settings = { ...structuredClone(DEFAULT_SETTINGS), ...keep };
  selectFace(null);
  buildPanel(); rebuild();
};

// ------------------------------------------------------------ draw page --
/** Surface tab: the drawing applied to this die (made on the Graphics page). */
/** Surface › Graphics: what this die has from the Graphics page, and a way there. */
function renderGraphicsSummary(body) {
  const d = settings.drawing;
  const lines = [];
  if (drawingHas(d)) lines.push(`Drawing on ${Object.values(d.faces || {}).some((f) => f.off) ? 'its numbered faces (some left blank)' : 'every numbered face'}`);
  const pics = Object.entries(settings.faceOverrides || {}).filter(([, o]) => o.relief?.id && settings.pictures?.[o.relief.id]).map(([f]) => lastFaceNames[+f] ?? +f + 1);
  if (pics.length) lines.push(`Picture${pics.length > 1 ? 's' : ''} on face ${pics.join(', ')}`);
  const proj = projectionOf(settings);
  if (proj && settings.pictures?.[proj.id]) lines.push(`Projected picture across ${proj.faces.length} face${proj.faces.length > 1 ? 's' : ''}`);
  const p = document.createElement('p');
  p.className = lines.length ? 'small' : 'muted small';
  p.innerHTML = lines.length
    ? `<strong>${escapeHtml(dieName(activeEntry()))}:</strong> ${lines.map(escapeHtml).join(' · ')}`
    : 'Draw a design for every numbered face, or cut photos into chosen faces.';
  const go = document.createElement('button');
  go.type = 'button'; go.className = lines.length ? '' : 'primary';
  go.textContent = lines.length ? 'Edit on the Graphics Page' : 'Open the Graphics Page';
  go.onclick = () => setPage('draw');
  body.append(p, go);
}
const drawKeyOf = (d) => (d ? JSON.stringify({ s: d.strokes, f: d.faces, c: d.clear, m: d.margin, ...(d.depth != null ? { d: d.depth } : {}) }) : undefined);

/** Put the Graphics page's traced drawing on the active die (null: take it off). */
// ------------------------------------------------------ copy graphics --
/**
 * Copy the active die's drawing or pictures to other dice in the set.
 * Drawings live in face-relative units, so the repeated drawing fits any die;
 * per-face turns, blank faces and "only where I drew it" strokes belong to
 * particular faces, so they only go to dice of the same type. Pictures go
 * face by face: same type by position, otherwise to the face with the same
 * number. A projected picture only goes to dice of the same type.
 */
function copyGraphics(kind, targetIds) {
  syncActive();
  const src = activeEntry();
  const srcNames = results.get(src.id)?.faceNames || lastFaceNames || [];
  const notes = [];
  let n = 0;
  for (const id of targetIds) {
    const t = settings.dice.find((d) => d.id === id);
    if (!t || t === src) continue;
    const same = t.type === src.type;
    const name = dieName(t);
    if (kind === 'drawing') {
      const dr = src.drawing ? structuredClone(src.drawing) : null;
      if (dr && !same) {
        delete dr.faces; delete dr.free;
        if (dr.draft) { dr.draft = { ...dr.draft, strokes: (dr.draft.strokes || []).filter((x) => !x.free), faces: {} }; }
        if (src.drawing.free && Object.keys(src.drawing.free).length) notes.push(`${name}: strokes drawn on single faces stay on the ${dieName(src)} (different shape)`);
      }
      t.drawing = dr;
      n++;
    } else {
      const fo = { ...(t.faceOverrides || {}) };
      // Clear the target's own pictures first, so it ends up matching.
      for (const k of Object.keys(fo)) { if (fo[k]?.relief) { fo[k] = { ...fo[k] }; delete fo[k].relief; if (!Object.keys(fo[k]).length) delete fo[k]; } }
      const tNames = results.get(t.id)?.faceNames;
      let placed = 0, missed = 0;
      for (const [k, ov] of Object.entries(src.faceOverrides || {})) {
        if (!ov?.relief) continue;
        let j = +k;
        if (!same) {
          const label = srcNames[+k];
          j = tNames ? tNames.findIndex((x) => x === label) : -1;
          if (j < 0) { missed++; continue; }
        }
        fo[j] = { ...(fo[j] || {}), relief: structuredClone(ov.relief) };
        placed++;
      }
      t.faceOverrides = fo;
      if (missed) notes.push(`${name}: ${missed} picture${missed > 1 ? 's' : ''} had no face with the same number${tNames ? '' : ' (build that die once, then copy again)'}`);
      if (src.projection?.id) {
        if (same) t.projection = structuredClone(src.projection);
        else notes.push(`${name}: the projected picture only copies to the same kind of die`);
      } else if (same) t.projection = null;
      n++;
    }
  }
  save();
  const msg = `Copied the ${kind === 'drawing' ? 'drawing' : 'pictures'} from ${dieName(src)} to ${n} di${n === 1 ? 'e' : 'ce'}. Undo reverses it.${notes.length ? ` ${notes.join('; ')}.` : ''}`;
  // After the build, so its own status line doesn't replace this one.
  requestBuild({ all: true }).then(() => setStatus(notes.length ? 'warn' : 'ok', msg));
  if (drawPage?.active) drawPage.refresh();
}
/** "Copy to other dice" controls for the Graphics page. */
function renderCopyGraphics(el, kind) {
  const others = settings.dice.filter((d) => d.id !== settings.activeDie);
  if (!others.length) { el.append(Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'Add more dice to the set to copy this to them.' })); return; }
  const src = activeEntry();
  const has = kind === 'drawing' ? drawingHas(src.drawing) || !!src.drawing?.draft?.strokes?.length
    : Object.values(src.faceOverrides || {}).some((o) => o?.relief) || !!src.projection?.id;
  const hint = document.createElement('p');
  hint.className = 'muted small';
  hint.textContent = kind === 'drawing'
    ? 'The drawing (and its unapplied draft) replaces each chosen die\'s drawing, scaled to its faces. Per-face turns and single-face strokes only go to dice of the same shape.'
    : 'Replaces each chosen die\'s pictures. Same shape: face for face. Other shapes: onto the face with the same number. Projected pictures only go to the same shape.';
  const pick = new Set();
  const list = document.createElement('div');
  list.className = 'copy-dice';
  const go = document.createElement('button');
  go.type = 'button';
  const upd = () => { go.disabled = !pick.size || !has; go.textContent = pick.size ? `Copy to ${pick.size} Di${pick.size === 1 ? 'e' : 'ce'}` : 'Choose Dice to Copy To'; };
  for (const d of others) {
    const lbl = document.createElement('label');
    lbl.className = 'check';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.onchange = () => { if (cb.checked) pick.add(d.id); else pick.delete(d.id); upd(); };
    lbl.append(cb, ` ${dieName(d)}${d.type === src.type ? '' : ''}`);
    list.append(lbl);
  }
  const allBtn = document.createElement('button');
  allBtn.type = 'button'; allBtn.className = 'link'; allBtn.textContent = 'All';
  allBtn.onclick = () => { for (const cb of list.querySelectorAll('input')) { cb.checked = true; cb.onchange(); } };
  go.onclick = () => { copyGraphics(kind, [...pick]); };
  upd();
  if (!has) hint.textContent = kind === 'drawing' ? 'This die has no drawing yet.' : 'This die has no pictures yet.';
  el.append(hint, list, allBtn, go);
}

function applyDrawing(applied) {
  const draft = settings.drawing?.draft;
  settings.drawing = applied ? { ...applied, draft } : (draft ? { draft } : null);
  syncActive();
  buildPanel();
  rebuild();
  if (applied) {
    setPage('design');
    setStatus('busy', `Engraving the drawing on ${dieName(activeEntry())}…`);
  } else {
    setStatus('ok', `Drawing removed from ${dieName(activeEntry())} (it's still on the Graphics page)`);
  }
}

function setPage(next) {
  const prev = page;
  page = next;
  const draw = page === 'draw';
  document.body.classList.toggle('page-draw', draw);
  document.body.classList.toggle('page-balance', page === 'balance');
  for (const b of document.querySelectorAll('.page-switch button')) {
    const on = b.dataset.page === page;
    b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on));
  }
  closeExportMenu();
  if (draw) { selectFace(null); drawPage.show(); } else drawPage.hide();
  if (page === 'balance') {
    selectFace(null);
    balancePage?.render();
    if (prev !== 'balance') requestBuild({ all: true }); // the whole set (unchanged dice come from cache)
  }
  window.scrollTo(0, 0);
}

/** Go to the Graphics page's picture tools, on face fi if given. */
function openPictureOn(fi) {
  setPage('draw');
  drawPage.openPictures(fi);
}
const textFontCache = { key: null, font: null };
drawPage = createDrawPage({
  panel: $('#drawPanel'),
  stage: $('#drawStage'),
  ui: { section, num, check, seg, field, len, unitText },
  state: () => ({
    type: settings.type, name: dieName(activeEntry()), result: results.get(settings.activeDie) || lastResult,
    drawing: settings.drawing, dice: settings.dice.map((d) => ({ id: d.id, name: dieName(d) })), activeId: settings.activeDie,
    color: settings.color || '#e8e4dc', ink: settings.ink || '#1f2a44', border: settings.border, depth: settings.depth, style: settings.style,
    pictures: settings.pictures || {}, faceOverrides: settings.faceOverrides || {}, projection: settings.projection || null,
  }),
  setDrawing: (v) => { settings.drawing = v; },
  commit: () => { syncActive(); save(); },
  activateDie: (id) => activateDie(id),
  apply: applyDrawing,
  back: () => setPage('design'),
  copyTo: (el, kind) => renderCopyGraphics(el, kind),
  font: () => {
    const key = fontKeyOf(activeEntry());
    if (textFontCache.key !== key) {
      const buf = fontBuffers.get(key);
      if (!buf) return null;
      try { textFontCache.font = parse(buf.slice(0)); textFontCache.key = key; } catch { return null; }
    }
    return textFontCache.font;
  },
  status: setStatus,
  pictures: {
    controls: (el, fi) => renderReliefControls(el, fi),
    // Dragging a picture: live preview while moving, rebuild when let go.
    move: (fi, ox, oy, final) => {
      const ov = settings.faceOverrides[fi];
      if (!ov?.relief) return;
      ov.relief = { ...ov.relief, ox, oy };
      if (!ox) delete ov.relief.ox; if (!oy) delete ov.relief.oy;
      if (final) afterPictureChange(true);
    },
    projection: (el) => renderProjectionControls(el),
    toggleFace: (fi) => {
      const p = settings.projection;
      if (!p?.id) return;
      const faces = new Set(p.faces || []);
      if (faces.has(fi)) faces.delete(fi); else faces.add(fi);
      settings.projection = { ...p, faces: [...faces].sort((a, b) => a - b) };
      afterPictureChange(true);
    },
    aimProjection: (turn, tilt, final) => {
      const p = settings.projection;
      if (!p?.id) return;
      settings.projection = { ...p, turn, tilt };
      if (!turn) delete settings.projection.turn; if (!tilt) delete settings.projection.tilt;
      if (final) afterPictureChange(true);
    },
    moveProjection: (ox, oy, final) => {
      const p = settings.projection;
      if (!p?.id) return;
      settings.projection = { ...p, ox, oy };
      if (!ox) delete settings.projection.ox; if (!oy) delete settings.projection.oy;
      if (final) afterPictureChange(true);
    },
    library: (el, fi, opts) => renderPictures(el, fi, opts),
    detail: (el) => { if (Object.keys(settings.pictures || {}).length) el.append(num(settings, 'reliefRes', { label: 'Picture detail', min: 0.08, max: 0.5, step: 0.01, unit: 'mm', onChange: () => rebuild(),
      hint: 'Distance between height samples (applies to every picture). Smaller shows finer detail but makes bigger files and slower builds. Most printers can\'t show much below 0.1 mm.' })); },
  },
});
for (const b of document.querySelectorAll('.page-switch button')) b.onclick = () => setPage(b.dataset.page);
for (const b of document.querySelectorAll('#unitsToggle button')) b.onclick = () => setUnits(b.dataset.units);
renderUnitsToggle();

// -------------------------------------------------------------- project bar --
$('#projectName').oninput = (e) => { settings.projectName = e.target.value; save(); };
$('#undoBtn').onclick = () => history.undo();
$('#redoBtn').onclick = () => history.redo();
$('#historyBtn').onclick = () => history.toggle();
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k !== 'z' && k !== 'y') return;
  // Inside a text box, let the browser undo the typing itself.
  const el = document.activeElement;
  if (el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'color', 'button'].includes(el.type)))) return;
  e.preventDefault();
  if (k === 'y' || (k === 'z' && e.shiftKey)) history.redo(); else history.undo();
});
$('#saveProject').onclick = saveProject;
$('#newProject').onclick = newProject;
$('#shareProject').onclick = shareProject;
$('#openProject').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openProject(f); };

// ------------------------------------------------- phone keyboard handling --
// On phones the pinned preview plus the on-screen keyboard leave little room,
// and the field being edited can end up hidden. While typing, shrink the
// preview and scroll the field into the space that is actually visible
// above the keyboard (visualViewport), again whenever the keyboard resizes.
{
  const phone = window.matchMedia('(max-width: 760px)');
  const isTextField = (el) => el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
    || (el.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'color', 'file', 'button'].includes(el.type)));
  let active = null;
  const reveal = () => {
    if (!active || !phone.matches) return;
    const vv = window.visualViewport;
    const viewTop = vv ? vv.offsetTop : 0;
    const viewBottom = viewTop + (vv ? vv.height : window.innerHeight);
    const stage = document.querySelector('.stage').getBoundingClientRect();
    const r = active.getBoundingClientRect();
    const top = Math.max(stage.bottom, viewTop) + 12;   // just below the pinned preview
    const bottom = viewBottom - 12;                      // just above the keyboard
    if (r.top < top) window.scrollBy(0, r.top - top);
    else if (r.bottom > bottom) window.scrollBy(0, r.bottom - bottom);
  };
  document.addEventListener('focusin', (e) => {
    if (!phone.matches || !isTextField(e.target) || !e.target.closest('.side')) return;
    active = e.target;
    document.body.classList.add('typing');
    // Let the keyboard open and the smaller preview settle, then position.
    setTimeout(reveal, 60);
    setTimeout(reveal, 350);
  });
  document.addEventListener('focusout', (e) => {
    if (e.target !== active) return;
    active = null;
    setTimeout(() => { if (!active) document.body.classList.remove('typing'); }, 150);
  });
  window.visualViewport?.addEventListener('resize', () => setTimeout(reveal, 30));
}

// ----------------------------------------------------------- drag & drop --
// Drop a font, an image or a project file anywhere on the app.
{
  const overlay = document.createElement('div');
  overlay.className = 'drop-overlay';
  overlay.innerHTML = '<div>Drop a font, image or <code>.dicemaster.json</code> project</div>';
  document.body.appendChild(overlay);
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; overlay.classList.add('on'); });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) overlay.classList.remove('on'); });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0; overlay.classList.remove('on');
    for (const file of e.dataTransfer.files) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (FONT_EXTS.includes(ext)) await addFontFile(file);
      else if (IMAGE_EXTS.includes(ext) || file.type.startsWith('image/')) await importImageFile(file);
      else if (ext === 'json') await openProject(file);
      else setStatus('err', `${file.name}: drop a font (.ttf .otf .woff .ttc), an image, or a .dicemaster.json project`);
    }
  });
}

// ----------------------------------------------------------------- boot ----
buildPanel();
history.reset();
savedFonts()
  .then((list) => {
    for (const f of list) {
      fontBuffers.set(f.key, f.data);
      if (!customFonts.some((c) => c.key === f.key)) customFonts.push({ key: f.key, name: f.name, source: 'saved' });
    }
  })
  .then(() => openSharedLink())
  .then(() => loadFont(settings.fontKey))
  .catch(() => { settings.fontKey = BUILTIN_FONTS[0].key; return loadFont(settings.fontKey); })
  .then(() => {
    if (!fontBuffers.has(settings.fontKey)) {
      const missing = settings.fontKey;
      settings.fontKey = BUILTIN_FONTS[0].key;
      setStatus('err', `Font "${missing.replace(/^\w+:/, '')}" isn't available in this browser session; using ${BUILTIN_FONTS[0].name}. Open the project file to restore it.`);
      return loadFont(settings.fontKey).then(() => buildPanel());
    }
    buildPanel();
  })
  .then(() => rebuild());
window.__dicemaster = { history, get settings() { return settings; }, get netView() { return netView; }, rebuild, selectFace, viewer, activateDie, setViewMode, addDice, saveProject, openProject, get result() { return lastResult; }, results };

// ------------------------------------------------------------- offline ----
// A service worker keeps every file the app needs, so after one visit it
// opens and builds dice with no connection (production builds only).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = !!navigator.serviceWorker.controller;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* offline use just isn't available */ });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // A newer version was installed in the background.
    if (hadController) setStatus('ok', 'DiceMaster was updated. Reload the page to use the new version (your project is kept).');
  });
}
window.addEventListener('offline', () => setStatus('ok', 'You\'re offline. Everything still works: designs, builds and exports all run in this browser.'));

balancePage = createBalancePage({
  get settings() { return settings; },
  get page() { return page; },
  results, history, worker, fontBuffers, sentFonts, buildPanel, rebuild, syncActive, dieName, dieSettings: previewSettings, normalize, loadFont, download, slug, setStatus, escapeHtml, check, inches, lenRange, smallLen,
});

/** Style Presets section, made on first use (the panel can be built early in startup). */
let presetsInstance = null;
function presetsPanel() {
  presetsInstance ||= createPresetsPanel({
  get settings() { return settings; },
  DEFAULT_SETTINGS, DEFAULT_LAYOUT, OVERRIDABLE, BUILTIN_FONTS, customFonts, fontBuffers, pick, activeEntry, buildPanel, rebuild, save, loadFont, setStatus, dieName, escapeHtml, scoped,
  });
  return presetsInstance;
}

setDesignView(designView);
