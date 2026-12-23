// Use the same installed model whether running in a worker or in Safari's
// main window. Only the settings preview mirrors the camera image.
const url=file=>new URL(file,import.meta.url).href;
const files={wasmLoaderPath:url('mp-wasm.js'),wasmBinaryPath:url('mp-vision.wasm'),crossOriginStorage:false};
const options={
  baseOptions:{modelAssetPath:url('face_landmarker.task'),delegate:'CPU'},
  runningMode:'VIDEO',numFaces:1,outputFaceBlendshapes:true,outputFacialTransformationMatrixes:true
};
const keys=['eyeBlinkRight','eyeBlinkLeft','mouthRight','mouthLeft','jawOpen'];
// The unmirrored camera sees the player's right on its left. In MediaPipe's
// column-major pose, the first axis tilts toward the camera on a right turn.
export function headYaw(matrix){
  if(matrix?.length!==16)return null;
  const lateral=Math.hypot(matrix[0],matrix[1]),depth=matrix[2];
  if(!Number.isFinite(lateral+depth)||Math.hypot(lateral,depth)<.01||!(matrix[10]>0))return null;
  return Math.atan2(depth,lateral)*180/Math.PI;
}
function scores(categories,matrix){
  if(!categories?.length)return null;
  const data={yaw:headYaw(matrix)};
  for(const {categoryName,score} of categories)if(keys.includes(categoryName))data[categoryName]=score;
  return keys.every(k=>Number.isFinite(data[k]))?data:null;
}
let script;
async function windowModel(){
  if(!window.Vision){
    script??=new Promise((resolve,reject)=>{
      const tag=document.createElement('script');
      tag.onload=resolve;
      tag.onerror=()=>{script=null;reject(new Error('MediaPipe'));};
      tag.src=url('mp-vision.js');
      document.head.append(tag);
    });
    await script;
  }
  return window.Vision.FaceLandmarker.createFromOptions(files,{...options,canvas:document.createElement('canvas')});
}

export class FaceCamera{
  constructor(video,onSample,onError){
    this.video=video;
    this.onSample=onSample;
    this.onError=onError;
    this.stopped=false;
    this.frame=document.createElement('canvas');
    this.ctx=this.frame.getContext('2d',{alpha:false});
  }
  async start(){
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('この環境ではカメラを使えません。Safariで開いてください。');
    let stream;
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{
        facingMode:{ideal:'user'},width:{ideal:640},height:{ideal:480},frameRate:{ideal:20,max:30}
      }});
    }catch(e){
      throw new Error(e.name==='NotAllowedError'?'カメラの利用が許可されませんでした。端末の設定でカメラを許可してから、もう一度お試しください。':
        'カメラを開けません。他のアプリのカメラを閉じてから、もう一度お試しください。');
    }
    if(this.stopped){for(const track of stream.getTracks())track.stop();return;}
    this.stream=stream;
    const track=stream.getVideoTracks()[0];
    track.onended=()=>this.fail('カメラが停止しました。もう一度オンにしてください。');
    this.video.srcObject=stream;
    await this.video.play();
    if(this.stopped)return;
    let useWorker=false;
    if(window.Worker&&window.createImageBitmap&&window.OffscreenCanvas){
      try{useWorker=await this.startWorker();}catch{this.worker?.terminate();this.worker=null;}
    }
    if(this.stopped)return;
    if(!useWorker)await this.startMain();
    if(this.stopped)return;
    this.lastTime=-1;this.lastFrame=-Infinity;this.lastAnswer=performance.now();
    this.raf=requestAnimationFrame(t=>this.tick(t));
  }
  startWorker(){
    return new Promise((resolve,reject)=>{
      const worker=this.worker=new Worker(url('face-worker.js'));
      const timer=setTimeout(()=>finish(false),18000);
      let ready=false;
      const finish=ok=>{
        clearTimeout(timer);
        this.cancel=null;
        if(ok){ready=true;resolve(true);}else reject(new Error('Worker'));
      };
      this.cancel=()=>finish(false);
      const failed=()=>{if(ready)this.fallback();else finish(false);};
      worker.onerror=e=>{e.preventDefault();failed();};
      worker.onmessage=({data})=>{
        if(this.stopped||this.worker!==worker)return;
        if(data.ready)finish(true);
        else if(data.failed)failed();
        else this.result(data.scores,data.now,data.matrix);
      };
      worker.postMessage({files,options});
    });
  }
  async startMain(){
    const model=await windowModel();
    if(this.stopped){model.close();return;}
    this.model=model;
  }
  async fallback(){
    if(this.stopped||!this.worker)return;
    this.worker.terminate();this.worker=null;
    this.busy=true;
    this.onSample(null,performance.now());
    try{await this.startMain();this.lastAnswer=performance.now();this.busy=false;}
    catch{this.fail('顔を判定できませんでした。カメラを入れ直してください。');}
  }
  result(categories,t,matrix){
    if(this.stopped)return;
    this.busy=false;
    this.lastAnswer=performance.now();
    this.onSample(this.lastAnswer-t<450?scores(categories,matrix):null,t);
  }
  tick(t){
    if(this.stopped)return;
    this.raf=requestAnimationFrame(now=>this.tick(now));
    const video=this.video;
    if(t-this.lastAnswer>8500){this.fail('映像を取得できません。カメラを入れ直してください。');return;}
    if(t-this.lastAnswer>620)this.onSample(null,t);
    if(this.busy||t-this.lastFrame<64||video.readyState<2||!video.videoWidth||this.lastTime===video.currentTime)return;
    this.lastFrame=t;
    this.lastTime=video.currentTime;
    const scale=Math.min(1,480/Math.max(video.videoWidth,video.videoHeight));
    const w=Math.round(video.videoWidth*scale),h=Math.round(video.videoHeight*scale);
    if(this.frame.width!==w||this.frame.height!==h){this.frame.width=w;this.frame.height=h;}
    try{
      this.ctx.drawImage(video,0,0,w,h);
      if(this.worker){
        this.busy=true;
        const worker=this.worker;
        createImageBitmap(this.frame).then(frame=>{
          if(this.stopped||this.worker!==worker){frame.close();return;}
          worker.postMessage({frame,now:t},[frame]);
        }).catch(()=>this.fallback());
      }else{
        const result=this.model.detectForVideo(this.frame,t);
        this.result(result.faceBlendshapes?.[0]?.categories,t,result.facialTransformationMatrixes?.[0]?.data);
      }
    }catch{this.fail('顔の認識を続けられません。カメラを入れ直してください。');}
  }
  fail(message){if(!this.stopped)this.onError(message);}
  stop(){
    this.stopped=true;
    cancelAnimationFrame(this.raf);
    this.cancel?.();
    this.worker?.terminate();
    for(const track of this.stream?.getTracks()||[]){track.onended=null;track.stop();}
    this.video.pause();this.video.srcObject=null;
    this.frame.width=this.frame.height=0;
    this.model?.close();
  }
}
