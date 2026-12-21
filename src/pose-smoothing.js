const TAU=2*Math.PI;
const alpha=(cutoff,dt)=>{const tau=1/(TAU*cutoff);return 1/(1+tau/dt);};
/** Confidence-aware One Euro filter: less jitter at rest, responsive during movement. */
export class PoseLandmarkSmoother{
 constructor({minCutoff=1.2,beta=.03,derivativeCutoff=1}={}){
  if(!(minCutoff>0)||beta<0||!(derivativeCutoff>0))throw new RangeError("Parámetros de suavizado inválidos.");
  this.minCutoff=minCutoff;this.beta=beta;this.derivativeCutoff=derivativeCutoff;this.previous=[];this.lastTimestamp=null;
 }
 reset(){this.previous=[];this.lastTimestamp=null;}
 update(landmarks,timestampMs){
  if(!Array.isArray(landmarks)||!Number.isFinite(timestampMs))throw new TypeError("Landmarks o timestamp inválidos.");
  if(this.lastTimestamp!==null&&(timestampMs<=this.lastTimestamp||timestampMs-this.lastTimestamp>500))this.reset();
  const dt=this.lastTimestamp===null?1/30:Math.max(1/120,Math.min(.2,(timestampMs-this.lastTimestamp)/1000));
  const output=landmarks.map((point,index)=>{
   const confidence=point.visibility??point.presence??1,prior=this.previous[index];
   if(confidence<.35||![point.x,point.y,point.z??0].every(Number.isFinite))return {...point};
   if(!prior){this.previous[index]={point:{...point},derivative:{x:0,y:0,z:0}};return {...point};}
   const filtered={...point},derivative={...prior.derivative};
   for(const axis of ["x","y","z"]){
    const value=axis==="z"?(point.z??0):point[axis],previous=axis==="z"?(prior.point.z??0):prior.point[axis];
    const rawDerivative=(value-previous)/dt,da=alpha(this.derivativeCutoff,dt);
    derivative[axis]=da*rawDerivative+(1-da)*prior.derivative[axis];
    const va=alpha(this.minCutoff+this.beta*Math.abs(derivative[axis]),dt);
    filtered[axis]=va*value+(1-va)*previous;
   }
   this.previous[index]={point:filtered,derivative};return filtered;
  });
  this.lastTimestamp=timestampMs;return output;
 }
}
