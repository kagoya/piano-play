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

export function visitAt(measures, time) {
  let lo=0, hi=measures.length;
  while (lo<hi) { const mid=(lo+hi)>>>1; if (measures[mid].t<=time) lo=mid+1; else hi=mid; }
  return Math.max(0,lo-1);
}

export function cursorAt(m, time) {
  const points=m.points;
  let lo=0, hi=points.length;
  while(lo<hi) { const mid=(lo+hi)>>>1; if(points[mid][0]<=time)lo=mid+1;else hi=mid; }
  const i=Math.max(0,lo-1), a=points[i], b=points[i+1] || [m.end,m.x+m.w];
  const fraction=b[0]>a[0]?Math.max(0,Math.min(1,(time-a[0])/(b[0]-a[0]))):0;
  return Math.max(m.x,Math.min(m.x+m.w,a[1]+Math.max(0,b[1]-a[1])*fraction));
}

export function scoreSystemBounds(measures,annotations=new Map()) {
  const pages=new Map(),result=new Map();
  for(const m of measures){
    if(!pages.has(m.page))pages.set(m.page,[]);
    const systems=pages.get(m.page);let system=systems.find(s=>Math.abs(s.y-m.y)<.002);
    if(!system){system={y:m.y,end:m.y+m.h,top:Math.max(0,m.y-.025),bottom:Math.min(1,m.y+m.h+.025)};systems.push(system);}
    system.end=Math.max(system.end,m.y+m.h);system.bottom=Math.max(system.bottom,Math.min(1,m.y+m.h+.025));result.set(m,system);
  }
  for(const [page,boxes]of annotations){
    const systems=pages.get(page)||[];
    for(const b of boxes){
      if(!Number.isFinite(b.top)||!Number.isFinite(b.bottom)||b.bottom<b.top)continue;
      let best=null,distance=Infinity;
      for(const s of systems){const d=Math.max(s.y-b.bottom,b.top-s.end,0);if(d<distance){best=s;distance=d;}}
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

export function followScrollDelta(top,bottom,visibleTop,visibleBottom) {
  // Read down through the upper half. When more room is available above
  // than below, bring the whole annotated system up and expose the next rows.
  const above=top-visibleTop,below=visibleBottom-bottom;
  return above<0||above>below ? above : 0;
}

export function scorePageCrops(measures,systems=new Map()) {
  const pages=new Map();
  for(const m of measures){
    const old=pages.get(m.page)||{top:1,bottom:0},s=systems.get(m);
    old.top=Math.min(old.top,s?.top??m.y,s?.untracked?.top??1);
    old.bottom=Math.max(old.bottom,s?.bottom??m.y+m.h,s?.untracked?.bottom??0);
    pages.set(m.page,old);
  }
  const first=Math.min(...pages.keys());
  for(const [page,crop] of pages){crop.top=page===first?0:Math.max(0,crop.top-.065);crop.bottom=Math.min(1,crop.bottom+.065);crop.span=crop.bottom-crop.top;}
  return pages;
}

export class ScoreFollower {
  constructor(root, label, notice, button) {
    Object.assign(this,{root,label,notice,button,measures:[],overlays:new Map(),crops:new Map(),continuous:false,index:-1,wasPlaying:false,tail:0});
  }
  setTail(height) {
    if(this.tail===height)return;
    this.tail=height;
    if(height)this.root.style.setProperty('--follow-tail',height+'px');
    else this.root.style.removeProperty('--follow-tail');
  }
  clear() {
    this.setTail(0);
    for (const {box,cursor} of this.overlays.values()) { box.remove();cursor.remove(); }
    this.overlays.clear();this.measures=[];this.systems=new Map();this.index=-1;this.wasPlaying=false;
    this.label.textContent='';this.notice.hidden=true;
  }
  load(tracking,duration,pages,annotations=new Map()) {
    this.clear();this.measures=validateTracking(tracking,duration,pages)||[];
    this.systems=scoreSystemBounds(this.measures,annotations);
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
    this.continuous=on;this.crops=scorePageCrops(this.measures,this.systems);this.index=-1;
    for(const paper of this.root.querySelectorAll('.score-paper')){
      const page=Number(paper.parentElement.id.replace('page-','')),crop=this.crops.get(page)||{top:0,span:1};
      const image=paper.querySelector('img');
      const width=image.naturalWidth||Number(image.getAttribute('width')),height=image.naturalHeight||Number(image.getAttribute('height'));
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
    if(!follow&&this.tail)this.setTail(0);
    if(!this.measures.length)return;
    const i=visitAt(this.measures,time),m=this.measures[i],changed=i!==this.index;
    const newSystem=changed&&this.systems.get(this.measures[this.index])!==this.systems.get(m);
    const {box,cursor}=this.overlays.get(m.page);
    if(changed) {
      const crop=this.continuous?this.crops.get(m.page):null,top=crop?(m.y-crop.top)/crop.span:m.y,height=crop?m.h/crop.span:m.h;
      for(const overlay of this.overlays.values()){overlay.box.hidden=true;overlay.cursor.hidden=true;}
      Object.assign(box.style,{left:`${m.x*100}%`,top:`${top*100}%`,width:`${m.w*100}%`,height:`${height*100}%`});
      Object.assign(cursor.style,{top:`${top*100}%`,height:`${height*100}%`});
      box.dataset.measure=String(m.measure);this.label.textContent=`第${m.measure}小節 · ${m.page}ページ`;
      this.index=i;
    }
    box.hidden=false;cursor.hidden=false;cursor.style.left=`${cursorAt(m,time)*100}%`;
    if(follow && ((playing && (changed || !this.wasPlaying)) || force)) {
      const paper=box.parentElement.getBoundingClientRect(),crop=this.continuous?this.crops.get(m.page):{top:0,span:1},system=this.systems.get(m);
      const top=paper.top+(system.top-crop.top)/crop.span*paper.height,bottom=paper.top+(system.bottom-crop.top)/crop.span*paper.height;
      const viewport=window.visualViewport;let visibleTop=(viewport?.offsetTop||0)+16,visibleBottom=(viewport?.offsetTop||0)+(viewport?.height||window.innerHeight)-16;
      const toolbar=document.querySelector('.score-toolbar');
      if(toolbar?.offsetHeight&&getComputedStyle(toolbar).position==='sticky')visibleTop+=toolbar.offsetHeight;
      if(this.continuous){
        for(const id of ['micBadge','liveStaff']){
          const mic=document.getElementById(id)?.getBoundingClientRect();
          if(mic?.height)visibleTop=Math.max(visibleTop,mic.bottom+4);
        }
      }
      for(const id of ['followingPlayer','scoreOnlyControls']){
        const rect=document.getElementById(id)?.getBoundingClientRect();
        if(rect?.height&&rect.top>visibleTop&&rect.top<visibleBottom)visibleBottom=rect.top-16;
      }
      // A measure change within one row should not undo a manual adjustment.
      if(newSystem||!this.wasPlaying||force||top<visibleTop-1||bottom>visibleBottom+1){
        const delta=followScrollDelta(top,bottom,visibleTop,visibleBottom);
        const y=Math.max(0,window.scrollY+delta);
        // Cropped pages can end immediately after the last staff. Add only
        // enough scrolling room to reach the same reading position there.
        const end=this.root.getBoundingClientRect().bottom-this.tail;
        this.setTail(Math.max(0,Math.ceil(window.innerHeight+delta-end)));
        if(Math.abs(delta)>1)window.scrollTo({top:y,behavior:'auto'});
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
