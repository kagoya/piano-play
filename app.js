// piano-release-53
import { addMSCZ, loadLocal } from './score-import.js?release=53';
import { AnnotationView } from './annotations.js?release=53';
import { metadata, asset, jsonAsset, importLibrary, verifyStored, isLocal, deleteSong, removedCount } from './library.js?release=53';
import { PianoPlayer, clamp } from './player.js';
import { ScoreFollower } from './follow.js';
import { beatPattern, readMeasureTiming } from './count-in.js?release=53';
import { ScoreOnlyMode } from './score-mode.js';
import { HorizontalScore } from './horizontal.js?release=53';
import { PianoRoll } from './piano-roll.js';
import { SplitScore } from './split-score.js';
import { setupPulseControls } from './pulse-controls.js';
import { FaceScore } from './face-score.js';
import { setupFaceReader } from './face-reader.js';
import { NoteFeedback, writtenNotes, practiceNotes } from './note-feedback.js';
import {noteName} from './mic-wait.js';
import {MicStaff} from './mic-staff.js';
import { bindScoreTap, pageHit, lineHit, splitHit } from './measure-tap.js';
const $ = id => document.getElementById(id), player = new PianoPlayer();
function setText(id,text){const el=$(id);if(el.textContent!==text)el.textContent=text;}
const store = { get(k, fallback) { try { return JSON.parse(localStorage.getItem('piano.' + k)) ?? fallback; } catch { return fallback; } }, set(k, v) { try { localStorage.setItem('piano.' + k, JSON.stringify(v)); } catch {} } };
const follower = new ScoreFollower($('score'), $('measurePosition'), $('trackingNotice'), $('followScore'));
let followScore = store.get('followScore', true);
const horizontal=new HorizontalScore($('horizontalScore'));
const split=new SplitScore($('splitScore'),follower);
const lineSize=$('horizontalSize'),lineSizes=$('horizontalSizes');
function setLineSize(value){
  lineSize.value=String(value);
  if(lineSize.selectedIndex<0)lineSize.value='100';
  for(const button of lineSizes.querySelectorAll('button')){
    button.setAttribute('aria-pressed',String(button.value===lineSize.value));
  }
  horizontal.zoom=Number(lineSize.value)/100;
  horizontal.resize();
}
function chooseLineSize(value){
  setLineSize(value);
  store.set('horizontalSize',Number(lineSize.value));
}
lineSize.addEventListener('change',()=>chooseLineSize(lineSize.value));
for(const option of lineSize.options){
  const button=document.createElement('button');
  button.value=option.value;button.textContent=option.textContent;
  button.addEventListener('click',()=>chooseLineSize(button.value));
  lineSizes.append(button);
}
setLineSize(store.get('horizontalSize',100));
const roll=new PianoRoll($('pianoRoll'),split,player);
const feedback=new NoteFeedback(horizontal,split,roll);
const scoreMode=new ScoreOnlyMode({root:$('score'),player,follower,horizontal,roll,onError:e=>toast(e.message),onEnter:()=>showLibrary(false),onLayoutChange:()=>{
  updateScore(player.position,true);
  feedback.show(player.waitPractice.feedback,player.waitPractice.heldNotes,player.position);
}});
let verticalMode=store.get('verticalMode','step');
if(!['step','flow','split'].includes(verticalMode))verticalMode='step';
let faceScore;
const verticalScroll=$('verticalScroll'),verticalModes=$('verticalModes');
function syncVerticalMode(){
  verticalScroll.value=followScore?verticalMode:'off';
  // Manual scrolling keeps the current page scale and margins.
  follower.setFlow(verticalMode==='flow');
  for(const button of verticalModes.children){
    button.setAttribute('aria-pressed',String(button.value===verticalScroll.value));
  }
  $('followScore').setAttribute('aria-pressed', String(followScore));
  $('followScore').textContent = `自動追従 ${followScore ? 'ON' : 'OFF'}`;
}
function chooseVerticalMode(value){
  followScore=value!=='off';
  if(followScore)verticalMode=value;
  store.set('followScore',followScore);store.set('verticalMode',verticalMode);
  syncVerticalMode();
  if(faceScore?.active){faceScore.resize();return;}
  if(ready&&!horizontal.active&&!roll.active){
    const pos=player.position;
    updateScore(pos,player.playing||scoreMode.active);
    feedback.show(player.waitPractice.feedback,player.waitPractice.heldNotes,pos);
  }
}
function updateScore(pos,force=false){
  if(!ready)return;
  if(faceScore?.active){faceScore.update(force);return;}
  if(roll.active){
    if(split.active)split.close();
    roll.update(pos,force);
    return;
  }
  if(horizontal.active){
    if(split.active)split.close();
    horizontal.update(pos);
    return;
  }
  if(verticalScroll.value==='split'&&(scoreMode.active||player.playing)){
    if(!split.active){
      try{split.open(annotations.pages);}
      catch(e){
        toast(e.message);
        verticalMode='step';
        syncVerticalMode();
      }
    }
    if(split.active){split.update(pos,player,force);return;}
  }
  if(split.active){
    split.close();
    follower.layoutPages();
    if(!followScore)follower.update(pos,false,true,true);
    force=true;
  }
  follower.update(pos,player.playing,followScore,followScore&&force);
}
for(const option of verticalScroll.options){
  const button=document.createElement('button');
  button.value=option.value;button.textContent=option.textContent;
  button.addEventListener('click',()=>chooseVerticalMode(button.value));
  verticalModes.append(button);
}
verticalScroll.addEventListener('change',()=>chooseVerticalMode(verticalScroll.value));
$('followScore').addEventListener('click',()=>chooseVerticalMode(followScore?'off':verticalMode));
syncVerticalMode();
let songs = [], selected = null, starFilter = 0, onlyFavorites = false, favorites = new Set(store.get('favorites', [])), zoom = 1, requestId = 0, ready = false, toastTimer;
$('countIn').value=String(store.get('countIn',0));if($('countIn').selectedIndex<0)$('countIn').value='0';
player.setCountIn(Number($('countIn').value));
$('countIn').addEventListener('change',()=>{player.setCountIn(Number($('countIn').value));store.set('countIn',Number($('countIn').value));});
const pulseControls=setupPulseControls({player,store,toast});
const metronomeButtons=[$('metronome'),$('scoreOnlyMetronome')];
function setMetronome(on){
  player.setMetronome(on);
  for(const button of metronomeButtons){
    button.setAttribute('aria-pressed',String(on));
    button.querySelector('b').textContent=on?'ON':'OFF';
  }
}
setMetronome(store.get('metronome',false)===true);
for(const button of metronomeButtons)button.addEventListener('click',()=>{
  setMetronome(!player.metronome);
  store.set('metronome',player.metronome);
  if(player.metronome&&player.waitMode)toast('マイク練習で音が混ざるときは、イヤホンをお使いください。');
});
const time = value => { const s = Math.max(0, Math.floor(value || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 4000); }
async function getJSON(path) {
  if (path === '/data/catalog.json') return (await metadata())?.songs || [];
  const match = path.match(/^\/data\/(\d{2,3}\/notes\.json)$/);
  if (!match) throw new Error('保存データを読み込めません。');
  return jsonAsset(match[1]);
}
const annotations=new AnnotationView({buttons:{fingers:[$('showFingers'),$('scoreOnlyFingers')],solfege:[$('showSolfege'),$('scoreOnlySolfege')]},colors:{fingers:[$('fingerColor')],solfege:[$('solfegeColor')]},read:store.get,save:store.set,makeURL:blobURL,onChange:view=>{horizontal.annotate(view);split.annotate(view);roll.annotate(view);},onError:e=>toast(e.message)});
// A completed face reading can be repeated from either set of controls.
// The player's paused position and microphone settings stay independent.
let repeatFace=false;
function setFaceRepeat(enabled){
  if(repeatFace===enabled)return;
  repeatFace=enabled;
  for(const id of ['resumeBeginning','scoreOnlyBeginning']){
    setText(id,enabled?'顔で最初から':id==='resumeBeginning'?'曲の最初から再生':'曲の最初から');
    if(enabled)$(id).title='カメラをオンにして顔での譜めくりを最初から始めます';
    else $(id).removeAttribute('title');
  }
}
faceScore=new FaceScore({scoreMode,horizontal,split,follower,annotations,verticalScroll,player,time});
const faceReader=setupFaceReader({player,follower,annotations,split,roll,store,scoreView:faceScore,onClose:setFaceRepeat,onPlayBar:bar=>playBar(bar,true)});
let objectURLs = [];
function revokeURLs() { for (const url of objectURLs) URL.revokeObjectURL(url); objectURLs = []; }
function blobURL(blob) { const url = URL.createObjectURL(blob); objectURLs.push(url); return url; }
// Build the two edition controls together so an older cached page can
// run the new module during a service worker update.
const specialFilter = document.createElement('button');
specialFilter.id = 'specialFilter';
specialFilter.dataset.stars = '-1';
specialFilter.setAttribute('aria-pressed', 'false');
specialFilter.textContent = '● 特別版';
specialFilter.hidden = true;
const localFilter=document.createElement('button');
localFilter.id='localFilter';localFilter.dataset.stars='-2';localFilter.hidden=true;
localFilter.setAttribute('aria-pressed','false');localFilter.textContent='追加曲';
document.querySelector('.filters').append(specialFilter,localFilter);
let editing=false,removing=null,busy=false;
const songSubtitle = document.createElement('div');
songSubtitle.id = 'songSubtitle';
songSubtitle.hidden = true;
$('songTitle').after(songSubtitle);
const isSpecial = s => s.collection === 'special';
const bookName = s => ({red:'赤',green:'緑',blue:'青',special:'特',mscz:'追'}[s.collection]||'');
const fullTitle = s => s.subtitle ? s.title + '（' + s.subtitle + '）' : s.title;
const rating = s => isLocal(s) ? 'MSCZ' : isSpecial(s) ? '●' : '★'.repeat(s.stars);
const scoreNumber=s=>bookName(s)+String(s.sourceNumber||s.id).padStart(2,'0');
// Read the introduction from the private score so the offline copy and MSCZ agree.
const introDialog = $('introDialog');
function setIntro(song, text = '') {
  if (introDialog.open) introDialog.close();
  $('openIntro').hidden = !text;
  $('introNumber').textContent = scoreNumber(song);
  $('introTitle').textContent = fullTitle(song);
  $('introText').textContent = text;
}
$('openIntro').addEventListener('click', () => {
  if (!$('introText').textContent) return;
  introDialog.showModal();
  introDialog.scrollTop = 0;
});
$('closeIntro').addEventListener('click', () => introDialog.close());
introDialog.addEventListener('click', e => {
  if (e.target !== introDialog) return;
  const rect = introDialog.getBoundingClientRect();
  if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) introDialog.close();
});
function renderList() {
  const query = $('search').value.trim().normalize('NFKC').toLocaleLowerCase('ja');
  const special = songs.some(isSpecial);
  localFilter.hidden=!songs.some(isLocal);
  if(localFilter.hidden&&starFilter===-2)selectFilter(0);
  if(!songs.length)editing=false;
  $('editSongs').hidden=!songs.length;
  $('editSongs').textContent=editing?'完了':'編集';
  $('editSongs').setAttribute('aria-pressed',String(editing));
  specialFilter.hidden = !special;
  if (!special && starFilter === -1) selectFilter(0);
  const words = query.split(/\s+/);
  const filtered = songs.filter(s => {
    if (starFilter === -2 ? !isLocal(s) : starFilter === -1 ? !isSpecial(s) : starFilter && s.stars !== starFilter) return false;
    if (onlyFavorites && !favorites.has(s.id)) return false;
    const text = [scoreNumber(s), fullTitle(s), s.keywords, isSpecial(s) ? '● 特別版' : ''].join(' ').normalize('NFKC').toLocaleLowerCase('ja');
    return words.every(word => text.includes(word));
  });
  $('savedSongCount').textContent = songs.length+' SCORES';
  $('songCount').textContent = `${filtered.length}曲 / 全${songs.length}曲`; $('songList').replaceChildren();
  for (const song of filtered) {
    const b = document.createElement('button'); b.className = 'song-item' + (selected?.id === song.id ? ' active' : ''); b.setAttribute('aria-current', selected?.id === song.id ? 'true' : 'false');
    const num = document.createElement('span'); num.className = 'num'; num.textContent = scoreNumber(song);
    const info = document.createElement('span'); info.className = 'song-info';
    const title = document.createElement('span'); title.className = 'title'; title.textContent = song.title;
    const details = document.createElement('span'); details.className = 'details';
    const stars = document.createElement('span'); stars.className = 'stars'; stars.textContent = rating(song);
    const duration = document.createElement('span'); duration.textContent = `${time(song.duration)} · ${song.pages}ページ`;
    info.append(title);
    if (song.subtitle) {
      const subtitle = document.createElement('span');
      subtitle.className = 'edition'; subtitle.textContent = song.subtitle; info.append(subtitle);
    }
    if (isSpecial(song)) {
      b.classList.add('special'); stars.setAttribute('aria-label', '特別版');
    }
    details.append(stars, duration); info.append(details); b.append(num, info);
    if (favorites.has(song.id)) { const heart = document.createElement('span'); heart.className = 'heart'; heart.textContent = '♥'; b.append(heart); }
    b.addEventListener('click', () => selectSong(song));
    if(editing){
      const row=document.createElement('div');row.className='song-edit-row';
      const remove=document.createElement('button');remove.type='button';remove.className='song-remove';remove.textContent='削除';
      remove.setAttribute('aria-label',fullTitle(song)+'を削除');
      remove.onclick=()=>askRemove(song);row.append(b,remove);$('songList').append(row);
    }else $('songList').append(b);
  }
  if (!filtered.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = songs.length?'該当する曲がありません。':'「曲を保存・更新」で楽譜を追加できます。'; $('songList').append(p); }
}
function showLibrary(open) { $('library').classList.toggle('open', open); $('backdrop').hidden = !open; $('openLibrary').setAttribute('aria-expanded', String(open)); if (open) $('search').focus(); }
function updateFavorite() { const on = selected && favorites.has(selected.id); $('favoriteButton').textContent = on ? '♥' : '♡'; $('favoriteButton').setAttribute('aria-pressed', String(!!on)); $('favoriteButton').setAttribute('aria-label', on ? 'お気に入りから削除' : 'お気に入りに追加'); }
async function selectSong(song) {
  faceReader.close();
  setIntro(song);
  setFaceRepeat(false);
  scoreMode.exit();feedback.clear();horizontal.load([],[]);split.clear();roll.clear();
  $('rollStart').disabled=true;
  $('horizontalStart').disabled=true;
  $('faceOpen').disabled=$('faceQuick').disabled=true;
  player.standalone.stop();pulseControls.reset();
  const id = ++requestId; ready = false; player.pause(); annotations.clear(); follower.clear(); selected = song; store.set('lastSong', song.id); showLibrary(false); renderList(); updateFavorite();
  $('play').disabled = true; $('status').textContent = '読み込み中'; $('songTitle').textContent = song.title; $('songNumber').textContent = `${scoreNumber(song)} / MY PIANO COLLECTION`;
  songSubtitle.textContent = song.subtitle || '';
  songSubtitle.hidden = !song.subtitle;
  $('reviewNotice').hidden=!['pending','inferred'].includes(song.reviewStatus);
  $('reviewNotice').textContent=isSpecial(song) && song.reviewStatus==='inferred'
    ?'参考資料から採譜した練習用の楽譜です。音符や指番号に推定を含みます。'
    :song.collection==='green' && song.reviewStatus==='inferred'
    ?'原本で読めない箇所は、同じフレーズや前後の音から補いました。'
    :song.reviewStatus==='inferred'?'原本で欠けている音符・指番号を参考動画から補完しています。欠損した歌詞は前後の文脈から補っています。':'原本との照合が未完了です。音符・リズム・指番号・歌詞には確認中の箇所があります。';
  $('songMeta').textContent = isLocal(song)
    ? '追加曲　·　MSCZ　·　'+song.pages+'ページ　·　'+song.measureCount+'小節　·　'+song.noteCount+'打鍵'
    : isSpecial(song)
    ? '● 特別版　·　ドレミ付き　·　' + song.pages + 'ページ'
    : `${bookName(song)?bookName(song)+'の楽譜　·　':''}難易度 ${'★'.repeat(song.stars)}　·　${song.pages}ページ　·　原本 p.${song.sourcePages.join('–')}`;
  document.title = `${fullTitle(song)} — わたしのピアノ`; $('duration').textContent = time(song.duration); $('currentTime').textContent = '0:00'; $('progress').value = 0;
  $('repeat').value = 'off'; $('practiceHint').textContent = '速度を変えても、音程はそのまま。';
  const prefix = String(song.id).padStart(2, '0') + '/';
  try {
    const local=isLocal(song)?await loadLocal(song):null;
    const [data, pdf, mscz, ...pages] = local?[local.data,null,local.original,...local.pages]:await Promise.all([jsonAsset(prefix + 'notes.json'), asset(prefix + 'score.pdf'), asset(prefix + 'score.mscz'), ...Array.from({length:song.pages},(_,i)=>asset(prefix + `page-${i+1}.webp`))]);
    if (id !== requestId) return;
    if (!Array.isArray(data.notes) || !data.notes.length || !Number.isFinite(data.duration) || data.duration <= 0) throw new Error('再生データが正しくありません。');
    let measureTiming=[],written=[],introduction='';
    if(local){
      measureTiming=data.timing;written=data.written;introduction=data.introduction;
      $('reviewNotice').hidden=!song.repairs?.length;
      $('reviewNotice').textContent=song.repairs?.length?'練習用に自動補正しました。'+song.repairs.join('、')+'。元のMSCZはそのままです。':'';
    }else try {
      measureTiming=await readMeasureTiming(mscz,data.tempo,score=>{
        introduction=score.querySelector('metaTag[name="曲紹介"]')?.textContent.trim() || '';
        written=writtenNotes(score);
      });
    } catch(e){toast('拍子を読み取れないため、この曲のカウントインは使えません。');}
    if(id!==requestId)return;
    setIntro(song,introduction);
    $('countIn').disabled=!measureTiming.length;
    revokeURLs(); $('pdfLink').hidden=!pdf;
    if(pdf)$('pdfLink').href=blobURL(pdf);else $('pdfLink').removeAttribute('href');
     $('msczLink').href = blobURL(mscz); $('msczLink').download = fullTitle(song) + '.mscz';
    $('pageCount').textContent = `全${song.pages}ページ`; $('pageSelect').replaceChildren(); $('score').replaceChildren();
    for (let index=0;index<pages.length;index++) {
      const p=index+1, option=document.createElement('option');option.value=p;option.textContent=`${p} / ${song.pages}`;$('pageSelect').append(option);
      const page=document.createElement('div');page.className='score-page';page.id=`page-${p}`;
      const img=document.createElement('img');img.src=blobURL(pages[index]);img.alt=`${fullTitle(song)} 楽譜 ${p}ページ`;img.loading=p===1?'eager':'lazy';img.decoding='async';img.width=1839;img.height=2600;
      img.addEventListener('error',()=>{if(selected?.id===song.id)toast('譜面を表示できません。保存用ファイルから復元してください。');});
      const paper=document.createElement('div');paper.className='score-paper';paper.append(img);
      const caption=document.createElement('div');caption.className='page-caption';caption.textContent=`${scoreNumber(song)} · ${fullTitle(song)}　/　${p}`;page.append(paper,caption);$('score').append(page);
    }
    $('annotationNotice').hidden=!!song.annotationLayers;
    if(song.annotationLayers){
      try{
        const blobs=local?pages:await Promise.all(Array.from({length:song.pages},(_,i)=>asset(prefix+`page-${i+1}.svgd`)));
        if(id!==requestId)return;
        await annotations.load([...$('score').querySelectorAll('.score-paper img')],blobs,!!local);
      }catch(e){if(id===requestId){annotations.clear();$('annotationNotice').hidden=false;toast(e.message);}}
      if(id!==requestId)return;
    }
    follower.load(data.tracking,data.duration,song.pages,annotations.bounds());
    horizontal.load(follower.measures,annotations.pages);
    const targets=local?data.notes:practiceNotes(data.notes,follower.measures,written);
    feedback.load(targets,written);
    roll.load(annotations.pages,written);
    player.load(data,measureTiming,targets);player.setCountIn(measureTiming.length?Number($('countIn').value):0); player.setRate(Number($('speed').value)); ready=true; pulseControls.refresh(); $('play').disabled=false; $('status').textContent='再生できます'; updateTransport();
  } catch(e) { if(id===requestId){$('status').textContent='読み込み失敗';toast(e.message);} }
}
const levelBars=document.querySelectorAll('.level-bar');
const badge=$('micBadge'),levels=$('badgeLevels');
const micStaff=new MicStaff(),micTools=document.querySelector('.mic-tools');
function showLiveStaff(){
  const mic=player.waitPractice;
  const slot=!player.waitMode||!mic.stream?null:
    player.testing?micTools:!player.playing?null:scoreMode.active?badge:$('followInput');
  micStaff.show(slot,mic.monitor.pitches);
}
const steps=Number(levels.getAttribute('aria-valuemax'));
const segments=Array.from({length:steps},(_,i)=>{
  const bar=document.createElement('span');
  bar.style.height=(24+76*i/(steps-1))+'%';
  return bar;
});
levels.append(...segments);
let lit=0;
// Show the microphone signal even when the pitch is wrong or a chord is incomplete.
function showInputLevel(level){
  const count=Math.ceil(level*steps);
  if(count===lit)return;
  for(let i=Math.min(lit,count);i<Math.max(lit,count);i++)segments[i].classList.toggle('lit',i<count);
  badge.classList.toggle('receiving',count>0);
  levels.setAttribute('aria-valuenow',String(count));
  lit=count;
}
function updateMeter(){
  const hide=!player.waitMode||!player.playing;
  $('followInput').hidden=hide;
  if(badge.hidden!==hide)badge.hidden=hide;
  showLiveStaff();
  if(!player.waitMode){showInputLevel(0);return;}
  const mic=player.waitPractice;
  const active=!!mic.stream&&(player.playing||player.testing);
  const warn=!!mic.problem||mic.needsReconnect;
  const state=mic.pending?'許可待ち':mic.problem?'接続できません':active?mic.inputState:'マイク停止中';
  const level=active?mic.level:0;
  const db=level>0?Math.round(mic.db)+' dB':'— dB';
  if($('micLevel').value!==level){
    $('micLevel').value=level;
    for(const bar of levelBars)bar.style.setProperty('--input-level',level.toFixed(3));
  }
  $('micLevel').setAttribute('aria-valuetext',state+(level?' '+db:''));
  setText('inputDb',db);setText('inputState',state);
  $('micBoost').hidden=!active||warn||!mic.adaptive;
  if(!$('micBoost').hidden)setText('micBoost','感度補正 +'+mic.boost+' dB');
  if(player.testing){
    const notes=mic.monitor.pitches;
    setText('micHeard',notes.length?'聞き取った音：'+notes.map(noteName).join('・'):
      level?'音が届いています。音の高さを確認中です。':'ピアノの音を待っています');
  }
  showInputLevel(level);
  setText('badgeState',state==='マイク一時停止'?'一時停止':state);setText('followState',state);
  $('micPanel').classList.toggle('problem',warn);
  badge.classList.toggle('problem',warn);
  $('badgeRetry').hidden=!warn;
  $('micRetry').hidden=mic.pending||(!active&&!mic.problem);
  $('micTest').hidden=player.playing;
  setText('micTest',mic.pending?'キャンセル':player.testing?'テスト終了':'マイクテスト');
  const advice=mic.problem||(mic.pending?'マイクの使用を許可してください。':
    warn?'音を出しても反応しない場合は、ほかの録音アプリを閉じて「再接続」を押してください。':
    player.testing?'ピアノを弾いて、水色の音符を確認してください。音が抜けるときは感度を「遠くの音・弱い音」に切り替えられます。テストは20秒です。':
    active?'小さな五線譜にはマイクが聞き取った音が水色で点灯します。楽譜と一致した音符は緑になります。':
    '「マイクテスト」で音量と音名を確認できます。感度の設定はこの端末に保存されます。');
  setText('micAdvice',advice);
}
function updateTransport() {
  if(faceScore?.active){faceScore.update();return;}
  const pos = player.position; $('currentTime').textContent = time(pos); $('progress').max = player.duration || 100; $('progress').value = pos; $('progress').setAttribute('aria-valuetext', time(pos));
  const counting=player.countInState,timing=player.timingAt(pos);
  updateMeter();
  scoreMode.sync();$('scoreOnlyStart').disabled=!ready;$('scoreOnly').disabled=!ready;
  $('horizontalStart').disabled=!ready||!horizontal.available;
  $('rollStart').disabled=!ready||!roll.available;
  setText('rollLabel',player.playing?'ピアノロールに切替':player.waitMode?'ピアノロールで練習':'ピアノロールで再生');
  $('faceOpen').disabled=$('faceQuick').disabled=!ready;
  setText('horizontalStart',player.playing?'横スクロールに切替':player.waitMode?'横スクロールで練習':'横スクロールで再生');
  $('countInPanel').hidden=!counting;
  if(counting){
    $('countInBeat').textContent=String(counting.beat);
    $('countInBar').textContent=`${counting.bar} / ${counting.bars} 小節 · ${counting.meterBeats}/${counting.unit}拍子`;
    if($('countInDots').children.length!==counting.beats){$('countInDots').replaceChildren(...Array.from({length:counting.beats},()=>document.createElement('span')));}
    Array.from($('countInDots').children).forEach((dot,i)=>dot.classList.toggle('active',i===counting.beat-1));
  }
  const pulse=player.metronome?beatPattern(timing).length:1;
  const beatLabel=({2:'二分音符',1.5:'付点四分音符',.5:'八分音符'})[pulse]||'♩';
  setText('countInHint',`${timing.beats}/${timing.unit}拍子 · ${beatLabel}=${Math.round(timing.bpm*player.rate/pulse)}`);
  $('followingPlayer').hidden = !player.playing || (!follower.measures.length&&!counting);
  const startLabel=player.waitMode?'練習開始':'再生';
  $('playLabel').textContent = player.playing ? '一時停止' : startLabel; $('playIcon').textContent = player.playing ? 'Ⅱ' : '▶'; $('play').setAttribute('aria-label', player.playing ? '一時停止' : startLabel);
  $('scoreOnlyStart').textContent=player.playing?'メニュー表示に切替':player.waitMode?'メニューを表示して練習':'メニューを表示して再生';
  $('resumeActions').hidden=!ready||player.playing;
  for(const id of ['resumeBeginning','resumeMeasure','scoreOnlyBeginning','scoreOnlyMeasure'])$(id).disabled=!ready;
  if (ready) setText('status',counting?`カウントイン ${counting.beat} / ${counting.beats}拍`:player.waitMode?(player.playing?'マイクで練習中':'待つ練習：停止中'):player.playing?'再生中':pos>=player.duration&&player.duration?'再生終了':'再生できます');
  $('micPanel').hidden=$('practiceHandLabel').hidden=$('chordRuleLabel').hidden=!player.waitMode;
  $('muteLeft').hidden=player.waitMode;$('muteRight').hidden=player.waitMode;
  const mic=player.waitPractice,target=player.playing?mic.clock?.target:null;
  const matched=mic.matched,remaining=target?.pitches.filter(p=>!matched.includes(p));
  const repeat=mic.repeat;
  const held=[...new Set([...mic.heldNotes.map(n=>n[2]),...repeat])];
  const continuing=held.length&&!matched.length&&(!target||target.t-player.position>.28*player.rate&&target.pitches.every(k=>held.includes(k)));
  const required=remaining?.map(k=>noteName(k)+(repeat.includes(k)?'（弾き直し）':'')).join('・');
  const anyChord=mic.chordRule==='any'&&target?.pitches.length>1;
  const targetText=anyChord?'どれか1音：'+required:
    target?(matched.length?`${matched.length} / ${target.pitches.length} 音一致　あと ${required}`:`次の音：${required}`):
    player.playing?'曲の終わりへ進んでいます':'開始すると次の音を表示します';
  setText('micTarget',targetText);setText('micStatus',mic.status);
  $('micTarget').hidden=!player.playing;
  $('micHeard').hidden=!player.playing&&!player.testing;
  $('micStatus').hidden=!player.playing&&!player.testing;
  const heard=mic.detected.filter(k=>!held.includes(k));
  if(!player.testing)setText('micHeard',[heard.length?'聞き取った音：'+heard.map(noteName).join('・'):'',held.length?'継続中：'+held.map(noteName).join('・'):''].filter(Boolean).join('　')||(mic.level?'音が届いています。次の音との一致を待っています。':'ピアノの音を待っています'));
  $('skipMicNote').disabled=!player.waitMode||!target||!!counting;
  $('scoreOnlyMic').hidden=!player.waitMode||!player.playing||!!counting;
  const banner=continuing?'継続中：'+held.map(noteName).join('・'):targetText;
  setText('scoreMicTarget',({both:'両手',left:'左手',right:'右手'}[mic.hand])+'　'+banner);
  $('scoreOnlySkip').hidden=!player.waitMode||!player.playing;$('scoreOnlySkip').disabled=$('skipMicNote').disabled;
  $('aTime').textContent = time(player.a); $('bTime').textContent = time(player.b);
  const range = $('loopRange'); range.hidden = player.mode !== 'ab'; range.style.left = `${player.duration ? player.a / player.duration * 100 : 0}%`; range.style.width = `${player.duration ? (player.b - player.a) / player.duration * 100 : 0}%`;
  // Measure the viewport after the count-in, toolbar and mic controls settle.
  updateScore(pos);
  feedback.show(player.waitPractice.feedback,player.waitPractice.heldNotes,pos);
  $('followNow').textContent = counting?`カウント ${counting.bar}/${counting.bars}小節 · ${counting.beat}/${counting.beats}拍`:`${$('measurePosition').textContent} · ${time(pos)}`;
}
$('search').addEventListener('input', renderList);
function selectFilter(value) {
  starFilter = value;
  for (const b of document.querySelectorAll('[data-stars]')) {
    const on = Number(b.dataset.stars) === value;
    b.classList.toggle('selected', on); b.setAttribute('aria-pressed', String(on));
  }
}
document.querySelectorAll('[data-stars]').forEach(b => b.addEventListener('click', () => {
  selectFilter(Number(b.dataset.stars)); renderList(); $('songList').scrollTop = 0;
}));
$('favoritesOnly').addEventListener('click', () => { onlyFavorites = !onlyFavorites; $('favoritesOnly').setAttribute('aria-pressed', String(onlyFavorites)); $('favoritesOnly').textContent = onlyFavorites ? '♥ お気に入り' : '♡ お気に入り'; renderList(); });
$('favoriteButton').addEventListener('click', () => { if (!selected) return; if (favorites.has(selected.id)) favorites.delete(selected.id); else favorites.add(selected.id); store.set('favorites', [...favorites]); updateFavorite(); renderList(); });
$('openLibrary').addEventListener('click', () => showLibrary(true)); $('closeLibrary').addEventListener('click', () => showLibrary(false)); $('backdrop').addEventListener('click', () => showLibrary(false));
async function beginPlayback(scoreOnly=true,layout=scoreMode.layout){
  if(!ready||$('play').disabled)return;
  if(player.waitMode&&player.waitPractice.pending)return;
  setFaceRepeat(false);
  if(player.waitMode)try{feedback.prepare();}catch(e){toast(e.message);}
  if(scoreOnly){if(!scoreMode.enter(layout))return;}else scoreMode.exit();
  // Both play buttons must stay disabled until the audio is ready.
  $('play').disabled=true;scoreMode.sync();
  try{await player.play();}catch(e){if(player.waitMode)scoreMode.exit();$('status').textContent='再生を開始できません';toast(e.message);}
  finally{
    $('play').disabled=!ready;updateTransport();
    if(player.playing&&(roll.active||follower.continuous&&(follower.threeRows||follower.portrait||follower.flowEnabled||split.active)&&followScore))scoreMode.hideControls();
    else if(scoreMode.active)scoreMode.showControls();
  }
}
$('play').addEventListener('click',()=>{if(player.playing)player.pause();else beginPlayback(true);});
for(const [id,layout] of [['horizontalStart','horizontal'],['rollStart','roll']]){
  $(id).addEventListener('click',()=>{if(player.playing)scoreMode.enter(layout);else beginPlayback(true,layout);});
}
$('scoreOnlyStart').addEventListener('click',()=>{if(player.playing)scoreMode.exit();else beginPlayback(false);});
async function playBar(bar,only=scoreMode.active){
  if(faceScore.active){faceReader.playMeasure(bar);return;}
  if(!ready||!follower.measures.includes(bar)||$('play').disabled||player.waitPractice.pending)return;
  const region=player.mode==='ab';
  setFaceRepeat(false);
  scoreMode.hideControls();
  feedback.clear();
  player.restartBar(bar.t);
  if(region&&player.mode!=='ab'){
    $('repeat').value='off';
    $('practiceHint').textContent='速度を変えても、音程はそのまま。';
    toast('区間外の小節を選んだため、A–Bの繰り返しを解除しました。');
  }
  if(!player.playing)await beginPlayback(only);
  if(player.playing){
    scoreMode.hideControls();
    updateScore(player.position,true);
  }
}
function togglePanel(){
  if(faceScore.active){faceReader.toggleNav();return;}
  if(!scoreMode.active)return;
  if(scoreMode.controls.hidden)scoreMode.showControls();else scoreMode.hideControls();
}
bindScoreTap(follower.root,e=>pageHit(follower,faceScore.steps||player,e),playBar,togglePanel);
bindScoreTap(horizontal.root,e=>lineHit(horizontal,e),playBar,togglePanel);
bindScoreTap(roll.root,e=>roll.hit(e),playBar,togglePanel);
bindScoreTap(split.root,e=>splitHit(split.root,split,faceScore.steps||player,e),playBar,togglePanel);
async function resumeFrom(beginning){
  if(!ready)return;
  if(beginning&&repeatFace)return faceReader.fromBeginning();
  const wasScoreOnly=scoreMode.active,position=beginning?0:player.measureStart();player.pause();
  if(beginning&&player.mode==='ab'){player.setLoop('off');$('repeat').value='off';}
  player.seek(position);await beginPlayback(wasScoreOnly);
}
for(const id of ['resumeBeginning','scoreOnlyBeginning'])$(id).addEventListener('click',()=>resumeFrom(true));
for(const id of ['resumeMeasure','scoreOnlyMeasure'])$(id).addEventListener('click',()=>resumeFrom(false));
$('pauseFollowing').addEventListener('click', () => player.pause());
player.waitPractice.hand=$('practiceHand').value;
$('practiceMode').addEventListener('change',()=>{
  setFaceRepeat(false);
  player.setWaitMode($('practiceMode').value==='mic');
});
$('practiceHand').addEventListener('change',()=>player.setPracticeHand($('practiceHand').value));
function setChordRule(value,save=true){
  const any=value==='any',rule=any?'any':'all';
  player.waitPractice.chordRule=rule;
  $('chordRule').value=rule;
  $('scoreChord').setAttribute('aria-pressed',String(any));
  setText('scoreChord',any?'和音 ゆるめ':'和音 標準');
  if(save){
    store.set('chordRule',rule);
    updateTransport();
  }
}
setChordRule(store.get('chordRule','all'),false);
$('chordRule').addEventListener('change',e=>setChordRule(e.target.value));
$('scoreChord').addEventListener('click',()=>setChordRule(player.waitPractice.chordRule==='any'?'all':'any'));
const sensitivity=$('micSensitivity');
sensitivity.value=store.get('micSensitivity','auto');
if(!sensitivity.value)sensitivity.value='auto';
player.waitPractice.sensitivity=sensitivity.value;
sensitivity.addEventListener('change',()=>{
  player.waitPractice.sensitivity=sensitivity.value;
  store.set('micSensitivity',sensitivity.value);
  updateMeter();
});
$('micTest').addEventListener('click',async()=>{
  if(player.testing||player.waitPractice.pending){player.pause();return;}
  setFaceRepeat(false);
  try{await player.testMic();}catch(e){toast(e.message);}
});
async function reconnectMic(){
  if(player.waitPractice.pending)return;
  setFaceRepeat(false);
  try{await player.reconnectMic();}catch(e){toast(e.message);}
}
for(const id of ['micRetry','badgeRetry'])$(id).addEventListener('click',reconnectMic);
player.addEventListener('meter',updateMeter);
player.addEventListener('micerror',()=>{scoreMode.exit();toast(player.waitPractice.problem);});
for(const id of ['skipMicNote','scoreOnlySkip'])$(id).addEventListener('click',()=>player.waitPractice.skip());
$('restart').addEventListener('click', () => player.seek(player.mode === 'ab' ? player.a : 0));
$('progress').addEventListener('input', () => { if (ready&&!faceScore.active) player.seek(Number($('progress').value)); });
$('progress').addEventListener('change',()=>{if(faceScore.active)faceReader.seek(Number($('progress').value));});
$('rollSpeed').replaceChildren(...Array.from($('speed').options,o=>o.cloneNode(true)));
$('rollSpeed').addEventListener('change',()=>{$('speed').value=$('rollSpeed').value;setSpeed();});
function setSpeed() { $('rollSpeed').value=$('speed').value;player.setRate(Number($('speed').value)); store.set('speed', Number($('speed').value)); }
$('speed').value = String(store.get('speed', 1)); if ($('speed').selectedIndex < 0) $('speed').value = '1'; $('speed').addEventListener('change', setSpeed);
$('rollSpeed').value=$('speed').value;
for (const [id, delta] of [['slower', -1], ['faster', 1]]) $(id).addEventListener('click', () => { $('speed').selectedIndex = clamp($('speed').selectedIndex + delta, 0, $('speed').options.length - 1); setSpeed(); });
$('repeat').addEventListener('change', () => { if (!ready) { $('repeat').value = 'off'; return; } player.setLoop($('repeat').value); $('practiceHint').textContent = player.mode === 'ab' ? 'バーで位置を選び、A・Bを押して区間を設定。' : player.mode === 'all' ? '曲の最後まで進むと、先頭に戻ります。' : '速度を変えても、音程はそのまま。'; });
function setMarker(which) {
  if (!ready) return; const pos = player.position;
  if (which === 'a') { if (pos > player.b - .5) { toast('開始位置Aは、終了位置Bより0.5秒以上前にしてください。'); return; } player.setLoop(player.mode, pos, player.b); }
  else { if (pos < player.a + .5) { toast('終了位置Bは、開始位置Aより0.5秒以上後にしてください。'); return; } player.setLoop(player.mode, player.a, pos); }
  toast(`${which.toUpperCase()}を ${time(pos)} に設定しました`);
}
$('setA').addEventListener('click', () => setMarker('a')); $('setB').addEventListener('click', () => setMarker('b')); $('resetAB').addEventListener('click', () => { if (ready) { player.setLoop(player.mode, 0, player.duration); toast('区間を曲全体に戻しました'); } });
$('volume').value = String(store.get('volume', 70)); player.setVolume(Number($('volume').value) / 100); $('volume').addEventListener('input', () => { player.setVolume(Number($('volume').value) / 100);faceScore.steps?.gateSound(); store.set('volume', Number($('volume').value)); });
for (const [id, hand] of [['muteLeft', 'left'], ['muteRight', 'right']]) $(id).addEventListener('click', () => { const muted = $(id).getAttribute('aria-pressed') !== 'true'; $(id).setAttribute('aria-pressed', String(muted)); $(id).textContent = `${hand === 'left' ? '左手' : '右手'} ${muted ? 'OFF' : 'ON'}`; player.mute(hand, muted); });
function setZoom(value) { zoom = clamp(value, .75, 2); $('score').style.setProperty('--zoom', zoom); $('zoomLabel').textContent = Math.round(zoom * 100) + '%'; if(faceScore.active)faceScore.resize();else if(ready)follower.update(player.position,player.playing&&!player.countInState,followScore,followScore); }
window.addEventListener('resize',()=>{if(ready)requestAnimationFrame(()=>{
  if(faceScore.active){faceScore.resize();return;}
  if(roll.active){roll.update(player.position,true);return;}
  if(horizontal.active||!ready)return;
  if(split.active){
    const pos=player.position;
    split.update(pos,player,true);
    feedback.show(player.waitPractice.feedback,player.waitPractice.heldNotes,pos);
    return;
  }
  if(follower.continuous)follower.layoutPages();
  follower.update(player.position,player.playing&&!player.countInState,followScore,followScore);
});});
$('zoomOut').addEventListener('click', () => setZoom(zoom - .25)); $('zoomIn').addEventListener('click', () => setZoom(zoom + .25));
$('pageSelect').addEventListener('change', () => { const element = $('page-' + $('pageSelect').value), y = element.getBoundingClientRect().top + window.scrollY - 80; window.scrollTo({ top: y, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); });
$('helpButton').addEventListener('click', () => $('help').showModal()); $('closeHelp').addEventListener('click', () => $('help').close());
player.addEventListener('loading', () => {$('status').textContent='ピアノ音源を準備中…';});
player.addEventListener('change', updateTransport);
let lastTransport=0;
player.addEventListener('tick',()=>{
  // Move the score every frame without rebuilding the hidden controls.
  const flowing=scoreMode.active&&followScore&&follower.flowEnabled&&!player.countInState;
  if((roll.active||horizontal.active||flowing||split.active&&!player.countInState)&&performance.now()-lastTransport<90&&feedback.last===player.waitPractice.feedback){
    if(player.waitMode){showInputLevel(player.waitPractice.level);showLiveStaff();}
    const pos=player.position;
    updateScore(pos);
    feedback.show(player.waitPractice.feedback,player.waitPractice.heldNotes,pos);
  }else{lastTransport=performance.now();updateTransport();}
});
player.addEventListener('interrupted', () => toast('再生を一時停止しました。続けるには「再生」を押してください。'));
// The home-screen app can return with an unresponsive audio session.
// Recreate it on the next explicit tap, never reopen a background mic.
function leavePage(){player.pause();player.discardAudio();if($('pulseDialog').open)$('pulseDialog').close();}
document.addEventListener('visibilitychange', () => { if (document.hidden) leavePage(); }); window.addEventListener('pagehide', leavePage);
document.addEventListener('keydown', e => { if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA|BUTTON/.test(document.activeElement.tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); $('play').click(); } if (e.key === 'Escape') showLibrary(false); });
let offlineShellReady = false;
function networkState() { $('networkState').textContent = navigator.onLine ? '端末内で再生' : 'オフライン'; $('networkState').classList.toggle('network-offline', !navigator.onLine); }
window.addEventListener('online',networkState);window.addEventListener('offline',networkState);networkState();
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function openStorage() {
  faceReader.close();
  $('standaloneHint').textContent = standalone() ? 'ホーム画面アプリで開いています。この画面で曲を保存してください。' : 'iPadでは、ホーム画面に追加してから、そのアイコンで開き直して読み込んでください。PCでもこの画面から保存できます。';
  $('restoreDeleted').checked=false;$('restoreOption').hidden=true;
  removedCount().then(n=>{$('restoreOption').hidden=!n;}).catch(()=>{});
  $('storageDialog').showModal();
}
$('openStorage').addEventListener('click',openStorage);$('setupImport').addEventListener('click',openStorage);$('closeStorage').addEventListener('click',()=>$('storageDialog').close());
$('chooseLibrary').addEventListener('click',()=>$('libraryFile').click());
async function loadSavedLibrary(preferred,keep=false) {
  let info=await verifyStored();
  songs=info?.songs||[];renderList();
  $('setupPanel').hidden=!!info;document.querySelector('.practice').hidden=!info;document.querySelector('.score-section').hidden=!info;document.querySelector('.main-footer').hidden=!info;
  if(info){$('storageState').textContent=offlineShellReady?`${songs.length}曲 保存済み · PCなしで使えます`:`${songs.length}曲 保存済み · アプリの保存を準備中`;const requested=Number(new URLSearchParams(location.search).get('song'));if(!keep||!songs.some(s=>s.id===selected?.id))
    await selectSong(songs.find(s=>s.id===preferred)||songs.find(s=>s.id===requested)||songs.find(s=>s.id===store.get('lastSong',1))||songs[0]);}
  else{
    ++requestId;ready=false;selected=null;player.pause();player.standalone.stop();faceReader.close();
    scoreMode.exit();annotations.clear();follower.clear();horizontal.load([],[]);split.clear();roll.clear();feedback.clear();
    revokeURLs();$('score').replaceChildren();$('play').disabled=true;updateFavorite();$('openIntro').hidden=true;$('introText').textContent='';
    $('reviewNotice').hidden=true;$('songSubtitle').hidden=true;
    document.title='わたしのピアノ';$('songTitle').textContent='わたしのピアノ';$('songMeta').textContent='PCなしで使える、あなただけの練習室。';$('songNumber').textContent='YOUR OFFLINE PIANO ROOM';$('storageState').textContent='曲はまだ保存されていません';}
}
const updater=$('checkRelease');
if(updater){
  updater.onclick=()=>{if(!$('chooseLibrary').disabled)location.assign('./update.html');};
  // A page that is already running keeps its old JS until it is reopened.
  navigator.serviceWorker?.addEventListener('controllerchange',async()=>{
    if(!(await caches.has('piano-offline:' + new URL('./',import.meta.url).pathname + ':v53'))){
      updater.textContent='新版を開く';
      if(!$('chooseLibrary').disabled)toast('アプリを更新しました。「曲を保存・更新」から新版を開けます。');
    }
  });
}
const prepareShell=(async()=>{
  try {
    if(!('serviceWorker'in navigator)||!window.isSecureContext)throw new Error('オフライン保存にはHTTPSでアプリを開く必要があります。案内されたサイトのURLから開いてください。');
    const existing = await navigator.serviceWorker.getRegistration('./');
    if (!existing?.active || existing.active.scriptURL!==new URL('./sw.js',import.meta.url).href) await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
    else existing.update().catch(()=>{});
    await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(new Error('アプリの保存を完了できません。オンラインで開き直してください。')),120000))]);
    const cache=await caches.open('piano-offline:' + new URL('./',import.meta.url).pathname + ':v53');
    for(const file of ['score-import.js','mscz-reader.js','score-engraver.js','score-glyphs.js','SCORE_NOTICES.txt','index.html','app.js','library.js','player.js', 'metronome.js','pulse-controls.js','metronome-samples.js','mic-wait.js','mic-staff.js','piano-input.js','count-in.js','pako-inflate.js','piano-samples.js','piano.bank','follow.js','score-mode.js','measure-tap.js','annotations.js','horizontal.js','piano-roll.js','split-score.js','note-feedback.js','face-signal.js','face-camera.js','face-reader.js','face-roll.js','face-score.js','face-worker.js','mp-vision.js','mp-wasm.js','mp-vision.wasm','face_landmarker.task','MEDIAPIPE_LICENSE.txt','MEDIAPIPE_NOTICE.txt','style.css','manifest.webmanifest','icon-192.png','icon-512.png'])if(!(await cache.match(new URL('./'+file,location.href).href,{ignoreSearch:true})))throw new Error('アプリ・音源・顔認識用のファイルが不足しています。オンラインで開き直してください。');
    offlineShellReady=true;const info=await metadata();if(info)$('storageState').textContent=`${info.songs.length}曲 保存済み · PCなしで使えます`;
    $('offlineHint').textContent='オフラインの準備ができました。楽譜はこの端末にだけ保存されます。';
  }catch(e){$('offlineHint').textContent=e.message;$('storageState').textContent='オフライン準備が未完了です';}
})();
$('editSongs').onclick=()=>{editing=!editing;renderList();};
function askRemove(song){
  if(busy)return;
  removing=song;
  $('removeOrigin').textContent=scoreNumber(song)+'　·　'+(isLocal(song)?'MSCZから追加':'保存用ファイルから取り込み');
  $('removeTitle').textContent=fullTitle(song);
  $('removeHint').textContent='この曲の譜面・再生データ・お気に入りを削除します。元のファイルには影響しません。'+
    (isLocal(song)?'元のMSCZから再追加できます。':'再度必要になったら、保存用ファイルの取り込み時に「削除した曲も取り込み直す」を選びます。');
  $('removeError').hidden=true;$('removeDialog').showModal();
}
$('cancelRemove').onclick=()=>$('removeDialog').close();
$('removeDialog').oncancel=e=>{if(busy)e.preventDefault();};
$('confirmRemove').onclick=async()=>{
  if(!removing||busy)return;
  const song=removing,active=selected?.id===song.id;
  const neighbor=songs[songs.indexOf(song)+1]||songs[songs.indexOf(song)-1];
  busy=true;$('confirmRemove').disabled=$('cancelRemove').disabled=true;
  try{
    if(active){player.pause();player.standalone.stop();}
    await deleteSong(song);
    favorites.delete(song.id);store.set('favorites',[...favorites]);
    $('removeDialog').close();removing=null;
    if(active)store.set('lastSong',neighbor?.id||null);
    await loadSavedLibrary(neighbor?.id,!active);
    if(!songs.length)showLibrary(false);
    else if(active&&editing&&matchMedia('(max-width: 900px)').matches)showLibrary(true);
    toast('「'+song.title+'」をこの端末から削除しました。');
  }catch(e){$('removeError').textContent=e.message;$('removeError').hidden=false;toast(e.message);}
  finally{busy=false;$('confirmRemove').disabled=$('cancelRemove').disabled=false;}
};
function clearFilters(){
  editing=false;selectFilter(0);$('search').value='';onlyFavorites=false;
  $('favoritesOnly').setAttribute('aria-pressed','false');$('favoritesOnly').textContent='♡ お気に入り';
}
function lockImport(on){
  busy=on;
  for(const id of ['chooseLibrary','chooseMSCZ','closeStorage','checkRelease','restoreDeleted'])$(id).disabled=on;
  $('importProgress').hidden=!on;
  $('importProgress').removeAttribute('value');
}
$('storageDialog').oncancel=e=>{if(busy)e.preventDefault();};
$('chooseMSCZ').onclick=()=>$('msczFile').click();
$('quickMSCZ').onclick=()=>$('msczFile').click();
async function takeFile(input){
  const file=input.files[0];if(!file||busy)return;
  const single=/\.mscz$/i.test(file.name);
  if(!$('storageDialog').open)openStorage();
  const message=$('importStatus');
  message.classList.remove('error');message.textContent='ファイルを確認しています…';
  player.standalone.stop();player.pause();lockImport(true);
  try{
    if(single){
      const {song,duplicate}=await addMSCZ(file,songs,t=>{message.textContent=t;});
      clearFilters();
      await loadSavedLibrary(song.id);
      const result=duplicate?'同じMSCZが登録済みです。':song.repairs.length?'自動補正して保存しました。':'検査して保存しました。';
      message.textContent='「'+song.title+'」　'+result+' '+song.measureCount+'小節・'+song.noteCount+'打鍵';
      if(ready){
        $('storageDialog').close();toast(message.textContent);
        const active=$('songList').querySelector('.active');
        if(active)$('songList').scrollTop=Math.max(0,active.offsetTop-$('songList').offsetTop-30);
      }
      else throw Error('再生準備が完了しませんでした。元のMSCZを確認してください。');
    }else{
      if(!/\.pianolib$/i.test(file.name))throw Error('MSCZ または保存用ファイル（.pianolib）を選んでください。');
      const info=await importLibrary(file,(n,total)=>{
        $('importProgress').max=total;$('importProgress').value=n;
        message.textContent='保存の準備　'+n+' / '+total;
      },$('restoreDeleted').checked);
      clearFilters();await loadSavedLibrary();
      $('restoreDeleted').checked=false;$('restoreOption').hidden=!(await removedCount());
      const local=songs.filter(isLocal).length;
      message.textContent=info.songs.length+'曲・全'+info.songs.reduce((a,s)=>a+s.pages,0)+'ページを保存しました。'+
        (local?'追加曲'+local+'曲も残っています。':'')+(offlineShellReady?'PCを停止して使えます。':'');
      toast(message.textContent);
    }
    navigator.storage?.persist?.().catch(()=>{});
    $('offlineHint').textContent='復元に備えて、元のファイルも「ファイル」アプリに残してください。';
  }catch(e){
    message.classList.add('error');message.textContent=e.message||'ファイルを読み込めませんでした。';
    message.scrollIntoView({block:'nearest'});toast(message.textContent);
  }finally{lockImport(false);input.value='';}
}
for(const id of ['libraryFile','msczFile'])$(id).onchange=()=>takeFile($(id));
try{
  await loadSavedLibrary();
  const link = new URL(location.href);
  if (link.searchParams.get('import') === '1') {
    link.searchParams.delete('import');
    history.replaceState(null,'',link.href);
    openStorage();
  }
}catch(e){$('songTitle').textContent='保存状態を確認してください';$('storageState').textContent=e.message;toast(e.message);}
