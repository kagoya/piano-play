const SCOPE = new URL('./', self.location.href).pathname;
const PREFIX = `piano-offline:${SCOPE}:`;
const VERSION = 53;
const CACHE = PREFIX + 'v' + VERSION;
const FILES = ['score-import.js','mscz-reader.js','score-engraver.js','score-glyphs.js','SCORE_NOTICES.txt','index.html', 'app.js', 'library.js', 'player.js', 'metronome.js', 'pulse-controls.js', 'metronome-samples.js', 'mic-wait.js', 'mic-staff.js', 'piano-input.js', 'count-in.js', 'pako-inflate.js', 'PAKO_LICENSE.txt', 'piano-samples.js', 'piano.bank', 'follow.js', 'score-mode.js','measure-tap.js', 'annotations.js', 'horizontal.js', 'piano-roll.js', 'split-score.js', 'note-feedback.js', 'face-signal.js', 'face-camera.js', 'face-reader.js','face-roll.js','face-score.js', 'face-worker.js', 'mp-vision.js', 'mp-wasm.js', 'mp-vision.wasm', 'face_landmarker.task', 'MEDIAPIPE_LICENSE.txt', 'MEDIAPIPE_NOTICE.txt', 'style.css', 'icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest', 'THIRD_PARTY_NOTICES.md'];
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Never activate a shell assembled from a cached, older importer and new HTML.
    const requests = FILES.map(file => new Request(new URL(file + '?release=' + VERSION, self.location.href), {cache:'reload'}));
    await cache.addAll(requests);
    for (const file of ['index.html','app.js','library.js']) {
      const response = await cache.match(new URL(file, self.location.href), {ignoreSearch:true});
      if (!response || !(await response.text()).includes('piano-release-' + VERSION))
        throw Error('Incomplete release');
    }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data === 'piano-version') event.ports[0]?.postMessage(VERSION);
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
