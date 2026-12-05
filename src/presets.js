/**
 * Style presets: a named "look" (font, engraving, edges, placement) but not
 * the dice themselves. Presets you save are kept in the browser for every
 * project, and inside each project file that uses them.
 */
export const PRESETS_KEY = 'dicemaster.presets.v1'; // saved presets, shared by all projects

// A preset is a named "look": font, engraving, edges and placement, but not
// the dice themselves (type, size, numbers). Presets you save are kept in the
// browser for every project, and inside each project file that uses them.
const PRESET_LAYOUT_KEYS = ['mode', 'margin', 'sizeMode', 'size', 'fill', 'uniform', 'centerOn'];

const BUILTIN_PRESETS = [
  { name: 'Classic', note: 'Rounded edges, crisp engraving', values: { fontKey: 'roboto-condensed', edges: 'rounded' } },
  { name: 'Sharp & Clean', note: 'Knife edges, tapered engraving', values: { fontKey: 'oswald', edges: 'sharp', depth: 0.8, draftAngle: 8 }, layout: { margin: 1 } },
  { name: 'Chiseled', note: 'V-grooves, beveled edges, serif', values: { fontKey: 'cinzel', engraveStyle: 'vgroove', vAngle: 30, depth: 0.8, edges: 'chamfer', chamfer: 0.6 } },
  { name: 'Raised', note: 'Embossed numbers, soft edges', values: { style: 'emboss', depth: 0.5, draftAngle: 10, edges: 'rounded', rounding: 1.2 } },
  { name: 'Framed', note: 'Border on every face, beveled', values: { fontKey: 'bebas', border: 'line', edges: 'chamfer', chamfer: 0.5 } },
  { name: 'Sci-Fi Outline', note: 'Hollow numbers, double border', values: { fontKey: 'orbitron', engraveStyle: 'outline', outlineWidth: 0.4, border: 'double', edges: 'sharp' } },
].map((p) => ({ ...p, builtin: true }));

function loadPresetLibrary() {
  try { return JSON.parse(localStorage.getItem(PRESETS_KEY) || '[]') || []; } catch { return []; }
}

