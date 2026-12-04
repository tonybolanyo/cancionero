# Curso de Fundamentos de Análisis Musical Digital (MIR y DSP)

> **De cero a experto en los algoritmos de detección de Tempo (BPM), Compás, Tonalidad, Acordes, Bajo, Inversiones y Estructura Musical.**

Este curso constituye un estudio técnico y científico completo sobre los algoritmos de **Recuperación de Información Musical** (*Music Information Retrieval*, MIR) y **Procesamiento Digital de Señales** (*Digital Signal Processing*, DSP) implementados en la aplicación, así como la teoría matemática, psicoacústica y de aprendizaje automático que los sustenta en el estado del arte académico e industrial.

El objetivo de esta documentación es doble:
1. **Dominio teórico y matemático:** Comprender con rigor qué ocurre desde que una onda acústica digitalizada entra en el sistema hasta que se infieren entidades musicales de alto nivel (pulso, métrica, armadura tonal, progresión armónica, nota del bajo, inversión y forma musical).
2. **Ingeniería crítica y mejora continua:** Conocer al detalle la arquitectura exacta de esta aplicación (archivos, parámetros, umbrales y compromisos de rendimiento en navegador), identificar sus fortalezas y debilidades estructurales y trazar rutas concretas de evolución hacia el estado del arte.

---

## Mapa del Curso

| Capítulo | Título | Temas Principales | Código Asociado |
| :--- | :--- | :--- | :--- |
| **[Capítulo 1](01-arquitectura-dsp-y-senal.md)** | **Señal Digital, Web Audio y Arquitectura DSP** | PCM, Nyquist, STFT vs. Goertzel vs. CQT, calibración de afinación ($A_4$), detector YIN, Web Workers *zero-copy* y flujo híbrido DSP/IA. | `webAudioAnalyzer.ts`, `bufferUtils.ts`, `tuning.ts`, `audioAnalysisService.ts` |
| **[Capítulo 2](02-deteccion-tempo-bpm-y-pulso.md)** | **Detección de Tempo (BPM), Onsets, Beat Tracking y Compás** | Funciones de detección de ataques (ODF), autocorrelación, flujo espectral, programación dinámica de Ellis, saliencia métrica multicriterio y sub-rejillas 2x/3x. | `tempo.ts`, `onsets.ts`, `beatWorker.ts`, `meter.ts` |
| **[Capítulo 3](03-cromagramas-y-deteccion-tonalidad.md)** | **Cromagramas (PCP/HPCP) y Detección de Tonalidad** | Invariancia de octava, HPCP de Essentia WASM, cromagrama Goertzel multibanda con supresión de transitorios, Krumhansl-Schmuckler y modos. | `chroma.ts`, `keyDetection.ts`, `keyAnalysis.ts`, `keyAnalysis.worker.ts`, `harmonyEngine.ts` |
| **[Capítulo 4](04-deteccion-acordes-y-viterbi.md)** | **Reconocimiento de Acordes y Decodificación Viterbi (HMM)** | Plantillas armónicas (11 cualidades), cromagrama síncrono al pulso, fusión de bandas, Modelos Ocultos de Markov, priors diatónicos, parsimonia y penalización métrica. | `chords.ts`, `keyAnalysis.worker.ts` |
| **[Capítulo 5](05-deteccion-bajo-e-inversiones.md)** | **Detección de Bajo, Acordes con Barra e Inversiones** | Separación espectral en graves (40–180 Hz) y *low-mid* (180–370 Hz), validación de duración, suavizado temporal, resolución de *slash chords*, inversión y *voicing* en guitarra/piano. | `chroma.ts`, `chords.ts`, `chordDiagrams.ts`, `chordDictionaryService.ts` |
| **[Capítulo 6](06-estructura-musical-y-analisis-avanzado.md)** | **Estructura Musical (SSM) y Análisis Híbrido con IA** | Matriz de Auto-Similitud (SSM), kernel tablero de ajedrez de Foote (*Checkerboard Novelty*), agrupamiento de repeticiones, etiquetado de secciones y rol de Gemini multimodal. | `structure.ts`, `structureAnalysis.worker.ts`, `server.ts` |
| **[Capítulo 7](07-comparativa-limitaciones-y-hoja-de-ruta.md)** | **Síntesis Comparativa, Modos de Fallo y Hoja de Ruta** | Diagnóstico de errores reales, tabla comparativa DSP clásico vs. Deep Learning (MIREX) y plan de mejoras priorizado (CQT, NNLS, HTDemucs, BeatNet, Transformers). | Transversal a toda la arquitectura |
| **[Capítulo 8](08-bibliografia-y-recursos-online.md)** | **Bibliografía Científica, Herramientas y Librerías Online** | Artículos fundacionales revisados por pares, libros de referencia, simuladores interactivos, software de inspección MIR y librerías open-source. | Referencias externas y ecosistema |
| **[Glosario](glosario.md)** | **Glosario Técnico (MIR, DSP y Teoría Musical)** | Diccionario alfabético de más de 80 términos técnicos con definiciones formales y enlaces cruzados a los capítulos. | Transversal a todo el curso |

