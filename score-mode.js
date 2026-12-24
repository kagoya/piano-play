export class ScoreOnlyMode {
  constructor({root,player,follower,horizontal,roll,onLayoutChange,onEnter,onError}){
    Object.assign(this,{root,player,follower,horizontal,roll,layout:'vertical',onLayoutChange,onEnter,onError,active:false,timer:null});
    this.controls=document.getElementById('scoreOnlyControls');
    this.playButton=document.getElementById('scoreOnlyPlay');
    document.getElementById('scoreOnly').addEventListener('click',()=>this.enter());
    document.getElementById('scoreOnlyExit').addEventListener('click',()=>this.exit());
    this.playButton.addEventListener('click',()=>{document.getElementById('play').click();if(!this.roll.active||!this.player.playing)this.showControls();});
    this.controls.addEventListener('pointerdown',()=>this.showControls());
    this.toggle=document.getElementById('switchLayout');
    this.toggle.addEventListener('click',()=>this.enter(this.horizontal.active?'vertical':'horizontal'));
    this.rollToggle=document.getElementById('switchRoll');
    this.rollToggle.addEventListener('click',()=>this.enter(this.roll.active?'vertical':'roll'));
    document.addEventListener('keydown',event=>{
      if(this.active&&event.key==='Escape'){event.preventDefault();this.exit();}
    });
  }
  enter(layout=this.layout){
    if(this.active&&layout===this.layout)return true;
    const line=layout==='horizontal',rolling=layout==='roll';
    try{
      if(line)this.horizontal.prepare();
      if(rolling)this.roll.prepare();
    }catch(e){this.onError(e);return false;}
    this.layout=layout;
    if(!this.active){
      this.onEnter?.();this.active=true;
      this.returnFocus=document.activeElement;
    }
    document.body.classList.add('score-only');
    document.body.classList.toggle('horizontal',line);
    document.body.classList.toggle('rolling',rolling);
    this.follower.setContinuous(!line&&!rolling);
    if(rolling)this.roll.open();else this.roll.close();
    this.rollToggle.textContent=rolling?'縦スクロール':'ピアノロール';
    document.getElementById('rollTempo').hidden=!rolling;
    if(line)this.horizontal.open(this.player.position);else this.horizontal.close();
    this.toggle.textContent=line?'縦スクロール':'横スクロール';
    this.onLayoutChange();this.sync();this.showControls();
    this.playButton.focus({preventScroll:true});
    if(rolling&&this.player.playing)this.hideControls();
    return true;
  }
  exit(){
    if(!this.active)return;this.active=false;this.hideControls();
    this.horizontal.close();this.roll.close();this.layout='vertical';
    document.body.classList.remove('score-only','horizontal','rolling');this.follower.setContinuous(false);
    document.getElementById('scoreOnlyCount').hidden=true;
    this.onLayoutChange();this.returnFocus?.focus({preventScroll:true});
  }
  showControls(){
    if(!this.active)return;clearTimeout(this.timer);this.controls.hidden=false;
    if(this.player.playing)this.timer=setTimeout(()=>this.hideControls(),3200);
  }
  hideControls(){clearTimeout(this.timer);this.controls.hidden=true;}
  sync(){
    if(this.active&&this.wasPlaying&&!this.player.playing)this.showControls();
    this.wasPlaying=this.player.playing;
    this.toggle.hidden=!this.horizontal.available;
    this.rollToggle.hidden=!this.roll.available;
    document.getElementById('scoreOnlyResumeActions').hidden=this.player.playing;
    this.playButton.textContent=this.player.playing?'Ⅱ 一時停止':this.player.waitMode?'▶ 練習開始':'▶ 再生';
    this.playButton.setAttribute('aria-label',this.player.playing?'譜面のみモードの再生を一時停止':'譜面のみモードで再生');
    this.playButton.disabled=document.getElementById('play').disabled;
    const count=this.player.countInState,badge=document.getElementById('scoreOnlyCount');
    badge.hidden=!this.active||!count;if(this.active&&count)badge.textContent=String(count.beat);
  }
}
