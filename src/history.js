/**
 * Undo/redo over whole-project snapshots, with a readable label for each
 * step and the History list (☰). A burst of changes (a slider drag) becomes
 * one step, recorded once things settle. View-only settings and which die is
 * selected aren't edits, so they're left out of the comparison.
 *
 * The app supplies: snapshot() -> JSON string; restore(obj) puts a snapshot
 * back (keeping the view); afterRestore() rebuilds; plus labels and results
 * for describing changes.
 */
export const VIEW_KEYS = ['units', 'panelTab', 'presets', 'pictureWidth', 'pictureBg', 'pictureShape', 'pictureNames', 'editScope', 'color', 'ink', 'coreColor', 'showOverlay', 'showWire', 'finish', 'showBanana', 'showCore', 'autoLookAtFace', 'viewMode', 'activeDie'];

export function createHistory(ctx) {
  /** A short description of what changed between two project snapshots. */
  function describeChange(a, b) {
    if (!a) return 'Start';
    const nameOf = (d, list) => { const same = list.filter((x) => x.type === d.type); return `${d.type.toUpperCase()}${same.length > 1 ? ` #${same.indexOf(d) + 1}` : ''}`; };
    const ids = (s) => s.dice.map((d) => d.id);
    const added = b.dice.filter((d) => !ids(a).includes(d.id)), removed = a.dice.filter((d) => !ids(b).includes(d.id));
    if (added.length) return `Added ${added.map((d) => nameOf(d, b.dice)).join(', ')}`;
    if (removed.length) return `Removed ${removed.map((d) => nameOf(d, a.dice)).join(', ')}`;
    if (ids(a).join() !== ids(b).join()) return 'Reordered dice';
    // Flatten to path -> value; long strings (picture data) count as one value.
    const flat = (o, pre, out, depth = 0) => {
      if (o && typeof o === 'object' && depth < 6) {
        const entries = Array.isArray(o) ? o.map((v, i) => [i, v]) : Object.entries(o);
        if (!entries.length) out[pre] = Array.isArray(o) ? '[]' : '{}';
        for (const [k, v] of entries) flat(v, pre ? `${pre}.${k}` : String(k), out, depth + 1);
      } else out[pre] = typeof o === 'string' && o.length > 120 ? `#${o.length}:${o.slice(0, 40)}:${o.slice(-40)}` : (o && typeof o === 'object' ? JSON.stringify(o) : o);
      return out;
    };
    const strip = (s) => { const o = { ...s }; for (const k of [...VIEW_KEYS, ...ctx.DIE_KEYS, 'dice']) delete o[k]; return o; };
    const A = flat(strip(a), '', {}), B = flat(strip(b), '', {});
    b.dice.forEach((d, i) => { const da = a.dice.find((x) => x.id === d.id); flat(da, `@${i}`, A); flat(d, `@${i}`, B); });
    let paths = [...new Set([...Object.keys(A), ...Object.keys(B)])].filter((p) => A[p] !== B[p] && !/\.draft(\.|$)/.test(p));
    // An empty group ({} / []) that gained or lost members is the same change as those members.
    paths = paths.filter((p) => !paths.some((q) => q !== p && q.startsWith(`${p}.`)));
    if (!paths.length) return 'Change';
    const human = (k) => ctx.fieldLabels.get(k) || k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase()).replace(/\b([A-Z])([a-z])/g, (m, x, y) => (m === k.slice(0, 2) ? m : x.toLowerCase() + y));
    const fmt = (v) => (v === undefined || v === null ? 'none' : typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : typeof v === 'boolean' ? (v ? 'on' : 'off') : String(v).length > 18 ? '…' : String(v));
    const topic = (p) => {
      const seg = p.split('.');
      let die = '', dieObj = null;
      if (seg[0].startsWith('@')) { dieObj = b.dice[+seg[0].slice(1)]; die = `${nameOf(dieObj, b.dice)}: `; seg.shift(); }
      const [k, k2, k3] = seg;
      const faceName = (fi) => `face ${(dieObj && ctx.results().get(dieObj.id)?.faceNames?.[+fi]) ?? +fi + 1}`;
      let t;
      if (k === 'faceOverrides' && k2 != null) t = k3 === 'relief' ? `${faceName(k2)} picture` : k3 === 'graphic' ? `${faceName(k2)} image` : k3 && !['text'].includes(k3) ? `${faceName(k2)} ${human(k3).toLowerCase()}` : `${faceName(k2)} text`;
      else if (k === 'projection') t = 'Projected picture';
      else if (k === 'drawing') t = 'Drawing';
      else if (k === 'pictures') t = 'Pictures';
      else if (k === 'graphics') t = 'Images';
      else if (k === 'glyphs') t = 'Glyphs';
      else if (k === 'labels') t = 'Face labels';
      else if (k === 'overrides' && k2) t = `${human(k2)} (this die)`;
      else if (k === 'layout' && k2) t = human(k2);
      else t = human(k);
      return { t: die + t.replace(/^./, (c) => c.toUpperCase()), scalar: seg.length === 1 || (k === 'overrides' || k === 'layout') && seg.length === 2 };
    };
    const topics = [...new Map(paths.map((p) => { const x = topic(p); return [x.t, { ...x, p }]; })).values()];
    const first = topics[0];
    if (topics.length === 1 && first.scalar && paths.length === 1) return `${first.t}: ${fmt(A[first.p])} → ${fmt(B[first.p])}`;
    if (topics.length === 2 && !topics[1].t.includes(': ')) return `${first.t}, ${topics[1].t.toLowerCase()}`;
    return topics.length === 1 ? first.t : `${first.t} + ${topics.length - 1} more`;
  }
  let historyPop = null;
  function renderHistoryList() {
    if (!historyPop) return;
    historyPop.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'history-head';
    head.innerHTML = '<strong>History</strong><span class="muted small">Click a step to go back to it</span>';
    historyPop.append(head);
    const list = document.createElement('ol');
    list.className = 'history-list';
    const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
    for (let i = history.stack.length - 1; i >= 0; i--) {
      const e = history.stack[i];
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = i === history.index ? 'on' : i > history.index ? 'future' : '';
      b.innerHTML = `<span>${ctx.escapeHtml(e.label)}</span><em>${i === history.index ? 'now' : ago(e.time)}</em>`;
      b.onclick = () => history.jump(i);
      li.append(b);
      list.append(li);
    }
    historyPop.append(list);
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }
  function toggleHistory(force) {
    if (!historyPop) {
      historyPop = document.createElement('div');
      historyPop.className = 'history-pop';
      historyPop.hidden = true;
      document.querySelector('.project-bar').append(historyPop);
      document.addEventListener('pointerdown', (e) => { if (!historyPop.hidden && !historyPop.contains(e.target) && e.target.id !== 'historyBtn') historyPop.hidden = true; });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') historyPop.hidden = true; });
    }
    historyPop.hidden = force != null ? !force : !historyPop.hidden;
    if (!historyPop.hidden) { history.commit(); renderHistoryList(); }
  }

  const history = {
    stack: [], index: -1, timer: 0, restoring: false, MAX: 80,
    key(snap) { const o = JSON.parse(snap); for (const k of VIEW_KEYS) delete o[k]; return JSON.stringify(o); },
    snapshot() { return ctx.snapshot(); },
    changed() {
      if (this.restoring) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.commit(), 400);
    },
    commit() {
      clearTimeout(this.timer);
      const snap = this.snapshot();
      const cur = this.stack[this.index];
      if (cur && this.key(cur.snap) === this.key(snap)) { cur.snap = snap; return; } // view-only change
      let label = 'Change';
      try { label = describeChange(cur && JSON.parse(cur.snap), JSON.parse(snap)); } catch { /* keep generic */ }
      this.stack.splice(this.index + 1);
      this.stack.push({ snap, label, time: Date.now() });
      if (this.stack.length > this.MAX) this.stack.shift();
      this.index = this.stack.length - 1;
      this.updateButtons();
    },
    reset(label = 'Start') { this.stack = [{ snap: this.snapshot(), label, time: Date.now() }]; this.index = 0; this.updateButtons(); },
    canUndo() { return this.index > 0; },
    canRedo() { return this.index < this.stack.length - 1; },
    undo() { this.commit(); if (this.canUndo()) this.go(this.index - 1, `Undid "${this.stack[this.index].label}"`); },
    redo() { this.commit(); if (this.canRedo()) this.go(this.index + 1, `Redid "${this.stack[this.index + 1].label}"`); },
    jump(i) { this.commit(); if (i !== this.index && i >= 0 && i < this.stack.length) this.go(i, `Went to "${this.stack[i].label}"`); },
    go(i, verb) {
      this.index = i;
      this.restoring = true;
      ctx.restore(JSON.parse(this.stack[i].snap)); // everything but the view (colors, view mode)
      this.restoring = false;
      ctx.afterRestore();
      this.updateButtons();
      ctx.setStatus('ok', `${verb} (step ${this.index} of ${this.stack.length - 1})`);
    },
    updateButtons() {
      const u = document.querySelector('#undoBtn'), r = document.querySelector('#redoBtn'), h = document.querySelector('#historyBtn');
      if (u) { u.disabled = !this.canUndo(); u.title = this.canUndo() ? `Undo "${this.stack[this.index].label}" (Ctrl+Z)` : 'Undo (Ctrl+Z)'; }
      if (r) { r.disabled = !this.canRedo(); r.title = this.canRedo() ? `Redo "${this.stack[this.index + 1].label}" (Ctrl+Y)` : 'Redo (Ctrl+Y)'; }
      if (h) h.disabled = this.stack.length < 2;
      if (historyPop && !historyPop.hidden) renderHistoryList();
    },
  };

  return Object.assign(history, { toggle: toggleHistory, describeChange });
}
