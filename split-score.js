import { visitAt, cursorAt, upperDirection, barLabel } from './follow.js';

const NS='http://www.w3.org/2000/svg';
function shape(tag,attrs){
  const el=document.createElementNS(NS,tag);
  for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);
  return el;
}
const missing=()=>new Error('上下交互には段の位置と表示切替に対応した保存用ファイルが必要です。');

// Split the original vector artwork at the grand staves, not at a fixed
// percentage of the page. A tall finger number must stay with its note.
function pageRows(root){
  const page=root.cloneNode(true);
  page.style.cssText='position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none';
  document.body.append(page);
  try{
    const view=page.viewBox.baseVal;
    const lines=Array.from(page.querySelectorAll('.StaffLines'),el=>el.getBBox().y).sort((a,b)=>a-b);
    if(!lines.length||lines.length%10||!view.width||!view.height)throw missing();
    const rows=[];
    for(let i=0;i<lines.length;i+=10){
      const top=lines[i],bottom=lines[i+9];
      rows.push({top,bottom,y:(top-view.y)/view.height,first:top,last:bottom,
        left:view.x,right:view.x+view.width,ink:[],geometry:[]});
    }
    for(const el of page.children){
      const kind=el.getAttribute('class');
      if(!kind||kind==='Text')continue;
      const b=el.getBBox();
      let top=b.y,bottom=b.y+b.height,left=b.x,right=b.x+b.width;
      const m=el.transform?.baseVal.consolidate()?.matrix;
      if(m){
        const xs=[],ys=[];
        for(const x of [left,right])for(const y of [top,bottom]){
          xs.push(m.a*x+m.c*y+m.e);ys.push(m.b*x+m.d*y+m.f);
        }
        left=Math.min(...xs);right=Math.max(...xs);
        top=Math.min(...ys);bottom=Math.max(...ys);
      }
      const cy=(top+bottom)/2;
      const distance=r=>Math.max(r.top-cy,cy-r.bottom,0);
      const direction=upperDirection(kind)&&rows.find(r=>r.top>=cy);
      const row=direction||rows.reduce((a,b)=>distance(b)<distance(a)?b:a);
      row.ink.push(el);
      row.geometry.push({kind,left,right,top,bottom});
      row.first=Math.min(row.first,top);row.last=Math.max(row.last,bottom);
      // Directions after a final bar line can extend beyond the paper.
      row.left=Math.min(row.left,left-view.width*.008);
      row.right=Math.max(row.right,right+view.width*.008);
    }
    const pad=view.width*.008;
    for(const r of rows){
      const svg=shape('svg',{viewBox:[r.left,r.first-pad,r.right-r.left,r.last-r.first+2*pad].join(' '),
        preserveAspectRatio:'xMidYMid meet',class:'split-row','aria-hidden':'true'});
      if(r.ink.some(el=>el.hasAttribute('clip-path'))){
        const defs=page.querySelector('defs');
        if(defs)svg.append(defs.cloneNode(true));
      }
      svg.append(...r.ink);
      r.svg=svg;
      r.view={x:view.x,y:view.y,w:view.width,h:view.height};
    }
    return rows;
  }finally{page.remove();}
}

export function splitRows(systems,pages){
  const paper=pages.map(p=>pageRows(p.root));
  const rows=systems.map(s=>{
    // The playback map and the vector edition may differ by a few pixels.
    const row=paper[s.page-1]?.reduce((a,b)=>Math.abs(a.y-s.y)<Math.abs(b.y-s.y)?a:b);
    if(!row||row.used||Math.abs(row.y-s.y)>.03)throw missing();
    row.used=true;
    return {...row,page:s.page};
  });
  // A printed final ending can have no timed visit. Keep it readable as a
  // preview without inventing notes or assigning a playback time to it.
  const tail=paper.at(-1)||[];
  for(const row of tail.slice(tail.map(r=>r.used).lastIndexOf(true)+1))rows.push({...row,page:paper.length});
  return rows;
}

// Visits are in performance order, including printed repeats and endings.
// Limit previews to the selected A–B region, even when it starts mid-row.
export function turnPlan(visits,time,size,loopStart,end){
  const index=visitAt(visits,time);
  const loop=loopStart!=null&&time>=loopStart&&time<end;
  const first=loop?visitAt(visits,loopStart):0;
  const stop=loop?visitAt(visits,end-.000001)+1:visits.length;
  const start=index-(index-first)%size;
  const next=start+size<stop?start+size:loop&&start!==first?first:null;
  const other=next??(start>first?start-size:null);
  return {index,start,other,stop,side:((start-first)/size)%2};
}

