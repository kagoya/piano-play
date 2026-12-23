// In addition to the independent pitch estimate, inspect the expected
// fundamentals. A quiet bass can have louder second and third partials.
// Verify weak fundamentals from the attack before following their partials.
const hz=p=>440*2**((p-69)/12);
const level=(a,i)=>Math.max(-120,a[i]??-Infinity);
// Brightening only the even partials, for instance, can be an octave
// played by the other hand over a still ringing bass note.
const independent=orders=>orders.length>=2&&![2,3].some(k=>orders.every(h=>h%k===0));
function sharedPartial(p,n,keys){
  const freq=hz(p)*n;
  return keys.some(q=>{
    if(p===q)return false;
    const other=hz(q);
    return Math.abs(freq-other*Math.round(freq/other))<Math.max(10,freq*.015)||
      Math.abs(freq-other)<other*.06;
  });
}

// Adjust the analysis threshold, never the audio output. Staying in dB
// keeps the original attack slope and the level difference between keys.
export class InputSensitivity {
  constructor(rate,size){
    const scale=size/rate;
    this.from=Math.max(2,Math.round(26*scale));
    this.to=Math.min(size/2-2,Math.ceil(4320*scale));
    this.low=Math.ceil(300*scale);
    this.histogram=new Uint16Array(145);
    this.initial=new Float32Array(this.low).fill(-Infinity);
    this.steady=new Float32Array(this.low).fill(-Infinity);
    this.since=new Float64Array(this.low);
    this.present=new Float64Array(this.low);
    this.background=new Float32Array(this.low).fill(-Infinity);
    this.original=new Float32Array(this.low+2);
    this.prior=new Float32Array(this.to+1).fill(-Infinity);
    this.excluded=new Uint8Array(this.to+1);
    this.peak=-Infinity;this.gain=0;this.noise=-Infinity;
  }
  update(db,now,mode){
    const dt=Math.max(0,Math.min(.25,now-(this.last??now)));
    this.last=now;this.start??=now;
    // A low fan or mains hum can be much louder than the distant piano.
    // Ignore only stable low peaks. A fresh increase lets the key through.
    for(let i=this.from;i<this.low;i++){
      const value=db[i];
      // A key played just after opening the mic can be as steady as a
      // fan. Only learn quiet frequencies already present at startup.
      if(now-this.start<.15)this.initial[i]=Math.max(this.initial[i],value);
      if(!Number.isFinite(value)||Math.abs(value-this.steady[i])>2.5){
        this.steady[i]=value;this.since[i]=now;
      }else if(value<-46&&value<=this.initial[i]+12&&
               this.since[i]-this.start<.38&&now-this.since[i]>.24){
        this.background[i]=this.steady[i]+4;
        this.present[i]=now;
      }
      // Phase cancellation and dropped frames can briefly hide the fan.
      // Wait for a sustained drop before clearing the room estimate.
      if(value>=this.background[i]-12)this.present[i]=now;
      else if(now-this.present[i]>.45)this.background[i]=-Infinity;
    }
    // Estimate broadband noise from a lower percentile across frequencies.
    // Peaks and harmonics occupy only a small part of this range.
    const counts=this.histogram;counts.fill(0);
    let count=0;
    for(let i=this.low;i<=this.to;i+=3){
      counts[Math.max(0,Math.min(144,Math.round(db[i])+144))]++;count++;
    }
    let index=0,rank=Math.ceil(count*.35);
    while(index<144&&(rank-=counts[index])>0)index++;
    this.noise=index-144;
    this.gate=this.noise+10;
    // Remove the whole footprint of steady hum before interpolating
    // nearby pitches. Its shoulders otherwise pull quiet bass notes flat.
    this.original.set(db.subarray(0,this.original.length));
    for(let i=this.from;i<this.low;i++){
      if(db[i]<=this.background[i])db[i]=Math.min(db[i],this.noise);
    }
    let peak=-Infinity;
    for(let i=this.from;i<=this.to;i++){
      const value=db[i];
      // Close to the noise floor, require a stable peak across frames
      // with energy in a neighbouring FFT bin, not a single random spike.
      const marginal=value<this.gate+6&&(this.prior[i]<this.gate||
        Math.abs(value-this.prior[i])>5||Math.max(db[i-1],db[i+1])<value-6);
      // Cutting out a hum must not manufacture a new pitch on its edge.
      const edge=i<=this.low&&value+1.5<Math.max(this.original[i-1],this.original[i+1]);
      this.excluded[i]=marginal||edge;
      this.prior[i]=value;
      if(value<=peak||value<this.gate||this.excluded[i]||value<db[i-1]||value<db[i+1])continue;
      peak=value;
    }
    this.currentPeak=peak;
    // Hold the loudest key through its decay. Recover gradually when
    // playing more softly without turning every fading note back up.
    if(peak>=this.peak||now-this.start<.31){this.peak=peak;this.at=now;}
    else if(now-this.at>.85)this.peak-=dt*8;
    const far=mode==='far';
    const limit=far?42:36,room=far?50:46;
    const floor=Math.max(-72-limit,this.peak-room,this.gate);
    this.gain=Math.max(0,Math.round(-72-floor));
    return -72-this.gain;
  }
}

