export class ScoreOnlyMode {
  constructor({root,player,follower,onLayoutChange,onEnter}){
    Object.assign(this,{root,player,follower,onLayoutChange,onEnter,active:false,timer:null});
    this.controls=document.getElementById('scoreOnlyControls');
    this.playButton=document.getElementById('scoreOnlyPlay');
    document.getElementById('scoreOnly').addEventListener('click',()=>this.enter());
    document.getElementById('scoreOnlyExit').addEventListener('click',()=>this.exit());
    this.playButton.addEventListener('click',()=>{document.getElementById('play').click();this.showControls();});
    this.controls.addEventListener('pointerdown',()=>this.showControls());
    this.root.addEventListener('click',event=>{
      if(!this.active||event.target.closest('button,a,input,select'))return;
      if(this.controls.hidden)this.showControls();else this.hideControls();
    });
    document.addEventListener('keydown',event=>{
      if(this.active&&event.key==='Escape'){event.preventDefault();this.exit();}
    });
  }
  enter(){
    if(this.active)return;this.onEnter?.();this.active=true;
    this.returnFocus=document.activeElement;
    document.body.classList.add('score-only');this.follower.setContinuous(true);
    this.onLayoutChange();this.sync();this.showControls();
    this.playButton.focus({preventScroll:true});
  }
  exit(){
    if(!this.active)return;this.active=false;this.hideControls();
    document.body.classList.remove('score-only');this.follower.setContinuous(false);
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
    document.getElementById('scoreOnlyResumeActions').hidden=this.player.playing;
    this.playButton.textContent=this.player.playing?'Ⅱ 一時停止':this.player.waitMode?'▶ 練習開始':'▶ 再生';
    this.playButton.setAttribute('aria-label',this.player.playing?'譜面のみモードの再生を一時停止':'譜面のみモードで再生');
    this.playButton.disabled=document.getElementById('play').disabled;
    const count=this.player.countInState,badge=document.getElementById('scoreOnlyCount');
    badge.hidden=!this.active||!count;if(this.active&&count)badge.textContent=String(count.beat);
  }
}
