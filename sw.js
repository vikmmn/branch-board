/* Branch Board offline cache: the app files and the libraries it loads. */
const CACHE = 'bb-v18';
const SHELL = ['./', 'index.html', 'core.js', 'app.js', 'style.css', 'bug.js', 'html2canvas.min.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
// Fetch each file fresh (not from the browser's own short-lived copy) so an update never installs a half-old version.
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => fetch(new Request(u, { cache: 'reload' })).then(r => { if (!r.ok) throw new Error(u); return c.put(u, r); })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url), own = u.origin === location.origin, lib = /^(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(u.hostname);
  if (!own && !lib) return;
  // A share from another app opens "./?text=…": show the same saved page, and don't keep a copy of every share.
  const shared = own && u.search !== '';
  const put = res => { if (!shared && res && (res.ok || res.type === 'opaque')) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(r, cp)); } return res; };
  if (own) {
    // Show the saved copy at once, and refresh it in the background for next time.
    e.respondWith(caches.match(r, { ignoreSearch: shared }).then(m => { const net = fetch(r).then(put).catch(() => m || caches.match('index.html')); return m || net; }));
    return;
  }
  e.respondWith(caches.match(r).then(m => m || fetch(r).then(put)));
});
