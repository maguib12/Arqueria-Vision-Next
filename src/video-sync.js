/**
 * Checks whether stored pose timestamps and MediaRecorder video-relative times
 * describe one stable capture timeline. Thresholds are conservative screening
 * heuristics; this does not measure codec-level audiovisual synchronization.
 */
export function assessVideoPoseSynchronization(sequence,videoRecord,options={}){
 const maxOffsetDeviationMs=Number.isFinite(options.maxOffsetDeviationMs)?options.maxOffsetDeviationMs:50;
 const durationToleranceMs=Number.isFinite(options.durationToleranceMs)?options.durationToleranceMs:250;
 const issues=[],warnings=[];
 const frames=Array.isArray(sequence?.frames)?sequence.frames:[];
 if(!videoRecord){
  if(sequence?.videoPresent)return{status:"blocked",issues:["video-record-missing"],warnings,frameCount:frames.length};
  return{status:"not-applicable",issues,warnings,frameCount:frames.length};
 }
 if(!videoRecord.blob||!Number.isFinite(videoRecord.blob.size)||videoRecord.blob.size<=0)issues.push("video-blob-missing-or-empty");
 if(!frames.length)issues.push("pose-frames-empty");
 const durationMs=videoRecord.durationMs;
 if(!Number.isFinite(durationMs)||durationMs<=0)warnings.push("video-duration-unavailable");
 const paired=frames.filter(frame=>Number.isFinite(frame?.timestampMs)&&Number.isFinite(frame?.videoTimeMs));
 if(paired.length!==frames.length)warnings.push("video-pose-time-pairs-incomplete");
 if(!paired.length&&frames.length)warnings.push("video-pose-time-pairs-unavailable");
 for(let i=1;i<paired.length;i++){
  if(paired[i].timestampMs<paired[i-1].timestampMs){issues.push("pose-timestamps-not-monotonic");break;}
  if(paired[i].videoTimeMs<paired[i-1].videoTimeMs){issues.push("video-times-not-monotonic");break;}
 }
 const offsets=paired.map(frame=>frame.timestampMs-frame.videoTimeMs);
 const median=values=>{
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
 };
 const medianOffsetMs=median(offsets);
 const maxOffsetDeviation=medianOffsetMs===null?null:Math.max(...offsets.map(value=>Math.abs(value-medianOffsetMs)));
 if(maxOffsetDeviation!==null&&maxOffsetDeviation>maxOffsetDeviationMs)warnings.push("pose-video-clock-offset-varies");
 const firstVideoTimeMs=paired.length?paired[0].videoTimeMs:null;
 const lastVideoTimeMs=paired.length?paired.at(-1).videoTimeMs:null;
 if(firstVideoTimeMs!==null&&firstVideoTimeMs< -5)issues.push("video-time-before-recording-start");
 if(Number.isFinite(durationMs)&&lastVideoTimeMs!==null){
  if(lastVideoTimeMs>durationMs+durationToleranceMs)issues.push("pose-timeline-exceeds-video-duration");
  else if(durationMs-lastVideoTimeMs>1000)warnings.push("video-tail-exceeds-pose-timeline");
 }
 if(paired.length<2)warnings.push("insufficient-paired-frames-to-assess-drift");
 return{
  status:issues.length?"blocked":warnings.length?"review":"clear",
  issues,warnings,frameCount:frames.length,pairedFrameCount:paired.length,
  durationMs:Number.isFinite(durationMs)?Math.round(durationMs):null,
  firstVideoTimeMs:firstVideoTimeMs===null?null:+firstVideoTimeMs.toFixed(2),
  lastVideoTimeMs:lastVideoTimeMs===null?null:+lastVideoTimeMs.toFixed(2),
  medianClockOffsetMs:medianOffsetMs===null?null:+medianOffsetMs.toFixed(2),
  maxClockOffsetDeviationMs:maxOffsetDeviation===null?null:+maxOffsetDeviation.toFixed(2),
  thresholds:{maxOffsetDeviationMs,durationToleranceMs},
  limitations:["Checks stored time metadata only; does not decode video frames or measure codec/audio synchronization.","Thresholds are screening heuristics and require validation on recorded devices and browsers."]
 };
}
