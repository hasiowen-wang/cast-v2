import {$,init,status,show,ref,onValue,onAuthStateChanged,friendly,safeCopy,countdown,time,empty,button,setBusy} from './common.js';
import {paths} from './cast-api.js';
import {CastPeer} from './webrtc.js';
let ctx,user,roomId=null,meta=null,requests={},peer=null,peerSession=null,unsubs=[],classOff=null,classes={},rotation=0,renderedCode='',busy=false,generation=0,ending=false,recovering=false;
const stateLabel={waiting:'等待投放',live:'投放核准',closed:'房間已關閉'};
const storageKey=()=>ctx&&user?'cast-room:'+ctx.project+':'+user.uid:'';
function closePeer(){
  const hadPeer=!!peer||!!peerSession;
  if(peer){peer.close();peer=null;}peerSession=null;
  $('remoteVideo').srcObject=null;show('remoteVideo',false);show('placeholder',true);show('playBtn',false);$('placeholder').textContent='等待學生申請投影';
  resetIncomingFrame();if(hadPeer&&presentationActive())leavePresentation();
}
function detachRoom(){
  unsubs.splice(0).forEach(fn=>fn());closePeer();if(presentationActive())leavePresentation();roomId=null;meta=null;requests={};renderedCode='';ending=false;recovering=false;$('stopBtn').disabled=true;show('roomView',false);show('createCard',!!user);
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
    onStream:stream=>{if(peerSession!==sid)return;const v=$('remoteVideo');v.srcObject=stream;show('remoteVideo',true);show('placeholder',false);scheduleVideoLayout();v.play().catch(()=>show('playBtn',true));},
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
// V2.2 presentation layout: measure actual incoming frame dimensions on every resize.
let displayMode='contain', lastOrientation='', layoutFrame=0, controlTimer=0, fallbackFull=false, exitingFull=false;
function computeVideoLayout(sourceW,sourceH,boxW,boxH,degrees,mode='contain'){
  if(![sourceW,sourceH,boxW,boxH].every(x=>Number.isFinite(x)&&x>0))return null;
  const sideways=((degrees%180)+180)%180===90;
  const rotatedW=sideways?sourceH:sourceW,rotatedH=sideways?sourceW:sourceH;
  const scale=(mode==='cover'?Math.max:Math.min)(boxW/rotatedW,boxH/rotatedH);
  return {width:sourceW*scale,height:sourceH*scale};
}
function videoOrientation(w,h){return w===h?'square':w>h?'landscape':'portrait';}
function scheduleVideoLayout(){
  cancelAnimationFrame(layoutFrame);layoutFrame=requestAnimationFrame(layoutVideo);
}
function layoutVideo(){
  const d=$('display'),v=$('remoteVideo'),w=v.videoWidth,h=v.videoHeight;
  if(w>0&&h>0){
    const current=videoOrientation(w,h);
    // The browser may already deliver the new orientation. Remove a previous manual correction
    // when the actual source changes between landscape and portrait, to avoid double rotation.
    if(lastOrientation&&current!==lastOrientation&&current!=='square'&&lastOrientation!=='square')rotation=0;
    lastOrientation=current;
  }
  const layout=computeVideoLayout(w,h,d.clientWidth,d.clientHeight,rotation,displayMode);
  if(layout){
    v.style.width=layout.width+'px';v.style.height=layout.height+'px';
    v.style.transform='translate(-50%, -50%) rotate('+rotation+'deg)';
    const sideways=rotation%180===90,shownW=sideways?h:w,shownH=sideways?w:h;
    $('nxFrameInfo').textContent=(shownW>=shownH?'橫向':'直向')+' '+w+' × '+h+'｜'+(displayMode==='cover'?'滿版顯示（可能裁切）':'完整顯示（不裁切）')+(rotation?'｜旋轉 '+rotation+'°':'');
  }else{
    v.style.removeProperty('width');v.style.removeProperty('height');
    v.style.transform='translate(-50%, -50%)';
    $('nxFrameInfo').textContent='等待影像尺寸；收到畫面後將自動調整比例。';
  }
}
function currentFullscreen(){return document.fullscreenElement||document.webkitFullscreenElement||null;}
function presentationActive(){return currentFullscreen()===$('display')||fallbackFull;}
function updateFullscreenState(){
  const active=presentationActive(),d=$('display');
  d.classList.toggle('nx-presenting',active);d.classList.toggle('nx-fallback',fallbackFull);
  document.body.classList.toggle('nx-page-fullscreen',fallbackFull);
  $('fullscreenBtn').textContent=active?'退出全螢幕':'全螢幕';
  $('nxFullControls').hidden=!active;
  if(active)revealPresentationControls();else{clearTimeout(controlTimer);d.classList.remove('nx-controls-visible');}
  scheduleVideoLayout();
  // A second pass covers fullscreen animation and browser viewport updates.
  setTimeout(scheduleVideoLayout,150);
}
function revealPresentationControls(){
  if(!presentationActive())return;
  $('display').classList.add('nx-controls-visible');clearTimeout(controlTimer);
  controlTimer=setTimeout(()=>$('display').classList.remove('nx-controls-visible'),3000);
}
async function leavePresentation(){
  if(exitingFull)return;
  if(fallbackFull){fallbackFull=false;updateFullscreenState();}
  if(currentFullscreen()===$('display')){
    exitingFull=true;
    try{
      const exit=document.exitFullscreen||document.webkitExitFullscreen;
      if(exit)await exit.call(document);
    }catch(e){status('pageStatus','無法自動退出全螢幕，請按 Esc。','warn');}
    finally{exitingFull=false;updateFullscreenState();}
  }
}
async function fullPresentation(){
  if(presentationActive()){await leavePresentation();return;}
  const d=$('display'),request=d.requestFullscreen||d.webkitRequestFullscreen;
  if(request){
    try{
      await request.call(d);
      if(currentFullscreen()===d){updateFullscreenState();return;}
      // Older WebKit reports fullscreen asynchronously.
      await new Promise(r=>setTimeout(r,350));
      if(currentFullscreen()===d){updateFullscreenState();return;}
    }catch{}
  }
  // If the browser disallows the native Fullscreen API, expand to the page viewport.
  fallbackFull=true;updateFullscreenState();
  status('pageStatus','瀏覽器未提供原生全螢幕，已改用頁面滿版模式；按 Esc 或畫面內「退出」返回。','warn');
}
function toggleDisplayMode(){
  displayMode=displayMode==='contain'?'cover':'contain';
  const label=displayMode==='contain'?'滿版顯示':'完整顯示';
  $('nxFitBtn').textContent=label;$('nxFitFullBtn').textContent=label;
  scheduleVideoLayout();revealPresentationControls();
}
function rotateVideo(){
  rotation=(rotation+90)%360;scheduleVideoLayout();revealPresentationControls();
}
function resetVideoRotation(){
  rotation=0;scheduleVideoLayout();revealPresentationControls();
}
function resetIncomingFrame(){
  rotation=0;lastOrientation='';scheduleVideoLayout();
}
function installPresentation(){
  const d=$('display'),v=$('remoteVideo'),actions=$('fullscreenBtn').parentElement;
  const style=document.createElement('style');style.id='nx-v22-presentation-css';
  style.textContent=`
  #display{background:#000;}
  #display #remoteVideo{position:absolute;inset:auto;left:50%;top:50%;width:100%;height:100%;max-width:none;max-height:none;object-fit:contain;background:#000;transform:translate(-50%,-50%);transform-origin:50% 50%;transition:none;}
  #display.nx-presenting{display:block!important;width:100vw!important;height:100vh!important;height:100dvh!important;max-width:none!important;max-height:none!important;min-height:0!important;aspect-ratio:auto!important;border-radius:0!important;margin:0!important;background:#000;}
  #display.nx-fallback{position:fixed!important;inset:0!important;z-index:2147483646!important;}
  #display:fullscreen{background:#000;width:100%!important;height:100%!important;aspect-ratio:auto!important;border-radius:0!important;min-height:0!important;}
  body.nx-page-fullscreen{overflow:hidden!important;}
  .nx-full-controls{position:absolute;bottom:max(18px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);z-index:10;display:flex;justify-content:center;align-items:center;flex-wrap:wrap;gap:8px;max-width:calc(100% - 24px);width:max-content;padding:9px;background:#122432ed;border:1px solid #ffffff55;border-radius:12px;opacity:0;pointer-events:none;transition:opacity .16s;}
  #display.nx-controls-visible .nx-full-controls,.nx-full-controls:focus-within{opacity:1;pointer-events:auto;}
  .nx-full-controls button{font-size:14px;padding:8px 12px;min-height:42px;}
  #nxFrameInfo{font-size:13px;color:#a9c9cb;margin:8px 0 6px;}
  @media(prefers-reduced-motion:reduce){.nx-full-controls{transition:none;}}
  @media(max-width:500px){.nx-full-controls button{font-size:12px;min-height:38px;padding:6px 9px;}}
  `;
  document.head.append(style);
  function control(id,text,handler,kind='secondary'){
    const b=button(text,e=>{handler();if(e?.detail>0)b.blur();},kind);
    b.id=id;return b;
  }
  const fit=control('nxFitBtn','滿版顯示',toggleDisplayMode);
  const reset=control('nxResetBtn','回正',resetVideoRotation);
  actions.insertBefore(fit,$('rotateBtn'));actions.insertBefore(reset,$('playBtn'));
  const info=document.createElement('p');info.id='nxFrameInfo';info.className='hint';info.textContent='等待影像尺寸；收到畫面後將自動調整比例。';actions.after(info);
  const fullControls=document.createElement('div');fullControls.id='nxFullControls';fullControls.className='nx-full-controls';fullControls.hidden=true;
  fullControls.setAttribute('aria-label','全螢幕投影控制');
  fullControls.append(control('nxFitFullBtn','滿版顯示',toggleDisplayMode),control('nxRotateFullBtn','旋轉',rotateVideo),control('nxResetFullBtn','回正',resetVideoRotation),control('nxExitFullBtn','退出全螢幕',()=>{leavePresentation();},'primary'));
  d.append(fullControls);
  $('fullscreenBtn').onclick=fullPresentation;
  $('rotateBtn').onclick=rotateVideo;
  for(const event of ['loadedmetadata','resize','loadeddata','playing'])v.addEventListener(event,scheduleVideoLayout);
  if(typeof ResizeObserver==='function')new ResizeObserver(scheduleVideoLayout).observe(d);
  window.addEventListener('resize',scheduleVideoLayout);
  window.visualViewport?.addEventListener('resize',scheduleVideoLayout);
  window.addEventListener('orientationchange',scheduleVideoLayout);
  document.addEventListener('fullscreenchange',updateFullscreenState);
  document.addEventListener('webkitfullscreenchange',updateFullscreenState);
  d.addEventListener('pointermove',revealPresentationControls);
  d.addEventListener('pointerdown',revealPresentationControls);
  document.addEventListener('keydown',e=>{
    if(!presentationActive())return;
    if(e.key==='Escape'&&fallbackFull){e.preventDefault();leavePresentation();}
    else revealPresentationControls();
  });
}
// End presentation layout enhancement.

installPresentation();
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
