import { db } from "./db.js";
import { CameraPoseCoach } from "./camera.js";
import { buildAthleteBaselines } from "./athlete-baseline.js";
import { validateAthleteSplitIsolation, validateCaptureFingerprintIsolation, validateSessionEventIsolation, validateSequenceLinkIntegrity, validateCaptureTimeBounds, validateSequenceVideoIntegrity } from "./dataset-split.js";
import { normalizePoseSequence, assessNormalizedSequence } from "./dataset-preprocessing.js";
import { assessVideoPoseSynchronization } from "./video-sync.js";
import { analyzeVideoFile } from "./video-analyzer.js";
import { buildShotPhaseIntervals, validateShotTiming } from "./video-phase.js";
import { drawHeadAlignmentOverlay } from "./head-alignment.js";
import { createHeadNeutralBaseline, compareHeadToNeutral, headBaselineKey } from "./head-neutral-baseline.js";
import { analyzeHeadPhaseTimeline, HEAD_PHASE_METRICS } from "./head-phase-analysis.js";
import { analyzeHandPhaseTimeline, HAND_PHASE_METRICS } from "./hand-phase-analysis.js";
import { analyzeHandRoleTimeline } from "./hand-role-analysis.js";
import { compareShotConsistency } from "./shot-consistency.js";
import { analyzeAthleteProgression } from "./athlete-progression.js";
import { readDeviceProfile } from "./device-adaptation.js";
import { buildTemporalWindows, summarizeTemporalWindows, assessPhaseAnnotationConsistency, comparePhaseAnnotations, validatePhaseAdjudication, archiveAdjudicationRevision } from "./temporal-dataset.js";
import { createEquipmentAnnotation, findNearestSequenceFrame, buildEquipmentTrainingPackage, buildEquipmentQuarantinePackage, auditEquipmentDataset, auditSequenceIntegrity } from "./equipment-annotation-dataset.js";
import { EquipmentAnnotationStore, EQUIPMENT_CLASS_LABELS, EQUIPMENT_CLASSES } from "./equipment-annotation-store.js";
import { summarizeEquipmentModelProgress } from "./equipment-model-progress.js";
import { sampleLocalVideoFrames } from "./equipment-video-ingest.js";
import { buildEquipmentTracks } from "./equipment-tracking.js";
import { EquipmentTemplateTracker } from "./equipment-template-tracker.js";
import { mapPointerToCanvas, EquipmentAnnotationDrafts, validateEquipmentEndpoints } from "./equipment-annotation-editor.js";
import { buildSectionComparison, buildPhaseTrajectories, buildPhaseReferenceDeviation, SECTION_METRIC_LABELS } from "./section-comparison.js";

const $ = (selector) => document.querySelector(selector);
let deferredInstallPrompt = null;
function updateDeviceProfile(){
 const profile=readDeviceProfile({window,navigator,isSecureContext,deferredInstallPrompt});
 document.documentElement.dataset.device=profile.formFactor;
 document.documentElement.dataset.input=profile.inputMode;
 document.documentElement.dataset.orientation=profile.orientation;
 const label={phone:"Celular",tablet:"Tablet",desktop:"PC"}[profile.formFactor];
 const mode=profile.inputMode==="touch"?"táctil":"mouse/teclado";
 const appMode=profile.standalone?" · app instalada":" · navegador";
 const target=$("#device-profile");if(target)target.textContent=label+" · "+mode+" · "+profile.orientation+appMode;
}
updateDeviceProfile();
window.addEventListener("resize",updateDeviceProfile,{passive:true});
window.addEventListener("orientationchange",updateDeviceProfile,{passive:true});

const uuid = () => crypto.randomUUID();
const dateLabel = (value) => new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
let selectedAthlete = null;
let activeSession = null;
let cameraCoach = null;
let activeCameraView = null;
let videoRecorder = null, videoChunks = [], videoRecordingStartPerf = null, activeReviewObjectUrl = null, poseReviewRenderToken = 0, poseRecordingStartedAt = null;
let captureVisibleStreak = 0, captureProtocolReady = false, activeCaptureProtocol = null;
let recentHeadFrames = [];
const CAPTURE_CHECKS = ["view","fixed","framing","anatomy","lighting"];
const CAPTURE_LANDMARK_IDS = [2,5,11,12,13,14,15,16,23,24];
const CAMERA_VIEWS = {
 "lateral-left": {label:"Lateral izquierda",hint:"Observa alineación corporal, codo, muñeca de anclaje, cabeza y relación muñeca-ojo."},
 "lateral-right": {label:"Lateral derecha",hint:"Observa los mismos parámetros desde el lado contrario; la interpretación depende de la lateralidad del arquero."},
 superior: {label:"Superior",hint:"Observa orientación del tronco, línea de hombros y desviaciones laterales. Instala la cámara elevada y firmemente asegurada."},
 frontal: {label:"Frontal",hint:"Observa simetría de hombros, inclinación, posición de codos, cabeza y desplazamientos laterales."}
};
const CAMERA_GUIDES = {
 "lateral-left":{title:"Vista lateral izquierda",placement:"Coloca la cámara a un costado del arquero, aproximadamente perpendicular a la línea de tiro, del lado izquierdo que deseas observar. Mantén todo el cuerpo y ambas manos dentro del encuadre.",checks:["Cámara fuera del pasillo de tiro y de la trayectoria de la flecha.","Incluye cabeza, hombros, codos, muñecas, caderas y pies cuando sea posible.","Evita que el arco o el propio cuerpo oculten de forma persistente los puntos que deseas estudiar."],safety:"Mantén cámara y operador fuera de la línea de tiro. No invadas el área de seguridad ni te acerques al arquero mientras esté en posición de disparo.",diagram:"side-left"},
 "lateral-right":{title:"Vista lateral derecha",placement:"Coloca la cámara al costado opuesto, aproximadamente perpendicular a la línea de tiro. Usa el mismo encuadre y distancia en futuras sesiones de esta vista.",checks:["Cámara fuera del pasillo de tiro y de la trayectoria de la flecha.","Incluye cabeza, hombros, codos, muñecas, caderas y pies cuando sea posible.","Registra el lado físico real; no lo deduzcas del reflejo de la previsualización."],safety:"Mantén cámara y operador fuera de la línea de tiro. No invadas el área de seguridad ni te acerques al arquero mientras esté en posición de disparo.",diagram:"side-right"},
 superior:{title:"Vista superior",placement:"Usa únicamente un soporte elevado diseñado y asegurado para esa carga. Encuadra el cuerpo desde arriba sin ubicar el dispositivo sobre la trayectoria de la flecha ni sobre personas.",checks:["Soporte elevado asegurado y revisado antes de iniciar la práctica.","Dispositivo fuera de la trayectoria de flecha y sin riesgo de caída sobre el arquero.","No uses esta vista para interpretar ángulos biomecánicos: el modelo cenital no está validado."],safety:"No montes equipos improvisados sobre el arquero, el blanco o el corredor de tiro. Si no existe una ubicación elevada segura, no realices esta toma.",diagram:"top"},
 frontal:{title:"Vista frontal",placement:"La vista frontal puede quedar alineada con la dirección de disparo. No coloques cámara ni operador delante del arquero ni en el corredor de flecha. Solo usa una posición lateralmente desplazada y aprobada por el responsable de seguridad.",checks:["Ubicación lateral fuera de la línea de tiro y de toda trayectoria posible.","No hay personas ni equipos delante del arquero durante el disparo.","La vista real y el ángulo de observación quedan anotados para repetir la configuración."],safety:"Si no se puede obtener una vista frontal segura sin entrar en el corredor de tiro, no grabes esta perspectiva durante disparos reales. Prioriza una toma lateral.",diagram:"front"}
};
function renderCameraGuide(){
 const view=selectedCameraView(),guide=CAMERA_GUIDES[view],bow=selectedAthlete?.bow||"recurvo";
 $("#camera-guide-title").textContent=guide.title;$("#camera-guide-placement").textContent=guide.placement;$("#camera-guide-mode").textContent=bowLabel(bow);$("#camera-guide-safety").textContent=guide.safety;
 $("#camera-guide-bow-note").textContent=bow==="compuesto"?"Modalidad compuesto: procura que el encuadre incluya el arco completo, visor, zona de disparador/mano de cuerda y mano de arco, sin asumir que el modelo detecta con precisión esos elementos.":"Modalidad recurvo: procura incluir el arco completo, estabilizadores si los hay, mano de cuerda y mano de arco; la cámara no confirma contacto con cuerda ni punto de anclaje.";
 const list=$("#camera-guide-checks");list.replaceChildren();guide.checks.forEach(item=>{const li=document.createElement("li");li.textContent=item;list.append(li);});$("#camera-guide-diagram").dataset.view=guide.diagram;
}
function selectedCameraView(){return $("#camera-view")?.value||"lateral-left";}
function selectedCameraFacingMode(){return $("#camera-facing")?.value||"environment";}
function currentHeadBaseline(view=activeCameraView||selectedCameraView()){
 const key=headBaselineKey(selectedAthlete?.bow,view);
 return selectedAthlete?.headAlignmentBaselines?.[key]||null;
}
function renderHeadNeutralFeedback(comparison){
 const root=$("#head-baseline-live");if(!root)return;root.replaceChildren();
 if(!comparison||comparison.status==="no-baseline"){
  const p=document.createElement("p");p.className="muted";p.textContent="No hay una postura neutral guardada para esta modalidad y perspectiva. Mantén la postura neutral y calibra antes de grabar.";root.append(p);return;
 }
 if(comparison.status==="insufficient"){
  const p=document.createElement("p");p.className="muted";p.textContent="La referencia existe, pero no hay suficientes puntos visibles para comparar esta muestra.";root.append(p);return;
 }
 const heading=document.createElement("p");heading.className="muted";heading.textContent=comparison.status==="deviation-detected"?"Cambio respecto a la postura neutral guardada:":"Postura dentro de la variación de referencia:";root.append(heading);
 comparison.changes.forEach(item=>{
  const row=document.createElement("div");row.className="metric-row";
  const label=document.createElement("span");label.textContent=item.label;
  const value=document.createElement("strong");value.textContent=(item.delta>0?"+":"")+item.delta+" "+item.unit;
  if(item.status==="changed")value.className="head-deviation-value";
  row.append(label,value);root.append(row);
 });
}

$("#camera-view").addEventListener("change",()=>{const view=CAMERA_VIEWS[selectedCameraView()];$("#camera-view-hint").textContent=view.hint;renderCameraGuide();if(cameraCoach){toast("Detén la cámara antes de cambiar la perspectiva.");}});

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("show");
  window.setTimeout(() => node.classList.remove("show"), 2600);
}

async function shutdownCamera(saveRecording=true){
 if(!cameraCoach)return;
 if(cameraCoach.recording&&saveRecording&&selectedAthlete&&activeSession){
  const frames=cameraCoach.stopRecording();const video=await finishVideoRecording();
  await savePoseSequence(frames,video,activeCaptureProtocol);activeCaptureProtocol=null;
 }else{if(cameraCoach.recording)cameraCoach.stopRecording();await finishVideoRecording();}
 await cameraCoach.dispose();cameraCoach=null;activeCameraView=null;$("#camera-view").disabled=false;$("#camera-facing").disabled=false;$("#camera-stage").dataset.facingMode="";
 $("#camera-start").classList.remove("hidden");$("#camera-start").disabled=false;
 $("#record-pose").classList.add("hidden");$("#record-pose").textContent="Grabar secuencia";$("#record-pose").classList.remove("is-recording");
 $("#camera-stop").classList.add("hidden");$("#camera-switch").classList.add("hidden");$("#camera-placeholder").classList.remove("hidden");
}
function renderLiveMetrics(result,hands=[]){const root=$("#live-metrics");if(!root||!result)return;const names={leftElbowAngle:"Codo izquierdo",rightElbowAngle:"Codo derecho",leftShoulderAngle:"Hombro izquierdo",rightShoulderAngle:"Hombro derecho",eyeHeight:"Altura de los ojos en imagen",eyeHeightRelativeToShoulders:"Altura de ojos respecto a hombros",eyeLineTilt:"Inclinación de la línea ocular",headTiltRelativeToShoulders:"Inclinación de cabeza respecto a hombros",headPitchAngle:"Inclinación adelante/atrás de cabeza",headForwardOffset:"Adelantamiento de cabeza (longitudes de torso)",shoulderLineTilt:"Inclinación hombros",shoulderHeightDifference:"Diferencia de altura de hombros",wristHeightDifference:"Diferencia de altura de muñecas",leftWristToEyeDistance:"Muñeca izq. a ojo",rightWristToEyeDistance:"Muñeca der. a ojo",leftWristHeight:"Altura muñeca izq.",rightWristHeight:"Altura muñeca der.",leftShoulderHeight:"Altura hombro izquierdo (imagen)",rightShoulderHeight:"Altura hombro derecho (imagen)",leftShoulderRelativeHeight:"Hombro izquierdo respecto a caderas",rightShoulderRelativeHeight:"Hombro derecho respecto a caderas",leftShoulderToHipDistance:"Distancia hombro-cadera izquierda",rightShoulderToHipDistance:"Distancia hombro-cadera derecha",pelvicLineTilt:"Inclinación de línea pélvica",pelvicHeightDifference:"Desnivel de caderas",pelvicTiltRelativeToShoulders:"Inclinación pelvis respecto a hombros",pelvisCenterHeight:"Altura del centro de pelvis (imagen)",shoulderMidpointToPelvisHeight:"Altura de hombros respecto a pelvis (longitudes de torso)",bowShoulderElevationVsStringShoulder:"Elevación del hombro del arco frente al hombro de cuerda",bowShoulderHeightRelativeToPelvis:"Altura del hombro del arco respecto a pelvis (longitudes de torso)",bowShoulderHeight:"Altura del hombro del arco (imagen)",bowShoulderRelativeToPelvis:"Hombro del arco respecto a pelvis",bowShoulderVsStringShoulder:"Diferencia hombro del arco vs cuerda",bowShoulderToHipDistance:"Distancia hombro del arco a cadera"};root.replaceChildren();const status=document.createElement("p");status.className="muted";status.textContent=result.quality==="usable"?"Detección utilizable · confianza media "+Math.round(result.confidence*100)+"%":result.quality==="low-confidence"?"Detección parcial · evita comparar esta muestra":result.quality==="view-not-validated"?"Vista superior: modelo cenital pendiente de entrenamiento y validación":"Esperando puntos corporales visibles";root.append(status);for(const[key,item]of Object.entries(result.metrics||{})){const row=document.createElement("div");row.className="metric-row";const label=document.createElement("span");label.textContent=names[key]||key;const value=document.createElement("strong");value.textContent=item.value+" "+item.unit;row.append(label,value);root.append(row);}if(hands.length){const heading=document.createElement("p");heading.className="muted";heading.textContent="Seguimiento de manos · "+hands.length+" mano(s) detectada(s)";root.append(heading);hands.forEach((hand,index)=>{const row=document.createElement("div");row.className="metric-row";const label=document.createElement("span");label.textContent=(hand.handedness==="Left"?"Izquierda":hand.handedness==="Right"?"Derecha":"Mano "+(index+1))+" · pulgar/índice";const value=document.createElement("strong");value.textContent=hand.metrics.thumbIndexTipDistance+" (distancia normalizada)";row.append(label,value);root.append(row);for(const [finger,angle]of Object.entries(hand.metrics.fingerJointAngles)){if(angle===null)continue;const r=document.createElement("div");r.className="metric-row";const l=document.createElement("span");l.textContent="Ángulo "+finger;const v=document.createElement("strong");v.textContent=angle+"°";r.append(l,v);root.append(r);}});}else{const note=document.createElement("p");note.className="muted";note.textContent="Manos no detectadas en esta muestra. Ajusta distancia, iluminación y encuadre.";root.append(note);}}
async function refreshSequenceShotOptions(){const select=$("#sequence-shot");if(!select||!activeSession)return;const shots=await db.byIndex("shots","sessionId",activeSession.id);select.replaceChildren(new Option("Sin vincular",""));shots.sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).forEach((shot,index)=>select.add(new Option("Flecha "+(index+1)+" · "+(shot.score===0?"M":shot.score)+" · "+dateLabel(shot.createdAt),shot.id)));}
function bowLabel(bow) { return bow === "compuesto" ? "Arco compuesto" : "Arco recurvo"; }

async function renderAthletes() {
  const athletes = await db.getAll("athletes");
  $("#athlete-count").textContent = `${athletes.length} ${athletes.length === 1 ? "perfil" : "perfiles"}`;
  const list = $("#athlete-list");
  if (!athletes.length) {
    list.innerHTML = '<div class="empty-state">Todavía no hay perfiles. Crea el primero para comenzar.</div>';
    return;
  }
  list.replaceChildren();
  athletes.sort((a,b) => a.name.localeCompare(b.name, "es")).forEach((athlete) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "athlete-card";
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    avatar.textContent = athlete.name.trim().slice(0,2).toUpperCase();
    const info = document.createElement("span");
    info.className = "athlete-info";
    const name = document.createElement("strong");
    name.textContent = athlete.name;
    const meta = document.createElement("small");
    meta.textContent = bowLabel(athlete.bow);
    info.append(name, meta);
    const arrow = document.createElement("span");
    arrow.className = "arrow";
    arrow.textContent = "→";
    button.append(avatar, info, arrow);
    button.addEventListener("click", () => selectAthlete(athlete));
    list.append(button);
  });
}

async function selectAthlete(athlete) {
  selectedAthlete = athlete;
  renderCameraGuide();
  activeSession = null;
  $("#workspace").classList.remove("hidden");
  $("#selected-name").textContent = athlete.name;
  $("#selected-meta").textContent = bowLabel(athlete.bow);
  $("#session-status").textContent = "No hay una sesión activa.";
  $("#shot-form").classList.add("hidden");
  $("#finish-session").classList.add("hidden");
  $("#start-session").classList.remove("hidden");
  await renderAthleteData();
  $("#workspace").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function renderAthleteBaseline(){
 const root=$("#athlete-baseline");if(!root||!selectedAthlete)return;
 const sequences=await db.byIndex("poseSequences","athleteId",selectedAthlete.id);
 const groups=buildAthleteBaselines(sequences.filter(s=>s.bow===selectedAthlete.bow));
 root.replaceChildren();
 const neutralEntries=Object.entries(selectedAthlete.headAlignmentBaselines||{});
 if(neutralEntries.length){const neutral=document.createElement("section");neutral.className="baseline-group";const title=document.createElement("h4");title.textContent="Referencias neutrales guardadas";neutral.append(title);neutralEntries.forEach(([key,baseline])=>{const row=document.createElement("p");row.className="muted";const metric=baseline.metrics?.headForwardOffset?.value;row.textContent=key+" · "+Object.keys(baseline.metrics||{}).length+" mediciones · "+new Date(baseline.createdAt).toLocaleString("es-CO")+(Number.isFinite(metric)?" · avance neutral "+metric.toFixed(3)+" longitudes de torso":"");neutral.append(row);});root.append(neutral);}
 if(!groups.length){const p=document.createElement("p");p.className="muted";p.textContent="Todavía no hay secuencias con métricas utilizables para construir una línea base individual.";root.append(p);return;}
 groups.forEach(group=>{
  const section=document.createElement("section");section.className="baseline-group";
  const heading=document.createElement("h4");heading.textContent=(CAMERA_VIEWS[group.view]?.label||group.view)+" · "+bowLabel(group.bow);section.append(heading);
  const count=document.createElement("p");count.className="muted";count.textContent=group.sequenceCount+" secuencias válidas. Se requieren al menos 3 secuencias por métrica para considerar la línea base inicial.";section.append(count);
  const table=document.createElement("div");table.className="comparison-table";
  const header=document.createElement("div");header.className="comparison-row baseline-row baseline-head";["Métrica","Promedio","Variación","Muestras"].forEach(t=>{const el=document.createElement("strong");el.textContent=t;header.append(el);});table.append(header);
  Object.values(group.metrics).forEach(metric=>{
   const row=document.createElement("div");row.className="comparison-row baseline-row";
   [metric.label,metric.mean.toFixed(2),metric.standardDeviation.toFixed(2),metric.sequenceCount+(metric.ready?" · lista":" · inicial")].forEach((v,i)=>{const el=document.createElement(i===0?"span":"strong");el.textContent=v;row.append(el);});table.append(row);
  });
  section.append(table);
  const note=document.createElement("p");note.className="muted";note.textContent="La variación es desviación estándar entre promedios por secuencia; describe repetibilidad observada, no un rango biomecánico ideal ni una recomendación técnica.";section.append(note);
  root.append(section);
 });
}
async function renderLongitudinalTrend(){
 const root=$("#longitudinal-trend");if(!root||!selectedAthlete)return;
 const [sequences,sessions]=await Promise.all([db.byIndex("poseSequences","athleteId",selectedAthlete.id),db.byIndex("sessions","athleteId",selectedAthlete.id)]);
 root.replaceChildren();
 const result=analyzeAthleteProgression(sequences.filter(s=>s.bow===selectedAthlete.bow),sessions,{handRoleCalibration:selectedAthlete.handRoleCalibration||{}});
 const intro=document.createElement("p");intro.className="muted";intro.textContent="Seguimiento por sesiones: cada secuencia se resume primero y luego cada sesión. Solo se agrupan capturas con la misma modalidad, perspectiva, montaje de cámara y calibración funcional de manos.";root.append(intro);
 if(!result.groups.length){const p=document.createElement("p");p.className="muted";p.textContent="Aún no hay secuencias válidas vinculadas a sesiones de entrenamiento. Registra capturas en más de una sesión para iniciar el seguimiento.";root.append(p);return;}
 const controls=document.createElement("div");controls.className="trend-controls";
 const groupSelect=document.createElement("select");groupSelect.setAttribute("aria-label","Grupo de captura longitudinal");
 result.groups.forEach((group,index)=>groupSelect.add(new Option((CAMERA_VIEWS[group.cameraView]?.label||group.cameraView)+" · "+bowLabel(group.bow)+" · "+group.sessionCount+" sesiones · "+(group.setupKnown?"montaje verificado":"montaje sin confirmar"),String(index))));
 const metricSelect=document.createElement("select");metricSelect.setAttribute("aria-label","Métrica longitudinal");
 controls.append(groupSelect,metricSelect);root.append(controls);
 const details=document.createElement("div");details.className="progression-details";root.append(details);
 const labels={leftElbowAngle:"Ángulo de codo izquierdo",rightElbowAngle:"Ángulo de codo derecho",leftShoulderAngle:"Ángulo de hombro izquierdo",rightShoulderAngle:"Ángulo de hombro derecho",leftWristToEyeDistance:"Distancia muñeca-ojo izquierda",rightWristToEyeDistance:"Distancia muñeca-ojo derecha",leftWristHeight:"Altura muñeca izquierda",rightWristHeight:"Altura muñeca derecha",shoulderLineTilt:"Inclinación de hombros",eyeLineTilt:"Inclinación de línea ocular",eyeHeightRelativeToShoulders:"Altura ocular relativa a hombros",headTiltRelativeToShoulders:"Inclinación de cabeza respecto a hombros",headPitchAngle:"Inclinación adelante/atrás de cabeza",headForwardOffset:"Adelantamiento de cabeza",shoulderHeightDifference:"Diferencia de altura de hombros",wristHeightDifference:"Diferencia de altura de muñecas"};
 const render=()=>{
  const group=result.groups[Number(groupSelect.value)]||result.groups[0];
  const previous=metricSelect.value;metricSelect.replaceChildren();
  group.metrics.forEach(metric=>metricSelect.add(new Option(labels[metric.key]||metric.key,metric.key)));
  if(group.metrics.some(metric=>metric.key===previous))metricSelect.value=previous;
  details.replaceChildren();
  const status=document.createElement("p");status.className="progression-status";
  status.textContent=group.status==="trend-estimable"?"Tendencia descriptiva estimable · "+group.sessionCount+" sesiones":group.status==="two-session-change"?"Cambio entre dos sesiones · aún no hay sesiones suficientes para estimar tendencia":group.status==="capture-setup-unconfirmed"?"Montaje de cámara incompleto · no se puede confirmar comparabilidad entre sesiones":"Se necesitan al menos dos sesiones válidas";
  details.append(status);
  const setup=document.createElement("p");setup.className="muted";
  const cfg=group.captureSetup;
  setup.textContent=cfg?"Montaje registrado: "+cfg.distanceCm+" cm de distancia · "+cfg.cameraHeightCm+" cm de altura · "+cfg.downTiltDeg+"° de inclinación · "+cfg.framing+".":"No existe un montaje de cámara completo registrado.";
  details.append(setup);
  if(!group.metrics.length){const p=document.createElement("p");p.className="muted";p.textContent="No hay métricas con al menos tres muestras confiables por secuencia y presencia en dos o más sesiones.";details.append(p);}
  const metric=group.metrics.find(item=>item.key===metricSelect.value)||group.metrics[0];
  if(metric){
   const summary=document.createElement("div");summary.className="progression-summary";
   const parts=group.setupKnown?[
    "Cambio entre primera y última sesión: "+(metric.delta>0?"+":"")+metric.delta.toFixed(3),
    "Pendiente robusta: "+(metric.slopePer30Days===null?"no estimable":(metric.slopePer30Days>0?"+":"")+metric.slopePer30Days.toFixed(3)+" por 30 días"),
    "MAD entre sesiones: "+metric.mad.toFixed(3)
   ]:["Cambio descriptivo: "+(metric.delta>0?"+":"")+metric.delta.toFixed(3),"Pendiente no presentada porque el montaje no está confirmado."];
   parts.forEach(value=>{const p=document.createElement("p");p.textContent=value;summary.append(p);});details.append(summary);
   const table=document.createElement("div");table.className="comparison-table progression-table";
   const header=document.createElement("div");header.className="comparison-row progression-row comparison-head";
   ["Sesión","Secuencias","Mediana","Cambio vs. anterior"].forEach(value=>{const el=document.createElement("strong");el.textContent=value;header.append(el);});table.append(header);
   metric.perSession.forEach((point,index)=>{const row=document.createElement("div");row.className="comparison-row progression-row";const delta=index?point.value-metric.perSession[index-1].value:null;
    [dateLabel(point.startedAt),String(point.sequenceCount),point.value.toFixed(3),delta===null?"—":(delta>0?"+":"")+delta.toFixed(3)].forEach((value,i)=>{const el=document.createElement(i===0?"span":"strong");el.textContent=value;row.append(el);});table.append(row);
   });details.append(table);
  }
  group.limitations.forEach(message=>{const p=document.createElement("p");p.className="muted";p.textContent=message;details.append(p);});
 };
 groupSelect.addEventListener("change",render);metricSelect.addEventListener("change",render);render();
}

async function renderTechnicalComparison(){
 const root=$("#technical-comparison");if(!root||!selectedAthlete)return;
 const [sequences,shots]=await Promise.all([db.byIndex("poseSequences","athleteId",selectedAthlete.id),db.byIndex("shots","athleteId",selectedAthlete.id)]);
 root.replaceChildren();
 const shotById=new Map(shots.map(s=>[s.id,s]));
 const linked=sequences.filter(s=>s.shotId&&shotById.has(s.shotId)&&s.bow===selectedAthlete.bow);
 const trace=document.createElement("section");trace.className="shot-sequence-trace";const traceTitle=document.createElement("strong");traceTitle.textContent="Trazabilidad de flechas y perspectivas";trace.append(traceTitle);const traceNote=document.createElement("p");traceNote.className="muted";traceNote.textContent="Relación explícita guardada entre flechas puntuadas y secuencias. Una flecha puede tener varias capturas; la perspectiva solo se muestra si fue registrada.";trace.append(traceNote);
 const recentShots=[...shots].sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt)).slice(0,20);
 recentShots.forEach(shot=>{const captures=sequences.filter(seq=>seq.shotId===shot.id&&seq.bow===selectedAthlete.bow);const row=document.createElement("div");row.className="comparison-row";const score=document.createElement("strong");score.textContent="Flecha "+(shot.score===0?"M":shot.score);const info=document.createElement("span");const views=captures.map(seq=>(CAMERA_VIEWS[seq.cameraView]?.label||seq.cameraView||"Perspectiva no registrada")+" · "+(seq.id||"sin ID"));info.textContent=captures.length?captures.length+" captura(s): "+views.join(" | "):"Sin secuencia vinculada";const date=document.createElement("small");date.textContent=dateLabel(shot.createdAt);row.append(score,info,date);trace.append(row);});
root.append(trace);
 const consistencyPanel=document.createElement("section");consistencyPanel.className="shot-consistency-panel";
 const consistencyTitle=document.createElement("h3");consistencyTitle.textContent="Consistencia técnica entre disparos";consistencyPanel.append(consistencyTitle);
 const consistencyNote=document.createElement("p");consistencyNote.className="muted";consistencyNote.textContent="Compara la repetibilidad de cada arquero entre secuencias vinculadas a flechas. Cada secuencia pesa una vez; se separan modalidad, perspectiva, configuración de cámara, asignación de manos y tipo de liberación.";consistencyPanel.append(consistencyNote);
 const consistencyResult=compareShotConsistency(linked.map(seq=>({...seq,handRoleCalibration:selectedAthlete.handRoleCalibration||{}})));
 if(consistencyResult.status!=="ready"){const p=document.createElement("p");p.className="muted";p.textContent=consistencyResult.status==="insufficient-shots"?"Hay grupos compatibles, pero cada grupo necesita al menos tres disparos vinculados para estimar repetibilidad.":consistencyResult.status==="capture-setup-unconfirmed"?"Hay al menos tres disparos, pero faltan distancia, altura y ángulo de cámara medidos en el protocolo. Completa esos datos antes de comparar repetibilidad.":"Todavía no hay tres o más secuencias compatibles vinculadas a flechas.";consistencyPanel.append(p);}
 consistencyResult.groups.forEach(group=>{
  const card=document.createElement("article");card.className="shot-consistency-group";
  const heading=document.createElement("h4");heading.textContent=(CAMERA_VIEWS[group.cameraView]?.label||group.cameraView)+" · "+bowLabel(group.bow)+" · "+group.shotCount+" disparos";card.append(heading);
  const setup=document.createElement("p");setup.className="muted";setup.textContent=group.setupKnown?"Configuración de captura registrada e idéntica dentro de este grupo.":"Advertencia: no hay configuración de cámara completa registrada; la compatibilidad física del encuadre no está confirmada.";card.append(setup);
  const roles=document.createElement("p");roles.className="muted";roles.textContent="Mano cuerda: "+(group.handRoles.Right==="string"?"Derecha":group.handRoles.Left==="string"?"Izquierda":"sin asignar")+" · Mano arco: "+(group.handRoles.Right==="bow"?"Derecha":group.handRoles.Left==="bow"?"Izquierda":"sin asignar")+" · Liberación: "+({fingers:"dedos",trigger:"disparador",unspecified:"sin configurar"}[group.releaseStyle]||group.releaseStyle);card.append(roles);
  if(!group.eligible){const p=document.createElement("p");p.className="muted";p.textContent="Mínimo requerido: "+consistencyResult.minShots+" disparos compatibles.";card.append(p);}
  group.phases.forEach(phase=>{const title=document.createElement("h5");title.textContent="Fase: "+({before:"Antes del disparo",during:"Durante el disparo",after:"Después del disparo",preparation:"Preparación",elevation:"Elevación",opening:"Apertura",anchor:"Anclaje",aim:"Apuntado",release:"Suelta",followThrough:"Seguimiento"}[phase.phase]||phase.phase);card.append(title);const table=document.createElement("div");table.className="shot-consistency-table";const header=document.createElement("div");header.className="shot-consistency-row shot-consistency-head";["Métrica","Disparos","Mediana","MAD","Rango"].forEach(v=>{const el=document.createElement("strong");el.textContent=v;header.append(el);});table.append(header);
   phase.metrics.forEach(metric=>{const row=document.createElement("div");row.className="shot-consistency-row";const label=metric.key.replaceAll("."," · ").replaceAll(/([A-Z])/g," $1");[label,String(metric.shotCount),metric.median?.toFixed(3)??"—",metric.mad?.toFixed(3)??"—",(metric.min?.toFixed(3)??"—")+" – "+(metric.max?.toFixed(3)??"—")].forEach((v,i)=>{const el=document.createElement(i===0?"span":"strong");el.textContent=v;row.append(el);});table.append(row);});card.append(table);});
  group.limitations.forEach(message=>{const p=document.createElement("p");p.className="muted";p.textContent=message;card.append(p);});consistencyPanel.append(card);
 });
 root.append(consistencyPanel);
 if(!linked.length){const p=document.createElement("p");p.className="muted";p.textContent="Aún no hay secuencias vinculadas a flechas puntuadas. Vincula una grabación para habilitar la comparación técnica.";root.append(p);return;}
 const perspectives=[...new Set(linked.map(s=>s.cameraView||"unknown"))];
 const select=document.createElement("select");select.setAttribute("aria-label","Perspectiva para comparar");
 perspectives.forEach(view=>select.add(new Option(CAMERA_VIEWS[view]?.label||view,view)));
 root.append(select);
 const results=document.createElement("div");root.append(results);
 const render=()=>{
  results.replaceChildren();
  const view=select.value;
  const entries=linked.filter(s=>(s.cameraView||"unknown")===view).map(seq=>{
   const score=shotById.get(seq.shotId).score,acc={},counts={},phaseCounts={};
   for(const frame of seq.frames||[]){
    if(frame.metrics?.quality!=="usable")continue;
    for(const [key,item] of Object.entries(frame.metrics.metrics||{})){
     if(!Number.isFinite(item.value)||item.confidence<.65)continue;
     acc[key]=(acc[key]||0)+item.value;counts[key]=(counts[key]||0)+1;
    }
    const phase=frame.phase?.phase;if(phase&&frame.phase.confidence>=.45)phaseCounts[phase]=(phaseCounts[phase]||0)+1;
   }
   const metrics=Object.fromEntries(Object.keys(acc).map(k=>[k,acc[k]/counts[k]]));
   return{score,metrics,phaseCounts,sequence:seq};
  }).filter(x=>Object.keys(x.metrics).length);
  const high=entries.filter(x=>x.score>=8),low=entries.filter(x=>x.score<=7);
  const setups=new Set(entries.map(x=>JSON.stringify(x.sequence.captureSetup||{})));const setupWarning=document.createElement("p");setupWarning.className="muted";setupWarning.textContent=setups.size>1?"Advertencia: las secuencias comparadas registran configuraciones de cámara distintas o incompletas. Las diferencias pueden deberse al encuadre o posición de cámara; interpreta con cautela.":"Configuración de cámara registrada igual o no documentada entre las secuencias. La ausencia de datos no confirma que el montaje haya sido idéntico.";results.append(setupWarning);const note=document.createElement("p");note.className="muted";note.textContent="Comparación descriptiva · misma perspectiva y modalidad. Se incluyen solo muestras de postura utilizables y métricas con confianza ≥65%. No demuestra causalidad ni calidad técnica por sí sola.";results.append(note);
  const count=document.createElement("p");count.className="muted";count.textContent="Secuencias vinculadas válidas: "+entries.length+" · puntuación 8–10: "+high.length+" · puntuación 0–7: "+low.length;results.append(count);
  if(!high.length||!low.length){const p=document.createElement("p");p.className="muted";p.textContent="Registra y vincula al menos una secuencia de cada grupo de puntuación para calcular diferencias.";results.append(p);return;}
  const keys=[...new Set(entries.flatMap(x=>Object.keys(x.metrics)))].filter(k=>high.some(x=>Number.isFinite(x.metrics[k]))&&low.some(x=>Number.isFinite(x.metrics[k])));
   const labels={leftElbowAngle:"Ángulo codo izquierdo",rightElbowAngle:"Ángulo codo derecho",leftShoulderAngle:"Ángulo hombro izquierdo",rightShoulderAngle:"Ángulo hombro derecho",leftWristHeight:"Altura muñeca izquierda",rightWristHeight:"Altura muñeca derecha",leftWristToEyeDistance:"Distancia muñeca-ojo izquierda",rightWristToEyeDistance:"Distancia muñeca-ojo derecha",shoulderLineTilt:"Inclinación de hombros",eyeLineTilt:"Inclinación línea ocular",eyeHeight:"Altura de ojos en imagen",eyeHeightRelativeToShoulders:"Altura de ojos respecto al torso",headTiltRelativeToShoulders:"Inclinación de cabeza respecto a hombros",headPitchAngle:"Inclinación adelante/atrás de cabeza",headForwardOffset:"Adelantamiento de cabeza (longitudes de torso)",shoulderHeightDifference:"Diferencia altura hombros",wristHeightDifference:"Diferencia altura muñecas"};
  const table=document.createElement("div");table.className="comparison-table";
  const header=document.createElement("div");header.className="comparison-row comparison-head";["Métrica","8–10","0–7","Diferencia"].forEach(t=>{const el=document.createElement("strong");el.textContent=t;header.append(el);});table.append(header);
  keys.forEach(key=>{
   const mean=arr=>{const vals=arr.map(x=>x.metrics[key]).filter(Number.isFinite);return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;};
   const a=mean(high),b=mean(low);if(a===null||b===null)return;
   const row=document.createElement("div");row.className="comparison-row";
   [labels[key]||key,a.toFixed(2),b.toFixed(2),(a-b>0?"+":"")+(a-b).toFixed(2)].forEach((v,i)=>{const el=document.createElement(i===0?"span":"strong");el.textContent=v;row.append(el);});table.append(row);
  });
  results.append(table);
  const phases=document.createElement("p");phases.className="muted";phases.textContent="Fases observadas (heurísticas): "+[...new Set(entries.flatMap(x=>Object.keys(x.phaseCounts)))].join(", ")+". La duración y frecuencia de fases no se interpretan todavía como indicadores de rendimiento.";results.append(phases);
 };
 select.addEventListener("change",render);render();
}

