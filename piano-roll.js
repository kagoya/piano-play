import { visitAt, cursorAt, barLabel, barNumber } from './follow.js';
import {splitHit} from './measure-tap.js';

const white=p=>![1,3,6,8,10].includes(p%12);
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
const hands=[
  {light:'#a6eb71',bar:'#80db48',dark:'#58ab31',ink:'#173912',edge:'#388d25'},
  {light:'#99d5ff',bar:'#62afff',dark:'#3783d8',ink:'#082f5b',edge:'#2564ad'}
];
const natural=['ド','レ','ミ','ファ','ソ','ラ','シ'];
const chromatic=['ド','ド♯','レ','レ♯','ミ','ファ','ファ♯','ソ','ソ♯','ラ','ラ♯','シ'];

// Consume each written attack once per playback visit. Two voices can share
// a key, and the same MIDI pitch may change spelling or finger mid-phrase.
export function rollNotes(notes,measures,written){
  // Alternate playback measures can be hidden in MSCZ but occupy exactly
  // the same printed bar. Reuse its fingering even in an octave repeat.
  const barKey=m=>[m.page,m.x.toFixed(4),m.y.toFixed(4)].join('/');
  const printed=new Map();
  for(const m of measures){
    const list=written[m.measure-1];
    if(list?.some(n=>!n.hidden&&n.finger))printed.set(barKey(m),list);
  }
  let index=-1,pool=[],original=[];
  return notes.map(source=>{
    const [t,length,pitch,,hand]=source,i=visitAt(measures,t+.0008);
    if(i!==index){
      index=i;
      const list=written[measures[i].measure-1]||[];
      pool=list.filter(n=>!n.tied);
      original=pool.some(n=>n.hidden)?(printed.get(barKey(measures[i]))||[]).filter(n=>!n.tied&&!n.hidden):[];
    }
    const k=pool.findIndex(n=>n.hand===hand&&n.pitch===pitch);
    const n=k<0?null:pool.splice(k,1)[0];
    const name=n&&Math.abs(n.accidental)<=2?
      natural[n.letter]+(n.accidental<0?'♭':'♯').repeat(Math.abs(n.accidental)):chromatic[pitch%12];
    let finger=n?.finger||'';
    if(n?.hidden){
      let j=original.findIndex(o=>o.hand===hand&&o.pitch===pitch);
      if(j<0)j=original.findIndex(o=>o.hand===hand&&Math.abs(o.pitch-pitch)===12);
      if(j>=0){
        const [match]=original.splice(j,1);
        finger||=match.finger;
      }
    }
    return {source,t,end:t+length,pitch,hand,name,finger};
  });
}

// Keep the keyboard stationary for the entire piece. Leave a white key
// either side of the playable range and end on a complete white key.
export function keyboard(notes,width){
  let lo=127,hi=0;
  for(const {pitch} of notes){lo=Math.min(lo,pitch);hi=Math.max(hi,pitch);}
  const octaves=width<600?3:width<950?4:5;
  let left=Math.min(60-12*Math.floor(octaves/2),lo-2);
  let right=Math.max(60+12*Math.ceil(octaves/2)-1,hi+2);
  while(!white(left))left--;
  while(!white(right))right++;
  const keys=[];let count=0;
  for(let p=left;p<=right;p++){
    const dark=!white(p);
    keys.push({p,dark,unit:count+(dark?0:.5)});
    if(!dark)count++;
  }
  const unit=width/count;
  for(const k of keys){
    k.x=k.unit*unit;
    k.w=unit*(k.dark?.608:1);
  }
  return {unit,keys:keys.sort((a,b)=>a.dark-b.dark),byPitch:new Map(keys.map(k=>[k.p,k]))};
}

// Find the actual next bar, including jumps, alternate endings and a
// selected loop. A single-bar row has no left-hand space to replace.
export function advance(measures,visits,index,loopStart,end){
  const m=measures[index],here=visitAt(visits,m.t);
  const wrap=m.end>=end-.000001;
  if(wrap&&loopStart==null)return null;
  const next=wrap?measures[visitAt(measures,loopStart)]:measures[index+1];
  if(!next)return null;
  const there=visitAt(visits,next.t);
  if(here===there||m.t<=visits[here].t)return null;
  return {index:there,bar:next,back:next.t<m.t};
}

function shape(tag,name){
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
  el.setAttribute('class',name);
  return el;
}

