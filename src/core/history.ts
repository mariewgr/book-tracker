/* Versions précédentes de la bibliothèque, gardées sur l'appareil (IndexedDB) pour chaque compte :
   - son dernier état de chaque jour où elle a changé ;
   - une copie juste avant une opération qui la remplace (`why` : import, retour en arrière).
   `at` : dernière modification de la version, ou moment de la copie. */
import {localDay,localToday} from './book-utils';
import {db,dbOwner,idbGet,idbSet,snapshot} from './state';

export interface Version {at:number;data;why?:string}
const DAYS=10,COPIES=3;
const historyKey=uid=>'history:'+uid;
export const versionId=v=>v.at+(v.why||'');
export async function readHistory(uid):Promise<Version[]>{return (await idbGet<Version[]>(historyKey(uid)))||[];}

/* Une écriture à la fois : chacune repart de la liste laissée par la précédente. `change` renvoie la
   nouvelle liste, ou null si rien ne change. Renvoie false si l'enregistrement a échoué. */
let queue:Promise<unknown>=Promise.resolve();
function update(uid,change:(list:Version[])=>Version[]|null):Promise<boolean>{
  const run=queue.then(async()=>{
    const next=change(await readHistory(uid));
    if(!next)return;
    next.sort((a,b)=>b.at-a.at);
    await idbSet([historyKey(uid),[...next.filter(v=>!v.why).slice(0,DAYS),...next.filter(v=>v.why).slice(0,COPIES)]]);
  }).then(()=>true,()=>false);
  queue=run;
  return run;
}
/* Garde l'état laissé un jour précédent, avant qu'il soit modifié aujourd'hui. Appelé souvent (ouverture,
   retour dans l'app, synchro) : ne copie la bibliothèque que s'il y a quelque chose de nouveau à garder. */
let lastKept='',startedFor=null;
export function keepDaily(){
  const uid=dbOwner,at=(db.meta&&db.meta.updatedAt)||0;
  if(!uid||!at||!db.books.length||lastKept===uid+at)return;
  const day=localDay(new Date(at)),today=day>=localToday();
  /* la journée en cours n'est pas finie : gardée seulement s'il n'y a encore aucune version */
  if(today&&startedFor===uid)return;
  lastKept=uid+at;
  const v={at,data:snapshot(db)};
  update(uid,list=>{
    const days=list.filter(x=>!x.why),same=days.find(x=>localDay(new Date(x.at))===day);
    if(same?same.at>=at:today&&days.length)return null;
    return [...list.filter(x=>x!==same),v];
  }).then(ok=>{if(ok)startedFor=uid;else lastKept='';});
}
/* Copie de l'état actuel, avant de le remplacer */
export function keepCopy(why):Promise<boolean>{
  const v={at:Date.now(),why,data:snapshot(db)};
  return update(dbOwner,list=>[...list,v]);
}
