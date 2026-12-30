/* Modèle de données central (db) + persistance locale (IndexedDB) et migrations. */
import {LANG_FIX,t} from './i18n';
import {scheduleSync} from './supabase';
import {toast} from './utils';

export const KEY='mabibli_v1';
export function normalizeDb(d){
  d.books=d.books||[];d.loans=d.loans||[];d.sessions=d.sessions||[];
  d.shelves=d.shelves||[];d.tandems=d.tandems||[];d.ranking=d.ranking||[];
  d.settings=d.settings||{taille:165};d.meta=d.meta||{updatedAt:0};
  d.settings.lang=d.settings.lang||'fr';
  d.discover=d.discover||{rejected:[]};d.discover.rejected=d.discover.rejected||[];
  d.profile=d.profile||{nom:'',photo:'',publicReading:false,publicStats:false,publicShelves:false,publicPal:false,publicDone:false,publicCoups:false,publicBadges:false,friendCode:''};
  d.profile.sectionOrder=(d.profile.sectionOrder&&d.profile.sectionOrder.length)?d.profile.sectionOrder:['reading','stats','pal','shelves','done','coups','badges'];
  /* Ajoute les sections PAL/Livres terminés/Coups de cœur (nouvelles) aux profils déjà réglés
     avant leur existence, sans perturber l'ordre déjà choisi pour les sections existantes. */
  ['pal','done','coups'].forEach(k=>{if(!d.profile.sectionOrder.includes(k))d.profile.sectionOrder.push(k);});
  /* Uniformise les codes langue abrégés (FR/EN) en toutes lettres, quelle que soit la source */
  d.books.forEach(b=>{if(LANG_FIX[b.langue])b.langue=LANG_FIX[b.langue];});
  /* Ancien simple compteur de relectures : une lecture sans date par relecture. Les identifiants sont
     fixes pour que chaque appareil fasse exactement la même conversion. */
  d.books.forEach(b=>{
    if(b.relectures===undefined)return;
    const l=b.lectures||[];
    for(let i=l.length;i<b.relectures;i++)l.push({id:'relecture'+i,fin:'',note:0});
    b.lectures=l;delete b.relectures;
  });
  return d;
}
export let db=normalizeDb({});
/* Stockage local : IndexedDB (~centaines de Mo), migration auto depuis localStorage */
export function idbOpen(){
  return new Promise<IDBDatabase>((res,rej)=>{
    const r=indexedDB.open('mabibli',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('kv');
    r.onsuccess=()=>res(r.result);
    r.onerror=()=>rej(r.error);
  });
}
export async function idbGet<T>(k){
  const d=await idbOpen();
  return new Promise<T>((res,rej)=>{
    const t=d.transaction('kv').objectStore('kv').get(k);
    t.onsuccess=()=>res(t.result);t.onerror=()=>rej(t.error);
  });
}
/* Écrit toutes les entrées [clé, valeur] dans une même transaction : tout ou rien */
export async function idbSet(...entries){
  const d=await idbOpen();
  return new Promise((res,rej)=>{
    const t=d.transaction('kv','readwrite');
    entries.forEach(([k,v])=>t.objectStore('kv').put(v,k));
    t.oncomplete=res;t.onerror=()=>rej(t.error);
  });
}
/* La copie locale est propre à chaque compte : avec une copie unique, se connecter à un 2e compte
   reprenait les livres du 1er et les envoyait dans le cloud du 2e. */
export let dbOwner=null;
export const dbKey=uid=>'db:'+uid;
/* Dernière version du cloud déjà prise en compte dans `db` : `at` = son updated_at (null = aucune
   connue), `data` = son contenu. Comparer `db` à `data` donne les modifications pas encore envoyées.
   Toujours enregistrée avec `db` : un décalage entre les deux passerait pour des modifications. */
export let syncBase={at:null,data:null};
export const baseKey=uid=>'base:'+uid;
export const snapshot=d=>JSON.parse(JSON.stringify(d));
export function setSyncBase(at,data){syncBase={at,data};}
export function resetDb(owner){db=normalizeDb({});dbOwner=owner;setSyncBase(null,snapshot(db));}
export function saveLocal(){
  if(!dbOwner)return;
  idbSet([dbKey(dbOwner),db],[baseKey(dbOwner),syncBase]).catch(()=>toast('⚠️ Impossible d\'enregistrer localement'));
}
export function save(){
  db.meta={updatedAt:Date.now()};
  saveLocal();
  scheduleSync();
}
if(navigator.storage&&navigator.storage.persist)navigator.storage.persist();

/* ---------- Sync cloud : BDD Supabase (Postgres), temps réel ---------- */

export function setDb(d){db=d;}
