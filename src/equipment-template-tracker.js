const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
function grayPatch(data,width,height,box,size=24){
 const x1=Math.round(box.x1*width),y1=Math.round(box.y1*height),x2=Math.round(box.x2*width),y2=Math.round(box.y2*height);
 const values=new Float32Array(size*size);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const sx=clamp(Math.round(x1+(x+.5)*(x2-x1)/size),0,width-1),sy=clamp(Math.round(y1+(y+.5)*(y2-y1)/size),0,height-1),i=(sy*width+sx)*4;
  values[y*size+x]=.299*data[i]+.587*data[i+1]+.114*data[i+2];
 }
 return values;
}
function correlation(a,b){
 let ma=0,mb=0;for(let i=0;i<a.length;i++){ma+=a[i];mb+=b[i];}ma/=a.length;mb/=b.length;
 let numerator=0,aa=0,bb=0;for(let i=0;i<a.length;i++){const x=a[i]-ma,y=b[i]-mb;numerator+=x*y;aa+=x*x;bb+=y*y;}
 return aa>1e-6&&bb>1e-6?numerator/Math.sqrt(aa*bb):0;
}
export class EquipmentTemplateTracker{
 constructor({templateCanvas,box,searchRadius=.16,threshold=.68,patchSize=24,gridSteps=16}={}){
  if(!templateCanvas||!box||![box.x1,box.y1,box.x2,box.y2].every(Number.isFinite)||box.x2<=box.x1||box.y2<=box.y1)throw new TypeError("Se requiere un fotograma y una caja inicial válidos.");
  this.size=patchSize;this.radius=searchRadius;this.threshold=threshold;this.steps=gridSteps;
  const ctx=templateCanvas.getContext("2d",{willReadFrequently:true}),image=ctx.getImageData(0,0,templateCanvas.width,templateCanvas.height);
  this.template=grayPatch(image.data,image.width,image.height,box,patchSize);this.box={...box};
 }
 track(frameCanvas){
  const ctx=frameCanvas.getContext("2d",{willReadFrequently:true}),image=ctx.getImageData(0,0,frameCanvas.width,frameCanvas.height),w=frameCanvas.width,h=frameCanvas.height;
  const bw=this.box.x2-this.box.x1,bh=this.box.y2-this.box.y1,cx=(this.box.x1+this.box.x2)/2,cy=(this.box.y1+this.box.y2)/2;
  let best={score:-1,dx:0,dy:0};
  for(let sy=-this.steps;sy<=this.steps;sy++)for(let sx=-this.steps;sx<=this.steps;sx++){
   const dx=sx/this.steps*this.radius,dy=sy/this.steps*this.radius,x=clamp(cx+dx-bw/2,0,1-bw),y=clamp(cy+dy-bh/2,0,1-bh);
   const patch=grayPatch(image.data,w,h,{x1:x,y1:y,x2:x+bw,y2:y+bh},this.size),score=correlation(this.template,patch);
   if(score>best.score)best={score,dx:x-this.box.x1,dy:y-this.box.y1,box:{x1:x,y1:y,x2:x+bw,y2:y+bh}};
  }
  if(best.score<this.threshold)return{tracked:false,confidence:best.score,reason:"low-template-similarity",box:null};
  this.box=best.box;
  return{tracked:true,confidence:best.score,box:{...best.box},translation:{x:best.dx,y:best.dy},method:"seeded-grayscale-template-matching"};
 }
}
