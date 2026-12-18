const METRIC_RULES={
 eyeHeightRelativeToShoulders:{label:"Altura de ojos respecto al torso",unit:"torso-lengths",threshold:.04,stability:.025},
 headTiltRelativeToShoulders:{label:"Inclinación de cabeza respecto a hombros",unit:"deg",threshold:4,stability:2.5},
 headPitchAngle:{label:"Inclinación adelante/atrás",unit:"deg",threshold:4,stability:2.5},
 headForwardOffset:{label:"Adelantamiento de cabeza",unit:"torso-lengths",threshold:.04,stability:.025},
 eyeLineTilt:{label:"Inclinación de línea ocular",unit:"deg",threshold:4,stability:2.5}
};
const round=(v,d=3)=>Number(v.toFixed(d));
const median=values=>{const sorted=[...values].sort((a,b)=>a-b),m=Math.floor(sorted.length/2);return sorted.length%2?sorted[m]:(sorted[m-1]+sorted[m])/2;};
const mad=(values,center)=>median(values.map(v=>Math.abs(v-center)));
const frameMetric=(frame,key,minConfidence)=>{const item=frame?.metrics?.metrics?.[key];return item&&Number.isFinite(item.value)&&Number.isFinite(item.confidence)&&item.confidence>=minConfidence?item.value:null;};
export function headBaselineKey(bow,view){return String(bow||"unknown")+"|"+String(view||"unknown");}

/** Build a neutral reference only from an intentional, held neutral stance sample. */
export function createHeadNeutralBaseline(frames,{bow="unknown",view="unknown",minFrames=15,minConfidence=.65}={}){
 if(!Array.isArray(frames))return{status:"invalid",reason:"frames-not-array"};
 if(!["lateral-left","lateral-right","frontal"].includes(view))return{status:"unsupported-view",reason:"head-baseline-view-not-supported"};
 const keys=view==="frontal"?["eyeHeightRelativeToShoulders","headTiltRelativeToShoulders","eyeLineTilt"]:Object.keys(METRIC_RULES);
 const metrics={},unstable=[];
 for(const key of keys){
  const values=frames.map(f=>frameMetric(f,key,minConfidence)).filter(Number.isFinite);
  if(values.length<minFrames)continue;
  const center=median(values),spread=mad(values,center),rule=METRIC_RULES[key];
  metrics[key]={value:round(center),unit:rule.unit,sampleCount:values.length,mad:round(spread)};
  if(spread>rule.stability)unstable.push({metric:key,mad:round(spread),maximum:rule.stability});
 }
 const required=view==="frontal"?["eyeHeightRelativeToShoulders","headTiltRelativeToShoulders"]:["eyeHeightRelativeToShoulders","headPitchAngle","headForwardOffset"];
 const missing=required.filter(key=>!metrics[key]);
 if(missing.length)return{status:"insufficient",reason:"missing-required-head-metrics",missing,requiredFrames:minFrames};
 const usableCounts=Object.values(metrics).map(m=>m.sampleCount);
 if(!usableCounts.length)return{status:"insufficient",reason:"no-head-metrics-with-required-confidence",requiredFrames:minFrames};
 if(Math.max(...usableCounts)<minFrames)return{status:"insufficient",reason:"not-enough-confident-frames",requiredFrames:minFrames};
 if(unstable.length)return{status:"unstable",reason:"neutral-pose-varies-too-much",unstable,metrics};
 return{status:"ready",baseline:{version:1,bow,view,createdAt:new Date().toISOString(),frameCount:frames.length,minConfidence,metrics,thresholds:Object.fromEntries(keys.map(k=>[k,METRIC_RULES[k].threshold])),limitations:["Neutral reference is user-selected, not automatically judged biomechanically correct.","2D measurements depend on camera placement, framing and landmark visibility.","Compare only the same athlete, bow and camera view."]}};
}

/** Compare a live or recorded frame with a fixed athlete-specific neutral reference. */
export function compareHeadToNeutral(frame,baseline){
 if(!baseline?.metrics||!frame?.metrics?.metrics)return{status:"no-baseline",changes:[]};
 const changes=[];
 for(const [key,reference] of Object.entries(baseline.metrics)){
  const current=frameMetric(frame,key,baseline.minConfidence??.65);
  if(!Number.isFinite(current))continue;
  const delta=round(current-reference.value),limit=baseline.thresholds?.[key]??METRIC_RULES[key]?.threshold??Infinity;
  changes.push({metric:key,label:METRIC_RULES[key]?.label||key,current:round(current),reference:reference.value,delta,unit:reference.unit,threshold:limit,status:Math.abs(delta)>limit?"changed":"within-reference"});
 }
 if(!changes.length)return{status:"insufficient",changes:[]};
 return{status:changes.some(x=>x.status==="changed")?"deviation-detected":"within-reference",changes};
}
