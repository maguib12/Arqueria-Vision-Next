/**
 * Human-reviewed bow-equipment annotation schema.
 * Annotations are ground-truth candidates only after review; this module does
 * not generate detections and does not certify label accuracy.
 */
import { validateEquipmentEndpoints } from "./equipment-annotation-editor.js";
export const EQUIPMENT_CLASSES=Object.freeze({
 recurvo:Object.freeze(["string","upperLimb","lowerLimb","riser","grip","arrow","arrowRest","nockingPoint","stabilizer","longStabilizer","sideStabilizer","sight","clicker","plunger","fingerTab","stringServing"]),
 compuesto:Object.freeze(["string","upperLimb","lowerLimb","riser","grip","arrow","arrowRest","nockingPoint","stabilizer","longStabilizer","sideStabilizer","upperCable","lowerCable","upperCam","lowerCam","sight","peepSight","dLoop","releaseAid","cableGuard","cableSlide","idlerWheel","limbBolt","stringServing"])
});
/** Recompute and compare the source-video fingerprint before trusting provenance. */
export async function verifySourceVideoProvenance(sequence,video,cryptoProvider=globalThis.crypto){
 const storedHash=video?.videoSha256;
 if(typeof storedHash!=="string"||!/^[a-f0-9]{64}$/i.test(storedHash)||
    !video?.blob||typeof Blob==="undefined"||!(video.blob instanceof Blob)||video.blob.size<=0||
    !cryptoProvider?.subtle)return null;
 try{
  const digest=await cryptoProvider.subtle.digest("SHA-256",await video.blob.arrayBuffer());
  const actualHash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
  if(actualHash!==storedHash.toLowerCase())return null;
  if(sequence?.videoSha256!=null&&
     (typeof sequence.videoSha256!=="string"||!/^[a-f0-9]{64}$/i.test(sequence.videoSha256)||sequence.videoSha256.toLowerCase()!==actualHash))return null;
  return actualHash;
 }catch{return null;}
}
const point=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;
const box=b=>b&&[b.x1,b.y1,b.x2,b.y2].every(Number.isFinite)&&b.x1>=0&&b.y1>=0&&b.x2<=1&&b.y2<=1&&b.x2>b.x1&&b.y2>b.y1;
function boxIoU(a,b){
 if(!box(a)||!box(b))return null;
 const width=Math.max(0,Math.min(a.x2,b.x2)-Math.max(a.x1,b.x1));
 const height=Math.max(0,Math.min(a.y2,b.y2)-Math.max(a.y1,b.y1));
 const intersection=width*height,areaA=(a.x2-a.x1)*(a.y2-a.y1),areaB=(b.x2-b.x1)*(b.y2-b.y1),union=areaA+areaB-intersection;
 return union>0?intersection/union:0;
}
export function auditAnnotationGeometry(annotation,{duplicateIouThreshold=0.9}={}){
 const objects=Array.isArray(annotation?.objects)?annotation.objects:[],overlaps=[];
 for(let i=0;i<objects.length;i++)for(let j=i+1;j<objects.length;j++){
  const first=objects[i],second=objects[j];
  if(first?.class!==second?.class)continue;
  const iou=boxIoU(first?.box,second?.box);
  if(iou!==null&&iou>=duplicateIouThreshold)overlaps.push({firstObjectId:first.id,secondObjectId:second.id,class:first.class,iou:Number(iou.toFixed(4)),reason:"same-class-high-overlap"});
 }
 return {objectCount:objects.length,duplicateLikeOverlaps:overlaps,duplicateLikeOverlapCount:overlaps.length,issues:overlaps.map(item=>"possible-duplicate-object:"+item.firstObjectId+":"+item.secondObjectId)};
}
export function validateEquipmentAnnotation(annotation){
 const errors=[],warnings=[];
 if(!annotation||!EQUIPMENT_CLASSES[annotation.bow])errors.push("invalid-bow-modality");
 if(!annotation?.image?.id||!Number.isFinite(annotation.image.width)||!Number.isFinite(annotation.image.height)||annotation.image.width<=0||annotation.image.height<=0)errors.push("invalid-image-metadata");
 if(!annotation?.athleteId)errors.push("missing-athlete-id");
 if(!annotation?.sequenceId)errors.push("missing-sequence-id");
 if(!["lateral-left","lateral-right","frontal","superior"].includes(annotation?.view))errors.push("invalid-camera-view");
 if(!annotation?.review||typeof annotation.review.annotatorId!=="string"||!annotation.review.annotatorId.trim())errors.push("missing-annotator");
 if(!Array.isArray(annotation?.objects))errors.push("objects-must-be-array");
 const ids=new Set();
 for(const object of annotation?.objects||[]){
  if(!object?.id||ids.has(object.id))errors.push("missing-or-duplicate-object-id");
  ids.add(object?.id);
  if(!EQUIPMENT_CLASSES[annotation.bow]?.includes(object?.class))errors.push("class-not-allowed-for-bow:"+String(object?.class));
  if(!box(object?.box))errors.push("invalid-normalized-box:"+String(object?.id));
  if(!Array.isArray(object?.keypoints)||object.keypoints.length<2)errors.push("insufficient-keypoints:"+String(object?.id));
  else {
   const endpointReport=validateEquipmentEndpoints(object?.class,object.keypoints);
   if(!endpointReport.valid)warnings.push("missing-required-equipment-endpoints:"+String(object?.id)+":"+endpointReport.missing.join("|"));
   const keypointNames=new Set();
   for(const keypoint of object.keypoints){
    if(!keypoint||typeof keypoint.name!=="string"||!keypoint.name.trim()||!point(keypoint)||!["visible","occluded","not-visible"].includes(keypoint.visibility))errors.push("invalid-keypoint:"+String(object?.id));
    if(keypoint?.name&&keypointNames.has(keypoint.name))errors.push("duplicate-keypoint-name:"+String(object?.id)+":"+keypoint.name);
    if(point(keypoint)&&box(object?.box)&&(keypoint.x<object.box.x1||keypoint.x>object.box.x2||keypoint.y<object.box.y1||keypoint.y>object.box.y2))warnings.push("keypoint-outside-object-box:"+String(object.id)+":"+String(keypoint.name));
    keypointNames.add(keypoint?.name);
   }
  }
  if(object?.occluded===true&&object?.keypoints?.some(k=>k.visibility==="visible"))warnings.push("occlusion-with-visible-keypoints:"+String(object.id));
 }
 if(!(annotation?.objects||[]).length)warnings.push("image-with-no-equipment-objects");
 if(annotation?.frameMapping?.reviewRequired===true&&!annotation.frameMapping.reviewedAt)warnings.push("temporal-frame-mapping-review-required");
 if(annotation?.review?.status!=="approved")warnings.push("annotation-not-approved");
 return{status:errors.length?"blocked":warnings.length?"review":"ready",errors,warnings,objectCount:(annotation?.objects||[]).length};
}
/**
 * Maps a video-relative timestamp (starting at 0 ms) to the nearest pose frame.
 * Pose timestamps come from performance.now(), so the first pose frame is the
 * sequence-relative origin; comparing raw timestamps would select the wrong frame.
 */
