import { inflateScore } from './pako-inflate.js?release=53';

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
    if(/^[^/\\]+\.mscx$/i.test(name)){
      if(flags&1||original>8*1024*1024||local+30>bytes.length||view.getUint32(local,true)!==0x04034b50)throw new Error('楽譜の拍子情報を読み取れません。');
      const start=local+30+view.getUint16(local+26,true)+view.getUint16(local+28,true);
      if(start+size>bytes.length)throw new Error('楽譜ファイルが破損しています。');
      return decodeScore(bytes,start,size,method,original,view.getUint32(offset+16,true));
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
  let beats=4,unit=4,bpm=fallbackTempo,pulse;const measures=[];
  for(const measure of Array.from(staff.children).filter(e=>e.tagName==='Measure')){
    const signature=measure.querySelector('TimeSig');
    if(signature){beats=Number(signature.querySelector('sigN')?.textContent);unit=Number(signature.querySelector('sigD')?.textContent);}
    const tempo=measure.querySelector('Tempo tempo');
    if(tempo){
      bpm=Number(tempo.textContent)*60;
      // MuseScore stores quarter notes per second even for a dotted or half-note mark.
      const symbols=Array.from(tempo.parentElement.querySelectorAll('text sym'),s=>s.textContent);
      const beat=symbols.find(s=>/^metNote/.test(s));
      pulse=({metNoteQuarterUp:1,metNoteHalfUp:2,metNote8thUp:.5})[beat];
      if(pulse&&symbols.includes('metAugmentationDot'))pulse*=1.5;
    }
    if(!Number.isInteger(beats)||beats<1||beats>12||![1,2,4,8,16,32].includes(unit)||!Number.isFinite(bpm)||bpm<10||bpm>600)throw new Error('拍子またはテンポが正しくありません。');
    const len=measure.getAttribute('len')?.match(/^(\d+)\/(\d+)$/);
    const quarters=len&&+len[2]>0?4*Number(len[1])/Number(len[2]):beats*4/unit;
    measures.push({beats,unit,bpm,pulse,quarters});
  }
  onScore?.(score);
  return measures;
}

export async function readMeasureTiming(blob,fallbackTempo,onScore) {
  return parseMeasureTiming(scoreXML(new Uint8Array(await blob.arrayBuffer())),fallbackTempo,onScore);
}

export function beatPattern(timing,followMark=true){
  const {beats=4,unit=4,bpm=120,pulse}=timing||{};
  const count=beats*4/unit/pulse;
  const marked=followMark&&Number.isInteger(count)&&count>0&&count<=32;
  const length=marked?pulse:4/unit;
  return {count:marked?count:beats,seconds:60*length/bpm,length};
}

export function countInPlan(bars,rate,timing,followMark=false) {
  bars=Number(bars);if(![1,2].includes(bars))return null;
  const {beats:meterBeats=4,unit=4,bpm=120}=timing||{};
  const {count:beats,seconds}=beatPattern(timing,followMark);
  const beatSeconds=seconds/rate;
  return {bars,beats,meterBeats,unit,bpm,beatSeconds,totalBeats:bars*beats,duration:bars*beats*beatSeconds};
}


function decodeScore(bytes,start,size,method,original,checksum) {
  if(!original||original>8*1024*1024||start+size>bytes.length) throw Error('楽譜データの容量を確認してください。');
  const raw=bytes.subarray(start,start+size),result=method===0?raw:method===8?inflateScore(raw,original):null;
  if(!result||result.length!==original)throw new Error('楽譜の展開に失敗しました。');
  // Check the score entry itself. Attachments and embedded part scores are never opened.
  let crc = -1;
  for (const byte of result) {
    crc ^= byte;
    for(let bit=0;bit<8;bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  if ((~crc >>> 0) !== checksum) throw Error('楽譜ファイルが破損しています。');
  const xml = new TextDecoder('utf-8',{fatal:true}).decode(result);
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml)) throw Error('この楽譜のXML形式には対応していません。');
  return xml;
}

// If only the ZIP directory or preview was lost, accept a complete master
// entry after checking both the original length and its independent CRC.
export function recoverScoreXML(bytes){
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let i=0;
  for(let n=0;n<1000&&i+30<=bytes.length&&v.getUint32(i,true)===0x04034b50;n++){
    const flags=v.getUint16(i+6,true),size=v.getUint32(i+18,true);
    const len=v.getUint16(i+26,true),start=i+30+len+v.getUint16(i+28,true);
    if((flags&9)||start+size>bytes.length)break;
    const name=new TextDecoder().decode(bytes.subarray(i+30,i+30+len));
    if(/^[^/\\]+\.mscx$/i.test(name))
      return decodeScore(bytes,start,size,v.getUint16(i+8,true),v.getUint32(i+22,true),v.getUint32(i+14,true));
    i=start+size;
  }
  throw Error('MSCZの本体を復元できません。別のコピー、またはMuseScoreで保存し直したファイルを選んでください。');
}
