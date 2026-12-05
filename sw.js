// DiceMaster service worker: keeps every file the app needs, so it works
// offline after the first visit. Generated at build time (vite.config.js):
// VERSION and FILES are filled in, so each build installs a fresh copy.
const VERSION = 'ca2627fc4546';
const FILES = ["./","./apple-touch-icon.png","./assets/__vite-browser-external-BnGmYeNn.js","./assets/balancepdf-gv3IESwv.js","./assets/bebas-neue-latin-400-normal-Bi-ndsyu.woff","./assets/cinzel-latin-700-normal-C-gK7hA8.woff","./assets/html2canvas-BfFPHzqT.js","./assets/index-BWcN_iu2.css","./assets/index-pt7itkeq.js","./assets/index.es-CWW31cgQ.js","./assets/manifold-B_yLhOkb.wasm","./assets/orbitron-latin-700-normal-DmYOh-W9.woff","./assets/oswald-latin-600-normal-DRToI_2E.woff","./assets/purify-IMakfIXf.js","./assets/roboto-condensed-latin-700-normal-BOl6B_hI.woff","./assets/worker-sOguQNeA.js","./icon-192.png","./icon-512.png","./index.html","./manifest.webmanifest"];
const CACHE = `dicemaster-${VERSION}`;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('dicemaster-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // The page: fresh when online, the kept copy when not.
    e.respondWith(fetch(req).catch(() => caches.match('./index.html', { ignoreSearch: true, ignoreVary: true })));
    return;
  }
  // Everything else has a content hash in its name: the kept copy is right.
  e.respondWith(caches.match(req, { ignoreSearch: true, ignoreVary: true }).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  })));
});