export function findNearestSequenceFrame(frames, videoTimestampMs){
 if(!Array.isArray(frames)||!frames.length||!Number.isFinite(videoTimestampMs)||videoTimestampMs<0)return null;
 const origin=frames[0]?.timestampMs;
 if(!Number.isFinite(origin))return null;
 let best=null;
 for(let index=0;index<frames.length;index++){
  const timestamp=frames[index]?.timestampMs;
  if(!Number.isFinite(timestamp))continue;
  const relativeTimestampMs=timestamp-origin;
  const deltaMs=Math.abs(relativeTimestampMs-videoTimestampMs);
  if(!best||deltaMs<best.deltaMs)best={index,deltaMs,relativeTimestampMs};
 }
 return best;
}
export function findNearestSequenceFrameIndex(frames, videoTimestampMs){
 return findNearestSequenceFrame(frames,videoTimestampMs)?.index??null;
}
export function createEquipmentAnnotation({bow,athleteId,sequenceId,frameIndex,timestampMs,view,image,objects,annotatorId,protocolVersion="equipment-annotation-v1",status="draft"}){
 if(!EQUIPMENT_CLASSES[bow])throw new TypeError("Modalidad de arco no válida.");
 const annotation={id:globalThis.crypto?.randomUUID?.()||"ann-"+Date.now(),schemaVersion:2,bow,athleteId,sequenceId,
  frameIndex:Number.isInteger(frameIndex)&&frameIndex>=0?frameIndex:null,
  timestampMs:Number.isFinite(timestampMs)?timestampMs:null,view,image,objects,
  review:{annotatorId,status,protocolVersion,updatedAt:new Date().toISOString()}};
 const validation=validateEquipmentAnnotation(annotation);
 if(validation.status==="blocked")throw new TypeError("Anotación inválida: "+validation.errors.join(", "));
 return annotation;
}
export function buildEquipmentTrainingExport(annotations,{bow,partition,exportedAt=new Date().toISOString()}={}){
 if(!EQUIPMENT_CLASSES[bow])throw new TypeError("Modalidad de arco no válida.");
 if(!["train","validation","test","quarantine"].includes(partition))throw new TypeError("Partición inválida.");
 const selected=(annotations||[]).filter(a=>a?.bow===bow);
 const reports=selected.map(annotation=>({id:annotation.id,...validateEquipmentAnnotation(annotation)}));
 const blocked=reports.filter(r=>r.status==="blocked");
 const pending=reports.filter(r=>r.status!=="ready");
 if(blocked.length)throw new Error("Exportación bloqueada: hay "+blocked.length+" anotación(es) inválida(s).");
 const approved=selected.filter(a=>a.review?.status==="approved"&&validateEquipmentAnnotation(a).status==="ready");
 return{format:"arqueria-vision-equipment-annotations",formatVersion:2,schemaVersion:2,exportedAt,bow,partition,
  splitUnit:partition==="quarantine"?"external-video-session":"athlete",classes:[...EQUIPMENT_CLASSES[bow]],annotations:approved,
  manifest:{annotationCount:approved.length,reviewRequiredCount:pending.length,sequenceCount:new Set(approved.map(a=>a.sequenceId)).size,athleteCount:new Set(approved.map(a=>a.athleteId)).size},
  limitations:["Only human-approved annotations are included as training labels.","Boxes and keypoints are normalized 2D image coordinates; they are not physical measurements.","Recurvo and compound datasets must be exported and trained separately.","This export does not include images; image assets must be packaged separately with stable IDs."]};
}

