/**
 * Tracking geometry and isolated persistence for bow equipment.
 *
 * This module deliberately does not pretend to detect bow parts by itself.
 * A trained detector must supply class-labelled boxes/keypoints. This layer
 * validates, associates, smooths and quality-gates those observations.
 */
export const BOW_EQUIPMENT = Object.freeze({
  recurvo: Object.freeze({
    database: "arqueria-equipment-recurvo",
    components: Object.freeze({
      string: { label: "Cuerda", minAnchors: 2 },
      upperLimb: { label: "Pala superior", minAnchors: 2 },
      lowerLimb: { label: "Pala inferior", minAnchors: 2 },
      riser: { label: "Cuerpo / riser", minAnchors: 2 },
      grip: { label: "Empuñadura", minAnchors: 2 },
      arrow: { label: "Flecha", minAnchors: 2 },
      arrowRest: { label: "Reposaflechas", minAnchors: 2 },
      nockingPoint: { label: "Punto de encoque", minAnchors: 2 },
      stabilizer: { label: "Estabilizador (legado)", minAnchors: 2 },
      longStabilizer: { label: "Estabilizador largo", minAnchors: 2 },
      sideStabilizer: { label: "Estabilizadores laterales", minAnchors: 2 },
      sight: { label: "Mira", minAnchors: 2 },
      clicker: { label: "Clicker", minAnchors: 2 },
      plunger: { label: "Button / plunger", minAnchors: 2 },
      fingerTab: { label: "Protector de dedos / tab", minAnchors: 2 },
      stringServing: { label: "Forro de cuerda", minAnchors: 2 }
    })
  }),
  compuesto: Object.freeze({
    database: "arqueria-equipment-compuesto",
    components: Object.freeze({
      string: { label: "Cuerda", minAnchors: 2 },
      upperLimb: { label: "Pala superior", minAnchors: 2 },
      lowerLimb: { label: "Pala inferior", minAnchors: 2 },
      riser: { label: "Cuerpo / riser", minAnchors: 2 },
      grip: { label: "Empuñadura", minAnchors: 2 },
      arrow: { label: "Flecha", minAnchors: 2 },
      arrowRest: { label: "Reposaflechas", minAnchors: 2 },
      nockingPoint: { label: "Punto de encoque / D-loop", minAnchors: 2 },
      stabilizer: { label: "Estabilizador (legado)", minAnchors: 2 },
      longStabilizer: { label: "Estabilizador largo", minAnchors: 2 },
      sideStabilizer: { label: "Estabilizadores laterales", minAnchors: 2 },
      upperCable: { label: "Cable superior", minAnchors: 2 },
      lowerCable: { label: "Cable inferior", minAnchors: 2 },
      upperCam: { label: "Leva superior", minAnchors: 2 },
      lowerCam: { label: "Leva inferior", minAnchors: 2 },
      sight: { label: "Mira / scope", minAnchors: 2 },
      peepSight: { label: "Peep sight", minAnchors: 2 },
      dLoop: { label: "D-loop", minAnchors: 2 },
      releaseAid: { label: "Disparador mecánico", minAnchors: 2 },
      cableGuard: { label: "Guía de cables", minAnchors: 2 },
      cableSlide: { label: "Deslizador de cables", minAnchors: 2 },
      idlerWheel: { label: "Rueda guía superior", minAnchors: 2 },
      limbBolt: { label: "Perno de pala", minAnchors: 2 },
      stringServing: { label: "Forro de cuerda", minAnchors: 2 }
    })
  })
});
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const finitePoint = p => p && Number.isFinite(p.x) && Number.isFinite(p.y) &&
  p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
