/* Aperçu visiteur du profil (rendu en lecture seule des sections cochées). */
import {fmt,isUpcoming,thickness} from '../core/book-utils';
import {coverEl,icSvg} from '../core/icons';
import {cacheExternalCover} from '../core/images';
import {isRead} from '../core/readings';
import {db,save} from '../core/state';
import {esc,inputEl,toast,uid} from '../core/utils';
import {render} from '../main';
import {MILESTONES} from './defi';
import {avatarHTML} from './friends';
import {DECO_KINDS} from './library-shelf-editor';
import {PROFILE_SECTIONS,pfPhotoData,pfSectionsW} from './settings';
import {shelfEffItems,shelfVisual} from './shelves';

export function bookDataAttr(b){
  return esc(JSON.stringify({
    titre:b.titre||'',auteur:b.auteur||'',couverture:b.couverture||'',genre:b.genre||'',
    pages:b.pages||0,isbn:b.isbn||'',langue:b.langue||'',synopsis:b.synopsis||b.resume||''
  }));
}
export function hstripHTML(books){
  return `<div class="hscroll">${books.map(b=>`<div class="hcard" style="cursor:pointer" data-book="${bookDataAttr(b)}" onclick="openBookPreview(JSON.parse(this.dataset.book))">
    ${coverEl(b.couverture,'')}<span class="nm">${esc(b.titre)}</span><span class="sub">${esc(b.auteur)||''}</span>
  </div>`).join('')}</div>`;
}
export let bookPreviewData=null;
export function openBookPreview(d){
  bookPreviewData=d;
  document.getElementById('bookPreviewBody').innerHTML=`<div style="text-align:center;margin-bottom:14px">
    <div style="display:flex;justify-content:center">${coverEl(d.couverture,'lg')}</div>
    <h2 style="margin:10px 0 2px">${esc(d.titre)}</h2>
    <div style="color:var(--txt2)">${esc(d.auteur)||'—'}</div>
  </div>
  ${(d.genre||d.pages||d.langue)?`<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-bottom:10px">
    ${d.genre?`<span class="chip">${esc(d.genre)}</span>`:''}
    ${d.pages?`<span class="chip">${+d.pages} pages</span>`:''}
    ${d.langue?`<span class="chip">${esc(d.langue)}</span>`:''}
  </div>`:''}
  ${d.synopsis?`<p style="font-size:.85rem;color:var(--txt2);white-space:pre-wrap">${esc(d.synopsis)}</p>`:''}`;
  document.getElementById('bookPreviewModal').classList.add('open');
}
export function closeBookPreview(){document.getElementById('bookPreviewModal').classList.remove('open');bookPreviewData=null;}
export function addBookFromPreview(){
  const d=bookPreviewData;
  if(!d||!d.titre)return;
  const exists=db.books.some(b=>(b.titre||'').toLowerCase()===d.titre.toLowerCase()&&(b.auteur||'').toLowerCase()===(d.auteur||'').toLowerCase());
  if(exists){toast('Ce livre est déjà dans ta bibliothèque 📚');return;}
  /* Volontairement sans fiche de lecture : ni note, ni avis, ni notes détaillées — ce sont
     des jugements personnels, pas des infos objectives du livre qu'on peut copier de chez
     quelqu'un d'autre. Juste les infos du livre lui-même, en « à lire ». */
  const b={
    id:uid(),titre:d.titre,auteur:d.auteur||'',saga:'',tome:0,synopsis:d.synopsis||'',citations:[],lectures:[],
    isbn:d.isbn||'',couverture:d.couverture||'',spine:'',genre:d.genre||'',langue:d.langue||'',dateParution:'',
    pages:d.pages||0,fiction:true,format:'papier',statut:'tbr',progression:0,pageActuelle:0,note:0,avis:'',
    fmc:'',mmc:'',tropes:'',resume:'',finNote:'',sousNotes:{},smut:0,recommande:null,dateFin:'',dateAjout:Date.now()
  };
  db.books.push(b);
  save();render();
  if(b.couverture)cacheExternalCover(b.id);
  closeBookPreview();
  toast('Ajouté à ta bibliothèque ✅');
}
/* Ce qu'un livre montre sur un profil public : ni note, ni avis */
const publicBook=b=>({id:b.id,titre:b.titre,auteur:b.auteur||'',couverture:b.couverture||'',spine:b.spine||'',
  genre:b.genre||'',langue:b.langue||'',isbn:b.isbn||'',synopsis:b.synopsis||b.resume||'',pages:b.pages||0,
  format:fmt(b),pageActuelle:b.pageActuelle||0,progression:b.progression||0});
