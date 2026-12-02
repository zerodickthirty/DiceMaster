// Fonts the user uploaded (or that came embedded in an opened project),
// remembered in this browser with IndexedDB so they only need adding once.
// Works in every browser, including Firefox and Safari, which can't list
// installed fonts. If storage is unavailable (e.g. some private windows),
// everything still works for the current visit.

const DB = 'dicemaster';
const STORE = 'fonts';

function open() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(out?.result ?? out); };
    t.onerror = () => { db.close(); reject(t.error); };
    t.onabort = () => { db.close(); reject(t.error); };
  });
}

/** Save { key, name, data: ArrayBuffer, source }. Resolves false if storage failed. */
export async function rememberFont(font) {
  try { await tx('readwrite', (s) => s.put({ ...font, savedAt: Date.now() })); return true; } catch { return false; }
}

/** All remembered fonts, oldest first. */
export async function savedFonts() {
  try {
    const all = await tx('readonly', (s) => s.getAll());
    return (all || []).sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
  } catch { return []; }
}

export async function forgetFont(key) {
  try { await tx('readwrite', (s) => s.delete(key)); return true; } catch { return false; }
}
