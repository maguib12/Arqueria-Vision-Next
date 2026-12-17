const PAIRS={left:{shoulder:11,elbow:13,wrist:15,hip:23,eye:2},right:{shoulder:12,elbow:14,wrist:16,hip:24,eye:5}};
const valid=(p)=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.visibility??p.presence??0)>=0.45;
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function angle(a,b,c){const u=[a.x-b.x,a.y-b.y],v=[c.x-b.x,c.y-b.y],d=Math.hypot(...u)*Math.hypot(...v);if(!d)return null;return Math.round(Math.acos(Math.max(-1,Math.min(1,(u[0]*v[0]+u[1]*v[1])/d)))*180/Math.PI*10)/10;}
function midpoint(a,b){return{x:(a.x+b.x)/2,y:(a.y+b.y)/2};}
export function calculatePoseMetrics(points){
 if(!Array.isArray(points)||points.length<33)return{quality:"insufficient",confidence:0,metrics:{}};
 const get=i=>points[i],out={},conf=[];
 const add=(key,value,unit,ids)=>{const ps=ids.map(get);if(ps.every(valid)&&value!==null&&Number.isFinite(value)){out[key]={value,unit,confidence:+(ps.reduce((s,p)=>s+(p.visibility??p.presence??0),0)/ps.length).toFixed(2)};conf.push(out[key].confidence);}};
 for(const [side,idx] of Object.entries(PAIRS)){
  add(`${side}ElbowAngle`,angle(get(idx.shoulder),get(idx.elbow),get(idx.wrist),"deg"),"deg",[idx.shoulder,idx.elbow,idx.wrist]);
  add(`${side}ShoulderAngle`,angle(get(idx.elbow),get(idx.shoulder),get(idx.hip),"deg"),"deg",[idx.elbow,idx.shoulder,idx.hip]);
  add(`${side}WristHeight`,valid(get(idx.wrist))?+get(idx.wrist).y.toFixed(4):null,"normalized-y",[idx.wrist]);
 }
 const eyes=[get(2),get(5)],shoulders=[get(11),get(12)];
 if(eyes.every(valid)){
  const e=midpoint(...eyes);
  add("eyeHeight",+e.y.toFixed(4),"normalized-y",[2,5]);
  add("eyeLineTilt",+(Math.atan2(get(5).y-get(2).y,get(5).x-get(2).x)*180/Math.PI).toFixed(2),"deg",[2,5]);
  for(const [side,idx] of Object.entries(PAIRS)){
   const wrist=get(idx.wrist);
   if(valid(wrist)&&shoulders.every(valid)){const scale=dist(...shoulders);if(scale>0)add(`${side}WristToEyeDistance`,+(dist(wrist,e)/scale).toFixed(4),"shoulder-widths",[idx.wrist,2,5,11,12]);}
  }
 }
 if(shoulders.every(valid)){
  add("shoulderLineTilt",+(Math.atan2(get(12).y-get(11).y,get(12).x-get(11).x)*180/Math.PI).toFixed(2),"deg",[11,12]);
 }
 const confidence=conf.length?+(conf.reduce((a,b)=>a+b,0)/conf.length).toFixed(2):0;
 return{quality:confidence>=.65?"usable":confidence>0?"low-confidence":"insufficient",confidence,metrics:out,
 limitations:["2D lateral projection; no calibrated 3D measurement","Finger positions and fine hand shape require a dedicated hand model","Eye height is normalized in the image, not a physical height"]};
}
