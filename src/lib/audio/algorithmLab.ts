/**
 * Pure DSP/MIR Algorithm Laboratory Engine.
 * Node-testable utilities for synthetic guitar audio generation, waveform summarization,
 * multi-engine chord & guitar transcription metrics, curriculum metadata, and Markdown
 * scientific lab report export.
 */

import { evaluateChordAlignment, type ChordBenchmarkMetrics } from './benchmarkMetrics';
import type { SavedAudioAnalysis, SavedChordSegment, Song } from '../../types/song';

export type DemoAudioKind = 'progression' | 'arpeggio' | 'solo';

export interface ReferenceChordSegment {
  startTime: number;
  endTime: number;
  chord: string;
}

export interface DemoAudioSpec {
  kind: DemoAudioKind;
  title: string;
  shortLabel: string;
  description: string;
  samples: Float32Array;
  sampleRate: number;
  durationSec: number;
  suggestedFragmentStartSec: number;
  suggestedFragmentEndSec: number;
  expectedTempoBpm: number;
  expectedKey: string;
  expectedChords?: ReferenceChordSegment[];
}

export interface WaveformBucket {
  min: number;
  max: number;
}

export interface WaveformSummary {
  buckets: WaveformBucket[];
  durationSec: number;
  sampleRate: number;
  sampleCount: number;
  rms: number;
  peak: number;
  peakDbFs: number;
  rmsDbFs: number;
  crestFactorDb: number;
}

export interface ChordRunSegment {
  startTime: number;
  endTime: number;
  chord: string;
  confidence?: number;
}

export interface ChordEngineRunSummary {
  id: string;
  label: string;
  algorithm: string;
  elapsedMs: number;
  segmentCount: number;
  avgDurationSec: number;
  uniqueChords: string[];
  slashCount: number;
  meanConfidence: number;
  segments: ChordRunSegment[];
}

export interface GuitarEventLike {
  timeSec: number;
  durationSec: number;
  midiNotes: number[];
  stringNotes?: Array<{
    linkToNext?: string;
    ornament?: string;
  }>;
  isRest?: boolean;
}

export interface GuitarEngineRunSummary {
  id: string;
  label: string;
  engine: string;
  mode: 'solo' | 'arpeggio';
  elapsedMs: number;
  stepCount: number;
  totalNotes: number;
  maxPolyphony: number;
  bendCount: number;
  vibratoCount: number;
  slideCount: number;
  legatoCount: number;
  asciiSnippet: string;
  notesSummary: string;
  chordsUsed: string[];
  warnings: string[];
}

export interface LabModuleMeta {
  id: string;
  number: string;
  shortTitle: string;
  title: string;
  objective: string;
  theory: string[];
  formulaLabel: string;
  formula: string;
  failureModes: string[];
  sourceFiles: string[];
}

export interface EngineArchitectureRow {
  engine: string;
  runsWhere: string;
  modelSize: string;
  polyphony: string;
  articulations: string;
  fretboardAssignment: string;
  strengths: string;
  limitations: string;
}

export interface LabReportPayload {
  generatedAtIso: string;
  audioName: string;
  sampleRate: number;
  durationSec: number;
  fragmentStartSec: number;
  fragmentEndSec: number;
  detuningCents?: number;
  referenceA4Hz?: number;
  tempoBpm?: number;
  beatCount?: number;
  onsetCount?: number;
  meter?: string;
  elasticity?: string;
  detectedKey?: string;
  detectedMode?: string;
  chordRuns: ChordEngineRunSummary[];
  chordReferenceLabel?: string;
  chordComparisons?: Array<{
    runLabel: string;
    metrics: ChordBenchmarkMetrics;
  }>;
  neuralDecoderParams?: {
    switchPenalty: number;
    transitionWeight: number;
    minChordProbability: number;
  };
  guitarRuns: GuitarEngineRunSummary[];
  guitarParams?: {
    mode: 'solo' | 'arpeggio';
    onsetThreshold: number;
    frameThreshold: number;
    minConfidence: number;
  };
  externalStatus?: {
    configured: boolean;
    available: boolean;
    model: string;
  };
}

