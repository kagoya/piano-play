import {countInPlan} from './count-in.js';
import {PianoInput} from './piano-input.js';

export const noteName=p=>['ド','ド♯','レ','レ♯','ミ','ファ','ファ♯','ソ','ソ♯','ラ','ラ♯','シ'][p%12]+(Math.floor(p/12)-1);
export function practiceTargets(notes,hand='right'){
  const groups=[];
  for(const n of notes){
    if(hand!=='both'&&n[4] !== (hand==='left'?1:0))continue;
    let g=groups.at(-1);
    if(!g||n[0]-g.t>.025){g={t:n[0],pitches:[],notes:[]};groups.push(g);}
    g.notes.push(n);
    if(!g.pitches.includes(n[2]))g.pitches.push(n[2]);
  }
  for(const g of groups)g.pitches.sort((a,b)=>a-b);
  return groups;
}

// Peak interpolation retains octave information. Remove energy explained by
// lower fundamentals before treating a piano overtone as another pressed key.
export function spectralPitches(db,sampleRate,fftSize,floor=-72,peaks=null){
  let peak=-Infinity;for(let i=1;i<db.length;i++)if(db[i]>peak)peak=db[i];
  const threshold=Math.max(floor,peak-26),candidates=new Map();
  if(peak<floor)return candidates;
  for(let i=2;i<db.length-1;i++){
    if(db[i]<(peaks?floor:threshold)||db[i]<db[i-1]||db[i]<=db[i+1])continue;
    const den=db[i-1]-2*db[i]+db[i+1],shift=den?Math.max(-.5,Math.min(.5,.5*(db[i-1]-db[i+1])/den)):0;
    const frequency=(i+shift)*sampleRate/fftSize,midi=69+12*Math.log2(frequency/440),pitch=Math.round(midi);
    if(!Number.isFinite(midi)||pitch<21||pitch>108||Math.abs(midi-pitch)>.38)continue;
    if(peaks&&db[i]>(peaks.get(pitch)??-Infinity))peaks.set(pitch,db[i]);
    if(db[i]>=threshold)candidates.set(pitch,Math.max(candidates.get(pitch)||0,10**(db[i]/20)));
  }
  const result=new Map(),minimum=10**(threshold/20),strongBass=10**((peak-12)/20);
  for(const [p,amplitude]of [...candidates].sort((a,b)=>a[0]-b[0])){
    if(p<45&&amplitude<strongBass&&!candidates.has(p+12)&&!candidates.has(p+19))continue;
    let explained=0;
    for(const [low,a]of result){
      const ratio=2**((p-low)/12),harmonic=Math.round(ratio);
      if(harmonic>=2&&harmonic<=8&&Math.abs(12*Math.log2(ratio/harmonic))<.45){
        // Two simultaneous fundamentals on a clean keyboard signal can be
        // an octave apart. Don't discard the upper key when the levels are
        // comparable and there is no other evidence of an overtone series.
        if(harmonic===2&&amplitude>=a*.85&&!candidates.has(low+19)&&!candidates.has(low+24))continue;
        explained+=a*(harmonic===2?1.6:2/harmonic**.85);
      }
    }
    const residual=amplitude-explained;
    if(residual>=minimum&&residual>=amplitude*.18)result.set(p,residual);
  }
  return result;
}

