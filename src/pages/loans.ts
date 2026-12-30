/* Prêts et emprunts. `db.loans=[{id,titre,personne,type,date,note,rendu,retour,bookId}]` : `type` vaut
   'prete' ou 'emprunte' ; `bookId` relie le prêt à un livre de la bibliothèque (facultatif : un livre
   emprunté n'y est pas forcément, et les prêts importés de Book Nova n'ont que le titre). */
import {fmtDateFr,localToday} from '../core/book-utils';
import {coverEl,icSvg} from '../core/icons';
import {norm} from '../core/merge';
import {db,save} from '../core/state';
import {askConfirm,esc,inputEl,toast,uid} from '../core/utils';
import {render} from '../main';
import {segSet,segVal} from './book-form';
import {openInfo} from './book-info';

function loanBook(l){
  const linked=l.bookId&&db.books.find(b=>b.id===l.bookId);
  if(linked)return linked;
  const titre=norm(l.titre);
  return titre?db.books.find(b=>norm(b.titre)===titre):undefined;
}
/* Prêts et emprunts en cours, par id de livre de la bibliothèque */
export function activeLoans(){
  const m=new Map();
  db.loans.filter(l=>!l.rendu).forEach(l=>{const b=loanBook(l);if(b)m.set(b.id,l);});
  return m;
}
export const loanLabel=l=>(l.type==='emprunte'?'Emprunté à ':'Prêté à ')+l.personne;
function since(iso){
  const days=Math.round((+new Date(localToday()+'T12:00')-+new Date(iso+'T12:00'))/864e5);
  if(days<1)return "aujourd'hui";
  if(days<31)return 'il y a '+days+' jour'+(days>1?'s':'');
  const months=Math.floor(days/30.44);
  if(months<12)return 'il y a '+Math.max(1,months)+' mois';
  const years=Math.floor(days/365.25);
  return 'il y a '+Math.max(1,years)+' an'+(years>1?'s':'');
}
function loanHTML(l){
  const b=loanBook(l);
  const when=l.rendu?(l.retour?'Rendu le '+fmtDateFr(l.retour):'Rendu'):(l.date?'Le '+fmtDateFr(l.date)+' · '+since(l.date):'');
  return `<div class="book" style="cursor:pointer" onclick="openLoan(this.dataset.l)" data-l="${esc(l.id)}">
    <div class="top">${coverEl(b&&b.couverture,'')}
      <div class="tinfo"><h3>${esc(l.titre)}</h3><div class="auth">${esc(loanLabel(l))}</div>
      <div class="meta"><span>${when}</span></div>
      ${l.note?`<div style="font-size:.8rem;color:var(--txt2);margin-top:4px">${esc(l.note)}</div>`:''}</div></div>
    ${l.rendu?'':`<button class="quickbtn" onclick="event.stopPropagation();returnLoan(this.dataset.l)" data-l="${esc(l.id)}">${icSvg('check')} ${l.type==='emprunte'?'Je l\'ai rendu':'On me l\'a rendu'}</button>`}
  </div>`;
}
export function renderLoans(){
  const open=db.loans.filter(l=>!l.rendu).sort((a,b)=>(a.date||'').localeCompare(b.date||'')); /* les plus anciens d'abord */
  const back=db.loans.filter(l=>l.rendu).sort((a,b)=>(b.retour||b.date||'').localeCompare(a.retour||a.date||''));
  const section=(title,list,empty)=>`<h2>${title} (${list.length})</h2>`+(list.map(loanHTML).join('')||`<div class="isbnmsg">${empty}</div>`);
  document.getElementById('loanWrap').innerHTML=`<button class="btn" onclick="openLoan(null)">＋ Noter un prêt ou un emprunt</button>`+
    section('Livres prêtés',open.filter(l=>l.type!=='emprunte'),'Tous tes livres sont chez toi.')+
    section('Livres empruntés',open.filter(l=>l.type==='emprunte'),'Tu n\'as aucun livre à rendre.')+
    (back.length?`<details style="margin-top:18px"><summary style="color:var(--txt2);cursor:pointer;font-weight:700">Rendus (${back.length})</summary><div style="margin-top:10px">${back.map(loanHTML).join('')}</div></details>`:'');
}

