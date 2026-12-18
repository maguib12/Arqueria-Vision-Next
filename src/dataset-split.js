const VALID_PARTITIONS=new Set(["train","validation","test"]);

/**
 * Checks split isolation by profile and by an optional, manually assigned identity group.
 * The group key is user supplied; this function cannot identify humans automatically.
 */
export function validateAthleteSplitIsolation(sequences,athletes,expectedPartition,bow){
 const issues=[],warnings=[],profiles=Array.isArray(athletes)?athletes:[];
 const athleteById=new Map(),duplicateProfileIds=new Set();
 for(const athlete of profiles){
  if(!athlete?.id) {issues.push("missing-athlete-profile-id");continue;}
  if(athleteById.has(athlete.id)){duplicateProfileIds.add(athlete.id);issues.push("duplicate-athlete-profile-id:"+athlete.id);}
  else athleteById.set(athlete.id,athlete);
 }
 const sequenceIds=new Set(),athleteIds=new Set(),identityPartitions=new Map();
 if(!VALID_PARTITIONS.has(expectedPartition))issues.push("invalid-target-partition");
 for(const athlete of profiles){
  const partition=VALID_PARTITIONS.has(athlete.datasetSplit)?athlete.datasetSplit:"unassigned";
  const group=typeof athlete.athleteIdentityGroupId==="string"?athlete.athleteIdentityGroupId.trim():"";
  if(!group)continue;
  if(!identityPartitions.has(group))identityPartitions.set(group,new Set());
  identityPartitions.get(group).add(partition);
 }
 for(const [group,partitions] of identityPartitions){
  if(partitions.size>1)issues.push("identity-group-split-across-partitions:"+group+":"+[...partitions].sort().join(","));
 }
 for(const sequence of sequences||[]){
  if(sequenceIds.has(sequence.id))issues.push("duplicate-sequence-id:"+sequence.id);
  sequenceIds.add(sequence.id);
  const athlete=athleteById.get(sequence.athleteId);
  if(!athlete){issues.push("unknown-athlete:"+sequence.athleteId);continue;}
  athleteIds.add(athlete.id);
  if(athlete.bow!==bow)issues.push("athlete-bow-mismatch:"+athlete.id);
  const partition=VALID_PARTITIONS.has(athlete.datasetSplit)?athlete.datasetSplit:"unassigned";
  if(partition!==expectedPartition)issues.push("athlete-partition-mismatch:"+athlete.id+":"+partition);
 }
 if(athleteIds.size<2)warnings.push("fewer-than-two-athletes-for-generalization-check");
 return{status:issues.length?"blocked":warnings.length?"review":"clear",issues,warnings,athleteCount:athleteIds.size,sequenceCount:(sequences||[]).length,partition:expectedPartition,splitUnit:"athlete-profile-with-optional-manual-identity-group"};
}


/** Detects exact duplicate video files assigned to different dataset partitions. */
export function validateCaptureFingerprintIsolation(sequences,athletes){
 const issues=[],warnings=[],athleteById=new Map((athletes||[]).map(a=>[a.id,a])),fingerprints=new Map();
 let videosWithoutFingerprint=0;
 for(const sequence of sequences||[]){
  if(!sequence.videoPresent)continue;
  const fingerprint=typeof sequence.videoSha256==="string"?sequence.videoSha256.trim().toLowerCase():"";
  if(!fingerprint){videosWithoutFingerprint++;continue;}
  const athlete=athleteById.get(sequence.athleteId);
  if(!athlete)continue;
  const partition=VALID_PARTITIONS.has(athlete.datasetSplit)?athlete.datasetSplit:"unassigned";
  if(!fingerprints.has(fingerprint))fingerprints.set(fingerprint,[]);
  fingerprints.get(fingerprint).push({sequenceId:sequence.id,athleteId:athlete.id,partition});
 }
 for(const [fingerprint,records] of fingerprints){
  const partitions=new Set(records.map(x=>x.partition));
  if(partitions.size>1)issues.push("duplicate-video-across-partitions:"+fingerprint.slice(0,12)+":"+[...partitions].sort().join(","));
 }
 if(videosWithoutFingerprint)warnings.push("videos-without-fingerprint:"+videosWithoutFingerprint);
 return{status:issues.length?"blocked":warnings.length?"review":"clear",issues,warnings,videoCount:[...fingerprints.values()].reduce((n,x)=>n+x.length,0),fingerprintedFiles:fingerprints.size,videosWithoutFingerprint};
}


