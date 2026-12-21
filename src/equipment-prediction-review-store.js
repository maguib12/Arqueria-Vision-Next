import {createEquipmentPredictionReview,summarizeEquipmentPredictionReviews} from "./equipment-prediction-review.js";
const DB={recurvo:"arqueria-prediction-reviews-recurvo",compuesto:"arqueria-prediction-reviews-compuesto"};
export class EquipmentPredictionReviewStore{
 constructor(bow){if(!DB[bow])throw new TypeError("Modalidad inválida.");this.bow=bow;this.promise=null;}
 open(){if(this.promise)return this.promise;this.promise=new Promise((resolve,reject)=>{const req=indexedDB.open(DB[this.bow],1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains("reviews"))req.result.createObjectStore("reviews",{keyPath:"id"});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error||new Error("No se pudo abrir la base de revisiones."));});return this.promise;}
 async list(){const db=await this.open();return new Promise((resolve,reject)=>{const req=db.transaction("reviews","readonly").objectStore("reviews").getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
 async put(row){const db=await this.open();return new Promise((resolve,reject)=>{const tx=db.transaction("reviews","readwrite");tx.objectStore("reviews").put(row);tx.oncomplete=()=>resolve(row);tx.onerror=()=>reject(tx.error);});}
 async review(prediction,options){const row=createEquipmentPredictionReview(prediction,{bow:this.bow,...options});await this.put(row);return row;}
 async summary(){return summarizeEquipmentPredictionReviews(await this.list(),{bow:this.bow});}
}
