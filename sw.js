// Keeps the app opening with no signal: always asks GitHub for the newest version first,
// and only falls back to the saved copy when there's no connection.
const C='ski-v73';
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['./','index.html','config.js','manifest.json','icon-192.png','data/ski-net.json','diary.html'].map(u=>new Request(u,{cache:'reload'})))));self.skipWaiting()});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.hostname.includes('firebaseio')||u.hostname.includes('firebasedatabase')||u.hostname.includes('tile')||u.hostname.includes('nominatim')||u.hostname.includes('open-meteo')||u.hostname.includes('overpass')||u.hostname.includes('mail.ru')||u.hostname.includes('workers.dev'))return;
  const mine=u.origin===self.location.origin;
  e.respondWith(fetch(mine?new Request(e.request,{cache:'no-cache'}):e.request).then(r=>{if(r.ok){const k=r.clone();caches.open(C).then(c=>c.put(e.request,k))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})))});