export const LAB_MODULES: readonly LabModuleMeta[] = [
  {
    id: 'signal',
    number: '01',
    shortTitle: 'Señal',
    title: 'Señal, muestreo y calibración de afinación',
    objective:
      'Inspeccionar la envolvente temporal, rango dinámico (RMS, pico y factor de cresta) y desviación respecto a A4 = 440 Hz antes de extraer descriptores.',
    theory: [
      'Una señal de audio digital x[n] muestreada a fₛ representa energía acústica hasta la frecuencia de Nyquist (fₛ / 2). El analizador calcula energía RMS, pico máximo en dBFS y factor de cresta para distinguir material comprimido de grabaciones acústicas con transitorios pronunciados.',
      'Antes de construir el cromagrama o estimar la tonalidad, el estimador de afinación mide micro-desviaciones en cents (-50..+50) con filtros de Goertzel de banda estrecha sobre el rango de guitarra y voz (110–660 Hz). Si la grabación está en A4 = 432 Hz o desafinada, recalibrar f_ref evita energía fugada entre semitonos vecinos.'
    ],
    formulaLabel: 'Factor de cresta y referencia de afinación',
    formula: 'C_dB = 20·log₁₀(peak / RMS)    |    f(m) = f_ref · 2^((m − 69) / 12)',
    failureModes: [
      'Recorte (clipping cerca de 0 dBFS) genera armónicos espurios impares que confunden acordes mayores/menores.',
      'Tramos con mucho ruido o percusión reducen la confianza del estimador de A4; por eso se aplica umbral >= 0.35 antes de corregir.'
    ],
    sourceFiles: ['src/lib/audio/tempo.ts', 'src/lib/audio/tuning.ts', 'src/lib/audio/bufferUtils.ts']
  },
  {
    id: 'rhythm',
    number: '02',
    shortTitle: 'Ritmo',
    title: 'Onsets, pulsos (Ellis DP) y compás',
    objective:
      'Detectar ataques (onsets), seguir una rejilla de pulsos elástica y estimar el compás para sincronizar el análisis armónico con el tiempo musical real.',
    theory: [
      'La detección de ataques mide picos de flujo espectral (Spectral Flux). A partir de la función de novedad O(t) y un tempo estimado global, el algoritmo de programación dinámica de Ellis (2007) busca la secuencia de pulsos que maximiza la energía de ataque penalizando cambios bruscos de periodo entre pulsos.',
      'El compás (2/4, 3/4, 4/4, 6/8) se estima comparando la saliencia acentual periódica de los pulsos y ubicando los downbeats (tiempos fuertes). Esta rejilla alimenta directamente el cromagrama síncrono al pulso y la matriz de transiciones métricas del decodificador Viterbi.'
    ],
    formulaLabel: 'Objetivo de programación dinámica (Ellis, 2007)',
    formula: 'C(tᵢ) = O(tᵢ) + max_{tⱼ < tᵢ} [ C(tⱼ) − α · (ln((tᵢ − tⱼ) / τ₀))² ]',
    failureModes: [
      'Error de octava métrica (half-time / double-time): detectar 65 BPM en lugar de 130 BPM o viceversa.',
      'Rubato fuerte o intros libres sin percusión exigen menor rigidez (preset rubato) para no perder pulsos.'
    ],
    sourceFiles: ['src/lib/audio/onsets.ts', 'src/lib/audio/elasticBeatTracker.ts', 'src/lib/audio/meter.ts']
  },
  {
    id: 'chroma',
    number: '03',
    shortTitle: 'Croma',
    title: 'Cromagrama multibanda y tonalidad (Krumhansl-Schmuckler)',
    objective:
      'Descomponer el espectro en las 12 clases de altura (C..B) separando bajo, medios y agudos, y estimar tonalidad y modo por correlación de perfiles.',
    theory: [
      'El cromagrama pliega todas las octavas en 12 bins usando filtros de Goertzel con enmascaramiento opcional de onsets (70–80 ms) para atenuar transitorios percusivos. Separar banda grave (40–180 Hz) de media (180–1200 Hz) y aguda permite detectar inversiones y acordes con bajo cambiado sin perder estabilidad en la tríada.',
      'El algoritmo de Krumhansl-Schmuckler calcula la correlación de Pearson entre el perfil promedio de 12 bins y los perfiles cognitivos de 24 tonalidades (mayores y menores). El detector modal amplía la comparación a 6 modos: mayor, menor natural, menor armónica, dórico, mixolidio y frigio.'
    ],
    formulaLabel: 'Correlación tonal Krumhansl-Schmuckler',
    formula: 'r(k) = cov(c̄, pₖ) / (σ_c̄ · σ_{pₖ})    ,    k ∈ {0..11} × {mayor, menor}',
    failureModes: [
      'Los armónicos naturales (especialmente la 5ª justa, 3f₀) refuerzan notas ausentes de la tríada fundamental.',
      'La tonalidad relativa mayor/menor (p. ej. C mayor vs Am) comparte la misma colección de notas diatónicas.'
    ],
    sourceFiles: ['src/lib/audio/chroma.ts', 'src/lib/audio/keyDetection.ts', 'src/lib/audio/keyAnalysis.ts']
  },
  {
    id: 'chords',
    number: '04',
    shortTitle: 'Acordes',
    title: 'Comparativa de motores de acordes (Template vs Viterbi vs BTC-170)',
    objective:
      'Contrastar tres paradigmas sobre el mismo audio: plantillas crudas casi sin suavizado, HPCP + Viterbi métrico y Transformer neuronal BTC-170 con decodificación funcional interactiva.',
    theory: [
      '1) Template Raw (penalización mínima de cambio): puntúa cada ventana independientemente contra plantillas con decaimiento de armónicos. Permite observar con claridad el parpadeo (jitter) cuando no hay regularización temporal.',
      '2) HPCP + Viterbi métrico: añade un modelo oculto de Markov (HMM) sincronizado a los pulsos con prior diatónico de tonalidad y penalización de cambio. Sacrifica micro-variaciones ruidosas a cambio de estabilidad musical.',
      '3) BTC-170 / ChordMini ONNX: calcula un espectrograma Log-CQT (144 bins, 24 bins/octava desde C1) y ejecuta un Bi-Directional Transformer de 170 clases en WebGPU/WASM. Aquí puedes ajustar en vivo switchPenalty, transitionWeight y minChordProbability sin repetir la inferencia neuronal.'
    ],
    formulaLabel: 'Decodificación Viterbi funcional sobre log-probabilidades',
    formula: 'Vₜ(s) = max_{s′} [ Vₜ₋₁(s′) + w_T · T(s′→s | K) − λ · 𝟙(s ≠ s′) ] + log P(s | xₜ)',
    failureModes: [
      'Un switchPenalty demasiado bajo fragmenta un mismo acorde en micro-segmentos; demasiado alto borra acordes de paso.',
      'Las métricas WCSR (Weighted Chord Symbol Recall) y Root Accuracy pueden divergir cuando falla el tipo de tríada o el bajo slash.'
    ],
    sourceFiles: [
      'src/lib/audio/chords.ts',
      'src/lib/audio/neuralChordEngine.ts',
      'src/lib/audio/neuralChordAdapter.ts',
      'src/lib/audio/benchmarkMetrics.ts'
    ]
  },
  {
    id: 'guitar',
    number: '05',
    shortTitle: 'Guitarra',
    title: 'Transcripción local de guitarra: DSP vs Basic Pitch vs SwiftF0',
    objective:
      'Ejecutar y comparar lado a lado tres motores locales sobre el mismo fragmento de audio, midiendo polifonía, articulaciones expresivas y asignaciones de traste.',
    theory: [
      'DSP Local: detecta ataques de cuerda pulsada y estima la nota fundamental mediante análisis espectral/saliente; muy rápido y sin descarga de modelos, pero más frágil en mezclas densas o bends pronunciados.',
      'Basic Pitch ONNX (Spotify, ~230 KB WASM): CNN ligera que predice simultáneamente mapas de onsets, frames y curvas de pitch bend sobre un espectrograma armónico CQT. Excelente para arpegios y polifonía moderada; sensible a onsetThreshold y frameThreshold.',
      'SwiftF0 ONNX (~400 KB WASM): estimador monofónico continuo f₀(t) de alta precisión temporal. Permite medir explícitamente profundidad de bend (b), tasa y profundidad de vibrato (~), slides (/ \\) y ligados (h p), aunque solo sigue una voz principal.'
    ],
    formulaLabel: 'Relación frecuencia-MIDI para segmentación de contorno',
    formula: 'm(t) = 69 + 12 · log₂(f₀(t) / 440)    |    Δcents = 100 · (m(t) − m_ref)',
    failureModes: [
      'La asignación de (cuerda, traste) en guitarra no es inyectiva: un mismo MIDI existe en hasta 4 cuerdas distintas.',
      'Un modelo monofónico (SwiftF0) sobre un arpegio con resonancia pierde notas simultáneas y salta entre la fundamental y la melodía.'
    ],
    sourceFiles: [
      'src/lib/music/guitarTabTranscriber.ts',
      'src/lib/audio/basicPitch.ts',
      'src/lib/audio/swiftF0.ts'
    ]
  },
  {
    id: 'hybrid',
    number: '06',
    shortTitle: 'Híbrido',
    title: 'Fusión híbrida dspHints y arquitecturas externas (FretNet / YourMT3+)',
    objective:
      'Inspeccionar el contrato estructurado que conecta el DSP local con modelos multimodales y evaluar modelos externos de transcripción acústica de guitarra.',
    theory: [
      'Para reducir alucinaciones de tempo, compás y trastes en un modelo multimodal, el pipeline empaqueta la salida local en un JSON compacto y saneado (GuitarTabDspHints): máximo 96 pasos, 24 acordes y 24 KB, preservando MIDI, articulaciones y confianza.',
      'Cuando se requiere separación de voz/cuerda de nivel investigador (especialmente con GuitarSet / tap-and-scrape / polifonía compleja), la app ofrece una interfaz HTTP desacoplada para FretNet (estimación continua directa sobre diapasón) o YourMT3+ (Transformer multi-instrumento basado en T5).'
    ],
    formulaLabel: 'Límites de saneado del contrato dspHints',
    formula: 'size(hints_JSON) ≤ 24 000 B    ∧    |steps| ≤ 96    ∧    |chords| ≤ 24',
    failureModes: [
      'Exceder el presupuesto de contexto degrada la atención sobre los timestamps exactos del audio.',
      'FretNet requiere GPU/Python externo y YourMT3+ no entrega posición exacta de cuerda/traste de forma nativa.'
    ],
    sourceFiles: [
      'src/lib/audio/guitarDspHints.ts',
      'src/lib/audio/externalGuitarTranscriber.ts',
      'docs/deployment/TRANSCRIPTION_SERVICES_GUIDE.md'
    ]
  },
  {
    id: 'report',
    number: '07',
    shortTitle: 'Informe',
    title: 'Informe reproducible y evaluación científica',
    objective:
      'Consolidar los resultados medidos, hiperparámetros activos y tablas comparativas en un artefacto Markdown o JSON listo para prácticas, laboratorio o publicación interna.',
    theory: [
      'Todo experimento de MIR reproducible debe registrar la señal de entrada (frecuencia de muestreo, duración, recorte A–B), los parámetros exactos de decodificación (switchPenalty, transitionWeight, onsetThreshold) y la métrica de evaluación utilizada.',
      'Para validar ajustes sobre un corpus anotado (carpeta benchmark/golden/), puedes combinar el asistente de calibración de la app con el barrido automático (grid search) en línea de comandos.'
    ],
    formulaLabel: 'Precisión ponderada por duración (WCSR)',
    formula: 'WCSR = (Σ d_match(t)) / (Σ d_ref(t))',
    failureModes: [
      'Sobreajustar hiperparámetros en una sola canción acústica suele empeorar la generalización en mezclas completas.',
      'Comparar ejecuciones con distinto recorte temporal invalida la matriz de similitud.'
    ],
    sourceFiles: ['scripts/benchmark-analysis.mjs', 'scripts/grid-search-btc170.ts']
  }
];

