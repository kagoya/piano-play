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

export class ScoreFollower {
  constructor(root, label, notice, button) {
    Object.assign(this,{root,label,notice,button,measures:[],overlays:new Map(),index:-1,wasPlaying:false});
  }
  clear() {
    for (const {box,cursor} of this.overlays.values()) { box.remove();cursor.remove(); }
    this.overlays.clear();this.measures=[];this.index=-1;this.wasPlaying=false;
    this.label.textContent='';this.notice.hidden=true;
  }
  load(tracking,duration,pages) {
    this.clear();this.measures=validateTracking(tracking,duration,pages)||[];
    this.button.disabled=!this.measures.length;
    if (!this.measures.length) { this.notice.hidden=false;this.notice.textContent='再生位置の色付けには、新しい「ピアノ34曲_保存用.pianolib」を「曲を保存・更新」から読み込んでください。';return; }
    for (const page of new Set(this.measures.map(m=>m.page))) {
      const paper=this.root.querySelector(`#page-${page} .score-paper`);
      const box=document.createElement('div'),cursor=document.createElement('div');
      box.className='playing-measure';cursor.className='playing-cursor';box.hidden=true;cursor.hidden=true;
      box.setAttribute('aria-hidden','true');cursor.setAttribute('aria-hidden','true');paper.append(box,cursor);
      this.overlays.set(page,{box,cursor});
    }
    this.update(0,false,false);
  }
  update(time,playing,follow,force=false) {
    if(!this.measures.length)return;
    const i=visitAt(this.measures,time),m=this.measures[i],changed=i!==this.index;
    const {box,cursor}=this.overlays.get(m.page);
    if(changed) {
      for(const overlay of this.overlays.values()){overlay.box.hidden=true;overlay.cursor.hidden=true;}
      Object.assign(box.style,{left:`${m.x*100}%`,top:`${m.y*100}%`,width:`${m.w*100}%`,height:`${m.h*100}%`});
      Object.assign(cursor.style,{top:`${m.y*100}%`,height:`${m.h*100}%`});
      box.dataset.measure=String(m.measure);this.label.textContent=`第${m.measure}小節 · ${m.page}ページ`;
      this.index=i;
    }
    box.hidden=false;cursor.hidden=false;cursor.style.left=`${cursorAt(m,time)*100}%`;
    if(follow && ((playing && (changed || !this.wasPlaying)) || force)) {
      const rect=box.getBoundingClientRect(),toolbar=document.querySelector('.score-toolbar');
      const toolbarHeight=toolbar?.getBoundingClientRect().height||60,top=toolbarHeight+24;
      if(rect.top<top || rect.bottom>window.innerHeight-24) window.scrollTo({top:window.scrollY+rect.top-top,behavior:'auto'});
      document.getElementById('pageSelect').value=String(m.page);
    }
    if (follow && (playing || force)) {
      const parent=this.root, bounds=parent.getBoundingClientRect(),cursorRect=cursor.getBoundingClientRect();
      if(cursorRect.left<bounds.left+24 || cursorRect.right>bounds.right-24) parent.scrollLeft+=cursorRect.left-bounds.left-bounds.width*.35;
    }
    this.wasPlaying=playing;
  }
}
