import { inflateRaw } from './pako-inflate.js';
import { upperDirection } from './follow.js';
const NS='http://www.w3.org/2000/svg';
const tags=new Set(['svg','title','desc','path','polyline','polygon','line','rect','circle','ellipse','g','defs','clipPath']);
const attrs=new Set(['xmlns','version','baseProfile','viewBox','width','height','class','d','fill','fill-rule','points','stroke','stroke-linecap','stroke-linejoin','stroke-miterlimit','stroke-width','transform','x','y','x1','x2','y1','y2','cx','cy','r','rx','ry','id','clip-path','clip-rule','opacity']);
const textAttrs=new Set(['text-anchor','font-size','font-family','font-weight']);
export function parseLayer(raw,local=false) {
  if(raw.byteLength>8000000)throw new Error('譜面の表示データが大きすぎます。');
  const text=new TextDecoder().decode(raw);
  if(/<!DOCTYPE|<!ENTITY|<\?/i.test(text.replace(/^\s*<\?xml[^?]*\?>/,'')))throw new Error('譜面の表示データが正しくありません。');
  const doc=new DOMParser().parseFromString(text,'image/svg+xml'),root=doc.documentElement;
  if(root.localName!=='svg'||root.namespaceURI!==NS||doc.querySelector('parsererror'))throw new Error('譜面を読み取れません。');
  for(const el of [root,...root.querySelectorAll('*')]){
    if(el.namespaceURI!==NS||(!tags.has(el.localName)&&!(local&&el.localName==='text')))throw new Error('未対応の譜面データです。');
    for(const a of el.attributes){
      if((!attrs.has(a.name)&&!(local&&el.localName==='text'&&textAttrs.has(a.name)))||/javascript:|data:|https?:|url\(/i.test(a.value)&&!(a.name==='xmlns'&&a.value===NS)&&!(a.name==='clip-path'&&/^url\(#[\w-]+\)$/.test(a.value)))throw new Error('未対応の譜面属性です。');
    }
  }
  return root;
}
export const annotationColors={'#000000':'黒','#b3261e':'赤','#1456b8':'青','#176b3a':'緑','#783bb0':'紫','#a04b00':'オレンジ'};
function validColor(value){return Object.hasOwn(annotationColors,value)?value:'#000000';}
export function annotationSVG(root,fingers,solfege,fingerColor='#000000',solfegeColor='#000000'){
  const copy=root.cloneNode(true);
  if(!fingers)copy.querySelectorAll('.Fingering').forEach(el=>el.remove());
  if(!solfege)copy.querySelectorAll('.Solfege').forEach(el=>el.remove());
  for(const [selector,color]of [['.Fingering',validColor(fingerColor)],['.Solfege',validColor(solfegeColor)]])for(const el of copy.querySelectorAll(selector)){
    el.setAttribute('fill',color);
    if(el.hasAttribute('stroke')&&el.getAttribute('stroke')!=='none')el.setAttribute('stroke',color);
  }
  return new XMLSerializer().serializeToString(copy);
}
export class AnnotationView {
  constructor({buttons,colors={fingers:[],solfege:[]},read,save,makeURL,onError,onChange}){
    Object.assign(this,{buttons,colors,save,makeURL,onError,onChange,pages:[],generation:0,revision:0,available:false});
    this.fingers=read('showFingers',true)!==false;this.solfege=read('showSolfege',true)!==false;
    this.fingerColor=validColor(read('fingerColor','#000000'));this.solfegeColor=validColor(read('solfegeColor','#000000'));
    for(const kind of ['fingers','solfege'])for(const input of colors[kind]){
      input.replaceChildren(...Object.entries(annotationColors).map(([value,name])=>{const option=document.createElement('option');option.value=value;option.textContent=name;return option;}));
      input.addEventListener('change',()=>{const key=kind==='fingers'?'fingerColor':'solfegeColor';this[key]=validColor(input.value);save(key,this[key]);this.sync();this.apply().catch(onError);});
    }
    for(const kind of ['fingers','solfege'])for(const button of buttons[kind])button.addEventListener('click',()=>{
      this[kind]=!this[kind];save(kind==='fingers'?'showFingers':'showSolfege',this[kind]);this.sync();this.apply().catch(onError);
    });
    this.sync();
  }
  clear(){this.generation++;this.revision++;this.pages=[];this.available=false;this.sync();}
  bounds(){
    const result=new Map();
    for(const [index,page]of this.pages.entries()){
      const svg=page.root.cloneNode(true),boxes=[];
      svg.style.cssText='position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none';
      document.body.append(svg);
      try{
        const view=svg.viewBox.baseVal,base=svg.getCTM()?.inverse();
        if(view.height>0&&base)for(const el of svg.querySelectorAll('.Fingering,.Solfege,.VoltaSegment,.Tempo,.StaffText,.Jump,.Marker,.MeasureNumber,.Fermata,.Harmony,.OttavaSegment,.SystemText')){
          const b=el.getBBox(),matrix=el.getCTM();if(!matrix||!b.height)continue;
          const transform=base.multiply(matrix),ys=[];
          for(const x of [b.x,b.x+b.width])for(const y of [b.y,b.y+b.height]){
            const point=svg.createSVGPoint();point.x=x;point.y=y;ys.push(point.matrixTransform(transform).y);
          }
          boxes.push({top:(Math.min(...ys)-view.y)/view.height,bottom:(Math.max(...ys)-view.y)/view.height,
            above:upperDirection(el.getAttribute('class'))});
        }
      }finally{svg.remove();}
      result.set(index+1,boxes);
    }
    return result;
  }
  sync(){this.onChange?.(this);for(const kind of ['fingers','solfege'])for(const b of this.buttons[kind]){
    b.disabled=!this.available;b.setAttribute('aria-pressed',String(this[kind]));
    b.textContent=`${kind==='fingers'?'指番号':'ドレミ'} ${this[kind]?'ON':'OFF'}`;
  }
    for(const kind of ['fingers','solfege'])for(const input of this.colors[kind]){input.disabled=!this.available;input.value=this[kind==='fingers'?'fingerColor':'solfegeColor'];}
  }
  async load(images,blobs,local=false){
    const generation=this.generation;
    const pages=await Promise.all(blobs.map(async(blob,i)=>({image:images[i],root:parseLayer(local?new Uint8Array(await blob.arrayBuffer()):inflateRaw(new Uint8Array(await blob.arrayBuffer())),local),urls:new Map()})));
    if(generation!==this.generation)return;
    this.pages=pages;this.available=true;this.sync();await this.apply();
  }
  async apply(){
    if(!this.available)return;
    const generation=this.generation,revision=++this.revision,fingers=this.fingers,solfege=this.solfege,fingerColor=this.fingerColor,solfegeColor=this.solfegeColor,key=`${fingers}/${solfege}/${fingerColor}/${solfegeColor}`;
    const swaps=await Promise.all(this.pages.map(async page=>{
      let url=page.urls.get(key);
      if(!url){url=this.makeURL(new Blob([annotationSVG(page.root,fingers,solfege,fingerColor,solfegeColor)],{type:'image/svg+xml'}));page.urls.set(key,url);}
      const preview=new Image();preview.src=url;await preview.decode();return [page.image,url];
    }));
    if(generation!==this.generation||revision!==this.revision)return;
    for(const [image,url]of swaps)image.src=url;
    for(const page of this.pages)for(const [old,url]of page.urls){if(page.urls.size<=8)break;if(old!==key){page.urls.delete(old);URL.revokeObjectURL(url);}}
  }
}
