import { FaceCamera } from './face-camera.js';
import { FaceSignal, HeadCenter, headTarget, usesHead } from './face-signal.js';
import { visitAt } from './follow.js';

const el=id=>document.getElementById(id);
function label(id,text){if(el(id).textContent!==text)el(id).textContent=text;}

// This reader owns only the displayed position. It never seeks or restarts audio.
export function setupFaceReader({player,follower,annotations,split,store}){
  const dialog=el('faceDialog'),reader=el('faceReader'),paper=el('facePaper'),halves=el('faceHalves');
  const layout=el('faceLayout'),method=el('faceMethod'),hold=el('faceHold');
  const easy=el('faceEasy'),reverse=el('faceReverse'),power=el('facePower'),start=el('faceStart');
  const gate=new FaceSignal(),center=new HeadCenter(),align=el('faceCenter');
  let lastYaw=null;
  let camera=null,ready=false,images=[],page=0,visit=0,size=1,lastLayout=null;
  let navTimer,noticeUntil=0,trialUntil=0;
  const prefs=()=>({mode:method.value,hold:Number(hold.value),easy:easy.checked,reverse:reverse.checked});
  function guide(){
    const head=usesHead(method.value);
    const what={eyes:'片目を閉じます。',mouth:'口を片側に寄せます。',both:'片目を閉じるか、口を片側に寄せます。',
      head:'正面から左右に約'+headTarget(easy.checked)+'°顔を向けます。',
      all:'顔を約'+headTarget(easy.checked)+'°横に向けるか、ウィンクや口を寄せる動きで操作します。'}[method.value];
    label('faceGuide',what+(reverse.checked?'左で次へ、右で前へ。':'右で次へ、左で前へ。')+(head?'正面に戻し、':'表情を戻し、')+'次の操作まで2秒あけます。');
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
  for(const control of [layout,method,hold,easy,reverse]){
    const key=control.id;
    if(control.type==='checkbox')control.checked=store.get(key,false)===true;
    else if(control!==layout){
      control.value=store.get(key,control.value);
      if(control.selectedIndex<0)control.selectedIndex=0;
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
  function settings(){
    gate.release();trialUntil=0;
    clearTimeout(navTimer);
    dialog.classList.remove('reading');
    reader.hidden=true;
    label('faceStart',lastLayout?'譜めくりに戻る':'譜めくりを始める');
    dialog.scrollTop=0;
  }
  function close(){
    stop();settings();
    paper.replaceChildren();
    for(const slot of halves.children){slot.replaceChildren();delete slot.dataset.group;}
    images=[];lastLayout=null;
    if(dialog.open)dialog.close();
  }
  function open(){
    if(dialog.open)return;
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
    const initial=el('verticalScroll').value==='split'?'split':'page';
    layout.value=canSplit&&store.get('faceLayout',initial)==='split'?'split':'page';
    guide();settings();resetStatus();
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
  const total=()=>lastLayout==='split'?Math.ceil(split.visits.length/size):images.length;
  const index=()=>lastLayout==='split'?Math.floor(visit/size):page;
  function render(){
    const useSplit=lastLayout==='split';
    paper.hidden=useSplit;halves.hidden=!useSplit;
    if(useSplit){
      size=innerHeight>innerWidth?2:1;
      halves.style.setProperty('--rows-per-half',size);
      const here=index(),other=here+1<total()?here+1:here-1;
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
      if(image){
        const copy=new Image();
        copy.alt=image.alt;
        copy.src=image.src;
        paper.replaceChildren(copy);
        // Decode adjacent pages before the next gesture.
        for(const next of [images[page+1],images[page-1]])if(next)next.loading='eager';
      }
    }
    label('facePage',(index()+1)+' / '+total());
    el('facePrev').disabled=index()===0;
    el('faceNext').disabled=index()>=total()-1;
  }
  function turn(direction){
    const next=index()+direction;
    if(next<0||next>=total()){
      announce(next<0?'最初の譜面です':'最後の譜面です');return;
    }
    if(lastLayout==='split')visit=next*size;
    else page=next;
    render();
    announce((direction>0?'次へ　':'前へ　')+(next+1)+' / '+total());
  }
  function sample(data,now){
    if(!ready)return;
    const head=usesHead(method.value);
    lastYaw=data?.yaw;
    const yaw=head?center.angle(lastYaw,now):null;
    const calibrating=head&&data&&yaw===null;
    const result=gate.read(head&&data?{...data,yaw}:data,now,prefs());
    const {state,kind,side,direction,progress}=result;
    dialog.classList.toggle('detected',!!data);
    const time=performance.now();
    const restore=head?'正面に戻してください':'一度表情を戻してください';
    if(!reader.hidden){
      if(state==='turn')turn(direction);
      else if(time>=noticeUntil)label('faceLive',!data?'顔を確認中':calibrating?'正面を向いてください':state==='center'?restore:state==='hold'?(direction>0?'次へ →':'← 前へ'):'顔で譜めくり');
      return;
    }
    align.hidden=!head;
    align.disabled=!Number.isFinite(lastYaw)||Math.abs(lastYaw)>25;
    const angle=Math.round(Math.abs(yaw));
    label('faceStatus',!data?'顔を確認中':!head?'顔を検出':calibrating?'正面を確認中':
      angle<=2?'正面 0°':(yaw>0?'右 ':'左 ')+angle+'°');
    if(time<trialUntil&&data)return;
    const move=kind==='head'?(side>0?'顔を右へ':'顔を左へ'):kind==='eyes'?(side>0?'右目のウィンク':'左目のウィンク'):(side>0?'口を右へ':'口を左へ');
    const action=direction>0?'次へ':'前へ';
    const text=calibrating?'正面を向いて少しお待ちください':state==='lost'?'顔全体をカメラに映してください':state==='center'?restore:
      state==='ready'?'操作を試してください':state==='delay'?'次の操作までお待ちください':
      move+(state==='turn'?' ✓　':' … ')+action;
    label('faceResult',text);
    dialog.dataset.side=side>0?'right':side<0?'left':'';
    el('faceMeter').style.transform='scaleX('+(progress||0)+')';
    if(state==='turn')trialUntil=time+1350;
  }
  power.addEventListener('click',async()=>{
    if(camera){stop();return;}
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
    }catch(e){
      if(cam===camera)stop(/[ぁ-んァ-ン一-龥]/.test(e.message)?e.message:'顔認識の準備に失敗しました。オンラインでアプリを開き直してください。');
    }
  });
  start.addEventListener('click',()=>{
    if(!ready)return;
    if(layout.value==='split'){
      try{split.prepare(annotations.pages);}catch(e){label('faceResult',e.message);return;}
      if(lastLayout==='page'||visit===null){
        const i=split.visits.findIndex(v=>split.rows[v.row].page===page+1);
        visit=Math.max(0,i);
      }
      halves.classList.toggle('no-fingers',!annotations.fingers);
      halves.classList.toggle('no-solfege',!annotations.solfege);
      halves.style.setProperty('--finger-ink',annotations.fingerColor);
      halves.style.setProperty('--solfege-ink',annotations.solfegeColor);
    }else if(lastLayout==='split')page=split.rows[split.visits[visit].row].page-1;
    lastLayout=layout.value;
    gate.reset();noticeUntil=0;
    label('faceLive','顔を確認中');
    dialog.classList.add('reading');reader.hidden=false;
    dialog.scrollTop=0;
    render();showNav();
    el('faceSettings').focus({preventScroll:true});
  });
  for(const id of ['faceOpen','faceQuick'])el(id).addEventListener('click',open);
  for(const id of ['faceClose','faceEnd'])el(id).addEventListener('click',close);
  for(const id of ['faceSettings','faceEdit'])el(id).addEventListener('click',settings);
  el('facePrev').addEventListener('click',()=>{turn(-1);showNav();});
  el('faceNext').addEventListener('click',()=>{turn(1);showNav();});
  reader.addEventListener('click',e=>{
    if(e.target.closest('button,#faceNav'))return;
    const x=e.clientX/innerWidth;
    if(x<.24||x>.76)turn(x<.24?-1:1);
    else if(el('faceNav').hidden)showNav();
    else el('faceNav').hidden=true;
  });
  dialog.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(!reader.hidden&&['ArrowRight','ArrowLeft'].includes(e.key)){
      e.preventDefault();if(!e.repeat)turn(e.key==='ArrowRight'?1:-1);
    }
  });
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('close',()=>{if(camera&&!dialog.open)close();});
  window.addEventListener('resize',()=>{if(!reader.hidden&&lastLayout==='split')render();});
  window.addEventListener('pagehide',close);
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&dialog.open)close();});
}