export const GUITAR_ENGINE_COMPARISON_MATRIX: readonly EngineArchitectureRow[] = [
  {
    engine: 'DSP Local',
    runsWhere: 'Navegador (JS puro)',
    modelSize: '0 KB',
    polyphony: 'Media',
    articulations: 'Básicas',
    fretboardAssignment: 'Heurística DP local',
    strengths: 'Instantáneo, sin descargas ni red.',
    limitations: 'Sensible a mezcla densa y armónicos fuertes.'
  },
  {
    engine: 'Basic Pitch ONNX',
    runsWhere: 'Navegador (WASM)',
    modelSize: '~230 KB (bajo demanda)',
    polyphony: 'Alta',
    articulations: 'Pitch bend discreto',
    fretboardAssignment: 'Heurística DP local',
    strengths: 'Excelente en arpegios y acordes quebrados.',
    limitations: 'Bends y vibrato menos finos que f₀ continuo.'
  },
  {
    engine: 'SwiftF0 ONNX',
    runsWhere: 'Navegador (WASM)',
    modelSize: '~400 KB (bajo demanda)',
    polyphony: 'Monofónico',
    articulations: 'b, ~, /, \\, h, p',
    fretboardAssignment: 'Heurística DP local',
    strengths: 'Mejor contorno continuo para solos expresivos.',
    limitations: 'Una sola voz simultánea.'
  },
  {
    engine: 'Gemini + dspHints',
    runsWhere: 'API servidor (opcional)',
    modelSize: 'Cloud',
    polyphony: 'Alta (contextual)',
    articulations: 'Completas en contexto',
    fretboardAssignment: 'Guiada por hints locales',
    strengths: 'Corrige digitación idiomática y estructura musical.',
    limitations: 'Requiere cuota API y latencia de red.'
  },
  {
    engine: 'FretNet (externo)',
    runsWhere: 'LAN / Docker / GPU',
    modelSize: 'Servidor Python',
    polyphony: 'Alta (6 cuerdas)',
    articulations: 'Continuas por cuerda',
    fretboardAssignment: 'Nativa (cuerda × traste)',
    strengths: 'Predice activación real por cuerda física.',
    limitations: 'Despliegue externo dedicado.'
  },
  {
    engine: 'YourMT3+ (externo)',
    runsWhere: 'LAN / Docker / GPU',
    modelSize: 'Servidor Python',
    polyphony: 'Muy alta (multi-inst)',
    articulations: 'Eventos MIDI precisos',
    fretboardAssignment: 'Proyección local DP',
    strengths: 'Separa guitarra de otros instrumentos en mezclas.',
    limitations: 'No predice cuerda/traste de forma directa.'
  }
];

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Adds a harmonic plucked-string synthesis note (Karplus-inspired exponential harmonic decay)
 * onto a target PCM buffer.
 */
