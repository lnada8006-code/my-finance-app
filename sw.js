// Service Worker для PWA (без кэширования HTML)
self.addEventListener('install', (event) => {
  self.skipWaiting(); // Активировать сразу, не ждать
});

self.addEventListener('activate', (event) => {
  // Удаляем все старые кэши при активации
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.map(k => caches.delete(k))))
  );
  self.clients.claim();
});

// Не перехватываем запросы — пусть идут напрямую в сеть
// (это гарантирует, что браузер всегда получает свежий код)
self.addEventListener('fetch', (event) => {
  // Ничего не делаем — запросы идут как обычно
});