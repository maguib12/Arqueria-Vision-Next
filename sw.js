const CACHE_NAME = "arqueria-vision-shell-v86";
const APP_SHELL = ["./", "./index.html", "./styles.css", "./manifest.webmanifest", "./src/app.js", "./src/db.js", "./src/camera.js", "./src/biomechanics.js", "./src/phase-analysis.js", "./src/dataset-preprocessing.js", "./src/temporal-dataset.js", "./src/dataset-split.js", "./src/athlete-baseline.js", "./src/head-neutral-baseline.js", "./src/head-phase-analysis.js", "./src/hand-phase-analysis.js", "./src/hand-role-analysis.js", "./src/shot-consistency.js", "./src/athlete-progression.js", "./src/backup-merge.js", "./src/sync-journal.js", "./src/device-adaptation.js", "./src/video-phase.js", "./src/video-analyzer.js", "./src/video-sync.js", "./src/equipment-annotation-dataset.js", "./src/equipment-annotation-store.js", "./src/bow-equipment-tracking.js", "./src/bow-equipment-detector.js", "./src/equipment-model-loader.js", "./src/equipment-video-ingest.js", "./src/equipment-tracking.js", "./src/equipment-template-tracker.js", "./src/section-comparison.js", "./src/equipment-calibration.js", "./icons/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
      }
      return response;
    }))
  );
});