async function renderSectionAnalysis(){
 const root=$("#section-analysis");if(!root||!selectedAthlete)return;
 const createButtons=[$("#section-analysis-create"),$("#section-analysis-create-inline")].filter(Boolean);createButtons.forEach(button=>{if(!button.dataset.bound){button.dataset.bound="true";button.addEventListener("click",async()=>{createButtons.forEach(item=>{item.disabled=true;item.textContent="Generando análisis…";});try{await renderSectionAnalysis();}catch(error){console.error("Section analysis failed",error);const message=document.createElement("p");message.className="muted";message.textContent="No se pudo generar el análisis. Revisa los datos guardados e inténtalo de nuevo.";$("#section-analysis")?.append(message);}finally{createButtons.forEach(item=>{item.disabled=false;item.textContent=item.id==="section-analysis-create-inline"?"Generar / actualizar análisis":"Crear análisis de sección";});}});}});
 const [sequences,videos]=await Promise.all([db.byIndex("poseSequences","athleteId",selectedAthlete.id),db.byIndex("sequenceVideos","athleteId",selectedAthlete.id)]);
 const videoIds=new Set(videos.filter(v=>v.blob).map(v=>v.sequenceId));
 const available=sequences.filter(s=>s.bow===selectedAthlete.bow&&videoIds.has(s.id));
 root.replaceChildren();const actionBar=document.createElement("div");actionBar.className="section-analysis-action";const runButton=document.createElement("button");runButton.type="button";runButton.className="button button-primary";runButton.textContent="Generar / actualizar análisis";runButton.addEventListener("click",async()=>{runButton.disabled=true;runButton.textContent="Generando análisis…";try{await renderSectionAnalysis();}catch(error){console.error("Section analysis failed",error);const message=document.createElement("p");message.className="muted";message.textContent="No se pudo generar el análisis. Revisa los videos y datos guardados del perfil.";$("#section-analysis")?.append(message);}finally{const current=$("#section-analysis .section-analysis-action button");if(current){current.disabled=false;current.textContent="Generar / actualizar análisis";}}});const actionHint=document.createElement("span");actionHint.className="muted";actionHint.textContent="Compara los videos guardados de este perfil por fase y perspectiva.";actionBar.append(runButton,actionHint);root.append(actionBar);const controls=document.createElement("div");controls.className="section-analysis-controls";
 const phaseLabel=document.createElement("label");phaseLabel.textContent="Sección del disparo";const phase=document.createElement("select");
 [["all","Todas las fases"],["before","Antes del disparo"],["during","Durante el disparo"],["after","Después del disparo"]].forEach(([v,l])=>phase.add(new Option(l,v)));phaseLabel.append(phase);
 const viewLabel=document.createElement("label");viewLabel.textContent="Perspectiva";const view=document.createElement("select");viewLabel.append(view);controls.append(phaseLabel,viewLabel);root.append(controls);
 const summary=document.createElement("p");summary.className="muted";summary.textContent=available.length+" videos guardados del perfil · "+bowLabel(selectedAthlete.bow)+". Solo se comparan secuencias con la misma perspectiva y configuración registrada.";root.append(summary);
 const output=document.createElement("div");output.className="section-analysis-results";root.append(output);
 const render=()=>{const result=buildSectionComparison(available,{phase:phase.value});const trajectories=buildPhaseTrajectories(available,{phase:phase.value});view.replaceChildren();result.groups.forEach((g,i)=>view.add(new Option((CAMERA_VIEWS[g.cameraView]?.label||g.cameraView)+" · "+g.videos.length+" videos · grupo "+(i+1),String(i))));output.replaceChildren();
 if(result.status!=="ready"){const p=document.createElement("p");p.className="muted";p.textContent=available.length?"No hay suficientes mediciones utilizables en esta sección para comparar videos. Se requieren al menos dos secuencias compatibles y métricas con confianza ≥65%.":"No hay videos originales guardados para este perfil y modalidad. Importa o graba videos para iniciar el análisis.";output.append(p);return;}
 const draw=()=>{output.replaceChildren();const group=result.groups[Number(view.value)]||result.groups[0];if(!group)return;
 const warning=document.createElement("p");warning.className="muted";warning.textContent=group.setupKnown?"Configuración de cámara registrada e idéntica dentro del grupo.":"Advertencia: configuración de cámara incompleta; la igualdad del encuadre no está confirmada.";output.append(warning);
 const details=document.createElement("p");details.className="muted";details.textContent="Videos incluidos: "+group.videos.length+" · excluidos por falta de datos: "+result.excluded+". Cada punto representa la mediana de una secuencia; confianza ≥65%. Métricas corporales 2D experimentales y descriptores de manos en coordenadas 3D normalizadas.";output.append(details);
 const table=document.createElement("div");table.className="section-analysis-table";const header=document.createElement("div");header.className="section-analysis-row section-analysis-head";["Aspecto","Videos","Mediana","Variación mín.–máx."].forEach(t=>{const e=document.createElement("strong");e.textContent=t;header.append(e);});table.append(header);
 group.metrics.forEach(m=>{const row=document.createElement("div");row.className="section-analysis-row";[(SECTION_METRIC_LABELS[m.name]||m.name)+" · "+(m.unit||"unidad no declarada"),String(m.videoCount),m.median.toFixed(3),m.min.toFixed(3)+" – "+m.max.toFixed(3)].forEach((v,i)=>{const e=document.createElement(i===0?"span":"strong");e.textContent=v;row.append(e);});table.append(row);});output.append(table);
 const metricLabel=document.createElement("label");metricLabel.className="section-analysis-metric-picker";metricLabel.textContent="Gráfica de variación";const metricSelect=document.createElement("select");group.metrics.forEach(m=>metricSelect.add(new Option((SECTION_METRIC_LABELS[m.name]||m.name)+" · "+(m.unit||"unidad no declarada"),m.name)));metricLabel.append(metricSelect);output.append(metricLabel);
 const chart=document.createElement("div");chart.className="section-analysis-chart";chart.setAttribute("role","img");chart.setAttribute("aria-label","Gráfica de variación de la métrica entre videos");output.append(chart);
 const paint=()=>{chart.replaceChildren();const m=group.metrics.find(x=>x.name===metricSelect.value);if(!m)return;const max=Math.max(...m.videos.map(v=>v.value)),min=Math.min(...m.videos.map(v=>v.value)),span=max-min||1;const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 640 230");
 const axis=document.createElementNS(svg.namespaceURI,"path");axis.setAttribute("d","M48 18 V190 H620");axis.setAttribute("fill","none");axis.setAttribute("stroke","currentColor");axis.setAttribute("opacity",".45");svg.append(axis);
 const label=(x,y,value,anchor="middle")=>{const t=document.createElementNS(svg.namespaceURI,"text");t.setAttribute("x",x);t.setAttribute("y",y);t.setAttribute("text-anchor",anchor);t.setAttribute("fill","currentColor");t.setAttribute("font-size","11");t.textContent=value;svg.append(t);};label(42,24,max.toFixed(2),"end");label(42,188,min.toFixed(2),"end");
 const coords=m.videos.map((v,i)=>({x:76+i*(530/Math.max(1,m.videos.length-1)),y:174-((v.value-min)/span)*135}));
 if(coords.length>1){const line=document.createElementNS(svg.namespaceURI,"polyline");line.setAttribute("points",coords.map(p=>p.x+","+p.y).join(" "));line.setAttribute("fill","none");line.setAttribute("stroke","#62c7d8");line.setAttribute("stroke-width","2");svg.append(line);}
 coords.forEach((p,i)=>{const c=document.createElementNS(svg.namespaceURI,"circle");c.setAttribute("cx",p.x);c.setAttribute("cy",p.y);c.setAttribute("r","6");c.setAttribute("fill","#62c7d8");const title=document.createElementNS(svg.namespaceURI,"title");title.textContent="Video "+(i+1)+": "+m.videos[i].value.toFixed(3);c.append(title);svg.append(c);label(p.x,207,"V"+(i+1));});chart.append(svg);
 const note=document.createElement("p");note.className="muted";note.textContent="Rango entre videos: "+m.range.toFixed(3)+" · mínimo "+min.toFixed(3)+" · máximo "+max.toFixed(3)+". V1, V2… siguen el orden de captura.";chart.append(note);};
  const referenceControls=document.createElement("div");referenceControls.className="section-analysis-controls";
 const referenceLabel=document.createElement("label");referenceLabel.textContent="Secuencia de referencia (selección manual)";
 const referenceSelect=document.createElement("select");referenceLabel.append(referenceSelect);referenceControls.append(referenceLabel);output.append(referenceControls);
 const deviationChart=document.createElement("div");deviationChart.className="section-analysis-chart";const deviationTitle=document.createElement("strong");deviationTitle.textContent="Desviación respecto a la referencia";deviationChart.append(deviationTitle);output.append(deviationChart);
 const refreshReference=()=>{referenceSelect.replaceChildren();const tg=trajectories.groups.find(g=>g.bow===group.bow&&g.cameraView===group.cameraView&&g.videos.some(v=>group.videos.some(base=>base.sequenceId===v.sequenceId)));const metric=tg?.metrics.find(item=>item.name===metricSelect.value);const tracks=metric?.tracks||[];tracks.forEach((track,i)=>referenceSelect.add(new Option("Video "+(i+1)+" · "+track.sequenceId,track.sequenceId)));if(tracks.length)referenceSelect.value=tracks[0].sequenceId;paintDeviation();};
 const paintDeviation=()=>{deviationChart.replaceChildren(deviationTitle);const tg=trajectories.groups.find(g=>g.bow===group.bow&&g.cameraView===group.cameraView&&g.videos.some(v=>group.videos.some(base=>base.sequenceId===v.sequenceId)));const comparison=buildPhaseReferenceDeviation(tg,metricSelect.value,referenceSelect.value);if(comparison.status!=="ready"){const p=document.createElement("p");p.className="muted";p.textContent="Selecciona una secuencia con trayectoria válida y al menos otra secuencia comparable.";deviationChart.append(p);return;}const table=document.createElement("div");table.className="section-analysis-table";const h=document.createElement("div");h.className="section-analysis-row section-analysis-head";["Video","Desviación absoluta media","Desviación absoluta máxima"].forEach(x=>{const e=document.createElement("strong");e.textContent=x;h.append(e);});table.append(h);comparison.comparisons.forEach((item,index)=>{const row=document.createElement("div");row.className="section-analysis-row";[item.sequenceId,item.meanAbsoluteDeviation.toFixed(3),item.maxAbsoluteDeviation.toFixed(3)].forEach((value,i)=>{const e=document.createElement(i?"strong":"span");e.textContent=value;row.append(e);});table.append(row);});deviationChart.append(table);const note=document.createElement("p");note.className="muted";note.textContent="Unidad: "+(tg?.metrics.find(item=>item.name===metricSelect.value)?.unit||"no declarada")+". Un valor menor significa mayor parecido a la secuencia elegida; no significa mejor técnica ni constituye una recomendación biomecánica.";deviationChart.append(note);};
 const trajectoryChart=document.createElement("div");trajectoryChart.className="section-analysis-chart";const trajectoryTitle=document.createElement("strong");trajectoryTitle.textContent="Trayectoria temporal normalizada · comparación superpuesta";trajectoryChart.append(trajectoryTitle);output.append(trajectoryChart);
 const paintTrajectory=()=>{trajectoryChart.replaceChildren(trajectoryTitle);const trajectoryGroup=trajectories.groups.find(g=>g.bow===group.bow&&g.cameraView===group.cameraView&&g.videos.some(v=>group.videos.some(base=>base.sequenceId===v.sequenceId)));const metric=trajectoryGroup?.metrics.find(m=>m.name===metricSelect.value);
 if(!metric){const p=document.createElement("p");p.className="muted";p.textContent="No hay suficientes muestras temporales válidas para superponer esta métrica en la fase seleccionada.";trajectoryChart.append(p);return;}
 const all=metric.tracks.flatMap(t=>t.values),min=Math.min(...all),max=Math.max(...all),span=max-min||1,svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 640 250");
 const axis=document.createElementNS(svg.namespaceURI,"path");axis.setAttribute("d","M48 18 V205 H620");axis.setAttribute("fill","none");axis.setAttribute("stroke","currentColor");axis.setAttribute("opacity",".45");svg.append(axis);
 const xAt=i=>48+i*572/(metric.mean.length-1),yAt=v=>190-(v-min)/span*155;
 metric.tracks.forEach((track,index)=>{const line=document.createElementNS(svg.namespaceURI,"polyline");line.setAttribute("points",track.values.map((v,i)=>xAt(i)+","+yAt(v)).join(" "));line.setAttribute("fill","none");line.setAttribute("stroke",["#62c7d8","#e5a84b","#b28ce6","#76c893","#e47e91"][index%5]);line.setAttribute("stroke-width","1.8");line.setAttribute("opacity",".75");svg.append(line);});
 const mean=document.createElementNS(svg.namespaceURI,"polyline");mean.setAttribute("points",metric.mean.map((v,i)=>xAt(i)+","+yAt(v)).join(" "));mean.setAttribute("fill","none");mean.setAttribute("stroke","currentColor");mean.setAttribute("stroke-width","3");mean.setAttribute("stroke-dasharray","5 4");svg.append(mean);
 const label=(x,y,value,anchor="middle")=>{const t=document.createElementNS(svg.namespaceURI,"text");t.setAttribute("x",x);t.setAttribute("y",y);t.setAttribute("text-anchor",anchor);t.setAttribute("fill","currentColor");t.setAttribute("font-size","11");t.textContent=value;svg.append(t);};label(42,22,max.toFixed(2),"end");label(42,194,min.toFixed(2),"end");label(48,229,"0%","start");label(334,229,"50%");label(620,229,"100%","end");trajectoryChart.append(svg);
 const note=document.createElement("p");note.className="muted";note.textContent=metric.videoCount+" videos · unidad: "+(metric.unit||"no declarada")+" · líneas de color: cada video · línea discontinua: promedio del grupo. El eje horizontal representa el avance relativo de la fase, no segundos reales.";trajectoryChart.append(note);};
 metricSelect.addEventListener("change",()=>{paint();paintTrajectory();refreshReference();});referenceSelect.addEventListener("change",paintDeviation);paint();paintTrajectory();refreshReference();};
 view.value="0";view.onchange=draw;draw();};phase.addEventListener("change",render);render();
}
async function renderCoachNotes(){
 const root=$("#coach-notes");if(!root||!selectedAthlete)return;
 const sessions=(await db.byIndex("sessions","athleteId",selectedAthlete.id)).sort((a,b)=>new Date(b.startedAt)-new Date(a.startedAt));
 const select=$("#coach-note-session");if(!select)return;
 const previous=select.value;select.replaceChildren();
 sessions.forEach((s,i)=>select.add(new Option(dateLabel(s.startedAt)+(s.status==="active"?" · activa":""),s.id)));
 if(sessions.some(s=>s.id===previous))select.value=previous;
 const renderFields=()=>{
  const session=sessions.find(s=>s.id===select.value),note=session?.coachNotes||{};
  $("#coach-observations").value=note.observations||"";
  $("#coach-strengths").value=note.strengths||"";
  $("#coach-focus").value=note.focus||"";
  $("#coach-exercise").value=note.exercise||"";
  $("#coach-note-status").textContent=note.updatedAt?"Última actualización: "+dateLabel(note.updatedAt):"Sin anotaciones para esta sesión.";
 };
 renderFields();select.onchange=renderFields;
 const history=$("#coach-note-history");history.replaceChildren();
 const annotated=sessions.filter(s=>s.coachNotes&&["observations","strengths","focus","exercise"].some(k=>typeof s.coachNotes[k]==="string"&&s.coachNotes[k].trim()));
 if(!annotated.length){const p=document.createElement("p");p.className="muted";p.textContent="Todavía no hay observaciones del entrenador.";history.append(p);}
 annotated.forEach(s=>{
  const card=document.createElement("article");card.className="coach-note-card";
  const heading=document.createElement("strong");heading.textContent="Sesión · "+dateLabel(s.startedAt);card.append(heading);
  const n=s.coachNotes;
  [["Observaciones",n.observations],["Fortalezas",n.strengths],["Punto de trabajo",n.focus],["Ejercicio acordado",n.exercise]].forEach(([label,value])=>{if(!value?.trim())return;const p=document.createElement("p");const b=document.createElement("b");b.textContent=label+": ";p.append(b,document.createTextNode(value));card.append(p);});
  history.append(card);
 });
}


