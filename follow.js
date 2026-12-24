// Coordinates and playback visits belong to the private library, never the app.
export function validateTracking(tracking, duration, pages) {
  if (tracking == null) return null; // Earlier libraries remain playable.
  const list = tracking.measures;
  if (tracking.version !== 1 || !Array.isArray(list) || !list.length || list.length > 20000) throw new Error('小節の位置データが正しくありません。');
  let end = 0;
  for (const m of list) {
    if (![m.t,m.end,m.x,m.y,m.w,m.h].every(Number.isFinite) || Math.abs(m.t-end) > .002 || m.end <= m.t || m.end > duration+.002 || !Number.isInteger(m.page) || m.page < 1 || m.page > pages || !Number.isInteger(m.measure) || m.measure < 1 || m.x < 0 || m.y < 0 || m.w <= 0 || m.h <= 0 || m.x+m.w > 1.002 || m.y+m.h > 1.002 || !Array.isArray(m.points) || !m.points.length || m.points.length > 10000) throw new Error('小節の位置データが正しくありません。');
    let previous = m.t-.002;
    for (const p of m.points) {
      if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite) || p[0] < previous || p[0] < m.t-.002 || p[0] >= m.end+.002 || p[1] < m.x-.002 || p[1] > m.x+m.w+.002) throw new Error('再生カーソルの位置データが正しくありません。');
      previous = p[0];
    }
    end = m.end;
  }
  if (Math.abs(end-duration) > .002) throw new Error('小節の再生時間が一致しません。');
  return list;
}

export function barNumber(m) {
  return Number.isInteger(m.printedMeasure) && m.printedMeasure >= 0 ? m.printedMeasure : m.measure;
}
export function barLabel(m) {
  const n = barNumber(m);
  return n === 0 ? '弱起' : '第' + n + '小節';
}

export function visitAt(measures, time) {
  let lo=0, hi=measures.length;
  while (lo<hi) { const mid=(lo+hi)>>>1; if (measures[mid].t<=time) lo=mid+1; else hi=mid; }
  return Math.max(0,lo-1);
}

// Interpolate musical time and position with continuous velocity at joins.
export function motionCurve(events) {
  const points=[];
  for (const [t,x] of events) {
    const prev=points.at(-1);
    if (!prev || (prev.t<t && prev.x<x)) points.push({t,x});
  }
  const slopes=points.slice(1).map((p,i)=>(p.x-points[i].x)/(p.t-points[i].t));
  for (let i=0;i<points.length;i++) {
    const a=slopes[i-1],b=slopes[i];
    points[i].v=i===0?b:i===slopes.length?a:2*a*b/(a+b);
  }
  return time=>{
    const i=visitAt(points,time), a=points[i], b=points[i+1];
    if (!b || time<=a.t) return a.x;
    const dt=b.t-a.t, u=(time-a.t)/dt;
    return a.x+(b.x-a.x)*u*u*(3-2*u)+dt*u*(1-u)*((1-u)*a.v-u*b.v);
  };
}

export function cursorAt(m, time) {
  const points=m.points;
  let lo=0, hi=points.length;
  while(lo<hi) { const mid=(lo+hi)>>>1; if(points[mid][0]<=time)lo=mid+1;else hi=mid; }
  const i=Math.max(0,lo-1), a=points[i], b=points[i+1] || [m.end,m.x+m.w];
  const fraction=b[0]>a[0]?Math.max(0,Math.min(1,(time-a[0])/(b[0]-a[0]))):0;
  return Math.max(m.x,Math.min(m.x+m.w,a[1]+Math.max(0,b[1]-a[1])*fraction));
}

// In the score layers these directions sit above the upper staff. They
// may be closer to the bass staff of the preceding system.
export const upperDirection=kind=>kind==='OttavaSegment'||kind==='SystemText';

