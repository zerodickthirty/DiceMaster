// Image import for face graphics: decode → rasterize → coverage → trace.
import { traceField } from './core/trace.js';

export const DEFAULT_TRACE = {
  source: 'auto',   // 'auto' | 'dark' | 'light' | 'alpha'
  threshold: 0.5,
  smooth: 1,        // blur radius in trace pixels
  detail: 0.25,     // simplification tolerance in trace pixels (lower = more points)
  minArea: 6,       // drop specks smaller than this many px²
  resolution: 720,  // longest side in pixels
};

export function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image'));
    img.src = src;
  });
}

/** Rasterize to a coverage field (1 = part of the graphic). */
export async function coverage(src, opts) {
  const img = await loadImage(src);
  const iw = img.naturalWidth || img.width || 512, ih = img.naturalHeight || img.height || 512;
  const res = opts.resolution;
  const k = res / Math.max(iw, ih);
  // Vector images (SVG) rasterize sharply at any size; bitmaps are resampled.
  const w = Math.max(8, Math.round(iw * k)), h = Math.max(8, Math.round(ih * k));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const n = w * h;
  let transparent = 0;
  for (let i = 0; i < n; i++) if (data[i * 4 + 3] < 250) transparent++;
  let mode = opts.source;
  if (mode === 'auto') mode = transparent > n * 0.01 ? 'alpha' : 'dark';
  const f = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = data[i * 4 + 3] / 255;
    const lum = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
    if (mode === 'alpha') f[i] = a;
    else if (mode === 'dark') f[i] = (1 - lum) * a;   // transparent counts as background
    else f[i] = lum * a;
  }
  return { field: f, w, h, mode };
}

export async function traceImage(src, opts) {
  const o = { ...DEFAULT_TRACE, ...opts };
  const { field, w, h, mode } = await coverage(src, o);
  const t = traceField(field, w, h, {
    threshold: o.threshold, smooth: o.smooth, simplify: o.detail, minArea: o.minArea,
  });
  return { ...t, mode };
}

/** Draw normalized contours (height 1, y up) into a canvas, even-odd filled. */
export function drawPreview(canvas, contours, aspect = 1) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  if (!contours?.length) return;
  const pad = 8;
  const s = Math.min((W - 2 * pad) / Math.max(aspect, 1e-6), H - 2 * pad);
  const ox = (W - aspect * s) / 2, oy = (H + s) / 2;
  ctx.beginPath();
  for (const ring of contours) {
    ring.forEach(([x, y], i) => (i ? ctx.lineTo(ox + x * s, oy - y * s) : ctx.moveTo(ox + x * s, oy - y * s)));
    ctx.closePath();
  }
  ctx.fillStyle = getComputedStyle(canvas).color || '#222';
  ctx.fill('evenodd');
}
