/**
 * Form controls for the settings panels: each binds to obj[key] and calls
 * onChange. Also the section/"Advanced" folds (their open state is
 * remembered), "?" help, and Title Case for labels.
 * Lengths (unit 'mm') show in inches when the units say so.
 */
export function createControls({ units, getSearch }) {
  const { INCH, inches, decimalsOf, niceStep, unitText } = units;

  /**
   * Title Case for headings, labels and option buttons. Short joining words
   * stay lowercase mid-title; words that already carry capitals or digits
   * (d20, 3MF, STL) or look like file names are left as they are.
   */
  const MINOR = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'or', 'per', 'the', 'to', 'vs', 'with']);

  function titleCase(text) {
    const words = String(text).split(' ');
    return words.map((w, i) => {
      const m = w.match(/^([^A-Za-z]*)([A-Za-z][\w'’-]*)(.*)$/);
      if (!m) return w;
      const [, pre, core, post] = m;
      if (/[A-Z0-9]/.test(core.slice(1)) || /\d/.test(core) || /\.\w/.test(post)) return w;
      const first = i === 0 || /[:(]$/.test(words[i - 1] || '') || pre.includes('(');
      const last = i === words.length - 1;
      if (!first && !last && MINOR.has(core.toLowerCase())) return pre + core.toLowerCase() + post;
      return pre + core.charAt(0).toUpperCase() + core.slice(1) + post;
    }).join(' ');
  }

  const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Generic control builders. Each binds to obj[key] and calls onChange.
  // Control labels by setting key, so undo history can name what changed.
  const fieldLabels = new Map();

  function noteLabel(key, label) { if (label && !fieldLabels.has(key)) fieldLabels.set(key, String(label).replace(/\s*\(.*\)$/, '')); }

  function field(label, input, hint) {
    hint = unitText(hint);
    const wrap = document.createElement('label');
    wrap.className = 'field';
    wrap.innerHTML = `<span class="lbl">${titleCase(label)}${hint ? ` <i class="hint" role="button" tabindex="0" aria-label="Help" title="${escapeHtml(hint)}" data-hint="${escapeHtml(hint)}">?</i>` : ''}</span>`;
    wrap.appendChild(input);
    return wrap;
  }

  /** Tag a control with the setting it edits (used to mark per-die overrides). */
  function keyed(el, key) { el.dataset.key = key; return el; }

  /**
   * Binding target for "This Die" editing: reads show the die's override if it
   * has one, otherwise the shared value; writes to override-able keys go to the
   * die's overrides, anything else to the shared object.
   */
  function scoped(shared, ov, keys = null) {
    return new Proxy({}, {
      get: (_, k) => (k in ov ? ov[k] : shared[k]),
      set: (_, k, v) => { if (!keys || keys.includes(k)) ov[k] = v; else shared[k] = v; return true; },
      has: (_, k) => k in ov || k in shared,
    });
  }

  function num(obj, key, { min, max, step, unit = '', onChange, id, hint, label }) {
    noteLabel(key, label);
    // Lengths in inches: the controls show inches, the setting stays in mm.
    const conv = unit === 'mm' && inches();
    const f = conv ? 1 / INCH : 1;
    const dstep = conv ? niceStep(step * f) : step;
    const show = (v) => (conv ? Number((v * f).toFixed(Math.max(3, decimalsOf(dstep)))) : v);
    const box = document.createElement('div');
    box.className = 'num';
    const r = document.createElement('input');
    r.type = 'range'; r.min = min * f; r.max = max * f; r.step = dstep; r.value = show(obj[key]);
    if (id) r.id = id;
    const n = document.createElement('input');
    n.type = 'number'; n.min = min * f; n.step = dstep; n.value = show(obj[key]);
    const u = document.createElement('span'); u.className = 'unit'; u.textContent = conv ? 'in' : unit;
    const set = (v, src) => {
      v = parseFloat(v);
      if (!Number.isFinite(v)) return;
      obj[key] = conv ? Number((v / f).toFixed(4)) : v;
      if (src !== r) r.value = v;
      if (src !== n) n.value = v;
      onChange();
    };
    r.oninput = () => set(r.value, r);
    n.onchange = () => set(n.value, n);
    box.append(r, n, u);
    return keyed(field(label, box, hint), key);
  }

  function select(obj, key, options, { onChange, label, hint }) {
    noteLabel(key, label);
    const s = document.createElement('select');
    for (const [v, t] of options) {
      const o = document.createElement('option');
      o.value = v; o.textContent = t;
      s.appendChild(o);
    }
    s.value = obj[key];
    s.onchange = () => { obj[key] = s.value; onChange(); };
    return keyed(field(label, s, hint), key);
  }

  function seg(obj, key, options, { onChange, label, hint }) {
    noteLabel(key, label);
    const box = document.createElement('div');
    box.className = 'seg';
    for (const [v, t] of options) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = titleCase(t); b.dataset.v = v;
      if (String(obj[key]) === String(v)) b.classList.add('on');
      b.onclick = () => {
        obj[key] = typeof obj[key] === 'boolean' ? v === 'true' : v;
        box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        onChange();
      };
      box.appendChild(b);
    }
    return keyed(field(label, box, hint), key);
  }

  function check(obj, key, { onChange, label, hint }) {
    noteLabel(key, label);
    const c = document.createElement('input');
    c.type = 'checkbox'; c.checked = !!obj[key];
    c.onchange = () => { obj[key] = c.checked; onChange(); };
    const f = field(label, c, hint);
    f.classList.add('check');
    return keyed(f, key);
  }

  function compass(obj, key, { onChange, label, hint }) {
    const grid = document.createElement('div');
    grid.className = 'compass';
    const cells = [
      ['top-left', '↖'], ['top', '↑'], ['top-right', '↗'],
      ['left', '←'], [null, '•'], ['right', '→'],
      ['bottom-left', '↙'], ['bottom', '↓'], ['bottom-right', '↘'],
    ];
    for (const [v, t] of cells) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = t;
      if (!v) { b.disabled = true; } else {
        b.title = v;
        if (obj[key] === v) b.classList.add('on');
        b.onclick = () => {
          obj[key] = v;
          grid.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
          onChange();
        };
      }
      grid.appendChild(b);
    }
    return keyed(field(label, grid, hint), key);
  }

  const openState = new Map();

  function section(title, open = true, intro = '') {
    intro = unitText(intro);
    const d = document.createElement('details');
    const key = title.replace(/:.*$/, '');
    d.open = openState.has(key) ? openState.get(key) : open;
    d.addEventListener('toggle', () => { if (!getSearch()) openState.set(key, d.open); });
    d.innerHTML = `<summary>${titleCase(title)}${intro ? ` <i class="hint" role="button" tabindex="0" aria-label="About this section" title="${escapeHtml(intro)}" data-hint="${escapeHtml(intro)}">?</i>` : ''}</summary>`;
    const body = document.createElement('div');
    body.className = 'body';
    d.appendChild(body);
    return [d, body];
  }

  /** Rarely needed settings, folded away under "Advanced" (remembered per place). */
  function advanced(key, ...els) {
    const d = document.createElement('details');
    d.className = 'adv';
    const k = `adv:${key}`;
    d.open = !!openState.get(k);
    d.addEventListener('toggle', () => { if (!getSearch()) openState.set(k, d.open); });
    d.innerHTML = '<summary>Advanced</summary>';
    const b = document.createElement('div');
    b.className = 'adv-body';
    b.append(...els.filter(Boolean));
    d.append(b);
    return d;
  }

  function toggleHint(i) {
    const inSummary = !!i.closest('summary');
    const host = inSummary ? i.closest('details').querySelector(':scope > .body') : i.closest('.field') || i.parentElement;
    const existing = host.querySelector(':scope > .hint-pop');
    document.querySelectorAll('.hint-pop').forEach((x) => x.remove());
    if (existing) return;
    if (inSummary) i.closest('details').open = true;
    const pop = document.createElement('div');
    pop.className = 'hint-pop';
    pop.textContent = i.dataset.hint;
    if (inSummary) host.prepend(pop); else i.closest('.lbl').after(pop);
  }

  return { MINOR, titleCase, escapeHtml, fieldLabels, noteLabel, field, keyed, scoped, num, select, seg, check, compass, openState, section, advanced, toggleHint };
}
