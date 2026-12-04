# Capítulo 7: Síntesis Comparativa, Modos de Fallo y Hoja de Ruta hacia el Estado del Arte

> **Navegación:** [← Capítulo 6: Estructura Musical (SSM)](06-estructura-musical-y-analisis-avanzado.md) · [Índice](README.md) · [Capítulo 8: Bibliografía y Recursos →](08-bibliografia-y-recursos-online.md) · [Glosario](glosario.md)

---

## 1. Comparativa del Motor Actual frente al Estado del Arte (MIREX)

En la comunidad científica internacional de MIR (*Music Information Retrieval*), los algoritmos se evalúan anualmente en el marco **MIREX** (*Music Information Retrieval Evaluation eXchange*). La siguiente tabla sitúa las soluciones de la aplicación frente al paradigma DSP clásico y al estado del arte basado en aprendizaje profundo (*Deep Learning*).

| Tarea MIR | Motor Actual de la App | Rendimiento Típico (Estimar) | Estado del Arte Académico (SOTA) | Brecha Principal y Causa |
| :--- | :--- | :--- | :--- | :--- |
| **Tempo (BPM)** | `web-audio-beat-detector` + Autocorrelación ODF | Alto en pop/rock 4/4 con batería; vulnerable a errores $2\times / 0.5\times$ | **TCN + DBN** (*madmom*, Böck et al. 2016; *BeatNet*, Heydari et al. 2021) | Ausencia de redes temporales entrenadas en estilos sin batería y de prior probabilístico de *tactus*. |
| **Beat / Downbeat / Compás** | `@audio/beat` (Ellis DP) + `meter.ts` (saliencia + 2x/3x) | Muy sólido en métricas simples, compuestas y 5/8, 7/8 estables | **Beat Transformer** (Zhao et al. 2022) / **All-In-One** (Kim & Nam 2023) | Los modelos neuronales capturan síncopas y cambios de compás (*rubato*/modulaciones métricas) sin rejilla fija. |
| **Tonalidad y Escala** | `Essentia.KeyExtractor` (`'bgate'`) + K-S Goertzel | Alto en música tonal diatónica; confusión ocasional relativas ($C$/$Am$) | **CNNs sobre CQT** (Korzeniowski & Widmer 2018) + seguimiento local HMM | Tonalidad única global sobre 45 s; no detecta modulaciones ni modos eclesiásticos (Dórico/Mixolidio). |
| **Acordes (ACR)** | `Essentia.TonalExtractor` + Goertzel 3-bandas + Viterbi métrico | Excelente relación precisión/coste para tríadas y 7as en navegador | **BTC** (Transformer, Park et al. 2019) / **CREMA** / **Chordino NNLS** | Plantillas sin modelado de serie armónica (NNLS) y vocabulario sin 9as/11as/13as ni estado `N.C.`. |
| **Bajo e Inversiones** | Goertzel 40–180 Hz + respaldo 180–370 Hz + validación temporal | Bueno en grabaciones limpias y acústicas; sensible al 3er armónico | **Separación de fuente (HTDemucs)** + **pYIN** o redes conjuntas *chord+bass* | En mezclas densas, el bombo afinado y el 3er armónico del bajo compiten sin separación previa de fuentes. |
| **Estructura Musical** | SSM (Chroma + RMS) + *Checkerboard Novelty* + Trayectoria 8 pasos | Rápido y preciso cuando cambia armonía o dinámica | **Laplacian + MFCC** / **All-In-One** (Kim & Nam 2023) | Ceguera a cambios puramente tímbricos (entrada de batería sin cambio de acordes ni de RMS). |

---

## 2. Catálogo de Diagnóstico: Modos de Fallo Reales y por qué Ocurren

Esta guía práctica permite diagnosticar cualquier resultado inesperado de la aplicación a partir de la física de la señal y las ecuaciones del código:

### Caso 1: El BPM detectado es exactamente la mitad o el doble (ej. 72 vs 144 BPM)
- **Causa en el código:** Tanto `web-audio-beat-detector` como `detectBPM()` (`webAudioAnalyzer.ts`) operan dentro de `[60, 180]` BPM y pliegan los valores fuera de `[65, 170]`. Un patrón de *hi-hat* o bajo en corcheas rápidas o una balada con caja en 2 y 4 puede maximizar la autocorrelación al doble o a la mitad del período.
- **Solución analítica:** Verificar el *IOI* de `@audio/beat` frente a `analyzeTempo` y aplicar una función de peso perceptual centrada en $120\text{ BPM}$ (Curva de Moelants).