/**
 * Audits human-reviewed dataset coverage before any model training.
 * Counts are descriptive only; they do not certify dataset sufficiency.
 */
export function auditEquipmentDataset(annotations, { bow } = {}) {
 if (!EQUIPMENT_CLASSES[bow]) throw new TypeError("Modalidad de arco no válida.");
 const selected = (annotations || []).filter(item => item?.bow === bow);
 const median=values=>values.length?(values.length%2?values[(values.length-1)/2]:(values[values.length/2-1]+values[values.length/2])/2):null;
 const classStats = Object.fromEntries(EQUIPMENT_CLASSES[bow].map(component => [component, { totalObjects:0, approvedObjects:0, approvedAnnotations:0, athletes:[], sequences:[], views:[], viewCounts:{}, athleteObjectCounts:{}, sequenceObjectCounts:{} }]));
 const athletePartitions = new Map(), invalid = [], unassignedApproved = [];
 const partitionCounts = { train:0, validation:0, test:0, unassigned:0 };
 let approvedAnnotationCount = 0;
 for (const annotation of selected) {
  const validation = validateEquipmentAnnotation(annotation);
  if (validation.status === "blocked") { invalid.push({id:annotation?.id||null,errors:validation.errors}); continue; }
  const approved = annotation.review?.status === "approved" && validation.status === "ready";
  if (approved) {
   approvedAnnotationCount++;
   const partition = annotation.datasetPartition;
   if (["train","validation","test"].includes(partition)) {
    partitionCounts[partition]++;
    if (!athletePartitions.has(annotation.athleteId)) athletePartitions.set(annotation.athleteId,new Set());
    athletePartitions.get(annotation.athleteId).add(partition);
   } else { partitionCounts.unassigned++; unassignedApproved.push(annotation.id||null); }
  }
  for (const object of annotation.objects||[]) {
   const stat=classStats[object.class]; if(!stat) continue;
   stat.totalObjects++;
   if(approved) {
    stat.approvedObjects++;
    if(!stat.athletes.includes(annotation.athleteId)) stat.athletes.push(annotation.athleteId);
    if(!stat.sequences.includes(annotation.sequenceId)) stat.sequences.push(annotation.sequenceId);
    if(!stat.views.includes(annotation.view)) stat.views.push(annotation.view);
    stat.viewCounts[annotation.view]=(stat.viewCounts[annotation.view]||0)+1;
    stat.athleteObjectCounts[annotation.athleteId]=(stat.athleteObjectCounts[annotation.athleteId]||0)+1;
    stat.sequenceObjectCounts[annotation.sequenceId]=(stat.sequenceObjectCounts[annotation.sequenceId]||0)+1;
   }
  }
 }
 const leakage=[...athletePartitions].filter(([,parts])=>parts.size>1).map(([athleteId,parts])=>({athleteId,partitions:[...parts].sort()}));
 for(const annotation of selected) {
  if(annotation?.review?.status!=="approved"||validateEquipmentAnnotation(annotation).status!=="ready"||invalid.some(item=>item.id===annotation.id)) continue;
  for(const component of new Set((annotation.objects||[]).map(object=>object.class))) if(classStats[component]) classStats[component].approvedAnnotations++;
 }
 for(const stat of Object.values(classStats)) {
  stat.athleteCount=stat.athletes.length; stat.sequenceCount=stat.sequences.length; stat.viewCoverage=[...stat.views].sort();
  stat.viewCounts=Object.fromEntries(Object.entries(stat.viewCounts).sort(([a],[b])=>a.localeCompare(b)));
  stat.athleteObjectCounts=Object.fromEntries(Object.entries(stat.athleteObjectCounts).sort((a,b)=>b[1]-a[1]));
  stat.sequenceObjectCounts=Object.fromEntries(Object.entries(stat.sequenceObjectCounts).sort((a,b)=>b[1]-a[1]));
  delete stat.athletes; delete stat.sequences; delete stat.views;
 }
 const approvedClassCounts=Object.values(classStats).map(stat=>stat.approvedObjects).sort((a,b)=>a-b);
 const classBalance={classCount:approvedClassCounts.length,classesWithApprovedObjects:approvedClassCounts.filter(value=>value>0).length,classesWithoutApprovedObjects:approvedClassCounts.filter(value=>value===0).length,minApprovedObjects:approvedClassCounts[0]??0,medianApprovedObjects:median(approvedClassCounts),maxApprovedObjects:approvedClassCounts.at(-1)??0, maxToMinRatio:approvedClassCounts.length&&approvedClassCounts[0]>0?Number((approvedClassCounts.at(-1)/approvedClassCounts[0]).toFixed(3)):null,ratioUnavailableReason:approvedClassCounts.length&&approvedClassCounts[0]===0?"Al menos una clase no tiene objetos aprobados":null};
 const expectedViews=["frontal","lateral-left","lateral-right","superior"];
 const viewCoverage={expectedViews,counts:Object.fromEntries(expectedViews.map(view=>[view,selected.filter(annotation=>annotation.review?.status==="approved"&&validateEquipmentAnnotation(annotation).status==="ready"&&annotation.view===view).length])),missingViews:expectedViews.filter(view=>!selected.some(annotation=>annotation.review?.status==="approved"&&validateEquipmentAnnotation(annotation).status==="ready"&&annotation.view===view))};
 const annotationValidationReports=selected.map(annotation=>({id:annotation.id,validation:validateEquipmentAnnotation(annotation)}));
 const warningCounts={};
 for(const item of annotationValidationReports)for(const warning of item.validation.warnings) {const code=warning.split(":")[0];warningCounts[code]=(warningCounts[code]||0)+1;}
 const geometryReports=selected.map(annotation=>({annotationId:annotation.id,...auditAnnotationGeometry(annotation)}));
 const duplicateLikeOverlaps=geometryReports.flatMap(report=>report.duplicateLikeOverlaps.map(overlap=>({...overlap,annotationId:report.annotationId})));
 const annotationQualityAudit={readyCount:annotationValidationReports.filter(item=>item.validation.status==="ready").length,reviewRequiredCount:annotationValidationReports.filter(item=>item.validation.status==="review").length,blockedCount:annotationValidationReports.filter(item=>item.validation.status==="blocked").length,warningCounts,geometryAudit:{duplicateLikeOverlapCount:duplicateLikeOverlaps.length,duplicateLikeOverlaps}};
 const temporalMappings=selected.filter(item=>item?.frameMapping);
 const temporalDeltas=temporalMappings.map(item=>item.frameMapping.deltaMs).filter(Number.isFinite).sort((a,b)=>a-b);
 const temporalMappingAudit={mappedCount:temporalMappings.length,unavailableCount:temporalMappings.filter(item=>item.frameMapping.method==="unavailable").length,reviewPendingCount:temporalMappings.filter(item=>item.frameMapping.reviewRequired===true&&!item.frameMapping.reviewedAt).length,reviewedCount:temporalMappings.filter(item=>item.frameMapping.reviewRequired===true&&!!item.frameMapping.reviewedAt).length,deltaCount:temporalDeltas.length,deltaMedianMs:temporalDeltas.length?(temporalDeltas.length%2?temporalDeltas[(temporalDeltas.length-1)/2]:(temporalDeltas[temporalDeltas.length/2-1]+temporalDeltas[temporalDeltas.length/2])/2):null,deltaMaxMs:temporalDeltas.at(-1)??null};
 const boxAreas=[],imageDimensions=[],missingImageBytes=[],imageContentOwners=new Map(),duplicateImageContentGroups=[],smallObjectSides=[];
 for(const annotation of selected){
  const width=annotation?.image?.width,height=annotation?.image?.height;
  if(Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0)imageDimensions.push({annotationId:annotation.id,width,height,pixelCount:width*height,aspectRatio:Number((width/height).toFixed(4))});
  const dataUrl=annotation?.image?.assetDataUrl;
  if(typeof dataUrl!=="string"||!/^data:image\/(jpeg|png|webp);base64,/i.test(dataUrl))missingImageBytes.push(annotation?.id||null);
  else {
   if(!imageContentOwners.has(dataUrl))imageContentOwners.set(dataUrl,[]);
   imageContentOwners.get(dataUrl).push(annotation?.id||null);
  }
  for(const object of annotation?.objects||[]){
   if(box(object?.box)) {
    const area=(object.box.x2-object.box.x1)*(object.box.y2-object.box.y1);
    boxAreas.push({annotationId:annotation.id,objectId:object.id,class:object.class,area:Number(area.toFixed(8))});
    if(Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0) {
     const pixelWidth=(object.box.x2-object.box.x1)*width,pixelHeight=(object.box.y2-object.box.y1)*height;
     smallObjectSides.push({annotationId:annotation.id,objectId:object.id,class:object.class,widthPx:Number(pixelWidth.toFixed(2)),heightPx:Number(pixelHeight.toFixed(2)),shortSidePx:Number(Math.min(pixelWidth,pixelHeight).toFixed(2))});
    }
   }
  }
 }
 for(const [dataUrl,ids] of imageContentOwners)if(ids.length>1)duplicateImageContentGroups.push({annotationIds:ids,duplicateCount:ids.length,mimeType:dataUrl.slice(5,dataUrl.indexOf(";"))});
 const sortedAreas=boxAreas.map(item=>item.area).sort((a,b)=>a-b);
 const boxAreaSummary={count:sortedAreas.length,min:sortedAreas[0]??null,median:median(sortedAreas),max:sortedAreas.at(-1)??null,distribution:sortedAreas.length?{under1Percent:sortedAreas.filter(value=>value<0.01).length,oneToFivePercent:sortedAreas.filter(value=>value>=0.01&&value<0.05).length,fiveToTwentyPercent:sortedAreas.filter(value=>value>=0.05&&value<0.2).length,twentyPercentOrMore:sortedAreas.filter(value=>value>=0.2).length}:{under1Percent:0,oneToFivePercent:0,fiveToTwentyPercent:0,twentyPercentOrMore:0}};
 const shortSides=smallObjectSides.map(item=>item.shortSidePx).sort((a,b)=>a-b);
 const smallObjectAudit={measuredObjectCount:shortSides.length,shortSidePx:{min:shortSides[0]??null,median:median(shortSides),max:shortSides.at(-1)??null},bands:{under8px:shortSides.filter(value=>value<8).length,from8To16px:shortSides.filter(value=>value>=8&&value<16).length,from16To32px:shortSides.filter(value=>value>=16&&value<32).length,atLeast32px:shortSides.filter(value=>value>=32).length},examples:smallObjectSides.filter(item=>item.shortSidePx<16).slice(0,50)};
 const imageQuality={dimensionCount:imageDimensions.length,missingImageBytesCount:missingImageBytes.length,missingImageBytes,dimensions:imageDimensions,exactDuplicateContentGroups:duplicateImageContentGroups,boxAreaSummary,smallObjectAudit};
 const perClassViewCoverage=Object.fromEntries(Object.entries(classStats).map(([name,stat])=>[name,{presentViews:stat.viewCoverage,missingViews:expectedViews.filter(view=>!stat.viewCoverage.includes(view)),viewCounts:stat.viewCounts}]));
 const athleteSessionCoverage=new Map();
 for(const annotation of selected) {
  if(annotation?.review?.status!=="approved"||validateEquipmentAnnotation(annotation).status!=="ready") continue;
  const key=JSON.stringify([annotation.athleteId,annotation.sequenceId]);
  if(!athleteSessionCoverage.has(key))athleteSessionCoverage.set(key,{athleteId:annotation.athleteId,sequenceId:annotation.sequenceId,annotationCount:0,objectCount:0,classes:new Set(),views:new Set()});
  const group=athleteSessionCoverage.get(key);group.annotationCount++;group.objectCount+=(annotation.objects||[]).length;
  for(const object of annotation.objects||[])group.classes.add(object.class);
  group.views.add(annotation.view);
 }
 const athleteSessionStats=[...athleteSessionCoverage.values()].map(group=>({athleteId:group.athleteId,sequenceId:group.sequenceId,annotationCount:group.annotationCount,objectCount:group.objectCount,classCount:group.classes.size,views:[...group.views].sort()}));
 const missingTrainingClasses=Object.entries(classStats).filter(([,stat])=>stat.approvedObjects===0).map(([name])=>name);
 const trainingReadiness=leakage.length||invalid.length?"blocked":!approvedAnnotationCount?"empty":unassignedApproved.length||missingTrainingClasses.length?"needs-curation":"needs-data-volume-review";
 return {format:"arqueria-vision-dataset-audit",version:4,bow,annotationCount:selected.length,approvedAnnotationCount,invalidAnnotationCount:invalid.length,partitionCounts,unassignedApprovedAnnotations:unassignedApproved,classes:classStats,classBalance,viewCoverage,perClassViewCoverage,athleteSessionStats,missingTrainingClasses,partitionLeakage:leakage,invalidAnnotations:invalid,annotationQualityAudit,temporalMappingAudit,imageQuality,trainingReadiness,limitations:["This report audits local human annotations only.","Counts do not establish visual diversity, label correctness, or model performance.","Box-area bands are descriptive only and do not automatically reject small or large objects.","Exact duplicate image-content groups are byte-identical data URLs; visually similar images require a separate perceptual review.","Class-balance ratios and view counts are descriptive and do not establish model accuracy or universal sample sufficiency.","Pixel-size bands use the shorter bounding-box side in the source image; they are diagnostic cues, not universal detection cutoffs.","Athlete/session counts describe the approved annotations present locally and do not prove independence between recordings.","Related frames must remain grouped by athlete and recording session; test data must remain untouched until final evaluation."]};
}
/**
 * Builds a self-contained JSON package for model-training handoff.
 * Original frame data URLs are moved into an assets collection and referenced
 * by stable image IDs. Missing frame bytes are reported, never fabricated.
 */

