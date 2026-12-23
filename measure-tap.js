import { visitAt } from './follow.js';

// The same printed bar can have several start times. Prefer the visible
// split-row visit, then the current pass through the written music.
export function printedMeasure(list,page,x,y,time,visit=null,loop=null) {
  const choices=[];
  for(let i=0;i<list.length;i++){
    const m=list[i];
    // Include ledger lines just outside the two staves, but leave gaps for controls.
    const pad=m.h*.14;
    if(m.page===page && x>=m.x && x<m.x+m.w && y>=m.y-pad && y<=m.y+m.h+pad)choices.push(i);
  }
  if(!choices.length)return null;
  if(choices.length===1)return list[choices[0]];
  const here=visitAt(list,time);
  let first=here,last=here;
  while(first>0 && list[first-1].measure<list[first].measure)first--;
  while(last+1<list.length && list[last].measure<list[last+1].measure)last++;
  const rank=i=>{
    const t=list[i].t;
    const mismatch=visit && (t<visit.t || t>=visit.end);
    const outside=loop && (t<loop.a || t>=loop.b);
    const pass=i<first || i>last;
    return ((mismatch?4:0)+(outside?2:0)+(pass?1:0))*list.length+Math.abs(i-here);
  };
  return list[choices.reduce((a,b)=>rank(b)<rank(a)?b:a)];
}

export function pageHit(follower,player,event) {
  const paper=event.target.closest('.score-paper');
  if(!paper)return null;
  const {clientX:x,clientY:y}=event;
  if(follower.root.classList.contains('reading-rows')){
    // The edge masks are visual only and let pointer events pass through.
    const edge=follower.root.querySelector('.score-page');
    if(y<parseFloat(getComputedStyle(edge,'::before').height) ||
       innerHeight-y<parseFloat(getComputedStyle(edge,'::after').height))return null;
  }
  const page=Number(paper.parentElement.id.slice(5));
  const b=paper.getBoundingClientRect();
  const crop=follower.continuous && follower.crops.get(page);
  const v=(y-b.top)/b.height;
  return printedMeasure(follower.measures,page,(x-b.left)/b.width,
    crop?crop.top+v*crop.span:v,player.position,null,player.mode==='ab'?player:null);
}

// Rows are letterboxed SVGs, sometimes with two visits to the same row in
// view. Invert the SVG's actual transform, including its nonzero viewBox.
export function splitHit(container,split,player,event) {
  for(const node of container.querySelectorAll('.split-row')){
    const b=node.getBoundingClientRect();
    const {clientX:x,clientY:y}=event;
    if(x<b.left||x>b.right||y<b.top||y>b.bottom)continue;
    const matrix=node.getScreenCTM();
    if(!matrix)continue;
    const q=new DOMPoint(x,y).matrixTransform(matrix.inverse());
    const index=Number(node.dataset.visit),visit=split.visits[index];
    const row=split.rows[visit.row],v=row.view;
    const pad=(row.bottom-row.top)*.14;
    if(!Number.isFinite(visit.t)||q.y<row.top-pad||q.y>row.bottom+pad)continue;
    // The recropped SVG and original playback map can differ vertically.
    // Use the row already matched by splitRows, not the SVG's top line.
    const system=split.follower.rows[visit.row];
    const bar=printedMeasure(split.follower.measures,row.page,(q.x-v.x)/v.w,
      (system.y+system.end)/2,player.position,visit,player.mode==='ab'?player:null);
    if(bar)return bar;
  }
  return null;
}

// The horizontal track is unfolded in playback order. The pinned clefs
// and the space before/after the music are controls, not playable bars.
export function lineHit(line,event) {
  if(!line.active||!line.unit)return null;
  const {clientX:x,clientY:y}=event;
  const staff=line.staff.getBoundingClientRect();
  const pad=staff.height*.14;
  if(y<staff.top-pad||y>staff.bottom+pad||x<line.header.getBoundingClientRect().right||x>=staff.right)return null;
  const u=(x-line.track.getBoundingClientRect().left)/line.unit;
  const {bars,width}=line.layout;
  if(u<0||u>=width)return null;
  let lo=0,hi=bars.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(bars[mid].x<=u)lo=mid+1;else hi=mid;
  }
  return line.measures[lo-1]||null;
}

// Snapshot on contact: a moving staff may cross a bar line before release.
// Commit on a real click so scrolling, pinching and cancelled touches do
// not seek. No pointer capture or preventDefault on touch scrolling.
export function bindScoreTap(root,hit,activate,otherwise) {
  let press=null;
  const ignored=e=>e.target.closest('button,a,input,select,textarea,label,#faceNav,#faceUnit');
  root.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0||ignored(e)){
      if(press)press.cancelled=true;
      return;
    }
    press={id:e.pointerId,x:e.clientX,y:e.clientY,bar:hit(e),time:performance.now()};
  },{passive:true});
  const check=e=>{
    if(!press||press.id!==e.pointerId)return;
    if(e.type==='pointercancel'||Math.hypot(e.clientX-press.x,e.clientY-press.y)>10)press.cancelled=true;
    // Mobile browsers may suppress click entirely after a long press.
    if(e.type==='pointerup'&&!press.cancelled&&performance.now()-press.time>=480){
      press.cancelled=true;
      otherwise(e,true);
    }
  };
  for(const kind of ['pointermove','pointerup','pointercancel'])root.addEventListener(kind,check,{passive:true});
  root.addEventListener('touchstart',e=>{
    if(press&&e.touches.length>1)press.cancelled=true;
  },{passive:true});
  root.addEventListener('click',e=>{
    const tap=press;press=null;
    if(ignored(e)||e.defaultPrevented||tap?.cancelled||e.button!==0)return;
    const bar=tap?tap.bar:hit(e);
    if(bar)activate(bar);
    else otherwise(e,false);
  });
}
