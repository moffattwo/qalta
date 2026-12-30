// «Служебный работник»: складывает файлы программы в телефон, чтобы она открывалась без интернета.
// При каждом изменении программы увеличивайте номер версии.
const VERSION = 'qalta-21';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'core.js', 'store.js', 'statements.js', 'notifications.js', 'plans.js', 'face.js', 'advice.js', 'pdf.min.mjs', 'pdf.worker.min.mjs', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))));
});
self.addEventListener('fetch', (e) => {
  e.respondWith(caches.open(VERSION).then((c) => c.match(e.request)).then((hit) => hit ?? fetch(e.request)));
});