const center = b => ({ x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 });
const validBox = b => b && [b.x1,b.y1,b.x2,b.y2].every(Number.isFinite) &&
  b.x1 >= 0 && b.y1 >= 0 && b.x2 <= 1 && b.y2 <= 1 &&
  b.x2 > b.x1 && b.y2 > b.y1;
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const smoothBox = (oldBox,newBox,alpha) => Object.fromEntries(
  ["x1","y1","x2","y2"].map(k=>[k,oldBox[k]+alpha*(newBox[k]-oldBox[k])])
);
function componentGeometry(anchors, frameWidth=1, frameHeight=1) {
  const points=anchors.map(p=>({x:p.x*frameWidth,y:p.y*frameHeight}));
  const mean=points.reduce((a,p)=>({x:a.x+p.x/points.length,y:a.y+p.y/points.length}),{x:0,y:0});
  let xx=0,xy=0,yy=0;
  for(const p of points){const x=p.x-mean.x,y=p.y-mean.y;xx+=x*x;xy+=x*y;yy+=y*y;}
  const angle=.5*Math.atan2(2*xy,xx-yy),ux=Math.cos(angle),uy=Math.sin(angle);
  const projections=points.map(p=>(p.x-mean.x)*ux+(p.y-mean.y)*uy);
  const min=Math.min(...projections),max=Math.max(...projections),span=max-min;
  const start={x:mean.x+min*ux,y:mean.y+min*uy},end={x:mean.x+max*ux,y:mean.y+max*uy};
  const residual=Math.sqrt(points.reduce((sum,p,i)=>{
    const projected=projections[i];const dx=p.x-(mean.x+projected*ux),dy=p.y-(mean.y+projected*uy);
    return sum+dx*dx+dy*dy;
  },0)/points.length);
  return {method:"2d-principal-axis",anchorCount:points.length,
    center:{x:mean.x/frameWidth,y:mean.y/frameHeight},
    axis:{start:{x:start.x/frameWidth,y:start.y/frameHeight},end:{x:end.x/frameWidth,y:end.y/frameHeight}},
    lengthPx:span,angleDeg:angle*180/Math.PI,lineFitRmsPx:residual,
    frameWidth,frameHeight,units:"pixels; not physical dimensions"};
}
function validateDetection(d, component, minConfidence) {
  if (!d || d.component !== component || !validBox(d.box) ||
      !Number.isFinite(d.confidence) || d.confidence < minConfidence) return false;
  const anchors = Array.isArray(d.anchors) ? d.anchors : [];
  return anchors.length >= 2 && anchors.every(finitePoint) &&
    anchors.every(p => Number.isFinite(p.confidence) && p.confidence >= minConfidence);
}
export class BowEquipmentTracker {
  constructor(bow, options={}) {
    if (!BOW_EQUIPMENT[bow]) throw new TypeError("Modalidad de arco no válida.");
    this.bow=bow;
    this.minConfidence=options.minConfidence ?? .75;
    this.maxGapMs=options.maxGapMs ?? 200;
    this.alpha=options.smoothingAlpha ?? .35;
    if(this.minConfidence<.5||this.minConfidence>1||this.maxGapMs<1||
       this.alpha<=0||this.alpha>1) throw new RangeError("Parámetros de seguimiento fuera de rango.");
    this.previous=new Map();
  }
  update({timestampMs, detections=[], frameWidth=1, frameHeight=1}) {
    if(!Number.isFinite(timestampMs)||!Array.isArray(detections)||!Number.isFinite(frameWidth)||!Number.isFinite(frameHeight)||frameWidth<=0||frameHeight<=0)
      throw new TypeError("Frame o timestamp inválido.");
    const components=BOW_EQUIPMENT[this.bow].components, output={};
    for(const [key,definition] of Object.entries(components)) {
      const candidates=detections.filter(d=>validateDetection(d,key,this.minConfidence))
        .map(d=>({...d,center:center(d.box)}));
      const prior=this.previous.get(key);
      let selected=null;
      if(candidates.length) {
        candidates.sort((a,b)=>{
          const score=d=>d.confidence-(prior?Math.min(distance(d.center,prior.center),1)*.25:0);
          return score(b)-score(a);
        });
        selected=candidates[0];
      }
      const continuous=!!selected&&!!prior&&timestampMs>prior.timestampMs&&
        timestampMs-prior.timestampMs<=this.maxGapMs;
      if(!selected) {
        output[key]={label:definition.label,status:"occluded",observed:false,
          confidence:null,box:null,anchors:[],timestampMs,
          reason:"Sin detección válida; no se inventa ni extrapola la posición."};
        if(prior&&timestampMs-prior.timestampMs>this.maxGapMs)this.previous.delete(key);
        continue;
      }
      const box=continuous?smoothBox(prior.box,selected.box,this.alpha):selected.box;
      const anchors=selected.anchors.map(p=>({...p}));
      const result={label:definition.label,status:"tracked",observed:true,
        confidence:clamp(selected.confidence,0,1),box,anchors,geometry:componentGeometry(anchors,frameWidth,frameHeight),timestampMs,
        continuous,rawBox:selected.box};
      output[key]=result;
      this.previous.set(key,{timestampMs,box,center:center(box)});
    }
    return {bow:this.bow,timestampMs,components:output,
      observedCount:Object.values(output).filter(x=>x.observed).length,
      totalComponents:Object.keys(components).length,
      quality:Object.values(output).every(x=>x.observed)?"complete":
        Object.values(output).some(x=>x.observed)?"partial":"insufficient"};
  }
  reset(){this.previous.clear();}
}
export function createEquipmentSample({bow,athleteId,sequenceId,timestampMs,frameWidth,
  frameHeight,view,tracking,calibrationId=null}) {
  if(!BOW_EQUIPMENT[bow]||!athleteId||!sequenceId||!Number.isFinite(timestampMs)||
    !Number.isFinite(frameWidth)||!Number.isFinite(frameHeight)||frameWidth<=0||frameHeight<=0||
    !tracking||tracking.bow!==bow) throw new TypeError("Metadatos de muestra incompletos o incompatibles.");
  return {id:crypto.randomUUID(),bow,athleteId,sequenceId,timestampMs,frameWidth,frameHeight,
    view:view||"unspecified",calibrationId,components:tracking.components,
    observedCount:tracking.observedCount,totalComponents:tracking.totalComponents,
    quality:tracking.quality,createdAt:new Date().toISOString(),schemaVersion:1};
}
/** Each bow style is persisted in a physically separate IndexedDB database. */
export class BowEquipmentDatabase {
  constructor(bow){if(!BOW_EQUIPMENT[bow])throw new TypeError("Modalidad no válida.");this.bow=bow;this.promise=null;}
  open(){
    if(this.promise)return this.promise;
    if(!globalThis.indexedDB) return Promise.reject(new Error("IndexedDB no está disponible."));
    this.promise=new Promise((resolve,reject)=>{
      const request=indexedDB.open(BOW_EQUIPMENT[this.bow].database,1);
      request.onupgradeneeded=()=>{
        const db=request.result;
        if(!db.objectStoreNames.contains("calibrations")){
          const calibrations=db.createObjectStore("calibrations",{keyPath:"id"});
          calibrations.createIndex("bow","bow",{unique:false});
          calibrations.createIndex("view","view",{unique:false});
        }
        if(!db.objectStoreNames.contains("samples")){
          const store=db.createObjectStore("samples",{keyPath:"id"});
          store.createIndex("athleteId","athleteId",{unique:false});
          store.createIndex("sequenceId","sequenceId",{unique:false});
          store.createIndex("timestampMs","timestampMs",{unique:false});
        }
      };
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error||new Error("No se pudo abrir la base de datos de equipamiento."));
    });
    return this.promise;
  }
  async put(sample){
    if(sample?.bow!==this.bow)throw new TypeError("No se permite mezclar modalidades en esta base de datos.");
    const db=await this.open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("samples","readwrite");tx.objectStore("samples").put(sample);
      tx.oncomplete=()=>resolve(sample);tx.onerror=()=>reject(tx.error||new Error("No se pudo guardar la muestra."));
      tx.onabort=()=>reject(tx.error||new Error("Guardado cancelado."));
    });
  }
  async putCalibration(calibration){
    if(!calibration||calibration.bow!==this.bow||calibration.method!=="single-view-planar-scale"||
      !calibration.id||!calibration.view||!Number.isFinite(calibration.mmPerPixel)||
      calibration.mmPerPixel<=0||!Number.isFinite(calibration.frameWidth)||!Number.isFinite(calibration.frameHeight))
      throw new TypeError("Calibración incompatible con la base de datos de esta modalidad.");
    const db=await this.open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("calibrations","readwrite");tx.objectStore("calibrations").put(calibration);
      tx.oncomplete=()=>resolve(calibration);tx.onerror=()=>reject(tx.error||new Error("No se pudo guardar la calibración."));
      tx.onabort=()=>reject(tx.error||new Error("Guardado de calibración cancelado."));
    });
  }
  async getCalibration(id){
    const db=await this.open();
    return new Promise((resolve,reject)=>{
      const request=db.transaction("calibrations","readonly").objectStore("calibrations").get(id);
      request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error);
    });
  }
  async calibrationsByView(view){
    const db=await this.open();
    return new Promise((resolve,reject)=>{
      const request=db.transaction("calibrations","readonly").objectStore("calibrations").index("view").getAll(view);
      request.onsuccess=()=>resolve(request.result.filter(row=>row.bow===this.bow));request.onerror=()=>reject(request.error);
    });
  }
  async byAthlete(athleteId){
    const db=await this.open();
    return new Promise((resolve,reject)=>{
      const request=db.transaction("samples","readonly").objectStore("samples").index("athleteId").getAll(athleteId);
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
  }
}