export function scoreSystemBounds(measures,annotations=new Map()) {
  const pages=new Map(),result=new Map();
  for(const m of measures){
    if(!pages.has(m.page))pages.set(m.page,[]);
    const systems=pages.get(m.page);let system=systems.find(s=>Math.abs(s.y-m.y)<.002);
    if(!system){system={page:m.page,y:m.y,end:m.y+m.h,top:Math.max(0,m.y-.025),bottom:Math.min(1,m.y+m.h+.025)};systems.push(system);}
    system.end=Math.max(system.end,m.y+m.h);system.bottom=Math.max(system.bottom,Math.min(1,m.y+m.h+.025));result.set(m,system);
  }
  for(const [page,boxes]of annotations){
    const systems=pages.get(page)||[];
    for(const b of boxes){
      if(!Number.isFinite(b.top)||!Number.isFinite(b.bottom)||b.bottom<b.top)continue;
      let best=null,distance=Infinity;
      for(const s of systems){
        if(b.above&&s.end<b.top)continue;
        const d=Math.max(s.y-b.bottom,b.top-s.end,0);
        if(d<distance){best=s;distance=d;}
      }
      if(!best)continue;
      // The image can contain a staff with no playback visit. Preserve
      // its labels in the page crop without enlarging a different row.
      const bounds=distance>best.end-best.y
        ? (best.untracked??={top:1,bottom:0}) : best;
      bounds.top=Math.min(bounds.top,Math.max(0,b.top-.008));
      bounds.bottom=Math.max(bounds.bottom,Math.min(1,b.bottom+.008));
    }
  }
  return result;
}

export function followScrollDelta(top,bottom,visibleTop,visibleBottom,focus=(top+bottom)/2,center=(visibleTop+visibleBottom)/2) {
  // Keep the two staves centered even when one hand has more annotations.
  // Shift only enough to protect the outermost labels on short screens.
  return Math.min(top-visibleTop,Math.max(bottom-visibleBottom,focus-center));
}

export function scorePageCrops(measures,systems=new Map(),gap=.065) {
  const pages=new Map();
  for(const m of measures){
    const old=pages.get(m.page)||{top:1,bottom:0},s=systems.get(m);
    old.top=Math.min(old.top,s?.top??m.y,s?.untracked?.top??1);
    old.bottom=Math.max(old.bottom,s?.bottom??m.y+m.h,s?.untracked?.bottom??0);
    pages.set(m.page,old);
  }
  const first=Math.min(...pages.keys());
  for(const [page,crop] of pages){crop.top=page===first?0:Math.max(0,crop.top-gap);crop.bottom=Math.min(1,crop.bottom+gap);crop.span=crop.bottom-crop.top;}
  return pages;
}

const middle=s=>(s.y+s.end)/2;
const landscapeInset=8;
const previewEnd=s=>s.y+(s.end-s.y)*.75;

// In landscape, fit the entire previous and playing rows. Only the upper
// three quarters of the next grand staff need to fit for previewing.
export function fitScorePages(systems,crops,halfHeight,maxHeight=Infinity,pairOnly=false) {
  const rows=new Map(),heights=new Map();
  for(const [m,s] of systems){
    if(!rows.has(m.page))rows.set(m.page,new Set());
    rows.get(m.page).add(s);
  }
  let previous;
  for(const p of [...rows.keys()].sort((a,b)=>a-b)){
    const list=[...rows.get(p)].sort((a,b)=>a.y-b.y);
    const first=list[0],last=list.at(-1),crop=crops.get(p);
    let reach=0;
    for(const [i,s] of list.entries()){
      const next=list[i+1];
      const below=next?Math.max(s.bottom,previewEnd(next)):s.bottom;
      reach=pairOnly?Math.max(reach,((next||s).bottom-s.top)/2)
        :Math.max(reach,middle(s)-(list[i-1]||s).top,below-middle(s));
    }
    let height=Math.min(maxHeight,halfHeight/reach);
    // Also check both directions at page boundaries. Consecutive pages
    // sometimes have very different spacing between printed rows.
    if(previous){
      const {page,tail,above}=previous,prevHeight=heights.get(page);
      const distance=pairOnly?(above*prevHeight+(first.bottom-crop.top)*height)/2
        :Math.max(tail*prevHeight+(previewEnd(first)-crop.top)*height,
        above*prevHeight+(middle(first)-crop.top)*height);
      if(distance>halfHeight){
        const scale=halfHeight/distance;
        heights.set(page,prevHeight*scale);height*=scale;
      }
    }
    heights.set(p,height);
    previous={page:p,tail:crop.bottom-middle(last),above:crop.bottom-last.top};
  }
  return heights;
}

