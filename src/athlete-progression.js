const median=values=>{const a=values.filter(Number.isFinite).sort((x,y)=>x-y),m=Math.floor(a.length/2);return a.length?(a.length%2?a[m]:(a[m-1]+a[m])/2):null;};
const mad=values=>{const m=median(values);return m===null?null:median(values.filter(Number.isFinite).map(v=>Math.abs(v-m)));};
const round=value=>Number(value.toFixed(5));
const stable=value=>{if(Array.isArray(value))return value.map(stable);if(value&&typeof value==="object")return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));return value??null;};
const signature=value=>JSON.stringify(stable(value));
const BODY_METRICS=["leftElbowAngle","rightElbowAngle","leftShoulderAngle","rightShoulderAngle","shoulderLineTilt","eyeLineTilt","eyeHeightRelativeToShoulders","headTiltRelativeToShoulders","headPitchAngle","headForwardOffset","leftWristToEyeDistance","rightWristToEyeDistance","leftWristHeight","rightWristHeight","shoulderHeightDifference","wristHeightDifference"];
function summarizeSequence(sequence,minConfidence){
 const values={};
 for(const frame of sequence.frames||[]){
  if(frame.metrics?.quality&&frame.metrics.quality!=="usable")continue;
  for(const key of BODY_METRICS){
   const item=frame.metrics?.metrics?.[key];
   if(item&&Number.isFinite(item.value)&&Number.isFinite(item.confidence)&&item.confidence>=minConfidence)(values[key]??=[]).push(item.value);
  }
 }
 return Object.fromEntries(Object.entries(values).filter(([,samples])=>samples.length>=3).map(([key,samples])=>[key,{value:median(samples),sampleCount:samples.length}]));
}
function theilSenPer30Days(points){
 const slopes=[];
 for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++){
  const days=(points[j].time-points[i].time)/86400000;
  if(days>0)slopes.push((points[j].value-points[i].value)/days*30);
 }
 return median(slopes);
}
function setupIsKnown(setup){
 return !!setup&&Number.isFinite(setup.distanceCm)&&setup.distanceCm>0&&Number.isFinite(setup.cameraHeightCm)&&setup.cameraHeightCm>0&&Number.isFinite(setup.downTiltDeg)&&setup.downTiltDeg>=0&&typeof setup.framing==="string"&&setup.framing==="full-body";
}
/**
 * Descriptive within-athlete progression. One median per sequence, then one median
 * per session; sessions are never pooled across incompatible capture configurations.
 */
