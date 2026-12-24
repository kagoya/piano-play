import { FaceRoll } from './face-roll.js';
import { FaceCamera } from './face-camera.js';
import { FaceSignal, HeadCenter, headTarget, usesHead } from './face-signal.js';
import { visitAt } from './follow.js';
import { bindScoreTap, printedMeasure, splitHit } from './measure-tap.js';

const el=id=>document.getElementById(id);
function label(id,text){if(el(id).textContent!==text)el(id).textContent=text;}

// Both the full page image and the row SVG are centered with their native
// aspect ratio. Do not include the empty space above or beside the music.
function fittedBox(node,width,height){
  const box=node.getBoundingClientRect();
  const scale=Math.min(box.width/width,box.height/height);
  const w=width*scale,h=height*scale;
  return {x:box.left+(box.width-w)/2,y:box.top+(box.height-h)/2,w,h};
}

// A tap moves the reading position. Only the explicit start button hands
// the selected bar back to the player and closes the camera.
export function setupFaceReader({player,follower,annotations,split,roll,store,scoreView,onClose,onPlayBar}){
  const dialog=el('faceDialog'),reader=el('faceReader'),paper=el('facePaper'),halves=el('faceHalves');
  const marker=el('faceRowMarker'),one=el('faceOne'),groupButton=el('faceGroup');
  const barMarker=el('faceBarMarker'),playHere=el('facePlayHere');
  const steps=new FaceRoll({player,roll,split,annotations,store,scoreView});
  let rollIndex=0,repeatLayout=null,entryRate=null;
  const isPlayback=mode=>!!mode&&mode!=='split'&&mode!=='page';
  // The other score layouts live in the main window. Keep the live camera
  // attached and the music interactive by docking this dialog as a toolbar.
  function dock(on,closing=false){
    if(dialog.classList.contains('docked')===on)return;
    if(dialog.open)dialog.close();
    dialog.classList.toggle('docked',on);
    if(on)dialog.show();
    else if(!closing)dialog.showModal();
  }
  el('faceLineSize').addEventListener('change',()=>{
    const zoom=el('horizontalSize');
    zoom.value=el('faceLineSize').value;zoom.dispatchEvent(new Event('change'));
  });
  let selectedBar=null;
  function clearBar(){
    selectedBar=null;barMarker.hidden=true;playHere.hidden=true;
  }
  let byRow=store.get('faceByRow',false)===true;
  const layout=el('faceLayout'),method=el('faceMethod'),hold=el('faceHold');
  // Start existing installations in split view too. Save only explicit
  // choices made with the new default, independently of playback scrolling.
  const layoutKey='faceReaderLayout';
  const easy=el('faceEasy'),reverse=el('faceReverse'),jaw=el('faceJaw'),power=el('facePower'),start=el('faceStart');
  const gate=new FaceSignal(),center=new HeadCenter(),align=el('faceCenter');
  let lastYaw=null;
  let camera=null,ready=false,images=[],page=0,visit=0,size=1,lastLayout=null;
  let navTimer,noticeUntil=0,trialUntil=0;
  const prefs=()=>({mode:method.value,hold:Number(hold.value),easy:easy.checked,reverse:reverse.checked,openNext:jaw.checked,interval:isPlayback(layout.value)?1000:2000});
  function guide(){
    const head=usesHead(method.value),rolling=isPlayback(layout.value);
    el('faceRollHint').hidden=!rolling;
    label('faceStart',rolling?'小節再生を始める':lastLayout?'譜めくりに戻る':'譜めくりを始める');
    const what={eyes:'片目を閉じます。',mouth:'口を片側に寄せます。',both:'片目を閉じるか、口を片側に寄せます。',
      head:'正面から左右に約'+headTarget(easy.checked)+'°顔を向けます。',
      all:'顔を約'+headTarget(easy.checked)+'°横に向けるか、ウィンクや口を寄せる動きで操作します。'}[method.value];
    label('faceGuide',what+(reverse.checked?'左で次へ、右で前へ。':'右で次へ、左で前へ。')+
      (jaw.checked?'口を開けると常に次へ。口を閉じて':'元に戻して')+(rolling?'1秒':'2秒')+'あけます。');
    el('faceJawHint').hidden=!jaw.checked;
    align.hidden=!head||!ready;
    label('faceLeft',reverse.checked?'左で次へ':'左で前へ');
    label('faceRight',reverse.checked?'右で前へ':'右で次へ');
    gate.release();trialUntil=0;
  }
  align.addEventListener('click',()=>{
    if(!ready||!center.align(lastYaw))return;
    gate.reset();trialUntil=performance.now()+1000;
    label('faceResult','今の向きを正面に設定しました');
    el('faceMeter').style.transform='scaleX(0)';
    dialog.removeAttribute('data-side');
  });
  matchMedia('(orientation: portrait)').addEventListener('change',()=>{
    if(!camera)return;
    center.reset();lastYaw=null;gate.release();trialUntil=0;
  });
  for(const control of [layout,method,hold,easy,reverse,jaw]){
    const key=control===layout?layoutKey:control.id;
    if(control.type==='checkbox')control.checked=store.get(key,control.defaultChecked)===true;
    else if(control!==layout){
      // A saved duration from an older version may no longer be available.
      const defaultValue=control.value;
      control.value=store.get(key,defaultValue);
      if(control.selectedIndex<0)control.value=defaultValue;
    }
    control.addEventListener('change',()=>{
      store.set(key,control.type==='checkbox'?control.checked:control.value);
      guide();
    });
  }
  function resetStatus(message){
    center.reset();lastYaw=null;align.hidden=true;
    label('faceStatus','カメラ OFF');
    label('faceResult',message||'カメラをオンにして動作を確認');
    el('faceMeter').style.transform='scaleX(0)';
    dialog.removeAttribute('data-side');
    dialog.classList.remove('camera-on','detected');
    label('facePower','カメラをオン');
    start.disabled=true;
  }
  function stop(message){
    const old=camera;
    camera=null;ready=false;
    gate.reset();trialUntil=0;
    old?.stop();
    resetStatus(message);
  }
  function settings(closing=false){
    if(steps.active){
      rollIndex=steps.clock.index;
      visit=visitAt(visits(),steps.bar.t);
      page=steps.bar.page-1;
      steps.close();
    }
    clearBar();
    gate.release();trialUntil=0;
    clearTimeout(navTimer);
    dialog.classList.remove('reading');
    reader.hidden=true;
    dock(false,closing===true);
    guide();
    dialog.scrollTop=0;
  }
  function close(){
    if(dialog.open)player.standalone.stop();
    if(lastLayout){repeatLayout=lastLayout;onClose?.(atEnd());}
    stop();settings(true);
    marker.hidden=true;
    reader.classList.remove('reading-lower');
    paper.replaceChildren();
    for(const slot of halves.children){slot.replaceChildren();delete slot.dataset.group;}
    images=[];lastLayout=null;
    if(dialog.open){
      if(el('pulseDialog').open)el('pulseDialog').close();
      dialog.close();
    }
  }
  function open(preferred=null){
    if(dialog.open){
      if(scoreView.active)settings();
      return;
    }
    const currentLayout=preferred||scoreView.currentLayout();
    entryRate=player.playing?player.rate:null;
    const chosenPage=player.playing||player.position>=player.duration||document.body.classList.contains('score-only')
      ? 0 : Number(el('pageSelect').value);
    // Also cancel any audio or microphone start still awaiting permission or samples.
    player.pause();
    follower.stopScroll();
    images=[...follower.root.querySelectorAll('.score-paper img')];
    const pos=player.position>=player.duration?0:player.position;
    const ms=follower.measures;
    const current=ms[visitAt(ms,pos)];
    page=Math.max(0,(chosenPage||current?.page||1)-1);
    visit=follower.visits?.length?visitAt(follower.visits,pos):0;
    if(chosenPage&&chosenPage!==current?.page)visit=null;
    const canSplit=!!(ms.length&&annotations.pages.length);
    layout.querySelector('[value="split"]').disabled=!canSplit;
    for(const opt of layout.options)if(isPlayback(opt.value)){
      opt.disabled=!ms.length||(['pairs','roll','horizontal'].includes(opt.value)&&!canSplit);
    }
    const saved=currentLayout||store.get(layoutKey,'split');
    layout.value=Array.from(layout.options).some(o=>o.value===saved&&!o.disabled)?saved:canSplit?'split':'page';
    rollIndex=ms.length?visitAt(ms,pos):0;
    if(chosenPage&&chosenPage!==current?.page)rollIndex=Math.max(0,ms.findIndex(m=>m.page===chosenPage));
    settings();resetStatus();
    dialog.showModal();
  }
  function showNav(){
    el('faceNav').hidden=false;
    clearTimeout(navTimer);
    navTimer=setTimeout(()=>{el('faceNav').hidden=true;},3200);
  }
  function announce(text){
    noticeUntil=performance.now()+1250;
    label('faceLive',text);
  }
  const visits=()=>split.visits||follower.visits||[];
  const rows=()=>split.rows||follower.rows;
  const rowAt=i=>rows()[visits()[i]?.row];
  const firstOnPage=()=>visits().findIndex(v=>rows()[v.row]?.page===page+1);
  const stepping=()=>byRow&&visit>=0&&!!rowAt(visit);
  const total=()=>stepping()?visits().length:lastLayout==='split'?Math.ceil(visits().length/size):images.length;
  const index=()=>stepping()?visit:lastLayout==='split'?Math.floor(visit/size):page;
  const atEnd=()=>steps.active?steps.last:isPlayback(lastLayout)?rollIndex===follower.measures.length-1:index()>=total()-1;
  function markRow(){
    if(reader.hidden||steps.active)return;
    barMarker.hidden=true;
    const row=rowAt(visit),useSplit=lastLayout==='split';
    const node=useSplit?halves.querySelector('[data-visit="'+visit+'"]'):paper.firstElementChild;
    if(!node||!row||(!useSplit&&(row.page!==page+1||!node.naturalWidth))){
      marker.hidden=true;
      reader.classList.remove('reading-lower');
      return;
    }
    const area=reader.getBoundingClientRect();
    let rect;
    if(useSplit){
      const half=node.parentElement;
      if(!byRow&&size===2&&half.childElementCount===2){
        // Cover both row slots, including the gap. A tap may have selected
        // the second row, so keep the bar marker tied to node below.
        const first=half.firstElementChild.getBoundingClientRect();
        const last=half.lastElementChild.getBoundingClientRect();
        rect={x:first.left,y:first.top,w:first.width,h:last.bottom-first.top};
      }else{
        const view=node.viewBox.baseVal;
        rect=fittedBox(node,view.width,view.height);
      }
      // Reserve space outside the SVG so no notes lie under the border.
      rect.x-=9;rect.w+=18;rect.y-=4;rect.h+=8;
    }else{
      rect=fittedBox(node,node.naturalWidth,node.naturalHeight);
      const top=row.view?(row.first-row.view.y)/row.view.h:row.top;
      const bottom=row.view?(row.last-row.view.y)/row.view.h:row.bottom;
      const start=Math.max(0,top-.004);
      rect.y+=start*rect.h;
      rect.h*=Math.min(1,bottom+.004)-start;
    }
    marker.classList.toggle('on-page',!useSplit);
    Object.assign(marker.style,{left:rect.x-area.left+'px',top:rect.y-area.top+'px',
      width:rect.w+'px',height:rect.h+'px'});
    marker.hidden=false;
    if(selectedBar){
      const m=selectedBar;
      let left,width,top,height;
      if(useSplit){
        const v=row.view,box=node.viewBox.baseVal;
        const r=fittedBox(node,box.width,box.height),scale=r.w/box.width;
        left=r.x+(v.x+m.x*v.w-box.x)*scale;
        width=m.w*v.w*scale;
        top=r.y+(row.top-box.y)*scale;
        height=(row.bottom-row.top)*scale;
      }else{
        const r=fittedBox(node,node.naturalWidth,node.naturalHeight);
        left=r.x+m.x*r.w;width=m.w*r.w;
        top=r.y+m.y*r.h;height=m.h*r.h;
      }
      Object.assign(barMarker.style,{left:left-area.left+'px',top:top-area.top+'px',width:width+'px',height:height+'px'});
      barMarker.hidden=false;
    }
    reader.classList.toggle('reading-lower',rect.y+rect.h/2>area.top+area.height/2);
  }
  function render(){
    if(steps.active){steps.resize();return;}
    const useSplit=lastLayout==='split';
    paper.hidden=useSplit;halves.hidden=!useSplit;
    if(useSplit){
      size=innerHeight>innerWidth?2:1;
      halves.style.setProperty('--rows-per-half',size);
      // A row step inside a half only moves the marker. Turn the other half
      // once the player reaches the first row of the next group.
      const here=Math.floor(visit/size),other=(here+1)*size<visits().length?here+1:here-1;
      for(const [i,slot] of [...halves.children].entries()){
        const active=here%2===i,group=active?here:other;
        slot.classList.toggle('is-reading',active);
        const key=size+'-'+group;
        if(slot.dataset.group===key)continue;
        const parts=[];
        if(group>=0)for(let n=group*size;n<Math.min((group+1)*size,split.visits.length);n++){
          parts.push(split.copyRow(n,'reader'));
        }
        slot.replaceChildren(...parts);
        slot.dataset.group=key;
      }
    }else{
      const image=images[page];
      if(image&&paper.firstElementChild?.src!==image.src){
        const copy=new Image();
        copy.alt=image.alt;
        copy.addEventListener('load',()=>{if(copy===paper.firstElementChild&&lastLayout==='page')markRow();},{once:true});
        copy.src=image.src;
        paper.replaceChildren(copy);
        // Decode adjacent pages before the next gesture.
        for(const next of [images[page+1],images[page-1]])if(next)next.loading='eager';
      }
    }
    el('faceUnit').hidden=!rowAt(visit)||(useSplit&&size===1);
    one.setAttribute('aria-pressed',String(byRow));
    groupButton.setAttribute('aria-pressed',String(!byRow));
    label('faceGroup',useSplit?'2段ずつ':'ページごと');
    markRow();
    label('facePage',(index()+1)+' / '+total());
    el('facePrev').disabled=index()===0;
    el('faceNext').disabled=atEnd();
  }
  function returnToBeginning(){
    if(!ready||reader.hidden)return;
    clearBar();
    page=0;visit=0;rollIndex=0;
    // Keep the camera alignment and the delay after a recognized gesture.
    // A held turn must not advance the first row of the next pass.
    gate.release();
    clearTimeout(navTimer);
    el('faceNav').hidden=true;
    if(steps.active)steps.play(0,true);
    else render();
    announce('最初に戻りました');
  }
  function turn(direction){
    if(steps.active){steps.move(direction);return;}
    const next=index()+direction;
    if(next<0||next>=total()){
      announce(next<0?'最初の譜面です':'最後の譜面です');return;
    }
    clearBar();
    if(stepping()||lastLayout==='split'){
      visit=next*(stepping()?1:size);
      page=rowAt(visit).page-1;
    }else{
      page=next;
      visit=firstOnPage();
    }
    render();
    announce((direction>0?'次へ　':'前へ　')+(next+1)+' / '+total());
  }
  function sample(data,now){
    if(!ready)return;
    if(el('pulseDialog').open||scoreView.active&&document.querySelector('dialog[open]:not(#faceDialog)')){
      gate.release();return;
    }
    const head=usesHead(method.value);
    lastYaw=data?.yaw;
    const yaw=head?center.angle(lastYaw,now):null;
    const calibrating=head&&data&&yaw===null;
    const result=gate.read(head&&data?{...data,yaw}:data,now,prefs());
    const {state,kind,side,direction,progress}=result;
    dialog.classList.toggle('detected',!!data);
    const time=performance.now();
    const restore=result.closeMouth?'口を閉じてください':head?'正面に戻してください':'一度表情を戻してください';
    if(!reader.hidden){
      if(state==='turn'){
        if(!steps.active&&direction>0&&atEnd())returnToBeginning();
        else turn(direction);
      }else if(time>=noticeUntil){
        const last=atEnd();
        const action=direction<0?'前へ':last?'最初へ':'次へ';
        label('faceLive',!data?'顔を確認中':calibrating?'正面を向いてください':state==='center'?restore:
          state==='hold'?(kind==='open'?'口で'+action:side>0?action+' →':'← '+action):last?'次で最初へ':steps.active?'顔で小節送り':'顔で譜めくり');
      }
      return;
    }
    align.hidden=!head;
    align.disabled=!Number.isFinite(lastYaw)||Math.abs(lastYaw)>25;
    const angle=Math.round(Math.abs(yaw));
    label('faceStatus',!data?'顔を確認中':!head?'顔を検出':calibrating?'正面を確認中':
      angle<=2?'正面 0°':(yaw>0?'右 ':'左 ')+angle+'°');
    if(time<trialUntil&&data)return;
    const move=kind==='open'?'口を開ける':kind==='head'?(side>0?'顔を右へ':'顔を左へ'):kind==='eyes'?(side>0?'右目のウィンク':'左目のウィンク'):(side>0?'口を右へ':'口を左へ');
    const action=direction>0?'次へ':'前へ';
    const text=calibrating?'正面を向いて少しお待ちください':state==='lost'?'顔全体をカメラに映してください':state==='center'?restore:
      state==='ready'?'操作を試してください':state==='delay'?'次の操作までお待ちください':
      move+(state==='turn'?' ✓　':' … ')+action;
    label('faceResult',text);
    dialog.dataset.side=kind==='open'?'open':side>0?'right':side<0?'left':'';
    el('faceMeter').style.transform='scaleX('+(progress||0)+')';
    if(state==='turn')trialUntil=time+1350;
  }
  async function startCamera(){
    label('facePower','カメラを止める');
    label('faceStatus','準備中');
    label('faceResult','カメラの許可と顔認識の準備中…');
    const cam=camera=new FaceCamera(el('faceVideo'),sample,msg=>{
      if(camera===cam){settings();stop(msg);}
    });
    try{
      await cam.start();
      if(cam!==camera)return;
      ready=true;start.disabled=false;
      dialog.classList.add('camera-on');
      return true;
    }catch(e){
      if(cam===camera)stop(/[ぁ-んァ-ン一-龥]/.test(e.message)?e.message:'顔認識の準備に失敗しました。オンラインでアプリを開き直してください。');
    }
  }
  power.addEventListener('click',()=>camera?stop():startCamera());
  function startReading(){
    if(!ready)return;
    if(['split','page','roll','pairs'].includes(layout.value)&&follower.measures.length&&annotations.pages.length){
      try{split.prepare(annotations.pages);}catch(e){
        if(layout.value!=='page'){label('faceResult',e.message);return;}
      }
    }
    if(!rowAt(visit)||rowAt(visit).page!==page+1)visit=firstOnPage();
    if(layout.value==='split'){
      if(!split.visits?.length){label('faceResult','この曲は「1ページ」で開いてください。');return;}
      if(visit<0)visit=0;
      halves.classList.toggle('no-fingers',!annotations.fingers);
      halves.classList.toggle('no-solfege',!annotations.solfege);
      halves.style.setProperty('--finger-ink',annotations.fingerColor);
      halves.style.setProperty('--solfege-ink',annotations.solfegeColor);
    }
    if(rowAt(visit))page=rowAt(visit).page-1;
    const rolling=isPlayback(layout.value);
    if(rolling&&lastLayout&&!isPlayback(lastLayout)){
      const row=visits()[visit],bars=follower.measures;
      if(row&&Number.isFinite(row.t)&&visitAt(visits(),bars[rollIndex].t)!==visit)rollIndex=visitAt(bars,row.t);
    }
    lastLayout=layout.value;
    el('faceLineLabel').hidden=lastLayout!=='horizontal';
    el('faceLineSize').value=el('horizontalSize').value;
    reader.classList.toggle('roll-reading',rolling);
    for(const id of ['faceStepState','facePiano','faceSpeed','faceReplay'])el(id).hidden=!rolling;
    el('facePrev').disabled=false;el('faceNext').disabled=false;
    label('faceNext','次へ →');
    gate.reset();noticeUntil=0;
    label('faceLive','顔を確認中');
    dialog.classList.add('reading');reader.hidden=false;
    dialog.scrollTop=0;
    if(rolling){
      marker.hidden=barMarker.hidden=paper.hidden=halves.hidden=el('faceUnit').hidden=el('faceNav').hidden=true;
      reader.classList.remove('reading-lower');
      if(lastLayout!=='roll')dock(true);
      const rate=entryRate;entryRate=null;
      steps.open(rollIndex,lastLayout,rate).catch(e=>{
        if(!steps.active)return;
        settings();label('faceResult',e.message);
      });
    }else{render();showNav();}
    el('faceSettings').focus({preventScroll:true});
  }
  start.addEventListener('click',startReading);
  el('faceBeginning').addEventListener('click',returnToBeginning);
  for(const id of ['faceOpen','faceQuick','faceFollowing'])el(id).addEventListener('click',()=>open());
  for(const id of ['faceClose','faceEnd'])el(id).addEventListener('click',close);
  for(const id of ['faceSettings','faceEdit'])el(id).addEventListener('click',()=>settings());
  for(const button of [one,groupButton])button.addEventListener('click',()=>{
    byRow=button===one;
    store.set('faceByRow',byRow);
    gate.release();render();
    announce(button===one?'1段ずつ進みます':lastLayout==='split'?'2段ずつ進みます':'ページごとに進みます');
  });
  el('facePrev').addEventListener('click',()=>{turn(-1);showNav();});
  el('faceNext').addEventListener('click',()=>{turn(1);showNav();});
  playHere.addEventListener('click',()=>{
    if(!selectedBar)return;
    const bar=selectedBar;
    close();
    onPlayBar(bar);
  });
  function playMeasure(bar){
    if(!ready||!steps.ready||!follower.measures.includes(bar))return;
    gate.release();steps.play(follower.measures.indexOf(bar));el('faceNav').hidden=true;
  }
  function toggleNav(){
    if(el('faceNav').hidden)showNav();else el('faceNav').hidden=true;
  }
  bindScoreTap(reader,e=>{
    if(!ready||reader.hidden)return null;
    if(steps.active)return steps.hit(e);
    if(lastLayout==='split')return splitHit(halves,split,player,e);
    const image=paper.firstElementChild;
    if(!image?.naturalWidth)return null;
    const box=fittedBox(image,image.naturalWidth,image.naturalHeight);
    const current=visits()[visit];
    return printedMeasure(follower.measures,page+1,(e.clientX-box.x)/box.w,(e.clientY-box.y)/box.h,
      current?.t??player.position,current,player.mode==='ab'?player:null);
  },bar=>{
    if(!ready||reader.hidden||!follower.measures.includes(bar))return;
    if(steps.active){playMeasure(bar);return;}
    visit=visitAt(visits(),bar.t);page=bar.page-1;
    selectedBar=bar;rollIndex=follower.measures.indexOf(bar);
    playHere.textContent='第'+bar.measure+'小節から'+(player.waitMode?'練習':'再生');
    playHere.hidden=false;
    gate.release();render();showNav();
    announce('第'+bar.measure+'小節');
  },(e,held)=>{
    const x=e.clientX/innerWidth;
    if(!steps.active&&!held&&(x<.24||x>.76))turn(x<.24?-1:1);
    else toggleNav();
  });
  window.addEventListener('keydown',e=>{
    if(!scoreView.active||document.querySelector('dialog[open]:not(#faceDialog)'))return;
    if(e.key==='Escape'){
      e.preventDefault();e.stopPropagation();close();return;
    }
    if(!/SELECT|INPUT|TEXTAREA/.test(e.target.tagName)&&['ArrowRight','ArrowLeft'].includes(e.key)){
      e.preventDefault();e.stopPropagation();if(!e.repeat)turn(e.key==='ArrowRight'?1:-1);
    }
  },true);
  dialog.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(!reader.hidden&&e.target.tagName!=='SELECT'&&['ArrowRight','ArrowLeft'].includes(e.key)){
      e.preventDefault();if(!e.repeat)turn(e.key==='ArrowRight'?1:-1);
    }
  });
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('close',()=>{if(camera&&!dialog.open){player.standalone.stop();close();}});
  window.addEventListener('resize',()=>{if(!reader.hidden&&!scoreView.active)render();});
  window.addEventListener('pagehide',close);
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&dialog.open)close();});
  return {
    close(){if(dialog.open)close();},
    playMeasure,toggleNav,
    seek(t){playMeasure(follower.measures[visitAt(follower.measures,t)]);},
    async fromBeginning(){
      if(dialog.open)return;
      open(repeatLayout);
      page=0;visit=0;rollIndex=0;
      if(await startCamera())startReading();
    }
  };
}
