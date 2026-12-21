const PHASES = new Set(["before","during","after"]);
const finite = value => Number.isFinite(value);
const median = values => { const sorted=values.filter(finite).sort((a,b)=>a-b); if(!sorted.length)return null; const m=Math.floor(sorted.length/2); return sorted.length%2?sorted[m]:(sorted[m-1]+sorted[m])/2; };
const setupSignature = setup => JSON.stringify({distanceCm:setup?.distanceCm??null,cameraHeightCm:setup?.cameraHeightCm??null,downTiltDeg:setup?.downTiltDeg??null,framing:setup?.framing??null});
const HAND_UNITS={thumbFlexionAngle:"deg",indexFlexionAngle:"deg",middleFlexionAngle:"deg",ringFlexionAngle:"deg",pinkyFlexionAngle:"deg",thumbIndexTipDistance:"normalized-3d-distance",indexMiddleTipDistance:"normalized-3d-distance",wristToMiddleMcpDistance:"normalized-3d-distance"};
function handFrameMetrics(frame,minConfidence){
 const result={};
 for(const hand of Array.isArray(frame?.hands)?frame.hands:[]){
  if(!finite(hand?.confidence)||hand.confidence<minConfidence)continue;
  const side=hand.handedness==="Left"?"left":hand.handedness==="Right"?"right":"unknown";
  const angles=hand.metrics?.fingerJointAngles||{};
  for(const [finger,angle] of Object.entries(angles)){
   const name=side+"Hand."+finger+"FlexionAngle";
   if(finite(angle))(result[name]??={value:angle,confidence:hand.confidence,unit:"deg"});
  }
  for(const key of ["thumbIndexTipDistance","indexMiddleTipDistance","wristToMiddleMcpDistance"]){
   const value=hand.metrics?.[key],name=side+"Hand."+key;
   if(finite(value))(result[name]??={value,confidence:hand.confidence,unit:HAND_UNITS[key]});
  }
 }
 return result;
}