export class PianoRoll {
  constructor(root,split,player,{local=false}={}){
    this.local=local;
    this.root=root;this.split=split;this.follower=split.follower;this.player=player;
    this.sheet=root.querySelector('.roll-score');
    this.now=root.querySelector('.roll-now');
    this.preview=root.querySelector('.roll-preview');
    this.tag=root.querySelector('.roll-tag');
    this.divider=root.querySelector('.roll-divider');
    this.canvas=root.querySelector('canvas');
    this.ctx=this.canvas.getContext('2d',{alpha:false});
    this.mark=shape('rect','roll-measure');
    this.cursor=shape('line','roll-cursor');
    this.clear();
  }
  clear(){
    this.close();
    this.pages=[];this.written=[];this.notes=null;this.source=null;
  }
  load(pages,written){this.pages=pages;this.written=written;}
  get available(){return !!(this.pages.length&&this.follower.measures.length);}
  annotate(view){
    for(const kind of ['fingers','solfege'])this.root.classList.toggle('no-'+kind,!view[kind]);
    this.root.style.setProperty('--finger-ink',view.fingerColor);
    this.root.style.setProperty('--solfege-ink',view.solfegeColor);
    this.fingers=view.fingers;this.names=view.solfege;
    if(this.active)this.draw(this.player.position);
  }
  prepare(){
    if(!this.available)throw Error('ピアノロールには位置情報と表示切替に対応した保存用ファイルが必要です。');
    this.split.prepare(this.pages);
    const p=this.player,source=p.waitMode?p.practiceNotes:p.notes;
    if(this.source!==source||!this.notes){
      this.source=source;
      this.notes=rollNotes(source,this.follower.measures,this.written);
      this.lookAhead=clamp(150/p.initialTempo,1.9,3.3);
    }
  }
  open(){
    this.active=true;
    this.root.hidden=false;
    this.follower.stopScroll();this.follower.clearEdges();
    this.resize();
  }
  close(){
    this.root.hidden=true;this.active=false;
    this.now.replaceChildren();this.preview.replaceChildren();
    this.activeSvg=null;this.index=-1;
    this.heads=null;this.canvas.width=this.canvas.height=1;
  }
  resize(){
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight;
    if(!w||!h)return;
    this.w=w;this.h=h;
    const ratio=Math.min(2,devicePixelRatio||1);
    this.canvas.width=Math.round(w*ratio);this.canvas.height=Math.round(h*ratio);
    this.ctx.setTransform(this.canvas.width/w,0,0,this.canvas.height/h,0,0);
    this.keyboard=keyboard(this.notes,w);
    this.keyHeight=Math.min(h*.36,this.keyboard.unit*5.1);
    this.line=h-this.keyHeight;
    this.scale=this.line/this.lookAhead;
    this.index=-1;this.activeSvg=null;
    this.root.style.setProperty('--keys',this.keyHeight+'px');
  }
  // Widen the gaps between notes on shallow screens. Stretch beams, ties
  // and staves with the time axis; keep the symbols at their normal aspect
  // and anchor each head and flag to its own stem.
  copyRow(index,preview=false){
    const svg=this.split.copyRow(index,preview?'roll-next':'roll');
    const row=this.split.rows[this.split.visits[index].row];
    const box=svg.viewBox.baseVal,space=(row.bottom-row.top)/17;
    const extents=row.geometry;
    const stems=extents.filter(g=>g.kind==='Stem');
    const first=Math.min(...extents.filter(g=>g.kind!=='InstrumentName').map(g=>g.left));
    const left=Math.min(row.left+row.view.w*.086,first-space);
    const right=Math.max(row.right-row.view.w*.028,...extents.map(g=>g.right+space));
    const w=right-left;
    const fitWidth=this.sheet.clientWidth;
    const fitHeight=Math.min(this.sheet.clientHeight,fitWidth*box.height/w);
    const stretch=fitWidth*box.height/(w*fitHeight);
    svg.setAttribute('viewBox',[left,box.y,w,box.height].join(' '));
    svg.setAttribute('preserveAspectRatio','none');
    svg.style.width=fitWidth+'px';svg.style.height=fitHeight+'px';
    const symbols=Array.from(svg.children).filter(el=>el.localName!=='defs');
    if(!preview)this.heads=new Map();
    for(const [i,el] of symbols.entries()){
      const {kind,left:l,right:r,top,bottom}=extents[i];
      if(kind==='InstrumentName'){el.remove();continue;}
      if(kind==='Note'&&!preview)this.heads.set(el.getAttribute('transform')||el.getAttribute('d'),el);
      if(stretch<=1||['Beam','BarLine','StaffLines','LedgerLine','TremoloBar'].includes(kind)||kind.endsWith('Segment'))continue;
      if(kind==='Tuplet'&&r-l>2*space)continue;
      let pivot=(l+r)/2;
      if(kind==='Note'||kind==='Hook'){
        const stem=stems.find(s=>s.bottom>=top-space*.08&&s.top<=bottom+space*.08&&
          Math.min(Math.abs(s.left-l),Math.abs(s.left-r))<space*.26);
        if(stem)pivot=stem.left;
      }
      const factor=Math.min(1,1.06/stretch);
      el.setAttribute('transform','matrix('+factor+' 0 0 1 '+pivot*(1-factor)+' 0) '+(el.getAttribute('transform')||''));
    }
    return svg;
  }
  head(el){return this.heads?.get(el.getAttribute('transform')||el.getAttribute('d'));}
  hit(e){
    if(!this.active)return null;
    const container=!this.preview.hidden&&e.clientX<this.cut?this.preview:this.now;
    return splitHit(container,this.split,this.player,e);
  }
  update(pos,force=false){
    if(!this.active)return;
    if(force)this.resize();
    const p=this.player,f=this.follower,i=visitAt(f.measures,pos),m=f.measures[i];
    if(this.index!==i||this.start!==p.loopStart||this.end!==p.end){
      this.start=p.loopStart;this.end=p.end;this.index=i;
      const visit=visitAt(f.visits,pos);
      const row=this.split.rows[f.visits[visit].row],v=row.view;
      if(Number(this.activeSvg?.dataset.visit)!==visit){
        this.activeSvg=this.copyRow(visit);
        this.activeSvg.prepend(this.mark);this.activeSvg.append(this.cursor);
        this.now.replaceChildren(this.activeSvg);
      }
      const left=v.x+m.x*v.w;
      this.mark.setAttribute('x',left);this.mark.setAttribute('width',m.w*v.w);
      this.mark.setAttribute('y',row.first);this.mark.setAttribute('height',row.last-row.first);
      this.mark.dataset.measure=m.measure;
      this.cursor.setAttribute('y1',row.first);this.cursor.setAttribute('y2',row.last);
      this.view=v;
      this.showNext(advance(f.measures,f.visits,i,this.start,this.end),left);
      if(!this.local){
        f.label.textContent=barLabel(m)+' · '+m.page+'ページ';
        document.getElementById('pageSelect').value=String(m.page);
      }
    }
    const x=this.view.x+cursorAt(m,pos)*this.view.w;
    this.cursor.setAttribute('x1',x);this.cursor.setAttribute('x2',x);
    this.draw(pos);
  }
  showNext(next,x){
    this.preview.replaceChildren();
    this.preview.hidden=this.tag.hidden=this.divider.hidden=true;
    if(!next)return;
    const matrix=this.activeSvg.getScreenCTM();
    if(!matrix)return;
    const box=this.sheet.getBoundingClientRect();
    this.cut=matrix.a*x+matrix.e-2;
    const width=this.cut-box.left;
    if(width<50)return;
    const svg=this.copyRow(next.index,true);
    this.preview.append(svg);
    this.preview.hidden=this.tag.hidden=this.divider.hidden=false;
    this.root.style.setProperty('--turn',width+'px');
    this.tag.textContent=next.back?'戻り先':'次の段';
    // A repeat may land halfway through the destination row. Bring the
    // correct first music into view instead of previewing an earlier bar.
    const row=this.split.rows[this.split.visits[next.index].row];
    const v=row.view,offset=next.bar.x;
    if(offset>.17){
      const m=svg.getScreenCTM();
      const shift=m.a*(v.x+v.w*offset)+m.e-box.left-5;
      svg.style.transform='translateX('+-shift+'px)';
    }
  }
  draw(pos){
    const p=this.player,c=this.ctx,{w,h,line,scale,keyboard:kb}=this;
    if(!w||!h)return;
    const counting=p.countInState;
    const anchor=p.waitMode?p.waitPractice.start:p.anchor;
    const lead=p.playing&&(p.ctx||this.local)?Math.max(0,anchor-(p.ctx?.currentTime??p.now))*p.rate:0;
    const lit=new Map(),bars=[],mic=p.waitPractice;
    const hand=p.waitMode?mic.hand:'both';
    const matched=p.waitMode?new Set([...(mic.feedback?.notes||[]),...mic.heldNotes]):null;
    const start=p.loopStart,end=p.end;
    const bg=c.createLinearGradient(0,0,0,line);
    bg.addColorStop(0,'#191c22');bg.addColorStop(1,'#2b3038');
    c.fillStyle=bg;c.fillRect(0,0,w,h);
    for(const key of kb.keys){
      if(key.dark)continue;
      c.fillStyle=key.p%12===0?'#ffffff28':'#ffffff0b';
      c.fillRect(key.x-key.w/2,0,1,line);
    }
    // Work in score seconds so speed, pauses, count-in and microphone
    // waits all use the same clock as the current measure. Preview loops
    // only up to the selected B, then continue from the actual A.
    const until=this.lookAhead;
    for(let base=pos,delay=lead;delay<until;){
      const limit=Math.min(end,base+until-delay);
      for(const m of this.follower.measures){
        if(m.t>=limit)break;
        if(m.t<base)continue;
        const y=line-(m.t-base+delay)*scale;
        c.fillStyle='#ffffff15';c.fillRect(0,y,w,1);
        if(y>16&&y<line-15){
          c.fillStyle='#ffffff80';c.font='500 11px system-ui';c.textAlign='left';c.textBaseline='bottom';
          c.fillText(barNumber(m) || '弱起',6,y-2);
        }
      }
      for(const n of this.notes){
        if(n.t>=limit)break;
        if(n.end<=base|| (p.waitMode?hand!=='both'&&n.hand!==(hand==='left'?1:0):p.muted[n.hand]))continue;
        const key=kb.byPitch.get(n.pitch);
        const y=line-(Math.max(n.t,base)-base+delay)*scale;
        const top=line-(Math.min(n.end,end)-base+delay)*scale;
        const pending=p.waitMode&&mic.clock?.target?.notes.includes(n.source);
        const down=!p.preparing&&!p.waiting&&!counting&&!delay&&(n.t<=base+.00001||pending&&mic.clock.target.t<=base+.00001);
        if(down&&(!p.waitMode||pending||matched.has(n.source))){
          if(!lit.has(n.pitch))lit.set(n.pitch,[]);
          lit.get(n.pitch).push({n,waiting:p.waitMode&&!matched.has(n.source)});
        }
        if(y-top>2)bars.push({n,key,y,top});
      }
      if(start==null||end<=start)break;
      delay+=end-base;base=start;
    }
    c.save();c.beginPath();c.rect(0,0,w,line);c.clip();
    // Make space on a white lane when a simultaneous black-key label
    // would otherwise cover it. Single notes retain their full width.
    for(const a of bars){
      if(!a.key.dark)for(const b of bars){
        if(!b.key.dark||Math.abs(a.key.p-b.key.p)!==1||a.y<=b.top||b.y<=a.top)continue;
        if(a.key.p<b.key.p)a.right=b.key.x-b.key.w/2;
        else a.left=b.key.x+b.key.w/2;
      }
      this.bar(a);
    }
    c.restore();
    c.fillStyle='#202027';c.fillRect(0,line,w,this.keyHeight);
    for(const key of kb.keys)this.key(key,lit.get(key.p));
    c.fillStyle='#481d20';c.fillRect(0,line-2,w,3);
    c.fillStyle='#c35550';c.fillRect(0,line-2,w,1.4);
    for(const [pitch,notes]of lit){
      const key=kb.byPitch.get(pitch);
      if(notes.some(x=>!x.waiting)){
        const size=Math.min(kb.unit*.9,this.keyHeight*.24);
        const light=c.createRadialGradient(key.x,line+4,0,key.x,line+4,size);
        light.addColorStop(0,'#fffffffd');light.addColorStop(.3,'#ffffffe0');
        light.addColorStop(1,'#ffffff00');
        c.fillStyle=light;c.fillRect(key.x-size,line-5,size*2,size+10);
      }
      if(this.fingers)this.number(key,notes);
    }
  }

