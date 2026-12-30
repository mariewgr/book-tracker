/* Mise à jour rapide de l'avancement + changement de statut rapide. */
import {fmt,localToday} from '../core/book-utils';
import {db,save} from '../core/state';
import {askConfirm,closeModals,confetti,uid} from '../core/utils';
import {render} from '../main';
import {editId,openEdit,saveBook} from './book-form';
import {openInfo} from './book-info';
import {syncFeedForBook} from './feed';

export let quickId=null;
export function openQuick(id){
  const b=db.books.find(x=>x.id===id);if(!b)return;
  quickId=id;
  document.getElementById('quickTitle').textContent=b.titre;
  const paper=fmt(b)==='papier';
  document.getElementById('quickPages').classList.toggle('hidden',!paper);
  document.getElementById('quickPct').classList.toggle('hidden',paper);
  if(paper){
    document.getElementById('q_page').value=b.pageActuelle||'';
    document.getElementById('q_pageHint').textContent=b.pages?'sur '+b.pages+' pages':'';
    document.getElementById('q_pctHint').textContent='';
  }else{
    document.getElementById('q_prog').value=b.progression||0;
    document.getElementById('q_progNum').value=b.progression||'';
    document.getElementById('q_progVal').textContent=(b.progression||0)+' %';
    /* Sans nombre de pages, un % ne peut pas être converti en pages lues : rien n'irait au journal */
    document.getElementById('q_pctHint').textContent=b.pages?'':'⚠️ Ce livre n\'a pas de nombre de pages : renseigne-le (Modifier) pour que tes pages lues apparaissent dans le journal.';
  }
  document.getElementById('q_date').value=localToday();
  document.getElementById('quickModal').classList.add('open');
}
export function saveQuick(finish){
  const b=db.books.find(x=>x.id===quickId);if(!b)return;
  const paper=fmt(b)==='papier';
  const today=document.getElementById('q_date').value||localToday();
  const oldRead=paper?(b.pageActuelle||0):Math.round((b.progression||0)/100*(b.pages||0));
  if(!finish){
    if(paper){
      let p=Math.max(0,+document.getElementById('q_page').value||0);
      if(b.pages)p=Math.min(p,b.pages);
      b.pageActuelle=p;
      b.progression=b.pages?Math.round(p/b.pages*100):0;
      if(b.pages&&p>=b.pages)finish=true;
    }else{
      b.progression=+document.getElementById('q_prog').value;
      if(b.progression>=100)finish=true;
    }
  }
  if(finish){
    if(b.statut!=='done'||!b.dateFin)b.dateFin=today;
    b.statut='done';b.progression=100;b.pageActuelle=b.pages||0;
    confetti();
  }
  const newRead=b.statut==='done'?(b.pages||0):(paper?(b.pageActuelle||0):Math.round(b.progression/100*(b.pages||0)));
  logProgress(b,newRead-oldRead,today,!finish);
  save();closeModals();render();
  syncFeedForBook(b);
  if(finish&&b.statut==='done')setTimeout(()=>openEdit(b.id),150); /* pour noter + laisser un avis */
}
/* Journal : `delta` pages lues en plus le `date`. Négatif avec `correction` : la page saisie avant
   était trop haute, les pages en trop sont retirées des dernières entrées de ce livre. Sans
   `correction` (livre recommencé…), les pages déjà lues restent dans le journal. */
export function logProgress(b,delta,date,correction){
  if(delta>0){
    const s=db.sessions.find(x=>x.date===date&&x.bookId===b.id);
    if(s)s.pages+=delta;else db.sessions.push({id:uid(),date,bookId:b.id,titre:b.titre,pages:delta});
  }else if(delta<0&&correction){
    let extra=-delta;
    db.sessions.filter(s=>s.bookId===b.id).sort((x,y)=>y.date.localeCompare(x.date)).forEach(s=>{
      const cut=Math.min(extra,s.pages);
      s.pages-=cut;extra-=cut;
    });
    db.sessions=db.sessions.filter(s=>s.bookId!==b.id||s.pages>0);
  }
}
/* Changer le statut directement depuis la fiche du livre (pas besoin d'ouvrir Modifier).
   Reprend les mêmes effets de bord que saveQuick()/saveBook() pour rester cohérent : date de
   fin par défaut, confettis à la première fois « Terminé », page/progression remises à zéro en
   repassant « À lire » ou en recommençant un livre terminé, journal des pages lues mis à jour
   selon la différence. */
export function quickSetStatut(id,statut){
  const b=db.books.find(x=>x.id===id);if(!b||b.statut===statut)return;
  if(b.statut==='done'&&(statut==='reading'||statut==='tbr'))
    askConfirm('Ce livre est terminé. Le reprendre ? Ta note et ton avis sont gardés, mais l\'avancement repart à 0 et la date de fin est effacée.',()=>applyStatut(b,statut),'Reprendre ce livre');
  else applyStatut(b,statut);
}
function applyStatut(b,statut){
  const today=localToday();
  const paper=fmt(b)==='papier';
  const readOf=x=>x.statut==='done'?(x.pages||0):(paper?(x.pageActuelle||0):Math.round((x.progression||0)/100*(x.pages||0)));
  const oldRead=readOf(b);
  const wasDone=b.statut==='done',wasOpen=!wasDone&&b.statut!=='dnf';
  b.statut=statut;
  if(statut==='done'){
    b.progression=100;b.pageActuelle=b.pages||0;
    b.dateFin=today;
    if(!wasDone)confetti();
  }else if(statut==='dnf'){
    if(wasOpen||!b.dateFin)b.dateFin=today;
  }else{
    b.dateFin='';
    if(wasDone||statut==='tbr'){b.progression=0;b.pageActuelle=0;}
  }
  const newRead=readOf(b);
  logProgress(b,newRead-oldRead,today,false);
  save();openInfo(b.id);
  syncFeedForBook(b);
}
export function deleteBook(){
  askConfirm('Supprimer ce livre ?',()=>{
    const delId=editId;
    db.books=db.books.filter(x=>x.id!==delId);
    db.shelves.forEach(s=>s.items=s.items.filter(it=>it.bookId!==delId));
    db.ranking=db.ranking.filter(r=>!(r.type==='book'&&r.id===delId));
    save();closeModals();render();
    syncFeedForBook({id:delId,statut:'deleted'});
  },'Supprimer');
}