/**
 * Descriptive integrity check for a pose sequence and its optional source video.
 * The gap threshold is configurable and is not a universal quality criterion.
 */
export function auditSequenceIntegrity(sequence,{videoRecord=null,gapThresholdMs=null}={}){
 const frames=Array.isArray(sequence?.frames)?sequence.frames:[];
 const timestamps=frames.map(frame=>frame?.timestampMs);
 const finite=timestamps.filter(Number.isFinite);
 let nonIncreasingCount=0,duplicateTimestampCount=0,largeGapCount=0;
 const gaps=[];
 for(let index=1;index<timestamps.length;index++){
  const previous=timestamps[index-1],current=timestamps[index];
  if(!Number.isFinite(previous)||!Number.isFinite(current))continue;
  const delta=current-previous;
  if(delta===0)duplicateTimestampCount++;
  if(delta<=0)nonIncreasingCount++;
  if(delta>0){gaps.push(delta);if(Number.isFinite(gapThresholdMs)&&delta>gapThresholdMs)largeGapCount++;}
 }
 const expectedHash=sequence?.videoSha256,actualHash=videoRecord?.videoSha256;
 const validHash=value=>typeof value==="string"&&/^[a-f0-9]{64}$/i.test(value);
 const hashStatus=!validHash(expectedHash)||!validHash(actualHash)?"unverified":expectedHash.toLowerCase()===actualHash.toLowerCase()?"match":"mismatch";
 const duration=Number.isFinite(sequence?.videoDurationMs)?sequence.videoDurationMs:(Number.isFinite(videoRecord?.durationMs)?videoRecord.durationMs:null);
 const durationDeltaMs=Number.isFinite(sequence?.videoDurationMs)&&Number.isFinite(videoRecord?.durationMs)?Math.abs(sequence.videoDurationMs-videoRecord.durationMs):null;
 const sampleCountMismatch=Number.isInteger(sequence?.sampleCount)&&sequence.sampleCount!==frames.length;
 const lastRelative=finite.length&&Number.isFinite(timestamps[0])?finite.at(-1)-timestamps[0]:null;
 return {sequenceId:sequence?.id||null,frameCount:frames.length,sampleCount:sequence?.sampleCount??null,sampleCountMismatch,invalidTimestampCount:timestamps.length-finite.length,nonIncreasingCount,duplicateTimestampCount,largeGapCount,gapThresholdMs:Number.isFinite(gapThresholdMs)?gapThresholdMs:null,gapMaxMs:gaps.length?Math.max(...gaps):null,videoDurationMs:duration,durationDeltaMs,lastFrameRelativeMs:lastRelative,videoRecordPresent:!!videoRecord,videoBlobPresent:typeof Blob!=="undefined"&&videoRecord?.blob instanceof Blob&&videoRecord.blob.size>0,hashStatus,issues:[...(timestamps.length-finite.length?["invalid-timestamps"]:[]),...(nonIncreasingCount?["non-increasing-timestamps"]:[]),...(largeGapCount?["large-timestamp-gaps"]:[]),...(sampleCountMismatch?["sample-count-mismatch"]:[]),...(durationDeltaMs!==null&&durationDeltaMs>50?["video-duration-mismatch"]:[]),...(hashStatus==="mismatch"?["video-hash-mismatch"]:[]),...(!videoRecord?["missing-video-record"]:[])]};
}