/** Detects manually grouped training events that cross dataset partitions. */
export function validateSessionEventIsolation(sequences,sessions,athletes){
 const issues=[],warnings=[],athleteById=new Map((athletes||[]).map(a=>[a.id,a])),sessionById=new Map((sessions||[]).map(s=>[s.id,s])),groups=new Map();
 let sequencesWithoutSession=0, sessionsWithoutEventGroup=0;
 for(const sequence of sequences||[]){
  if(!sequence.sessionId){sequencesWithoutSession++;continue;}
  const session=sessionById.get(sequence.sessionId);
  if(!session){issues.push("unknown-session:"+sequence.id+":"+sequence.sessionId);continue;}
  if(session.athleteId!==sequence.athleteId)issues.push("session-athlete-mismatch:"+sequence.id);
  const group=typeof session.eventGroupId==="string"?session.eventGroupId.trim():"";
  if(!group){sessionsWithoutEventGroup++;continue;}
  const athlete=athleteById.get(sequence.athleteId);
  if(!athlete)continue;
  const partition=VALID_PARTITIONS.has(athlete.datasetSplit)?athlete.datasetSplit:"unassigned";
  if(!groups.has(group))groups.set(group,new Map());
  const members=groups.get(group);
  if(!members.has(partition))members.set(partition,new Set());
  members.get(partition).add(session.id);
 }
 for(const [group,partitions] of groups){
  if(partitions.size>1)issues.push("event-group-split-across-partitions:"+group+":"+[...partitions.keys()].sort().join(","));
 }
 if(sequencesWithoutSession)warnings.push("sequences-without-session:"+sequencesWithoutSession);
 if(sessionsWithoutEventGroup)warnings.push("sessions-without-event-group:"+sessionsWithoutEventGroup);
 return{status:issues.length?"blocked":warnings.length?"review":"clear",issues,warnings,eventGroupCount:groups.size};
}


/** Validates referential integrity between athlete, session, shot and pose capture records. */
export function validateSequenceLinkIntegrity(sequences,sessions,shots,athletes){
 const issues=[],warnings=[],athleteById=new Map((athletes||[]).map(x=>[x.id,x])),sessionById=new Map((sessions||[]).map(x=>[x.id,x])),shotById=new Map((shots||[]).map(x=>[x.id,x]));
 let linkedShots=0,unlinkedShots=0;
 for(const session of sessions||[]){
  if(!athleteById.has(session.athleteId))issues.push("session-unknown-athlete:"+session.id);
  if(session.bow&&athleteById.has(session.athleteId)&&session.bow!==athleteById.get(session.athleteId).bow)issues.push("session-bow-mismatch:"+session.id);
 }
 for(const shot of shots||[]){
  const session=sessionById.get(shot.sessionId);
  if(!session){issues.push("shot-unknown-session:"+shot.id);continue;}
  if(session.athleteId!==shot.athleteId)issues.push("shot-session-athlete-mismatch:"+shot.id);
  if(!athleteById.has(shot.athleteId))issues.push("shot-unknown-athlete:"+shot.id);
 }
 for(const sequence of sequences||[]){
  const athlete=athleteById.get(sequence.athleteId);
  if(!athlete){issues.push("sequence-unknown-athlete:"+sequence.id);continue;}
  if(sequence.bow&&sequence.bow!==athlete.bow)issues.push("sequence-athlete-bow-mismatch:"+sequence.id);
  if(!sequence.sessionId){warnings.push("sequence-without-session:"+sequence.id);continue;}
  const session=sessionById.get(sequence.sessionId);
  if(!session){issues.push("sequence-unknown-session:"+sequence.id);continue;}
  if(session.athleteId!==sequence.athleteId)issues.push("sequence-session-athlete-mismatch:"+sequence.id);
  if(sequence.bow&&session.bow&&sequence.bow!==session.bow)issues.push("sequence-session-bow-mismatch:"+sequence.id);
  if(sequence.shotId){
   linkedShots++;
   if(sequence.shotLinkMethod&&sequence.shotLinkMethod!=="manual")issues.push("sequence-shot-link-method-invalid:"+sequence.id);
   if(!sequence.shotLinkMethod)warnings.push("sequence-shot-link-method-legacy-or-unspecified:"+sequence.id);
   if(sequence.shotLinkedAt&&!Number.isFinite(Date.parse(sequence.shotLinkedAt)))warnings.push("sequence-shot-link-time-invalid:"+sequence.id);
   const shot=shotById.get(sequence.shotId);
   if(!shot)issues.push("sequence-unknown-shot:"+sequence.id+":"+sequence.shotId);
   else{
    if(shot.athleteId!==sequence.athleteId)issues.push("sequence-shot-athlete-mismatch:"+sequence.id);
    if(shot.sessionId!==sequence.sessionId)issues.push("sequence-shot-session-mismatch:"+sequence.id);
   }
  }else unlinkedShots++;
 }
 if(unlinkedShots)warnings.push("sequences-without-linked-shot:"+unlinkedShots);
 return{status:issues.length?"blocked":warnings.length?"review":"clear",issues,warnings,linkedShots,unlinkedShots};
}