let stopCurrentPosePlayback=()=>{poseReviewRenderToken++;if(activeReviewObjectUrl){URL.revokeObjectURL(activeReviewObjectUrl);activeReviewObjectUrl=null;}};
function adjudicationStatusLabel(status){return status==="complete"?"Completa":status==="partial"?"Parcial":status==="blocked"?"Bloqueada":"Pendiente";}
const REVIEW_PHASES=[["preparation","Preparación"],["elevation","Elevación"],["opening","Apertura / tracción"],["anchor","Anclaje"],["aim","Apuntado / expansión"],["release","Suelta"],["followThrough","Seguimiento"]];
const PHASE_ANNOTATION_GUIDE={preparation:"Desde la postura estable de preparación hasta el inicio de la elevación del arco.",elevation:"Desde que comienza a elevarse el arco hasta el inicio claro de la tracción.",opening:"Desde el inicio de la tracción/apertura hasta alcanzar la posición de anclaje.",anchor:"Intervalo en que se establece y mantiene el punto de anclaje antes de la expansión/apuntado.",aim:"Desde el inicio de la expansión o apuntado posterior al anclaje hasta el comienzo observable de la suelta.",release:"Acción visible de liberar la cuerda o activar el disparador; delimita solo lo que pueda observarse en el video.",followThrough:"Continuación del gesto inmediatamente posterior a la suelta hasta que el movimiento se estabiliza o termina la secuencia."};
async function renderPhaseReview(){
 const root=$("#phase-review");if(!root||!selectedAthlete)return;
 const [allSequences,videoRecords]=await Promise.all([db.byIndex("poseSequences","athleteId",selectedAthlete.id),db.byIndex("sequenceVideos","athleteId",selectedAthlete.id)]);
 const videoBySequence=new Map(videoRecords.filter(record=>record?.blob instanceof Blob&&record.blob.size>0).map(record=>[record.sequenceId,record]));
 const videoSequenceIds=new Set(videoBySequence.keys());
 // Put playable videos first so the review opens on an actual recording, not
 // on a newer pose-only sequence. Keep the user's current selection on refresh.
 const sequences=allSequences.filter(s=>s.bow===selectedAthlete.bow).sort((a,b)=>{
  const videoOrder=Number(videoSequenceIds.has(b.id))-Number(videoSequenceIds.has(a.id));
  return videoOrder||new Date(b.capturedAt)-new Date(a.capturedAt);
 });
 const select=$("#phase-review-sequence"),fields=$("#phase-review-fields"),history=$("#phase-review-history");if(!select||!fields||!history)return;
 const previous=select.value;select.replaceChildren();
 let videoNumber=0;sequences.forEach(s=>{const hasVideo=videoSequenceIds.has(s.id);if(hasVideo)videoNumber++;const label=(hasVideo?"🎥 Video "+videoNumber:"📊 Solo datos")+" · "+dateLabel(s.capturedAt)+" · "+(CAMERA_VIEWS[s.cameraView]?.label||s.cameraView||"Vista desconocida")+" · "+(s.sampleCount||s.frames?.length||0)+" muestras";select.add(new Option(label,s.id));});
 const previousStillExists=sequences.some(s=>s.id===previous);
 if(previousStillExists)select.value=previous;
 else if(sequences.length)select.value=(sequences.find(s=>videoSequenceIds.has(s.id))||sequences[0]).id;
 let revealPrimary=false;
 const renderFields=()=>{
  stopCurrentPosePlayback();
  const seq=sequences.find(s=>s.id===select.value);fields.replaceChildren();
  if(!seq){const p=document.createElement("p");p.className="muted";p.textContent="No hay secuencias guardadas para evaluar.";fields.append(p);return;}
  const review=seq.phaseReview?.phases||{},intervals=seq.phaseIntervals?.phases||{};
  const frames=seq.frames||[];
  const duration=frames.length>1&&Number.isFinite(frames[0]?.timestampMs)&&Number.isFinite(frames.at(-1)?.timestampMs)?Math.max(0,frames.at(-1).timestampMs-frames[0].timestampMs):null;
  const info=document.createElement("p");info.className="muted";info.textContent=frames.length+" frames"+(duration!==null?" · "+(duration/1000).toFixed(2)+" s":"")+" · índices desde 0 · intervalo inclusivo";fields.append(info);
  if(seq.videoShotTiming){
   const timing=seq.videoShotTiming,phaseInfo=document.createElement("section");phaseInfo.className="hand-phase-timeline";
   const heading=document.createElement("h4");heading.textContent="Fases generales marcadas en el video";phaseInfo.append(heading);
   const detail=document.createElement("p");detail.className="muted";const coverage=timing.phaseFrameCoverage||{};detail.textContent="Antes del disparo: 0 – "+timing.shotStartSeconds.toFixed(2)+" s ("+(coverage.before||0)+" muestras) · Durante el disparo: "+timing.shotStartSeconds.toFixed(2)+" – "+timing.shotEndSeconds.toFixed(2)+" s ("+(coverage.during||0)+" muestras) · Después del disparo: "+timing.shotEndSeconds.toFixed(2)+" – "+timing.durationSeconds.toFixed(2)+" s ("+(coverage.after||0)+" muestras). Marcación manual; una fase con cero muestras requiere revisar el recorte o el muestreo.";phaseInfo.append(detail);
   fields.append(phaseInfo);
  }
  const modeBox=document.createElement("label");modeBox.className="blind-mode-control";const modeToggle=document.createElement("input");modeToggle.type="checkbox";modeToggle.checked=revealPrimary;modeToggle.setAttribute("aria-label","Mostrar anotación primaria y adjudicación");modeToggle.addEventListener("change",()=>{revealPrimary=modeToggle.checked;history.classList.toggle("hidden",!revealPrimary);renderFields();});const modeText=document.createElement("span");modeText.textContent="Mostrar anotación A y adjudicación (solo responsable)";modeBox.append(modeToggle,modeText);fields.append(modeBox);const modeNotice=document.createElement("p");modeNotice.className="muted blind-mode-notice";modeNotice.textContent=revealPrimary?"Vista de responsable: se muestran las anotaciones A, B, comparación y adjudicación.":"Modo de anotación ciega: la interfaz oculta la evaluación y los intervalos A, la comparación y la adjudicación.";fields.append(modeNotice);
  const player=document.createElement("div");player.className="pose-sequence-player";const playerHeading=document.createElement("div");playerHeading.className="pose-review-video-heading";const playerTitle=document.createElement("strong");playerTitle.textContent=videoSequenceIds.has(seq.id)?"Revisión sincronizada del video y la pose":"Revisión de datos de postura";const playerHint=document.createElement("p");playerHint.className="muted";playerHint.textContent=videoSequenceIds.has(seq.id)?"Selecciona otro elemento 🎥 del selector superior para revisar el segundo, tercero y siguientes videos. El esqueleto se superpone al video y sigue su reproducción.":"Esta secuencia no tiene video original guardado; solo se pueden revisar las muestras de postura.";playerHeading.append(playerTitle,playerHint);player.append(playerHeading);
  const videoStage=document.createElement("div");videoStage.className="pose-sequence-overlay-stage";videoStage.tabIndex=0;videoStage.setAttribute("aria-label","Reproductor de video con superposición de postura");
  const recordedVideo=document.createElement("video");recordedVideo.className="pose-sequence-video hidden";recordedVideo.controls=true;recordedVideo.playsInline=true;recordedVideo.preload="metadata";recordedVideo.setAttribute("aria-label","Video original editable: reproducción y desplazamiento");
  const preview=document.createElement("canvas");preview.className="pose-sequence-preview";preview.width=Number(seq.videoWidth)||640;preview.height=Number(seq.videoHeight)||360;preview.setAttribute("aria-label","Esqueleto y manos superpuestos sobre el video original");
  const videoStatus=document.createElement("p");videoStatus.className="muted pose-video-status";videoStatus.setAttribute("role","status");videoStatus.setAttribute("aria-live","polite");videoStatus.textContent="Comprobando el archivo de video…";playerHeading.append(videoStatus);
  const playerToken=++poseReviewRenderToken;
  const showVideoStatus=message=>{if(playerToken===poseReviewRenderToken)videoStatus.textContent=message;};
  recordedVideo.addEventListener("loadedmetadata",()=>{if(playerToken!==poseReviewRenderToken)return;const w=recordedVideo.videoWidth||preview.width,h=recordedVideo.videoHeight||preview.height;if(w&&h){preview.width=w;preview.height=h;videoStage.style.aspectRatio=w+" / "+h;drawFrame(currentFrame);}const duration=Number.isFinite(recordedVideo.duration)&&recordedVideo.duration>=0?recordedVideo.duration.toFixed(2)+" s":"duración no disponible";showVideoStatus("Video cargado correctamente · "+w+" × "+h+" · "+duration+".");},{once:true});
  recordedVideo.addEventListener("error",()=>{if(playerToken!==poseReviewRenderToken)return;const code=recordedVideo.error?.code;const reasons={1:"La carga del video fue cancelada.",2:"No se pudo leer el archivo de video (error de red o almacenamiento).",3:"El navegador no pudo decodificar el video. El archivo puede estar dañado o usar un códec no compatible.",4:"El formato o códec del video no es compatible con este navegador."};showVideoStatus("Error de reproducción: "+(reasons[code]||"el navegador no pudo abrir el archivo.")+" Código: "+(code??"desconocido")+".");});
  db.get("sequenceVideos",seq.id).then(record=>{if(playerToken!==poseReviewRenderToken)return;if(!record){recordedVideo.classList.add("hidden");showVideoStatus("No se encontró un archivo de video asociado a esta secuencia. El video todavía no está importado en este dispositivo.");return;}if(!(record.blob instanceof Blob)||record.blob.size===0){recordedVideo.classList.add("hidden");showVideoStatus("Se encontró el registro del video, pero el archivo está vacío o no es válido. Vuelve a importar el MP4 de esta secuencia.");return;}const url=URL.createObjectURL(record.blob);if(playerToken!==poseReviewRenderToken){URL.revokeObjectURL(url);return;}recordedVideo.src=url;recordedVideo.dataset.objectUrl=url;activeReviewObjectUrl=url;recordedVideo.classList.remove("hidden");showVideoStatus("Archivo encontrado · "+(record.size||record.blob.size).toLocaleString()+" bytes · verificando reproducción…");recordedVideo.load();}).catch(error=>{if(playerToken!==poseReviewRenderToken)return;recordedVideo.classList.add("hidden");showVideoStatus("No se pudo consultar el video guardado: "+(error?.message||"error de almacenamiento")+".");});
  const controls=document.createElement("div");controls.className="pose-player-controls";
   const fullscreenButton=document.createElement("button");fullscreenButton.type="button";fullscreenButton.className="button button-secondary";fullscreenButton.textContent="Pantalla completa";fullscreenButton.setAttribute("aria-label","Abrir reproductor de video y pose en pantalla completa");let cssFullscreenFallback=false,nativeFullscreenWasActive=false;fullscreenButton.addEventListener("click",async()=>{const nativeActive=document.fullscreenElement===videoStage||document.webkitFullscreenElement===videoStage,active=nativeActive||videoStage.classList.contains("is-fullscreen");if(active){cssFullscreenFallback=false;nativeFullscreenWasActive=false;videoStage.classList.remove("is-fullscreen");try{if(nativeActive){if(document.exitFullscreen)await document.exitFullscreen();else if(document.webkitExitFullscreen)document.webkitExitFullscreen();}}catch{}syncFullscreenOverlay();return;}videoStage.classList.add("is-fullscreen");cssFullscreenFallback=true;syncFullscreenOverlay();try{if(videoStage.requestFullscreen)await videoStage.requestFullscreen({navigationUI:"hide"});else if(videoStage.webkitRequestFullscreen)videoStage.webkitRequestFullscreen();}catch(error){toast("Se activó la ampliación adaptable del reproductor.");}});
   const exportPoseButton=document.createElement("button");exportPoseButton.type="button";exportPoseButton.className="button button-primary";exportPoseButton.textContent="Descargar video completo + pose";
   const exportStatus=document.createElement("p");exportStatus.className="muted video-export-status";exportStatus.setAttribute("role","status");exportStatus.textContent="Descarga el video original completo, desde el primer hasta el último fotograma, con la pose superpuesta.";
   exportPoseButton.addEventListener("click",async()=>{
    if(!recordedVideo.src||!recordedVideo.videoWidth||!Number.isFinite(recordedVideo.duration)||recordedVideo.duration<=0){toast("El video original aún no está listo para descargar.");return;}
    if(typeof MediaRecorder==="undefined"||typeof HTMLCanvasElement.prototype.captureStream!=="function"){toast("Este navegador no permite crear el video con la pose superpuesta. Prueba con Chrome o Edge actualizado.");return;}
    const duration=recordedVideo.duration;
    const output=document.createElement("canvas");output.width=recordedVideo.videoWidth;output.height=recordedVideo.videoHeight;
    const out=output.getContext("2d");if(!out){toast("No se pudo preparar el video para exportar.");return;}
    const draw=()=>{if(recordedVideo.readyState>=2){nearestFrameForVideo();out.clearRect(0,0,output.width,output.height);out.drawImage(recordedVideo,0,0,output.width,output.height);out.drawImage(preview,0,0,output.width,output.height);}};
    const stream=output.captureStream(30);
    let sourceStream=null;
    try{sourceStream=recordedVideo.captureStream?.()||recordedVideo.mozCaptureStream?.();sourceStream?.getAudioTracks?.().forEach(track=>{try{stream.addTrack(track);}catch{}});}catch{}
    const types=["video/mp4;codecs=avc1.42E01E,mp4a.40.2","video/mp4;codecs=avc1.42E01E","video/mp4"];
    const mime=types.find(type=>typeof MediaRecorder.isTypeSupported==="function"&&MediaRecorder.isTypeSupported(type))||"";
    if(!mime){toast("Este navegador no admite exportación MP4 con pose. Abre Arquería Visión en Safari o en un navegador compatible con MediaRecorder MP4.");return;}
    let recorder=null,chunks=[],paintRaf=null,monitorTimer=null,videoFrameId=null,stopRequested=false,failed=false;
    const cancelPaint=()=>{
     if(videoFrameId!==null&&typeof recordedVideo.cancelVideoFrameCallback==="function"){recordedVideo.cancelVideoFrameCallback(videoFrameId);videoFrameId=null;}
     if(paintRaf!==null){cancelAnimationFrame(paintRaf);paintRaf=null;}
    };
    const paintLoop=()=>{
     draw();
     if(stopRequested||recorder?.state!=="recording")return;
     if(typeof recordedVideo.requestVideoFrameCallback==="function")videoFrameId=recordedVideo.requestVideoFrameCallback(paintLoop);
     else paintRaf=requestAnimationFrame(paintLoop);
    };
    const stopRecording=()=>{
     if(stopRequested)return;stopRequested=true;
     if(monitorTimer!==null){clearInterval(monitorTimer);monitorTimer=null;}
     cancelPaint();draw();recordedVideo.pause();
     if(recorder&&recorder.state!=="inactive")recorder.stop();
    };
    try{
     exportPoseButton.disabled=true;exportPoseButton.textContent="Preparando descarga…";
     exportStatus.textContent="Preparando el video completo ("+duration.toFixed(1)+" s). No cierres esta pantalla.";
     recordedVideo.pause();
     if(recordedVideo.currentTime>0.03){
      await new Promise((resolve,reject)=>{
       const done=()=>{cleanup();resolve();},bad=()=>{cleanup();reject(new Error("No se pudo volver al inicio del video."));};
       const cleanup=()=>{recordedVideo.removeEventListener("seeked",done);recordedVideo.removeEventListener("error",bad);};
       recordedVideo.addEventListener("seeked",done,{once:true});recordedVideo.addEventListener("error",bad,{once:true});recordedVideo.currentTime=0;
      });
     }
     draw();
     recorder=new MediaRecorder(stream,{...(mime?{mimeType:mime}:{}),videoBitsPerSecond:8000000});
     recorder.ondataavailable=event=>{if(event.data?.size)chunks.push(event.data);};
     recorder.onerror=()=>{failed=true;};
     const stopped=new Promise((resolve,reject)=>{
      recorder.addEventListener("stop",resolve,{once:true});
      recorder.addEventListener("error",()=>reject(new Error("El navegador interrumpió la codificación del video.")),{once:true});
     });
     recorder.start(1000);
     paintLoop();
     await recordedVideo.play();
     exportPoseButton.textContent="Descargando…";
     exportStatus.textContent="Grabando video completo: 0.0 / "+duration.toFixed(1)+" s.";
     monitorTimer=window.setInterval(()=>{
      if(stopRequested)return;
      const elapsed=Math.min(duration,recordedVideo.currentTime);
      exportStatus.textContent="Procesando video completo: "+elapsed.toFixed(1)+" / "+duration.toFixed(1)+" s.";
      if(recordedVideo.ended||recordedVideo.currentTime>=duration-0.04)stopRecording();
     },100);
     await stopped;
     cancelPaint();
     if(monitorTimer!==null){clearInterval(monitorTimer);monitorTimer=null;}
     if(failed||!chunks.length)throw new Error("El navegador no generó datos de video.");
     const actualMime=(recorder.mimeType||chunks[0]?.type||"").toLowerCase();
     if(!actualMime.includes("video/mp4"))throw new Error("El navegador no generó un archivo MP4. No se descargó un formato alternativo.");
     const blob=new Blob(chunks,{type:"video/mp4"});
     if(blob.size<10000)throw new Error("El archivo exportado quedó incompleto o vacío.");
     const verificationUrl=URL.createObjectURL(blob);
     const exportedDuration=await new Promise((resolve,reject)=>{
      const probe=document.createElement("video");let settled=false;
      const finish=(error,value)=>{if(settled)return;settled=true;probe.removeAttribute("src");probe.load();error?reject(error):resolve(value);};
      probe.preload="metadata";probe.onloadedmetadata=()=>finish(null,probe.duration);
      probe.onerror=()=>finish(new Error("No se pudo verificar la duración del archivo generado."));
      probe.src=verificationUrl;probe.load();
     }).finally(()=>URL.revokeObjectURL(verificationUrl));
     const allowedDifference=Math.max(0.75,duration*0.02);
     if(!Number.isFinite(exportedDuration)||exportedDuration<duration-allowedDifference){
      throw new Error("La verificación detectó un video incompleto: "+(Number.isFinite(exportedDuration)?exportedDuration.toFixed(2):"duración desconocida")+" s de "+duration.toFixed(2)+" s. No se descargó para evitar entregarte otro archivo cortado.");
     }
     const url=URL.createObjectURL(blob),link=document.createElement("a");
     link.href=url;link.download="arqueria-video-completo-con-pose.mp4";document.body.append(link);link.click();link.remove();
     window.setTimeout(()=>URL.revokeObjectURL(url),120000);
     exportStatus.textContent="Descarga verificada: "+exportedDuration.toFixed(2)+" s de "+duration.toFixed(2)+" s · "+(blob.size/1024/1024).toFixed(1)+" MB.";
     toast("Video completo con pose descargado.");
    }catch(error){
     stopRequested=true;cancelPaint();if(monitorTimer!==null){clearInterval(monitorTimer);monitorTimer=null;}
     if(recorder&&recorder.state!=="inactive"){try{recorder.stop();}catch{}}
     exportStatus.textContent="No se pudo descargar: "+error.message;toast("No se pudo descargar el video: "+error.message);
    }finally{
     cancelPaint();if(monitorTimer!==null)clearInterval(monitorTimer);
     stream.getTracks().forEach(track=>track.stop());sourceStream?.getTracks?.().forEach(track=>track.stop());
     exportPoseButton.disabled=false;exportPoseButton.textContent="Descargar video completo + pose";
    }
   });
   const previous=document.createElement("button");previous.type="button";previous.className="button button-quiet";previous.textContent="◀ Fotograma";
  const toggle=document.createElement("button");toggle.type="button";toggle.className="button button-secondary";toggle.textContent="Reproducir";
  const next=document.createElement("button");next.type="button";next.className="button button-quiet";next.textContent="Fotograma ▶";
  const frameSlider=document.createElement("input");frameSlider.type="range";frameSlider.min="0";frameSlider.max=String(Math.max(0,frames.length-1));frameSlider.step="1";frameSlider.value="0";frameSlider.setAttribute("aria-label","Línea de tiempo de la secuencia");
  const frameLabel=document.createElement("strong");frameLabel.className="pose-player-time";
  const headTimeline=analyzeHeadPhaseTimeline(frames,seq.phaseIntervals||{});
  const handTimeline=analyzeHandPhaseTimeline(frames,seq.phaseIntervals||{});
  const rolePanel=document.createElement("section");rolePanel.className="hand-phase-timeline";
  const roleTitle=document.createElement("h4");roleTitle.textContent="Anclaje facial y seguimiento de manos";rolePanel.append(roleTitle);
  const roleSettings=selectedAthlete.handRoleCalibration||{};
  const roleControls=document.createElement("div");roleControls.className="hand-role-controls";
  const makeRoleSelect=(label,key,value)=>{const wrap=document.createElement("label");wrap.textContent=label;const select=document.createElement("select");select.add(new Option("Sin asignar",""));select.add(new Option("Mano de cuerda","string"));select.add(new Option("Mano de arco","bow"));select.value=value||"";select.addEventListener("change",async()=>{selectedAthlete.handRoleCalibration={...(selectedAthlete.handRoleCalibration||{}),[key]:select.value||null,updatedAt:new Date().toISOString()};await db.put("athletes",selectedAthlete);renderRoleAnalysis();});wrap.append(select);roleControls.append(wrap);};
  makeRoleSelect("Lateralidad Left","Left",roleSettings.Left);makeRoleSelect("Lateralidad Right","Right",roleSettings.Right);
  const releaseWrap=document.createElement("label");releaseWrap.textContent="Tipo de liberación";const releaseSelect=document.createElement("select");
  [["unspecified","Sin configurar"],["fingers","Dedos (recurvo)"],["trigger","Disparador (compuesto)"]].forEach(([v,t])=>releaseSelect.add(new Option(t,v)));
  releaseSelect.value=roleSettings.releaseStyle||"unspecified";releaseSelect.addEventListener("change",async()=>{selectedAthlete.handRoleCalibration={...(selectedAthlete.handRoleCalibration||{}),releaseStyle:releaseSelect.value,updatedAt:new Date().toISOString()};await db.put("athletes",selectedAthlete);renderRoleAnalysis();});
  releaseWrap.append(releaseSelect);roleControls.append(releaseWrap);rolePanel.append(roleControls);
  const roleNote=document.createElement("p");roleNote.className="muted";roleNote.textContent="Asigna cada etiqueta según la mano física del arquero. La configuración se guarda en su perfil y se aplica a sus secuencias. No deduzcas la función por Left/Right.";rolePanel.append(roleNote);
  const roleSummary=document.createElement("div");roleSummary.className="hand-phase-summary";rolePanel.append(roleSummary);
  const renderRoleAnalysis=()=>{
   const settings=selectedAthlete.handRoleCalibration||{};
   const analysis=analyzeHandRoleTimeline(frames,seq.phaseIntervals||{},{handRoles:{Left:settings.Left,Right:settings.Right},releaseStyle:settings.releaseStyle||"unspecified"});
   roleSummary.replaceChildren();
   if(analysis.status!=="ready"){const p=document.createElement("p");p.className="muted";p.textContent="Asigna Left/Right a las manos de cuerda y arco para obtener el análisis funcional.";roleSummary.append(p);}
   analysis.groups.forEach(group=>{const h=document.createElement("h5");h.textContent=group.label+" · "+group.sampleCount+" muestras";roleSummary.append(h);
    group.phases.forEach(ph=>{const row=document.createElement("p");row.className="muted";const m=ph.metrics,fmt=x=>x.median===null?"—":x.median.toFixed(3);
     row.textContent=ph.label+" ("+ph.source+"): muñeca–ojo "+fmt(m.wristToEyeHeadWidths)+" anchos faciales · punta índice–nariz "+fmt(m.indexTipToNoseHeadWidths)+" · desplazamiento post-suelta "+fmt(m.postReleaseDisplacementHeadWidths)+".";roleSummary.append(row);});
   });
   analysis.limitations.forEach(message=>{const p=document.createElement("p");p.className="muted";p.textContent=message;roleSummary.append(p);});
  };
  renderRoleAnalysis();
  fields.append(rolePanel);

  const handPanel=document.createElement("section");handPanel.className="hand-phase-timeline";
  const handTitle=document.createElement("h4");handTitle.textContent="Manos y dedos por fase";handPanel.append(handTitle);
  const handNote=document.createElement("p");handNote.className="muted";handNote.textContent=handTimeline.status==="ready"
    ? "Seguimiento separado por lateralidad del modelo. La gráfica muestra separación pulgar–índice y flexión del índice; el cursor sigue el frame actual."
    : "No hay detecciones de manos con confianza suficiente en esta secuencia. Revisa encuadre, iluminación y oclusiones.";handPanel.append(handNote);
  const handCanvas=document.createElement("canvas");handCanvas.className="hand-phase-chart";handCanvas.width=960;handCanvas.height=210;handCanvas.setAttribute("role","img");handCanvas.setAttribute("aria-label","Evolución temporal de separación pulgar índice y flexión del dedo índice, separada por mano.");handPanel.append(handCanvas);
  const handSummary=document.createElement("div");handSummary.className="hand-phase-summary";handSummary.setAttribute("aria-label","Resumen de seguimiento de manos y dedos por fase");handPanel.append(handSummary);
  const drawHandTimeline=(selectedIndex)=>{
    const ctx=handCanvas.getContext("2d"),w=handCanvas.width,h=handCanvas.height,left=190,right=24,top=16,bottom=20,plotW=w-left-right,plotH=h-top-bottom;
    ctx.clearRect(0,0,w,h);ctx.fillStyle="#0b1726";ctx.fillRect(0,0,w,h);
    const total=Math.max(1,frames.length-1),xFor=i=>left+(i/total)*plotW;
    const tracks=[{key:"thumbIndexTipDistance",label:"Separación pulgar–índice",color:"#65c9e8"},{key:"indexFlexionAngle",label:"Flexión del índice",color:"#f0c77e"}],laneH=plotH/2;
    tracks.forEach((track,lane)=>{
      const y0=top+lane*laneH,pad=laneH*.15;
      ctx.strokeStyle="rgba(160,180,200,.22)";ctx.beginPath();ctx.moveTo(left,y0+laneH);ctx.lineTo(w-right,y0+laneH);ctx.stroke();
      ctx.fillStyle=track.color;ctx.font="12px sans-serif";ctx.fillText(track.label,left-180,y0+laneH/2+4);
      const vals=handTimeline.samples.map(x=>x.values[track.key]).filter(Number.isFinite);
      if(!vals.length){ctx.fillStyle="#8293a5";ctx.fillText("Sin mediciones confiables",left+8,y0+laneH/2+4);return;}
      let min=Math.min(...vals),max=Math.max(...vals);if(max-min<.001){min-=1;max+=1;}
      const range=max-min;ctx.lineWidth=2;
      handTimeline.groups.forEach((group,g)=>{
        const samples=handTimeline.samples.filter(x=>x.handedness===group.handedness);
        ctx.strokeStyle=g===0?"#65c9e8":"#c49be8";ctx.beginPath();let drawing=false;
        samples.forEach(sample=>{const value=sample.values[track.key];if(!Number.isFinite(value)){drawing=false;return;}
          const x=xFor(sample.frameIndex),y=y0+pad+(1-(value-min)/range)*(laneH-pad*2);
          if(!drawing){ctx.moveTo(x,y);drawing=true;}else ctx.lineTo(x,y);
        });ctx.stroke();
      });
    });
    if(frames.length){const x=xFor(selectedIndex);ctx.strokeStyle="#fff";ctx.lineWidth=2;ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,h-bottom);ctx.stroke();ctx.setLineDash([]);}
    ctx.fillStyle="#8293a5";ctx.font="10px sans-serif";ctx.fillText("Inicio",left,h-6);ctx.textAlign="right";ctx.fillText("Final",w-right,h-6);ctx.textAlign="left";
  };
  const renderHandSummary=()=>{
    handSummary.replaceChildren();
    if(!handTimeline.groups.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="Sin manos detectadas. No se calculan valores sustitutos.";handSummary.append(empty);}
    handTimeline.groups.forEach(group=>{
      const heading=document.createElement("h5");heading.textContent=(group.handedness==="Left"?"Mano izquierda (modelo)":group.handedness==="Right"?"Mano derecha (modelo)":"Mano sin lateralidad")+
        " · "+group.sampleCount+" muestras · cobertura "+Math.round(group.trackingCoverage*100)+"%";handSummary.append(heading);
      const table=document.createElement("div");table.className="hand-phase-table";
      const header=document.createElement("div");header.className="hand-phase-row hand-phase-header";
      ["Fase / origen","Muestras","Pulgar–índice","Flexión índice","Flexión medio","Continuidad"].forEach(label=>{const cell=document.createElement("strong");cell.textContent=label;header.append(cell);});table.append(header);
      group.phases.forEach(phase=>{
        const row=document.createElement("div");row.className="hand-phase-row";
        const name=document.createElement("span");name.textContent=phase.label+" · "+(phase.source==="manual"?"manual":phase.source==="automatic"?"heurística":"sin etiqueta");
        const count=document.createElement("span");count.textContent=String(phase.sampleCount);
        const fmt=(metric,suffix="")=>metric.status==="available"?metric.median+suffix:"Insuficiente ("+metric.sampleCount+"/3)";
        const gap=document.createElement("span");gap.textContent=fmt(phase.metrics.thumbIndexTipDistance);
        const index=document.createElement("span");index.textContent=fmt(phase.metrics.indexFlexionAngle,"°");
        const middle=document.createElement("span");middle.textContent=fmt(phase.metrics.middleFlexionAngle,"°");
        const continuity=document.createElement("span");continuity.textContent=Math.round(phase.continuityRatio*100)+"%";
        row.append(name,count,gap,index,middle,continuity);table.append(row);
      });
      handSummary.append(table);
    });
    handTimeline.limitations.forEach(message=>{const p=document.createElement("p");p.className="muted";p.textContent=message;handSummary.append(p);});
  };
  renderHandSummary();

  const timelinePanel=document.createElement("section");timelinePanel.className="head-phase-timeline";
  const timelineTitle=document.createElement("h4");timelineTitle.textContent="Evolución de la cabeza durante el tiro";timelinePanel.append(timelineTitle);
  const timelineNote=document.createElement("p");timelineNote.className="muted";timelineNote.textContent=headTimeline.phaseCoverage.manual
    ? "Las franjas etiquetadas manualmente prevalecen sobre las fases automáticas. El cursor vertical indica el frame actual."
    : "No hay intervalos manuales. Se muestran estimaciones heurísticas cuando existen; la línea temporal continúa aunque no se detecten fases.";timelinePanel.append(timelineNote);
  const timelineCanvas=document.createElement("canvas");timelineCanvas.className="head-phase-chart";timelineCanvas.width=960;timelineCanvas.height=260;timelineCanvas.setAttribute("role","img");timelineCanvas.setAttribute("aria-label","Gráfica temporal de cuatro métricas de alineación de cabeza con fases y cursor del frame actual.");timelinePanel.append(timelineCanvas);
  const timelineLegend=document.createElement("p");timelineLegend.className="head-phase-legend";timelineLegend.textContent="Curvas: avance de cabeza · inclinación cabeza-hombros · inclinación adelante/atrás · altura ocular relativa. Cada curva se escala dentro de su propia banda.";timelinePanel.append(timelineLegend);
  const phaseSummary=document.createElement("div");phaseSummary.className="head-phase-summary";phaseSummary.setAttribute("aria-label","Resumen numérico por fase");timelinePanel.append(phaseSummary);
  const drawHeadTimeline=(selectedIndex)=>{
    const ctx=timelineCanvas.getContext("2d"),w=timelineCanvas.width,h=timelineCanvas.height,left=190,right=24,top=18,bottom=24,plotW=w-left-right,plotH=h-top-bottom;
    ctx.clearRect(0,0,w,h);ctx.fillStyle="#0b1726";ctx.fillRect(0,0,w,h);
    const total=Math.max(1,frames.length-1),xFor=i=>left+(i/total)*plotW;
    const colors=["#65c9e8","#f0c77e","#c49be8","#8fc6a7"];
    const keys=Object.keys(HEAD_PHASE_METRICS),laneH=plotH/keys.length;
    // Phase intervals and heuristic classifications are shown as labeled background bands.
    let runStart=0;
    while(runStart<headTimeline.samples.length){
      const sample=headTimeline.samples.find(x=>x.frameIndex>=runStart);
      if(!sample){break;}
      let runEnd=sample.frameIndex;
      while(runEnd+1<frames.length){
        const next=headTimeline.samples.find(x=>x.frameIndex===runEnd+1);
        if(!next||next.phaseKey!==sample.phaseKey||next.phaseSource!==sample.phaseSource)break;
        runEnd++;
      }
      const x1=xFor(sample.frameIndex),x2=xFor(runEnd);
      ctx.fillStyle=sample.phaseSource==="manual"?"rgba(143,198,167,.13)":sample.phaseSource==="automatic"?"rgba(240,199,126,.10)":"rgba(130,150,170,.06)";
      ctx.fillRect(x1,top,Math.max(2,x2-x1),plotH);
      if(x2-x1>52){ctx.fillStyle="#b7c5d3";ctx.font="11px sans-serif";ctx.fillText(sample.phaseLabel.slice(0,22),x1+3,top+11);}
      runStart=runEnd+1;
    }
    keys.forEach((key,lane)=>{
      const y0=top+lane*laneH,center=y0+laneH/2;
      ctx.strokeStyle="rgba(160,180,200,.22)";ctx.beginPath();ctx.moveTo(left,y0+laneH);ctx.lineTo(w-right,y0+laneH);ctx.stroke();
      ctx.fillStyle=colors[lane];ctx.font="12px sans-serif";ctx.fillText(HEAD_PHASE_METRICS[key].label,left-180,center+4);
      const values=headTimeline.samples.map(s=>s.values[key]).filter(Number.isFinite);
      if(!values.length){ctx.fillStyle="#8293a5";ctx.fillText("Sin mediciones confiables",left+8,center+4);return;}
      let min=Math.min(...values),max=Math.max(...values);if(max-min<.001){min-=1;max+=1;}
      const range=max-min,pad=laneH*.16;
      let drawing=false;ctx.strokeStyle=colors[lane];ctx.lineWidth=2;ctx.beginPath();
      headTimeline.samples.forEach(sample=>{
        const value=sample.values[key];if(!Number.isFinite(value)){drawing=false;return;}
        const x=xFor(sample.frameIndex),y=y0+pad+(1-(value-min)/range)*(laneH-pad*2);
        if(!drawing){ctx.moveTo(x,y);drawing=true;}else ctx.lineTo(x,y);
      });ctx.stroke();
    });
    if(frames.length){const x=xFor(selectedIndex);ctx.strokeStyle="#ffffff";ctx.lineWidth=2;ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,h-bottom);ctx.stroke();ctx.setLineDash([]);}
    ctx.fillStyle="#8293a5";ctx.font="10px sans-serif";ctx.fillText("Inicio",left,h-7);ctx.textAlign="right";ctx.fillText("Final",w-right,h-7);ctx.textAlign="left";
  };
  const renderPhaseSummary=()=>{
    phaseSummary.replaceChildren();
    const table=document.createElement("div");table.className="head-phase-table";
    const header=document.createElement("div");header.className="head-phase-row head-phase-header";
    ["Fase / origen","Muestras","Avance cabeza","Inclinación","Altura ocular"].forEach(label=>{const cell=document.createElement("strong");cell.textContent=label;header.append(cell);});table.append(header);
    headTimeline.phases.forEach(phase=>{
      const row=document.createElement("div");row.className="head-phase-row";
      const name=document.createElement("span");name.textContent=phase.label+" · "+(phase.source==="manual"?"manual":phase.source==="automatic"?"heurística":"sin etiqueta");
      const count=document.createElement("span");count.textContent=String(phase.sampleCount);
      row.append(name,count);
      [["headForwardOffset","headForwardOffset"],["headTiltRelativeToShoulders","headTiltRelativeToShoulders"],["eyeHeightRelativeToShoulders","eyeHeightRelativeToShoulders"]].forEach(([key])=>{
        const metric=phase.metrics[key],cell=document.createElement("span");
        cell.textContent=metric.status==="available"?metric.median+" "+(key==="headForwardOffset"||key==="eyeHeightRelativeToShoulders"?"torso":"°"):"Insuficiente ("+metric.sampleCount+"/3)";
        row.append(cell);
      });table.append(row);
    });
    if(!headTimeline.phases.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="No hay frames con marcas temporales válidas para resumir.";phaseSummary.append(empty);}
    else phaseSummary.append(table);
    headTimeline.limitations.forEach(message=>{const p=document.createElement("p");p.className="muted";p.textContent=message;phaseSummary.append(p);});
  };
  renderPhaseSummary();

  const speed=document.createElement("select");speed.setAttribute("aria-label","Velocidad de reproducción");[[0.5,"0.5×"],[1,"1×"],[2,"2×"],[4,"4×"]].forEach(([v,t])=>speed.add(new Option(t,String(v))));speed.value="1";
  controls.append(previous,toggle,next,speed,fullscreenButton,exportPoseButton);
  const drawFrame=(index)=>{const frame=frames[index],ctx=preview.getContext("2d");ctx.clearRect(0,0,preview.width,preview.height);if(!recordedVideo.src){ctx.fillStyle="#081321";ctx.fillRect(0,0,preview.width,preview.height);}const pts=frame?.landmarks||[],links=[[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,29],[29,31],[28,30],[30,32]];ctx.strokeStyle="#f0c77e";ctx.lineWidth=3;for(const [a,b] of links){if(!pts[a]||!pts[b]||(pts[a].visibility??0)<.25||(pts[b].visibility??0)<.25)continue;ctx.beginPath();ctx.moveTo(pts[a].x*preview.width,pts[a].y*preview.height);ctx.lineTo(pts[b].x*preview.width,pts[b].y*preview.height);ctx.stroke();}ctx.fillStyle="#f0c77e";pts.forEach(p=>{if((p.visibility??0)<.25)return;ctx.beginPath();ctx.arc(p.x*preview.width,p.y*preview.height,4,0,Math.PI*2);ctx.fill();});drawHeadAlignmentOverlay(ctx,pts,preview.width,preview.height,frame?.cameraView||"lateral-left",frame?.headBaselineReference||seq.headBaselineSnapshot||null);ctx.strokeStyle="#8fc6a7";ctx.fillStyle="#8fc6a7";for(const hand of frame?.hands||[]){const hp=hand.landmarks||[];for(const [a,b] of [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]]){if(!hp[a]||!hp[b])continue;ctx.beginPath();ctx.moveTo(hp[a].x*preview.width,hp[a].y*preview.height);ctx.lineTo(hp[b].x*preview.width,hp[b].y*preview.height);ctx.stroke();}hp.forEach(p=>{ctx.beginPath();ctx.arc(p.x*preview.width,p.y*preview.height,2.5,0,Math.PI*2);ctx.fill();});}const stamp=frame?.timestampMs;frameLabel.textContent="Frame "+index+" / "+Math.max(0,frames.length-1)+(Number.isFinite(stamp)&&Number.isFinite(frames[0]?.timestampMs)?" · "+((stamp-frames[0].timestampMs)/1000).toFixed(2)+" s":"");const headChanges=frame?.headBaselineComparison?.changes||[];const forwardChange=headChanges.find(x=>x.metric==="headForwardOffset"),tiltChange=headChanges.find(x=>x.metric==="headTiltRelativeToShoulders");if(forwardChange||tiltChange)frameLabel.textContent+=" · Cabeza: "+[forwardChange&&("avance "+(forwardChange.delta>0?"+":"")+forwardChange.delta),tiltChange&&("inclinación "+(tiltChange.delta>0?"+":"")+tiltChange.delta+"°")].filter(Boolean).join(" / ");frameSlider.value=String(index);};
  const syncFullscreenOverlay=()=>{const nativeActive=document.fullscreenElement===videoStage||document.webkitFullscreenElement===videoStage;if(nativeActive)nativeFullscreenWasActive=true;else if(nativeFullscreenWasActive){nativeFullscreenWasActive=false;cssFullscreenFallback=false;}if(!nativeActive&&!cssFullscreenFallback)videoStage.classList.remove("is-fullscreen");const active=nativeActive||videoStage.classList.contains("is-fullscreen");fullscreenButton.textContent=active?"Salir de pantalla completa":"Pantalla completa";fullscreenButton.setAttribute("aria-label",active?"Salir de pantalla completa":"Abrir reproductor de video y pose en pantalla completa");if(recordedVideo.videoWidth&&recordedVideo.videoHeight){preview.width=recordedVideo.videoWidth;preview.height=recordedVideo.videoHeight;}drawFrame(currentFrame);requestAnimationFrame(()=>drawFrame(currentFrame));};
  document.addEventListener("fullscreenchange",syncFullscreenOverlay);document.addEventListener("webkitfullscreenchange",syncFullscreenOverlay);window.addEventListener("resize",syncFullscreenOverlay);
  const nearestFrameForVideo=()=>{if(!Number.isFinite(recordedVideo.currentTime)||!frames.length)return;const t=recordedVideo.currentTime*1000;let best=0,bestDelta=Infinity;frames.forEach((frame,i)=>{const ms=Number.isFinite(frame.videoTimeMs)?frame.videoTimeMs:(frame.timestampMs-frames[0].timestampMs);const delta=Math.abs(ms-t);if(delta<bestDelta){best=i;bestDelta=delta;}});setFrame(best,false);};
  recordedVideo.addEventListener("timeupdate",nearestFrameForVideo);recordedVideo.addEventListener("seeked",nearestFrameForVideo);
  let videoSyncId=null;
  const syncVideoFrame=()=>{nearestFrameForVideo();if(recordedVideo.paused||recordedVideo.ended)return;if(typeof recordedVideo.requestVideoFrameCallback==="function")videoSyncId=recordedVideo.requestVideoFrameCallback(syncVideoFrame);else videoSyncId=requestAnimationFrame(syncVideoFrame);};
  const stopVideoSync=()=>{if(videoSyncId===null)return;if(typeof recordedVideo.cancelVideoFrameCallback==="function")recordedVideo.cancelVideoFrameCallback(videoSyncId);else cancelAnimationFrame(videoSyncId);videoSyncId=null;};
  recordedVideo.addEventListener("play",()=>{stopPlayback(false);toggle.textContent="Pausar";toggle.setAttribute("aria-label","Pausar video");stopVideoSync();syncVideoFrame();});
  recordedVideo.addEventListener("pause",()=>{stopVideoSync();toggle.textContent="Reproducir";toggle.setAttribute("aria-label","Reproducir video");});
  recordedVideo.addEventListener("ended",()=>{stopVideoSync();toggle.textContent="Reproducir";toggle.setAttribute("aria-label","Reproducir video");});
  let currentFrame=0,playTimer=null;
  const stopPlayback=(pauseVideo=true)=>{if(playTimer!==null)window.clearInterval(playTimer);playTimer=null;if(pauseVideo&&!recordedVideo.paused)recordedVideo.pause();toggle.textContent="Reproducir";toggle.setAttribute("aria-label","Reproducir video");};
  stopCurrentPosePlayback=()=>{poseReviewRenderToken++;cssFullscreenFallback=false;nativeFullscreenWasActive=false;videoStage.classList.remove("is-fullscreen");document.removeEventListener("fullscreenchange",syncFullscreenOverlay);document.removeEventListener("webkitfullscreenchange",syncFullscreenOverlay);window.removeEventListener("resize",syncFullscreenOverlay);stopPlayback();stopVideoSync();recordedVideo.pause();if(activeReviewObjectUrl){URL.revokeObjectURL(activeReviewObjectUrl);activeReviewObjectUrl=null;}recordedVideo.removeAttribute("src");recordedVideo.load();};
  const setFrame=(n,syncVideo=true)=>{currentFrame=Math.max(0,Math.min(frames.length-1,n));drawFrame(currentFrame);drawHeadTimeline(currentFrame);drawHandTimeline(currentFrame);const ms=frames[currentFrame]?.videoTimeMs;if(syncVideo&&Number.isFinite(ms)&&recordedVideo.readyState>=1&&Math.abs(recordedVideo.currentTime-ms/1000)>.08)recordedVideo.currentTime=Math.max(0,ms/1000);};
  const setPhaseFrame=(row,which)=>{const input=row.querySelector(which==="start"?".phase-interval-start":".phase-interval-end");input.value=String(currentFrame);input.dispatchEvent(new Event("input",{bubbles:true}));};
  previous.addEventListener("click",()=>{stopPlayback();setFrame(currentFrame-1);});
  next.addEventListener("click",()=>{stopPlayback();setFrame(currentFrame+1);});
  frameSlider.addEventListener("input",()=>{stopPlayback();setFrame(Number(frameSlider.value));});
  toggle.setAttribute("aria-label","Reproducir video");toggle.addEventListener("click",()=>{if(recordedVideo.src&&recordedVideo.readyState>=2){if(recordedVideo.paused){if(recordedVideo.ended)recordedVideo.currentTime=0;recordedVideo.playbackRate=Number(speed.value);recordedVideo.play().catch(()=>toast("No se pudo iniciar la reproducción del video."));}else recordedVideo.pause();return;}if(playTimer!==null){stopPlayback(false);return;}if(!frames.length)return;if(currentFrame>=frames.length-1)setFrame(0);toggle.textContent="Pausar";toggle.setAttribute("aria-label","Pausar secuencia");playTimer=window.setInterval(()=>{if(currentFrame>=frames.length-1){stopPlayback(false);return;}setFrame(currentFrame+1);},100/Number(speed.value));});speed.addEventListener("change",()=>{if(recordedVideo.src)recordedVideo.playbackRate=Number(speed.value);});
  videoStage.append(recordedVideo,preview);player.append(videoStage,exportPoseButton,exportStatus,frameLabel,frameSlider,controls);fields.append(player,timelinePanel,handPanel);drawHeadTimeline(0);drawHandTimeline(0);
  if(!frames.length){toggle.disabled=true;previous.disabled=true;next.disabled=true;frameSlider.disabled=true;}
  setFrame(0);
  if(revealPrimary){
  REVIEW_PHASES.forEach(([key,label])=>{
   const card=document.createElement("div");card.className="phase-review-row";card.dataset.phase=key;
   const heading=document.createElement("strong");heading.textContent=label;
   const status=document.createElement("select");status.className="phase-review-status";status.setAttribute("aria-label","Evaluación de "+label);
   [["","Sin evaluar"],["correcto","Correcta"],["revisar","Requiere revisión"],["no-evaluable","No evaluable"]].forEach(([v,t])=>status.add(new Option(t,v)));
   status.value=review[key]?.status||"";
   const comment=document.createElement("textarea");comment.className="phase-review-comment";comment.rows=2;comment.maxLength=300;comment.placeholder="Comentario opcional (máx. 300 caracteres)";comment.value=review[key]?.comment||"";
   card.append(heading,status,comment);fields.append(card);
  });
  }
  if(revealPrimary){
  const intervalHeading=document.createElement("h4");intervalHeading.textContent="Etiquetado temporal manual";fields.append(intervalHeading);
  const intervalNote=document.createElement("p");intervalNote.className="muted";intervalNote.textContent="Marca el primer y último frame de cada fase. Puedes dejar fases sin etiquetar. Estos intervalos son anotaciones humanas, no predicciones del modelo.";fields.append(intervalNote);
  const primaryAnnotator=document.createElement("input");primaryAnnotator.type="text";primaryAnnotator.maxLength=100;primaryAnnotator.className="primary-annotator-id";primaryAnnotator.placeholder="Nombre o identificador del anotador A";primaryAnnotator.value=seq.phaseIntervals?.annotatorId||"";fields.append(primaryAnnotator);
  REVIEW_PHASES.forEach(([key,label])=>{
   const saved=intervals[key]||{},row=document.createElement("div");row.className="phase-interval-row";row.dataset.phase=key;
   const name=document.createElement("strong");name.textContent=label;
   const start=document.createElement("input");start.type="number";start.className="phase-interval-start";start.min="0";start.max=String(Math.max(0,frames.length-1));start.step="1";start.placeholder="Frame inicial";start.setAttribute("aria-label",label+" frame inicial");start.value=Number.isInteger(saved.frameStart)?String(saved.frameStart):"";
   const end=document.createElement("input");end.type="number";end.className="phase-interval-end";end.min="0";end.max=String(Math.max(0,frames.length-1));end.step="1";end.placeholder="Frame final";end.setAttribute("aria-label",label+" frame final");end.value=Number.isInteger(saved.frameEnd)?String(saved.frameEnd):"";
   const time=document.createElement("small");time.className="muted phase-interval-time";
   const updateTime=()=>{const a=Number(start.value),b=Number(end.value);if(start.value!==""&&end.value!==""&&Number.isInteger(a)&&Number.isInteger(b)&&frames[a]&&frames[b]){const ta=frames[a].timestampMs,tb=frames[b].timestampMs;time.textContent="Tiempo relativo: "+(Number.isFinite(ta)&&Number.isFinite(frames[0]?.timestampMs)?((ta-frames[0].timestampMs)/1000).toFixed(2)+" s":"frame "+a)+" – "+(Number.isFinite(tb)&&Number.isFinite(frames[0]?.timestampMs)?((tb-frames[0].timestampMs)/1000).toFixed(2)+" s":"frame "+b);}else time.textContent="Sin intervalo definido";};
   start.addEventListener("input",updateTime);end.addEventListener("input",updateTime);updateTime();
   const markStart=document.createElement("button");markStart.type="button";markStart.className="button button-quiet phase-mark-button";markStart.textContent="Inicio aquí";markStart.disabled=!frames.length;markStart.addEventListener("click",()=>setPhaseFrame(row,"start"));
   const markEnd=document.createElement("button");markEnd.type="button";markEnd.className="button button-quiet phase-mark-button";markEnd.textContent="Final aquí";markEnd.disabled=!frames.length;markEnd.addEventListener("click",()=>setPhaseFrame(row,"end"));
   row.append(name,start,end,time,markStart,markEnd);fields.append(row);
  });
  }
  const secondIntervals=seq.phaseAnnotations?.second?.phases||{};
  const secondHeading=document.createElement("h4");secondHeading.textContent=revealPrimary?"Segunda anotación":"Anotación ciega · Entrenador B";fields.append(secondHeading);
  const secondNote=document.createElement("p");secondNote.className="muted";secondNote.textContent=revealPrimary?"La segunda anotación se conserva separada de la primera.":"Registra tu revisión sin consultar la anotación A. La interfaz no muestra sus intervalos ni sus evaluaciones.";fields.append(secondNote);
  const rubricDetails=document.createElement("details");rubricDetails.className="phase-annotation-rubric";const rubricSummary=document.createElement("summary");rubricSummary.textContent="Guía operativa de definición de fases (protocolo v1)";rubricDetails.append(rubricSummary);const rubricList=document.createElement("ul");REVIEW_PHASES.forEach(([key,label])=>{const item=document.createElement("li");const strong=document.createElement("strong");strong.textContent=label+": ";item.append(strong,document.createTextNode(PHASE_ANNOTATION_GUIDE[key]));rubricList.append(item);});rubricDetails.append(rubricList);const rubricWarning=document.createElement("p");rubricWarning.className="muted";rubricWarning.textContent="Guía operativa para mejorar consistencia, no una rúbrica biomecánica validada. Si el límite no es observable con claridad, registra el intervalo solo si puedes justificarlo; no inventes un frame preciso.";rubricDetails.append(rubricWarning);fields.append(rubricDetails);
  const secondAnnotator=document.createElement("input");secondAnnotator.type="text";secondAnnotator.maxLength=100;secondAnnotator.className="second-annotator-id";secondAnnotator.placeholder="Nombre o identificador del entrenador B";secondAnnotator.value=seq.phaseAnnotations?.second?.annotatorId||"";secondAnnotator.setAttribute("aria-label","Identificación del segundo entrenador");fields.append(secondAnnotator);
  REVIEW_PHASES.forEach(([key,label])=>{
   const saved=secondIntervals[key]||{},row=document.createElement("div");row.className="phase-interval-row second-annotation-row";row.dataset.phase=key;
   const name=document.createElement("strong");name.textContent=label;
   const start=document.createElement("input");start.type="number";start.className="second-interval-start";start.min="0";start.max=String(Math.max(0,frames.length-1));start.step="1";start.placeholder="Inicio 2.º";start.value=Number.isInteger(saved.frameStart)?String(saved.frameStart):"";
   const end=document.createElement("input");end.type="number";end.className="second-interval-end";end.min="0";end.max=String(Math.max(0,frames.length-1));end.step="1";end.placeholder="Final 2.º";end.value=Number.isInteger(saved.frameEnd)?String(saved.frameEnd):"";
   const markA=document.createElement("button");markA.type="button";markA.className="button button-quiet";markA.textContent="Inicio aquí";markA.disabled=!frames.length;markA.onclick=()=>{start.value=String(currentFrame);};
   const markB=document.createElement("button");markB.type="button";markB.className="button button-quiet";markB.textContent="Final aquí";markB.disabled=!frames.length;markB.onclick=()=>{end.value=String(currentFrame);};
   row.append(name,start,end,markA,markB);fields.append(row);
  });
  const secondSave=document.createElement("button");secondSave.type="button";secondSave.className="button button-secondary";secondSave.textContent="Guardar segunda anotación";
  secondSave.onclick=async()=>{
   const phases={};
   for(const row of fields.querySelectorAll(".second-annotation-row")){
    const a=row.querySelector(".second-interval-start").value.trim(),b=row.querySelector(".second-interval-end").value.trim();if(!a&&!b)continue;
    if(!a||!b){toast("Completa inicio y final en la segunda anotación.");return;}
    const frameStart=Number(a),frameEnd=Number(b);
    if(!Number.isInteger(frameStart)||!Number.isInteger(frameEnd)||frameStart<0||frameEnd<frameStart||frameEnd>=frames.length){toast("Revisa los índices de la segunda anotación.");return;}
    const startMs=frames[frameStart]?.timestampMs,endMs=frames[frameEnd]?.timestampMs;phases[row.dataset.phase]={frameStart,frameEnd,timestampStartMs:Number.isFinite(startMs)&&Number.isFinite(frames[0]?.timestampMs)?startMs-frames[0].timestampMs:null,timestampEndMs:Number.isFinite(endMs)&&Number.isFinite(frames[0]?.timestampMs)?endMs-frames[0].timestampMs:null};
   }
   if(!secondAnnotator.value.trim()){toast("Identifica al segundo entrenador antes de guardar.");return;}
   if(!Object.keys(phases).length){toast("Marca al menos una fase en la segunda anotación.");return;}
   const ordered=Object.entries(phases).sort((a,b)=>a[1].frameStart-b[1].frameStart);
   for(let i=1;i<ordered.length;i++)if(ordered[i][1].frameStart<=ordered[i-1][1].frameEnd){toast("La segunda anotación contiene intervalos superpuestos.");return;}
   try{const latest=await db.get("poseSequences",seq.id);await db.put("poseSequences",{...latest,phaseAnnotations:{...(latest.phaseAnnotations||{}),second:{phases,annotatorId:secondAnnotator.value.trim(),annotationMode:"blind-ui",protocolVersion:"phase-rubric-v1",updatedAt:new Date().toISOString()}}});toast("Segunda anotación guardada por separado.");await renderPhaseReview();}
   catch(error){toast("No se pudo guardar la segunda anotación: "+error.message);}
  };fields.append(secondSave);
  if(revealPrimary){
  const adjudication=seq.phaseAdjudication||{},approved=adjudication.phases||{};
  const ah=document.createElement("h4");ah.textContent="Adjudicación del entrenador responsable";fields.append(ah);
  const an=document.createElement("p");an.className="muted";an.textContent="Define los intervalos finales por decisión humana. No se promedian anotaciones. Copiar A o B solo precarga valores; debes revisar y guardar.";fields.append(an);
  const approver=document.createElement("input");approver.type="text";approver.maxLength=100;approver.placeholder="Nombre o identificador del responsable";approver.value=adjudication.approvedBy||"";approver.className="adjudication-approver";fields.append(approver);
  const decision=document.createElement("select");decision.className="adjudication-decision";[["","Sin decisión"],["adjudicated","Adjudicación del responsable"],["consensus","Consenso confirmado por responsable"]].forEach(([v,t])=>decision.add(new Option(t,v)));decision.value=adjudication.decision||"";fields.append(decision);
  REVIEW_PHASES.forEach(([key,label])=>{const saved=approved[key]||{},row=document.createElement("div");row.className="phase-interval-row adjudication-row";row.dataset.phase=key;const name=document.createElement("strong");name.textContent=label;const start=document.createElement("input");start.type="number";start.min="0";start.max=String(Math.max(0,frames.length-1));start.step="1";start.className="adjudication-start";start.placeholder="Inicio aprobado";start.value=Number.isInteger(saved.frameStart)?String(saved.frameStart):"";const end=document.createElement("input");end.type="number";end.min="0";end.max=String(Math.max(0,frames.length-1));end.step="1";end.className="adjudication-end";end.placeholder="Final aprobado";end.value=Number.isInteger(saved.frameEnd)?String(saved.frameEnd):"";const ca=document.createElement("button");ca.type="button";ca.className="button button-quiet";ca.textContent="Copiar A";ca.onclick=()=>{if(intervals[key]){start.value=String(intervals[key].frameStart);end.value=String(intervals[key].frameEnd);}};const cb=document.createElement("button");cb.type="button";cb.className="button button-quiet";cb.textContent="Copiar B";cb.onclick=()=>{if(secondIntervals[key]){start.value=String(secondIntervals[key].frameStart);end.value=String(secondIntervals[key].frameEnd);}};row.append(name,start,end,ca,cb);fields.append(row);});
  const comment=document.createElement("textarea");comment.className="adjudication-comment";comment.rows=2;comment.maxLength=1000;comment.placeholder="Justificación o comentario opcional";comment.value=adjudication.comment||"";fields.append(comment);
  const save=document.createElement("button");save.type="button";save.className="button button-primary";save.textContent="Guardar adjudicación del entrenador";save.onclick=async()=>{const phases={};for(const row of fields.querySelectorAll(".adjudication-row")){const x=row.querySelector(".adjudication-start").value.trim(),y=row.querySelector(".adjudication-end").value.trim();if(!x&&!y)continue;if(!x||!y){toast("Completa ambos límites de cada fase aprobada.");return;}const frameStart=Number(x),frameEnd=Number(y);if(!Number.isInteger(frameStart)||!Number.isInteger(frameEnd)||frameStart<0||frameEnd<frameStart||frameEnd>=frames.length){toast("Revisa los límites de los intervalos aprobados.");return;}const first=frames[frameStart]?.timestampMs,last=frames[frameEnd]?.timestampMs;phases[row.dataset.phase]={frameStart,frameEnd,timestampStartMs:Number.isFinite(first)&&Number.isFinite(frames[0]?.timestampMs)?first-frames[0].timestampMs:null,timestampEndMs:Number.isFinite(last)&&Number.isFinite(frames[0]?.timestampMs)?last-frames[0].timestampMs:null};}const latest=await db.get("poseSequences",seq.id),previousAdjudication=latest.phaseAdjudication||null,nextAdjudication={phases,approvedBy:approver.value.trim(),decision:decision.value,comment:comment.value.trim(),updatedAt:new Date().toISOString()},candidate={...latest,phaseAdjudication:archiveAdjudicationRevision(previousAdjudication,nextAdjudication)};const report=validatePhaseAdjudication(candidate);if(report.status==="blocked"){toast("No se puede guardar: "+report.errors.join(", "));return;}try{await db.put("poseSequences",candidate);toast(report.status==="complete"?"Adjudicación completa guardada.":"Adjudicación parcial guardada; aún no es exportable.");await renderPhaseReview();await renderDatasetCuration();}catch(error){toast("No se pudo guardar: "+error.message);}};fields.append(save);
  const ar=validatePhaseAdjudication(seq),ap=document.createElement("p");ap.className="muted";ap.textContent="Estado: "+adjudicationStatusLabel(ar.status)+" · "+ar.approvedPhaseCount+"/"+ar.requiredPhaseCount+" fases · "+(ar.approvedBy?"Responsable: "+ar.approvedBy:"Sin responsable");fields.append(ap);
  const history=Array.isArray(adjudication.history)?adjudication.history:[];const historyDetails=document.createElement("details");historyDetails.className="adjudication-history";const historySummary=document.createElement("summary");historySummary.textContent="Historial de adjudicaciones ("+history.length+" revisiones anteriores)";historyDetails.append(historySummary);if(!history.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="No hay revisiones anteriores archivadas.";historyDetails.append(empty);}history.slice().reverse().forEach((revision,index)=>{const entry=document.createElement("article");entry.className="coach-note-card";const title=document.createElement("strong");title.textContent="Revisión anterior "+(history.length-index)+" · "+(revision.approvedBy||"Responsable no registrado");entry.append(title);const meta=document.createElement("p");meta.className="muted";meta.textContent=(revision.decision==="consensus"?"Consenso confirmado":revision.decision==="adjudicated"?"Adjudicación":"Sin decisión")+" · "+(revision.archivedAt?dateLabel(revision.archivedAt):revision.updatedAt?dateLabel(revision.updatedAt):"Fecha no registrada")+" · "+Object.keys(revision.phases||{}).length+" fases";entry.append(meta);if(revision.comment){const note=document.createElement("p");note.textContent=revision.comment;entry.append(note);}historyDetails.append(entry);});fields.append(historyDetails);
  }
  if(revealPrimary){
  const agreement=comparePhaseAnnotations(intervals,secondIntervals,frames.length);
  const agreementCard=document.createElement("div");agreementCard.className="dataset-validation-report";
  const agreementTitle=document.createElement("strong");agreementTitle.textContent="Comparación entre anotadores";agreementCard.append(agreementTitle);
  const agreementSummary=document.createElement("p");agreementSummary.className="muted";agreementSummary.textContent=agreement.status==="compared"?"Fases comparables: "+agreement.comparedPhaseCount+" / "+agreement.phaseCount+" · IoU medio: "+(agreement.meanPhaseIoU*100).toFixed(1)+"% · IoU global: "+(agreement.microIoU*100).toFixed(1)+"% · Acuerdo binario: "+(agreement.frameAgreement*100).toFixed(1)+"%.":"Se necesitan intervalos válidos de ambos anotadores.";agreementCard.append(agreementSummary);
  agreement.phases.forEach(item=>{const p=document.createElement("p");p.className="muted";p.textContent=item.phase+": "+(item.status==="compared"?"IoU "+(item.iou*100).toFixed(1)+"% · diferencia inicio "+item.startDelta+" frames · final "+item.endDelta+" frames":item.status);agreementCard.append(p);});fields.append(agreementCard);
  }
  $("#phase-review-status").classList.toggle("hidden",!revealPrimary);$("#phase-interval-status").classList.toggle("hidden",!revealPrimary);
  $("#phase-review-status").textContent=seq.phaseReview?.updatedAt?"Última revisión: "+dateLabel(seq.phaseReview.updatedAt):"Esta secuencia aún no tiene evaluación manual.";
  $("#phase-interval-status").textContent=seq.phaseIntervals?.updatedAt?"Último etiquetado temporal: "+dateLabel(seq.phaseIntervals.updatedAt):"Esta secuencia aún no tiene intervalos temporales.";
 };
 history.classList.add("hidden");renderFields();select.onchange=renderFields;history.replaceChildren();
 const reviewed=sequences.filter(s=>s.phaseReview?.phases&&Object.values(s.phaseReview.phases).some(p=>p.status));
 if(!reviewed.length){const p=document.createElement("p");p.className="muted";p.textContent="Aún no hay fases evaluadas manualmente.";history.append(p);}
 reviewed.forEach(seq=>{
  const card=document.createElement("article");card.className="coach-note-card";
  const title=document.createElement("strong");title.textContent=dateLabel(seq.capturedAt)+" · "+(CAMERA_VIEWS[seq.cameraView]?.label||seq.cameraView||"Vista desconocida");card.append(title);
  REVIEW_PHASES.forEach(([key,label])=>{const item=seq.phaseReview.phases[key];if(!item?.status)return;const p=document.createElement("p");const b=document.createElement("b");b.textContent=label+": ";const statusLabel={correcto:"Correcta",revisar:"Requiere revisión","no-evaluable":"No evaluable"}[item.status]||item.status;p.append(b,document.createTextNode(statusLabel+(item.comment?" · "+item.comment:"")));card.append(p);});
  history.append(card);
 });
}


