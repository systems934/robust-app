// Caches the app shell so it opens instantly; data always comes live from Google Sheets.
const CACHE = 'robust-v77';
const PICS = 'robust-pics-1';      // item pictures stay on the phone over app updates. A picture that changes: raise this number
const SHELL = ['./', './index.html', './hi.js', './manifest.json', './icon-192.png', './icon-512.png',
  './brand/robust-logo-light.png', './brand/r-mark-light.png', './brand/blobs.svg',
  './fonts/poppins-latin-400-normal.woff2', './fonts/poppins-latin-500-normal.woff2', './fonts/poppins-latin-600-normal.woff2', './fonts/poppins-latin-700-normal.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== PICS).map(k => caches.delete(k)))).then(() => self.clients.claim()));
  setTimeout(tell, 300);      // not inside waitUntil: an app opened again must wait until this worker is active
});
// Tell every open app that a new version is ready. Apps older than v28 do not answer: they are opened again here.
async function tell() {
  const open = await self.clients.matchAll({ type: 'window' });
  await Promise.all(open.map(c => new Promise(done => {
    const ch = new MessageChannel(), t = setTimeout(() => c.navigate(c.url).catch(() => {}).then(done), 2000);
    ch.port1.onmessage = () => { clearTimeout(t); done(); };
    c.postMessage('new-version', [ch.port2]);
  })));
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // API calls go straight to network
  if (u.search && e.request.mode !== 'navigate') return;
  // Pictures: loaded once, then always from the phone
  if (u.pathname.includes('/pic/')) return e.respondWith(caches.open(PICS).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })));
  // Open from the phone at once; fetch the newest copy behind for the next open
  const key = e.request.mode === 'navigate' ? './index.html' : e.request;
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(key);
    const net = fetch(e.request.mode === 'navigate' ? './index.html' : e.request, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(key, r.clone()); return r; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});

// ---- Notifications: "your turn", also when the app is closed ----
self.addEventListener('push', e => {
  let n = {}; try { n = e.data.json(); } catch (x) {}
  e.waitUntil(self.registration.showNotification(n.t || 'ROBUST', { body: n.b || 'There is something new for you.', icon: './icon-192.png', badge: './badge-96.png', tag: n.i || 'robust', data: { go: { d: 'tasks', c: 'checklist', a: 'home' }[n.k] || 'fms' }, vibrate: [120, 60, 120] })
    .then(() => self.clients.matchAll({ type: 'window' })).then(l => l.forEach(c => c.postMessage({ type: 'note', i: n.i }))));
});
self.addEventListener('notificationclick', e => {
  const go = (e.notification.data || {}).go || 'fms'; e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async l => {
    const c = l.find(x => x.url.startsWith(self.registration.scope));
    if (c) { c.postMessage({ type: 'note', go }); return c.focus(); }
    return self.clients.openWindow('./index.html?go=' + go);
  }));
});
