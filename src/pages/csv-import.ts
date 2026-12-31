/* Import des fichiers CSV de Goodreads et de StoryGraph. Un livre absent de la bibliothèque est ajouté ; un
   livre déjà présent est seulement complété : rien de ce qui y est renseigné n'est remplacé. */
import {keepCopy} from '../core/history';
import {findDuplicate,isbnCore,norm} from '../core/merge';
import {promoteLatest,readings} from '../core/readings';
import {db,save} from '../core/state';
import {closeModals,openDlg,toast,uid} from '../core/utils';
import {render} from '../main';
import {NV_GENRE} from './backup';
import {cacheAllCoversQuiet,unHtml} from './settings';

/* Lignes d'un CSV. Un guillemet n'ouvre un champ que s'il en est le premier caractère (Goodreads écrit ="978…"). */
export function parseCsv(text){
  text=text.replace(/^\uFEFF/,'');
  const head=text.slice(0,text.search(/[\r\n]|$/)),sep=head.split(';').length>head.split(',').length?';':',';
  const rows=[];let row=[],field='',quoted=false,start=true;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){
      if(c!=='"')field+=c;
      else if(text[i+1]==='"'){field+='"';i++;}
      else quoted=false;
    }else if(c==='"'&&start){quoted=true;start=false;}
    else if(c===sep||c==='\n'||c==='\r'){
      row.push(field);field='';start=true;
      if(c!==sep){rows.push(row);row=[];}
    }else{field+=c;start=false;}
  }
  if(field||row.length)rows.push([...row,field]);
  return rows.filter(r=>r.some(v=>v.trim()));
}

