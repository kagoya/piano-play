// Salamander Grand Piano v3, Alexander Holm, CC BY 3.0.
// Source and transformation details: THIRD_PARTY_NOTICES.md.
export function parsePianoBank(buffer) {
  const bytes=new Uint8Array(buffer);
  if(bytes.length<12 || new TextDecoder().decode(bytes.subarray(0,8))!=='PIANO001')throw new Error('ピアノ音源が正しくありません。オンラインでアプリを更新してください。');
  const size=new DataView(buffer).getUint32(8,true),start=12+size;
  if(size>10000 || start>=bytes.length)throw new Error('ピアノ音源の読み取りに失敗しました。');
  const header=JSON.parse(new TextDecoder().decode(bytes.subarray(12,start)));
  if(header.format!=='salamander-mp3-v1' || !Array.isArray(header.samples) || header.samples.length!==30)throw new Error('ピアノ音源が不足しています。');
  let expected=0,previous=0;
  for(const entry of header.samples){
    if(!Number.isInteger(entry.midi)||entry.midi<=previous||entry.midi<21||entry.midi>108||entry.offset!==expected||!Number.isInteger(entry.length)||entry.length<1000||start+entry.offset+entry.length>bytes.length)throw new Error('ピアノ音源が破損しています。');
    expected+=entry.length;previous=entry.midi;
  }
  if(start+expected!==bytes.length)throw new Error('ピアノ音源の長さが一致しません。');
  return {buffer,start,entries:header.samples};
}
export function closestSample(entries,midi) {
  return entries.reduce((best,entry)=>Math.abs(entry.midi-midi)<Math.abs(best.midi-midi)?entry:best);
}

export class PianoSamples {
  constructor(){this.decoded=new Map();}
  async bank(){
    if(!this.pending)this.pending=(async()=>{
      const response=await fetch(new URL('./piano.bank',import.meta.url));
      if(!response.ok)throw new Error('ピアノ音源を読み込めません。初回はオンラインでアプリを開いてください。');
      return parsePianoBank(await response.arrayBuffer());
    })().catch(e=>{this.pending=null;throw e;});
    return this.pending;
  }
  async prepare(ctx,notes){
    const bank=await this.bank(),required=new Map();
    for(const note of notes){const entry=closestSample(bank.entries,note[2]);required.set(entry.midi,entry);}
    // Keep only the current song's sample roots, limiting memory on iPad.
    for(const key of this.decoded.keys())if(!required.has(key))this.decoded.delete(key);
    const queue=[...required.values()].filter(e=>!this.decoded.has(e.midi));
    await Promise.all(Array.from({length:Math.min(3,queue.length)},async()=>{
      while(queue.length){const entry=queue.shift(),offset=bank.start+entry.offset;
        const buffer=await ctx.decodeAudioData(bank.buffer.slice(offset,offset+entry.length));
        this.decoded.set(entry.midi,buffer);
      }
    }));
    this.entries=bank.entries;
  }
  forNote(midi){
    const entry=closestSample(this.entries,midi),buffer=this.decoded.get(entry.midi);
    if(!buffer)throw new Error('ピアノ音源の準備が完了していません。');
    return {buffer,rate:Math.pow(2,(midi-entry.midi)/12)};
  }
}
