import test from "node:test";
import assert from "node:assert/strict";
import {mapPointerToCanvas,EquipmentAnnotationDrafts,validateEquipmentEndpoints} from "../src/equipment-annotation-editor.js";
test("map pointer coordinates from scaled CSS canvas to native pixels",()=>{assert.deepEqual(mapPointerToCanvas(210,120,{left:10,top:20,width:400,height:200},1600,800),{x:800,y:400});});
test("clamps pointer outside canvas to valid image boundaries",()=>{assert.deepEqual(mapPointerToCanvas(0,999,{left:10,top:20,width:400,height:200},1600,800),{x:0,y:800});});
test("keeps independent box and keypoints for each component",()=>{const drafts=new EquipmentAnnotationDrafts();drafts.save("string",{box:{x1:.1,y1:.2,x2:.3,y2:.8},keypoints:[{name:"upper-tip",x:.2,y:.2}]});drafts.save("upperLimb",{box:{x1:.4,y1:.1,x2:.6,y2:.9},keypoints:[{name:"limb-root",x:.5,y:.8}]});assert.equal(drafts.load("string").box.x1,.1);assert.equal(drafts.load("upperLimb").box.x1,.4);});
test("requires rope start and end anchors, not just two arbitrary points",()=>{assert.equal(validateEquipmentEndpoints("string",[{name:"upper-tip"},{name:"custom"}]).valid,false);assert.deepEqual(validateEquipmentEndpoints("string",[{name:"upper-tip"},{name:"lower-tip"}]),{valid:true,missing:[]});});
test("requires limb root and tip endpoints",()=>{assert.deepEqual(validateEquipmentEndpoints("upperLimb",[{name:"upper-tip"},{name:"limb-root"}]),{valid:true,missing:[]});});
