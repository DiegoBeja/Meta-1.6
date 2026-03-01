// ─── sw.js — Service Worker Offline-First ────────────────────────────────────
const CACHE_NAME = 'revision-app-v2';
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './script.js',
  './manifest.json'
];

// Instalar y cachear assets estáticos
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

// Activar y limpiar caches viejos
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Estrategia: Cache-first para assets, Network-first para API calls
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  // Dejar pasar las llamadas a Cloudinary y Firebase sin cachear
  if (url.hostname.includes('cloudinary.com') ||
      url.hostname.includes('firestore.googleapis.com') ||
      url.hostname.includes('firebase')) {
    e.respondWith(fetch(e.request));
    return;
  }

  // Cache-first para assets locales
  e.respondWith(
    caches.match(e.request).then(cached => {
      if (cached) return cached;
      return fetch(e.request).then(response => {
        // Cachear respuesta nueva
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(e.request, copy));
        return response;
      }).catch(() => caches.match('./index.html')); // fallback offline
    })
  );
});