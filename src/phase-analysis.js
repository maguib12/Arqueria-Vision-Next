const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const hypot=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const angle=(a,b,c)=>{const u=[a.x-b.x,a.y-b.y],v=[c.x-b.x,c.y-b.y],d=Math.hypot(...u)*Math.hypot(...v);if(!d)return null;return Math.acos(clamp((u[0]*v[0]+u[1]*v[1])/d,-1,1))*180/Math.PI;};
export class ShotPhaseAnalyzer{
 constructor(){this.reset();}
 reset(){this.previous=null;this.state="preparation";this.stateSince=0;this.lastReleaseAt=-Infinity;this.releasePeak=0;this.lastWristSpeed=0;}
 update(frame){
  const p=frame.landmarks||[],t=frame.timestampMs||0,view=frame.cameraView;
  const get=i=>p[i],valid=i=>p[i]&&(p[i].visibility??0)>=.5;
  if(![11,12,13,14,15,16,23,24].every(valid))return{phase:"indeterminado",confidence:0,method:"heuristic-v1",reason:"Landmarks corporales insuficientes."};
  const shoulderMid={x:(get(11).x+get(12).x)/2,y:(get(11).y+get(12).y)/2};
  const wristMid={x:(get(15).x+get(16).x)/2,y:(get(15).y+get(16).y)/2};
  const shoulderWidth=hypot(get(11),get(12))||.001;
  const elbowL=angle(get(11),get(13),get(15)),elbowR=angle(get(12),get(14),get(16));
  const extension=(elbowL+elbowR)/2;
  const wristHeight=(get(15).y+get(16).y)/2;
  const armSpan=hypot(get(15),get(16))/shoulderWidth;
  const torsoSpan=hypot(get(23),get(24))/shoulderWidth;
  const handMotion=this.previous?hypot(wristMid,this.previous.wristMid)/Math.max(.01,(t-this.previous.t)/1000):0;
  const shoulderMotion=this.previous?hypot(shoulderMid,this.previous.shoulderMid)/Math.max(.01,(t-this.previous.t)/1000):0;
  const speed=handMotion/shoulderWidth;
  const deltaSpeed=Math.abs(speed-this.lastWristSpeed);
  let phase=this.state,confidence=.45,reason="Patrón postural provisional.";
  if(speed>.95&&deltaSpeed>.55&&t-this.lastReleaseAt>650){phase="suelta_candidata";confidence=.58;reason="Cambio brusco de posición de muñecas; requiere confirmar visualmente la suelta.";this.lastReleaseAt=t;}
  else if(t-this.lastReleaseAt<700){phase="follow_through";confidence=.42;reason="Movimiento posterior a una posible suelta; evento no confirmado.";}
  else if(armSpan>1.25&&extension>145&&Math.abs(wristHeight-shoulderMid.y)<.25){phase="apertura";confidence=.55;reason="Brazos separados y codos relativamente extendidos.";}
  else if(armSpan>0.75&&extension>135&&Math.abs(wristHeight-shoulderMid.y)<.16){phase="anclaje_apuntado";confidence=.48;reason="Posición de muñecas estable cerca de la línea de hombros; anclaje/apuntado no distinguibles con pose corporal sola.";}
  else if(wristHeight<shoulderMid.y-.12){phase="elevacion";confidence=.5;reason="Muñecas elevadas respecto a los hombros.";}
  else if(shoulderMotion<.04&&speed<.12){phase="preparacion";confidence=.5;reason="Postura relativamente estable antes de una transición detectable.";}
  if(view==="superior"){phase="indeterminado";confidence=0;reason="No hay segmentador validado para vista superior.";}
  if(!["suelta_candidata","follow_through"].includes(phase)&&this.state==="suelta_candidata")phase="follow_through";
  if(phase!==this.state){this.state=phase;this.stateSince=t;}
  this.previous={t,wristMid,shoulderMid};this.lastWristSpeed=speed;
  return{phase,confidence:+confidence.toFixed(2),method:"heuristic-v1",reason,features:{wristSpeedPerShoulderWidth:+speed.toFixed(3),wristAccelerationProxy:+deltaSpeed.toFixed(3),meanElbowAngle:Number.isFinite(extension)?+extension.toFixed(1):null,armSpanPerShoulderWidth:+armSpan.toFixed(3),torsoSpanPerShoulderWidth:+torsoSpan.toFixed(3)},stateDurationMs:t-this.stateSince};
 }
}
