const DEFAULT_WINDOW_SIZE=32;
const DEFAULT_STRIDE=16;

function phaseIntervalsFor(sequence){
 const source=sequence?.phaseIntervals?.phases||{};
 return Object.entries(source).map(([phase,value])=>({phase,frameStart:value?.frameStart,frameEnd:value?.frameEnd}));
}

/**
 * Creates fixed-length chronological windows. No interpolation, resampling,
 * frame reordering, or cross-sequence concatenation is performed.
 */
export function buildTemporalWindows(sequence,normalized,options={}){
 const windowSize=Number.isInteger(options.windowSize)&&options.windowSize>0?options.windowSize:DEFAULT_WINDOW_SIZE;
 const stride=Number.isInteger(options.stride)&&options.stride>0?options.stride:DEFAULT_STRIDE;
 const frames=Array.isArray(sequence?.frames)?sequence.frames:[];
 const normalizedFrames=Array.isArray(normalized?.frames)?normalized.frames:[];
 const labelSource=options.labelSource||"primary";
 const adjudication=labelSource==="adjudicated"?validatePhaseAdjudication(sequence):null;
 const intervals=labelSource==="adjudicated"?Object.entries(sequence?.phaseAdjudication?.phases||{}).map(([phase,value])=>({phase,frameStart:value?.frameStart,frameEnd:value?.frameEnd})):phaseIntervalsFor(sequence);
 const errors=adjudication&&adjudication.status!=="complete"?["adjudication-not-complete"]:[];
 for(const item of intervals){
  if(!Number.isInteger(item.frameStart)||!Number.isInteger(item.frameEnd)||
   item.frameStart<0||item.frameEnd<item.frameStart||item.frameEnd>=frames.length){
   errors.push("invalid-interval:"+item.phase);
  }
 }
 const sorted=intervals.filter(x=>Number.isInteger(x.frameStart)&&Number.isInteger(x.frameEnd))
  .sort((a,b)=>a.frameStart-b.frameStart||a.frameEnd-b.frameEnd);
 for(let i=1;i<sorted.length;i++){
  if(sorted[i].frameStart<=sorted[i-1].frameEnd)errors.push("overlapping-intervals:"+sorted[i-1].phase+":"+sorted[i].phase);
 }
 if(errors.length)return{status:"blocked",errors,windows:[],windowSize,stride,discardedRemainder:frames.length};
 const labels=frames.map((_,index)=>{
  const matches=intervals.filter(x=>index>=x.frameStart&&index<=x.frameEnd);
  return matches.length===1?matches[0].phase:null;
 });
 const windows=[];
 let start=0;
 while(start+windowSize<=frames.length){
  const end=start+windowSize;
  const windowFrames=frames.slice(start,end).map((frame,offset)=>{
   const frameIndex=start+offset;
   const norm=normalizedFrames[frameIndex];
   const points=norm?.status==="normalized"?norm.landmarks:Array.from({length:33},()=>null);
   return{
    frameIndex,
    timestampMs:Number.isFinite(frame?.timestampMs)?frame.timestampMs:null,
    videoTimeMs:Number.isFinite(frame?.videoTimeMs)?frame.videoTimeMs:null,
    landmarks:points,
    landmarkMask:points.map(point=>!!point),
    landmarkVisibility:points.map(point=>point?.visibility??point?.presence??null),
    label:labels[frameIndex],
    labelMask:labels[frameIndex]!==null
   };
  });
  windows.push({
   windowIndex:windows.length,frameStart:start,frameEnd:end-1,
   frames:windowFrames,
   labelledFrameCount:windowFrames.filter(frame=>frame.labelMask).length,
   unlabelledFrameCount:windowFrames.filter(frame=>!frame.labelMask).length
  });
  start+=stride;
 }
 const used=windows.length?Math.min(frames.length,windows[windows.length-1].frameEnd+1):0;
 return{
  status:windows.length?"ready":"insufficient-frames",windowSize,stride,
  sequence:{id:sequence?.id||null,athleteId:sequence?.athleteId||null,bow:sequence?.bow||null,cameraView:sequence?.cameraView||"unknown",sessionId:sequence?.sessionId||null},
  annotationScope:labelSource==="adjudicated"?"coach-approved-inclusive-frame-intervals-only":"primary-annotator-raw-inclusive-frame-intervals-only",
  labelSource,
  windows,discardedRemainder:frames.length-used,
  labelledFrameCount:windows.reduce((n,w)=>n+w.labelledFrameCount,0),
  unlabelledFrameCount:windows.reduce((n,w)=>n+w.unlabelledFrameCount,0),
  limitations:["Windows are chronological slices of original samples; no temporal resampling or interpolation is applied.","Unlabelled frames have label null and labelMask false; no phase is inferred between approved intervals.","Only normalized pose landmarks are included; hand landmarks, videos, arrow scores and estimated phases are excluded.","Window boundaries do not cross sequence, athlete, bow modality or camera perspective.",labelSource==="adjudicated"?"Labels come only from explicit coach adjudication; raw annotator intervals are not used as fallback.":"Primary annotator intervals are raw review data and are not adjudicated ground truth."]
 };
}

