// Engrave one continuous grand staff from the validated, on-device page layers.
// Coordinates in the line model are staff spaces, independent of device pixels.
import { visitAt } from './follow.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
};
const missing = () => new Error('横スクロールには指番号の表示切替と再生位置に対応した保存用ファイルが必要です。');

// The original paper has different distances between hands on different lines.
// Use the actual ten staff lines to anchor all symbols, including transformed
// finger numbers. Page headers and repeat instructions aren't part of the line:
// the visits already include the repeats, first endings and second endings.
const omitted = new Set(['Text','Bracket','InstrumentName','MeasureNumber','BarLine',
  'StaffLines','VoltaSegment','Jump','Marker']);
function readSystems(root) {
  const page = root.cloneNode(true);
  page.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none';
  document.body.append(page);
  try {
    const view = page.viewBox.baseVal;
    const lines = Array.from(page.querySelectorAll('.StaffLines'), el => el.getBBox())
      .sort((a,b) => a.y-b.y);
    if (!lines.length || lines.length%10 || !view.width || !view.height) throw missing();
    const space = (lines[4].y-lines[0].y)/4;
    if (!(space>0)) throw missing();
    const systems = [];
    for (let i=0; i<lines.length; i+=10) {
      const top = lines[i].y, bass = lines[i+5].y;
      systems.push({
        top, bass, y:(top-view.y)/view.height, x:lines[i].x/space,
        width:view.width/space, space, height:(bass-top)/space+4,
        clefs:[], glyphs:[]
      });
    }
    for (const el of page.children) {
      const kind = el.getAttribute('class');
      if (!kind || omitted.has(kind) || !['path','polyline'].includes(el.localName)) continue;
      const box = el.getBBox();
      let {x,y,width,height} = box;
      if (el.hasAttribute('transform')) {
        const matrix = el.transform.baseVal.consolidate()?.matrix;
        if (!matrix) continue;
        const corners = [];
        for (const cx of [x,x+width]) for (const cy of [y,y+height]) {
          const p=page.createSVGPoint(); p.x=cx; p.y=cy;
          corners.push(p.matrixTransform(matrix));
        }
        const xs=corners.map(p=>p.x), ys=corners.map(p=>p.y);
        x=Math.min(...xs); width=Math.max(...xs)-x;
        y=Math.min(...ys); height=Math.max(...ys)-y;
      }
      const cy=y+height/2;
      const system=systems.reduce((a,b)=>
        Math.abs(cy-(b.top+b.bass)/2-2*space)<Math.abs(cy-(a.top+a.bass)/2-2*space)?b:a);
      const lower=kind!=='Lyrics' && cy>(system.top+system.bass)/2+2*space;
      const glyph={el,kind,lower,left:x/space,right:(x+width)/space,cx:(x+width/2)/space,
        top:(y-system.top)/space,bottom:(y+height-system.top)/space};
      if(kind==='Clef' && glyph.left<system.x+2.5) system.clefs[Number(lower)]=glyph;
      else system.glyphs.push(glyph);
    }
    return systems;
  } finally { page.remove(); }
}

// A monotone cubic through note onsets keeps both position and velocity
// continuous across bar lines, including source line breaks and repeat jumps.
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