// Vertical positions are relative to the start of the score. At a line
// change both rows must be readable. During the opening, move more slowly
// until the music reaches the middle, without stopping between rows.
export function verticalMotion(rows,visits,visibleTop,visibleBottom) {
  const center=(visibleTop+visibleBottom)/2,first=rows[0],last=rows.at(-1);
  const start=Math.max(0,Math.min(first.mid-center,first.top-visibleTop));
  const edges=[start];
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i],mid=(a.mid+b.mid)/2;
    const desired=Math.max(mid-center,start+(mid-first.mid)*.24);
    const lo=b.bottom-visibleBottom,hi=a.top-visibleTop;
    // At high manual zoom, two rows may no longer fit simultaneously.
    const y=lo<=hi?Math.max(lo,Math.min(hi,desired)):(lo+hi)/2;
    edges.push(Math.max(edges.at(-1)+.01,y));
  }
  const finish=last.mid-center+(last.bottom-last.top)*.32;
  edges.push(Math.max(edges.at(-1)+1,Math.min(last.top-visibleTop,finish)));

  // Split at printed repeats or skipped endings. A repeat must never pull
  // the page backwards while the preceding measure is still being played.
  const curves=new Array(visits.length);
  for(let i=0;i<visits.length;){
    const begin=i,points=[[visits[i].t,edges[visits[i].row]]];
    do{
      const visit=visits[i++];
      points.push([visit.end,edges[visit.row+1]]);
    }while(i<visits.length&&visits[i].row===visits[i-1].row+1);
    curves.fill(motionCurve(points),begin,i);
  }
  return {end:edges.at(-1),at:time=>curves[visitAt(visits,time)](time)};
}