async function renderDatasetCuration(){
 const root=$("#dataset-curation-content");if(!root||!selectedAthlete)return;
 const allAthletes=await db.getAll("athletes");
 const athletes=allAthletes.filter(a=>a.bow===selectedAthlete.bow);
 const sequences=(await db.byIndex("poseSequences","athleteId",selectedAthlete.id)).filter(s=>s.bow===selectedAthlete.bow);
 const reviewed=sequences.filter(s=>s.phaseReview?.phases&&Object.values(s.phaseReview.phases).some(p=>p.status));
 const temporal=sequences.filter(s=>s.phaseIntervals?.phases&&Object.keys(s.phaseIntervals.phases).length);
 const counts={correcto:0,revisar:0,"no-evaluable":0};
 reviewed.forEach(s=>Object.values(s.phaseReview.phases).forEach(p=>{if(counts[p.status]!==undefined)counts[p.status]++;}));
 const splitNames={train:"Entrenamiento",validation:"Validación",test:"Prueba"};
 const splitCounts={train:0,validation:0,test:0,unassigned:0};
 athletes.forEach(a=>{const key=["train","validation","test"].includes(a.datasetSplit)?a.datasetSplit:"unassigned";splitCounts[key]++;});
 root.replaceChildren();
 const summary=document.createElement("p");summary.className="muted";
 summary.textContent="Este arquero: "+sequences.length+" secuencias · "+reviewed.length+" con revisión manual · "+temporal.length+" con intervalos temporales. Fases revisadas: "+counts.correcto+" correctas, "+counts.revisar+" por revisar y "+counts["no-evaluable"]+" no evaluables.";
 root.append(summary);
 const heading=document.createElement("h4");heading.textContent="Separación del conjunto por arquero";root.append(heading);
 const explanation=document.createElement("p");explanation.className="muted";explanation.textContent="La partición se asigna al arquero completo, no a cada secuencia. Así, todas sus grabaciones permanecen en un único conjunto y se evita mezclar al mismo deportista entre entrenamiento, validación y prueba. La asignación es manual y se aplica a todas sus modalidades.";root.append(explanation);
 const current=document.createElement("div");current.className="dataset-split-controls";
 const select=document.createElement("select");select.setAttribute("aria-label","Partición del arquero");
 [["unassigned","Sin asignar"],["train","Entrenamiento"],["validation","Validación"],["test","Prueba"]].forEach(([v,l])=>select.add(new Option(l,v)));
 select.value=["train","validation","test"].includes(selectedAthlete.datasetSplit)?selectedAthlete.datasetSplit:"unassigned";
 const identityLabel=document.createElement("label");identityLabel.textContent="ID de grupo de identidad (opcional)";
 const identityInput=document.createElement("input");identityInput.type="text";identityInput.maxLength=80;identityInput.placeholder="Ej. arquero-001 (igual en sus perfiles)";identityInput.value=selectedAthlete.athleteIdentityGroupId||"";
 const identityHelp=document.createElement("p");identityHelp.className="muted";identityHelp.textContent="Usa exactamente el mismo ID en todos los perfiles de una misma persona, incluso si practica recurvo y compuesto. La aplicación no identifica personas automáticamente.";
 const save=document.createElement("button");save.type="button";save.className="button button-secondary";save.textContent="Guardar partición e identidad";
 save.addEventListener("click",async()=>{save.disabled=true;try{const updated={...selectedAthlete,datasetSplit:select.value==="unassigned"?null:select.value,athleteIdentityGroupId:identityInput.value.trim()||null,datasetSplitUpdatedAt:new Date().toISOString()};await db.put("athletes",updated);selectedAthlete=updated;toast("Partición e identidad guardadas.");await renderDatasetCuration();}catch(error){save.disabled=false;toast("No se pudo guardar: "+error.message);}});
 current.append(select);root.append(current,identityLabel,identityInput,identityHelp,save);
 const splitTable=document.createElement("div");splitTable.className="dataset-split-summary";
 [["Entrenamiento",splitCounts.train],["Validación",splitCounts.validation],["Prueba",splitCounts.test],["Sin asignar",splitCounts.unassigned]].forEach(([label,value])=>{const item=document.createElement("div");item.className="quality-metric";const name=document.createElement("span");name.textContent="Arqueros · "+label;const n=document.createElement("strong");n.textContent=value;item.append(name,n);splitTable.append(item);});root.append(splitTable);
 const partition=selectedAthlete.datasetSplit;
 const exportButton=document.createElement("button");exportButton.type="button";exportButton.className="button button-primary";exportButton.textContent=partition?"Exportar conjunto de "+splitNames[partition]:"Asigna primero una partición";
 const matchingAthletes=partition?athletes.filter(a=>a.datasetSplit===partition):[];
 const exportable=matchingAthletes.length>0;
 exportButton.disabled=!exportable;
 exportButton.addEventListener("click",async()=>{
  if(!partition)return;exportButton.disabled=true;
  try{
   const groups=await Promise.all(matchingAthletes.map(async athlete=>({athlete,sequences:(await db.byIndex("poseSequences","athleteId",athlete.id)).filter(s=>s.bow===selectedAthlete.bow&&(s.phaseReview?.phases&&Object.values(s.phaseReview.phases).some(p=>p.status)||s.phaseIntervals?.phases&&Object.keys(s.phaseIntervals.phases).length))})));
   const payload={format:"arqueria-vision-athlete-split-dataset",formatVersion:1,exportedAt:new Date().toISOString(),partition,partitionLabel:splitNames[partition],splitUnit:"athlete",bow:selectedAthlete.bow,leakagePrevention:"All sequences from one athlete belong to exactly one partition. No sequence-level random split is performed.",annotationScope:["sequence-level-review","frame-intervals"],athletes:groups.filter(g=>g.sequences.length).map(({athlete,sequences})=>({id:athlete.id,name:athlete.name,bow:athlete.bow,athleteIdentityGroupId:athlete.athleteIdentityGroupId||null,sequences:sequences.map(s=>({id:s.id,athleteId:s.athleteId,sessionId:s.sessionId,eventGroupId:s.eventGroupId||null,shotId:s.shotId||null,shotLinkMethod:s.shotLinkMethod||null,shotLinkedAt:s.shotLinkedAt||null,cameraView:s.cameraView||null,capturedAt:s.capturedAt,captureStartedAt:s.captureStartedAt||null,captureEndedAt:s.captureEndedAt||null,model:s.model||null,modelVersion:s.modelVersion||null,handModel:s.handModel||null,sampleCount:s.sampleCount||s.frames?.length||0,phaseReview:s.phaseReview||null,phaseIntervals:s.phaseIntervals||null,captureQuality:s.captureQuality||null,captureProtocol:s.captureProtocol||null,frames:s.frames||[]}))}))};
   if(!payload.athletes.length){toast("No hay secuencias anotadas para exportar en esta partición.");return;}
   const result=downloadJsonFile(payload,"arqueria-"+partition+"-"+selectedAthlete.bow+"-"+new Date().toISOString().slice(0,10)+".json");toast("Conjunto exportado: "+payload.athletes.length+" arqueros · "+formatBytes(result.bytes)+".");
  }catch(error){toast("No se pudo exportar: "+error.message);}finally{exportButton.disabled=false;}
 });
 root.append(exportButton);
 const exportNote=document.createElement("p");exportNote.className="muted";exportNote.textContent="La exportación incluye secuencias que tengan revisión manual de fases o al menos un intervalo temporal anotado. Incluye frames y metadatos de captura, pero no videos originales. Modalidad exportada: "+bowLabel(selectedAthlete.bow)+". El conjunto no garantiza por sí mismo equilibrio, representatividad ni calidad de las etiquetas.";root.append(exportNote);
 const caution=document.createElement("p");caution.className="muted";caution.textContent="Mantén arqueros distintos en particiones distintas. Si cambias la asignación, vuelve a generar todas las exportaciones: un cambio puede modificar el contenido de los conjuntos. Revisa que los grupos tengan suficientes deportistas antes de entrenar.";root.append(caution);
 const reviewedButton=document.createElement("button");reviewedButton.type="button";reviewedButton.className="button button-quiet";reviewedButton.textContent="Exportar revisión de este arquero (JSON)";reviewedButton.disabled=!reviewed.length;
 reviewedButton.addEventListener("click",()=>{const payload={format:"arqueria-vision-reviewed-sequences",formatVersion:1,exportedAt:new Date().toISOString(),annotationScope:"sequence-level",athlete:{id:selectedAthlete.id,name:selectedAthlete.name,bow:selectedAthlete.bow},sequences:reviewed.map(s=>({id:s.id,athleteId:s.athleteId,sessionId:s.sessionId,shotId:s.shotId||null,shotLinkMethod:s.shotLinkMethod||null,shotLinkedAt:s.shotLinkedAt||null,bow:s.bow,cameraView:s.cameraView||null,capturedAt:s.capturedAt,captureStartedAt:s.captureStartedAt||null,captureEndedAt:s.captureEndedAt||null,phaseReview:s.phaseReview,frames:s.frames||[]}))};const result=downloadJsonFile(payload,"arqueria-revision-arquero-"+selectedAthlete.bow+".json");toast("Revisión exportada · "+formatBytes(result.bytes)+".");});
 root.append(reviewedButton);
 await renderStructuredTrainingExport();
}


async function renderStructuredTrainingExport(){
 const root=$("#structured-training-export-content");if(!root||!selectedAthlete)return;
 root.replaceChildren();
 const [athletes,storedSequences,allSessions,allShots]=await Promise.all([db.getAll("athletes"),db.getAll("poseSequences"),db.getAll("sessions"),db.getAll("shots")]);
 const allSequences=await attachVideoFingerprintMetadata(storedSequences);
 const bow=selectedAthlete.bow;
 const splitOptions=[["train","Entrenamiento"],["validation","Validación"],["test","Prueba"]];
 const controls=document.createElement("div");controls.className="dataset-split-controls";
 const splitSelect=document.createElement("select");splitSelect.setAttribute("aria-label","Partición para exportación estructurada");
 splitOptions.forEach(([v,l])=>splitSelect.add(new Option(l,v)));
 splitSelect.value=splitOptions.some(([v])=>v===selectedAthlete.datasetSplit)?selectedAthlete.datasetSplit:"train";
 const viewSelect=document.createElement("select");viewSelect.setAttribute("aria-label","Perspectiva para exportación estructurada");
 [["all","Todas (separadas por grupo)"],...Object.entries(CAMERA_VIEWS).map(([v,x])=>[v,x.label])].forEach(([v,l])=>viewSelect.add(new Option(l,v)));
 controls.append(splitSelect,viewSelect);root.append(controls);
 const summary=document.createElement("p");summary.className="muted";summary.textContent="Exporta únicamente secuencias con al menos una anotación temporal manual válida o una revisión cualitativa humana. Los grupos se mantienen separados en el JSON por arquero y perspectiva.";root.append(summary);
 const status=document.createElement("div");status.className="dataset-validation-report";root.append(status);
 const button=document.createElement("button");button.type="button";button.className="button button-primary";button.textContent="Generar paquete estructurado JSON";root.append(button);
  const temporalButton=document.createElement("button");temporalButton.type="button";temporalButton.className="button button-secondary";temporalButton.textContent="Exportar ventanas temporales JSON (32 frames / salto 16)";root.append(temporalButton);
  const adjudicatedButton=document.createElement("button");adjudicatedButton.type="button";adjudicatedButton.className="button button-primary";adjudicatedButton.textContent="Exportar dataset adjudicado JSON";root.append(adjudicatedButton);
 const note=document.createElement("p");note.className="muted";note.textContent="El paquete no incluye videos ni puntuaciones de flechas. Los campos phase generados por el algoritmo, si existen en los frames, se conservan identificados como estimaciones experimentales; nunca sustituyen phaseReview o phaseIntervals. El archivo es una exportación de datos, no un pipeline ni un modelo listo para entrenar.";root.append(note);
 const build=()=>{
  const members=athletes.filter(a=>a.bow===bow&&a.datasetSplit===splitSelect.value);
  const ids=new Set(members.map(a=>a.id));
  const candidates=allSequences.filter(s=>ids.has(s.athleteId)&&s.bow===bow&&(viewSelect.value==="all"||(s.cameraView||"unknown")===viewSelect.value));
  const annotated=candidates.filter(s=>{
   const reviewed=s.phaseReview?.phases&&Object.values(s.phaseReview.phases).some(p=>["correcto","revisar","no-evaluable"].includes(p?.status));
   const intervals=s.phaseIntervals?.phases||{};
   const hasIntervals=Object.keys(intervals).length>0;
   return reviewed||hasIntervals;
  });
  const validation=validateDataset(annotated,athletes,bow,splitSelect.value,allSequences,allSessions,allShots);
  const qualityChecks=annotated.map(seq=>{const normalized=normalizePoseSequence(seq,{minVisibility:0.45});return{sequenceId:seq.id,report:assessNormalizedSequence(seq,normalized)};});
  const qualityBlocked=qualityChecks.filter(item=>item.report.status==="blocked");
  const qualityReview=qualityChecks.filter(item=>item.report.status==="review");
  status.replaceChildren();
  const badge=document.createElement("p");badge.className="quality-status "+(validation.issues.length?"insufficient":validation.warnings.length?"review":"candidate");
  badge.textContent=validation.issues.length?"Exportación bloqueada: "+validation.issues.length+" error(es)":qualityBlocked.length?"Exportación bloqueada: "+qualityBlocked.length+" secuencia(s) sin normalización válida":validation.warnings.length||qualityReview.length?"Puede exportarse con "+(validation.warnings.length+qualityReview.length)+" advertencia(s)":"Sin alertas estructurales ni de preprocesamiento";
  status.append(badge);
  const counts=document.createElement("p");counts.className="muted";counts.textContent=members.length+" arqueros en partición · "+annotated.length+" secuencias anotadas elegibles · "+annotated.reduce((n,s)=>n+(s.frames||[]).length,0)+" frames · "+new Set(annotated.map(s=>s.cameraView||"unknown")).size+" perspectivas.";
  status.append(counts);
  const qualityLine=document.createElement("p");qualityLine.className="muted";qualityLine.textContent="Preprocesamiento: "+qualityChecks.filter(x=>x.report.status==="candidate").length+" candidatas · "+qualityReview.length+" para revisar · "+qualityBlocked.length+" bloqueadas. Se comprueban continuidad temporal, cobertura anatómica visible y estabilidad de escala torso.";status.append(qualityLine);
  if(qualityReview.length){const q=document.createElement("p");q.className="muted";q.textContent="Revisión de calidad: "+qualityReview.slice(0,4).map(x=>x.sequenceId+": "+x.report.warnings.join(", ")).join(" · ");status.append(q);}
  if(validation.warnings.length){const p=document.createElement("p");p.className="muted";p.textContent="Advertencias: "+validation.warnings.slice(0,5).join(" ");status.append(p);}
  button.disabled=!annotated.length||validation.issues.length>0||qualityBlocked.length>0;
   const temporalCandidates=annotated.filter(seq=>Object.keys(seq.phaseIntervals?.phases||{}).length>0);
   const temporalChecks=temporalCandidates.map(seq=>({sequence:seq,...buildTemporalWindows(seq,normalizePoseSequence(seq,{minVisibility:0.45}),{windowSize:32,stride:16})}));
   const temporalErrors=temporalChecks.filter(item=>item.status==="blocked");
   const annotationChecks=temporalCandidates.map(seq=>({sequenceId:seq.id,report:assessPhaseAnnotationConsistency(seq)}));
   const annotationBlocked=annotationChecks.filter(item=>item.report.status==="blocked");
   const annotationReview=annotationChecks.filter(item=>item.report.status==="review");
   const temporalSummary=summarizeTemporalWindows(temporalChecks);
   const adjudicatedCandidates=candidates.filter(seq=>seq.phaseAdjudication);const adjudicatedQualityChecks=adjudicatedCandidates.map(seq=>({sequenceId:seq.id,report:assessNormalizedSequence(seq,normalizePoseSequence(seq,{minVisibility:0.45}))}));const adjudicatedQualityBlocked=adjudicatedQualityChecks.filter(x=>x.report.status==="blocked");const adjudicatedChecks=adjudicatedCandidates.map(seq=>({sequence:seq,...buildTemporalWindows(seq,normalizePoseSequence(seq,{minVisibility:0.45}),{windowSize:32,stride:16,labelSource:"adjudicated"})}));const adjudicationReports=adjudicatedCandidates.map(seq=>({sequenceId:seq.id,report:validatePhaseAdjudication(seq)}));const adjudicationBlocked=adjudicationReports.filter(x=>x.report.status!=="complete");const adjudicatedReady=adjudicatedChecks.filter(x=>x.status==="ready");
   const temporalInfo=document.createElement("p");temporalInfo.className="muted";temporalInfo.textContent="Ventanas temporales: "+temporalSummary.windowCount+" ventanas completas · "+temporalSummary.labelledFrames+" frames con etiqueta humana · "+temporalSummary.unlabelledFrames+" sin etiqueta · "+temporalSummary.discardedRemainder+" frames descartados en remanentes. "+(annotated.length-temporalCandidates.length)+" secuencia(s) con revisión cualitativa pero sin intervalos manuales se excluyen. Secuencias con intervalos inválidos o solapados: "+temporalErrors.length+". Anotaciones para revisar: "+annotationReview.length+"; bloqueadas: "+annotationBlocked.length+". Las ventanas no mezclan secuencias ni interpolan datos.";status.append(temporalInfo);
   if(annotationChecks.length){const annotationInfo=document.createElement("p");annotationInfo.className="muted";annotationInfo.textContent="Consistencia de anotaciones: "+annotationChecks.filter(x=>x.report.status==="candidate").length+" sin alertas estructurales · "+annotationReview.length+" para revisión · "+annotationBlocked.length+" bloqueadas. "+annotationReview.slice(0,3).map(x=>x.sequenceId+": "+x.report.warnings.join(", ")).join(" | ");status.append(annotationInfo);}
   temporalButton.disabled=!annotated.length||validation.issues.length>0||qualityBlocked.length>0||temporalErrors.length>0||annotationBlocked.length>0||temporalSummary.windowCount===0;
   adjudicatedButton.disabled=!adjudicatedCandidates.length||adjudicationBlocked.length>0||adjudicatedReady.length!==adjudicatedCandidates.length||!adjudicatedReady.length||validation.issues.length>0||qualityBlocked.length>0||adjudicatedQualityBlocked.length>0;
  adjudicatedButton.onclick=()=>{const groups=adjudicatedReady.map(item=>({sequenceId:item.sequence.id,athleteId:item.sequence.athleteId,athleteIdentityGroupId:athletes.find(a=>a.id===item.sequence.athleteId)?.athleteIdentityGroupId||null,bow:item.sequence.bow,cameraView:item.sequence.cameraView,sessionId:item.sequence.sessionId,eventGroupId:item.sequence.eventGroupId||null,captureStartedAt:item.sequence.captureStartedAt||null,captureEndedAt:item.sequence.captureEndedAt||null,approvedBy:item.sequence.phaseAdjudication.approvedBy,decision:item.sequence.phaseAdjudication.decision,adjudicationRevision:item.sequence.phaseAdjudication.revision||1,adjudicationHistoryCount:(item.sequence.phaseAdjudication.history||[]).length,adjudicationHistory:item.sequence.phaseAdjudication.history||[],adjudication:item.sequence.phaseAdjudication,windows:item.windows,discardedRemainder:item.discardedRemainder}));const payload={format:"arqueria-vision-coach-adjudicated-training-export",formatVersion:2,schemaVersion:2,exportedAt:new Date().toISOString(),partition:splitSelect.value,splitUnit:"athlete",bow,viewSelection:viewSelect.value,labelSource:"phaseAdjudication-only",groups,qualityChecks:adjudicatedQualityChecks,manifest:{sequenceCount:groups.length,windowCount:groups.reduce((n,g)=>n+g.windows.length,0),labelledFrames:groups.reduce((n,g)=>n+g.windows.reduce((m,w)=>m+w.labelledFrameCount,0),0)},limitations:["Only complete, structurally valid coach adjudications are used as labels; no fallback to either raw annotator is permitted.","This export does not prove label correctness, biomechanical validity, model readiness or statistical sufficiency.","Preprocessing quality checks are included; sequences blocked by those checks cannot be exported.","No videos, hand landmarks or arrow scores are included."]};const result=downloadJsonFile(payload,"arqueria-adjudicated-"+splitSelect.value+"-"+bow+"-"+new Date().toISOString().slice(0,10)+".json");toast("Dataset adjudicado exportado · "+formatBytes(result.bytes)+".");};
  temporalButton.onclick=()=>{
    const results=temporalChecks.filter(item=>item.status==="ready");
    const payload={format:"arqueria-vision-temporal-window-export",formatVersion:1,schemaVersion:1,exportedAt:new Date().toISOString(),partition:splitSelect.value,splitUnit:"athlete",bow,viewSelection:viewSelect.value,windowing:{windowSize:32,stride:16,policy:"complete-windows-only",tailPolicy:"discard-remainder",ordering:"original-frame-order"},labelSemantics:"Only human-authored phaseIntervals create frame labels; phaseReview and estimated phases are not temporal labels.",groups:results.map(item=>({sequenceId:item.sequence.id,athleteId:item.sequence.athleteId,athleteIdentityGroupId:athletes.find(a=>a.id===item.sequence.athleteId)?.athleteIdentityGroupId||null,bow:item.sequence.bow,cameraView:item.sequence.cameraView,sessionId:item.sequence.sessionId,eventGroupId:item.sequence.eventGroupId||null,captureStartedAt:item.sequence.captureStartedAt||null,captureEndedAt:item.sequence.captureEndedAt||null,windows:item.windows,discardedRemainder:item.discardedRemainder,preprocessingQuality:assessNormalizedSequence(item.sequence,normalizePoseSequence(item.sequence,{minVisibility:0.45})),annotationConsistency:assessPhaseAnnotationConsistency(item.sequence),primaryAnnotation:{annotatorId:item.sequence.phaseIntervals?.annotatorId||null,protocolVersion:item.sequence.phaseIntervals?.protocolVersion||null,updatedAt:item.sequence.phaseIntervals?.updatedAt||null},secondAnnotation:item.sequence.phaseAnnotations?.second||null,annotatorAgreement:comparePhaseAnnotations(item.sequence.phaseIntervals?.phases||{},item.sequence.phaseAnnotations?.second?.phases||{},(item.sequence.frames||[]).length)})),annotationReview:{candidate:annotationChecks.filter(x=>x.report.status==="candidate").length,review:annotationReview.length,blocked:annotationBlocked.length},manifest:summarizeTemporalWindows(temporalChecks),exclusions:["original videos","hand landmarks","arrow scores","heuristic estimated phases"],limitations:["No interpolation, padding, resampling or reordering.","Windows never cross sequence, athlete, modality or perspective.","Labels outside manual inclusive intervals are null and masked false.","Screening thresholds and annotations require expert review; this export is not proof of model readiness."]};
    const result=downloadJsonFile(payload,"arqueria-temporal-windows-"+splitSelect.value+"-"+bow+"-"+viewSelect.value+"-"+new Date().toISOString().slice(0,10)+".json");toast("Ventanas temporales exportadas · "+formatBytes(result.bytes)+".");
   };
   button.onclick=()=>{
   const groups=new Map();
   annotated.forEach(seq=>{
    const athlete=members.find(a=>a.id===seq.athleteId);if(!athlete)return;
    const view=seq.cameraView||"unknown";
    if(!groups.has(athlete.id))groups.set(athlete.id,{id:athlete.id,name:athlete.name,bow:athlete.bow,athleteIdentityGroupId:athlete.athleteIdentityGroupId||null,views:{}});
    const athleteGroup=groups.get(athlete.id);
    if(!athleteGroup.views[view])athleteGroup.views[view]={cameraView:view,sequences:[]};
    const intervals=seq.phaseIntervals?.phases||{};
    const validIntervals=Object.fromEntries(Object.entries(intervals).filter(([phase,x])=>Number.isInteger(x?.frameStart)&&Number.isInteger(x?.frameEnd)&&x.frameStart>=0&&x.frameEnd>=x.frameStart&&x.frameEnd<(seq.frames||[]).length));
    const frames=(seq.frames||[]).map((frame,index)=>({
     frameIndex:index,
     timestampMs:Number.isFinite(frame.timestampMs)?frame.timestampMs:null,
     videoTimeMs:Number.isFinite(frame.videoTimeMs)?frame.videoTimeMs:null,
     landmarks:frame.landmarks||null,
     hands:frame.hands||null,
     metrics:frame.metrics||null,
     estimatedPhase:frame.phase?{...frame.phase,source:"experimental-heuristic-not-ground-truth"}:null
    }));
    athleteGroup.views[view].sequences.push({
     id:seq.id,sessionId:seq.sessionId||null,eventGroupId:seq.eventGroupId||null,shotId:seq.shotId||null,shotLinkMethod:seq.shotLinkMethod||null,shotLinkedAt:seq.shotLinkedAt||null,capturedAt:seq.capturedAt||null,captureStartedAt:seq.captureStartedAt||null,captureEndedAt:seq.captureEndedAt||null,
     model:seq.model||null,modelVersion:seq.modelVersion||null,handModel:seq.handModel||null,
     sampleCount:frames.length,captureQuality:seq.captureQuality||null,captureProtocol:seq.captureProtocol||null,
     captureSetup:seq.captureSetup||null,
     preprocessing:normalizePoseSequence(seq,{minVisibility:0.45}),
     preprocessingQuality:assessNormalizedSequence(seq,normalizePoseSequence(seq,{minVisibility:0.45})),
     annotations:{scope:"human-authored",phaseReview:seq.phaseReview||null,phaseIntervals:validIntervals},
     frames
    });
   });
   const payload={
    format:"arqueria-vision-structured-training-export",formatVersion:1,schemaVersion:1,
    exportedAt:new Date().toISOString(),partition:splitSelect.value,splitUnit:"athlete",
    bow,viewSelection:viewSelect.value,grouping:["athleteId","bow","cameraView"],
    annotationScope:"human-authored-sequence-review-and-frame-intervals",
    phaseSemantics:{phaseReview:"human qualitative review; not frame-level ground truth",phaseIntervals:"human-authored inclusive frame intervals",estimatedPhase:"experimental algorithm output; not ground truth"},
    exclusions:["original videos","arrow scores","arrow score as a technical label"],
    data:{athletes:[...groups.values()]},
    manifest:{athleteCount:groups.size,sequenceCount:[...groups.values()].reduce((n,a)=>n+Object.values(a.views).reduce((m,v)=>m+v.sequences.length,0),0),
     frameCount:[...groups.values()].reduce((n,a)=>n+Object.values(a.views).reduce((m,v)=>m+v.sequences.reduce((k,s)=>k+s.frames.length,0),0),0),
     perspectives:[...new Set(annotated.map(s=>s.cameraView||"unknown"))],
     preprocessingQuality:{candidate:qualityChecks.filter(x=>x.report.status==="candidate").length,review:qualityReview.length,blocked:qualityBlocked.length},
     countsByAthlete:[...groups.values()].map(a=>({athleteId:a.id,views:Object.fromEntries(Object.entries(a.views).map(([v,g])=>[v,{sequences:g.sequences.length,frames:g.sequences.reduce((n,s)=>n+s.frames.length,0),annotatedSequences:g.sequences.filter(s=>Object.keys(s.annotations.phaseIntervals).length||s.annotations.phaseReview).length}]))}))
    }
   };
   const result=downloadJsonFile(payload,"arqueria-training-"+splitSelect.value+"-"+bow+"-"+viewSelect.value+"-"+new Date().toISOString().slice(0,10)+".json");
   status.dataset.exportResult="success";toast("Paquete estructurado exportado · "+formatBytes(result.bytes)+".");
  };
 };
 splitSelect.addEventListener("change",build);viewSelect.addEventListener("change",build);build();
}