export function lineLayout(measures,pages) {
  if (!measures.length || !pages.length) throw missing();
  const paper=pages.map(p=>readSystems(p.root));
  const blocks=[],bars=[],events=[];
  let width=0,height=0,above=0,below=0;
  for (const m of measures) {
    const rows=paper[m.page-1];
    if (!rows) throw missing();
    const s=rows.reduce((a,b)=>Math.abs(b.y-m.y)<Math.abs(a.y-m.y)?b:a);
    const left=m.x*s.width, right=(m.x+m.w)*s.width;
    let block=blocks.at(-1);
    if (block?.system!==s || Math.abs(block.end-left)>.02) {
      let from=left;
      // Only the clefs are pinned to the left edge. Keep meter changes,
      // accidentals, ties, pickups, and any text preceding the first note.
      if (Math.abs(left-s.x)<.1) {
        const firstInk=s.glyphs.reduce((min,g)=>Math.min(min,g.left),m.points[0][1]*s.width);
        from=Math.max(left,Math.min(firstInk-.65,m.points[0][1]*s.width-1.45));
      }
      block={system:s,source:left,from,x:width,begin:bars.length};
      blocks.push(block);
    }
    block.end=right;
    const offset=block.x-block.from, next=right+offset;
    if (!(next>width)) throw missing();
    bars.push({t:m.t,measure:m.measure,x:width,width:next-width,block});
    // MuseScore playback positions mark the leading edge of a notehead.
    for (const [t,x] of m.points) events.push([t,Math.min(next-.04,x*s.width+offset+.64)]);
    height=Math.max(height,s.height);
    width=next;
  }
  events.push([measures.at(-1).end,width]);
  for (const block of blocks) {
    const s=block.system;
    block.width=block.end-block.from;
    block.ink=s.glyphs.filter(g=>g.cx>=block.source-.01 && g.cx<block.end-.01);
    for (const g of block.ink) {
      const shift=g.lower?height-s.height:0;
      above=Math.max(above,-g.top-shift);
      below=Math.max(below,g.bottom+shift-height);
    }
  }
  return {blocks,bars,width,height,pad:Math.max(above,below,2)+.6,at:motionCurve(events)};
}

// One SVG per run of adjacent bars on the same source system. No page-sized
// bitmap or song-length canvas is created, including on high-DPI phones.
function drawBlock(block,layout) {
  const {system:s,x,from,width,begin,ink}=block;
  const {height,pad,bars}=layout;
  const image=svg('svg',{viewBox:`0 ${-pad} ${width} ${height+2*pad}`,class:'line-block'});
  const hands=[0,height-s.height].map(dy=>svg('g',{
    transform:`translate(${-from} ${dy-s.top/s.space}) scale(${1/s.space})`
  }));
  for (const [i,g] of ink.entries()) {
    const node=g.el.cloneNode(true);
    if(g.kind==='Note') node.setAttribute('data-head',i);
    hands[Number(g.lower)].append(node);
  }
  image.append(...hands);
  let lines='';
  for (let i=begin;i<bars.length&&bars[i].x<x+width-.01;i++) lines+=`M${bars[i].x-x},0v${height}`;
  image.append(svg('path',{d:lines,stroke:'#242b28','stroke-width':.16,fill:'none'}));
  if (block===layout.blocks.at(-1)) {
    image.append(svg('path',{d:`M${width-.95},0v${height}`,stroke:'black','stroke-width':.16}));
    image.append(svg('path',{d:`M${width-.25},0v${height}`,stroke:'black','stroke-width':.5}));
  }
  return image;
}

function drawHeader(block,layout) {
  const {height,pad}=layout,s=block.system;
  const head=svg('svg',{viewBox:`0 ${-pad} 5 ${height+2*pad}`});
  for (const g of s.clefs) {
    if (!g) continue;
    const group=svg('g',{transform:`translate(${2.45-g.cx} ${(g.lower?height-s.height:0)-s.top/s.space}) scale(${1/s.space})`});
    group.append(g.el.cloneNode(true));
    head.append(group);
  }
  return head;
}

