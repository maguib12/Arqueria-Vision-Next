# Guía de captura y anotación para el detector de implementos

## Objetivo

Construir dos conjuntos independientes: recurvo y compuesto. El objetivo del primer modelo es localizar componentes en cada frame (detección 2D); no se debe interpretar una caja 2D como reconstrucción 3D ni como medida física.

## Material que debe aportar el equipo

Por cada modalidad, recopilar videos originales y fotos de detalle. No mezclar las modalidades en un mismo conjunto de entrenamiento.

### Capturas recomendadas

- Vistas: lateral izquierda, lateral derecha y frontal. Superior solo cuando la geometría sea visible y la cámara esté estable.
- Estados: arco en reposo, preparación, apertura/tracción, anclaje/apuntado, suelta y seguimiento.
- Condiciones: iluminación interior y exterior, fondos simples y complejos, distancias diferentes, arco completo y primeros planos.
- Diversidad: varios arqueros, modelos y configuraciones de arco, accesorios, colores y fondos.
- Oclusiones: registrar ejemplos donde una pieza esté tapada, fuera de cuadro o desenfocada. Marcarla como no visible/ocluida; no dibujar una caja inventada.
- Conservar archivos originales, sin filtros, recortes ni recompresión adicional. Registrar resolución, FPS y orientación de cámara.

## Cantidades iniciales orientativas

Son metas para organizar un piloto, no garantías de precisión ni mínimos científicos:

- Piloto de una clase grande y claramente visible: intentar reunir 200–500 instancias anotadas procedentes de múltiples secuencias.
- Piezas pequeñas o finas (cuerda, cables, D-loop, peep sight, clicker): intentar 500–1.000 instancias útiles, con primeros planos y varias condiciones.
- Procurar al menos 5 arqueros y 3 sesiones/escenarios por modalidad si están disponibles. Más diversidad real es preferible a miles de frames consecutivos del mismo video.
- Reservar arqueros y secuencias completas para validación y prueba. No repartir frames vecinos del mismo video entre particiones. Mantener la prueba final intacta hasta la evaluación.

La disponibilidad de datos puede hacer que el piloto comience con menos muestras. En ese caso, el informe debe declararlo y no se debe afirmar que el modelo está listo para producción.

## Protocolo de anotación

1. Seleccionar la modalidad, arquero, secuencia y vista correctas.
2. Dibujar una caja ajustada al componente visible, sin incluir partes ajenas innecesarias.
3. Colocar al menos dos puntos de referencia anatómicos/mecánicos estables y consistentes por clase. Para piezas lineales, usar extremos visibles o puntos de contacto definidos en la rúbrica.
4. Si una pieza está parcialmente oculta, marcar solo lo realmente visible y registrar la oclusión. Si no puede localizarse, no inventar caja ni coordenadas.
5. Revisar clase, caja, keypoints, vista y metadatos antes de aprobar.
6. Mantener un protocolo consistente entre anotadores. Las discrepancias deben adjudicarse antes de usar esas etiquetas como referencia.

## Qué entregar inicialmente

- Un video original de recurvo y otro de compuesto, idealmente 1080p/30 fps o superior.
- De 10 a 20 fotografías de detalle por modalidad, si se dispone de ellas.
- Identificación de modalidad y marca/modelo de arco (opcional, pero útil).
- Vistas disponibles y nombres de los componentes que aparecen.
- Confirmación de que el material se puede utilizar para entrenar y evaluar el modelo dentro del proyecto.

No es necesario que el usuario anote manualmente todos los videos antes de compartirlos. El flujo de trabajo puede seleccionar frames representativos y preparar la anotación asistida; la revisión humana sigue siendo necesaria para generar etiquetas de referencia.

## Privacidad y consentimiento

Usar material propio o con permiso de las personas grabadas. Si no se requiere análisis facial, encuadrar para priorizar arco y brazos o difuminar rostros antes de compartir. No incluir nombres completos, datos de contacto ni información sensible en metadatos.

## Flujo técnico previsto

1. Ingesta local de videos e imágenes. La app ya permite extraer fotogramas a intervalos configurables (0,25 / 0,5 / 1 / 2 s), con tope de 120 en la interfaz y reducción máxima a 1280 px; el usuario selecciona manualmente los frames útiles para anotarlos. La extracción no sube el video a un servidor. La interfaz permite omitir fotogramas consecutivos visualmente muy similares mediante un hash perceptual de 64 bits (diferencia de Hamming, umbral inicial 5) y una diferencia media de luminancia en una firma de 16×16 píxeles (umbral inicial 0,045); conserva también una muestra periódica si han pasado 2 segundos desde el último frame seleccionado. Es una heurística de diversidad visual, no identifica poses, fases ni componentes. Puede omitir cambios sutiles; la salvaguarda periódica reduce el riesgo de perder una fase larga, pero no lo elimina. Para auditorías sensibles, desactiva el filtro y revisa la secuencia completa.
2. Anotación y revisión humana en la app.
3. Auditoría de clases, cobertura, duplicados y particiones.
4. Exportación separada de recurvo/compuesto y train/validation/test.
5. Entrenamiento fuera de la app y evaluación por clase (precision, recall, mAP, errores de localización y falsos positivos).
6. Exportación ONNX con manifiesto compatible con `src/bow-equipment-detector.js`.
7. Integración de runtime de inferencia en navegador y prueba de rendimiento en PC, Android y iOS.
8. Activación solo cuando modelo, runtime, clases y manifiesto estén verificados.

## Estado actual

La aplicación contiene esquema, anotación manual, extracción local de fotogramas, empaquetado de imágenes, auditoría y contrato de integración del detector. La selección temporal por intervalo incorpora un filtro opcional de similitud visual perceptual; no existe deduplicación semántica ni guardado masivo de todos los fotogramas extraídos. Todavía no contiene pesos entrenados ni runtime real. Por tanto, no realiza detección automática y no debe mostrar predicciones simuladas.