function addPluckedStringNote(
  target: Float32Array,
  sampleRate: number,
  startSec: number,
  durationSec: number,
  midiOrFn: number | ((localTimeSec: number) => number),
  amplitude: number
): void {
  const startIdx = Math.max(0, Math.floor(startSec * sampleRate));
  const endIdx = Math.min(target.length, Math.floor((startSec + durationSec) * sampleRate));
  let phase = 0;

  // Harmonic weights tuned for acoustic guitar timbre (rich 1st–4th harmonics)
  const harmonics = [1.0, 0.52, 0.28, 0.14, 0.07];
  const decayRates = [1.9, 2.8, 3.8, 5.2, 6.8];

  for (let i = startIdx; i < endIdx; i++) {
    const t = (i - startIdx) / sampleRate;
    const midi = typeof midiOrFn === 'function' ? midiOrFn(t) : midiOrFn;
    const freq = midiToHz(midi);
    phase += (2 * Math.PI * freq) / sampleRate;

    // Fast 5 ms pluck attack to prevent clicks
    const attack = t < 0.005 ? t / 0.005 : 1;
    // Soft release over final 35 ms
    const remaining = durationSec - t;
    const release = remaining < 0.035 ? Math.max(0, remaining / 0.035) : 1;

    let sample = 0;
    for (let h = 0; h < harmonics.length; h++) {
      const k = h + 1;
      sample += harmonics[h] * Math.exp(-decayRates[h] * t) * Math.sin(k * phase);
    }

    target[i] += amplitude * attack * release * sample;
  }
}

function normalizePcm(samples: Float32Array, targetPeak = 0.82): Float32Array {
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs < 1e-6) return samples;
  const gain = targetPeak / maxAbs;
  for (let i = 0; i < samples.length; i++) {
    samples[i] *= gain;
  }
  return samples;
}

/**
 * Generates real plucked-guitar synthetic PCM audio for repeatable engineering labs
 * without requiring the user to upload a file first.
 */
