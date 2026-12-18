/**
 * Single-view scale calibration for bow-equipment measurements.
 * This is a planar image scale, not a camera intrinsic or 3D calibration.
 * Use a known-length reference placed in the same plane/depth as the target.
 */
const pointValid=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;
export function createPlanarScaleCalibration({bow,view,frameWidth,frameHeight,referenceStart,referenceEnd,knownLengthMm,referencePlane,uncertaintyMm=1}){
 if(!["recurvo","compuesto"].includes(bow))throw new TypeError("Modalidad de arco no válida.");
 if(typeof view!=="string"||!view.trim()||!Number.isFinite(frameWidth)||!Number.isFinite(frameHeight)||frameWidth<=0||frameHeight<=0)throw new TypeError("Vista o dimensiones de cámara inválidas.");
 if(!pointValid(referenceStart)||!pointValid(referenceEnd)||!Number.isFinite(knownLengthMm)||knownLengthMm<=0)throw new TypeError("Referencia geométrica inválida.");
 if(typeof referencePlane!=="string"||!referencePlane.trim())throw new TypeError("Debes identificar el plano de referencia.");
 const dx=(referenceEnd.x-referenceStart.x)*frameWidth,dy=(referenceEnd.y-referenceStart.y)*frameHeight;
 const pixelLength=Math.hypot(dx,dy);
 if(pixelLength<20)throw new RangeError("La referencia ocupa muy pocos píxeles para calibrar con fiabilidad.");
 if(!Number.isFinite(uncertaintyMm)||uncertaintyMm<0||uncertaintyMm>knownLengthMm*.25)throw new RangeError("Incertidumbre declarada fuera de rango.");
 return Object.freeze({id:globalThis.crypto?.randomUUID?.()||"cal-"+Date.now(),bow,view,frameWidth,frameHeight,
  referencePlane,knownLengthMm,pixelLength,mmPerPixel:knownLengthMm/pixelLength,
  relativeUncertainty:uncertaintyMm/knownLengthMm,uncertaintyMm,
  method:"single-view-planar-scale",createdAt:new Date().toISOString(),
  limitation:"Válida solo para objetos aproximadamente coplanares con la referencia; no corrige perspectiva ni produce medidas 3D."});
}
export function measureCalibratedDistance({start,end,calibration,bow,view,frameWidth,frameHeight}){
 if(!calibration||calibration.method!=="single-view-planar-scale")throw new TypeError("Calibración no válida.");
 if(calibration.bow!==bow||calibration.view!==view||calibration.frameWidth!==frameWidth||calibration.frameHeight!==frameHeight)throw new Error("La calibración no corresponde a esta modalidad, vista o resolución.");
 if(!pointValid(start)||!pointValid(end))throw new TypeError("Puntos de medición inválidos.");
 const pixels=Math.hypot((end.x-start.x)*frameWidth,(end.y-start.y)*frameHeight);
 const mm=pixels*calibration.mmPerPixel;
 return {pixels,millimeters:mm,uncertaintyMm:mm*calibration.relativeUncertainty,
  calibrationId:calibration.id,method:calibration.method,dimension:"2D-planar",
  limitation:calibration.limitation};
}
