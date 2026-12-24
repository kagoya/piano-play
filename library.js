// piano-release-53
// Scores never leave this device. IndexedDB stores blobs; no upload endpoint.
import { validateTracking } from './follow.js';
const NAME = 'piano-library:' + new URL('./', import.meta.url).pathname + ':v1';
let pendingDB;
export function database() {
  if (!pendingDB) pendingDB = new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('assets', { keyPath: 'key' }); r.result.createObjectStore('meta'); };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
    r.onerror = () => { pendingDB = undefined; reject(new Error('端末内の保存領域を開けません。通常のSafariまたはホーム画面のアプリでお試しください。')); };
    r.onblocked = () => reject(new Error('別の画面で開いている練習室を閉じて、もう一度お試しください。'));
  });
  return pendingDB;
}
function read(store, key) { return database().then(db => new Promise((resolve, reject) => { const r = db.transaction(store).objectStore(store).get(key); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); })); }
const baseInfo = () => read('meta','library');
const userInfo = () => read('meta','mscz-index');
export const isLocal = song => song?.collection === 'mscz';
export const removedCount = async () => Object.keys(await read('meta','excluded')||{}).length;
export async function metadata(){
  const [base,extra]=await Promise.all([baseInfo(),userInfo()]);
  const songs=[...(base?.songs||[]),...(extra?.songs||[])];
  return songs.length?{...base,songs}:null;
}
export async function asset(key) { const value = await read('assets', key); if(value?.data instanceof Uint8Array)return new Blob([value.data],{type:value.mime}); if (!value?.blob) throw new Error('保存データが見つかりません。「曲を保存・更新」から読み込み直してください。'); return value.blob; }
export async function jsonAsset(key) { return JSON.parse(await (await asset(key)).text()); }
export function requiredAssets(songs) {
  const result = new Map();
  for (const s of songs) {
    const prefix = String(s.id).padStart(2, '0') + '/';
    result.set(prefix + 'notes.json', 'application/json'); result.set(prefix + 'score.pdf', 'application/pdf'); result.set(prefix + 'score.mscz', 'application/octet-stream');
    for (let i = 1; i <= s.pages; i++) { result.set(prefix + `page-${i}.webp`, 'image/webp'); if(s.annotationLayers)result.set(prefix + `page-${i}.svgd`, 'application/octet-stream'); }
  }
  return result;
}
export function validateManifest(input) {
  if (input?.format !== 'piano-room-library' || input.version !== 1 || !Array.isArray(input.songs) || !Array.isArray(input.assets))
    throw new Error('保存用ファイル（.pianolib）の形式を確認してください。');
  if (![34,77,88,160,166].includes(input.songs.length))
    throw new Error(input.songs.length+'曲のファイルを開けません。「アプリの更新を確認」を押してください。');
  const ids = new Set(), songs = [];
  for (const s of input.songs) {
    const special = s?.collection === 'special';
    if (!s || special !== (s.id > 160) || (special && (!Number.isInteger(s.sourceNumber) || s.sourceNumber !== s.id - 160)))
      throw new Error('特別版の曲番号が正しくありません。');
    if (s.subtitle !== undefined && (typeof s.subtitle !== 'string' || !s.subtitle.trim() || s.subtitle.length > 100) ||
        s.keywords !== undefined && (typeof s.keywords !== 'string' || s.keywords.length > 256))
      throw new Error('サブタイトルまたは検索語の形式が正しくありません。');
    if (!Number.isInteger(s.id) || s.id < 1 || s.id > input.songs.length || ids.has(s.id) || typeof s.title !== 'string' || !s.title || s.title.length > 150 || !Number.isInteger(s.stars) || (special ? s.stars !== 0 : s.stars < 1 || s.stars > 5) || !Number.isInteger(s.pages) || s.pages < 1 || s.pages > 30 || !Number.isFinite(s.duration) || s.duration <= .5 || s.duration > 3600 || !Array.isArray(s.sourcePages) || s.sourcePages.length !== 2 || !s.sourcePages.every(n => Number.isInteger(n) && n >= 1 && n < 1000)) throw new Error('曲一覧の形式が正しくありません。保存用ファイルを取得し直してください。');
    if(s.annotationLayers!==undefined&&typeof s.annotationLayers!=='boolean')throw new Error('表示層の形式が正しくありません。');
    if(s.reviewStatus!==undefined&&!['pending','reviewed','inferred'].includes(s.reviewStatus))throw new Error('照合状況の形式が正しくありません。');
    if(s.collection!==undefined&&!['blue','red','green','special'].includes(s.collection))throw new Error('楽譜集の形式が正しくありません。');
    if(s.sourceNumber!==undefined&&(!Number.isInteger(s.sourceNumber)||s.sourceNumber<1||s.sourceNumber>77))throw new Error('原本の曲番号が正しくありません。');
    ids.add(s.id); songs.push({ id: s.id, title: s.title, ...(s.subtitle ? {subtitle:s.subtitle} : {}), ...(s.keywords ? {keywords:s.keywords} : {}), stars: s.stars, pages: s.pages, duration: s.duration, sourcePages: s.sourcePages, annotationLayers:s.annotationLayers===true, ...(s.reviewStatus?{reviewStatus:s.reviewStatus}:{}),...(s.collection?{collection:s.collection}:{}),...(s.sourceNumber?{sourceNumber:s.sourceNumber}:{}) });
  }
  const required = requiredAssets(songs), found = new Set(); let total = 0;
  if (input.assets.length !== required.size) throw new Error('譜面または再生データが不足しています。');
  for (const entry of input.assets) {
    if (!required.has(entry.key) || found.has(entry.key) || entry.mime !== required.get(entry.key) || !Number.isInteger(entry.size) || entry.size < 1 || entry.size > 10 * 1024 * 1024 || typeof entry.base64 !== 'string' || entry.base64.length !== 4 * Math.ceil(entry.size / 3)) throw new Error('保存データが破損しています。保存用ファイルを取得し直してください。');
    found.add(entry.key); total += entry.size;
  }
  if (total > 150 * 1024 * 1024) throw new Error('保存データが大きすぎます。');
  return { songs: songs.sort((a, b) => (a.stars || 6) - (b.stars || 6) || a.id - b.id), required, total };
}
export function checkNotes(value, song) {
  validateTracking(value.tracking, value.duration, song.pages);
  if (!Number.isFinite(value.duration) || Math.abs(value.duration - song.duration) > .01 || !Array.isArray(value.notes) || !value.notes.length || value.notes.length > 100000) throw new Error('再生データが正しくありません。');
  let previous = -1;
  for (const n of value.notes) {
    if (!Array.isArray(n) || n.length !== 5 || !n.every(Number.isFinite) || n[0] < previous || n[0] < 0 || n[1] <= 0 || n[0] + n[1] > value.duration + .01 || !Number.isInteger(n[2]) || n[2] < 0 || n[2] > 127 || n[3] < 1 || n[3] > 127 || ![0, 1].includes(n[4])) throw new Error('音符の再生データが正しくありません。');
    previous = n[0];
  }
}
export async function importLibrary(file, onProgress = () => {}, restore = false) {
  if (!file || file.size > 200 * 1024 * 1024) throw new Error('正しい保存用ファイルを選んでください（200MBまで）。');
  let input;
  try { input = JSON.parse(await file.text()); } catch { throw new Error('ファイルを読み取れません。34曲・77曲・88曲・160曲・166曲の保存用ファイルを選んでください。'); }
  const { songs, required, total } = validateManifest(input), records = [];
  for (const entry of input.assets) {
    let raw;
    try {
      if (typeof Uint8Array.fromBase64 === 'function') raw = Uint8Array.fromBase64(entry.base64);
      else {
        const bytes = atob(entry.base64);
        raw = new Uint8Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) raw[i] = bytes.charCodeAt(i);
      }
      entry.base64 = null;
    } catch { throw new Error('保存データの読み取りに失敗しました。'); }
    if (raw.length !== entry.size) throw new Error('保存データの長さが一致しません。');
    if (entry.mime === 'application/json') checkNotes(JSON.parse(new TextDecoder().decode(raw)), songs.find(s => s.id === Number(entry.key.split('/')[0])));
    if (entry.mime === 'image/webp' && (new TextDecoder().decode(raw.slice(0, 4)) !== 'RIFF' || new TextDecoder().decode(raw.slice(8, 12)) !== 'WEBP')) throw new Error('譜面画像が破損しています。');
    // Keep picker-independent binary data. WebKit can reject large transactions
    // of Blob objects even when there is ample space. asset() also reads v52 blobs.
    records.push({key:entry.key, data:raw, mime:required.get(entry.key)});
    onProgress(records.length, input.assets.length);
    if (records.length % 6 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  const info = { id: String(input.id || '').slice(0, 100), songs, savedAt: new Date().toISOString(), assetCount: records.length, bytes: total };
  const db = await database();
  // One atomic transaction preserves the previous library if quota/storage fails.
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['assets', 'meta'], 'readwrite'), assets = tx.objectStore('assets');
    tx.oncomplete = resolve; tx.onerror = () => reject(new Error('端末に保存できません。空き容量を確認してください。以前のデータは変更していません。')); tx.onabort = tx.onerror;
    // A package refresh only replaces the package. Keep direct imports
    // and respect explicit deletions, even across later package updates.
    const meta=tx.objectStore('meta'),excluded=meta.get('excluded');
    excluded.onsuccess=()=>{
      const skip=excluded.result||{};
      if(restore)for(const s of songs)delete skip[s.id];
      info.songs=songs.filter(s=>skip[s.id]!==s.title);
      const keep=requiredAssets(info.songs);
      assets.clear();info.bytes=0;info.assetCount=keep.size;
      for(const record of records)if(keep.has(record.key)){
        assets.put(record);info.bytes+=record.data.byteLength;
      }
      meta.put(skip,'excluded');
      if(info.songs.length)meta.put(info,'library');else meta.delete('library');
    };
  });
  return info;
}
export async function verifyStored() {
  const info = await baseInfo(); if (!info) return metadata();
  const db = await database();
  const keys = await new Promise((resolve, reject) => { const r = db.transaction('assets').objectStore('assets').getAllKeys(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const required = requiredAssets(info.songs); if (keys.length !== required.size || keys.some(k => !required.has(k))) throw new Error('保存データが不足しています。34曲・77曲・88曲・160曲・166曲の保存用ファイルを読み込み直してください。');
  return metadata();
}

// Direct imports use their own numeric IDs and separate records in the
// existing meta store. No version upgrade or migration of large files.
const localKey = id => 'mscz/'+id;
export async function localRecord(id){
  const record=await read('meta',localKey(id));
  if(record){
    if(record.original)record.original=new Blob([record.original],{type:'application/octet-stream'});
    if(Array.isArray(record.pages))record.pages=record.pages.map(p=>new Blob([p],{type:'image/svg+xml'}));
  }
  return record;
}
async function changeSongs(action){
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['meta','assets'],'readwrite');
    const meta=tx.objectStore('meta'),assets=tx.objectStore('assets');
    let result,error;
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(error||Error('保存できませんでした。端末の空き容量をご確認ください。元のデータは保持されています。'));
    const a=meta.get('library'),b=meta.get('mscz-index'),c=meta.get('excluded');
    c.onsuccess=()=>{
      try{result=action(meta,assets,a.result,b.result||{next:1,songs:[]},c.result||{});}
      catch(e){error=e;tx.abort();}
    };
  });
}

