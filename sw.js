const SCOPE = new URL('./', self.location.href).pathname;
const PREFIX = `piano-offline:${SCOPE}:`;
const CACHE = PREFIX + 'v51';
const FILES = ['index.html', 'app.js', 'library.js', 'player.js', 'metronome.js', 'pulse-controls.js', 'metronome-samples.js', 'mic-wait.js', 'mic-staff.js', 'piano-input.js', 'count-in.js', 'pako-inflate.js', 'PAKO_LICENSE.txt', 'piano-samples.js', 'piano.bank', 'follow.js', 'score-mode.js','measure-tap.js', 'annotations.js', 'horizontal.js', 'piano-roll.js', 'split-score.js', 'note-feedback.js', 'face-signal.js', 'face-camera.js', 'face-reader.js','face-roll.js','face-score.js', 'face-worker.js', 'mp-vision.js', 'mp-wasm.js', 'mp-vision.wasm', 'face_landmarker.task', 'MEDIAPIPE_LICENSE.txt', 'MEDIAPIPE_NOTICE.txt', 'style.css', 'icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest', 'THIRD_PARTY_NOTICES.md'];
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(FILES.map(file => new Request(new URL(file, self.location.href), {cache:'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE)) return;
  const name = url.pathname.slice(SCOPE.length);
  if (name !== '' && !FILES.includes(name)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = event.request.mode === 'navigate' ? new URL('index.html', self.location.href) : event.request;
    const saved = await cache.match(key, {ignoreSearch:true});
    return saved || fetch(event.request);
  })());
});
