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
  if(athlete.bow!==bow)continue;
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
