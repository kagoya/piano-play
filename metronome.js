import { strikes } from './metronome-samples.js';
import { beatPattern } from './count-in.js';

// Visits follow playback order, including returns to an earlier printed bar.
// Anchor every bar separately. Short pickups and cut-off endings get no extra beats.
export function beatTrack(visits,timing,duration,initialTempo) {
  const track=[];
  const fallback={beats:4,unit:4,bpm:initialTempo||120};
  const add=(start,end,pattern,quarters)=>{
    const count=quarters>0?Math.ceil(quarters/pattern.length):pattern.count;
    for(let i=0;i<count;i++){
      const t=start+i*pattern.seconds;
      if(t>=end-.002)break;
      track.push([t,i===0]);
    }
  };
  if(visits.length){
    for(const v of visits){
      const meter=timing[v.measure-1]||fallback;
      add(v.t,Math.min(v.end,duration),beatPattern(meter),meter.quarters);
    }
  }else{
    // Older libraries may have no time-to-page map.
    for(let start=0,i=0;start<duration;i++){
      const pattern=beatPattern(timing[Math.min(i,timing.length-1)]||fallback);
      add(start,duration,pattern);
      start+=pattern.seconds*pattern.count;
    }
  }
  return track;
}

// One pulse is the tempo-mark unit, not necessarily a quarter note.
export function practicePulse(timing,rate=1) {
  const pattern=beatPattern(timing);
  return {bpm:60*rate/pattern.seconds,count:pattern.count};
}

export const toneNames={bell:'ベルとクリック',digital:'電子ピアノ風',wood:'木の音'};
const hz=24000;
const sounds=new Map();
function pcm(name) {
  const bytes=atob(strikes[name]), samples=new Float32Array(bytes.length/2);
  for(let i=0;i<samples.length;i++){
    const v=bytes.charCodeAt(2*i) | bytes.charCodeAt(2*i+1)<<8;
    samples[i]=(v>=32768?v-65536:v)/32768;
  }
  return samples;
}
function digital(accent) {
  // A brief, clean two-pitch pulse with a fast attack and a soft key-off.
  const out=new Float32Array(Math.round(hz*.047)),freq=accent?1568:1046.5;
  for(let i=0;i<out.length;i++){
    const t=i/hz,phase=2*Math.PI*freq*t;
    const env=Math.min(1,t/.00055)*Math.exp(-t/.013)*Math.min(1,(out.length-i)/(.01*hz));
    out[i]=env*(Math.sin(phase)+.14*Math.sin(phase*2)+.055*Math.sin(phase*3))*(accent?.64:.48);
  }
  return out;
}
function soundPair(tone) {
  if(!sounds.has(tone)){
    let pair;
    if(tone==='digital')pair=[digital(false),digital(true)];
    else if(tone==='wood')pair=[pcm('low').map(x=>x*.64),pcm('high').map(x=>x*.88)];
    else {
      const click=pcm('tick'),bell=pcm('bell');
      pair=[click.map(x=>x*.94),bell.map((x,i)=>x*.235+(click[i]||0)*.75)];
    }
    sounds.set(tone,pair);
  }
  return sounds.get(tone);
}
export function metronomeBuffers(ctx,mic=false,tone='bell') {
  return soundPair(tone).map(samples=>{
    const buffer=ctx.createBuffer(1,samples.length,hz);
    const data=buffer.getChannelData(0);
    if(mic)for(let i=0;i<samples.length;i++)data[i]=samples[i]*.45;
    else data.set(samples);
    return buffer;
  });
}

// Keep the independent clock out of the note scheduler. A whole bar loops
// on the audio thread even while face detection or engraving occupies the UI.
export function loopBuffer(ctx,{bpm,count,tone}) {
  const beats=count||1, pair=soundPair(tone);
  const frames=Math.round(hz*60*beats/bpm);
  const buffer=ctx.createBuffer(1,frames,hz),data=buffer.getChannelData(0);
  for(let i=0;i<beats;i++){
    const sound=pair[Number(count>0&&i===0)];
    const first=Math.round(frames*i/beats);
    // Fold the bell tail across short bars instead of chopping it at the seam.
    for(let k=0;k<sound.length;k++)data[(first+k)%frames]+=sound[k];
  }
  return buffer;
}

export class StandaloneMetronome {
  constructor(notify){
    this.notify=notify;this.source=null;this.pending=false;this.revision=0;
  }
  get active(){return this.pending||!!this.source;}
  async start(ctx,output,options){
    if(this.active)return;
    const rev=++this.revision;
    this.ctx=ctx;this.output=output;this.options=options;this.pending=true;
    let timeout;
    try{
      // Resume directly in the tap handler (required by mobile browsers).
      const resume=ctx.resume();
      this.notify();
      await Promise.race([resume,new Promise((_,reject)=>{
        timeout=setTimeout(()=>reject(Error('メトロノームを開始できません。もう一度タップしてください。')),4000);
      })]);
      if(this.revision!==rev)return;
      if(ctx.state!=='running')throw Error('音声を開始できません。もう一度タップしてください。');
      this.pending=false;
      this.replace(this.options);
    }catch(e){
      if(this.revision!==rev)return;
      this.stop();
      throw e;
    }finally{clearTimeout(timeout);}
  }
  replace(options){
    const ctx=this.ctx,old=this.source;
    const fresh=ctx.createBufferSource();
    fresh.buffer=loopBuffer(ctx,options);fresh.loop=true;
    fresh.connect(this.output);
    const span=fresh.buffer.length/hz/(options.count||1);
    const start=ctx.currentTime+.015;
    // Changes keep the current beat's phase. In particular, repeated taps on
    // +/− must not generate an extra downbeat or pitch-shift the click.
    const elapsed=old?Math.max(0,(start-this.anchor)/this.span):0;
    const phase=elapsed%(options.count||1);
    fresh.start(start,phase*span);
    if(old)old.stop(start);
    fresh.onended=()=>fresh.disconnect();
    this.source=fresh;this.span=span;this.anchor=start-phase*span;
    this.options=options;this.notify();
  }
  configure(options){
    if(this.pending)this.options=options;
    else if(this.source&&['count','bpm','tone'].some(k=>this.options[k]!==options[k]))this.replace(options);
  }
  get beat(){
    if(!this.source)return 0;
    return 1+Math.floor(Math.max(0,this.ctx.currentTime-this.anchor)/this.span)%(this.options.count||1);
  }
  stop(){
    if(!this.active)return;
    this.revision++;this.pending=false;
    if(this.source){this.source.stop();this.source.disconnect();this.source=null;}
    this.ctx=null;this.output=null;this.notify();
  }
}
