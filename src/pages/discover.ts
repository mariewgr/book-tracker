/* Découvrir (recommandations façon Tinder). */
import {t} from '../core/i18n';
import {icSvg,imgFallback} from '../core/icons';
import {isRead,lastFinished} from '../core/readings';
import {db,save} from '../core/state';
import {esc,toast,uid} from '../core/utils';
import {NV_LANG} from './backup';
import {gemKey,gemVision} from './isbn-scan';
import {renderLib} from './library';
import {renderStats} from './stats';

/* Seuls les livres publiés à partir de cette année sont proposés */
export const DISC_MIN_YEAR=2000;
const yearOf=s=>parseInt((s||'').slice(0,4))||0;
/* fetch avec délai maximum : une source lente ne doit pas bloquer l'affichage */
const fetchT=(url,ms?)=>{const c=new AbortController();const t=setTimeout(()=>c.abort(),ms||8000);return fetch(url,{signal:c.signal}).finally(()=>clearTimeout(t));};
export const discNorm=s=>(s||'').toLowerCase().replace(/[^a-z0-9à-ÿ]/g,'');
export let discCards=[],discLoading=false,discTried=false,discOpen=false;
/* Nettoie un nom d'auteur, y compris le format inversé « Nom, Prénom » */
export function discAuthor(a){
  a=(a||'').split(/[,;]/).map(x=>x.trim()).filter(Boolean);
  if(a.length>=2&&a[0].split(' ').length<=2&&a[1].split(' ').length<=2)return a[1]+' '+a[0];
  return a[0]||'';
}
export let discErr='';
export async function discQuery(q,why,ctx,lang,newest){
  try{
    const url='https://www.googleapis.com/books/v1/volumes?q='+encodeURIComponent(q)+
      (lang?'&langRestrict=fr':'')+(newest?'&orderBy=newest':'')+'&maxResults='+(newest?20:15)+'&country=FR';
    const r=await fetchT(url);
    if(!r.ok){discErr='Google Books : HTTP '+r.status;return;}
    const d=await r.json();
    (d.items||[]).forEach(it=>{
      const v=it.volumeInfo||{};if(!v.title)return;
      const year=yearOf(v.publishedDate);
      if(year<DISC_MIN_YEAR)return; /* trop ancien, ou date inconnue */
      const isbn=(v.industryIdentifiers||[]).map(x=>x.identifier).find(x=>/^97[89]\d{10}$/.test(x))||'';
      const key=isbn||discNorm(v.title);
      if(ctx.seen.has(key)||ctx.have.has(key)||ctx.have.has(discNorm(v.title)))return;
      ctx.seen.add(key);
      ctx.out.push({titre:v.title,auteur:(v.authors||[]).join(', '),pages:v.pageCount||0,
        desc:v.description||'',genre:(v.categories||[])[0]||'',isbn,why,year,
        langue:NV_LANG[v.language]||v.language||'',
        couverture:((v.imageLinks&&(v.imageLinks.thumbnail||v.imageLinks.smallThumbnail))||'').replace('http://','https://')});
    });
  }catch(e){discErr='Google Books injoignable';}
}
/* Source de secours : Open Library */
export async function discQueryOL(params,why,ctx){
  try{
    const r=await fetchT('https://openlibrary.org/search.json?'+params+
      '&fields=title,author_name,number_of_pages_median,cover_i,isbn,language,first_publish_year&limit=30');
    if(!r.ok){discErr='Open Library : HTTP '+r.status;return;}
    const d=await r.json();
    (d.docs||[]).forEach(v=>{
      if(!v.title||!(v.first_publish_year>=DISC_MIN_YEAR))return;
      const isbn=(v.isbn||[]).find(x=>/^97[89]\d{10}$/.test(x))||'';
      const key=isbn||discNorm(v.title);
      if(ctx.seen.has(key)||ctx.have.has(key)||ctx.have.has(discNorm(v.title)))return;
      ctx.seen.add(key);
      ctx.out.push({titre:v.title,auteur:(v.author_name||[]).join(', '),
        pages:v.number_of_pages_median||0,desc:'',genre:'',isbn,why,langue:'',year:v.first_publish_year,
        couverture:v.cover_i?('https://covers.openlibrary.org/b/id/'+v.cover_i+'-M.jpg'):''});
    });
  }catch(e){discErr='Open Library injoignable';}
}
/* Dernières lectures notées, les plus récentes d'abord (date de fin, sinon date d'ajout) */
export function discRecentRated(){
  return db.books.filter(b=>isRead(b)&&(b.note||0)>0)
    .sort((a,b)=>lastFinished(b).localeCompare(lastFinished(a))||(b.dateAjout||0)-(a.dateAjout||0)).slice(0,8);
}
/* Suggestions par IA (clé Gemini) : livres récents proches de ceux que j'ai lus et notés. Chaque titre
   proposé est retrouvé dans Google Books (couverture, pages, ISBN) ; ceux qui n'y existent pas sont écartés. */
