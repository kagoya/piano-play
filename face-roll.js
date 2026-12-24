import { visitAt, barLabel } from './follow.js';
import { countInPlan } from './count-in.js';
import { PianoRoll } from './piano-roll.js';

const el=id=>document.getElementById(id);

// The library stores bar boundaries in milliseconds, and MIDI onsets at
// higher precision. Use the same tolerance as rollNotes for sound and keys.
export function barNotes(notes,bars){
  return notes.map(n=>{
    const start=bars[visitAt(bars,n[0]+.0008)].t;
    return start>n[0]?[start,n[1]-(start-n[0]),...n.slice(2)]:n;
  });
}

// All indices are playback visits, even where the printed bar repeats.
// Only one subsequent bar may be authorized. No transport can run past it.
export class BarClock {
  constructor(bars,duration){
    this.bars=bars;this.duration=duration;this.index=0;
  }
  get last(){return this.index===this.bars.length-1;}
  get next(){return this.last?0:this.index+1;}
  get bar(){return this.bars[this.index];}
  get limit(){return this.last?this.duration:this.bars[this.index+1].t;}
  start(index,anchor,rate,offset=this.bars[index].t){
    this.index=index;this.anchor=anchor;this.rate=rate;this.offset=offset;
    this.deadline=anchor+(this.limit-offset)/rate;
    this.queued=false;this.waiting=false;this.position=offset;
  }
  reserve(){
    if(this.waiting||this.queued)return false;
    this.queued=true;return true;
  }
  tick(now){
    if(this.waiting)return;
    if(now>=this.deadline&&this.queued)this.start(this.next,this.deadline,this.rate);
    if(now>=this.deadline){
      this.waiting=true;
      // Keep the playhead on the completed bar, not the first note of the next.
      this.position=Math.max(this.bar.t,this.limit-.00001);
    }else this.position=this.offset+Math.max(0,now-this.anchor)*this.rate;
  }
}

