import { db } from "./db.js";
import { CameraPoseCoach } from "./camera.js";

const $ = (selector) => document.querySelector(selector);
const uuid = () => crypto.randomUUID();
const dateLabel = (value) => new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
let selectedAthlete = null;
let activeSession = null;
let deferredInstallPrompt = null;
let cameraCoach = null;
let activeCameraView = null;
const CAMERA_VIEWS = {
 "lateral-left": {label:"Lateral izquierda",hint:"Observa alineación corporal, codo, muñeca de anclaje, cabeza y relación muñeca-ojo."},
 "lateral-right": {label:"Lateral derecha",hint:"Observa los mismos parámetros desde el lado contrario; la interpretación depende de la lateralidad del arquero."},
 superior: {label:"Superior",hint:"Observa orientación del tronco, línea de hombros y desviaciones laterales. Instala la cámara elevada y firmemente asegurada."},
 frontal: {label:"Frontal",hint:"Observa simetría de hombros, inclinación, posición de codos, cabeza y desplazamientos laterales."}
};
function selectedCameraView(){return $("#camera-view")?.value||"lateral-left";}
$("#camera-view").addEventListener("change",()=>{const view=CAMERA_VIEWS[selectedCameraView()];$("#camera-view-hint").textContent=view.hint;if(cameraCoach){toast("Detén la cámara antes de cambiar la perspectiva.");}});

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("show");
  window.setTimeout(() => node.classList.remove("show"), 2600);
}

async function shutdownCamera(saveRecording=true){
 if(!cameraCoach)return;
 if(cameraCoach.recording&&saveRecording&&selectedAthlete&&activeSession){try{await savePoseSequence(cameraCoach.stopRecording());}catch(e){console.warn("No se pudo guardar la secuencia:",e);}}
 else if(cameraCoach.recording)cameraCoach.stopRecording();
 await cameraCoach.dispose();cameraCoach=null;activeCameraView=null;$("#camera-view").disabled=false;
 $("#camera-start").classList.remove("hidden");$("#camera-start").disabled=false;
 $("#record-pose").classList.add("hidden");$("#record-pose").textContent="Grabar secuencia";$("#record-pose").classList.remove("is-recording");
 $("#camera-stop").classList.add("hidden");$("#camera-placeholder").classList.remove("hidden");
}
function renderLiveMetrics(result,hands=[]){const root=$("#live-metrics");if(!root||!result)return;const names={leftElbowAngle:"Codo izquierdo",rightElbowAngle:"Codo derecho",leftShoulderAngle:"Hombro izquierdo",rightShoulderAngle:"Hombro derecho",eyeHeight:"Altura del ojo en imagen",eyeLineTilt:"Inclinación línea ocular",shoulderLineTilt:"Inclinación hombros",shoulderHeightDifference:"Diferencia de altura de hombros",wristHeightDifference:"Diferencia de altura de muñecas",leftWristToEyeDistance:"Muñeca izq. a ojo",rightWristToEyeDistance:"Muñeca der. a ojo",leftWristHeight:"Altura muñeca izq.",rightWristHeight:"Altura muñeca der."};root.replaceChildren();const status=document.createElement("p");status.className="muted";status.textContent=result.quality==="usable"?"Detección utilizable · confianza media "+Math.round(result.confidence*100)+"%":result.quality==="low-confidence"?"Detección parcial · evita comparar esta muestra":result.quality==="view-not-validated"?"Vista superior: modelo cenital pendiente de entrenamiento y validación":"Esperando puntos corporales visibles";root.append(status);for(const[key,item]of Object.entries(result.metrics||{})){const row=document.createElement("div");row.className="metric-row";const label=document.createElement("span");label.textContent=names[key]||key;const value=document.createElement("strong");value.textContent=item.value+" "+item.unit;row.append(label,value);root.append(row);}if(hands.length){const heading=document.createElement("p");heading.className="muted";heading.textContent="Seguimiento de manos · "+hands.length+" mano(s) detectada(s)";root.append(heading);hands.forEach((hand,index)=>{const row=document.createElement("div");row.className="metric-row";const label=document.createElement("span");label.textContent=(hand.handedness==="Left"?"Izquierda":hand.handedness==="Right"?"Derecha":"Mano "+(index+1))+" · pulgar/índice";const value=document.createElement("strong");value.textContent=hand.metrics.thumbIndexTipDistance+" (distancia normalizada)";row.append(label,value);root.append(row);for(const [finger,angle]of Object.entries(hand.metrics.fingerJointAngles)){if(angle===null)continue;const r=document.createElement("div");r.className="metric-row";const l=document.createElement("span");l.textContent="Ángulo "+finger;const v=document.createElement("strong");v.textContent=angle+"°";r.append(l,v);root.append(r);}});}else{const note=document.createElement("p");note.className="muted";note.textContent="Manos no detectadas en esta muestra. Ajusta distancia, iluminación y encuadre.";root.append(note);}}
async function refreshSequenceShotOptions(){const select=$("#sequence-shot");if(!select||!activeSession)return;const shots=await db.byIndex("shots","sessionId",activeSession.id);select.replaceChildren(new Option("Sin vincular",""));shots.sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).forEach((shot,index)=>select.add(new Option("Flecha "+(index+1)+" · "+(shot.score===0?"M":shot.score),shot.id)));}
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