/* Contenu d'une section du profil, tiré de ma bibliothèque (publié tel quel, voir publicSections) */
export function sectionData(key){
  const done=db.books.filter(isRead);
  const list={
    reading:()=>db.books.filter(b=>b.statut==='reading'),
    pal:()=>db.books.filter(b=>b.statut==='tbr'&&!isUpcoming(b)),
    done:()=>done,
    coups:()=>done.filter(b=>b.note>=5),
  }[key];
  if(list)return {key,books:list().map(publicBook)};
  if(key==='stats'){
    const noted=done.filter(b=>b.note>0);
    return {key,total:done.length,pages:done.reduce((s,b)=>s+(b.pages||0),0),
      avg:noted.length?noted.reduce((s,b)=>s+b.note,0)/noted.length:0};
  }
  if(key==='shelves')return {key,shelves:db.shelves.map(s=>({nom:s.nom,rows:s.rows||1,items:shelfEffItems(s).map(it=>{
    const b=db.books.find(x=>x.id===it.bookId);
    return b?{mode:it.mode,row:it.row||null,book:publicBook(b)}:null;
  }).filter(Boolean)}))};
  /* badges : seulement les rangs débloqués, pas la taille */
  const taille=db.settings.taille||165,h=+done.reduce((s,b)=>s+thickness(b),0).toFixed(1);
  return {key,reached:MILESTONES.map(([,,v],i)=>h>=(v===null?taille:v)?i:-1).filter(i=>i>=0)};
}
/* Sections reçues d'un autre compte : rien ne garantit leur forme, on ne garde que les champs
   connus, chacun ramené au type attendu par sectionHTML(). */
