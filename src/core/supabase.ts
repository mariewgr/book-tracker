/* Session Supabase, synchronisation cloud temps réel, auth. */
import {keepDaily} from './history';
import {t} from './i18n';
import {copySharedImages} from './images';
import {bootTab,tab} from './navigation';
import {db,dbOwner,normalizeDb,resetDb,saveLocal,setDb,setSyncBase,snapshot,syncBase} from './state';
import {mergeLibraries,sameLibrary} from './sync-merge';
import {closeModals,inputEl,toast} from './utils';
import {loadLocalData,render} from '../main';
import {renderAuthMode,showResetScreen} from '../pages/auth';
import {renderFeed} from '../pages/feed';
import {renderFriends,syncPublicProfile} from '../pages/friends';
import {filter} from '../pages/library';
import {saveProfile} from '../pages/settings';

export const SBKEY='mabibli_sb';
/* Valeurs par défaut du projet Supabase (clé publique — protégée par RLS) */
export let sbCfg={url:'https://nfyxidwrpzeiasxdwnhn.supabase.co',key:'sb_publishable_z5wPhdz64pl4KGXHTj0T7w_rd7TwSf5'};
try{sbCfg={...sbCfg,...JSON.parse(localStorage.getItem(SBKEY)||'{}')};}catch(e){}
if(!sbCfg.url)sbCfg.url='https://nfyxidwrpzeiasxdwnhn.supabase.co';
if(!sbCfg.key)sbCfg.key='sb_publishable_z5wPhdz64pl4KGXHTj0T7w_rd7TwSf5';
/* Compte dont la session est enregistrée sur cet appareil (lu sans réseau) */
export function storedUid(){
  try{
    const ref=new URL(sbCfg.url).hostname.split('.')[0];
    return JSON.parse(localStorage.getItem('sb-'+ref+'-auth-token')).user.id||null;
  }catch(e){return null;}
}
/* À qui appartient l'ancienne copie locale unique : décidé une seule fois, au premier lancement */
export const legacyOwner=(()=>{
  try{
    let o=localStorage.getItem('mabibli_legacy_owner');
    if(!o){o=storedUid()||'none';localStorage.setItem('mabibli_legacy_owner',o);}
    return o;
  }catch(e){return null;}
})();
/* Copie locale du compte en cours de chargement */
let loadedFor=null,localLoad=null,startingFor=null;
function loadFor(uid){
  if(loadedFor!==uid){
    loadedFor=uid;lastProfileSync=0;
    clearTimeout(syncTimer);
    localLoad=loadLocalData(uid);
  }
  return localLoad;
}
export let sb=null,sbUser=null,sbChannel=null,sbSocialChannel=null;
export function setSyncStatus(t){const e=document.getElementById('syncStatus');if(e)e.textContent=t;}
export function loadScript(src){return new Promise((res,rej)=>{const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=rej;document.head.appendChild(s);});}
/* Empêche un appel réseau bloqué (hors ligne) de figer l'app indéfiniment */
export function withTimeout(promise,ms){
  return Promise.race([
    promise,
    new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')),ms))
  ]);
}
export async function sbClient(){
  if(sb)return sb;
  if(!sbCfg.url||!sbCfg.key)return null;
  if(!window.supabase)await withTimeout(loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js'),8000);
  sb=window.supabase.createClient(sbCfg.url,sbCfg.key);
  return sb;
}
/* Exécute une action sur le cloud. Si elle échoue, ou si `run` demande les lignes touchées (.select)
   et qu'il n'y en a aucune, affiche `failMsg` et renvoie false. supabase-js renvoie ses erreurs au
   lieu de les lever : sans ce contrôle, un échec passerait inaperçu. */
export async function cloudAction(run,failMsg){
  try{
    const c=await sbClient();
    if(c&&sbUser){
      const {data,error}=await run(c);
      if(!error&&!(data&&!data.length))return true;
    }
  }catch(e){}
  toast(failMsg);
  return false;
}
/* ---------- Hors ligne : bascule automatique sur les données locales ---------- */
export function setOfflineBadge(on){
  const b=document.getElementById('offlineBadge');if(b)b.classList.toggle('hidden',!on);
}
/* Affiche la bibliothèque enregistrée sur l'appareil pour le compte qui y est connecté.
   Renvoie false s'il n'y en a pas. */
async function showLocalLibrary(){
  const uid=storedUid();
  if(uid)await loadFor(uid);
  if(!db.books.length)return false;
  document.getElementById('authScreen').classList.add('hidden');
  document.getElementById('appRoot').classList.remove('hidden');
  bootTab();
  return true;
}
export async function offlineFallback(){
  setOfflineBadge(true);
  if(!await showLocalLibrary())
    document.getElementById('authSub').textContent="Impossible de joindre le serveur (hors ligne ?). Reconnecte-toi au réseau pour te connecter la première fois sur cet appareil.";
}
window.addEventListener('offline',()=>{
  setOfflineBadge(true);
  if(sbUser)toast('Hors ligne — tes modifications seront synchronisées au retour du réseau');
});
window.addEventListener('online',async()=>{
  toast('🔌 Connexion rétablie…');
  if(sbUser){
    setOfflineBadge(false);
    doPush(true);
  }else{
    /* on était en mode hors ligne dès le départ : retente la connexion complète */
    initAuth();
  }
});
/* ---------- Écran de connexion (page dédiée, plein écran) ---------- */
export async function handleSession(session){
  if(session&&session.user){
    sbUser=session.user;
    setOfflineBadge(false);
    document.getElementById('authScreen').classList.add('hidden');
    document.getElementById('appRoot').classList.remove('hidden');
    document.getElementById('authError').textContent='';
    const uid=sbUser.id;
    await loadFor(uid);
    if(!sbUser||sbUser.id!==uid)return;
    bootTab();
    startCloud();
  }else{
    sbUser=null;
    /* déconnexion : plus rien du compte précédent en mémoire, aucune synchro en attente */
    clearTimeout(syncTimer);
    loadedFor=null;
    resetDb(null);
    document.getElementById('appRoot').classList.add('hidden');
    document.getElementById('authScreen').classList.remove('hidden');
  }
}
export async function initAuth(){
  renderAuthMode();
  if(!navigator.onLine){await offlineFallback();return;}
  /* Si l'URL contient un lien de récupération, on ignore les évènements de session "normaux"
     (ex : INITIAL_SESSION avec une session déjà ouverte sur cet appareil) le temps que
     PASSWORD_RECOVERY arrive — sinon un compte déjà connecté ouvrait directement l'app au lieu
     de proposer le nouveau mot de passe. Filet de sécurité : si ça ne arrive jamais (lien expiré/
     déjà utilisé), on abandonne après quelques secondes pour ne pas bloquer la connexion normale. */
  let recoveryPending=/type=recovery/.test(location.hash)||/type=recovery/.test(location.search);
  /* Sans attendre le serveur : sur un réseau en panne, la vérification de la session peut durer
     plusieurs secondes. handleSession() reprend la main dès qu'elle aboutit. */
  if(!recoveryPending)await showLocalLibrary();
  let c;
  try{
    c=await withTimeout(sbClient(),8000);
  }catch(e){await offlineFallback();return;}
  if(!c){
    document.getElementById('authSub').textContent="Configuration Supabase manquante — vérifie sbCfg dans le code (index.html).";
    inputEl('authSubmitBtn').disabled=true;
    return;
  }
  /* Seule source de vérité pour l'état de connexion : onAuthStateChange (dont l'évènement
     INITIAL_SESSION, émis une fois au démarrage). Un second appel manuel à getSession() ici
     entrerait en compétition avec PASSWORD_RECOVERY et pouvait écraser l'écran de nouveau
     mot de passe avant que l'utilisateur ait fini de le remplir. */
  /* Une fois le lien traité (avec succès ou non), on nettoie l'URL : sinon le marqueur
     "type=recovery" reste dans la barre d'adresse et refait déclencher ce blocage à CHAQUE
     rechargement suivant (tirer-pour-rafraîchir compris) — avec un lien à usage unique déjà
     consommé, ce qui pouvait empêcher la vraie session de se réafficher. */
  function clearRecoveryMarker(){
    if(!recoveryPending)return;
    recoveryPending=false;
    try{history.replaceState(null,'',location.pathname);}catch(e){}
  }
  if(recoveryPending)setTimeout(()=>{
    if(!recoveryPending)return;
    clearRecoveryMarker();
    c.auth.getSession().then(({data})=>handleSession(data.session));
  },5000);
  c.auth.onAuthStateChange((event,session)=>{
    if(event==='PASSWORD_RECOVERY'){clearRecoveryMarker();showResetScreen();return;}
    if(recoveryPending)return;
    /* session enregistrée mais pas renouvelée (réseau en panne alors que l'appareil se croit
       connecté) : ce n'est pas une déconnexion, qui aurait effacé la session enregistrée */
    if(!session&&storedUid()){offlineFallback();return;}
    handleSession(session);
  });
  try{
    await withTimeout(c.auth.getSession(),8000);
  }catch(e){
    await offlineFallback();
  }
}
const savedAt=d=>(d&&d.meta&&d.meta.updatedAt)||0;
/* Requête abandonnée au bout d'une minute : une connexion figée ne doit pas bloquer les suivantes */
function limit(){const c=new AbortController();setTimeout(()=>c.abort(),60000);return c.signal;}
/* Intègre une nouvelle version du cloud à `db`, en gardant les modifications locales pas encore envoyées */
function adoptCloud(row,notify){
  const remote=normalizeDb(row.data||{}),next=snapshot(remote);
  let base=syncBase.data;
  /* - version commune inconnue et copie locale plus récente que le cloud : la copie locale fait foi
     - cloud vide alors qu'on a des livres (bug, chargement raté…) : on le répare, on n'efface rien */
  if((syncBase.at===null&&savedAt(remote)<savedAt(base))||(!remote.books.length&&db.books.length))base=next;
  const merged=mergeLibraries(base,db,remote),changed=!sameLibrary(merged,db);
  if(!sameLibrary(merged,next))merged.meta={updatedAt:Date.now()};
  setDb(normalizeDb(merged));
  setSyncBase(row.updated_at,next);
  saveLocal();
  if(!changed)return;
  render();
  if(notify)toast('Données mises à jour depuis le cloud ✅ ('+db.books.length+' livres)');
}
/* Lit le cloud s'il a changé, fusionne, puis envoie ce qui reste à envoyer. L'envoi n'est accepté que
   si le cloud n'a pas bougé depuis cette lecture ; sinon (autre appareil au même moment) on recommence. */
async function syncOnce(notify){
  const c=await sbClient();if(!c||!sbUser)return;
  const uid=sbUser.id,left=()=>!sbUser||sbUser.id!==uid||dbOwner!==uid;
  const read=cols=>c.from('bibli').select(cols).eq('user_id',uid).abortSignal(limit()).maybeSingle();
  for(let i=0;i<5;i++){
    if(left())return;
    const {data:head,error}=await read('updated_at');
    if(error)throw error;
    if(left())return;
    if(head&&head.updated_at!==syncBase.at){
      const {data:row,error:e2}=await read('data,updated_at');
      if(e2)throw e2;
      if(left())return;
      if(!row)continue;
      adoptCloud(row,notify);
    }
    if(head&&sameLibrary(db,syncBase.data))return;
    /* Garde-fou : si l'état local est vide (bug, chargement raté, etc.) alors que le cloud
       contient déjà des livres, on refuse d'écraser — mieux vaut une sync ratée qu'une
       bibliothèque effacée pour de bon. */
    if(head&&!db.books.length&&syncBase.data.books.length)
      throw new Error('Push refusé : la base locale est vide alors que le cloud contient des livres.');
    const data=snapshot(db),values={data,updated_at:new Date().toISOString()};
    const {data:rows,error:e3}=await (head
      ?c.from('bibli').update(values).eq('user_id',uid).eq('updated_at',syncBase.at)
      :c.from('bibli').insert({user_id:uid,...values})).select('updated_at').abortSignal(limit());
    if(e3&&e3.code!=='23505')throw e3; /* 23505 : la ligne vient d'être créée par un autre appareil */
    if(left())return;
    if(!e3&&rows.length){setSyncBase(rows[0].updated_at,data);saveLocal();return;}
  }
  throw new Error('Synchronisation impossible : le cloud change sans arrêt.');
}
/* Une seule synchro à la fois : les suivantes attendent leur tour */
let queue=Promise.resolve();
export function syncCloud(notify=false){
  const run=queue.then(()=>syncOnce(notify));
  queue=run.catch(()=>{});
  return run;
}
export async function startCloud(){
  if(!sbUser||startingFor===sbUser.id)return;
  const uid=startingFor=sbUser.id;
  setSyncStatus('⏳ Récupération…');
  try{
    await syncCloud(true);
    if(!sbUser||sbUser.id!==uid)return;
    keepDaily();
    subscribeRealtime();
    refreshPublicProfile();
    copySharedImages();
    setSyncStatus('✅ Connectée ('+(sbUser.email||'')+') — sync temps réel active');
  }catch(e){setSyncStatus('⚠️ Erreur BDD — la table « bibli » est-elle créée ? (voir guide §3)');}
  finally{if(startingFor===uid)startingFor=null;}
}
function subscribeRealtime(){
  if(sbChannel)sb.removeChannel(sbChannel);
  /* temps réel : une modif sur un autre appareil arrive instantanément */
  sbChannel=sb.channel('bibli-sync').on('postgres_changes',
    {event:'*',schema:'public',table:'bibli',filter:'user_id=eq.'+sbUser.id},
    ()=>{syncCloud(true).catch(()=>{});}
  ).subscribe();
  if(sbSocialChannel)sb.removeChannel(sbSocialChannel);
  /* temps réel : amis, fil d'actualité, posts, commentaires, réactions — arrivent
     en direct sans avoir à retirer pour rafraîchir. Ne redessine que si l'onglet
     concerné est affiché (inutile de recharger un fil qu'on ne regarde pas). */
  sbSocialChannel=sb.channel('bibli-social')
    .on('postgres_changes',{event:'*',schema:'public',table:'bibli_friends'},()=>{if(tab==='friends')renderFriends();})
    .on('postgres_changes',{event:'*',schema:'public',table:'bibli_feed'},()=>{if(tab==='feed')scheduleRenderFeed();})
    .on('postgres_changes',{event:'*',schema:'public',table:'bibli_posts'},()=>{if(tab==='feed')scheduleRenderFeed();})
    .on('postgres_changes',{event:'*',schema:'public',table:'bibli_comments'},()=>{if(tab==='feed')scheduleRenderFeed();})
    .on('postgres_changes',{event:'*',schema:'public',table:'bibli_reactions'},()=>{if(tab==='feed')scheduleRenderFeed();})
    .subscribe();
}
export let renderFeedTimer=null;
export function scheduleRenderFeed(){
  clearTimeout(renderFeedTimer);
  renderFeedTimer=setTimeout(()=>{
    if(tab!=='feed')return;
    /* commentaire en cours de frappe : redessiner fermerait le clavier, on attend la fin de la saisie */
    const el=document.activeElement;
    if(el&&el.id.startsWith('cinput-'))el.addEventListener('blur',scheduleRenderFeed,{once:true});
    else renderFeed();
  },400);
}
export let syncTimer=null;
export function scheduleSync(){
  if(!sbUser)return;
  clearTimeout(syncTimer);
  syncTimer=setTimeout(doPush,1200);
}
export let lastProfileSync=0;
/* Le profil public ne doit pas partir à CHAQUE sync — sur une session d'édition active (plusieurs
   livres modifiés d'affilée), ça ajoutait une requête réseau supplémentaire à chaque coup, perceptible
   comme lenteur. Limité à une fois toutes les 5 min automatiquement ; saveProfile() le force en plus
   immédiatement. */
function refreshPublicProfile(){
  if(!db.profile.friendCode||Date.now()-lastProfileSync<=300000)return;
  lastProfileSync=Date.now();
  syncPublicProfile();
}
export async function doPush(notify=false){
  if(!sbUser)return;
  const uid=sbUser.id;
  try{
    await syncCloud(notify);
    if(!sbUser||sbUser.id!==uid)return;
    if(!sbChannel)subscribeRealtime(); /* la première synchro avait échoué */
    refreshPublicProfile();
    setSyncStatus('✅ Synchronisé à '+new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}));
  }catch(e){setSyncStatus('⚠️ Échec de la sync');}
}
export async function sbLogout(){
  /* dernière modification pas encore envoyée : on la pousse avant de quitter le compte */
  if(sbUser&&!sameLibrary(db,syncBase.data)){clearTimeout(syncTimer);try{await withTimeout(syncCloud(),5000);}catch(e){}}
  try{
    const c=await sbClient();
    if(c){if(sbChannel)c.removeChannel(sbChannel);if(sbSocialChannel)c.removeChannel(sbSocialChannel);await c.auth.signOut();}
  }catch(e){}
  sbChannel=null;sbSocialChannel=null;
  closeModals();
  /* onAuthStateChange déclenche handleSession(null) : réaffiche l'écran de connexion */
}

export function touchProfileSync(){lastProfileSync=Date.now();}
