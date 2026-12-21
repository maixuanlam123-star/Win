/* Sổ dữ liệu xúc xắc – service worker: chạy offline, tự nhận bản mới */
const VER = 'xucxac-21-12-2026-v421';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './favicon.png', './v3.js', './v4core.js', './v4-config.js', './v4log.js', './v43-e2.js', './v4.js'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('xucxac-') && k !== VER).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.hostname.endsWith('google.com') || url.hostname.endsWith('googleusercontent.com')) return; // Google Sheet: luôn đi mạng
  // Trang chính: mở ngay bản đã lưu nếu mạng chậm (>1,2 giây), đồng thời tải bản mới về để lần sau dùng
  if (req.mode === 'navigate') {
    // mỗi trang lưu riêng (index.html, demo.html…): mở demo không làm đổi bản lưu của trang chính
    const key = new URL(url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname, url.origin).href;
    const net = fetch(req).then(r => { if (r.ok) { const cp = r.clone(); caches.open(VER).then(c => c.put(key, cp)); } return r; });
    e.respondWith(caches.match(key).then(hit => {
      if (!hit) return net;
      const late = new Promise(res => setTimeout(() => res(hit), 1200));
      return Promise.race([net.catch(() => hit), late]);
    }));
    e.waitUntil(net.catch(() => {}));
    return;
  }
  // Font và icon: dùng bản đã lưu, không có thì tải rồi lưu
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
    if (r.ok && (url.origin === location.origin || url.hostname.includes('fonts.g'))) { const cp = r.clone(); caches.open(VER).then(c => c.put(req, cp)); }
    return r;
  })));
});
