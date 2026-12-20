// Ưu tiên mạng để luôn nhận bản mới; mất mạng thì mở khung ứng dụng từ bộ nhớ đệm. Gọi Google / Drive không đi qua đây.
const CACHE = 'ghi-chu-drive-v5';
const SHELL = ['./', 'index.html', 'so-tay.html', 'bao-cao.html', 'drive.js', 'pack.js', 'khoi.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
