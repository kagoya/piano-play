import {visitAt} from './follow.js';

// Reconstruct the written vertical staff position, including enharmonic
// spelling. MIDI alone cannot distinguish C sharp from D flat on the page.
export function writtenNotes(score) {
  const result=[];
  const staffs=Array.from(score.children).filter(e=>e.tagName==='Staff');
  for(const [hand,staff] of staffs.entries()) {
    let clef=hand?'F':'G', octaveShift=0;
    const measures=Array.from(staff.children).filter(e=>e.tagName==='Measure');
    for(const [index,m] of measures.entries()) {
      const list=result[index]??=[];
      for(const voice of m.querySelectorAll('voice')) for(const item of voice.children) {
        if(item.tagName==='Harmony') list.hasHarmony=true;
        if(item.tagName==='Clef') clef=item.querySelector('concertClefType')?.textContent||clef;
        // MuseScore stores the written pitch. The ottava starts before
        // the first affected chord and can end on a different system.
        if(item.tagName==='Spanner' && item.getAttribute('type')==='Ottava'){
          const type=item.querySelector('Ottava > subtype')?.textContent;
          if(type) octaveShift=({'8va':12,'8vb':-12,'15ma':24,'15mb':-24})[type]??0;
          else if(item.querySelector('prev')) octaveShift=0;
        }
        if(item.tagName!=='Chord') continue;
        for(const note of item.querySelectorAll('Note')) {
          const pitch=Number(note.querySelector('pitch')?.textContent);
          const tpc=Number(note.querySelector('tpc')?.textContent);
          const letter=((tpc-14)*4%7+7)%7, accidental=Math.floor((tpc-13)/7);
          const step=Math.floor((pitch-accidental)/12)*7+letter;
          const digit=note.querySelector('Fingering > text')?.textContent.trim();
          const finger=/^[1-5](?:[-–][1-5])?$/.test(digit)?digit:'';
          list.push({pitch:pitch+octaveShift,hand,letter,accidental,finger,
            hidden:note.querySelector('visible')?.textContent==='0',y:((clef==='F'?33:45)-step)/2,
            tied:!!note.querySelector('Spanner[type="Tie"] > prev')});
        }
      }
    }
  }
  return result;
}

// A MIDI export can include automatic chord-symbol accompaniment. Never
// require that extra sound from the pianist. Correct an octave discrepancy
// only when a single written attack and a single MIDI attack are left over.
export function practiceNotes(notes,measures,written) {
  if(!written?.length||!measures.length) return notes;
  const groups=measures.map(()=>[]),changes=new Map();
  for(const note of notes)groups[visitAt(measures,note[0]+.0008)].push(note);
  for(const [i,group] of groups.entries()){
    const list=written[measures[i].measure-1];
    if(!list)continue;
    const expected=list.filter(n=>!n.tied),extra=[];
    // Prefer attacks of normal duration over a sustained harmony overlay.
    const span=measures[i].end-measures[i].t;
    const ordered=list.hasHarmony?[...group].sort((a,b)=>a[1]-b[1]):group;
    for(const note of ordered){
      const k=expected.findIndex(n=>n.hand===note[4]&&n.pitch===note[2]);
      if(k<0)extra.push(note);else expected.splice(k,1);
    }
    if(list.hasHarmony&&!expected.length&&extra.every(n=>n[1]>span))
      for(const note of extra)changes.set(note,null);
    if(extra.length===1&&expected.length===1){
      const [n]=extra,[w]=expected;
      if(n[4]===w.hand&&Math.abs(n[2]-w.pitch)===12){
        const copy=n.slice();copy[2]=w.pitch;changes.set(n,copy);
      }
    }
  }
  // Follow data is rounded to milliseconds. A held target just before a
  // rounded bar boundary must show the new measure, even for an indefinite wait.
  return notes.map(n=>changes.has(n)?changes.get(n):n).filter(Boolean).map(n=>{
    const m=measures[visitAt(measures,n[0]+.0008)];
    if(Math.abs(n[0]-m.t)>.0008)return n;
    const copy=n.slice();copy[0]=m.t;return copy;
  });
}