export class HorizontalScore {
  constructor(root) {
    this.root=root;
    this.stage=root.querySelector('.line-window');
    this.track=root.querySelector('.line-track');
    this.staff=root.querySelector('.line-staff');
    this.header=root.querySelector('.line-head');
    this.mark=root.querySelector('.line-measure');
    this.cursor=root.querySelector('.line-cursor');
    this.active=false;
    this.zoom=1;
    new ResizeObserver(()=>this.resize()).observe(this.stage);
  }
  load(measures,pages) {
    this.close();
    this.measures=measures;
    this.pages=pages;
    this.available=!!(measures.length&&pages.length);
    this.layout=null;
  }
  annotate(view) {
    this.root.classList.toggle('no-fingers',!view.fingers);
    this.root.classList.toggle('no-solfege',!view.solfege);
    this.root.style.setProperty('--finger-ink',view.fingerColor);
    this.root.style.setProperty('--solfege-ink',view.solfegeColor);
  }
  prepare() {
    if (!this.layout) this.layout=lineLayout(this.measures,this.pages);
    return this.layout;
  }
  open(position) {
    this.prepare();
    this.active=true;
    this.position=position;
    this.root.hidden=false;
    this.resize();
  }
  close() {
    this.root.hidden=true;
    this.active=false;
    this.track.replaceChildren();
    this.header.replaceChildren();
    this.currentHeader=null;
    this.visible=new Map();
  }
  resize() {
    if (!this.active) return;
    const w=this.stage.clientWidth,h=this.stage.clientHeight;
    if (!w||!h) return;
    const {height,pad}=this.layout, span=height+2*pad;
    // Percentages are relative to the fitted staff, even on short screens.
    const fitted=Math.min(h/span,Math.max(11,Math.min(22,w/75)));
    const unit=fitted*this.zoom;
    this.unit=unit;
    this.stage.style.setProperty('--head-width',5*unit+'px');
    this.playhead=Math.max(unit*7, w*.32);
    this.viewport=w/unit;
    const staffHeight=height*unit;
    const top=(h-staffHeight)/2;
    const css={top:top+'px',height:staffHeight+'px'};
    Object.assign(this.cursor.style,css,{left:this.playhead+'px'});
    Object.assign(this.mark.style,css);
    Object.assign(this.staff.style,css);
    this.staff.setAttribute('viewBox',`0 0 ${this.viewport} ${height}`);
    let d='';
    for (const start of [0,height-4]) for(let j=0;j<5;j++) d+=`M0,${start+j}H${this.viewport}`;
    this.staff.replaceChildren(svg('path',{d,stroke:'#333c39','stroke-width':.105}));
    const frame={top:(top-pad*unit)+'px',height:span*unit+'px'};
    Object.assign(this.track.style,frame);
    Object.assign(this.header.style,frame,{width:5*unit+'px'});
    for(const [block,el] of this.visible) this.place(el,block);
    this.index=-1;
    this.update(this.position);
  }
  place(el,block) {
    el.style.left=block.x*this.unit+'px';
    el.style.width=block.width*this.unit+'px';
  }
  update(time) {
    if (!this.active || !this.unit) return;
    this.position=time;
    const {bars,blocks,at}=this.layout;
    const x=at(time),left=x-this.playhead/this.unit,right=left+this.viewport;
    const index=visitAt(bars,time),bar=bars[index];
    if (this.index!==index) {
      this.index=index;
      this.mark.dataset.measure=String(bar.measure);
      this.mark.style.width=bar.width*this.unit+'px';
    }
    // Keep only the nearby systems on screen. Prepare the next run before
    // it enters the viewport. Motion is computed from the audio clock.
    let current=blocks[0];
    for (const block of blocks) {
      if (block.x<=left+5) current=block;
      if (block.x+block.width<left-20||block.x>right+20) {
        this.visible.get(block)?.remove();
        this.visible.delete(block);
      } else if (!this.visible.has(block)) {
        const part=drawBlock(block,this.layout);
        this.place(part,block);
        this.track.append(part);
        this.visible.set(block,part);
      }
    }
    if (current!==this.currentHeader) {
      this.currentHeader=current;
      this.header.replaceChildren(drawHeader(current,this.layout));
    }
    this.track.style.transform=`translate3d(${-left*this.unit}px,0,0)`;
    this.mark.style.transform=`translate3d(${(bar.x-left)*this.unit}px,0,0)`;
  }
}