export class PianoInput {
  constructor(rate,size) {
    this.scale=size/rate;
    this.frames=[];
    this.strikes=new Map();
    this.bassAttacks=new Map();
    this.sounding=new Map();
    this.after=-Infinity;
    this.soundStart=null;
  }
  nextAttack(now){
    // Don't reuse the quiet frames before the last chord to infer an
    // attack in the next chord, even when their pitches are different.
    this.after=now;
    this.strikes.clear();
    this.bassAttacks.clear();
  }
  // A strike belongs to one score event. Track the resonance by pitch
  // even while the next targets belong to the other hand.
  consume(target,now){
    this.lastAccepted=now;
    // An attack can still be building when the pitch is confirmed.
    // Leave the next analysis frame out of the new rise baseline.
    this.nextAttack(now+.02);
    for(const p of target.pitches){
      const notes=target.notes.filter(n=>n[2]===p);
      this.sounding.set(p,{last:now,start:now,notes,bin:Math.round(hz(p)*this.scale)});
    }
  }
  trackSustain(db,peaks,now,floor){
    for(const [p,tone] of this.sounding){
      // A few frames below the sensitivity threshold can be a beat
      // between strings, a masked fundamental or a short input dropout.
      if(peaks.has(p)||level(db,tone.bin)>floor-4)tone.last=now;
      if(now-tone.last>.14)this.sounding.delete(p);
    }
  }
  restruck(p,partials,rise,now,floor){
    const tone=this.sounding.get(p);
    if(!tone)return true;
    // Don't spend the same hammer attack twice. Use the signal alone
    // to judge a re-strike, regardless of the written length or tempo.
    if(now-tone.start<.075)return false;
    // Detached repeats can have clear gaps shorter than the decay
    // tracker. A fresh attack rises out of that gap across several bands.
    const silent=partials[0]-rise[0]<=floor;
    if(now-tone.start<.6&&rise[0]>=11&&(silent||rise[1]>3&&partials[1]>floor+2))return true;
    // When the hammer falls again on a ringing string the upper
    // partials often return much faster than the fundamental. A simple
    // change in gain would brighten all bands by the same amount.
    if(p>=60&&rise[0]>2.5&&now-tone.start<.9){
      const overtones=rise.slice(1).filter((v,i)=>partials[i+1]>floor-4);
      const faintSecond=partials[1]>floor&&partials[1]<partials[0]-24;
      if(faintSecond&&rise[0]>=9&&rise[1]>=6)return true;
      if(overtones.some(v=>v>=4&&v>rise[0]+1))return true;
      if(rise[0]>=6&&overtones.some(v=>v>=6)&&overtones.some(v=>v<1))return true;
    }
    if(p<60){
      const strong=[];
      for(let i=1;i<partials.length;i++){
        if(partials[i]>Math.max(partials[0],floor+6)&&rise[i]>7)strong.push(i+1);
      }
      if(independent(strong))return true;
    }
    // A trough alone is unreliable on sustained notes. Compare the new
    // energy with the earlier envelope, excluding the current attack,
    // and require a sharp rise in the fundamental or several partials.
    const freq=hz(p)*this.scale;
    const bright=[],renewed=[];
    for(let i=0;i<partials.length;i++){
      const bin=Math.round(freq*(i+1)),value=partials[i];
      if(value<floor+2||bin>=this.frames[0]?.db.length)continue;
      let high=-Infinity,low=Infinity;
      for(const frame of this.frames){
        const age=now-frame.t;
        if(age>=.11)high=Math.max(high,level(frame.db,bin));
        else if(age>=.025&&age<=.085)low=Math.min(low,level(frame.db,bin));
      }
      if(!Number.isFinite(high)||value-low<5)continue;
      // Even a soft re-strike restores upper partials lost to decay.
      if(i>0&&value-low>=8&&value-high>1.5)renewed.push(i+1);
      if(value-high>=5){
        if(i===0)return true;
        bright.push(i+1);
      }
    }
    return independent(bright)||renewed.length>=3&&independent(renewed);
  }
  // A phone recording can leave only a short rise at the fundamental.
  // Require that rise, an independent odd partial and a strong second
  // partial together. Never count a written octave as the lower key.
  followBass(p,keys,peaks,db,partials,rise,now,loud,floor){
    const octave=peaks.get(p+12);
    if(keys.length<2||keys.includes(p+12)||this.sounding.has(p+12)||
        octave===undefined||octave<Math.max(floor+16,loud-19))return false;
    const last=this.bassAttacks.get(p);
    if(last&&now-last.start<.24&&now-last.seen<.075&&octave>=last.peak-18){
      last.seen=now;last.peak=Math.max(last.peak,octave);
      return true;
    }
    if(sharedPartial(p,2,keys)||rise[1]<13||rise[0]<5||partials[0]>octave-17)return false;
    // Pitch tuning and the FFT grid can put a partial between bins.
    const bin=hz(p)*this.scale;
    const nearby=n=>{
      const i=Math.round(n*bin);
      return Math.max(level(db,i-1),partials[n-1],level(db,i+1));
    };
    if(nearby(1)<Math.max(floor-10,loud-47))return false;
    // If the low register is already clear, don't reinterpret a higher
    // key as a filtered bass. The octave's own harmonics are not proof.
    if(keys.some(q=>q!==p&&q<60&&peaks.get(q)>=loud-15))return false;
    const minimum=Math.max(floor+2,loud-36,nearby(6)-12);
    const corroborated=[3,5].some(n=>nearby(n)>=minimum&&
      rise[n-1]>=5&&!sharedPartial(p,n,keys));
    if(!corroborated||!this.restruck(p,partials,rise,now,floor))return false;
    this.bassAttacks.set(p,{start:now,seen:now,peak:octave});
    return true;
  }
  listen(db,peaks,sources,target,now,floor,hand='both') {
    const levels=new Map(),onsets=new Set(),settle=new Map();
    let masked;
    const history=this.frames;
    // A slow redraw is not a release. Keep one reference frame across a
    // brief rendering stall, while still requiring a live peak on return.
    const previous=history.at(-1)?.t;
    while(history.length&&history[0].t<now-.4){
      if(history.length===1&&now-previous<.8)break;
      history.shift();
    }
    const loud=Math.max(floor,...peaks.values());
    this.trackSustain(db,peaks,now,floor);
    if(loud<=floor+2)this.soundStart=null;
    else this.soundStart??=now;
    let strongest=-Infinity;
    for(const [p,strike] of this.strikes){
      if(now-strike.last>.065&&(strike.last!==previous||now-strike.last>.28))this.strikes.delete(p);
    }
    const keys=target?.pitches||[];
    for(const p of keys){
      const bass=p<=59,fundamental=peaks.get(p),freq=hz(p)*this.scale;
      if(fundamental===undefined&&!(bass&&peaks.has(p+12)))continue;
      const partials=[],rise=[];
      for(let h=1;h<=6;h++){
        const bin=Math.round(freq*h);
        const value=level(db,bin);
        let low=value;
        for(const frame of history)if(frame.t>=this.after&&frame.t<=now-.025&&(frame.t>=now-.145||frame.t===previous)&&bin<frame.db.length)low=Math.min(low,level(frame.db,bin));
        partials.push(value);rise.push(value-low);
      }
      if(bass&&this.followBass(p,keys,peaks,db,partials,rise,now,loud,floor)){
        const attack=this.bassAttacks.get(p),octave=peaks.get(p+12);
        if(attack.start===now)onsets.add(p);
        levels.set(p,10**(octave/20));settle.set(p,.055);
        strongest=Math.max(strongest,octave);
        continue;
      }
      if(fundamental===undefined)continue;
      if(bass&&keys.length>1&&fundamental<loud-18){
        // A soft thump underneath another key can look like a low
        // fundamental. Only unshared harmonics can support that key.
        const otherBass=keys.some(q=>q!==p&&q<60&&peaks.get(q)>=loud-15);
        const ambiguous=otherBass&&(fundamental<floor+5||peaks.get(p+12)>fundamental+12||
          peaks.get(p+24)>loud-10);
        if(![2,3,4,5,6].some(n=>!sharedPartial(p,n,keys)&&partials[n-1]>loud-24&&
           (n%2||!ambiguous)))continue;
      }
      const support=partials.slice(1).filter(a=>a>=Math.max(floor+4,loud-31)).length;
      const weakBass=bass&&(support>=2 || support>0 && partials[2]>fundamental+4 && fundamental>=floor+5);
      if(fundamental<loud-(weakBass?43:26))continue;
      // Near the noise floor, a melody can supply both the second and
      // third partials. Look for independent bass energy before credit.
      if(hand==='left'&&fundamental<floor+5&&fundamental<loud-18&&partials[4]<floor+3)continue;
      if(p<45&&fundamental<loud-14&&!support)continue;
      // A harmonic of a held lower key isn't a second keystroke. Where
      // spectra overlap, look for an independent, dominant upper voice.
      // On some pianos the octave is the loudest partial, even on a
      // single key. A strong peak by itself can't override a lower note
      // with its own harmonic series and no distinct upper partial.
      // Don't veto the upper key because of a previous, still ringing note.
      // A prominent melody can coincide with a weak bass's fourth
      // partial. It must have a fresh attack and upper partials of its own.
      const distinct=!bass&&(this.bassAttacks.get(p-24)?.seen===now||hand==='right')&&
        (this.strikes.has(p)||rise[0]>=14&&fundamental>=peaks.get(p-12)+5)&&
        fundamental>=loud-5&&fundamental>=peaks.get(p-12)-4&&
        Math.max(partials[1],peaks.get(p+12)??-Infinity)>=fundamental-33&&
        Math.max(partials[2],peaks.get(p+19)??-Infinity)>=fundamental-35;
      if(!distinct&&!this.sounding.has(p-12)&&!sources.has(p)&&sources.has(p-12)&&peaks.get(p-12)>=fundamental-9&&
         (peaks.has(p+7)||peaks.has(p+16))&&(peaks.get(p+12)??-Infinity)<fundamental-17)continue;
      if(!sources.has(p)&&fundamental<loud-6){
        if(!weakBass)continue;
        // An octave's partials also belong to the lower note. Even a
        // well-supported bass must not count twice on that evidence.
        if(sources.has(p-12)&&peaks.get(p-12)>fundamental+3)continue;
      }
      const voice=Math.max(...partials.slice(0,3));
      // Reject the skirt of a louder neighbouring peak. A weak upper
      // partial on its own is not reliable evidence of a fresh attack.
      if(!bass&&partials[0]<loud-24)continue;
      if(!bass&&voice<loud-4){
        if(keys.length===1)continue;
        // A quiet upper pitch may support the full chord, but it should
        // not pass the chord by itself if it fails the single-key check.
        (masked??=new Set()).add(p);
      }
      // Use the recent trough, not a single preceding display frame.
      // On repeated notes the fundamental can barely change while two
      // partials brighten together as the hammer strikes again.
      const before=this.strikes.get(p);
      const harmonicRise=partials.slice(1).filter((a,i)=>a>Math.max(floor,loud-32)&&rise[i+1]>7).length>=2;
      const rising=rise[0]>=6 || (rise[0]>2.5&&rise[1]>=4.25) ||
        (harmonicRise&&(bass||rise[0]>1));
      if(rising&&(!before||now-before.time>.155)&&this.restruck(p,partials,rise,now,floor)){
        const quiet=history.some(f=>f.t>=now-.145&&f.loud<=floor+2);
        this.strikes.set(p,{time:now,quiet,peak:fundamental,last:now});
        onsets.add(p);
      }
      const strike=this.strikes.get(p);
      if(!strike)continue;
      strike.last=now;
      strike.peak=Math.max(strike.peak,fundamental);
      if(now-strike.time<.28&&fundamental<strike.peak-10&&voice<loud-5)continue;
      // Only confirm that the pitch has emerged from the hammer noise.
      // Clear bass attacks can be recognized even when released quickly.
      const delay=weakBass ? .03 : strike.quiet ? .072 : .052;
      const clearBass=sources.has(p)&&fundamental>=loud-13&&support>=2;
      // A weak treble peak returning from silence may be a reverb tail.
      const afterGap=this.lastAccepted!=null&&strike.time-this.lastAccepted>.35;
      const uncertain=strike.quiet&&(strike.peak<floor+32||afterGap)&&partials[1]<fundamental;
      const guard=bass ? (clearBass ? .055 : .12) : (uncertain ? .16 : 0);
      const transient=this.soundStart!==null&&now-this.soundStart<guard;
      settle.set(p,transient?Infinity:delay);
      levels.set(p,10**(fundamental/20));
      strongest=Math.max(strongest,voice);
      // A right-hand melody can be much louder than the selected bass
      // staff. Require a recent, supported fundamental in that staff.
      if(hand==='left'&&bass&&support>=2&&now-strike.time<.25&&fundamental>=loud-18)
        strongest=Math.max(strongest,partials[3]);
    }
    // Two quiet tails behind an unrelated, newly struck foreground chord
    // must not complete a group, even if both pitches can still be heard.
    const foreground=strongest>=loud-7;
    history.push({t:now,db:db.slice(0,Math.ceil(4800*this.scale)),loud});
    return {levels,onsets,settle,foreground,masked};
  }
}
