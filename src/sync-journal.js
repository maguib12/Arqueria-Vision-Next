export const SYNC_ENTITY_STORES=Object.freeze(["athletes","sessions","shots","poseSequences","sequenceVideos"]);
const STORE_ID_FIELD=Object.freeze({athletes:"id",sessions:"id",shots:"id",poseSequences:"id",sequenceVideos:"sequenceId"});
export function getOrCreateDeviceId(storage,cryptoApi){
 const key="arqueria-vision-device-id";
 try{const existing=storage?.getItem(key);if(existing)return existing;}catch{}
 const id=cryptoApi?.randomUUID?.()||"device-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2);
 try{storage?.setItem(key,id);}catch{}
 return id;
}
export function createSyncChange({store,entityId,operation,changedAt=new Date().toISOString(),deviceId}){
 if(!SYNC_ENTITY_STORES.includes(store))throw new TypeError("Almacén no sincronizable.");
 if(typeof entityId!=="string"||!entityId)throw new TypeError("Identificador de entidad inválido.");
 if(!["upsert","delete"].includes(operation))throw new TypeError("Operación de sincronización inválida.");
 if(typeof deviceId!=="string"||!deviceId)throw new TypeError("Identificador de dispositivo inválido.");
 if(!Number.isFinite(Date.parse(changedAt)))throw new TypeError("Fecha de cambio inválida.");
 return{store,entityId,operation,changedAt,deviceId};
}
/** Keep only the latest event for each entity after the caller's saved cursor. */
export function coalesceSyncChanges(changes,afterChangeId=0){
 if(!Array.isArray(changes)||!Number.isSafeInteger(afterChangeId)||afterChangeId<0)throw new TypeError("Cursor o registro de cambios inválido.");
 const latest=new Map();let through=afterChangeId;
 for(const change of changes){
  if(!change||!Number.isSafeInteger(change.changeId)||change.changeId<=afterChangeId)continue;
  const valid=createSyncChange(change);through=Math.max(through,change.changeId);
  latest.set(valid.store+"|"+valid.entityId,{...valid,changeId:change.changeId});
 }
 return{changes:[...latest.values()].sort((a,b)=>a.changeId-b.changeId),after:afterChangeId,through};
}

function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==="object")return Object.fromEntries(Object.keys(value).filter(k=>value[k]!==undefined&&k!=="blob").sort().map(k=>[k,canonical(value[k])]));return value;}
function sameRecord(store,a,b){if(store==="sequenceVideos")return typeof a?.videoSha256==="string"&&a.videoSha256.length===64&&a.videoSha256===b?.videoSha256&&a.size===b.size;return JSON.stringify(canonical(a))===JSON.stringify(canonical(b));}
function rowId(store,row){return row?.[STORE_ID_FIELD[store]];}

/**
 * Check foreign-key and ownership consistency for incoming rows against a
 * combined view of local records and this delta. Only incoming rows are
 * checked, so unrelated legacy records do not block a transfer.
 */
