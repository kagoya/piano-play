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

// A small mechanical escapement: two impacts on a resonant case, with a
// brass bell on the downbeat. Render once per audio context, never per tick.
export function metronomeBuffers(ctx,mic=false) {
  const rate=ctx.sampleRate;
  return [false,true].map(accent=>{
    const buffer=ctx.createBuffer(1,Math.ceil(rate*(accent ? .62 : .066)),rate);
    const samples=buffer.getChannelData(0);
    // [frequency, amplitude, decay in seconds, strike time]
    const modes=[
      [1990,.29,.006,0],[2730,.25,.004,0],[4385,.22,.003,0],[5630,.12,.003,0],
      [2440,.28,.006,.011],[3450,.27,.005,.011],[5090,.19,.003,.011],
      [3210,.07,.005,.017],[6420,.06,.003,.017]
    ];
    // Avoid the low case resonances while listening for piano attacks.
    if(!mic)modes.push([585,.27,.007,.0006],[1325,.31,.005,.001],[906,.11,.009,.011]);
    if(accent)modes.push(
      [1820,.21,.148,.0007],[1826,.078,.103,.0007],
      [3053,.14,.082,.0007],[4167,.08,.057,.0007],[5870,.05,.033,.0007]
    );
    for(const [hz,amp,decay,delay] of modes){
      if(hz>=rate*.48)continue;
      const start=Math.round(rate*delay),stop=Math.min(samples.length,start+Math.ceil(7*decay*rate));
      for(let i=start;i<stop;i++){
        const t=(i-start)/rate;
        samples[i]+=amp*Math.sin(2*Math.PI*hz*t)*Math.exp(-t/decay)*Math.min(1,t/.00045);
      }
    }
    let seed=3061,previous=0;
    for(let i=0;i<samples.length;i++){
      const t=i/rate;
      if(t<.031){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const noise=seed/2147483648-1;
        const tap=Math.exp(-t/.003)+(t<.011?0:.90*Math.exp(-((t-.011)/.0035)));
        samples[i]+=(noise-previous)*.29*tap;
        previous=noise;
      }
      samples[i]=Math.tanh(samples[i]*1.58)*(mic ? .46 : .78)*Math.min(1,(samples.length-1-i)/(.008*rate));
    }
    return buffer;
  });
}
