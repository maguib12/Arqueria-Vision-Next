# Arquería Visión Next

Nueva implementación independiente de Arquería Visión. Aplicación web instalable (PWA), local-first y diseñada para entrenamiento de tiro con arco recurvo y compuesto.

## Estado
**Fase 1 — base funcional:** perfiles independientes, sesiones, registro manual de puntuación por flecha, persistencia local con IndexedDB y estructura PWA.

El análisis biomecánico por cámara y los modelos de visión artificial se incorporarán en fases posteriores. Esta versión no simula detección de postura ni puntuaciones automáticas.

## Ejecutar
Servir la carpeta raíz mediante un servidor HTTP local. Para cámara y PWA en dispositivos móviles se requiere HTTPS (excepto localhost).

## Datos y privacidad
Los datos se guardan en IndexedDB en el dispositivo del usuario. No se envían a un servidor. Borrar los datos del navegador puede eliminarlos; implementar exportación/restauración es una tarea prioritaria de la siguiente fase.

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