// Face reading owns a separate clock. The normal transport and microphone
// remain paused. Reuse the decoded samples, Web Audio output and roll renderer.
export class FaceRoll {
  constructor({player,roll,split,annotations,store,scoreView}){
    this.scoreView=scoreView;this.audio=player;this.original=roll;this.annotations=annotations;this.store=store;
    const root=roll.root.cloneNode(true);
    root.id='faceRoll';
    el('faceReader').prepend(root);
    this.view=new PianoRoll(root,split,this,{local:true});
    this.active=false;this.session=0;
    this.soundOn=store.get('facePiano',true)!==false;
    this.speed=el('faceSpeed');
    this.speed.replaceChildren(...Array.from(el('speed').options,o=>o.cloneNode(true)));
    this.speed.addEventListener('change',()=>{
      if(!this.ready)return;
      this.sync();
      this.rate=Number(this.speed.value);
      this.store.set('faceSpeed',this.rate);
      if(this.playing){
        const {index,position,queued}=this.clock;
        this.play(index,!!this.countInState,position);
        if(queued)this.move(1);
      }
    });
    el('facePiano').addEventListener('click',()=>{
      this.soundOn=!this.soundOn;this.store.set('facePiano',this.soundOn);
      this.sound();
    });
    el('faceReplay').addEventListener('click',()=>this.play(this.clock.index));
    el('faceStepState').addEventListener('click',()=>this.move(1));

  }
  get muted(){return this.audio.muted;}
  get loopStart(){return null;}
  get position(){return this.clock.position;}
  get waiting(){return this.clock.waiting;}
  get anchor(){return this.clock.anchor;}
  get now(){return this.ctx?this.ctx.currentTime:performance.now()/1000;}
  get bar(){return this.clock?.bar;}
  get last(){return this.clock.last;}
  sound(){
    const button=el('facePiano'),on=this.soundOn&&!!this.ctx;
    button.disabled=!this.ctx;
    button.setAttribute('aria-pressed',String(on));
    button.textContent=!this.ctx?'表示のみ':on?'ピアノ音 ON':'ピアノ音 OFF';
    button.title=this.ctx?'ピアノ音を切り替え':'音声を利用できないため、表示のみで練習します';
    if(this.ready)this.gateSound();
  }
  // Stop even a long tied note precisely at the last authorized boundary,
  // irrespective of camera inference or animation-frame delays.
  gateSound(){
    if(!this.ctx)return;
    const c=this.clock,now=this.now,volume=this.soundOn?this.audio.volume*.6:0;
    const gain=this.audio.master.gain;
    gain.cancelScheduledValues(now);
    const nextEnd=c.bars[c.next+1]?.t??this.end;
    const end=c.deadline+(c.queued?(nextEnd-c.bars[c.next].t)/this.rate:0);
    if(c.waiting||end<=now){gain.setValueAtTime(0,now);return;}
    gain.setValueAtTime(volume,now);
    gain.setValueAtTime(volume,Math.max(now,end-.005));
    gain.linearRampToValueAtTime(0,end);
  }
  async open(index,layout='roll',entryRate=null){
    const a=this.audio,bars=this.view.follower.measures,session=++this.session;
    this.active=true;this.ready=false;
    this.notes=barNotes(a.notes,bars);this.initialTempo=a.initialTempo;this.end=a.duration;
    this.speed.value=String(entryRate??this.store.get('faceSpeed',a.rate));
    if(this.speed.selectedIndex<0)this.speed.value=String(a.rate);
    this.rate=Number(this.speed.value);this.speed.disabled=true;
    this.clock=new BarClock(bars,a.duration);
    this.clock.start(index,0,this.rate);
    this.playing=false;this.ctx=null;this.countInState=null;
    this.preparing=true;
    if(layout==='roll'){
      this.view.load(this.original.pages,this.original.written);
      this.view.annotate(this.annotations);
      this.view.prepare();this.view.open();this.view.update(this.position);
    }else this.scoreView.open(this,layout);
    const state=el('faceStepState');
    state.disabled=true;state.textContent='準備中…';state.dataset.state='loading';
    el('facePiano').disabled=true;
    a.standalone.stop();
    try{
      a.ensureAudio();
      const ctx=a.ctx;
      // A camera permission prompt can interrupt the iOS audio session.
      // Avoid blocking visual practice if the browser never settles resume().
      let timeout;
      try{
        await Promise.race([
          Promise.all([ctx.resume(),a.samples.prepare(ctx,a.notes)]),
          new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('audio timeout')),5000);})
        ]);
      }finally{clearTimeout(timeout);}
      if(session!==this.session)return;
      if(ctx.state==='running')this.ctx=ctx;
    }catch{
      // Cameras can be used even on systems with no Web Audio support.
      if(session!==this.session)return;
    }
    this.sound();
    this.preparing=false;this.ready=true;this.speed.disabled=false;
    this.play(index,true);
  }
  restoreVolume(){
    if(!this.ctx||this.audio.ctx!==this.ctx||this.ctx.state==='closed')return;
    this.audio.master.gain.cancelScheduledValues(this.now);
    this.audio.setVolume(this.audio.volume);
  }
  close(){
    if(!this.active)return;
    this.session++;this.active=this.ready=this.playing=false;
    cancelAnimationFrame(this.frame);
    this.audio.stopVoices();
    this.restoreVolume();
    this.ctx=null;this.view.clear();this.scoreView.close();this.notes=null;
  }
  // Schedule just one authorized bar. A held note crosses a reserved boundary
  // on its original voice. Re-entering from a stop picks up any ongoing ties.
  schedule(index,at,from,continuing=false){
    if(!this.ctx)return;
    const end=this.clock.bars[index+1]?.t??this.end,a=this.audio;
    for(const n of this.notes){
      if(n[0]>=end)break;
      if(continuing&&n[0]<from)continue;
      const t=Math.max(n[0],from),duration=n[0]+n[1]-t;
      if(duration>0)a.sound(n,at+(t-from)/this.rate,duration/this.rate);
    }
    if(a.metronome)for(const [t,accent] of a.beats){
      if(t>=end)break;
      if(t>=from)a.countClick(at+(t-from)/this.rate,accent,true);
    }
  }
  play(index,count=false,offset=this.clock.bars[index].t){
    if(!this.ready)return;
    cancelAnimationFrame(this.frame);
    const a=this.audio;
    a.stopVoices();
    const start=this.now+.045;
    this.plan=count?countInPlan(a.countInBars,this.rate,a.timingAt(offset),a.metronome):null;
    if(this.plan&&this.ctx)for(let i=0;i<this.plan.totalBeats;i++){
      a.countClick(start+i*this.plan.beatSeconds,i%this.plan.beats===0);
    }
    this.clock.start(index,start+(this.plan?.duration||0),this.rate,offset);
    this.gateSound();
    this.schedule(index,this.anchor,offset);
    this.playing=true;
    const render=()=>{
      if(!this.active)return;
      this.sync();
      if(this.playing)this.frame=requestAnimationFrame(render);
    };
    render();
  }
  move(direction){
    if(!this.ready)return;
    this.sync();
    const c=this.clock;
    if(this.countInState)return;
    if(direction<0){this.play(Math.max(0,c.index-1));return;}
    if(c.waiting){this.play(c.next);return;}
    if(!c.reserve())return;
    this.gateSound();
    this.schedule(c.next,c.deadline,c.bars[c.next].t,!c.last);
    this.status();
  }
  sync(){
    if(!this.ready)return;
    if(this.ctx&&this.ctx.state!=='running'){
      // Keep the exact bar and reservation if iOS interrupts the audio clock.
      const old=this.now;
      this.audio.stopVoices();this.restoreVolume();
      this.ctx=null;
      const delta=this.now-old;
      this.clock.anchor+=delta;this.clock.deadline+=delta;
      this.sound();
    }
    if(this.playing){
      const now=this.now,c=this.clock;
      c.tick(now);
      if(c.waiting){
        this.playing=false;
        this.audio.stopVoices();
        cancelAnimationFrame(this.frame);
      }
      this.countInState=this.plan&&now<this.anchor?
        {beat:(this.plan.totalBeats-Math.min(this.plan.totalBeats,Math.ceil((this.anchor-now)/this.plan.beatSeconds)))%this.plan.beats+1}:null;
      if(!this.countInState)this.plan=null;
    }
    if(this.scoreView.active)this.scoreView.update();
    else this.view.update(this.position);
    this.status();
  }
  status(){
    const c=this.clock,b=el('faceStepState'),count=this.countInState;
    const dest=c.last?'最初へ':barLabel(c.bars[c.next])+'へ';
    const state=count?'count':c.waiting?'waiting':c.queued?'queued':'playing';
    const label=count?'カウント '+count.beat:c.waiting?'合図待ち　'+(c.last?'最初へ':'次へ →'):
      c.queued?dest+' 予約済み':'再生中';
    const text=barLabel(c.bar)+'　'+label;
    if(b.textContent===text&&b.dataset.state===state)return;
    b.dataset.state=state;b.textContent=text;
    b.disabled=!!count||c.queued;
    b.title=c.waiting?dest:'次の小節を予約';
    el('faceNext').disabled=b.disabled;
    el('facePrev').disabled=!!count;
    el('faceNext').textContent=c.queued?'予約済み':c.last?'最初へ':c.waiting?'次へ →':'次を予約 →';
    el('facePage').textContent=(c.index+1)+' / '+c.bars.length;
    this.scoreView.status(text,b.disabled);
  }
  hit(e){return this.view.hit(e);}
  resize(){if(this.scoreView.active)this.scoreView.resize();else if(this.active)this.view.update(this.position,true);}
}

