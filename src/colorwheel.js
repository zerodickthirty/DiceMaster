/**
 * Colour wheel picker: a swatch button that opens a floating panel with a
 * hue/saturation wheel, a brightness slider, a hex box, some dice colours
 * and a link to the system picker. onInput(hex) fires live while choosing.
 */
const SWATCHES = ['#f4f1ea', '#e8e4dc', '#1d1f23', '#c62828', '#e86a1a', '#f2c230', '#2e7d32', '#1565c0', '#6a1b9a', '#d81b60', '#8d6e63', '#9aa3ad', '#d9a441', '#ffffff'];

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export function hexToHsv(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  const n = m ? parseInt(m[1], 16) : 0;
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: ((h * 60) + 360) % 360, s: max ? d / max : 0, v: max };
}
export function hsvToRgb(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}
export const hsvToHex = (h, s, v) => `#${hsvToRgb(h, s, v).map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`;

let openPanel = null;
function closeOpen() { openPanel?.close(); }
document.addEventListener('pointerdown', (e) => {
  if (openPanel && !openPanel.el.contains(e.target) && !openPanel.button.contains(e.target)) closeOpen();
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openPanel) { const b = openPanel.button; closeOpen(); b.focus(); } });
window.addEventListener('resize', () => openPanel?.place());
document.addEventListener('scroll', () => openPanel?.place(), true);

export function colorWheel(value, onInput, { label = 'Colour' } = {}) {
  let hex = value || '#ffffff';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'cw-swatch';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-label', `${label}: choose colour`);
  const chip = document.createElement('span'); chip.className = 'cw-chip';
  const code = document.createElement('span'); code.className = 'cw-code';
  button.append(chip, code);
  const show = () => { chip.style.background = hex; code.textContent = hex.toUpperCase(); };
  show();

  const set = (h, fire = true) => {
    if (!/^#[0-9a-f]{6}$/i.test(h)) return;
    hex = h.toLowerCase(); show();
    if (fire) onInput(hex);
  };

  button.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation(); // also stops the surrounding <label> re-clicking
    if (openPanel?.button === button) { closeOpen(); return; }
    closeOpen();
    openPanel = buildPanel(button, () => hex, set, label);
  });
  Object.defineProperty(button, 'value', { get: () => hex, set: (h) => set(h, false) });
  return button;
}

function buildPanel(button, get, set, label) {
  let { h, s, v } = hexToHsv(get());
  const el = document.createElement('div');
  el.className = 'cw-panel';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', label);
  const SIZE = 184;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  el.innerHTML = `
    <div class="cw-wheel"><canvas width="${SIZE * dpr}" height="${SIZE * dpr}" style="width:${SIZE}px;height:${SIZE}px" aria-label="Hue and saturation"></canvas><span class="cw-dot"></span></div>
    <input class="cw-v" type="range" min="0" max="100" step="1" aria-label="Brightness" />
    <div class="cw-row"><span class="cw-now"></span><input class="cw-hex" type="text" maxlength="7" spellcheck="false" aria-label="Hex colour" /></div>
    <div class="cw-swatches">${SWATCHES.map((c) => `<button type="button" data-c="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}</div>
    <label class="cw-system">System picker…<input type="color" /></label>`;
  document.body.append(el);
  const canvas = el.querySelector('canvas'), dot = el.querySelector('.cw-dot');
  const vIn = el.querySelector('.cw-v'), hexIn = el.querySelector('.cw-hex'), now = el.querySelector('.cw-now');
  const sys = el.querySelector('.cw-system input');
  const ctx = canvas.getContext('2d');

  const drawWheel = () => {
    const n = canvas.width, img = ctx.createImageData(n, n), d = img.data, R = n / 2;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const dx = x + 0.5 - R, dy = y + 0.5 - R, r = Math.hypot(dx, dy) / R;
      const i = (y * n + x) * 4;
      if (r > 1) { d[i + 3] = 0; continue; }
      const [rr, gg, bb] = hsvToRgb((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, r, v);
      d[i] = rr * 255; d[i + 1] = gg * 255; d[i + 2] = bb * 255;
      d[i + 3] = r > 1 - 1.5 / R ? 255 * (1 - r) * R / 1.5 : 255; // soft edge
    }
    ctx.putImageData(img, 0, 0);
  };
  const sync = (fromHex = false) => {
    const hx = hsvToHex(h, s, v);
    const a = h * Math.PI / 180;
    dot.style.left = `${SIZE / 2 + Math.cos(a) * s * SIZE / 2}px`;
    dot.style.top = `${SIZE / 2 + Math.sin(a) * s * SIZE / 2}px`;
    dot.style.background = hx;
    vIn.value = Math.round(v * 100);
    vIn.style.background = `linear-gradient(to right, #000, ${hsvToHex(h, s, 1)})`;
    now.style.background = hx;
    if (document.activeElement !== hexIn) hexIn.value = hx.toUpperCase();
    sys.value = hx;
    if (!fromHex) set(hx);
  };

  // Wheel: drag to choose hue (angle) and saturation (distance from centre).
  const pickAt = (e) => {
    const r = canvas.getBoundingClientRect();
    const dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
    h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
    s = clamp(Math.hypot(dx, dy) / (r.width / 2), 0, 1);
    if (v < 0.05) { v = 1; drawWheel(); } // picking a hue on black would show nothing
    sync();
  };
  canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); pickAt(e); });
  canvas.addEventListener('pointermove', (e) => { if (canvas.hasPointerCapture(e.pointerId)) pickAt(e); });
  canvas.style.touchAction = 'none';
  // Arrow keys on the wheel: left/right hue, up/down saturation.
  canvas.tabIndex = 0;
  canvas.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft') h = (h - step + 360) % 360;
    else if (e.key === 'ArrowRight') h = (h + step) % 360;
    else if (e.key === 'ArrowUp') s = clamp(s + step / 100, 0, 1);
    else if (e.key === 'ArrowDown') s = clamp(s - step / 100, 0, 1);
    else return;
    e.preventDefault(); sync();
  });
  vIn.addEventListener('input', () => { v = vIn.value / 100; drawWheel(); sync(); });
  hexIn.addEventListener('input', () => {
    let t = hexIn.value.trim(); if (!t.startsWith('#')) t = `#${t}`;
    if (/^#[0-9a-f]{6}$/i.test(t)) { ({ h, s, v } = hexToHsv(t)); drawWheel(); set(t); sync(true); }
  });
  hexIn.addEventListener('blur', () => sync(true));
  const useHex = (c) => { ({ h, s, v } = hexToHsv(c)); drawWheel(); sync(); };
  el.querySelector('.cw-swatches').addEventListener('click', (e) => { const c = e.target.dataset?.c; if (c) useHex(c); });
  sys.addEventListener('input', () => useHex(sys.value));

  const place = () => {
    const b = button.getBoundingClientRect(), w = el.offsetWidth, ht = el.offsetHeight;
    let left = clamp(b.left, 8, window.innerWidth - w - 8);
    let top = b.bottom + 6;
    if (top + ht > window.innerHeight - 8) top = Math.max(8, b.top - ht - 6);
    el.style.left = `${left}px`; el.style.top = `${top}px`;
  };
  drawWheel(); sync(true); place();
  button.setAttribute('aria-expanded', 'true');
  canvas.focus({ preventScroll: true });
  const panel = {
    el, button, place,
    close() { el.remove(); button.setAttribute('aria-expanded', 'false'); if (openPanel === panel) openPanel = null; },
  };
  return panel;
}