export async function storeLocal(record,replace){
  // Do not depend on a temporary file URL supplied by the iOS Files picker.
  // Save detached bytes, including for the SVGs, before creating the transaction.
  const original=await record.original.arrayBuffer();
  const pages=await Promise.all(record.pages.map(page=>page.arrayBuffer()));
  return changeSongs((meta,assets,base,index)=>{
    const song=record.song;
    const duplicate=index.songs.find(s=>s.hash===song.hash&&s.id!==replace?.id);
    if(duplicate)return {song:duplicate,duplicate:true};
    if(replace){
      const i=index.songs.findIndex(s=>s.id===replace.id&&s.hash===replace.hash);
      if(i<0)throw Error('この曲の保存状態が変わりました。開き直してください。');
      song.sourceNumber=replace.sourceNumber;song.id=replace.id;
      index.songs[i]=song;
    }else{
      song.sourceNumber=index.next++;
      song.id=1000000+song.sourceNumber;
      index.songs.push(song);
    }
    meta.put({...record,original,pages},localKey(song.id));meta.put(index,'mscz-index');
    return {song};
  });
}

export function deleteSong(song){
  return changeSongs((meta,assets,base,index,excluded)=>{
    if(isLocal(song)){
      const i=index.songs.findIndex(s=>s.id===song.id&&s.hash===song.hash);
      if(i<0)throw Error('曲一覧を開き直してください。');
      index.songs.splice(i,1);
      meta.delete(localKey(song.id));meta.put(index,'mscz-index');
    }else{
      const target=base?.songs.find(s=>s.id===song.id&&s.title===song.title);
      if(!target)throw Error('保存用ファイルが更新されました。曲一覧を開き直してください。');
      excluded[target.id]=target.title;
      meta.put(excluded,'excluded');
      // Delete the actual PDF, MSCZ, pages, layers and playback data.
      // Existing IDs stay stable for all remaining favorites.
      for(const key of requiredAssets([target]).keys()){
        const request=assets.get(key);
        request.onsuccess=()=>{
          base.bytes=Math.max(0,(base.bytes||0)-(request.result?.blob?.size||request.result?.data?.byteLength||0));
          assets.delete(key);
          if(++done===count){
            if(base.songs.length)meta.put(base,'library');else meta.delete('library');
          }
        };
      }
      base.songs=base.songs.filter(s=>s.id!==target.id);
      const count=requiredAssets([target]).size;
      let done=0;
      base.assetCount-=count;
    }
  });
}