export function buildEquipmentTrainingPackage(annotations,{bow,partition,exportedAt=new Date().toISOString(),sourceVideos=[]}={}){
 const base=buildEquipmentTrainingExport(annotations,{bow,partition,exportedAt});
 const assets=[],assetById=new Map(),missing=[],sourceVideoBySequenceAndAthlete=new Map();
 for(const video of sourceVideos||[]){
  if(!video?.sequenceId||!video?.athleteId||typeof video.videoSha256!=="string"||!/^[a-f0-9]{64}$/i.test(video.videoSha256))continue;
  const key=JSON.stringify([video.sequenceId,video.athleteId]);
  const hash=video.videoSha256.toLowerCase();
  const existing=sourceVideoBySequenceAndAthlete.get(key);
  if(existing?.conflict)continue;
  if(existing&&existing.videoSha256.toLowerCase()!==hash){sourceVideoBySequenceAndAthlete.set(key,{conflict:true});continue;}
  if(!existing)sourceVideoBySequenceAndAthlete.set(key,video);
 }
 const linkedSourceIds=new Set(),missingSource=[];
 const packaged=base.annotations.map(annotation=>{
  const dataUrl=annotation.image?.assetDataUrl;
  const sourceRecord=sourceVideoBySequenceAndAthlete.get(JSON.stringify([annotation.sequenceId,annotation.athleteId]));
  const video=sourceRecord&&!sourceRecord.conflict?sourceRecord:null;
  const sourceVideo=video?{id:"sha256:"+video.videoSha256.toLowerCase(),sha256:video.videoSha256.toLowerCase(),mimeType:video.mimeType||null,size:Number.isFinite(video.size)?video.size:null,durationMs:Number.isFinite(video.durationMs)?video.durationMs:null}:null;
  if(sourceVideo)linkedSourceIds.add(sourceVideo.id);else missingSource.push(annotation.id);
  if(typeof dataUrl!=="string"||!/^data:image\/(jpeg|png|webp);base64,/i.test(dataUrl)){
   missing.push(annotation.image?.id||annotation.id);
   return {...annotation,sourceVideo,image:{...annotation.image,assetId:annotation.image?.id||annotation.id,assetIncluded:false,assetDataUrl:undefined}};
  }
  const assetId=annotation.image.id;
  const existingAsset=assetById.get(assetId);
   if(existingAsset&&existingAsset.dataUrl!==dataUrl)throw new Error("Conflicto de imagen: el ID de activo "+assetId+" está asociado a dos contenidos diferentes.");
   if(!existingAsset){const asset={id:assetId,mimeType:dataUrl.slice(5,dataUrl.indexOf(";")),dataUrl};assets.push(asset);assetById.set(assetId,asset);}
  const image={...annotation.image,assetId,assetIncluded:true};
  delete image.assetDataUrl;
  return {...annotation,sourceVideo,image};
 });
 return {...base,annotations:packaged,assets,manifest:{...base.manifest,assetCount:assets.length,missingAssetCount:missing.length,sourceVideoCount:linkedSourceIds.size,missingSourceVideoCount:missingSource.length},missingAssets:missing,missingSourceVideos:missingSource,
  limitations:[...base.limitations.filter(item=>!item.startsWith("This export does not include images")), "Image bytes are embedded as base64 data URLs in the assets array; convert them to files before training if required by the training pipeline.", "Annotations without stored image bytes remain listed in missingAssets and must be reacquired before training.", "Source-video provenance contains only a SHA-256 fingerprint and technical metadata; original videos and local file paths are never embedded.", "Annotations without a verified matching source-video record remain listed in missingSourceVideos and are not assigned fabricated provenance."]};
}

/**
 * Exports approved equipment annotations to quarantine.
 * The external pipeline, not the app, assigns train/validation/test splits
 * after grouping by source video and recording session.
 */
export function buildEquipmentQuarantinePackage(annotations,{bow,exportedAt=new Date().toISOString(),sourceVideos=[]}={}){
 return buildEquipmentTrainingPackage(annotations,{bow,partition:"quarantine",exportedAt,sourceVideos});
}