export function summarizeTemporalWindows(results){
 const ready=results.filter(item=>item.status==="ready");
 const windows=ready.flatMap(item=>item.windows);
 const phaseCounts={};
 windows.forEach(window=>window.frames.forEach(frame=>{if(frame.labelMask)phaseCounts[frame.label]=(phaseCounts[frame.label]||0)+1;}));
 return{
  sequenceCount:ready.length,windowCount:windows.length,
  frameCount:windows.length* (results[0]?.windowSize||DEFAULT_WINDOW_SIZE),
  labelledFrames:windows.reduce((n,w)=>n+w.labelledFrameCount,0),
  unlabelledFrames:windows.reduce((n,w)=>n+w.unlabelledFrameCount,0),
  discardedRemainder:results.reduce((n,item)=>n+(item.discardedRemainder||0),0),
  phaseCounts
 };
}


const EXPECTED_PHASE_ORDER=["preparation","elevation","opening","anchor","aim","release","followThrough"];

/**
 * Descriptive review of manual phase intervals. Missing phases and gaps are
 * warnings because partial annotation is permitted; only malformed/overlapping
 * intervals are structural errors. No labels are changed or inferred.
 */
export function assessPhaseAnnotationConsistency(sequence){
 const frames=Array.isArray(sequence?.frames)?sequence.frames:[];
 const intervals=phaseIntervalsFor(sequence).sort((a,b)=>(a.frameStart??Infinity)-(b.frameStart??Infinity));
 const issues=[],warnings=[];
 const valid=[];
 for(const item of intervals){
  if(!Number.isInteger(item.frameStart)||!Number.isInteger(item.frameEnd)||
   item.frameStart<0||item.frameEnd<item.frameStart||item.frameEnd>=frames.length){
   issues.push("invalid-interval:"+item.phase);
  }else valid.push(item);
 }
 for(let i=1;i<valid.length;i++){
  if(valid[i].frameStart<=valid[i-1].frameEnd)issues.push("overlapping-intervals:"+valid[i-1].phase+":"+valid[i].phase);
 }
 const ordered=valid.slice().sort((a,b)=>a.frameStart-b.frameStart);
 const expectedRank=phase=>EXPECTED_PHASE_ORDER.indexOf(phase);
 const known=ordered.filter(item=>expectedRank(item.phase)>=0);
 const outOfOrder=[];
 for(let i=1;i<known.length;i++){
  if(expectedRank(known[i].phase)<expectedRank(known[i-1].phase)){
   outOfOrder.push(known[i-1].phase+"→"+known[i].phase);
  }
 }
 if(outOfOrder.length)warnings.push("phase-order-unusual");
 const present=[...new Set(valid.map(item=>item.phase))];
 const missingExpected=EXPECTED_PHASE_ORDER.filter(phase=>!present.includes(phase));
 if(missingExpected.length)warnings.push("partial-phase-coverage");
 const gaps=[];
 for(let i=1;i<ordered.length;i++){
  const gap=ordered[i].frameStart-ordered[i-1].frameEnd-1;
  if(gap>0)gaps.push({after:ordered[i-1].phase,before:ordered[i].phase,frameCount:gap,frameStart:ordered[i-1].frameEnd+1,frameEnd:ordered[i].frameStart-1});
 }
 const labelledFrames=valid.reduce((n,item)=>n+item.frameEnd-item.frameStart+1,0);
 const phaseDurations=Object.fromEntries(EXPECTED_PHASE_ORDER.filter(phase=>present.includes(phase)).map(phase=>[phase,valid.filter(item=>item.phase===phase).reduce((n,item)=>n+item.frameEnd-item.frameStart+1,0)]));
 const shortIntervals=valid.filter(item=>item.frameEnd===item.frameStart).map(item=>item.phase);
 if(shortIntervals.length)warnings.push("single-frame-phase-interval");
 if(gaps.length)warnings.push("unlabelled-gaps-between-phases");
 if(!frames.length)issues.push("empty-sequence");
 const status=issues.length?"blocked":warnings.length?"review":"candidate";
 return{
  status,issues,warnings,frameCount:frames.length,intervalCount:valid.length,
  labelledFrames,unlabelledFrames:Math.max(0,frames.length-labelledFrames),
  labelledFrameRatio:frames.length?+(labelledFrames/frames.length).toFixed(3):0,
  phaseOrder:known.map(item=>item.phase),outOfOrderTransitions:outOfOrder,
  missingExpectedPhases:missingExpected,gaps,phaseDurations,singleFrameIntervals:shortIntervals,
  limitations:["This report checks annotation structure and chronology only; it cannot determine whether the coach assigned the correct phase.","Partial annotations are allowed; missing phases and unlabelled gaps are warnings, not inferred labels.","Expected phase order is a review aid and may not represent every athlete's valid execution or recording crop."]
 };
}