/** Checks wall-clock capture bounds without inferring arrow-release time from score entry. */
export function validateCaptureTimeBounds(sequences){
 const issues=[],warnings=[];let timed=0,untimed=0;
 for(const sequence of sequences||[]){
  const start=Date.parse(sequence.captureStartedAt||""),end=Date.parse(sequence.captureEndedAt||"");
  if(!Number.isFinite(start)||!Number.isFinite(end)){untimed++;continue;}
  timed++;
  if(end<start)issues.push("capture-end-before-start:"+sequence.id);
  const captured=Date.parse(sequence.capturedAt||"");
  if(Number.isFinite(captured)&&(captured<start||captured>end))warnings.push("captured-at-outside-capture-window:"+sequence.id);
 }
 if(untimed)warnings.push("sequences-without-capture-time-bounds:"+untimed);
 return{status:issues.length?"blocked":warnings.length?"review":"clear",issues,warnings,timedSequences:timed,untimedSequences:untimed};
}


/**
 * Validates the local video store against pose-sequence and athlete records.
 * This catches orphaned/mis-owned blobs before dataset packaging; it does not
 * inspect video content or establish that two different files are independent.
 */
export function validateSequenceVideoIntegrity(sequences,videos,athletes){
 const issues=[],warnings=[];
 const sequenceById=new Map(),athleteById=new Map((athletes||[]).map(item=>[item?.id,item]));
 for(const sequence of sequences||[]){
  if(!sequence?.id){issues.push("sequence-video-missing-sequence-id");continue;}
  if(sequenceById.has(sequence.id))issues.push("duplicate-sequence-id-for-video-validation:"+sequence.id);
  else sequenceById.set(sequence.id,sequence);
 }
 const seenVideoIds=new Set();
 let validVideos=0,missingFingerprints=0;
 for(const video of videos||[]){
  const sequenceId=typeof video?.sequenceId==="string"?video.sequenceId.trim():"";
  if(!sequenceId){issues.push("video-record-missing-sequence-id");continue;}
  if(seenVideoIds.has(sequenceId)){issues.push("duplicate-video-record:"+sequenceId);continue;}
  seenVideoIds.add(sequenceId);
  const sequence=sequenceById.get(sequenceId);
  if(!sequence){issues.push("orphan-video-record:"+sequenceId);continue;}
  if(video.athleteId!==sequence.athleteId)issues.push("video-athlete-mismatch:"+sequenceId);
  const athlete=athleteById.get(sequence.athleteId);
  if(!athlete)issues.push("video-sequence-unknown-athlete:"+sequenceId);
  if(video.athleteId&&!athleteById.has(video.athleteId))issues.push("video-record-unknown-athlete:"+sequenceId);
  if(!video.blob||typeof video.blob.size!=="number"||!Number.isFinite(video.blob.size)||video.blob.size<0){
   issues.push("video-record-missing-or-invalid-blob:"+sequenceId);
  }else validVideos++;
  const fingerprint=typeof video.videoSha256==="string"?video.videoSha256.trim():"";
  if(!fingerprint)missingFingerprints++;
  else if(!/^[a-f0-9]{64}$/i.test(fingerprint))issues.push("video-fingerprint-invalid:"+sequenceId);
 }
 if(missingFingerprints)warnings.push("videos-without-sha256-fingerprint:"+missingFingerprints);
 return{status:issues.length?"blocked":warnings.length?"review":"clear",issues,warnings,videoRecordCount:(videos||[]).length,validVideoCount:validVideos,missingFingerprints};
}
