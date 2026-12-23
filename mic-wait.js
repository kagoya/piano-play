import {countInPlan} from './count-in.js';
import {PianoInput,InputSensitivity} from './piano-input.js';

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
export function spectralPitches(db,sampleRate,fftSize,floor=-72,peaks=null,filter=null){
  let peak=-Infinity;
  const from=filter?.from??2,to=filter?.to??db.length-2;
  if(filter){
    floor=Math.max(floor,filter.gate);
    peak=filter.currentPeak;
  }else for(let i=1;i<db.length;i++)if(db[i]>peak)peak=db[i];
  const threshold=Math.max(floor,peak-26),candidates=new Map();
  if(peak<floor)return candidates;
  for(let i=from;i<=to;i++){
    if(db[i]<(peaks?floor:threshold)||db[i]<db[i-1]||db[i]<=db[i+1]||filter?.excluded[i])continue;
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
  feed(levels,now,frame,chordRule='all'){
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
    // A faint bass bin can share a loud harmonic with a different note.
    // When one pitch alone would pass a chord, require a clear attack of
    // its own. Keep the normal multi-key and single-note tests unchanged.
    if(chordRule==='any'&&this.hits.size<this.target.pitches.length&&frame?.soloFloor){
      for(const p of this.hits){
        if(levels.get(p)<frame.soloFloor||frame.masked?.has(p))this.hits.delete(p);
      }
    }
    // Both rules require a fresh, stable attack on a written pitch.
    const enough=this.hits.size>0&&(chordRule==='any'||this.hits.size===this.target.pitches.length);
    if(enough&&frame?.foreground===false){this.hits.clear();return false;}
    return enough;
  }
}

export class WaitClock{
  constructor(targets,end,loopStart=null){Object.assign(this,{targets,end,loopStart});}
  reset(position,now,rate=1){this.base=position;this.anchor=now;this.rate=rate;this.index=this.targets.findIndex(g=>g.t>=position-.002);if(this.index<0)this.index=this.targets.length;}
  get target(){const g=this.targets[this.index];return g&&g.t<this.end?g:null;}
  position(now){return Math.min(this.end,this.target?.t??this.end,this.base+Math.max(0,now-this.anchor)*this.rate);}
  accept(now){const g=this.target;if(!g)return false;this.base=g.t;this.anchor=now;this.index++;return true;}
}

// Independent of score progress. A wrong key is still useful information
// for the player. Brief noise at the attack should not light a whole scale.
export class LivePitchTracker{
  constructor(){this.tones=new Map();this.pitches=[];}
  clear(){this.tones.clear();this.previous=null;if(this.pitches.length)this.pitches=[];}
  update(sources,peaks,now,floor,feedback){
    const strongest=Math.max(floor,...peaks.values());
    const at=p=>peaks.get(p)??-Infinity;
    const roots=[];
    const keys=new Set(peaks.keys());
    // The lowest strings may have no distinct FFT peak at the fundamental.
    // Only infer it from a series including both odd and even partials.
    for(const p of peaks.keys())if(p>=33&&p<57)keys.add(p-12);
    for(const [p,tone] of this.tones)if(tone.on&&p<60)keys.add(p);
    for(const p of [...keys].sort((a,b)=>a-b)){
      const tone=this.tones.get(p);
      const db=at(p),second=at(p+12),third=at(p+19);
      const deep=p<45&&second>=strongest-7&&third>=strongest-18&&
        at(p+24)>=strongest-18&&at(p+28)>=strongest-20&&at(p+31)>=strongest-23;
      // Let a recognized bass continue while its partials ring.
      const bass=p<60&&second>=strongest-12&&(third>=strongest-23||tone?.on&&at(p+24)>=strongest-18)&&
        Math.max(at(p+28),at(p+34))>=strongest-26&&
        (db>=strongest-28||tone?.on&&now-tone.fundamental<.45);
      const ordinary=sources.has(p)&&db>=Math.max(floor+2,strongest-16);
      const octave=roots.includes(p-12)&&p>=72&&db>at(p-12)+2&&second>=db-17;
      if(!deep&&!bass&&!ordinary&&!octave&&!(db>=strongest-12&&second>=db-6))continue;
      // A peak on a harmonic can still be a separate upper key. Look for
      // its own prominent second partial, or two clean pure tones.
      if(roots.some(low=>{
        const ratio=2**((p-low)/12),h=Math.round(ratio);
        if(h<2||h>12||Math.abs(12*Math.log2(ratio/h))>.45)return false;
        if(h===2&&sources.has(p)&&!peaks.has(low+19)&&!peaks.has(low+24))return false;
        const extra=h<=3&&db>=at(low)-4&&db<=at(low)+9&&
          (h===2&&octave||second>=db-(h===2?4:6));
        return !extra;
      }))continue;
      roots.push(p);
      if(tone&&(now-tone.last<(tone.on ? .11 : .055)||tone.last===this.previous&&now-tone.last<=.18)){
        tone.last=now;tone.db=db;
        if(peaks.has(p))tone.fundamental=now;
        if(now-tone.first>=.075)tone.on=true;
      }else if(peaks.has(p)||deep)this.tones.set(p,{first:now,last:now,fundamental:now,db,on:false});
    }
    this.previous=now;
    const audible=[];
    for(const [p,tone] of this.tones){
      if(now-tone.last>(tone.on ? .10 : .05))this.tones.delete(p);
      else if(tone.on)audible.push(p);
    }
    audible.sort((a,b)=>this.tones.get(b).db-this.tones.get(a).db);
    // The small staff normally follows the independent pitch estimate.
    // Once a bass attack is confirmed, label its ringing second partial
    // with the played pitch. Leave unrelated and unmatched notes visible.
    for(const p of feedback?.bass||[]){
      const index=audible.indexOf(p+12);
      if(index<0)continue;
      audible.splice(index,1);
      if(!audible.includes(p))audible.unshift(p);
      if(feedback.pitches.includes(p+24)&&at(p+24)>=strongest-16&&!audible.includes(p+24))
        audible.unshift(p+24);
    }
    const next=audible.slice(0,8).sort((a,b)=>a-b);
    if(next.length!==this.pitches.length||next.some((p,i)=>p!==this.pitches[i]))this.pitches=next;
  }
}

export class MicrophonePractice{
  chordRule='all';
  constructor(player){this.player=player;this.hand='both';this.sensitivity='auto';this.floor=-72;this.status='停止中';this.level=0;this.db=-Infinity;this.detected=[];this.heldNotes=[];this.pending=false;this.monitor=new LivePitchTracker();}
  get adaptive(){return this.sensitivity==='auto'||this.sensitivity==='far';}
  get boost(){return this.adaptive&&this.stream?this.filter.gain:0;}
  readPitches(){
    const peaks=new Map();
    const sources=spectralPitches(this.spectrum,this.player.ctx.sampleRate,this.analyser.fftSize,this.floor,peaks,this.adaptive?this.filter:null);
    return {peaks,sources};
  }
  async open(generation,standard=false){
    const p=this.player;
    if(!navigator.mediaDevices?.getUserMedia)throw Error('マイク入力に対応したSafariで、HTTPSのアプリを開いてください。');
    this.pending=true;this.problem='';this.status='マイクの許可を待っています';p.signal('change');
    let stream;
    const request=audio=>navigator.mediaDevices.getUserMedia({audio,video:false});
    try{
      try{stream=await request(standard?true:{echoCancellation:false,noiseSuppression:false,autoGainControl:false});}
      catch(e){
        if(generation!==p.generation)return false;
        if(standard||!['OverconstrainedError','NotReadableError'].includes(e.name))throw e;
        stream=await request(true);
      }
    }catch(e){
      if(generation!==p.generation)return false;
      throw Error(e.name==='NotAllowedError'?'マイクの使用が許可されていません。端末やブラウザのマイク設定を確認してください。':e.name==='NotFoundError'?'マイクが見つかりません。接続を確認してください。':'マイクを開始できませんでした。ほかの録音アプリを閉じて、もう一度お試しください。');
    }finally{if(generation===p.generation)this.pending=false;}
    if(generation!==p.generation){stream.getTracks().forEach(t=>t.stop());return false;}
    this.stream=stream;
    try{
      this.track=stream.getAudioTracks()[0];
      if(stream.active===false||this.track?.readyState==='ended')throw Error('マイクの接続が切れました。再接続してください。');
      this.source=p.ctx.createMediaStreamSource(stream);this.analyser=p.ctx.createAnalyser();
      this.analyser.fftSize=p.ctx.sampleRate>64000?16384:8192;this.analyser.smoothingTimeConstant=0;
      this.input=new PianoInput(p.ctx.sampleRate,this.analyser.fftSize);
      this.filter=new InputSensitivity(p.ctx.sampleRate,this.analyser.fftSize);
      this.source.connect(this.analyser);
      // Keep the graph rendering even without piano playback. The mic
      // branch has zero gain before it reaches the audio destination.
      if(this.analyser.connect){
        this.sink=p.ctx.createGain();this.sink.gain.value=0;
        this.analyser.connect(this.sink);this.sink.connect(p.ctx.destination);
      }
      this.spectrum=new Float32Array(this.analyser.frequencyBinCount);
      this.wave=new Float32Array(this.analyser.fftSize);
      this.lastAudio=p.ctx.currentTime;this.clockAt=this.signalAt=this.peakAt=performance.now();
      this.inputState='接続中';
      this.track?.addEventListener('ended',()=>{
        if(this.stream===stream)p.micFailed('マイクの接続が切れました。もう一度開始してください。');
      });
      return true;
    }catch(e){this.close();throw e;}
  }
  // Read the same input used by the note detector, including during
  // count-in and testing. The display scale never changes pitch matching.
  sample(){
    const now=performance.now(),ctx=this.player.ctx;
    if(ctx.currentTime!==this.lastAudio){this.clockAt=now;this.lastAudio=ctx.currentTime;}
    const muted=this.track?.muted||this.track?.enabled===false;
    const stalled=now-this.clockAt>1200;
    if(muted||stalled){
      this.level=0;this.db=-Infinity;this.monitor.clear();
      this.inputState=muted?'マイク一時停止':'音声停止';
      this.spectrum.fill(-Infinity);
      return false;
    }
    this.analyser.getFloatFrequencyData(this.spectrum);
    // Request a full window and meter its most recent samples. A short
    // destination buffer can give only the oldest part of the FFT window.
    let energy=0;
    if(this.wave&&this.analyser.getFloatTimeDomainData){
      try{this.analyser.getFloatTimeDomainData(this.wave);}
      catch{this.wave=null;}
      if(this.wave)for(let i=this.wave.length-2048;i<this.wave.length;i++)energy+=this.wave[i]*this.wave[i];
    }
    let db=energy>0?10*Math.log10(energy/2048):-Infinity;
    if(!Number.isFinite(db)){
      for(const v of this.spectrum)if(v>db&&Number.isFinite(v))db=v;
    }
    this.floor=this.adaptive?this.filter.update(this.spectrum,ctx.currentTime,this.sensitivity):Number(this.sensitivity);
    const faint=this.adaptive&&this.filter.currentPeak>=this.floor&&Number.isFinite(db);
    if(db>-90||faint)this.signalAt=now;
    // Hold a brief keystroke for 100 ms, then decay at 80 dB/second.
    const fall=Math.max(0,now-this.peakAt-100)*.08;
    this.db=Math.max(db,this.db-fall);
    if(db===this.db)this.peakAt=now;
    else if(fall>0)this.peakAt=now-100;
    this.level=Math.max(faint ? .01 : 0,Math.min(1,(this.db+90)/80));
    this.inputState=now-this.signalAt>2500?'入力なし':this.level>0?'入力あり':'入力待ち';
    if(this.player.testing){
      const {peaks,sources}=this.readPitches();
      this.monitor.update(sources,peaks,ctx.currentTime,this.floor);
    }
    return true;
  }
  get needsReconnect(){return !!this.stream&&['入力なし','マイク一時停止','音声停止'].includes(this.inputState);}
  begin(withCountIn=true){
    const p=this.player,now=p.ctx.currentTime;
    this.feedback=null;this.heldNotes=[];this.detected=[];this.monitor.clear();
    this.clock=new WaitClock(practiceTargets(p.practiceNotes,this.hand).filter(g=>g.t>=(p.loopStart??0)-.002),p.end,p.loopStart);
    const plan=withCountIn?countInPlan(p.countInBars,p.rate,p.timingAt(p.base),p.metronome):null;
    this.plan=plan?{...plan,start:now+.06}:null;this.start=now+.06+(plan?.duration||0);
    if(plan)for(let i=0;i<plan.totalBeats;i++)p.countClick(this.plan.start+i*plan.beatSeconds,i%plan.beats===0);
    this.clock.reset(p.base,this.start,p.rate);this.matcher=new AttackMatcher();this.armedTarget=null;
    p.resetBeats(p.base);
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
    const bass=pitches.filter(p=>this.input.bassAttacks.get(p)?.seen===now);
    this.feedback={target,pitches,bass,notes:target.notes.filter(n=>this.matcher.hits.has(n[2])),complete,until:now+.55};
  }
  countInState(){
    const p=this.plan,now=this.player.ctx.currentTime;if(!p||now>=this.start)return null;
    const i=Math.max(0,Math.min(p.totalBeats-1,Math.floor((now-p.start)/p.beatSeconds)));return {...p,beat:i%p.beats+1,bar:Math.floor(i/p.beats)+1};
  }
  tick(){
    const p=this.player,now=p.ctx.currentTime;if(!this.analyser)return;
    // Allow a click at the waiting chord once, but never click past it.
    if(p.metronome)p.scheduleBeats(this.clock.base,this.clock.anchor,now,now+.045,(this.clock.target?.t??p.end)+.002);
    if(!this.sample()){
      this.detected=[];this.heldNotes=[];this.feedback=null;
      this.input.nextAttack(now);this.matcher.attacks.clear();this.armedTarget=null;
      return;
    }
    if(now<this.start-.15)return;
    const target=now>=this.start?this.clock.target:null;
    const {peaks,sources}=this.readPitches();
    const frame=this.input.listen(this.spectrum,peaks,sources,target,now,this.floor,this.hand);
    if(now<this.start)return;
    const {levels}=frame;
    if(this.chordRule==='any'&&target?.pitches.length>1&&levels.size){
      // Use relative levels so soft notes in a quiet room still count.
      // A verified bass attack already carries its tracked octave level.
      const noise=this.adaptive&&sources.size>4?this.filter.noise+38:-Infinity;
      frame.soloFloor=10**(Math.max(noise,Math.max(...peaks.values())-14)/20);
    }
    this.detected=target?target.pitches.filter(pitch=>levels.has(pitch)):[];
    // Tempo moves the cursor between attacks. The next written attack is
    // eligible immediately, including after a whole note played briefly.
    if(target!==this.armedTarget){this.matcher.arm(target,now);this.armedTarget=target;}
    const matched=this.matcher.feed(levels,now,frame,this.chordRule);
    if(this.feedback?.complete&&now>this.feedback.until)this.feedback=null;
    if(target){
      this.status=now<this.readyAt?'マイクを準備中':this.position()<target.t-.002?'次の音を弾いてください':'この音を弾くまで待っています';
      if(now>=this.readyAt){
        this.showHits(target,now,matched);
        if(matched){
          // The verification interval is already part of the performance.
          // Don't add it to every beat, especially in a run of short notes.
          // Unplayed chord tones have no onset and must never be carried
          // forward as sustained keys or highlighted in the score.
          const pitches=[...this.matcher.hits];
          const onset=Math.min(...pitches.map(k=>this.matcher.stable.get(k)));
          this.input.consume({pitches,notes:target.notes},now);
          this.clock.accept(Math.max(onset,now-.22));this.matcher.attacks.clear();this.status='OK';
        }
        else if(this.matched.length){
          // Show an early partial chord at its own column and wait there.
          if(this.position()<target.t){this.clock.base=target.t;this.clock.anchor=now;}
          this.status=`${this.matched.length} / ${target.pitches.length} 音一致`;
        }
      }
    }else this.status='次の音へ進んでいます';
    this.monitor.update(sources,peaks,now,this.floor,this.feedback);
    this.updateHeld(now);
    if(this.position()>=p.end-.002){
      if(p.loopStart!==null){p.base=p.loopStart;this.begin(false);}
      else{p.pause();p.base=p.duration;p.signal('ended');p.signal('change');}
    }
  }
  skip(){if(this.player.playing&&this.clock?.target){const now=this.player.ctx.currentTime;this.feedback=null;this.input.nextAttack(now);this.clock.accept(now);this.matcher.attacks.clear();this.player.signal('tick');}}
  close(){
    this.heldNotes=[];this.monitor.clear();this.filter=null;
    this.sink?.disconnect();this.sink=null;this.track=null;this.pending=false;
    this.db=-Infinity;this.inputState='';this.problem='';this.wave=null;this.spectrum=null;
    const stream=this.stream;this.stream=null;stream?.getTracks().forEach(t=>t.stop());this.source?.disconnect();this.analyser?.disconnect();this.source=null;this.analyser=null;this.input=null;this.level=0;this.detected=[];this.feedback=null;this.status='停止中';this.plan=null;this.clock=null;this.matcher=null;
  }
}
