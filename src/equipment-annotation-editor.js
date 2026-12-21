const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
export function mapPointerToCanvas(clientX,clientY,rect,width,height){
 if(!rect||!(rect.width>0)||!(rect.height>0)||!(width>0)||!(height>0))throw new TypeError("Superficie de dibujo inválida.");
 return{x:clamp((clientX-rect.left)*width/rect.width,0,width),y:clamp((clientY-rect.top)*height/rect.height,0,height)};
}
export class EquipmentAnnotationDrafts{
 constructor(){this.items=new Map();}
 save(component,{box=null,keypoints=[],annotation=null}={}){if(!component)throw new TypeError("Componente requerido.");this.items.set(component,{box:box?{...box}:null,keypoints:keypoints.map(point=>({...point})),annotation});}
 load(component){const item=this.items.get(component);return item?{box:item.box?{...item.box}:null,keypoints:item.keypoints.map(point=>({...point})),annotation:item.annotation||null}:{box:null,keypoints:[],annotation:null};}
 clear(){this.items.clear();}
}
export function requiredEquipmentEndpoints(component){
 const map={string:["upper-tip","lower-tip"],upperLimb:["upper-tip","limb-root"],lowerLimb:["limb-root","lower-tip"],arrow:["arrow-nock","arrow-tip"],upperCable:["upper-cam-axle","cable-contact"],lowerCable:["lower-cam-axle","cable-contact"],upperCam:["upper-cam-axle","cam-center"],lowerCam:["lower-cam-axle","cam-center"]};
 return map[component]||[];
}
export function validateEquipmentEndpoints(component,keypoints=[]){
 const required=requiredEquipmentEndpoints(component),names=new Set(keypoints.map(point=>point.name));
 const missing=required.filter(name=>!names.has(name));
 return{valid:required.length?missing.length===0:keypoints.length>=2,missing};
}
