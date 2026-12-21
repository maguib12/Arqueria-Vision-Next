const LABELS={leftElbowAngle:"Ángulo codo izquierdo",rightElbowAngle:"Ángulo codo derecho",leftShoulderAngle:"Ángulo hombro izquierdo",rightShoulderAngle:"Ángulo hombro derecho",leftWristHeight:"Altura muñeca izquierda",rightWristHeight:"Altura muñeca derecha",leftWristToEyeDistance:"Distancia muñeca-ojo izquierda",rightWristToEyeDistance:"Distancia muñeca-ojo derecha",shoulderLineTilt:"Inclinación de hombros",eyeLineTilt:"Inclinación línea ocular",shoulderHeightDifference:"Diferencia altura hombros",leftShoulderHeight:"Altura hombro izquierdo (imagen)",rightShoulderHeight:"Altura hombro derecho (imagen)",leftShoulderToHipDistance:"Distancia hombro-cadera izquierda",rightShoulderToHipDistance:"Distancia hombro-cadera derecha",pelvicLineTilt:"Inclinación línea pélvica",pelvicHeightDifference:"Desnivel de caderas",pelvicTiltRelativeToShoulders:"Inclinación pelvis respecto a hombros",wristHeightDifference:"Diferencia altura muñecas"};
export function buildAthleteBaselines(sequences,{minSequences=3,minConfidence=.65}={}){
 const groups=new Map();
 for(const seq of sequences){
  const view=seq.cameraView||"unknown",bow=seq.bow||"unknown",key=bow+"|"+view;
  if(!groups.has(key))groups.set(key,{bow,view,sequences:[],metricValues:{}});
  const group=groups.get(key),perMetric={};
  for(const frame of seq.frames||[]){
   if(frame.metrics?.quality!=="usable")continue;
   for(const [name,item] of Object.entries(frame.metrics.metrics||{})){
    if(!Number.isFinite(item.value)||!Number.isFinite(item.confidence)||item.confidence<minConfidence)continue;
    (perMetric[name]??=[]).push(item.value);
   }
  }
  const sequenceMeans={};
  for(const [name,values] of Object.entries(perMetric))if(values.length)sequenceMeans[name]=values.reduce((a,b)=>a+b,0)/values.length;
  if(Object.keys(sequenceMeans).length){group.sequences.push(seq);for(const [name,value]of Object.entries(sequenceMeans))(group.metricValues[name]??=[]).push(value);}
 }
 return [...groups.values()].map(group=>{
  const metrics={};
  for(const [name,values]of Object.entries(group.metricValues)){
   const mean=values.reduce((a,b)=>a+b,0)/values.length;
   const sd=Math.sqrt(values.reduce((s,v)=>s+(v-mean)**2,0)/values.length);
   metrics[name]={label:LABELS[name]||name,mean:+mean.toFixed(3),standardDeviation:+sd.toFixed(3),sequenceCount:values.length,ready:values.length>=minSequences};
  }
  return{bow:group.bow,view:group.view,sequenceCount:group.sequences.length,metrics,ready:Object.values(metrics).some(m=>m.ready)};
 });
}
