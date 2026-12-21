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


## Métricas biomecánicas 2D experimentales
- Se extraen ángulos proyectados de codo y hombro, inclinación de línea ocular y hombros, altura ocular normalizada y distancia muñeca-ojo normalizada por ancho de hombros.
- Cada métrica incluye confianza basada en visibilidad de landmarks; muestras de baja confianza no deben compararse como si fueran válidas.
- Estas magnitudes son referencias 2D dependientes de cámara/encuadre, no ángulos 3D calibrados ni altura física.
- El seguimiento de dedos, presión de agarre y configuración fina de mano requiere incorporar MediaPipe Hand Landmarker u otro modelo de manos. No se infiere con precisión desde Pose Landmarker.
- La referencia de encare se representa inicialmente con ojo, muñeca, hombros y codo. El punto de anclaje exacto debe validarse con el lado de tiro y la modalidad del arquero.


## Perspectivas de cámara (configuración inicial)
La captura permite seleccionar cuatro perspectivas: lateral izquierda, lateral derecha, superior y frontal. Cada secuencia registra la perspectiva elegida y utiliza un perfil de parámetros de detección específico. La implementación actual reutiliza MediaPipe Pose Landmarker Lite como modelo base; los perfiles ajustan umbrales de detección y etiquetan la perspectiva, pero **no son cuatro modelos entrenados independientemente**. Para lograr modelos especializados reales se requieren conjuntos de datos etiquetados por perspectiva, modalidad (recurvo/compuesto), lateralidad y fase del disparo, además de validación con arqueros y entrenadores.

Una cámara por toma ofrece una proyección 2D de esa vista. Para analizar simultáneamente todos los ángulos se necesitarían varias cámaras sincronizadas y calibradas; no se reconstruye 3D a partir de cambiar una opción en una sola cámara. La vista superior requiere montaje seguro y no debe colocarse equipo sobre la trayectoria de la flecha ni interferir con el arquero.


## Métricas diferenciadas por perspectiva
- Lateral izquierda/derecha: métricas proyectadas del lado observado (ángulos de codo/hombro, altura de muñeca, relación muñeca-ojo y referencias de línea ocular/hombros).
- Frontal: ángulos proyectados de ambos codos/hombros y diferencias de altura entre hombros y muñecas para observar simetría.
- Superior: la interfaz permite capturar y guardar la toma, pero el modelo Pose Landmarker actual no está validado para una cámara cenital; por seguridad analítica no se muestran ángulos biomecánicos superiores. Hace falta un modelo entrenado y validado con datos cenitales.
- La perspectiva seleccionada se entrega al motor y se guarda en los metadatos de la secuencia. No se deben comparar directamente métricas entre vistas distintas.
- Los perfiles actuales son reglas de interpretación sobre un modelo base compartido, no modelos independientes entrenados para cada vista.


## Seguimiento experimental de manos
- Se integra MediaPipe Hand Landmarker como segundo detector local, independiente del detector corporal.
- Se registran landmarks 2D/3D relativos de cada mano detectada, clasificación izquierda/derecha y confianza del modelo.
- Se calculan ángulos proyectados de articulaciones seleccionadas de pulgar e índice, medio, anular y meñique, además de distancias normalizadas entre puntas de dedos y muñeca.
- Estos valores describen la forma estimada de la mano; no miden fuerza, presión, tensión de cuerda ni contacto físico real. La cámara debe encuadrar las manos con suficiente resolución. La detección puede fallar si quedan ocultas por el arco, cuerda o cuerpo.
- La captura de manos se almacena en cada frame de la secuencia y se indica qué modelo estuvo disponible.


## Segmentación temporal experimental del disparo
Se añade un segmentador heurístico provisional que etiqueta cada muestra como preparación, elevación, apertura, anclaje/apuntado, posible suelta, follow-through o indeterminada. Utiliza cambios de posición de muñecas, extensión estimada de codos y estabilidad de hombros. Cada etiqueta guarda confianza, motivo y variables auxiliares para revisión posterior.

**Limitación esencial:** estas etiquetas no son un modelo de fases entrenado ni una detección confirmada de la suelta. En particular, el anclaje y el apuntado se agrupan porque el esqueleto corporal no permite diferenciarlos de forma fiable; una suelta se presenta solo como candidata ante un cambio brusco de movimiento. La vista superior permanece sin segmentación biomecánica validada. Los entrenadores deben revisar las fases antes de usarlas para conclusiones técnicas.

Las secuencias pueden asociarse opcionalmente a una flecha registrada de la sesión. El vínculo queda como `shotId`; si no se selecciona una flecha, la secuencia permanece asociada únicamente a la sesión.


## Comparación técnica individual por resultado
El panel de comparación agrupa secuencias vinculadas a flechas registradas del mismo arquero y modalidad, y permite seleccionar una perspectiva para evitar mezclar proyecciones distintas. Compara promedios descriptivos de métricas 2D con muestras utilizables y confianza de landmark/métrica igual o superior al 65%, separando flechas puntuadas entre 8–10 y 0–7.

La comparación requiere secuencias asociadas manualmente a flechas. No usa la postura para predecir puntuación, no concluye que una variable cause un mejor resultado y no genera recomendaciones automáticas. Las fases mostradas siguen siendo heurísticas experimentales; la frecuencia de sus etiquetas no es todavía una medida validada de rendimiento. Los grupos pequeños deben interpretarse con cautela.


## Línea base biomecánica individual
La línea base se calcula por arquero, modalidad y perspectiva, usando exclusivamente sus secuencias guardadas. Cada secuencia aporta primero un promedio por métrica para evitar que una grabación más larga pese más que otra. Solo entran muestras de postura marcadas como utilizables y métricas con confianza igual o superior al 65%.

La interfaz presenta promedio, desviación estándar entre secuencias y número de secuencias válidas por métrica. Se requieren al menos tres secuencias para marcar una métrica como línea base inicial disponible; antes de ese mínimo se muestra como preliminar. No se mezclan perspectivas ni modalidades y no se usa un valor poblacional como objetivo ideal.

La línea base describe el patrón histórico del propio arquero bajo las condiciones de captura existentes. No certifica una técnica correcta, no recomienda cambios automáticamente y puede verse afectada por posición de cámara, distancia, iluminación, equipo y calidad de detección. Para una línea base robusta se recomienda recopilar secuencias en varias sesiones con encuadre consistente.


## Seguimiento longitudinal entre sesiones
El panel longitudinal agrupa secuencias por sesión del mismo arquero, modalidad y perspectiva. Primero calcula un promedio por secuencia y luego un promedio por sesión, para reducir el peso de grabaciones largas. Permite seleccionar una métrica y revisar su promedio por sesión, cantidad de secuencias válidas y diferencia numérica respecto a la sesión anterior.

El cambio entre sesiones es estrictamente descriptivo: no se etiqueta como mejora o retroceso porque aún no existen objetivos técnicos validados ni corrección por cambios de cámara, equipo, fatiga o condiciones de entrenamiento. Solo se incluyen frames con calidad utilizable y confianza de métrica ≥65%.


## Bitácora técnica del entrenador
Cada sesión admite anotaciones manuales: observaciones técnicas, fortalezas observadas, punto de trabajo y ejercicio acordado. Las notas se guardan dentro del registro de la sesión en IndexedDB, se mantienen separadas por arquero y viajan con la copia de seguridad existente. La interfaz identifica explícitamente estas notas como contenido humano; no se presentan como conclusiones del modelo ni se convierten automáticamente en recomendaciones.


## Relación entre métricas y bitácora del entrenador
El seguimiento longitudinal ahora muestra, junto al promedio de cada métrica por sesión, una anotación resumida del entrenador para esa misma sesión. Se prioriza el punto de trabajo acordado y, si está vacío, se muestra la observación, ejercicio o fortaleza registrada. La bitácora completa permanece disponible en su panel independiente.

