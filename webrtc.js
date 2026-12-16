import {ref,set,onValue,onChildAdded,appOptions} from './common.js';
import {paths} from './cast-api.js';
// Both peers have an independently authorized, single-use session ID.
export class CastPeer {
  constructor({db,roomId,sessionId,side,stream=null,onStream=()=>{},onState=()=>{},onError=()=>{}}){
    this.db=db;this.side=side;this.stream=stream;this.closed=false;this.handled=false;this.iceIndex=0;this.pending=[];this.off=[];this.serial=Promise.resolve();this.onError=onError;this.onState=onState;
    this.base=paths.signal(roomId,sessionId);this.local=this.base+'/'+side;this.remote=this.base+'/'+(side==='host'?'student':'host');
    this.pc=new RTCPeerConnection({iceServers:appOptions.iceServers,iceTransportPolicy:'all'});
    this.pc.ontrack=e=>{if(!this.closed)onStream(e.streams[0]||new MediaStream([e.track]));};
    this.pc.onicecandidate=e=>{
      if(this.closed||!e.candidate)return;
      if(this.iceIndex>=64)return;
      const c=e.candidate.toJSON(),value={candidate:c.candidate};
      if(typeof c.sdpMid==='string')value.sdpMid=c.sdpMid;
      if(Number.isInteger(c.sdpMLineIndex))value.sdpMLineIndex=c.sdpMLineIndex;
      if(typeof c.usernameFragment==='string')value.usernameFragment=c.usernameFragment;
      set(ref(this.db,this.local+'/candidates/c'+(this.iceIndex++)),value).catch(err=>this.error(err));
    };
    this.pc.onconnectionstatechange=()=>{
      if(this.closed)return;
      const s=this.pc.connectionState;onState(s);clearTimeout(this.disconnectTimer);
      if(s==='failed')this.error(Error('WebRTC 無法建立直接連線；請先測試相同 Wi-Fi，或配置 TURN。'));
      if(s==='disconnected')this.disconnectTimer=setTimeout(()=>{if(!this.closed&&this.pc.connectionState==='disconnected')this.error(Error('影像連線已中斷。'));},15000);
    };
    if(stream)for(const track of stream.getTracks())this.pc.addTrack(track,stream);
  }
  error(e){if(!this.closed&&!this.errored){this.errored=true;this.onError(e);}}
  enqueue(task){this.serial=this.serial.then(()=>!this.closed&&task()).catch(e=>this.error(e));}
  listen(){
    this.off.push(onChildAdded(ref(this.db,this.remote+'/candidates'),snapshot=>this.enqueue(async()=>{
      const c=snapshot.val();if(!c)return;
      if(!this.pc.remoteDescription){this.pending.push(c);return;}
      await this.pc.addIceCandidate(c);
    }),e=>this.error(e)));
    this.off.push(onValue(ref(this.db,this.remote+'/description'),snapshot=>this.enqueue(async()=>{
      const desc=snapshot.val();if(!desc||this.handled)return;
      if(desc.type!==(this.side==='host'?'offer':'answer'))throw Error('收到不相容的連線描述。');
      this.handled=true;await this.pc.setRemoteDescription(desc);
      for(const c of this.pending.splice(0))await this.pc.addIceCandidate(c);
      if(this.side==='host'){
        const answer=await this.pc.createAnswer();await this.pc.setLocalDescription(answer);
        if(!this.closed)await set(ref(this.db,this.local+'/description'),{type:answer.type,sdp:answer.sdp});
      }
    }),e=>this.error(e)));
  }
  async start(){
    this.listen();
    this.connectTimer=setTimeout(()=>{if(!this.closed&&this.pc.connectionState!=='connected')this.error(Error('連線逾時。請確認網路及瀏覽器螢幕分享支援。'));},90000);
    if(this.side==='student'){
      const offer=await this.pc.createOffer();await this.pc.setLocalDescription(offer);
      if(!this.closed)await set(ref(this.db,this.local+'/description'),{type:offer.type,sdp:offer.sdp});
    }
  }
  close(){
    if(this.closed)return;this.closed=true;clearTimeout(this.connectTimer);clearTimeout(this.disconnectTimer);
    for(const off of this.off.splice(0))off();
    this.pc.ontrack=null;this.pc.onicecandidate=null;this.pc.onconnectionstatechange=null;this.pc.close();
    if(this.stream)for(const track of this.stream.getTracks())track.stop();
  }
}
