/* Paper Skies service worker — v5 */
const VERSION = 'ps-v5.2';
const SHELL = [
  './', 'index.html', 'css/app.css', 'js/app.js', 'js/sky.js', 'js/guard.js', 'js/paper.js', 'js/places.js',
  'vendor/three/three.module.min.js',
  'vendor/three/addons/postprocessing/EffectComposer.js', 'vendor/three/addons/postprocessing/RenderPass.js',
  'vendor/three/addons/postprocessing/UnrealBloomPass.js', 'vendor/three/addons/postprocessing/OutputPass.js',
  'vendor/three/addons/postprocessing/ShaderPass.js', 'vendor/three/addons/postprocessing/MaskPass.js',
  'vendor/three/addons/postprocessing/Pass.js', 'vendor/three/addons/shaders/CopyShader.js',
  'vendor/three/addons/shaders/LuminosityHighPassShader.js', 'vendor/three/addons/shaders/OutputShader.js',
  'assets/tex/day-2k.webp', 'assets/tex/lights-2k.webp', 'assets/tex/clouds-2k.webp',
  'assets/tex/bump-2k.webp', 'assets/tex/water.webp', 'assets/tex/sky-2k.webp',
  'assets/fonts/caveat-latin-500-normal.woff2', 'assets/fonts/space-grotesk-latin-400-normal.woff2',
  'assets/fonts/space-grotesk-latin-700-normal.woff2',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'privacy.html',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;                 // backend & anything external: straight to network
  const heavy = /\/(assets|vendor|icons)\//.test(url.pathname);
  if (heavy) {                                               // big, versioned-by-deploy files: cache first
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  e.respondWith(fetch(req).then(res => {                     // app code: fresh when online, cached when not
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then(r => r || caches.match('index.html'))));
});
