const VIEW_SIDE={"lateral-left":"left","lateral-right":"right"};
const LANDMARK_COUNT=33;
const DEFAULT_MIN_VISIBILITY=0.45;

function usable(point,minVisibility){
 return !!point&&Number.isFinite(point.x)&&Number.isFinite(point.y)&&
  (point.visibility??point.presence??0)>=minVisibility;
}
function midpoint(a,b){
 return{x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:((a.z||0)+(b.z||0))/2};
}
function distance(a,b){
 return Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
}
function getReference(landmarks,view,minVisibility){
 const side=VIEW_SIDE[view];
 if(side){
  const shoulder=side==="left"?11:12,hip=side==="left"?23:24;
  if(!usable(landmarks[shoulder],minVisibility)||!usable(landmarks[hip],minVisibility))return null;
  return{origin:landmarks[shoulder],scale:distance(landmarks[shoulder],landmarks[hip]),reference:"ipsilateral-shoulder-to-hip"};
 }
 if(view==="frontal"){
  if(![11,12,23,24].every(id=>usable(landmarks[id],minVisibility)))return null;
  const shoulder=midpoint(landmarks[11],landmarks[12]);
  const hip=midpoint(landmarks[23],landmarks[24]);
  return{origin:shoulder,scale:distance(shoulder,hip),reference:"shoulder-midpoint-to-hip-midpoint"};
 }
 return null;
}

/**
 * Translation/scale normalization only. It does not correct camera perspective,
 * body rotation, lens distortion, or infer missing landmarks.
 */
export function normalizePoseLandmarks(landmarks,view,options={}){
 const minVisibility=Number.isFinite(options.minVisibility)?options.minVisibility:DEFAULT_MIN_VISIBILITY;
 if(!Array.isArray(landmarks)||landmarks.length<LANDMARK_COUNT){
  return{status:"unavailable",reason:"insufficient-landmark-array",view,reference:null,scale:null,landmarks:[]};
 }
 const reference=getReference(landmarks,view,minVisibility);
 if(!reference||!Number.isFinite(reference.scale)||reference.scale<0.02){
  return{status:"unavailable",reason:"body-scale-reference-not-visible",view,reference:reference?.reference||null,scale:null,landmarks:landmarks.slice(0,LANDMARK_COUNT).map(()=>null)};
 }
 const normalized=landmarks.slice(0,LANDMARK_COUNT).map(point=>{
  if(!usable(point,minVisibility))return null;
  return{
   x:+((point.x-reference.origin.x)/reference.scale).toFixed(6),
   y:+((point.y-reference.origin.y)/reference.scale).toFixed(6),
   z:Number.isFinite(point.z)?+((point.z-(reference.origin.z||0))/reference.scale).toFixed(6):null,
   visibility:Number.isFinite(point.visibility)?point.visibility:null,
   presence:Number.isFinite(point.presence)?point.presence:null
  };
 });
 const visibleCount=normalized.filter(Boolean).length;
 return{
  status:"normalized",view,reference:reference.reference,scale:+reference.scale.toFixed(6),
  origin:{x:+reference.origin.x.toFixed(6),y:+reference.origin.y.toFixed(6),z:Number.isFinite(reference.origin.z)?+reference.origin.z.toFixed(6):null},
  minVisibility,visibleCount,landmarks:normalized,
  limitations:["Translation and scale normalization only; no 3D reconstruction or camera calibration.","Coordinates remain perspective-dependent and z is relative model depth, not physical distance.","Missing or low-visibility landmarks remain null; no interpolation or anatomical inference."]
 };
}