Esta relación permite contextualizar cambios medidos con observaciones profesionales, pero no establece que la anotación haya causado una variación ni que el cambio represente una mejora. Las métricas siguen sujetas a las limitaciones de captura 2D, perspectiva y confianza descritas en este documento.

 
## Evaluación técnica manual por fases
Cada secuencia guardada puede recibir una revisión humana independiente para preparación, elevación, apertura/tracción, anclaje, apuntado/expansión, suelta y seguimiento. Para cada fase se puede marcar «Correcta», «Requiere revisión» o «No evaluable», con comentario opcional. Se permite guardar evaluaciones parciales y actualizar la revisión posteriormente.

La evaluación queda asociada al registro de la secuencia (propiedad phaseReview) y se conserva en la copia JSON existente. No modifica las etiquetas heurísticas generadas durante la captura ni las convierte en verdad de referencia. La calidad de esta información depende del criterio y consistencia del entrenador; todavía no es una rúbrica validada ni un conjunto de datos de entrenamiento curado.


## Curación y exportación de secuencias revisadas
El panel de curación resume, para el arquero y modalidad seleccionados, cuántas secuencias tienen una evaluación humana y cuántas fases fueron marcadas como correctas, por revisar o no evaluables. Permite exportar a JSON únicamente las secuencias que contienen al menos un estado de revisión, incluyendo metadatos, frames capturados y comentarios manuales.

El archivo se limita al arquero seleccionado y conserva modalidad, perspectiva, versión de modelo, sesión y vínculo opcional con flecha. La exportación identifica explícitamente el alcance de anotación como «sequence-level»: la revisión actual evalúa una secuencia completa, no delimita el instante inicial/final de cada fase. Por ello, no debe tratarse como un dataset supervisado listo para entrenar clasificación temporal. Antes de entrenar será necesario etiquetar intervalos temporales por fase, revisar calidad/consistencia entre entrenadores y separar conjuntos de entrenamiento, validación y prueba evitando fuga de secuencias de una misma sesión o arquero.


## Etiquetado temporal manual de fases
Cada secuencia permite marcar, de forma independiente de la evaluación cualitativa, el frame inicial y final inclusivos de preparación, elevación, apertura/tracción, anclaje, apuntado/expansión, suelta y seguimiento. Se permiten anotaciones parciales; cada intervalo debe tener ambos extremos, estar dentro del rango de frames y no superponerse con otro intervalo de esa secuencia. Cuando los frames incluyen `timestampMs`, también se guardan los tiempos relativos correspondientes.

Los intervalos se almacenan en `phaseIntervals`; las evaluaciones cualitativas permanecen en `phaseReview`. La exportación temporal usa `annotationScope: "frame-intervals"` y contiene solo secuencias con al menos un intervalo manual. Las etiquetas no son generadas por el modelo ni están verificadas automáticamente. Antes de usarlas para entrenamiento, se recomienda doble revisión por entrenadores, medición de acuerdo entre anotadores y separación de entrenamiento/validación/prueba por arquero para reducir fuga de identidad.


## Reproductor de revisión de secuencias
El panel de revisión incorpora una línea de tiempo cuadro a cuadro para recorrer los landmarks corporales y de manos guardados, con controles de avance, reproducción, pausa y velocidad. Los botones de cada fase permiten copiar el frame actual como inicio o final del intervalo antes de guardar las etiquetas temporales.

**Video original local (v18):** cuando el navegador ofrece `MediaRecorder` y un formato compatible, la grabación guarda el video original en un almacén IndexedDB independiente (`sequenceVideos`), vinculado al ID de la secuencia. El reproductor permite ver ese video y sincroniza la selección del frame de landmarks con el tiempo del video; la reconstrucción del esqueleto continúa disponible como panel separado. Los frames guardan `videoTimeMs` relativo al inicio de grabación para aproximar la sincronización. El reproductor actualiza la pose mediante callbacks de frame de video cuando el navegador los ofrece, con una alternativa basada en `requestAnimationFrame`. Se prueban primero contenedores MP4/H.264 y luego WebM/VP8/VP9, según lo que el navegador declare compatible; la grabación se limita a una tasa objetivo aproximada de 2,5 Mbps para moderar el uso de espacio. Si `MediaRecorder` no existe o falla, la secuencia de landmarks se conserva sin video.

Los videos permanecen en el dispositivo y pueden ocupar mucho espacio. La copia JSON v2 incluye los videos codificados en base64, por lo que su tamaño puede crecer considerablemente; las copias v1 sin videos siguen siendo compatibles. El borrado de un arquero elimina también sus videos asociados. La compatibilidad real de códecs depende del navegador/dispositivo y debe probarse en cada móvil; esta implementación no presupone que WebM sea compatible con todos los navegadores.


## Administración del almacenamiento de videos
El panel muestra, para el arquero y modalidad seleccionados, la cantidad de videos locales, la suma de tamaños declarados de sus blobs y cuántas secuencias no tienen video. Consulta `navigator.storage.estimate()` cuando está disponible; uso, cuota y espacio disponible corresponden al origen completo del sitio, no exclusivamente a esta aplicación.

Cada video puede eliminarse individualmente. La operación borra únicamente el registro de `sequenceVideos`; conserva landmarks, métricas biomecánicas, revisión humana e intervalos temporales. Los tamaños se basan en `Blob.size` y no representan el consumo físico total de IndexedDB. La disponibilidad es una estimación del navegador y puede variar según sus cuotas y políticas. Se recomienda exportar una copia de seguridad antes de eliminar videos.


## Registro de montaje y calidad de captura
Antes de grabar se pueden documentar manualmente la distancia al arquero, altura de cámara, inclinación hacia abajo y estado del encuadre. Estos valores quedan guardados en `captureSetup` dentro de cada secuencia y permiten advertir cuando las secuencias comparadas contienen configuraciones registradas diferentes o incompletas.

Al guardar una secuencia se calcula `captureQuality`: proporción media de visibilidad de un conjunto de landmarks corporales seleccionados y número de frames con landmarks cerca del borde de imagen. Es un indicador aproximado de visibilidad/posible recorte, no una validación de calibración, precisión geométrica, escala física ni calidad biomecánica. El sistema no detecta automáticamente distancia, altura, inclinación, zoom ni orientación física de cámara; esos campos son anotaciones manuales. La comparación advierte sobre configuraciones distintas, pero no corrige matemáticamente las métricas ni garantiza comparabilidad.


## Protocolo estandarizado de captura (v22)
Antes de iniciar una grabación, el operador confirma cinco condiciones manuales: correspondencia entre perspectiva física y selector, cámara fija, encuadre previsto, visibilidad/despeje de hombros-codos-muñecas-caderas-ojos e iluminación suficiente sin obstrucciones importantes. La lista es una declaración del operador, no una certificación automática del montaje.

Durante la vista en vivo, el sistema comprueba la visibilidad (≥0,6) de los landmarks corporales seleccionados para ojos, hombros, codos, muñecas y caderas. El botón de grabación solo se habilita cuando las cinco casillas están confirmadas y los diez puntos seleccionados aparecen visibles durante diez muestras consecutivas. Si se pierde un punto, el contador vuelve a cero. Este filtro solo verifica disponibilidad/visibilidad 2D de puntos; no comprueba que la cámara esté nivelada, fija, calibrada, a escala conocida o colocada exactamente en la perspectiva indicada. Los campos de distancia, altura e inclinación siguen siendo opcionales.

Cada secuencia nueva guarda un snapshot captureProtocol con las confirmaciones manuales, umbral y número de muestras requeridas, estado de visibilidad al inicio y campos opcionales no registrados. Las secuencias anteriores no se modifican y siguen siendo compatibles. No se han realizado pruebas runtime en esta actualización.