---

## Arquitectura General del Pipeline de Análisis

La aplicación sigue una estrategia **Local-First (100 % en navegador)** respaldada por Web Audio API, WebAssembly (`Essentia.js`) y Web Workers, con una vía opcional de inferencia semántica en servidor mediante IA multimodal.

```mermaid
flowchart TD
    A["Archivo de Audio (MP3, WAV, FLAC, M4A, OGG)"] --> B{"¿Usar IA de servidor?<br/>(Opcional con sesión autorizada)"}
    B -- "Sí (/api/analyze-audio)" --> C["Gemini Multimodal<br/>(Inferencia semántica global)"]
    B -- "No (Por defecto / Fallback seguro)" --> D["Web Audio API: decodeAudioData()"]
    D --> E["AudioBuffer PCM -> Mezcla Mono Float32Array"]

    E --> F["1. Tempo y Offset<br/>(web-audio-beat-detector / Autocorrelación)"]
    E --> G["2. Onsets y Beat Grid<br/>(@audio/beat en BeatWorker)"]

    F --> H["3. Pre-estimación de Compás y Downbeats<br/>(meter.ts: Saliencia + Autocorrelación)"]
    G --> H

    E --> I["4. Calibración de Afinación A4<br/>(tuning.ts: Histograma 5 cents Goertzel)"]
    E --> J["5. Cromagrama Triple Banda<br/>(40-180 Hz, 180-1200 Hz, 600-2000 Hz)"]
    G --> J

    H --> K["6. Essentia.js WASM Worker<br/>(HPCP + KeyExtractor + TonalExtractor)"]
    I --> K
    J --> K

    K --> L["7. Decodificador Viterbi HMM Métrico-Tonal<br/>(Priors de Tonalidad + Círculo de Quintas + Compás)"]
    J --> L

    L --> M["8. Estabilizador de Bajo e Inversiones<br/>(Slash Chords + Clasificación 1ª/2ª/3ª + Registro MIDI)"]
    J --> N["9. Segmentación Estructural SSM<br/>(Foote Checkerboard Novelty + Clustering)"]
    L --> N

    M --> O["Resultado Unificado: AudioAnalysisResult"]
    N --> O
    C --> O
```

---

## Itinerarios de Estudio Recomendados

### 1. Itinerario para Músicos y Productores
Si tu interés principal es entender **por qué** el sistema acierta o se equivoca al etiquetar un acorde, una inversión (`D/F#`), un compás compuesto (`6/8` frente a `3/4`) o el tempo doble/mitad:
- Empieza por el [Glosario](glosario.md) como consulta rápida.
- Lee las secciones conceptuales de los Capítulos [2 (Tempo y Compás)](02-deteccion-tempo-bpm-y-pulso.md), [3 (Tonalidad)](03-cromagramas-y-deteccion-tonalidad.md), [4 (Acordes)](04-deteccion-acordes-y-viterbi.md) y [5 (Bajo e Inversiones)](05-deteccion-bajo-e-inversiones.md).
- Revisa el catálogo de modos de fallo del [Capítulo 7](07-comparativa-limitaciones-y-hoja-de-ruta.md).