async function renderAthleteData() {
  if (!selectedAthlete) return;
  const [sessions, shots] = await Promise.all([
    db.byIndex("sessions", "athleteId", selectedAthlete.id),
    db.byIndex("shots", "athleteId", selectedAthlete.id)
  ]);
  const total = shots.reduce((sum, shot) => sum + shot.score, 0);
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
    startedAt: new Date().toISOString(), endedAt: null, status: "active", schemaVersion: 1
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


$("#camera-start").addEventListener("click", async () => {
  if (!selectedAthlete || !activeSession) { toast("Inicia una sesión antes de activar la cámara."); return; }
  $("#camera-start").disabled = true;
  try {
    activeCameraView = selectedCameraView();
    $("#camera-view").disabled = true;
    cameraCoach = new CameraPoseCoach({
      view: activeCameraView,
      video: $("#camera-video"), canvas: $("#pose-canvas"),
      onStatus: (message) => { $("#camera-status").textContent = message; },
      onFrame: (frame) => { $("#camera-placeholder").classList.add("hidden"); renderLiveMetrics(frame.metrics,frame.hands); const p=frame.phase; $("#live-phase").textContent=p?`Fase estimada: ${p.phase.replaceAll("_"," ")} · confianza ${Math.round(p.confidence*100)}% — ${p.reason}`:"Fase no disponible"; }
    });
    await cameraCoach.start();
    $("#camera-start").classList.add("hidden");
    $("#camera-start").disabled = false;
    $("#record-pose").classList.remove("hidden");
    $("#camera-stop").classList.remove("hidden");
  } catch (error) {
    $("#camera-start").disabled = false;
    $("#camera-status").textContent = error.message;
    if (cameraCoach) { await cameraCoach.dispose(); cameraCoach = null; }
    activeCameraView = null; $("#camera-view").disabled = false;
    toast("No se pudo iniciar la cámara");
  }
});
async function savePoseSequence(frames) {
  if (!frames.length || !selectedAthlete || !activeSession) return;
  await db.put("poseSequences", {
    id: uuid(), athleteId: selectedAthlete.id, sessionId: activeSession.id,
    bow: selectedAthlete.bow, shotId: $("#sequence-shot")?.value || null, cameraView: activeCameraView || selectedCameraView(), cameraViewLabel: CAMERA_VIEWS[activeCameraView || selectedCameraView()].label,
    model: "MediaPipe Pose Landmarker Lite", handModel: frames.some(frame=>frame.handModel==="MediaPipe Hand Landmarker")?"MediaPipe Hand Landmarker":"unavailable", modelVersion: "0.10.14",
    sampleCount: frames.length, sampleIntervalMs: 100,
    capturedAt: new Date().toISOString(), frames,
    dataType: "normalized-2d-plus-relative-depth-with-derived-metrics", metricVersion: 1, schemaVersion: 1
  });
  $("#pose-summary").textContent = "Secuencia guardada: " + frames.length + " muestras.";
  toast("Secuencia técnica guardada en este dispositivo");
}
$("#record-pose").addEventListener("click", async () => {
  if (!cameraCoach) return;
  if (!cameraCoach.recording) {
    cameraCoach.startRecording();
    $("#record-pose").textContent = "Guardar secuencia";
    $("#record-pose").classList.add("is-recording");
  } else {
    const frames = cameraCoach.stopRecording();
    $("#record-pose").textContent = "Grabar secuencia";
    $("#record-pose").classList.remove("is-recording");
    try { await savePoseSequence(frames); }
    catch (error) { toast("Error al guardar: " + error.message); }
  }
});
$("#camera-stop").addEventListener("click", async () => {
  if (!cameraCoach) return;
  if (cameraCoach.recording) {
    const frames = cameraCoach.stopRecording();
    try { await savePoseSequence(frames); } catch (error) { toast(error.message); }
  }
  await shutdownCamera(false);
});
$("#finish-session").addEventListener("click", async () => {
  if (!activeSession) return;
  if (cameraCoach) {
    if (cameraCoach.recording) await savePoseSequence(cameraCoach.stopRecording());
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

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  $("#install-button").classList.remove("hidden");
});
$("#install-button").addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  $("#install-button").classList.add("hidden");
});

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch((error) => console.warn("PWA offline no disponible:", error)));
}

try {
  await db.open();
  await renderAthletes();
} catch (error) {
  console.error(error);
  toast("No se pudo iniciar el almacenamiento local");
}

$("#export-backup").addEventListener("click",async()=>{try{const data=await db.exportData();const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=`arqueria-vision-backup-${new Date().toISOString().slice(0,10)}.json`;a.click();URL.revokeObjectURL(url);toast("Copia de seguridad exportada");}catch(e){toast("No se pudo exportar: "+e.message);}});
$("#import-backup-button").addEventListener("click",()=>$("#import-backup-file").click());
$("#import-backup-file").addEventListener("change",async e=>{const file=e.target.files?.[0];if(!file)return;try{const backup=JSON.parse(await file.text());db.validateBackup(backup);if(!confirm("Se reemplazarán todos los datos actuales de este dispositivo. ¿Deseas continuar?"))return;await shutdownCamera(false);await db.restoreData(backup);selectedAthlete=null;activeSession=null;$("#workspace").classList.add("hidden");await renderAthletes();toast("Copia restaurada correctamente");}catch(err){toast("No se pudo restaurar: "+err.message);}finally{e.target.value="";}});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&cameraCoach)shutdownCamera(true);});
window.addEventListener("pagehide",()=>{if(cameraCoach)shutdownCamera(false);});
