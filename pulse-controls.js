import { practicePulse, toneNames } from './metronome.js';

export function setupPulseControls({player,store,toast}){
  const el=id=>document.getElementById(id);
  const dialog=el('pulseDialog'),clock=player.standalone;
  const beats=el('pulseBeats'),bpm=el('pulseBpm'),range=el('pulseRange');
  const tone=el('pulseTone'),level=el('pulseLevel'),dots=el('pulseDots');
  let tempo=null,meter=null,frame=0,lastBeat=-1,locked=null;
  const groups=[];
  for(const [key,label] of Object.entries(toneNames))tone.add(new Option(label,key));
  tone.value=store.get('pulseTone','bell');
  if(!tone.value)tone.value='bell';
  player.tone=tone.value;
  level.value=store.get('pulseLevel',72);
  player.setClickVolume(Number(level.value)/100);
  beats.add(new Option('強拍なし','0'));
  for(let i=1;i<=12;i++)beats.add(new Option(i+'拍',String(i)));

  // Follow the chosen measure and practice speed until the independent
  // clock starts. Turning pages never seeks the score or resets the beat.
  function fromScore(){
    if(!player.notes.length)return {bpm:100,count:4};
    const time=player.position>=player.duration?0:player.position;
    return practicePulse(player.timingAt(time),player.rate);
  }
  function settings(){
    const auto=locked||fromScore();
    return {bpm:tempo??auto.bpm,count:meter??auto.count,tone:player.tone};
  }
  function showBeat(){
    const n=clock.beat;
    if(n===lastBeat)return;
    lastBeat=n;
    for(const {badge} of groups){
      badge.textContent=n||'';
      badge.hidden=!n;
      badge.classList.toggle('downbeat',n===1&&clock.options?.count>0);
    }
    Array.from(dots.children).forEach((dot,i)=>dot.classList.toggle('lit',i===n-1));
  }
  function animate(){
    showBeat();
    if(clock.source)frame=requestAnimationFrame(animate);
  }
  function refresh(){
    if(!clock.active)locked=null;
    const running=clock.active,opt=settings(),rate=opt.bpm;
    for(const {box,start,title,symbol,config,number} of groups){
      const mode=box.dataset.pulse,main=mode==='solo'||mode==='score';
      if(mode==='score'){
        box.hidden=player.playing;
        el('scoreOnlyMetronome').querySelector('span').textContent=player.playing?'メトロノーム':'再生と連動';
      }
      start.setAttribute('aria-pressed',String(running));
      start.setAttribute('aria-label',running?'メトロノームを停止':'メトロノームだけを鳴らす');
      symbol.textContent=running?'■':'▶';
      title.textContent=running?(main?'停止':'メトロノーム停止'):main?'単独で鳴らす':'メトロノーム';
      number.textContent=Number(rate.toFixed(1));
      config.setAttribute('aria-label','メトロノーム設定　'+rate+' BPM　'+(opt.count?opt.count+'拍':'強拍なし'));
    }
    if(document.activeElement!==bpm)bpm.value=Number(rate.toFixed(1));
    range.max=Math.max(240,Math.ceil(rate));range.value=Math.round(rate);
    if(opt.count>=beats.options.length)for(let n=beats.options.length;n<=opt.count;n++)beats.add(new Option(n+'拍',String(n)));
    beats.value=opt.count;
    if(dots.children.length!==(opt.count||1))dots.replaceChildren(...Array.from({length:opt.count||1},()=>document.createElement('i')));
    dots.classList.toggle('accented',!!opt.count);
    el('pulseReset').textContent=player.notes.length?'楽譜に合わせる':'初期値に戻す';
    el('pulseStart').setAttribute('aria-pressed',String(running));
    el('pulseStart').textContent=running?'■ メトロノームを停止':'▶ 単独で鳴らす';
    el('pulseHint').textContent=Number(level.value)===0?'音量が0です。スライダーで音量を上げてください。':
      player.playing?'単独で鳴らすと曲は一時停止します。音色と音量は曲の再生時にも使います。':
      '速さと拍数は単独練習用です。音色と音量は曲の再生時にも使います。';
    lastBeat=-1;showBeat();
  }
  function error(message){
    if(dialog.open)el('pulseHint').textContent=message;
    else if(el('faceDialog').open){
      if(el('faceReader').hidden)el('faceResult').textContent=message;
      else el('faceLive').textContent=message;
    }else toast(message);
  }
  async function toggle(){
    if(clock.active){clock.stop();return;}
    if(!Number(level.value)){
      if(!dialog.open)dialog.showModal();
      refresh();return;
    }
    const current=fromScore();
    try{
      const action=player.startStandalone(settings());
      if(clock.active)locked=current;
      await action;
    }catch(e){refresh();error(e.message);}
  }
  for(const box of document.querySelectorAll('[data-pulse]')){
    box.append(el('pulseButtons').content.cloneNode(true));
    const start=box.querySelector('.pulse-toggle'),config=box.querySelector('.pulse-config');
    const key=box.dataset.pulse;
    start.id=key+'Pulse';config.id=key+'PulseSettings';
    groups.push({box,start,config,badge:start.querySelector('.pulse-count'),title:start.querySelector('.pulse-text'),
      number:config.querySelector('b'),symbol:start.querySelector('.pulse-symbol')});
    start.addEventListener('click',toggle);
    config.addEventListener('click',()=>{refresh();dialog.showModal();});
  }
  player.addEventListener('pulsechange',()=>{
    cancelAnimationFrame(frame);
    refresh();
    if(clock.source)animate();
  });
  player.addEventListener('pulseinterrupted',()=>error('メトロノームを再開するには、もう一度タップしてください。'));
  player.addEventListener('change',refresh);
  function apply(){
    clock.configure(settings());
    refresh();
  }
  function setTempo(n){
    if(Number.isFinite(n))tempo=Math.min(420,Math.max(20,Math.round(n*10)/10));
    bpm.value=Number(settings().bpm.toFixed(1));
    apply();
  }
  bpm.addEventListener('change',()=>setTempo(bpm.valueAsNumber));
  bpm.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();bpm.blur();}});
  range.addEventListener('input',()=>setTempo(Number(range.value)));
  el('pulseDown').addEventListener('click',()=>setTempo(settings().bpm-1));
  el('pulseUp').addEventListener('click',()=>setTempo(settings().bpm+1));
  beats.addEventListener('change',()=>{meter=Number(beats.value);apply();});
  tone.addEventListener('change',()=>{player.tone=tone.value;store.set('pulseTone',tone.value);apply();});
  level.addEventListener('input',()=>{player.setClickVolume(Number(level.value)/100);store.set('pulseLevel',Number(level.value));refresh();});
  function reset(){
    tempo=null;meter=null;
    if(clock.active)locked=fromScore();
    apply();
  }
  el('pulseReset').addEventListener('click',reset);
  el('pulseDone').addEventListener('click',()=>dialog.close());
  el('pulseStart').addEventListener('click',toggle);
  dialog.addEventListener('keydown',e=>e.stopPropagation());
  refresh();
  return {refresh,reset};
}
