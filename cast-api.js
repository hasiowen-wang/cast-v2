// Spark: the browser uses Realtime Database directly. database.rules.json is the enforcement boundary.
export const BASE='castV2';
export const paths={room:id=>BASE+'/rooms/'+id,request:(id,uid)=>BASE+'/requests/'+id+'/'+uid,requests:id=>BASE+'/requests/'+id,code:code=>BASE+'/codes/'+code,signal:(id,sid)=>BASE+'/signals/'+id+(sid?'/'+sid:'')};
const MIN=60000, HOUR=60*MIN;
const validId=(v)=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
function assert(v,message){if(!v)throw Error(message);}
const string=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
const randomCode=()=>{const a=new Uint32Array(1);do{crypto.getRandomValues(a)}while(a[0]>=4294000000);return String(a[0]%1000000).padStart(6,'0');};
export function createCastApi({db,auth,ref,get,set,update,now=Date.now}){
 const read=async p=>(await get(ref(db,p))).val();
 const write=(p,value)=>set(ref(db,p),value);
 const patch=changes=>update(ref(db),changes);
 const roomOK=m=>m&&m.status!=='closed'&&m.expiresAt>now();
 const getRoom=async id=>{assert(validId(id),'房間識別碼不正確。');return read(paths.room(id));};
 const cleanMeta=m=>{const a={...m};delete a.activeUid;delete a.sessionId;return a;};
 function closedRoom(m){const a=cleanMeta(m);delete a.code;delete a.codeExpiresAt;return {...a,status:'closed',closedAt:now()};}
 const codeRecord=(id,m)=>({roomId:id,expiresAt:m.codeExpiresAt,roomExpiresAt:m.expiresAt,className:m.className});
 function isPermission(e){return String(e?.code||e?.message||'').toLowerCase().includes('permission');}
 async function me(){
  const u=auth.currentUser;if(!u)return {teacher:false,admin:false};
  if(u.isAnonymous||!u.emailVerified)return {teacher:false,admin:false};
  const [t,a]=await Promise.all([read('teachers/'+u.uid),read('admins/'+u.uid)]);
  return {teacher:t?.enabled===true,admin:a?.enabled===true,uid:u.uid};
 }
 async function hostRoom(id){const m=await getRoom(id);assert(m&&m.teacherUid===auth.currentUser?.uid,'找不到屬於您的房間。');return m;}
 async function close(id,m){if(!m||m.status==='closed')return;await patch({[paths.room(id)]:closedRoom(m),[paths.requests(id)]:null,[paths.signal(id)]:null});}
 return async function api(action,args={}){
  const u=auth.currentUser;assert(u,'請先登入。');const uid=u.uid;
  switch(action){
   case 'me':return me();
   case 'createRoom':{
    assert(validId(args.classId),'班級 ID 不正確。');
    const c=await read('classes/'+args.classId);assert(c?.enabled===true&&typeof c.name==='string','班級未啟用。');
    const id=crypto.randomUUID(), createdAt=now(), expiresAt=createdAt+2*HOUR;
    for(let i=0;i<8;i++){
      const code=randomCode(),m={teacherUid:uid,classId:args.classId,className:c.name,status:'waiting',createdAt,expiresAt,code,codeExpiresAt:createdAt+10*MIN,projectionCount:0};
      try{await patch({[paths.room(id)]:m,[paths.code(code)]:codeRecord(id,m)});return {roomId:id,meta:m};}
      catch(e){if(!isPermission(e)||i===7)throw e;}
    }break;
   }
   case 'rotateCode':{
    const id=args.roomId;
    for(let i=0;i<8;i++){
      const m=await hostRoom(id);assert(roomOK(m),'房間已到期。');
      const code=randomCode();if(code===m.code)continue;
      const fresh={...m,code,codeExpiresAt:Math.min(now()+10*MIN,m.expiresAt)};
      try{await patch({[paths.room(id)+'/code']:code,[paths.room(id)+'/codeExpiresAt']:fresh.codeExpiresAt,[paths.code(code)]:codeRecord(id,fresh)});return fresh;}
      catch(e){if(!isPermission(e)||i===7)throw e;}
    }throw Error('無法取得新代碼，請重試。');
   }
   case 'joinRoom':{
    assert(u.isAnonymous,'請透過學生端申請。');
    const code=String(args.code||'').trim();assert(/^\d{6}$/.test(code),'請輸入六位數代碼。');
    const seat=String(args.seat||'').trim();assert(/^\d{1,2}$/.test(seat)&&Number(seat)>=1&&Number(seat)<=99,'請輸入 1 至 99 號座號。');
    let pair;try{pair=await read(paths.code(code));}catch(e){if(isPermission(e))throw Error('配對代碼已失效或房間未啟用。請重新確認教師畫面。');throw e;}
    assert(pair&&pair.expiresAt>now()&&pair.roomExpiresAt>now()&&validId(pair.roomId),'配對代碼無效或已過期。');
    const id=pair.roomId,p=paths.request(id,uid),previous=await read(p);
    if(previous&&['pending','approved'].includes(previous.status))return {roomId:id,className:pair.className,expiresAt:pair.roomExpiresAt,request:previous};
    const req={seat:String(Number(seat)).padStart(2,'0'),code,requestedAt:now(),status:'pending'};
    await write(p,req);
    return {roomId:id,className:pair.className,expiresAt:pair.roomExpiresAt,request:req};
   }
   case 'approve':{
    const id=args.roomId,studentUid=args.studentUid;assert(validId(studentUid),'學生識別碼不正確。');
    const m=await hostRoom(id), p=paths.request(id,studentUid),req=await read(p);
    assert(roomOK(m)&&m.status==='waiting'&&req?.status==='pending','目前已有投影或申請已變更。');
    const sessionId=crypto.randomUUID(),next={...req,status:'approved',sessionId};
    await patch({[paths.room(id)]:{...m,status:'live',activeUid:studentUid,sessionId,projectionCount:m.projectionCount+1},[p]:next});
    return {sessionId};
   }
   case 'reject':{
    const m=await hostRoom(args.roomId);assert(roomOK(m)&&validId(args.studentUid),'找不到申請。');
    const p=paths.request(args.roomId,args.studentUid),req=await read(p);assert(req?.status==='pending','這筆申請已變更。');
    await write(p,{...req,status:'rejected'});return {ok:true};
   }
   case 'cancel':
   case 'endSession':{
    const id=args.roomId;assert(validId(id),'房間識別碼不正確。');
    if(u.isAnonymous){
     const p=paths.request(id,uid),req=await read(p);
     if(req&&['pending','approved'].includes(req.status)&&(!args.sessionId||args.sessionId===req.sessionId)){
      const next={...req,status:'cancelled'};delete next.sessionId;await write(p,next);
     }return {ok:true};
    }
    const m=await hostRoom(id);
    if(m.status!=='live'||m.sessionId!==args.sessionId)return {ok:false};
    const p=paths.request(id,m.activeUid),req=await read(p);
    const changes={[paths.room(id)]:{...cleanMeta(m),status:'waiting'},[paths.signal(id,m.sessionId)]:null};
    if(req?.status==='approved'&&req.sessionId===m.sessionId){const q={...req,status:'finished'};delete q.sessionId;changes[p]=q;}
    try{await patch(changes);}catch(e){
      // A student's cancellation may race with the teacher stop. Recheck before trying again.
      const current=await hostRoom(id);if(current.status!=='live'||current.sessionId!==args.sessionId)return {ok:false};
      const q=await read(p);if(q?.status==='cancelled'){delete changes[p];changes[paths.room(id)]={...cleanMeta(current),status:'waiting'};await patch(changes);}else throw e;
    }
    return {ok:true};
   }
   case 'closeRoom':{const m=await hostRoom(args.roomId);await close(args.roomId,m);return {ok:true};}
   case 'adminList':{
    const [teachers,classes,raw]=await Promise.all([read('teachers'),read('classes'),read(BASE+'/rooms')]);
    const rooms=Object.entries(raw||{}).map(([roomId,m])=>({roomId,className:m.className,classId:m.classId,status:m.status,createdAt:m.createdAt,expiresAt:m.expiresAt,closedAt:m.closedAt,projectionCount:m.projectionCount,teacherUid:m.teacherUid}));
    const logs=Object.fromEntries(rooms.filter(r=>r.status==='closed').sort((a,b)=>b.closedAt-a.closedAt).slice(0,100).map(r=>[r.roomId,{classId:r.classId,createdAt:r.createdAt,closedAt:r.closedAt,projectionCount:r.projectionCount}]));
    return {teachers:teachers||{},classes:classes||{},rooms,logs};
   }
   case 'setTeacher':{
    const id=String(args.uid||'').trim(),email=string(args.email,254),displayName=string(args.displayName,120),enabled=args.enabled;
    assert(validId(id)&&typeof enabled==='boolean','請輸入真實教師 UID 與啟用狀態。');
    assert(email===''||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'電子郵件格式不正確。');
    if(id===uid&&!enabled)assert(false,'請勿停用目前管理員自己的教師權限。');
    if(!enabled){
      const rooms=await read(BASE+'/rooms');
      for(const [rid,m] of Object.entries(rooms||{}))if(m.teacherUid===id&&m.status!=='closed')await close(rid,m);
    }
    await update(ref(db,'teachers/'+id),{displayName:displayName||email||id,email,enabled});return {ok:true};
   }
   case 'setClass':{
    const id=args.classId,name=string(args.name,80);assert(validId(id)&&name&&typeof args.enabled==='boolean','請確認班級 ID、名稱及狀態。');
    await update(ref(db,'classes/'+id),{name,enabled:args.enabled});return {ok:true};
   }
   case 'adminClose':{const m=await getRoom(args.roomId);assert(m,'房間不存在。');await close(args.roomId,m);return {ok:true};}
   case 'cleanup':{
     const rooms=await read(BASE+'/rooms')||{};let removed=0;
     for(const [rid,m] of Object.entries(rooms)){
      if(m.status!=='closed'&&m.expiresAt<=now()){await close(rid,m);rooms[rid]={...m,status:'closed',closedAt:now()};}
      if(rooms[rid].status==='closed'){
       await patch({[paths.requests(rid)]:null,[paths.signal(rid)]:null});
       if(rooms[rid].closedAt<=now()-30*24*HOUR){await write(paths.room(rid),null);delete rooms[rid];removed++;}
      }
     }
     const codes=await read(BASE+'/codes')||{};
     for(const [code,p] of Object.entries(codes))if(p.expiresAt<=now()||rooms[p.roomId]?.status==='closed'||rooms[p.roomId]?.code!==undefined&&rooms[p.roomId].code!==code||!rooms[p.roomId]){await write(paths.code(code),null);removed++;}
     return {ok:true,removed};
   }
   default:throw Error('未知操作。');
  }
 };
}