const DAY=/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/g;
const days=s=>[...String(s||'').matchAll(DAY)].map(([,y,m,d])=>y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0'));
const words=s=>String(s||'').split(',').map(x=>norm(x)).filter(Boolean);
const isbnOf=s=>{const x=String(s||'').replace(/[^0-9a-z]/gi,'').toUpperCase();return /^(\d{13}|\d{9}[\dX])$/.test(x)?x:'';};
const formatOf=s=>/audi|\bcd\b|mp3/i.test(s)?'audio':(/kindle|e-?book|nook|digital|epub/i.test(s)?'numerique':'papier');
const plain=s=>unHtml(String(s||'').replace(/<br\s*\/?>|<\/p>/gi,'\n').replace(/<[^>]+>/g,'')).trim();
/* « Titre (Saga, #2) » ; un coffret « #1-3 » garde sa saga, sans numéro de tome */
function splitSeries(s){
  const title=s.replace(/\s+/g,' ').trim(),m=title.match(/^(.+?)\s*\(([^()]+)\)$/);
  const series=m&&m[2].split(';')[0].match(/^(.+?),?\s+(?:#|tome\s|vol\.?\s)\s*(\d+(?:\.\d+)?)(\s*[-–]\s*\d+)?$/i);
  return series?{titre:m[1],saga:series[1].trim(),tome:series[3]?0:+series[2]}:{titre:title,saga:'',tome:0};
}
const DNF=/^(dnf|did not finish|abandon\w*)$/,WISH=/^(wish ?list|(want )?to buy|envies?|a acheter)$/,OWNED=/^(i )?own(ed)?$|^possedes?$/;

/* Les deux formats ramenés aux mêmes informations : `fins` = dates de fin connues, `count` = nombre de
   lectures terminées, `owned` = true, false, ou null si le fichier ne le dit pas */
function goodreadsRow(g){
  const shelf=norm(g('exclusive shelf')),tags=words(g('bookshelves')),fins=days(g('date read'));
  const dnf=DNF.test(shelf)||tags.some(x=>DNF.test(x)),read=shelf==='read'||(!!fins.length&&!['to read','currently reading'].includes(shelf));
  return {...splitSeries(g('title')),auteur:g('author'),isbn:isbnOf(g('isbn13'))||isbnOf(g('isbn')),format:formatOf(g('binding')),
    id:/^\d+$/.test(g('book id'))?'gr'+g('book id'):'',pages:+g('number of pages')||0,fins,tags,
    statut:dnf?'dnf':(read?'done':(shelf==='currently reading'?'reading':'tbr')),
    /* « Read Count » compte aussi la lecture en cours : fiable seulement pour un livre terminé */
    count:read&&!dnf?+g('read count')||1:fins.length,
    note:+g('my rating')||0,avis:[plain(g('my review')),plain(g('private notes'))].filter(Boolean).join('\n\n'),
    owned:+g('owned copies')>0||tags.some(x=>OWNED.test(x))||null};
}
function storygraphRow(g){
  const status=norm(g('read status')),fins=g('dates read').split(',').map(part=>/[-–]\s*$/.test(part)?'':days(part).pop()).filter(Boolean);
  if(!fins.length)fins.push(...days(g('last date read')));
  return {...splitSeries(g('title')),auteur:g('authors'),isbn:isbnOf(g('isbn/uid')),format:formatOf(g('format')),
    id:'',pages:0,fins,tags:words(g('tags')),
    statut:{read:'done','currently reading':'reading',paused:'reading','did not finish':'dnf'}[status]||'tbr',
    count:Math.max(+g('read count')||0,status==='read'?1:0),
    /* quarts d'étoile arrondis : l'app note en étoiles entières */
    note:+g('star rating')>0?Math.max(1,Math.round(+g('star rating'))):0,avis:plain(g('review')),
    owned:/^(yes|true)$/i.test(g('owned?').trim())||null};
}
function toBook(r,added,i){
  const fins=[...new Set<string>(r.fins)].sort().reverse(),closed=r.statut==='done'||r.statut==='dnf';
  const past=closed?fins.slice(1):fins;
  const missing=Math.min(50,r.count)-past.length-(r.statut==='done'?1:0);
  for(let n=0;n<missing;n++)past.push('');
  const genre=r.tags.map(x=>NV_GENRE[x.replace(/ /g,'-')]).find(Boolean)||'';
  return {
    /* uid() seul ne suffit pas : des centaines de livres sont créés dans la même milliseconde */
    id:r.id||uid()+i,titre:r.titre,auteur:r.auteur.replace(/\s+/g,' ').trim(),saga:r.saga,tome:r.tome,synopsis:'',citations:[],
    lectures:past.map((fin,n)=>({id:uid()+n,fin,note:0})),isbn:r.isbn,couverture:'',spine:'',genre,langue:'',dateParution:'',
    pages:r.pages,fiction:genre!=='Non-fiction',format:r.format,statut:r.statut,possession:'',progression:r.statut==='done'?100:0,
    pageActuelle:r.statut==='done'?r.pages:0,note:Math.min(5,r.note),avis:r.avis,dateFin:closed?fins[0]||'':'',
    dateAjout:added?+new Date(added+'T12:00'):Date.now(),
  };
}
/* Livres du fichier, ou null si ce n'est ni un export Goodreads ni un export StoryGraph. `unsure` : livres à
   lire dont le fichier ne dit pas si on les possède. */
export function readCsv(text){
  const rows=parseCsv(text),cols=(rows[0]||[]).map(c=>c.trim().toLowerCase());
  const source=cols.includes('exclusive shelf')?'Goodreads':(cols.includes('read status')&&cols.includes('authors')?'StoryGraph':null);
  if(!source||!cols.includes('title'))return null;
  const list=rows.slice(1).map(r=>{
    const g=name=>r[cols.indexOf(name)]||'';
    return {...(source==='Goodreads'?goodreadsRow:storygraphRow)(g),added:days(g('date added'))[0]};
  }).filter(r=>r.titre);
  /* possession jamais renseignée dans l'autre app : une absence ne veut alors rien dire */
  const known=list.some(r=>r.owned),unsure=[];
  const books=list.map((r,i)=>{
    const b=toBook(r,r.added,i);
    if(r.tags.some(x=>WISH.test(x)))b.possession='envie';
    else if(!r.owned&&known)b.possession=b.statut==='tbr'?'envie':'non';
    else if(!r.owned&&b.statut==='tbr')unsure.push(b);
    return b;
  });
  return {source,books,unsure};
}

const FORTNIGHT=14*864e5;
const near=(a,b)=>Math.abs(+new Date(a)-+new Date(b))<=FORTNIGHT;
/* Lectures du fichier qui manquent à un livre déjà lu. Deux dates proches sont la même lecture, notée un autre
   jour dans l'autre app. */
function completeReadings(cur,inc){
  const known=readings(cur).map(r=>r.fin).filter(Boolean),total=readings(inc).length;
  readings(inc).map(r=>r.fin).filter(f=>f&&!known.some(k=>near(k,f))).sort().reverse().forEach(fin=>{
    if(cur.statut==='done'&&!cur.dateFin){cur.dateFin=fin;return;}
    const blank=(cur.lectures||[]).find(r=>!r.fin);
    if(blank)blank.fin=fin;
    else if(readings(cur).length<total)cur.lectures=[...(cur.lectures||[]),{id:uid(),fin,note:0}];
  });
  for(let n=readings(cur).length;n<total;n++)cur.lectures=[...(cur.lectures||[]),{id:uid()+n,fin:'',note:0}];
  if(cur.lectures)promoteLatest(cur);
}
function completeBook(cur,inc){
  ['isbn','auteur','genre','pages','avis'].forEach(k=>{if(!cur[k]&&inc[k])cur[k]=inc[k];});
  if(!cur.saga&&inc.saga){cur.saga=inc.saga;cur.tome=cur.tome||inc.tome;}
  if(cur.statut==='tbr'&&!readings(cur).length&&inc.statut!=='tbr')
    ['statut','progression','pageActuelle','dateFin','note','lectures'].forEach(k=>{cur[k]=inc[k];});
  else if(readings(cur).length)completeReadings(cur,inc);
  if(!cur.note&&(cur.statut==='done'||cur.statut==='dnf'))cur.note=inc.note;
}
/* Modifie `library` sur place. `touched` : livres du fichier, tels qu'ils sont maintenant dans la bibliothèque. */
export function completeLibrary(library,books){
  /* par id, ISBN et titre : comparer chaque livre à tous les autres serait lent sur un gros fichier */
  const index=new Map(),keys=b=>[b.id,isbnCore(b),norm(b.titre)].map((v,i)=>v?i+':'+v:'');
  library.forEach(b=>keys(b).filter(Boolean).forEach(k=>{if(index.has(k))index.get(k).push(b);else index.set(k,[b]);}));
  let added=0,updated=0;
  const touched=books.map(b=>{
    const [same,...others]=keys(b).map(k=>index.get(k)||[]);
    const cur=same[0]||findDuplicate(others.flat(),b);
    if(!cur){library.push(b);added++;return b;}
    const before=JSON.stringify(cur);
    completeBook(cur,b);
    if(JSON.stringify(cur)!==before)updated++;
    return cur;
  });
  return {added,updated,touched};
}

/* Pages et couvertures, absentes de ces fichiers (en partie pour Goodreads) : Open Library, 50 livres par requête */
async function fillFromOpenLibrary(ids){
  const missing=db.books.filter(b=>ids.has(b.id)&&b.isbn&&(!b.pages||!b.couverture)).map(b=>({id:b.id,key:'ISBN:'+b.isbn}));
  for(let i=0;i<missing.length;i+=50){
    const part=missing.slice(i,i+50);
    try{
      const r=await fetch('https://openlibrary.org/api/books?format=json&jscmd=data&bibkeys='+part.map(x=>x.key).join(','));
      if(!r.ok)continue;
      const found=await r.json();
      let changed=false;
      part.forEach(({id,key})=>{
        const b=db.books.find(x=>x.id===id),info=found[key];
        if(!b||!info)return;
        if(!b.pages&&info.number_of_pages>0){b.pages=info.number_of_pages;if(b.statut==='done')b.pageActuelle=b.pages;changed=true;}
        if(!b.couverture&&info.cover&&info.cover.medium){b.couverture=info.cover.medium;changed=true;}
      });
      if(changed){save();render();}
    }catch(e){} /* réseau : les livres restent, réimporter le fichier complétera ce qui manque */
  }
  cacheAllCoversQuiet();
}
const pl=(n,word)=>n+' '+word+(n>1?'s':'');
/* Propose l'import d'un fichier lu par readCsv() */
export function offerCsvImport({source,books,unsure}){
  if(!books.length){toast('Ce fichier '+source+' ne contient aucun livre');return;}
  const run=async possession=>{
    unsure.forEach(b=>{b.possession=possession;});
    if(db.books.length)keepCopy('import');
    const {added,updated,touched}=completeLibrary(db.books,books);
    save();closeModals();render();
    toast('Import '+source+' réussi ✅ '+pl(added,'ajouté')+', '+pl(updated,'complété')+' ('+db.books.length+' au total)');
    await fillFromOpenLibrary(new Set(touched.map(b=>b.id)));
  };
  const n=s=>books.filter(b=>b.statut===s).length,read=n('done');
  const title=source+' : '+pl(books.length,'livre')+', dont '+pl(read,'terminé')+' et '+n('tbr')+' à lire.'+
    (db.books.length?' Les livres que tu as déjà ici sont seulement complétés, rien n\'est remplacé.':'');
  openDlg(title+(unsure.length?' As-tu déjà les livres à lire ('+unsure.length+') ?':''),null,[
    ...(unsure.length
      ?[{label:'Oui, les mettre dans ma PAL',fn:()=>run('')},{label:'Non, les mettre dans ma wishlist',fn:()=>run('envie')}]
      :[{label:'Importer',fn:()=>run('')}]),
    {label:'Annuler',ghost:true}
  ]);
}
