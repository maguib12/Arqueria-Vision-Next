const PHASES=[
 ["before","Antes del disparo"],["during","Durante el disparo"],["after","Después del disparo"],
 ["preparation","Preparación"],["elevation","Elevación"],["opening","Apertura / tracción"],
 ["anchor","Anclaje"],["aim","Apuntado / expansión"],["release","Suelta"],["followThrough","Seguimiento"]
];
const AUTO={
 preparation:["preparation","Preparación"],elevacion:["elevation","Elevación"],
 apertura:["opening","Apertura / tracción"],anclaje_apuntado:["anchorAimEstimated","Anclaje / apuntado (estimado)"],
 suelta_candidata:["releaseEstimated","Suelta candidata (estimada)"],follow_through:["followThrough","Seguimiento (estimado)"]
};
const FINGERS=["thumb","index","middle","ring","pinky"];
const median=values=>{const a=[...values].sort((x,y)=>x-y),m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2;};
const round=value=>Number(value.toFixed(3));
function phaseAt(index,frame,intervals){
 for(const [key,label] of PHASES){const x=intervals?.[key];if(Number.isInteger(x?.frameStart)&&Number.isInteger(x?.frameEnd)&&x.frameEnd>=x.frameStart&&index>=x.frameStart&&index<=x.frameEnd)return{key,label,source:"manual"};}
 const found=AUTO[frame?.phase?.phase];return found?{key:found[0],label:found[1],source:"automatic"}:{key:"unknown",label:"Sin fase identificada",source:"none"};
}
function summarize(values,min=3){
 const valid=values.filter(Number.isFinite);
 return valid.length>=min?{status:"available",sampleCount:valid.length,median:round(median(valid)),min:round(Math.min(...valid)),max:round(Math.max(...valid))}:{status:"insufficient",sampleCount:valid.length};
}
/**
 * Analyze visible hand landmarks by image-side handedness and shot phase.
 * Values are normalized image-space descriptors; they are not force, pressure,
 * string-contact or trigger-contact measurements.
 */
export function analyzeHandPhaseTimeline(frames,phaseIntervals={},options={}){
 if(!Array.isArray(frames))return{status:"invalid",samples:[],groups:[],reason:"frames-not-array"};
 const minConfidence=Number.isFinite(options.minConfidence)?options.minConfidence:.5;
 const maxGapMs=Number.isFinite(options.maxGapMs)?options.maxGapMs:250;
 const intervals=phaseIntervals?.phases||phaseIntervals||{};
 const samples=[],previous=new Map(),counts=new Map();
 let previousTimestamp=-Infinity;
 frames.forEach((frame,frameIndex)=>{
  const t=frame?.timestampMs;if(!Number.isFinite(t)||t<=previousTimestamp)return;previousTimestamp=t;
  const phase=phaseAt(frameIndex,frame,intervals);
  (Array.isArray(frame?.hands)?frame.hands:[]).forEach((hand,handIndex)=>{
   const side=["Left","Right"].includes(hand?.handedness)?hand.handedness:"unknown";
   const confidence=Number(hand?.confidence);
   const raw=hand?.metrics||{},angles=raw.fingerJointAngles||{};
   if(!Number.isFinite(confidence)||confidence<minConfidence)return;
   const values={};
   for(const finger of FINGERS)values[finger+"FlexionAngle"]=Number.isFinite(angles[finger])?angles[finger]:null;
   values.thumbIndexTipDistance=Number.isFinite(raw.thumbIndexTipDistance)?raw.thumbIndexTipDistance:null;
   values.indexMiddleTipDistance=Number.isFinite(raw.indexMiddleTipDistance)?raw.indexMiddleTipDistance:null;
   values.wristToMiddleMcpDistance=Number.isFinite(raw.wristToMiddleMcpDistance)?raw.wristToMiddleMcpDistance:null;
   const trackKey=side==="unknown"?"unknown-"+handIndex:side;
   const prior=previous.get(trackKey);
   const dt=prior?t-prior.timestampMs:null;
   const continuous=!!prior&&dt>0&&dt<=maxGapMs;
   const rates={};
   for(const [key,value] of Object.entries(values)){
    const before=prior?.values?.[key];
    rates[key]=continuous&&Number.isFinite(value)&&Number.isFinite(before)?round((value-before)/(dt/1000)):null;
   }
   const sample={frameIndex,timestampMs:t,handedness:side,handTrack:trackKey,confidence:round(confidence),
    phaseKey:phase.key,phaseLabel:phase.label,phaseSource:phase.source,values,rates,continuousFromPrevious:continuous};
   samples.push(sample);previous.set(trackKey,{timestampMs:t,values});
   counts.set(trackKey,(counts.get(trackKey)||0)+1);
  });
 });
 const groups=[...new Set(samples.map(s=>s.handedness))].map(side=>{
  const sideSamples=samples.filter(s=>s.handedness===side);
  const phases=[...new Set(sideSamples.map(s=>s.phaseKey))].map(key=>{
   const phaseSamples=sideSamples.filter(s=>s.phaseKey===key),first=phaseSamples[0];
   const metrics={};
   for(const finger of FINGERS)metrics[finger+"FlexionAngle"]=summarize(phaseSamples.map(s=>s.values[finger+"FlexionAngle"]));
   for(const key of ["thumbIndexTipDistance","indexMiddleTipDistance","wristToMiddleMcpDistance"])metrics[key]=summarize(phaseSamples.map(s=>s.values[key]));
   metrics.thumbIndexDistanceChangeRate=summarize(phaseSamples.map(s=>s.rates.thumbIndexTipDistance));
   metrics.indexFlexionChangeRate=summarize(phaseSamples.map(s=>s.rates.indexFlexionAngle));
   const expectedFrames=frames.length;
   const observed=sideSamples.length;
   return{key,label:first.phaseLabel,source:[...new Set(phaseSamples.map(s=>s.phaseSource))].length>1?"mixed":first.phaseSource,
    sampleCount:phaseSamples.length,frameStart:phaseSamples[0].frameIndex,frameEnd:phaseSamples.at(-1).frameIndex,
    trackingCoverage:expectedFrames?round(observed/expectedFrames):0,
    continuityRatio:phaseSamples.length>1?round(phaseSamples.filter(s=>s.continuousFromPrevious).length/(phaseSamples.length-1)):0,
    metrics};
  });
  return{handedness:side,sampleCount:sideSamples.length,trackingCoverage:frames.length?round(sideSamples.length/frames.length):0,phases};
 });
 const manual=samples.filter(s=>s.phaseSource==="manual").length,automatic=samples.filter(s=>s.phaseSource==="automatic").length;
 return{status:samples.length?"ready":"insufficient",samples,groups,phaseCoverage:{manual,automatic,unclassified:samples.length-manual-automatic},
  limitations:["Left/Right identifica la lateralidad devuelta por el modelo en la imagen; no determina por sí sola mano de arco o de cuerda.","Las distancias son coordenadas normalizadas de imagen y dependen de encuadre, escala y perspectiva.","Los ángulos describen geometría estimada de dedos; no miden fuerza, presión, tensión de cuerda ni contacto con disparador.","La continuidad indica detecciones consecutivas del mismo rótulo de mano, no identidad anatómica garantizada cuando hay oclusiones."]};
}
export const HAND_PHASE_METRICS={thumbIndexTipDistance:"Separación pulgar–índice",indexFlexionAngle:"Flexión índice",middleFlexionAngle:"Flexión medio",ringFlexionAngle:"Flexión anular",pinkyFlexionAngle:"Flexión meñique",thumbFlexionAngle:"Flexión pulgar"};