export function cleanSections(raw){
  const arr=v=>Array.isArray(v)?v.filter(x=>x&&typeof x==='object'):[];
  const str=v=>typeof v==='string'?v:'';
  const num=(v,max=1e9)=>Math.max(0,Math.min(max,+v||0));
  const book=b=>({id:str(b.id),titre:str(b.titre),auteur:str(b.auteur),couverture:str(b.couverture),spine:str(b.spine),
    genre:str(b.genre),langue:str(b.langue),isbn:str(b.isbn),synopsis:str(b.synopsis),pages:num(b.pages),
    format:str(b.format),pageActuelle:num(b.pageActuelle),progression:num(b.progression,100)});
  const item=it=>{
    const row=num(it.row,8)||null;
    if(it.divider)return {divider:true,row};
    if(it.deco)return Object.keys(DECO_KINDS).includes(it.kind)?{deco:true,kind:it.kind,row}:null;
    return it.book&&typeof it.book==='object'?{mode:str(it.mode),row,book:book(it.book)}:null;
  };
  return arr(raw).filter(s=>Object.keys(PROFILE_SECTIONS).includes(s.key)).map(s=>({
    key:s.key,books:arr(s.books).map(book),
    total:num(s.total),pages:num(s.pages),avg:num(s.avg,5),
    shelves:arr(s.shelves).map(x=>({nom:str(x.nom),rows:num(x.rows,8)||1,items:arr(x.items).map(item).filter(Boolean)})),
    reached:Array.isArray(s.reached)?s.reached.filter(i=>Number.isInteger(i)&&MILESTONES[i]):[],
  }));
}
export function sectionHTML(d){
  const {key,books}=d;
  if(key==='reading'){
    let h='<h2>📖 En cours de lecture</h2>';
    if(!books.length)return h+`<div class="empty" style="padding:14px">${icSvg('empty')} Aucune lecture en cours</div>`;
    books.forEach(b=>{
      h+=`<div class="book" style="cursor:pointer" data-book="${bookDataAttr(b)}" onclick="openBookPreview(JSON.parse(this.dataset.book))">
        <div class="top">${coverEl(b.couverture,'')}
          <div class="tinfo"><h3>${esc(b.titre)}</h3><div class="auth">${esc(b.auteur)||'—'}</div>
          <div class="meta"><span style="color:var(--accent);font-weight:700">${fmt(b)==='papier'&&b.pages?`p. ${b.pageActuelle||0}/${b.pages}`:(b.progression||0)+' %'}</span></div></div>
        </div>
        <div class="pbar"><div style="width:${b.progression||0}%"></div></div>
      </div>`;
    });
    return h;
  }
  if(key==='stats'){
    return `<h2>📊 Statistiques</h2><div class="statgrid">
      <div class="stat"><div class="n">${d.total}</div><div class="l">Livres terminés</div></div>
      <div class="stat"><div class="n">${d.pages.toLocaleString('fr-FR')}</div><div class="l">Pages lues</div></div>
      <div class="stat"><div class="n">${d.avg?d.avg.toFixed(1):'—'} ★</div><div class="l">Note moyenne</div></div>
    </div>`;
  }
  if(key==='pal'){
    const h=`<h2>📖 Ma PAL (${books.length})</h2>`;
    if(!books.length)return h+`<div class="empty" style="padding:14px">${icSvg('empty')} Aucun livre à lire pour l'instant</div>`;
    return h+hstripHTML(books);
  }
  if(key==='shelves'){
    let h='<h2>📚 Étagères</h2>';
    if(!d.shelves.length)return h+`<div class="empty" style="padding:14px">${icSvg('empty')} Aucune étagère</div>`;
    d.shelves.forEach(s=>{
      h+=`<h3 style="margin:14px 2px 8px;font-size:.9rem">${esc(s.nom)}</h3>${shelfVisual(s,true)}`;
    });
    return h;
  }
  if(key==='done'){
    const h=`<h2>${icSvg('finished')} Livres terminés (${books.length})</h2>`;
    if(!books.length)return h+`<div class="empty" style="padding:14px">${icSvg('empty')} Aucun livre terminé pour l'instant</div>`;
    return h+hstripHTML(books);
  }
  if(key==='coups'){
    const h=`<h2>${icSvg('heart')} Coups de cœur (${books.length})</h2>`;
    if(!books.length)return h+`<div class="empty" style="padding:14px">${icSvg('empty')} Aucun coup de cœur pour l'instant</div>`;
    return h+hstripHTML(books);
  }
  if(key==='badges'){
    const h=`<h2>${icSvg('human')} Badges</h2>`;
    if(!d.reached.length)return h+`<div class="empty" style="padding:14px">${icSvg('empty')} Aucun badge débloqué pour l'instant</div>`;
    return h+`<div style="display:flex;flex-wrap:wrap;gap:10px">${d.reached.map(i=>MILESTONES[i]).map(([e,n])=>
      `<div class="mile reached" style="flex:none"><span class="emo">${e}</span><span class="name">${esc(n)}</span><span class="check">✓</span></div>`
    ).join('')}</div>`;
  }
  return '';
}
export function openProfileVisitor(){
  const p=db.profile,name=(inputEl('pf_nom').value||'').trim()||'Sans nom';
  const photo=pfPhotoData||p.photo;
  let out=`<div style="text-align:center;margin-bottom:20px">
    <div style="display:flex;justify-content:center;margin-bottom:10px">${avatarHTML(photo,96)}</div>
    <h2 style="margin:0">${esc(name)}</h2>
    <div style="color:var(--txt2);font-size:.8rem;margin-top:4px">${icSvg('preview')} Aperçu — ce que voient tes ami·e·s</div>
  </div>`;
  const sections=pfSectionsW.filter(s=>s.on);
  out+=sections.length?sections.map(s=>sectionHTML(sectionData(s.key))).join(''):'<div class="empty">Rien n\'est encore visible par tes ami·e·s.<br>Coche au moins une section ci-dessus.</div>';
  document.getElementById('pfVisitorBody').innerHTML=out;
  document.getElementById('profileVisitorModal').classList.add('open');
}
export function closeProfileVisitor(){document.getElementById('profileVisitorModal').classList.remove('open');}

/* ---------- Amis + Fil d'actualité ----------
   Nécessite 3 tables Supabase en plus de "bibli" : bibli_public_profiles (code ami + profil,
   lisible entre ami·e·s ; nom et photo via la fonction bibli_names), bibli_friends (demandes/relations), bibli_feed
   (livres terminés, visibles par soi-même + ami·e·s accepté·e·s via RLS). Voir le script SQL
   fourni pour les créer — sans ces tables, ces fonctions échouent proprement (message d'erreur
   explicite) sans jamais toucher aux données locales. */
