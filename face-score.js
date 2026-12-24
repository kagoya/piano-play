// Show the hands-free bar clock in the normal score renderers. Only one
// transport owns the screen. Leaving practice restores the paused layout.
const el=id=>document.getElementById(id);
export class FaceScore {
  constructor({scoreMode,horizontal,split,follower,annotations,verticalScroll,player,time}){
    Object.assign(this,{scoreMode,horizontal,split,follower,annotations,verticalScroll,player,time});
    this.steps=null;
    for(const [id,dir] of [['faceMenuPrev',-1],['faceMenuNext',1],['faceMenuReplay',0]]){
      el(id).addEventListener('click',()=>{
        const s=this.steps;
        if(!s?.ready)return;
        if(dir)s.move(dir);else s.play(s.clock.index);
      });
    }
  }
  get active(){return !!this.steps;}
  get mode(){
    if(this.layout!=='menu')return this.layout;
    return this.verticalScroll.value==='split'?'pairs':this.verticalScroll.value;
  }
  currentLayout(){
    if(!this.scoreMode.active)return this.player.playing?'menu':null;
    if(this.horizontal.active)return 'horizontal';
    if(this.scoreMode.roll.active)return 'roll';
    return this.verticalScroll.value==='split'?'pairs':this.verticalScroll.value;
  }
  open(steps,layout){
    const s=this.scoreMode;
    if(layout==='horizontal')this.horizontal.prepare();
    this.saved={layout:s.active?s.layout:null,x:scrollX,y:scrollY,
      left:this.follower.root.scrollLeft,page:el('pageSelect').value};
    this.steps=steps;this.layout=layout;this.opening=true;
    document.body.classList.add('face-playing');
    document.body.classList.toggle('face-page',layout==='whole');
    document.body.classList.toggle('face-menu',layout==='menu');
    if(layout==='menu')s.exit();
    else if(!s.enter(layout==='horizontal'?'horizontal':'vertical'))throw Error('表示を切り替えられませんでした。');
    s.hideControls();
    this.opening=false;
    this.resize();
  }
  resize(){
    if(!this.active)return;
    const f=this.follower;
    f.topInset=el('faceDialog').getBoundingClientRect().height;
    const mode=this.mode;
    if(mode!=='pairs'&&this.split.active)this.split.close();
    f.setFlow(mode==='flow');
    if(mode==='horizontal')this.horizontal.resize();
    else if(mode==='pairs'){
      if(!this.split.active)this.split.open(this.annotations.pages);
    }else f.setContinuous(this.layout!=='menu'&&mode!=='whole');
    this.update(true);
  }
  update(force=false){
    const steps=this.steps;
    if(!steps||this.opening)return;
    const f=this.follower,pos=steps.position,mode=this.mode;
    if(mode==='horizontal')this.horizontal.update(pos);
    else if(mode==='pairs'){
      if(!this.split.active)this.split.open(this.annotations.pages);
      this.split.update(pos,steps,force);
    }else if(mode==='whole'){
      const page=steps.bar.page;
      if(this.page!==page||force){
        this.page=page;
        this.pageNode?.classList.remove('face-current-page');
        this.pageNode=el('page-'+page);
        this.pageNode.classList.add('face-current-page');
        this.pageNode.querySelector('img').loading='eager';
        el('pageSelect').value=String(page);
      }
      f.update(pos,false,false);
    }else{
      // Keep the last frame on screen during a wait. A stopped transport
      // would reset continuous scrolling and the first-row alignment.
      const moved=steps.clock.index!==f.index;
      f.update(pos,true,mode!=='off',mode!=='off'&&force);
      // Manual scrolling stays put within the chosen bar. A jump to an
      // off-screen bar (including "from the start") must still reveal it.
      if(mode==='off'&&(force||moved)){
        const m=steps.bar,row=f.systems.get(m);
        const paper=f.overlays.get(m.page).box.parentElement.getBoundingClientRect();
        const crop=f.continuous?f.crops.get(m.page):{top:0,span:1};
        const y=t=>paper.top+(t-crop.top)*paper.height/crop.span;
        const toolbar=document.querySelector('.score-toolbar');
        const top=f.topInset+(getComputedStyle(toolbar).position==='sticky'?toolbar.offsetHeight:0);
        if(y(row.top)<top+5||y(row.bottom)>innerHeight-5){
          const delta=(y(row.top)+y(row.bottom)-top-innerHeight)/2;
          window.scrollTo({top:Math.max(0,scrollY+delta),behavior:'auto'});
        }
      }
    }
    if(this.layout==='menu'){
      const text=this.time(pos);
      if(el('currentTime').textContent!==text)el('currentTime').textContent=text;
      const progress=el('progress');
      if(!progress.matches(':active'))progress.value=pos;
      progress.setAttribute('aria-valuetext',text);
    }
  }
  status(text,blocked){
    if(this.layout!=='menu')return;
    el('status').textContent=text;
    el('faceMenuNext').disabled=blocked;
    el('faceMenuNext').textContent=el('faceNext').textContent;
    el('faceMenuPrev').disabled=el('facePrev').disabled;
  }
  close(){
    if(!this.active)return;
    const s=this.scoreMode,f=this.follower,saved=this.saved;
    this.steps=null;this.layout=null;this.opening=false;
    document.body.classList.remove('face-playing','face-page','face-menu');
    this.pageNode?.classList.remove('face-current-page');
    this.pageNode=null;this.page=null;
    f.topInset=0;f.stopScroll();f.clearEdges();
    if(this.split.active)this.split.close();
    f.setFlow(this.verticalScroll.value==='flow');
    if(saved.layout)s.enter(saved.layout);
    else s.exit();
    f.setContinuous(saved.layout==='vertical');
    this.player.signal('change');
    if(s.active){s.onLayoutChange();s.showControls();}
    f.stopScroll();
    el('pageSelect').value=saved.page;
    f.root.scrollLeft=saved.left;
    window.scrollTo({left:saved.x,top:saved.y,behavior:'auto'});
  }
}