function downloadJsonFile(payload,filename){
 const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json;charset=utf-8"});
 const url=URL.createObjectURL(blob),link=document.createElement("a");
 link.href=url;link.download=filename;link.style.display="none";
 document.body.append(link);link.click();link.remove();
 window.setTimeout(()=>URL.revokeObjectURL(url),1500);
 return {bytes:blob.size,filename};
}
function formatBytes(bytes){if(!Number.isFinite(bytes)||bytes<0)return "No disponible";if(bytes<1024)return bytes+" B";const units=["KB","MB","GB","TB"];let value=bytes/1024,index=0;while(value>=1024&&index<units.length-1){value/=1024;index++;}return value.toFixed(value>=100?0:1)+" "+units[index];}
async function renderStorageManagement(){
 const root=$("#storage-management-content");if(!root||!selectedAthlete)return;root.replaceChildren();
 const [sequences,videos,shots]=await Promise.all([db.byIndex("poseSequences","athleteId",selectedAthlete.id),db.byIndex("sequenceVideos","athleteId",selectedAthlete.id),db.byIndex("shots","athleteId",selectedAthlete.id)]);
 const relevant=sequences.filter(s=>s.bow===selectedAthlete.bow),videoById=new Map(videos.map(v=>[v.sequenceId,v]));
 const totalBytes=videos.reduce((sum,v)=>sum+(Number(v.blob?.size)||0),0),noVideo=relevant.filter(s=>!videoById.has(s.id));
 const summary=document.createElement("div");summary.className="storage-summary";
 [["Videos guardados",String(videos.length)],["Espacio ocupado por videos",formatBytes(totalBytes)],["Secuencias sin video",String(noVideo.length)]].forEach(([label,value])=>{const card=document.createElement("div");card.className="storage-stat";const small=document.createElement("span");small.textContent=label;const strong=document.createElement("strong");strong.textContent=value;card.append(small,strong);summary.append(card);});root.append(summary);
 const estimateNote=document.createElement("p");estimateNote.className="muted";
 if(navigator.storage?.estimate){try{const estimate=await navigator.storage.estimate();if(Number.isFinite(estimate.usage)&&Number.isFinite(estimate.quota))estimateNote.textContent="Almacenamiento estimado del sitio: "+formatBytes(estimate.usage)+" usados de "+formatBytes(estimate.quota)+" · "+formatBytes(Math.max(0,estimate.quota-estimate.usage))+" disponibles (origen completo, no solo esta aplicación).";else estimateNote.textContent="El navegador no informó una estimación completa del almacenamiento.";}catch{estimateNote.textContent="No fue posible consultar la estimación de almacenamiento del navegador.";}}else estimateNote.textContent="Este navegador no ofrece navigator.storage.estimate().";root.append(estimateNote);
 const warning=document.createElement("p");warning.className="muted";warning.textContent="El tamaño suma Blob.size de los videos de este arquero y modalidad. No incluye landmarks, índices de IndexedDB ni otros datos del sitio.";root.append(warning);
 const list=document.createElement("div");list.className="storage-sequence-list";
 relevant.sort((a,b)=>new Date(b.capturedAt)-new Date(a.capturedAt)).forEach(seq=>{const record=videoById.get(seq.id),item=document.createElement("article");item.className="storage-sequence";const info=document.createElement("div");info.className="storage-sequence-info";const title=document.createElement("strong");title.textContent=dateLabel(seq.capturedAt)+" · "+(CAMERA_VIEWS[seq.cameraView]?.label||seq.cameraView||"Vista desconocida");const detail=document.createElement("small");const linkedShot=shots.find(shot=>shot.id===seq.shotId);detail.textContent=(seq.sampleCount||seq.frames?.length||0)+" frames · "+(record?.blob?formatBytes(record.blob.size):"Sin video")+" · "+(linkedShot?"Flecha "+(linkedShot.score===0?"M":linkedShot.score)+" ("+linkedShot.id+")":"Sin flecha vinculada");info.append(title,detail);const linkEditor=document.createElement("div");linkEditor.className="sequence-shot-link-editor";const shotSelect=document.createElement("select");shotSelect.setAttribute("aria-label","Flecha asociada a la secuencia "+seq.id);shotSelect.add(new Option("Sin vincular",""));shots.filter(shot=>shot.sessionId===seq.sessionId).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).forEach((shot,index)=>shotSelect.add(new Option("Flecha "+(index+1)+" · "+(shot.score===0?"M":shot.score)+" · "+dateLabel(shot.createdAt),shot.id)));shotSelect.value=seq.shotId||"";const linkButton=document.createElement("button");linkButton.type="button";linkButton.className="button button-quiet";linkButton.textContent="Guardar vínculo";linkButton.addEventListener("click",async()=>{linkButton.disabled=true;try{const latest=await db.get("poseSequences",seq.id),shotId=shotSelect.value||null;if(shotId){const shot=await db.get("shots",shotId);if(!shot||shot.athleteId!==latest.athleteId||shot.sessionId!==latest.sessionId){toast("Vínculo rechazado: la flecha debe pertenecer al mismo arquero y sesión.");linkButton.disabled=false;return;}}const linkedAt=new Date().toISOString();await db.put("poseSequences",{...latest,shotId,shotLinkMethod:shotId?"manual":null,shotLinkedAt:shotId?linkedAt:null});toast(shotId?"Vínculo manual guardado.":"Vínculo de flecha eliminado.");await renderStorageManagement();await renderTechnicalComparison();}catch(error){toast("No se pudo actualizar el vínculo: "+error.message);linkButton.disabled=false;}});linkEditor.append(shotSelect,linkButton);item.append(info,linkEditor);const quality=seq.source==="imported-video"?analyzeSequenceQuality(seq):null;const discardExtracted=quality?.status==="insufficient";const button=document.createElement("button");button.type="button";button.className="button button-quiet storage-delete-button";button.textContent=record?(discardExtracted?"Eliminar video y datos insuficientes":"Eliminar video"):"Sin video";button.disabled=!record;button.addEventListener("click",async()=>{if(!record)return;const message=discardExtracted?"La secuencia importada tiene calidad insuficiente para considerarse muestra ( "+quality.frameCount+" frames, visibilidad media "+Math.round(quality.mean*100)+"%, cobertura suficiente en "+Math.round(quality.goodRatio*100)+"% de frames ). Se eliminarán el video original y todos los datos biomecánicos extraídos de esta secuencia. Esta acción no elimina las flechas ni otras secuencias. ¿Continuar?":"Se eliminará únicamente el video original. Los datos biomecánicos extraídos, etiquetas y mediciones se conservarán porque la secuencia no está clasificada como insuficiente. ¿Continuar?";if(!window.confirm(message))return;button.disabled=true;try{await db.delete("sequenceVideos",seq.id);if(discardExtracted)await db.delete("poseSequences",seq.id);toast(discardExtracted?"Video y datos extraídos insuficientes eliminados.":"Video eliminado; datos biomecánicos conservados.");await renderStorageManagement();await renderTechnicalComparison();await renderSequenceQuality();}catch(error){button.disabled=false;toast("No se pudo completar la eliminación: "+error.message);}});item.append(button);list.append(item);});
 if(!relevant.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="Este perfil aún no tiene secuencias técnicas.";list.append(empty);}root.append(list);
}

function analyzeSequenceQuality(sequence){
 const frames=Array.isArray(sequence.frames)?sequence.frames:[];
 const groups={eyes:[2,5],shoulders:[11,12],elbows:[13,14],wrists:[15,16],hips:[23,24]};
 const totals={},visibleTotals={};let goodFrames=0,missingFrames=0,edgeFrames=0,handFrames=0,handConf=[],gaps=[];
 const coverage=[],isVisible=p=>!!p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.visibility??0)>=.6;
 frames.forEach((frame,index)=>{const pts=frame.landmarks||[];let total=0,visible=0;
  Object.entries(groups).forEach(([name,ids])=>{totals[name]=(totals[name]||0)+ids.length;const n=ids.filter(id=>isVisible(pts[id])).length;visibleTotals[name]=(visibleTotals[name]||0)+n;total+=ids.length;visible+=n;});
  const ratio=total?visible/total:0;coverage.push(ratio);if(ratio>=.8)goodFrames++;if(!visible)missingFrames++;
  if(CAPTURE_LANDMARK_IDS.some(id=>{const p=pts[id];return isVisible(p)&&(p.x<.025||p.x>.975||p.y<.025||p.y>.975);}))edgeFrames++;
  if(Array.isArray(frame.hands)&&frame.hands.length){handFrames++;frame.hands.forEach(hand=>{const c=Number(hand.confidence);if(Number.isFinite(c))handConf.push(c);});}
  if(index){const dt=Number(frame.timestampMs)-Number(frames[index-1].timestampMs);if(Number.isFinite(dt)&&dt>250)gaps.push(Math.round(dt));}
 });
 const mean=coverage.length?coverage.reduce((x,y)=>x+y,0)/coverage.length:0,goodRatio=frames.length?goodFrames/frames.length:0,gapRatio=frames.length>1?gaps.length/(frames.length-1):0;
 let status="insufficient",label="Insuficiente";if(frames.length>=20&&mean>=.8&&goodRatio>=.8&&gapRatio<=.1){status="candidate";label="Candidata para revisión";}else if(frames.length>=10&&mean>=.6&&goodRatio>=.5){status="review";label="Revisar antes de usar";}
 const regions=Object.fromEntries(Object.keys(groups).map(k=>[k,totals[k]?visibleTotals[k]/totals[k]:0]));
 return {status,label,frameCount:frames.length,mean,goodRatio,missingFrames,edgeFrames,gapCount:gaps.length,handRatio:frames.length?handFrames/frames.length:0,handConfidence:handConf.length?handConf.reduce((x,y)=>x+y,0)/handConf.length:null,regions,limitations:"Indicadores de visibilidad y continuidad de detección; no miden precisión anatómica, estabilidad biomecánica, calibración ni calidad técnica. No constituyen autorización automática para entrenar un modelo."};
}
async function renderSequenceQuality(){
 const root=$("#sequence-quality-content");if(!root||!selectedAthlete)return;
 const seqs=(await db.byIndex("poseSequences","athleteId",selectedAthlete.id)).filter(s=>s.bow===selectedAthlete.bow).sort((x,y)=>new Date(y.capturedAt)-new Date(x.capturedAt));root.replaceChildren();
 if(!seqs.length){const p=document.createElement("p");p.className="muted";p.textContent="Este arquero aún no tiene secuencias para evaluar.";root.append(p);return;}
 const select=document.createElement("select");select.setAttribute("aria-label","Seleccionar secuencia para informe de calidad");seqs.forEach((s,i)=>select.add(new Option((i+1)+". "+dateLabel(s.capturedAt)+" · "+(CAMERA_VIEWS[s.cameraView]?.label||s.cameraView||"Vista desconocida"),s.id)));
 const report=document.createElement("div");report.className="sequence-quality-report";root.append(select,report);
 const render=()=>{const s=seqs.find(x=>x.id===select.value);if(!s)return;const q=analyzeSequenceQuality(s);report.replaceChildren();
  const badge=document.createElement("p");badge.className="quality-status "+q.status;badge.textContent=q.label;report.append(badge);
  const grid=document.createElement("div");grid.className="quality-metrics-grid";
  [["Frames",q.frameCount],["Visibilidad corporal media",Math.round(q.mean*100)+"%"],["Frames con ≥80% de cobertura",Math.round(q.goodRatio*100)+"%"],["Frames sin puntos corporales",q.missingFrames],["Frames con puntos cerca del borde",q.edgeFrames],["Saltos temporales >250 ms",q.gapCount],["Frames con manos detectadas",Math.round(q.handRatio*100)+"%"],["Confianza media de manos",q.handConfidence===null?"No disponible":Math.round(q.handConfidence*100)+"%"]].forEach(([name,value])=>{const card=document.createElement("div");card.className="quality-metric";const label=document.createElement("span");label.textContent=name;const val=document.createElement("strong");val.textContent=value;card.append(label,val);grid.append(card);});report.append(grid);
  const anatomy=document.createElement("div");anatomy.className="quality-anatomy";const heading=document.createElement("strong");heading.textContent="Cobertura por región corporal";anatomy.append(heading);
  const names={eyes:"Ojos",shoulders:"Hombros",elbows:"Codos",wrists:"Muñecas",hips:"Caderas"};
  Object.entries(q.regions).forEach(([key,value])=>{const row=document.createElement("div");row.className="quality-region";const label=document.createElement("span");label.textContent=names[key];const track=document.createElement("div");track.className="quality-track";const fill=document.createElement("span");fill.style.width=Math.round(value*100)+"%";track.append(fill);const pct=document.createElement("strong");pct.textContent=Math.round(value*100)+"%";row.append(label,track,pct);anatomy.append(row);});report.append(anatomy);
  const note=document.createElement("p");note.className="muted";note.textContent=q.status==="candidate"?"Los indicadores cumplen umbrales preliminares. Revisa manualmente perspectiva, frames y etiquetas; no es ground truth ni aprobación automática.":q.status==="review"?"Hay datos parciales; revisa manualmente frames, perspectiva, etiquetas y video antes de usar la muestra.":"La muestra tiene pocos frames o cobertura corporal insuficiente.";report.append(note);
  const limits=document.createElement("p");limits.className="muted";limits.textContent=q.limitations;report.append(limits);
 };
 select.addEventListener("change",render);select.value=seqs[0].id;render();
}

async function attachVideoFingerprintMetadata(sequences){
 const videos=await db.getAll("sequenceVideos");
 const bySequence=new Map(videos.map(video=>[video.sequenceId,video]));
 return (sequences||[]).map(sequence=>{
  const video=bySequence.get(sequence.id);
  return video?{...sequence,videoPresent:true,videoSha256:sequence.videoSha256||video.videoSha256||null}:sequence;
 });
}
function validateDataset(sequences,athletes,bow,partition,allSequences=sequences,allSessions=[],allShots=[],allVideos=[]){
 const issues=[],warnings=[],ids=new Set(),views=new Set(),videoBySequence=new Map((allVideos||[]).map(video=>[video.sequenceId,video])),stats={total:sequences.length,reviewed:0,temporal:0,frames:0,annotatedFrames:0,videoSyncChecked:0,videoSyncClear:0,videoSyncReview:0,videoSyncBlocked:0};
 const splitIsolation=validateAthleteSplitIsolation(sequences,athletes,partition,bow);
 const linkIntegrity=validateSequenceLinkIntegrity(allSequences,allSessions,allShots,athletes);
 const captureTimeBounds=validateCaptureTimeBounds(allSequences);
 const videoIntegrity=validateSequenceVideoIntegrity(allSequences,allVideos,athletes);
 issues.push(...linkIntegrity.issues,...captureTimeBounds.issues,...videoIntegrity.issues);
 warnings.push(...linkIntegrity.warnings,...captureTimeBounds.warnings,...videoIntegrity.warnings);
 issues.push(...splitIsolation.issues);
 warnings.push(...splitIsolation.warnings);
 const athleteIds=new Set();
 sequences.forEach(seq=>{
  if(ids.has(seq.id))issues.push("ID de secuencia duplicado: "+seq.id);ids.add(seq.id);athleteIds.add(seq.athleteId);
  if(seq.bow!==bow)issues.push("Modalidad inesperada en secuencia "+seq.id+".");
  if(seq.cameraView)views.add(seq.cameraView);else warnings.push("Secuencia sin perspectiva registrada: "+seq.id+".");
  const frames=Array.isArray(seq.frames)?seq.frames:[];stats.frames+=frames.length;
  const videoRecord=videoBySequence.get(seq.id);
  const syncReport=assessVideoPoseSynchronization(seq,videoRecord);
  if(syncReport.status!=="not-applicable"){
   stats.videoSyncChecked++;
   if(syncReport.status==="clear")stats.videoSyncClear++;
   else if(syncReport.status==="review")stats.videoSyncReview++;
   else stats.videoSyncBlocked++;
   syncReport.issues.forEach(issue=>issues.push("Sincronización video/landmarks ("+seq.id+"): "+issue+"."));
   syncReport.warnings.forEach(warning=>warnings.push("Sincronización video/landmarks ("+seq.id+"): "+warning+"."));
  }
  const review=seq.phaseReview?.phases||{};if(Object.values(review).some(p=>["correcto","revisar","no-evaluable"].includes(p?.status)))stats.reviewed++;
  const intervals=seq.phaseIntervals?.phases||{};if(Object.keys(intervals).length)stats.temporal++;
  Object.entries(intervals).forEach(([phase,item])=>{
   const start=item?.frameStart,end=item?.frameEnd;
   if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>=frames.length)issues.push("Intervalo temporal inválido ("+phase+") en secuencia "+seq.id+".");
   if(Number.isFinite(item?.timestampStartMs)&&Number.isFinite(item?.timestampEndMs)&&item.timestampEndMs<item.timestampStartMs)issues.push("Tiempos invertidos en intervalo "+phase+" de "+seq.id+".");
  });
  stats.annotatedFrames+=Object.values(intervals).reduce((sum,item)=>sum+(Number.isInteger(item?.frameStart)&&Number.isInteger(item?.frameEnd)&&item.frameEnd>=item.frameStart?item.frameEnd-item.frameStart+1:0),0);
  if(!frames.length)issues.push("Secuencia sin frames: "+seq.id+".");
  if(frames.length<10)warnings.push("Secuencia corta (<10 frames): "+seq.id+".");
  const q=analyzeSequenceQuality(seq);if(q.status==="insufficient")warnings.push("Seguimiento insuficiente según indicadores v24: "+seq.id+".");
  if(!seq.captureProtocol)warnings.push("Sin protocolo de captura registrado: "+seq.id+".");
  if(!seq.phaseReview?.phases&&!Object.keys(intervals).length)warnings.push("Sin etiquetas humanas de fase: "+seq.id+".");
  const timestamps=frames.map(f=>f.timestampMs).filter(Number.isFinite);
  for(let i=1;i<timestamps.length;i++)if(timestamps[i]<timestamps[i-1]){issues.push("Timestamps no monotónicos en secuencia "+seq.id+".");break;}
  if(timestamps.length&&timestamps.length!==frames.length)warnings.push("Frames con timestamp ausente/no numérico: "+seq.id+".");
 });
 if(views.size>1)warnings.push("El conjunto contiene varias perspectivas ("+[...views].join(", ")+"). Entrénalas como dominios separados o verifica que el diseño del modelo las admita.");
 if(athleteIds.size<2)warnings.push("Menos de dos arqueros en el conjunto; no permite evaluar generalización entre deportistas.");
 if(!stats.reviewed&&!stats.temporal)warnings.push("No hay secuencias con etiquetas humanas; el conjunto no tiene anotaciones de fase utilizables.");
 const status=issues.length?"blocked":warnings.length?"review":"clear";
 return {status,issues,warnings,stats,athleteCount:athleteIds.size,viewCount:views.size,splitIsolation,linkIntegrity,captureTimeBounds,videoIntegrity};
}
async function renderDatasetValidator(){
 const root=$("#dataset-validator-content");if(!root||!selectedAthlete)return;
 const [athletes,storedSequences,allSessions,allShots,allVideos]=await Promise.all([db.getAll("athletes"),db.getAll("poseSequences"),db.getAll("sessions"),db.getAll("shots"),db.getAll("sequenceVideos")]);
 const allSequences=await attachVideoFingerprintMetadata(storedSequences);
 const split=selectedAthlete.datasetSplit,bow=selectedAthlete.bow;
 const members=athletes.filter(a=>a.bow===bow&&a.datasetSplit===split);
 const sequences=allSequences.filter(s=>members.some(a=>a.id===s.athleteId)&&s.bow===bow);
 root.replaceChildren();
 const select=document.createElement("select");select.setAttribute("aria-label","Partición que se va a validar");
 [["train","Entrenamiento"],["validation","Validación"],["test","Prueba"]].forEach(([v,l])=>select.add(new Option(l,v)));
 select.value=["train","validation","test"].includes(split)?split:"train";
 const report=document.createElement("div");report.className="dataset-validation-report";root.append(select,report);
 const render=()=>{
  const group=athletes.filter(a=>a.bow===bow&&a.datasetSplit===select.value);
  const ids=new Set(group.map(a=>a.id));
  const rows=allSequences.filter(s=>ids.has(s.athleteId)&&s.bow===bow);
  const result=validateDataset(rows,athletes,bow,select.value,allSequences,allSessions,allShots,allVideos);report.replaceChildren();
  const badge=document.createElement("p");badge.className="quality-status "+(result.status==="blocked"?"insufficient":result.status==="review"?"review":"candidate");badge.textContent=result.status==="blocked"?"Bloqueado por inconsistencias":result.status==="review"?"Requiere revisión":"Sin alertas detectadas";report.append(badge);
  const summary=document.createElement("div");summary.className="quality-metrics-grid";
  [["Arqueros",result.athleteCount],["Secuencias",result.stats.total],["Frames",result.stats.frames],["Secuencias revisadas",result.stats.reviewed],["Con intervalos temporales",result.stats.temporal],["Frames anotados (suma inclusiva)",result.stats.annotatedFrames],["Videos evaluados",result.stats.videoSyncChecked],["Video/landmarks sincronizados",result.stats.videoSyncClear],["Sincronización para revisión",result.stats.videoSyncReview],["Sincronización bloqueada",result.stats.videoSyncBlocked],["Perspectivas",result.viewCount]].forEach(([name,value])=>{const card=document.createElement("div");card.className="quality-metric";const label=document.createElement("span");label.textContent=name;const val=document.createElement("strong");val.textContent=value;card.append(label,val);summary.append(card);});report.append(summary);
  const addList=(title,items)=>{const section=document.createElement("section");section.className="dataset-validation-list";const h=document.createElement("strong");h.textContent=title+" ("+items.length+")";section.append(h);if(!items.length){const p=document.createElement("p");p.className="muted";p.textContent="Ninguna.";section.append(p);}else{const ul=document.createElement("ul");items.forEach(item=>{const li=document.createElement("li");li.textContent=item;ul.append(li);});section.append(ul);}report.append(section);};
  addList("Errores que bloquean la exportación conceptual",result.issues);addList("Advertencias para revisión",result.warnings);
  const note=document.createElement("p");note.className="muted";note.textContent="Este validador realiza controles estructurales y de consistencia. No valida la corrección biomecánica, la calidad visual real, la exactitud de las etiquetas ni la suficiencia estadística. “Sin alertas” no equivale a dataset científicamente validado.";report.append(note);
 };
 select.addEventListener("change",render);render();
}
async function renderAthleteData() {
  if (!selectedAthlete) return;
  const [sessions, shots] = await Promise.all([
    db.byIndex("sessions", "athleteId", selectedAthlete.id),
    db.byIndex("shots", "athleteId", selectedAthlete.id)
  ]);
  const total = shots.reduce((sum, shot) => sum + shot.score, 0);
  const renderSafely=async(selector,label,render)=>{
    try{await render();}
    catch(error){
      console.error("No se pudo cargar "+label,error);
      const root=$(selector);
      if(root){const note=document.createElement("p");note.className="muted";note.setAttribute("role","status");note.textContent="No se pudo cargar "+label+": "+(error?.message||"error inesperado")+". Los demás módulos permanecen disponibles.";root.append(note);}
    }
  };
  await renderSafely("#technical-comparison","la comparación técnica",renderTechnicalComparison);
  await renderSafely("#section-analysis","el análisis por sección",renderSectionAnalysis);
  await renderSafely("#athlete-baseline","la línea base biomecánica",renderAthleteBaseline);
  await renderSafely("#longitudinal-trend","el seguimiento longitudinal",renderLongitudinalTrend);
  await renderSafely("#coach-note-history","la bitácora del entrenador",renderCoachNotes);
  await renderSafely("#phase-review","la revisión técnica por fases",renderPhaseReview);
  await renderSafely("#equipment-annotation-list","las anotaciones de componentes del arco",renderEquipmentAnnotations);
  await renderSafely("#dataset-curation-content","la curación del dataset",renderDatasetCuration);
  await renderSafely("#dataset-validator-content","el validador del dataset",renderDatasetValidator);
  await renderSafely("#sequence-quality-content","el control de calidad de secuencias",renderSequenceQuality);
  await renderSafely("#storage-management-content","la administración de videos",renderStorageManagement);
  $("#stat-sessions").textContent = sessions.length;
  $("#stat-shots").textContent = shots.length;
  $("#stat-average").textContent = shots.length ? (total / shots.length).toFixed(2) : "—";
  const history = $("#shot-history");
  if (!shots.length) {
    history.innerHTML = '<p class="muted">Aún no hay disparos registrados para este arquero.</p>';
    return;
  }
  history.replaceChildren();
  shots.sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0,12).forEach((shot) => {
    const item = document.createElement("div");
    item.className = "history-item";
    const details = document.createElement("small");
    details.textContent = dateLabel(shot.createdAt);
    const score = document.createElement("span");
    score.className = "score";
    score.textContent = shot.score === 0 ? "M" : String(shot.score);
    item.append(details, score);
    history.append(item);
  });
}

$("#athlete-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = $("#athlete-name").value.trim();
  const bow = $("#athlete-bow").value;
  if (!name) return;
  const athlete = { id: uuid(), name, bow, createdAt: new Date().toISOString(), schemaVersion: 1 };
  try {
    await db.put("athletes", athlete);
    $("#athlete-name").value = "";
    await renderAthletes();
    await selectAthlete(athlete);
    toast("Perfil creado correctamente");
  } catch (error) { toast(error.message); }
});

$("#close-workspace").addEventListener("click", async () => {
  await shutdownCamera(true);
  selectedAthlete = null;
  activeSession = null;
  $("#workspace").classList.add("hidden");
});

$("#start-session").addEventListener("click", async () => {
  if (!selectedAthlete) return;
  const session = {
    id: uuid(), athleteId: selectedAthlete.id, bow: selectedAthlete.bow,
    startedAt: new Date().toISOString(), endedAt: null, status: "active", eventGroupId: $("#session-event-group")?.value.trim() || null, schemaVersion: 1
  };
  try {
    await db.put("sessions", session);
    activeSession = session;
    $("#session-status").textContent = "Sesión iniciada: " + dateLabel(session.startedAt);
    $("#start-session").classList.add("hidden");
    $("#shot-form").classList.remove("hidden");
    $("#finish-session").classList.remove("hidden");
    $("#shot-score").focus();
    await renderAthleteData();
    await refreshSequenceShotOptions();
    toast("Sesión iniciada");
  } catch (error) { toast(error.message); }
});

$("#shot-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedAthlete || !activeSession) return;
  const raw = $("#shot-score").value;
  if (raw === "") return;
  const score = Number(raw);
  const shot = {
    id: uuid(), athleteId: selectedAthlete.id, sessionId: activeSession.id,
    bow: selectedAthlete.bow, score, createdAt: new Date().toISOString(),
    scoreSource: "manual", schemaVersion: 1
  };
  try {
    await db.put("shots", shot);
    $("#shot-score").value = "";
    await renderAthleteData();
    await refreshSequenceShotOptions();
    toast("Flecha guardada");
  } catch (error) { toast(error.message); }
});


