# Modelos de detección de implementos

Esta carpeta reserva la ubicación de los artefactos de inferencia de Arquería Visión Next. **Actualmente no contiene pesos entrenados**. No agregues un manifiesto de ejemplo como si fuera un modelo operativo: la aplicación debe permanecer en estado “modelo pendiente” hasta disponer de pesos reales y un runtime compatible.

## Estructura requerida

```text
models/equipment/
  recurvo/
    manifest.json
    weights.onnx
  compuesto/
    manifest.json
    weights.onnx
```

Cada manifiesto debe identificar `modelId`, `version`, `bow`, `modelFile`, entrada RGB y cajas normalizadas `normalized-xyxy`, además de un arreglo `classes` que mapee IDs numéricos a las claves de componente de la modalidad. Los nombres de clase permitidos están definidos en `src/bow-equipment-tracking.js` y `src/equipment-annotation-dataset.js`.

## Requisitos antes de activar inferencia

1. Crear datasets de imágenes/frames con etiquetas humanas revisadas y aprobadas.
2. Separar recurvo y compuesto; dividir entrenamiento/validación/prueba por arquero para evitar fuga de identidad.
3. Entrenar un detector de objetos y, cuando sea necesario, un modelo de keypoints para cuerda, cables, palas, riser, levas y componentes pequeños.
4. Medir precisión/recall por clase, especialmente para cuerda y cables delgados, levas parcialmente ocultas y accesorios pequeños. Evaluar también oclusiones y cambios de perspectiva.
5. Exportar pesos ONNX/TFLite y conectar un runtime real al contrato `runtimeFactory` de `src/equipment-model-loader.js`.
6. Validar en dispositivos móviles y escritorio antes de habilitar el detector durante captura o análisis de video.

No se deben inferir posiciones cuando un componente está oculto o la confianza es insuficiente. Una detección ausente debe quedar marcada como no observada/ocluida, no reemplazarse por una predicción inventada.
## Datasets públicos candidatos para preentrenamiento / referencia

- **Bow Detection (Roboflow Universe):** dataset de 279 imágenes en la versión del modelo referenciada, con una sola clase `bow`. Puede ayudar a localizar el arco completo, pero no identifica cuerda, palas, riser, levas o cables por separado. Licencia publicada: CC BY 4.0. https://universe.roboflow.com/uwis-computer-vision-projects/bow-detection
- **Archery Arrow Detection (Roboflow Universe):** dataset/modelo de detección de flechas; la página reporta una versión de dataset de 910 imágenes. Es un candidato para la clase flecha, no para los componentes del arco. Licencia publicada: CC BY 4.0. https://universe.roboflow.com/wouter-smets-nlzwt/archery-arrow-detection
- **Bow Zones (Roboflow Universe):** dataset de keypoints del arco completo; la página reporta 995 imágenes y una clase `Bow`. Puede servir para explorar puntos del contorno general, pero no sustituye keypoints específicos de cada componente. https://universe.roboflow.com/joshuas-workspace-wzcrv/bow-zones

Antes de incorporar cualquiera de estos recursos, revisar términos de descarga, atribución, uso comercial y versión exacta. Ninguno de estos datasets públicos por sí solo cubre toda la taxonomía de componentes de recurvo y compuesto que necesita este proyecto.
