import { planBackupMerge } from "./backup-merge.js";
import { createSyncChange, coalesceSyncChanges, getOrCreateDeviceId, planSyncDeltaApply, summarizeSyncStatus } from "./sync-journal.js";
const DB_NAME="arqueria-vision-next", DB_VERSION=7;
const STORES=["athletes","sessions","shots","poseSequences","sequenceVideos"];
function requestResult(r){return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||new Error("Error de IndexedDB"));});}
function currentDeviceId(){let storage;try{storage=globalThis.localStorage;}catch{}return getOrCreateDeviceId(storage,globalThis.crypto);}
function recordSyncChange(transaction,store,entityId,operation){transaction.objectStore("syncChanges").add(createSyncChange({store,entityId,operation,deviceId:currentDeviceId()}));}
const entityId=(store,row)=>store==="sequenceVideos"?row.sequenceId:row.id;
function blobToDataUrl(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error||Error("No se pudo leer el video para la copia."));reader.readAsDataURL(blob);});}
async function dataUrlToBlob(value){if(typeof value!=="string"||!/^data:[^,]*;base64,/i.test(value))throw new Error("El video de la copia no contiene datos Base64 válidos.");const response=await fetch(value);if(!response.ok)throw new Error("No se pudieron decodificar los datos del video.");return response.blob();}
async function sha256Blob(blob){if(!globalThis.crypto?.subtle)throw new Error("Este navegador no permite verificar la integridad SHA-256 de los videos.");const digest=await globalThis.crypto.subtle.digest("SHA-256",await blob.arrayBuffer());return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,"0")).join("");}
export async function decodeSyncDeltaVideos(delta){const items=delta?.upserts?.sequenceVideos||[];const decoded=[];for(const item of items){const record=item?.record;if(typeof record?.blobDataUrl!=="string")throw new Error("El paquete incremental no contiene el archivo de video.");const blob=await dataUrlToBlob(record.blobDataUrl);if(!blob.size)throw new Error("El video incremental de la secuencia "+record.sequenceId+" está vacío.");if(Number.isFinite(record.size)&&record.size!==blob.size)throw new Error("El tamaño del video incremental "+record.sequenceId+" no coincide con el registro.");const actualHash=await sha256Blob(blob);if(record.videoSha256){if(!/^[a-f0-9]{64}$/i.test(record.videoSha256))throw new Error("La huella SHA-256 del video "+record.sequenceId+" no es válida.");if(actualHash.toLowerCase()!==record.videoSha256.toLowerCase())throw new Error("La verificación SHA-256 falló para el video de la secuencia "+record.sequenceId+".");}const {blobDataUrl,...metadata}=record;decoded.push({...item,record:{...metadata,blob,size:blob.size,videoSha256:actualHash,mimeType:metadata.mimeType||blob.type||"video/mp4"}});}return decoded;}
export async function decodeBackupVideos(backup){const records=backup.data.sequenceVideos||[];const sequences=new Map((backup.data.poseSequences||[]).map(sequence=>[sequence.id,sequence]));const decoded=[];let totalBytes=0;for(const record of records){const blob=await dataUrlToBlob(record.blobDataUrl);if(!blob.size)throw new Error("El video de la secuencia "+record.sequenceId+" está vacío en la copia.");if(Number.isFinite(record.size)&&record.size>0&&blob.size!==record.size)throw new Error("El tamaño del video "+record.sequenceId+" no coincide con el manifiesto del registro.");const sequence=sequences.get(record.sequenceId);if(!sequence||sequence.athleteId!==record.athleteId)throw new Error("El video "+record.sequenceId+" no coincide con el arquero de su secuencia.");decoded.push({...record,blob,mimeType:record.mimeType||blob.type||"video/mp4",size:blob.size,blobDataUrl:undefined});totalBytes+=blob.size;}if(backup.manifest){if(Number.isInteger(backup.manifest.videoCount)&&backup.manifest.videoCount!==decoded.length)throw new Error("La cantidad de videos no coincide con el manifiesto de la copia.");if(Number.isFinite(backup.manifest.totalVideoBytes)&&backup.manifest.totalVideoBytes!==totalBytes)throw new Error("El tamaño total de los videos no coincide con el manifiesto de la copia.");}return decoded;}
export class ArcheryDB{
 constructor(){this.promise=null;}
 open(){if(this.promise)return this.promise;this.promise=new Promise((resolve,reject)=>{const r=indexedDB.open(DB_NAME,DB_VERSION);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains("syncChanges")){const s=d.createObjectStore("syncChanges",{keyPath:"changeId",autoIncrement:true});s.createIndex("changedAt","changedAt",{unique:false});s.createIndex("store","store",{unique:false});}if(!d.objectStoreNames.contains("syncCursors"))d.createObjectStore("syncCursors",{keyPath:"deviceId"});if(!d.objectStoreNames.contains("syncConflicts")){const s=d.createObjectStore("syncConflicts",{keyPath:"conflictId",autoIncrement:true});s.createIndex("sourceDeviceId","sourceDeviceId",{unique:false});s.createIndex("detectedAt","detectedAt",{unique:false});}if(!d.objectStoreNames.contains("athletes")){const s=d.createObjectStore("athletes",{keyPath:"id"});s.createIndex("name","name",{unique:false});}if(!d.objectStoreNames.contains("sessions")){const s=d.createObjectStore("sessions",{keyPath:"id"});s.createIndex("athleteId","athleteId",{unique:false});s.createIndex("startedAt","startedAt",{unique:false});}if(!d.objectStoreNames.contains("shots")){const s=d.createObjectStore("shots",{keyPath:"id"});s.createIndex("athleteId","athleteId",{unique:false});s.createIndex("sessionId","sessionId",{unique:false});}if(!d.objectStoreNames.contains("poseSequences")){const s=d.createObjectStore("poseSequences",{keyPath:"id"});s.createIndex("athleteId","athleteId",{unique:false});s.createIndex("sessionId","sessionId",{unique:false});s.createIndex("shotId","shotId",{unique:false});}const videoStore=d.objectStoreNames.contains("sequenceVideos")?r.transaction.objectStore("sequenceVideos"):d.createObjectStore("sequenceVideos",{keyPath:"sequenceId"});if(!videoStore.indexNames.contains("athleteId"))videoStore.createIndex("athleteId","athleteId",{unique:false});};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||new Error("No se pudo abrir la base local"));r.onblocked=()=>reject(new Error("Cierra otras pestañas de Arquería Visión para actualizar la base."));});return this.promise;}
 async get(n,id){const d=await this.open(),t=d.transaction(n,"readonly");return requestResult(t.objectStore(n).get(id));}
 async getAll(n){const d=await this.open(),t=d.transaction(n,"readonly");return requestResult(t.objectStore(n).getAll());}
 async put(n,v){if(!STORES.includes(n))throw new Error("Almacén no válido.");if(n==="sequenceVideos"){if(!(v?.blob instanceof Blob)||v.blob.size<=0)throw new Error("El video debe contener un Blob válido y no vacío.");v={...v,size:v.blob.size,mimeType:v.mimeType||v.blob.type||"video/mp4",videoSha256:await sha256Blob(v.blob)};}const d=await this.open(),t=d.transaction([n,"syncChanges"],"readwrite");t.objectStore(n).put(v);recordSyncChange(t,n,entityId(n,v),"upsert");return new Promise((res,rej)=>{t.oncomplete=()=>res(v);t.onerror=()=>rej(t.error||new Error("No se pudo guardar"));t.onabort=()=>rej(t.error||new Error("Guardado cancelado"));});}
 async byIndex(n,i,v){const d=await this.open(),t=d.transaction(n,"readonly");return requestResult(t.objectStore(n).index(i).getAll(v));}
 async delete(n,id){if(!STORES.includes(n))throw new Error("Almacén no válido.");const d=await this.open(),t=d.transaction([n,"syncChanges"],"readwrite");t.objectStore(n).delete(id);recordSyncChange(t,n,id,"delete");return new Promise((res,rej)=>{t.oncomplete=res;t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error||Error("Eliminación cancelada."));});}
 async exportData(onProgress=()=>{}){const a=await Promise.all(STORES.map(n=>this.getAll(n)));const data=Object.fromEntries(STORES.map((n,i)=>[n,a[i]]));const sourceVideos=data.sequenceVideos||[];const exportedVideos=[];let totalVideoBytes=0;for(let index=0;index<sourceVideos.length;index++){const video=sourceVideos[index];const source=video?.blob;if(!(source instanceof Blob)||source.size<=0)throw new Error("El video de la secuencia "+(video?.sequenceId||"(sin ID)")+" no tiene un archivo Blob válido en IndexedDB. No se generó una copia incompleta.");const blobDataUrl=await blobToDataUrl(source);if(typeof blobDataUrl!=="string"||!blobDataUrl.startsWith("data:"))throw new Error("No se pudo codificar el video de la secuencia "+video.sequenceId+".");exportedVideos.push({...video,blobDataUrl,blob:undefined});totalVideoBytes+=source.size;onProgress({completed:index+1,total:sourceVideos.length,bytes:totalVideoBytes,sequenceId:video.sequenceId});}data.sequenceVideos=exportedVideos;return{format:"arqueria-vision-backup",version:2,exportedAt:new Date().toISOString(),manifest:{videoCount:exportedVideos.length,totalVideoBytes,videoEncoding:"data-url-base64"},data};}
 validateBackup(b){if(!b||b.format!=="arqueria-vision-backup"||![1,2].includes(b.version)||!b.data)throw Error("El archivo no es una copia válida de Arquería Visión.");for(const n of ["athletes","sessions","shots","poseSequences"]){if(!Array.isArray(b.data[n]))throw Error("La copia está incompleta: falta "+n+".");const ids=new Set();for(const x of b.data[n]){if(!x||typeof x.id!=="string"||!x.id||ids.has(x.id))throw Error("Hay registros inválidos o IDs duplicados en "+n+".");ids.add(x.id);}}if(b.version>=2&&!Array.isArray(b.data.sequenceVideos))throw Error("La copia está incompleta: faltan los videos.");const athletes=new Set(b.data.athletes.map(x=>x.id)),sessions=new Map(b.data.sessions.map(x=>[x.id,x])),sequences=new Set(b.data.poseSequences.map(x=>x.id));for(const s of b.data.sessions)if(!athletes.has(s.athleteId))throw Error("Una sesión referencia un arquero inexistente.");for(const x of b.data.shots)if(!athletes.has(x.athleteId)||!sessions.has(x.sessionId)||sessions.get(x.sessionId).athleteId!==x.athleteId||!Number.isInteger(x.score)||x.score<0||x.score>10)throw Error("La copia contiene una flecha inconsistente.");for(const x of b.data.poseSequences)if(!athletes.has(x.athleteId)||(x.sessionId&&(!sessions.has(x.sessionId)||sessions.get(x.sessionId).athleteId!==x.athleteId))||!Array.isArray(x.frames))throw Error("La copia contiene una secuencia técnica inconsistente.");const sequenceById=new Map(b.data.poseSequences.map(sequence=>[sequence.id,sequence]));const videoIds=new Set();for(const v of (b.data.sequenceVideos||[])){const sequence=sequenceById.get(v?.sequenceId);if(!sequence||!athletes.has(v.athleteId)||sequence.athleteId!==v.athleteId||videoIds.has(v.sequenceId)||typeof v.blobDataUrl!=="string"||!/^data:[^,]*;base64,/i.test(v.blobDataUrl)||!Number.isFinite(v.size)||v.size<=0)throw Error("La copia contiene un video inválido, duplicado o vinculado a una secuencia/arquero incorrectos.");videoIds.add(v.sequenceId);}if(b.manifest&&Number.isInteger(b.manifest.videoCount)&&b.manifest.videoCount!==videoIds.size)throw Error("La cantidad de videos no coincide con el manifiesto de la copia.");}
 async restoreData(b){
  this.validateBackup(b);
  const videos=await decodeBackupVideos(b);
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
   t.oncomplete=()=>res(true);t.onerror=()=>rej(t.error||Error("No se pudo restaurar la copia."));t.onabort=()=>rej(t.error||Error("Restauración cancelada."));
  });
 }
 async importRecoveredVideoFiles(files,onProgress=()=>{}){
  if(!Array.isArray(files)||!files.length)throw new Error("Selecciona los videos MP4 de la copia.");
  const sequences=await this.getAll("poseSequences");
  const byId=new Map(sequences.map(sequence=>[sequence.id,sequence]));
  const seen=new Set();let imported=0,skipped=0;
  for(const file of files){
   const match=/^([0-9a-f-]{36})\.mp4$/i.exec(file.name||"");
   if(!match)throw new Error("Nombre de video no reconocido: "+(file.name||"archivo sin nombre")+". Se esperaba el ID de secuencia seguido de .mp4.");
   const sequenceId=match[1],sequence=byId.get(sequenceId);
   if(!sequence)throw new Error("No existe la secuencia "+sequenceId+". Primero importa el archivo de datos de recuperación.");
   if(seen.has(sequenceId))throw new Error("El archivo contiene dos veces el video de la secuencia "+sequenceId+".");
   seen.add(sequenceId);
   const expected=sequence.videoSha256;
   if(typeof expected!=="string"||!/^[a-f0-9]{64}$/i.test(expected))throw new Error("La secuencia "+sequenceId+" no tiene huella SHA-256 para verificar el video.");
   const buffer=await file.arrayBuffer();
   const digest=await crypto.subtle.digest("SHA-256",buffer);
   const actual=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");
   if(actual.toLowerCase()!==expected.toLowerCase())throw new Error("La verificación SHA-256 falló para "+file.name+". No se guardó ese video.");
   const existing=await this.get("sequenceVideos",sequenceId);
   if(existing?.videoSha256===actual&&existing?.size===file.size){skipped++;onProgress({file:file.name,imported,skipped,total:files.length});continue;}
   await this.put("sequenceVideos",{sequenceId,athleteId:sequence.athleteId,videoSha256:actual,blob:file.slice(0,file.size,file.type||"video/mp4"),mimeType:file.type||"video/mp4",size:file.size,durationMs:sequence.videoDurationMs||0,recordedAt:sequence.capturedAt||new Date().toISOString(),source:"backup-recovery"});
   imported++;onProgress({file:file.name,imported,skipped,total:files.length});
  }
  return{imported,skipped,total:files.length};
 }
 async mergeData(b){
  this.validateBackup(b);
  const videos=await decodeBackupVideos(b);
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
  return{...plan.summary,conflicts:plan.conflicts};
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

 async backfillLegacyVideoFingerprints(){
  const videos=await this.getAll("sequenceVideos");
  const updates=[];
  for(const video of videos){
   if(typeof video.videoSha256==="string"&&/^[a-f0-9]{64}$/i.test(video.videoSha256))continue;
   if(!(video.blob instanceof Blob)||video.blob.size<=0)continue;
   updates.push({...video,size:video.blob.size,mimeType:video.mimeType||video.blob.type||"video/mp4",videoSha256:await sha256Blob(video.blob)});
  }
  if(!updates.length)return 0;
  const d=await this.open();
  await new Promise((resolve,reject)=>{
   const t=d.transaction("sequenceVideos","readwrite");
   for(const video of updates)t.objectStore("sequenceVideos").put(video);
   t.oncomplete=resolve;
   t.onerror=()=>reject(t.error||new Error("No se pudieron actualizar las huellas de videos antiguos."));
   t.onabort=()=>reject(t.error||new Error("La actualización de huellas fue cancelada."));
  });
  return updates.length;
 }
 async importSyncDelta(delta){
  const sourceDeviceId=delta?.deviceId;
  const prepared={...delta,upserts:{...delta?.upserts}};
  for(const n of STORES)prepared.upserts[n]=(delta?.upserts?.[n]||[]).map(x=>({...x}));
  prepared.upserts.sequenceVideos=await decodeSyncDeltaVideos(prepared);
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
     for(const conflict of plan.conflicts){
      const row={sourceDeviceId,sourceChangeId:conflict.incoming.changeId,store:conflict.store,entityId:conflict.id,
       operation:conflict.operation,reason:conflict.reason,incoming:conflict.incoming,detectedAt:new Date().toISOString()};
      if(conflict.store==="sequenceVideos"){
       const local=(localData.sequenceVideos||[]).find(video=>video.sequenceId===conflict.id);
       if(local)row.localSnapshot=local;
      }
      t.objectStore("syncConflicts").add(row);
     }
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

 async getSyncConflict(conflictId){
  return this.get("syncConflicts",conflictId);
 }
 async listSyncConflicts(){
  const rows=await this.getAll("syncConflicts");
  return rows.filter(row=>row.status!=="resolved").sort((a,b)=>Date.parse(b.detectedAt)-Date.parse(a.detectedAt));
 }
 async listSyncConflictHistory(){
  const rows=await this.getAll("syncConflicts");
  return rows.sort((a,b)=>Date.parse(b.resolvedAt||b.detectedAt)-Date.parse(a.resolvedAt||a.detectedAt));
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
