import { EQUIPMENT_CLASSES, auditEquipmentDataset } from "./equipment-annotation-dataset.js";

const FINE_COMPONENTS = new Set(["string","upperCable","lowerCable","peepSight","dLoop","clicker","plunger"]);
export const EQUIPMENT_SAMPLE_TARGETS = Object.freeze({ standard: 200, fine: 500 });

/**
 * Reports dataset preparation separately from actual model training.
 * The percentage is a transparent share of the indicative minimum annotation
 * targets across every class in the selected bow modality. It is not accuracy.
 */
export function summarizeEquipmentModelProgress(annotations, bow, { weightsInstalled = false, runtimeInstalled = false } = {}) {
  if (!EQUIPMENT_CLASSES[bow]) throw new TypeError("Modalidad de arco no válida.");
  const audit = auditEquipmentDataset(annotations, { bow });
  const classes = Object.entries(audit.classes).map(([key, stat]) => {
    const target = FINE_COMPONENTS.has(key) ? EQUIPMENT_SAMPLE_TARGETS.fine : EQUIPMENT_SAMPLE_TARGETS.standard;
    return {
      key,
      approvedSamples: stat.approvedObjects,
      target,
      progressPercent: Math.min(100, Math.round(stat.approvedObjects / target * 100)),
      approvedAnnotations: stat.approvedAnnotations,
      athleteCount: stat.athleteCount,
      viewCoverage: stat.viewCoverage
    };
  });
  const recommendations = [];
  for (const item of classes) {
    const missing = Math.max(0, item.target - item.approvedSamples);
    if (!item.approvedSamples) recommendations.push({ key:item.key, priority:"alta", message:"Aún no hay muestras aprobadas de este componente." });
    else if (missing > 0) recommendations.push({ key:item.key, priority:missing > item.target * 0.75 ? "alta" : "media", message:"Faltan " + missing + " muestras aprobadas para alcanzar la meta orientativa." });
    if (item.athleteCount < 5 && item.approvedSamples > 0) recommendations.push({ key:item.key, priority:"media", message:"Ampliar diversidad: actualmente hay " + item.athleteCount + " arqueros; objetivo orientativo: 5." });
    if (item.viewCoverage.length < 3 && item.approvedSamples > 0) recommendations.push({ key:item.key, priority:"media", message:"Ampliar perspectivas: actualmente " + item.viewCoverage.length + " vista(s); procurar lateral izquierda, lateral derecha y frontal." });
  }
  const totalTarget = classes.reduce((sum, item) => sum + item.target, 0);
  const totalApproved = classes.reduce((sum, item) => sum + item.approvedSamples, 0);
  const dataPreparationPercent = totalTarget ? Math.min(100, Math.round(totalApproved / totalTarget * 100)) : 0;
  const trained = Boolean(weightsInstalled && runtimeInstalled);
  return {
    bow,
    dataPreparationPercent,
    approvedSamples: totalApproved,
    targetSamples: totalTarget,
    approvedAnnotations: audit.approvedAnnotationCount,
    invalidAnnotations: audit.invalidAnnotationCount,
    partitions: audit.partitionCounts,
    classes,
    recommendations,
    missingClasses: audit.missingTrainingClasses,
    trainingProgressPercent: trained ? null : 0,
    weightsInstalled: Boolean(weightsInstalled),
    runtimeInstalled: Boolean(runtimeInstalled),
    modelReady: trained,
    trainingReadiness: audit.trainingReadiness,
    note: "El avance de preparación mide etiquetas aprobadas frente a metas orientativas por clase. No mide precisión ni aprendizaje del modelo."
  };
}