### 2. Itinerario para Ingenieros de Software y DSP
Si quieres dominar la implementación exacta en TypeScript, Web Audio API y WebAssembly para depurar, optimizar o extender el motor:
- Sigue el orden secuencial desde el [Capítulo 1](01-arquitectura-dsp-y-senal.md) hasta el [Capítulo 7](07-comparativa-limitaciones-y-hoja-de-ruta.md).
- Presta especial atención a las fórmulas de normalización, diseño de filtros (Goertzel vs. FFT, paso bajo IIR), programación dinámica (Viterbi) y gestión de memoria WASM/Workers.

### 3. Itinerario de Investigación y Estado del Arte (MIR)
Si buscas llevar la aplicación más allá del DSP clásico en navegador hacia modelos neuronales, separación de fuentes y evaluación científica rigurosa:
- Estudia las secciones de **Debilidades** y **Opciones de Mejora** de cada capítulo.
- Profundiza en el [Capítulo 7 (Hoja de Ruta SOTA)](07-comparativa-limitaciones-y-hoja-de-ruta.md) y explora las fuentes primarias del [Capítulo 8 (Bibliografía y Recursos)](08-bibliografia-y-recursos-online.md).

---

## Resumen Ejecutivo de Tecnologías Empleadas en la Aplicación

| Dimensión Musical | Algoritmo Principal en la App | Respaldo (*Fallback*) | Complejidad Computacional |
| :--- | :--- | :--- | :--- |
| **Tempo (BPM)** | `web-audio-beat-detector` (filtrado paso bajo + picos + histograma IOI) | `detectBPM()` en `webAudioAnalyzer.ts` (envolvente RMS 20 ms + ODF + autocorrelación 60–180 BPM) | $O(N \log N)$ / $O(F \cdot L)$ |
| **Onsets y Beats** | `@audio/beat` en Web Worker (flujo espectral + programación dinámica tipo Ellis) | Rejilla sintética uniforme a partir de BPM y *offset* | $O(N \log N)$ |
| **Compás y Downbeats** | Saliencia acústica + armonía + autocorrelación normalizada + sub-rejillas 2x/3x | Compás por defecto `4/4` si la saliencia es plana | $O(B \cdot K)$ |
| **Afinación ($A_4$)** | Histograma circular de 5 cents con Goertzel (110–660 Hz) + interpolación parabólica | Referencia estándar $A_4 = 440\text{ Hz}$ | $O(M \cdot B)$ |
| **Tonalidad y Escala** | `Essentia.KeyExtractor` (HPCP + perfil `'bgate'`) en WASM | Cromagrama Goertzel + correlación Pearson Krumhansl-Schmuckler | $O(F \cdot \text{NFFT} \log \text{NFFT})$ |
| **Acordes** | `Essentia.TonalExtractor` + cromagrama síncrono al pulso + **Viterbi HMM** métrico-tonal | `TemplateChordRecognizer` (132 plantillas, similitud coseno) + Viterbi | $O(T \cdot S^2)$ |
| **Bajo e Inversiones** | Banda grave Goertzel (40–180 Hz) + respaldo *low-mid* (180–370 Hz) + validación temporal | Clasificación por intervalo desde tónica (`root`, `1st`, `2nd`, `3rd`, `slash`) | $O(T \cdot M_{\text{bass}})$ |
| **Estructura Musical** | Matriz de Auto-Similitud (Chroma + RMS) + *Checkerboard Novelty* (Foote) + *Clustering* | Bloque único `Estrofa 1` si duración $< 3\text{ s}$ | $O(N_{\text{ssm}}^2)$ |

---

**Siguiente paso:** Comienza por el [Capítulo 1: Señal Digital, Web Audio y Arquitectura DSP →](01-arquitectura-dsp-y-senal.md)