/** Descriptive phase comparison; never pools athletes, modalities or camera views. */
export function buildSectionComparison(sequences, options={}) {
 if(!Array.isArray(sequences)) return {status:"invalid",groups:[],excluded:0};
 const phase=options.phase??"all",minConfidence=finite(options.minConfidence)?options.minConfidence:.65;
 if(!["all",...PHASES].includes(phase)) return {status:"invalid-phase",groups:[],excluded:sequences.length};
 const eligible=sequences.filter(s=>s&&s.id&&s.athleteId&&s.bow&&Array.isArray(s.frames)&&s.frames.length);
 const groupsMap=new Map(); let excluded=sequences.length-eligible.length;
 for(const sequence of eligible){
  const view=sequence.cameraView||"unknown",key=[sequence.bow,view,setupSignature(sequence.captureSetup)].join("|");
  if(!groupsMap.has(key))groupsMap.set(key,{bow:sequence.bow,cameraView:view,setupKnown:Number.isFinite(sequence.captureSetup?.distanceCm)&&sequence.captureSetup.distanceCm>0&&Number.isFinite(sequence.captureSetup?.cameraHeightCm)&&sequence.captureSetup.cameraHeightCm>0&&Number.isFinite(sequence.captureSetup?.downTiltDeg)&&typeof sequence.captureSetup?.framing==="string"&&sequence.captureSetup.framing==="full-body",setupSignature:setupSignature(sequence.captureSetup),videos:[]});
  const values={}; let acceptedFrames=0;
  const interval=sequence.phaseIntervals?.phases?.[phase];
  const phaseStart=interval?.frameStart??interval?.startFrame,phaseEnd=interval?.frameEnd??interval?.endFrame;
  for(let frameIndex=0;frameIndex<sequence.frames.length;frameIndex++){
   const frame=sequence.frames[frameIndex];
   if(phase!=="all"){
    const intervalMatch=Number.isInteger(phaseStart)&&Number.isInteger(phaseEnd)&&frameIndex>=phaseStart&&frameIndex<=phaseEnd;
    if(!intervalMatch&&frame.phase?.phase!==phase)continue;
   }
   if(frame.metrics?.quality&&frame.metrics.quality!=="usable")continue;
   let frameUsed=false;
   for(const [metric,item] of Object.entries({...frame.metrics?.metrics,...handFrameMetrics(frame,minConfidence)})){
    if(!finite(item?.value)||!finite(item?.confidence)||item.confidence<minConfidence)continue;
    (values[metric]??={samples:[],units:new Set()}).samples.push(item.value);
    if(typeof item.unit==="string"&&item.unit.trim())values[metric].units.add(item.unit);
    frameUsed=true;
   }
   if(frameUsed)acceptedFrames++;
  }
  const metrics=Object.fromEntries(Object.entries(values).filter(([,entry])=>entry.units.size<=1).map(([name,entry])=>[name,{median:median(entry.samples),sampleCount:entry.samples.length,unit:[...entry.units][0]||"unidad no declarada"}]));
  if(!Object.keys(metrics).length){excluded++;continue;}
  groupsMap.get(key).videos.push({sequenceId:sequence.id,capturedAt:sequence.capturedAt||null,source:sequence.source||"recorded",sampleCount:acceptedFrames,metrics});
 }
 const groups=[...groupsMap.values()].filter(g=>g.videos.length).map(group=>{
  group.videos.sort((a,b)=>Date.parse(a.capturedAt||0)-Date.parse(b.capturedAt||0));
  const names=[...new Set(group.videos.flatMap(v=>Object.keys(v.metrics)))];
  const metrics=names.map(name=>{const unitCounts=new Map();group.videos.filter(v=>finite(v.metrics[name]?.median)).forEach(v=>{const unit=v.metrics[name].unit||"unidad no declarada";unitCounts.set(unit,(unitCounts.get(unit)||0)+1);});const commonUnit=[...unitCounts].sort((a,b)=>b[1]-a[1])[0];if(!commonUnit||commonUnit[1]<2)return null;const compatible=group.videos.filter(v=>finite(v.metrics[name]?.median)&&(v.metrics[name].unit||"unidad no declarada")===commonUnit[0]);const values=compatible.map(v=>v.metrics[name].median);return{name,unit:commonUnit[0],videoCount:values.length,min:Math.min(...values),max:Math.max(...values),median:median(values),range:Math.max(...values)-Math.min(...values),videos:compatible.map(v=>({sequenceId:v.sequenceId,value:v.metrics[name].median,sampleCount:v.metrics[name].sampleCount}))};}).filter(Boolean);
  return {...group,metrics};
 }).filter(group=>group.metrics.length>0);
 return {status:groups.length?"ready":"insufficient-data",groups,excluded,phase,minConfidence};
}
export const SECTION_METRIC_LABELS={...Object.fromEntries(["Left","Right"].flatMap(side=>{const prefix=side.toLowerCase()+"Hand.";return [["thumbFlexionAngle","Flexión pulgar"],["indexFlexionAngle","Flexión índice"],["middleFlexionAngle","Flexión medio"],["ringFlexionAngle","Flexión anular"],["pinkyFlexionAngle","Flexión meñique"],["thumbIndexTipDistance","Separación pulgar–índice"],["indexMiddleTipDistance","Separación índice–medio"],["wristToMiddleMcpDistance","Distancia muñeca–MCP medio"]].map(([key,label])=>[prefix+key,side+" · "+label]);})),leftElbowAngle:"Ángulo codo izquierdo",rightElbowAngle:"Ángulo codo derecho",leftShoulderAngle:"Ángulo hombro izquierdo",rightShoulderAngle:"Ángulo hombro derecho",shoulderLineTilt:"Inclinación de hombros",eyeLineTilt:"Inclinación ocular",headTiltRelativeToShoulders:"Inclinación cabeza-hombros",headPitchAngle:"Inclinación adelante/atrás cabeza",headForwardOffset:"Adelantamiento de cabeza",leftWristToEyeDistance:"Distancia muñeca-ojo izquierda",rightWristToEyeDistance:"Distancia muñeca-ojo derecha",leftWristHeight:"Altura muñeca izquierda",rightWristHeight:"Altura muñeca derecha",shoulderHeightDifference:"Diferencia altura hombros",wristHeightDifference:"Diferencia altura muñecas"};
/** Resample each sequence to a common 0–100% phase axis; only confidence-qualified values are used. */
export function buildPhaseTrajectories(sequences, options={}) {
 const phase=options.phase??"all",minConfidence=finite(options.minConfidence)?options.minConfidence:.65,points=Number.isInteger(options.points)?Math.max(5,Math.min(101,options.points)):21;
 if(!Array.isArray(sequences)||!["all",...PHASES].includes(phase))return {status:"invalid",groups:[]};
 const groups=new Map();
 for(const seq of sequences){
  if(!seq?.id||!seq.bow||!Array.isArray(seq.frames)||!seq.frames.length)continue;
  const view=seq.cameraView||"unknown",key=[seq.bow,view,setupSignature(seq.captureSetup)].join("|");
  if(!groups.has(key))groups.set(key,{bow:seq.bow,cameraView:view,setupKnown:!!seq.captureSetup,videos:[]});
  const interval=seq.phaseIntervals?.phases?.[phase],start=phase==="all"?0:(interval?.frameStart??interval?.startFrame),end=phase==="all"?seq.frames.length-1:(interval?.frameEnd??interval?.endFrame);
  if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>=seq.frames.length)continue;
  const selected=seq.frames.slice(start,end+1),names=[...new Set(selected.flatMap(f=>[...Object.keys(f.metrics?.metrics||{}),...Object.keys(handFrameMetrics(f,minConfidence))]))];
  const curves={};
  const curveUnits={};
  for(const name of names){
   const samples=selected.map((frame,index)=>{const item=frame.metrics?.metrics?.[name]||handFrameMetrics(frame,minConfidence)[name];return finite(item?.value)&&finite(item?.confidence)&&item.confidence>=minConfidence?{x:selected.length===1?0:index/(selected.length-1),y:item.value,unit:typeof item.unit==="string"&&item.unit.trim()?item.unit:"unidad no declarada"}:null;}).filter(Boolean);
   if(samples.length<3)continue;
   const units=[...new Set(samples.map(sample=>sample.unit))];if(units.length!==1)continue;
   const curve=Array.from({length:points},(_,i)=>{const x=i/(points-1);let right=samples.findIndex(s=>s.x>=x);if(right<0)right=samples.length-1;const left=Math.max(0,right-1),a=samples[left],b=samples[right];if(a===b||b.x===a.x)return a.y;const ratio=(x-a.x)/(b.x-a.x);return a.y+(b.y-a.y)*ratio;});
   curves[name]=curve;curveUnits[name]=units[0];
  }
  if(Object.keys(curves).length)groups.get(key).videos.push({sequenceId:seq.id,capturedAt:seq.capturedAt||null,curves,curveUnits});
 }
 const result=[...groups.values()].map(group=>{group.videos.sort((a,b)=>Date.parse(a.capturedAt||0)-Date.parse(b.capturedAt||0));const names=[...new Set(group.videos.flatMap(v=>Object.keys(v.curves)))];const metrics=names.map(name=>{const unitCounts=new Map();group.videos.filter(v=>v.curves[name]).forEach(v=>unitCounts.set(v.curveUnits?.[name]||"unidad no declarada",(unitCounts.get(v.curveUnits?.[name]||"unidad no declarada")||0)+1));const commonUnit=[...unitCounts].sort((a,b)=>b[1]-a[1])[0];if(!commonUnit||commonUnit[1]<2)return null;const tracks=group.videos.filter(v=>v.curves[name]&&(v.curveUnits?.[name]||"unidad no declarada")===commonUnit[0]);if(tracks.length<2)return null;const mean=Array.from({length:points},(_,i)=>tracks.reduce((sum,v)=>sum+v.curves[name][i],0)/tracks.length);return{name,unit:commonUnit[0],videoCount:tracks.length,mean,tracks:tracks.map(v=>({sequenceId:v.sequenceId,values:v.curves[name]}))};}).filter(Boolean);return {...group,metrics};}).filter(g=>g.metrics.length);
 return {status:result.length?"ready":"insufficient-data",phase,points,groups:result};
}

