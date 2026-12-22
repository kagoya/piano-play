// Scores are relative to the player. Only the preview is mirrored.
function expression(s,mode,easy,held){
  const wink=s.eyeBlinkRight-s.eyeBlinkLeft;
  const mouth=s.mouthRight-s.mouthLeft;
  const otherEye=Math.min(s.eyeBlinkRight,s.eyeBlinkLeft);
  const relax=held ? .08 : 0;
  const eye=mode!=='mouth' && otherEye<.45 && Math.max(s.eyeBlinkRight,s.eyeBlinkLeft)>=(easy ? .53 : .64)-relax
    && Math.abs(wink)>=(easy ? .28 : .36)-relax ? Math.sign(wink):0;
  const lip=mode!=='eyes' && Math.abs(mouth)>=(easy ? .19 : .30)-relax
    && s.jawOpen<.55 && (mode==='mouth'||otherEye<.45) ? Math.sign(mouth):0;
  if(eye&&lip&&eye!==lip)return null;
  if(eye)return {kind:'eyes',side:eye};
  if(lip)return {kind:'mouth',side:lip};
  return null;
}

export class FaceSignal {
  constructor(){this.reset();}
  reset(){
    this.last=-Infinity;
    this.cooldown=0;
    this.release();
  }
  release(){
    this.pending=null;
    this.neutralSince=null;
    this.armed=false;
  }
  read(scores,now,{mode='both',hold=450,easy=false,reverse=false}={}){
    // Discard incomplete gestures across lost faces and stalled camera frames.
    if(!scores||now-this.last>320||now<=this.last)this.release();
    this.last=now;
    if(!scores)return {state:'lost'};
    const neutral=(mode==='mouth'||Math.max(scores.eyeBlinkLeft,scores.eyeBlinkRight)<.49)
      && (mode==='eyes'||Math.abs(scores.mouthRight-scores.mouthLeft)<(easy ? .12 : .18));
    if(neutral){
      this.pending=null;
      this.neutralSince??=now;
      if(now-this.neutralSince>=180)this.armed=true;
    }else this.neutralSince=null;
    if(now<this.cooldown)return {state:'delay'};
    if(!this.armed)return {state:'center'};
    const candidate=expression(scores,mode,easy,!!this.pending);
    if(!candidate){this.pending=null;return {state:'ready'};}
    const {kind,side}=candidate;
    if(this.pending?.kind!==kind||this.pending.side!==side)this.pending={kind,side,start:now};
    const progress=Math.min(1,(now-this.pending.start)/hold);
    const direction=reverse?-side:side;
    if(progress<1)return {state:'hold',kind,side,direction,progress};
    this.release();
    this.cooldown=now+2000;
    return {state:'turn',kind,side,direction,progress:1};
  }
}