export function validateSyncDeltaRelationships(incomingData,existingData={}){
 const stores=SYNC_ENTITY_STORES;
 const maps=Object.fromEntries(stores.map(store=>[store,new Map((existingData?.[store]||[]).map(row=>[rowId(store,row),row]))]));
 for(const store of stores)for(const row of (incomingData?.[store]||[])){
  const id=rowId(store,row);if(typeof id!=="string"||!id)throw new TypeError("Registro sin identificador en "+store+".");
  maps[store].set(id,row);
 }
 const requireRow=(store,id,label)=>{const row=maps[store].get(id);if(!row)throw new TypeError(label+" referencia un registro inexistente ("+id+").");return row;};
 const checkOwner=(row,parent,label)=>{if(row.athleteId!==undefined&&parent.athleteId!==undefined&&row.athleteId!==parent.athleteId)throw new TypeError(label+" pertenece a un arquero distinto de su referencia.");};
 for(const row of incomingData?.sessions||[]){
  if(row.athleteId!==undefined)requireRow("athletes",row.athleteId,"La sesión");
 }
 for(const row of incomingData?.shots||[]){
  if(row.athleteId!==undefined)requireRow("athletes",row.athleteId,"La flecha");
  if(row.sessionId!==undefined){const session=requireRow("sessions",row.sessionId,"La flecha");checkOwner(row,session,"La flecha");}
 }
 for(const row of incomingData?.poseSequences||[]){
  if(row.athleteId!==undefined)requireRow("athletes",row.athleteId,"La secuencia");
  if(row.sessionId!==undefined){const session=requireRow("sessions",row.sessionId,"La secuencia");checkOwner(row,session,"La secuencia");}
  if(row.shotId!==undefined&&row.shotId!==null&&row.shotId!==""){
   const shot=requireRow("shots",row.shotId,"La secuencia");
   checkOwner(row,shot,"La secuencia");
   if(row.sessionId!==undefined&&shot.sessionId!==undefined&&row.sessionId!==shot.sessionId)throw new TypeError("La secuencia y la flecha vinculada pertenecen a sesiones distintas.");
  }
 }
 for(const row of incomingData?.sequenceVideos||[]){
  if(row.sequenceId!==undefined){const sequence=requireRow("poseSequences",row.sequenceId,"El video");checkOwner(row,sequence,"El video");}
 }
 return true;
}
/** Validate a delta and plan a non-destructive, idempotent application. */
export function planSyncDeltaApply(delta,existingData,savedCursor=0,localDeviceId=""){
 if(!delta||delta.format!=="arqueria-vision-sync-delta"||delta.version!==1)throw new TypeError("El archivo no es un paquete incremental compatible.");
 if(typeof delta.deviceId!=="string"||!delta.deviceId)throw new TypeError("El paquete no identifica el dispositivo de origen.");
 if(delta.deviceId===localDeviceId)throw new TypeError("No se puede importar un paquete generado por este mismo dispositivo.");
 if(!Number.isSafeInteger(savedCursor)||savedCursor<0)throw new TypeError("Cursor local inválido.");
 const c=delta.cursor;if(!c||!Number.isSafeInteger(c.after)||!Number.isSafeInteger(c.through)||c.after<0||c.through<c.after||!Array.isArray(c.changes))throw new TypeError("El cursor del paquete es inválido.");
 const emptyPlan=()=>({additions:Object.fromEntries(SYNC_ENTITY_STORES.map(s=>[s,[]])),conflicts:[],summary:{addedCount:0,unchangedCount:0,deletedCount:0,conflictCount:0}});
 if(c.through<=savedCursor)return{...emptyPlan(),alreadyApplied:true,nextCursor:savedCursor};
 if(c.after>savedCursor)throw new Error("Faltan cambios anteriores: el paquete no continúa desde el cursor guardado.");
 if(!delta.upserts||!Array.isArray(delta.deletes))throw new TypeError("El paquete incremental está incompleto.");
 for(const store of SYNC_ENTITY_STORES)if(!Array.isArray(delta.upserts[store]))throw new TypeError("Falta la lista de cambios de "+store+".");
 const events=new Map(),eventIds=new Set();
 for(const raw of c.changes){const e=createSyncChange(raw);if(raw.deviceId!==delta.deviceId||!Number.isSafeInteger(raw.changeId)||raw.changeId<=c.after||raw.changeId>c.through||eventIds.has(raw.changeId))throw new TypeError("El historial del paquete contiene eventos inconsistentes.");eventIds.add(raw.changeId);events.set(raw.changeId,{...e,changeId:raw.changeId});}
 const payloads=new Map();
 for(const store of SYNC_ENTITY_STORES)for(const item of delta.upserts[store]){if(!item||!Number.isSafeInteger(item.changeId)||!item.record||typeof item.record!=="object"||typeof rowId(store,item.record)!=="string"||!rowId(store,item.record))throw new TypeError("Registro incremental inválido en "+store+".");if(item.deviceId!==delta.deviceId||!Number.isFinite(Date.parse(item.changedAt)))throw new TypeError("Metadatos de registro incremental inválidos.");const key=store+"|"+rowId(store,item.record);if(payloads.has(key))throw new TypeError("El paquete repite una entidad.");payloads.set(key,{...item,store,entityId:rowId(store,item.record),operation:"upsert"});}
 for(const item of delta.deletes){if(!item||!SYNC_ENTITY_STORES.includes(item.store)||typeof item.entityId!=="string"||!item.entityId||!Number.isSafeInteger(item.changeId)||item.deviceId!==delta.deviceId||!Number.isFinite(Date.parse(item.changedAt)))throw new TypeError("Eliminación incremental inválida.");const key=item.store+"|"+item.entityId;if(payloads.has(key))throw new TypeError("Una entidad aparece como alta y eliminación en el mismo paquete.");payloads.set(key,{...item,operation:"delete"});}
 for(const [key,item] of payloads){const e=events.get(item.changeId);if(!e||e.store!==item.store||e.entityId!==item.entityId||e.operation!==item.operation||e.changedAt!==item.changedAt||e.deviceId!==item.deviceId)throw new TypeError("Los registros no coinciden con el historial del paquete.");}
 const active=[...payloads.values()].filter(x=>x.changeId>savedCursor);if(active.length!==c.changes.filter(x=>x.changeId>savedCursor).length)throw new TypeError("El paquete no contiene el estado de todos los cambios del cursor.");
 const incomingRows=Object.fromEntries(SYNC_ENTITY_STORES.map(store=>[store,active.filter(item=>item.operation==="upsert"&&item.store===store).map(item=>item.record)]));
 validateSyncDeltaRelationships(incomingRows,existingData);
 const plan=emptyPlan(),maps=Object.fromEntries(SYNC_ENTITY_STORES.map(s=>[s,new Map((existingData?.[s]||[]).map(row=>[rowId(s,row),row]))]));
 for(const item of active){const current=maps[item.store].get(item.entityId);if(item.operation==="delete"){if(current)plan.conflicts.push({store:item.store,id:item.entityId,operation:"delete",reason:"local-record-exists",incoming:item});else plan.summary.unchangedCount++;}else if(!current){plan.additions[item.store].push(item.record);plan.summary.addedCount++;}else if(sameRecord(item.store,current,item.record))plan.summary.unchangedCount++;else plan.conflicts.push({store:item.store,id:item.entityId,operation:"upsert",reason:"different-local-record",incoming:item});}
 validateSyncDeltaRelationships(plan.additions,existingData);
 plan.summary.conflictCount=plan.conflicts.length;return{...plan,alreadyApplied:false,nextCursor:c.through,sourceDeviceId:delta.deviceId};
}

