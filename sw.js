// เก็บไฟล์แอปไว้ในเครื่อง ให้เปิดได้แม้ไม่มีเน็ต
const CACHE = 'rairub-v41';
// ตัวอ่านสลิป (ไฟล์ใหญ่ ~8 MB) แยกแคชไว้ ไม่ลบตอนอัปเดตแอป และไม่โหลดซ้ำทุกครั้ง
const OCR = 'rairub-ocr-v1';
const FILES = ['./','index.html','app.css','i18n.js','line-icons.js','snow.js','app.js','config.js','manifest.webmanifest',
  'icons/icon-192.png','icons/icon-512.png','icons/maskable-512.png','icons/apple-touch-icon.png','icons/favicon.png','vendor/jsQR.min.js','vendor/qrcode.min.js'];
// ติดตั้ง: ดึงไฟล์ใหม่จากเซิร์ฟเวอร์จริง ไม่ใช้แคชของเบราว์เซอร์ (GitHub Pages แคชไว้ 10 นาที)
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== OCR).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// ตัวแอป (หน้าเว็บ js css): ใช้ของใหม่จากเน็ตก่อน ถ้าไม่มีเน็ตหรือช้าเกิน 3 วิ ใช้ของในเครื่อง
// ไอคอนและรูป: ใช้ของในเครื่องก่อน  ส่วน Google API ไม่ผ่านแคช
const SHELL = /\/(index\.html|app\.js|i18n\.js|line-icons\.js|snow\.js|app\.css|config\.js|manifest\.webmanifest)?$/;
self.addEventListener('fetch', e => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/vendor/tesseract/')) {
    e.respondWith(caches.open(OCR).then(async c => (await c.match(req, { ignoreSearch: true })) || fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; })));
    return;
  }
  const nav = req.mode === 'navigate', key = nav ? 'index.html' : req;
  e.respondWith(caches.open(CACHE).then(async c => {
    const net = fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(key, r.clone()); return r; }).catch(() => null);
    const hit = await c.match(key, { ignoreSearch: nav });
    if (nav || SHELL.test(url.pathname)) {
      const r = await Promise.race([net, new Promise(ok => setTimeout(() => ok(null), hit ? 3000 : 15000))]);
      if (r) return r;
      if (hit) { e.waitUntil(net); return hit; }
      return (await net) || new Response('ออฟไลน์', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    if (hit) { e.waitUntil(net); return hit; }
    return (await net) || new Response('ออฟไลน์', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }));
});
