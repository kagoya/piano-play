import { inflateRaw } from './pako-inflate.js';
const NS='http://www.w3.org/2000/svg';
const tags=new Set(['svg','title','desc','path','polyline','polygon','line','rect','circle','ellipse','g','defs','clipPath']);
const attrs=new Set(['xmlns','version','baseProfile','viewBox','width','height','class','d','fill','fill-rule','points','stroke','stroke-linecap','stroke-linejoin','stroke-miterlimit','stroke-width','transform','x','y','x1','x2','y1','y2','cx','cy','r','rx','ry','id','clip-path','opacity']);
export function parseLayer(raw) {
  if(raw.byteLength>8000000)throw new Error('譜面の表示データが大きすぎます。');
  const text=new TextDecoder().decode(raw);
  if(/<!DOCTYPE|<!ENTITY|<\?/i.test(text.replace(/^\s*<\?xml[^?]*\?>/,'')))throw new Error('譜面の表示データが正しくありません。');
  const doc=new DOMParser().parseFromString(text,'image/svg+xml'),root=doc.documentElement;
  if(root.localName!=='svg'||root.namespaceURI!==NS||doc.querySelector('parsererror'))throw new Error('譜面を読み取れません。');
  for(const el of [root,...root.querySelectorAll('*')]){
    if(el.namespaceURI!==NS||!tags.has(el.localName))throw new Error('未対応の譜面データです。');
    for(const a of el.attributes){
      if(!attrs.has(a.name)||/javascript:|data:|https?:|url\(/i.test(a.value)&&!(a.name==='xmlns'&&a.value===NS)&&!(a.name==='clip-path'&&/^url\(#[\w-]+\)$/.test(a.value)))throw new Error('未対応の譜面属性です。');
    }
  }
  return root;
}
export function annotationSVG(root,fingers,solfege){
  const copy=root.cloneNode(true);
  if(!fingers)copy.querySelectorAll('.Fingering').forEach(el=>el.remove());
  if(!solfege)copy.querySelectorAll('.Solfege').forEach(el=>el.remove());
  return new XMLSerializer().serializeToString(copy);
}
export class AnnotationView {
  constructor({buttons,read,save,makeURL,onError}){
    Object.assign(this,{buttons,save,makeURL,onError,pages:[],generation:0,revision:0,available:false});
    this.fingers=read('showFingers',true)!==false;this.solfege=read('showSolfege',true)!==false;
    for(const kind of ['fingers','solfege'])for(const button of buttons[kind])button.addEventListener('click',()=>{
      this[kind]=!this[kind];save(kind==='fingers'?'showFingers':'showSolfege',this[kind]);this.sync();this.apply().catch(onError);
    });
    this.sync();
  }
  clear(){this.generation++;this.revision++;this.pages=[];this.available=false;this.sync();}
  sync(){for(const kind of ['fingers','solfege'])for(const b of this.buttons[kind]){
    b.disabled=!this.available;b.setAttribute('aria-pressed',String(this[kind]));
    b.textContent=`${kind==='fingers'?'指番号':'ドレミ'} ${this[kind]?'ON':'OFF'}`;
  }}
  async load(images,blobs){
    const generation=this.generation;
    const pages=await Promise.all(blobs.map(async(blob,i)=>({image:images[i],root:parseLayer(inflateRaw(new Uint8Array(await blob.arrayBuffer()))),urls:new Map()})));
    if(generation!==this.generation)return;
    this.pages=pages;this.available=true;this.sync();await this.apply();
  }
  async apply(){
    if(!this.available)return;
    const generation=this.generation,revision=++this.revision,fingers=this.fingers,solfege=this.solfege,key=`${fingers}/${solfege}`;
    const swaps=await Promise.all(this.pages.map(async page=>{
      let url=page.urls.get(key);
      if(!url){url=this.makeURL(new Blob([annotationSVG(page.root,fingers,solfege)],{type:'image/svg+xml'}));page.urls.set(key,url);}
      const preview=new Image();preview.src=url;await preview.decode();return [page.image,url];
    }));
    if(generation!==this.generation||revision!==this.revision)return;
    for(const [image,url]of swaps)image.src=url;
  }
}
