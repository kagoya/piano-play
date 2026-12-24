import {readScore,performanceData} from './mscz-reader.js?release=53';
import {engrave} from './score-engraver.js?release=53';
import {parseLayer} from './annotations.js?release=53';
import {checkNotes,localRecord,storeLocal} from './library.js?release=53';

function checkRecord(record){
  const {song,data,pages}=record;
  if(!song||!record.original?.size||pages.length!==song.pages||!data.tracking?.measures?.length||
    !data.timing?.length||!data.written?.length||!data.notes?.some(n=>n[3]>0&&n[1]>.001)||
    data.tracking.measures.some(m=>!data.timing[m.measure-1])||
    pages.some(page=>!page?.size||page.type!=='image/svg+xml'))
    throw Error('譜面と再生データの対応を確認できません。');
  checkNotes(data,song);
}

async function checkPages(pages){
  let count=0;
  for(const page of pages){
    const root=parseLayer(new Uint8Array(await page.arrayBuffer()),true);
    if(!root.querySelector('.StaffLines')||/(NaN|Infinity)/.test(Array.from(root.querySelectorAll('path'),p=>p.getAttribute('d')+p.getAttribute('transform')).join('')))
      throw Error('表示できない譜面が含まれています。');
    count+=root.querySelectorAll('.Note').length;
    const url=URL.createObjectURL(page);
    try{
      const img=new Image();img.src=url;await img.decode();
      if(!img.naturalWidth)throw Error();
    }catch{throw Error('譜面を画像に変換できません。');}
    finally{URL.revokeObjectURL(url);}
  }
  if(!count)throw Error('表示できる音符がありません。');
}

async function prepare(original,fileName,progress=()=>{}){
  if(!original.size||original.size>32*1024*1024)throw Error('空のファイルまたは32 MBを超えるファイルは取り込めません。');
  progress('楽譜の構造と音符を確認中…');
  const bytes=new Uint8Array(await original.arrayBuffer());
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  const score=readScore(bytes,fileName);
  const pages=await engrave(score,(n,total)=>progress('譜面を作成中　'+n+' / '+total+'ページ'));
  progress('譜面、演奏順、打鍵データを検査中…');
  const data=performanceData(score.bars,score.fix);
  data.introduction=score.introduction;
  data.timing=score.bars.map(b=>({beats:b.beats,unit:b.unit,bpm:b.startTempo,quarters:b.length}));
  const song={title:score.title,subtitle:score.author,collection:'mscz',stars:0,pages:pages.length,
    fileName,hash,keywords:fileName,annotationLayers:true,duration:data.duration,
    noteCount:data.notes.length,measureCount:score.bars.length,repairs:[...score.fix]};
  const record={song,original:new Blob([bytes],{type:'application/octet-stream'}),data,pages};
  checkRecord(record);
  await checkPages(pages);
  return record;
}

export async function addMSCZ(file,songs,progress){
  if(!/\.mscz$/i.test(file.name))throw Error('拡張子が .mscz のファイルを選んでください。');
  const record=await prepare(file,file.name,progress);
  const previous=songs.find(s=>s.collection==='mscz'&&s.fileName===file.name&&s.title===record.song.title);
  const replace=previous&&!songs.some(s=>s.hash===record.song.hash);
  if(replace&&!confirm('「'+previous.title+'」を新しいMSCZで更新しますか？\n別の曲として追加する場合は、ファイル名を変えてください。'))
    throw Error('更新をキャンセルしました。');
  progress('この端末に保存中…');
  return storeLocal(record,replace?previous:null);
}

export async function loadLocal(song){
  const saved=await localRecord(song.id);
  if(!saved?.original?.size)throw Error('元のMSCZが見つかりません。「曲を保存・更新」からもう一度追加してください。');
  try{
    checkRecord(saved);
    return saved;
  }catch{
    // Rebuild from the untouched original before replacing a damaged record.
    const record=await prepare(saved.original,song.fileName);
    record.song.repairs.push('端末の譜面と再生データを再構築');
    await storeLocal(record,song);
    Object.assign(song,record.song);
    return record;
  }
}

