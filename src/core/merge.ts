/* Fusion d'une sauvegarde dans les données actuelles : la sauvegarde met à jour ce qui existe
   déjà et ajoute le reste. Ce qui n'est pas dans la sauvegarde est conservé, et une valeur vide
   de la sauvegarde n'efface jamais une valeur renseignée. */

const isObj=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const filled=v=>!(v===undefined||v===null||v===''||v===0||
  (Array.isArray(v)&&!v.length)||(isObj(v)&&!Object.keys(v).length));
const union=(a,b)=>[...new Set([...(a||[]),...(b||[])])];
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();

function updateFields(cur,inc,skip=[]){
  Object.keys(inc).forEach(k=>{
    const v=inc[k];
    if(skip.includes(k)||!filled(v))return;
    if(isObj(v)&&isObj(cur[k]))updateFields(cur[k],v);
    else cur[k]=v;
  });
}

/* Associe chaque livre de la sauvegarde à un livre actuel : même identifiant, sinon même ISBN,
   sinon même titre + auteur (livre ressaisi à la main après coup). Un livre actuel ne sert qu'une fois. */
function matchBooks(current,incoming){
  const pairs=new Map(),taken=new Set();
  const pass=same=>incoming.forEach(b=>{
    if(pairs.has(b))return;
    const c=current.find(x=>!taken.has(x)&&same(x,b));
    if(c){pairs.set(b,c);taken.add(c);}
  });
  const isbn=b=>String(b.isbn||'').replace(/[^0-9Xx]/g,'');
  pass((x,b)=>x.id===b.id);
  pass((x,b)=>!!isbn(b)&&isbn(x)===isbn(b));
  pass((x,b)=>!!norm(b.titre)&&norm(x.titre)===norm(b.titre)&&norm(x.auteur)===norm(b.auteur)&&
    (!x.tome||!b.tome||String(x.tome)===String(b.tome)));
  return pairs;
}

function updateBook(cur,inc,nova){
  const skip=['id','citations'];
  /* Book Nova : ces valeurs sont des choix par défaut de la conversion, pas des informations */
  if(nova){
    skip.push('dateAjout');
    if(inc.statut==='tbr')skip.push('statut');
    if(inc.format==='papier')skip.push('format');
    if(inc.fiction===true)skip.push('fiction');
    if(inc.titre==='Sans titre')skip.push('titre');
  }
  updateFields(cur,inc,skip);
  /* avec un statut, l'avancement suit la sauvegarde même à 0 (ex. livre remis « À lire ») */
  if(!nova&&inc.statut){
    ['progression','pageActuelle'].forEach(k=>{if(typeof inc[k]==='number')cur[k]=inc[k];});
  }
  if(inc.citations&&inc.citations.length)cur.citations=union(cur.citations,inc.citations);
}

/* Profil : le code ami appartient au compte connecté, jamais au fichier importé */
export function mergeProfile(current,incoming){
  const p={...current};
  if(incoming)updateFields(p,incoming,['friendCode']);
  return p;
}

/* Modifie `db` sur place. Retourne le nombre de livres ajoutés et mis à jour. */
export function mergeBackup(db,inc,{nova=false}={}){
  const books=inc.books||[];
  const pairs=matchBooks(db.books,books);
  const ids=new Map(); /* id dans la sauvegarde → id actuel */
  let added=0,updated=0;
  books.forEach(b=>{
    const cur=pairs.get(b);
    if(!cur){db.books.push(b);added++;return;}
    ids.set(b.id,cur.id);
    const before=JSON.stringify(cur);
    updateBook(cur,b,nova);
    if(JSON.stringify(cur)!==before)updated++;
  });
  const id=x=>ids.has(x)?ids.get(x):x;

  /* Journal : pour un jour et un livre présents dans la sauvegarde, ses pages remplacent les actuelles */
  const sessions=(inc.sessions||[]).map(s=>({...s,bookId:id(s.bookId)}));
  const key=s=>s.date+'|'+s.bookId;
  const replaced=new Set(sessions.map(key));
  db.sessions=db.sessions.filter(s=>!replaced.has(key(s))).concat(sessions);

  /* Listes dont chaque élément forme un tout : la version de la sauvegarde remplace l'actuelle */
  const upsert=(list,items,same)=>items.forEach(item=>{
    const i=list.findIndex(x=>same(x,item));
    if(i<0)list.push(item);else list[i]={...list[i],...item,id:list[i].id};
  });
  upsert(db.loans,inc.loans||[],(a,b)=>a.id===b.id);
  upsert(db.shelves,(inc.shelves||[]).map(s=>({...s,
    items:(s.items||[]).map(it=>({...it,bookId:id(it.bookId)})),
    ...(s.overrides?{overrides:Object.fromEntries(Object.entries(s.overrides).map(([k,v])=>[id(k),v]))}:{})
  })),(a,b)=>a.id===b.id||norm(a.nom)===norm(b.nom));
  upsert(db.tandems,(inc.tandems||[]).map(g=>({...g,...(g.links?{links:g.links.map(id)}:{})})),(a,b)=>a.id===b.id);

  /* Classement : l'ordre de la sauvegarde, puis ce qui a été classé depuis */
  if(inc.ranking&&inc.ranking.length){
    const ranked=inc.ranking.map(r=>r.type==='book'?{...r,id:id(r.id)}:r);
    const seen=new Set(ranked.map(r=>r.type+'|'+r.id));
    db.ranking=ranked.concat(db.ranking.filter(r=>!seen.has(r.type+'|'+r.id)));
  }

  if(inc.settings)updateFields(db.settings,inc.settings);
  db.profile=mergeProfile(db.profile,inc.profile);
  if(inc.discover)db.discover={...db.discover,...inc.discover,
    rejected:union(db.discover.rejected,inc.discover.rejected)};
  return {added,updated};
}