### Caso 2: Detecta `C` cuando la canción está en `Am` (o viceversa)
- **Causa en el código:** Ambas tonalidades comparten exactamente las mismas 7 notas. En `keyAnalysis.worker.ts`, `KeyExtractor` promedia 45 s; si el estribillo pasa largo tiempo en `C - G - F`, el histograma HPCP global favorece al relativo mayor. Luego `getKeyPriorLogProb()` en `chords.ts` refuerza los acordes de `C` (aunque por suerte `C` y `Am` comparten los mismos 6 acordes diatónicos, cambia el peso relativo de la tónica `+0.85` frente a `+0.60`).
- **Solución analítica:** Ponderar los acordes del primer *downbeat* estable y de los finales de frase/sección (cadencias).

### Caso 3: Un acorde mayor limpio aparece como `maj7` o `5` / `m`
- **Causa en el código:**
  1. En una guitarra acústica o piano con mucho *sustain*, la fundamental $C$ genera 3er armónico ($G$) y su 3ª mayor $E$ genera un 3er armónico fuerte en $B$. Como `buildAllChordTemplates()` usa plantillas ideales $[0, 4, 7]$ sin modelar armónicos superiores, la plantilla `Cmaj7` $[0, 4, 7, 11]$ puede obtener mayor similitud coseno que `C` si $B$ resuena con fuerza.
  2. Si la canción está ligeramente desafinada y la confianza de `estimateDetuningCents()` fue $< 0.35$, el cromagrama Goertzel queda desplazado.
- **Solución analítica:** Descomposición **NNLS** (*Non-Negative Least Squares*) que sustrae la serie armónica esperada de cada nota fundamental antes de clasificar el acorde.

### Caso 4: El acorde invertido detecta la quinta en el bajo (`C/G` cuando suena `C`) o falla en guitarra acústica
- **Causa en el código:**
  1. **Armónico faltante / 3er armónico:** Si los altavoces o el archivo MP3 atenúan $C_2 = 65.4\text{ Hz}$ y predomina su 3er armónico $G_3 = 196\text{ Hz}$ o $G_2 = 98\text{ Hz}$ (de la guitarra), el escaneo ascendente en `40–180 Hz` de `chroma.ts` puede elegir $G$ como primer pico local $\ge 42\%$ del máximo. Además, `resolveSlashChord()` exige solo `0.36` de confianza cuando el bajo es nota del acorde (`G` es 5ª de `C`).
  2. **Bombo afinado:** Un bombo electrónico 808 resonando en Sol durante un compás de Do puede superar el filtro `peakToMean` y disparar `C/G`.

### Caso 5: No se detecta la frontera entre Estrofa y Estribillo
- **Causa en el código:** Ambas secciones usan el mismo ciclo armónico (p. ej. `Am - F - C - G` en música pop contemporánea) y la mezcla está fuertemente comprimida en masterización, haciendo que el `normRms` apenas varíe entre ambas. Como `computeSelfSimilarityMatrix()` solo observa Cromagrama ($58\%$) y RMS ($42\%$), la SSM queda uniforme y la curva de novedad de Foote no supera `minProminence = 0.22`.

---

## 3. Hoja de Ruta de Mejoras Priorizada (De Mayor a Menor Retorno/Esfuerzo)

Las siguientes mejoras están diseñadas específicamente para ser viables en un entorno **100 % navegador (TypeScript + Web Workers + WASM / WebGPU)** sin romper la filosofía *offline-first*.

```mermaid
flowchart LR
    F1["Fase 1: DSP Puro<br/>(Bajo coste, impacto inmediato)"] --> F2["Fase 2: Modelos Clásicos Avanzados<br/>(CQT + NNLS + MFCC)"]
    F2 --> F3["Fase 3: Deep Learning en Navegador<br/>(ONNX Runtime Web / WebGPU)"]
    F3 --> F4["Fase 4: Evaluación Cuantitativa<br/>(Benchmarks MIREX automatizados)"]
```

