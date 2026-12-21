import test from "node:test";
import assert from "node:assert/strict";
import { EquipmentTemplateTracker } from "../src/equipment-template-tracker.js";

function canvas(pixels,width=64,height=48){
 return {width,height,getContext(){return{getImageData(){return{data:pixels,width,height};}}}};
}
function frame(shiftX=0,shiftY=0){
 const w=64,h=48,data=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const xx=x-shiftX,yy=y-shiftY,i=(y*w+x)*4;
  const inside=xx>=18&&xx<38&&yy>=12&&yy<32;
  const value=inside?((xx*17+yy*31)%220+30):((x*3+y*5)%40);
  data[i]=value;data[i+1]=value;data[i+2]=value;data[i+3]=255;
 }
 return canvas(data,w,h);
}
test("el rastreador sigue una caja semilla mediante similitud visual",()=>{
 const seed=frame(),tracker=new EquipmentTemplateTracker({templateCanvas:seed,box:{x1:18/64,y1:12/48,x2:38/64,y2:32/48},searchRadius:.2,threshold:.5,gridSteps:16});
 const next=tracker.track(frame(4,2));
 assert.equal(next.tracked,true);
 assert.ok(Math.abs(next.box.x1-22/64)<.04);
 assert.ok(Math.abs(next.box.y1-14/48)<.04);
});
test("detiene el seguimiento cuando la similitud es insuficiente",()=>{
 const seed=frame(),tracker=new EquipmentTemplateTracker({templateCanvas:seed,box:{x1:18/64,y1:12/48,x2:38/64,y2:32/48},threshold:.99});
 const blank=canvas(new Uint8ClampedArray(64*48*4));
 const result=tracker.track(blank);
 assert.equal(result.tracked,false);
 assert.equal(result.reason,"low-template-similarity");
});