export class SplitScore {
  constructor(root,follower){
    this.root=root;
    this.follower=follower;
    this.panels=[...root.children];
    this.mark=shape('rect',{class:'split-measure',rx:16});
    this.cursor=shape('line',{class:'split-cursor'});
    this.clear();
  }
  annotate(view){
    this.root.classList.toggle('no-fingers',!view.fingers);
    this.root.classList.toggle('no-solfege',!view.solfege);
    this.root.style.setProperty('--finger-ink',view.fingerColor);
    this.root.style.setProperty('--solfege-ink',view.solfegeColor);
  }
  clear(){
    this.close();
    this.rows=null;this.visits=null;
  }
  close(){
    this.root.hidden=true;
    document.body.classList.remove('split-active','split-lower');
    this.active=false;
    this.resetPanels();
  }
  resetPanels(){
    this.activeSvg=null;
    this.index=-1;
    this.starts=[null,null];
    for(const panel of this.panels)panel.replaceChildren();
  }
  prepare(pages){
    if(!this.rows){
      if(!this.follower.measures.length||!pages.length)throw missing();
      this.rows=splitRows(this.follower.rows,pages);
      this.visits=this.follower.visits.slice();
      for(let row=this.follower.rows.length;row<this.rows.length;row++)this.visits.push({row,t:Infinity});
    }
  }
  open(pages){
    this.prepare(pages);
    this.follower.stopScroll();
    this.follower.clearEdges();
    this.active=true;
    document.body.classList.add('split-active');
    this.root.hidden=false;
    this.mode=null;
  }
  fit(player,force){
    const full=document.body.classList.contains('score-only');
    const size=innerHeight>innerWidth?2:1;
    if(size!==this.size){
      this.size=size;
      this.root.style.setProperty('--rows-per-half',size);
      this.resetPanels();
    }
    const mode=full?'full':this.follower.topInset?'face':player.playing?(player.countInState?'count':'playing'):'preview';
    this.root.classList.toggle('split-mic',!!player.waitMode);
    if(!full&&(force||this.mode!==mode)){
      const toolbar=document.querySelector('.score-toolbar');
      const top=this.follower.topInset+(getComputedStyle(toolbar).position==='sticky'?toolbar.offsetHeight:0);
      const bottom=document.getElementById('followingPlayer').getBoundingClientRect();
      const room=bottom.height?innerHeight-bottom.top+10:12;
      this.root.style.setProperty('--menu-space',top+room+'px');
      if(player.playing||this.follower.topInset)window.scrollTo({top:scrollY+this.root.getBoundingClientRect().top-top,behavior:'auto'});
    }
    this.mode=mode;
  }
  copyRow(index,prefix='split'){
    const visit=this.visits[index];
    const row=this.rows[visit.row],svg=row.svg.cloneNode(true);
    svg.dataset.visit=index;svg.dataset.row=visit.row;
    // A repeated system can appear in more than one view at once.
    for(const clip of svg.querySelectorAll('clipPath[id]')){
      const id=clip.id;clip.id=prefix+'-'+index+'-'+id;
      for(const glyph of svg.querySelectorAll('[clip-path]')){
        if(glyph.getAttribute('clip-path')==='url(#'+id+')')glyph.setAttribute('clip-path','url(#'+clip.id+')');
      }
    }
    return svg;
  }
  showHalf(side,start,stop){
    const panel=this.panels[side];
    const count=start==null?0:Math.min(stop-start,this.size);
    if(this.starts[side]===start&&panel.childElementCount===count)return;
    const items=Array.from({length:count},(_,i)=>this.copyRow(start+i));
    panel.replaceChildren(...items);
    this.starts[side]=start;
  }
  update(time,player,force=false){
    if(!this.active)return;
    const f=this.follower;
    this.fit(player,force);
    const i=visitAt(f.measures,time),m=f.measures[i];
    const from=player.loopStart,end=player.end;
    if(i!==this.index||this.from!==from||this.end!==end||force){
      const plan=turnPlan(this.visits,time,this.size,from,end);
      // Keep the preloaded side in place, including at odd-length loops.
      const loaded=this.starts.indexOf(plan.start);
      const side=loaded<0?plan.side:loaded;
      this.showHalf(side,plan.start,plan.stop);
      this.showHalf(1-side,plan.other,plan.stop);
      const svg=this.panels[side].children[plan.index-plan.start];
      const row=this.rows[this.visits[plan.index].row],v=row.view;
      if(this.activeSvg!==svg){
        this.activeSvg?.classList.remove('current');
        this.activeSvg=svg;
        svg.classList.add('current');
        svg.prepend(this.mark);svg.append(this.cursor);
        document.body.classList.toggle('split-lower',side===1);
      }
      this.index=i;this.from=from;this.end=end;this.view=v;
      const y=row.top;
      this.mark.setAttribute('x',v.x+m.x*v.w);
      this.mark.setAttribute('y',y);
      this.mark.setAttribute('width',m.w*v.w);
      this.mark.setAttribute('height',row.bottom-y);
      this.cursor.setAttribute('y1',y);
      this.cursor.setAttribute('y2',row.bottom);
      this.mark.dataset.measure=m.measure;
      f.label.textContent=barLabel(m)+' · '+m.page+'ページ';
      document.getElementById('pageSelect').value=String(m.page);
    }
    const x=this.view.x+cursorAt(m,time)*this.view.w;
    this.cursor.setAttribute('x1',x);
    this.cursor.setAttribute('x2',x);
  }
}