/** Compares two independent sets of human-authored inclusive frame intervals. */
export function comparePhaseAnnotations(primary={},secondary={},frameCount=0){
 const phases=[...new Set([...Object.keys(primary||{}),...Object.keys(secondary||{})])];
 const details=[];
 let intersectionTotal=0,unionTotal=0,comparedFrames=0,matchingFrames=0;
 for(const phase of phases){
  const a=primary?.[phase],b=secondary?.[phase];
  const valid=x=>Number.isInteger(x?.frameStart)&&Number.isInteger(x?.frameEnd)&&x.frameStart>=0&&x.frameEnd>=x.frameStart&&(!frameCount||x.frameEnd<frameCount);
  const validA=valid(a),validB=valid(b);
  if(!validA||!validB){
   details.push({phase,status:validA?"missing-second":validB?"missing-primary":"invalid-or-missing",intersection:0,union:0,iou:null,startDelta:null,endDelta:null});
   continue;
  }
  const intersection=Math.max(0,Math.min(a.frameEnd,b.frameEnd)-Math.max(a.frameStart,b.frameStart)+1);
  const lenA=a.frameEnd-a.frameStart+1,lenB=b.frameEnd-b.frameStart+1;
  const union=lenA+lenB-intersection;
  const iou=union?intersection/union:0;
  const startDelta=Math.abs(a.frameStart-b.frameStart),endDelta=Math.abs(a.frameEnd-b.frameEnd);
  intersectionTotal+=intersection;unionTotal+=union;
  const lo=Math.min(a.frameStart,b.frameStart),hi=Math.max(a.frameEnd,b.frameEnd);
  comparedFrames+=hi-lo+1;
  for(let frame=lo;frame<=hi;frame++){
   const inA=frame>=a.frameStart&&frame<=a.frameEnd;
   const inB=frame>=b.frameStart&&frame<=b.frameEnd;
   if(inA===inB)matchingFrames++;
  }
  details.push({phase,status:"compared",intersection,union,iou:+iou.toFixed(4),startDelta,endDelta});
 }
 const compared=details.filter(x=>x.status==="compared");
 return{
  status:compared.length?"compared":"insufficient",
  phaseCount:phases.length,comparedPhaseCount:compared.length,
  missingOrInvalidPhaseCount:phases.length-compared.length,
  meanPhaseIoU:compared.length?+(compared.reduce((n,x)=>n+x.iou,0)/compared.length).toFixed(4):null,
  microIoU:unionTotal?+(intersectionTotal/unionTotal).toFixed(4):null,
  frameAgreement:comparedFrames?+(matchingFrames/comparedFrames).toFixed(4):null,
  phases:details,
  limitations:["IoU compares temporal overlap per phase; it is not proof that either annotator is correct.","Frame agreement is calculated over each phase's combined frame span, not as a global multi-class statistic.","Missing or invalid phase intervals are reported separately and are not treated as agreement.","No Cohen kappa or reliability certification is claimed."]
 };
}

const REQUIRED_ADJUDICATION_PHASES=["preparation","elevation","opening","anchor","aim","release","followThrough"];
const MAX_ADJUDICATION_HISTORY=50;
export function validatePhaseAdjudication(sequence){
 const record=sequence?.phaseAdjudication||{},phases=record.phases||{},frames=sequence?.frames||[],entries=Object.entries(phases),errors=[],missing=REQUIRED_ADJUDICATION_PHASES.filter(key=>!phases[key]);
 if(!String(record.approvedBy||"").trim())errors.push("missing-approver");
 if(record.decision!=="adjudicated"&&record.decision!=="consensus")errors.push("decision-not-confirmed");
 if(!entries.length)errors.push("no-approved-phases");
 const valid=[];for(const [phase,item] of entries){if(!REQUIRED_ADJUDICATION_PHASES.includes(phase))errors.push("unknown-phase:"+phase);if(!Number.isInteger(item?.frameStart)||!Number.isInteger(item?.frameEnd)||item.frameStart<0||item.frameEnd<item.frameStart||item.frameEnd>=frames.length)errors.push("invalid-interval:"+phase);else valid.push({phase,frameStart:item.frameStart,frameEnd:item.frameEnd});}
 valid.sort((a,b)=>a.frameStart-b.frameStart);for(let i=1;i<valid.length;i++)if(valid[i].frameStart<=valid[i-1].frameEnd)errors.push("overlapping-intervals:"+valid[i-1].phase+":"+valid[i].phase);
 return{status:errors.length?"blocked":missing.length?"partial":"complete",errors,missingPhases:missing,approvedPhaseCount:valid.length,requiredPhaseCount:REQUIRED_ADJUDICATION_PHASES.length,approvedBy:record.approvedBy||null,decision:record.decision||null,updatedAt:record.updatedAt||null,limitations:["Adjudication is a manual decision by the named responsible reviewer, not an automatic average or consensus algorithm.","Structural completeness does not prove biomechanical correctness or scientific validity."]};
}


/** Creates a new adjudication revision while preserving the prior decision snapshot. */
export function archiveAdjudicationRevision(previous,next){
 const prior=previous&&Object.keys(previous.phases||{}).length?{...previous,archivedAt:new Date().toISOString()}:null;
 const history=[...(previous?.history||[])];
 if(prior)history.push(prior);
 return{...next,revision:(Number(previous?.revision)||0)+1,history:history.slice(-MAX_ADJUDICATION_HISTORY)};
}
