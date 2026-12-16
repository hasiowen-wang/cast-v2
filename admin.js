import {$,init,status,show,onAuthStateChanged,friendly,time,cell,button} from './common.js';
let ctx,allowed=false,data={},user,generation=0,busy=false;
const pairs=o=>Object.entries(o||{});
function label(row,enabled){const td=document.createElement('td'),span=document.createElement('span');span.className='pill'+(enabled?'':' inactive');span.textContent=enabled?'啟用':'停用';td.append(span);row.append(td);}
function render(){
  $('teacherCount').textContent=pairs(data.teachers).filter(([,t])=>t.enabled===true).length;
  $('classCount').textContent=pairs(data.classes).filter(([,c])=>c.enabled===true).length;
  $('roomCount').textContent=(data.rooms||[]).filter(r=>r.status!=='closed'&&r.expiresAt>Date.now()).length;
  for(const id of ['teacherRows','classRows','roomRows','logRows'])$(id).replaceChildren();
  for(const [uid,t] of pairs(data.teachers)){
    const row=document.createElement('tr');cell(row,(t.displayName||'未命名')+' ｜ '+uid);cell(row,t.email||'—');label(row,t.enabled===true);
    const td=document.createElement('td');const b=button('編輯',()=>{$('teacherUid').value=uid;$('teacherName').value=t.displayName||'';$('teacherEmail').value=t.email||'';$('teacherEnabled').value=String(t.enabled===true);$('teacherEmail').focus()});td.append(b);row.append(td);$('teacherRows').append(row);
  }
  for(const [id,c] of pairs(data.classes)){
    const row=document.createElement('tr');cell(row,id);cell(row,c.name);label(row,c.enabled===true);
    const td=document.createElement('td');td.append(button('編輯',()=>{$('classId').value=id;$('className').value=c.name||'';$('classEnabled').value=String(c.enabled===true);$('className').focus()}));row.append(td);$('classRows').append(row);
  }
  for(const r of data.rooms||[]){
    const row=document.createElement('tr');cell(row,r.className);
    cell(row,r.status==='closed'?'已關閉':r.expiresAt<=Date.now()?'逾期':r.status==='live'?'已核准投影':'等待');cell(row,time(r.createdAt));cell(row,r.projectionCount);
    const td=document.createElement('td');if(r.status!=='closed')td.append(button('關閉',()=>{if(confirm('確定關閉 '+r.className+' 的房間並停止該次投影？'))run('adminClose',{roomId:r.roomId},'房間已關閉。')},'danger'));row.append(td);$('roomRows').append(row);
  }
  for(const [,l] of pairs(data.logs).sort(([,a],[,b])=>b.closedAt-a.closedAt)){
    const row=document.createElement('tr');cell(row,l.classId);cell(row,time(l.createdAt));cell(row,time(l.closedAt));cell(row,l.projectionCount);$('logRows').append(row);
  }
}
async function load(){data=await ctx.api('adminList');render();}
async function run(action,args={},success='資料已更新。'){
  if(!allowed||busy)return;busy=true;status('pageStatus','正在處理…');
  const controls=Array.from(document.querySelectorAll('#adminPanel button'));for(const b of controls)b.disabled=true;
  try{if(action!=='reload')await ctx.api(action,args);await load();status('pageStatus',success,'ok');}
  catch(e){status('pageStatus',friendly(e),'error');}finally{busy=false;for(const b of controls)b.disabled=false;}
}
$('reloadBtn').onclick=()=>run('reload');
$('teacherForm').onsubmit=e=>{e.preventDefault();run('setTeacher',{uid:$('teacherUid').value,displayName:$('teacherName').value,email:$('teacherEmail').value,enabled:$('teacherEnabled').value==='true'},'教師設定已儲存。');};
$('classForm').onsubmit=e=>{e.preventDefault();run('setClass',{classId:$('classId').value,name:$('className').value,enabled:$('classEnabled').value==='true'},'班級設定已儲存。');};
$('cleanupBtn').onclick=()=>{if(confirm('永久刪除已關閉／逾期房間的申請與訊號，並清理超過 30 日的統計？'))run('cleanup',{},'已完成本次逾期資料清理。');};
$('csvBtn').onclick=()=>{
  const quote=x=>{let s=String(x??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};
  const rows=[['班級ID','建立時間','關閉時間','核准數'],...pairs(data.logs).map(([,l])=>[l.classId,time(l.createdAt),time(l.closedAt),l.projectionCount])];
  const blob=new Blob(['\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='投影使用統計.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
(async()=>{try{
  ctx=await init('staff');$('loginBtn').disabled=false;status('pageStatus','請使用 admins 白名單中的 Google 帳號登入。');
  $('loginBtn').onclick=async()=>{try{await ctx.login();}catch(e){status('pageStatus',friendly(e),'error');}};
  $('logoutBtn').onclick=()=>ctx.logout().catch(e=>status('pageStatus',friendly(e),'error'));
  onAuthStateChanged(ctx.auth,async u=>{
    const gen=++generation;allowed=false;user=u;show('adminPanel',false);show('identity',!!u);show('loginBtn',!u);
    if(!u){data={};status('pageStatus','請使用管理員 Google 帳號登入。');return;}
    $('userText').textContent=u.email||u.displayName||'已登入';
    try{const role=await ctx.api('me');if(gen!==generation)return;if(!role.admin){status('pageStatus','已登入，但未取得 admins 管理員權限。','warn');return;}data=await ctx.api('adminList');if(gen!==generation)return;allowed=true;render();show('adminPanel',true);status('pageStatus','管理員登入成功。','ok');}
    catch(e){if(gen===generation)status('pageStatus',friendly(e),'error');}
  });
}catch(e){status('pageStatus','無法初始化：'+friendly(e),'error');}})();
