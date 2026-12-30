/* Lectures terminées d'un livre. La plus récente est portée par le livre lui-même (statut « Terminé »,
   `dateFin`, `note`) ; les précédentes sont dans `b.lectures=[{id,fin,note}]`, `fin` vide = date inconnue.
   Un livre repris (« En cours ») garde donc ses lectures passées. */
import {uid} from './utils';

const current=b=>({fin:b.dateFin||'',note:b.note||0});
export const readings=b=>[...(b.lectures||[]),...(b.statut==='done'?[current(b)]:[])];
/* Lu au moins une fois, même s'il est en train d'être relu */
export const isRead=b=>readings(b).length>0;
export const readingsIn=(b,year)=>readings(b).filter(r=>r.fin.startsWith(String(year)));
export const lastFinished=b=>readings(b).map(r=>r.fin).sort().pop()||'';
/* Historique d'un livre terminé au moment où on le reprend : la lecture terminée y est rangée */
export const archived=b=>[...(b.lectures||[]),{id:uid(),...current(b)}];
/* La lecture la plus récente doit être celle portée par le livre : l'échange avec une plus ancienne si besoin */
export function promoteLatest(b){
  if(b.statut!=='done')return;
  const last=[...b.lectures].sort((x,y)=>x.fin.localeCompare(y.fin)).pop();
  if(!last||last.fin<=(b.dateFin||''))return;
  const old=current(b);
  b.dateFin=last.fin;b.note=last.note||b.note;
  b.lectures=b.lectures.map(r=>r===last?{id:r.id,...old}:r);
}