### Fase 1: Refinamientos DSP de Impacto Inmediato (TypeScript puro)
1. **Filtro *Anti-Aliasing* Biquad antes de decimar en `chroma.ts` y `tuning.ts`:** Eliminar el plegado de frecuencias altas al submuestrear la banda grave.
2. **Compresión logarítmica en el cromagrama ($\log(1 + \gamma P)$):** Evitar que un único bajo saturado domine los 12 *bins* y oculte la 3ª del acorde.
3. **Producto Espectral Armónico (HPS) en la banda grave (40–180 Hz):** Verificar $P(f) \cdot P(2f)$ para evitar confundir una fundamental grave con su 5ª (3er armónico) y elevar ligeramente el umbral de 2ª inversión (`0.36` $\to$ `0.48`) frente a la 1ª inversión.
4. **Reconciliación Tempo–Beat Grid:** Comprobar la relación $\text{BPM}_{\text{tempo}} / \text{BPM}_{\text{beats}}$ y aplicar un prior perceptual gaussiano centrado en $120\text{ BPM}$ para reducir errores de octava rítmica.
5. **Estado explícito `N.C.` (*No Chord*) en Viterbi:** Detectar segmentos silenciosos o puramente percusivos por entropía cromática y RMS mínimo.

### Fase 2: Mejoras Algorítmicas Estructurales (MIR Clásico Avanzado)
1. **Cromagrama CQT + Descomposición NNLS (*Chordino*):** Sustituir Goertzel lineal por un banco de filtros **CQT rápido** y resolver $\min_{\mathbf{x} \ge 0} \|\mathbf{H}\mathbf{x} - \mathbf{y}\|_2^2$ donde $\mathbf{H}$ contiene los perfiles armónicos de cada nota MIDI. Esto mejora drásticamente la precisión de acordes con 7ª, *sus* y tríadas limpias.
2. **MFCC en la Matriz de Auto-Similitud (`structure.ts`):** Añadir similitud tímbrica (MFCC 1–12) a la SSM ($0.40\text{ Chroma} + 0.35\text{ MFCC} + 0.25\text{ RMS}$) para detectar entradas de batería o cambios de instrumentación aunque los acordes no cambien.
3. **Tonalidad Local / Dinámica por Sección:** Re-evaluar la tonalidad en cada bloque segmentado por la SSM para soportar modulaciones y evitar penalizar acordes en puentes o estribillos modulados.
4. **Detector pYIN en Banda Grave:** Sustituir la detección de picos por frame en `40–220 Hz` por seguimiento probabilístico pYIN + Viterbi sobre la línea de bajo.

### Fase 3: Modelos Neuronales en Navegador (WebGPU / ONNX Runtime Web)
1. **Separación de Fuentes (*Stem Separation*):** Ejecutar un modelo ligero estilo **HTDemucs / MDX-Net** cuantizado a FP16/INT8 en WebGPU (cuando el dispositivo lo soporte) para separar `bass`, `drums`, `vocals` y `other`. Analizar tempo sobre `drums`, bajo sobre `bass` y acordes sobre `other` multiplica la precisión por encima del 90 % incluso en mezclas densas.
2. **Beat & Downbeat Tracking Neuronal (BeatNet / TCN):** Reemplazar `@audio/beat` + heurísticas de `meter.ts` por una red neuronal TCN + DBN en ONNX (~3 MB) que predice *beats*, *downbeats* y tempo variable simultáneamente.
3. **Reconocimiento de Acordes basado en Transformers (BTC / CREMA):** Decodificar cromagramas CQT con un Transformer bidireccional capaz de reconocer acordes extendidos (`add9`, `6`, `9`, `mMaj7`), inversiones y `N.C.` de extremo a extremo.

### Fase 4: Evaluación Objetiva y Métricas Científicas
Para validar científicamente cualquier cambio sin depender solo de pruebas sintéticas, integrar métricas estándar MIR sobre conjuntos públicos anotados (**Isophonics Beatles**, **McGill Billboard**, **RWC Popular Music**, **GTZAN Rhythm**):
- **Tempo:** *Accuracy 1* (tolerancia $\pm 4\%$) y *Accuracy 2* (permitiendo factores $2\times, 3\times, 1/2, 1/3$).
- **Beats / Downbeats:** *F-measure* ($\pm 70\text{ ms}$), *CMLc* y *AMLt*.
- **Tonalidad:** *MIREX Weighted Score* ($1.0$ exacta, $0.5$ quinta, $0.3$ relativa, $0.2$ paralela).
- **Acordes:** *CSR* (*Chord Symbol Recall*) ponderado por duración en vocabularios `Maj/Min`, `Triads` y `Sevenths` (implementado con la librería estándar **`mir_eval`**).
- **Estructura:** *Hit Rate* a $0.5\text{ s}$ y $3.0\text{ s}$, y *Pairwise Frame Clustering F-measure*.

---

**Siguiente capítulo:** [Capítulo 8: Bibliografía Científica, Herramientas y Librerías Online →](08-bibliografia-y-recursos-online.md)