export function synthesizeDemoAudioPcm(kind: DemoAudioKind, sampleRate = 22050): DemoAudioSpec {
  const safeRate = Math.max(8000, Math.round(sampleRate));

  if (kind === 'progression') {
    // 12s: 4 bars at 80 BPM (3s/bar) -> Am -> F -> C -> G with slight strum offset + bass pulse
    const durationSec = 12;
    const samples = new Float32Array(Math.floor(durationSec * safeRate));
    const bars: Array<{ chord: string; notes: number[]; startSec: number }> = [
      { chord: 'Am', notes: [45, 52, 57, 60, 64], startSec: 0 },
      { chord: 'F', notes: [41, 48, 53, 57, 60], startSec: 3 },
      { chord: 'C', notes: [48, 52, 55, 60, 64], startSec: 6 },
      { chord: 'G', notes: [43, 47, 50, 55, 59, 67], startSec: 9 }
    ];

    for (const bar of bars) {
      // Beat 1: full strum down
      bar.notes.forEach((m, idx) => {
        addPluckedStringNote(samples, safeRate, bar.startSec + idx * 0.018, 2.2, m, 0.28);
      });
      // Beat 2: mid chord hit
      bar.notes.slice(1).forEach((m, idx) => {
        addPluckedStringNote(samples, safeRate, bar.startSec + 0.75 + idx * 0.012, 1.0, m, 0.14);
      });
      // Beat 3: soft bass + treble re-strum
      addPluckedStringNote(samples, safeRate, bar.startSec + 1.5, 1.4, bar.notes[0], 0.24);
      bar.notes.slice(2).forEach((m, idx) => {
        addPluckedStringNote(samples, safeRate, bar.startSec + 1.52 + idx * 0.014, 1.2, m, 0.17);
      });
      // Beat 4: subtle pickup
      bar.notes.slice(1, 4).forEach((m, idx) => {
        addPluckedStringNote(samples, safeRate, bar.startSec + 2.25 + idx * 0.012, 0.72, m, 0.13);
      });
    }

    return {
      kind,
      title: 'Progresión acústica Am → F → C → G (12 s)',
      shortLabel: 'Progresión Am–F–C–G',
      description: '4 compases a 80 BPM con rasgueo natural y bajo fundamental marcado. Ideal para ritmo, cromagrama y comparativa de acordes.',
      samples: normalizePcm(samples),
      sampleRate: safeRate,
      durationSec,
      suggestedFragmentStartSec: 0,
      suggestedFragmentEndSec: 6,
      expectedTempoBpm: 80,
      expectedKey: 'C',
      expectedChords: bars.map((b) => ({
        startTime: b.startSec,
        endTime: b.startSec + 3,
        chord: b.chord
      }))
    };
  }

  if (kind === 'arpeggio') {
    // 8s: broken polyphonic arpeggio Am -> C at 90 BPM
    const durationSec = 8;
    const samples = new Float32Array(Math.floor(durationSec * safeRate));
    const patterns: Array<{ startSec: number; notes: number[]; chord: string }> = [
      { startSec: 0, chord: 'Am', notes: [45, 52, 57, 60, 64, 60, 57, 52] },
      { startSec: 2, chord: 'Am', notes: [45, 52, 57, 60, 64, 60, 57, 52] },
      { startSec: 4, chord: 'C', notes: [48, 52, 55, 60, 64, 60, 55, 52] },
      { startSec: 6, chord: 'C', notes: [48, 52, 55, 60, 64, 60, 55, 52] }
    ];

    const stepSec = 0.25;
    for (const pat of patterns) {
      pat.notes.forEach((midi, idx) => {
        // Overlapping ring duration so Basic Pitch sees true polyphony
        addPluckedStringNote(samples, safeRate, pat.startSec + idx * stepSec, 1.35, midi, 0.26);
      });
    }

    return {
      kind,
      title: 'Arpegio polifónico Am → C (8 s)',
      shortLabel: 'Arpegio Am–C',
      description: 'Cuerdas con resonancia superpuesta (ring-out) para contrastar Basic Pitch polifónico frente a DSP local y SwiftF0 monofónico.',
      samples: normalizePcm(samples),
      sampleRate: safeRate,
      durationSec,
      suggestedFragmentStartSec: 0,
      suggestedFragmentEndSec: 6,
      expectedTempoBpm: 90,
      expectedKey: 'C',
      expectedChords: [
        { startTime: 0, endTime: 4, chord: 'Am' },
        { startTime: 4, endTime: 8, chord: 'C' }
      ]
    };
  }

  // 'solo': 6s monophonic melodic phrase with an explicit +2 semitone bend and 5.5 Hz vibrato
  const durationSec = 6;
  const samples = new Float32Array(Math.floor(durationSec * safeRate));

  addPluckedStringNote(samples, safeRate, 0.2, 0.72, 64, 0.42); // E4
  addPluckedStringNote(samples, safeRate, 0.98, 0.72, 67, 0.42); // G4
  // Upward bend A4 -> B4 (+2 semitones)
  addPluckedStringNote(
    samples,
    safeRate,
    1.76,
    1.45,
    (t) => {
      if (t < 0.25) return 69;
      if (t < 0.75) {
        const u = (t - 0.25) / 0.5;
        const smooth = u * u * (3 - 2 * u);
        return 69 + 2.0 * smooth;
      }
      return 71;
    },
    0.45
  );
  // Step down + sustained G4 with 5.5 Hz vibrato (±35 cents)
  addPluckedStringNote(samples, safeRate, 3.3, 0.68, 69, 0.4); // A4
  addPluckedStringNote(
    samples,
    safeRate,
    4.06,
    1.7,
    (t) => {
      if (t < 0.25) return 67;
      const env = Math.min(1, (t - 0.25) / 0.25);
      return 67 + 0.35 * env * Math.sin(2 * Math.PI * 5.5 * t);
    },
    0.44
  );

  return {
    kind: 'solo',
    title: 'Solo expresivo con bend y vibrato (6 s)',
    shortLabel: 'Solo con bend/vibrato',
    description: 'Frase monofónica en Em/G con un bend de +2 semitonos (A4→B4) y vibrato de 5.5 Hz para observar el contorno f₀(t) de SwiftF0.',
    samples: normalizePcm(samples),
    sampleRate: safeRate,
    durationSec,
    suggestedFragmentStartSec: 0,
    suggestedFragmentEndSec: 6,
    expectedTempoBpm: 96,
    expectedKey: 'G'
  };
}

/**
 * Downsamples PCM samples into min/max envelope buckets plus dynamic-range metrics.
 */
export function computeWaveformSummary(
  samples: Float32Array,
  sampleRate: number,
  bucketCount = 160
): WaveformSummary {
  const safeRate = Math.max(1, sampleRate);
  if (!samples || samples.length === 0) {
    return {
      buckets: [],
      durationSec: 0,
      sampleRate: safeRate,
      sampleCount: 0,
      rms: 0,
      peak: 0,
      peakDbFs: -120,
      rmsDbFs: -120,
      crestFactorDb: 0
    };
  }

  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
    const abs = Math.abs(s);
    if (abs > peak) peak = abs;
  }

  const rms = Math.sqrt(sumSq / samples.length);
  const peakDbFs = peak > 1e-6 ? 20 * Math.log10(peak) : -120;
  const rmsDbFs = rms > 1e-6 ? 20 * Math.log10(rms) : -120;
  const crestFactorDb = rms > 1e-6 && peak > 1e-6 ? peakDbFs - rmsDbFs : 0;

  const count = Math.max(16, Math.min(400, Math.round(bucketCount)));
  const blockSize = Math.max(1, Math.floor(samples.length / count));
  const buckets: WaveformBucket[] = [];

  for (let b = 0; b < count; b++) {
    const start = b * blockSize;
    if (start >= samples.length) break;
    const end = b === count - 1 ? samples.length : Math.min(samples.length, start + blockSize);
    let min = Infinity;
    let max = -Infinity;
    for (let i = start; i < end; i++) {
      const s = samples[i];
      if (s < min) min = s;
      if (s > max) max = s;
    }
    buckets.push({ min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) ? max : 0 });
  }

  return {
    buckets,
    durationSec: samples.length / safeRate,
    sampleRate: safeRate,
    sampleCount: samples.length,
    rms,
    peak,
    peakDbFs,
    rmsDbFs,
    crestFactorDb
  };
}

