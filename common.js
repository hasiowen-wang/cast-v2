import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {getAuth,GoogleAuthProvider,signInWithPopup,signInAnonymously,signOut,onAuthStateChanged,setPersistence,browserSessionPersistence,connectAuthEmulator} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {getDatabase,ref,onValue,onChildAdded,set,get,update,connectDatabaseEmulator} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js';
import {createCastApi} from './cast-api.js';
import {firebaseConfig,appOptions} from './firebase-config.js';
export {$, appOptions, onValue, onChildAdded, ref, set, onAuthStateChanged};
function $(id){return document.getElementById(id)}
export function status(id,message,kind=''){const el=$(id);if(el){el.textContent=message;el.className='status'+(kind?' '+kind:'');}}
export function show(id,visible){const e=$(id);if(e)e.hidden=!visible;}
export function friendly(e){
  const code=e?.code||'';
  const msg={
    'auth/unauthorized-domain':'目前網址未在 Authentication → Settings → Authorized domains 中授權。',
    'auth/operation-not-allowed':'Firebase 尚未啟用所需登入方式。',
    'auth/popup-blocked':'請允許瀏覽器彈出 Google 登入視窗。',
    'auth/popup-closed-by-user':'登入視窗已關閉。',
    'PERMISSION_DENIED':'資料庫權限不足，請確認 Firebase V2 規則、角色及房間狀態。',
    'permission-denied':'資料庫權限不足，請確認 Firebase V2 規則、角色及房間狀態。',
  };
  return msg[code]||e?.message||String(e);
}
export async function init(kind='staff'){
  if(location.protocol==='file:')throw Error('請部署至 Firebase Hosting／GitHub Pages 的 HTTPS 網址，不要直接開啟 file://。');
  let config={...firebaseConfig};
  if(appOptions.useEmulators){
    if(!['localhost','127.0.0.1'].includes(location.hostname))throw Error('Emulator 模式只允許本機測試。');
    config={apiKey:'demo-key',authDomain:'demo-nanxing-cast.firebaseapp.com',projectId:'demo-nanxing-cast',appId:'1:123:web:demo',databaseURL:'https://demo-nanxing-cast-default-rtdb.firebaseio.com'};
  }else if(!config.projectId){
    try{
      if(!/\.(web\.app|firebaseapp\.com)$/.test(location.hostname))throw Error('請先填寫 js/firebase-config.js。');
      const rs=await fetch('/__/firebase/init.json',{cache:'no-store'});
      if(!rs.ok)throw Error('無法讀取 Hosting 設定。');
      config=await rs.json();
    }catch(e){throw Error('尚未設定 Firebase：請在 js/firebase-config.js 填入新專案的完整 Web App 設定。')}
  }
  if(!config.apiKey||!config.projectId||!config.authDomain||!config.databaseURL||!config.appId)throw Error('Firebase 設定不完整，請補上 databaseURL、apiKey、authDomain、projectId、appId。');
  const app=initializeApp(config,'nanxing-'+kind);
  const auth=getAuth(app),db=getDatabase(app);
  if(appOptions.useEmulators){connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});connectDatabaseEmulator(db,'127.0.0.1',9000);}
  if(appOptions.appCheckSiteKey&&!appOptions.useEmulators){
    const {initializeAppCheck,ReCaptchaEnterpriseProvider}=await import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app-check.js');
    initializeAppCheck(app,{provider:new ReCaptchaEnterpriseProvider(appOptions.appCheckSiteKey),isTokenAutoRefreshEnabled:true});
  }
  await setPersistence(auth,browserSessionPersistence);
  let clockOffset=0;onValue(ref(db,'.info/serverTimeOffset'),s=>{clockOffset=Number(s.val())||0;});
  const api=createCastApi({db,auth,ref,get,set,update,now:()=>Math.round(Date.now()+clockOffset)});
  return {app,auth,db,project:config.projectId,
    api,now:()=>Math.round(Date.now()+clockOffset),
    login:async()=>{const p=new GoogleAuthProvider();p.setCustomParameters({prompt:'select_account'});return signInWithPopup(auth,p)},
    anon:async()=>{await auth.authStateReady();if(auth.currentUser?.isAnonymous)return auth.currentUser;if(auth.currentUser)await signOut(auth);return (await signInAnonymously(auth)).user;},
    logout:()=>signOut(auth)};
}
export async function safeCopy(value){
  try{await navigator.clipboard.writeText(value);return true;}catch{return false;}
}
export function time(t){return Number.isFinite(t)&&t>0?new Date(t).toLocaleString('zh-TW',{hour12:false}):'—'}
export function countdown(t){const s=Math.max(0,Math.ceil((t-Date.now())/1000));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')}
export function cell(row,text){const td=document.createElement('td');td.textContent=text??'—';row.append(td);return td;}
export function empty(el,message){el.replaceChildren();const p=document.createElement('p');p.className='empty';p.textContent=message;el.append(p);}
export function button(text,callback,kind='secondary'){const b=document.createElement('button');b.type='button';b.className=kind;b.textContent=text;b.onclick=callback;return b;}
export function setBusy(button,trueOrFalse){button.disabled=trueOrFalse;button.setAttribute('aria-busy',String(trueOrFalse));}