export function analyzeAthleteProgression(sequences,sessions,options={}){
 if(!Array.isArray(sequences)||!Array.isArray(sessions))return{status:"invalid",groups:[],excludedCount:0};
 const minConfidence=Number.isFinite(options.minConfidence)?options.minConfidence:.65;
 const minSessions=Number.isInteger(options.minSessions)?Math.max(3,options.minSessions):3;
 const minSequencesPerSession=Number.isInteger(options.minSequencesPerSession)?Math.max(1,options.minSequencesPerSession):1;
 const sessionById=new Map(sessions.filter(s=>s&&s.id&&s.athleteId).map(s=>[s.id,s]));
 const candidates=sequences.filter(s=>s&&s.id&&s.athleteId&&s.sessionId&&s.bow&&s.cameraView&&Array.isArray(s.frames)&&s.frames.length&&sessionById.has(s.sessionId)&&sessionById.get(s.sessionId).athleteId===s.athleteId);
 const roles=options.handRoleCalibration||{};
 const buckets=new Map();
 for(const seq of candidates){
  const key=[seq.athleteId,seq.bow,seq.cameraView,seq.cameraFacingMode||"unknown",signature(seq.captureSetup),signature({Left:roles.Left||null,Right:roles.Right||null}),roles.releaseStyle||"unspecified"].join("|");
  if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(seq);
 }
 const groups=[...buckets.values()].map(items=>{
  const first=items[0],setupKnown=setupIsKnown(first.captureSetup),sessionBuckets=new Map();
  for(const seq of items){
   const session=sessionById.get(seq.sessionId),time=Date.parse(session.startedAt||"");
   if(!Number.isFinite(time))continue;
   const features=summarizeSequence(seq,minConfidence);
   if(!sessionBuckets.has(session.id))sessionBuckets.set(session.id,{session,time,sequences:[]});
   sessionBuckets.get(session.id).sequences.push({sequenceId:seq.id,features});
  }
  const sessionRows=[...sessionBuckets.values()].sort((a,b)=>a.time-b.time).map(entry=>{
   const keys=[...new Set(entry.sequences.flatMap(x=>Object.keys(x.features)))];
   const metrics={};
   for(const key of keys){
    const rows=entry.sequences.map(x=>x.features[key]).filter(x=>x&&Number.isFinite(x.value));
    if(rows.length>=minSequencesPerSession)metrics[key]={median:round(median(rows.map(x=>x.value))),sequenceCount:rows.length,sampleCount:rows.reduce((n,x)=>n+x.sampleCount,0)};
   }
   return{sessionId:entry.session.id,startedAt:entry.session.startedAt,time:entry.time,sequenceCount:entry.sequences.length,metrics};
  });
  const metricKeys=[...new Set(sessionRows.flatMap(row=>Object.keys(row.metrics)))];
  const metrics=metricKeys.map(key=>{
   const points=sessionRows.filter(row=>Number.isFinite(row.metrics[key]?.median)).map(row=>({sessionId:row.sessionId,startedAt:row.startedAt,time:row.time,value:row.metrics[key].median,sequenceCount:row.metrics[key].sequenceCount,sampleCount:row.metrics[key].sampleCount}));
   const values=points.map(x=>x.value),firstPoint=points[0],lastPoint=points.at(-1),slope=points.length>=minSessions?theilSenPer30Days(points):null;
   return{key,sessionCount:points.length,median:round(median(values)),mad:round(mad(values)),first:lastPoint?round(firstPoint.value):null,last:lastPoint?round(lastPoint.value):null,delta:firstPoint&&lastPoint?round(lastPoint.value-firstPoint.value):null,slopePer30Days:slope===null?null:round(slope),perSession:points};
  }).filter(metric=>metric.sessionCount>=2);
  const eligibleSessions=sessionRows.filter(row=>row.sequenceCount>=minSequencesPerSession);
  const status=!setupKnown?"capture-setup-unconfirmed":eligibleSessions.length>=minSessions?"trend-estimable":eligibleSessions.length>=2?"two-session-change":"insufficient-sessions";
  return{athleteId:first.athleteId,bow:first.bow,cameraView:first.cameraView,cameraFacingMode:first.cameraFacingMode||"unknown",captureSetup:first.captureSetup||null,setupKnown,handRoles:{Left:roles.Left||null,Right:roles.Right||null},releaseStyle:roles.releaseStyle||"unspecified",sequenceCount:items.length,sessionCount:eligibleSessions.length,status,metrics:metrics.filter(m=>m.sessionCount>=2),sessions:sessionRows,limitations:["Cada secuencia se resume con la mediana de sus muestras confiables; cada sesión se resume con la mediana de sus secuencias, evitando que una grabación larga domine el resultado.","La pendiente usa Theil–Sen y se expresa por 30 días; solo se calcula con al menos tres sesiones fechadas.","MAD y cambios describen variación observada; no son puntuaciones, umbrales universales ni evidencia de mejora técnica.","Solo se comparan la misma modalidad, perspectiva, cámara frontal/trasera, configuración de captura, asignación de manos y tipo de liberación.","El análisis no sustituye revisión humana ni corrige cambios de arquero, fatiga, equipo, entorno o protocolo no registrados."]};
 });
 const eligible=groups.filter(g=>g.status==="trend-estimable");
 return{status:eligible.length?"ready":groups.some(g=>g.status==="capture-setup-unconfirmed")?"capture-setup-unconfirmed":groups.some(g=>g.status==="two-session-change")?"two-session-change":groups.length?"insufficient-sessions":"no-compatible-sequences",groups,eligibleGroupCount:eligible.length,minSessions,minSequencesPerSession,minConfidence,excludedCount:sequences.length-candidates.length};
}
