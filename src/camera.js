const VISION_VERSION = "0.10.14";
const WASM_ROOT = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/wasm`;
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

export class CameraPoseCoach {
  constructor({ video, canvas, onStatus = () => {}, onFrame = () => {} }) {
    this.video = video;
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onStatus = onStatus;
    this.onFrame = onFrame;
    this.stream = null;
    this.landmarker = null;
    this.running = false;
    this.lastSampleAt = 0;
    this.samples = [];
    this.recording = false;
    this.animationId = null;
  }

  async loadModel() {
    if (this.landmarker) return;
    this.onStatus("Cargando modelo de postura en el dispositivo…");
    const vision = await import(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/+esm`);
    const fileset = await vision.FilesetResolver.forVisionTasks(WASM_ROOT);
    this.landmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: "CPU" },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.55,
      minPosePresenceConfidence: 0.55,
      minTrackingConfidence: 0.55
    });
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Este navegador no permite acceder a la cámara. Usa HTTPS y concede el permiso.");
    }
    await this.loadModel();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    this.video.srcObject = this.stream;
    await this.video.play();
    this.canvas.width = this.video.videoWidth || 1280;
    this.canvas.height = this.video.videoHeight || 720;
    this.running = true;
    this.onStatus("Cámara activa. Coloca el trípode en una posición lateral fija.");
    this.loop();
  }

  loop() {
    if (!this.running) return;
    if (this.video.readyState >= 2) {
      const now = performance.now();
      if (now - this.lastSampleAt >= 100) {
        this.lastSampleAt = now;
        try {
          const result = this.landmarker.detectForVideo(this.video, now);
          this.draw(result);
          const landmarks = result.landmarks?.[0];
          if (landmarks) {
            const frame = {
              timestampMs: Math.round(now),
              landmarks: landmarks.map((p) => ({
                x: Number(p.x.toFixed(5)),
                y: Number(p.y.toFixed(5)),
                z: Number((p.z || 0).toFixed(5)),
                visibility: Number((p.visibility ?? 0).toFixed(4))
              }))
            };
            this.onFrame(frame);
            if (this.recording) this.samples.push(frame);
          } else {
            this.clearOverlay();
          }
        } catch (error) {
          this.onStatus("No se pudo analizar un cuadro: " + error.message);
        }
      }
    }
    this.animationId = requestAnimationFrame(() => this.loop());
  }

  draw(result) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const points = result.landmarks?.[0];
    if (!points) return;
    const links = [
      [11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],
      [23,25],[25,27],[24,26],[26,28],[27,29],[29,31],[28,30],[30,32]
    ];
    ctx.lineWidth = Math.max(2, this.canvas.width / 400);
    ctx.strokeStyle = "#f0c77e";
    for (const [a,b] of links) {
      const p=points[a], q=points[b];
      if ((p.visibility ?? 0) < .35 || (q.visibility ?? 0) < .35) continue;
      ctx.beginPath();
      ctx.moveTo(p.x*this.canvas.width,p.y*this.canvas.height);
      ctx.lineTo(q.x*this.canvas.width,q.y*this.canvas.height);
      ctx.stroke();
    }
    ctx.fillStyle = "#ffffff";
    for (const p of points) {
      if ((p.visibility ?? 0) < .35) continue;
      ctx.beginPath();
      ctx.arc(p.x*this.canvas.width,p.y*this.canvas.height,Math.max(2,this.canvas.width/500),0,Math.PI*2);
      ctx.fill();
    }
  }

  clearOverlay() { this.ctx.clearRect(0,0,this.canvas.width,this.canvas.height); }

  startRecording() {
    this.samples = [];
    this.recording = true;
    this.onStatus("Registro técnico activo. La secuencia de puntos se guarda solo en este dispositivo.");
  }

  stopRecording() {
    this.recording = false;
    const samples = this.samples.slice();
    this.samples = [];
    return samples;
  }

  async stop() {
    this.recording = false;
    this.running = false;
    if (this.animationId) cancelAnimationFrame(this.animationId);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.clearOverlay();
    this.onStatus("Cámara detenida.");
  }

  dispose() {
    this.stop();
    this.landmarker?.close();
    this.landmarker = null;
  }
}
