import { calculatePoseMetrics } from "./biomechanics.js";

const VERSION = "0.10.14";
const WASM_ROOT = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const POSE_MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";
const HAND_MODEL_URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
function handMetrics(result) {
  const hands=result?.landmarks||[], labels=result?.handedness||[];
  return hands.map((hand,index)=>{
    const get=i=>hand[i];
    const angle=(a,b,c)=>{
      const u=[a.x-b.x,a.y-b.y,a.z-b.z],v=[c.x-b.x,c.y-b.y,c.z-b.z],d=Math.hypot(...u)*Math.hypot(...v);
      if(!d)return null;
      return Math.round(Math.acos(Math.max(-1,Math.min(1,u.reduce((sum,x,j)=>sum+x*v[j],0)/d)))*180/Math.PI*10)/10;
    };
    const fingers={thumb:angle(get(2),get(3),get(4)),index:angle(get(5),get(6),get(8)),middle:angle(get(9),get(10),get(12)),ring:angle(get(13),get(14),get(16)),pinky:angle(get(17),get(18),get(20))};
    const label=labels[index]?.[0]?.categoryName||labels[index]?.[0]?.displayName||"unknown";
    return {handedness:label,confidence:+(labels[index]?.[0]?.score??0).toFixed(3),landmarks:hand.map(p=>({x:+p.x.toFixed(5),y:+p.y.toFixed(5),z:+p.z.toFixed(5)})),metrics:{fingerJointAngles:fingers,thumbIndexTipDistance:+distance(get(4),get(8)).toFixed(4),indexMiddleTipDistance:+distance(get(8),get(12)).toFixed(4),wristToMiddleMcpDistance:+distance(get(0),get(9)).toFixed(4)}};
  });
}
function waitFor(target,event) {
  return new Promise((resolve,reject)=>{
    const readyState=event==="loadedmetadata"?1:event==="loadeddata"?2:0;
    const done=()=>{cleanup();resolve();},fail=()=>{cleanup();reject(target.error||new Error("No se pudo decodificar el video."));};
    const cleanup=()=>{target.removeEventListener(event,done);target.removeEventListener("error",fail);};
    target.addEventListener(event,done,{once:true});target.addEventListener("error",fail,{once:true});
    if(readyState&&target.readyState>=readyState)queueMicrotask(done);
  });
}
export async function analyzeVideoFile(file,{cameraView="lateral-left",sampleIntervalMs=100,onProgress=()=>{}}={}) {
  if(!(file instanceof Blob)||!file.size)throw new Error("Selecciona un archivo de video válido.");
  if(!/^video\//i.test(file.type)&&! /\.(mp4|mov|webm|m4v|avi)$/i.test(file.name||""))throw new Error("Formato no reconocido. Usa MP4, MOV o WebM.");
  if(![50,100,150,200,250,500].includes(sampleIntervalMs))throw new Error("Intervalo de muestreo no permitido.");
  const url=URL.createObjectURL(file),video=document.createElement("video"),canvas=document.createElement("canvas");
  video.preload="auto";video.muted=true;video.playsInline=true;
  let landmarker=null,handLandmarker=null;
  try {
    const metadataReady=waitFor(video,"loadedmetadata");video.src=url;await metadataReady;
    if(video.readyState<2)await waitFor(video,"loadeddata");
    if(!Number.isFinite(video.duration)||video.duration<=0)throw new Error("No se pudo determinar la duración del video.");
    if(video.duration>300)throw new Error("Por seguridad de rendimiento, esta etapa admite videos de hasta 5 minutos.");
    const {FilesetResolver,PoseLandmarker,HandLandmarker}=await import(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/+esm`);
    const fileset=await FilesetResolver.forVisionTasks(WASM_ROOT);
    landmarker=await PoseLandmarker.createFromOptions(fileset,{baseOptions:{modelAssetPath:POSE_MODEL_URL,delegate:"CPU"},runningMode:"VIDEO",numPoses:1,minPoseDetectionConfidence:.55,minPosePresenceConfidence:.55,minTrackingConfidence:.55});
    try{handLandmarker=await HandLandmarker.createFromOptions(fileset,{baseOptions:{modelAssetPath:HAND_MODEL_URL,delegate:"CPU"},runningMode:"VIDEO",numHands:2,minHandDetectionConfidence:.5,minHandPresenceConfidence:.5,minTrackingConfidence:.5});}catch(error){console.warn("Modelo de manos no disponible:",error);}
    const sourceWidth=video.videoWidth||1920,sourceHeight=video.videoHeight||1080,scale=Math.min(1,1920/sourceWidth,1080/sourceHeight);canvas.width=Math.max(1,Math.round(sourceWidth*scale));canvas.height=Math.max(1,Math.round(sourceHeight*scale));
    const ctx=canvas.getContext("2d",{willReadFrequently:true});
    const durationMs=Math.round(video.duration*1000),frames=[],step=sampleIntervalMs;
    if(Math.ceil(durationMs/step)>1800)throw new Error("El análisis generaría más de 1.800 muestras. Selecciona un intervalo mayor para proteger el rendimiento del dispositivo.");
    for(let timeMs=0;timeMs<=durationMs;timeMs+=step){
      const target=Math.min(timeMs/1000,Math.max(0,video.duration-.001));
      if(Math.abs(video.currentTime-target)>.001){const seeked=waitFor(video,"seeked");video.currentTime=target;await seeked;}
      ctx.drawImage(video,0,0,canvas.width,canvas.height);
      const timestampMs=Math.round(video.currentTime*1000);
      const pose=landmarker.detectForVideo(canvas,timestampMs);
      const hands=handLandmarker?.detectForVideo(canvas,timestampMs);
      const points=pose.landmarks?.[0];
      if(points){
        const landmarks=points.map(p=>({x:+p.x.toFixed(5),y:+p.y.toFixed(5),z:+(p.z||0).toFixed(5),visibility:+(p.visibility??p.presence??0).toFixed(4)}));
        frames.push({timestampMs,videoTimeMs:timestampMs,cameraView,cameraFacingMode:"recorded-video",modelProfile:"pose-full-1920-profile-v2",handModel:handLandmarker?"MediaPipe Hand Landmarker":"unavailable",landmarks,metrics:calculatePoseMetrics(landmarks,cameraView),hands:handMetrics(hands)});
      }
      onProgress({processedMs:timeMs,durationMs,frameCount:frames.length,percent:Math.min(100,Math.round(timeMs/durationMs*100))});
    }
    if(!frames.length)throw new Error("No se detectó el cuerpo en ningún frame. Revisa el encuadre y la iluminación.");
    return {frames,durationMs,width:canvas.width,height:canvas.height,sourceWidth:video.videoWidth,sourceHeight:video.videoHeight,mimeType:file.type||"video/mp4",sampleIntervalMs,poseModel:"full",handModel:handLandmarker?"MediaPipe Hand Landmarker":"unavailable"};
  } catch(error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    landmarker?.close();handLandmarker?.close();video.removeAttribute("src");video.load();URL.revokeObjectURL(url);
  }
}
