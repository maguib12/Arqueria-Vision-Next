import { calculatePoseMetrics } from "./biomechanics.js";
import { drawHeadAlignmentOverlay } from "./head-alignment.js";
import { ShotPhaseAnalyzer } from "./phase-analysis.js";
const VISION_VERSION="0.10.14";
const WASM_ROOT=`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/wasm`;
const POSE_MODEL_URL="https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";
const HAND_MODEL_URL="https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const VIEW_PROFILES={
 "lateral-left":{label:"Lateral izquierda",detection:.55,presence:.55,tracking:.55},
 "lateral-right":{label:"Lateral derecha",detection:.55,presence:.55,tracking:.55},
 superior:{label:"Superior",detection:.6,presence:.6,tracking:.6},
 frontal:{label:"Frontal",detection:.55,presence:.6,tracking:.55}
};
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
export function cameraVideoConstraints(facingMode="environment"){if(!["environment","user"].includes(facingMode))throw new TypeError("Cámara seleccionada no válida.");return{audio:false,video:{facingMode:{exact:facingMode},width:{ideal:3840},height:{ideal:2160},frameRate:{ideal:30,max:60}}};}

/** Return non-identifying capture metadata and reject a silently selected wrong lens. */
export function readCameraCaptureInfo(stream,video,requestedFacingMode="environment"){
 if(!["environment","user"].includes(requestedFacingMode))throw new TypeError("Cámara solicitada no válida.");
 const track=stream?.getVideoTracks?.()[0];
 if(!track)throw new Error("El dispositivo no entregó una pista de video.");
 const settings=track.getSettings?.()||{};
 const actualFacingMode=settings.facingMode||"unknown";
 if(actualFacingMode!=="unknown"&&actualFacingMode!==requestedFacingMode){
  throw new Error("El navegador activó una cámara distinta de la solicitada. Selecciona nuevamente la cámara e inténtalo otra vez.");
 }
 const width=Number(settings.width)||Number(video?.videoWidth)||null;
 const height=Number(settings.height)||Number(video?.videoHeight)||null;
 const frameRate=Number(settings.frameRate)||null;
 return {requestedFacingMode,actualFacingMode,width,height,frameRate,aspectRatio:width&&height?+(width/height).toFixed(4):null};
}
function handMetrics(result){
 const hands=result?.landmarks||[],labels=result?.handedness||[];
 return hands.map((hand,index)=>{
  const get=i=>hand[i],angle=(a,b,c)=>{const u=[a.x-b.x,a.y-b.y,a.z-b.z],v=[c.x-b.x,c.y-b.y,c.z-b.z],d=Math.hypot(...u)*Math.hypot(...v);if(!d)return null;return Math.round(Math.acos(Math.max(-1,Math.min(1,u.reduce((s,x,j)=>s+x*v[j],0)/d)))*180/Math.PI*10)/10;};
  const fingers={thumb:angle(get(2),get(3),get(4)),index:angle(get(5),get(6),get(8)),middle:angle(get(9),get(10),get(12)),ring:angle(get(13),get(14),get(16)),pinky:angle(get(17),get(18),get(20))};
  const label=labels[index]?.[0]?.categoryName||labels[index]?.[0]?.displayName||"unknown";
  return{handedness:label,confidence:+(labels[index]?.[0]?.score??0).toFixed(3),landmarks:hand.map(p=>({x:+p.x.toFixed(5),y:+p.y.toFixed(5),z:+p.z.toFixed(5)})),metrics:{fingerJointAngles:fingers,thumbIndexTipDistance:+distance(get(4),get(8)).toFixed(4),indexMiddleTipDistance:+distance(get(8),get(12)).toFixed(4),wristToMiddleMcpDistance:+distance(get(0),get(9)).toFixed(4)}};
 });
}
export class CameraPoseCoach{
 constructor({video,canvas,view="lateral-left",facingMode="environment",bowSide=null,onStatus=()=>{},onFrame=()=>{}}){this.facingMode=["environment","user"].includes(facingMode)?facingMode:"environment";this.view=VIEW_PROFILES[view]?view:"lateral-left";this.bowSide=["left","right"].includes(bowSide)?bowSide:null;this.profile=VIEW_PROFILES[this.view];this.video=video;this.canvas=canvas;this.ctx=canvas.getContext("2d");this.inferenceCanvas=document.createElement("canvas");this.inferenceCtx=this.inferenceCanvas.getContext("2d",{willReadFrequently:true});this.onStatus=onStatus;this.onFrame=onFrame;this.stream=null;this.landmarker=null;this.handLandmarker=null;this.running=false;this.lastSampleAt=0;this.samples=[];this.recording=false;this.animationId=null;this.handAvailable=false;this.headBaseline=null;this.phaseAnalyzer=new ShotPhaseAnalyzer();}
 async loadModel(){if(this.landmarker)return;this.onStatus("Descargando modelo de postura…");const v=await import(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/+esm`);const fs=await v.FilesetResolver.forVisionTasks(WASM_ROOT);this.landmarker=await v.PoseLandmarker.createFromOptions(fs,{baseOptions:{modelAssetPath:POSE_MODEL_URL,delegate:"CPU"},runningMode:"VIDEO",numPoses:1,minPoseDetectionConfidence:this.profile.detection,minPosePresenceConfidence:this.profile.presence,minTrackingConfidence:this.profile.tracking});this.onStatus("Cargando modelo especializado de manos…");try{this.handLandmarker=await v.HandLandmarker.createFromOptions(fs,{baseOptions:{modelAssetPath:HAND_MODEL_URL,delegate:"CPU"},runningMode:"VIDEO",numHands:2,minHandDetectionConfidence:.5,minHandPresenceConfidence:.5,minTrackingConfidence:.5});this.handAvailable=true;}catch(error){this.handAvailable=false;this.onStatus("Postura activa. El modelo de manos no pudo cargarse: "+error.message);}}
 async start(){if(!navigator.mediaDevices?.getUserMedia)throw Error("Este navegador no permite acceder a la cámara. Usa HTTPS y concede el permiso.");try{await this.loadModel();this.stream=await navigator.mediaDevices.getUserMedia(cameraVideoConstraints(this.facingMode));this.video.srcObject=this.stream;await this.video.play();this.captureInfo=readCameraCaptureInfo(this.stream,this.video,this.facingMode);this.canvas.width=this.video.videoWidth||1920;this.canvas.height=this.video.videoHeight||1080;const scale=Math.min(1,1920/this.canvas.width,1080/this.canvas.height);this.inferenceCanvas.width=Math.max(1,Math.round(this.canvas.width*scale));this.inferenceCanvas.height=Math.max(1,Math.round(this.canvas.height*scale));this.captureInfo={...this.captureInfo,inferenceWidth:this.inferenceCanvas.width,inferenceHeight:this.inferenceCanvas.height,poseModel:"full"};this.running=true;this.onStatus(this.view==="superior"?"Cámara activa · vista superior experimental. Modelo cenital pendiente de validación.":`Cámara ${this.facingMode==="user"?"frontal · selfie":"trasera"} activa · ${this.profile.label} · ${this.captureInfo.width||"?"}×${this.captureInfo.height||"?"}${this.captureInfo.frameRate?" · "+Math.round(this.captureInfo.frameRate)+" fps":""}. Postura y manos se procesan localmente.`);this.loop();}catch(e){await this.stop();throw Error(e?.name==="NotAllowedError"?"Permiso de cámara denegado. Autoriza el acceso en el navegador.":e?.message||"No fue posible iniciar la cámara.");}}
 loop(){if(!this.running)return;if(this.video.readyState>=2){const now=performance.now();if(now-this.lastSampleAt>=100){this.lastSampleAt=now;try{this.inferenceCtx.drawImage(this.video,0,0,this.inferenceCanvas.width,this.inferenceCanvas.height);const pose=this.landmarker.detectForVideo(this.inferenceCanvas,now),hands=this.handLandmarker?.detectForVideo(this.inferenceCanvas,now);this.draw(pose,hands);const pts=pose.landmarks?.[0];if(pts){const normalized=pts.map(p=>({x:+p.x.toFixed(5),y:+p.y.toFixed(5),z:+(p.z||0).toFixed(5),visibility:+(p.visibility??p.presence??0).toFixed(4)}));const handData=handMetrics(hands);const frame={timestampMs:Math.round(now),cameraView:this.view,cameraFacingMode:this.facingMode,modelProfile:"pose-full-1920-profile-v2",handModel:this.handAvailable?"MediaPipe Hand Landmarker":"unavailable",landmarks:normalized,metrics:calculatePoseMetrics(normalized,this.view,{bowSide:this.bowSide}),phase:this.phaseAnalyzer.update({timestampMs:Math.round(now),cameraView:this.view,landmarks:normalized}),hands:handData};this.onFrame(frame);if(this.recording)this.samples.push(frame);}else{this.clearOverlay();this.onStatus("No se detecta el cuerpo. Ajusta encuadre e iluminación.");}}catch(e){this.onStatus("Error de análisis: "+e.message);}}}this.animationId=requestAnimationFrame(()=>this.loop());}
 draw(pose,hands){const c=this.ctx;c.clearRect(0,0,this.canvas.width,this.canvas.height);const p=pose.landmarks?.[0];if(p){const links=[[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,29],[29,31],[28,30],[30,32]];c.lineWidth=Math.max(2,this.canvas.width/400);c.strokeStyle="#f0c77e";for(const[a,b]of links){if((p[a].visibility??p[a].presence??0)<.35||(p[b].visibility??p[b].presence??0)<.35)continue;c.beginPath();c.moveTo(p[a].x*this.canvas.width,p[a].y*this.canvas.height);c.lineTo(p[b].x*this.canvas.width,p[b].y*this.canvas.height);c.stroke();}
  drawHeadAlignmentOverlay(c,p,this.canvas.width,this.canvas.height,this.view,this.headBaseline);
  if(this.view==="lateral-left"||this.view==="lateral-right"){
   const visibility=id=>p[id]?(p[id].visibility??p[id].presence??0):0;
   const sides=[{ids:[11,23,25,27],score:[11,23,25,27].reduce((sum,id)=>sum+visibility(id),0)},{ids:[12,24,26,28],score:[12,24,26,28].reduce((sum,id)=>sum+visibility(id),0)}].sort((a,b)=>b.score-a.score);
   const ids=sides[0].ids,valid=ids.filter(id=>visibility(id)>=.45&&Number.isFinite(p[id]?.x)&&Number.isFinite(p[id]?.y));
   const shoulder=p[ids[0]],hip=p[ids[1]];
   if(visibility(ids[0])>=.45&&visibility(ids[1])>=.45){
    const x=((shoulder.x+hip.x)/2)*this.canvas.width;
    c.save();c.strokeStyle="#62d9e8";c.fillStyle="#62d9e8";c.lineWidth=Math.max(2,this.canvas.width/700);c.setLineDash([10,8]);c.beginPath();c.moveTo(x,0);c.lineTo(x,this.canvas.height);c.stroke();c.setLineDash([]);
    c.font=Math.max(13,this.canvas.width/95)+"px sans-serif";c.fillText("Referencia sagital",Math.min(this.canvas.width-180,Math.max(8,x+8)),Math.max(20,this.canvas.height*.06));
    if(valid.length>=3){c.strokeStyle="#f3a85f";c.lineWidth=Math.max(3,this.canvas.width/550);c.beginPath();valid.forEach((id,index)=>{const px=p[id].x*this.canvas.width,py=p[id].y*this.canvas.height;if(index)c.lineTo(px,py);else c.moveTo(px,py);});c.stroke();for(const id of valid){c.beginPath();c.arc(p[id].x*this.canvas.width,p[id].y*this.canvas.height,Math.max(4,this.canvas.width/300),0,Math.PI*2);c.fill();}}
    c.restore();
   }
  }
 }
  c.strokeStyle="#8fc6a7";c.fillStyle="#8fc6a7";for(const hand of hands?.landmarks||[]){for(const[a,b]of [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]]){c.beginPath();c.moveTo(hand[a].x*this.canvas.width,hand[a].y*this.canvas.height);c.lineTo(hand[b].x*this.canvas.width,hand[b].y*this.canvas.height);c.stroke();}for(const q of hand){c.beginPath();c.arc(q.x*this.canvas.width,q.y*this.canvas.height,Math.max(2,this.canvas.width/650),0,Math.PI*2);c.fill();}}
 }
 clearOverlay(){this.ctx.clearRect(0,0,this.canvas.width,this.canvas.height);}
 setHeadBaseline(baseline){this.headBaseline=baseline||null;}
 startRecording(){this.samples=[];this.phaseAnalyzer.reset();this.recording=true;this.onStatus("Grabación activa. Se guardan puntos corporales y de manos en este dispositivo.");}
 stopRecording(){this.recording=false;const a=this.samples.slice();this.samples=[];return a;}
 async stop(){this.recording=false;this.running=false;if(this.animationId!==null)cancelAnimationFrame(this.animationId);this.animationId=null;this.stream?.getTracks().forEach(t=>t.stop());this.stream=null;this.video.pause();this.video.srcObject=null;this.clearOverlay();this.onStatus("Cámara detenida.");}
 async dispose(){await this.stop();this.landmarker?.close();this.landmarker=null;this.handLandmarker?.close();this.handLandmarker=null;}
}
