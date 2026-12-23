// Angles and expressions are relative to the player, not the mirrored preview.
export const usesHead=mode=>mode==='head'||mode==='all';
export const headTarget=easy=>easy?10:15;
// Leave a neutral zone well inside the turn threshold for rearming.
const headCentered=(yaw,easy)=>Math.abs(yaw)<=headTarget(easy)/2;

// Remember the camera offset for this session only. Never learn a turned pose
// as the new center after a missed frame or while a gesture is being held.
export class HeadCenter {
  constructor(){this.reset();}
  reset(){
    this.zero=null;
    this.samples=[];
  }
  align(yaw){
    if(!Number.isFinite(yaw)||Math.abs(yaw)>25)return false;
    this.zero=yaw;
    this.samples=[];
    return true;
  }
  angle(yaw,time){
    if(this.zero===null){
      const last=this.samples.at(-1);
      if(!Number.isFinite(yaw)||Math.abs(yaw)>20){this.samples=[];return null;}
      if(last&&(time<=last.time||time-last.time>320||Math.abs(yaw-this.samples[0].yaw)>4))this.samples=[];
      this.samples.push({time,yaw});
      if(this.samples.length<3||time-this.samples[0].time<180)return null;
      this.align(this.samples.reduce((sum,p)=>sum+p.yaw,0)/this.samples.length);
    }
    return Number.isFinite(yaw)?yaw-this.zero:null;
  }
}
function expression(s,mode,easy,pending){
  // Turning sideways can hide an eye or distort the mouth. In combined mode
  // reserve this range for the head, even before it reaches the threshold.
  if(usesHead(mode)&&(mode==='head'||!headCentered(s.yaw,easy))){
    const side=Math.sign(s.yaw);
    const holding=pending?.kind==='head'&&pending.side===side;
    // Start at the angle shown in the preview. Tolerate small changes in
    // the measured angle only after a turn has already started.
    const limit=headTarget(easy)-(holding?3:0);
    return Math.round(Math.abs(s.yaw))>=limit?{kind:'head',side}:null;
  }
  const wink=s.eyeBlinkRight-s.eyeBlinkLeft;
  const mouth=s.mouthRight-s.mouthLeft;
  const otherEye=Math.min(s.eyeBlinkRight,s.eyeBlinkLeft);
  const relax=pending&&pending.kind!=='head' ? .08 : 0;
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
    const missing=!scores||(usesHead(mode)&&!Number.isFinite(scores.yaw));
    if(missing||now-this.last>320||now<=this.last)this.release();
    this.last=now;
    if(missing)return {state:'lost'};
    const centered=!usesHead(mode)||headCentered(scores.yaw,easy);
    const neutral=centered&&(mode==='head'||(
      (mode==='mouth'||Math.max(scores.eyeBlinkLeft,scores.eyeBlinkRight)<.49)
      && (mode==='eyes'||Math.abs(scores.mouthRight-scores.mouthLeft)<(easy ? .12 : .18))));
    if(neutral){
      this.pending=null;
      this.neutralSince??=now;
      if(now-this.neutralSince>=180)this.armed=true;
    }else this.neutralSince=null;
    if(now<this.cooldown)return {state:'delay'};
    if(!this.armed)return {state:'center'};
    const candidate=expression(scores,mode,easy,this.pending);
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