export function summarizeChordEngineRun(
  id: string,
  label: string,
  algorithm: string,
  segments: ChordRunSegment[],
  elapsedMs: number
): ChordEngineRunSummary {
  const valid = segments.filter((s) => s.endTime > s.startTime && s.chord);
  const uniqueSet = new Set<string>();
  let totalDur = 0;
  let slashCount = 0;
  let confSum = 0;
  let confCount = 0;

  for (const seg of valid) {
    uniqueSet.add(seg.chord);
    totalDur += seg.endTime - seg.startTime;
    if (seg.chord.includes('/')) slashCount += 1;
    if (typeof seg.confidence === 'number' && Number.isFinite(seg.confidence)) {
      confSum += seg.confidence;
      confCount += 1;
    }
  }

  return {
    id,
    label,
    algorithm,
    elapsedMs: Math.round(elapsedMs),
    segmentCount: valid.length,
    avgDurationSec: valid.length > 0 ? totalDur / valid.length : 0,
    uniqueChords: Array.from(uniqueSet),
    slashCount,
    meanConfidence: confCount > 0 ? confSum / confCount : 0,
    segments: valid
  };
}

export function compareChordEngineRuns(
  reference: ReferenceChordSegment[],
  predicted: ReferenceChordSegment[]
): ChordBenchmarkMetrics {
  return evaluateChordAlignment(reference, predicted);
}

export function summarizeGuitarTranscriptionRun(
  id: string,
  label: string,
  result: {
    engine: string;
    mode: 'solo' | 'arpeggio';
    events: GuitarEventLike[];
    asciiSnippet: string;
    notesSummary: string;
    chordsUsed: string[];
    warnings: string[];
  },
  elapsedMs: number
): GuitarEngineRunSummary {
  const activeEvents = result.events.filter((ev) => !ev.isRest);
  let totalNotes = 0;
  let maxPolyphony = 0;
  let bendCount = 0;
  let vibratoCount = 0;
  let slideCount = 0;
  let legatoCount = 0;

  for (const ev of activeEvents) {
    const count = ev.midiNotes?.length || 0;
    totalNotes += count;
    if (count > maxPolyphony) maxPolyphony = count;

    for (const sn of ev.stringNotes || []) {
      const link = sn.linkToNext || '';
      const orn = sn.ornament || '';
      if (link === 'b' || orn === 'b') bendCount += 1;
      if (orn === '~') vibratoCount += 1;
      if (link === '/' || link === '\\') slideCount += 1;
      if (link === 'h' || link === 'p') legatoCount += 1;
    }
  }

  return {
    id,
    label,
    engine: result.engine,
    mode: result.mode,
    elapsedMs: Math.round(elapsedMs),
    stepCount: activeEvents.length,
    totalNotes,
    maxPolyphony,
    bendCount,
    vibratoCount,
    slideCount,
    legatoCount,
    asciiSnippet: result.asciiSnippet,
    notesSummary: result.notesSummary,
    chordsUsed: result.chordsUsed,
    warnings: result.warnings
  };
}