/** Compare each temporal curve with an explicitly selected sequence; this measures similarity, not technique quality. */
export function buildPhaseReferenceDeviation(trajectoryGroup, metricName, referenceSequenceId) {
 const metric=trajectoryGroup?.metrics?.find(item=>item.name===metricName);
 if(!metric||!Array.isArray(metric.tracks)||typeof metricName!=="string"||!referenceSequenceId)
  return {status:"invalid",referenceSequenceId:referenceSequenceId||null,comparisons:[]};
 const reference=metric.tracks.find(track=>track.sequenceId===referenceSequenceId&&Array.isArray(track.values));
 if(!reference)return {status:"reference-unavailable",referenceSequenceId,comparisons:[]};
 const baseline=reference.values;
 const comparisons=metric.tracks.filter(track=>track.sequenceId!==referenceSequenceId&&Array.isArray(track.values)&&track.values.length===baseline.length&&track.values.length>0).map(track=>{
  const deviations=track.values.map((value,index)=>value-baseline[index]);
  const absolute=deviations.map(Math.abs);
  return {sequenceId:track.sequenceId,meanSignedDeviation:deviations.reduce((sum,value)=>sum+value,0)/deviations.length,meanAbsoluteDeviation:absolute.reduce((sum,value)=>sum+value,0)/absolute.length,maxAbsoluteDeviation:Math.max(...absolute),deviations};
 });
 return {status:comparisons.length?"ready":"insufficient-data",referenceSequenceId,metricName,comparisons};
}
