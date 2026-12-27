const CACHE='gwent-offline-v3';
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(['./offline.html','./favicon.png','./locale.js'])).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('gwent-offline-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url),base=new URL('./',self.location);
  if(event.request.method==='GET'&&url.href===new URL('./locale.js',base).href){
    event.respondWith(fetch(event.request).then(response=>response.ok?response:caches.match('./locale.js')).catch(()=>caches.match('./locale.js')));
    return;
  }
  const pages=['','index.html','camera.html','players.html','cards.html','settings.html'];
  if(event.request.method!=='GET'||event.request.mode!=='navigate'||url.origin!==base.origin||!pages.some(page=>url.pathname===base.pathname+page))return;
  event.respondWith(fetch(event.request).then(response=>response.status>=500?caches.match('./offline.html'):response).catch(()=>caches.match('./offline.html')));
});
