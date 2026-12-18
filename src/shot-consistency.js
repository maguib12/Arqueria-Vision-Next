import { analyzeHandRoleTimeline } from "./hand-role-analysis.js";
const median=values=>{const a=values.filter(Number.isFinite).sort((x,y)=>x-y),m=Math.floor(a.length/2);return a.length?(a.length%2?a[m]:(a[m-1]+a[m])/2):null;};
const mad=values=>{const m=median(values);return m===null?null:median(values.filter(Number.isFinite).map(v=>Math.abs(v-m)));};
const round=v=>Number(v.toFixed(4));
const stable=value=>{if(Array.isArray(value))return value.map(stable);if(value&&typeof value==="object")return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));return value??null;};
const signature=value=>JSON.stringify(stable(value));
const BODY_METRICS=["leftElbowAngle","rightElbowAngle","leftShoulderAngle","rightShoulderAngle","shoulderLineTilt","eyeLineTilt","eyeHeightRelativeToShoulders","headTiltRelativeToShoulders","headPitchAngle","headForwardOffset"];
const PHASES=[["before","before"],["during","during"],["after","after"],["preparation","preparation"],["elevation","elevation"],["opening","opening"],["anchor","anchor"],["aim","aim"],["release","release"],["followThrough","followThrough"]];
function phaseFor(frame,index,intervals){for(const[key]of PHASES){const p=intervals?.[key];if(Number.isInteger(p?.frameStart)&&Number.isInteger(p?.frameEnd)&&index>=p.frameStart&&index<=p.frameEnd)return key;}const p=frame?.phase?.phase;return({preparation:"preparation",elevacion:"elevation",apertura:"opening",anclaje_apuntado:"anchor",suelta_candidata:"release",follow_through:"followThrough"})[p]||"unknown";}
function sequenceFeatures(seq,minConfidence){const values={};for(const phase of PHASES.map(x=>x[0]))values[phase]={};const frames=seq.frames||[],intervals=seq.phaseIntervals?.phases||seq.phaseIntervals||{};
 frames.forEach((frame,index)=>{const phase=phaseFor(frame,index,intervals);if(phase==="unknown")return;for(const key of BODY_METRICS){const item=frame.metrics?.metrics?.[key];if(item&&Number.isFinite(item.value)&&Number.isFinite(item.confidence)&&item.confidence>=minConfidence)(values[phase][key]??=[]).push(item.value);}});
 const handConfig=seq.handRoleCalibration||seq.athleteHandRoleCalibration||{};
 const hand=analyzeHandRoleTimeline(frames,seq.phaseIntervals||{},{handRoles:handConfig,releaseStyle:handConfig.releaseStyle||"unspecified",minConfidence});
 for(const group of hand.groups)for(const p of group.phases)for(const [key,metric] of Object.entries(p.metrics)){if(!Number.isFinite(metric.median))continue;const feature=group.role+"."+key;(values[p.key]??={})[feature]??=[];(values[p.key][feature]).push(metric.median);}
 const summarized={};for(const[phase,metrics]of Object.entries(values)){summarized[phase]={};for(const[key,samples]of Object.entries(metrics))if(samples.length)summarized[phase][key]={value:median(samples),sampleCount:samples.length};}
 return summarized;
}
/**
 * Compare repeatability across linked shots of one athlete. Never pools incompatible
 * modality, camera view, capture setup, hand-role mapping or release style.
 */
export function compareShotConsistency(sequences,options={}){
 if(!Array.isArray(sequences))return{status:"invalid",groups:[],sequences:[]};
 const minConfidence=Number.isFinite(options.minConfidence)?options.minConfidence:.65,minShots=Number.isInteger(options.minShots)?Math.max(3,options.minShots):3;
 const candidates=sequences.filter(s=>s&&s.shotId&&Array.isArray(s.frames)&&s.frames.length&&s.bow&&s.cameraView);
 const buckets=new Map();
 for(const seq of candidates){const calibration=seq.handRoleCalibration||seq.athleteHandRoleCalibration||{},key=[seq.athleteId||"unknown",seq.bow,seq.cameraView,seq.cameraFacingMode||"unknown",signature(seq.captureSetup),signature({Left:calibration.Left||null,Right:calibration.Right||null}),calibration.releaseStyle||"unspecified"].join("|");if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(seq);}
 const groups=[...buckets.values()].map(items=>{const first=items[0],features=items.map(seq=>sequenceFeatures(seq,minConfidence)),phases=[...new Set(features.flatMap(f=>Object.keys(f)))],phaseReports=phases.map(phase=>{const keys=[...new Set(features.flatMap(f=>Object.keys(f[phase]||{})))];const metrics=keys.map(key=>{const rows=features.map((f,i)=>({shotId:items[i].shotId,sequenceId:items[i].id,...(f[phase]?.[key]||{})})).filter(x=>Number.isFinite(x.value));const vals=rows.map(x=>x.value),center=median(vals),spread=mad(vals);return{key,shotCount:rows.length,median:center===null?null:round(center),mad:spread===null?null:round(spread),min:vals.length?round(Math.min(...vals)):null,max:vals.length?round(Math.max(...vals)):null,perShot:rows.map(x=>({shotId:x.shotId,sequenceId:x.sequenceId,value:round(x.value),sampleCount:x.sampleCount}))};}).filter(x=>x.shotCount>=minShots);return{phase,metrics};}).filter(p=>p.metrics.length);
 const setupKnown=!!first.captureSetup&&["distanceCm","cameraHeightCm","downTiltDeg"].every(key=>Number.isFinite(first.captureSetup[key]))&&typeof first.captureSetup.framing==="string"&&first.captureSetup.framing!=="not-assessed";
 return{athleteId:first.athleteId,bow:first.bow,cameraView:first.cameraView,cameraFacingMode:first.cameraFacingMode||"unknown",captureSetup:first.captureSetup||null,handRoles:{Left:first.handRoleCalibration?.Left||null,Right:first.handRoleCalibration?.Right||null},releaseStyle:first.handRoleCalibration?.releaseStyle||"unspecified",shotCount:items.length,eligible:items.length>=minShots&&setupKnown,setupKnown,phases:phaseReports,sequenceIds:items.map(s=>s.id),limitations:["Cada secuencia pesa una vez: primero se resume dentro de cada secuencia y luego entre disparos.","MAD es dispersión robusta descriptiva, no un umbral de técnica correcta ni una puntuación de rendimiento.","Solo se comparan secuencias con mismo arquero, modalidad, vista, configuración de captura, asignación funcional de manos y tipo de liberación.","Las fases automáticas siguen siendo heurísticas; se recomienda usar intervalos revisados manualmente para análisis por fase."]};});
 const eligible=groups.filter(g=>g.eligible);
 return{status:eligible.length?"ready":groups.some(g=>g.shotCount>=minShots&&!g.setupKnown)?"capture-setup-unconfirmed":groups.length?"insufficient-shots":"no-compatible-sequences",groups,compatibleGroupCount:groups.length,eligibleGroupCount:eligible.length,minShots,minConfidence,excludedCount:sequences.length-candidates.length};
}