  bar({n,key,y,top,left=key.x-key.w/2,right=key.x+key.w/2}){
    const c=this.ctx,w=(right-left)*.94,cx=(left+right)/2,x=cx-w/2,h=y-top-1,tone=hands[n.hand];
    const radius=Math.min(5,w*.2,h*.36);
    c.beginPath();c.roundRect(x,top,w,h,radius);
    c.fillStyle=key.dark?tone.dark:tone.bar;c.fill();
    c.strokeStyle='#0006';c.lineWidth=1.2;c.stroke();
    c.fillStyle='#ffffff35';c.fillRect(x+1,top+radius,1.4,Math.max(0,h-radius*2));
    if(!this.names||h<8)return;
    // Stack accidentals on narrow black keys, including short notes on phones.
    const preferred=Math.min(22,Math.max(10,this.keyboard.unit*.64),h-1);
    let lines=[n.name];
    if(n.name.length>1&&w<preferred*n.name.length*.88){
      if(h>=n.name.length*9+4)lines=[...n.name];
      else if(n.name.length===3&&h>=22)lines=[n.name.slice(0,2),n.name[2]];
    }
    const size=Math.min(preferred,(h-(lines.length===1?1:4))/lines.length);
    c.font='bold '+size+'px "Hiragino Kaku Gothic ProN","Yu Gothic",sans-serif';
    c.textBaseline='middle';c.textAlign='center';
    c.fillStyle='#fff';c.strokeStyle=tone.ink;c.lineJoin='round';
    c.lineWidth=Math.max(1.6,size*.14);
    const cy=y-Math.min((h-(lines.length-1)*size)/2,size*.68+2+(y>this.line-6?4:0));
    for(let j=0;j<lines.length;j++){
      const ty=cy-(lines.length-j-1)*size;
      c.strokeText(lines[j],cx,ty,w-2);
      c.fillText(lines[j],cx,ty,w-2);
    }
  }
  key(key,pressed){
    const c=this.ctx,{p,x,w,dark}=key;
    const y=this.line,h=this.keyHeight*(dark?.638:1),left=x-w/2+.55;
    const width=w-1.1,bevel=clamp(h*.024,3,6);
    const gradient=c.createLinearGradient(0,y,0,y+h);
    const stops=dark?['#12151a','#282d35','#08090b']:['#d4d3ca','#fffef8','#f6f5ec'];
    gradient.addColorStop(0,stops[0]);gradient.addColorStop(.1,stops[1]);gradient.addColorStop(1,stops[2]);
    if(dark){
      c.fillStyle='#0004';c.fillRect(left-1.6,y,width+4,h+1);
    }
    c.beginPath();c.roundRect(left,y,width,h-.5,[0,0,Math.min(4,width/4),Math.min(4,width/4)]);
    c.fillStyle=gradient;c.fill();
    if(pressed){
      for(const [i,{n,waiting}]of pressed.entries()){
        const tone=hands[n.hand],span=width/pressed.length,b=left+i*span;
        if(waiting){
          c.fillStyle=tone.bar+'42';c.fillRect(b,y,span,h-2);
          c.lineWidth=2.5;c.strokeStyle=tone.dark;c.strokeRect(b+1,y+1,span-2,h-4);
        }else{
          const g=c.createLinearGradient(0,y,0,y+h);
          g.addColorStop(0,tone.light);g.addColorStop(.26,tone.bar);g.addColorStop(1,dark?tone.dark:tone.bar);
          c.fillStyle=g;c.fillRect(b,y,span,h-2);
        }
      }
    }
    c.fillStyle=dark?'#ffffff20':'#00000024';c.fillRect(left+1,y+h-bevel-1,width-2,bevel-1);
    if(dark){
      c.fillStyle='#ffffff1c';c.fillRect(left+1,y+2,1.5,h-bevel-4);
    }else if(p%12===0&&!pressed){
      c.fillStyle='#797b7a';c.textAlign='center';c.textBaseline='bottom';
      c.font='500 '+clamp(w*.45,9,16)+'px system-ui';
      c.fillText('C'+(Math.floor(p/12)-1),x,y+h-bevel-5,w-2);
    }
  }
  number(key,notes){
    const c=this.ctx,r=Math.min(this.keyboard.unit*.394,this.keyHeight*.125,18);
    const y=this.line+this.keyHeight*(key.dark?.49:.822);
    const digits=notes.filter(x=>x.n.finger);
    for(const [i,{n}]of digits.entries()){
      const cy=y-i*r*2,tone=hands[n.hand];
      c.beginPath();c.arc(key.x,cy,r,0,Math.PI*2);
      c.fillStyle=tone.ink;c.fill();c.lineWidth=1.3;c.strokeStyle='#fff';c.stroke();
      c.textBaseline='middle';c.textAlign='center';c.fillStyle='white';
      c.font='bold '+r*1.42+'px system-ui';
      c.fillText(n.finger,key.x,cy,r*1.55);
    }
  }
}

