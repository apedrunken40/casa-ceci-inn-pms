const C='casa-ceci-v11';
const FILES=['./','index.html','config.js','manifest.webmanifest','mono_w.png','logo_wine.png','logo_light.png','icon-192.png','icon-512.png','apple-touch-icon.png','favicon.png','report.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener('fetch',e=>{const u=e.request.url;
  if(e.request.method!=='GET')return;
  if(!(u.startsWith(self.location.origin)||u.startsWith('https://www.gstatic.com/firebasejs/')))return;
  e.respondWith(fetch(e.request).then(r=>{if(r.ok){const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp))}return r}).catch(()=>caches.match(e.request)))});
