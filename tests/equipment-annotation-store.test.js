import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {EquipmentAnnotationStore} from "../src/equipment-annotation-store.js";

test("persists independent drafts for each bow component and restores them",async()=>{
 const store=new EquipmentAnnotationStore("recurvo");
 const common={athleteId:"athlete-persist-1",sequenceId:"sequence-persist-1"};
 await store.putDraft({...common,className:"string",box:{x1:.1,y1:.2,x2:.3,y2:.8},keypoints:[{name:"upper-tip",x:.2,y:.2,visibility:"visible"},{name:"lower-tip",x:.2,y:.8,visibility:"visible"}],timestampMs:1250});
 await store.putDraft({...common,className:"upperLimb",box:{x1:.4,y1:.1,x2:.6,y2:.5},keypoints:[{name:"limb-root",x:.5,y:.2,visibility:"visible"},{name:"upper-tip",x:.5,y:.4,visibility:"visible"}],timestampMs:2400});
 const stringDraft=await store.getDraft({...common,className:"string"});
 const limbDraft=await store.getDraft({...common,className:"upperLimb"});
 assert.deepEqual(stringDraft.box,{x1:.1,y1:.2,x2:.3,y2:.8});
 assert.deepEqual(limbDraft.box,{x1:.4,y1:.1,x2:.6,y2:.5});
 assert.equal(stringDraft.timestampMs,1250);
 assert.equal(limbDraft.timestampMs,2400);
 assert.equal((await store.listDrafts(common.athleteId,common.sequenceId)).length,2);
});

test("isolates draft storage by athlete, sequence and bow modality",async()=>{
 const recurve=new EquipmentAnnotationStore("recurvo");
 const compound=new EquipmentAnnotationStore("compuesto");
 const key={athleteId:"athlete-persist-2",sequenceId:"sequence-persist-2",className:"string"};
 await recurve.putDraft({...key,box:{x1:.1,y1:.1,x2:.4,y2:.8},keypoints:[]});
 await compound.putDraft({...key,box:{x1:.6,y1:.1,x2:.9,y2:.8},keypoints:[]});
 assert.equal((await recurve.getDraft(key)).box.x1,.1);
 assert.equal((await compound.getDraft(key)).box.x1,.6);
 assert.equal(await recurve.getDraft({...key,athleteId:"other-athlete"}),undefined);
});

test("deletes only the selected component draft",async()=>{
 const store=new EquipmentAnnotationStore("compuesto");
 const key={athleteId:"athlete-persist-3",sequenceId:"sequence-persist-3"};
 await store.putDraft({...key,className:"string",box:null,keypoints:[]});
 await store.putDraft({...key,className:"upperCam",box:null,keypoints:[]});
 await store.deleteDraft({...key,className:"string"});
 assert.equal(await store.getDraft({...key,className:"string"}),undefined);
 assert.ok(await store.getDraft({...key,className:"upperCam"}));
});