// Match individual heads, never a whole chord or a time column. Use original
// note references so repeated visits and the selected practice hand stay local.
export function indexNotes(layout,measures,notes,written) {
  const byNote=new Map(), attacks=measures.map(()=>[]), seen=new Map();
  for(const note of notes) attacks[visitAt(measures,note[0]+.0008)].push(note);
  for(const [i,m] of measures.entries()) {
    const block=layout.bars[i].block,s=block.system;
    if(!seen.has(m.measure)) {
      const heads=block.ink.filter(g=>g.kind==='Note' && g.cx>=m.x*s.width && g.cx<(m.x+m.w)*s.width)
        .sort((a,b)=>a.cx-b.cx);
      const matched=[];
      for(const n of written[m.measure-1]||[]) {
        const y=n.y+(n.hand?s.height-4:0);
        const k=heads.findIndex(g=>Math.abs((g.top+g.bottom)/2-y)<.15);
        if(k<0) continue;
        const [glyph]=heads.splice(k,1);
        glyph.lower=!!n.hand;
        matched.push({...n,glyph});
      }
      seen.set(m.measure,matched);
    }
    const available=[...seen.get(m.measure)];
    for(const note of attacks[i]) {
      const [t,,pitch,,hand]=note;
      const point=m.points.reduce((a,b)=>Math.abs(a[0]-t)<Math.abs(b[0]-t)?a:b);
      const x=point[1]*s.width+.65;
      let best=-1,distance=Infinity;
      for(const [k,n] of available.entries()) {
        if(n.pitch!==pitch || n.hand!==hand) continue;
        const d=Math.abs(n.glyph.cx-x)+(n.tied?1:0);
        if(d<distance){best=k;distance=d;}
      }
      if(best<0) continue;
      const [{glyph}]=available.splice(best,1);
      byNote.set(note,{page:m.page,block,glyph,head:block.ink.indexOf(glyph)});
    }
    // A tie has one sounding event but more than one written head.
    // Link each continuation to the event spanning this playback visit.
    for(const {tied,glyph,pitch,hand} of available){
      if(!tied)continue;
      const distance=point=>Math.abs(glyph.cx-(point[1]*s.width+.65));
      const [at]=m.points.reduce((a,b)=>distance(a)<distance(b)?a:b);
      const owner=notes.find(n=>n[2]===pitch&&n[4]===hand&&n[0]<at-.002&&at<n[0]+n[1]);
      const item=byNote.get(owner);
      if(item)(item.ties??=[]).push({at,page:m.page,block,glyph,head:block.ink.indexOf(glyph)});
    }
  }
  return byNote;
}

export class NoteFeedback {
  constructor(line,split,roll) {this.line=line;this.split=split;this.roll=roll;this.painted=[];}
  load(notes,written) {
    this.clear();
    this.notes=notes;
    this.written=written;
    this.index=null;
  }
  prepare() {
    if(!this.index && this.line.available && this.written?.length)
      this.index=indexNotes(this.line.prepare(),this.line.measures,this.notes,this.written);
  }
  clear() {
    for(const el of this.painted) {
      if(el.classList.contains('note-overlay')||el.classList.contains('split-hit')) el.remove();
      else el.classList.remove('mic-note-hit','mic-note-held');
    }
    this.painted=[];
    this.last=null;this.lastHeld=null;
  }
  show(feedback,held,position=0) {
    const line=this.line;
    const row=this.roll?.activeSvg||this.split?.activeSvg;
    if(this.last===feedback && this.lastHeld===held && this.horizontal===line.active && this.row===row && position<this.nextTie) return;
    this.clear();
    this.row=row;
    this.nextTie=Infinity;
    this.horizontal=line.active;
    this.last=feedback;this.lastHeld=held;
    if((!feedback&&!held?.length)||!this.index) return;
    const overlays=new Map();
    const recent=feedback?.notes||[];
    for(const note of new Set([...recent,...(held||[])])) {
      const state=recent.includes(note)?'mic-note-hit':'mic-note-held';
      let item=this.index.get(note);
      if(!item) continue;
      for(const tied of item.ties||[]){
        if(tied.at>position)this.nextTie=Math.min(this.nextTie,tied.at);
        else if(!item.at||tied.at>item.at)item=tied;
      }
      const {page,glyph,block,head}=item;
      if(line.active) {
        const el=line.visible.get(block)?.querySelector(`[data-head="${head}"]`);
        if(el){el.classList.add(state);this.painted.push(el);}
      } else if(row) {
        const staff=this.split.rows[Number(row.dataset.row)];
        if(staff.page!==page||Math.abs(staff.y-block.system.y)>.002)continue;
        if(this.roll?.activeSvg){
          const head=this.roll.head(glyph.el);
          if(head){head.classList.add(state);this.painted.push(head);}
          continue;
        }
        const el=glyph.el.cloneNode(true);
        el.classList.add(state,'split-hit');
        row.append(el);
        this.painted.push(el);
      } else {
        let overlay=overlays.get(page);
        if(!overlay) {
          const source=line.pages[page-1];
          overlay=document.createElementNS('http://www.w3.org/2000/svg','svg');
          overlay.setAttribute('viewBox',source.root.getAttribute('viewBox'));
          overlay.setAttribute('class','note-overlay');
          overlay.setAttribute('aria-hidden','true');
          source.image.parentElement.append(overlay);
          overlays.set(page,overlay);
          this.painted.push(overlay);
        }
        const el=glyph.el.cloneNode(true);
        el.classList.add(state);
        overlay.append(el);
      }
    }
  }
}