export async function discAI(recent,ctx){
  if(!gemKey||!recent.length)return [];
  const list=recent.map(b=>'- « '+b.titre+' » de '+(discAuthor(b.auteur)||b.auteur||'?')+' — '+b.note+'/5'+(b.genre?' — '+b.genre:'')+(b.tropes?' — tropes : '+b.tropes:'')).join('\n');
  const prompt='Voici mes dernières lectures, avec ma note sur 5 :\n'+list+'\n\nPropose-moi 12 livres RÉELS publiés en '+DISC_MIN_YEAR+' ou après, proches de ceux que j\'ai le plus aimés (même genre, même ambiance, mêmes tropes). N\'invente aucun livre. Pas de livre de cette liste ni d\'autres tomes de la même saga. Réponds uniquement avec un JSON : [{"titre":string,"auteur":string,"annee":number,"proche_de":string (titre de ma liste),"pourquoi":string (une courte phrase en français)}]';
  let arr;
  try{
    const txt=await gemVision(prompt,null,true,true);
    arr=JSON.parse(txt.replace(/```(json)?/g,'').trim());
  }catch(e){return [];}
  if(!Array.isArray(arr))return [];
  const found=await Promise.all(arr.slice(0,14).map(async r=>{
    if(!r||!r.titre||!(r.annee>=DISC_MIN_YEAR))return null;
    try{
      const res=await fetchT('https://www.googleapis.com/books/v1/volumes?q='+encodeURIComponent('intitle:"'+r.titre+'" inauthor:"'+discAuthor(r.auteur)+'"')+'&maxResults=3&country=FR');
      if(!res.ok)return null;
      const it=((await res.json()).items||[]).find(x=>x.volumeInfo&&discNorm(x.volumeInfo.title).includes(discNorm(r.titre).slice(0,12)));
      if(!it)return null;
      const v=it.volumeInfo;
      const isbn=(v.industryIdentifiers||[]).map(x=>x.identifier).find(x=>/^97[89]\d{10}$/.test(x))||'';
      if(ctx.have.has(isbn)||ctx.have.has(discNorm(v.title))||ctx.have.has(discNorm(r.titre)))return null;
      return {titre:v.title,auteur:(v.authors||[]).join(', ')||r.auteur,pages:v.pageCount||0,
        desc:v.description||'',genre:(v.categories||[])[0]||'',isbn,year:r.annee,
        why:'Proche de « '+(r.proche_de||'tes lectures')+' » — '+(r.pourquoi||''),
        langue:NV_LANG[v.language]||v.language||'',
        couverture:((v.imageLinks&&(v.imageLinks.thumbnail||v.imageLinks.smallThumbnail))||'').replace('http://','https://')};
    }catch(e){return null;}
  }));
  return found.filter(Boolean);
}
export async function discLoad(){
  discLoading=true;discTried=true;discErr='';renderDisc();
  /* base de goûts : mes dernières lectures notées (4★+ si possible) */
  const recent=discRecentRated();
  const liked=recent.filter(b=>b.note>=4);
  const base=liked.length?liked:(recent.length?recent:db.books);
  const authors=[...new Set<string>(base.map(b=>discAuthor(b.auteur)).filter(Boolean))].slice(0,6);
  const genres=[...new Set<string>(base.map(b=>b.genre).filter(Boolean))].slice(0,4);
  const queries=[];
  authors.forEach(a=>queries.push({q:'inauthor:"'+a+'"',why:'Parce que tu as aimé '+a,newest:true}));
  genres.forEach(g=>{
    queries.push({q:'subject:"'+g+'"',why:'Genre que tu adores : '+g,newest:true});
    queries.push({q:g+' roman',why:'Genre que tu adores : '+g});
  });
  const ctx={out:[],seen:new Set(),have:new Set()};
  db.books.forEach(b=>{if(b.isbn)ctx.have.add(b.isbn);ctx.have.add(discNorm(b.titre));});
  db.discover.rejected.forEach(k=>ctx.have.add(k));
  /* Les cartes sont affichées dès qu'une source répond (IA ou Google Books), les autres s'ajoutent ensuite :
     on n'attend plus que tout soit chargé. Les suggestions de l'IA passent juste après la carte affichée. */
  discCards=[];
  const delivered=new Set();
  const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
  const deliver=(cards,front)=>{
    cards=cards.filter(c=>{const k=c.isbn||discNorm(c.titre);if(delivered.has(k))return false;delivered.add(k);return true;});
    if(!cards.length)return;
    if(front)discCards.splice(discCards.length?1:0,0,...cards);else discCards.push(...cards);
    discCards=discCards.slice(0,40);
    if(discLoading){discLoading=false;renderDisc();}
    else{const n=document.getElementById('discCount');if(n)n.textContent=discCountText();}
  };
  let sent=0;
  const deliverNew=()=>{const fresh=ctx.out.slice(sent);sent=ctx.out.length;deliver(shuffle(fresh),false);};
  const classic=async()=>{
    /* 1er essai : en français */
    await Promise.all(queries.slice(0,12).map(({q,why,newest})=>discQuery(q,why,ctx,true,newest)));
    deliverNew();
    /* 2e essai : sans restriction de langue */
    if(ctx.out.length<5){
      await Promise.all(queries.slice(0,8).map(({q,why,newest})=>discQuery(q,why,ctx,false,newest)));
      deliverNew();
    }
    /* 3e essai : requêtes génériques */
    if(ctx.out.length<5){
      await Promise.all([
        discQuery('roman fantasy','Populaire en fantasy',ctx,true,true),
        discQuery('romantasy','Tendance romantasy',ctx,true,true),
        discQuery('roman romance new adult','Populaire en romance',ctx,true,true),
      ]);
      deliverNew();
    }
    /* 4e essai : Open Library en secours */
    if(ctx.out.length<5){
      await Promise.all(authors.slice(0,4).map(a=>
        discQueryOL('author='+encodeURIComponent(a)+'&language=fre','Parce que tu as aimé '+a,ctx)));
      await Promise.all(genres.slice(0,3).map(g=>
        discQueryOL('subject='+encodeURIComponent(g.toLowerCase())+'&language=fre','Genre que tu adores : '+g,ctx)));
      if(!ctx.out.length)
        await discQueryOL('subject=fantasy&language=fre','Populaire en fantasy',ctx);
      deliverNew();
    }
  };
  await Promise.all([discAI(recent,ctx).then(ai=>deliver(ai,true)).catch(()=>{}),classic()]);
  discLoading=false;renderDisc();
}
export const discCountText=()=>discCards.length+' suggestion'+(discCards.length>1?'s':'')+' — glisse la carte (→ wishlist, ← passer)';
export function renderDisc(){
  const el=document.getElementById('discWrap');if(!el)return;
  if(discLoading){el.innerHTML=`<div class="empty">${icSvg('crystalball')} Je cherche des livres qui devraient te plaire…</div>`;return;}
  if(!discCards.length){
    el.innerHTML=`<div class="empty"><span class="big">${icSvg('search')}</span>
      ${discTried
        ?'Aucune suggestion trouvée 😕'+(discErr?'<br><span style="font-size:.8rem">Détail : '+esc(discErr)+'</span>':'<br>Vérifie ta connexion et réessaie.')
        :'Des livres récents (parus depuis '+DISC_MIN_YEAR+') proches de tes dernières lectures notées.'+(gemKey?'':'<br><span style="font-size:.8rem">Ajoute ta clé Gemini dans ⚙️ pour des suggestions plus précises.</span>')}<br><br>
      <button class="btn" style="max-width:280px;margin:0 auto" onclick="discLoad()">${discTried?'Réessayer':'Trouver des livres'}</button></div>`;
    return;
  }
  const c=discCards[0];
  el.innerHTML=`
  <div class="disccard" id="discCard">
    ${c.couverture?`<img class="disccover" src="${esc(c.couverture)}" onerror="imgFallback(this,'disccover ph','book')">`:`<div class="disccover ph">${icSvg('book')}</div>`}
    <h3>${esc(c.titre)}</h3>
    <div style="color:var(--txt2);font-size:.9rem;margin-top:3px">${esc(c.auteur)||'—'}</div>
    <div style="color:var(--txt2);font-size:.8rem;margin-top:4px">${[c.year,c.pages?c.pages+' p.':'',c.genre].filter(Boolean).map(x=>esc(String(x))).join(' · ')}</div>
    <div class="discwhy">${esc(c.why||'')}</div>
    ${discOpen
      ?(c.desc?`<p class="discdesc open">${esc(c.desc)}</p>`:`<p class="discdesc open">${c.descLoading?'Recherche du résumé…':'Pas de résumé disponible pour ce livre.'}</p>`)
      :`${c.desc?`<p class="discdesc">${esc(c.desc.slice(0,320))}${c.desc.length>320?'…':''}</p>`:''}<div style="color:var(--txt2);font-size:.72rem;margin-top:8px">Touche la carte pour lire le résumé</div>`}
  </div>
  <div class="discbtns">
    <button class="discno" onclick="discSwipe(false)" title="Pas intéressée">✕</button>
    <button class="discyes" onclick="discSwipe(true)" title="Ajouter à ma wishlist">♥</button>
  </div>
  <div id="discCount" style="text-align:center;color:var(--txt2);font-size:.75rem;margin-top:10px">${discCountText()}</div>`;
  attachSwipe(document.getElementById('discCard'));
}
/* Toucher la carte : affiche / masque le résumé complet (cherché dans Google Books s'il manque) */
export async function discToggle(){
  const c=discCards[0];if(!c)return;
  discOpen=!discOpen;renderDisc();
  if(!discOpen||c.desc||c.descTried)return;
  c.descTried=c.descLoading=true;renderDisc();
  try{
    const q=c.isbn?'isbn:'+c.isbn:'intitle:"'+c.titre+'" inauthor:"'+discAuthor(c.auteur)+'"';
    const r=await fetchT('https://www.googleapis.com/books/v1/volumes?q='+encodeURIComponent(q)+'&maxResults=5&country=FR');
    if(r.ok){
      const it=((await r.json()).items||[]).find(x=>x.volumeInfo&&x.volumeInfo.description);
      if(it)c.desc=it.volumeInfo.description;
    }
  }catch(e){}
  c.descLoading=false;
  if(discCards[0]===c)renderDisc();
}
export function discSwipe(like){
  discOpen=false;
  const c=discCards.shift();if(!c)return;
  if(like){
    db.books.push({id:uid(),titre:c.titre,auteur:c.auteur,genre:c.genre,synopsis:c.desc||'',
      langue:c.langue||'Français',pages:c.pages,epaisseur:0,fiction:true,
      format:'papier',statut:'tbr',possession:'envie',progression:0,pageActuelle:0,note:0,avis:'',
      isbn:c.isbn,couverture:c.couverture,spine:'',dateFin:'',dateAjout:Date.now()});
    toast('Ajouté à ta wishlist : '+c.titre+' ✅');
  }else{
    db.discover.rejected.push(c.isbn||discNorm(c.titre));
    if(db.discover.rejected.length>600)db.discover.rejected=db.discover.rejected.slice(-600);
  }
  save();renderLib();renderStats();renderDisc();
  if(!discCards.length)discLoad();
}
export function attachSwipe(card){
  if(!card)return;
  let sx=0,dx=0,active=false;
  const start=e=>{active=true;const t=e.touches?e.touches[0]:e;sx=t.clientX;card.style.transition='none';};
  const move=e=>{
    if(!active)return;
    const t=e.touches?e.touches[0]:e;
    dx=t.clientX-sx;
    card.style.transform=`translateX(${dx}px) rotate(${dx/18}deg)`;
    card.style.opacity=String(1-Math.min(.5,Math.abs(dx)/320));
  };
  const end=()=>{
    if(!active)return;active=false;
    if(Math.abs(dx)<6){discToggle();dx=0;return;} /* simple toucher, pas un glissement */
    if(Math.abs(dx)>90){
      const like=dx>0;
      card.style.transition='transform .25s,opacity .25s';
      card.style.transform=`translateX(${like?520:-520}px) rotate(${like?30:-30}deg)`;
      card.style.opacity='0';
      setTimeout(()=>discSwipe(like),240);
    }else{
      card.style.transition='transform .2s,opacity .2s';
      card.style.transform='';card.style.opacity='1';
    }
    dx=0;
  };
  card.addEventListener('touchstart',start,{passive:true});
  card.addEventListener('touchmove',move,{passive:true});
  card.addEventListener('touchend',end);
  card.addEventListener('mousedown',e=>{
    start(e);
    const mm=ev=>move(ev),mu=()=>{end();removeEventListener('mousemove',mm);removeEventListener('mouseup',mu);};
    addEventListener('mousemove',mm);addEventListener('mouseup',mu);
  });
}

