/* Réglages → « Revenir à une version précédente » (voir core/history.ts pour ce qui est gardé). */
import {keepCopy,readHistory,versionId,type Version} from '../core/history';
import {db,dbOwner,normalizeDb,save,setDb,snapshot} from '../core/state';
import {sbClient,sbUser} from '../core/supabase';
import {sameData,sameLibrary} from '../core/sync-merge';
import {closeModals,esc,openDlg,toast} from '../core/utils';
import {render} from '../main';
import {syncFeedForBook} from './feed';

const WHY={import:'Juste avant un import',retour:'Juste avant un retour en arrière',cloud:'Juste avant le dernier enregistrement'};
let versions:Version[]=[];

const when=at=>{
  const d=new Date(at),s=d.toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:d.getFullYear()===new Date().getFullYear()?undefined:'numeric'});
  return s.charAt(0).toUpperCase()+s.slice(1)+' à '+d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});
};
const pl=(n,word)=>n+' '+word+(n>1?'s':'');
/* Différences entre une version et la bibliothèque actuelle. Les images ne comptent pas : elles changent
   d'adresse sans que rien n'ait été modifié (copie dans notre stockage). */
function compare(data){
  const now=new Map(db.books.map(b=>[b.id,b])),ids=new Set(data.books.map(b=>b.id));
  const content=b=>({...b,couverture:null,spine:null});
  return {
    deleted:data.books.filter(b=>!now.has(b.id)),
    added:db.books.filter(b=>!ids.has(b.id)),
    edited:data.books.filter(b=>now.has(b.id)&&!sameData(content(b),content(now.get(b.id)))),
  };
}
function summary(data){
  const {deleted,added,edited}=compare(data);
  const parts=[deleted.length&&pl(deleted.length,'supprimé'),added.length&&pl(added.length,'ajouté'),edited.length&&pl(edited.length,'modifié')].filter(Boolean);
  return pl(data.books.length,'livre')+' · '+(parts.length?'depuis : '+parts.join(', '):'aucun livre changé depuis');
}
function renderHistory(){
  document.getElementById('historyList').innerHTML=versions.map(v=>
    `<div class="mile" style="cursor:pointer" onclick="pickVersion(this.dataset.v)" data-v="${versionId(v)}">
      <div style="min-width:0"><div class="name">${when(v.at)}</div>
      <div style="font-size:.78rem;color:var(--txt2);margin-top:3px">${v.why?`<span>${WHY[v.why]}</span><br>`:''}<span>${summary(v.data)}</span></div></div>
    </div>`).join('')||'<div class="isbnmsg">Aucune version pour l\'instant : la première sera gardée demain.</div>';
}
/* Le cloud garde l'état d'avant son dernier enregistrement, si cette option est installée (voir guide §g) */
async function cloudVersion():Promise<Version|null>{
  try{
    const c=await sbClient();
    if(!c||!sbUser)return null;
    const {data:row,error}=await c.from('bibli').select('previous_data').eq('user_id',sbUser.id).maybeSingle();
    const data=!error&&row&&row.previous_data;
    if(!data||!(data.books||[]).length)return null;
    normalizeDb(data);
    return data.meta.updatedAt?{at:data.meta.updatedAt,why:'cloud',data}:null;
  }catch(e){return null;}
}
export async function openHistory(){
  const uid=dbOwner;
  versions=[];
  document.getElementById('historyList').innerHTML='<div class="isbnmsg">⏳ Recherche des versions…</div>';
  document.getElementById('historyModal').classList.add('open');
  const [kept,cloud]=await Promise.all([readHistory(uid).catch(()=>[] as Version[]),cloudVersion()]);
  if(dbOwner!==uid)return;
  if(cloud&&!sameLibrary(cloud.data,db)&&!kept.some(v=>v.at===cloud.at))kept.push(cloud);
  versions=kept.sort((a,b)=>b.at-a.at);
  renderHistory();
}
export function closeHistory(){document.getElementById('historyModal').classList.remove('open');}

const names=list=>list.slice(0,3).map(b=>'« '+b.titre+' »').join(', ')+(list.length>3?'…':'');
export function pickVersion(id){
  const v=versions.find(x=>versionId(x)===id);if(!v)return;
  const {deleted,added}=compare(v.data),n=deleted.length;
  openDlg(when(v.at)+' — '+pl(v.data.books.length,'livre')+'.'+
    (n?' Supprimé'+(n>1?'s':'')+' depuis : '+names(deleted)+'.':'')+
    (added.length?' En revenant à cette version, tu perdrais : '+names(added)+' ('+pl(added.length,'livre')+').':''),null,[
    ...(n?[{label:n>1?'Récupérer seulement les '+n+' livres supprimés':'Récupérer seulement le livre supprimé',fn:()=>recoverBooks(deleted)}]:[]),
    {label:'Revenir à cette version',danger:true,fn:()=>restoreVersion(v)},
    {label:'Annuler',ghost:true}
  ]);
}
/* Fil des ami·e·s : suit les livres terminés qui viennent de changer */
async function updateFeed(books){for(const b of books)await syncFeedForBook(b);}
function recoverBooks(books){
  const back=snapshot(books).filter(b=>!db.books.some(x=>x.id===b.id));
  db.books.push(...back);
  save();closeModals();render();
  updateFeed(back.filter(b=>b.statut==='done'));
  toast(pl(back.length,'livre')+' récupéré'+(back.length>1?'s':'')+' ✅');
}
/* Ce qui appartient à la bibliothèque revient en arrière ; réglages et profil restent tels quels (une section
   rendue privée depuis ne doit pas redevenir visible). La synchro envoie ensuite le résultat comme
   n'importe quelle modification : les autres appareils suivent. */
async function restoreVersion(v){
  const uid=dbOwner;
  if(!await keepCopy('retour')){toast('⚠️ Stockage plein : impossible de garder ta bibliothèque actuelle, rien n\'a été changé');return;}
  if(dbOwner!==uid)return;
  const old=snapshot(v.data),before=new Map(db.books.map(b=>[b.id,b]));
  /* une image remplacée depuis a été effacée du stockage : l'image actuelle est gardée */
  old.books.forEach(b=>{
    const cur=before.get(b.id);
    if(cur)['couverture','spine'].forEach(f=>{b[f]=cur[f]||'';});
  });
  const ids=new Set(old.books.map(b=>b.id)),feed=b=>[b.statut,b.titre,b.note,b.dateFin];
  const changed=[
    ...old.books.filter(b=>{const cur=before.get(b.id);return cur?!sameData(feed(cur),feed(b)):b.statut==='done';}),
    ...db.books.filter(b=>!ids.has(b.id)).map(b=>({id:b.id,statut:'deleted'})),
  ];
  setDb(normalizeDb({...old,profile:db.profile,discover:db.discover,settings:{...db.settings,libLayout:old.settings.libLayout}}));
  save();closeModals();render();
  updateFeed(changed);
  toast('Version restaurée ✅ ('+pl(db.books.length,'livre')+')');
}
