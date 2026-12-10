/**
 * Balance report as a PDF: a summary table of the set, then every die with
 * its center-of-mass numbers and a bar for each number's odds (and, when the
 * report was made from the Simulated Rolls view, the simulated counts).
 *
 * Takes plain data (built by the Balance page), so it has no app state:
 * {
 *   title, project, date, paper: 'letter' | 'a4', note, compareLabel?, rollsLabel?,
 *   span,                       // bar scale: |rel| that fills half a bar
 *   dice: [{ name, word, cls, lines: [string], odds: string, verdict?: string,
 *            rows: [{ name, rel, p, was?, count?, diff? }] }],
 *   summary: [{ name, word, cls, off, most, least }],
 * }
 */
import { jsPDF } from 'jspdf';

// The standard PDF fonts only cover Latin-1 (plus a few symbols).
const clean = (t) => String(t ?? '')
  .replace(/−/g, '-').replace(/→/g, '->').replace(/≈/g, '~').replace(/±/g, '+/-')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...')
  .replace(/[^\x20-\x7e\xa0-\xff–—·•]/g, '');

const BADGE = { good: [[220, 241, 226], [30, 110, 60]], warn: [[252, 238, 205], [140, 95, 10]], bad: [[250, 222, 218], [160, 40, 30]], weighted: [[225, 234, 255], [31, 79, 191]] };
const UP = [58, 143, 92], DOWN = [192, 87, 62], INK = [30, 32, 36], MUTED = [110, 114, 122], LINE = [215, 215, 210];

