/* Ma Bibli — service worker : app 100 % hors ligne */
/* Fichiers de l'app et version calculée sur leur contenu : remplis par `npm run build` (voir
   vite.config.ts). Un fichier modifié change la version, donc le cache est refait tout seul. */
const BUILD={version:'dev',files:[]};
const CACHE='mabibli-'+BUILD.version;
const INDEX='./index.html';
const SUPABASE='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js';
/* CDN dont le script est chargé à la demande : mis en cache dès le premier chargement
   pour rester disponibles hors ligne ensuite (login/sync, scanner) */
const CDN_HOSTS=['cdn.jsdelivr.net'];
self.addEventListener('install',e=>{
  e.waitUntil((async()=>{
    const c=await caches.open(CACHE);
    /* no-cache : revérifie auprès du serveur, une copie périmée du navigateur ne doit pas entrer ici */
    const add=f=>c.add(new Request(f,{cache:'no-cache'}));
    /* sans la page, son code et ses styles l'app ne démarre pas : s'il en manque un, l'installation
       échoue et la version précédente reste en place */
    const code=BUILD.files.filter(f=>/\.(js|css)$/.test(f));
    await Promise.all([INDEX,...code].map(add));
    await Promise.allSettled([...BUILD.files.filter(f=>!code.includes(f)),SUPABASE].map(add));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys()
    .then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
    .then(()=>self.clients.claim()));
});
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  const u=new URL(e.request.url),local=u.origin===location.origin;
  /* garde une copie des réponses valides seulement : une erreur 404/500 resterait servie ensuite */
  const keep=(key,res)=>{
    if(res.ok){const copy=res.clone();e.waitUntil(caches.open(CACHE).then(c=>c.put(key,copy)));}
    return res;
  };
  /* index.html : réseau d'abord (mises à jour), cache en secours (hors ligne, panne du serveur) */
  if(e.request.mode==='navigate'||(local&&u.pathname.endsWith('/index.html'))){
    e.respondWith((async()=>{
      let res;
      try{res=await fetch(e.request);}catch(err){}
      return res&&res.ok?keep(INDEX,res):(await caches.match(INDEX))||res||Response.error();
    })());
    return;
  }
  /* ressources locales + CDN de scripts chargés à la demande : cache d'abord. Le CDN est relu par son
     URL : la requête d'une balise <script> donne une réponse opaque, impossible à vérifier. */
  if(local||CDN_HOSTS.includes(u.host))
    e.respondWith(caches.match(e.request).then(hit=>hit||fetch(local?e.request:e.request.url).then(res=>keep(e.request,res))));
});