export function buildLabReportMarkdown(report: LabReportPayload): string {
  const lines: string[] = [];
  lines.push('# Informe del Laboratorio DSP / MIR');
  lines.push('');
  lines.push(`- **Fecha:** ${report.generatedAtIso}`);
  lines.push(`- **Audio:** ${report.audioName}`);
  lines.push(`- **Frecuencia de muestreo:** ${report.sampleRate} Hz`);
  lines.push(`- **Duración total:** ${report.durationSec.toFixed(2)} s`);
  lines.push(`- **Recorte analizado (A–B):** ${report.fragmentStartSec.toFixed(2)} s – ${report.fragmentEndSec.toFixed(2)} s`);
  if (typeof report.referenceA4Hz === 'number') {
    lines.push(
      `- **Afinación estimada:** A4 = ${report.referenceA4Hz.toFixed(1)} Hz (${(report.detuningCents ?? 0) >= 0 ? '+' : ''}${(report.detuningCents ?? 0).toFixed(1)} cents)`
    );
  }
  lines.push('');

  if (report.tempoBpm || report.beatCount || report.detectedKey) {
    lines.push('## 1. Ritmo, cromagrama y tonalidad');
    if (report.tempoBpm) lines.push(`- **Tempo:** ${report.tempoBpm.toFixed(1)} BPM (elasticidad: ${report.elasticity ?? 'balanced'})`);
    if (typeof report.beatCount === 'number') lines.push(`- **Pulsos / Onsets:** ${report.beatCount} beats · ${report.onsetCount ?? 0} onsets`);
    if (report.meter) lines.push(`- **Compás estimado:** ${report.meter}`);
    if (report.detectedKey) lines.push(`- **Tonalidad / Modo:** ${report.detectedKey} (${report.detectedMode ?? '—'})`);
    lines.push('');
  }

  if (report.chordRuns.length > 0) {
    lines.push('## 2. Comparativa de motores de acordes');
    lines.push('');
    lines.push('| Motor | Segmentos | Dur. media (s) | Únicos | Slash | Conf. media | Tiempo (ms) |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const run of report.chordRuns) {
      lines.push(
        `| ${run.label} | ${run.segmentCount} | ${run.avgDurationSec.toFixed(2)} | ${run.uniqueChords.length} | ${run.slashCount} | ${(run.meanConfidence * 100).toFixed(0)}% | ${run.elapsedMs} |`
      );
    }
    lines.push('');

    if (report.neuralDecoderParams) {
      lines.push(
        `> Hiperparámetros Viterbi neuronal (BTC-170): \`switchPenalty=${report.neuralDecoderParams.switchPenalty.toFixed(2)}\`, \`transitionWeight=${report.neuralDecoderParams.transitionWeight.toFixed(2)}\`, \`minChordProbability=${report.neuralDecoderParams.minChordProbability.toFixed(2)}\``
      );
      lines.push('');
    }

    if (report.chordComparisons && report.chordComparisons.length > 0) {
      lines.push(`### Alineamiento respecto a: ${report.chordReferenceLabel ?? 'referencia'}`);
      lines.push('');
      lines.push('| Motor evaluado | Root Accuracy | WCSR | Slash FP Rate |');
      lines.push('| --- | ---: | ---: | ---: |');
      for (const item of report.chordComparisons) {
        lines.push(
          `| ${item.runLabel} | ${(item.metrics.rootAccuracy * 100).toFixed(1)}% | ${(item.metrics.wcsr * 100).toFixed(1)}% | ${(item.metrics.slashFalsePositiveRate * 100).toFixed(1)}% |`
        );
      }
      lines.push('');
    }
  }

  if (report.guitarRuns.length > 0) {
    lines.push('## 3. Comparativa de transcripción de guitarra');
    if (report.guitarParams) {
      lines.push(
        `- **Configuración:** modo=${report.guitarParams.mode}, onsetThreshold=${report.guitarParams.onsetThreshold.toFixed(2)}, frameThreshold=${report.guitarParams.frameThreshold.toFixed(2)}, minConfidence=${report.guitarParams.minConfidence.toFixed(2)}`
      );
    }
    lines.push('');
    lines.push('| Motor | Notas | Polif. máx. | Bends | Vibratos | Slides | Ligados | Tiempo (ms) |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const run of report.guitarRuns) {
      lines.push(
        `| ${run.label} | ${run.totalNotes} | ${run.maxPolyphony} | ${run.bendCount} | ${run.vibratoCount} | ${run.slideCount} | ${run.legatoCount} | ${run.elapsedMs} |`
      );
    }
    lines.push('');
  }

  if (report.externalStatus) {
    lines.push('## 4. Backend externo de transcripción');
    lines.push(
      `- **Configurado:** ${report.externalStatus.configured ? 'Sí' : 'No'} · **Disponible:** ${report.externalStatus.available ? 'Sí' : 'No'} · **Modelo:** ${report.externalStatus.model}`
    );
    lines.push('');
  }

  lines.push('## Referencias');
  lines.push('- Ellis, D. P. W. (2007). *Beat tracking by dynamic programming*. Journal of New Music Research.');
  lines.push('- Krumhansl, C. L. (1990). *Cognitive Foundations of Musical Pitch*. Oxford University Press.');
  lines.push('- Park, J. et al. (2019). *A Bi-Directional Transformer for Musical Chord Recognition (BTC)*. ISMIR.');
  lines.push('- Bittner, R. et al. (2022). *A Lightweight Instrument-Agnostic Model for Polyphonic Note Transcription (Basic Pitch)*. ICASSP.');
  lines.push('- Karlsson, F. & lars76. *SwiftF0: Fast monophonic pitch estimation (ONNX)*.');
  lines.push('- Cwitkowitz, F. et al. (2022). *FretNet: Continuous-Valued Multi-Pitch Estimation for Guitar*.');
  lines.push('- Chang, S. et al. (2024). *YourMT3+: Multi-instrument Music Transcription*.');
  lines.push('');

  return lines.join('\n');
}

export interface LabWorkshopBuildInput {
  tempoBpm?: number | null;
  key?: string | null;
  scale?: string | null;
  timeSignature?: string | null;
  detuningCents?: number | null;
  referenceA4Hz?: number | null;
  durationSec?: number | null;
  beats?: number[];
  downbeats?: number[];
  beatElasticity?: 'strict' | 'balanced' | 'rubato';
  chosenChordRun?: ChordEngineRunSummary | null;
  chosenGuitarRun?: GuitarEngineRunSummary | null;
  nowIso?: string;
}