/** Build a compact, deterministic local view of incremental synchronization state. */
export function summarizeSyncStatus({changes=[],cursors=[],conflicts=[],deviceId}={}){
 if(typeof deviceId!=="string"||!deviceId)throw new TypeError("Identificador local de dispositivo inválido.");
 if(!Array.isArray(changes)||!Array.isArray(cursors)||!Array.isArray(conflicts))throw new TypeError("Estado de sincronización inválido.");
 const counts=Object.fromEntries(SYNC_ENTITY_STORES.map(store=>[store,0]));
 let lastChangeId=0;
 for(const change of changes){
  if(!change||!Number.isSafeInteger(change.changeId)||change.changeId<1||!SYNC_ENTITY_STORES.includes(change.store))continue;
  counts[change.store]++;lastChangeId=Math.max(lastChangeId,change.changeId);
 }
 const sources=cursors.filter(row=>row&&typeof row.deviceId==="string"&&row.deviceId&&Number.isSafeInteger(row.lastChangeId)&&row.lastChangeId>=0)
  .map(row=>({deviceId:row.deviceId,lastChangeId:row.lastChangeId,lastSyncAt:row.lastSyncAt||null}))
  .sort((a,b)=>String(b.lastSyncAt||"").localeCompare(String(a.lastSyncAt||""))||a.deviceId.localeCompare(b.deviceId));
 const unresolvedConflictCount=conflicts.filter(row=>row&&row.status!=="resolved").length;
 return{deviceId,lastChangeId,journalEventCount:changes.length,countsByStore:counts,sources,unresolvedConflictCount};
}
