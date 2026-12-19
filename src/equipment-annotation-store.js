import { EQUIPMENT_CLASSES, createEquipmentAnnotation, validateEquipmentAnnotation, buildEquipmentTrainingExport } from "./equipment-annotation-dataset.js";

const DATABASES={recurvo:"arqueria-equipment-recurvo",compuesto:"arqueria-equipment-compuesto"};
function requestResult(request){return new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("Error de IndexedDB de anotaciones."));});}
export class EquipmentAnnotationStore{
 constructor(bow){if(!DATABASES[bow])throw new TypeError("Modalidad inválida.");this.bow=bow;this.promise=null;}
 open(){if(this.promise)return this.promise;this.promise=new Promise((resolve,reject)=>{const request=indexedDB.open(DATABASES[this.bow],2);request.onupgradeneeded=()=>{const database=request.result;if(!database.objectStoreNames.contains("equipmentAnnotations")){const store=database.createObjectStore("equipmentAnnotations",{keyPath:"id"});store.createIndex("athleteId","athleteId");store.createIndex("sequenceId","sequenceId");store.createIndex("reviewStatus","reviewStatus");}};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("No se pudo abrir la base de anotaciones."));request.onblocked=()=>reject(new Error("Cierra otras pestañas antes de actualizar las anotaciones."));});return this.promise;}
 async list(athleteId){const db=await this.open(),tx=db.transaction("equipmentAnnotations","readonly");return requestResult(tx.objectStore("equipmentAnnotations").index("athleteId").getAll(athleteId));}
 async put(annotation){const validation=validateEquipmentAnnotation(annotation);if(validation.status==="blocked")throw new Error(validation.errors.join(", "));const db=await this.open(),tx=db.transaction("equipmentAnnotations","readwrite");tx.objectStore("equipmentAnnotations").put({...annotation,reviewStatus:annotation.review.status});return new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve(annotation);tx.onerror=()=>reject(tx.error||new Error("No se pudo guardar la anotación."));tx.onabort=()=>reject(tx.error||new Error("Guardado cancelado."));});}
 async delete(id){const db=await this.open(),tx=db.transaction("equipmentAnnotations","readwrite");tx.objectStore("equipmentAnnotations").delete(id);return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}
 async export({athleteId,partition}){const rows=(await this.list(athleteId)).filter(row=>row.datasetPartition===partition);return buildEquipmentTrainingExport(rows,{bow:this.bow,partition});}
}
export const EQUIPMENT_CLASS_LABELS=Object.freeze({string:"Cuerda",upperLimb:"Pala superior",lowerLimb:"Pala inferior",grip:"Empuñadura",stabilizer:"Estabilizador",sight:"Mira"});
export {EQUIPMENT_CLASSES};
