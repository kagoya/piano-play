// A dedicated worker keeps inference away from touch handling and rendering.
// Restrict the runtime's fetches to the two packaged, read-only data files.
const localFetch=self.fetch.bind(self);
const assets=new Set(['mp-vision.wasm','face_landmarker.task'].map(file=>new URL(file,location.href).href));
self.fetch=(input,init)=>{
  const request=new Request(input,init);
  if(request.method!=='GET'||!assets.has(request.url))return Promise.reject(new Error('Local assets only'));
  return localFetch(request);
};
let model;
self.onmessage=async({data})=>{
  try{
    if(data.files){
      importScripts('./mp-vision.js');
      model=await Vision.FaceLandmarker.createFromOptions(data.files,{
        ...data.options,canvas:new OffscreenCanvas(1,1)
      });
      self.postMessage({ready:true});
    }else{
      const result=model.detectForVideo(data.frame,data.now);
      self.postMessage({scores:result.faceBlendshapes?.[0]?.categories||null,
        matrix:result.facialTransformationMatrixes?.[0]?.data,now:data.now});
    }
  }catch{self.postMessage({failed:true});}
  finally{data.frame?.close();}
};
