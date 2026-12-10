/**
 * The Balance page: center of mass and number odds for every die in the set,
 * a roll simulator, a comparison with an earlier version from History, and a
 * PDF of it all. Builds come from the app (ctx.results); the earlier version
 * is built on the worker's separate 'compare' lane.
 */
export function createBalancePage(ctx) {
  const { results, history, worker, fontBuffers, sentFonts, buildPanel, rebuild, syncActive, dieName, dieSettings, normalize, loadFont, download, slug, setStatus, escapeHtml, check, inches, lenRange, smallLen } = ctx;

  function balanceRating(offset, size) {
    const rel = offset / size;
    if (rel < 0.001) return ['good', 'Excellent'];
    if (rel < 0.003) return ['good', 'Good'];
    if (rel < 0.01) return ['warn', 'Fair'];
    return ['bad', 'Off-balance'];
  }

  // The Balance page: center of mass and number odds for every die in the set,
  // a roll simulator, and a comparison with an earlier version from History.
  let balanceSort = 'odds';  // 'odds' (most likely first) | 'number' (face order)
  let balanceView = 'odds';  // 'odds' | 'rolls'
  let rollCount = 10000;
  let rollSeq = 0;           // bumped by Roll Again
  const rollCache = new Map(); // die id -> { odds, count, seq, counts }
  const compare = { snap: null, label: '', results: new Map(), id: 0, pending: 0, error: '' };

  /** Per-number odds with their change from fair, or null. */
  function oddsRows(odds) {
    if (!odds?.length) return null;
    return odds.map((o) => ({ ...o, rel: o.p / o.fair - 1 }));
  }
  const oddsPct = (x) => `${Math.abs(100 * x) < 0.01 ? '<0.01' : Math.abs(100 * x).toFixed(2)}%`;
  const signed = (x) => `${Math.abs(x) < 1e-4 ? '' : x >= 0 ? '+' : '−'}${oddsPct(x)}`;
  const fmtInt = (n) => Math.round(n).toLocaleString('en-US');
  const extremes = (rows) => [Math.max(...rows.map((r) => r.rel)), Math.min(...rows.map((r) => r.rel))];
  const namesAt = (rows, v, strong = true) => rows.filter((r) => Math.abs(r.rel - v) < 1e-7).map((r) => (strong ? `<strong>${escapeHtml(r.name)}</strong>` : escapeHtml(r.name))).join(', ');

  /** "Most likely: 8 (…) · least likely: 13 (…)". */
  function oddsLine(rows) {
    if (!rows) return '';
    const [hi, lo] = extremes(rows);
    if (hi - lo < 1e-4) return '<div class="odds">Every number equally likely (within 0.01%).</div>';
    return `<div class="odds">Most likely: ${namesAt(rows, hi)} (${oddsPct(hi)} more often than fair) · least likely: ${namesAt(rows, lo)} (${oddsPct(lo)} less often)</div>`;
  }

  /** Sidebar version: "most likely 8 · least 13". */
  function oddsBrief(rows) {
    const [hi, lo] = extremes(rows);
    if (hi - lo < 1e-4) return '<div class="muted small">All numbers even</div>';
    return `<div class="small">Most likely <strong>${namesAt(rows, hi, false)}</strong> (+${oddsPct(hi)}) · least <strong>${namesAt(rows, lo, false)}</strong> (−${oddsPct(lo)})</div>`;
  }

  /** A bar from the center: value v on a scale where ±span fills a side. */
  const barFill = (v, span) => `<i class="${v >= 0 ? 'up' : 'down'}" style="width:${Math.min(50, 50 * Math.abs(v) / span).toFixed(1)}%"></i>`;
  const barTick = (v, span) => `<b class="was" style="left:${(50 + Math.max(-50, Math.min(50, 50 * v / span))).toFixed(1)}%"></b>`;

  /** Bar chart of every number (with the earlier version's value as a tick). */
  function oddsBars(rows, span, was) {
    const list = balanceSort === 'odds' ? [...rows].sort((a, b) => b.rel - a.rel) : rows;
    const prev = was ? new Map(was.map((r) => [r.name, r])) : null;
    return `<ul class="odds-bars${list.length > 24 ? ' many' : ''}">${list.map((r) => {
      const w = prev?.get(r.name);
      const tip = `${r.name}: ${(100 * r.p).toFixed(3)}% (fair ${(100 * r.fair).toFixed(3)}%)${w ? `; before ${(100 * w.p).toFixed(3)}%` : ''}`;
      return `<li title="${escapeHtml(tip)}"><span class="on">${escapeHtml(r.name)}</span><span class="bar">${barFill(r.rel, span)}${w ? barTick(w.rel, span) : ''}</span><span class="rel">${signed(r.rel)}</span><span class="muted">${(100 * r.p).toFixed(3)}%</span></li>`;
    }).join('')}</ul>`;
  }

  /** Simulated roll counts for one die (cached until its odds or the count change). */
  function rollsFor(id, rows) {
    const c = rollCache.get(id);
    if (c && c.odds === rows.src && c.count === rollCount && c.seq === rollSeq) return c.counts;
    const cum = []; let t = 0;
    for (const r of rows) { t += r.p; cum.push(t); }
    const counts = new Array(rows.length).fill(0);
    for (let i = 0; i < rollCount; i++) {
      const u = Math.random() * t;
      let lo = 0, hi = cum.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < u) lo = m + 1; else hi = m; }
      counts[lo]++;
    }
    rollCache.set(id, { odds: rows.src, count: rollCount, seq: rollSeq, counts });
    return counts;
  }

  /** Simulated counts for one die, each count's departure from fair, and a plain-words verdict. */
  function rollsData(id, rows) {
    const counts = rollsFor(id, rows);
    const n = rollCount;
    const dev = rows.map((r, i) => counts[i] / (n * r.fair) - 1);
    const span = Math.max(1e-4, ...dev.map(Math.abs));
    const [hi] = extremes(rows);
    const top = rows.find((r) => Math.abs(r.rel - hi) < 1e-7) || rows[0];
    // Luck: the spread of one number's count, as a share of what's expected.
    const luck = Math.sqrt((1 - top.fair) / (n * top.fair));
    const needed = hi > 1e-6 ? 4 * (1 - top.fair) / (top.fair * hi * hi) : Infinity;
    const extra = n * top.fair * hi;
    const verdict = hi < 1e-5
      ? 'This die is as good as fair: any pattern below is luck.'
      : `${needed > n
        ? `At ${fmtInt(n)} rolls, luck alone moves each count by about ±${oddsPct(luck)}, more than this die's biggest lean (${oddsPct(hi)} on ${top.name}), so this would look like a fair die.`
        : `At ${fmtInt(n)} rolls the lean (${oddsPct(hi)} on ${top.name}) is bigger than luck (about ±${oddsPct(luck)}), so it would start to show.`} You'd need roughly ${needed > 1e9 ? 'billions of' : fmtInt(Number(needed.toPrecision(2)))} rolls to notice it. Over ${fmtInt(n)} rolls, ${top.name} comes up about ${extra < 1 ? extra.toFixed(1) : fmtInt(extra)} more time${extra >= 1 && fmtInt(extra) === '1' ? '' : 's'} than on a fair die.`;
    const list = rows.map((r, i) => ({ r, i, d: dev[i], count: counts[i], diff: counts[i] - n * r.fair }));
    if (balanceSort === 'odds') list.sort((a, b) => b.d - a.d);
    return { list, span, verdict };
  }

  /** Rolls view for one die: counts against a fair die's, and whether luck hides the lean. */
  function rollsCard(id, rows) {
    const { list, span, verdict } = rollsData(id, rows);
    const n = rollCount;
    return `<p class="rolls-verdict">${escapeHtml(verdict)}</p><ul class="odds-bars rolls${list.length > 24 ? ' many' : ''}">${list.map(({ r, d, count, diff }) => `<li title="${escapeHtml(r.name)}: ${fmtInt(count)} rolls (a fair die averages ${fmtInt(n * r.fair)})"><span class="on">${escapeHtml(r.name)}</span><span class="bar">${barFill(d, span)}</span><span class="rel">${fmtInt(count)}</span><span class="muted">${diff >= 0 ? '+' : '−'}${fmtInt(Math.abs(diff))}</span></li>`).join('')}</ul>`;
  }

  function balanceOf(d, res = results) {
    const b = res.get(d.id)?.stats?.balance;
    if (!b) return null;
    const size = res === results && d.id === ctx.settings.activeDie ? ctx.settings.size : d.size;
    // A die weighted on purpose isn't off-balance: say what it favors instead.
    const [cls, word] = b.weight ? ['weighted', `Weighted toward ${b.weight.number}`] : balanceRating(b.offset, size);
    const rows = oddsRows(b.odds);
    if (rows) rows.src = b.odds;
    return { b, size, cls, word, rows };
  }

  function balanceSummary(x, was) {
    const { b, size } = x;
    const um = b.offset * 1000;
    const lean = b.leanFace && um >= 1 ? `, heavy toward face ${escapeHtml(b.leanFace)}` : '';
    const depths = b.depths ? `<div class="muted">Depths ${lenRange(b.depths.min, b.depths.max)}${b.depths.clamped ? ` (${b.depths.clamped} face${b.depths.clamped > 1 ? 's' : ''} at the limit)` : ''}</div>` : '';
    let before = '';
    if (was) {
      const change = was.b.offset > 1e-9 ? b.offset / was.b.offset - 1 : 0;
      const word = Math.abs(change) < 0.02 ? 'about the same' : change < 0 ? `${Math.round(-100 * change)}% closer to center` : `${Math.round(100 * change)}% further off center`;
      before = `<div class="was-line"><span class="badge ${was.cls}">${was.word}</span> before: ${smallLen(was.b.offset)} (${(100 * was.b.offset / was.size).toFixed(2)}%) → now ${word}</div>`;
    }
    return `<div>Center of mass ${smallLen(b.offset)} off center (${(100 * b.offset / size).toFixed(2)}% of size)${lean}</div>${depths}${before}`;
  }

  // ---- comparing with an earlier version ----
  function requestCompare(entry) {
    compare.results = new Map();
    compare.error = '';
    if (!entry) { compare.snap = null; compare.label = ''; compare.pending = 0; renderBalance(); return; }
    compare.snap = entry.snap;
    compare.label = entry.label;
    const snap = normalize(JSON.parse(entry.snap));
    const fontOf = (d) => d.overrides?.fontKey || snap.fontKey;
    const keys = [...new Set(snap.dice.map(fontOf))];
    const missing = keys.filter((k) => !fontBuffers.has(k));
    if (missing.length) {
      compare.pending = snap.dice.length;
      renderBalance();
      Promise.all(missing.map((k) => loadFont(k).catch(() => null))).then(() => {
        if (compare.snap !== entry.snap) return;
        if (keys.every((k) => fontBuffers.has(k))) requestCompare(entry);
        else { compare.error = 'That version uses a font that isn\'t available in this browser.'; compare.pending = 0; renderBalance(); }
      });
      return;
    }
    const id = ++compare.id;
    compare.pending = snap.dice.length;
    compare.dice = snap.dice;
    const jobs = snap.dice.map((d) => ({ dieId: d.id, fontKey: fontOf(d), settings: dieSettings(d, snap) }));
    const msg = { id, lane: 'compare', jobs, fontBuffers: {}, matchSet: snap.matchSet };
    for (const k of keys) if (!sentFonts.has(k)) { msg.fontBuffers[k] = fontBuffers.get(k).slice(0); sentFonts.add(k); }
    worker.postMessage(msg);
    renderBalance();
  }
  function onCompareMessage(r) {
    if (r.id !== compare.id) return;
    if (!r.ok) { compare.error = r.error; compare.pending = 0; renderBalance(); return; }
    if (r.kind === 'done') { compare.pending = 0; renderBalance(); return; }
    if (r.coarse) return;
    compare.results.set(r.dieId, { stats: r.stats });
    compare.pending = Math.max(0, compare.pending - 1);
    renderBalance();
  }
  /** History steps to compare with (newest first), not counting the current one. */
  function compareChoices() {
    const fmt = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return history.stack.map((h, i) => ({ h, i })).filter(({ i }) => i !== history.index).reverse()
      .map(({ h, i }) => ({ h, text: `Step ${i}: ${h.label} (${fmt(h.time)})` }));
  }

  const htmlText = (html) => { const el = document.createElement('div'); el.innerHTML = html; return el.textContent.trim(); };
  const BALANCE_NOTE = 'Under 0.1% of the die\'s size is far smaller than the effect of print layer lines or resin shrinkage. Number odds use the usual model for weighted dice: a die settles on a face in proportion to how much of the view from its center of mass that face fills, and the roll is the face on top (on a D4, the face that is down). Unnumbered faces count as rerolls. Real rolls also depend on the table, the throw and edge wear. Rolls are simulated from these odds.';

  /** Everything the PDF shows, from the same numbers as the page. */
  function balanceReportData() {
    const prevDice = compare.snap ? (compare.dice || []) : [];
    const all = ctx.settings.dice.map((d) => {
      const old = prevDice.find((p) => p.id === d.id);
      return { d, x: balanceOf(d), was: old ? balanceOf(old, compare.results) : null };
    });
    const span = Math.max(1e-4, ...all.flatMap((a) => [...(a.x?.rows || []), ...(a.was?.rows || [])].map((r) => Math.abs(r.rel))));
    const rolls = balanceView === 'rolls';
    const brief = (rows, which) => {
      if (!rows) return '—';
      const [hi, lo] = extremes(rows);
      if (hi - lo < 1e-4) return 'all even';
      const v = which === 'hi' ? hi : lo;
      return `${namesAt(rows, v, false)} (${which === 'hi' ? '+' : '−'}${oddsPct(v)})`;
    };
    return {
      title: 'Balance Report',
      project: ctx.settings.projectName || 'Dice set',
      date: new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }),
      paper: inches() ? 'letter' : 'a4',
      compareLabel: compare.snap ? `Compared with: ${compare.label}` : '',
      rollsLabel: rolls ? `${fmtInt(rollCount)} simulated rolls per die` : '',
      span,
      note: BALANCE_NOTE,
      summary: all.map(({ d, x }) => ({
        name: dieName(d), word: x?.word, cls: x?.cls,
        off: x ? `${smallLen(x.b.offset)} (${(100 * x.b.offset / x.size).toFixed(2)}%)` : 'not built',
        most: brief(x?.rows, 'hi'), least: brief(x?.rows, 'lo'),
      })),
      dice: all.filter((a) => a.x).map(({ d, x, was }) => {
        const lines = [...new DOMParser().parseFromString(balanceSummary(x, was), 'text/html').body.children].map((el) => el.textContent.trim());
        const out = { name: dieName(d), word: x.word, cls: x.cls, lines, odds: htmlText(oddsLine(x.rows)), rows: [] };
        if (!x.rows) return out;
        if (rolls) {
          const rd = rollsData(d.id, x.rows);
          out.verdict = rd.verdict;
          out.span = rd.span;
          out.rows = rd.list.map(({ r, d: dev, count, diff }) => ({ name: r.name, dev, count, countText: fmtInt(count), diffText: `${diff >= 0 ? '+' : '−'}${fmtInt(Math.abs(diff))}` }));
        } else {
          const prev = was?.rows ? new Map(was.rows.map((r) => [r.name, r.rel])) : null;
          const list = balanceSort === 'odds' ? [...x.rows].sort((a, b) => b.rel - a.rel) : x.rows;
          out.rows = list.map((r) => ({ name: r.name, rel: r.rel, was: prev?.get(r.name), relText: signed(r.rel), pText: `${(100 * r.p).toFixed(3)}%` }));
        }
        return out;
      }),
    };
  }

  async function exportBalancePdf() {
    const pending = ctx.settings.dice.filter((d) => !results.get(d.id)?.stats?.balance).length;
    if (pending || compare.pending) { setStatus('warn', 'Wait for the builds to finish, then export the PDF.'); return; }
    setStatus('busy', 'Making the PDF…');
    try {
      const { balancePdf } = await import('./balancepdf.js');
      const blob = balancePdf(balanceReportData());
      download(blob, `${slug(ctx.settings.projectName || 'dice')}-balance.pdf`);
      setStatus('ok', 'Balance report saved as a PDF.');
    } catch (err) {
      setStatus('err', `Couldn't make the PDF: ${err.message || err}`);
    }
  }

  function renderBalance() {
    if (ctx.page !== 'balance') return;
    const panel = document.getElementById('balancePanel');
    const stage = document.getElementById('balanceStage');
    const dice = ctx.settings.dice;
    const comparing = !!compare.snap;
    const prevDice = comparing ? (compare.dice || []) : [];
    const all = dice.map((d) => {
      const old = prevDice.find((p) => p.id === d.id);
      return { d, x: balanceOf(d), was: old ? balanceOf(old, compare.results) : null, inOld: !!old };
    });
    const ready = all.filter((a) => a.x);
    // One scale for every chart, so the dice can be compared at a glance.
    const span = Math.max(1e-4, ...all.flatMap((a) => [...(a.x?.rows || []), ...(a.was?.rows || [])].map((r) => Math.abs(r.rel))));
    const pending = dice.length - ready.length;

    // Sidebar: the set at a glance, and the balancing option.
    panel.innerHTML = `<div class="balance-intro">
        <p>Each die's center of mass, measured on the finished mesh against the same die without numbers (solid material), and how that changes which numbers come up.</p>
        <ul class="balance-list">${all.map(({ d, x, was }) => `<li><button type="button" class="link bal-jump" data-die="${escapeHtml(d.id)}">${escapeHtml(dieName(d))}</button> ${x
          ? `<span class="badge ${x.cls}">${x.word}</span> <span class="muted">${was ? `${(100 * was.b.offset / was.size).toFixed(2)}% → ` : ''}${(100 * x.b.offset / x.size).toFixed(2)}%</span>${x.rows ? oddsBrief(x.rows) : ''}`
          : '<span class="muted">building…</span>'}</li>`).join('')}</ul>
      </div>`;
    const opts = document.createElement('div');
    opts.className = 'balance-intro';
    opts.append(check(ctx.settings, 'balance', {
      label: 'Even out engraving volume (all dice)', onChange: () => { syncActive(); buildPanel(); rebuild(); },
      hint: 'Faces with more ink (like "20") are cut a little shallower and faces with less (like "1") a little deeper, so every face removes about the same volume and the center of mass stays in the middle. Depth varies between half and one and a half times the set depth. Not used with V-grooves. Dice with their own setting for this (in Surface › Engraving, for one die) keep it.',
    }));
    const note = document.createElement('p');
    note.className = 'muted small';
    note.textContent = BALANCE_NOTE;
    opts.append(note);
    panel.append(opts);
    for (const b of panel.querySelectorAll('.bal-jump')) b.onclick = () => stage.querySelector(`[data-card="${CSS.escape(b.dataset.die)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

    // Stage: one card per die, with every number.
    const choices = compareChoices();
    const seg = (attr, cur, items) => `<div class="seg balance-seg" role="group">${items.map(([v, t]) => `<button type="button" data-${attr}="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    const status = pending ? `Building ${pending} ${pending > 1 ? 'dice' : 'die'}…`
      : balanceView === 'odds' ? `Bars share one scale: full width is ${oddsPct(span)} from fair.${comparing ? ' Ticks mark the earlier version.' : ''}`
        : `${fmtInt(rollCount)} simulated rolls of each die. Bars show each count against a fair die's average.`;
    const cmpStatus = compare.error ? `<span class="err small">${escapeHtml(compare.error)}</span>` : comparing && compare.pending ? '<span class="muted small">Building the earlier version…</span>' : '';
    const scroll = stage.querySelector('.balance-grid')?.scrollTop || 0;
    stage.innerHTML = `<div class="balance-head">
        <h2>Balance: ${dice.length === 1 ? escapeHtml(dieName(dice[0])) : `whole set (${dice.length} dice)`}</h2>
        ${seg('view', balanceView, [['odds', 'Odds'], ['rolls', 'Simulated Rolls']])}
        ${balanceView === 'rolls' ? `<select class="roll-count" aria-label="Rolls per die">${[1000, 10000, 100000, 1000000].map((n) => `<option value="${n}"${n === rollCount ? ' selected' : ''}>${fmtInt(n)} rolls</option>`).join('')}</select><button type="button" class="roll-again">Roll Again</button>` : ''}
        ${seg('sort', balanceSort, [['odds', 'Most Likely First'], ['number', 'Face Order']])}
        <button type="button" class="pdf-btn" title="Save this report (every die, as shown: odds or simulated rolls, with any comparison) as a PDF">Export PDF</button>
        <div class="balance-sub"><span class="muted small">${status}</span>
          <label class="compare-pick small">Compare with <select class="compare-with"${choices.length ? '' : ' disabled'}><option value="">${choices.length ? 'Nothing' : 'No earlier versions yet'}</option>${choices.map((c, k) => `<option value="${k}"${c.h.snap === compare.snap ? ' selected' : ''}>${escapeHtml(c.text)}</option>`).join('')}</select></label>${cmpStatus}</div>
      </div>
      <div class="balance-grid">${all.map(({ d, x, was, inOld }) => `<section class="balance-card" data-card="${escapeHtml(d.id)}">
        <h3>${escapeHtml(dieName(d))} ${x ? `<span class="badge ${x.cls}">${x.word}</span>` : ''}</h3>
        ${!x ? '<p class="muted">Building…</p>'
          : `${balanceSummary(x, was)}${comparing && !inOld ? '<div class="was-line muted">Not in the earlier version.</div>' : ''}${oddsLine(x.rows)}${x.rows ? (balanceView === 'rolls' ? rollsCard(d.id, x.rows) : oddsBars(x.rows, span, was?.rows)) : ''}`}
      </section>`).join('')}</div>`;
    stage.querySelector('.balance-grid').scrollTop = scroll;
    for (const b of stage.querySelectorAll('[data-sort]')) b.onclick = () => { balanceSort = b.dataset.sort; renderBalance(); };
    for (const b of stage.querySelectorAll('[data-view]')) b.onclick = () => { balanceView = b.dataset.view; renderBalance(); };
    const rc = stage.querySelector('.roll-count');
    if (rc) rc.onchange = () => { rollCount = Number(rc.value); renderBalance(); };
    const again = stage.querySelector('.roll-again');
    if (again) again.onclick = () => { rollSeq++; renderBalance(); };
    stage.querySelector('.pdf-btn').onclick = exportBalancePdf;
    const cw = stage.querySelector('.compare-with');
    cw.onchange = () => requestCompare(cw.value === '' ? null : choices[Number(cw.value)].h);
  }

  return { render: renderBalance, onCompareMessage };
}