export function deriveCleanSongTitleFromFilename(filename?: string | null): string {
  const raw = String(filename || '').trim();
  if (!raw) return 'Nueva Composición';
  const withoutExt = raw.replace(/\.(wav|mp3|m4a|flac|ogg|aac|aiff|aif|opus|webm)$/i, '');
  const cleaned = withoutExt.replace(/[_]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!cleaned) return 'Nueva Composición';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function formatChordProgressionSummary(
  segments: ChordRunSegment[],
  maxChords = 16
): string {
  const deduped: string[] = [];
  for (const seg of segments) {
    const chord = (seg.chord || '').trim();
    if (!chord) continue;
    if (deduped[deduped.length - 1] !== chord) {
      deduped.push(chord);
    }
    if (deduped.length >= maxChords) break;
  }
  return deduped.join(' - ');
}

export function buildSavedAudioAnalysisFromLab(
  input: LabWorkshopBuildInput
): SavedAudioAnalysis {
  const analyzedAt = input.nowIso || new Date().toISOString();
  const chosenSegments = input.chosenChordRun?.segments ?? [];
  const savedChords: SavedChordSegment[] = chosenSegments.map((seg) => ({
    startTime: Number(seg.startTime.toFixed(3)),
    endTime: Number(seg.endTime.toFixed(3)),
    chord: seg.chord,
    confidence:
      typeof seg.confidence === 'number' && Number.isFinite(seg.confidence)
        ? Number(seg.confidence.toFixed(3))
        : undefined
  }));
  const progression = formatChordProgressionSummary(chosenSegments);
  const keyClean = input.key ? input.key.replace(/m$/, '') : undefined;

  return {
    analyzedAt,
    source: 'client_dsp',
    pipelineTag: input.chosenChordRun
      ? `algorithm-lab:${input.chosenChordRun.id}`
      : 'algorithm-lab',
    tempo:
      typeof input.tempoBpm === 'number' && Number.isFinite(input.tempoBpm) && input.tempoBpm > 0
        ? Math.round(input.tempoBpm)
        : undefined,
    key: keyClean,
    scale: input.scale || undefined,
    timeSignature: input.timeSignature || undefined,
    detuningCents:
      typeof input.detuningCents === 'number' && Number.isFinite(input.detuningCents)
        ? Number(input.detuningCents.toFixed(1))
        : undefined,
    referenceA4Hz:
      typeof input.referenceA4Hz === 'number' && Number.isFinite(input.referenceA4Hz)
        ? Number(input.referenceA4Hz.toFixed(1))
        : undefined,
    beats: input.beats && input.beats.length > 0 ? input.beats : undefined,
    downbeats: input.downbeats && input.downbeats.length > 0 ? input.downbeats : undefined,
    beatElasticity: input.beatElasticity,
    durationSeconds:
      typeof input.durationSec === 'number' && Number.isFinite(input.durationSec) && input.durationSec > 0
        ? Number(input.durationSec.toFixed(2))
        : undefined,
    chordProgression: progression || undefined,
    chords: savedChords.length > 0 ? savedChords : undefined
  };
}

export interface SongPatchOptions {
  applyMetadata: boolean;
  applyChordsAnalysis: boolean;
  appendGuitarTab: boolean;
}

export function buildSongPatchFromLab(
  song: Song,
  input: LabWorkshopBuildInput,
  options: SongPatchOptions
): Song {
  const nowIso = input.nowIso || new Date().toISOString();
  const analysis = buildSavedAudioAnalysisFromLab({ ...input, nowIso });
  const next: Song = {
    ...song,
    updatedAt: nowIso
  };

  if (options.applyMetadata) {
    if (typeof input.tempoBpm === 'number' && Number.isFinite(input.tempoBpm) && input.tempoBpm > 0) {
      next.tempo = Math.round(input.tempoBpm);
    }
    if (input.key) {
      next.key = input.key;
    }
    if (input.timeSignature) {
      next.timeSignature = input.timeSignature;
    }
    if (typeof input.referenceA4Hz === 'number' && Number.isFinite(input.referenceA4Hz)) {
      next.referenceA4Hz = Number(input.referenceA4Hz.toFixed(1));
    }
  }

  if (options.applyChordsAnalysis) {
    next.audioAnalysis = {
      ...(song.audioAnalysis || {}),
      ...analysis,
      analyzedAt: nowIso,
      chords: analysis.chords ?? song.audioAnalysis?.chords,
      chordProgression: analysis.chordProgression ?? song.audioAnalysis?.chordProgression
    };
    next.hasAudioAnalysis = true;
    next.analysisUpdatedAt = nowIso;
    next.analysisSource = analysis.source;
  }

  if (options.appendGuitarTab && input.chosenGuitarRun?.asciiSnippet?.trim()) {
    const label = input.chosenGuitarRun.label;
    const block = `\n\n## Tablatura (${label})\n\`\`\`tab\n${input.chosenGuitarRun.asciiSnippet.trim()}\n\`\`\`\n`;
    next.lyrics = `${(song.lyrics || '').trimEnd()}${block}`;
  }

  return next;
}

export function buildNewSongDataFromLab(
  title: string,
  input: LabWorkshopBuildInput,
  options: { appendGuitarTab: boolean }
): {
  title: string;
  tempo: number;
  key: string;
  timeSignature: string;
  chordProgression?: string;
  suggestedLyricsChords?: string;
  tempoOffset?: number;
  chords?: SavedChordSegment[];
  audioAnalysis: SavedAudioAnalysis;
} {
  const analysis = buildSavedAudioAnalysisFromLab(input);
  const resolvedKey = input.key || 'Am';
  const progression = analysis.chordProgression;

  const baseLyrics =
    progression && analysis.chords && analysis.chords.length > 0
      ? `## Progresión detectada\n${analysis.chords
          .slice(0, 8)
          .map((c) => `[${c.chord}]`)
          .join('  ')}\n\n## Estrofa 1\n[${resolvedKey}] Primer verso...\n`
      : `## Estrofa 1\n[${resolvedKey}] Primer verso...\n`;

  const tabBlock =
    options.appendGuitarTab && input.chosenGuitarRun?.asciiSnippet?.trim()
      ? `\n## Tablatura (${input.chosenGuitarRun.label})\n\`\`\`tab\n${input.chosenGuitarRun.asciiSnippet.trim()}\n\`\`\`\n`
      : '';

  return {
    title: (title || '').trim() || 'Nueva Composición',
    tempo: analysis.tempo ?? 96,
    key: resolvedKey,
    timeSignature: analysis.timeSignature || '4/4',
    chordProgression: progression,
    suggestedLyricsChords: `${baseLyrics}${tabBlock}`.trimEnd(),
    tempoOffset: input.beats && input.beats.length > 0 ? input.beats[0] : undefined,
    chords: analysis.chords,
    audioAnalysis: analysis
  };
}