function beginVideoRecording(stream){
 videoRecorder=null;videoChunks=[];videoRecordingStartPerf=null;
 if(typeof MediaRecorder==="undefined"){toast("Este navegador no permite grabar video. Se guardarán únicamente los landmarks.");return false;}
 const candidates=["video/mp4;codecs=avc1.42E01E","video/mp4","video/webm;codecs=vp9","video/webm;codecs=vp8","video/webm"];
 const mimeType=candidates.find(type=>typeof MediaRecorder.isTypeSupported==="function"&&MediaRecorder.isTypeSupported(type))||"";
 try{videoRecorder=new MediaRecorder(stream,{...(mimeType?{mimeType}:{}),videoBitsPerSecond:2500000});videoRecordingStartPerf=performance.now();videoRecorder.ondataavailable=e=>{if(e.data?.size)videoChunks.push(e.data);};videoRecorder.onerror=()=>{videoChunks=[];toast("El navegador reportó un error de grabación de video.");};videoRecorder.start(250);return true;}
 catch(error){videoRecorder=null;videoChunks=[];videoRecordingStartPerf=null;toast("No se pudo grabar video en este navegador; se conservarán los landmarks.");return false;}
}
function finishVideoRecording(){
 const recorder=videoRecorder;if(!recorder)return Promise.resolve(null);
 return new Promise(resolve=>{const done=()=>{const blob=videoChunks.length?new Blob(videoChunks,{type:recorder.mimeType||videoChunks[0]?.type||"video/webm"}):null;const result=blob?.size?{blob,mimeType:blob.type,size:blob.size,durationMs:Math.max(0,performance.now()-videoRecordingStartPerf)}:null;videoRecorder=null;videoChunks=[];videoRecordingStartPerf=null;resolve(result);};recorder.addEventListener("stop",done,{once:true});try{if(recorder.state!=="inactive")recorder.stop();else done();}catch{done();}});
}
async function startCameraCapture(facingMode=selectedCameraFacingMode()){
 if(!selectedAthlete||!activeSession)throw new Error("Inicia una sesión antes de activar la cámara.");
 if(cameraCoach)return;
 $("#camera-start").disabled=true;
 activeCameraView=selectedCameraView();$("#camera-facing").value=facingMode;
 $("#camera-view").disabled=true;$("#camera-facing").disabled=true;
 try{
  cameraCoach=new CameraPoseCoach({
   view:activeCameraView,facingMode,bowSide:selectedAthlete.handRoleCalibration?.Left==="bow"?"left":selectedAthlete.handRoleCalibration?.Right==="bow"?"right":null,video:$("#camera-video"),canvas:$("#pose-canvas"),
   onStatus:message=>{$("#camera-status").textContent=message;},
   onFrame:frame=>{
    if(videoRecordingStartPerf!==null)frame.videoTimeMs=Math.max(0,frame.timestampMs-videoRecordingStartPerf);
    recentHeadFrames.push(frame);if(recentHeadFrames.length>30)recentHeadFrames.shift();
    const baseline=currentHeadBaseline();if(baseline){frame.headBaselineReference=baseline;frame.headBaselineComparison=compareHeadToNeutral(frame,baseline);}
    renderHeadNeutralFeedback(frame.headBaselineComparison);const calibrate=$("#set-head-neutral-baseline");
    if(calibrate)calibrate.disabled=recentHeadFrames.length<15||!!cameraCoach?.recording;
    $("#camera-placeholder").classList.add("hidden");renderLiveMetrics(frame.metrics,frame.hands);updateCaptureReadiness(frame);
    const p=frame.phase;$("#live-phase").textContent=p?"Fase estimada: "+p.phase.replaceAll("_"," ")+" · confianza "+Math.round(p.confidence*100)+"% — "+p.reason:"Fase no disponible";
   }
  });
  cameraCoach.setHeadBaseline(currentHeadBaseline());await cameraCoach.start();
  $("#camera-stage").dataset.facingMode=facingMode;
  $("#camera-start").classList.add("hidden");$("#camera-start").disabled=false;
  $("#record-pose").classList.remove("hidden");$("#camera-stop").classList.remove("hidden");$("#camera-switch").classList.remove("hidden");
  return cameraCoach.captureInfo;
 }catch(error){
  if(cameraCoach){await cameraCoach.dispose();cameraCoach=null;}
  activeCameraView=null;$("#camera-view").disabled=false;$("#camera-facing").disabled=false;$("#camera-stage").dataset.facingMode="";
  $("#camera-start").disabled=false;throw error;
 }
}
$("#camera-start").addEventListener("click",async()=>{try{await startCameraCapture();}catch(error){$("#camera-status").textContent=error.message;toast("No se pudo iniciar la cámara");}});
function checkedCaptureItems(){return Object.fromEntries(CAPTURE_CHECKS.map(key=>[key,!!document.querySelector('.capture-check[data-check="'+key+'"]')?.checked]));}
function updateCaptureManualStatus(){const checks=checkedCaptureItems(),count=Object.values(checks).filter(Boolean).length;$("#capture-protocol-manual").textContent=count+" de "+CAPTURE_CHECKS.length+" condiciones confirmadas.";return Object.values(checks).every(Boolean);}
function updateCaptureReadiness(frame){const points=frame?.landmarks||[];const visible=CAPTURE_LANDMARK_IDS.filter(id=>{const p=points[id];return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.visibility??0)>=.6;});const complete=visible.length===CAPTURE_LANDMARK_IDS.length;captureVisibleStreak=complete?captureVisibleStreak+1:0;const manual=updateCaptureManualStatus();captureProtocolReady=manual&&captureVisibleStreak>=10;const live=$("#capture-protocol-live");if(live)live.textContent="Puntos esenciales visibles: "+visible.length+"/"+CAPTURE_LANDMARK_IDS.length+" · muestras consecutivas completas: "+captureVisibleStreak+"/10. "+(complete?"Visibilidad suficiente en esta muestra.":"Ajusta el encuadre para mostrar hombros, codos, muñecas, caderas y ojos.");const button=$("#record-pose");if(button&&!cameraCoach?.recording){button.disabled=!captureProtocolReady;button.title=captureProtocolReady?"Protocolo confirmado y visibilidad estable.":"Confirma las 5 condiciones y mantén visibles todos los puntos durante 10 muestras consecutivas.";}}
function snapshotCaptureProtocol(){const setup=readCaptureSetup();return {version:1,manualChecks:checkedCaptureItems(),manualConfirmed:true,requiredLandmarkIds:CAPTURE_LANDMARK_IDS.slice(),visibilityThreshold:.6,consecutiveSamplesRequired:10,consecutiveSamplesAtStart:captureVisibleStreak,allRequiredLandmarksVisibleAtStart:captureProtocolReady,setupFieldsMissing:["distanceCm","cameraHeightCm","downTiltDeg"].filter(key=>setup[key]===null),confirmedAt:new Date().toISOString(),limitations:"Checklist manual y comprobación de visibilidad 2D; no valida calibración, nivelación, escala, posición física exacta ni calidad biomecánica."};}
document.querySelectorAll(".capture-check").forEach(input=>input.addEventListener("change",()=>{const manual=updateCaptureManualStatus();captureProtocolReady=manual&&captureVisibleStreak>=10;const button=$("#record-pose");if(button&&!cameraCoach?.recording)button.disabled=!captureProtocolReady;}));
$("#set-head-neutral-baseline").addEventListener("click",async()=>{
 if(!selectedAthlete||!cameraCoach||!cameraCoach.running){toast("Activa la cámara antes de calibrar la postura neutral.");return;}
 if(cameraCoach.recording){toast("Detén la grabación antes de cambiar la referencia neutral.");return;}
 const view=activeCameraView||selectedCameraView(),samples=recentHeadFrames.slice(-25);
 const result=createHeadNeutralBaseline(samples,{bow:selectedAthlete.bow,view,minFrames:15,minConfidence:.65});
 const status=$("#head-baseline-live");
 if(result.status!=="ready"){
  if(status){status.textContent=result.status==="unstable"?"Mantén la postura quieta durante dos segundos y vuelve a calibrar.":"No hay suficientes mediciones confiables. Revisa que los ojos, hombros y caderas estén visibles.";status.className="muted head-baseline-status-warning";}
  toast(result.status==="unstable"?"Postura neutral inestable; vuelve a intentarlo.":"No fue posible crear la referencia neutral.");return;
 }
 const key=headBaselineKey(selectedAthlete.bow,view);
 const updated={...selectedAthlete,headAlignmentBaselines:{...(selectedAthlete.headAlignmentBaselines||{}),[key]:result.baseline}};
 await db.put("athletes",updated);selectedAthlete=updated;cameraCoach.setHeadBaseline(result.baseline);recentHeadFrames=[];
 if(status){status.textContent="Referencia neutral guardada para "+(CAMERA_VIEWS[view]?.label||view)+". La línea morada representa esta referencia fija.";status.className="muted head-baseline-status-success";}
 const button=$("#set-head-neutral-baseline");if(button)button.disabled=true;
 renderHeadNeutralFeedback({status:"within-reference",changes:[]});
 await renderAthleteBaseline();toast("Postura neutral guardada para esta perspectiva.");
});
function readCaptureSetup(){
 const number=id=>{const raw=$(id)?.value?.trim();if(raw==="")return null;const value=Number(raw);return Number.isFinite(value)&&value>=0?value:null;};
 return {distanceCm:number("#capture-distance"),cameraHeightCm:number("#capture-height"),downTiltDeg:number("#capture-tilt"),framing:$("#capture-framing")?.value||"not-assessed"};
}
function assessCaptureQuality(frames){
 const ids=[2,5,11,12,13,14,15,16,23,24],visibility=[],edgeFrames=[];
 for(const frame of frames){const points=frame.landmarks||[];const visible=ids.filter(i=>{const p=points[i];return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.visibility??0)>=.6;});visibility.push(visible.length/ids.length);if(visible.some(i=>{const p=points[i];return p.x<.025||p.x>.975||p.y<.025||p.y>.975;}))edgeFrames.push(frame);}
 const average=visibility.length?visibility.reduce((a,b)=>a+b,0)/visibility.length:0;
 return {version:1,frameCount:frames.length,meanKeypointVisibility:+average.toFixed(3),framesWithEdgeLandmarks:edgeFrames.length,visibilityBand:average>=.85?"high":average>=.65?"moderate":"low",limitations:"Indicador automático aproximado de visibilidad y posible recorte; no evalúa calibración geométrica, escala física ni calidad biomecánica."};
}

async function savePoseSequence(frames,videoRecord=null,captureProtocol=activeCaptureProtocol) {
   let videoSha256=null;
   if(videoRecord?.blob&&globalThis.crypto?.subtle){try{const digest=await crypto.subtle.digest("SHA-256",await videoRecord.blob.arrayBuffer());videoSha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");}catch(error){console.warn("No se pudo calcular la huella del video:",error);}}
  if (!frames.length || !selectedAthlete || !activeSession) return;
  const sequenceId=uuid();
  const captureSetup=readCaptureSetup(),captureQuality=assessCaptureQuality(frames);
  const qualityLabel=captureQuality.visibilityBand==="high"?"alta":captureQuality.visibilityBand==="moderate"?"media":"baja";
  const qualityNode=$("#capture-quality-live");if(qualityNode)qualityNode.textContent="Visibilidad estimada "+qualityLabel+" · "+Math.round(captureQuality.meanKeypointVisibility*100)+"% de landmarks seleccionados visibles en promedio · "+captureQuality.framesWithEdgeLandmarks+" frames con puntos cerca del borde. No es una calibración geométrica.";
  await db.put("poseSequences", {
    id: sequenceId, athleteId: selectedAthlete.id, sessionId: activeSession.id, eventGroupId: activeSession.eventGroupId || null,
    bow: selectedAthlete.bow, shotId: null, shotLinkMethod: null, shotLinkedAt: null, cameraView: activeCameraView || selectedCameraView(), cameraViewLabel: CAMERA_VIEWS[activeCameraView || selectedCameraView()].label, cameraFacingMode: frames[0]?.cameraFacingMode || selectedCameraFacingMode(), cameraCapture: cameraCoach?.captureInfo || null,
    model: "MediaPipe Pose Landmarker Full", handModel: frames.some(frame=>frame.handModel==="MediaPipe Hand Landmarker")?"MediaPipe Hand Landmarker":"unavailable", modelVersion: "0.10.14",
    sampleCount: frames.length, sampleIntervalMs: 100, videoPresent:!!videoRecord, videoSha256,
    headBaselineSnapshot: currentHeadBaseline(activeCameraView||selectedCameraView()), captureStartedAt: poseRecordingStartedAt || null, captureEndedAt: new Date().toISOString(), capturedAt: new Date().toISOString(), captureSetup, captureQuality, captureProtocol, frames,
    dataType: "normalized-2d-plus-relative-depth-with-derived-metrics", metricVersion: 1, schemaVersion: 1
  });
  if(videoRecord)await db.put("sequenceVideos",{sequenceId,athleteId:selectedAthlete.id,videoSha256,blob:videoRecord.blob,mimeType:videoRecord.mimeType,size:videoRecord.size,durationMs:videoRecord.durationMs,recordedAt:new Date().toISOString()});
  const requestedShotId=$("#sequence-shot")?.value||null;if(requestedShotId){const shot=await db.get("shots",requestedShotId);if(shot&&shot.athleteId===selectedAthlete.id&&shot.sessionId===activeSession.id){const linkedAt=new Date().toISOString(),latest=await db.get("poseSequences",sequenceId);await db.put("poseSequences",{...latest,shotId:shot.id,shotLinkMethod:"manual",shotLinkedAt:linkedAt});}else toast("La secuencia se guardó sin flecha: la selección no pertenece al arquero y sesión activos.");}
  poseRecordingStartedAt = null;
  $("#pose-summary").textContent = "Secuencia guardada: " + frames.length + " muestras"+(videoRecord?" y video original ("+(videoRecord.size/1048576).toFixed(1)+" MB)":"; sin video original")+".";
  toast("Secuencia técnica guardada en este dispositivo");
}
$("#record-pose").addEventListener("click", async () => {
  if (!cameraCoach) return;
  if (!cameraCoach.recording) {
    if(!captureProtocolReady){toast("Completa el protocolo y espera 10 muestras consecutivas con todos los puntos visibles.");return;}
    activeCaptureProtocol=snapshotCaptureProtocol();
    beginVideoRecording(cameraCoach.stream);
    poseRecordingStartedAt = new Date().toISOString();
    cameraCoach.startRecording();
    $("#record-pose").textContent = "Guardar secuencia";
    $("#record-pose").classList.add("is-recording");
  } else {
    const frames = cameraCoach.stopRecording();
    const video = await finishVideoRecording();
    $("#record-pose").textContent = "Grabar secuencia";
    $("#record-pose").classList.remove("is-recording");
    try { await savePoseSequence(frames,video,activeCaptureProtocol); activeCaptureProtocol=null; }
    catch (error) { toast("Error al guardar: " + error.message); }
  }
});

$("#camera-switch").addEventListener("click",async()=>{
 if(!cameraCoach)return;
 const previous=$("#camera-facing").value,next=previous==="environment"?"user":"environment";
 const label=next==="user"?"frontal (selfie)":"trasera",wasRecording=!!cameraCoach.recording;
 $("#camera-switch").disabled=true;
 try{
  await shutdownCamera(true);
  captureVisibleStreak=0;captureProtocolReady=false;recentHeadFrames=[];activeCaptureProtocol=null;
  const recordButton=$("#record-pose");if(recordButton)recordButton.disabled=true;
  $("#camera-status").textContent="Cambiando a cámara "+label+"…";
  if(wasRecording)toast("Secuencia anterior guardada. Reiniciando con cámara "+label+".");
  try{await startCameraCapture(next);}
  catch(nextError){
   $("#camera-facing").value=previous;
   $("#camera-status").textContent="No se pudo activar la cámara "+label+". Se intentará recuperar la cámara anterior.";
   await startCameraCapture(previous);
   $("#camera-status").textContent="No se pudo activar "+label+" ("+nextError.message+"). Se recuperó la cámara anterior.";
   toast("Se mantuvo la cámara anterior porque la otra no está disponible.");
  }
 }catch(error){$("#camera-status").textContent="No se pudo cambiar ni recuperar la cámara: "+error.message;toast("No se pudo cambiar la cámara.");}
 finally{$("#camera-switch").disabled=false;}
});

$("#camera-stop").addEventListener("click", async () => {
  if (!cameraCoach) return;
  if (cameraCoach.recording) {
    const frames = cameraCoach.stopRecording();
    const video = await finishVideoRecording();
    try { await savePoseSequence(frames,video,activeCaptureProtocol); activeCaptureProtocol=null; } catch (error) { toast(error.message); }
  }
  await shutdownCamera(false);
});


$("#save-phase-review").addEventListener("click",async()=>{
 if(!selectedAthlete){toast("Selecciona un arquero.");return;}
 const sequenceId=$("#phase-review-sequence").value;
 const sequences=await db.byIndex("poseSequences","athleteId",selectedAthlete.id);
 const sequence=sequences.find(s=>s.id===sequenceId&&s.bow===selectedAthlete.bow);
 if(!sequence){toast("Selecciona una secuencia válida.");return;}
 const phases={};
 $("#phase-review-fields").querySelectorAll(".phase-review-row").forEach(row=>{
  const status=row.querySelector(".phase-review-status").value,comment=row.querySelector(".phase-review-comment").value.trim();
  if(status||comment)phases[row.dataset.phase]={status,comment};
 });
 if(!Object.values(phases).some(p=>p.status)){toast("Evalúa al menos una fase antes de guardar.");return;}
 try{await db.put("poseSequences",{...sequence,phaseReview:{phases,updatedAt:new Date().toISOString()}});await renderPhaseReview();toast("Evaluación manual de fases guardada.");}
 catch(error){toast("No se pudo guardar: "+error.message);}
});

$("#save-phase-intervals").addEventListener("click",async()=>{
 if(!selectedAthlete){toast("Selecciona un arquero.");return;}
 const sequenceId=$("#phase-review-sequence").value;
 const sequences=await db.byIndex("poseSequences","athleteId",selectedAthlete.id);
 const sequence=sequences.find(s=>s.id===sequenceId&&s.bow===selectedAthlete.bow);
 if(!sequence){toast("Selecciona una secuencia válida.");return;}
 const frames=sequence.frames||[],phases={},annotatorId=$("#phase-review-fields .primary-annotator-id")?.value.trim()||sequence.phaseIntervals?.annotatorId||"";
 if(!annotatorId){toast("Identifica al anotador A antes de guardar.");return;}
 for(const row of $("#phase-review-fields").querySelectorAll(".phase-interval-row")){
  const startText=row.querySelector(".phase-interval-start").value.trim(),endText=row.querySelector(".phase-interval-end").value.trim();
  if(!startText&&!endText)continue;
  if(!startText||!endText){toast("Completa inicio y final para cada fase etiquetada.");return;}
  const frameStart=Number(startText),frameEnd=Number(endText);
  if(!Number.isInteger(frameStart)||!Number.isInteger(frameEnd)||frameStart<0||frameEnd<frameStart||frameEnd>=frames.length){toast("Revisa los índices: deben estar entre 0 y "+(frames.length-1)+", con final mayor o igual al inicio.");return;}
  const startMs=frames[frameStart]?.timestampMs,endMs=frames[frameEnd]?.timestampMs;
  phases[row.dataset.phase]={frameStart,frameEnd,timestampStartMs:Number.isFinite(startMs)&&Number.isFinite(frames[0]?.timestampMs)?startMs-frames[0].timestampMs:null,timestampEndMs:Number.isFinite(endMs)&&Number.isFinite(frames[0]?.timestampMs)?endMs-frames[0].timestampMs:null};
 }
 if(!Object.keys(phases).length){toast("Marca al menos un intervalo temporal.");return;}
 const ordered=Object.entries(phases).sort((a,b)=>a[1].frameStart-b[1].frameStart);
 for(let i=1;i<ordered.length;i++){if(ordered[i][1].frameStart<=ordered[i-1][1].frameEnd){toast("Los intervalos de fases no deben superponerse.");return;}}
 try{await db.put("poseSequences",{...sequence,phaseIntervals:{phases,annotatorId,annotationMode:"primary-review",protocolVersion:"phase-rubric-v1",updatedAt:new Date().toISOString()}});await renderPhaseReview();await renderDatasetCuration();toast("Intervalos temporales guardados.");}
 catch(error){toast("No se pudieron guardar los intervalos: "+error.message);}
});

$("#save-coach-note").addEventListener("click",async()=>{
 if(!selectedAthlete){toast("Selecciona un arquero.");return;}
 const sessionId=$("#coach-note-session").value;
 const sessions=await db.byIndex("sessions","athleteId",selectedAthlete.id);
 const session=sessions.find(s=>s.id===sessionId);
 if(!session){toast("Selecciona una sesión válida.");return;}
 const coachNotes={
  observations:$("#coach-observations").value.trim(),
  strengths:$("#coach-strengths").value.trim(),
  focus:$("#coach-focus").value.trim(),
  exercise:$("#coach-exercise").value.trim(),
  updatedAt:new Date().toISOString()
 };
 if(!["observations","strengths","focus","exercise"].some(k=>coachNotes[k])){toast("Escribe al menos una anotación.");return;}
 try{await db.put("sessions",{...session,coachNotes});await renderCoachNotes();toast("Anotación del entrenador guardada.");}
 catch(error){toast("No se pudo guardar: "+error.message);}
});

$("#finish-session").addEventListener("click", async () => {
  if (!activeSession) return;
  if (cameraCoach) {
    if (cameraCoach.recording) {const frames=cameraCoach.stopRecording();const video=await finishVideoRecording();await savePoseSequence(frames,video);}
    await shutdownCamera(false);
  }
  const finished = { ...activeSession, endedAt: new Date().toISOString(), status: "completed" };
  try {
    await db.put("sessions", finished);
    activeSession = null;
    $("#session-status").textContent = "Sesión finalizada: " + dateLabel(finished.endedAt);
    $("#shot-form").classList.add("hidden");
    $("#finish-session").classList.add("hidden");
    $("#start-session").classList.remove("hidden");
    await renderAthleteData();
    toast("Sesión finalizada");
  } catch (error) { toast(error.message); }
});

const installButton=$("#install-button"),installHelp=$("#install-help");
const isIOSDevice=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
const isIOSInstallBrowser=isIOSDevice&&!navigator.standalone;
function showInstallHelp(){
 const text=$("#install-help-text");
 if(text)text.textContent=isIOSInstallBrowser?"En Safari: toca Compartir y selecciona “Añadir a pantalla de inicio”. Después confirma “Añadir”.":"Abre el menú de tu navegador y selecciona “Instalar aplicación” o “Añadir a pantalla de inicio”. La opción depende del navegador y de que la app se sirva mediante HTTPS.";
 installHelp?.classList.remove("hidden");
 installHelp?.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"nearest"});
}
window.addEventListener("beforeinstallprompt",(event)=>{
 event.preventDefault();deferredInstallPrompt=event;
 installButton.classList.remove("hidden");installButton.textContent="Instalar app";updateDeviceProfile();
});
window.addEventListener("appinstalled",()=>{
 deferredInstallPrompt=null;installButton.classList.add("hidden");installHelp?.classList.add("hidden");updateDeviceProfile();
});
if(isIOSInstallBrowser){installButton.classList.remove("hidden");installButton.textContent="Cómo instalar";}
if(window.matchMedia("(display-mode: standalone)").matches||navigator.standalone)installButton.classList.add("hidden");
installButton.addEventListener("click",async()=>{
 if(!deferredInstallPrompt){showInstallHelp();return;}
 deferredInstallPrompt.prompt();
 const choice=await deferredInstallPrompt.userChoice;
 deferredInstallPrompt=null;
 if(choice?.outcome==="accepted")installButton.classList.add("hidden");
 else{installButton.textContent="Cómo instalar";showInstallHelp();}
 updateDeviceProfile();
});
$("#install-help-close")?.addEventListener("click",()=>installHelp?.classList.add("hidden"));

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch((error) => console.warn("PWA offline no disponible:", error)));
}


let importedVideoFile=null, importedVideoAnalysis=null, importedVideoPreviewUrl=null;
const videoFileInput=$("#video-import-file");
$("#video-mark-start")?.addEventListener("click",()=>{const video=$("#video-import-preview");if(video&&Number.isFinite(video.currentTime))$("#video-shot-start").value=video.currentTime.toFixed(2);});
$("#video-mark-end")?.addEventListener("click",()=>{const video=$("#video-import-preview");if(video&&Number.isFinite(video.currentTime))$("#video-shot-end").value=video.currentTime.toFixed(2);});

videoFileInput?.addEventListener("change",()=>{
 const file=videoFileInput.files?.[0];importedVideoFile=file||null;importedVideoAnalysis=null;
 const preview=$("#video-import-preview"),status=$("#video-import-status"),save=$("#video-import-save"),analyze=$("#video-import-analyze");
 if(importedVideoPreviewUrl)URL.revokeObjectURL(importedVideoPreviewUrl);importedVideoPreviewUrl=null;
 if(!file){preview?.removeAttribute("src");if(save)save.disabled=true;if(analyze)analyze.disabled=true;return;}
 if(file.size>250*1024*1024){status.textContent="El archivo supera el límite de 250 MB para esta etapa.";videoFileInput.value="";importedVideoFile=null;analyze.disabled=true;save.disabled=true;return;}
 importedVideoPreviewUrl=URL.createObjectURL(file);preview.src=importedVideoPreviewUrl;preview.load();
 status.textContent=file.name+" · "+(file.size/1048576).toFixed(1)+" MB. Revisa el video y marca el intervalo del disparo.";
 analyze.disabled=false;save.disabled=true;
 preview.onloadedmetadata=()=>{$("#video-import-duration").textContent="Duración: "+preview.duration.toFixed(2)+" s";$("#video-shot-start").max=String(preview.duration);$("#video-shot-end").max=String(preview.duration);};
});
$("#video-import-analyze")?.addEventListener("click",async()=>{
 if(!importedVideoFile){$("#video-import-status").textContent="Primero selecciona un archivo de video.";return;}
 const button=$("#video-import-analyze"),status=$("#video-import-status"),progress=$("#video-import-progress");
 button.disabled=true;$("#video-import-save").disabled=true;status.textContent="Cargando modelos de postura y manos…";progress.value=0;
 try{
  importedVideoAnalysis=await analyzeVideoFile(importedVideoFile,{cameraView:$("#video-import-view").value,sampleIntervalMs:Number($("#video-sample-interval").value),onProgress:p=>{progress.value=p.percent;status.textContent="Analizando video: "+p.percent+"% · "+p.frameCount+" frames detectados."; }});
  const start=$("#video-shot-start"),end=$("#video-shot-end");if(!end.value)end.value=Math.min(importedVideoAnalysis.durationMs/1000,Number(start.value||0)+.5).toFixed(2);
  status.textContent="Análisis terminado: "+importedVideoAnalysis.frames.length+" frames con postura detectada de "+(importedVideoAnalysis.durationMs/1000).toFixed(2)+" s. Valida los segundos del disparo y guarda.";
  $("#video-import-save").disabled=false;toast("Extracción biomecánica completada.");
 }catch(error){importedVideoAnalysis=null;status.textContent="No se pudo analizar el video: "+error.message;toast("Error de análisis: "+error.message);}
 finally{button.disabled=false;}
});
$("#video-import-save")?.addEventListener("click",async()=>{
 if(!importedVideoFile||!importedVideoAnalysis)return;
 if(!selectedAthlete){$("#video-import-status").textContent="El análisis ya está disponible, pero para guardarlo debes seleccionar o crear primero el perfil del arquero.";toast("Selecciona un perfil para guardar el análisis.");return;}
 const durationSeconds=importedVideoAnalysis.durationMs/1000,shotStartSeconds=Number($("#video-shot-start").value),shotEndSeconds=Number($("#video-shot-end").value);
 const validation=validateShotTiming({durationSeconds,shotStartSeconds,shotEndSeconds});
 if(!validation.valid){toast("Revisa el intervalo del disparo: "+validation.errors.join(", "));return;}
 const intervalResult=buildShotPhaseIntervals(importedVideoAnalysis.frames,{durationSeconds,shotStartSeconds,shotEndSeconds});
 if(intervalResult.status!=="ready"){toast("No se pueden generar fases: "+intervalResult.errors.join(", "));return;}
 const phases=Object.fromEntries(Object.entries(intervalResult.phases).filter(([,value])=>value.startFrame!==null&&value.endFrame!==null).map(([key,value])=>[key,{frameStart:value.startFrame,frameEnd:value.endFrame,source:"manual-video-time",timestampStartMs:importedVideoAnalysis.frames[value.startFrame].timestampMs-importedVideoAnalysis.frames[0].timestampMs,timestampEndMs:importedVideoAnalysis.frames[value.endFrame].timestampMs-importedVideoAnalysis.frames[0].timestampMs}]));
 const saveButton=$("#video-import-save");saveButton.disabled=true;
 try{
  const now=new Date().toISOString(),sessionId=uuid(),sequenceId=uuid(),cameraView=$("#video-import-view").value;
  const session={id:sessionId,athleteId:selectedAthlete.id,bow:selectedAthlete.bow,startedAt:now,endedAt:now,status:"completed",eventGroupId:null,schemaVersion:1,source:"imported-video"};
  const videoSha256=globalThis.crypto?.subtle?Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await importedVideoFile.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join(""):null;
  const frames=importedVideoAnalysis.frames.map(frame=>({...frame,videoSha256})),quality=assessCaptureQuality(frames);
  const sequence={id:sequenceId,athleteId:selectedAthlete.id,sessionId,eventGroupId:null,bow:selectedAthlete.bow,shotId:null,shotLinkMethod:null,shotLinkedAt:null,cameraView,cameraViewLabel:CAMERA_VIEWS[cameraView]?.label||cameraView,cameraFacingMode:"recorded-video",cameraCapture:{width:importedVideoAnalysis.sourceWidth||importedVideoAnalysis.width,height:importedVideoAnalysis.sourceHeight||importedVideoAnalysis.height,inferenceWidth:importedVideoAnalysis.width,inferenceHeight:importedVideoAnalysis.height},model:"MediaPipe Pose Landmarker Full · imported video",handModel:importedVideoAnalysis.handModel,modelVersion:"0.10.14",sampleCount:frames.length,sampleIntervalMs:importedVideoAnalysis.sampleIntervalMs,videoPresent:true,videoSha256,captureStartedAt:null,captureEndedAt:now,capturedAt:now,captureQuality:quality,frames,dataType:"normalized-2d-plus-relative-depth-with-derived-metrics",metricVersion:1,schemaVersion:1,source:"imported-video",videoDurationMs:importedVideoAnalysis.durationMs,phaseIntervals:{phases,annotatorId:null,source:"manual-video-time",timing:{durationSeconds,shotStartSeconds,shotEndSeconds},updatedAt:now},videoShotTiming:{durationSeconds,shotStartSeconds,shotEndSeconds,phaseFrameCoverage:Object.fromEntries(Object.entries(intervalResult.phases).map(([key,value])=>[key,value.startFrame===null?0:value.endFrame-value.startFrame+1])),markedAt:now}};
  await db.put("sessions",session);await db.put("poseSequences",sequence);await db.put("sequenceVideos",{sequenceId,athleteId:selectedAthlete.id,videoSha256,blob:importedVideoFile,mimeType:importedVideoFile.type||"video/mp4",size:importedVideoFile.size,durationMs:importedVideoAnalysis.durationMs,recordedAt:now,source:"imported-video"});
  $("#video-import-status").textContent="Video guardado y asociado al perfil. "+frames.length+" frames; fases temporales registradas.";
  saveButton.disabled=true;await renderAthleteData();toast("Video y secuencia guardados en el perfil.");
 }catch(error){saveButton.disabled=false;$("#video-import-status").textContent="Error al guardar: "+error.message;toast("No se pudo guardar: "+error.message);}
});


let equipmentVideoUrl=null,equipmentFrameReady=false,equipmentDragStart=null,equipmentDragCurrent=null,equipmentStore=null,equipmentAnnotations=[],equipmentKeypoints=[],equipmentPointMode=false,equipmentEditingAnnotation=null,equipmentFrameImage=null,equipmentEditGesture=null,equipmentDraftBox=null,equipmentActivePointerId=null;
const equipmentDrafts=new EquipmentAnnotationDrafts();
let equipmentSourceSequence=null,equipmentSourceVideoUrl=null,equipmentSampleFrameUrls=[],equipmentActiveClass=null;
const equipmentVideo=$("#equipment-annotation-video-preview"),equipmentCanvas=$("#equipment-annotation-canvas"),equipmentContext=equipmentCanvas?.getContext("2d");
function equipmentFramePoint(event){
 const rect=equipmentCanvas.getBoundingClientRect();
 if(!rect.width||!rect.height)return{x:0,y:0};
 return mapPointerToCanvas(event.clientX,event.clientY,rect,equipmentCanvas.width,equipmentCanvas.height);
}
function saveEquipmentClassDraft(className=equipmentActiveClass){
 if(!className)return;
 const box=equipmentEditingAnnotation?.objects?.[0]?.box||equipmentDraftBox;
 equipmentDrafts.save(className,{box,keypoints:equipmentKeypoints,annotation:equipmentEditingAnnotation});
}
function loadEquipmentClassDraft(className){
 const draft=equipmentDrafts.load(className);
 equipmentDraftBox=draft?.box?{...draft.box}:null;
 equipmentKeypoints=(draft?.keypoints||[]).map(point=>({...point}));
 equipmentEditingAnnotation=draft?.annotation||null;
 $("#equipment-annotation-point-count").textContent=equipmentKeypoints.length+" puntos clave";
}
function resetEquipmentFrameDrafts(){
 equipmentDrafts.clear();equipmentDraftBox=null;equipmentKeypoints=[];
 equipmentDragStart=equipmentDragCurrent=null;equipmentEditGesture=null;equipmentActivePointerId=null;
 $("#equipment-annotation-point-count").textContent="0 puntos clave";
}
function equipmentRequiredEndpoints(className){
 const requirements={string:["upper-tip","lower-tip"],upperLimb:["upper-tip","limb-root"],lowerLimb:["limb-root","lower-tip"],arrow:["arrow-nock","arrow-tip"],upperCable:["upper-cam-axle","cable-contact"],lowerCable:["lower-cam-axle","cable-contact"],upperCam:["upper-cam-axle","cam-center"],lowerCam:["lower-cam-axle","cam-center"]};
 return requirements[className]||[];
}
function equipmentEndpointStatus(className,keypoints){return validateEquipmentEndpoints(className,keypoints);}

