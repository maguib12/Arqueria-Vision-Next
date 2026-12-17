import { db } from "./db.js";

const $ = (selector) => document.querySelector(selector);
const uuid = () => crypto.randomUUID();
const dateLabel = (value) => new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
let selectedAthlete = null;
let activeSession = null;
let deferredInstallPrompt = null;

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("show");
  window.setTimeout(() => node.classList.remove("show"), 2600);
}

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

$("#close-workspace").addEventListener("click", () => {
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
    toast("Flecha guardada");
  } catch (error) { toast(error.message); }
});

$("#finish-session").addEventListener("click", async () => {
  if (!activeSession) return;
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
