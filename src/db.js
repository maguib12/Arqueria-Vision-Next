import { planBackupMerge } from "./backup-merge.js";
import { createSyncChange, coalesceSyncChanges, getOrCreateDeviceId, planSyncDeltaApply, summarizeSyncStatus } from "./sync-journal.js";
const DB_NAME="arqueria-vision-next", DB_VERSION=5;
const STORES=["athletes","sessions","shots","poseSequences","sequenceVideos"];
function requestResult(r){return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||new Error("Error de IndexedDB"));});}
function currentDeviceId(){let storage;try{storage=globalThis.localStorage;}catch{}return getOrCreateDeviceId(storage,globalThis.crypto);}
function recordSyncChange(transaction,store,entityId,operation){transaction.objectStore("syncChanges").add(createSyncChange({store,entityId,operation,deviceId:currentDeviceId()}));}
const entityId=(store,row)=>store==="sequenceVideos"?row.sequenceId:row.id;
function blobToDataUrl(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error||Error("No se pudo leer el video para la copia."));reader.readAsDataURL(blob);});}
async function dataUrlToBlob(value){const response=await fetch(value);return response.blob();}
async function serializeBackupValue(value){
 if(value instanceof Blob){const dataUrl=await blobToDataUrl(value);return{__arqueriaBinary:"blob",type:value.type||"application/octet-stream",dataUrl};}
 if(Array.isArray(value))return Promise.all(value.map(serializeBackupValue));
 if(value&&typeof value==="object"){
  if(value instanceof Date)return value.toISOString();
  const output={};for(const [key,item] of Object.entries(value))output[key]=await serializeBackupValue(item);return output;
 }
 return value;
}
async function deserializeBackupValue(value){
 if(Array.isArray(value))return Promise.all(value.map(deserializeBackupValue));
 if(value&&typeof value==="object"){
  if(value.__arqueriaBinary==="blob"&&typeof value.dataUrl==="string"){const blob=await dataUrlToBlob(value.dataUrl);return new Blob([blob],{type:value.type||blob.type});}
  const output={};for(const [key,item] of Object.entries(value))output[key]=await deserializeBackupValue(item);return output;
 }
 return value;
}
function requestValue(request){return new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("No se pudo leer una base de datos adicional."));});}
async function exportAuxiliaryDatabases(){
 if(typeof indexedDB.databases!=="function")return[];
 const databases=(await indexedDB.databases()).filter(item=>item.name&&item.name.startsWith("arqueria-")&&item.name!=="arqueria-vision-next");
 const result=[];
 for(const item of databases){
  const database=await new Promise((resolve,reject)=>{const request=indexedDB.open(item.name);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("No se pudo abrir "+item.name));});
  try{
   const stores=[];
   for(const storeName of [...database.objectStoreNames]){
    const tx=database.transaction(storeName,"readonly"),store=tx.objectStore(storeName);
    const schema={name:storeName,keyPath:store.keyPath,autoIncrement:store.autoIncrement,indexes:[...store.indexNames].map(indexName=>{const index=store.index(indexName);return{name:index.name,keyPath:index.keyPath,unique:index.unique,multiEntry:index.multiEntry};})};
    const rows=await requestValue(store.getAll());
    stores.push({...schema,records:await Promise.all(rows.map(serializeBackupValue))});
   }
   result.push({name:item.name,version:database.version,stores});
  }finally{database.close();}
 }
 return result;
}
function keyFromRecord(record,keyPath){
 if(Array.isArray(keyPath))return keyPath.map(path=>path.split(".").reduce((value,key)=>value?.[key],record));
 return typeof keyPath==="string"?keyPath.split(".").reduce((value,key)=>value?.[key],record):undefined;
}
async function importAuxiliaryDatabases(databases,{replace=false}={}){
 for(const backup of databases||[]){
  if(!backup?.name?.startsWith("arqueria-")||backup.name==="arqueria-vision-next"||!Array.isArray(backup.stores))continue;
  let database=await new Promise((resolve,reject)=>{const request=indexedDB.open(backup.name);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("No se pudo abrir "+backup.name));});
  const missing=backup.stores.some(store=>!database.objectStoreNames.contains(store.name)||store.indexes?.some(index=>database.objectStoreNames.contains(store.name)&&!database.transaction(store.name).objectStore(store.name).indexNames.contains(index.name)));
  if(missing){
   const nextVersion=database.version+1;database.close();
   database=await new Promise((resolve,reject)=>{const request=indexedDB.open(backup.name,nextVersion);request.onupgradeneeded=()=>{const db=request.result;for(const store of backup.stores){let objectStore;if(!db.objectStoreNames.contains(store.name))objectStore=db.createObjectStore(store.name,{keyPath:store.keyPath??undefined,autoIncrement:!!store.autoIncrement});else objectStore=request.transaction.objectStore(store.name);for(const index of store.indexes||[])if(!objectStore.indexNames.contains(index.name))objectStore.createIndex(index.name,index.keyPath,{unique:!!index.unique,multiEntry:!!index.multiEntry});}};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("No se pudo actualizar "+backup.name));request.onblocked=()=>reject(new Error("Cierra otras pestañas antes de importar "+backup.name));});
  }
  try{
   for(const store of backup.stores){
    if(!database.objectStoreNames.contains(store.name))continue;
    const current=replace?[]:await requestValue(database.transaction(store.name,"readonly").objectStore(store.name).getAll());
    const keys=new Set(current.map(row=>JSON.stringify(keyFromRecord(row,store.keyPath))));
    const records=[];for(const raw of store.records||[]){const record=await deserializeBackupValue(raw),key=JSON.stringify(keyFromRecord(record,store.keyPath));if(replace||!keys.has(key)){records.push(record);keys.add(key);}}
    const tx=database.transaction(store.name,"readwrite"),objectStore=tx.objectStore(store.name);
    if(replace)objectStore.clear();for(const record of records)objectStore.put(record);
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error("No se pudieron importar registros de "+store.name));tx.onabort=()=>reject(tx.error||new Error("Importación cancelada en "+store.name));});
   }
  }finally{database.close();}
 }
}
export class ArcheryDB{
 constructor(){this.promise=null;}
 open(){if(this.promise)return this.promise;this.promise=new Promise((resolve,reject)=>{const r=indexedDB.open(DB_NAME,DB_VERSION);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains("syncChanges")){const s=d.createObjectStore("syncChanges",{keyPath:"changeId",autoIncrement:true});s.createIndex("changedAt","changedAt",{unique:false});s.createIndex("store","store",{unique:false});}if(!d.objectStoreNames.contains("syncCursors"))d.createObjectStore("syncCursors",{keyPath:"deviceId"});if(!d.objectStoreNames.contains("syncConflicts")){const s=d.createObjectStore("syncConflicts",{keyPath:"conflictId",autoIncrement:true});s.createIndex("sourceDeviceId","sourceDeviceId",{unique:false});s.createIndex("detectedAt","detectedAt",{unique:false});}if(!d.objectStoreNames.contains("athletes")){const s=d.createObjectStore("athletes",{keyPath:"id"});s.createIndex("name","name",{unique:false});}if(!d.objectStoreNames.contains("sessions")){const s=d.createObjectStore("sessions",{keyPath:"id"});s.createIndex("athleteId","athleteId",{unique:false});s.createIndex("startedAt","startedAt",{unique:false});}if(!d.objectStoreNames.contains("shots")){const s=d.createObjectStore("shots",{keyPath:"id"});s.createIndex("athleteId","athleteId",{unique:false});s.createIndex("sessionId","sessionId",{unique:false});}if(!d.objectStoreNames.contains("poseSequences")){const s=d.createObjectStore("poseSequences",{keyPath:"id"});s.createIndex("athleteId","athleteId",{unique:false});s.createIndex("sessionId","sessionId",{unique:false});s.createIndex("shotId","shotId",{unique:false});}if(!d.objectStoreNames.contains("sequenceVideos")){const s=d.createObjectStore("sequenceVideos",{keyPath:"sequenceId"});s.createIndex("athleteId","athleteId",{unique:false});}};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||new Error("No se pudo abrir la base local"));r.onblocked=()=>reject(new Error("Cierra otras pestañas de Arquería Visión para actualizar la base."));});return this.promise;}
 async get(n,id){const d=await this.open(),t=d.transaction(n,"readonly");return requestResult(t.objectStore(n).get(id));}
 async getAll(n){const d=await this.open(),t=d.transaction(n,"readonly");return requestResult(t.objectStore(n).getAll());}
 async put(n,v){if(!STORES.includes(n))throw new Error("Almacén no válido.");const d=await this.open(),t=d.transaction([n,"syncChanges"],"readwrite");t.objectStore(n).put(v);recordSyncChange(t,n,entityId(n,v),"upsert");return new Promise((res,rej)=>{t.oncomplete=()=>res(v);t.onerror=()=>rej(t.error||new Error("No se pudo guardar"));t.onabort=()=>rej(t.error||new Error("Guardado cancelado"));});}
 async byIndex(n,i,v){const d=await this.open(),t=d.transaction(n,"readonly");return requestResult(t.objectStore(n).index(i).getAll(v));}
 async delete(n,id){if(!STORES.includes(n))throw new Error("Almacén no válido.");const d=await this.open(),t=d.transaction([n,"syncChanges"],"readwrite");t.objectStore(n).delete(id);recordSyncChange(t,n,id,"delete");return new Promise((res,rej)=>{t.oncomplete=res;t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error||Error("Eliminación cancelada."));});}
 async exportData(){const a=await Promise.all(STORES.map(n=>this.getAll(n)));const data=Object.fromEntries(STORES.map((n,i)=>[n,a[i]]));data.sequenceVideos=await Promise.all(data.sequenceVideos.map(async v=>{if(!(v.blob instanceof Blob))throw new Error("El video de la secuencia "+v.sequenceId+" no contiene un archivo válido.");return{...v,blobDataUrl:await blobToDataUrl(v.blob),blob:undefined};}));const auxiliaryDatabases=await exportAuxiliaryDatabases();const videoBytes=data.sequenceVideos.reduce((sum,v)=>sum+Math.round((v.blobDataUrl.length||0)*.75),0);return{format:"arqueria-vision-backup",version:3,exportedAt:new Date().toISOString(),manifest:{athletes:data.athletes.length,sessions:data.sessions.length,shots:data.shots.length,sequences:data.poseSequences.length,videos:data.sequenceVideos.length,videoBytes,auxiliaryDatabases:auxiliaryDatabases.length},data,auxiliaryDatabases};}
 validateBackup(b){if(!b||b.format!=="arqueria-vision-backup"||![1,2,3].includes(b.version)||!b.data)throw Error("El archivo no es una copia válida de Arquería Visión.");for(const n of ["athletes","sessions","shots","poseSequences"]){if(!Array.isArray(b.data[n]))throw Error("La copia está incompleta: falta "+n+".");const ids=new Set();for(const x of b.data[n]){if(!x||typeof x.id!=="string"||!x.id||ids.has(x.id))throw Error("Hay registros inválidos o IDs duplicados en "+n+".");ids.add(x.id);}}if(b.version>=2&&!Array.isArray(b.data.sequenceVideos))throw Error("La copia está incompleta: faltan los videos.");if(b.version>=3&&!Array.isArray(b.auxiliaryDatabases))throw Error("La copia está incompleta: faltan las bases auxiliares de anotaciones y revisiones.");const athletes=new Set(b.data.athletes.map(x=>x.id)),sessions=new Map(b.data.sessions.map(x=>[x.id,x])),sequences=new Set(b.data.poseSequences.map(x=>x.id));for(const s of b.data.sessions)if(!athletes.has(s.athleteId))throw Error("Una sesión referencia un arquero inexistente.");for(const x of b.data.shots)if(!athletes.has(x.athleteId)||!sessions.has(x.sessionId)||sessions.get(x.sessionId).athleteId!==x.athleteId||!Number.isInteger(x.score)||x.score<0||x.score>10)throw Error("La copia contiene una flecha inconsistente.");for(const x of b.data.poseSequences)if(!athletes.has(x.athleteId)||(x.sessionId&&(!sessions.has(x.sessionId)||sessions.get(x.sessionId).athleteId!==x.athleteId))||!Array.isArray(x.frames))throw Error("La copia contiene una secuencia técnica inconsistente.");for(const v of (b.data.sequenceVideos||[]))if(!sequences.has(v.sequenceId)||!athletes.has(v.athleteId)||typeof v.blobDataUrl!=="string")throw Error("La copia contiene un video sin secuencia válida.");}
 async restoreData(b){
  this.validateBackup(b);
  const videos=await Promise.all((b.data.sequenceVideos||[]).map(async v=>({...v,blob:await dataUrlToBlob(v.blobDataUrl),blobDataUrl:undefined})));
  const [oldAthletes,oldSessions,oldShots,oldSequences,oldVideos]=await Promise.all(STORES.map(n=>this.getAll(n)));
  const oldData={athletes:oldAthletes,sessions:oldSessions,shots:oldShots,poseSequences:oldSequences,sequenceVideos:oldVideos};
  const d=await this.open();
  return new Promise((res,rej)=>{
   const t=d.transaction([...STORES,"syncChanges"],"readwrite");
   for(const n of STORES){
    const s=t.objectStore(n);s.clear();
    for(const row of oldData[n])recordSyncChange(t,n,entityId(n,row),"delete");
    const values=n==="sequenceVideos"?videos:(b.data[n]||[]);
    for(const row of values){s.put(row);recordSyncChange(t,n,entityId(n,row),"upsert");}
   }
   t.oncomplete=async()=>{try{await importAuxiliaryDatabases(b.auxiliaryDatabases,{replace:true});res(true);}catch(error){rej(error);}};t.onerror=()=>rej(t.error||Error("No se pudo restaurar la copia."));t.onabort=()=>rej(t.error||Error("Restauración cancelada."));
  });
 }
 async mergeData(b){
  this.validateBackup(b);
  const videos=await Promise.all((b.data.sequenceVideos||[]).map(async v=>({...v,blob:await dataUrlToBlob(v.blobDataUrl),blobDataUrl:undefined})));
  const [athletes,sessions,shots,poseSequences,sequenceVideos]=await Promise.all(STORES.map(n=>this.getAll(n)));
  const existing={athletes,sessions,shots,poseSequences,sequenceVideos};
  const incoming={...b.data,sequenceVideos:videos};
  const plan=planBackupMerge(existing,incoming);
  const d=await this.open();
  await new Promise((res,rej)=>{
   const t=d.transaction([...STORES,"syncChanges"],"readwrite");
   for(const n of STORES)for(const row of plan.additions[n]){t.objectStore(n).put(row);recordSyncChange(t,n,entityId(n,row),"upsert");}
   t.oncomplete=()=>res(true);t.onerror=()=>rej(t.error||Error("No se pudieron combinar los datos."));t.onabort=()=>rej(t.error||Error("Combinación cancelada."));
  });
  await importAuxiliaryDatabases(b.auxiliaryDatabases);return{...plan.summary,conflicts:plan.conflicts};
 }
 async getSyncStatus(){
  const [changes,cursors,conflicts]=await Promise.all([
   this.getAll("syncChanges"),this.getAll("syncCursors"),this.getAll("syncConflicts")
  ]);
  return summarizeSyncStatus({changes,cursors,conflicts,deviceId:currentDeviceId()});
 }
 async getSyncExportSnapshot(){
  const d=await this.open();
  const names=[...STORES,"syncChanges"];
  return new Promise((resolve,reject)=>{
   let t;
   try{t=d.transaction(names,"readonly");}catch(error){reject(error);return;}
   const snapshots={};
   for(const name of names){
    const request=t.objectStore(name).getAll();
    request.onsuccess=()=>{snapshots[name]=request.result;};
    request.onerror=()=>reject(request.error||new Error("No se pudo leer la instantánea de exportación."));
   }
   t.oncomplete=()=>resolve(snapshots);
   t.onerror=()=>reject(t.error||new Error("No se pudo completar la instantánea de exportación."));
   t.onabort=()=>reject(t.error||new Error("La lectura de exportación fue cancelada."));
  });
 }
 async exportChangesSince(afterChangeId=0){
  if(!Number.isSafeInteger(afterChangeId)||afterChangeId<0)throw new TypeError("El cursor debe ser un entero no negativo.");
  const snapshots=await this.getSyncExportSnapshot();
  const compact=coalesceSyncChanges(snapshots.syncChanges,afterChangeId);
  const maps=Object.fromEntries(STORES.map(n=>[n,new Map(snapshots[n].map(row=>[entityId(n,row),row]))]));
  const upserts=Object.fromEntries(STORES.map(n=>[n,[]])),deletes=[];
  for(const change of compact.changes){
   const row=maps[change.store].get(change.entityId);
   if(change.operation==="delete"||!row){deletes.push({store:change.store,entityId:change.entityId,changeId:change.changeId,changedAt:change.changedAt,deviceId:change.deviceId});continue;}
   const value=change.store==="sequenceVideos"?{...row,blobDataUrl:await blobToDataUrl(row.blob),blob:undefined}:row;
   upserts[change.store].push({changeId:change.changeId,changedAt:change.changedAt,deviceId:change.deviceId,record:value});
  }
  return{format:"arqueria-vision-sync-delta",version:1,deviceId:currentDeviceId(),generatedAt:new Date().toISOString(),cursor:compact,upserts,deletes};
 }

 async importSyncDelta(delta){
  const sourceDeviceId=delta?.deviceId;
  const prepared={...delta,upserts:{...delta?.upserts}};
  for(const n of STORES)prepared.upserts[n]=(delta?.upserts?.[n]||[]).map(x=>({...x}));
  for(const item of prepared.upserts.sequenceVideos){
   if(typeof item.record?.blobDataUrl!=="string"||!item.record.blobDataUrl.startsWith("data:"))throw new Error("El paquete no contiene un video codificado de forma válida.");
   const {blobDataUrl,...record}=item.record;
   item.record={...record,blob:await dataUrlToBlob(blobDataUrl)};
  }
  const d=await this.open();
  return new Promise((resolve,reject)=>{
   let settled=false,result,t;
   const fail=error=>{
    if(settled)return;
    settled=true;
    try{t.abort();}catch{}
    reject(error);
   };
   try{t=d.transaction([...STORES,"syncChanges","syncCursors","syncConflicts"],"readwrite");}
   catch(error){reject(error);return;}
   const localData={},requests=[];
   const cursorRequest=t.objectStore("syncCursors").get(sourceDeviceId);
   requests.push({request:cursorRequest,read:row=>{localData.savedCursor=row?.lastChangeId||0;}});
   for(const name of STORES){
    const request=t.objectStore(name).getAll();
    requests.push({request,read:rows=>{localData[name]=rows;}});
   }
   let remaining=requests.length;
   const prepare=()=>{
    if(--remaining!==0)return;
    try{
     const savedCursor=localData.savedCursor;
     const existing=Object.fromEntries(STORES.map(name=>[name,localData[name]]));
     const plan=planSyncDeltaApply(prepared,existing,savedCursor,currentDeviceId());
     if(plan.alreadyApplied){
      result={...plan.summary,conflicts:[],alreadyApplied:true,lastChangeId:savedCursor};
      return;
     }
     for(const name of STORES)for(const row of plan.additions[name]){
      t.objectStore(name).put(row);
      recordSyncChange(t,name,entityId(name,row),"upsert");
     }
     for(const conflict of plan.conflicts)t.objectStore("syncConflicts").add({
      sourceDeviceId,sourceChangeId:conflict.incoming.changeId,store:conflict.store,entityId:conflict.id,
      operation:conflict.operation,reason:conflict.reason,incoming:conflict.incoming,detectedAt:new Date().toISOString()
     });
     t.objectStore("syncCursors").put({deviceId:sourceDeviceId,lastChangeId:plan.nextCursor,lastSyncAt:new Date().toISOString()});
     result={...plan.summary,conflicts:plan.conflicts,alreadyApplied:false,lastChangeId:plan.nextCursor};
    }catch(error){fail(error);}
   };
   for(const item of requests){
    item.request.onsuccess=()=>{try{item.read(item.request.result);prepare();}catch(error){fail(error);}};
    item.request.onerror=()=>fail(item.request.error||Error("No se pudo leer el estado local para importar."));
   }
   t.oncomplete=()=>{if(!settled){settled=true;resolve(result);}};
   t.onerror=()=>{if(!settled){settled=true;reject(t.error||Error("No se pudo aplicar el paquete incremental."));}};
   t.onabort=()=>{if(!settled){settled=true;reject(t.error||Error("Importación incremental cancelada."));}};
  });
 }

 async listSyncConflicts(){
  const rows=await this.getAll("syncConflicts");
  return rows.filter(row=>row.status!=="resolved").sort((a,b)=>Date.parse(b.detectedAt)-Date.parse(a.detectedAt));
 }
 async resolveSyncConflict(conflictId,resolution){
  if(!Number.isSafeInteger(conflictId)||conflictId<1)throw new TypeError("Identificador de conflicto inválido.");
  if(!["keep-local","accept-remote"].includes(resolution))throw new TypeError("Resolución de conflicto no válida.");
  const d=await this.open();
  return new Promise((resolve,reject)=>{
   const t=d.transaction(["syncConflicts",...STORES,"syncChanges"],"readwrite");
   const conflicts=t.objectStore("syncConflicts"),req=conflicts.get(conflictId);
   req.onsuccess=()=>{
    const conflict=req.result;
    if(!conflict||conflict.status==="resolved"){t.abort();reject(new Error("El conflicto ya no está pendiente."));return;}
    const incoming=conflict.incoming,store=conflict.store;
    if(resolution==="accept-remote"){
     if(incoming.operation==="delete"){
      t.objectStore(store).delete(conflict.entityId);
      recordSyncChange(t,store,conflict.entityId,"delete");
     }else{
      const row=incoming.record;
      if(!row||entityId(store,row)!==conflict.entityId){t.abort();reject(new Error("El registro recibido no coincide con el conflicto."));return;}
      t.objectStore(store).put(row);
      recordSyncChange(t,store,conflict.entityId,"upsert");
     }
    }
    conflict.status="resolved";conflict.resolution=resolution;conflict.resolvedAt=new Date().toISOString();
    conflicts.put(conflict);
   };
   t.oncomplete=()=>resolve({conflictId,resolution});
   t.onerror=()=>reject(t.error||new Error("No se pudo resolver el conflicto."));
   t.onabort=()=>reject(t.error||new Error("Resolución cancelada."));
  });
 }
 async deleteAthlete(id){
  const d=await this.open();
  return new Promise((res,rej)=>{
   const t=d.transaction([...STORES,"syncChanges"],"readwrite");
   t.objectStore("athletes").delete(id);recordSyncChange(t,"athletes",id,"delete");
   for(const n of ["sessions","shots","poseSequences","sequenceVideos"]){
    const req=t.objectStore(n).index("athleteId").openCursor(IDBKeyRange.only(id));
    req.onsuccess=()=>{const cursor=req.result;if(cursor){recordSyncChange(t,n,entityId(n,cursor.value),"delete");cursor.delete();cursor.continue();}};
   }
   t.oncomplete=res;t.onerror=()=>rej(t.error||Error("No se pudo eliminar el arquero."));t.onabort=()=>rej(t.error||Error("Eliminación cancelada."));
  });
 }
}
export const db=new ArcheryDB();
