import { EQUIPMENT_CLASSES, createEquipmentAnnotation, validateEquipmentAnnotation, buildEquipmentTrainingExport } from "./equipment-annotation-dataset.js";

const DATABASES={recurvo:"arqueria-equipment-recurvo",compuesto:"arqueria-equipment-compuesto"};
function requestResult(request){return new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("Error de IndexedDB de anotaciones."));});}
export class EquipmentAnnotationStore{
 constructor(bow){if(!DATABASES[bow])throw new TypeError("Modalidad inválida.");this.bow=bow;this.promise=null;}
 open(){if(this.promise)return this.promise;this.promise=new Promise((resolve,reject)=>{const request=indexedDB.open(DATABASES[this.bow],3);request.onupgradeneeded=()=>{const database=request.result;if(!database.objectStoreNames.contains("equipmentAnnotations")){const store=database.createObjectStore("equipmentAnnotations",{keyPath:"id"});store.createIndex("athleteId","athleteId");store.createIndex("sequenceId","sequenceId");store.createIndex("reviewStatus","reviewStatus");}
 if(!database.objectStoreNames.contains("equipmentDrafts")){const drafts=database.createObjectStore("equipmentDrafts",{keyPath:"id"});drafts.createIndex("athleteId","athleteId");drafts.createIndex("sequenceId","sequenceId");drafts.createIndex("className","className");}};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("No se pudo abrir la base de anotaciones."));request.onblocked=()=>reject(new Error("Cierra otras pestañas antes de actualizar las anotaciones."));});return this.promise;}
 async list(athleteId){const db=await this.open(),tx=db.transaction("equipmentAnnotations","readonly");return requestResult(tx.objectStore("equipmentAnnotations").index("athleteId").getAll(athleteId));}
 async put(annotation){const validation=validateEquipmentAnnotation(annotation);if(validation.status==="blocked")throw new Error(validation.errors.join(", "));const db=await this.open(),tx=db.transaction("equipmentAnnotations","readwrite");tx.objectStore("equipmentAnnotations").put({...annotation,reviewStatus:annotation.review.status});return new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve(annotation);tx.onerror=()=>reject(tx.error||new Error("No se pudo guardar la anotación."));tx.onabort=()=>reject(tx.error||new Error("Guardado cancelado."));});}
 async delete(id){const db=await this.open(),tx=db.transaction("equipmentAnnotations","readwrite");tx.objectStore("equipmentAnnotations").delete(id);return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}
 async getDraft({athleteId,sequenceId,className}){
  if(!athleteId||!sequenceId||!EQUIPMENT_CLASSES[this.bow]?.includes(className))throw new TypeError("Clave de borrador inválida.");
  const db=await this.open(),tx=db.transaction("equipmentDrafts","readonly");
  return requestResult(tx.objectStore("equipmentDrafts").get(JSON.stringify([athleteId,sequenceId,className])));
 }
 async listDrafts(athleteId,sequenceId){
  if(!athleteId||!sequenceId)throw new TypeError("Perfil y secuencia son obligatorios.");
  const db=await this.open(),tx=db.transaction("equipmentDrafts","readonly");
  return requestResult(tx.objectStore("equipmentDrafts").index("athleteId").getAll(athleteId)).then(rows=>rows.filter(row=>row.sequenceId===sequenceId));
 }
 async putDraft({athleteId,sequenceId,className,box=null,keypoints=[],annotation=null,timestampMs=null}){
  if(!athleteId||!sequenceId||!EQUIPMENT_CLASSES[this.bow]?.includes(className))throw new TypeError("Clave de borrador inválida.");
  if(box&&![box.x1,box.y1,box.x2,box.y2].every(Number.isFinite))throw new TypeError("Caja de referencia inválida.");
  if(!Array.isArray(keypoints))throw new TypeError("Los puntos deben ser una lista.");
  const row={id:JSON.stringify([athleteId,sequenceId,className]),athleteId,sequenceId,className,bow:this.bow,
   box:box?{...box}:null,keypoints:keypoints.map(point=>({...point})),annotation:annotation?{...annotation}:null,
   timestampMs:Number.isFinite(timestampMs)?timestampMs:null,updatedAt:new Date().toISOString()};
  const db=await this.open(),tx=db.transaction("equipmentDrafts","readwrite");tx.objectStore("equipmentDrafts").put(row);
  return new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve(row);tx.onerror=()=>reject(tx.error||new Error("No se pudo guardar el borrador anatómico."));tx.onabort=()=>reject(tx.error||new Error("Guardado del borrador cancelado."));});
 }
 async deleteDraft({athleteId,sequenceId,className}){
  if(!athleteId||!sequenceId||!EQUIPMENT_CLASSES[this.bow]?.includes(className))throw new TypeError("Clave de borrador inválida.");
  const db=await this.open(),tx=db.transaction("equipmentDrafts","readwrite");
  tx.objectStore("equipmentDrafts").delete(JSON.stringify([athleteId,sequenceId,className]));
  return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error("No se pudo eliminar el borrador."));});
 }
 async export({athleteId,partition}){const rows=(await this.list(athleteId)).filter(row=>row.datasetPartition===partition);return buildEquipmentTrainingExport(rows,{bow:this.bow,partition});}
}
export const EQUIPMENT_CLASS_LABELS=Object.freeze({string:"Cuerda",upperLimb:"Pala superior",lowerLimb:"Pala inferior",riser:"Cuerpo / riser",grip:"Empuñadura",arrow:"Flecha",arrowRest:"Reposaflechas",nockingPoint:"Punto de encoque",stabilizer:"Estabilizador (legado)",longStabilizer:"Estabilizador largo",sideStabilizer:"Estabilizadores laterales",upperCable:"Cable superior",lowerCable:"Cable inferior",upperCam:"Leva superior",lowerCam:"Leva inferior",sight:"Mira / scope",clicker:"Clicker",plunger:"Button / plunger",fingerTab:"Protector de dedos / tab",stringServing:"Forro de cuerda",peepSight:"Peep sight",dLoop:"D-loop",releaseAid:"Disparador mecánico",cableGuard:"Guía de cables",cableSlide:"Deslizador de cables",idlerWheel:"Rueda guía superior",limbBolt:"Perno de pala"});
export {EQUIPMENT_CLASSES};
