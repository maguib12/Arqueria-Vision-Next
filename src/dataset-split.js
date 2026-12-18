const VALID_PARTITIONS=new Set(["train","validation","test"]);

/**
 * Checks athlete-level split isolation for a candidate dataset.
 * Profile identity is treated as the grouping key; the validator cannot
 * determine whether two separate profiles represent the same human.
 */
export function validateAthleteSplitIsolation(sequences,athletes,expectedPartition,bow){
 const issues=[],warnings=[],athleteById=new Map((athletes||[]).map(athlete=>[athlete.id,athlete]));
 const sequenceIds=new Set(),athleteIds=new Set(),partitionByAthlete=new Map();
 if(!VALID_PARTITIONS.has(expectedPartition))issues.push("invalid-target-partition");
 for(const sequence of sequences||[]){
  if(sequenceIds.has(sequence.id))issues.push("duplicate-sequence-id:"+sequence.id);
  sequenceIds.add(sequence.id);
  const athlete=athleteById.get(sequence.athleteId);
  if(!athlete){issues.push("unknown-athlete:"+sequence.athleteId);continue;}
  athleteIds.add(athlete.id);
  if(athlete.bow!==bow)issues.push("athlete-bow-mismatch:"+athlete.id);
  const partition=VALID_PARTITIONS.has(athlete.datasetSplit)?athlete.datasetSplit:"unassigned";
  if(partition!==expectedPartition)issues.push("athlete-partition-mismatch:"+athlete.id+":"+partition);
  if(partitionByAthlete.has(athlete.id)&&partitionByAthlete.get(athlete.id)!==partition)issues.push("athlete-multiple-partitions:"+athlete.id);
  partitionByAthlete.set(athlete.id,partition);
 }
 if(athleteIds.size<2)warnings.push("fewer-than-two-athletes-for-generalization-check");
 return{status:issues.length?"blocked":warnings.length?"review":"clear",issues,warnings,athleteCount:athleteIds.size,sequenceCount:(sequences||[]).length,partition:expectedPartition,splitUnit:"athlete-profile"};
}
