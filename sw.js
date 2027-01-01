const SHELL='avamat-shell-v1.0.0';
const assets=['./','./index.html','./styles.css','./app.js','./hero-wave.mjs','./speech-worker.js','./speech-thread.js','./live-capture.js','./text-tools.mjs','./storage.mjs','./docx.mjs','./manifest.webmanifest','./icon.svg'];
self.addEventListener('install',e=>e.waitUntil(caches.open(SHELL).then(c=>c.addAll(assets)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>/^avamat-(shell|runtime|persian)/.test(k)&&k!==SHELL).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
function isolate(r){if(!r||r.status===0)return r;const h=new Headers(r.headers);h.set('Cross-Origin-Opener-Policy','same-origin');h.set('Cross-Origin-Embedder-Policy','require-corp');h.set('Cross-Origin-Resource-Policy','same-origin');return new Response(r.body,{status:r.status,statusText:r.statusText,headers:h})}
async function networkFirst(req,key){const c=await caches.open(SHELL);try{const r=await fetch(req,{cache:'no-cache'});if(r.ok)try{await c.put(key,r.clone())}catch{}return r}catch(e){const hit=await c.match(key);if(hit)return hit;throw e}}
self.addEventListener('fetch',e=>{const req=e.request;if(req.method!=='GET')return;const u=new URL(req.url);if(u.origin!==location.origin||!u.href.startsWith(self.registration.scope))return;
  if(req.mode==='navigate'){e.respondWith(networkFirst(req,new URL('./index.html',self.registration.scope)).then(isolate));return}
  const asset=assets.find(a=>new URL(a,self.registration.scope).pathname===u.pathname);if(asset)e.respondWith(networkFirst(req,new URL(asset,self.registration.scope)).then(isolate));
});
