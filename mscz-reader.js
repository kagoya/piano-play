// Local MuseScore piano importer. Only read the master score XML. Source nodes
// never enter the HTML or SVG document; the engraver receives typed values.
import { scoreXML, recoverScoreXML } from './count-in.js?release=53';

const children = (e,tag) => Array.from(e?.children||[]).filter(n=>n.localName===tag);
const child = (e,tag) => children(e,tag)[0];
const text = (e,key) => (key ? child(e,key) : e)?.textContent.trim() || '';
const num = (e,key,fallback=0) => {
  const value = text(e,key);
  return value && Number.isFinite(+value) ? +value : fallback;
};
const clamp = (n,lo,hi) => Math.max(lo,Math.min(n,hi));
const round = n=>Math.round(n*1e6)/1e6;
const fraction = v => {
  const m = /^(-?\d+)\/(\d+)$/.exec(v);
  return m && +m[2] ? 4*Number(m[1])/Number(m[2]) : 0;
};
const lengths = {long:16,breve:8,whole:4,half:2,quarter:1,eighth:.5,
  '16th':.25,'32nd':.125,'64th':.0625,'128th':.03125,'256th':.015625};
const shifts = {'8va':12,'8vb':-12,'15ma':24,'15mb':-24,'22ma':36,'22mb':-36};
const levels = {ppp:32,pp:43,p:53,mp:64,mf:78,f:92,ff:105,fff:116,sfz:108};
const kana = /^[ドレミファソラシ♮♯♭#b・ー\s]+$/;
const byTime = (a,b)=>a.q-b.q || a.hand-b.hand || a.voice-b.voice;
function spelling(tpc) {
  return {letter:((tpc-14)*4%7+7)%7,accidental:Math.floor((tpc-13)/7)};
}
function chordName(e){
  const h=child(e,'harmonyInfo')||e;
  const name=k=>{
    const t=num(h,k,-999);
    if(t<-1||t>33)return '';
    const {letter,accidental}=spelling(t);
    return 'CDEFGAB'[letter]+(accidental<0?'♭':'♯').repeat(Math.abs(accidental));
  };
  const bass=name('base');
  return (name('root')+text(h,'name')+(bass?'/'+bass:'')).slice(0,20);
}
function noteInfo(note,hand,clef,octave,voice){
  const midi=num(note,'pitch',-1);
  const tpc=num(note,'tpc',num(note,'tpc1',[14,21,16,11,18,13,20,15,22,17,10,19][midi%12]));
  const {letter,accidental}=spelling(tpc);
  const step=Math.floor((midi-accidental)/12)*7+letter;
  const base={G:45,F:33,C1:43,C2:41,C3:39,C4:37,C5:35}[clef];
  if(!Number.isInteger(midi)||midi<0||midi>127||!Number.isInteger(tpc)||Math.abs(accidental)>2||
      midi+octave<0||midi+octave>127||base==null) throw Error('この音域・音部記号には対応していません。');
  const ties=children(note,'Spanner').filter(s=>s.getAttribute('type')==='Tie');
  const digit=text(child(note,'Fingering'),'text').slice(0,8);
  return {pitch:midi+octave,hand,voice,letter,accidental,step,y:(base-step)/2,
    tied:!!child(note,'endSpanner')||ties.some(s=>child(s,'prev')),
    ties:!!child(note,'Tie')||ties.some(s=>child(s,'next')||child(s,'Tie')),
    finger:digit,hidden:text(note,'visible')==='0',mute:text(note,'play')==='0',
    explicit:!!child(note,'Accidental'),velocity:num(note,'velocity'),
    fixedVelocity:text(note,'veloType')==='user'};
}
function blankBar(i){
  return {i,events:[],tags:[],tempo:[],holds:[],markers:[],clefs:['G','F'],key:0,
    beats:4,unit:4,repeat:0,start:false,volta:null};
}
function readStaff(staff,hand,bars,part,limits){
  let clef=text(part,'defaultClef')||text(part,'defaultConcertClef')||(hand?'F':'G');
  let octave=0,volume=hand?62:78;
  const measures=children(staff,'Measure');
  if(measures.length!==bars.length)throw Error('左右の小節数が一致しません。MuseScoreで保存し直してください。');
  for(const [i,m] of measures.entries()){
    const b=bars[i],prev=bars[i-1];
    if(!hand){
      b.beats=prev?.beats||4;b.unit=prev?.unit||4;b.key=prev?.key||0;
      b.start=!!child(m,'startRepeat');b.repeat=child(m,'endRepeat')?clamp(num(m,'endRepeat',2),2,16):0;
      const breakType=text(child(m,'LayoutBreak'),'subtype');
      b.lineBreak=['line','page','section','0','1','2'].includes(breakType);
      b.pageBreak=['page','0'].includes(breakType);
      const jump=child(m,'Jump');
      if(jump)b.jump={to:text(jump,'jumpTo'),until:text(jump,'playUntil'),then:text(jump,'continueAt'),
        repeats:text(jump,'playRepeats')==='1',label:text(jump,'text').slice(0,18)};
      for(const mk of children(m,'Marker'))b.markers.push({key:text(mk,'label'),label:text(mk,'text').replace(/repeatSegno/g,'𝄋').replace(/repeatCoda/g,'𝄌').slice(0,15)});
    }
    const voices=children(m,'voice');
    if(!voices.length)voices.push(m);
    if(voices.length>4)throw Error('1段4声までのピアノ譜に対応しています。');
    const header=voices[0];
    const sig=child(header,'TimeSig'),key=child(header,'KeySig');
    if(sig){
      b.beats=num(sig,'sigN');b.unit=num(sig,'sigD');b.signature=true;
      if(!b.beats||!b.unit){
        const alt=bars[i].backupMeter;
        if(!alt)throw Error('第'+(i+1)+'小節の拍子を復元できません。');
        [b.beats,b.unit]=alt;limits.fix.add('もう一方の段から拍子を補完');
      }
      if(!Number.isInteger(b.beats)||b.beats<1||b.beats>32||![1,2,4,8,16,32,64].includes(b.unit))throw Error('この拍子は読み込めません。');
    }
    if(key){
      b.key=num(key,'concertKey',num(key,'accidental',num(key,'key')));
      if(!Number.isInteger(b.key)||Math.abs(b.key)>7)throw Error('この調号は読み込めません。');
    }
    b.length=fraction(m.getAttribute('len'))||4*b.beats/b.unit;
    if(b.length<=0||b.length>128)throw Error('小節の長さを確認してください。');
    b.clefs[hand]=clef;
    for(const [voice,v] of voices.entries()){
      let q=0,tuples=[],tupletId=0;
      const mark=(kind,label)=>{ if(label)b.tags.push({kind,label:label.slice(0,48),hand,q:round(q)}); };
      for(const item of v.children){
        const kind=item.localName,sub=text(item,'subtype');
        const label=text(item,'text');
        if(kind==='Clef'){
          clef=text(item,'concertClefType')||text(item,'transposingClefType')||sub||clef;
          if(!q)b.clefs[hand]=clef;
          else if(q<b.length)mark('Clef',clef);
        }else if(kind==='Tempo'){
          const bpm=num(item,'tempo')*60;
          if(!Number.isFinite(bpm)||bpm<10||bpm>600){
            const match=label.match(/[=＝]\s*(\d{2,3})/);
            const value=Number(match?.[1]);
            if(value>=10&&value<=400){
              b.tempo.push({q:round(q),bpm:value});mark('Tempo','♩ = '+value);
              limits.fix.add('テンポを表示文字から復元');
            }else limits.fix.add('不正なテンポを直前のテンポまたは120に補正');
          }else{
            b.tempo.push({q:round(q),bpm});
            mark('Tempo','♩ = '+Math.round(bpm));
          }
        }else if(kind==='location'){
          q+=fraction(text(item,'fractions'));
        }else if(kind==='Tuplet'){
          const actual=num(item,'actualNotes',3),normal=num(item,'normalNotes',2);
          if(!Number.isInteger(actual)||actual<1||actual>64||normal<1||normal>64)throw Error('連符の比率を確認してください。');
          tuples.push({scale:normal/actual,actual,id:++tupletId});
        }else if(kind==='endTuplet'){
          tuples.pop();
        }else if(kind==='Dynamic'){
          volume=num(item,'velocity')>0?num(item,'velocity'):(Object.hasOwn(levels,sub)?levels[sub]:volume);
          if(Object.hasOwn(levels,sub))mark('Dynamic',sub);
        }else if(kind==='Harmony'){
          mark('Harmony',chordName(item));
        }else if(kind==='StaffText'||kind==='SystemText'||kind==='RehearsalMark'){
          const swing=child(item,'swing');
          if(swing){
            const unit=swing.getAttribute('unit');
            b.swing={group:unit==='eighth'?1:unit==='16th'?.5:0,ratio:clamp(Number(swing.getAttribute('ratio'))||60,50,85)/100};
          }
          mark(kana.test(label)?'Solfege':kind==='RehearsalMark'?'SystemText':'StaffText',label);
        }else if(kind==='Fermata'){
          b.holds.push({q:round(q),factor:clamp(num(item,'timeStretch',1.5)||1.5,1,5)});
          mark('Fermata','fermataAbove');
        }else if(kind==='Spanner'){
          const type=item.getAttribute('type');
          if(type==='Ottava'){
            const t=text(child(item,type),'subtype');
            octave=Object.hasOwn(shifts,t)?shifts[t]:0;
            if(octave)mark('OttavaSegment',t);
          }
          if(type==='Volta'&&child(item,'Volta')){
            const end=text(child(item,'Volta'),'endings').split(/[,;\s]+/).map(Number).filter(n=>n>0);
            const count=clamp(num(child(child(item,'next'),'location'),'measures',1),1,bars.length-i);
            if(end.length)for(let j=0;j<count;j++)bars[i+j].volta={end,first:!j,last:j===count-1};
          }
        }else if(kind==='RepeatMeasure'||kind==='MeasureRepeat'){
          throw Error('小節リピート記号（％）は、音符に展開したピアノ譜をお使いください。');
        }else if(kind==='Chord'||kind==='Rest'){
          let type=text(item,'durationType'),dots=clamp(num(item,'dots'),0,4);
          if(type!=='measure'&&!Object.hasOwn(lengths,type)){
            const span=fraction(text(item,'duration'))||num(item,'ticks')/limits.division;
            for(const [key,len] of Object.entries(lengths))for(let d=0;d<=3;d++){
              if(Math.abs(span-len*(2-2**(-d)))<1e-6){type=key;dots=d;limits.fix.add('音価を記録済みの長さから復元');}
            }
          }
          const rest=kind==='Rest',grace=!rest&&Array.from(item.children).some(n=>/^(acciaccatura|appoggiatura|grace)/i.test(n.localName));
          let length=type==='measure'?b.length:(Object.hasOwn(lengths,type)?lengths[type]:fraction(text(item,'duration')));
          length*= (2-2**(-dots))*tuples.reduce((n,t)=>n*t.scale,1);
          if(!Number.isFinite(length)||length<=0||q<-.001||q>=b.length+.002)throw Error('第'+(i+1)+'小節の音符の長さを読み取れません。');
          const notes=children(item,'Note').map(n=>{
            if(!child(n,'tpc')&&!child(n,'tpc1'))limits.fix.add('音名を音高から補完');
            return noteInfo(n,hand,clef,octave,voice);
          }).sort((a,b)=>a.pitch-b.pitch);
          limits.notes+=notes.length;
          if(notes.length>32||limits.notes>25000||++limits.events>25000)throw Error('音符が多すぎます。楽譜を分けてお試しください。');
          const roll=child(item,'Arpeggio');
          const arpeggio=roll&&text(roll,'play')!=='0'?(/^(2|down|straightDown)$/.test(text(roll,'subtype'))?-1:1):0;
          const art=children(item,'Articulation').map(a=>text(a,'subtype')).join(' ');
          const lyrics=children(item,'Lyrics').map(t=>text(t,'text').slice(0,32)).filter(Boolean).slice(0,3);
          const val=tuples.at(-1);
          b.events.push({hand,voice,multi:voices.length>1,volume,notes,dots,length,grace,rest,art,arpeggio,lyrics,
            hidden:text(item,'visible')==='0',mute:text(item,'play')==='0',stem:text(item,'StemDirection'),
            q:round(Math.max(0,q)),type,beam:text(item,'BeamMode'),tuplet:val?.actual,group:val?.id});
          if(!grace)q+=length;
        }
      }
    }
  }
}


function visits(bars){
  // Open first endings can be much shorter on paper than the passage
  // they govern. Skip through the closing repeat to the next ending.
  const closings=new Map();
  let left=0;
  for(const b of bars){
    if(b.start)left=b.i;
    if(!b.repeat)continue;
    for(let j=left;j<=b.i;j++)closings.set(j,b);
    left=b.i+1;
  }
  const marks=new Map([['start',0],['end',bars.length]]);
  for(const b of bars)for(const m of b.markers)if(m.key)marks.set(m.key,b.i);
  const order=[],used=new Set();
  let i=0,from=0,pass=1,jump=null,repeat=true,guard=0;
  while(i<bars.length){
    if(++guard>6000)throw Error('繰り返しの順序を確認できませんでした。');
    const b=bars[i];
    if(b.start){if(i!==from)pass=1;from=i;}
    const closing=closings.get(i);
    const visit=repeat?pass:(closing?.repeat||2);
    if(b.volta&&!b.volta.end.includes(visit)){
      if(closing&&b.volta.last&&b.volta.end.every(n=>n<visit)&&bars[closing.i+1]?.volta?.end.includes(visit)&&
          !bars.slice(i+1,closing.i+1).some(x=>x.volta))i=closing.i+1;
      else i++;
      continue;
    }
    order.push(b);
    if(jump&&marks.get(jump.until)===i&&(!repeat||!closing||pass>=closing.repeat)){
      if(!jump.then||!marks.has(jump.then))break;
      i=marks.get(jump.then);jump=null;repeat=true;from=i;pass=1;continue;
    }
    if(repeat&&b.repeat&&pass<b.repeat){pass++;i=from;continue;}
    if(b.repeat){from=i+1;pass=1;}
    if(b.jump&&!used.has(i)){
      if(!marks.has(b.jump.to))throw Error('D.C. / D.S. の移動先が見つかりません。');
      used.add(i);jump=b.jump;repeat=jump.repeats;pass=1;from=i=marks.get(jump.to);continue;
    }
    i++;
  }
  return order;
}

// Measure times and cursor anchors use the same quarter-note clock. A repeated
// bar gets another visit, pointing back to exactly the same engraving.
export function performanceData(bars,fix=new Set()){
  const notes=[],ties=new Map(),measures=[],written=[];
  let clock=0,bpm=120;
  for(const b of bars){
    b.swing??=bars[b.i-1]?.swing;
    b.startTempo=b.tempo.find(t=>!t.q)?.bpm||bpm;
    bpm=b.tempo.at(-1)?.bpm||b.startTempo;
    written.push(b.events.flatMap(e=>e.notes));
  }
  let order;
  try{order=visits(bars);}
  catch(e){
    if(!/D.C.|繰り返し/.test(e.message))throw e;
    fix.add('移動先が不明なため記譜順で再生');order=bars;
  }
  let previousBar=-1;
  for(const b of order){
    const marks=new Set([0,b.length,...b.tempo.map(t=>t.q)]);
    for(const e of b.events){marks.add(e.q);marks.add(round(e.q+e.length));}
    const points=[...marks].filter(n=>n>=0&&n<=b.length).sort((a,b)=>a-b);
    const times=[clock];bpm=b.startTempo;
    const warp=q=>{
      if(!b.swing?.group)return q;
      const {group,ratio}=b.swing,beat=Math.floor(q/group)*group;
      if(beat+group>b.length+.00001)return q;
      const u=(q-beat)/group;
      return beat+group*(u<.5?u*2*ratio:ratio+(u-.5)*2*(1-ratio));
    };
    for(let j=1;j<points.length;j++){
      const q=points[j-1];
      bpm=b.tempo.find(t=>t.q===q)?.bpm||bpm;
      const hold=b.holds.find(t=>t.q===q);
      times.push(times.at(-1)+(warp(points[j])-warp(q))*60/bpm*(hold?.factor||1));
    }
    const end=times.at(-1);
    const at=q=>times[points.indexOf(round(q))]??end;
    const p=b.position,anchors=b.columns.filter(v=>v.q<b.length).map(v=>[at(v.q),v.x]);
    if(!anchors.length)anchors.push([clock,p.x+p.w*.4]);
    measures.push({...p,t:clock,end,measure:b.i+1,printedMeasure:b.number,points:anchors});
    const graceGroups=new Map();
    for(const e of b.events){
      if(e.rest||e.mute||e.q>=b.length)continue;
      const k=e.hand+'-'+e.voice+'-'+e.q;
      if(e.grace){const g=graceGroups.get(k)||[];g.push(e);graceGroups.set(k,g);continue;}
      const start=at(e.q),stop=at(e.q+e.length);
      const grace=graceGroups.get(k)||[],span=Math.min(.065,(stop-start)*.35/Math.max(1,grace.length));
      for(const [j,g] of grace.entries())for(const n of g.notes)notes.push([start+span*j,span*.93,n.pitch,65,g.hand]);
      const onset=start+span*grace.length;
      const step=e.arpeggio?Math.min(.065,(stop-onset)*.5/e.notes.length):0;
      for(const [j,n] of e.notes.entries()){
        const t=onset+step*(e.arpeggio<0?e.notes.length-j-1:j);
        if(n.mute)continue;
        const key=[n.hand,n.voice,n.pitch].join('/');
        const prev=ties.get(key);
        const gate=/stacc/i.test(e.art) ? .49 : /tenuto/i.test(e.art) ? 1 : .95;
        const off=n.ties?stop:t+(stop-t)*gate;
        let attack;
        // A new syllable at an alternate ending calls for another attack.
        // A dash, by contrast, carries the previous syllable across the cut.
        const newSyllable=e.lyrics.some(t=>/[^ー–—_・\s-]/u.test(t));
        const jumped=e.q===0&&previousBar!==b.i-1&&(!newSyllable||n.tied);
        if(prev&&Math.abs(prev.stop-t)<.002&&((n.tied&&prev.forward)||(jumped&&(prev.forward||n.tied)))){
          attack=prev.attack;attack[1]=off-attack[0];
        }else{
          const velocity=n.fixedVelocity?n.velocity:e.volume*(1+n.velocity/100);
          attack=[t,off-t,n.pitch,clamp(Math.round(velocity+(/accent|marcato/i.test(e.art)?12:0)),1,127),n.hand];
          notes.push(attack);
        }
        ties.set(key,{attack,stop,forward:n.ties});
      }
    }
    previousBar=b.i;clock=end;
    if(notes.length>100000||clock>3600)throw Error('演奏時間が長すぎます。楽譜を分けてお試しください。');
  }
  if(!notes.length||!clock)throw Error('再生できる音符がありません。休符以外の音符がある楽譜を選んでください。');
  notes.sort((a,b)=>a[0]-b[0]||a[4]-b[4]||a[2]-b[2]);
  // A hidden playback voice can retrigger a tied note on the second pass.
  // Coalesce identical keys only within the same hand at the same instant.
  let out=0;
  for(const n of notes){
    const prev=notes[out-1];
    if(prev&&prev[0]===n[0]&&prev[2]===n[2]&&prev[4]===n[4]){
      prev[1]=Math.max(prev[1],n[1]);prev[3]=Math.max(prev[3],n[3]);
    }else notes[out++]=n;
  }
  notes.length=out;
  return {duration:clock,tempo:bars[0].startTempo,notes,written,tracking:{version:1,measures}};
}

export function readScore(bytes,filename){
  const fix=new Set();
  let xml;
  try{xml=scoreXML(bytes);}catch(e){
    xml=recoverScoreXML(bytes);
    fix.add('破損したZIP索引を使わず、検査済みの譜面を復元');
  }
  const doc=new DOMParser().parseFromString(xml,'application/xml'),main=doc.documentElement;
  const score=child(main,'Score');
  if(doc.querySelector('parsererror')||main.localName!=='museScore'||!score)throw Error('MuseScoreの楽譜データが見つかりません。');
  if(!/^[34]\./.test(main.getAttribute('version')))throw Error('MuseScore 3 または 4 で保存したMSCZをお使いください。');
  const parts=children(score,'Part');
  let staves=children(score,'Staff'),declared=parts.flatMap(p=>children(p,'Staff'));
  if(staves.length>2){
    const piano=parts.filter(p=>/piano|ピアノ|klavier/i.test(text(p,'trackName')+' '+text(child(p,'Instrument'),'instrumentId')));
    if(piano.length===1){
      declared=children(piano[0],'Staff');
      staves=staves.filter(s=>declared.some(p=>p.id===s.id));
      fix.add('合奏譜からピアノパートだけを抽出');
    }
  }
  if(!staves.length||staves.length>2||declared.some(p=>['percussion','tablature'].includes(child(p,'StaffType')?.getAttribute('group'))))
    throw Error('1段または上下2段のピアノ譜に対応しています。ピアノパートを単独で書き出してください。');
  const count=children(staves[0],'Measure').length;
  if(!count||count>800)throw Error('1〜800小節のピアノ譜を選んでください。');
  const meta=key=>text(children(score,'metaTag').find(e=>e.getAttribute('name')===key));
  const heading=style=>text(children(child(staves[0],'VBox'),'Text').find(e=>text(e,'style').toLowerCase()===style),'text');
  const title=(meta('workTitle')||heading('title')||filename.replace(/\.mscz$/i,'')||'無題').slice(0,150);
  const author=(meta('composer')||heading('composer')).slice(0,90);
  const bars=Array.from({length:count},(_,i)=>blankBar(i));
  const limits={events:0,notes:0,fix,division:num(score,'Division',480)||480};
  for(const staff of staves)for(const [i,m] of children(staff,'Measure').entries()){
    const sig=m.querySelector('TimeSig'),top=num(sig,'sigN'),bottom=num(sig,'sigD');
    if(top&&bottom&&bars[i])bars[i].backupMeter=[top,bottom];
  }
  staves.forEach((s,hand)=>readStaff(s,hand,bars,declared[hand],limits));
  const pickup=bars[0].length<bars[0].beats*4/bars[0].unit-.0001;
  for(const b of bars){
    b.number=b.i+(pickup?0:1);
    b.events.sort(byTime);b.tempo.sort((a,b)=>a.q-b.q);
    if(b.events.length>350||b.tags.length>350)throw Error('1小節に含まれる記号が多すぎます。');
  }
  const labels=bars.flatMap(b=>b.events.flatMap(e=>e.lyrics));
  const useKana=labels.length>0&&labels.every(t=>kana.test(t));
  for(const b of bars)for(const e of b.events)if(useKana&&e.lyrics.length){
    b.tags.push({kind:'Solfege',label:e.lyrics.join('・'),q:e.q,hand:e.hand});
    e.lyrics=[];
  }
  const events=bars.flatMap(b=>b.events);
  if(limits.notes&&!events.some(e=>!e.mute&&e.notes.some(n=>!n.mute))){
    for(const e of events){e.mute=false;for(const n of e.notes)n.mute=false;}
    fix.add('全音符の消音を解除');
  }
  if(limits.notes&&!events.some(e=>!e.hidden&&e.notes.some(n=>!n.hidden))){
    for(const e of events){e.hidden=false;for(const n of e.notes)n.hidden=false;}
    fix.add('全音符の非表示を解除');
  }
  if(limits.notes&&!events.some(e=>!e.mute&&e.notes.some(n=>!n.mute&&(!n.fixedVelocity||n.velocity>0)))){
    for(const e of events)for(const n of e.notes)n.fixedVelocity=false;
    fix.add('無音の音量指定を補正');
  }
  return {bars,title,author,fix,introduction:meta('曲紹介').slice(0,4000)};
}

