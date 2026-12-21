import { analyzeHeadAlignment } from "./head-alignment.js";
const SIDES={left:{shoulder:11,elbow:13,wrist:15,hip:23},right:{shoulder:12,elbow:14,wrist:16,hip:24}};
const valid=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.visibility??p.presence??0)>=.45;
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const midpoint=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
function angle(a,b,c){const u=[a.x-b.x,a.y-b.y],v=[c.x-b.x,c.y-b.y],d=Math.hypot(...u)*Math.hypot(...v);if(!d)return null;return Math.round(Math.acos(Math.max(-1,Math.min(1,(u[0]*v[0]+u[1]*v[1])/d)))*1800/Math.PI)/10;}
function lineTilt(a,b){return Math.round(Math.atan2(b.y-a.y,b.x-a.x)*18000/Math.PI)/100;}
export function calculatePoseMetrics(points,view="lateral-left",{bowSide=null}={}){
 if(!Array.isArray(points)||points.length<33)return{quality:"insufficient",confidence:0,metrics:{},cameraView:view};
 const get=i=>points[i],metrics={},conf=[];
 const headAlignment=analyzeHeadAlignment(points,view);Object.assign(metrics,headAlignment.metrics);for(const item of Object.values(headAlignment.metrics))conf.push(item.confidence);
 const add=(key,value,unit,ids)=>{const ps=ids.map(get);if(ps.every(valid)&&Number.isFinite(value)){const confidence=+(ps.reduce((s,p)=>s+(p.visibility??p.presence??0),0)/ps.length).toFixed(2);metrics[key]={value,unit,confidence};conf.push(confidence);}};
 const shoulders=[get(11),get(12)],eyes=[get(2),get(5)],hips=[get(23),get(24)];
 // Image-plane pelvic and shoulder references are emitted only when the required landmarks are visible.
 if(shoulders.every(valid)){
  add("shoulderLineTilt",lineTilt(...shoulders),"deg",[11,12]);
  add("shoulderHeightDifference",Math.abs(get(11).y-get(12).y)/dist(...shoulders),"shoulder-widths",[11,12]);
 }
 if(hips.every(valid)){
  add("pelvicLineTilt",lineTilt(...hips),"deg",[23,24]);
  add("pelvicHeightDifference",Math.abs(get(23).y-get(24).y),"normalized-image-height",[23,24]);
  if(shoulders.every(valid))add("pelvicTiltRelativeToShoulders",lineTilt(...hips)-lineTilt(...shoulders),"deg",[11,12,23,24]);
  add("pelvisCenterHeight",midpoint(...hips).y,"normalized-y",[23,24]);
  if(shoulders.every(valid))add("shoulderMidpointToPelvisMidpoint",dist(midpoint(...shoulders),midpoint(...hips)),"normalized-image-distance",[11,12,23,24]);
 }
 if((bowSide==="left"||bowSide==="right")&&shoulders.every(valid)&&hips.every(valid)){
  const shoulderId=bowSide==="left"?11:12,hipId=bowSide==="left"?23:24,otherShoulderId=bowSide==="left"?12:11;
  add("bowShoulderHeight",get(shoulderId).y,"normalized-y",[shoulderId]);
  add("bowShoulderRelativeToPelvis",get(shoulderId).y-midpoint(...hips).y,"normalized-image-height",[shoulderId,23,24]);
  add("bowShoulderVsStringShoulder",get(shoulderId).y-get(otherShoulderId).y,"normalized-image-height",[shoulderId,otherShoulderId]);
  add("bowShoulderToHipDistance",dist(get(shoulderId),get(hipId)),"normalized-image-distance",[shoulderId,hipId]);
 }
 const elbow=(side,s)=>angle(get(s.shoulder),get(s.elbow),get(s.wrist));
 // Shoulder and pelvic lines are image-plane descriptors. Keep each side separate
 // so the bow-side shoulder can be reviewed without guessing anatomical laterality.
 add("leftShoulderHeight",valid(get(11))?get(11).y:NaN,"normalized-y",[11]);
 add("rightShoulderHeight",valid(get(12))?get(12).y:NaN,"normalized-y",[12]);
 add("leftShoulderToHipDistance",valid(get(11))&&valid(get(23))?dist(get(11),get(23)):NaN,"normalized-image-distance",[11,23]);
 add("rightShoulderToHipDistance",valid(get(12))&&valid(get(24))?dist(get(12),get(24)):NaN,"normalized-image-distance",[12,24]);
 if(hips.every(valid)){
  add("pelvicLineTilt",lineTilt(...hips),"deg",[23,24]);
  add("pelvicHeightDifference",Math.abs(hips[0].y-hips[1].y),"normalized-image-height",[23,24]);
  add("pelvisCenterHeight",midpoint(...hips).y,"normalized-y",[23,24]);
  const shoulderWidth=shoulders.every(valid)?dist(...shoulders):NaN;
  const torsoHeight=shoulders.every(valid)?dist(midpoint(...shoulders),midpoint(...hips)):NaN;
  if(shoulderWidth>0&&shoulders.every(valid)){
   add("leftShoulderRelativeHeight",((get(11).y-midpoint(...hips).y)/shoulderWidth),"shoulder-widths",[11,23,24]);
   add("rightShoulderRelativeHeight",((get(12).y-midpoint(...hips).y)/shoulderWidth),"shoulder-widths",[12,23,24]);
   add("shoulderHeightDifference",Math.abs(get(11).y-get(12).y)/shoulderWidth,"shoulder-widths",[11,12]);
  }
  if(torsoHeight>0&&shoulders.every(valid)){
   add("shoulderMidpointToPelvisHeight",((midpoint(...shoulders).y-midpoint(...hips).y)/torsoHeight),"torso-lengths",[11,12,23,24]);
  }
  if(shoulderWidth>0)add("pelvicTiltRelativeToShoulders",lineTilt(...hips)-lineTilt(...shoulders),"deg",[11,12,23,24]);
  if((bowSide==="left"||bowSide==="right")&&shoulders.every(valid)){
   const bowId=bowSide==="left"?11:12,otherId=bowSide==="left"?12:11;
   add("bowShoulderElevationVsStringShoulder",(get(otherId).y-get(bowId).y)/shoulderWidth,"shoulder-widths",[bowId,otherId]);
   if(torsoHeight>0)add("bowShoulderHeightRelativeToPelvis",(get(bowId).y-midpoint(...hips).y)/torsoHeight,"torso-lengths",[bowId,23,24,11,12]);
  }
 }
 if(view==="lateral-left"||view==="lateral-right"){
  const side=view==="lateral-left"?"left":"right",s=SIDES[side];
  add(`${side}ElbowAngle`,elbow(side,s),"deg",[s.shoulder,s.elbow,s.wrist]);
  add(`${side}ShoulderAngle`,angle(get(s.elbow),get(s.shoulder),get(s.hip)),"deg",[s.elbow,s.shoulder,s.hip]);
  add(`${side}WristHeight`,valid(get(s.wrist))?+get(s.wrist).y.toFixed(4):NaN,"normalized-y",[s.wrist]);
  if(valid(eyes[0])&&valid(eyes[1])){const eye=midpoint(...eyes);const scale=dist(...shoulders);if(scale>0)add(`${side}WristToEyeDistance`,dist(get(s.wrist),eye)/scale,"shoulder-widths",[s.wrist,2,5,11,12]);add("eyeHeight",eye.y,"normalized-y",[2,5]);add("eyeLineTilt",lineTilt(...eyes),"deg",[2,5]);}
  add("shoulderLineTilt",lineTilt(...shoulders),"deg",[11,12]);
 }else if(view==="frontal"){
  for(const [side,s] of Object.entries(SIDES)){
   add(`${side}ElbowAngle`,elbow(side,s),"deg",[s.shoulder,s.elbow,s.wrist]);
   add(`${side}ShoulderAngle`,angle(get(s.elbow),get(s.shoulder),get(s.hip)),"deg",[s.elbow,s.shoulder,s.hip]);
   add(`${side}WristHeight`,valid(get(s.wrist))?get(s.wrist).y:NaN,"normalized-y",[s.wrist]);
  }
  add("shoulderLineTilt",lineTilt(...shoulders),"deg",[11,12]);
  add("shoulderHeightDifference",Math.abs(get(11).y-get(12).y),"normalized-image-height",[11,12]);
  add("leftShoulderRelativeHeight",(get(11).y-midpoint(...hips).y)/dist(...shoulders),"shoulder-widths",[11,23,24]);
  add("rightShoulderRelativeHeight",(get(12).y-midpoint(...hips).y)/dist(...shoulders),"shoulder-widths",[12,23,24]);
  add("wristHeightDifference",Math.abs(get(15).y-get(16).y),"normalized-image-height",[15,16]);
  add("eyeHeight",midpoint(...eyes).y,"normalized-y",[2,5]);
 }else{
  // Pose Landmarker is not validated for a top-down camera. Avoid presenting its 2D angles as valid overhead biomechanics.
  for(const i of [11,12,13,14,15,16,23,24])if(valid(get(i)))conf.push(get(i).visibility??get(i).presence??0);
  const coverage=conf.length/8;
  return{quality:"view-not-validated",confidence:+(conf.length?conf.reduce((a,b)=>a+b,0)/conf.length:0).toFixed(2),metrics:{},cameraView:view,
   limitations:["La vista superior requiere un modelo entrenado y validado con tomas cenitales; no se calculan ángulos con el modelo corporal actual.","No interpretar las coordenadas 2D actuales como medidas biomecánicas superiores."]};
 }
 const confidence=conf.length?+(conf.reduce((a,b)=>a+b,0)/conf.length).toFixed(2):0;
 return{quality:confidence>=.65?"usable":confidence>0?"low-confidence":"insufficient",confidence,metrics,cameraView:view,
  limitations:["Medidas 2D dependientes de perspectiva y encuadre; no equivalen a reconstrucción 3D calibrada.","Dedos, presión de agarre y contacto con cuerda requieren un modelo de manos especializado.","Altura ocular normalizada en imagen; no es altura física."]};
}