export function balancePdf(data) {
  const doc = new jsPDF({ unit: 'mm', format: data.paper === 'letter' ? 'letter' : 'a4' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const M = 16, bottom = H - 16;
  let y = M;
  const color = (c) => doc.setTextColor(...c);
  const font = (size, style = 'normal') => { doc.setFont('helvetica', style); doc.setFontSize(size); };
  const text = (t, x, yy, opts) => doc.text(clean(t), x, yy, opts);
  const wrap = (t, width) => doc.splitTextToSize(clean(t), width);
  const room = (h) => { if (y + h > bottom) { doc.addPage(); y = M; } };
  const para = (t, size = 9.5, c = INK, style = 'normal', width = W - 2 * M, x = M) => {
    font(size, style); color(c);
    const lines = wrap(t, width);
    const lh = size * 0.42;
    for (const l of lines) { room(lh); text(l, x, y + lh * 0.8); y += lh; }
  };
  const badge = (word, cls, x, yy) => {
    const [bg, fg] = BADGE[cls] || BADGE.good;
    font(8, 'bold');
    const w = doc.getTextWidth(clean(word)) + 4;
    doc.setFillColor(...bg); doc.roundedRect(x, yy - 3.4, w, 4.6, 2, 2, 'F');
    color(fg); text(word, x + 2, yy);
    return w;
  };

  // ---- title
  font(18, 'bold'); color(INK); text(data.title, M, y + 6); y += 10;
  font(10); color(MUTED);
  text([data.project, data.date, data.compareLabel, data.rollsLabel].filter(Boolean).join('  ·  '), M, y + 3); y += 8;

  // ---- summary table
  const cols = [M, M + 34, M + 58, M + 92, M + 138];
  font(8, 'bold'); color(MUTED);
  ['DIE', 'RATING', 'OFF CENTER', 'MOST LIKELY', 'LEAST LIKELY'].forEach((h, i) => text(h, cols[i], y + 3));
  y += 5;
  doc.setDrawColor(...LINE); doc.line(M, y, W - M, y);
  for (const r of data.summary) {
    room(7);
    y += 5.6;
    font(10, 'bold'); color(INK); text(r.name, cols[0], y);
    if (r.word) badge(r.word, r.cls, cols[1], y);
    font(9.5); color(INK);
    text(r.off, cols[2], y); text(r.most, cols[3], y); text(r.least, cols[4], y);
    y += 1.6; doc.setDrawColor(...LINE); doc.line(M, y, W - M, y);
  }
  y += 6;

  // ---- one section per die
  for (const d of data.dice) {
    // Keep a die's section on one page when it fits on one.
    const nRows = d.rows?.length || 0;
    const est = 10 + (d.lines.length + 1) * 4.2 + (d.verdict ? 14 : 0) + Math.ceil(nRows / (nRows > 12 ? 2 : 1)) * 4.4 + 4;
    if (y + est > bottom && est <= bottom - M) { doc.addPage(); y = M; }
    room(30);
    font(13, 'bold'); color(INK); text(d.name, M, y + 5);
    const nameW = doc.getTextWidth(clean(d.name));
    if (d.word) badge(d.word, d.cls, M + nameW + 3, y + 4.6);
    y += 8;
    for (const l of d.lines) para(l, 9.5, INK);
    if (d.odds) para(d.odds, 9.5, INK, 'bold');
    if (d.verdict) { y += 1; para(d.verdict, 8.5, MUTED); }
    y += 2;
    if (!d.rows?.length) { y += 4; continue; }
    // Bars: two columns for dice with many numbers.
    const nCol = d.rows.length > 12 ? 2 : 1;
    const gap = 8;
    const colW = (W - 2 * M - gap * (nCol - 1)) / nCol;
    const rowH = 4.4;
    const perCol = Math.ceil(d.rows.length / nCol);
    const rolls = d.rows.some((r) => r.count != null);
    let i = 0;
    while (i < d.rows.length) {
      // As many rows as fit on this page, split across the columns.
      const fit = Math.max(1, Math.floor((bottom - y) / rowH));
      const take = Math.min(perCol, fit);
      const chunk = d.rows.slice(i, i + take * nCol);
      chunk.forEach((r, k) => {
        const c = Math.floor(k / take), row = k % take;
        const x = M + c * (colW + gap), yy = y + row * rowH + 3.2;
        const labelW = 10, numW = rolls ? 30 : 32;
        const bx = x + labelW + 2, bw = colW - labelW - numW - 4, mid = bx + bw / 2;
        font(8.5, 'bold'); color(INK); text(r.name, x + labelW, yy, { align: 'right' });
        doc.setFillColor(236, 236, 232); doc.rect(bx, yy - 2.4, bw, 2.6, 'F');
        const v = rolls ? r.dev : r.rel;
        const wv = Math.min(bw / 2, (bw / 2) * Math.abs(v) / (rolls ? d.span : data.span));
        doc.setFillColor(...(v >= 0 ? UP : DOWN));
        if (wv > 0.05) doc.rect(v >= 0 ? mid : mid - wv, yy - 2.4, wv, 2.6, 'F');
        doc.setDrawColor(150, 150, 150); doc.setLineWidth(0.15); doc.line(mid, yy - 2.8, mid, yy + 0.6);
        if (r.was != null) {
          const tx = mid + Math.max(-bw / 2, Math.min(bw / 2, (bw / 2) * r.was / data.span));
          doc.setDrawColor(...INK); doc.setLineWidth(0.4); doc.line(tx, yy - 3, tx, yy + 0.8);
        }
        font(8); color(INK);
        text(rolls ? r.countText : r.relText, x + colW - numW + 13, yy, { align: 'right' });
        color(MUTED); text(rolls ? r.diffText : r.pText, x + colW, yy, { align: 'right' });
      });
      y += Math.min(take, chunk.length) * rowH + 1;
      i += take * nCol;
      if (i < d.rows.length) { doc.addPage(); y = M; }
    }
    y += 6;
  }

  // ---- method note
  room(20);
  doc.setDrawColor(...LINE); doc.line(M, y, W - M, y); y += 4;
  para(data.note, 8, MUTED);

  // ---- page numbers
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    font(8); color(MUTED);
    text(`${data.project} · Balance report`, M, H - 8);
    text(`Page ${p} of ${pages}`, W - M, H - 8, { align: 'right' });
  }
  return doc.output('blob');
}
