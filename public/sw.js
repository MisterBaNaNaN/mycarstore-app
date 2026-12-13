// Network-only for all data. Keep just a generic fallback for offline navigation.
const cacheName = 'mycarstore-offline-v1';
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache=>cache.add('/offline.html')).then(()=>self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil((async()=>{
    for(const k of await caches.keys()) {
      if(k.startsWith('mycarstore-offline-') && k!==cacheName) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if(request.method!=='GET' || request.mode!=='navigate' || new URL(request.url).origin!==self.location.origin) return;
  event.respondWith(fetch(request).catch(()=>caches.match('/offline.html')));
});