/* ---------- Ajout / modification ---------- */
let loanId=null,linkedId=null,infoId=null;
/* `bookId` : nouveau prêt d'un livre précis de la bibliothèque */
export function openLoan(id,bookId?){
  const l=db.loans.find(x=>x.id===id),b=l?loanBook(l):db.books.find(x=>x.id===bookId);
  loanId=l?id:null;linkedId=infoId=b?b.id:null;
  document.getElementById('ln_head').textContent=l?'Modifier':'Prêt ou emprunt';
  segSet('ln_type',l&&l.type==='emprunte'?'emprunte':'prete');
  inputEl('ln_titre').value=l?l.titre:(b?b.titre:'');
  inputEl('ln_personne').value=l?l.personne:'';
  inputEl('ln_date').value=l?(l.date||''):localToday();
  inputEl('ln_date').max=localToday();
  inputEl('ln_note').value=l?(l.note||''):'';
  inputEl('ln_rendu').checked=!!(l&&l.rendu);
  document.getElementById('ln_renduWrap').classList.toggle('hidden',!l);
  document.getElementById('ln_del').classList.toggle('hidden',!l);
  document.getElementById('ln_people').innerHTML=[...new Set<string>(db.loans.map(x=>x.personne))].filter(p=>p&&p!=='?')
    .map(p=>`<option value="${esc(p)}">`).join('');
  document.getElementById('ln_sug').innerHTML='';
  document.getElementById('loanModal').classList.add('open');
}
export function closeLoan(){document.getElementById('loanModal').classList.remove('open');}
/* Livres de la bibliothèque proposés pendant la saisie du titre */
export function loanSearch(){
  const q=norm(inputEl('ln_titre').value);
  linkedId=null;
  document.getElementById('ln_sug').innerHTML=(q.length<2?[]:db.books.filter(b=>norm(b.titre).includes(q)).slice(0,5)).map(b=>
    `<div class="sitem" style="cursor:pointer" onclick="pickLoanBook(this.dataset.b)" data-b="${esc(b.id)}">${coverEl(b.couverture,'sm')}<span class="nm">${esc(b.titre)}${b.auteur?' — '+esc(b.auteur):''}</span></div>`).join('');
}
export function pickLoanBook(id){
  const b=db.books.find(x=>x.id===id);if(!b)return;
  linkedId=id;
  inputEl('ln_titre').value=b.titre;
  document.getElementById('ln_sug').innerHTML='';
}
export function saveLoan(){
  const titre=inputEl('ln_titre').value.trim(),personne=inputEl('ln_personne').value.trim(),date=inputEl('ln_date').value;
  if(!titre||!personne){toast('Indique le livre et la personne 🙂');return;}
  if(date>localToday()){toast('Cette date est dans le futur 🙂');return;}
  const old=db.loans.find(x=>x.id===loanId),rendu=inputEl('ln_rendu').checked;
  const l={...(old||{id:uid(),dateAjout:Date.now()}),titre,personne,type:segVal('ln_type'),date,note:inputEl('ln_note').value.trim(),
    bookId:linkedId||'',rendu,retour:rendu?((old&&old.retour)||(old&&old.rendu?'':localToday())):''};
  if(old)db.loans=db.loans.map(x=>x===old?l:x);else db.loans.push(l);
  done();
}
export function returnLoan(id){
  const l=db.loans.find(x=>x.id===id);if(!l)return;
  l.rendu=true;l.retour=localToday();
  toast('« '+l.titre+' » est rendu ✅');
  done();
}
export function deleteLoan(){
  askConfirm('Supprimer cette ligne ? Le livre reste dans ta bibliothèque.',()=>{
    db.loans=db.loans.filter(x=>x.id!==loanId);
    done();
  },'Supprimer');
}
function done(){
  save();closeLoan();render();
  /* prêt noté depuis la fiche d'un livre : la fiche ouverte dessous se met à jour */
  if(document.getElementById('infoModal').classList.contains('open')&&infoId)openInfo(infoId);
}
