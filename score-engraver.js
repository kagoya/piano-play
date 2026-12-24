// Grand staff layout in 10 units per space. The same columns drive notation,
// the cursor, touch-to-seek, split turns and the falling piano roll.
import {symbols} from './score-glyphs.js';

const W=1000,H=1414,L=46,R=966,S=141;
const round=n=>Math.round(n*100)/100;
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const accidental=n=>['DoubleFlat','Flat','Natural','Sharp','DoubleSharp'][n+2];
const kind=t=>({breve:'DoubleWhole',whole:'Whole',half:'Half',quarter:'Quarter',eighth:'8th'})[t]||t;
const flags=t=>['8th','16th','32nd','64th','128th','256th'].indexOf(kind(t))+1;
const tick=n=>Math.round(n*1e5);
const natural=(key,letter)=>key>0 ? +([3,0,4,1,5,2,6].indexOf(letter)<key) :
  -([6,2,5,1,4,0,3].indexOf(letter)<-key);
function prepare(b){
  const map=new Map();
  const column=q=>{
    if(!map.has(tick(q)))map.set(tick(q),{q,events:[],tags:[],left:0,right:0});
    return map.get(tick(q));
  };
  for(const e of b.events)column(e.q).events.push(e);
  if(!map.size)column(0);
  for(const t of b.tags)if(t.q<b.length)column(t.q).tags.push(t);
  b.columns=[...map.values()].sort((a,b)=>a.q-b.q);
  const prior=[new Map(),new Map()];
  for(const [idx,c] of b.columns.entries()){
    const next=b.columns[idx+1]?.q??b.length;
    c.weight=Math.max(.68,Math.min(1.65,Math.sqrt(Math.max(.05,next-c.q))));
    for(const e of c.events){
      if(e.hidden)continue;
      e.visible=e.notes.filter(n=>!n.hidden);
      if(e.grace)c.left+=12;
      if(e.arpeggio)c.left+=10;
      if(e.dots)c.right=Math.max(c.right,6*e.dots);
      const last=prior[e.hand];
      for(const n of e.visible){
        const old=last.get(n.step)??natural(b.key,n.letter);
        if(n.explicit||(!n.tied&&n.accidental!==old)){
          n.alter='accidental'+accidental(n.accidental);
          c.left=Math.max(c.left,12);
        }
        last.set(n.step,n.accidental);
      }
      if(e.visible.some((n,j,v)=>j&&Math.abs(n.step-v[j-1].step)===1))c.right=Math.max(c.right,10);
    }
    if(c.tags.some(t=>t.kind==='Clef'))c.left+=23;
    const long=c.tags.filter(t=>t.kind==='Solfege').reduce((m,t)=>Math.max(m,t.label.length),0);
    c.min=24+c.left+c.right+Math.min(12,Math.max(0,long-2)*3);
  }
  b.indent=(b.signature||b.i===0?28:0)+(b.start?14:0);
  b.size=17+b.indent+b.columns.reduce((n,c)=>n+c.min+6*c.weight,0)+(b.repeat?13:0);
}
function layout(bars){
  let rows=[],row=[],w=0;
  for(const b of bars){
    prepare(b);
    const prev=row.at(-1),newKey=prev&&prev.key!==b.key;
    if(prev&&(w+b.size>R-L-44-Math.abs(b.key)*10||prev.lineBreak||newKey||row.length===5)){
      rows.push(row);row=[];w=0;
    }
    row.push(b);w+=b.size;
  }
  if(row.length)rows.push(row);
  let sheets=[],sheet=[];
  for(const group of rows){
    if(sheet.length===4||sheet.at(-1)?.at(-1)?.pageBreak){sheets.push(sheet);sheet=[];}
    sheet.push(group);
  }
  if(sheet.length)sheets.push(sheet);
  if(sheets.length>80)throw Error('譜面が80ページを超えます。曲を分けてお試しください。');
  return sheets;
}
function paper(){
  const paths=[];
  function path(cls,d,color='#171919',stroke=0,transform=''){
    paths.push('<path class="'+cls+'" d="'+d+'" fill="'+(stroke?'none':color)+'"'+
      (stroke?' stroke="'+color+'" stroke-width="'+stroke+'"':'')+(transform?' transform="'+transform+'"':'')+'/>');
  }
  function line(cls,x,y,x2,y2,w=1,color='#171919'){
    path(cls,'M'+round(x)+' '+round(y)+'L'+round(x2)+' '+round(y2),color,w);
  }
  function glyph(cls,key,x,y,scale=1){
    const item=symbols[key];if(!item)return;
    const [min,max,d]=item;
    path(cls,d,'#121516',0,'translate('+round(x-(min+max)*scale/2)+' '+round(y)+') scale('+scale/36+' '+(-scale/36)+')');
  }
  function label(cls,t,x,y,size=14,anchor='middle',weight=400,maxWidth=999){
    if(!t)return;
    const w=Array.from(String(t)).reduce((n,c)=>n+size*(c.charCodeAt(0)<256?.54:1),0);
    const scale=Math.max(.36,Math.min(1,maxWidth/Math.max(1,w)));
    paths.push('<text class="'+cls+'" text-anchor="'+anchor+'" font-family="sans-serif" font-weight="'+weight+'" font-size="'+size+'" fill="#171919" transform="translate('+round(x)+' '+round(y)+') scale('+scale+' 1)">'+esc(t)+'</text>');
  }
  function clef(sign,x,y,small=false){
    const type=sign==='F'?'fClef':sign==='G'?'gClef':'cClef';
    const shift=sign==='F'?10:sign==='G'?30:(5-Number(sign.slice(1)))*10;
    glyph('Clef',type,x,y+(Number.isFinite(shift)?shift:20),small?.64:.88);
  }
  function header(b,y,right){
    for(const hand of [0,1]){
      const top=y+hand*S;
      for(let j=0;j<5;j++)line('StaffLines',L,top+j*10,right,top+j*10,1,'#363a39');
      clef(b.clefs[hand],L+18,top);
      const sharps=[0,15,-5,10,25,5,20],flats=[20,5,25,10,30,15,35];
      for(let k=0;k<Math.abs(b.key);k++)glyph('KeySig',b.key>0?'accidentalSharp':'accidentalFlat',L+40+k*10,
        top+(b.key>0?sharps:flats)[k]+(b.clefs[hand]==='F'?10:0),.91);
    }
    line('BarLine',L,y,L,y+S+40,1.5);
    path('Bracket','M39 '+y+'c-21 28 10 71 -15 90.5c25 19 -6 62 15 90.5c-12 -35 10 -72 -10 -90.5c20 -19 -2 -55 10 -90.5Z');
  }
  function sig(value,x,y){
    const digits=String(value);
    Array.from(digits).forEach((d,i)=>glyph('TimeSig','timeSig'+d,x+14*(i-(digits.length-1)/2),y,digits.length>1?.76:.96));
  }
  function repeat(x,y,dir){
    line('BarLine',x,y,x,y+S+40,4);
    line('BarLine',x+dir*6,y,x+dir*6,y+S+40,1);
    for(const h of [0,S])for(const d of [15,25])line('BarLine',x+dir*10,y+h+d,x+dir*13,y+h+d,3);
  }
  function rest(e,x,y){
    const name=kind(e.type==='measure'?'whole':e.type);
    const dy=name==='Whole'?10:20;
    glyph('Rest',symbols['rest'+name]?'rest'+name:'restQuarter',x,y+dy+(e.multi?(e.voice%2?11:-11):0));
    for(let j=0;j<e.dots;j++)line('Dot',x+10+j*5,y+15,x+13+j*5,y+15,3);
  }
  function drawChord(e,x,top,room,ties,startX,endX){
    const ns=e.visible;
    if(!ns.length)return;
    const scale=e.grace?.68:1;
    const head=['whole','half','breve'].includes(e.type)?kind(e.type):'Black';
    const dir=e.dir;
    const ys=ns.map(n=>top+n.y*10);
    const lo=Math.max(...ys),hi=Math.min(...ys);
    if(e.arpeggio){
      const ax=x-(ns.some(n=>n.alter)?25:14);
      for(let y=hi-4;y<lo+3;y+=6)path('Arpeggio','M'+ax+' '+y+'q-5 1 0 3t0 3','#171919',1.6);
    }
    let shift=0,altY=-Infinity,altX=0;
    for(const [j,n] of ns.entries()){
      const y=ys[j];
      shift=j&&Math.abs(y-ys[j-1])<6&&!shift?-dir*11*scale:0;
      const xx=x+shift;
      for(let v=top-10;v>=y;v-=10)line('LedgerLine',xx-10,v,xx+10,v,1.2);
      for(let v=top+50;v<=y;v+=10)line('LedgerLine',xx-10,v,xx+10,v,1.2);
      if(n.alter){
        altX=Math.abs(altY-y)<24?altX+9:0;altY=y;
        glyph('Accidental',n.alter,xx-13-altX,y,.9*scale);
      }
      if(n.tied){
        const k=[e.hand,e.voice,n.pitch].join('/');
        const f=ties.get(k),a=f?.top===top?f.x+4:startX;
        const dy=y-dir*6;
        if(f&&xx-a>5){
          const bend=Math.min(13,(xx-a)*.22);
          path('TieSegment','M'+a+' '+dy+' Q'+(a+xx-4)/2+' '+(dy-dir*bend)+' '+(xx-4)+' '+dy+
            ' Q'+(a+xx-4)/2+' '+(dy-dir*(bend+3.5))+' '+a+' '+dy+'Z');
        }
      }
      if(n.ties)ties.set([e.hand,e.voice,n.pitch].join('/'),{x:xx,top});
      glyph('Note','notehead'+head,xx,y,scale);
      for(let j=0;j<e.dots;j++){
        const py=y-((y-top)%10===0?5:0);
        line('Dot',xx+10+j*5,py,xx+13+j*5,py,3);
      }
    }
    if(!['whole','breve','long'].includes(e.type)){
      e.sx=x-dir*5.4*scale;e.base=dir<0?lo:hi;
      e.tip=dir<0?Math.min(hi-34*scale,top+20):Math.max(lo+34*scale,top+20);
      if(!e.beamed){
        line('Stem',e.sx,e.base,e.sx,e.tip,1.25);
        if(flags(e.type))glyph('Hook','flag'+kind(e.type)+(dir<0?'Up':'Down'),e.sx+4.9*scale,e.tip,scale);
      }
    }
    const fingers=ns.map(n=>n.finger).reverse().filter(Boolean);
    if(fingers.length){
      const y=e.hand?Math.max(top+60,lo+18,dir>0&&e.tip?e.tip+16:0):
        Math.min(top-12,hi-12,dir<0&&e.tip?e.tip-10:Infinity,e.beamed&&dir<0?top-30:Infinity);
      label('Fingering',fingers.join(' '),x,y,14,'middle',600,room-1);
    }
    for(const [j,t] of e.lyrics.entries())label('Lyrics',t,x,top+89+15*j,14,'middle',400,room);
  }
  function beams(group){
    if(group.length<2)return;
    const a=group[0],z=group.at(-1),dir=a.dir;
    const tip=dir<0?Math.min(...group.map(e=>e.tip)):Math.max(...group.map(e=>e.tip));
    if(!Number.isFinite(tip))return;
    for(const [j,e] of group.entries()){
      line('Stem',e.sx,e.base,e.sx,tip,1.25);
      const n=group[j+1],prev=group[j-1];
      for(let k=0;k<flags(e.type);k++){
        const y=tip-dir*(2+k*7);
        if(n&&flags(n.type)>k)line('Beam',e.sx-.5,y,n.sx+.5,y,4.4);
        else if(!prev||flags(prev.type)<=k)line('Beam',e.sx,y,e.sx+(n?8:-8),y,4.4);
      }
    }
  }
  function stems(b){
    const groups=[];
    for(const hand of [0,1])for(let voice=0;voice<4;voice++){
      const events=b.events.filter(e=>e.hand===hand&&e.voice===voice);
      let group=[],last=-1;
      for(const e of events){
        const beat=e.group?100+e.group:Math.floor((e.q+.00001)/(b.unit===8&&b.beats%3===0?1.5:1));
        if(beat!==last||e.beam==='begin')group=[];
        if(!e.visible?.length||e.grace||!flags(e.type)||e.beam==='no'){
          group=[];
          if(e.visible?.length)groups.push([e]);
          continue;
        }
        if(!group.length)groups.push(group);
        group.push(e);last=beat;
        if(e.beam==='end')group=[];
      }
    }
    for(const g of groups){
      const ys=g.flatMap(e=>e.visible.map(n=>n.y));
      const first=g[0],dir=first.stem==='up'?-1:first.stem==='down'?1:
        first.multi?(first.voice%2?1:-1):(Math.min(...ys)+Math.max(...ys)>=4?-1:1);
      for(const e of g){e.dir=dir;e.beamed=g.length>=2;}
    }
    return groups;
  }


  function row(bars,page,y){
    const total=bars.reduce((sum,b)=>sum+b.size,0);
    const first=bars[0],intro=37+Math.abs(first.key)*10;
    const right=bars.length===1?Math.min(R,L+intro+Math.max(390,total*1.4)):R;
    header(first,y,right);
    let left=L;
    const ties=new Map();
    for(const b of bars){
      const margin=b===first?intro:0;
      const w=(right-L-intro)*b.size/total+margin,end=left+w;
      b.position={page,x:left/W,y:y/H,w:w/W,h:(S+40)/H};
      if(b===first)label('MeasureNumber',b.number||'弱起',left-3,y-14,13,'end',500);
      let x=left+margin;
      if(b.start){repeat(x+2,y,1);x+=15;}
      if(b.signature||b.i===0){
        for(const d of [0,S]){sig(b.beats,x+14,y+d+10);sig(b.unit,x+14,y+d+30);}
        x+=30;
      }
      if(b.repeat)repeat(end-2,y,-1);
      else{
        line('BarLine',end,y,end,y+S+40,b.final?4:1.1);
        if(b.final)line('BarLine',end-6,y,end-6,y+S+40);
      }
      if(b.volta){
        line('VoltaSegment',left+2,y-59,end-2,y-59,1.2);
        if(b.volta.first){
          line('VoltaSegment',left+2,y-59,left+2,y-47,1.2);
          label('VoltaSegment',b.volta.end.join(', ')+'.',left+7,y-45,14,'start',600);
        }
      }
      if(b.jump)label('Jump',b.jump.label,end-4,y+S+90,15,'end',600);
      for(const m of b.markers)label('Marker',m.label,left+8,y-42,15,'start',600);
      const groups=stems(b),tuplets=new Map();
      const base=b.columns.reduce((n,v)=>n+v.min,0),sum=b.columns.reduce((n,v)=>n+v.weight,0);
      const available=Math.max(10,end-x-(b.repeat?16:5)),ratio=Math.min(1,available/base);
      for(const c of b.columns){
        const room=c.min*ratio+Math.max(0,available-base)*c.weight/sum;
        const pos=x+Math.min(room*.72,(15+c.left)*ratio+Math.max(0,room-c.min)*.25);
        c.x=Math.max(left,Math.min(end-1,pos-5.9))/W;
        let grace=c.events.filter(e=>e.grace).length;
        for(const e of c.events){
          if(e.hidden)continue;
          const py=y+e.hand*S;
          if(e.rest)rest(e,e.type==='measure'?(x+end)/2:pos,py);
          else drawChord(e,pos-(e.grace?12*grace--:0),py,room,ties,left+4,end);
          if(e.group){
            const k=[e.hand,e.voice,e.group].join('/');
            const t=tuplets.get(k)||{first:pos,y:py,num:e.tuplet};
            t.last=pos;tuplets.set(k,t);
          }
        }
        for(const t of c.tags){
          const py=y+S*t.hand;
          if(t.kind==='Clef')clef(t.label,pos-26,py,true);
          else if(t.kind==='Solfege')label(t.kind,t.label,pos,py+(t.hand?-31:70),13,'middle',500,room+2);
          else if(t.kind==='Fermata')glyph(t.kind,'fermataAbove',pos,py-24);
          else if(t.kind==='Dynamic')label(t.kind,t.label,pos,py+81,14,'middle',700);
          else if(t.kind==='Harmony')label(t.kind,t.label,pos,py-51,15,'middle',600,Math.max(36,room));
          else if(t.kind==='Tempo')label(t.kind,t.label,left+28,y-65,16,'start',600);
          else label(t.kind,t.label,pos,py-40,13,'start',500,Math.max(50,end-pos));
        }
        x+=room;
      }
      for(const group of groups)beams(group);
      for(const t of tuplets.values())label('Tuplet',t.num,(t.first+t.last)/2,t.y-49,13,'middle',600);
      left=end;
    }
  }
  return (bars,page,title,author)=>{
    if(page===1){
      label('Text',title,W/2,49,26,'middle',700,670);
      label('Text',author,R,71,14,'end',400,220);
    }
    bars.forEach((r,i)=>row(r,page,150+i*320));
    label('Text',page,W/2,H-19,13);
    return new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1414" viewBox="0 0 1000 1414">',
      paths.join(''),'</svg>'],{type:'image/svg+xml'});
  };
}
export async function engrave(score,progress=()=>{}){
  score.bars.at(-1).final=true;
  const sheets=layout(score.bars),pages=[];
  let size=0;
  for(const [i,bars] of sheets.entries()){
    const blob=paper()(bars,i+1,score.title,score.author);
    size+=blob.size;
    if(size>32*1024*1024||blob.size>7500000)throw Error('譜面が大きすぎます。曲を分けてください。');
    pages.push(blob);
    progress(i+1,sheets.length);
    if(i%3===2)await new Promise(resolve=>setTimeout(resolve,0));
  }
  return pages;
}