export function normalizePoseSequence(sequence,options={}){
 const view=sequence?.cameraView||"unknown";
 const frames=Array.isArray(sequence?.frames)?sequence.frames:[];
 const normalizedFrames=frames.map((frame,index)=>{
  const pose=normalizePoseLandmarks(frame?.landmarks,view,options);
  return{frameIndex:index,timestampMs:Number.isFinite(frame?.timestampMs)?frame.timestampMs:null,...pose};
 });
 const valid=normalizedFrames.filter(frame=>frame.status==="normalized");
 return{
  status:valid.length===frames.length&&frames.length?"complete":valid.length?"partial":"unavailable",
  method:"torso-reference-translation-scale-v1",
  frameCount:frames.length,normalizedFrameCount:valid.length,
  missingFrameCount:frames.length-valid.length,
  minVisibility:Number.isFinite(options.minVisibility)?options.minVisibility:DEFAULT_MIN_VISIBILITY,
  frames:normalizedFrames,
  limitations:["Normalization is a preprocessing representation, not a validated biomechanical measurement.","Do not combine different camera perspectives as interchangeable inputs without model-specific validation."]
 };
}

const LANDMARK_GROUPS={
 eyes:[2,5],shoulders:[11,12],elbows:[13,14],wrists:[15,16],hips:[23,24]
};

/**
 * Conservative preflight for normalized sequences.
 * Thresholds are screening heuristics, not scientific validation criteria.
 */
export function assessNormalizedSequence(sequence,normalized=normalizePoseSequence(sequence)){
 const frames=Array.isArray(sequence?.frames)?sequence.frames:[];
 const issues=[],warnings=[],timestamps=frames.map(frame=>frame?.timestampMs);
 const validTimes=timestamps.filter(Number.isFinite);
 for(let i=1;i<validTimes.length;i++){
  if(validTimes[i]<validTimes[i-1]){issues.push("timestamps-not-monotonic");break;}
 }
 let largeGaps=0;
 for(let i=1;i<validTimes.length;i++)if(validTimes[i]-validTimes[i-1]>250)largeGaps++;
 const gapRatio=validTimes.length>1?largeGaps/(validTimes.length-1):0;
 if(validTimes.length!==frames.length)warnings.push("missing-timestamps");
 if(gapRatio>0.1)warnings.push("timestamp-gaps-over-250ms");
 const normalizedFrames=normalized.frames||[];
 const validFrames=normalizedFrames.filter(frame=>frame.status==="normalized");
 const normalizationRatio=frames.length?validFrames.length/frames.length:0;
 if(!frames.length)issues.push("empty-sequence");
 else if(!validFrames.length)issues.push("no-normalizable-frames");
 else if(normalizationRatio<0.7)warnings.push("low-normalized-frame-coverage");
 const scaleValues=validFrames.map(frame=>frame.scale).filter(Number.isFinite);
 const median=values=>{
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
 };
 const medianScale=median(scaleValues);
 const scaleMad=medianScale===null?null:median(scaleValues.map(value=>Math.abs(value-medianScale)));
 const relativeScaleMad=medianScale>0&&scaleMad!==null?scaleMad/medianScale:null;
 if(relativeScaleMad!==null&&relativeScaleMad>0.2)warnings.push("unstable-torso-scale-reference");
 const coverage={};
 for(const [name,ids] of Object.entries(LANDMARK_GROUPS)){
  const ratios=frames.map(frame=>ids.filter(id=>usable(frame?.landmarks?.[id],0.45)).length/ids.length);
  coverage[name]=frames.length?+(ratios.reduce((a,b)=>a+b,0)/frames.length).toFixed(3):0;
 }
 const minGroupCoverage=Math.min(...Object.values(coverage));
 if(minGroupCoverage<0.5)warnings.push("low-critical-region-coverage");
 if(normalized.status==="partial")warnings.push("partial-normalization");
 const status=issues.length?"blocked":warnings.length?"review":"candidate";
 return{
  status,issues,warnings,frameCount:frames.length,normalizedFrameCount:validFrames.length,
  normalizationRatio:+normalizationRatio.toFixed(3),validTimestampCount:validTimes.length,
  largeGapCount:largeGaps,gapRatio:+gapRatio.toFixed(3),
  medianTorsoScale:medianScale===null?null:+medianScale.toFixed(6),
  relativeTorsoScaleMad:relativeScaleMad===null?null:+relativeScaleMad.toFixed(3),
  regionCoverage:coverage,
  limitations:["Screening thresholds are heuristic and not validated against expert ground truth.","Stable torso scale does not prove stable camera placement or anatomical accuracy.","Frames with missing landmarks remain missing; no interpolation is performed."]
 };
}
