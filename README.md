# Arquería Visión Next

Nueva implementación independiente de Arquería Visión. Aplicación web instalable (PWA), local-first y diseñada para entrenamiento de tiro con arco recurvo y compuesto.

## Estado
**Fase 2 — cámara y captura de pose (experimental):** cámara en vivo, MediaPipe Pose Landmarker Lite ejecutado en navegador y almacenamiento local de secuencias de puntos corporales. No calcula todavía puntuación técnica ni recomendaciones.

**Fase 1 — base funcional:** perfiles independientes, sesiones, registro manual de puntuación por flecha, persistencia local con IndexedDB y estructura PWA.

El análisis biomecánico por cámara y los modelos de visión artificial se incorporarán en fases posteriores. Esta versión no simula detección de postura ni puntuaciones automáticas.

## Ejecutar
Servir la carpeta raíz mediante un servidor HTTP local. Para cámara y PWA en dispositivos móviles se requiere HTTPS (excepto localhost).

## Datos y privacidad
Los datos se guardan en IndexedDB en el dispositivo del usuario. No se envían a un servidor. Borrar los datos del navegador puede eliminarlos; La aplicación incluye exportación e importación de copias JSON. Restaurar reemplaza los datos locales actuales; conserva una copia antes de restaurar.

## Arquitectura inicial
- `index.html`: shell de la aplicación.
- `src/db.js`: persistencia IndexedDB y migraciones versionadas.
- `src/app.js`: interfaz y flujo de entrenamiento.
- `styles.css`: diseño adaptable.
- `manifest.webmanifest` y `sw.js`: instalación y caché PWA.

## Principios
- Separación estricta por `athleteId`.
- Identificadores UUID para atletas, sesiones y disparos.
- Recurvo y compuesto se registran como modalidades diferenciadas.
- No presentar métricas estimadas como mediciones reales.
- Priorizar funcionamiento móvil y procesamiento local.


## Cámara y captura de postura (experimental)
- Requiere HTTPS, permiso de cámara y navegador compatible con WebAssembly y módulos ES.
- Se prefiere la cámara trasera del dispositivo.
- MediaPipe descarga runtime y modelo desde CDN la primera vez; la inferencia se ejecuta localmente.
- Las secuencias contienen coordenadas normalizadas x/y y profundidad relativa z. No equivalen a captura 3D calibrada.
- Esta fase no detecta arco, flecha, cuerda, clicker, disparador ni evento real de suelta.
