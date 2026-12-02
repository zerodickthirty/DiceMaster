// Fonts installed on the user's computer, via the Local Font Access API
// (Chrome / Edge desktop). The browser asks the user for permission the
// first time. Other browsers fall back to uploading a font file.
import { parse } from 'opentype.js/dist/opentype.mjs';

export const localFontsSupported = () => typeof window !== 'undefined' && 'queryLocalFonts' in window;

/** All installed font faces, sorted by family then style. */
export async function listLocalFonts() {
  const fonts = await window.queryLocalFonts();
  return [...fonts]
    .map((f) => ({ postscriptName: f.postscriptName, fullName: f.fullName, family: f.family, style: f.style, data: f }))
    .sort((a, b) => a.family.localeCompare(b.family) || a.style.localeCompare(b.style));
}

/**
 * Raw sfnt bytes for one installed face. Fonts that ship as collections
 * (.ttc, common on macOS and Windows) hold several faces in one file; the
 * requested face is extracted into a standalone font opentype.js can read.
 */
export async function loadLocalFont(face) {
  const buf = await (await face.data.blob()).arrayBuffer();
  if (tag(new DataView(buf), 0) !== 'ttcf') {
    parse(buf.slice(0)); // throws if unreadable (e.g. bitmap-only fonts)
    return buf;
  }
  const subs = ttcFonts(buf);
  for (const sub of subs) {
    try {
      const f = parse(sub.slice(0));
      if (postScriptName(f) === face.postscriptName) return sub;
    } catch { /* try the next face */ }
  }
  if (subs.length) return subs[0];
  throw new Error('Could not read this font collection');
}

/** opentype.js 2 nests names by platform; older builds keep them flat. */
export function postScriptName(f) {
  const n = f.names || {};
  const pick = (o) => o?.postScriptName?.en ?? Object.values(o?.postScriptName || {})[0];
  return pick(n) ?? pick(n.windows) ?? pick(n.macintosh);
}

function tag(dv, o) {
  return String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
}

/** Split a TrueType collection into standalone sfnt buffers. */
export function ttcFonts(buf) {
  const dv = new DataView(buf);
  const n = dv.getUint32(8);
  const out = [];
  for (let i = 0; i < n; i++) {
    const off = dv.getUint32(12 + i * 4);
    const numTables = dv.getUint16(off + 4);
    const recs = [];
    for (let t = 0; t < numTables; t++) {
      const r = off + 12 + t * 16;
      recs.push({ tag: dv.getUint32(r), sum: dv.getUint32(r + 4), offset: dv.getUint32(r + 8), length: dv.getUint32(r + 12) });
    }
    const headerLen = 12 + numTables * 16;
    const total = recs.reduce((s, r) => s + ((r.length + 3) & ~3), headerLen);
    const outBuf = new ArrayBuffer(total);
    const o = new DataView(outBuf);
    const bytes = new Uint8Array(outBuf);
    // Offset table: copy sfnt version + search fields as-is.
    for (let k = 0; k < 12; k++) o.setUint8(k, dv.getUint8(off + k));
    let pos = headerLen;
    recs.forEach((r, t) => {
      const h = 12 + t * 16;
      o.setUint32(h, r.tag); o.setUint32(h + 4, r.sum); o.setUint32(h + 8, pos); o.setUint32(h + 12, r.length);
      bytes.set(new Uint8Array(buf, r.offset, r.length), pos);
      pos += (r.length + 3) & ~3;
    });
    out.push(outBuf);
  }
  return out;
}

/** A font's display names, across opentype.js 1/2 name layouts. */
export function fontNames(f) {
  const n = f.names || {};
  const get = (k) => {
    for (const src of [n, n.windows, n.macintosh]) {
      const v = src?.[k];
      if (v) return v.en ?? Object.values(v)[0];
    }
    return undefined;
  };
  const family = get('preferredFamily') || get('fontFamily') || 'Font';
  const style = get('preferredSubfamily') || get('fontSubfamily') || '';
  return { family, style, fullName: get('fullName') || `${family} ${style}`.trim(), postScriptName: postScriptName(f) };
}

/**
 * Every usable face in a font file. Single fonts give one face; collections
 * (.ttc/.otc) give one per face inside. WOFF2 isn't readable by opentype.js,
 * so it gets a clear error instead of a parse failure.
 */
export function facesFromFile(buf) {
  const dv = new DataView(buf);
  const sig = buf.byteLength >= 4 ? tag(dv, 0) : '';
  if (sig === 'wOF2') throw new Error('WOFF2 fonts aren\'t supported yet. Use the .ttf, .otf or .woff version of the font');
  const bufs = sig === 'ttcf' ? ttcFonts(buf) : [buf];
  const faces = [];
  for (const b of bufs) {
    try {
      const font = parse(b.slice(0));
      faces.push({ data: b, ...fontNames(font) });
    } catch { /* skip unreadable faces (e.g. bitmap-only) */ }
  }
  if (!faces.length) throw new Error('No readable outline fonts in this file');
  return faces;
}
