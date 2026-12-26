# Plan Maestro de Mejoras de Precisión Musical (Detección, Sincronización, Almacenamiento y Representación)

> **Propósito:** Hoja de ruta técnica y de producto para acercar la extracción, sincronización, persistencia y visualización de acordes y rasgos musicales de **Cancionero** a la realidad musical de cada grabación (guitarra acústica, voz + guitarra, banda completa y maquetas en directo).
>
> **Criterio de ordenación:** Las **21 mejoras** están ordenadas paso a paso **de mayor a menor viabilidad y aporte de valor (ROI sobre el accuracy real)**, agrupadas en **4 fases incrementales** para poder implementarse, medirse y validarse poco a poco sin romper el flujo actual.

---

## 0. Estado de Avance (Auditoría 2026-12-25 · v2.40.0)

### A. Mejoras de Producto, Infraestructura y Calidad — ✅ Completadas
- [x] **Despliegue 0 €/mes en Cloudflare Workers con Static Assets + R2 (`cancionero-audio`)**: `worker.ts`, `wrangler.toml` con rutas `tonygb.com/cancionero` y `tonygb.com/cancionero/*`, streaming `/api/media/*` con `Range`, `/api/health`, `/api/streaming/durations`, parche CSP para Essentia WASM y `ort-wasm` por CDN para respetar el límite de 25 MiB.
- [x] **Control de despliegues y CI**: `deploy-pages.yml` pasado a ejecución manual (`workflow_dispatch`), `verify-dist-seo.mjs` (privacidad de `catalog.json`, OG PNG, límite 24 MiB y bloqueo de `_redirects` `100324`), Playwright E2E (`tests/e2e/smoke.spec.ts`) en `ci.yml`.
- [x] **SEO, OG y Sindicación**: 78 tarjetas PNG 1200×630 (canciones + álbumes + default), `og:image`/`summary_large_image` prerenderizados, `feed.xml` (RSS) y `audit:metadata` (`docs/content/METADATA_GAPS.md`).
- [x] **Experiencia de Estudio y Repertorio**: bucle de práctica progresiva (`75% → 85% → 100%`) con chips de sección, cola de escucha continua (`ListeningQueueModal`) y exportación ZIP desde álbumes, favoritos de canciones.
- [x] **Edición, Portabilidad y Multi-idioma**: importador universal (`UniversalImportModal`), configuración centralizada (`cancionero.config.json`) y selector ES/EN (`LocaleContext`).
- [x] **Privacidad y Aligerado del Catálogo Público**: `public/catalog.public.json` (440 KB vs 3.27 MB de `catalog.json`, **−86.5 %**) + **99 archivos** `public/analysis/<id>.json` bajo demanda (`hasAudioAnalysis`, `referenceA4Hz`).

### B. Estado de los 21 Pasos de Precisión Musical
- **Completados (21/21 — Fases 1, 2, 3 y 4 ✅):** Pasos **1 a 21** implementados y cubiertos por pruebas unitarias *(con integración opcional externa para separación Demucs vía `STEM_SEPARATOR_URL` en el Paso 19 y pesos ONNX/WebGPU bajo caché del usuario en el Paso 20)*.
- **Nota operativa:** Paso 19 incluye enrutamiento de 4 stems, VAD RMS vocal y respaldo estéreo Mid/Side nativo en navegador más el proxy `/api/separate-stems` (`501` limpio si no hay `STEM_SEPARATOR_URL`). Paso 20 incluye el adaptador `neuralChordAdapter.ts` (`hpcp_viterbi` / `onnx_webgpu`) con preservación de `locked`, sin empaquetar pesos binarios pesados en el repo.

### C. Verificación continua
1. Ejecutar periódicamente `node scripts/benchmark-analysis.mjs --dir ./benchmark/golden` a medida que se incorporen temas anotados manualmente por el autor.
2. Configurar opcionalmente `STEM_SEPARATOR_URL` (y `STEM_SEPARATOR_TOKEN`) si se despliega un microservicio Demucs externo.

---

## Índice Rápido

