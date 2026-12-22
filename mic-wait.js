import {countInPlan} from './count-in.js';

export const noteName=p=>['ド','ド♯','レ','レ♯','ミ','ファ','ファ♯','ソ','ソ♯','ラ','ラ♯','シ'][p%12]+(Math.floor(p/12)-1);
export function practiceTargets(notes,hand='right'){
  const groups=[];
  for(const n of notes){
    if(hand!=='both'&&n[4] !== (hand==='left'?1:0))continue;
    let g=groups.at(-1);
    if(!g||n[0]-g.t>.025){g={t:n[0],pitches:[]};groups.push(g);}
    if(!g.pitches.includes(n[2]))g.pitches.push(n[2]);
  }
  for(const g of groups)g.pitches.sort((a,b)=>a-b);
  return groups;
}

// Peak interpolation retains octave information. Remove energy explained by
// lower fundamentals before treating a piano overtone as another pressed key.
export function spectralPitches(db,sampleRate,fftSize,floor=-72){
  let peak=-Infinity;for(let i=1;i<db.length;i++)if(db[i]>peak)peak=db[i];
  const threshold=Math.max(floor,peak-26),candidates=new Map();
  if(peak<floor)return candidates;
  for(let i=2;i<db.length-1;i++){
    if(db[i]<threshold||db[i]<db[i-1]||db[i]<=db[i+1])continue;
    const den=db[i-1]-2*db[i]+db[i+1],shift=den?Math.max(-.5,Math.min(.5,.5*(db[i-1]-db[i+1])/den)):0;
    const frequency=(i+shift)*sampleRate/fftSize,midi=69+12*Math.log2(frequency/440),pitch=Math.round(midi);
    if(!Number.isFinite(midi)||pitch<21||pitch>108||Math.abs(midi-pitch)>.38)continue;
    candidates.set(pitch,Math.max(candidates.get(pitch)||0,10**(db[i]/20)));
  }
  const result=new Map(),minimum=10**(threshold/20);
  for(const [p,amplitude]of [...candidates].sort((a,b)=>a[0]-b[0])){
    if(p<45&&!candidates.has(p+12)&&!candidates.has(p+19))continue;
    let explained=0;
    for(const [low,a]of result){
      const ratio=2**((p-low)/12),harmonic=Math.round(ratio);
      if(harmonic>=2&&harmonic<=8&&Math.abs(12*Math.log2(ratio/harmonic))<.45)explained+=a*(harmonic===2?1.6:2/harmonic**.85);
    }
    const residual=amplitude-explained;
    if(residual>=minimum&&residual>=amplitude*.18)result.set(p,residual);
  }
  return result;
}

export class AttackMatcher{
  constructor(){this.previous=new Map();this.attacks=new Map();this.target=null;}
  arm(target,now){this.target=target;this.armed=now;this.hits=new Map();this.stable=new Map();}
  feed(levels,now){
    for(const [p,value]of levels){const old=this.previous.get(p)||0;if(value>old*1.8)this.attacks.set(p,now);}
    this.previous=new Map(levels);
    if(!this.target)return false;
    for(const p of this.target.pitches){
      const attack=this.attacks.get(p)??-Infinity;
      if(levels.has(p)&&attack>=this.armed-.09&&now-attack<.3){
        if(!this.stable.has(p))this.stable.set(p,now);
        if(now-this.stable.get(p)>=.045)this.hits.set(p,now);
      }else this.stable.delete(p);
    }
    // All chord tones must be detected together, allowing a gently rolled chord.
    return this.target.pitches.every(p=>now-(this.hits.get(p)??-Infinity)<.22);
  }
}

export class WaitClock{
  constructor(targets,end,loopStart=null){Object.assign(this,{targets,end,loopStart});}
  reset(position,now,rate=1){this.base=position;this.anchor=now;this.rate=rate;this.index=this.targets.findIndex(g=>g.t>=position-.002);if(this.index<0)this.index=this.targets.length;}
  get target(){const g=this.targets[this.index];return g&&g.t<this.end?g:null;}
  position(now){return Math.min(this.end,this.target?.t??this.end,this.base+Math.max(0,now-this.anchor)*this.rate);}
  accept(now){const g=this.target;if(!g)return false;this.base=g.t;this.anchor=now;this.index++;return true;}
}