## Guía visual de posicionamiento por perspectiva y modalidad (v23)
La interfaz muestra instrucciones de colocación para lateral izquierda, lateral derecha, superior y frontal, además de un esquema orientativo de ubicación relativa de cámara, arquero y blanco. El contenido cambia según la perspectiva seleccionada y la modalidad del perfil (recurvo/compuesto). La guía recuerda mantener cámara y operador fuera de la línea y corredor de tiro; la vista frontal solo debe realizarse desde una posición desplazada que haya sido aprobada por el responsable de seguridad. Si no existe una ubicación segura, no se debe capturar esa vista durante disparos reales. La vista superior requiere soporte elevado diseñado y asegurado.

Las notas por modalidad sugieren elementos que conviene incluir en el encuadre (arco, manos, visor o zona de disparador), pero no implican que los detectores actuales reconozcan esos elementos. Los diagramas son esquemas conceptuales, no planos a escala, instrucciones de distancias exactas ni validaciones de seguridad. Se deben mantener constantes posición, distancia y encuadre entre sesiones y registrar los cambios.


## Informe de calidad por secuencia (v24)
El panel permite seleccionar cada secuencia y consultar frames, visibilidad corporal media, proporción de frames con al menos 80% de cobertura, frames sin puntos corporales, puntos próximos al borde, saltos entre timestamps superiores a 250 ms, proporción de frames con manos detectadas y confianza reportada por el detector de manos. Presenta también cobertura de ojos, hombros, codos, muñecas y caderas por separado.

“Candidata para revisión” exige al menos 20 frames, visibilidad corporal media ≥80%, al menos 80% de frames con ≥80% de cobertura y no más de 10% de transiciones con saltos >250 ms. “Revisar antes de usar” identifica muestras parciales; “Insuficiente” indica pocos frames o cobertura baja. Son filtros descriptivos, no aprobaciones para entrenamiento ni medidas de precisión anatómica, estabilidad biomecánica o calidad técnica. La detección de manos se informa por separado y su ausencia no invalida por sí sola la postura corporal. Las secuencias existentes se analizan directamente, sin migración ni sobrescritura.
\n\n## Particiones de dataset por arquero (v25)\nCada perfil de arquero recibe una partición manual: entrenamiento (`train`), validación (`validation`), prueba (`test`) o sin asignar. La partición se guarda en el registro del arquero, por lo que todas sus secuencias y modalidades quedan juntas y no se realiza una división aleatoria por frame o secuencia. La curación muestra el conteo de arqueros por partición y permite exportar el grupo de la modalidad seleccionada. La exportación incluye únicamente secuencias con revisión manual de fases o intervalos temporales, sus frames y metadatos de captura; no incluye videos. La asignación no se aleatoriza ni garantiza representatividad, equilibrio o calidad de etiquetas. Si se cambia una partición, deben regenerarse las exportaciones.\n

## Validador de datasets (v26)
El validador revisa la partición seleccionada y modalidad: IDs de secuencia duplicados, frames vacíos, secuencias cortas, timestamps ausentes o no monotónicos, intervalos temporales fuera del rango de frames o con tiempos invertidos, protocolo de captura ausente, falta de etiquetas humanas, perspectivas múltiples y mezcla de particiones entre arqueros. Muestra conteos de arqueros, secuencias, frames, revisiones e intervalos. Errores estructurales bloquean conceptualmente el conjunto; advertencias requieren revisión humana. No valida la exactitud anatómica, calidad visual real, corrección de etiquetas ni suficiencia estadística. Una partición con varias perspectivas se advierte para que se evalúe si el diseño del modelo puede admitirlas; no se impone separación por vista. El informe se calcula al abrir el panel y no modifica las secuencias.


## Exportación estructurada para visión artificial (v27)
El panel de paquete estructurado permite elegir partición por arquero (train/validation/test) y una perspectiva específica o todas las perspectivas. Aunque se seleccione “todas”, los datos permanecen agrupados por arquero y perspectiva dentro del JSON; no se concatenan perspectivas como si fueran una misma cámara. Solo se incluyen secuencias con revisión cualitativa humana reconocida o intervalos temporales manuales válidos dentro del rango de frames. El validador estructural se aplica a las secuencias elegibles y bloquea la exportación si encuentra errores; las advertencias se muestran para revisión.

