/* Fusion de deux copies de la bibliothèque modifiées chacune de leur côté (deux appareils), à partir
   de leur dernière version commune `base`. Seul ce qui a changé par rapport à `base` compte : un livre
   ajouté, modifié ou supprimé d'un côté l'est aussi dans le résultat. Si la même information a changé
   des deux côtés, la copie enregistrée en dernier l'emporte. */

const isObj=v=>!!v&&typeof v==='object';
/* Égalité de contenu, sans tenir compte de l'ordre des clés (Postgres réordonne celles du jsonb) */
export function sameData(a,b){
  if(a===b||(a==null&&b==null))return true;
  if(!isObj(a)||!isObj(b)||Array.isArray(a)!==Array.isArray(b))return false;
  if(Array.isArray(a))return a.length===b.length&&a.every((v,i)=>sameData(v,b[i]));
  return Object.keys(a).every(k=>sameData(a[k],b[k]))&&Object.keys(b).every(k=>k in a||b[k]==null);
}
/* Même contenu, hors horodatage d'enregistrement */
export const sameLibrary=(a,b)=>sameData({...a,meta:null},{...b,meta:null});

/* `group` : champs qui n'ont de sens qu'ensemble, toujours repris du même côté */
function mergeFields(base,local,remote,localWins,group=[]){
  const sideOf=keys=>{
    const of=o=>keys.map(k=>o[k]);
    if(sameData(of(local),of(base)))return remote;
    return sameData(of(remote),of(base))||localWins?local:remote;
  };
  const groupSide=group.length?sideOf(group):null,out={};
  new Set([...Object.keys(remote),...Object.keys(local)]).forEach(k=>{
    const v=(group.includes(k)?groupSide:sideOf([k]))[k];
    if(v!==undefined)out[k]=v;
  });
  return out;
}

/* Éléments par clé ; un doublon garde sa propre entrée, rien n'est perdu */
function byKey(list,key){
  const m=new Map();
  (list||[]).forEach(x=>{let k=String(key(x));while(m.has(k))k+='#';m.set(k,x);});
  return m;
}
function mergeList(base,local,remote,key,mergeItem){
  const B=byKey(base,key),L=byKey(local,key),R=byKey(remote,key),kept=new Map();
  new Set([...L.keys(),...R.keys()]).forEach(k=>{
    const b=B.get(k),l=L.get(k),r=R.get(k);
    if(l&&r){kept.set(k,mergeItem(b||{},l,r));return;}
    /* présent d'un seul côté : ajouté là (absent de la base), ou supprimé de l'autre — la
       suppression s'applique sauf si l'élément a été modifié entre-temps */
    const only=l||r;
    if(!b||!sameData(only,b))kept.set(k,only);
  });
  /* ordre : celui de l'appareil si on y a déplacé quelque chose, sinon celui du cloud */
  const common=m=>[...m.keys()].filter(k=>B.has(k)&&L.has(k)&&R.has(k));
  const [first,then]=sameData(common(L),common(B))?[R,L]:[L,R];
  return [...new Set([...first.keys(),...then.keys()])].filter(k=>kept.has(k)).map(k=>kept.get(k));
}

const PROGRESS=['statut','progression','pageActuelle','dateFin'];
const savedAt=d=>(d.meta&&d.meta.updatedAt)||0;

export function mergeLibraries(base,local,remote){
  const localWins=savedAt(local)>=savedAt(remote);
  const fields=(b,l,r,group?)=>mergeFields(b||{},l||{},r||{},localWins,group);
  const list=(k,key)=>mergeList(base[k],local[k],remote[k],key,fields);
  const out:any=fields(base,local,remote);
  out.books=mergeList(base.books,local.books,remote.books,x=>x.id,(b,l,r)=>{
    const book:any=fields(b,l,r,PROGRESS);
    /* une relecture ajoutée sur chaque appareil : les deux comptent */
    if(l.lectures||r.lectures)book.lectures=mergeList(b.lectures,l.lectures,r.lectures,x=>x.id,fields);
    /* même chose pour les citations, de simples textes */
    if(l.citations||r.citations)book.citations=mergeList(b.citations,l.citations,r.citations,x=>x,(_,x)=>x);
    return book;
  });
  ['sessions','shelves','tandems','loans'].forEach(k=>{out[k]=list(k,x=>x.id);});
  out.ranking=list('ranking',x=>x.type+'|'+x.id);
  out.settings=fields(base.settings,local.settings,remote.settings);
  out.profile=fields(base.profile,local.profile,remote.profile);
  /* le code ami déjà enregistré dans le cloud est celui que les ami·e·s connaissent */
  out.profile.friendCode=remote.profile.friendCode||local.profile.friendCode;
  out.discover=fields(base.discover,local.discover,remote.discover);
  out.discover.rejected=[...new Set([...remote.discover.rejected,...local.discover.rejected])].slice(-600);
  out.meta={updatedAt:Math.max(savedAt(local),savedAt(remote))};
  return out;
}