export class ScoreFollower {
  constructor(root, label, notice, button) {
    Object.assign(this,{root,label,notice,button,measures:[],overlays:new Map(),crops:new Map(),continuous:false,topInset:0,index:-1,wasPlaying:false,tail:0});
    const interrupt=()=>{
      this.stopScroll();this.clearEdges();
      if(this.flow)this.holdRow=this.systems.get(this.measures[this.index]);
    };
    for(const type of ['wheel','touchmove'])window.addEventListener(type,interrupt,{passive:true});
  }
  stopScroll() {
    if(this.frame)cancelAnimationFrame(this.frame);
    this.frame=0;
  }
  clearEdges() {
    this.root.classList.remove('reading-rows');
  }
  setFlow(enabled) {
    if(this.flowEnabled===enabled)return;
    this.flowEnabled=enabled;
    this.stopScroll();this.resetFlow();this.clearEdges();
    this.setHead(0);this.setTail(0);
    if(this.continuous)this.layoutPages();
  }
  resetFlow() {
    this.flow=null;this.holdRow=null;
    this.flowShift=0;this.flowTarget=null;
    this.root.style.removeProperty('transform');
  }
  prepareFlow() {
    this.stopScroll();this.clearEdges();this.resetFlow();
    const viewport=window.visualViewport;
    const vTop=viewport?.offsetTop||0,h=viewport?.height||window.innerHeight;
    const toolbar=document.querySelector('.score-toolbar');
    const sticky=toolbar?.offsetHeight&&getComputedStyle(toolbar).position==='sticky';
    const top=vTop+this.topInset+(sticky?toolbar.offsetHeight:0)+(this.continuous?this.flowInset():16);
    const bottom=Math.min(vTop+h-16,document.getElementById('followingPlayer')?.getBoundingClientRect().top||Infinity);
    const bounds=this.root.getBoundingClientRect(),pages=new Map();
    for(const [page,{box}] of this.overlays){
      const paper=box.parentElement.getBoundingClientRect();
      const crop=this.continuous?this.crops.get(page):{top:0,span:1};
      const unit=paper.height/crop.span;
      const origin=paper.top-bounds.top-(this.head||0)-crop.top*unit;
      pages.set(page,y=>origin+y*unit);
    }
    const rows=this.rows.map(s=>{
      const y=pages.get(s.page);
      return {top:y(s.top),mid:y(middle(s)),bottom:y(s.bottom)};
    });
    const lead=Math.min(h*.1,(rows[0].bottom-rows[0].top)*.35);
    const head=Math.max(0,Math.ceil(top+lead-rows[0].top));
    const contentHeight=bounds.height-(this.head||0)-this.tail;
    this.setHead(head);
    for(const r of rows){r.top+=head;r.mid+=head;r.bottom+=head;}
    this.flow=verticalMotion(rows,this.visits,top,bottom);
    this.setTail(Math.max(0,Math.ceil(window.innerHeight+this.flow.end-contentHeight-head+2)));
    this.flowOrigin=this.root.getBoundingClientRect().top+window.scrollY;
  }
  flowInset() {
    return document.getElementById('micBadge')?.offsetHeight?56:16;
  }
  scrollWithMusic(time,system,force) {
    if(!this.flow||force||!this.wasPlaying)this.prepareFlow();
    if(this.holdRow===system)return;
    this.holdRow=null;
    // In the menu layout the count-in panel and status can change height.
    if(!this.continuous)this.flowOrigin=this.root.getBoundingClientRect().top+window.scrollY-this.flowShift;
    const target=Math.max(0,this.flowOrigin+this.flow.at(time));
    if(target===this.flowTarget)return;
    this.flowTarget=target;
    // Match fractional audio-clock positions even when the browser rounds
    // document scrolling to a whole pixel.
    window.scrollTo({top:target,behavior:'auto'});
    const fraction=window.scrollY-target;
    this.flowShift=Math.abs(fraction)<=1?fraction:0;
    this.root.style.transform='translate3d(0,'+this.flowShift+'px,0)';
  }
  get portrait() {
    return window.innerHeight>window.innerWidth;
  }
  setHead(height) {
    if(this.head===height)return;
    this.head=height;
    if(height)this.root.style.setProperty('--follow-head',height+'px');
    else this.root.style.removeProperty('--follow-head');
  }
  prepareOpening(room,center) {
    // Keep the opening still until the last row that fits between the first
    // printed markings and the middle of the screen becomes active.
    const first=this.rows[0];
    const paper=this.overlays.get(first.page).box.parentElement.getBoundingClientRect();
    const crop=this.continuous?this.crops.get(first.page):{top:0,span:1};
    const scale=paper.height/crop.span;
    let anchor=first;
    for(const s of this.rows){
      if(s.page!==first.page||(middle(s)-first.top)*scale>room)break;
      anchor=s;
    }
    this.opening=anchor;
    // A tall screen may need a small lead-in before the first page.
    const offset=(middle(anchor)-crop.top)*scale;
    this.setHead(this.continuous?Math.max(0,Math.ceil(center-offset)):0);
  }
  frameRows(index,delta) {
    // Exclude partial rows at the edges without trimming the active staff.
    // Manual scrolling immediately reveals the original continuous pages.
    const edge=(s,y)=>{
      const paper=this.overlays.get(s.page).box.parentElement.getBoundingClientRect();
      const crop=this.crops.get(s.page);
      return paper.top+(y-crop.top)/crop.span*paper.height-delta;
    };
    const topOf=s=>edge(s,s.top+.003),bottomOf=s=>window.innerHeight-edge(s,s.bottom-.003);
    let first=Math.max(0,index-1),last=Math.max(1,index)+1;
    if(!this.threeRows){
      first=last=index;
      while(first>0&&topOf(this.rows[first-1])>=0)first--;
      while(last+1<this.rows.length&&bottomOf(this.rows[last+1])>=0)last++;
    }
    const top=first===0&&edge(this.rows[0],0)>=-1?0:topOf(this.rows[first]);
    const bottom=last<this.rows.length-1?bottomOf(this.rows[last]):0;
    this.root.style.setProperty('--reading-top',Math.max(0,Math.floor(top))+'px');
    this.root.style.setProperty('--reading-bottom',Math.max(0,Math.floor(bottom))+'px');
    this.root.classList.add('reading-rows');
  }
  moveTo(delta,smooth) {
    this.stopScroll();
    const start=window.scrollY,target=Math.max(0,start+delta),distance=target-start;
    const end=this.root.getBoundingClientRect().bottom-this.tail;
    const tail=Math.max(0,Math.ceil(window.innerHeight+distance-end));
    // Do not remove the last row's scrolling space until the return finishes.
    if(tail>this.tail)this.setTail(tail);
    const finish=()=>{
      this.frame=0;
      window.scrollTo({top:target,behavior:'auto'});
      this.setTail(tail);
    };
    if(!smooth||Math.abs(distance)<2||Math.abs(distance)>window.innerHeight*.8||
      matchMedia('(prefers-reduced-motion: reduce)').matches){finish();return;}
    const began=performance.now(),duration=420;
    const step=now=>{
      const t=Math.min(1,Math.max(0,(now-began)/duration));
      if(t>=1){finish();return;}
      window.scrollTo({top:start+distance*t*t*(3-2*t),behavior:'auto'});
      this.frame=requestAnimationFrame(step);
    };
    this.frame=requestAnimationFrame(step);
  }
  setTail(height) {
    if(this.tail===height)return;
    this.tail=height;
    if(height)this.root.style.setProperty('--follow-tail',height+'px');
    else this.root.style.removeProperty('--follow-tail');
  }
  clear() {
    this.stopScroll();
    this.resetFlow();
    this.clearEdges();
    this.setHead(0);
    this.setTail(0);
    for (const {box,cursor} of this.overlays.values()) { box.remove();cursor.remove(); }
    this.overlays.clear();this.measures=[];this.systems=new Map();this.rows=[];this.index=-1;this.wasPlaying=false;
    this.label.textContent='';this.notice.hidden=true;
  }
  load(tracking,duration,pages,annotations=new Map()) {
    this.clear();this.measures=validateTracking(tracking,duration,pages)||[];
    this.systems=scoreSystemBounds(this.measures,annotations);
    this.rows=[...new Set(this.systems.values())].sort((a,b)=>a.page-b.page||a.y-b.y);
    const rowIndex=new Map(this.rows.map((s,i)=>[s,i]));
    this.visits=[];
    for(const m of this.measures){
      const row=rowIndex.get(this.systems.get(m)),prev=this.visits.at(-1);
      if(prev?.row===row)prev.end=m.end;
      else this.visits.push({row,t:m.t,end:m.end});
    }
    this.button.disabled=!this.measures.length;
    if (!this.measures.length) { this.notice.hidden=false;this.notice.textContent='再生位置の色付けには、新しい「ピアノ34曲_保存用.pianolib」を「曲を保存・更新」から読み込んでください。';return; }
    for (const page of new Set(this.measures.map(m=>m.page))) {
      const paper=this.root.querySelector(`#page-${page} .score-paper`);
      const box=document.createElement('div'),cursor=document.createElement('div');
      box.className='playing-measure';cursor.className='playing-cursor';box.hidden=true;cursor.hidden=true;
      box.setAttribute('aria-hidden','true');cursor.setAttribute('aria-hidden','true');paper.append(box,cursor);
      this.overlays.set(page,{box,cursor});
    }
    if(this.continuous)this.setContinuous(true);
    this.update(0,false,false);
  }
  setContinuous(on) {
    this.setTail(0);
    this.continuous=on;
    this.layoutPages();
  }
  layoutPages() {
    this.stopScroll();this.index=-1;
    this.resetFlow();
    this.clearEdges();
    this.setHead(0);this.setTail(0);this.opening=null;
    const w=this.root.clientWidth,h=window.innerHeight-this.topInset;
    this.threeRows=this.continuous&&w>=900&&window.innerHeight>=550&&w>h;
    const pairOnly=this.continuous&&this.flowEnabled&&!this.threeRows&&w>h;
    this.crops=scorePageCrops(this.measures,this.systems,this.threeRows||pairOnly ? .006 : .065);
    const papers=this.root.querySelectorAll('.score-paper');
    const firstImage=papers[0]?.querySelector('img');
    const ratio=(firstImage?.naturalHeight||2600)/(firstImage?.naturalWidth||1839);
    const heights=pairOnly?fitScorePages(this.systems,this.crops,(h-72)/2,w*ratio,true)
      :this.threeRows?fitScorePages(this.systems,this.crops,h/2-landscapeInset,w*ratio):new Map();
    for(const paper of papers){
      const page=Number(paper.parentElement.id.replace('page-','')),crop=this.crops.get(page)||{top:0,span:1};
      const image=paper.querySelector('img');
      const width=image.naturalWidth||Number(image.getAttribute('width')),height=image.naturalHeight||Number(image.getAttribute('height'));
      if(heights.has(page))paper.parentElement.style.setProperty('--fitted-width',heights.get(page)*width/height+'px');
      else paper.parentElement.style.removeProperty('--fitted-width');
      paper.style.setProperty('--crop-aspect',`${width} / ${height*crop.span}`);
      paper.style.setProperty('--crop-shift',`${-crop.top/crop.span*100}%`);
      paper.style.setProperty('--header-top',`${(.025-crop.top)/crop.span*100}%`);
      paper.style.setProperty('--header-height',`${.021/crop.span*100}%`);
      if(!paper.querySelector('.score-header-mask'))for(const side of ['left','right']){
        const mask=document.createElement('span');mask.className=`score-header-mask score-header-${side}`;mask.setAttribute('aria-hidden','true');paper.append(mask);
      }
      for(const mask of paper.querySelectorAll('.score-header-mask'))mask.hidden=page===1;
    }
  }
  update(time,playing,follow,force=false) {
    if(!follow){
      if(this.flow)this.resetFlow();
      if(this.root.classList.contains('reading-rows'))this.clearEdges();
      if(this.frame)this.stopScroll();
      if(!this.flowEnabled||!this.continuous){this.setHead(0);this.setTail(0);}
    }
    if(!this.measures.length)return;
    const i=visitAt(this.measures,time),m=this.measures[i],changed=i!==this.index;
    const newSystem=changed&&this.systems.get(this.measures[this.index])!==this.systems.get(m);
    const {box,cursor}=this.overlays.get(m.page);
    if(changed) {
      const crop=this.continuous?this.crops.get(m.page):null,top=crop?(m.y-crop.top)/crop.span:m.y,height=crop?m.h/crop.span:m.h;
      for(const overlay of this.overlays.values()){overlay.box.hidden=true;overlay.cursor.hidden=true;}
      Object.assign(box.style,{left:`${m.x*100}%`,top:`${top*100}%`,width:`${m.w*100}%`,height:`${height*100}%`});
      Object.assign(cursor.style,{top:`${top*100}%`,height:`${height*100}%`});
      box.dataset.measure=String(m.measure);this.label.textContent=`${barLabel(m)} · ${m.page}ページ`;
      this.index=i;
    }
    box.hidden=false;cursor.hidden=false;cursor.style.left=`${cursorAt(m,time)*100}%`;
    if(follow&&this.flowEnabled&&(playing||force)){
      this.scrollWithMusic(time,this.systems.get(m),force);
      if(changed||force)document.getElementById('pageSelect').value=String(m.page);
    }else if(follow && ((playing && (changed || !this.wasPlaying)) || force)) {
      const viewport=window.visualViewport,inset=this.threeRows?landscapeInset:16;
      let visibleTop=(viewport?.offsetTop||0)+this.topInset+inset,visibleBottom=(viewport?.offsetTop||0)+(viewport?.height||window.innerHeight)-inset;
      const center=(visibleTop+visibleBottom)/2;
      const portrait=this.portrait;
      const toolbar=document.querySelector('.score-toolbar');
      if(toolbar?.offsetHeight&&getComputedStyle(toolbar).position==='sticky')visibleTop+=toolbar.offsetHeight;
      if(this.continuous){
        for(const id of ['micBadge','liveStaff']){
          const mic=document.getElementById(id)?.getBoundingClientRect();
          if(mic?.height)visibleTop=Math.max(visibleTop,mic.bottom+4);
        }
      }
      // The temporary tap controls must not change the central reading line.
      for(const id of this.threeRows||(portrait&&this.continuous)?[]:['followingPlayer','scoreOnlyControls']){
        const rect=document.getElementById(id)?.getBoundingClientRect();
        if(rect?.height&&rect.top>visibleTop&&rect.top<visibleBottom)visibleBottom=rect.top-16;
      }
      if(portrait&&(force||!this.wasPlaying||!this.opening))this.prepareOpening(center-visibleTop,center);
      const paper=box.parentElement.getBoundingClientRect(),crop=this.continuous?this.crops.get(m.page):{top:0,span:1},system=this.systems.get(m);
      const pageY=y=>paper.top+(y-crop.top)/crop.span*paper.height;
      const top=pageY(system.top),bottom=pageY(system.bottom);
      // A measure change within one row should not restart a scroll.
      if(newSystem||!this.wasPlaying||force||(!this.frame&&(top<visibleTop-1||bottom>visibleBottom+1))){
        const row=this.rows.indexOf(system);
        let delta=followScrollDelta(top,bottom,visibleTop,visibleBottom,pageY(middle(system)),center);
        if(portrait&&system.page===this.opening.page&&system.y<=this.opening.y){
          delta=pageY(middle(this.opening))-center;
        }else if(!portrait&&row===0){
          const second=this.threeRows&&this.rows[1];
          delta=second&&second.page===m.page?Math.min(top-visibleTop,pageY(middle(second))-center):top-visibleTop;
        }
        if(this.threeRows||(portrait&&this.continuous))this.frameRows(row,Math.max(-window.scrollY,delta));
        this.moveTo(delta,playing&&this.wasPlaying&&newSystem&&!force);
      }
      document.getElementById('pageSelect').value=String(m.page);
    }
    if (follow && (playing || force)) {
      const parent=this.root, bounds=parent.getBoundingClientRect(),cursorRect=cursor.getBoundingClientRect();
      if(cursorRect.left<bounds.left+24 || cursorRect.right>bounds.right-24) parent.scrollLeft+=cursorRect.left-bounds.left-bounds.width*.35;
    }
    this.wasPlaying=playing;
  }
}
