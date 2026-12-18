const MIN_VISIBILITY=.45;
const visible=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.visibility??p.presence??0)>=MIN_VISIBILITY;
const mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const wrapAngle=value=>{while(value>90)value-=180;while(value< -90)value+=180;return value;};
const round=(value,digits=2)=>+value.toFixed(digits);
const lineAngle=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI;

/**
 * 2D head alignment relative to the shoulders/torso. Forward offset is only
 * estimated in a lateral view by projecting ear-to-shoulder displacement onto
 * the visible ear-to-nose direction. It is not a clinical or 3D measurement.
 */
export function analyzeHeadAlignment(points,view="lateral-left"){
 const metrics={},issues=[];
 if(!Array.isArray(points)||points.length<33)return{status:"unavailable",issues:["insufficient-landmarks"],metrics};
 const nose=points[0],leftEye=points[2],rightEye=points[5],leftEar=points[7],rightEar=points[8],leftShoulder=points[11],rightShoulder=points[12],leftHip=points[23],rightHip=points[24];
 const add=(key,value,unit,items)=>{
  if(!Number.isFinite(value)||!items.every(visible))return false;
  const confidence=round(items.reduce((sum,p)=>sum+(p.visibility??p.presence??0),0)/items.length,3);
  metrics[key]={value:round(value,3),unit,confidence};return true;
 };
 const visibleEyes=[leftEye,rightEye].filter(visible);
 if(visibleEyes.length){
  const eyeMid=visibleEyes.length===2?mid(leftEye,rightEye):visibleEyes[0];
  add("eyeHeight",eyeMid.y,"normalized-image-y",visibleEyes);
  if(visibleEyes.length===2)add("eyeLineTilt",lineAngle(leftEye,rightEye),"deg",visibleEyes);
  if(visible(leftShoulder)&&visible(rightShoulder)){
   const shoulderMid=mid(leftShoulder,rightShoulder);
   const torsoScales=[];
   if(visible(leftHip))torsoScales.push(Math.hypot(leftShoulder.x-leftHip.x,leftShoulder.y-leftHip.y));
   if(visible(rightHip))torsoScales.push(Math.hypot(rightShoulder.x-rightHip.x,rightShoulder.y-rightHip.y));
   const torsoScale=torsoScales.length?torsoScales.reduce((a,b)=>a+b,0)/torsoScales.length:0;
   if(torsoScale>.02)add("eyeHeightRelativeToShoulders",(eyeMid.y-shoulderMid.y)/torsoScale,"torso-lengths",[...visibleEyes,leftShoulder,rightShoulder,...(visible(leftHip)?[leftHip]:[]),...(visible(rightHip)?[rightHip]:[])]);
   if(visibleEyes.length===2)add("headTiltRelativeToShoulders",wrapAngle(lineAngle(leftEye,rightEye)-lineAngle(leftShoulder,rightShoulder)),"deg",[leftEye,rightEye,leftShoulder,rightShoulder]);
  }
 }
 if(view==="lateral-left"||view==="lateral-right"){
  const earCandidates=[leftEar,rightEar].filter(visible).sort((a,b)=>(b.visibility??b.presence??0)-(a.visibility??a.presence??0));
  const ear=earCandidates[0];
  const shoulder=view==="lateral-left"?leftShoulder:rightShoulder;
  const hip=view==="lateral-left"?leftHip:rightHip;
  if(visible(nose)&&visible(ear)&&visible(shoulder)&&visible(hip)){
   const torsoLength=Math.hypot(shoulder.x-hip.x,shoulder.y-hip.y);
   const faceDx=nose.x-ear.x,faceDy=nose.y-ear.y,faceLength=Math.hypot(faceDx,faceDy);
   if(torsoLength>.02&&faceLength>.015){
    const ux=faceDx/faceLength,uy=faceDy/faceLength;
    const forwardOffset=((ear.x-shoulder.x)*ux+(ear.y-shoulder.y)*uy)/torsoLength;
    add("headForwardOffset",forwardOffset,"torso-lengths",[nose,ear,shoulder,hip]);
    add("headPitchAngle",lineAngle(ear,nose),"deg",[ear,nose]);
   }else issues.push("degenerate-head-or-torso-reference");
  }else issues.push("lateral-head-landmarks-not-visible");
 }else if(view!=="frontal"){
  issues.push("forward-head-offset-requires-lateral-view");
 }
 const hasCore=!!metrics.eyeHeight&&!!metrics.eyeLineTilt;
 return{status:hasCore?"available":"partial",issues,metrics,view,
  limitations:["2D estimates depend on camera perspective, framing and landmark confidence.","Forward-head offset is a relative projection in torso-length units, available only in lateral views.","A personal neutral baseline and expert review are required before interpreting deviations as technical faults."]};
}

