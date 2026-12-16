import {$,init,status,show,ref,onValue,friendly,countdown,setBusy} from './common.js';
import {paths} from './cast-api.js';
import {CastPeer} from './webrtc.js';
let ctx,roomId=null,studentUid=null,sessionId=null,expiresAt=0,requestOff=null,roomOff=null,connectionOff=null,peer=null,media=null,pendingCapture=false,stopping=false,epoch=0;
const supported=()=>!!navigator.mediaDevices?.getDisplayMedia&&!!window.RTCPeerConnection&&window.isSecureContext;
const codeParam=new URL(location.href).searchParams.get('code');if(/^\d{6}$/.test(codeParam||''))$('code').value=codeParam;
$('code').addEventListener('input',()=>{$('code').value=$('code').value.replace(/\D/g,'').slice(0,6)});
$('seat').addEventListener('input',()=>{$('seat').value=$('seat').value.replace(/\D/g,'').slice(0,2)});
function phase(step){
  for(let i=1;i<=3;i++)$('p'+i).classList.toggle('current',i===step);
  show('joinForm',step===1);show('waiting',step===2);show('approved',step===3&&!media);show('sharing',step===3&&!!media);
}
function stopLocal(){epoch++;pendingCapture=false;if(peer){peer.close();peer=null;}if(media){media.getTracks().forEach(t=>t.stop());media=null;}$('localPreview').srcObject=null;}
function reset(message,kind=''){
  stopLocal();requestOff?.();requestOff=null;roomOff?.();roomOff=null;connectionOff?.();connectionOff=null;roomId=null;sessionId=null;expiresAt=0;stopping=false;phase(1);$('joinBtn').disabled=!ctx;status('studentStatus',message,kind);
}
async function finish(reason='已停止分享。',error=false){
  if(stopping)return;stopping=true;const rid=roomId,sid=sessionId;
  stopLocal();show('sharing',false);show('approved',false);requestOff?.();requestOff=null;roomOff?.();roomOff=null;connectionOff?.();connectionOff=null;
  try{if(rid){if(sid)await ctx.api('endSession',{roomId:rid,sessionId:sid});else await ctx.api('cancel',{roomId:rid});}reset(reason,error?'warn':'ok');}
  catch(e){reset(reason+'\n裝置已停止分享，但伺服器可能尚未更新：'+friendly(e),'warn');}
}
function readRequest(value){
  if(stopping||!roomId)return;
  if(!value){reset('申請不存在或房間已關閉。','warn');return;}
  if(value.status==='pending'){phase(2);status('studentStatus','申請已送出，等待教師核准。');return;}
  if(value.status==='approved'&&value.sessionId){
    if(sessionId&&sessionId!==value.sessionId)stopLocal();sessionId=value.sessionId;phase(3);
    let used=false;try{used=sessionStorage.getItem('cast-used:'+sessionId)==='yes';}catch{}
    if(media)return;
    $('startBtn').disabled=!supported()||pendingCapture||used;
    $('support').textContent=used?'這次連線已啟動過，若已重新整理網頁，請取消後重新申請。':supported()?'此瀏覽器提供螢幕分享 API，仍需要您選擇並允許。':'此裝置或瀏覽器不支援螢幕分享 API。請改用支援螢幕分享的電腦（例如 Windows 的 Chrome／Edge），或聯絡老師。';
    status('studentStatus','老師已核准。請自行按「允許並開始分享螢幕」。','ok');return;
  }
  const msg=({rejected:'教師已拒絕這次申請，可重新申請。',finished:'教師已結束本次投影。',cancelled:'已取消投影。',closed:'投影房間已關閉。'})[value.status]||'本次投影已結束。';
  reset(msg,'warn');
}
$('joinForm').addEventListener('submit',async e=>{
  e.preventDefault();if(!ctx||roomId)return;
  const code=$('code').value,seat=$('seat').value;setBusy($('joinBtn'),true);status('studentStatus','正在配對房間…');
  try{
    const u=await ctx.anon();studentUid=u.uid;const result=await ctx.api('joinRoom',{code,seat});
    roomId=result.roomId;expiresAt=result.expiresAt;$('className').textContent=result.className+'｜等待教師核准';phase(2);
    const rid=roomId;
    readRequest(result.request);
    requestOff=onValue(ref(ctx.db,paths.request(rid,studentUid)),s=>{if(roomId===rid)readRequest(s.val());},err=>{if(roomId===rid)reset('申請連線中斷：'+friendly(err),'warn');});
    roomOff=onValue(ref(ctx.db,paths.room(rid)+'/status'),s=>{if(roomId!==rid||stopping)return;if(!s.val()||s.val()==='closed')reset('教師已關閉房間。','warn');},err=>{if(roomId===rid)reset('房間連線中斷：'+friendly(err),'warn');});
    let wasOnline=false;
    connectionOff=onValue(ref(ctx.db,'.info/connected'),s=>{if(roomId!==rid||stopping)return;if(s.val()===true)wasOnline=true;else if(wasOnline)finish('網路中斷，已停止分享。',true);});
  }catch(e){reset(friendly(e),'error');}
});
$('cancelBtn').onclick=()=>finish('已取消申請。');
$('declineBtn').onclick=()=>finish('已取消本次分享。');
$('stopBtn').onclick=()=>finish('已停止分享。');
$('startBtn').onclick=async()=>{
  if(!roomId||!sessionId||!supported()||pendingCapture||media)return;
  const sid=sessionId,rid=roomId,token=++epoch;pendingCapture=true;$('startBtn').disabled=true;
  status('studentStatus','請依系統提示選擇螢幕並允許分享。','warn');
  // This must be the first awaited call from the user's click, so transient activation is preserved.
  let stream;
  try{stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});}
  catch(e){if(epoch===token){pendingCapture=false;$('startBtn').disabled=false;status('studentStatus','未開始分享：'+(e.name==='NotAllowedError'?'您取消或未允許螢幕分享。':friendly(e)),'warn');}return;}
  if(epoch!==token||roomId!==rid||sessionId!==sid||stopping||(ctx?.now?.()||Date.now())>=expiresAt){stream.getTracks().forEach(t=>t.stop());return;}
  pendingCapture=false;
  const track=stream.getVideoTracks()[0];if(!track){stream.getTracks().forEach(t=>t.stop());status('studentStatus','裝置沒有提供畫面軌道。','error');$('startBtn').disabled=false;return;}
  // Never transmit mic/system audio even if the browser returns an extra track.
  stream.getAudioTracks().forEach(t=>{t.stop();stream.removeTrack(t);});
  media=stream;try{sessionStorage.setItem('cast-used:'+sid,'yes');}catch{}
  track.addEventListener('ended',()=>{if(roomId===rid&&sessionId===sid&&media===stream)finish('系統螢幕分享已停止。');},{once:true});
  $('localPreview').srcObject=stream;$('localPreview').play().catch(()=>{});phase(3);
  status('studentStatus','分享已獲授權，正在連接教師電腦。','ok');
  try{
    peer=new CastPeer({db:ctx.db,roomId:rid,sessionId:sid,side:'student',stream,
      onState:s=>{if(roomId===rid&&sessionId===sid)$('shareState').textContent=({connected:'教室電腦已接收畫面',connecting:'正在建立影像連線…',disconnected:'暫時中斷，等待恢復',failed:'連線失敗',new:'正在建立連線'})[s]||s;},
      onError:e=>{if(roomId===rid&&sessionId===sid)finish('畫面傳輸中止：'+friendly(e),true);}});
    await peer.start();
  }catch(e){if(roomId===rid&&sessionId===sid)finish('無法建立連線：'+friendly(e),true);}
};
setInterval(()=>{if(roomId&&expiresAt&&(ctx?.now?.()||Date.now())>=expiresAt)finish('房間已到期，請向教師索取新代碼。',true);},1000);
// iPad Safari must keep capture alive when switching apps. Stop only on actual browser navigation,
// not visibilitychange (which would incorrectly prevent displaying other apps where supported).
window.addEventListener('pagehide',()=>{stopLocal();});
(async()=>{try{ctx=await init('student');$('joinBtn').disabled=false;status('studentStatus','請輸入教室配對代碼與座號。');if(!supported())status('studentStatus','本瀏覽器可能不支援螢幕分享。可以先確認配對功能；核准後仍需使用支援的瀏覽器才能分享。','warn');}catch(e){status('studentStatus','無法初始化：'+friendly(e),'error');}})();
