import {$,init,status,show,ref,onValue,onAuthStateChanged,friendly,safeCopy,countdown,time,empty,button,setBusy} from './common.js';
import {paths} from './cast-api.js';
import {CastPeer} from './webrtc.js';
let ctx,user,roomId=null,meta=null,requests={},peer=null,peerSession=null,unsubs=[],classOff=null,classes={},rotation=0,renderedCode='',busy=false,generation=0,ending=false,recovering=false;
const stateLabel={waiting:'等待投放',live:'投放核准',closed:'房間已關閉'};
const storageKey=()=>ctx&&user?'cast-room:'+ctx.project+':'+user.uid:'';
function closePeer(){
  if(peer){peer.close();peer=null;}peerSession=null;
  $('remoteVideo').srcObject=null;show('remoteVideo',false);show('placeholder',true);show('playBtn',false);$('placeholder').textContent='等待學生申請投影';
}
function detachRoom(){
  unsubs.splice(0).forEach(fn=>fn());closePeer();roomId=null;meta=null;requests={};renderedCode='';ending=false;recovering=false;$('stopBtn').disabled=true;show('roomView',false);show('createCard',!!user);
}
function renderClasses(){
  const select=$('classSelect'),prior=select.value;select.replaceChildren();
  for(const [k,c] of Object.entries(classes||{}).filter(([,c])=>c?.enabled===true)){
    const o=document.createElement('option');o.value=k;o.textContent=c.name||k;select.append(o);
  }
  if(!select.options.length){const o=document.createElement('option');o.textContent='請先新增啟用班級';o.value='';select.append(o);}
  if(Array.from(select.options).some(o=>o.value===prior))select.value=prior;
  $('createBtn').disabled=!select.value||busy;
}
function renderQR(){
  if(!meta||renderedCode===meta.code)return;renderedCode=meta.code||'';
  const code=meta.code||'';
  $('roomCode').textContent=code?code.slice(0,3)+' '+code.slice(3):'—— ——';
  const url=new URL('student.html',location.href);if(code)url.searchParams.set('code',code);
  $('joinLink').value=url.href;
  const canvas=$('qrCanvas'),c=canvas.getContext('2d');canvas.width=250;canvas.height=250;c.fillStyle='#fff';c.fillRect(0,0,250,250);
  if(!code)return;
  try{
    const qr=window.qrcode(0,'M');qr.addData(url.href);qr.make();
    const n=qr.getModuleCount(),scale=Math.floor(250/(n+8)),side=scale*(n+8);canvas.width=side;canvas.height=side;
    const g=canvas.getContext('2d');g.fillStyle='white';g.fillRect(0,0,side,side);g.fillStyle='#102632';
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))g.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
  }catch{status('pageStatus','QR Code 無法產生，請直接使用六位數代碼配對。','warn');}
}
function renderQueue(){
  if(!meta)return;const q=$('queue');q.replaceChildren();
  const pending=Object.entries(requests||{}).filter(([,v])=>v.status==='pending').sort(([,a],[,b])=>a.requestedAt-b.requestedAt);
  $('queueCount').textContent=pending.length+' 人等候';
  if(meta.activeUid){
    const v=requests?.[meta.activeUid];const row=document.createElement('div');row.className='request';
    const label=document.createElement('div');label.className='seat';label.textContent=(v?.seat||'—')+' 號';
    const pill=document.createElement('span');pill.className='pill';pill.textContent='已核准／投影中';
    row.append(label,pill);q.append(row);
  }
  for(const [uid,v] of pending){
    const row=document.createElement('div');row.className='request';
    const label=document.createElement('div');label.className='seat';label.textContent=String(v.seat)+' 號';
    const detail=document.createElement('span');detail.className='hint';detail.textContent=time(v.requestedAt);
    const actions=document.createElement('div');actions.className='actions';
    const approve=button('核准',async()=>{if(!roomId||meta?.activeUid)return;approve.disabled=true;try{await ctx.api('approve',{roomId,studentUid:uid});}catch(e){status('pageStatus',friendly(e),'error');}finally{approve.disabled=false;}},'primary');
    approve.disabled=!!meta.activeUid;
    const reject=button('拒絕',async()=>{reject.disabled=true;try{await ctx.api('reject',{roomId,studentUid:uid});}catch(e){status('pageStatus',friendly(e),'error');}finally{reject.disabled=false;}},'secondary');
    actions.append(approve,reject);row.append(label,detail,actions);q.append(row);
  }
  if(!pending.length&&!meta.activeUid)empty(q,'尚未收到學生投影申請');
}
async function stopProjection(reason){
  const rid=roomId,sid=meta?.sessionId;if(!rid||!sid||ending)return;ending=true;closePeer();$('stopBtn').disabled=true;
  try{await ctx.api('endSession',{roomId:rid,sessionId:sid});status('pageStatus',reason||'本次投影已結束。','ok');}catch(e){status('pageStatus','本機已停止接收。'+friendly(e),'error');}
  finally{ending=false;}
}
async function startReceiver(sid){
  if(peerSession===sid||ending||!roomId)return;
  closePeer();peerSession=sid;$('placeholder').textContent='教師已核准，等待學生允許分享…';$('displayStatus').textContent='等待學生分享';$('stopBtn').disabled=false;
  if(!window.RTCPeerConnection){status('pageStatus','本瀏覽器不支援 WebRTC，請使用 Chrome 或 Edge。','error');return;}
  const currentRoom=roomId;
  peer=new CastPeer({db:ctx.db,roomId:currentRoom,sessionId:sid,side:'host',
    onStream:stream=>{if(peerSession!==sid)return;const v=$('remoteVideo');v.srcObject=stream;show('remoteVideo',true);show('placeholder',false);v.play().catch(()=>show('playBtn',true));},
    onState:s=>{if(peerSession===sid)$('displayStatus').textContent=({connected:'連線成功',connecting:'正在連線',disconnected:'連線中斷，等待恢復',failed:'連線失敗',new:'等待學生'})[s]||s;},
    onError:e=>{if(peerSession===sid)stopProjection('連線中止：'+friendly(e));}});
  try{await peer.start();}catch(e){if(peerSession===sid)stopProjection('建立接收連線失敗：'+friendly(e));}
}
function renderMeta(value){
  if(!value||value.status==='closed'||value.expiresAt<=(ctx?.now?.()||Date.now())){
    if(roomId){try{sessionStorage.removeItem(storageKey());}catch{}detachRoom();status('pageStatus','房間已關閉或到期。可建立新房間。','warn');}
    return;
  }
  meta=value;show('roomView',true);show('createCard',false);
  $('roomTitle').textContent=meta.className+'｜投影房間';$('roomTimer').textContent='房間剩餘 '+countdown(meta.expiresAt);
  renderQR();renderQueue();$('codeTimer').textContent=meta.codeExpiresAt>(ctx?.now?.()||Date.now())?'代碼剩餘 '+countdown(meta.codeExpiresAt):'代碼已到期，請更新代碼';
  if(meta.sessionId&&meta.activeUid){$('stopBtn').disabled=ending;if(recovering){recovering=false;stopProjection('重新載入後，已結束舊連線。請讓學生重新申請。');}else startReceiver(meta.sessionId);}
  else {recovering=false;closePeer();$('displayStatus').textContent='等待學生';$('stopBtn').disabled=true;}
}
function attachRoom(rid,recover=false){
  detachRoom();roomId=rid;recovering=recover;show('createCard',false);
  try{sessionStorage.setItem(storageKey(),rid);}catch{}
  const error=e=>{if(roomId!==rid)return;status('pageStatus','無法讀取房間：'+friendly(e),'error');detachRoom();try{sessionStorage.removeItem(storageKey());}catch{}};
  let connected=false;unsubs.push(onValue(ref(ctx.db,'.info/connected'),s=>{if(roomId!==rid)return;if(s.val()===true)connected=true;else if(connected){closePeer();status('pageStatus','資料庫連線中斷，已停止本機接收。請恢復連線後關閉舊房間。','warn');}}));
  unsubs.push(onValue(ref(ctx.db,paths.room(rid)),s=>{if(roomId===rid)renderMeta(s.val())},error));
  unsubs.push(onValue(ref(ctx.db,paths.requests(rid)),s=>{if(roomId===rid){requests=s.val()||{};renderQueue();const a=meta?.activeUid;if(a&&['cancelled','finished'].includes(requests[a]?.status))stopProjection('學生已取消或停止分享。');}},error));
}
$('createBtn').onclick=async()=>{
  if(!$('classSelect').value||busy)return;busy=true;renderClasses();status('pageStatus','正在建立房間…');
  try{const r=await ctx.api('createRoom',{classId:$('classSelect').value});attachRoom(r.roomId);status('pageStatus','房間建立成功，請讓學生掃描或輸入代碼。','ok');}
  catch(e){status('pageStatus',friendly(e),'error');}finally{busy=false;renderClasses();}
};
$('newCode').onclick=async()=>{if(!roomId)return;setBusy($('newCode'),true);try{await ctx.api('rotateCode',{roomId});status('pageStatus','代碼已更新，舊代碼失效。','ok');}catch(e){status('pageStatus',friendly(e),'error');}finally{setBusy($('newCode'),false);}};
$('copyLink').onclick=async()=>status('pageStatus',await safeCopy($('joinLink').value)?'已複製學生網址。':'請直接選取下方網址欄手動複製。','ok');
$('stopBtn').onclick=()=>stopProjection();
$('closeBtn').onclick=async()=>{
  if(!roomId||!confirm('確定關閉此投影房間？所有等候與投影會結束。'))return;
  const rid=roomId;setBusy($('closeBtn'),true);closePeer();try{await ctx.api('closeRoom',{roomId:rid});if(roomId===rid)detachRoom();status('pageStatus','房間已關閉。','ok');}catch(e){status('pageStatus',friendly(e),'error');}finally{setBusy($('closeBtn'),false);}
};
$('fullscreenBtn').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if($('display').requestFullscreen)await $('display').requestFullscreen();else status('pageStatus','本瀏覽器不支援網頁全螢幕。','warn');}catch(e){status('pageStatus',friendly(e),'warn');}};
$('rotateBtn').onclick=()=>{rotation=(rotation+90)%360;const d=$('display'),v=$('remoteVideo');v.style.setProperty('--rotation',rotation+'deg');const rect=d.getBoundingClientRect();if(rotation%180===90&&rect.width&&rect.height){const scale=Math.min(rect.height/rect.width,rect.width/rect.height);v.style.transform='rotate('+rotation+'deg) scale('+scale+')';}else v.style.transform='rotate('+rotation+'deg)';};
$('playBtn').onclick=()=>{$('remoteVideo').play().then(()=>show('playBtn',false)).catch(e=>status('pageStatus',friendly(e),'warn'));};
setInterval(()=>{
  if(!meta)return;
  if(meta.expiresAt<=(ctx?.now?.()||Date.now())){renderMeta(meta);return;}
  $('roomTimer').textContent='房間剩餘 '+countdown(meta.expiresAt);
  $('codeTimer').textContent=meta.codeExpiresAt>(ctx?.now?.()||Date.now())?'代碼剩餘 '+countdown(meta.codeExpiresAt):'代碼已到期，請更新代碼';
},1000);
$('copyUid').onclick=async()=>{if(user)status('pageStatus',await safeCopy(user.uid)?'已複製教師 UID，可交給資訊組長。':'請手動選取登入資訊中的 UID。','ok');};
async function main(){
  try{
    ctx=await init('staff');$('loginBtn').disabled=false;status('pageStatus','請使用教師 Google 帳號登入。');
    $('loginBtn').onclick=async()=>{setBusy($('loginBtn'),true);try{await ctx.login();}catch(e){status('pageStatus',friendly(e),'error');}finally{$('loginBtn').disabled=false;}};
    $('logoutBtn').onclick=async()=>{if(roomId&&!confirm('登出前關閉目前房間？'))return;try{if(roomId){closePeer();await ctx.api('closeRoom',{roomId});}try{sessionStorage.removeItem(storageKey());}catch{}await ctx.logout();}catch(e){status('pageStatus',friendly(e),'error');}};
    onAuthStateChanged(ctx.auth,async u=>{
      const gen=++generation;classOff?.();classOff=null;detachRoom();user=u;show('createCard',false);show('identity',!!u);show('loginBtn',!u);
      if(!u){status('pageStatus','請使用教師 Google 帳號登入。');return;}
      $('userText').textContent=(u.displayName||u.email||'已登入')+' ｜ UID：'+u.uid;
      try{
        const role=await ctx.api('me');if(gen!==generation)return;
        if(!role.teacher){status('pageStatus','已登入，但不在啟用的 teachers 白名單中。請將下方 UID 複製交給資訊組長。','warn');return;}
        status('pageStatus','教師登入成功。','ok');show('createCard',true);
        classOff=onValue(ref(ctx.db,'classes'),s=>{classes=s.val()||{};renderClasses();},e=>{classes={};renderClasses();status('pageStatus',friendly(e),'error');});
        let saved;try{saved=sessionStorage.getItem(storageKey());}catch{}if(saved)attachRoom(saved,true);
      }catch(e){if(gen===generation)status('pageStatus',friendly(e),'error');}
    });
  }catch(e){status('pageStatus','無法初始化：'+friendly(e),'error');}
}
window.addEventListener('pagehide',()=>closePeer());
main();