/** Draws eye-height, eye-line, head-axis and forward-head reference guides. */
export function drawHeadAlignmentOverlay(ctx,points,width,height,view="lateral-left",baseline=null){
 if(!ctx||!Array.isArray(points)||points.length<33)return;
 const p=points,ok=visible,xy=i=>({x:p[i].x*width,y:p[i].y*height});
 const leftEye=p[2],rightEye=p[5],nose=p[0],leftEar=p[7],rightEar=p[8];
 const leftShoulder=p[11],rightShoulder=p[12];
 const line=(a,b,color,dash=[],lineWidth=2)=>{
  if(!a||!b)return;ctx.save();ctx.strokeStyle=color;ctx.lineWidth=lineWidth;ctx.setLineDash(dash);
  ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.restore();
 };
 const dot=(a,color,r=5)=>{ctx.save();ctx.fillStyle=color;ctx.beginPath();ctx.arc(a.x,a.y,r,0,Math.PI*2);ctx.fill();ctx.restore();};
 const eyeIndices=[2,5].filter(i=>ok(p[i]));
 if(eyeIndices.length){
  const eyePoints=eyeIndices.map(xy),m={x:eyePoints.reduce((s,a)=>s+a.x,0)/eyePoints.length,y:eyePoints.reduce((s,a)=>s+a.y,0)/eyePoints.length};
  if(eyePoints.length===2)line(eyePoints[0],eyePoints[1],"#55d6e8",[],Math.max(2,width/500));
  line({x:width*.04,y:m.y},{x:width*.96,y:m.y},"#55d6e8",[10,8],Math.max(1.5,width/700));ctx.save();ctx.fillStyle="#55d6e8";ctx.font=`${Math.max(12,width/75)}px sans-serif`;ctx.fillText("ALTURA OJOS",width*.045,Math.max(16,m.y-8));ctx.restore();
  eyePoints.forEach(point=>dot(point,"#55d6e8",Math.max(3,width/250)));
  const neutralEye=baseline?.metrics?.eyeHeightRelativeToShoulders?.value;
  if(Number.isFinite(neutralEye)&&ok(leftShoulder)&&ok(rightShoulder)){
   const torsoPairs=[[p[11],p[23]],[p[12],p[24]]].filter(([shoulder,hip])=>ok(shoulder)&&ok(hip)),scales=torsoPairs.map(([shoulder,hip])=>Math.hypot(shoulder.x-hip.x,shoulder.y-hip.y)).filter(v=>v>.02);
   const torsoScale=scales.length?scales.reduce((a,b)=>a+b,0)/scales.length:0;
   const shoulderY=(leftShoulder.y+rightShoulder.y)*height/2;
   if(torsoScale>.02){const y=shoulderY+neutralEye*torsoScale*height;line({x:width*.04,y},{x:width*.96,y},"#c4a7ff",[4,8],Math.max(2,width/650));ctx.save();ctx.fillStyle="#c4a7ff";ctx.font=`${Math.max(11,width/82)}px sans-serif`;ctx.fillText("REFERENCIA NEUTRAL",width*.045,Math.max(18,y-7));ctx.restore();}
  }
  if(ok(leftShoulder)&&ok(rightShoulder)){
   const s={x:(leftShoulder.x+rightShoulder.x)*width/2,y:(leftShoulder.y+rightShoulder.y)*height/2};
   line({x:s.x,y:m.y},{x:s.x,y:s.y},"#f0c77e",[6,6],Math.max(1.5,width/700));
  }
 }
 const lateralShoulder=view==="lateral-left"?leftShoulder:rightShoulder;
 if((view==="lateral-left"||view==="lateral-right")&&ok(nose)&&ok(lateralShoulder)){
  const ears=[leftEar,rightEar].filter(ok).sort((a,b)=>(b.visibility??b.presence??0)-(a.visibility??a.presence??0));
  if(ears.length){
   const e=ears[0],n=xy(0),ear=xy(p.indexOf(e));
   const shoulder=view==="lateral-left"?xy(11):xy(12);
   line(ear,n,"#ff9b70",[],Math.max(2.5,width/450));ctx.save();ctx.fillStyle="#ff9b70";ctx.font=`${Math.max(12,width/75)}px sans-serif`;ctx.fillText("EJE CABEZA",Math.min(width-125,ear.x+8),Math.max(18,ear.y-10));ctx.restore();
   line(shoulder,ear,"#f0c77e",[7,5],Math.max(2,width/550));ctx.save();ctx.fillStyle="#f0c77e";ctx.font=`${Math.max(11,width/82)}px sans-serif`;ctx.fillText("AVANCE CABEZA",Math.min(width-145,shoulder.x+8),Math.max(18,(shoulder.y+ear.y)/2));ctx.restore();
   dot(ear,"#ff9b70",Math.max(3,width/250));
   dot(n,"#ff9b70",Math.max(3,width/250));
  }
 }
}
