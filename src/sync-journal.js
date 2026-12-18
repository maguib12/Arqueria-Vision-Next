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