function updateEquipmentEndpointInstructions(){
 const className=$("#equipment-annotation-class")?.value||"",required=equipmentRequiredEndpoints(className),instructions=$("#equipment-annotation-instructions");
 if(instructions&&required.length)instructions.textContent="Para "+(EQUIPMENT_CLASS_LABELS[className]||className)+", marca los dos extremos: "+required.map(name=>name==="upper-tip"?"Extremo superior":name==="lower-tip"?"Extremo inferior":name==="limb-root"?"Raíz de pala":name==="arrow-tip"?"Punta de flecha":name==="arrow-nock"?"Nock de flecha":name==="upper-cam-axle"?"Eje de leva superior":name==="cable-contact"?"Contacto de cable":name==="cam-center"?"Centro de leva":name).join(" → ")+". Dibuja la caja, activa Añadir puntos clave y coloca cada extremo por separado.";
}
function redrawEquipmentFrame(){
 if(!equipmentFrameReady||!equipmentContext)return;
 equipmentContext.drawImage(equipmentFrameImage||equipmentVideo,0,0,equipmentCanvas.width,equipmentCanvas.height);
 const savedBox=equipmentEditingAnnotation?.objects?.[0]?.box||equipmentDraftBox;const box=equipmentDragStart&&equipmentDragCurrent?{x1:Math.min(equipmentDragStart.x,equipmentDragCurrent.x),y1:Math.min(equipmentDragStart.y,equipmentDragCurrent.y),x2:Math.max(equipmentDragStart.x,equipmentDragCurrent.x),y2:Math.max(equipmentDragStart.y,equipmentDragCurrent.y)}:savedBox?{x1:savedBox.x1*equipmentCanvas.width,y1:savedBox.y1*equipmentCanvas.height,x2:savedBox.x2*equipmentCanvas.width,y2:savedBox.y2*equipmentCanvas.height}:null;
 if(box){equipmentContext.save();equipmentContext.strokeStyle="#36d6b0";equipmentContext.lineWidth=Math.max(2,equipmentCanvas.width/500);equipmentContext.strokeRect(box.x1,box.y1,box.x2-box.x1,box.y2-box.y1);if(equipmentEditingAnnotation){equipmentContext.fillStyle="#36d6b0";for(const [x,y] of [[box.x1,box.y1],[box.x2,box.y1],[box.x1,box.y2],[box.x2,box.y2]]){equipmentContext.fillRect(x-6,y-6,12,12);}}equipmentContext.restore();}
 equipmentKeypoints.forEach(point=>{equipmentContext.save();equipmentContext.fillStyle="#ffcf5a";equipmentContext.strokeStyle="#172334";equipmentContext.lineWidth=Math.max(2,equipmentCanvas.width/700);equipmentContext.beginPath();equipmentContext.arc(point.x*equipmentCanvas.width,point.y*equipmentCanvas.height,Math.max(5,equipmentCanvas.width/180),0,Math.PI*2);equipmentContext.fill();equipmentContext.stroke();equipmentContext.font=Math.max(12,equipmentCanvas.width/80)+"px sans-serif";equipmentContext.fillText(point.name,point.x*equipmentCanvas.width+8,point.y*equipmentCanvas.height-8);equipmentContext.restore();});
}
function equipmentBoxNormalized(){
 if(equipmentDragStart&&equipmentDragCurrent){
  const x1=Math.min(equipmentDragStart.x,equipmentDragCurrent.x)/equipmentCanvas.width,y1=Math.min(equipmentDragStart.y,equipmentDragCurrent.y)/equipmentCanvas.height;
  const x2=Math.max(equipmentDragStart.x,equipmentDragCurrent.x)/equipmentCanvas.width,y2=Math.max(equipmentDragStart.y,equipmentDragCurrent.y)/equipmentCanvas.height;
  return{x1,y1,x2,y2};
 }
 const box=equipmentEditingAnnotation?.objects?.[0]?.box||equipmentDraftBox;
 return box?{...box}:null;
}
function loadEquipmentAnnotationForEdit(annotation){
 const asset=annotation.image?.assetDataUrl;
 if(!asset){$("#equipment-annotation-status").textContent="Esta anotación no contiene la imagen original y no se puede abrir para edición.";return;}
 const image=new Image();
 image.onload=()=>{
  equipmentEditingAnnotation=annotation;equipmentDraftBox=null;equipmentFrameImage=image;equipmentFrameReady=true;
  equipmentCanvas.width=image.naturalWidth;equipmentCanvas.height=image.naturalHeight;
  const object=annotation.objects?.[0];equipmentKeypoints=(object?.keypoints||[]).map(point=>({...point}));
  equipmentDragStart=equipmentDragCurrent=null;equipmentVideo.pause();
  $("#equipment-annotation-class").value=object?.class||"string";equipmentActiveClass=$("#equipment-annotation-class").value;
  $("#equipment-annotation-view").value=annotation.view;
  $("#equipment-annotation-partition").value=annotation.datasetPartition||"train";
  $("#equipment-annotation-keypoint").value=equipmentKeypoints[0]?.name||"upper-tip";
  $("#equipment-annotation-point-count").textContent=equipmentKeypoints.length+" puntos clave";
  $("#equipment-annotation-save").disabled=false;
  $("#equipment-annotation-status").textContent="Editando anotación existente. Al guardar volverá a borrador y requerirá aprobación.";
  redrawEquipmentFrame();
 };
 image.onerror=()=>{$("#equipment-annotation-status").textContent="No se pudo cargar la imagen guardada.";};
 image.src=asset;
}
async function renderEquipmentSequenceOptions(){
 const select=$("#equipment-annotation-sequence");if(!select||!selectedAthlete)return;
 const previous=select.value;
 const [sequences,videos]=await Promise.all([db.byIndex("poseSequences","athleteId",selectedAthlete.id),db.byIndex("sequenceVideos","athleteId",selectedAthlete.id)]);
 const videoById=new Map(videos.map(video=>[video.sequenceId,video]));
 select.replaceChildren(new Option("Selecciona una secuencia con video",""));
 sequences.filter(sequence=>sequence.bow===selectedAthlete.bow&&videoById.has(sequence.id)).sort((a,b)=>new Date(b.capturedAt)-new Date(a.capturedAt)).forEach(sequence=>{
  const video=videoById.get(sequence.id);
  select.add(new Option(dateLabel(sequence.capturedAt)+" · "+(CAMERA_VIEWS[sequence.cameraView]?.label||sequence.cameraView||"Vista") +" · "+(sequence.sampleCount||sequence.frames?.length||0)+" muestras · "+((video.size||0)/1048576).toFixed(1)+" MB",sequence.id));
 });
 if([...select.options].some(option=>option.value===previous))select.value=previous;
}
$("#equipment-annotation-class")?.addEventListener("change",event=>{
 const nextClass=event.target.value;
 if(!nextClass||nextClass===equipmentActiveClass)return;
 const previousClass=equipmentActiveClass;
 saveEquipmentClassDraft(previousClass);
 equipmentActiveClass=nextClass;
 equipmentDragStart=equipmentDragCurrent=null;equipmentEditGesture=null;equipmentActivePointerId=null;
 loadEquipmentClassDraft(nextClass);
 $("#equipment-annotation-save").disabled=!equipmentFrameReady;
 updateEquipmentEndpointInstructions();redrawEquipmentFrame();
 $("#equipment-annotation-status").textContent="Componente cambiado. El borrador de "+(EQUIPMENT_CLASS_LABELS[previousClass]||previousClass||"anterior")+" se conserva por separado; "+(EQUIPMENT_CLASS_LABELS[nextClass]||nextClass)+" recupera su propia caja y puntos sin mover los demás.";
});
$("#equipment-annotation-use-sequence")?.addEventListener("click",async()=>{
 const sequenceId=$("#equipment-annotation-sequence")?.value;
 if(!sequenceId||!selectedAthlete)return;
 try{
  const [sequence,record]=await Promise.all([db.get("poseSequences",sequenceId),db.get("sequenceVideos",sequenceId)]);
  if(!sequence||!record?.blob||sequence.athleteId!==selectedAthlete.id||sequence.bow!==selectedAthlete.bow){$("#equipment-annotation-status").textContent="No se encontró un video válido asociado a esa secuencia del perfil activo.";return;}
  if(equipmentSourceVideoUrl)URL.revokeObjectURL(equipmentSourceVideoUrl);
  equipmentSourceVideoUrl=URL.createObjectURL(record.blob);equipmentSourceSequence=sequence;
  equipmentEditingAnnotation=null;equipmentFrameImage=null;resetEquipmentFrameDrafts();
  equipmentVideo.src=equipmentSourceVideoUrl;equipmentVideo.load();
  $("#equipment-annotation-view").value=sequence.cameraView||"lateral-left";
  $("#equipment-annotation-status").textContent="Secuencia vinculada. Pausa el video en el frame que deseas etiquetar.";
  $("#equipment-annotation-point-count").textContent="0 puntos clave";
 }catch(error){$("#equipment-annotation-status").textContent="No se pudo abrir la secuencia: "+error.message;}
});
async function renderEquipmentAnnotations(){
 const root=$("#equipment-annotation-list");if(!root||!selectedAthlete)return;
 await renderEquipmentSequenceOptions();
 const classSelect=$("#equipment-annotation-class"),allowedClasses=EQUIPMENT_CLASSES[selectedAthlete.bow]||[];
 if(classSelect){const previous=classSelect.value;classSelect.replaceChildren(...allowedClasses.map(key=>{const option=document.createElement("option");option.value=key;option.textContent=EQUIPMENT_CLASS_LABELS[key]||key;return option;}));classSelect.value=allowedClasses.includes(previous)?previous:allowedClasses[0];equipmentActiveClass=classSelect.value;updateEquipmentEndpointInstructions();}
 equipmentStore=new EquipmentAnnotationStore(selectedAthlete.bow);
 equipmentAnnotations=(await equipmentStore.list(selectedAthlete.id)).sort((a,b)=>(a.timestampMs||0)-(b.timestampMs||0));
 root.replaceChildren();
 const progressPanel=document.createElement("section");progressPanel.className="equipment-model-progress";
 const progressHeading=document.createElement("h4");progressHeading.textContent="Avance del detector inteligente · "+bowLabel(selectedAthlete.bow);progressPanel.append(progressHeading);
 const modalityAthletes=(await db.getAll("athletes")).filter(item=>item.bow===selectedAthlete.bow);
 const modalityRows=(await Promise.all(modalityAthletes.map(item=>equipmentStore.list(item.id)))).flat();
 const uniqueRows=[...new Map(modalityRows.map(item=>[item.id,item])).values()];
 const progress=summarizeEquipmentModelProgress(uniqueRows,selectedAthlete.bow);
 const modelState=document.createElement("div");modelState.className="equipment-model-state";
 const modelPercent=document.createElement("strong");modelPercent.textContent=progress.trainingProgressPercent+"% de entrenamiento del detector";
 const modelDescription=document.createElement("p");modelDescription.className="muted";modelDescription.textContent=progress.modelReady?"Modelo y motor de inferencia instalados.":"Todavía no hay pesos entrenados ni motor de inferencia instalado. El detector autónomo aún no aprende ni reconoce componentes por sí solo.";
 modelState.append(modelPercent,modelDescription);progressPanel.append(modelState);
 const dataTitle=document.createElement("strong");dataTitle.textContent="Preparación de datos: "+progress.dataPreparationPercent+"%";progressPanel.append(dataTitle);
 const dataBar=document.createElement("progress");dataBar.max=100;dataBar.value=progress.dataPreparationPercent;dataBar.setAttribute("aria-label","Preparación de datos aprobados");progressPanel.append(dataBar);
 const dataSummary=document.createElement("p");dataSummary.className="muted";dataSummary.textContent=progress.approvedSamples+" muestras de componentes aprobadas de una meta orientativa de "+progress.targetSamples+". Se consideran todos los arqueros guardados en este dispositivo para esta modalidad.";progressPanel.append(dataSummary);
 const partitionSummary=document.createElement("p");partitionSummary.className="muted";partitionSummary.textContent="Etiquetas aprobadas: "+progress.approvedAnnotations+" · Entrenamiento: "+progress.partitions.train+" · Validación: "+progress.partitions.validation+" · Prueba: "+progress.partitions.test+" · Sin asignar: "+progress.partitions.unassigned;progressPanel.append(partitionSummary);
 const accuracy=document.createElement("p");accuracy.className="muted";accuracy.textContent="Precisión del detector: todavía no evaluada. No hay resultados de entrenamiento ni métricas de validación.";progressPanel.append(accuracy);
 const classDetails=document.createElement("details");classDetails.className="equipment-model-class-details";const classSummary=document.createElement("summary");classSummary.textContent="Ver avance por componente";classDetails.append(classSummary);
 const classList=document.createElement("ul");for(const item of progress.classes){const row=document.createElement("li");row.textContent=(EQUIPMENT_CLASS_LABELS[item.key]||item.key)+": "+item.approvedSamples+" / "+item.target+" muestras aprobadas ("+item.progressPercent+"%)";classList.append(row);}classDetails.append(classList);progressPanel.append(classDetails);
 const recommendationsTitle=document.createElement("strong");recommendationsTitle.textContent="Qué falta para mejorar el conjunto";progressPanel.append(recommendationsTitle);
 const recommendationsList=document.createElement("ul");recommendationsList.className="equipment-model-recommendations";
 for(const item of progress.recommendations.slice(0,18)){const row=document.createElement("li");row.textContent=(EQUIPMENT_CLASS_LABELS[item.key]||item.key)+": "+item.message;recommendationsList.append(row);}
 if(!progress.recommendations.length){const row=document.createElement("li");row.textContent="Las metas orientativas por clase y la diversidad básica están cubiertas. Aún falta validar visualmente el conjunto y entrenar el modelo.";recommendationsList.append(row);}
 progressPanel.append(recommendationsList);
 const note=document.createElement("p");note.className="muted";note.textContent="El porcentaje de preparación compara etiquetas aprobadas con metas iniciales orientativas: 200 muestras por componente general y 500 para piezas finas. No equivale a precisión, aprendizaje ni disponibilidad del modelo.";progressPanel.append(note);
 root.append(progressPanel);
 const tracking=buildEquipmentTracks(equipmentAnnotations,{bow:selectedAthlete.bow});
 const trackingPanel=document.createElement("section");trackingPanel.className="equipment-tracking-summary";
 const trackingTitle=document.createElement("h4");trackingTitle.textContent="Seguimiento temporal de equipamiento";trackingPanel.append(trackingTitle);
 const trackingNote=document.createElement("p");trackingNote.className="muted";trackingNote.textContent=(tracking.tracks.length?"Seguimiento construido con etiquetas aprobadas, ordenadas por secuencia y tiempo. No inventa posiciones en fotogramas sin anotación. ":"Aún no hay etiquetas aprobadas para construir seguimientos. ")+"El seguimiento automático por IA requiere pesos entrenados y runtime de inferencia; no hay un modelo instalado para esta modalidad, por lo que no se mostrarán detecciones simuladas.";trackingPanel.append(trackingNote);
 tracking.tracks.forEach(track=>{const row=document.createElement("p");row.className="muted";const label=EQUIPMENT_CLASS_LABELS[track.class]||track.class;const continuity=track.continuity==="reviewed-continuous"?"muestras revisadas continuas":track.continuity==="gapped"?"hay saltos temporales":track.continuity==="ambiguous"?"tiempos duplicados: revisar identidad":"una sola muestra";row.textContent=label+" · "+track.sampleCount+" muestras · "+(track.firstTimestampMs/1000).toFixed(2)+"–"+(track.lastTimestampMs/1000).toFixed(2)+" s · "+continuity;trackingPanel.append(row);});
 root.append(trackingPanel);
 if(!equipmentAnnotations.length){const p=document.createElement("p");p.className="muted";p.textContent="No hay anotaciones para este arquero y modalidad. El panel superior muestra el avance de todos los arqueros de esta modalidad en este dispositivo.";root.append(p);return;}
 equipmentAnnotations.forEach(annotation=>{
  const item=document.createElement("article");item.className="equipment-annotation-item";
  const detail=document.createElement("p");detail.textContent=(EQUIPMENT_CLASS_LABELS[annotation.objects[0]?.class]||"Componente")+" · "+((annotation.timestampMs||0)/1000).toFixed(2)+" s";
  const status=document.createElement("span");status.className="count-pill";status.textContent=annotation.review.status==="approved"?"Aprobada":"Borrador";
  const temporalReview=annotation.frameMapping?.reviewRequired===true&&!annotation.frameMapping.reviewedAt;
  if(annotation.frameMapping){const mappingNote=document.createElement("p");mappingNote.className="muted";mappingNote.textContent=annotation.frameMapping.method==="nearest-pose-sample"?"Correspondencia con pose: diferencia de "+annotation.frameMapping.deltaMs+" ms." : "No se pudo vincular con un fotograma de pose.";if(temporalReview)mappingNote.textContent+=" Revisión temporal pendiente; esta etiqueta no se exportará hasta confirmarla.";item.append(mappingNote);}
  const actions=document.createElement("div");actions.className="form-row";
  if(temporalReview){const confirmMapping=document.createElement("button");confirmMapping.type="button";confirmMapping.className="button button-secondary";confirmMapping.textContent="Confirmar correspondencia temporal";confirmMapping.addEventListener("click",async()=>{confirmMapping.disabled=true;try{const updated={...annotation,frameMapping:{...annotation.frameMapping,reviewedAt:new Date().toISOString(),reviewedBy:annotation.review?.annotatorId||"revisor"}};await equipmentStore.put(updated);await renderEquipmentAnnotations();$("#equipment-annotation-status").textContent="Correspondencia temporal confirmada por revisión humana."; }catch(error){confirmMapping.disabled=false;$("#equipment-annotation-status").textContent=error.message;}});actions.append(confirmMapping);}

  const edit=document.createElement("button");edit.type="button";edit.className="button button-secondary";edit.textContent="Editar";edit.addEventListener("click",()=>loadEquipmentAnnotationForEdit(annotation));actions.append(edit);
  if(annotation.review.status!=="approved"){
   const approve=document.createElement("button");approve.type="button";approve.className="button button-secondary";approve.textContent="Aprobar etiqueta";approve.addEventListener("click",async()=>{approve.disabled=true;try{const updated={...annotation,review:{...annotation.review,status:"approved",updatedAt:new Date().toISOString()}};await equipmentStore.put(updated);await renderEquipmentAnnotations();$("#equipment-annotation-status").textContent="Etiqueta aprobada por revisión humana."; }catch(error){approve.disabled=false;$("#equipment-annotation-status").textContent=error.message;}});actions.append(approve);
  }
  const remove=document.createElement("button");remove.type="button";remove.className="button button-quiet";remove.textContent="Eliminar";remove.addEventListener("click",async()=>{if(!confirm("¿Eliminar esta anotación?"))return;await equipmentStore.delete(annotation.id);await renderEquipmentAnnotations();});actions.append(remove);
  item.append(detail,status,actions);root.append(item);
 });
}
$("#equipment-annotation-video")?.addEventListener("change",event=>{
 if(equipmentSourceVideoUrl)URL.revokeObjectURL(equipmentSourceVideoUrl);equipmentSourceSequence=null;equipmentSourceVideoUrl=null;
 const file=event.target.files?.[0];equipmentFrameReady=false;equipmentFrameImage=null;equipmentEditingAnnotation=null;resetEquipmentFrameDrafts();
 $("#equipment-annotation-save").disabled=true;$("#equipment-annotation-point-count").textContent="0 puntos clave";
 if(equipmentVideoUrl)URL.revokeObjectURL(equipmentVideoUrl);equipmentVideoUrl=null;
 if(!file){equipmentVideo.removeAttribute("src");equipmentVideo.load();return;}
 if(file.size>250*1024*1024){event.target.value="";$("#equipment-annotation-status").textContent="El video supera el límite de 250 MB.";return;}
 equipmentVideo.pause();equipmentVideo.removeAttribute("src");equipmentVideo.load();
 equipmentVideoUrl=URL.createObjectURL(file);
 $("#equipment-annotation-status").textContent="Abriendo "+file.name+"… esperando metadatos y primer fotograma.";
 equipmentVideo.onerror=()=>{
  const code=equipmentVideo.error?.code;
  const reason=code===1?"carga cancelada":code===2?"error al leer el archivo":code===3?"el navegador no pudo decodificar el video":code===4?"formato o códec no compatible":"error desconocido";
  $("#equipment-annotation-status").textContent="No se pudo abrir el video ("+reason+"). Prueba una versión MP4 H.264.";
 };
 equipmentVideo.src=equipmentVideoUrl;equipmentVideo.load();
});
equipmentVideo?.addEventListener("loadedmetadata",()=>{
 const duration=Number.isFinite(equipmentVideo.duration)?equipmentVideo.duration.toFixed(2)+" s":"no disponible";
 $("#equipment-annotation-status").textContent="Video reconocido · "+(equipmentVideo.videoWidth||"—")+" × "+(equipmentVideo.videoHeight||"—")+" · "+duration+". Cargando primer fotograma…";
 equipmentVideo.pause();
});
equipmentVideo?.addEventListener("loadeddata",()=>{
 if(!equipmentVideo.videoWidth||!equipmentVideo.videoHeight)return;
 equipmentVideo.pause();equipmentCanvas.width=equipmentVideo.videoWidth;equipmentCanvas.height=equipmentVideo.videoHeight;
 equipmentFrameImage=null;equipmentFrameReady=true;resetEquipmentFrameDrafts();redrawEquipmentFrame();
 $("#equipment-annotation-save").disabled=false;
 $("#equipment-annotation-status").textContent="Fotograma listo. Pausa o avanza el video y selecciona el componente del arco para dibujar su caja y puntos de referencia.";
});
equipmentVideo?.addEventListener("seeked",()=>{
 equipmentFrameImage=null;
 if(!equipmentVideo.videoWidth||!equipmentVideo.videoHeight)return;
 equipmentCanvas.width=equipmentVideo.videoWidth;equipmentCanvas.height=equipmentVideo.videoHeight;equipmentFrameReady=true;resetEquipmentFrameDrafts();redrawEquipmentFrame();
 $("#equipment-annotation-save").disabled=false;
});
$("#equipment-video-sample")?.addEventListener("click",async()=>{
 const status=$("#equipment-video-sample-status"),button=$("#equipment-video-sample"),gallery=$("#equipment-video-sample-gallery");
 if(!equipmentVideo||!equipmentVideo.src||!Number.isFinite(equipmentVideo.duration)||equipmentVideo.duration<=0){status.textContent="Primero carga un video y espera a que aparezca su duración.";return;}
 button.disabled=true;gallery.replaceChildren();status.textContent="Extrayendo fotogramas localmente…";
 try{
  const interval=Number($("#equipment-video-sample-interval").value);
  equipmentSampleFrameUrls.forEach(url=>URL.revokeObjectURL(url));equipmentSampleFrameUrls=[];
  const result=await sampleLocalVideoFrames(equipmentVideo,{intervalSeconds:interval,maxFrames:120,maxDimension:1280,quality:.84,deduplicateSimilarFrames:$("#equipment-video-deduplicate")?.checked??false,duplicateThreshold:5,onProgress:progress=>{status.textContent="Extrayendo "+progress.completed+" de "+progress.total+" fotogramas…";}});
  for(const frame of result.frames){
   const url=URL.createObjectURL(frame.blob);equipmentSampleFrameUrls.push(url);const item=document.createElement("button");item.type="button";item.className="equipment-sampled-frame";item.title="Usar fotograma original "+(frame.index+1)+" en "+frame.timeSeconds.toFixed(2)+" s"+(frame.selectionReason?" · "+(frame.selectionReason==="visual-change"?"cambio visual":frame.selectionReason==="periodic-sample"?"muestra periódica":"primera muestra"):"");
   const image=document.createElement("img");image.src=url;image.alt="Fotograma "+(frame.index+1)+" a "+frame.timeSeconds.toFixed(2)+" segundos";
   const label=document.createElement("span");label.textContent=frame.timeSeconds.toFixed(2)+" s";item.append(image,label);
   item.addEventListener("click",()=>{const selected=new Image();selected.onload=()=>{equipmentFrameImage=selected;equipmentCanvas.width=frame.width;equipmentCanvas.height=frame.height;equipmentFrameReady=true;resetEquipmentFrameDrafts();redrawEquipmentFrame();$("#equipment-annotation-save").disabled=false;status.textContent="Fotograma "+frame.timeSeconds.toFixed(2)+" s seleccionado. Ya puedes etiquetar el componente.";};selected.src=url;});
   gallery.append(item);
  }
  const visualChanges=result.frames.filter(frame=>frame.selectionReason==="visual-change").length;const periodicSamples=result.frames.filter(frame=>frame.selectionReason==="periodic-sample").length;status.textContent=result.frames.length+" fotogramas seleccionados de "+result.sampledFrameCount+" muestreados"+(result.duplicateFrameCount?" · "+result.duplicateFrameCount+" similares omitidos":"")+(result.frames.some(frame=>frame.selectionReason)?" · "+visualChanges+" por cambio visual · "+periodicSamples+" periódicos":"")+". La comparación es visual, no reconoce poses ni componentes. Selecciona uno para etiquetar; todavía no se han guardado anotaciones.";
 }catch(error){status.textContent="No se pudieron extraer los fotogramas: "+error.message;}
 finally{button.disabled=false;}
});

equipmentVideo?.addEventListener("timeupdate",()=>{if(equipmentVideo.paused)redrawEquipmentFrame();});
equipmentVideo?.addEventListener("pause",()=>redrawEquipmentFrame());
equipmentCanvas?.addEventListener("pointerdown",event=>{
 if(!equipmentFrameReady||(!equipmentFrameImage&&!equipmentVideo.paused))return;
 equipmentActivePointerId=event.pointerId;try{equipmentCanvas.setPointerCapture(event.pointerId);}catch{}
 const point=equipmentFramePoint(event);
 if(equipmentPointMode){
  const name=$("#equipment-annotation-keypoint").value;
  equipmentKeypoints=equipmentKeypoints.filter(item=>item.name!==name);
  equipmentKeypoints.push({name,x:point.x/equipmentCanvas.width,y:point.y/equipmentCanvas.height,visibility:"visible"});
  saveEquipmentClassDraft();$("#equipment-annotation-point-count").textContent=equipmentKeypoints.length+" puntos clave";redrawEquipmentFrame();return;
 }
 if(equipmentEditingAnnotation){
  const radius=Math.max(14,equipmentCanvas.width/45),nearPoint=equipmentKeypoints.map((item,index)=>({item,index,distance:Math.hypot(item.x*equipmentCanvas.width-point.x,item.y*equipmentCanvas.height-point.y)})).sort((a,b)=>a.distance-b.distance)[0];
  if(nearPoint&&nearPoint.distance<=radius){equipmentEditGesture={type:"point",index:nearPoint.index};return;}
  const b=equipmentEditingAnnotation.objects[0].box,px=point.x/equipmentCanvas.width,py=point.y/equipmentCanvas.height;
  const corners=[["x1","y1"],["x2","y1"],["x1","y2"],["x2","y2"]].map(([x,y])=>({x,y,distance:Math.hypot((b[x]-px)*equipmentCanvas.width,(b[y]-py)*equipmentCanvas.height)})).sort((a,z)=>a.distance-z.distance);
  if(corners[0].distance<=radius){equipmentEditGesture={type:"resize",corner:corners[0].x+":"+corners[0].y,origin:{...b}};return;}
  if(px>=b.x1&&px<=b.x2&&py>=b.y1&&py<=b.y2){equipmentEditGesture={type:"box",origin:{...b},start:{x:px,y:py}};return;}
 }
 equipmentDragStart=point;equipmentDragCurrent=equipmentDragStart;redrawEquipmentFrame();
});
equipmentCanvas?.addEventListener("pointermove",event=>{
 if(equipmentActivePointerId!==null&&event.pointerId!==equipmentActivePointerId)return;
 const point=equipmentFramePoint(event);
 if(equipmentEditGesture){
  const g=equipmentEditGesture,px=point.x/equipmentCanvas.width,py=point.y/equipmentCanvas.height;
  if(g.type==="point"){equipmentKeypoints[g.index]={...equipmentKeypoints[g.index],x:px,y:py};}
  else if(g.type==="box"){const dx=px-g.start.x,dy=py-g.start.y,b=g.origin;equipmentEditingAnnotation.objects[0].box={x1:Math.max(0,Math.min(1,b.x1+dx)),y1:Math.max(0,Math.min(1,b.y1+dy)),x2:Math.max(0,Math.min(1,b.x2+dx)),y2:Math.max(0,Math.min(1,b.y2+dy))};}
  else if(g.type==="resize"){const [x,y]=g.corner.split(":"),b={...g.origin};b[x]=px;b[y]=py;equipmentEditingAnnotation.objects[0].box={x1:Math.max(0,Math.min(b.x1,b.x2)),y1:Math.max(0,Math.min(b.y1,b.y2)),x2:Math.min(1,Math.max(b.x1,b.x2)),y2:Math.min(1,Math.max(b.y1,b.y2))};}
  redrawEquipmentFrame();return;
 }
 if(!equipmentDragStart)return;equipmentDragCurrent=point;redrawEquipmentFrame();
});
const finishGesture=(event,commit=true)=>{
 if(equipmentActivePointerId!==null&&event&&event.pointerId!==equipmentActivePointerId)return;
 if(equipmentEditGesture)equipmentEditGesture=null;
 else if(equipmentDragStart&&equipmentDragCurrent&&commit){
  const x1=Math.min(equipmentDragStart.x,equipmentDragCurrent.x)/equipmentCanvas.width,y1=Math.min(equipmentDragStart.y,equipmentDragCurrent.y)/equipmentCanvas.height;
  const x2=Math.max(equipmentDragStart.x,equipmentDragCurrent.x)/equipmentCanvas.width,y2=Math.max(equipmentDragStart.y,equipmentDragCurrent.y)/equipmentCanvas.height;
  if(x2-x1>.002&&y2-y1>.002)equipmentDraftBox={x1,y1,x2,y2};
 }
 equipmentDragStart=equipmentDragCurrent=null;
 if(event&&equipmentCanvas.hasPointerCapture?.(event.pointerId)){try{equipmentCanvas.releasePointerCapture(event.pointerId);}catch{}}
 equipmentActivePointerId=null;saveEquipmentClassDraft();redrawEquipmentFrame();
 $("#equipment-annotation-point-count").textContent=equipmentKeypoints.length+" puntos clave";
};
equipmentCanvas?.addEventListener("pointerup",event=>finishGesture(event,true));
equipmentCanvas?.addEventListener("pointercancel",event=>finishGesture(event,false));
$("#equipment-annotation-clear")?.addEventListener("click",()=>{equipmentDraftBox=null;if(equipmentEditingAnnotation)equipmentEditingAnnotation.objects[0].box=null;equipmentDragStart=equipmentDragCurrent=null;saveEquipmentClassDraft();redrawEquipmentFrame();});
$("#equipment-annotation-point-mode")?.addEventListener("click",event=>{equipmentPointMode=!equipmentPointMode;event.currentTarget.textContent=equipmentPointMode?"Modo puntos activo · terminar":"Añadir puntos clave";$("#equipment-annotation-instructions").textContent=equipmentPointMode?"Toca la imagen para colocar el punto seleccionado. Cambia el nombre para añadir otro punto.":"Arrastra para dibujar la caja delimitadora del componente.";});
$("#equipment-annotation-clear-points")?.addEventListener("click",()=>{equipmentKeypoints=[];$("#equipment-annotation-point-count").textContent="0 puntos clave";redrawEquipmentFrame();});
$("#equipment-annotation-remove-point")?.addEventListener("click",()=>{const name=$("#equipment-annotation-keypoint").value;const before=equipmentKeypoints.length;equipmentKeypoints=equipmentKeypoints.filter(point=>point.name!==name);$("#equipment-annotation-point-count").textContent=equipmentKeypoints.length+" puntos clave";$("#equipment-annotation-status").textContent=before===equipmentKeypoints.length?"El punto seleccionado no existe en esta anotación.":"Se eliminó el punto "+name+".";redrawEquipmentFrame();});
$("#equipment-annotation-clear-points")?.addEventListener("click",()=>{equipmentKeypoints=[];$("#equipment-annotation-point-count").textContent="0 puntos clave";redrawEquipmentFrame();});
$("#equipment-auto-track")?.addEventListener("click",async()=>{
 const status=$("#equipment-annotation-status"),button=$("#equipment-auto-track"),className=$("#equipment-annotation-class").value;
 const seedBox=equipmentBoxNormalized()||(equipmentEditingAnnotation?equipmentEditingAnnotation.objects[0].box:null);
 if(!equipmentFrameReady||!equipmentVideo||!Number.isFinite(equipmentVideo.duration)||equipmentVideo.duration<=0||!seedBox||!equipmentKeypoints.length){
  status.textContent="Para el seguimiento automático avanzado, coloca una caja y al menos dos puntos de referencia. La anotación básica solo necesita la caja.";return;
 }
 if(equipmentEditingAnnotation){status.textContent="Guarda o cancela la edición actual antes de iniciar el seguimiento automático.";return;}
 const annotatorId=$("#equipment-annotation-name").value.trim();
 if(!annotatorId){status.textContent="Indica el ID del anotador antes de iniciar el seguimiento.";return;}
 const interval=Math.max(.1,Number($("#equipment-video-sample-interval").value)||.5),startTime=equipmentVideo.currentTime,duration=equipmentVideo.duration;
 const seedCanvas=document.createElement("canvas");seedCanvas.width=equipmentCanvas.width;seedCanvas.height=equipmentCanvas.height;
 seedCanvas.getContext("2d").drawImage(equipmentFrameImage||equipmentVideo,0,0,seedCanvas.width,seedCanvas.height);
 let tracker;
 try{tracker=new EquipmentTemplateTracker({templateCanvas:seedCanvas,box:seedBox});}
 catch(error){status.textContent="No se pudo iniciar el seguimiento: "+error.message;return;}
 const seedPoints=equipmentKeypoints.map(point=>({...point})),view=$("#equipment-annotation-view").value,partition=$("#equipment-annotation-partition").value;
 const sourceSequence=equipmentSourceSequence,sequenceId=sourceSequence?.id||"manual-video-"+selectedAthlete.id,frames=sourceSequence?.frames||[];
 const originalTime=startTime,created=[];button.disabled=true;
 const seekTo=time=>new Promise((resolve,reject)=>{
  const done=()=>{cleanup();resolve();},fail=()=>{cleanup();reject(new Error("No se pudo leer el fotograma en "+time.toFixed(2)+" s."));};
  const cleanup=()=>{equipmentVideo.removeEventListener("seeked",done);equipmentVideo.removeEventListener("error",fail);};
  equipmentVideo.addEventListener("seeked",done,{once:true});equipmentVideo.addEventListener("error",fail,{once:true});equipmentVideo.currentTime=time;
 });
 try{
  for(let time=startTime+interval;time<duration;time+=interval){
   await seekTo(Math.min(time,duration-.04));
   const frameCanvas=document.createElement("canvas");frameCanvas.width=equipmentVideo.videoWidth;frameCanvas.height=equipmentVideo.videoHeight;
   frameCanvas.getContext("2d").drawImage(equipmentVideo,0,0,frameCanvas.width,frameCanvas.height);
   const result=tracker.track(frameCanvas);
   if(!result.tracked){status.textContent="Seguimiento detenido en "+time.toFixed(2)+" s: similitud insuficiente ("+Math.round(result.confidence*100)+"%). Se guardaron "+created.length+" muestras como borrador.";break;}
   const translated=seedPoints.map(point=>({...point,x:Math.max(0,Math.min(1,point.x+result.translation.x)),y:Math.max(0,Math.min(1,point.y+result.translation.y))}));
   const timestampMs=Math.round(equipmentVideo.currentTime*1000),frameIndex=sourceSequence?findNearestSequenceFrameIndex(frames,timestampMs):null;
   const annotation=createEquipmentAnnotation({bow:selectedAthlete.bow,athleteId:selectedAthlete.id,sequenceId,frameIndex,timestampMs,view,
    image:{id:crypto.randomUUID(),width:frameCanvas.width,height:frameCanvas.height,assetDataUrl:frameCanvas.toDataURL("image/jpeg",.86)},
    annotatorId,status:"draft",objects:[{id:crypto.randomUUID(),class:className,box:result.box,keypoints:translated}]});
   annotation.datasetPartition=partition;annotation.tracking={method:result.method,confidence:result.confidence,seededFromHumanAnnotation:true};
   if(sourceSequence){const mapping=findNearestSequenceFrame(frames,timestampMs);annotation.frameMapping=mapping?{method:"nearest-pose-sample",deltaMs:mapping.deltaMs,relativePoseTimestampMs:mapping.relativeTimestampMs,reviewRequired:mapping.deltaMs>Math.max(100,(sourceSequence.sampleIntervalMs||100)*1.5)}:{method:"unavailable",deltaMs:null,relativePoseTimestampMs:null,reviewRequired:true};}
   await equipmentStore.put(annotation);created.push(annotation);
   status.textContent="Seguimiento automático de "+(EQUIPMENT_CLASS_LABELS[className]||className)+": "+created.length+" fotogramas rastreados · confianza "+Math.round(result.confidence*100)+"%. Etiquetas en borrador, requieren revisión.";
  }
  if(created.length){await renderEquipmentAnnotations();status.textContent="Seguimiento terminado: "+created.length+" muestras añadidas como borrador para "+(EQUIPMENT_CLASS_LABELS[className]||className)+". Revisa y aprueba cada una antes de entrenar.";}
  else if(equipmentVideo.currentTime>=duration-.1)status.textContent="El video no contiene más fotogramas para rastrear.";
 }catch(error){status.textContent="El seguimiento se detuvo: "+error.message+" · "+created.length+" muestras guardadas como borrador.";}
 finally{try{await seekTo(originalTime);}catch{}button.disabled=false;equipmentFrameImage=null;equipmentFrameReady=true;equipmentCanvas.width=equipmentVideo.videoWidth;equipmentCanvas.height=equipmentVideo.videoHeight;redrawEquipmentFrame();}
});
$("#equipment-annotation-save")?.addEventListener("click",async()=>{
 if(!selectedAthlete||!equipmentFrameReady||(!equipmentFrameImage&&!equipmentVideo.paused)||!equipmentStore)return;
 const box=equipmentBoxNormalized()||(equipmentEditingAnnotation?equipmentEditingAnnotation.objects[0].box:null),status=$("#equipment-annotation-status");
 if(!box||box.x2-box.x1<.003||box.y2-box.y1<.003){status.textContent="Dibuja una caja alrededor del componente.";return;}
 const className=$("#equipment-annotation-class").value,endpointStatus=equipmentEndpointStatus(className,equipmentKeypoints);
 if(!endpointStatus.valid){const labels={"upper-tip":"extremo superior","lower-tip":"extremo inferior","limb-root":"raíz de pala","arrow-nock":"nock de flecha","arrow-tip":"punta de flecha","upper-cam-axle":"eje de leva superior","cable-contact":"contacto de cable","cam-center":"centro de leva"};status.textContent="Faltan puntos obligatorios: "+endpointStatus.missing.map(name=>labels[name]||name).join(" y ")+". Marca cada extremo antes de guardar.";return;}
 const annotatorId=$("#equipment-annotation-name").value.trim();if(!annotatorId){status.textContent="Indica el ID del anotador antes de guardar.";return;}
 
 try{
  let annotation;
  if(equipmentEditingAnnotation){
   const original=equipmentEditingAnnotation,object=original.objects[0];
   annotation={...original,view:$("#equipment-annotation-view").value,datasetPartition:$("#equipment-annotation-partition").value,
    objects:original.objects.map((item,index)=>index===0?{...item,class:$("#equipment-annotation-class").value,box,keypoints:equipmentKeypoints.map(point=>({...point}))}:item),
    review:{...original.review,annotatorId,status:"draft",updatedAt:new Date().toISOString(),revision:(original.review.revision||0)+1}};
  }else{
   const imageCanvas=document.createElement("canvas");imageCanvas.width=equipmentCanvas.width;imageCanvas.height=equipmentCanvas.height;imageCanvas.getContext("2d").drawImage(equipmentFrameImage||equipmentVideo,0,0,imageCanvas.width,imageCanvas.height);
   const timestampMs=Math.round(equipmentVideo.currentTime*1000);
   const sequenceFrames=equipmentSourceSequence?.frames||[];
   const frameMapping=equipmentSourceSequence?findNearestSequenceFrame(sequenceFrames,timestampMs):null;
    const frameIndex=frameMapping?.index??null;
   const linkedSequenceId=equipmentSourceSequence?.id||"manual-video-"+selectedAthlete.id;
   annotation=createEquipmentAnnotation({bow:selectedAthlete.bow,athleteId:selectedAthlete.id,sequenceId:linkedSequenceId,frameIndex,timestampMs,view:$("#equipment-annotation-view").value,
    image:{id:crypto.randomUUID(),width:imageCanvas.width,height:imageCanvas.height,assetDataUrl:imageCanvas.toDataURL("image/jpeg",.92)},annotatorId,status:"draft",
    objects:[{id:crypto.randomUUID(),class:$("#equipment-annotation-class").value,box,keypoints:equipmentKeypoints.map(point=>({...point}))}]});
   annotation.datasetPartition=$("#equipment-annotation-partition").value;
    if(equipmentSourceSequence)annotation.frameMapping=frameMapping?{method:"nearest-pose-sample",deltaMs:frameMapping.deltaMs,relativePoseTimestampMs:frameMapping.relativeTimestampMs,reviewRequired:frameMapping.deltaMs>Math.max(100,(equipmentSourceSequence.sampleIntervalMs||100)*1.5)}:{method:"unavailable",deltaMs:null,relativePoseTimestampMs:null,reviewRequired:true};
  }
  await equipmentStore.put(annotation);equipmentEditingAnnotation=null;equipmentFrameImage=null;equipmentDragStart=equipmentDragCurrent=null;equipmentKeypoints=[];$("#equipment-annotation-point-count").textContent="0 puntos clave";redrawEquipmentFrame();await renderEquipmentAnnotations();
  status.textContent="Anotación guardada como borrador. La versión editada debe aprobarse nuevamente.";
 }catch(error){status.textContent="No se pudo guardar: "+error.message;}
});

