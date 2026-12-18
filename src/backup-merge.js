const STORES=["athletes","sessions","shots","poseSequences","sequenceVideos"];
function canonical(value){
 if(Array.isArray(value))return value.map(canonical);
 if(value&&typeof value==="object")return Object.fromEntries(Object.keys(value).filter(key=>value[key]!==undefined).sort().map(key=>[key,canonical(value[key])]));
 return value;
}
function equivalent(store,current,incoming){
 if(store==="sequenceVideos"){
  return typeof current.videoSha256==="string"&&current.videoSha256.length===64&&current.videoSha256===incoming.videoSha256&&current.size===incoming.size;
 }
 return JSON.stringify(canonical(current))===JSON.stringify(canonical(incoming));
}
/**
 * Plans a non-destructive merge of a complete exported backup into existing local data.
 * Existing IDs are never overwritten: identical rows are skipped and divergent rows
 * are reported as conflicts for explicit human resolution.
 */
export function planBackupMerge(existingData,incomingData){
 if(!existingData||!incomingData||typeof existingData!=="object"||typeof incomingData!=="object")throw new TypeError("Se requieren datos locales y una copia de seguridad válidos.");
 const additions={},conflicts=[],summary={addedCount:0,unchangedCount:0,conflictCount:0};
 for(const store of STORES){
  const existing=Array.isArray(existingData[store])?existingData[store]:[];
  const incoming=incomingData[store];
  if(!Array.isArray(incoming))throw new TypeError("La copia no contiene el almacén "+store+".");
  const byId=new Map();
  for(const row of existing){if(row?.id||row?.sequenceId)byId.set(store==="sequenceVideos"?row.sequenceId:row.id,row);}
  const seen=new Set();additions[store]=[];
  for(const row of incoming){
   const id=store==="sequenceVideos"?row?.sequenceId:row?.id;
   if(typeof id!=="string"||!id)throw new TypeError("Registro sin identificador válido en "+store+".");
   if(seen.has(id))throw new TypeError("La copia contiene identificadores duplicados en "+store+".");
   seen.add(id);
   const current=byId.get(id);
   if(!current){additions[store].push(row);summary.addedCount++;}
   else if(equivalent(store,current,row))summary.unchangedCount++;
   else{conflicts.push({store,id});summary.conflictCount++;}
  }
 }
 return{additions,conflicts,summary};
}
export const BACKUP_MERGE_STORES=STORES;