export class MicrophonePractice{
  constructor(player){this.player=player;this.hand='right';this.floor=-72;this.status='停止中';this.level=0;this.detected=[];}
  async open(generation){
    const p=this.player;
    if(!navigator.mediaDevices?.getUserMedia)throw Error('マイク入力に対応したSafariで、HTTPSのアプリを開いてください。');
    this.status='マイクの許可を待っています';p.signal('change');
    let stream;
    try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false},video:false});}
    catch(e){this.status='停止中';throw Error(e.name==='NotAllowedError'?'マイクが許可されていません。Safariのサイト設定でマイクを許可してください。':e.name==='NotFoundError'?'マイクが見つかりません。接続を確認してください。':'マイクを開始できませんでした。ほかの録音アプリを閉じて、もう一度お試しください。');}
    if(generation!==p.generation){stream.getTracks().forEach(t=>t.stop());return false;}
    this.stream=stream;
    try{
      this.source=p.ctx.createMediaStreamSource(stream);this.analyser=p.ctx.createAnalyser();this.analyser.fftSize=16384;this.analyser.smoothingTimeConstant=0;
      this.source.connect(this.analyser); // Never connect microphone audio to speakers.
      this.spectrum=new Float32Array(this.analyser.frequencyBinCount);this.wave=new Float32Array(2048);
      for(const track of stream.getAudioTracks())track.addEventListener('ended',()=>{if(this.stream===stream){p.pause();p.signal('interrupted');}});
      return true;
    }catch(e){this.close();throw e;}
  }
  begin(withCountIn=true){
    const p=this.player,now=p.ctx.currentTime;
    this.clock=new WaitClock(practiceTargets(p.notes,this.hand).filter(g=>g.t>=(p.loopStart??0)-.002),p.end,p.loopStart);
    const plan=withCountIn?countInPlan(p.countInBars,p.rate,p.timingAt(p.base)):null;
    this.plan=plan?{...plan,start:now+.06}:null;this.start=now+.06+(plan?.duration||0);
    if(plan)for(let i=0;i<plan.totalBeats;i++)p.countClick(this.plan.start+i*plan.beatSeconds,i%plan.beats===0);
    this.clock.reset(p.base,this.start,p.rate);const previous=this.matcher?.previous;this.matcher=new AttackMatcher();if(previous)this.matcher.previous=previous;this.armedTarget=null;this.status='次の音を弾いてください';this.readyAt=this.start+(plan ? .4 : .12);
  }
  position(){return this.clock?.position(this.player.ctx.currentTime)??this.player.base;}
  countInState(){
    const p=this.plan,now=this.player.ctx.currentTime;if(!p||now>=this.start)return null;
    const i=Math.max(0,Math.min(p.totalBeats-1,Math.floor((now-p.start)/p.beatSeconds)));return {...p,beat:i%p.beats+1,bar:Math.floor(i/p.beats)+1};
  }
  tick(){
    const p=this.player,now=p.ctx.currentTime;if(now<this.start||!this.analyser)return;
    this.analyser.getFloatFrequencyData(this.spectrum);this.analyser.getFloatTimeDomainData(this.wave);
    let sum=0;for(const x of this.wave)sum+=x*x;this.level=Math.min(1,Math.sqrt(sum/this.wave.length)*12);
    const levels=spectralPitches(this.spectrum,p.ctx.sampleRate,this.analyser.fftSize,this.floor);this.detected=[...levels.keys()];
    const target=this.clock.target;
    if(target!==this.armedTarget){this.matcher.arm(target,now);this.armedTarget=target;}
    const matched=this.matcher.feed(levels,now);
    if(target&&this.position()>=target.t-.025){
      this.status=now<this.readyAt?'マイクを準備中':'この音を弾くまで待っています';
      if(matched&&now>=this.readyAt){this.clock.accept(now);this.matcher.attacks.clear();this.status='OK';}
    }else this.status='次の音へ進んでいます';
    if(this.position()>=p.end-.002){
      if(p.loopStart!==null){p.base=p.loopStart;this.begin(false);}
      else{p.pause();p.base=p.duration;p.signal('ended');p.signal('change');}
    }
  }
  skip(){if(this.player.playing&&this.clock?.target){this.clock.accept(this.player.ctx.currentTime);this.matcher.attacks.clear();this.player.signal('tick');}}
  close(){
    const stream=this.stream;this.stream=null;stream?.getTracks().forEach(t=>t.stop());this.source?.disconnect();this.analyser?.disconnect();this.source=null;this.analyser=null;this.level=0;this.detected=[];this.status='停止中';this.plan=null;this.clock=null;this.matcher=null;
  }
}
