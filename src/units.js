/**
 * Millimeters or inches. Everything is stored, built and exported in
 * millimeters; these helpers only change how lengths are shown and typed.
 */
export function createUnits(getUnits) {
  // Everything is stored and exported in millimeters; inches are display only.
  const INCH = 25.4;

  const inches = () => getUnits() === 'in';

  const decimalsOf = (x) => { const t = String(x); return t.includes('e-') ? Number(t.split('e-')[1]) : (t.split('.')[1] || '').length; };

  /** 1, 2 or 5 times a power of ten, nearest x. */
  const niceStep = (x) => { const p = 10 ** Math.floor(Math.log10(x)); const m = x / p; return Number(((m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p).toPrecision(1)); };

  /** A length in the chosen units ("0.80 mm" / "0.031 in"); dp = decimals in mm. */
  function len(mm, dp = 2) { return inches() ? `${(mm / INCH).toFixed(dp + 1)} in` : `${mm.toFixed(dp)} mm`; }

  /** A range of lengths ("4.43–7.75 mm"). */
  function lenRange(a, b, dp = 2) { return inches() ? `${(a / INCH).toFixed(dp + 1)}–${(b / INCH).toFixed(dp + 1)} in` : `${a.toFixed(dp)}–${b.toFixed(dp)} mm`; }

  /** A tiny length (center-of-mass offsets): µm, or inches to 0.0001. */
  function smallLen(mm) {
    if (inches()) { const v = mm / INCH; return v < 0.00005 ? 'under 0.0001 in' : `${v.toFixed(4)} in`; }
    const um = mm * 1000; return um < 1 ? 'under 1 µm' : `${um.toFixed(0)} µm`;
  }

  /** Rewrite "0.5 mm" / "2–3 mm" inside text (hints, warnings) when showing inches. */
  function unitText(text) {
    if (!inches() || !text) return text;
    const conv = (n) => (Number(n) / INCH).toFixed(Math.max(2, decimalsOf(n) + 1));
    return String(text).replace(/(\d+(?:\.\d+)?)(\s*(?:–|-|to)\s*)(\d+(?:\.\d+)?)\s?mm\b/g, (_, a, mid, b) => `${conv(a)}${mid}${conv(b)} in`)
      .replace(/(\d+(?:\.\d+)?)\s?mm\b/g, (_, a) => `${conv(a)} in`);
  }

  return { INCH, inches, decimalsOf, niceStep, len, lenRange, smallLen, unitText };
}