$("#equipment-annotation-audit")?.addEventListener("click",async()=>{
 if(!selectedAthlete)return;
 const reportRoot=$("#equipment-annotation-audit-report"),status=$("#equipment-annotation-status");
 try{
  const store=new EquipmentAnnotationStore(selectedAthlete.bow),rows=await store.list(selectedAthlete.id);
  const report=auditEquipmentDataset(rows,{bow:selectedAthlete.bow});
  reportRoot.replaceChildren();
  const heading=document.createElement("strong");heading.textContent="Estado del conjunto: "+({blocked:"Bloqueado",empty:"Vacío","needs-curation":"Necesita curación","needs-data-volume-review":"Revisar volumen y diversidad"}[report.trainingReadiness]||report.trainingReadiness);reportRoot.append(heading);
  const summary=document.createElement("p");summary.textContent="Aprobadas: "+report.approvedAnnotationCount+" · Inválidas: "+report.invalidAnnotationCount+" · Entrenamiento: "+report.partitionCounts.train+" · Validación: "+report.partitionCounts.validation+" · Prueba: "+report.partitionCounts.test+" · Sin partición: "+report.partitionCounts.unassigned;reportRoot.append(summary);
  const missing=document.createElement("p");missing.textContent="Clases sin muestras aprobadas: "+(report.missingTrainingClasses.length?report.missingTrainingClasses.map(key=>EQUIPMENT_CLASS_LABELS[key]||key).join(", "):"ninguna");reportRoot.append(missing);
  const leakage=document.createElement("p");leakage.textContent="Cruces de arquero entre particiones: "+(report.partitionLeakage.length?report.partitionLeakage.map(item=>item.athleteId+" ("+item.partitions.join("/")+")").join(", "):"ninguno detectado");reportRoot.append(leakage);
  const balance=report.classBalance;
  const balanceTitle=document.createElement("strong");balanceTitle.textContent="Equilibrio de clases y cobertura visual";reportRoot.append(balanceTitle);
  const balanceSummary=document.createElement("p");balanceSummary.textContent="Clases con muestras: "+balance.classesWithApprovedObjects+"/"+balance.classCount+" · sin muestras: "+balance.classesWithoutApprovedObjects+" · objetos aprobados por clase (mín./mediana/máx.): "+balance.minApprovedObjects+"/"+(balance.medianApprovedObjects??"sin dato")+"/"+balance.maxApprovedObjects+" · relación máx./mín.: "+(balance.maxToMinRatio===null?"no calculable":balance.maxToMinRatio+"×")+".";reportRoot.append(balanceSummary);
  const coverageViewSummary=document.createElement("p");coverageViewSummary.textContent="Cobertura global por vista (anotaciones aprobadas): "+report.viewCoverage.expectedViews.map(view=>view+": "+report.viewCoverage.counts[view]).join(" · ")+". Vistas sin muestras: "+(report.viewCoverage.missingViews.join(", ")||"ninguna")+". Estos conteos no prueban diversidad real de encuadre.";reportRoot.append(coverageViewSummary);
  const table=document.createElement("ul");
  for(const [key,stat] of Object.entries(report.classes)){if(!stat.totalObjects)continue;const item=document.createElement("li");item.textContent=(EQUIPMENT_CLASS_LABELS[key]||key)+": "+stat.approvedObjects+" objetos aprobados en "+stat.approvedAnnotations+" anotaciones · "+stat.athleteCount+" arqueros · "+stat.sequenceCount+" sesiones/secuencias · vistas: "+(stat.viewCoverage.join(", ")||"sin dato")+" · conteo por vista: "+Object.entries(stat.viewCounts).map(([view,count])=>view+" "+count).join(", ")+" · objetos por arquero: "+Object.entries(stat.athleteObjectCounts).map(([athlete,count])=>athlete+" "+count).join(", ")+" · objetos por sesión: "+Object.entries(stat.sequenceObjectCounts).map(([sequence,count])=>sequence+" "+count).join(", ");table.append(item);}
  reportRoot.append(table);
  const annotationQuality=report.annotationQualityAudit;
  const annotationQualityTitle=document.createElement("strong");annotationQualityTitle.textContent="Calidad estructural de anotaciones";reportRoot.append(annotationQualityTitle);
  const annotationQualitySummary=document.createElement("p");annotationQualitySummary.textContent="Listas para entrenamiento: "+annotationQuality.readyCount+" · Requieren revisión: "+annotationQuality.reviewRequiredCount+" · Bloqueadas por errores estructurales: "+annotationQuality.blockedCount+".";reportRoot.append(annotationQualitySummary);
  const warningLabels={"missing-required-equipment-endpoints":"Puntos extremos obligatorios ausentes","keypoint-outside-object-box":"Puntos fuera de la caja","occlusion-with-visible-keypoints":"Oclusión contradictoria"};
  const warningSummary=document.createElement("p");const warningEntries=Object.entries(annotationQuality.warningCounts);warningSummary.textContent="Alertas: "+(warningEntries.length?warningEntries.map(([key,count])=>(warningLabels[key]||key)+": "+count).join(" · "):"ninguna");reportRoot.append(warningSummary);
  const geometryAudit=annotationQuality.geometryAudit;
  const geometrySummary=document.createElement("p");geometrySummary.textContent="Posibles etiquetas duplicadas por cajas casi coincidentes de la misma clase (IoU ≥ 0,90): "+geometryAudit.duplicateLikeOverlapCount+".";reportRoot.append(geometrySummary);
  const geometryNote=document.createElement("p");geometryNote.className="muted";geometryNote.textContent="Estos casos son alertas para revisión, no eliminaciones automáticas. La superposición entre clases distintas no se marca porque puede ser normal (por ejemplo, cable sobre pala).";reportRoot.append(geometryNote);
  if(geometryAudit.duplicateLikeOverlaps.length){const geometryList=document.createElement("ul");for(const item of geometryAudit.duplicateLikeOverlaps.slice(0,20)){const li=document.createElement("li");li.textContent=item.class+" · "+item.firstObjectId+" / "+item.secondObjectId+" · IoU "+item.iou;geometryList.append(li);}reportRoot.append(geometryList);}
  const temporal=report.temporalMappingAudit;
  const temporalSummary=document.createElement("p");temporalSummary.textContent="Correspondencia temporal: "+temporal.mappedCount+" anotaciones vinculadas · "+temporal.reviewPendingCount+" revisiones pendientes · "+temporal.reviewedCount+" confirmadas · "+temporal.unavailableCount+" sin correspondencia · desfase mediano "+(temporal.deltaMedianMs===null?"sin dato":temporal.deltaMedianMs+" ms")+".";reportRoot.append(temporalSummary);
  const sequenceIds=[...new Set(rows.map(row=>row.sequenceId).filter(Boolean))],sequenceAudits=[];
   for(const sequenceId of sequenceIds){
    const [sequence,video]=await Promise.all([db.get("poseSequences",sequenceId),db.get("sequenceVideos",sequenceId)]);
    if(!sequence){sequenceAudits.push({sequenceId,missingSequence:true});continue;}
    const interval=Number.isFinite(sequence.sampleIntervalMs)&&sequence.sampleIntervalMs>0?sequence.sampleIntervalMs:100;
    let verifiedVideo=video||null;
    if(video?.blob instanceof Blob&&video.blob.size>0&&globalThis.crypto?.subtle){
     try{
      const digest=await crypto.subtle.digest("SHA-256",await video.blob.arrayBuffer());
      const actualHash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
      verifiedVideo={...video,videoSha256:actualHash};
     }catch(error){console.warn("No se pudo verificar SHA-256 del video "+sequenceId,error);}
    }
    sequenceAudits.push(auditSequenceIntegrity(sequence,{videoRecord:verifiedVideo,gapThresholdMs:interval*2.5}));
   }
   const sequenceTitle=document.createElement("strong");sequenceTitle.textContent="Integridad de secuencias de video y pose";reportRoot.append(sequenceTitle);
   const sequenceSummary=document.createElement("p");sequenceSummary.textContent="Secuencias auditadas: "+sequenceAudits.length+" · Sin registro de secuencia: "+sequenceAudits.filter(item=>item.missingSequence).length+" · Tiempos inválidos: "+sequenceAudits.reduce((n,item)=>n+(item.invalidTimestampCount||0),0)+" · Tiempos repetidos: "+sequenceAudits.reduce((n,item)=>n+(item.duplicateTimestampCount||0),0)+" · Orden temporal no creciente: "+sequenceAudits.reduce((n,item)=>n+(item.nonIncreasingCount||0),0)+" · Saltos grandes: "+sequenceAudits.reduce((n,item)=>n+(item.largeGapCount||0),0)+" · Conteo de frames discordante: "+sequenceAudits.filter(item=>item.sampleCountMismatch).length+" · Duración discordante (>50 ms): "+sequenceAudits.filter(item=>item.issues?.includes("video-duration-mismatch")).length+" · Hash discordante tras verificación disponible: "+sequenceAudits.filter(item=>item.hashStatus==="mismatch").length+" · Registro de video ausente: "+sequenceAudits.filter(item=>item.videoRecordPresent===false).length+" · Archivo vacío/no disponible: "+sequenceAudits.filter(item=>item.videoRecordPresent&& !item.videoBlobPresent).length+".";reportRoot.append(sequenceSummary);
   const sequenceNote=document.createElement("p");sequenceNote.className="muted";sequenceNote.textContent="Un salto grande se define aquí como más de 2,5 veces el intervalo de muestreo declarado (o 100 ms si no está disponible). Es una señal de revisión, no un criterio universal de descarte. Cuando el navegador permite leer el Blob y usar Web Crypto, se recalcula SHA-256; si no, el hash queda sin verificar.";reportRoot.append(sequenceNote);
   const quality=report.imageQuality,area=quality.boxAreaSummary;
  const qualityTitle=document.createElement("strong");qualityTitle.textContent="Calidad de imágenes y cajas (estadística descriptiva)";reportRoot.append(qualityTitle);
  const qualitySummary=document.createElement("p");qualitySummary.textContent="Imágenes con dimensiones válidas: "+quality.dimensionCount+" · Imágenes sin bytes exportables: "+quality.missingImageBytesCount+" · Grupos de contenido idéntico: "+quality.exactDuplicateContentGroups.length;reportRoot.append(qualitySummary);
  const areaSummary=document.createElement("p");areaSummary.textContent="Área de cajas normalizada: "+area.count+" · mínima: "+(area.min??"sin dato")+" · mediana: "+(area.median??"sin dato")+" · máxima: "+(area.max??"sin dato")+". Bandas: <1% "+area.distribution.under1Percent+", 1–5% "+area.distribution.oneToFivePercent+", 5–20% "+area.distribution.fiveToTwentyPercent+", ≥20% "+area.distribution.twentyPercentOrMore+".";reportRoot.append(areaSummary);
  const qualityNote=document.createElement("p");qualityNote.className="muted";qualityNote.textContent="Las bandas de área son descriptivas, no umbrales de descarte. Los duplicados detectados son bytes idénticos; imágenes visualmente parecidas requieren revisión perceptual.";reportRoot.append(qualityNote);
  const small=quality.smallObjectAudit;
  const coverageSmallTitle=document.createElement("strong");coverageSmallTitle.textContent="Tamaño de objetos en píxeles (lado menor de la caja)";reportRoot.append(coverageSmallTitle);
  const coverageSmallSummary=document.createElement("p");coverageSmallSummary.textContent="Objetos medibles: "+small.measuredObjectCount+" · menores de 8 px: "+small.bands.under8px+" · 8–16 px: "+small.bands.from8To16px+" · 16–32 px: "+small.bands.from16To32px+" · 32 px o más: "+small.bands.atLeast32px+".";reportRoot.append(coverageSmallSummary);
  const coverageSmallNote=document.createElement("p");coverageSmallNote.className="muted";coverageSmallNote.textContent="Estos rangos son alertas descriptivas, no límites universales de detección ni motivos automáticos para eliminar anotaciones.";reportRoot.append(coverageSmallNote);
  const coverageClassBalanceReport=report.classBalance;
  const coverageClassBalanceTitle=document.createElement("strong");coverageClassBalanceTitle.textContent="Equilibrio de clases y cobertura de vistas";reportRoot.append(coverageClassBalanceTitle);
  const coverageClassBalanceSummary=document.createElement("p");coverageClassBalanceSummary.textContent="Clases con objetos aprobados: "+coverageClassBalanceReport.classesWithApprovedObjects+"/"+coverageClassBalanceReport.classCount+" · sin objetos aprobados: "+coverageClassBalanceReport.classesWithoutApprovedObjects+" · mínimo/mediana/máximo por clase: "+coverageClassBalanceReport.minApprovedObjects+"/"+(coverageClassBalanceReport.medianApprovedObjects??"sin dato")+"/"+coverageClassBalanceReport.maxApprovedObjects+".";reportRoot.append(coverageClassBalanceSummary);
  const coverageViewSummary=document.createElement("p");coverageViewSummary.textContent="Cobertura global de anotaciones aprobadas: "+report.viewCoverage.expectedViews.map(view=>view+": "+report.viewCoverage.counts[view]).join(" · ")+". Sesiones arquero-grabación representadas: "+report.athleteSessionStats.length+".";reportRoot.append(coverageViewSummary);
  const coveragePerClassSummary=document.createElement("p");const gaps=Object.entries(report.perClassViewCoverage).filter(([,item])=>item.missingViews.length).map(([name,item])=>name+": faltan "+item.missingViews.join(", "));coveragePerClassSummary.textContent=gaps.length?"Clases con vistas pendientes: "+gaps.slice(0,12).join(" · ")+(gaps.length>12?" · …":""):"Todas las clases con muestras cubren las cuatro vistas registradas.";reportRoot.append(coveragePerClassSummary);
  status.textContent="Auditoría local terminada. No certifica calidad visual ni rendimiento del futuro detector.";
 }catch(error){status.textContent="No se pudo auditar el conjunto: "+error.message;}
});
$("#equipment-annotation-export")?.addEventListener("click",async()=>{
 if(!selectedAthlete||!equipmentStore)return;
 try{
  const rows=await equipmentStore.list(selectedAthlete.id);
  const sequenceIds=[...new Set(rows.map(row=>row.sequenceId).filter(Boolean))];
  const sourceVideos=[];
  for(const sequenceId of sequenceIds){
   const [sequence,video]=await Promise.all([db.get("poseSequences",sequenceId),db.get("sequenceVideos",sequenceId)]);
   if(!sequence||!video||sequence.athleteId!==selectedAthlete.id||video.athleteId!==selectedAthlete.id)continue;
   const videoHash=video.videoSha256;
   if(typeof videoHash!=="string"||!/^[a-f0-9]{64}$/i.test(videoHash))continue;
   if(sequence.videoSha256!=null&&(typeof sequence.videoSha256!=="string"||!/^[a-f0-9]{64}$/i.test(sequence.videoSha256)||sequence.videoSha256.toLowerCase()!==videoHash.toLowerCase()))continue;
   sourceVideos.push({sequenceId,athleteId:video.athleteId,videoSha256:videoHash,mimeType:video.mimeType||null,size:video.size,durationMs:video.durationMs});
  }
  const payload=buildEquipmentQuarantinePackage(rows,{bow:selectedAthlete.bow,sourceVideos});
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json;charset=utf-8"}),url=URL.createObjectURL(blob),link=document.createElement("a");
  link.href=url;link.download="arqueria-equipment-"+selectedAthlete.bow+"-quarantine.json";document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
  $("#equipment-annotation-status").textContent="Paquete de cuarentena preparado: "+payload.manifest.annotationCount+" etiquetas aprobadas, "+payload.manifest.assetCount+" imágenes incluidas, "+payload.manifest.sourceVideoCount+" videos fuente verificados y "+payload.manifest.missingSourceVideoCount+" anotaciones sin trazabilidad de video.";
 }catch(error){$("#equipment-annotation-status").textContent="No se pudo exportar: "+error.message;}
});

try {
  await db.open();
  await renderAthletes();
} catch (error) {
  console.error(error);
  toast("No se pudo iniciar el almacenamiento local");
}


async function renderSyncStatus(){
 const root=$("#sync-status-content");if(!root)return;
 const status=await db.getSyncStatus();root.replaceChildren();
 const local=document.createElement("div");local.className="sync-status-local";
 const localTitle=document.createElement("strong");localTitle.textContent="Este dispositivo";
 const localId=document.createElement("code");localId.textContent=status.deviceId;
 const localMeta=document.createElement("p");localMeta.textContent="Último cambio registrado: "+status.lastChangeId+" · Eventos en historial: "+status.journalEventCount;
 local.append(localTitle,localId,localMeta);root.append(local);
 const counts=document.createElement("div");counts.className="sync-status-counts";
 for(const [store,count] of Object.entries(status.countsByStore)){const item=document.createElement("span");item.textContent=store+": "+count;counts.append(item);}
 root.append(counts);
 const sourcesTitle=document.createElement("h4");sourcesTitle.textContent="Dispositivos de origen recibidos";root.append(sourcesTitle);
 if(!status.sources.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="Todavía no se ha importado ningún paquete incremental de otro dispositivo.";root.append(empty);}
 for(const source of status.sources){
  const card=document.createElement("article");card.className="sync-source-card";
  const id=document.createElement("code");id.textContent=source.deviceId;
  const cursor=document.createElement("strong");cursor.textContent="Cursor recibido: "+source.lastChangeId;
  const date=document.createElement("p");date.className="muted";const parsed=Date.parse(source.lastSyncAt||"");date.textContent=Number.isFinite(parsed)?"Última importación: "+new Date(parsed).toLocaleString():"Fecha de importación no disponible";
  card.append(id,cursor,date);root.append(card);
 }
 const conflicts=document.createElement("p");conflicts.className="sync-status-conflicts";conflicts.textContent="Conflictos pendientes de resolver: "+status.unresolvedConflictCount;root.append(conflicts);
}
$("#refresh-sync-status")?.addEventListener("click",async event=>{
 const button=event.currentTarget;button.disabled=true;
 try{await renderSyncStatus();}catch(error){toast("No se pudo actualizar el estado: "+error.message);}
 finally{button.disabled=false;}
});
async function renderSyncConflictHistory(){
 const list=$("#sync-conflict-history-list"),empty=$("#sync-conflict-history-empty");if(!list||!empty)return;
 const rows=(await db.listSyncConflictHistory()).filter(row=>row.status==="resolved");
 list.replaceChildren();empty.hidden=rows.length>0;
 for(const conflict of rows){
  const card=document.createElement("article");card.className="sync-conflict-card";
  const heading=document.createElement("h4");heading.textContent="Resuelto · "+conflict.store+" · "+conflict.entityId;
  const details=document.createElement("p");details.className="muted";
  details.textContent=(conflict.resolution==="accept-remote"?"Se aceptó la versión recibida":"Se conservó la versión local")+" · "+new Date(conflict.resolvedAt||conflict.detectedAt).toLocaleString();
  card.append(heading,details);
  if(conflict.store==="sequenceVideos"){
   const actions=document.createElement("div");actions.className="sync-conflict-actions";
   for(const [version,label] of [["local","Descargar versión local"],["remote","Descargar versión recibida"]]){
    const blob=version==="local"?conflict.localSnapshot?.blob:conflict.incoming?.record?.blob;
    if(!(blob instanceof Blob)||!blob.size)continue;
    const button=document.createElement("button");button.type="button";button.className="button button-secondary";
    button.textContent=label;button.dataset.downloadConflict=String(conflict.conflictId);button.dataset.videoVersion=version;actions.append(button);
   }
   if(actions.childElementCount)card.append(actions);
  }
  list.append(card);
 }
}
async function renderSyncConflicts(){
 const list=$("#sync-conflicts-list"),empty=$("#sync-conflicts-empty");if(!list||!empty)return;
 const conflicts=await db.listSyncConflicts();
 await renderSyncConflictHistory();list.replaceChildren();empty.hidden=conflicts.length>0;
 for(const conflict of conflicts){
  const card=document.createElement("article");card.className="sync-conflict-card";
  const heading=document.createElement("h4");heading.textContent=(conflict.operation==="delete"?"Eliminación recibida":"Versiones diferentes")+" · "+conflict.store;
  const details=document.createElement("p");details.textContent="Registro: "+conflict.entityId+" · Dispositivo origen: "+conflict.sourceDeviceId+" · Motivo: "+(conflict.reason==="local-record-exists"?"el registro local existe": "el registro local tiene contenido diferente")+".";
  const incoming=document.createElement("p");const record=conflict.incoming?.record;const preview=record?(record.name||record.title||record.athleteName||"Registro recibido"):"El origen solicita eliminar este registro.";incoming.textContent="Versión recibida: "+preview;
  const actions=document.createElement("div");actions.className="sync-conflict-actions";
  if(conflict.store==="sequenceVideos"&&conflict.localSnapshot?.blob instanceof Blob&&record?.blob instanceof Blob){
   const note=document.createElement("p");note.className="muted";note.textContent="Las dos versiones del video están preservadas. Descarga cualquiera antes de resolver el conflicto.";
   const localDownload=document.createElement("button");localDownload.type="button";localDownload.className="button button-secondary";localDownload.textContent="Descargar video local";localDownload.dataset.downloadConflict=String(conflict.conflictId);localDownload.dataset.videoVersion="local";
   const remoteDownload=document.createElement("button");remoteDownload.type="button";remoteDownload.className="button button-secondary";remoteDownload.textContent="Descargar video recibido";remoteDownload.dataset.downloadConflict=String(conflict.conflictId);remoteDownload.dataset.videoVersion="remote";
   actions.append(note,localDownload,remoteDownload);
  }
  const keep=document.createElement("button");keep.type="button";keep.className="button button-secondary";keep.textContent="Conservar versión local";keep.dataset.conflictId=String(conflict.conflictId);keep.dataset.resolution="keep-local";
  const accept=document.createElement("button");accept.type="button";accept.className="button button-primary";accept.textContent=conflict.operation==="delete"?"Aceptar eliminación":"Aceptar versión recibida";accept.dataset.conflictId=String(conflict.conflictId);accept.dataset.resolution="accept-remote";
  actions.append(keep,accept);card.append(heading,details,incoming,actions);list.append(card);
 }
}
$("#sync-conflicts-list")?.addEventListener("click",async event=>{
 const downloadButton=event.target.closest("button[data-download-conflict]");
 if(downloadButton){
  downloadButton.disabled=true;
  try{
   const conflict=await db.getSyncConflict(Number(downloadButton.dataset.downloadConflict));
   const blob=downloadButton.dataset.videoVersion==="local"?conflict?.localSnapshot?.blob:conflict?.incoming?.record?.blob;
   if(!(blob instanceof Blob)||!blob.size)throw new Error("La versión de video no está disponible.");
   const url=URL.createObjectURL(blob),link=document.createElement("a");
   link.href=url;link.download="arqueria-conflicto-"+conflict.entityId+"-"+downloadButton.dataset.videoVersion+".mp4";
   document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(error){toast("No se pudo descargar el video: "+error.message);}
  finally{downloadButton.disabled=false;}
  return;
 }
 const button=event.target.closest("button[data-conflict-id]");if(!button)return;
 const id=Number(button.dataset.conflictId),resolution=button.dataset.resolution;
 if(resolution==="accept-remote"&&!confirm("Esta acción reemplazará o eliminará el registro local en conflicto. ¿Confirmas?"))return;
 button.disabled=true;
 try{await db.resolveSyncConflict(id,resolution);await renderSyncConflicts();await renderSyncStatus();if(selectedAthlete)await renderAthleteData();await renderAthletes();toast(resolution==="keep-local"?"Se conservó la versión local.":"Se aceptó la versión recibida.");}
 catch(error){button.disabled=false;toast("No se pudo resolver el conflicto: "+error.message);}
});
$("#export-sync-delta").addEventListener("click",async()=>{const cursorInput=$("#sync-delta-cursor"),status=$("#sync-delta-status");const cursor=Number(cursorInput.value);if(!Number.isSafeInteger(cursor)||cursor<0){toast("El cursor debe ser un entero no negativo.");return;}try{const delta=await db.exportChangesSince(cursor);const blob=new Blob([JSON.stringify(delta,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=`arqueria-vision-delta-${delta.deviceId}-${delta.cursor.through}.json`;a.click();URL.revokeObjectURL(url);if(status)status.textContent="Cambios exportados: "+(Object.values(delta.upserts).reduce((n,rows)=>n+rows.length,0)+delta.deletes.length)+" · cursor anterior: "+delta.cursor.after+" · nuevo cursor: "+delta.cursor.through+". Guarda el nuevo cursor para la siguiente exportación de este dispositivo.";}catch(error){if(status)status.textContent="No se pudo exportar el delta: "+error.message;toast("Error al exportar cambios: "+error.message);}});
$("#import-sync-delta-button").addEventListener("click",()=>$("#import-sync-delta-file").click());
$("#import-sync-delta-file").addEventListener("change",async e=>{const file=e.target.files?.[0];if(!file)return;const status=$("#sync-import-status");try{const delta=JSON.parse(await file.text());if(!delta||delta.format!=="arqueria-vision-sync-delta")throw new Error("Selecciona un paquete incremental de Arquería Visión.");await shutdownCamera(true);const result=await db.importSyncDelta(delta);const summary=result.alreadyApplied?"Este paquete ya había sido aplicado.":"Agregados: "+result.addedCount+" · sin cambios: "+result.unchangedCount+" · conflictos: "+result.conflictCount+". Cursor del origen: "+result.lastChangeId+".";if(status)status.textContent=summary+(result.conflictCount?" Los conflictos se guardaron localmente y no se sobrescribieron datos.":"");if(!result.alreadyApplied){await renderAthletes();if(selectedAthlete)await renderAthleteData();}await renderSyncConflicts();await renderSyncStatus();toast(result.conflictCount?"Cambios importados con conflictos protegidos.":"Cambios incrementales importados.");}catch(err){if(status)status.textContent="No se pudo importar el paquete: "+err.message;toast("Error al importar cambios: "+err.message);}finally{e.target.value="";}});
$("#export-backup").addEventListener("click",async()=>{const button=$("#export-backup");button.disabled=true;try{const data=await db.exportData(progress=>{button.textContent="Incluyendo videos "+progress.completed+"/"+progress.total+"…";});const json=JSON.stringify(data,null,2);const blob=new Blob([json],{type:"application/json;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=`arqueria-vision-backup-${new Date().toISOString().slice(0,10)}.json`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);const count=data.manifest.videoCount,mb=(data.manifest.totalVideoBytes/1048576).toFixed(1);toast("Copia exportada: "+count+" videos incluidos ("+mb+" MB de video).");}catch(e){toast("No se pudo exportar la copia completa: "+e.message);}finally{button.disabled=false;button.textContent="Exportar copia JSON";}});
$("#import-backup-button").addEventListener("click",()=>$("#import-backup-file").click());
$("#import-merge-backup-button").addEventListener("click",()=>$("#import-merge-backup-file").click());
$("#import-recovered-videos-button").addEventListener("click",()=>$("#import-recovered-videos-file").click());
$("#import-recovered-videos-file").addEventListener("change",async e=>{
 const files=[...(e.target.files||[])];if(!files.length)return;
 const status=$("#backup-merge-status");const button=$("#import-recovered-videos-button");button.disabled=true;
 try{
  const result=await db.importRecoveredVideoFiles(files,progress=>{
   if(status)status.textContent="Verificando videos por SHA-256: "+progress.imported+" guardados · "+progress.skipped+" ya existentes · "+progress.total+" seleccionados. Último: "+progress.file;
  });
  if(status)status.textContent="Recuperación de videos terminada: "+result.imported+" importados · "+result.skipped+" ya existentes · "+result.total+" archivos verificados.";
  toast("Videos recuperados y verificados: "+result.imported+".");
  if(selectedAthlete)await renderAthleteData();
 }catch(err){if(status)status.textContent="Recuperación detenida: "+err.message+" Los videos anteriores ya verificados permanecen guardados.";toast("No se pudo completar la recuperación: "+err.message);}
 finally{button.disabled=false;e.target.value="";}
});

$("#import-merge-backup-file").addEventListener("change",async e=>{const file=e.target.files?.[0];if(!file)return;const status=$("#backup-merge-status");try{const backup=JSON.parse(await file.text());db.validateBackup(backup);const videoCount=backup.data.sequenceVideos?.length||0;if(status)status.textContent="Verificando e importando "+videoCount+" videos de la copia…";await shutdownCamera(true);const result=await db.mergeData(backup);await renderAthletes();if(selectedAthlete)await renderAthleteData();const summary="Registros agregados: "+result.addedCount+" · ya existentes: "+result.unchangedCount+" · conflictos sin sobrescribir: "+result.conflictCount+" · videos en la copia: "+videoCount+".";if(status)status.textContent=summary+(result.conflicts.length?" Conflictos: "+result.conflicts.slice(0,8).map(x=>x.store+"/"+x.id).join(", ")+(result.conflicts.length>8?" …":""):"");toast(result.conflictCount?"Datos combinados; revisa los conflictos.":"Datos y "+videoCount+" videos combinados correctamente.");}catch(err){if(status)status.textContent="No se pudo combinar la copia: "+err.message;toast("No se pudo combinar: "+err.message);}finally{e.target.value="";}});
$("#import-backup-file").addEventListener("change",async e=>{const file=e.target.files?.[0];if(!file)return;try{const backup=JSON.parse(await file.text());db.validateBackup(backup);const videoCount=backup.data.sequenceVideos?.length||0;if(!confirm("Se reemplazarán todos los datos actuales de este dispositivo. Se restaurarán "+videoCount+" videos incluidos en la copia. ¿Deseas continuar?"))return;await shutdownCamera(false);await db.restoreData(backup);selectedAthlete=null;activeSession=null;$("#workspace").classList.add("hidden");await renderAthletes();toast("Copia restaurada: "+videoCount+" videos recuperados.");}catch(err){toast("No se pudo restaurar: "+err.message);}finally{e.target.value="";}});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&cameraCoach)shutdownCamera(true);});
window.addEventListener("pagehide",()=>{if(cameraCoach)shutdownCamera(false);});

renderSyncConflicts().catch(error=>console.warn("No se pudieron cargar conflictos de sincronización:",error));
renderSyncStatus().catch(error=>console.warn("No se pudo cargar el estado de sincronización:",error));
