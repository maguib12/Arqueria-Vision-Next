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
 const intervals=phaseIntervalsFor(sequence);
 const errors=[];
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
  annotationScope:"human-authored-inclusive-frame-intervals-only",
  windows,discardedRemainder:frames.length-used,
  labelledFrameCount:windows.reduce((n,w)=>n+w.labelledFrameCount,0),
  unlabelledFrameCount:windows.reduce((n,w)=>n+w.unlabelledFrameCount,0),
  limitations:["Windows are chronological slices of original samples; no temporal resampling or interpolation is applied.","Unlabelled frames have label null and labelMask false; no phase is inferred between manual intervals.","Only normalized pose landmarks are included; hand landmarks, videos, arrow scores and estimated phases are excluded.","Window boundaries do not cross sequence, athlete, bow modality or camera perspective."]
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