El formato \`arqueria-vision-structured-training-export\` incluye versión de formato/esquema, partición por arquero, modalidad, selección de perspectiva, manifest con conteos y grupos por arquero/vista. Cada secuencia conserva metadatos de captura, protocolo, calidad, anotaciones humanas y frames con timestamps, landmarks, manos y métricas cuando existen. Los campos algorítmicos de fase se etiquetan como estimaciones heurísticas experimentales y no como verdad de referencia. Las anotaciones \`phaseReview\` y \`phaseIntervals\` permanecen separadas.

No se exportan videos originales ni puntuaciones de flechas. El vínculo \`shotId\` se conserva solo como identificador y no se usa como etiqueta técnica. La exportación no construye un modelo ni garantiza que el conjunto esté listo para entrenamiento: se requiere curación adicional, revisión de etiquetas, acuerdo entre anotadores, estrategia de entrenamiento y validación externa.


## Normalización conservadora de landmarks para entrenamiento (v28)
Se añade `src/dataset-preprocessing.js` para generar una representación normalizada por frame sin sobrescribir los landmarks originales. En vistas laterales usa como referencia el hombro y la cadera del mismo lado; en vista frontal usa el punto medio de hombros y caderas. El origen se sitúa en el hombro (o punto medio de hombros) y la escala corresponde a la distancia torso observable. La transformación aplica traslación y escala únicamente; no corrige rotación, perspectiva, distorsión óptica ni calibración.

Los puntos ausentes o con visibilidad inferior al umbral se conservan como `null`. Si no se puede calcular una referencia corporal fiable, el frame queda marcado como no normalizable. No se interpolan puntos ni timestamps. Se conservan el índice y timestamp original del frame, y las anotaciones temporales siguen referidas a los índices originales; no se remuestrea la secuencia.

La exportación estructurada incorpora, junto a los datos originales, un bloque `preprocessing` con el método, versión, conteos de frames normalizados/no normalizados, referencia corporal y coordenadas transformadas. La profundidad `z` sigue siendo relativa al modelo y no representa distancia física. La normalización no constituye una medición biomecánica validada ni hace intercambiables las perspectivas.


## Control de calidad del preprocesamiento (v29)
Antes de exportar, cada secuencia elegible pasa por una revisión de calidad de la representación normalizada. El informe cuenta frames normalizados, verifica timestamps monotónicos, calcula la proporción de saltos temporales superiores a 250 ms, estima la estabilidad de la escala torso mediante desviación absoluta mediana relativa y resume cobertura visible de ojos, hombros, codos, muñecas y caderas. Los resultados se incluyen en `preprocessingQuality` por secuencia y en el manifest agregado.

Una secuencia queda bloqueada si no tiene frames o ninguno puede normalizarse, o si los timestamps numéricos no son monotónicos. Cobertura normalizada inferior al 70%, gaps superiores al 10%, escala torso variable y baja cobertura de regiones críticas generan advertencias de revisión. Los umbrales son filtros heurísticos de control de datos, no criterios científicos validados ni prueba de calidad biomecánica. La exportación permite advertencias, pero no exporta si hay secuencias bloqueadas; se deben corregir o excluir manualmente y volver a validar.


## Ventanas temporales para entrenamiento (v30)
La exportación temporal crea ventanas completas de 32 frames con salto de 16, conservando el orden y los índices/timestamps originales. No interpola, remuestrea, reordena ni agrega padding; los remanentes que no completan una ventana se contabilizan y descartan. Cada ventana conserva landmarks normalizados, máscara booleana por landmark, visibilidad disponible y máscara/etiqueta temporal.

Las etiquetas por frame se derivan exclusivamente de `phaseIntervals`, con extremos inclusivos. Los frames fuera de intervalos manuales quedan con etiqueta `null` y `labelMask: false`; `phaseReview` no se convierte en etiquetas temporales y las fases heurísticas no se usan. Intervalos inválidos o solapados bloquean esta exportación. Las ventanas no cruzan límites de secuencia, arquero, modalidad o perspectiva. El paquete no incluye videos, manos ni puntuaciones de flechas. Es una preparación estructurada de datos, no un modelo entrenado ni una validación científica de etiquetas.


## Revisión de consistencia de anotaciones temporales (v31)
Se incorpora un informe descriptivo de `phaseIntervals` antes de exportar ventanas: verifica rangos e intervalos solapados, resume cobertura etiquetada/no etiquetada, duración por fase, fases esperadas ausentes, intervalos de un solo frame, huecos entre intervalos y orden cronológico respecto a la secuencia técnica configurada (preparación, elevación, apertura/tracción, anclaje, apuntado/expansión, suelta y seguimiento).

Los intervalos inválidos o solapados bloquean la exportación temporal. Fases ausentes, huecos, intervalos de un frame y orden inusual generan advertencias para revisión humana, porque se permiten anotaciones parciales y el orden esperado es solo una guía. El sistema no corrige ni rellena etiquetas, no determina si una fase fue asignada correctamente y no transforma la revisión cualitativa `phaseReview` en etiquetas por frame.


## Doble anotación temporal independiente (v32)
Cada secuencia permite conservar una segunda anotación temporal (`phaseAnnotations.second`) separada de la primera (`phaseIntervals`). El segundo entrenador puede marcar inicio y final inclusivos por fase en el mismo reproductor, guardar su trabajo sin sobrescribir la primera anotación y consultar una comparación descriptiva.

La comparación informa intersección sobre unión (IoU) por fase, IoU medio y global, diferencias absolutas de frames en los límites inicial/final y acuerdo binario dentro del tramo combinado de cada fase. Fases ausentes o inválidas se informan por separado. Estos indicadores miden coincidencia temporal entre anotadores, no corrección técnica ni validez científica. No se calcula kappa ni se certifica fiabilidad; ambas anotaciones deben revisarse con entrenadores y criterios acordados.


## Adjudicación de etiquetas temporales por entrenador responsable (v33)
Se incorpora un tercer registro separado, `phaseAdjudication`, para que un entrenador responsable establezca los intervalos finales por fase después de revisar las anotaciones A y B. La interfaz permite copiar provisionalmente los límites de cualquiera de los anotadores como punto de partida, pero la copia no constituye aprobación. El responsable debe indicar nombre o identificador, seleccionar explícitamente una decisión, revisar los intervalos y guardar. No se promedian automáticamente los límites ni se reemplazan las anotaciones originales.

La adjudicación admite guardado parcial para continuar la revisión, pero solo se considera completa cuando las siete fases configuradas tienen intervalos válidos, dentro del rango de frames, sin solapamientos y con responsable y decisión registrados. La validación estructural no acredita que las etiquetas sean biomecánicamente correctas ni que exista consenso científico.

La exportación temporal anterior conserva intervalos del anotador primario como datos crudos; no deben interpretarse como verdad de referencia. La validación de adjudicación queda separada y solo los registros completos pueden alimentar una exportación supervisada futura. Las anotaciones A y B permanecen disponibles para auditoría.


## Modo de anotación ciega para el segundo entrenador (v34)
La pantalla de revisión inicia en modo B: oculta de la interfaz la evaluación cualitativa y los intervalos del anotador A, el panel de comparación, la adjudicación y el historial de evaluaciones. El segundo entrenador identifica su nombre o código y guarda sus intervalos en `phaseAnnotations.second`, sin sobrescribir los datos A. El registro guarda además `annotationMode: "blind-ui"` y la identidad del segundo anotador. El modo de responsable permite volver a mostrar A, B, la comparación y la adjudicación.

**Límite importante:** esta aplicación funciona localmente en el mismo navegador y no dispone de cuentas, permisos ni aislamiento criptográfico por anotador. El modo ciego oculta los datos en la interfaz ordinaria, pero no impide que una persona con acceso al dispositivo, herramientas de desarrollo, IndexedDB o copias de respaldo inspeccione los registros o cambie al modo responsable. Para un estudio con cegamiento estricto, cada anotador debe trabajar en un dispositivo/perfil separado o se requiere autenticación y control de acceso reales en una arquitectura con servidor. No se debe describir este modo como seguridad o cegamiento inviolable.


## Control adicional de calidad para la exportación adjudicada (v35)
La exportación de ventanas con etiquetas aprobadas calcula los controles de calidad de preprocesamiento directamente sobre todas las secuencias adjudicadas elegibles, incluso si no tienen anotaciones A o revisión cualitativa. Una secuencia bloqueada por el control de normalización impide la exportación. El validador también rechaza claves de fase que no pertenezcan al catálogo técnico configurado. Las advertencias de calidad se conservan en el informe y no se convierten en aprobación biomecánica.


## Guía operativa de fases para anotadores (v36)
La interfaz de anotación incorpora una guía desplegable con descripciones operativas de preparación, elevación, apertura/tracción, anclaje, apuntado/expansión, suelta y seguimiento. La segunda anotación registra `protocolVersion: "phase-rubric-v1"` y conserva los tiempos relativos cuando están disponibles, además de los índices de frame inclusivos. El objetivo es hacer explícitos los criterios de delimitación y facilitar auditoría de cambios de protocolo.

Estas descripciones son una convención operativa inicial, no una rúbrica biomecánica validada. Algunos límites —en particular anclaje/apuntado y el evento exacto de suelta— pueden no ser distinguibles con precisión desde una sola vista 2D o con los landmarks disponibles. El anotador debe evitar falsa precisión y documentar los casos ambiguos; no se infiere el evento a partir de la pose.


## Pruebas automatizadas del módulo temporal
El repositorio incorpora pruebas con el runner nativo `node:test` y el comando `npm test`. Las pruebas cubren ventanas temporales y máscaras, uso exclusivo de etiquetas adjudicadas, bloqueo de adjudicaciones incompletas, rechazo de fases desconocidas/solapadas y cálculo de IoU con límites inclusivos. Un workflow de GitHub Actions ejecuta la suite en pushes a `main` y pull requests hacia `main`. La existencia del workflow no equivale a que una ejecución haya finalizado correctamente; consulta el estado de Actions para confirmar cada corrida.


## Identificación del anotador A y trazabilidad del protocolo (v37)
La anotación primaria solicita nombre o identificador del anotador A y registra `annotationMode: "primary-review"` junto con `protocolVersion: "phase-rubric-v1"`. La segunda anotación conserva la identificación B y la misma versión de protocolo. La exportación temporal incluye metadatos de identidad y versión para ambos registros, además de sus tiempos de actualización y el cálculo de acuerdo. Los datos históricos sin identificador permanecen compatibles; se muestran como identidad no registrada hasta que se vuelvan a guardar.


## Historial de revisiones de adjudicación (v38)
Cada vez que el responsable guarda una nueva adjudicación, la versión anterior se conserva en `phaseAdjudication.history` con fecha de archivo. El registro actual incrementa su número de revisión y permanece como única fuente para las etiquetas aprobadas. La primera adjudicación inicia en revisión 1 sin crear una revisión histórica ficticia. Este historial mejora la trazabilidad de cambios, pero no es inmutable frente a una persona con acceso de escritura a IndexedDB o a la copia local; para auditoría regulada se requeriría almacenamiento remoto con controles de acceso y registro de eventos.


## Trazabilidad explícita en exportación adjudicada y límite de historial (v40)
El paquete `arqueria-vision-coach-adjudicated-training-export` usa formato/esquema versión 2 e incluye por secuencia la revisión vigente, cantidad de revisiones anteriores y el historial archivado, además del registro completo de adjudicación. Así el conjunto de entrenamiento mantiene la procedencia de las etiquetas y permite identificar qué versión estaba vigente al exportar. El historial local conserva como máximo 50 revisiones anteriores por secuencia para controlar crecimiento de IndexedDB; el número de revisión sigue incrementándose y las revisiones más antiguas dejan de estar en el dispositivo al superar el límite. Para conservación histórica completa, exporta respaldos periódicos.

## Validación reforzada del aislamiento por arquero (v41)
El validador del dataset ahora comprueba cada referencia de secuencia contra el perfil del arquero: el perfil debe existir, su modalidad debe coincidir y su partición debe ser exactamente la seleccionada para el conjunto. También detecta IDs de secuencia duplicados y referencias a perfiles inexistentes. Una inconsistencia bloquea la exportación estructurada y la validación del conjunto. Con menos de dos perfiles en una partición se muestra una advertencia porque no permite evaluar generalización entre deportistas. La unidad de separación sigue siendo el ID del perfil: el sistema no puede reconocer automáticamente que dos perfiles distintos pertenecen a la misma persona. Si un arquero tiene perfiles duplicados, deben asignarse manualmente a la misma partición para evitar fuga de identidad.

## Agrupación manual de perfiles por identidad (v42)
La curación permite asignar un ID de grupo de identidad opcional a cada perfil. Si una misma persona tiene perfiles separados (por ejemplo, recurvo y compuesto, o perfiles históricos duplicados), se debe introducir exactamente el mismo ID en todos ellos. El validador comprueba que un grupo de identidad no aparezca repartido entre entrenamiento, validación y prueba, incluso si los perfiles pertenecen a modalidades distintas; también detecta IDs de perfil duplicados. El ID de grupo se conserva en las exportaciones de conjuntos y en los grupos de las exportaciones estructuradas/adjudicadas cuando corresponde.

Este control depende completamente de la asignación manual: no reconoce personas por nombre, rostro, técnica ni otros datos. Los grupos vacíos no se consideran equivalentes y los perfiles de distintas modalidades sí se comparan cuando comparten un ID de grupo. Esto permite bloquear fuga entre recurvo y compuesto si se entrena un modelo conjunto. El ID es un identificador de agrupación, no una identidad verificada.


## Detección de videos duplicados entre particiones (v43)
Al guardar una secuencia con video original, la aplicación calcula localmente una huella SHA-256 del archivo de video cuando el navegador ofrece Web Crypto y almacena la huella junto a la secuencia. El validador compara las huellas de todas las secuencias del conjunto local, no solo las anotadas, y bloquea la exportación cuando encuentra el mismo archivo exacto asignado a particiones diferentes. Repeticiones dentro de una misma partición no bloquean. Los videos históricos sin huella o aquellos cuyo navegador no permitió calcularla generan una advertencia; no se reconstruyen huellas automáticamente al abrir la aplicación.

La huella detecta duplicados binarios exactos, no videos recodificados, recortados, reescalados, exportados con metadatos distintos ni tomas del mismo evento. No es una huella perceptual ni prueba de independencia de sesiones. La separación por arquero y el ID de identidad manual siguen siendo necesarios. Los videos permanecen locales y la huella no contiene el video ni se envía a un servidor.


## Agrupación manual de sesiones por evento (v44)
Al iniciar una sesión se puede asignar un ID común de entrenamiento/evento. Cuando varios arqueros participaron en el mismo torneo, práctica grupal o jornada, se debe usar exactamente el mismo ID en las sesiones de todos ellos. Las secuencias heredan el identificador de su sesión. El validador bloquea la exportación si un evento identificado manualmente aparece en más de una partición y detecta secuencias vinculadas a sesiones inexistentes o pertenecientes a otro arquero. Sesiones sin ID de evento generan advertencias, no se agrupan por fecha ni por proximidad temporal.

La agrupación es manual y depende de que el operador use el mismo identificador de forma consistente. No reconoce automáticamente sesiones del mismo evento, no calcula similitud perceptual de videos y no detecta videos recodificados o recortados. Las huellas SHA-256 siguen detectando únicamente duplicados binarios exactos.


## Integridad de vínculos de captura (v45)
El validador comprueba las relaciones entre perfil, sesión, flecha y secuencia: existencia de referencias, propietario de sesión, modalidad coherente y correspondencia entre la flecha vinculada y la sesión de captura. Las secuencias sin flecha vinculada se mantienen permitidas y generan advertencia; no se asigna automáticamente una flecha por proximidad temporal. Las exportaciones de secuencias incluyen el identificador del evento heredado cuando existe.


## Límites temporales de captura (v46)
Las nuevas secuencias registran hora de inicio y fin de la grabación técnica en el reloj del dispositivo. El validador bloquea intervalos con fin anterior al inicio y advierte sobre registros históricos sin esos límites o con una fecha de captura fuera del intervalo. La hora de registro de puntuación de una flecha no se interpreta como hora de suelta: el vínculo flecha-secuencia continúa siendo una selección explícita y no una inferencia temporal. Los tiempos del dispositivo no sustituyen una sincronización de hardware ni garantizan precisión entre cámaras.


## Asociación manual de secuencias y flechas (v47)
Cada secuencia puede vincularse explícitamente con una flecha de la misma sesión y del mismo arquero. La selección inicial se valida al guardar; si no coincide, la secuencia se conserva sin vínculo y muestra una advertencia. Desde Administración de videos se puede corregir, asignar o retirar el vínculo después de la captura. Cada asignación válida registra `shotLinkMethod: "manual"` y `shotLinkedAt`, que representa el momento de asociación, no el momento de suelta. Una flecha puede tener varias secuencias asociadas (por ejemplo, distintas perspectivas). No se infiere el vínculo por proximidad temporal ni por puntuación. Los vínculos históricos sin metadatos se mantienen y generan advertencia en el validador. El validador también comprueba que el método registrado sea `manual` y que la fecha de asociación, si existe, tenga formato de fecha interpretable.


## Integridad de registros de video local (v48)
El validador del conjunto contrasta cada registro de `sequenceVideos` con su secuencia técnica y perfil de arquero. Bloquea videos huérfanos, referencias duplicadas, diferencias de propietario entre video y secuencia, perfiles inexistentes, blobs ausentes/no válidos y huellas SHA-256 con formato incorrecto. Los videos sin huella generan advertencia, pero no se bloquean por ese único motivo para mantener compatibilidad con capturas históricas o navegadores sin Web Crypto.

Este control verifica integridad referencial y metadatos locales; no inspecciona el contenido audiovisual, no detecta videos recodificados ni demuestra independencia entre tomas. La huella SHA-256 sigue identificando únicamente archivos binarios idénticos. La validación se ejecuta sobre el almacén local completo antes de evaluar la partición seleccionada.


## Sincronización temporal de video y landmarks (v49)
El preflight del dataset compara, para cada captura con video, las marcas monotónicas del análisis de pose (`timestampMs`) con el tiempo relativo a la grabación (`videoTimeMs`). Comprueba que exista el video esperado, que el Blob no esté vacío, que ambas líneas temporales sean monotónicas, que el desplazamiento entre relojes permanezca estable y que el último frame de pose no exceda la duración registrada del video más una tolerancia conservadora. Los registros antiguos sin `videoTimeMs` se marcan para revisión, no se descartan automáticamente; las capturas sin video continúan siendo válidas como secuencias solo de landmarks.

Los umbrales de desviación y duración son controles heurísticos de integridad temporal. No decodifican el archivo, no comparan imágenes reales con landmarks ni certifican sincronización audiovisual a nivel de códec. La validación se muestra en el informe de particiones y no reescribe datos históricos.


## Seguimiento de cabeza y línea ocular (v50)
La cámara dibuja una línea horizontal discontinua que sigue el punto medio de los ojos, el segmento que une ambos ojos para observar inclinación, el eje oreja-nariz y la referencia hombro-oreja. Las mismas referencias se dibujan al recorrer los fotogramas guardados. Se registran altura ocular en imagen, altura ocular relativa al torso, inclinación ocular, inclinación de cabeza respecto a la línea de hombros y, solo en vista lateral, ángulo de cabeza y proyección de adelantamiento de cabeza en longitudes de torso.

El adelantamiento se estima proyectando el desplazamiento oreja-hombro sobre la dirección oreja-nariz. En vista frontal no se informa adelantamiento anterior porque esa perspectiva no permite estimarlo de forma fiable. Son mediciones 2D dependientes de cámara; no equivalen a una evaluación clínica ni a una reconstrucción 3D. Las comparaciones deben usar la misma perspectiva y una línea base neutral individual revisada por el entrenador.


## Línea base neutral de cabeza por arquero (v51)
Cada arquero puede guardar una postura neutral intencional por modalidad y perspectiva de cámara. La calibración usa hasta 25 muestras recientes y exige al menos 15 muestras por métrica con confianza mínima 0.65; utiliza la mediana y rechaza la calibración cuando la dispersión mediana supera límites de estabilidad predefinidos. La referencia queda guardada en el registro local del arquero, separada por arco y vista.

Durante la captura se compara cada frame con esa referencia fija. Los cambios de altura ocular relativa al torso, inclinación ocular/cabeza y adelantamiento de cabeza se muestran como diferencias numéricas; una línea morada muestra la altura ocular neutral proyectada sobre el torso actual. La referencia se copia a la secuencia y a cada frame para reproducir la misma línea en el análisis histórico. Una vista frontal no contiene una estimación de adelantamiento anterior.

Los límites de cambio son umbrales heurísticos de detección de variación, no límites de seguridad, criterios de buena técnica ni diagnósticos. La postura neutral la elige el usuario/entrenador y no se considera automáticamente correcta. Para comparar sesiones deben mantenerse constantes perspectiva, encuadre, distancia y configuración de cámara.


## Evolución temporal de la cabeza por fase (v52)

El reproductor de revisión presenta una gráfica sincronizada con el frame seleccionado para cuatro métricas: adelantamiento de cabeza, inclinación cabeza-hombros, inclinación adelante/atrás y altura ocular relativa. Los resúmenes por fase requieren al menos tres muestras confiables por métrica; en caso contrario se informa que los datos son insuficientes. Las etiquetas manuales de intervalos tienen prioridad sobre las estimaciones automáticas. Las fases automáticas se muestran como heurísticas, y el sistema no separa de forma fiable anclaje de apuntado mediante pose corporal sola. La medición continúa siendo 2D y depende de perspectiva, calibración y visibilidad; no es una validación clínica ni biomecánica certificada.


## Análisis de manos y dedos por fase (v53)

El reproductor de revisión incluye una evolución temporal de la separación pulgar–índice y de la flexión del índice, con cursor sincronizado al frame seleccionado. El resumen separa las manos según la etiqueta Left/Right devuelta por MediaPipe, agrupa muestras por intervalos manuales o fases automáticas explícitamente heurísticas, y presenta cobertura y continuidad de detección. Se calculan estadísticas descriptivas de ángulos de flexión para pulgar, índice, medio, anular y meñique, distancias normalizadas entre puntas de dedos y cambios por segundo solo cuando hay detecciones consecutivas con un intervalo temporal corto. Se requieren tres muestras para resumir una métrica.

Estas medidas son geometría 2D/3D relativa estimada por el modelo, no miden presión de agarre, fuerza, tensión de cuerda, contacto real con cuerda o disparador, ni identifican con certeza la mano de arco o de cuerda. La etiqueta Left/Right es la clasificación del modelo y puede verse afectada por espejo, perspectiva y oclusiones. La suelta automática sigue siendo candidata y debe ser confirmada por revisión humana.


## Asignación funcional de manos, anclaje y seguimiento (v54)

El perfil del arquero permite asignar explícitamente las etiquetas Left/Right del modelo a mano de cuerda y mano de arco. La asignación se guarda en el perfil local y no se infiere de la lateralidad, la modalidad ni la vista. El análisis de revisión calcula distancias relativas entre muñeca/punta del índice y referencias faciales (ojo/nariz), normalizadas por el ancho facial estimado, además de un proxy de desplazamiento posterior a la fase de suelta. Los intervalos manuales tienen prioridad sobre fases automáticas.

Debe configurarse el tipo de liberación: dedos (recurvo) o disparador (compuesto). En compuesto, la apertura de dedos no se interpreta como liberación. El desplazamiento de muñeca no confirma el instante real de salida de la flecha. Las distancias son descriptores de imagen dependientes de perspectiva, oclusión y calidad de landmarks; no representan un punto de anclaje anatómico certificado ni mediciones físicas. Las comparaciones entre secuencias requieren la misma cámara, vista, encuadre, modalidad y configuración de liberación.


## Repetibilidad técnica entre disparos (v55)

El panel de consistencia compara secuencias del mismo arquero vinculadas explícitamente a flechas. Resume cada secuencia primero y luego compara entre disparos mediante mediana, desviación absoluta mediana (MAD) y rango. Se exige un mínimo de tres secuencias compatibles por grupo. Los grupos se separan por modalidad, perspectiva, configuración de captura, asignación funcional Left/Right de mano de cuerda/arco y tipo de liberación. Las métricas corporales y de manos se resumen por fase cuando existe cobertura suficiente; las fases automáticas se mantienen identificadas como heurísticas.

La MAD expresa dispersión descriptiva y no es una puntuación, un umbral universal de calidad ni un criterio para corregir la técnica. Las comparaciones por fase deben preferir intervalos revisados manualmente. Una configuración de cámara ausente se marca como no confirmada aunque las secuencias compartan el mismo valor vacío. Los grupos con menos de tres disparos no producen una conclusión de repetibilidad.


## Experiencia multidispositivo e instalación (v56)

La interfaz se desarrolla con estrategia responsive-first para teléfonos, tabletas y PC. Los puntos de adaptación visual se resuelven mediante CSS y características de viewport, orientación y tipo de puntero; el perfil de dispositivo en la cabecera es informativo y no bloquea funciones por marca o modelo. Se contemplan áreas seguras, alturas dinámicas del navegador móvil, controles táctiles de al menos 44 px, formularios apilados en móvil, tablas desplazables horizontalmente y panel de cámara adaptado a orientación vertical u horizontal.

La PWA conserva modo standalone y ofrece instalación contextual: evento de instalación del navegador cuando está disponible y guía manual para Safari en iPhone/iPad u otros navegadores sin evento instalable. Para cámara e instalación se requiere contexto seguro HTTPS (excepto localhost) y soporte del navegador. La detección de capacidades es orientativa: no garantiza rendimiento de inferencia, compatibilidad de todos los modelos ni disponibilidad de cámara. No se fuerza orientación de pantalla ni se presupone una cámara específica.

**Alcance de esta etapa:** base de adaptación visual e instalación. Aún hace falta probar físicamente el flujo de cámara, grabación, reproducción, permisos, memoria y rendimiento en distintos teléfonos/tabletas y navegadores antes de declarar compatibilidad certificada.


## Seguimiento longitudinal robusto entre sesiones (v57)

El panel longitudinal resume primero cada secuencia con la mediana de sus muestras corporales confiables (confianza mínima 0.65 y al menos tres muestras por métrica), y después resume cada sesión con la mediana de sus secuencias. De esta manera, una grabación extensa no domina el resultado. Las sesiones se ordenan por fecha y se muestran el cambio entre primera y última sesión, la dispersión MAD y, cuando existen al menos tres sesiones fechadas, una pendiente robusta Theil–Sen expresada por 30 días.

Los grupos se separan por arquero, modalidad, perspectiva, configuración de captura y asignación funcional de manos/tipo de liberación. Para considerar el montaje conocido se exige distancia y altura positivas, inclinación registrada (se admite 0°) y encuadre de cuerpo completo. Los grupos con configuración incompleta se marcan como no confirmados y no presentan pendiente como tendencia comparable. Con solo dos sesiones se muestra el cambio descriptivo, sin estimar pendiente. Se excluyen secuencias huérfanas, sin fecha válida o con sesión de otro arquero.

La pendiente, MAD y diferencias son descriptores estadísticos, no umbrales universales ni evidencia automática de mejora. El análisis actual usa métricas corporales globales por secuencia; la interpretación por fase y la validación con video real siguen requiriendo revisión humana. Cambios de equipo, fatiga, entrenador, entorno o protocolo no registrados pueden explicar parte de las diferencias. El módulo no sincroniza datos entre dispositivos; los registros continúan locales en cada instalación.


## Transferencia no destructiva entre dispositivos (v58)

La copia JSON puede trasladarse manualmente entre instalaciones de celular, tablet y PC. La nueva opción **Combinar datos de otro dispositivo** importa perfiles, sesiones, flechas, secuencias y videos sin limpiar el almacenamiento local. Los registros con IDs nuevos se agregan; los registros idénticos se omiten; si un mismo ID contiene información diferente, se informa como conflicto y se conserva intacto el registro local. Los videos solo se consideran idénticos cuando coinciden la huella SHA-256 y el tamaño; si no hay huella, no se declara equivalencia y se informa conflicto.

La opción **Restaurar copia completa** conserva su comportamiento anterior y reemplaza todos los datos locales tras confirmación. Se recomienda exportar una copia antes de restaurar. La combinación no sincroniza automáticamente, no resuelve conflictos ni transmite datos por internet: el traslado se realiza mediante un archivo JSON que el usuario mueve entre dispositivos. La sincronización en nube requerirá una etapa posterior con autenticación, backend, cifrado en tránsito y reposo, control de versiones, resolución explícita de conflictos y política de privacidad.


## Registro incremental de cambios local (v59)

La base IndexedDB se actualiza a versión 4 e incorpora el almacén `syncChanges`. Cada alta, modificación o eliminación hecha mediante la capa de datos registra, en la misma transacción, el almacén, identificador de entidad, operación, fecha y dispositivo de origen. También se registran las eliminaciones en cascada al borrar un arquero y los cambios producidos al restaurar o combinar una copia.

El panel permite exportar un paquete incremental desde un cursor numérico por dispositivo. El paquete agrupa múltiples escrituras de una misma entidad y conserva su último estado; incluye instantáneas de registros actuales, tombstones de eliminaciones y blobs de video codificados para transporte. La exportación informa el cursor nuevo para que el usuario lo guarde y lo utilice en la siguiente extracción.

**Límite importante:** esta etapa crea trazabilidad local y paquetes incrementales; todavía no importa ni aplica deltas, no transmite automáticamente y no implementa backend, cuentas, autenticación ni sincronización en nube. El cursor debe mantenerse separado por instalación de origen. La siguiente etapa deberá definir el protocolo de recepción, idempotencia, control de versiones y conflictos antes de conectar un servidor.


## Recepción incremental entre dispositivos (v60)

El panel de copia de seguridad permite importar paquetes incrementales JSON exportados desde otra instalación. Cada dispositivo de origen conserva un cursor de recepción independiente en IndexedDB. Los paquetes ya aplicados se reconocen como repetidos; los paquetes que saltan cambios pendientes se rechazan y los paquetes parcialmente solapados se filtran por el cursor confirmado.

La importación agrega registros nuevos y omite los que ya son idénticos. Si un ID ya existe con contenido diferente, no sobrescribe el registro local: guarda un conflicto persistente con el dispositivo, entidad, operación y contenido entrante. Las eliminaciones (tombstones) tampoco borran automáticamente una fila local existente; se registran como conflicto para revisión. Los cambios aceptados se anotan en el diario local para poder exportarse posteriormente desde este dispositivo. La escritura de datos, conflictos y cursor de origen se confirma en una sola transacción IndexedDB.

**Límites:** la recepción es manual mediante archivos; no hay sincronización automática, backend, cuentas ni nube. Los conflictos quedan almacenados para una futura interfaz de resolución, pero esta versión no los resuelve automáticamente. Para datos críticos, conserva copias completas antes de transferir paquetes.

## Revisión y resolución de conflictos (v61)

El panel de copia de seguridad muestra los conflictos recibidos que siguen pendientes. Para cada registro permite conservar explícitamente la versión local o aceptar la versión del dispositivo de origen. Aceptar la versión remota solicita confirmación y reemplaza el registro; aceptar una eliminación solicita confirmación antes de borrar la fila local. Conservar la versión local no modifica el registro.

Las decisiones quedan guardadas con estado y fecha de resolución. Cuando se acepta una versión remota, la decisión también se registra en el diario local de cambios para que pueda propagarse en una exportación incremental posterior. Los conflictos resueltos dejan de aparecer en la bandeja pendiente, pero permanecen en IndexedDB como historial.

Esta pantalla no sustituye una copia de seguridad y no realiza sincronización automática. La selección de una versión es una decisión explícita del usuario; se recomienda revisar el ID y el dispositivo de origen antes de aceptar una sustitución o eliminación.


## Integridad referencial en transferencias incrementales (v62)

Antes de aceptar un paquete incremental se validan los vínculos de los registros entrantes contra la combinación de datos locales y registros recibidos. Se comprueba que las sesiones apunten a arqueros existentes; que flechas y secuencias con sesión pertenezcan al mismo arquero; que una secuencia vinculada a una flecha coincida en arquero y sesión; y que cada video haga referencia a una secuencia del mismo arquero.

La validación se realiza primero sobre la estructura del paquete de origen y después sobre las altas que realmente se incorporarían al dispositivo receptor. Esto evita aceptar hijos huérfanos cuando una referencia remota entra en conflicto con una versión local diferente. Los registros históricos sin campos opcionales de sesión o flecha se mantienen compatibles; no se bloquean por referencias que nunca declararon.

Los errores de integridad rechazan el paquete completo antes de escribir registros, conflictos o cursor. No se eliminan automáticamente filas existentes y la resolución de conflictos continúa siendo explícita. Esta protección no sustituye una auditoría completa de la base local ni una prueba real de transferencia entre dispositivos.


## Selección de cámara frontal/trasera (v63)

En captura móvil se puede seleccionar la cámara trasera (principal) o la frontal (modo selfie). El botón **Cambiar cámara** alterna entre ambas mientras se trabaja en una sesión. Si hay una secuencia en grabación, se cierra y se guarda antes de reiniciar la cámara seleccionada; no se cambia el perfil del arquero ni la sesión activa.

La perspectiva biomecánica (lateral izquierda/derecha, frontal o superior) es un ajuste separado de la cámara física del teléfono. En modo selfie se refleja únicamente la previsualización para que resulte natural; los frames y coordenadas que recibe el modelo se mantienen en el espacio original del flujo de cámara, sin aplicar un espejo CSS a los datos. Cada frame y secuencia registra `cameraFacingMode`.

La cámara frontal puede ofrecer menor resolución o un encuadre/distorsión diferente según el teléfono. Para comparaciones longitudinales, mantén cámara, perspectiva, distancia, altura, zoom y orientación constantes. El cambio de cámara no convierte automáticamente una vista selfie en una vista frontal biomecánica validada.


## Robustez y trazabilidad de cámara móvil (v64)

El inicio de captura valida que la pista de video activada corresponda a la cámara solicitada cuando el navegador expone el dato `facingMode`. Si el navegador reporta explícitamente la cámara opuesta, la captura se rechaza para evitar etiquetar una toma selfie como trasera o viceversa. Si el navegador no expone ese dato, se registra como desconocido, sin asumir que la comprobación fue confirmada.

Cada secuencia guarda metadatos no identificables de captura: modo solicitado, modo reportado, resolución y frecuencia de cuadros cuando el navegador los proporciona. No se almacena el identificador físico de la cámara.

Al alternar cámara, la secuencia en curso se guarda antes del reinicio y se reinicia el conteo de visibilidad requerido para grabar, porque el nuevo encuadre debe superar nuevamente el protocolo. Si la cámara seleccionada no puede activarse, la aplicación intenta recuperar la cámara anterior y comunica el resultado. La perspectiva biomecánica continúa siendo independiente del lente frontal/trasero. Los análisis de repetibilidad y progresión también separan las secuencias por cámara frontal/trasera, para no mezclar capturas con ópticas y perspectivas de imagen potencialmente distintas.


## Panel de estado de sincronización manual (v65)

El panel local muestra el identificador de este dispositivo, el último número de cambio del historial, la cantidad de eventos registrados por almacén, los dispositivos de origen importados, el cursor recibido más reciente por cada origen y los conflictos pendientes. La fecha mostrada corresponde a la última importación incremental guardada en este equipo.

El cursor de un origen es el último cambio de ese dispositivo que recibió este equipo. Para preparar el siguiente paquete desde el dispositivo de origen, consulta ese valor en el equipo receptor e introdúcelo en el campo de exportación del origen. Esto facilita continuar transferencias incrementales sin reenviar todo el historial.

El panel no crea sincronización automática ni conexión en la nube: el intercambio sigue siendo manual mediante archivos JSON. El botón de actualización vuelve a consultar el estado local; el panel también se actualiza al importar paquetes o resolver conflictos.


## Exportación incremental con instantánea transaccional (v66)

La generación de un paquete incremental consulta el diario de cambios y los registros de los cinco almacenes de entidades dentro de una única transacción IndexedDB de solo lectura. Esto entrega una vista consistente de los datos y evita combinar eventos del diario con instantáneas de registros leídas en momentos distintos si hay escrituras concurrentes. La conversión de videos a Data URL se realiza después de completar la transacción, para no mantener abierta la transacción mientras se procesan blobs.

La exportación sigue siendo manual mediante archivos JSON. Esta mejora garantiza consistencia de la lectura local; no implementa sincronización automática ni sustituye las pruebas de transferencia real entre dispositivos.


## Recepción incremental atómica ante importaciones simultáneas (v67)

La recepción incremental prepara y decodifica los videos antes de abrir la transacción. Después lee el cursor del dispositivo de origen y los cinco almacenes de entidades dentro de una única transacción IndexedDB de lectura/escritura. La validación, la planificación y las escrituras se ejecutan dentro de esa misma transacción, sin ceder el control entre la lectura del estado y su aplicación.

Esto serializa las importaciones concurrentes que comparten los almacenes, evita planificar dos veces desde un cursor obsoleto y evita que una importación atrasada haga retroceder el cursor confirmado. Los datos, conflictos, cambios locales y cursor se confirman juntos. La transferencia sigue siendo manual y requiere pruebas reales entre dispositivos.


## Pantalla completa y superposición persistente de pose (v68)

El reproductor sincronizado conserva el video original y el canvas de landmarks como una sola superficie al entrar en pantalla completa. Se refuerzan las reglas de tamaño y capas para navegadores compatibles, y se vuelve a dibujar el frame seleccionado al cambiar el estado de pantalla completa. El control cambia su etiqueta para permitir salir de esa vista. La exportación compuesta continúa generando un archivo WebM con el video y la pose dibujada sobre el mismo fotograma; el audio se incorpora cuando el navegador expone una pista capturable.

**Validación pendiente:** se requieren pruebas reales en Chrome Android, Safari iOS y navegadores de escritorio. La disponibilidad de pantalla completa, captura de audio y exportación WebM depende del navegador; no se declara compatibilidad universal ni se considera validada la precisión biomecánica por esta mejora visual.

## Exportación compuesta con selección de contenedor (v69)

La exportación de video con pose superpuesta ahora prioriza MP4/H.264 cuando el navegador declara compatibilidad con MediaRecorder y, si no está disponible, conserva la ruta alternativa WebM/VP9, VP8 o WebM genérico. La extensión del archivo descargado y el mensaje de confirmación se derivan del tipo MIME realmente producido, evitando etiquetar un WebM como MP4 o viceversa. El audio original se incorpora cuando el navegador permite capturar su pista desde el reproductor.

**Validación pendiente:** la compatibilidad de MediaRecorder con MP4/H.264, la captura de audio y la reproducción del archivo exportado deben verificarse en Chrome Android, Safari iOS y navegadores de escritorio. La selección de MIME es una negociación con el navegador, no una garantía de que todos los reproductores externos acepten el archivo. No se declara prueba real de exportación en dispositivos en esta actualización.

## Visión artificial de implementos de arquería (v70 · preparación del detector)

Se amplió el catálogo de componentes por modalidad y el flujo de etiquetado humano de frames para construir datasets independientes:

- **Recurvo:** cuerda, palas superior e inferior, cuerpo/riser, empuñadura, flecha, reposaflechas, punto de encoque, mira, clicker, plunger, protector de dedos/tab, forro de cuerda y estabilizadores (largo y laterales).
- **Compuesto:** cuerda, palas superior e inferior, cuerpo/riser, empuñadura, flecha, reposaflechas, punto de encoque/D-loop, cables superior e inferior, levas superior e inferior, mira/scope, peep sight, disparador mecánico, guía y deslizador de cables, rueda guía superior, perno de pala, forro de cuerda y estabilizadores.

El panel de equipamiento muestra explícitamente el estado del detector: **no hay pesos ONNX/TFLite ni runtime de inferencia instalados en el repositorio**. Por tanto, no se habilita detección automática ni se dibujan cajas ficticias. Las cajas y puntos clave actuales son anotaciones manuales, revisables y aprobables para generar el dataset de entrenamiento. La presencia de un esquema de tracking no equivale a un detector entrenado.

Para activar la detección real faltan: capturas etiquetadas y aprobadas con diversidad de arqueros, fondos, luces, distancias y perspectivas; entrenamiento y evaluación separados para recurvo y compuesto; exportación de pesos ONNX/TFLite y manifiestos de clases; e integración del runtime de inferencia en navegador. Hasta superar esa validación, el sistema debe informar componente ocluido/no detectado y nunca inventar su posición.

El service worker ahora incluye los módulos de anotación, tracking, validación de detector, carga de modelo y calibración para que la estructura de equipamiento esté disponible en la caché de la PWA.


## Auditoría del conjunto de implementos (v37)

El módulo de anotación incorpora el botón **Auditar conjunto** para la modalidad y el arquero seleccionados. El informe resume, por clase, objetos y anotaciones aprobadas, número de arqueros y secuencias, y perspectivas de cámara observadas. También muestra las particiones train/validation/test, anotaciones aprobadas sin partición, clases sin muestras aprobadas, anotaciones estructuralmente inválidas y posibles cruces de un mismo arquero entre particiones.

El auditor corrige el conteo de anotaciones por clase: varios objetos de la misma clase dentro de una imagen cuentan como varios objetos, pero como una sola anotación. Los estados del informe son descriptivos: bloqueado ante errores o fuga entre particiones; necesita curación si faltan asignaciones o clases; y requiere revisar volumen/diversidad antes de cualquier entrenamiento cuando la estructura básica está completa.

Para este proyecto se mantiene la separación por arquero y se recomienda conservar juntos todos los frames de una misma secuencia. La división debe reflejar la generalización que se espera al desplegar el detector; los frames vecinos de un mismo video no deben repartirse al azar entre entrenamiento y validación. La auditoría no detecta duplicados visuales ni certifica calidad de cajas, keypoints, diversidad, precisión o suficiencia estadística. Referencia metodológica: Ultralytics, [Split the Dataset Correctly](https://academy.ultralytics.com/courses/dataset-readiness-for-yolo/split-the-dataset-correctly).

El botón de auditoría no ejecuta entrenamiento ni inferencia y no cambia las etiquetas existentes. La detección automática de arco, cuerda, levas y demás implementos sigue pendiente de pesos entrenados y runtime de inferencia real.


## Captura de datos para el detector de implementos

Se añadió [DATA-COLLECTION-GUIDE.md](models/equipment/DATA-COLLECTION-GUIDE.md) con el material que se debe recopilar, vistas, diversidad, protocolo de anotación, privacidad y flujo de entrenamiento/integración. Las cantidades propuestas son metas orientativas para un piloto, no garantías de precisión. Se recomienda separar arqueros y secuencias completas entre train/validation/test y revisar métricas por clase, especialmente para componentes finos.