function savePresetLibrary(list) {
  try { localStorage.setItem(PRESETS_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}

/** The project's presets plus the browser library, by name (project wins). */
export function mergePresets(list) {
  const out = Array.isArray(list) ? list.filter((p) => p?.name && p.values) : [];
  for (const p of loadPresetLibrary()) if (!out.some((q) => q.name === p.name)) out.push(p);
  return out;
}

/** The Style Presets section (Dice tab). */
export function createPresetsPanel(ctx) {
  const { DEFAULT_SETTINGS, DEFAULT_LAYOUT, OVERRIDABLE, BUILTIN_FONTS, customFonts, fontBuffers, pick, activeEntry, buildPanel, rebuild, save, loadFont, setStatus, dieName, escapeHtml, scoped } = ctx;

  /** Every override-able value of a preset, defaults filled in. */
  function presetValues(p) {
    const base = { ...pick(DEFAULT_SETTINGS, OVERRIDABLE), fontKey: 'roboto-condensed' };
    return { values: { ...base, ...p.values }, layout: { ...pick(DEFAULT_LAYOUT, PRESET_LAYOUT_KEYS), ...(p.layout || {}) } };
  }
  const fontUsable = (key) => BUILTIN_FONTS.some((f) => f.key === key) || fontBuffers.has(key) || key.startsWith('local:');

  function presetMatches(p, S, LAY) {
    const { values, layout } = presetValues(p);
    return Object.entries(values).every(([k, v]) => JSON.stringify(S[k]) === JSON.stringify(v))
      && Object.entries(layout).every(([k, v]) => JSON.stringify(LAY[k]) === JSON.stringify(v));
  }

  async function applyPreset(p, dieScope) {
    const { values, layout } = presetValues(p);
    const S = dieScope ? scoped(ctx.settings, ctx.settings.overrides, OVERRIDABLE) : ctx.settings;
    const LAY = dieScope ? scoped(ctx.settings.layout, ctx.settings.overrides.layout ||= {}) : ctx.settings.layout;
    let note = '';
    if (!fontUsable(values.fontKey)) {
      note = ` (its font "${p.fontName || values.fontKey}" isn't available here, so the current font is kept)`;
      delete values.fontKey;
    }
    Object.assign(S, values);
    for (const [k, v] of Object.entries(layout)) LAY[k] = v;
    if (values.fontKey) await loadFont(values.fontKey);
    buildPanel(); rebuild();
    setStatus('ok', `Applied "${p.name}" to ${dieScope ? dieName(activeEntry()) : 'the whole set'}${note}`);
  }

  function saveCurrentAsPreset(dieScope) {
    const name = (prompt('Name for this preset:', '') || '').trim();
    if (!name) return;
    const S = dieScope ? scoped(ctx.settings, ctx.settings.overrides, OVERRIDABLE) : ctx.settings;
    const LAY = dieScope ? scoped(ctx.settings.layout, ctx.settings.overrides.layout || {}) : ctx.settings.layout;
    const values = Object.fromEntries(OVERRIDABLE.map((k) => [k, structuredClone(S[k])]));
    const layout = Object.fromEntries(PRESET_LAYOUT_KEYS.map((k) => [k, LAY[k]]));
    const fontName = [...BUILTIN_FONTS, ...customFonts].find((f) => f.key === values.fontKey)?.name;
    const preset = { name, values, layout, fontName };
    if (BUILTIN_PRESETS.some((b) => b.name === name)) { alert(`"${name}" is a built-in preset; pick another name.`); return; }
    const replace = ctx.settings.presets.some((q) => q.name === name);
    if (replace && !confirm(`Replace your preset "${name}"?`)) return;
    ctx.settings.presets = [...ctx.settings.presets.filter((q) => q.name !== name), preset];
    savePresetLibrary([...loadPresetLibrary().filter((q) => q.name !== name), preset]);
    save(); buildPanel();
    setStatus('ok', `Saved preset "${name}"`);
  }

  function deletePreset(name) {
    if (!confirm(`Delete the preset "${name}"? (Dice already using its ctx.settings keep them.)`)) return;
    ctx.settings.presets = ctx.settings.presets.filter((q) => q.name !== name);
    savePresetLibrary(loadPresetLibrary().filter((q) => q.name !== name));
    save(); buildPanel();
  }

  function renderPresets(body, dieScope) {
    const S = dieScope ? scoped(ctx.settings, ctx.settings.overrides, OVERRIDABLE) : ctx.settings;
    const LAY = dieScope ? scoped(ctx.settings.layout, ctx.settings.overrides.layout || {}) : ctx.settings.layout;
    const p = document.createElement('p');
    p.className = 'muted small';
    p.textContent = `Apply a complete look (font, engraving, edges, placement) to ${dieScope ? `${dieName(activeEntry())} only` : 'the whole set'}. Numbers, sizes and die shapes are left alone; Undo reverts.`;
    body.append(p);
    const grid = document.createElement('div');
    grid.className = 'preset-grid';
    for (const pr of [...BUILTIN_PRESETS, ...ctx.settings.presets]) {
      const card = document.createElement('div');
      card.className = `preset${presetMatches(pr, S, LAY) ? ' on' : ''}`;
      const b = document.createElement('button');
      b.type = 'button';
      const font = [...BUILTIN_FONTS, ...customFonts].find((f) => f.key === presetValues(pr).values.fontKey)?.name || pr.fontName || '';
      b.innerHTML = `<strong>${escapeHtml(pr.name)}</strong><span>${escapeHtml(pr.note || font)}</span>`;
      b.onclick = () => applyPreset(pr, dieScope);
      card.append(b);
      if (!pr.builtin) {
        const x = document.createElement('button');
        x.type = 'button'; x.className = 'x'; x.textContent = '×'; x.title = `Delete ${pr.name}`;
        x.onclick = () => deletePreset(pr.name);
        card.append(x);
      }
      grid.append(card);
    }
    body.append(grid);
    const add = document.createElement('button');
    add.type = 'button'; add.className = 'link';
    add.textContent = 'Save Current Look as a Preset…';
    add.onclick = () => saveCurrentAsPreset(dieScope);
    body.append(add);
  }

  return { renderPresets };
}