export class AttackMatcher{
  constructor(){this.previous=new Map();this.attacks=new Map();this.target=null;}
  arm(target,now){this.target=target;this.armed=now;this.hits=new Set();this.stable=new Map();this.lastSeen=new Map();}
  feed(levels,now,frame){
    for(const [p,value]of levels){
      const fresh=frame?frame.onsets.has(p):value>(this.previous.get(p)||0)*1.8;
      if(fresh){
        this.attacks.set(p,now);
        // A second rise must satisfy its own stability period. It cannot
        // inherit the time already spent assessing a fading predecessor.
        if(frame&&!this.hits?.has(p))this.stable?.delete(p);
      }
    }
    if(!frame)this.previous=new Map(levels);
    if(!this.target)return false;
    // Never accumulate a chord from separate, already released subsets.
    this.hits.clear();
    for(const p of this.target.pitches){
      const attack=this.attacks.get(p)??-Infinity;
      if(levels.has(p)&&attack>=this.armed-.09){
        if(!this.stable.has(p))this.stable.set(p,now);
        this.lastSeen.set(p,now);
        // A piano attack briefly spreads energy into neighbouring bins.
        // Let that transient settle before crediting a multi-note chord.
        const settle=frame?.settle.get(p)??(this.target.pitches.length>=3 ? .115 : .05);
        if(now-this.stable.get(p)>=settle)this.hits.add(p);
      }else if(now-this.lastSeen.get(p)>.04){
        // A momentary dip may preserve the stability timer, but the pitch
        // itself is never credited in a frame where it is absent.
        this.stable.delete(p);
      }
    }
    if(this.hits.size===this.target.pitches.length&&frame?.foreground===false)this.hits.clear();
    return this.hits.size===this.target.pitches.length;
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
  constructor(player){this.player=player;this.hand='both';this.floor=-72;this.status='停止中';this.level=0;this.detected=[];this.heldNotes=[];}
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
      this.source=p.ctx.createMediaStreamSource(stream);this.analyser=p.ctx.createAnalyser();
      this.analyser.fftSize=p.ctx.sampleRate>64000?16384:8192;this.analyser.smoothingTimeConstant=0;
      this.input=new PianoInput(p.ctx.sampleRate,this.analyser.fftSize);
      this.source.connect(this.analyser); // Never connect microphone audio to speakers.
      this.spectrum=new Float32Array(this.analyser.frequencyBinCount);this.wave=new Float32Array(2048);
      for(const track of stream.getAudioTracks())track.addEventListener('ended',()=>{if(this.stream===stream){p.pause();p.signal('interrupted');}});
      return true;
    }catch(e){this.close();throw e;}
  }
  begin(withCountIn=true){
    const p=this.player,now=p.ctx.currentTime;
    this.feedback=null;this.heldNotes=[];this.detected=[];
    this.clock=new WaitClock(practiceTargets(p.practiceNotes,this.hand).filter(g=>g.t>=(p.loopStart??0)-.002),p.end,p.loopStart);
    const plan=withCountIn?countInPlan(p.countInBars,p.rate,p.timingAt(p.base)):null;
    this.plan=plan?{...plan,start:now+.06}:null;this.start=now+.06+(plan?.duration||0);
    if(plan)for(let i=0;i<plan.totalBeats;i++)p.countClick(this.plan.start+i*plan.beatSeconds,i%plan.beats===0);
    this.clock.reset(p.base,this.start,p.rate);this.matcher=new AttackMatcher();this.armedTarget=null;
    this.input.nextAttack(now);
    this.status='次の音を弾いてください';this.readyAt=this.start+.10;
  }
  position(){return this.clock?.position(this.player.ctx.currentTime)??this.player.base;}
  get matched(){return this.feedback?.target===this.clock?.target?this.feedback?.pitches||[]:[];}
  // A sounding note retains its own notehead until its written duration
  // ends. It is never added to the next target's set of matched pitches.
  updateHeld(now){
    const pos=this.clock.position(now),notes=[];
    for(const tone of this.input.sounding.values()){
      if(tone.start<this.start||now-tone.start<.22)continue;
      for(const n of tone.notes)if(pos<n[0]+n[1])notes.push(n);
    }
    if(notes.length!==this.heldNotes.length||notes.some((n,i)=>this.heldNotes[i]!==n))this.heldNotes=notes;
  }
  get repeat(){
    const target=this.clock?.target;
    if(!target||this.position()<target.t-.002)return [];
    return target.pitches.filter(k=>this.input.sounding.has(k)&&!this.matched.includes(k));
  }
  showHits(target,now,complete) {
    const pitches=target.pitches.filter(p=>this.matcher.hits.has(p));
    if(!pitches.length){
      if(!this.feedback?.complete)this.feedback=null;
      return;
    }
    const old=this.feedback;
    if(old?.target===target&&old.complete===complete&&old.pitches.length===pitches.length&&old.pitches.every((p,i)=>p===pitches[i]))return;
    this.feedback={target,pitches,notes:target.notes.filter(n=>this.matcher.hits.has(n[2])),complete,until:now+.55};
  }
  countInState(){
    const p=this.plan,now=this.player.ctx.currentTime;if(!p||now>=this.start)return null;
    const i=Math.max(0,Math.min(p.totalBeats-1,Math.floor((now-p.start)/p.beatSeconds)));return {...p,beat:i%p.beats+1,bar:Math.floor(i/p.beats)+1};
  }
  tick(){
    const p=this.player,now=p.ctx.currentTime;if(now<this.start-.15||!this.analyser)return;
    this.analyser.getFloatFrequencyData(this.spectrum);this.analyser.getFloatTimeDomainData(this.wave);
    let sum=0;for(const x of this.wave)sum+=x*x;this.level=Math.min(1,Math.sqrt(sum/this.wave.length)*12);
    const target=now>=this.start?this.clock.target:null;
    const peaks=new Map(),sources=spectralPitches(this.spectrum,p.ctx.sampleRate,this.analyser.fftSize,this.floor,peaks);
    const frame=this.input.listen(this.spectrum,peaks,sources,target,now,this.floor,this.hand);
    if(now<this.start)return;
    const {levels}=frame;
    this.detected=target?target.pitches.filter(pitch=>levels.has(pitch)):[];
    // Tempo moves the cursor between attacks. The next written attack is
    // eligible immediately, including after a whole note played briefly.
    if(target!==this.armedTarget){this.matcher.arm(target,now);this.armedTarget=target;}
    const matched=this.matcher.feed(levels,now,frame);
    if(this.feedback?.complete&&now>this.feedback.until)this.feedback=null;
    if(target){
      this.status=now<this.readyAt?'マイクを準備中':this.position()<target.t-.002?'次の音を弾いてください':'この音を弾くまで待っています';
      if(now>=this.readyAt){
        this.showHits(target,now,matched);
        if(matched){
          // The verification interval is already part of the performance.
          // Don't add it to every beat, especially in a run of short notes.
          const onset=Math.min(...target.pitches.map(k=>this.matcher.stable.get(k)));
          this.input.consume(target,now);
          this.clock.accept(Math.max(onset,now-.22));this.matcher.attacks.clear();this.status='OK';
        }
        else if(this.matched.length){
          // Show an early partial chord at its own column and wait there.
          if(this.position()<target.t){this.clock.base=target.t;this.clock.anchor=now;}
          this.status=`${this.matched.length} / ${target.pitches.length} 音一致`;
        }
      }
    }else this.status='次の音へ進んでいます';
    this.updateHeld(now);
    if(this.position()>=p.end-.002){
      if(p.loopStart!==null){p.base=p.loopStart;this.begin(false);}
      else{p.pause();p.base=p.duration;p.signal('ended');p.signal('change');}
    }
  }
  skip(){if(this.player.playing&&this.clock?.target){const now=this.player.ctx.currentTime;this.feedback=null;this.input.nextAttack(now);this.clock.accept(now);this.matcher.attacks.clear();this.player.signal('tick');}}
  close(){
    this.heldNotes=[];
    const stream=this.stream;this.stream=null;stream?.getTracks().forEach(t=>t.stop());this.source?.disconnect();this.analyser?.disconnect();this.source=null;this.analyser=null;this.input=null;this.level=0;this.detected=[];this.feedback=null;this.status='停止中';this.plan=null;this.clock=null;this.matcher=null;
  }
}
