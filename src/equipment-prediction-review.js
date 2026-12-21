/**
 * Human review and evaluation helpers for real equipment-detector predictions.
 * This module never fabricates predictions; callers must supply runtime output.
 */
import {EQUIPMENT_CLASSES} from "./equipment-annotation-dataset.js";
const STATUSES=["correct","incorrect","uncertain"];
export function createEquipmentPredictionReview(prediction,{bow,reviewerId,decision,correctedClass=null,notes="",reviewedAt=new Date().toISOString()}={}){
 if(!EQUIPMENT_CLASSES[bow])throw new TypeError("Modalidad de arco no válida.");
 if(!prediction||typeof prediction.id!=="string"||!prediction.id.trim())throw new TypeError("La predicción debe tener un ID estable.");
 if(!EQUIPMENT_CLASSES[bow].includes(prediction.class))throw new TypeError("La clase predicha no pertenece a la modalidad.");
 if(!Number.isFinite(prediction.confidence)||prediction.confidence<0||prediction.confidence>1)throw new TypeError("Confianza de predicción inválida.");
 if(!STATUSES.includes(decision))throw new TypeError("Calificación no válida.");
 if(typeof reviewerId!=="string"||!reviewerId.trim())throw new TypeError("Falta el revisor.");
 if(decision==="incorrect"&&correctedClass!==null&&!EQUIPMENT_CLASSES[bow].includes(correctedClass))throw new TypeError("La clase corregida no pertenece a la modalidad.");
 return {id:prediction.id,bow,athleteId:prediction.athleteId??null,sequenceId:prediction.sequenceId??null,frameIndex:Number.isInteger(prediction.frameIndex)?prediction.frameIndex:null,
  predictedClass:prediction.class,confidence:prediction.confidence,box:prediction.box??null,decision,correctedClass:decision==="incorrect"?correctedClass:null,
  notes:String(notes).slice(0,1000),reviewerId:reviewerId.trim(),reviewedAt};
}
export function summarizeEquipmentPredictionReviews(reviews,{bow}={}){
 if(!EQUIPMENT_CLASSES[bow])throw new TypeError("Modalidad de arco no válida.");
 const rows=(reviews||[]).filter(row=>row?.bow===bow&&STATUSES.includes(row.decision));
 const counts={correct:0,incorrect:0,uncertain:0};for(const row of rows)counts[row.decision]++;
 const decisive=counts.correct+counts.incorrect;
 const perClass=Object.fromEntries(EQUIPMENT_CLASSES[bow].map(name=>[name,{correct:0,incorrect:0,uncertain:0,total:0}]));
 for(const row of rows){const stat=perClass[row.predictedClass];if(!stat)continue;stat[row.decision]++;stat.total++;}
 for(const stat of Object.values(perClass))stat.reviewedAccuracy=stat.correct+stat.incorrect?stat.correct/(stat.correct+stat.incorrect):null;
 return {bow,total:rows.length,counts,reviewedAccuracy:decisive?counts.correct/decisive:null,perClass,
  limitations:["La exactitud calculada describe solo predicciones calificadas por humanos; no es precisión global ni sustituye un conjunto de prueba independiente.","Las calificaciones dudosas se excluyen del cálculo de exactitud."]};
}
