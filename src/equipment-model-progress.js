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
    missingClasses: audit.missingTrainingClasses,
    trainingProgressPercent: trained ? null : 0,
    weightsInstalled: Boolean(weightsInstalled),
    runtimeInstalled: Boolean(runtimeInstalled),
    modelReady: trained,
    trainingReadiness: audit.trainingReadiness,
    note: "El avance de preparación mide etiquetas aprobadas frente a metas orientativas por clase. No mide precisión ni aprendizaje del modelo."
  };
}
