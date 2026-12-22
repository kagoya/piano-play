import {noteName} from './mic-wait.js';

const letters=[0,0,1,1,2,3,3,4,4,5,5,6];
const step=p=>Math.floor(p/12)*7+letters[p%12];
const sharp=p=>letters[p%12]===letters[(p-1)%12];

// C4 is the first ledger line below treble. Space is limited at the
// extremes, so use octave signs there and keep the exact sounding name.
export function staffPosition(p){
  const treble=p>=60;
  let written=p;
  while(written>82)written-=12;
  while(written<40)written+=12;
  return {treble,y:32+4*(step(treble?71:50)-step(written)),sharp:sharp(p),octaves:(p-written)/12};
}

function svg(tag,attrs){
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v]of Object.entries(attrs))el.setAttribute(k,v);
  return el;
}

// Draw the two clefs locally so the display is independent of music fonts.
function staff(treble){
  const el=svg('svg',{viewBox:'0 0 116 64',class:treble?'mic-treble':'mic-bass','aria-hidden':true});
  el.append(svg('path',{d:'M1 16H115M1 24H115M1 32H115M1 40H115M1 48H115M1 16V48M115 16V48',stroke:'#95b4ad','stroke-width':1.15,fill:'none'}));
  const clef=svg('g',{fill:'#f0fbf7'});
  if(treble){
    clef.append(svg('path',{d:'M16 44C8 38 13 30 20 30C32 30 32 48 18 48C3 48 2 34 11 26C19 19 26 15 20 4C9 10 18 30 21 46C25 62 13 63 12 54',fill:'none',stroke:'#f0fbf7','stroke-width':2.1,'stroke-linecap':'round'}));
    clef.append(svg('path',{d:'M18 3Q26 15 14 24Q1 34 11 44Q6 36 16 27Q30 15 19 3M16 44Q9 35 20 34Q26 34 26 42Q31 30 19 30Q6 32 16 44'}));
    clef.append(svg('circle',{cx:13,cy:54,r:3.2}));
  }else{
    clef.append(svg('path',{d:'M5 44Q21 35 18 23C16 12 6 18 7 25H5C4 12 22 12 23 24Q24 37 5 45Z'}));
    for(const [cx,cy,r]of [[9,25,3.6],[27,20,1.9],[27,28,1.9]])clef.append(svg('circle',{cx,cy,r}));
  }
  const notes=svg('g',{class:'mic-pitches'});
  el.append(clef,notes);
  return {el,notes};
}

function drawNote(p,x){
  const {y,sharp,octaves}=staffPosition(p);
  const g=svg('g',{'data-pitch':p,transform:'translate('+x+' '+y+')',fill:'currentColor'});
  if(y<=8||y>=56)g.append(svg('path',{d:'M-10 0H10',stroke:'white','stroke-width':1.5}));
  if(sharp)g.append(svg('path',{d:'M-13 -7L-14 8M-9 -8L-10 7M-16 -1L-7 -4M-16 4L-7 1',fill:'none',stroke:'#effdff','stroke-width':1.7}));
  g.append(svg('circle',{r:10,opacity:.16}));
  g.append(svg('path',{d:y>=32?'M5 0V-19':'M-5 0V19',stroke:'currentColor','stroke-width':1.9}));
  g.append(svg('ellipse',{rx:6.3,ry:4.5,transform:'rotate(-22)',stroke:'#123638','stroke-width':1,'paint-order':'stroke'}));
  if(octaves){
    const shift=svg('text',{y:(y<32?62:10)-y,'text-anchor':'middle','font-size':11,fill:'white'});
    shift.textContent=(Math.abs(octaves)===1?'8':'15')+(octaves>0?'↑':'↓');g.append(shift);
  }
  return g;
}

export class MicStaff{
  constructor(){
    this.root=document.createElement('div');
    this.root.id='liveStaff';
    this.root.setAttribute('role','img');
    this.treble=staff(true);this.bass=staff(false);
    this.root.append(this.treble.el,this.bass.el);
    this.names=document.createElement('div');this.names.id='liveNames';this.names.setAttribute('aria-hidden','true');
    document.getElementById('micBadge').append(this.names);
  }
  show(parent,pitches){
    if(!parent){
      if(this.root.parentElement){this.root.remove();this.names.hidden=true;}
      return;
    }
    if(parent!==this.root.parentElement){
      parent.append(this.root);this.names.hidden=parent.id!=='micBadge';
    }
    if(this.last===pitches)return;
    this.last=pitches;
    const names=[];
    for(const part of [this.treble,this.bass]){
      const keys=pitches.filter(p=>(p>=60)===(part===this.treble));
      const space=Math.min(24,68/Math.max(1,keys.length-1));
      part.notes.replaceChildren(...keys.map((p,i)=>drawNote(p,72+space*(i-(keys.length-1)/2))));
      names.push(keys.map(noteName).join('・'));
    }
    this.names.textContent=names.filter(Boolean).join('\n');
    this.root.setAttribute('aria-label',pitches.length?'聞こえた音　'+pitches.map(noteName).join('、'):'聞こえた音を表示する五線譜');
  }
}