1. [Diagnóstico de Partida del Pipeline Actual](#1-diagnóstico-de-partida-del-pipeline-actual)
2. [Matriz Maestra de Priorización (Paso a Paso)](#2-matriz-maestra-de-priorización-paso-a-paso)
3. [Fase 1 — Victorias Rápidas (Alta Viabilidad · Alto Impacto)](#3-fase-1--victorias-rápidas-alta-viabilidad--alto-impacto)
4. [Fase 2 — Mejoras Estructurales de Precisión DSP y Persistencia](#4-fase-2--mejoras-estructurales-de-precisión-dsp-y-persistencia)
5. [Fase 3 — Fusión Híbrida IA + DSP, Edición Interactiva y Sincronización Fina](#5-fase-3--fusión-híbrida-ia--dsp-edición-interactiva-y-sincronización-fina)
6. [Fase 4 — Capacidades Avanzadas e I+D a Largo Plazo](#6-fase-4--capacidades-avanzadas-e-id-a-largo-plazo)
7. [Orden Recomendado de Ejecución por Sprints](#7-orden-recomendado-de-ejecución-por-sprints)

---

## 1. Diagnóstico de Partida del Pipeline Actual

La auditoría directa del código y de salidas reales persistidas en `catalog.json` muestra que la aplicación cuenta ya con una base DSP/IA notable (Essentia WASM en Worker, triple banda cromática en `chroma.ts`, decodificador Viterbi en `chords.ts`, análisis estructural por SSM en `structure.ts`, análisis multimodal Gemini en `server.ts` y motor de voicings en `chordDiagrams.ts`), pero presenta cuellos de botella concretos que degradan el *accuracy*:

1. **Detección:**
   - **Bajos invertidos ruidosos (*slash chords* espurios):** En `catalog.json` aparecen secuencias reales como `D - Em/D - D/C# - D/B - A/F# - G - G/D - G/E`, `F/C#`, `D/A#`, `C/C#` o `F/A#`. Muchos provienen de armónicos graves, pegada de bombo o formantes bajos resueltos *post-Viterbi* sin restricciones diatónicas ni comprobación temporal efectiva.
   - **Desperdicio de información espectral en Essentia:** `keyAnalysis.worker.ts` colapsa cada frame de `TonalExtractor` a un único string (`chords_progression.get(idx)`) antes de Viterbi, descartando el vector continuo HPCP y los candidatos 2º y 3º.
   - **Ausencia de separación armónico-percusiva (HPSS) y atenuación vocal:** La percusión y la melodía cantada contaminan `midChroma`/`highChroma`.
   - **Errores de octava en Tempo y rigidez ante rubato:** Se observan casos como `62 BPM` (posible *half-time* de `124 BPM`) en `catalog.json`, dos motores rítmicos separados (`tempo.ts` y `onsets.ts`) y una rejilla de tiempo constante que deriva en maquetas orgánicas sin claqueta.
   - **Tonalidad estática y afinación rígida:** `KeyExtractor` evalúa solo 45 segundos con perfil `'bgate'` (sin detectar modulaciones ni modos Dórico/Mixolidio/Frigio), `tuning` queda fijado en `'Estándar (EADGBE)'` y no se detecta la cejilla (*capo*).
2. **Sincronización:**
   - LRC únicamente a nivel de línea (`[mm:ss.xx]`), sin marcas palabra/sílaba (`<mm:ss.xx>`) ni alineación forzada letra-audio cuando ya existe la letra del autor.
   - Desconexión entre la letra con acordes (`lyrics`), las marcas `lrc` y los intervalos `audioAnalysis.chords`: corregir un acorde en un sitio no actualiza los otros, y cambiar entre tomas (`audioTakes[]`) desajusta tiempos por silencios iniciales o variaciones de interpretación.
3. **Almacenamiento:**
   - `SavedAudioAnalysis` y `lrc` son únicos a nivel de `Song`, aunque la canción tenga múltiples `AudioTake`.
   - Faltan marcas de bloqueo manual (`locked` / `userVerified`), versión de pipeline y persistencia de `beats[]`/`downbeats[]`.
   - `audioAnalysis` se serializa como un JSON gigante escapado en una sola línea dentro del YAML frontmatter de `songs/*.md` y se duplica completo en `catalog.json`.
4. **Representación:**
   - `BeatTimeline` es de solo lectura: no permite arrastrar fronteras de acordes, dividir/unir segmentos ni corregir etiquetas sobre la onda.
   - No se visibiliza la `confidence` de cada acorde ni se ofrecen alternativas top-K para corregir falsos positivos en 1 clic.
   - La lectura rítmica/armónica en directo no integra compases explícitos junto a la letra ni persiste cejilla por tema/toma.

---

## 2. Matriz Maestra de Priorización (Paso a Paso)

> Escala de **Viabilidad** (1 = muy costosa/arriesgada, 5 = inmediata y segura) y **Aporte de Valor / Accuracy** (1 = marginal, 5 = salto crítico de precisión).

| Paso | Fase | Estado | Pilar | Mejora | Viabilidad | Valor Accuracy | Esfuerzo | Archivos clave |
|---:|---|---|---|---|---:|---:|---|---|
| **1** | F1 | ✅ Hecho | Detección | Filtro armónico, validación temporal e histéresis para *slash chords* *(persistencia real + gramática estricta + absorción cruzada)* | **5/5** | **5/5** | Bajo | `src/lib/audio/chords.ts`, `src/lib/audio/chroma.ts` |
| **2** | F1 | ✅ Hecho | Detección | Detección real de afinación alternativa, compensación de *detuning* y sugerencia de cejilla *(`tuningFrequency` en Essentia + `inferGuitarTuning` + `detectSuggestedCapoFret`)* | **5/5** | **4/5** | Bajo | `src/lib/audio/tuning.ts`, `src/utils/webAudioAnalyzer.ts`, `src/workers/keyAnalysis.worker.ts` |
| **3** | F1 | ✅ Hecho | Detección | Desambiguación de octava de BPM (0.5x/1x/2x) y unificación de `tempo.ts` + `onsets.ts` *(`arbitrateTempoBpm` + `alternativeTempos`)* | **4/5** | **5/5** | Bajo-Medio | `src/lib/audio/tempo.ts`, `src/lib/audio/onsets.ts`, `src/hooks/useAudioAnalyzerWorkflow.ts` |
| **4** | F1 | ✅ Hecho | Almacenamiento | Tipado completo, flags `locked` (no sobrescribir edición humana) y persistencia de `beats`/`downbeats` *(`schemaVersion: 2`, `analysisMerge.ts`, preservación de `locked`)* | **5/5** | **4/5** | Bajo | `src/types/song.ts`, `src/lib/audio/analysisMerge.ts`, `src/hooks/useAudioAnalyzerWorkflow.ts` |
| **5** | F1 | ✅ Hecho | Representación | Indicadores de confianza (`confidence`) y selector rápido de candidatos alternativos en 1 clic *(Top-3 `candidates`, diatónicos, botón `Fijar`, borde ámbar discontinuo en `BeatTimeline` y `AnalyzerChordsTab`)* | **5/5** | **4/5** | Bajo | `src/components/audio/AnalyzerChordsTab.tsx`, `src/lib/audio/beatTimelineRenderer.ts`, `src/lib/audio/chords.ts` |
| **6** | F1 | ✅ Hecho | Sincronización | Detección de silencio inicial (`leadingSilenceOffset`) y vinculación por `takeId` (`AudioTake`) *(`takeSync.ts`, `leadingSilenceSec` -45 dB, `sourceTakeId`, `takeSyncMap`, offset automático en `SyncedLyrics`)* | **4/5** | **4/5** | Medio | `src/lib/audio/takeSync.ts`, `src/types/song.ts`, `src/hooks/useAudioAnalyzerWorkflow.ts`, `src/components/SyncedLyrics.tsx` |
| **7** | F2 | ✅ Hecho | Detección | Uso del vector HPCP continuo (36→12, `A=0→C=0`, filtro `SpectralPeaks`) en `keyAnalysis.worker.ts` → `recognizeChordsWithViterbi` + preservación de `candidates` Top-3 *(`hpcpPooling.ts`, fallback `TonalExtractor`)* | **4/5** | **5/5** | Medio | `src/lib/audio/hpcpPooling.ts`, `src/workers/keyAnalysis.worker.ts`, `src/types/essentia.d.ts` |
| **8** | F2 | ✅ Hecho | Detección | Separación Armónico-Percusiva (HPSS Wiener 2D), atenuación vocal Mid/Side estéreo (>220 Hz, bajo mono intacto) y atenuación dinámica 800–2400 Hz *(`hpssVocalSuppression.ts`, 2 pasadas en `keyAnalysis.worker.ts`)* | **4/5** | **5/5** | Medio | `src/lib/audio/hpssVocalSuppression.ts`, `src/lib/audio/keyAnalysis.ts`, `src/workers/keyAnalysis.worker.ts` |
| **9** | F2 | ✅ Hecho | Detección | Modelado de serie armónica (`h=1..6`, L2), penalización fuera de acorde y vocabulario acústico (`add9`, `madd9`, `7sus4`, `6`, `m6`, `m9`, `dim7`) + desempate por bajo real *(`Em7` vs `G6`, `Dsus4` vs `Gsus2`)* | **4/5** | **4/5** | Medio | `src/lib/audio/chords.ts` |
| **10** | F2 | ✅ Hecho | Detección | Tonalidad multi-ventana (`localKeys`, 20s/10s, histéresis 9s), 6 perfiles modales (`major`, `minor`, `harmonic_minor`, `dorian`, `mixolydian`, `phrygian`) y prior dinámico por fotograma en Viterbi | **4/5** | **4/5** | Medio | `src/lib/audio/keyDetection.ts`, `src/lib/audio/chords.ts`, `src/workers/keyAnalysis.worker.ts` |
| **11** | F2 | ✅ Hecho | Detección | Matriz de transición Viterbi asimétrica por armonía funcional (`functionalTransitions.ts` compartido con `harmonyEngine.ts`) y ritmo armónico adaptativo (`estimateHarmonicRhythmFromChroma`) | **3/5** | **5/5** | Medio | `src/lib/music/functionalTransitions.ts`, `src/lib/audio/chords.ts`, `src/lib/music/harmonyEngine.ts` |
| **12** | F2 | ✅ Hecho | Almacenamiento | Desacoplado completo: **101** `analysis/<id>.json` indentados en repo (`songs/`: `2254 KB → 473 KB`, **−79 %**), `generate-catalog.mjs` hidrata `catalog.json` y emite `public/catalog.public.json` (`448 KB`, **−86.4 %**) + **100** `public/analysis/<id>.json` sin `takeSyncMap` | **4/5** | **4/5** | Medio | `scripts/extract-analysis-files.mjs`, `src/utils/markdownParser.ts`, `scripts/generate-catalog.mjs`, `src/services/githubSyncService.ts` |
| **13** | F3 | ✅ Hecho | Detección | Fusión Híbrida IA + DSP: `hybridAlignment.ts` (DP monótono / DTW sobre pulsos, `downbeats` y novedad cromática HPCP), `dspHints` validados en `/api/analyze-audio`, `source: 'hybrid_ai_dsp'` y `pipelineTag: 'Hybrid Gemini+DSP DTW'` | **3/5** | **5/5** | Medio-Alto | `src/lib/audio/hybridAlignment.ts`, `server.ts`, `src/lib/audio/serverAudioClient.ts`, `src/services/audioAnalysisService.ts`, `src/hooks/useAudioAnalyzerWorkflow.ts` |
| **14** | F3 | ✅ Hecho | Sincronización | Enhanced LRC (`<mm:ss.xx>`) nativo con `tokens[]`, anacrusa prosódico-métrica (`detectAnacrusisAnchor`), timing real por palabra/sílaba y modelo bidireccional `lyrics ↔ audio` (`chordSyncLinks.ts`) | **3/5** | **5/5** | Medio-Alto | `src/types/lyrics.ts`, `src/lib/lyrics/parseLrc.ts`, `src/lib/lyrics/lrcSyncGenerator.ts`, `src/lib/lyrics/lyricsChordIntegration.ts`, `src/lib/lyrics/chordSyncLinks.ts` |
| **15** | F3 | ✅ Hecho | Representación | Edición interactiva directa en `BeatTimeline` (`timelineEditor.ts`, `BeatTimelineEditPopover.tsx`): arrastre de fronteras con imán a pulso/compás/ataque, *split/merge*, renombrado *in-situ*, regla `Compás:Tiempo` y `Deshacer` (`Ctrl+Z`) | **3/5** | **5/5** | Medio-Alto | `src/lib/audio/timelineEditor.ts`, `src/components/BeatTimeline.tsx`, `src/components/audio/BeatTimelineEditPopover.tsx`, `src/lib/audio/beatTimelineRenderer.ts`, `src/hooks/useAudioAnalyzerWorkflow.ts` |
| **16** | F3 | ✅ Hecho | Detección | Beat tracking elástico Ellis (2007) DP (`elasticBeatTracker.ts`, envolvente dual-band ~10 ms, presets `Estricto`/`Equilibrado`/`Rubato`) unificado con `arbitrateTempoBpm` en `beatWorker.ts`, curva de BPM por sección (`computeSectionTempoCurve`) y persistencia `tempoCurve`/`isRubato` | **3/5** | **4/5** | Alto | `src/lib/audio/elasticBeatTracker.ts`, `src/lib/audio/tempo.ts`, `src/lib/audio/beatWorker.ts`, `src/lib/audio/onsets.ts`, `src/hooks/useAudioAnalyzerWorkflow.ts`, `src/components/audio/AnalyzerRhythmTab.tsx` |
| **17** | F3 | ✅ Hecho | Representación | Persistencia de `capoFret` en `Song`/`TakeSyncEntry` + frontmatter YAML, dualidad *Postura vs Suena*, barras de compás `|` (`lyricBarlines.ts`) y acorde/sección activo desde `audioAnalysis` sin LRC | **4/5** | **3/5** | Medio | `src/types/song.ts`, `src/utils/markdownParser.ts`, `src/lib/lyrics/lyricBarlines.ts`, `src/components/songDetail/SongDetailLyricsRenderer.tsx`, `src/components/StageModeOverlay.tsx`, `src/pages/SongDetailPage.tsx` |
| **18** | F4 | ✅ Hecho | Sincronización | Alineamiento forzado DP/Needleman-Wunsch con normalización fonética ES/EN (`forcedAlignment.ts`), `<mm:ss.xx>` Enhanced LRC intacto, `mode: 'align'` en `/api/transcribe-lyrics` y opción *Alinear mi letra* en `SyncedLyrics` | **2/5** | **5/5** | Alto | `src/lib/lyrics/forcedAlignment.ts`, `server.ts`, `src/lib/audio/serverAudioClient.ts`, `src/services/lyricsTranscriptionService.ts`, `src/components/SyncedLyrics.tsx` |
| **19** | F4 | ✅ Hecho | Detección | Enrutador de 4 stems (`stemRouter.ts`), VAD vocal RMS, respaldo estéreo Mid/Side nativo y proxy opcional `/api/separate-stems` (`501` si falta `STEM_SEPARATOR_URL`) | **2/5** | **5/5** | Muy Alto | `src/lib/audio/stemRouter.ts`, `server.ts` |
| **20** | F4 | ✅ Hecho | Detección | Adaptador opcional ONNX/WebGPU (`neuralChordAdapter.ts`) con sonda WebGPU, decodificación de probabilidades por pulso + Top-3, preservación `locked` y respaldo `hpcp_viterbi` *(sin pesos binarios pesados)* | **2/5** | **4/5** | Muy Alto | `src/lib/audio/neuralChordAdapter.ts` |
| **21** | F4 | ✅ Hecho | Almacenamiento / Detección | Métricas MIR (`benchmarkMetrics.ts`: Root Acc, WCSR, Slash FP, Beat F1 ±70 ms, BPM MAE, LRC MAE + extractor de muestras `locked`) y CLI `scripts/benchmark-analysis.mjs` | **3/5** | **4/5** | Medio-Alto | `src/lib/audio/benchmarkMetrics.ts`, `scripts/benchmark-analysis.mjs`, `test/remainingSteps.test.ts` |

---

## 3. Fase 1 — Victorias Rápidas (Alta Viabilidad · Alto Impacto)

### Paso 1 · [Detección] Filtro estricto de validez armónica e histéresis para *slash chords*

- **Funcionalidad actual (y problema observado):**
  En `src/lib/audio/chords.ts`, tanto `smoothChordsWithViterbi` como `recognizeChordsWithViterbi` aplican `resolveSlashChord(baseChord, smoothedBass[t], options.keyContext)` **después** de la decodificación Viterbi. En `catalog.json` esto produce resultados irreales como `D - Em/D - D/C# - D/B - A/F# - G - G/D - G/E` o bajos cromáticos imposibles como `F/C#`, `D/A#`, `C/C#` y `F/A#`. Al revisar el código se observan cuatro causas exactas:
  1. `isValidBassPitch` (`chords.ts:1008`) comprueba `if (enhanced.isTransient && enhanced.estimatedDurationMs < 100) return false`, pero ni `chroma.ts` ni `smoothChordsWithViterbi` llaman nunca a `estimateBassNoteDuration()`, por lo que `isTransient` siempre es `undefined`.
  2. `computeDualBandFrameChroma` toma la banda `40–180 Hz` (o fallback `low-mid` `180–370 Hz`) y selecciona el pico más grave con umbral `0.42 * maxPower`, promoviendo fácilmente el 2º armónico, el golpe de bombo o cuerdas graves apagadas como si fueran un bajo real.
  3. `resolveSlashChord` permite bajos que **no pertenecen al acorde** si `bassEstimate.confidence >= 0.65/0.68`, creando etiquetas como `C/C#` o `F/A#`.
  4. `consolidateTransientSlashChords` solo absorbe un *slash chord* breve si el segmento vecino comparte exactamente el mismo `baseChord` (si pasa `C -> F/C# -> G`, el `F/C#` sobrevive).
- **Mejora propuesta:**
  1. **Conectar o sustituir el filtro de transitoriedad:** Ejecutar un cálculo real de persistencia de nota grave entre frames adyacentes (poblando `estimatedDurationMs` / `isTransient` antes de `isValidBassPitch`) y exigir al menos 2 frames consecutivos (~250–350 ms) con estabilidad de pitch en `40–180 Hz`.
  2. **Restricción de gramática de bajo (*Slash Chord Grammar*):**
     - Permitir de forma natural solo **inversiones propias** (bajo = 3ª, 5ª o 7ª del acorde: `D/F#`, `C/E`, `C/G`, `Am/G`) y **bajos de paso diatónicos** cuya distancia al bajo anterior o siguiente sea de ±1 o ±2 semitonos dentro de la escala activa (`Am -> Am/G -> F`, `G -> G/F# -> Em`).
     - Relegar los bajos no diatónicos o de segunda menor disonante contra la fundamental (como `C/C#`, `F/A#`, `D/A#`) salvo que tengan confianza extrema (`>= 0.90`), presencia real en sub-graves (`band === 'bass'`, nunca desde `low-mid` de guitarra) y duración >= 1 beat completo.
  3. **Histeresis y absorción cruzada:** Permitir a `consolidateTransientSlashChords` colapsar un *slash chord* de baja duración (`< minSlashDurationSec`) a su `baseChord` cuando su bajo no es inversión diatónica ni forma línea de bajo escalonada (*walking bass*) con los vecinos.
- **Justificación detallada y valor añadido:**
  Es el ajuste de mayor ROI de todo el plan: con ~80–120 líneas de lógica localizada en `chords.ts` se elimina la fuente más visible de errores musicales en las fichas del cancionero y en `catalog.json`. Los músicos dejan de ver acordes impracticables o falsos en la letra (`[C/C#]`) y las inversiones auténticas (`D/F#`, `G/B`, `Am/G`) ganan protagonismo y credibilidad.
- **Criterio de verificación:** Re-procesar las maquetas presentes en `catalog.json` y comprobar que los *slash chords* falsos (`C/C#`, `F/C#`, `F/A#`, `D/A#`) caen a 0 mientras se conservan conducciones reales (`D - D/F# - G`, `Am - Am/G - F`).

---

### Paso 2 · [Detección] Detección real de afinación alternativa, compensación de *detuning* y sugerencia de cejilla (*capo*)

- **Funcionalidad actual (y problema observado):**
  En `src/utils/webAudioAnalyzer.ts` (`analyzeAudioFile` / resultado retornado), el campo `tuning` está fijado de manera estática como `'Estándar (EADGBE)'`. Aunque `src/lib/audio/tuning.ts` implementa `estimateDetuningCents`, solo muestrea 8 frames globales y esa desviación en cents **no se compensa** cuando el análisis principal delega en `essentia.TonalExtractor` (`keyAnalysis.worker.ts`), que asume estrictamente `A4 = 440 Hz`. Tampoco se lee el campo `song.tuning` ya configurado por el autor ni se cruza la nota MIDI más grave (`lowestMidi`) con las posturas abiertas para detectar si el audio está grabado con cejilla o en `Drop D` / `Medio tono abajo (Eb)`.
- **Mejora propuesta:**
  1. **Compensación de `referenceA4Hz` en ambos motores:** En `chroma.ts` usar la desviación `detuningCents` para desplazar las frecuencias centrales de los bins cromáticos; en `keyAnalysis.worker.ts`, pasar el parámetro `tuningFrequency` a `essentia.HPCP` (o compensar `sampleRate` efectivo en proporción `2^(-cents/1200)` antes de `TonalExtractor` si `|cents| >= 12`).
  2. **Inferencia de afinación alternativa y lectura de `song.tuning`:** Pasar `song.tuning` como *hint* al analizador. Además, inspeccionar el percentil 5 de `lowestMidi` de los acordes y de `BassPitchEstimate`: si aparecen ataques sostenidos en `D2` (MIDI 38) o `C#2/Db2` (MIDI 37) y los picos cromáticos de cuerdas al aire coinciden, clasificar/sugerir `Drop D (DADGBE)` o `Medio tono abajo (Eb)` en lugar de emitir siempre `'Estándar (EADGBE)'`.
  3. **Detección sugerida de cejilla:** Si la nota más grave observada (`lowestMidi` p5) nunca baja de `F2`/`F#2`/`G2` (MIDI 41–44) y `suggestOptimalCapo()` (`chordDiagrams.ts`) encuentra un traste `1..5` donde >75% de los acordes se vuelven formas abiertas idiomáticas (`C, G, D, Am, Em`), emitir `suggestedCapoFret` en `SavedAudioAnalysis`.
- **Justificación detallada y valor añadido:**
  En grabaciones caseras y maquetas acústicas es muy habitual que la guitarra esté afinada unos ±20–40 cents respecto a 440 Hz, medio tono abajo (`Eb`), en `Drop D` o con cejilla al traste 2–4. Sin compensación, una guitarra 35 cents baja reparte energía entre dos semitonos contiguos en el cromagrama, reduciendo la confianza de todos los acordes e induciendo sustituciones erróneas. Detectar cejilla y afinación une directamente el análisis DSP con los diagramas de `SongChordsBar`.
- **Criterio de verificación:** Probar con un mismo audio desplazado -35 cents y -100 cents (`Eb`) y comprobar que la detección mantiene la tonalidad real o identifica correctamente la afinación/cejilla sin degradar `confidence`.

---

### Paso 3 · [Detección] Desambiguación de octava de BPM (0.5x / 1x / 2x) y unificación de `tempo.ts` + `onsets.ts`

- **Funcionalidad actual (y problema observado):**
  Actualmente conviven dos pipelines rítmicos desacoplados en `useAudioAnalyzerWorkflow.ts`: `tempo.ts` (`web-audio-beat-detector`, que puede devolver por ejemplo `62 BPM` en *La niña de los libros* según `catalog.json`) y `onsets.ts` / `beatWorker.ts` (`@audio/beat`, que calcula `beats[]` y su propio `beatAnalysis.tempo`). Si `web-audio-beat-detector` cae en un error de octava (*half-time* a `62 BPM` cuando el pulso real es `124 BPM`, o *double-time* a `168 BPM` en una balada a `84 BPM`), `chords.ts:1187` aplica penalizaciones diseñadas para tempos lentos (`minDurationSec` hasta `1.5s`, `switchPenalty >= 3.6`), fusionando erróneamente cambios de acorde de 2 tiempos en uno solo.
- **Mejora propuesta:**
  1. **Evaluador multi-candidato `{0.5x, 1x, 2x}`:** Tomar el BPM candidato y evaluar sus múltiplos `BPM/2`, `BPM` y `BPM*2` (dentro de `[55, 175]` BPM) frente a:
     - Mediana e histograma de *Inter-Onset Intervals* (IOI) fuertes extraídos en `onsets.ts`.
     - Densidad de acentos periódicos y energía de cambio armónico (derivada del cromagrama cada 100 ms).
     - Prior suave de densidad rítmica (en música acústica/pop-rock, `72–138 BPM` es mucho más probable que `< 66 BPM` salvo que apenas existan subdivisiones intermedias).
  2. **Árbitro único de tempo:** Reconciliar `tempoAnalysis.bpm` y `beatAnalysis.tempo` en un único resultado consensuado, guardando `alternativeTempos` (e.g. `[124, 62]`) para que el usuario pueda alternar x2 / ÷2 en un clic sin re-analizar el archivo.
- **Justificación detallada y valor añadido:**
  El error de octava de BPM (mitad o doble) es el fallo rítmico #1 en algoritmos de beat tracking y propaga errores en cascada hacia: (a) duración mínima de acorde en Viterbi, (b) cálculo de compases en `meter.ts`, (c) estimación de duración de verso en `lyricsChordIntegration.ts` y (d) navegación `Compás -/+` de `BeatTimeline`.
- **Criterio de verificación:** Validación cruzada sobre canciones del catálogo (incluyendo *La niña de los libros* y temas rápidos/lentos) comprobando coherencia entre `tempo`, IOI de ataques y cambios reales de acorde por compás.

---

### Paso 4 · [Almacenamiento] Tipado estricto, bloqueo manual (`locked`) y persistencia de rejilla rítmica en `SavedAudioAnalysis`

- **Funcionalidad actual (y problema observado):**
  En `src/types/song.ts`, `SavedAudioAnalysis` no declara campos que ya aparecen en `catalog.json` (como `strength` o `section` dentro de `chords[]`), no guarda `beats[]`, `downbeats[]` ni `onsets[]`, carece de `schemaVersion`/`pipelineConfig` y no posee ningún mecanismo para marcar un acorde, sección, tonalidad o tempo como **verificado/bloqueado manualmente** (`locked: true`). Cada vez que el autor re-ejecuta el análisis (por ejemplo para ajustar el rango de BPM), pierde las correcciones que ya había validado.
- **Mejora propuesta:**
  1. Actualizar `SavedAudioAnalysis` en `src/types/song.ts` añadiendo:
     - `schemaVersion?: number` y `pipelineTag?: string` (para saber qué versión de motor generó el análisis).
     - `beats?: number[]`, `downbeats?: number[]`, `beatSaliences?: number[]`, `leadingSilenceSec?: number`.
     - En cada `ChordSegment` y `MusicalSection`: `locked?: boolean`, `editedByUser?: boolean`, `strength?: number`, `section?: string` y `candidates?: Array<{ chord: string; score: number }>` (top-3 para edición rápida).
  2. En `useAudioAnalyzerWorkflow.ts`, al re-analizar una canción que ya tiene `SavedAudioAnalysis`, **conservar los intervalos/valores marcados como `locked: true`** (o anclar Viterbi fijando la probabilidad de emisión de los tramos bloqueados a `1.0` para que el resto de la canción se re-optimice coherentemente alrededor de las correcciones del autor).
- **Justificación detallada y valor añadido:**
  Convierte la corrección humana en un activo permanente y acumulativo. Además, persistir `beats[]` y `downbeats[]` evita que abrir una canción ya analizada exija volver a decodificar/procesar el audio solo para dibujar compases o navegar por ellos en `BeatTimeline`.
- **Criterio de verificación:** Editar manualmente 2 acordes, re-ejecutar el analizador y verificar que los tramos bloqueados permanecen intactos mientras el resto se actualiza con los nuevos parámetros.

---

### Paso 5 · [Representación] Visualización de confianza (`confidence`) y selector rápido de alternativas Top-K

- **Funcionalidad actual (y problema observado):**
  Aunque `chords[]` guarda `confidence` (p. ej. `0.35`, `0.56`, `0.91`), ni `BeatTimeline` (`beatTimelineRenderer.ts`) ni `AnalyzerChordsTab.tsx` muestran al usuario qué acordes son seguros y cuáles son ambiguos. Para corregir un acorde erróneo, el usuario tiene que salir del analizador e ir a editar manualmente los corchetes `[Acorde]` en el texto de la letra.
- **Mejora propuesta:**
  1. **Feedback visual de incertidumbre:** En `beatTimelineRenderer.ts` y `AnalyzerChordsTab.tsx`, distinguir visualmente los segmentos con `confidence < 0.55` (borde discontinuo/ámbar suave y tooltip con porcentaje de certeza) frente a los de alta confianza (`>= 0.75`).
  2. **Popover de corrección en 1 clic:** Al hacer clic/mantener sobre un acorde en `AnalyzerChordsTab.tsx`, mostrar una fila compacta con:
     - Top-3 candidatos detectados en esa ventana (por ejemplo: `D/C# (42%)` · `A/C# (39%)` · `Bm7 (34%)`).
     - Sugerencias diatónicas de la tonalidad actual (`harmonyEngine.ts`).
     - Opción de marcar como `Fijado (locked)`.
- **Justificación detallada y valor añadido:**
  En música acústica, muchas veces el acorde verdadero es el **2º candidato** del cromagrama (por una nota melódica de la voz o una 7ª abierta). Dar acceso en 1 clic a los 3 candidatos reduce el tiempo de corrección manual de minutos a segundos y mejora inmediatamente la confianza del usuario en la herramienta.
- **Criterio de verificación:** Comprobar que en una canción con acordes dudosos (<55% confianza), estos se destacan visualmente y pueden sustituirse en 1 clic propagándose a la secuencia activa.

---

### Paso 6 · [Sincronización] Detección de silencio inicial (`leadingSilenceOffset`) y aislamiento de análisis/LRC por toma (`AudioTake`)

- **Funcionalidad actual (y problema observado):**
  `Song` soporta múltiples `audioTakes?: AudioTake[]` (por ejemplo, una maqueta `Voz y guitarra` y una versión `Banda`), pero `Song.audioAnalysis` y `Song.lrc` son campos únicos y globales. Analizar una segunda toma sobrescribe el análisis de la primera y desincroniza todo el LRC si la nueva toma empieza con 2 segundos más de silencio, cuenta de entrada (`1, 2, 3, 4`) o distinto tempo.
- **Mejora propuesta:**
  1. **Detección automática de silencio inicial (`leadingSilenceSec`):** Al decodificar el `AudioBuffer`, detectar el primer bloque continuo con RMS > -45 dB (con margen de ataque de 20 ms) y almacenar `leadingSilenceSec` y `tempoOffset` alineado al primer ataque real, evitando contar ruido de sala o claqueta previa como compás 1.
  2. **Vinculación `takeId`:** Añadir `sourceTakeId?: string` a `SavedAudioAnalysis`, y permitir almacenar un mapa ligero `takeSyncMap?: Record<string, { lrc?: string; audioAnalysis?: SavedAudioAnalysis; offsetMs?: number }>` en `Song` (o en el almacenamiento desacoplado del Paso 12), manteniendo `song.audioAnalysis` y `song.lrc` sincronizados con `primaryAudioTakeId` para compatibilidad retroactiva.
  3. **Reajuste automático de LRC al cambiar de toma:** Si una toma secundaria no tiene LRC propio pero difiere en silencio inicial respecto a la toma principal, aplicar un desplazamiento temporal automático (`deltaOffsetMs`) en `SyncedLyrics` y `PitchShiftPlayer`.
- **Justificación detallada y valor añadido:**
  Un cancionero de autor vive de múltiples maquetas por canción. Sin aislar análisis y offset por toma, cualquier mejora de precisión sobre una maqueta rompe la sincronización de las demás.
- **Criterio de verificación:** Cambiar entre dos tomas de una misma canción con distintos silencios iniciales y verificar que cada toma conserva su propio mapa de acordes y sincronización de letra sin desfase.

---

## 4. Fase 2 — Mejoras Estructurales de Precisión DSP y Persistencia

### Paso 7 · [Detección] Preservación del vector HPCP continuo (Top-K) en `keyAnalysis.worker.ts`

- **Funcionalidad actual (y problema observado):**
  `src/workers/keyAnalysis.worker.ts` invoca `essentia.TonalExtractor(vector, frameSize, hopSize, ...)` y solo lee `chords_progression.get(idx)` (un string ganador único por frame) junto con `chords_strength.get(idx)`. Luego `poolEssentiaFramesToBeatWindows` vota strings por beat y `smoothChordsWithViterbi` (`chords.ts:1292`) reconstruye un vector sintético binario desde ese string ganador. Si en un compás `Am` obtuvo score 0.51 y `C` obtuvo 0.49, Viterbi nunca conoce la fuerza real de `C` ni la de los otros 22+ acordes.
- **Mejora propuesta:**
  1. Extraer directamente el perfil cromático continuo (**HPCP de 12 o 36 bins**) de `TonalExtractor` (`chords_histogram` / `hpcp` por frame usando `essentia.HPCP` + `SpectralPeaks` sobre el frame STFT del worker).
  2. Promediar los vectores HPCP frame-a-frame dentro de cada ventana de pulso (`beat`) ponderando por energía armónica y suprimiendo frames de ataque percusivo.
  3. Alimentar directamente `recognizeChordsWithViterbi` (en `chords.ts`) con ese vector HPCP promediado por beat, sustituyendo la emisión basada en etiqueta colapsada. Conservar además las Top-3 puntuaciones por segmento para el Paso 5.
- **Justificación detallada y valor añadido:**
  Este es el cambio algorítmico más rentable en el núcleo de detección. En teoría de modelos ocultos de Markov (Viterbi), colapsar la observación a top-1 antes de decodificar destruye la incertidumbre probabilística y convierte al decodificador en un simple suavizador de mayoría. Pasar el vector HPCP completo permite que la probabilidad de transición + tonalidad desempaten acordes ambiguos con total rigor matemático.
- **Criterio de verificación:** Comparar tasa de acierto de acordes (*WCSR*) antes/después sobre pasajes con sustituciones relativas (`Am ↔ C`, `Em ↔ G`, `Dm7 ↔ F`) manteniendo la misma fuente Essentia WASM.

---

### Paso 8 · [Detección] Separación Armónico-Percusiva (HPSS) y atenuación vocal Mid/Side previa al croma

- **Funcionalidad actual (y problema observado):**
  `chroma.ts` mitiga los golpes de batería únicamente mediante `applyOnsetMask` en el dominio del tiempo (atenúa un 70% de amplitud durante 50–70 ms alrededor de picos RMS), y `extractMonoChannelData` mezcla los canales estéreo en mono (`(L+R)/2`). En consecuencia:
  - Los platos, caja y rasgueos de púa siguen introduciendo energía de banda ancha en el croma entre golpes.
  - La voz principal (usualmente paneada al centro y muy dominante en `200–2500 Hz`) sesga `midChroma` y `highChroma` con melismas, notas de paso vocales o *glissandos* que no forman parte del acorde de acompañamiento.
- **Mejora propuesta:**
  1. **HPSS ligero sobre magnitud STFT:** Aplicar un filtro de mediana bidimensional (1D horizontal en tiempo = componente armónica $H$, 1D vertical en frecuencia = componente percusiva $P$) con máscara suave de Wiener ($M_H = H^2 / (H^2 + P^2)$) dentro del worker de análisis antes de proyectar a bins cromáticos.
  2. **Supresión vocal Mid/Side en pistas estéreo:** Cuando `audioBuffer.numberOfChannels >= 2`, calcular una señal de acompañamiento `Side = L - R` para frecuencias > 220 Hz (donde vive la voz centrada y los formantes, pero las guitarras dobladas/estéreo o reverberación sobreviven), mezclándola adaptativamente (p. ej. `0.65 * Side + 0.35 * Mid`) solo cuando la energía lateral es significativa (`energy(L-R) / energy(L+R) > 0.12`), manteniendo siempre la banda grave (`< 200 Hz`) en mono para no perder el bajo.
  3. **Peso reducido en banda de presencia vocal (800–2400 Hz) durante frases cantadas:** Cuando se detecte alta modulación de vibrato/formante en `800–2400 Hz`, bajar su peso relativo respecto a `140–750 Hz` (zona fundamental del cuerpo de guitarra y piano).
- **Justificación detallada y valor añadido:**
  En canciones de autor con voz y guitarra grabadas con un micrófono o en mezclas pop-rock, la voz suele estar 6–10 dB por encima del acompañamiento. Si el cantante sostiene una 9ª o una nota de paso sobre un acorde simple, el cromagrama sin HPSS ni atenuación vocal detecta erróneamente acordes alterados o relativos falsos.
- **Criterio de verificación:** Medir la mejora de estabilidad cromática (reducción de entropía de frame y menos cambios espúreos durante versos cantados con vibrato o batería marcada).

---

### Paso 9 · [Detección] Modelado de armónicos naturales (*overtones*) y expansión de vocabulario acústico

- **Funcionalidad actual (y problema observado):**
  En `src/lib/audio/chords.ts`, los vectores de plantilla para `recognizeChordsWithViterbi` asignan pesos casi planos a las notas del acorde sin modelar la serie armónica del instrumento real. Sin embargo, una guitarra o piano tocando una tríada de `C` (`C, E, G`) genera de forma física armónicos intensos en `G` (3er armónico de C), `B` (3er armónico de E) y `D` (3er armónico de G), inflando artificialmente la similitud coseno con `Cmaj7`, `Em` o `Cadd9`. Además, acordes idiomáticos de guitarra acústica como `add9`, `sus2`, `7sus4`, `6`, `m6`, `m9` o `dim7` tienen cobertura irregular o nula frente a las tríadas básicas.
- **Mejora propuesta:**
  1. **Plantillas con perfil armónico realista:** Generar cada vector plantilla sumando contribuciones espectrales de los armónicos $h=1..6$ con decaimiento exponencial/potencial ($s^h$ con $s \approx 0.6$, calibrado para guitarra acústica/piano) para cada nota del acorde, normalizado L2.
  2. **Penalización de notas ausentes (*out-of-chord penalty*):** Restar una fracción calibrada cuando hay picos armónicos fuertes en bins cromáticos fuera de la plantilla (distingue eficazmente `C` de `Cmaj7` o `C7`).
  3. **Vocabulario acústico y jazz/autor unificado con `chordDiagrams.ts`:** Incorporar de forma nativa `add9`, `madd9`, `sus2`, `sus4`, `7sus4`, `6`, `m6`, `m9`, `dim7`, manteniendo un `parsimonyPrior` calibrado que exija evidencia clara de la extensión (>1.5 beats o confianza diferencial > 0.08 sobre la tríada base) para evitar sobre-etiquetado ruidoso.
- **Justificación detallada y valor añadido:**
  El modelado de *overtones* es un clásico de MIR (*Music Information Retrieval*, p. ej. Fujishima/Harte/Mauch): resuelve de raíz la confusión sistemática entre un acorde mayor y su mediante menor (`C` vs `Em`) o su séptima mayor (`C` vs `Cmaj7`), y habilita el reconocimiento fiel de colores reales de composición en guitarra (`Cadd9`, `Dsus4`, `Asus2`, `Em7`).
- **Criterio de verificación:** Evaluar con grabaciones limpias de guitarra acústica tocando progresiones `G - D/F# - Em7 - Cadd9 - Dsus4 - D` verificando que detecta las suspensiones y novenas sin confundir `C` simple con `Cmaj7`.

---

### Paso 10 · [Detección] Tonalidad multi-ventana, soporte modal y seguimiento de modulaciones locales

- **Funcionalidad actual (y problema observado):**
  `keyAnalysis.worker.ts` estima una **única tonalidad global** tomando un máximo de 45 segundos (`10%` a `10% + 45s`) con `essentia.KeyExtractor` usando un único perfil (`'bgate'`). Esto falla en tres escenarios reales:
  1. Canciones con intro larga, hablada o atmosférica donde los primeros 45s no reflejan la tonalidad del estribillo.
  2. Canciones que modulan (por ejemplo, estrofa en `Am` y estribillo en `C`, o subida de +1/+2 semitonos en el último estribillo).
  3. Canciones modales (Dórico, Mixolidio o Frigio/cadencia andaluza, p. ej. `Am - G - F - E` o `D - C - G - D`), ya soportados teóricamente en `src/lib/music/harmonyEngine.ts` (`MusicalMode`), pero ignorados por `KeyExtractor` que solo devuelve `major` / `minor`.
- **Mejora propuesta:**
  1. **Análisis multi-ventana alineado a secciones:** Calcular el perfil tonal por cada sección detectada en `structure.ts` (o en ventanas solapadas de 16–24 segundos a lo largo de toda la pista, nunca solo un recorte de 45s).
  2. **Detección modal + perfiles combinados:** Evaluar el HPCP promedio contra los perfiles de `major`, `minor`, `harmonic_minor`, `dorian`, `mixolydian` y `phrygian` (alineados con `MODE_SPECS` de `harmonyEngine.ts`) además de la salida de `KeyExtractor`.
  3. **Curva de tonalidad local (`localKeys`):** Emitir tramos de tonalidad local con histéresis (no cambiar de tonalidad por menos de 8–12 segundos) y alimentar el `keyPrior` de `smoothChordsWithViterbi` en cada frame según la tonalidad vigente en ese instante.
- **Justificación detallada y valor añadido:**
  Un `keyPrior` global erróneo empuja a Viterbi a deformar todos los acordes del puente o de una modulación final para forzarlos dentro de la tonalidad inicial. El seguimiento local de tonalidad y modo sincroniza por fin el analizador de audio con el motor armónico modal ya construido en `harmonyEngine.ts`.
- **Criterio de verificación:** Probar con una canción que module +1 semitono en el último estribillo y con una progresión andaluza/frigia (`Am - G - F - E`), comprobando que detecta el cambio de tono y no penaliza el acorde dominante mayor `E`.

---

### Paso 11 · [Detección] Matriz de transición Viterbi dirigida por armonía funcional y ritmo armónico adaptativo

- **Funcionalidad actual (y problema observado):**
  `computeHarmonicAffinity` en `src/lib/audio/chords.ts` calcula una afinidad **simétrica** basada únicamente en la distancia del círculo de quintas y en los bits compartidos del `pitchMask`. Esto significa que para el decodificador tiene exactamente el mismo peso pasar de `V7 -> I` (cadencia auténtica muy frecuente) que de `I -> V7` o de `iii -> V/ii`, y no distingue si una tonalidad es mayor, menor natural o menor armónica (`V7` mayor en tonalidad menor).
- **Mejora propuesta:**
  1. **Matriz de transición asimétrica condicionada a `(key, mode)`:** Reutilizar las reglas armónicas de `suggestNextChords` (`src/lib/music/harmonyEngine.ts`) para construir una matriz de transición dirigida $A(i \to j \mid \text{key}, \text{mode})$:
     - Bonificación alta a resoluciones clásicas: `V/V7 → I`, `ii/IV → V`, `vi → IV`, `IV → I`, `bVI → bVII → i`, `bVI → V7 → i` y dominantes secundarias resolviendo una 5ª descendente (`A7 → Dm`, `E7 → Am`).
     - Penalización suave a saltos no funcionales raros en una misma frase sin cambio de sección.
  2. **Ritmo armónico adaptativo (*Harmonic Rhythm*):** Estimar la tasa de cambios armónicos reales de la canción (p. ej. 1 acorde por compás vs 2 acordes por compás) y modular `switchPenalty` dinámicamente por sección (intro rápida vs puente sostenido) y en función de la saliencia métrica de `computeMetricTransitionMultipliers` (tiempo 1 del compás mucho más probable para cambiar que tiempos débiles 2 y 4).
- **Justificación detallada y valor añadido:**
  Incorpora conocimiento músico-teórico real al corazón del algoritmo de decodificación. Cuando la guitarra toca un rasgueo rápido o el bajo hace una nota de paso, una transición dirigida funcionalmente impide caer en progresiones absurdas y prioriza la cadencia musicalmente esperada.
- **Criterio de verificación:** Comparar secuencias decodificadas en baladas con ritmo armónico lento (1 acorde cada 2 compases) frente a temas pop rápidos (2 acordes por compás), verificando ausencia de sobre-segmentación y correcta detección de dominantes secundarias.

---

### Paso 12 · [Almacenamiento] Desacoplar los datos densos de análisis a archivos propios y aligerar `catalog.json`

- **Funcionalidad actual (y problema observado):**
  `songToMarkdown` (`src/utils/markdownParser.ts:395`) serializa `song.audioAnalysis` como `audioAnalysis: "{\"analyzedAt\":...}"` en **una única línea gigante de texto JSON escapado** dentro del frontmatter YAML de `songs/*.md`. Luego `scripts/generate-catalog.mjs` copia todo ese objeto entero dentro de `catalog.json`. Como resultado, un solo tema con 200+ segmentos de acordes genera más de 1.100 líneas de JSON dentro de `catalog.json` (que ya supera los 550 KB con muy pocas canciones) y cualquier retoque de 1 acorde genera un diff ilegible en Git.
- **Mejora propuesta:**
  1. **Separación en resumen + archivo analítico (`analysis/<songId>.json`):**
     - Mantener en el frontmatter de `songs/<id>.md` únicamente los metadatos ligeros y de resumen (`key`, `tempo`, `timeSignature`, `tuning`, `capoFret`, `chordProgression`, `analysisUpdatedAt`, `analysisSource`), o bloques YAML estructurados si el autor prefiere archivo único para datos pequeños.
     - Guardar el detalle denso (`chords[]`, `sections[]`, `beats[]`, `downbeats[]`, `localKeys[]`, `takeSyncMap`) en `analysis/<songId>.json` con formato indentado legible (diffs limpios línea por línea en Git).
  2. **Catálogo ligero + carga diferida:** En `scripts/generate-catalog.mjs`, generar `catalog.json` sin los arrays pesados `chords[]` / `beats[]` (solo resumen para tarjetas, filtros y búsqueda), copiando `analysis/*.json` a `public/analysis/` para carga bajo demanda al abrir `SongDetail` o `AudioAnalyzerSection`. Mantener retrocompatibilidad de lectura si una canción antigua aún trae `audioAnalysis` inline en el `.md`.
- **Justificación detallada y valor añadido:**
  Cuando se añadan `beats[]`, `downbeats[]`, `localKeys[]`, candidatos `top-3` y análisis por `AudioTake`, meterlo todo en una línea YAML y en `catalog.json` haría crecer el catálogo inicial a varios megabytes, ralentizando la carga PWA, el caché de IndexedDB (`indexedDbStore.ts`) y los commits a GitHub. Desacoplarlo garantiza escalabilidad y trazabilidad de cambios en Git.
- **Criterio de verificación:** Medir reducción >80% del tamaño de `catalog.json`, verificar diffs legibles al modificar un acorde y comprobar carga transparente de `analysis/<id>.json` tanto en local como en `GitSyncModal` / exportación ZIP.

---

## 5. Fase 3 — Fusión Híbrida IA + DSP, Edición Interactiva y Sincronización Fina

### Paso 13 · [Detección] Fusión Híbrida IA + DSP (Semántica multimodal de Gemini + Rejilla rítmica/HPCP local)

- **Funcionalidad actual (y problema observado):**
  En `src/hooks/useAudioAnalyzerWorkflow.ts` y `server.ts` (`/api/analyze-audio`), el modo `gemini_ai` y el modo DSP local (`webAudioAnalyzer.ts` / `keyAnalysis.worker.ts`) compiten de forma **excluyente**. Gemini produce nombres de acordes limpios y coherentes (`Am7`, `G/B`, `Fmaj7`), pero con timestamps aproximados en `"mm:ss"` (resolución gruesa de 1 segundo sin acceso a la fase real del compás, produciendo adelantamientos o retrasos de ±0.5–1.5s). El DSP local clava los pulsos al milisegundo, pero comete más errores de calidad armónica.
- **Mejora propuesta:**
  1. **Pre-análisis DSP rápido como ancla:** Antes (o en paralelo) de enviar el audio a `/api/analyze-audio`, extraer localmente `beats[]`, `downbeats[]`, `sections[]` y el HPCP por beat.
  2. **Prompt enriquecido con estructura de compases:** Incluir opcionalmente en el prompt de Gemini el BPM estimado, compás y marcas aproximadas de secciones/compases para que el modelo devuelva la progresión estructurada con coherencia métrica.
  3. **Post-alineación DTW / Viterbi restringido en cliente:** Al recibir los acordes de Gemini, usarlos como **prior semántico fuerte** sobre la secuencia de beats y vectores HPCP locales (alineación elástica DTW de cambios de acorde hacia el `downbeat` / `beat` más cercano con máxima caída/cambio espectral en el HPCP). Si Gemini indica `[0:15] F`, pero el cambio espectral real ocurre en el beat `14.62s` o `15.38s`, el alineador lo fija exactamente en el golpe real.
- **Justificación detallada y valor añadido:**
  Resuelve la dicotomía actual entre "acordes bonitos pero desfasados" (IA) y "acordes a tiempo pero sucios" (DSP). Esta fusión híbrida produce automáticamente la mayor calidad posible disponible antes de entrar en redes neuronales dedicadas.
- **Criterio de verificación:** Comparar alineación temporal de los cambios de acorde de Gemini frente a los ataques reales en `BeatTimeline`, verificando un error medio de frontera <= 1 beat (idealmente en el downbeat/beat exacto).

---

### Paso 14 · [Sincronización] Enhanced LRC (`<mm:ss.xx>`), anclaje prosódico-rítmico y sincronización bidireccional `lyrics ↔ audio`

- **Funcionalidad actual (y problema observado):**
  `parseLrc.ts` y `lrcSyncGenerator.ts` manejan exclusivamente LRC de línea (`[mm:ss.xx]`). Al insertar acordes con `insertChordsIntoSyllables` (`lyricsChordIntegration.ts`), las sílabas dentro de un verso se reparten mediante heurísticas lineales (`uniform`, `exponential` o `phonetic`) sin tener en cuenta:
  - El desplazamiento rítmico real de los `beats[]` y `downbeats[]` dentro de la ventana de esa línea.
  - Sílabas en anacrusa (*pickup notes*) antes del tiempo 1 del compás, donde el acorde cambia en el tiempo 1 (2ª o 3ª sílaba) y no en la sílaba 0.
  - La edición posterior: mover o corregir un acorde en la letra (`[Am]`) no actualiza `audioAnalysis.chords`, y viceversa.
- **Mejora propuesta:**
  1. **Soporte nativo de Enhanced LRC (`<mm:ss.xx>`):** Ampliar el parser/serializador en `parseLrc.ts` y `lrcSyncGenerator.ts` para leer, preservar y exportar timestamps por palabra o sílaba (`[00:16.35] <00:16.35>No <00:16.72>soy <00:17.05>el...`), manteniendo modo de exportación clásica compatible.
  2. **Anclaje de acordes a sílabas consciente de métrica y anacrusa:** En `insertChordsIntoSyllables`, además de `annotateLineSyllableProsody`, cruzar `chordSeg.startTime` con `beats[]`, `downbeats[]` y `lrcLine.startTime`: si el verso entra 0.2–0.7s antes del primer `downbeat` del acorde, posicionar el primer `[Acorde]` en la primera sílaba tónica/inicio de palabra que cae sobre el downbeat en lugar de forzarlo siempre en la sílaba 0.
  3. **Vínculo bidireccional de eventos armónicos:** Asignar un `id` estable o índice de anclaje `(lineIndex, syllableIndex) ↔ chordSegmentIndex` de modo que editar una etiqueta en `SyncedLyrics` o en `BeatTimeline` pueda propagarse opcionalmente con vista previa y Undo unificado.
- **Justificación detallada y valor añadido:**
  En español e inglés es rarísimo que el cambio de acorde coincida siempre con la primera sílaba de cada verso (muchas frases empiezan en la última corchea del compás anterior: *"Y es que [Am]no..."*). Sin modelar la anacrusa contra el downbeat, los acordes insertados automáticamente quedan desplazados hacia la izquierda respecto al canto real.
- **Criterio de verificación:** Probar con versos con anacrusa conocida y comprobar que `[Acorde]` cae sobre la sílaba tónica del tiempo 1 y que el karaoke/progreso palabra a palabra coincide visualmente con la voz.

---

### Paso 15 · [Representación] Editor interactivo directo sobre `BeatTimeline` (arrastrar bordes, Split/Merge y edición in-situ)

- **Funcionalidad actual (y problema observado):**
  `src/components/BeatTimeline.tsx` y `src/lib/audio/beatTimelineRenderer.ts` renderizan secciones, acordes, onda, beats, downbeats y onsets sobre `<canvas>`, pero la interacción de puntero solo sirve para *seek*, zoom (`1x/2x/4x`), paneo y bucle `A-B`. No es posible editar directamente sobre la línea de tiempo una frontera entre dos acordes ni corregir una etiqueta mal detectada mientras se escucha un bucle `A-B` sobre ese compás.
- **Mejora propuesta:**
  1. **Modo "Editar mapa" en `BeatTimeline`:**
     - **Arrastre de fronteras:** Hit-testing en las líneas divisorias entre segmentos de acorde/sección para arrastrar el instante de cambio con *snap magnético* opcional a `beats`, `downbeats` u `onsets` (tecla modificadora o toggle `Imán a pulso`).
     - **Edición rápida de acorde/sección:** Click sobre un bloque en modo edición (o doble click) abre un selector flotante junto al bloque para cambiar el acorde (con Top-K candidatos y paleta diatónica), dividir en el playhead/cursor (`Dividir`), fusionar con el vecino (`Unir`) o marcar `locked`.
     - **Regla musical de compases:** Mostrar alternativamente o en doble fila `Compás:Tiempo` (`12 · 12.2 · 12.3 · 12.4`) alineado con `downbeats[]` y `meter`, facilitando editar el ritmo armónico visualmente.
- **Justificación detallada y valor añadido:**
  Al combinar el bucle `A-B` y el *playbackRate* (`0.6x - 1.25x`) que ya tiene `BeatTimeline` con edición directa de fronteras y etiquetas sobre la onda, el músico puede dejar una canción al **100% de accuracy** en pocos minutos escuchando exactamente el trozo dudoso.
- **Criterio de verificación:** En modo edición con bucle A-B activo, arrastrar la frontera de un acorde con *snap* a pulso, dividir un bloque en dos y guardar los cambios persistiendo `locked: true`.

---

### Paso 16 · [Detección] Beat tracking con programación dinámica (tempo variable / *rubato*)

- **Funcionalidad actual (y problema observado):**
  `src/lib/audio/tempo.ts` y `src/lib/audio/onsets.ts` parten en la práctica de un pulso promedio global y rejillas derivadas casi constantes. En maquetas acústicas de cantautor grabadas a pelo (sin metrónomo), el tempo fluctúa naturalmente (±3–8 BPM entre estrofa, estribillo y *ritardando* final). Al cabo de 90–150 segundos, la rejilla rígida se desfasa medio compás o más respecto a los golpes reales de guitarra.
- **Mejora propuesta:**
  1. **Envolvente de fuerza de ataques (*Onset Strength Envelope*):** Extraer en `onsets.ts` una curva continua de flujo espectral multi-banda cada ~10 ms (separando peso grave/bombo y rasgueo agudo).
  2. **Beat tracking por Programación Dinámica (algoritmo tipo Ellis 2007):** Usar el BPM unificado del Paso 3 como periodo objetivo $\tau_0 = 60/\text{BPM}$ y hallar la secuencia óptima de tiempos de pulso $\{b_k\}$ maximizando:
     $$\sum_k O(b_k) - \alpha \sum_k \left(\log\frac{b_k - b_{k-1}}{\tau_0}\right)^2$$
     donde $\alpha$ controla la elasticidad del tempo (rígido para electrónica/banda con claqueta, elástico para acústica/directo).
  3. **Curva de BPM por sección:** Calcular el BPM local por compás/sección para detectores de *rubato* y ajustar `meter.ts` y `alignChordsToBeats` a los pulsos reales seguidos, no a una regla aritmética fija.
- **Justificación detallada y valor añadido:**
  Un repertorio de canción de autor contiene inevitablemente tomas sin metrónomo. Mientras el pulso sea rígido, tanto `alignChordsToBeats` como la navegación por compases de `BeatTimeline` serán precisos solo en los primeros 30 segundos y erráticos en la segunda mitad del tema.
- **Criterio de verificación:** Probar con una grabación acústica real con aceleración progresiva en el estribillo o *ritardando* final y comprobar que las líneas verdes de compás en `BeatTimeline` siguen cayendo sobre los rasgueos reales hasta el último segundo.

---

### Paso 17 · [Representación] Persistencia de cejilla (*capo*), dualidad *Suena vs Postura* y compases en vista de letra/atril

- **Funcionalidad actual (y problema observado):**
  `SongChordsBar` (`src/components/ChordDiagramCard.tsx`) calcula y muestra de forma excelente posturas con cejilla (`chordShapeWithCapo`) y sugerencias (`suggestOptimalCapo`), pero el `capoFret` es un estado efímero de sesión (no se guarda en `Song` ni por toma), el analizador no lo rellena automáticamente y las vistas de letra (`SongDetailLyricsRenderer.tsx`, `StageModeOverlay.tsx`) no muestran barras de compás ni ritmo armónico junto a la letra.
- **Mejora propuesta:**
  1. **Persistir `capoFret?: number` en `Song` (y por toma):** Inicializar automáticamente la cejilla guardada al abrir la canción y mostrar de forma clara en cabecera y tarjetas el modo dual (**Postura tocada** vs **Armonía real que suena** en el audio).
  2. **Marcadores opcionales de compás / duración en la letra:** Añadir un modo de vista en `SongDetailLyricsRenderer` y `StageModeOverlay` capaz de mostrar separadores métricos `|` o puntos de duración derivados del análisis rítmico (`| [Am]·· [G]·· | [C]···· |`), así como resaltar la sección y acorde activos en sincronía tanto por `LRC` como por `audioAnalysis.chords` cuando no hay LRC.
- **Justificación detallada y valor añadido:**
  Evita la disonancia cognitiva frecuente cuando el audio suena en `F#m` pero el autor toca en `Em` con cejilla en el traste 2: el sistema preserva la verdad acústica en `audioAnalysis` (lo que suena) y la verdad ergonómica para el intérprete en `Song` (lo que toca).
- **Criterio de verificación:** Guardar `capoFret = 2` en un tema, recargar la app y confirmar que los diagramas, la exportación ChordPro/atril y el reproductor de previsualización mantienen coherentemente postura y sonido real.

---

## 6. Fase 4 — Capacidades Avanzadas e I+D a Largo Plazo

### Paso 18 · [Sincronización] Alineamiento Forzado (*Forced Alignment*) de letra existente contra audio

- **Funcionalidad actual (y problema observado):**
  En `SyncedLyrics.tsx`, si una canción ya tiene escrita su letra completa con secciones y coros, pero aún no tiene `.lrc`, el autor solo tiene dos salidas: (a) grabarlo a mano con `LrcSyncAssistant` (Tap-to-Sync), o (b) ejecutar transcripción ASR (Whisper local o Gemini backend en `/api/transcribe-lyrics`), la cual genera texto nuevo que con frecuencia altera palabras, elimina signos de puntuación, omite repeticiones o pierde las marcas `[Acorde]` ya colocadas.
- **Mejora propuesta:**
  1. **Pipeline "Sincronizar mi letra existente":**
     - Paso A: Obtener marcas temporales a nivel de palabra/segmento con ASR (Whisper WebGPU/WASM con `return_timestamps: 'word'` o Gemini `/api/transcribe-lyrics` en modo alineación pasando la letra oficial como contexto/guía).
     - Paso B: Ejecutar un **alineamiento dinámico de secuencias (DTW / Needleman-Wunsch sobre texto normalizado + distancia fonética)** entre los tokens devueltos por el audio y las palabras exactas de los versos del autor.
     - Paso C: Transferir los timestamps reales (de línea `[mm:ss.xx]` y opcionales de palabra `<mm:ss.xx>`) **sobre la letra intacta del autor**, rellenando interpolaciones solo en palabras omitidas y detectando automáticamente huecos instrumentales entre estrofas.
- **Justificación detallada y valor añadido:**
  Ahorra al autor el trabajo manual más tedioso (marcar decenas de versos en tiempo real) sin sacrificar ni una sola palabra de su letra original ni sus etiquetas de sección (`## Estrofa`, `## Estribillo`), alimentando directamente al Paso 14 con timestamps de nivel palabra.
- **Criterio de verificación:** Dada una canción de 3–4 minutos con letra completa sin LRC, generar un Enhanced LRC alineado a los versos exactos con error mediano de entrada <= 200 ms y 0 palabras alteradas.

---

### Paso 19 · [Detección] Separación de fuentes (*Stems*: Bajo / Guitarra / Voz / Batería) previa al análisis

- **Funcionalidad actual (y problema observado):**
  Todo el análisis local trabaja sobre el audio mezclado completo (mitigado únicamente por filtros de frecuencia fija `40–180 Hz` y `180–2000 Hz`). En canciones producidas con batería potente, bajo eléctrico con armónicos brillantes, distorsión o coros polifónicos, las frecuencias se solapan inevitablemente y ningún filtro lineal ni HPSS puede aislar limpiamente el bajo de un bombo con cola tonal en `55–80 Hz` ni separar la voz de las cuerdas agudas.
- **Mejora propuesta:**
  1. **Servicio opcional de separación de 4 stems (Voz, Bajo, Batería, Resto/Armonía):** Mediante endpoint de backend (`/api/separate-stems` conectado a Demucs / servicio GPU ligero) o ejecución en cliente vía ONNX/WebGPU cuando exista aceleración suficiente.
  2. **Ruteo especializado por stem:**
     - `bass` stem → cálculo exclusivo de `BassPitchEstimate` y `lowestMidi` (elimina el 99% de falsos positivos por bombo o guitarra grave).
     - `other` stem → cálculo de HPCP/cromagrama y templates de acordes sin contaminación de voz ni platos.
     - `drums` stem → extracción de `onsets[]` y *beat tracking* ultra-limpio.
     - `vocals` stem → detector automático de actividad vocal (VAD) para distinguir exactamente partes `Intro` / `Instrumental` / `Estrofa` en `structure.ts` y alimentar el Paso 18.
  3. **Beneficio colateral en ensayo (`PitchShiftPlayer`):** Si los stems están cacheados en IndexedDB (`indexedDbStore.ts`), los modos de `BeatTimelinePracticeDrawer` (`vocal_cut`, `bass_isolate`, `guitar_focus`) pasan de filtros EQ/L-R aproximados a mezcla real por pistas.
- **Justificación detallada y valor añadido:**
  Es el límite físico de la precisión MIR en mezclas densas: los sistemas comerciales de referencia alcanzan su precisión precisamente porque separan primero el acompañamiento armónico y el bajo antes de clasificar acordes.
- **Criterio de verificación:** Medir la tasa de acierto de acordes y *slash chords* sobre temas con banda completa frente al análisis sobre mezcla directa.

---

### Paso 20 · [Detección] Reconocimiento secuencial con modelo neuronal en ONNX/WebGPU (Transformer / CNN-CRF)

- **Funcionalidad actual (y problema observado):**
  La clasificación por frame mediante similitud coseno contra plantillas cromáticas + Viterbi HMM (`chords.ts`) es rápida, explicable y funciona en cualquier navegador, pero es estructuralmente ciega ante el contexto temporal largo antes de decodificar (por ejemplo, distinguir un arpegio quebrado de 4 notas tocadas una tras otra frente a 4 acordes distintos, o interpretar timbres distorsionados y voicings abiertos).
- **Mejora propuesta:**
  1. Integrar de forma opcional y progresiva (`onnxruntime-web` con backend WebGPU y fallback WASM en `keyAnalysis.worker.ts`) un modelo neuronal compacto de *Automatic Chord Recognition* preentrenado sobre espectrograma CQT (arquitectura tipo Bi-Transformer BTC o CNN+CRF con vocabulario de ~170 clases).
  2. Mantener una arquitectura dual con selección automática o manual:
     - **Modo Estándar Rápido:** HPCP + Viterbi funcional (Pasos 1–11).
     - **Modo Alta Precisión Neuronal (WebGPU):** Inferencia del modelo ONNX produciendo probabilidades calibradas por frame que luego se alinean a la rejilla de beats del tema y respetan los segmentos `locked`.
- **Justificación detallada y valor añadido:**
  Permite reconocer patrones de arpegios fingerstyle y mezclas complejas donde las notas del acorde no suenan exactamente en el mismo instante temporal (lo que confunde a los cromagramas de ventana corta). Su baja viabilidad inicial se debe al peso del modelo (~15–40 MB cacheables en PWA/IndexedDB), el soporte desigual de WebGPU y la complejidad de empaquetado WASM.
- **Criterio de verificación:** Comparar *WCSR* y estabilidad en canciones arpegiadas de guitarra clásica/fingerpicking frente al decodificador por plantillas.

---

### Paso 21 · [Almacenamiento + Detección] Suite de *Golden Benchmark* y auto-calibración con correcciones del autor

- **Funcionalidad actual (y problema observado):**
  Actualmente no existe un banco de pruebas cuantitativo que mida el *accuracy* real del pipeline sobre el repertorio propio del autor. Ajustar pesos en `chords.ts` o `chroma.ts` (como umbrales de `switchPenalty`, `keyWeight` o `lowestPeakThreshold`) se hace "a oído" sobre una canción concreta, con riesgo constante de mejorar un tema y empeorar otros cinco silenciosamente.
- **Mejora propuesta:**
  1. **Dataset de referencia (*Golden Set*) en el repositorio o local:** Seleccionar 8–12 canciones representativas (acústica pura, voz+guitarra, banda completa, compás ternario 3/4 o 6/8, tema con cejilla y tema con modulaciones) cuyas etiquetas correctas (`chords`, `key`, `tempo`, `meter`, `sections`) hayan sido validadas y marcadas `locked` por el autor.
  2. **Script de evaluación MIR (`scripts/benchmark-analysis.mjs`):** Calcular automáticamente tras cada mejora de los Pasos 1–20:
     - **Root Accuracy** y **WCSR** (*Weighted Chord Symbol Recall* ponderado por duración en segundos).
     - **Slash/Bass Accuracy** (tasa de falsos positivos de bajos invertidos).
     - **Beat F-measure** y error medio de BPM.
     - **LRC Alignment MAE** (error medio en milisegundos).
  3. **Bucle de ajuste de hiperparámetros:** Usar las tuplas `(features_hpcp, acorde_corregido)` generadas cuando el autor corrige manualmente un acorde en `AnalyzerChordsTab` o `BeatTimeline` para calibrar los pesos del decodificador Viterbi a la sonoridad real de los instrumentos y grabaciones del autor.
- **Justificación detallada y valor añadido:**
  Sin métricas objetivas, las mejoras avanzadas (Pasos 7–20) no pueden validarse con rigor científico. Este paso cierra el círculo: convierte cada corrección manual del autor en conocimiento medible que impide regresiones futuras.
- **Criterio de verificación:** Ejecución reproducible de un comando de benchmark que devuelva la tabla de WCSR, Root Accuracy y Slash False Positive Rate comparando versión actual vs candidata.

---

## 7. Orden Recomendado de Ejecución por Sprints

Si se quiere implementar de forma incremental y segura obteniendo mejoras visibles desde el primer día:

1. **Bloque A — Limpieza inmediata de acordes y ritmos (Pasos 1, 2, 3):** Actúa solo sobre lógica DSP pura (`chords.ts`, `chroma.ts`, `tuning.ts`, `tempo.ts`, `onsets.ts`). Impacto directo en la calidad de los acordes y BPM sin cambiar el esquema de archivos ni la UI.
2. **Bloque B — Blindaje de ediciones humanas y transparencia en UI (Pasos 4, 5, 6):** Protege correcciones manuales (`locked`), expone confianza y Top-3 en `AnalyzerChordsTab` y resuelve el desfase entre múltiples `AudioTake`.
3. **Bloque C — Salto cualitativo de motor DSP y almacenamiento limpio (Pasos 7, 8, 9, 10, 11, 12):** Introduce HPCP continuo en Viterbi, HPSS + Mid/Side, armónicos, modulaciones, transición funcional y archivos desacoplados `analysis/<id>.json`.
4. **Bloque D — Experiencia Pro de estudio y sincronización total (Pasos 13, 14, 15, 16, 17):** Fusión híbrida Gemini+DSP, Enhanced LRC con anacrusa, edición directa arrastrando en `BeatTimeline`, tempo variable *rubato* y persistencia de cejilla.
5. **Bloque E — I+D de máximo techo técnico (Pasos 21 → 18 → 19 → 20):** Montar primero el *Golden Benchmark* (Paso 21) para medir objetivamente el salto al introducir *Forced Alignment*, separación por *stems* y modelos neuronales ONNX/WebGPU.
