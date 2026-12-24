// Recorded grand piano. Practice speed changes the musical clock, not pitch.
import { PianoSamples } from './piano-samples.js';
import { countInPlan } from './count-in.js';
import { beatTrack, metronomeBuffers, StandaloneMetronome } from './metronome.js';
import { MicrophonePractice,practiceTargets } from './mic-wait.js';
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export function lowerBound(notes, value) {
  let lo = 0, hi = notes.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (notes[mid][0] < value) lo = mid + 1; else hi = mid; }
  return lo;
}
export function clockPosition(base, elapsed, rate, end, loopStart = null) {
  const raw = base + Math.max(0, elapsed) * rate;
  if (loopStart !== null && end > loopStart && raw >= end) return loopStart + (raw - end) % (end - loopStart);
  return Math.min(end, raw);
}
export function measureStartAt(visits,position){
  let lo=0,hi=visits.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(visits[mid].t<=position+.000001)lo=mid+1;else hi=mid;}
  return visits[Math.max(0,lo-1)]?.t||0;
}
export class PianoPlayer extends EventTarget {
  constructor() {
    super(); this.notes = []; this.duration = 0; this.rate = 1; this.mode = 'off'; this.a = 0; this.b = 0;
    this.playing = false; this.base = 0; this.anchor = 0; this.voices = new Set(); this.volume = .7; this.muted = [false, false]; this.generation = 0;
    this.samples = new PianoSamples();
    this.countInBars=0;this.countPlan=null;this.measureTiming=[];this.measureVisits=[];
    this.tone='bell';this.clickVolume=.72;
    this.standalone=new StandaloneMetronome(()=>this.signal('pulsechange'));
    this.metronome=false;this.beats=[];this.beatCursor=0;
    this.waitMode=false;this.waitPractice=new MicrophonePractice(this);this.testing=false;
  }
  signal(type) { this.dispatchEvent(new Event(type)); }
  load(data,measureTiming=[],practiceNotes=data.notes) {
    this.standalone.stop();
    this.practiceNotes=practiceNotes;
    // Keep both written hands for individual practice and key highlights.
    // In two-hand playback a shared key sounds once, for the longer duration.
    this.sharedKeys = new WeakMap();
    const atPitch = new Map();
    for (const n of data.notes) {
      const prev = atPitch.get(n[2]);
      if (prev && prev[0] === n[0] && prev[4] !== n[4]) {
        const [keep, other] = prev[1] >= n[1] ? [prev, n] : [n, prev];
        this.sharedKeys.set(other, keep[4]);
      }
      atPitch.set(n[2], n);
    }
    this.pause(); this.notes = data.notes; this.duration = data.duration; this.base = 0; this.a = 0; this.b = this.duration; this.mode = 'off'; this.measureTiming=measureTiming;this.measureVisits=data.tracking?.measures||[];this.initialTempo=data.tempo||120;
    this.beats=beatTrack(this.measureVisits,measureTiming,this.duration,this.initialTempo);
    this.signal('change');
  }
  get end() { return this.mode === 'ab' ? this.b : this.duration; }
  get loopStart() { return this.mode === 'ab' ? this.a : this.mode === 'all' ? 0 : null; }
  get position() { return this.playing ? this.waitMode?this.waitPractice.position():clockPosition(this.base, this.ctx.currentTime - this.anchor, this.rate, this.end, this.loopStart) : this.base; }
  measureStart(position=this.position){return measureStartAt(this.measureVisits,position);}
  timingAt(position) {
    let lo=0,hi=this.measureVisits.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(this.measureVisits[mid].t<=position)lo=mid+1;else hi=mid;}
    const measure=this.measureVisits[Math.max(0,lo-1)]?.measure||1;
    return this.measureTiming[measure-1]||{beats:4,unit:4,bpm:this.initialTempo||120};
  }
  get countInState() {
    if(this.playing&&this.waitMode)return this.waitPractice.countInState();
    const plan=this.countPlan;if(!this.playing||!plan||this.ctx.currentTime>=this.anchor)return null;
    const index=clamp(Math.floor((this.ctx.currentTime-plan.start)/plan.beatSeconds),0,plan.totalBeats-1);
    return {...plan,beat:index%plan.beats+1,bar:Math.floor(index/plan.beats)+1};
  }
  setCountIn(bars) {
    const counting=!!this.countInState;this.countInBars=[1,2].includes(Number(bars))?Number(bars):0;
    if(counting)this.reanchor(this.position);else this.signal('change');
  }
  async startStandalone(options){
    if(this.standalone.active)return;
    // No sample loading, camera request, microphone or transport advance.
    this.pause();
    this.ensureAudio();
    await this.standalone.start(this.ctx,this.clickBus,options);
  }
  setClickVolume(value){
    this.clickVolume=clamp(value,0,1);
    if(this.clickBus)this.clickBus.gain.setTargetAtTime(this.clickVolume*.63,this.ctx.currentTime,.012);
  }
  setMetronome(on){
    this.metronome=!!on;
    if(!on){
      // Cancel even a strike queued ahead of the playhead. Keep the piano
      // and any explicitly requested count-in running uninterrupted.
      for(const voice of this.voices)if(voice.beat){
        voice.source.stop();voice.source.disconnect();this.voices.delete(voice);
      }
    }else if(this.playing){
      const nextCycle=!this.waitMode&&this.cycleTime>this.ctx.currentTime;
      this.resetBeats(nextCycle?this.cyclePosition:this.position);
      if(!this.waitMode)this.schedule();
    }
    this.signal('change');
  }
  resetBeats(position){
    this.beatCursor=lowerBound(this.beats,position-.000001);
  }
  scheduleBeats(base,anchor,now,horizon,limit=this.end){
    if(!this.metronome)return;
    while(this.beatCursor<this.beats.length){
      const [t,accent]=this.beats[this.beatCursor];
      const when=anchor+(t-base)/this.rate;
      if(t>=limit||t>=this.end-.000001||when>horizon)break;
      if(when>=now-.045)this.countClick(Math.max(now,when),accent,true);
      this.beatCursor++;
    }
  }
  armTimeline(withCountIn) {
    const start=this.ctx.currentTime+.06,plan=withCountIn?countInPlan(this.countInBars,this.rate,this.timingAt(this.base),this.metronome):null;
    this.countPlan=plan?{...plan,start}:null;this.anchor=start+(plan?.duration||0);
    if(plan)for(let i=0;i<plan.totalBeats;i++)this.countClick(start+i*plan.beatSeconds,i%plan.beats===0);
    this.prepareCycle(this.base,this.anchor);this.schedule();
  }
  countClick(when,accent,beat=false) {
    const key=this.tone+(this.waitMode?'Practice':'Play');
    const buffers=this.strikes[key]??=metronomeBuffers(this.ctx,this.waitMode,this.tone);
    const source=this.ctx.createBufferSource();source.buffer=buffers[accent?1:0];source.connect(this.clickBus||this.master);
    const voice={source,beat};this.voices.add(voice);source.onended=()=>{this.voices.delete(voice);source.disconnect();};source.start(when);
  }
  ensureAudio() {
    if (this.ctx&&this.ctx.state!=='closed') return;
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) throw new Error('このブラウザでは音声再生に対応していません。Safariの最新版でお試しください。');
    this.ctx = new AC({ latencyHint: 'interactive' });
    this.strikes={};
    const compressor = this.ctx.createDynamicsCompressor(); compressor.threshold.value = -15; compressor.knee.value = 18; compressor.ratio.value = 4; compressor.attack.value = .008; compressor.release.value = .18; compressor.connect(this.ctx.destination);
    this.master = this.ctx.createGain(); this.master.gain.value = this.volume * .6; this.master.connect(compressor);
    this.clickBus=this.ctx.createGain();this.clickBus.gain.value=this.clickVolume*.63;this.clickBus.connect(compressor);
    this.hands = [this.ctx.createGain(), this.ctx.createGain()];
    this.hands.forEach((g, i) => { g.gain.value = this.muted[i] ? 0 : 1; g.connect(this.master); });
    const ctx=this.ctx;
    ctx.addEventListener('statechange', () => {
      if(ctx!==this.ctx||!['suspended','interrupted','closed'].includes(ctx.state))return;
      if(this.standalone.source){
        this.standalone.stop();this.signal('pulseinterrupted');return;
      }
      if(!this.playing&&!this.testing)return;
      if(this.waitMode)this.micFailed('マイク入力が中断されました。もう一度開始してください。');
      else{this.pause();this.signal('interrupted');}
    });
  }
  discardAudio(){
    this.standalone.stop();
    const old=this.ctx;this.ctx=null;this.master=null;this.hands=null;this.clickBus=null;
    if(old&&old.state!=='closed')old.close?.()?.catch(()=>{});
  }
  micFailed(message){
    this.pause();this.discardAudio();this.waitPractice.problem=message;
    this.signal('micerror');this.signal('change');
  }
  async connectMic(gen,standard){
    const ctx=this.ctx;
    // Start both requests inside the tap handler. A permission prompt can
    // interrupt the audio session, so verify the context after it returns.
    ctx.resume().catch(()=>{});
    let timeout;
    try{
      if(!await this.waitPractice.open(gen,standard))return false;
      if(ctx.state!=='running'){
        await Promise.race([ctx.resume(),new Promise((_,reject)=>{
          timeout=setTimeout(()=>reject(Error('音声の開始がタイムアウトしました。再接続してください。')),3500);
        })]);
      }
      if(gen!==this.generation)return false;
      if(ctx.state!=='running')throw Error('音声を開始できません。再接続してください。');
      return true;
    }catch(e){
      if(gen!==this.generation)return false;
      this.micFailed(e.message);throw e;
    }finally{clearTimeout(timeout);}
  }
  async testMic(standard=false){
    if(this.playing||this.testing||!this.waitMode||this.waitPractice.pending)return;
    this.standalone.stop();
    this.ensureAudio();const gen=++this.generation;
    if(!await this.connectMic(gen,standard)||gen!==this.generation)return;
    this.testing=true;this.waitPractice.status='マイクテスト中';
    this.testTimer=setTimeout(()=>{if(this.testing&&this.generation===gen)this.pause();},20000);
    const frame=()=>{
      if(!this.testing||gen!==this.generation)return;
      this.waitPractice.sample();this.signal('meter');
      this.raf=requestAnimationFrame(frame);
    };
    this.signal('change');frame();
  }
  async reconnectMic(){
    const practicing=this.playing;
    this.pause();this.discardAudio();
    if(practicing)return this.play(true);
    return this.testMic(true);
  }
  async play(standard=false) {
    if (this.playing || !this.notes.length || this.waitPractice.pending) return;
    if(this.waitMode&&!practiceTargets(this.practiceNotes,this.waitPractice.hand).length)throw Error('選んだ手の音符がありません。練習する手を変更してください。');
    this.standalone.stop();
    this.ensureAudio(); const gen = ++this.generation;
    if(this.waitMode){
      if(this.testing){
        this.testing=false;clearTimeout(this.testTimer);cancelAnimationFrame(this.raf);
      }else if(!await this.connectMic(gen,standard)||gen!==this.generation)return;
    }else{
    await this.ctx.resume();
    if (gen !== this.generation) return;
    this.signal('loading');
    await this.samples.prepare(this.ctx, this.notes);
    if (gen !== this.generation) return;
    await this.ctx.resume();
    if (gen !== this.generation) return;
    if (this.ctx.state !== 'running') throw new Error('音声を開始できませんでした。もう一度「再生」を押してください。');
    }
    if (this.base >= this.end - .01 || (this.mode === 'ab' && this.base < this.a)) this.base = this.loopStart ?? 0;
    // Count-in always leads to a bar boundary, including after pause or seek.
    if(this.countInBars){
      if(this.mode==='ab')this.a=this.measureStart(this.a);
      this.base=this.measureStart(this.base);
    }
    this.playing = true;
    if(this.waitMode)this.waitPractice.begin(true);else{this.armTimeline(true);this.timer = setInterval(() => this.schedule(), 25);}
    const frame = () => {
      if (!this.playing) return;
      if(this.waitMode){this.waitPractice.tick();if(!this.playing)return;}
      if (!this.waitMode&&this.loopStart === null && this.ctx.currentTime >= this.anchor + (this.duration - this.base) / this.rate) {
        this.pause(); this.base = this.duration; this.signal('ended'); this.signal('change'); return;
      }
      this.signal('tick'); this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame); this.signal('change');
  }
  prepareCycle(position, audioTime) {
    this.resetBeats(position);
    this.cyclePosition = position; this.cycleTime = audioTime; this.cursor = lowerBound(this.notes, position);
    for (let i = 0; i < this.cursor; i++) {
      const note = this.notes[i];
      if (note[0] + note[1] > position) this.sound(note, audioTime, (Math.min(note[0] + note[1], this.end) - position) / this.rate);
    }
  }
  schedule() {
    if (this.waitMode||!this.playing || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime, horizon = now + .15;
    this.scheduleBeats(this.cyclePosition,this.cycleTime,now,horizon);
    for (let guard = 0; guard < 2000; guard++) {
      const boundary = this.cycleTime + (this.end - this.cyclePosition) / this.rate;
      const n = this.notes[this.cursor];
      if (!n || n[0] >= this.end) {
        if (this.loopStart !== null && boundary <= horizon) {
          this.prepareCycle(this.loopStart,boundary);
          this.scheduleBeats(this.cyclePosition,this.cycleTime,now,horizon);
          continue;
        }
        break;
      }
      const when = this.cycleTime + (n[0] - this.cyclePosition) / this.rate;
      if (when > horizon) break;
      const duration = (Math.min(n[0] + n[1], this.end) - n[0]) / this.rate;
      // Late events after a stalled tab are skipped instead of played as a burst.
      if (when + duration > now && when >= now - .08) this.sound(n, Math.max(now, when), Math.max(.005, duration - Math.max(0, now - when)));
      this.cursor++;
    }
  }
  sound(note, when, duration) {
    const otherHand = this.sharedKeys?.get(note);
    if (duration <= 0 || (otherHand !== undefined && !this.muted[otherHand])) return;
    const ctx = this.ctx, start = Math.max(ctx.currentTime, when), length = Math.max(.01, duration), end = start + length;
    const sample = this.samples.forNote(note[2]), source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = sample.buffer; source.playbackRate.value = sample.rate;
    source.connect(gain); gain.connect(this.hands[note[4] === 0 ? 0 : 1]);
    const velocity = Math.pow(note[3] / 127, 1.3), release = .22 + clamp((72-note[2])/90,0,.22);
    // The recording supplies attack and natural decay; damp only at key release.
    gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(velocity,start+.003);
    gain.gain.setValueAtTime(velocity,end);gain.gain.exponentialRampToValueAtTime(.0001,end+release);
    const voice={source,gain};this.voices.add(voice);
    source.onended=()=>{this.voices.delete(voice);source.disconnect();gain.disconnect();};
    source.start(start);source.stop(end+release+.02);
  }
  stopVoices() {
    for (const v of this.voices) {
      try { v.source.stop(); v.gain?.disconnect(); } catch {}
    }
    this.voices.clear();
  }
  pause() {
    if (this.playing) this.base = this.position;
    this.playing = false;this.testing=false;clearTimeout(this.testTimer);
    this.waitPractice.close();this.countPlan=null;this.generation++; clearInterval(this.timer); cancelAnimationFrame(this.raf); this.stopVoices(); this.signal('change');
  }
  // Start a fresh bar without releasing the active mic or scheduling a
  // second playback loop. Count in again even when already playing.
  restartBar(position) {
    if(this.mode==='ab' && (position<this.a || position>=this.b))this.mode='off';
    this.reanchor(position,true);
  }
  reanchor(position,counting=!!this.countInState) {
    this.base = clamp(position, 0, this.duration);
    if (this.playing) { this.stopVoices();if(this.waitMode)this.waitPractice.begin(counting);else this.armTimeline(counting); }
    this.signal('change');
  }
  seek(position) {
    let next = clamp(position, 0, this.duration);
    if (this.mode === 'ab' && (next < this.a || next >= this.b) && this.playing) next = this.a;
    this.reanchor(next);
  }
  setRate(rate) { const position = this.position; this.rate = clamp(rate, .5, 2); this.reanchor(position); }
  setLoop(mode, a = this.a, b = this.b) {
    const position = this.position; this.a = clamp(a, 0, Math.max(0, this.duration - .5)); this.b = clamp(b, this.a + .5, this.duration); this.mode = mode;
    this.reanchor(mode === 'ab' && this.playing && (position < this.a || position >= this.b) ? this.a : position);
  }
  setVolume(value) { this.volume = clamp(value, 0, 1); if (this.master) this.master.gain.setTargetAtTime(this.volume * .6, this.ctx.currentTime, .02); }
  setWaitMode(on){this.pause();this.waitMode=!!on;this.signal('change');}
  setPracticeHand(hand){this.pause();this.waitPractice.hand=['right','left','both'].includes(hand)?hand:'right';this.signal('change');}
  mute(hand, value) { const i = hand === 'right' ? 0 : 1; this.muted[i] = value; if (this.hands) this.hands[i].gain.setTargetAtTime(value ? 0 : 1, this.ctx.currentTime, .015); }
}
