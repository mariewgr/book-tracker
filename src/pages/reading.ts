/* Relectures : ajouter, corriger ou supprimer une lecture passée d'un livre. */
import {localToday} from '../core/book-utils';
import {promoteLatest} from '../core/readings';
import {db,save} from '../core/state';
import {askConfirm,confetti,inputEl,toast,uid} from '../core/utils';
import {render} from '../main';
import {openInfo} from './book-info';
import {syncFeedForBook} from './feed';

let bookId=null,readingId=null,star=0;
/* `rid` : lecture à corriger ; absent = nouvelle relecture */
export function openReading(id,rid?){
  const b=db.books.find(x=>x.id===id);if(!b)return;
  const r=rid&&(b.lectures||[]).find(x=>x.id===rid);
  bookId=id;readingId=r?rid:null;
  document.getElementById('rd_title').textContent=(r?'Lecture de « ':'J\'ai relu « ')+b.titre+' »';
  inputEl('rd_date').value=(r&&r.fin)||localToday();
  inputEl('rd_date').max=localToday();
  inputEl('rd_noDate').checked=!!r&&!r.fin;
  inputEl('rd_date').disabled=!!r&&!r.fin;
  document.getElementById('rd_del').classList.toggle('hidden',!r);
  setReadingStar(r?r.note:0);
  document.getElementById('readingModal').classList.add('open');
}
export function closeReading(){document.getElementById('readingModal').classList.remove('open');}
/* Retoucher l'étoile choisie enlève la note */
export function setReadingStar(n){
  star=n===star?0:n;
  document.getElementById('rd_stars').innerHTML=[1,2,3,4,5].map(i=>
    `<span class="${i<=star?'on':''}" onclick="setReadingStar(${i})">★</span>`).join('');
}
export function saveReading(){
  const b=db.books.find(x=>x.id===bookId);if(!b)return;
  const fin=inputEl('rd_noDate').checked?'':(inputEl('rd_date').value||localToday());
  if(fin>localToday()){toast('Cette date est dans le futur 🙂');return;}
  const r={id:readingId||uid(),fin,note:star};
  b.lectures=[...(b.lectures||[]).filter(x=>x.id!==r.id),r];
  promoteLatest(b);
  if(!readingId){confetti();toast('Relecture notée 🎉');}
  done(b);
}
export function deleteReading(){
  askConfirm('Supprimer cette lecture ? Le livre et tes autres lectures sont gardés.',()=>{
    const b=db.books.find(x=>x.id===bookId);if(!b)return;
    b.lectures=b.lectures.filter(x=>x.id!==readingId);
    done(b);
  },'Supprimer');
}
function done(b){
  save();closeReading();render();openInfo(b.id);
  syncFeedForBook(b);
}
