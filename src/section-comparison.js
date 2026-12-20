const PHASES = new Set(["before","during","after"]);
const finite = value => Number.isFinite(value);
const median = values => { const sorted=values.filter(finite).sort((a,b)=>a-b); if(!sorted.length)return null; const m=Math.floor(sorted.length/2); return sorted.length%2?sorted[m]:(sorted[m-1]+sorted[m])/2; };
const setupSignature = setup => JSON.stringify({distanceCm:setup?.distanceCm??null,cameraHeightCm:setup?.cameraHeightCm??null,downTiltDeg:setup?.downTiltDeg??null,framing:setup?.framing??null});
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
  for(let frameIndex=0;frameIndex<sequence.frames.length;frameIndex++){
   const frame=sequence.frames[frameIndex];
   if(phase!=="all"){
    const intervalMatch=Number.isInteger(interval?.startFrame)&&Number.isInteger(interval?.endFrame)&&frameIndex>=interval.startFrame&&frameIndex<=interval.endFrame;
    if(!intervalMatch&&frame.phase?.phase!==phase)continue;
   }
   if(frame.metrics?.quality&&frame.metrics.quality!=="usable")continue;
   let frameUsed=false;
   for(const [metric,item] of Object.entries(frame.metrics?.metrics||{})){
    if(!finite(item?.value)||!finite(item?.confidence)||item.confidence<minConfidence)continue;
    (values[metric]??=[]).push(item.value);frameUsed=true;
   }
   if(frameUsed)acceptedFrames++;
  }
  const metrics=Object.fromEntries(Object.entries(values).map(([name,samples])=>[name,{median:median(samples),sampleCount:samples.length}]));
  if(!Object.keys(metrics).length){excluded++;continue;}
  groupsMap.get(key).videos.push({sequenceId:sequence.id,capturedAt:sequence.capturedAt||null,source:sequence.source||"recorded",sampleCount:acceptedFrames,metrics});
 }
 const groups=[...groupsMap.values()].filter(g=>g.videos.length).map(group=>{
  group.videos.sort((a,b)=>Date.parse(a.capturedAt||0)-Date.parse(b.capturedAt||0));
  const names=[...new Set(group.videos.flatMap(v=>Object.keys(v.metrics)))].filter(name=>group.videos.filter(v=>finite(v.metrics[name]?.median)).length>=2);
  const metrics=names.map(name=>{const values=group.videos.map(v=>v.metrics[name]?.median).filter(finite);return{name,videoCount:values.length,min:Math.min(...values),max:Math.max(...values),median:median(values),range:Math.max(...values)-Math.min(...values),videos:group.videos.filter(v=>finite(v.metrics[name]?.median)).map(v=>({sequenceId:v.sequenceId,value:v.metrics[name].median,sampleCount:v.metrics[name].sampleCount}))};});
  return {...group,metrics};
 }).filter(group=>group.metrics.length>0);
 return {status:groups.length?"ready":"insufficient-data",groups,excluded,phase,minConfidence};
}
export const SECTION_METRIC_LABELS={leftElbowAngle:"Ángulo codo izquierdo",rightElbowAngle:"Ángulo codo derecho",leftShoulderAngle:"Ángulo hombro izquierdo",rightShoulderAngle:"Ángulo hombro derecho",shoulderLineTilt:"Inclinación de hombros",eyeLineTilt:"Inclinación ocular",headTiltRelativeToShoulders:"Inclinación cabeza-hombros",headPitchAngle:"Inclinación adelante/atrás cabeza",headForwardOffset:"Adelantamiento de cabeza",leftWristToEyeDistance:"Distancia muñeca-ojo izquierda",rightWristToEyeDistance:"Distancia muñeca-ojo derecha",leftWristHeight:"Altura muñeca izquierda",rightWristHeight:"Altura muñeca derecha",shoulderHeightDifference:"Diferencia altura hombros",wristHeightDifference:"Diferencia altura muñecas"};