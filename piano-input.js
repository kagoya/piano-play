// In addition to the independent pitch estimate, inspect the expected
// fundamentals. A quiet bass can have louder second and third partials.
// The partials can support a fundamental, but can never replace it.
const hz=p=>440*2**((p-69)/12);
const level=(a,i)=>Math.max(-120,a[i]??-Infinity);
export class PianoInput {
  constructor(rate,size) {
    this.scale=size/rate;
    this.frames=[];
    this.strikes=new Map();
    this.soundStart=null;
  }
  listen(db,peaks,sources,target,now,floor,gap) {
    const levels=new Map(),onsets=new Set(),settle=new Map();
    const history=this.frames;
    // A slow redraw is not a release. Keep one reference frame across a
    // brief rendering stall, while still requiring a live peak on return.
    const previous=history.at(-1)?.t;
    while(history.length&&history[0].t<now-.145){
      if(history.length===1&&now-previous<.8)break;
      history.shift();
    }
    const loud=Math.max(floor,...peaks.values());
    if(loud<=floor+2)this.soundStart=null;
    else this.soundStart??=now;
    let strongest=-Infinity;
    for(const [p,strike] of this.strikes){
      if(now-strike.last>.065&&(strike.last!==previous||now-strike.last>.28))this.strikes.delete(p);
    }
    for(const p of target?.pitches||[]){
      const fundamental=peaks.get(p),freq=hz(p)*this.scale;
      if(fundamental===undefined)continue;
      const partials=[],rise=[];
      for(let h=1;h<=6;h++){
        const bin=Math.round(freq*h);
        const value=level(db,bin);
        let low=value;
        for(const frame of history)if(frame.t<=now-.025&&bin<frame.db.length)low=Math.min(low,level(frame.db,bin));
        partials.push(value);rise.push(value-low);
      }
      const bass=p<=59;
      const support=partials.slice(1).filter(a=>a>=Math.max(floor+4,loud-31)).length;
      const weakBass=bass&&(support>=2 || support>0 && partials[2]>fundamental+4 && fundamental>=floor+5);
      if(fundamental<loud-(weakBass?43:26))continue;
      if(p<45&&fundamental<loud-14&&!support)continue;
      // A harmonic of a held lower key isn't a second keystroke. Where
      // spectra overlap, look for an independent, dominant upper voice.
      if(!sources.has(p)&&fundamental<loud-6){
        if(!weakBass)continue;
        // An octave's partials also belong to the lower note. Even a
        // well-supported bass must not count twice on that evidence.
        if(sources.has(p-12)&&peaks.get(p-12)>fundamental+3)continue;
      }
      const voice=Math.max(...partials.slice(0,3));
      // Reject the skirt of a louder neighbouring peak. A weak upper
      // partial on its own is not reliable evidence of a fresh attack.
      if(!bass&&(partials[0]<loud-24||target.pitches.length===1&&voice<loud-4))continue;
      // Use the recent trough, not a single preceding display frame.
      // On repeated notes the fundamental can barely change while two
      // partials brighten together as the hammer strikes again.
      const before=this.strikes.get(p);
      const harmonicRise=partials.slice(1).filter((a,i)=>a>Math.max(floor,loud-32)&&rise[i+1]>7).length>=2;
      const rising=rise[0]>=6 || (rise[0]>2.5&&rise[1]>=4.25) ||
        (harmonicRise&&(bass||rise[0]>1));
      if(rising&&(!before||now-before.time>.155)){
        const quiet=history.length>0&&history.some(f=>f.loud<=floor+2);
        this.strikes.set(p,{time:now,quiet,peak:fundamental,last:now});
        onsets.add(p);
      }
      const strike=this.strikes.get(p);
      if(!strike)continue;
      strike.last=now;
      strike.peak=Math.max(strike.peak,fundamental);
      if(now-strike.time<.28&&fundamental<strike.peak-10&&voice<loud-5)continue;
      // After silence a returning reverb tail can briefly look like a
      // strike. Wait for it to settle where the score allows that time.
      let delay=weakBass ? .03 : .052;
      if(gap<.16)delay=.04;
      else if(strike.quiet&&!bass&&gap>.25)delay=Math.min(.2,gap*.6);
      // The first few frames of a hammer strike are broadband. The low
      // peaks must still exist once the attack has resolved. Count from
      // the start of the sound so a later, soft bass isn't delayed twice.
      const transient=bass&&this.soundStart!==null&&now-this.soundStart<.12;
      settle.set(p,transient?Infinity:delay);
      levels.set(p,10**(fundamental/20));
      strongest=Math.max(strongest,voice);
    }
    // Two quiet tails behind an unrelated, newly struck foreground chord
    // must not complete a group, even if both pitches can still be heard.
    const foreground=strongest>=loud-7;
    history.push({t:now,db:db.slice(0,Math.ceil(4800*this.scale)),loud});
    return {levels,onsets,settle,foreground};
  }
}
