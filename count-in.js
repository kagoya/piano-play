import { inflateRaw } from './pako-inflate.js';

// Read only the unencrypted XML entry; no score contents are sent anywhere.
export function scoreXML(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let eocd=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(view.getUint32(i,true)===0x06054b50){eocd=i;break;}
  if(eocd<0)throw new Error('MuseScoreファイルを読み取れません。');
  const total=view.getUint16(eocd+10,true);let offset=view.getUint32(eocd+16,true);
  if(total>1000)throw new Error('MuseScoreファイルが大きすぎます。');
  for(let i=0;i<total;i++){
    if(offset+46>bytes.length||view.getUint32(offset,true)!==0x02014b50)throw new Error('MuseScoreファイルの形式が正しくありません。');
    const flags=view.getUint16(offset+8,true),method=view.getUint16(offset+10,true),size=view.getUint32(offset+20,true),original=view.getUint32(offset+24,true);
    const nameLength=view.getUint16(offset+28,true),extra=view.getUint16(offset+30,true),comment=view.getUint16(offset+32,true),local=view.getUint32(offset+42,true);
    const name=new TextDecoder().decode(bytes.subarray(offset+46,offset+46+nameLength));
    if(name.endsWith('.mscx')){
      if(flags&1||original>8*1024*1024||local+30>bytes.length||view.getUint32(local,true)!==0x04034b50)throw new Error('楽譜の拍子情報を読み取れません。');
      const start=local+30+view.getUint16(local+26,true)+view.getUint16(local+28,true);
      if(start+size>bytes.length)throw new Error('楽譜ファイルが破損しています。');
      const raw=bytes.subarray(start,start+size),result=method===0?raw:method===8?inflateRaw(raw):null;
      if(!result||result.length!==original)throw new Error('楽譜の展開に失敗しました。');
      return new TextDecoder().decode(result);
    }
    offset+=46+nameLength+extra+comment;
  }
  throw new Error('楽譜の拍子情報が見つかりません。');
}

export function parseMeasureTiming(xml,fallbackTempo=120,onScore) {
  const document=new DOMParser().parseFromString(xml,'application/xml');
  if(document.querySelector('parsererror'))throw new Error('楽譜の拍子情報が正しくありません。');
  const score=document.querySelector('Score'),staff=score&&Array.from(score.children).find(e=>e.tagName==='Staff'&&e.querySelector('Measure'));
  if(!staff)throw new Error('楽譜に小節が見つかりません。');
  let beats=4,unit=4,bpm=fallbackTempo;const measures=[];
  for(const measure of Array.from(staff.children).filter(e=>e.tagName==='Measure')){
    const signature=measure.querySelector('TimeSig');
    if(signature){beats=Number(signature.querySelector('sigN')?.textContent);unit=Number(signature.querySelector('sigD')?.textContent);}
    const tempo=measure.querySelector('Tempo tempo');if(tempo)bpm=Number(tempo.textContent)*60;
    if(!Number.isInteger(beats)||beats<1||beats>12||![1,2,4,8,16,32].includes(unit)||!Number.isFinite(bpm)||bpm<10||bpm>600)throw new Error('拍子またはテンポが正しくありません。');
    measures.push({beats,unit,bpm});
  }
  onScore?.(score);
  return measures;
}

export async function readMeasureTiming(blob,fallbackTempo,onScore) {
  return parseMeasureTiming(scoreXML(new Uint8Array(await blob.arrayBuffer())),fallbackTempo,onScore);
}

export function countInPlan(bars,rate,timing) {
  bars=Number(bars);if(![1,2].includes(bars))return null;
  const {beats=4,unit=4,bpm=120}=timing||{};
  const beatSeconds=60/bpm*4/unit/rate;
  return {bars,beats,unit,bpm,beatSeconds,totalBeats:bars*beats,duration:bars*beats*beatSeconds};
}
