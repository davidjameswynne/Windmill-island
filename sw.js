const V='wi-v3',CORE=['/','/play','/manifest.webmanifest','/icon-192.png','/icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);
 if(r.method!=='GET'||u.pathname==='/ws'||u.pathname==='/healthz'||u.pathname.startsWith('/api/'))return;
 // network first (so updates arrive), fall back to cache when offline
 e.respondWith(fetch(r).then(res=>{if(res.ok&&(u.origin===location.origin||u.hostname==='cdnjs.cloudflare.com')){const cp=res.clone();caches.open(V).then(c=>c.put(r.mode==='navigate'&&u.pathname==='/play'?'/play':r,cp))}return res}).catch(()=>caches.match(r,{ignoreSearch:true}).then(m=>m||(r.mode==='navigate'?caches.match('/play'):Response.error()))))});
