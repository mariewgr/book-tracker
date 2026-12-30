/* Citations de tous les livres (`b.citations` : liste de textes), et leur fenêtre d'édition. */
import {coverEl,icSvg} from '../core/icons';
import {norm} from '../core/merge';
import {db,save} from '../core/state';
import {askConfirm,esc,inputEl,toast} from '../core/utils';
import {render} from '../main';
import {ocrCitation,openInfo} from './book-info';

const count=n=>n+' citation'+(n>1?'s':'');
export const quoteHTML=(b,q)=>`<div class="mile" style="cursor:pointer" onclick="openQuote(this.dataset.b,this.dataset.q)" data-b="${esc(b.id)}" data-q="${esc(q)}">
  <span class="name" style="font-style:italic;font-weight:500;white-space:pre-wrap;line-height:1.45">“${esc(q)}”</span></div>`;
/* Recherche sans tenir compte des accents ni de la ponctuation. Si elle vise le livre (titre, auteur,
   saga), toutes ses citations sont montrées ; sinon seulement celles qui contiennent le texte. */
export function renderQuotes(){
  const q=norm(inputEl('quoteSearch').value);
  const groups=db.books.filter(b=>(b.citations||[]).length)
    .map(b=>({b,list:norm([b.titre,b.auteur,b.saga].join(' ')).includes(q)?b.citations:b.citations.filter(c=>norm(c).includes(q))}))
    .filter(g=>g.list.length).sort((x,y)=>x.b.titre.localeCompare(y.b.titre,'fr',{numeric:true}));
  const total=groups.reduce((n,g)=>n+g.list.length,0);
  document.getElementById('quoteList').innerHTML=total
    ?`<div class="isbnmsg">${count(total)}</div>`+groups.map(({b,list})=>`<div class="book" style="cursor:default">
      <div class="top" style="cursor:pointer;margin-bottom:10px" onclick="openInfo(this.dataset.b)" data-b="${esc(b.id)}">${coverEl(b.couverture,'sm')}
        <div class="tinfo"><h3>${esc(b.titre)}</h3><div class="auth">${esc(b.auteur)||'—'}</div></div></div>
      ${list.map(c=>quoteHTML(b,c)).join('')}</div>`).join('')
    :`<div class="empty">${icSvg('empty')} ${q?'Aucune citation ne correspond.':'Aucune citation pour l\'instant.<br>Note ici les passages que tu veux garder !'}</div>`;
}

/* ---------- Ajout / modification ---------- */
let bookId=null,original=null;
/* `quote` : citation à modifier ; sinon nouvelle citation, `text` étant le texte proposé (photo) */
export function openQuote(id,quote?,text=''){
  original=quote||null;
  inputEl('ct_text').value=quote||text;
  ['ct_del','ct_copy','ct_share'].forEach(x=>document.getElementById(x).classList.toggle('hidden',!quote));
  document.getElementById('ct_photo').classList.toggle('hidden',!!quote);
  pickQuoteBook(id);
  document.getElementById('quoteModal').classList.add('open');
}
export function closeQuote(){document.getElementById('quoteModal').classList.remove('open');}
export function pickQuoteBook(id){
  const b=db.books.find(x=>x.id===id);
  bookId=b?b.id:null;
  document.getElementById('ct_book').innerHTML=b
    ?`<div class="sitem">${coverEl(b.couverture,'sm')}<span class="nm">${esc(b.titre)}${b.auteur?' — '+esc(b.auteur):''}</span>${original?'':'<button type="button" onclick="pickQuoteBook(null)">Changer</button>'}</div>`
    :`<input id="ct_search" class="search" autocomplete="off" placeholder="🔍 De quel livre ?" oninput="quoteBookSearch()"><div id="ct_results"></div>`;
}
export function quoteBookSearch(){
  const q=norm(inputEl('ct_search').value);
  document.getElementById('ct_results').innerHTML=(q?db.books.filter(b=>norm([b.titre,b.auteur,b.saga].join(' ')).includes(q)).slice(0,6):[]).map(b=>
    `<div class="sitem" style="cursor:pointer" onclick="pickQuoteBook(this.dataset.b)" data-b="${esc(b.id)}">${coverEl(b.couverture,'sm')}<span class="nm">${esc(b.titre)}${b.auteur?' — '+esc(b.auteur):''}</span></div>`).join('');
}
export function quotePhoto(){
  if(!bookId){toast('Choisis d\'abord le livre 🙂');return;}
  ocrCitation(bookId);
}
export function saveQuote(){
  const b=db.books.find(x=>x.id===bookId),text=inputEl('ct_text').value.trim();
  if(!b){toast('Choisis d\'abord le livre 🙂');return;}
  if(!text){toast('La citation est vide 🙂');return;}
  const list=b.citations||[];
  if(text!==original&&list.includes(text)){toast('Cette citation est déjà notée 🙂');return;}
  /* retrouvée par son texte : la liste a pu changer entre-temps (autre appareil) */
  b.citations=original&&list.includes(original)?list.map(c=>c===original?text:c):[...list,text];
  done();
}
export function deleteQuote(){
  askConfirm('Supprimer cette citation ?',()=>{
    const b=db.books.find(x=>x.id===bookId);if(!b)return;
    b.citations=b.citations.filter(c=>c!==original);
    done();
  },'Supprimer');
}
function done(){
  save();closeQuote();render();
  if(document.getElementById('infoModal').classList.contains('open'))openInfo(bookId);
}
function shareText(){
  const b=db.books.find(x=>x.id===bookId);
  return '« '+inputEl('ct_text').value.trim()+' »\n— '+b.titre+(b.auteur?', '+b.auteur:'');
}
export async function copyQuote(){
  try{await navigator.clipboard.writeText(shareText());toast('Citation copiée ✅');}
  catch(e){toast('Copie impossible sur cet appareil 😕');}
}
export async function shareQuote(){
  if(!navigator.share)return copyQuote();
  try{await navigator.share({text:shareText()});}catch(e){/* partage annulé : rien à faire */}
}
