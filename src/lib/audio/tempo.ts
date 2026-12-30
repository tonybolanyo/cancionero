import { guess, analyze } from 'web-audio-beat-detector';
import { decodeAudioArrayBufferWithFallback } from './aiffDecoder';

export interface TempoAnalysis {
  bpm: number;
  offset: number;
  tempo: number;
}

export interface TempoOptions {
  minTempo?: number;
  maxTempo?: number;
  offset?: number;
  duration?: number;
}

const DEFAULT_MIN_TEMPO = 60;
const DEFAULT_MAX_TEMPO = 180;

/**
 * Analyzes an AudioBuffer to detect musical tempo (BPM) and first beat offset (seconds)
 * using web-audio-beat-detector.
 *
 * Runs computation asynchronously off the main thread via web-audio-beat-detector's
 * internal background web worker.
 *
 * @param audioBuffer The decoded AudioBuffer to analyze
 * @param options Configuration for tempo detection range (minTempo, maxTempo) and optional slice
 * @returns Promise<TempoAnalysis> with bpm (rounded), offset (first beat time in seconds), and raw tempo
 */
export async function analyzeTempo(
  audioBuffer: AudioBuffer,
  options?: TempoOptions
): Promise<TempoAnalysis> {
  if (!audioBuffer) {
    throw new Error('AudioBuffer inválido o no proporcionado para análisis de tempo.');
  }

  const minTempo = options?.minTempo ?? DEFAULT_MIN_TEMPO;
  const maxTempo = options?.maxTempo ?? DEFAULT_MAX_TEMPO;

  if (minTempo <= 0 || maxTempo <= 0 || minTempo >= maxTempo) {
    throw new Error(
      `Rango de tempo inválido: minTempo (${minTempo}) debe ser mayor que 0 y menor que maxTempo (${maxTempo}).`
    );
  }

  const tempoSettings = { minTempo, maxTempo };

  try {
    let result: { bpm: number; offset: number; tempo?: number };
    if (typeof options?.offset === 'number' && typeof options?.duration === 'number') {
      result = await guess(audioBuffer, options.offset, options.duration, tempoSettings);
    } else if (typeof options?.offset === 'number') {
      result = await guess(audioBuffer, options.offset, tempoSettings);
    } else {
      result = await guess(audioBuffer, tempoSettings);
    }

    const rawTempo = result.tempo ?? result.bpm;
    return {
      bpm: Math.round(result.bpm),
      offset: Number(result.offset.toFixed(4)),
      tempo: Number(rawTempo.toFixed(2))
    };
  } catch (guessErr: any) {
    // 2. Fallback: If guess() fails to lock an offset, attempt analyze() for raw BPM
    try {
      let rawBpm: number;
      if (typeof options?.offset === 'number' && typeof options?.duration === 'number') {
        rawBpm = await analyze(audioBuffer, options.offset, options.duration, tempoSettings);
      } else if (typeof options?.offset === 'number') {
        rawBpm = await analyze(audioBuffer, options.offset, tempoSettings);
      } else {
        rawBpm = await analyze(audioBuffer, tempoSettings);
      }

      return {
        bpm: Math.round(rawBpm),
        offset: 0,
        tempo: Number(rawBpm.toFixed(2))
      };
    } catch {
      // Re-throw with user-friendly Spanish message
      throw new Error(
        guessErr?.message?.includes('channelData does not contain any detectable beats')
          ? 'El audio seleccionado no contiene pulsos rítmicos suficientemente claros para calcular el tempo.'
          : (guessErr?.message || 'Error al analizar el tempo del archivo de audio.')
      );
    }
  }
}

/**
 * Decodes a File or Blob into an AudioBuffer using the browser's Web Audio API.
 * Ensures AudioContext is safely managed and cleaned up.
 */
export async function decodeAudioBuffer(file: File | Blob): Promise<{
  audioBuffer: AudioBuffer;
  audioContext: AudioContext;
}> {
  const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioContextClass) {
    throw new Error('Tu navegador no soporta Web Audio API para decodificación de audio local.');
  }

  const audioContext = new AudioContextClass();

  try {
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await decodeAudioArrayBufferWithFallback(audioContext, arrayBuffer);
    return { audioBuffer, audioContext };
  } catch (err: any) {
    if (audioContext.state !== 'closed') {
      try {
        await audioContext.close();
      } catch {}
    }
    const fileName = 'name' in file ? (file as File).name : 'audio';
    throw new Error(
      `Error al decodificar el archivo de audio (${fileName}): ${err.message || 'Formato corrupto o no reconocido'}`
    );
  }
}

export { getAudioDurationSeconds } from './duration';

export interface TempoArbitrationInput {
  primaryBpm: number;
  secondaryBpm?: number;
  onsets?: number[];
  beats?: number[];
  harmonicChangeTimes?: number[];
  minBpm?: number;
  maxBpm?: number;
}

export interface TempoArbitrationResult {
  bpm: number;
  confidence: number;
  alternativeTempos: number[];
  selectedFrom: 'primary' | 'secondary' | 'double' | 'half' | 'consensus';
  scores: Array<{ bpm: number; score: number }>;
}

function buildIoiIntervals(times: number[] | undefined, minSec = 0.12, maxSec = 2.5): number[] {
  if (!times || times.length < 2) return [];
  const sorted = times.filter(t => Number.isFinite(t) && t >= 0).sort((a, b) => a - b);
  const intervals: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const dt = sorted[i] - sorted[i - 1];
    if (dt >= minSec && dt <= maxSec) {
      intervals.push(dt);
    }
  }
  return intervals;
}

function gaussianTactusPrior(bpm: number): number {
  // Moelants-style perceptual tactus prior centered near 108 BPM (favors 72–138 BPM over <66 or >155)
  const center = 108;
  const sigma = 38;
  const diff = (bpm - center) / sigma;
  const core = Math.exp(-0.5 * diff * diff);
  if (bpm < 66) return core * 0.68;
  if (bpm > 155) return core * 0.78;
  return core;
}

function scorePeriodAgainstIntervals(
  periodSec: number,
  intervals: number[],
  toleranceRatio = 0.14
): number {
  if (intervals.length === 0 || periodSec <= 0) return 0.5;
  let scoreSum = 0;
  let tooFastCount = 0;

  for (const dt of intervals) {
    const ratio = dt / periodSec;
    if (ratio < 0.36) {
      tooFastCount++;
      continue;
    }
    const dist1x = Math.abs(ratio - 1);
    const distHalf = Math.abs(ratio - 0.5) * 2;
    const distDouble = Math.abs(ratio - 2) * 0.5;
    const distQuarter = Math.abs(ratio - 0.25) * 4;

    if (dist1x <= toleranceRatio) {
      scoreSum += 1.0 * (1 - dist1x / (toleranceRatio * 1.4));
    } else if (distHalf <= toleranceRatio) {
      scoreSum += 0.62 * (1 - distHalf / (toleranceRatio * 1.5));
    } else if (distDouble <= toleranceRatio) {
      scoreSum += 0.55 * (1 - distDouble / (toleranceRatio * 1.5));
    } else if (distQuarter <= toleranceRatio) {
      scoreSum += 0.18;
    }
  }

  const base = scoreSum / intervals.length;
  // Penalize half-time candidates when most attacks occur far faster than 0.5x the period
  const fastRatio = tooFastCount / intervals.length;
  const halfTimePenalty = fastRatio > 0.35 ? (fastRatio - 0.35) * 0.65 : 0;
  return Math.max(0, Math.min(1, base - halfTimePenalty));
}

function closeBpm(a: number, b: number, pct = 0.045): boolean {
  if (a <= 0 || b <= 0) return false;
  return Math.abs(a - b) / Math.max(a, b) <= pct;
}

/**
 * Evaluates {0.5x, 1x, 2x} octave candidates from primary (web-audio-beat-detector)
 * and secondary (@audio/beat) tempo estimators against IOI onset intervals,
 * harmonic change density, and a soft perceptual tactus prior (72–138 BPM).
 */
export function arbitrateTempoBpm(input: TempoArbitrationInput): TempoArbitrationResult {
  const minBpm = Math.max(40, input.minBpm ?? 55);
  const maxBpm = Math.min(220, input.maxBpm ?? 175);
  const safePrimary =
    Number.isFinite(input.primaryBpm) && input.primaryBpm > 0
      ? input.primaryBpm
      : Number.isFinite(input.secondaryBpm) && (input.secondaryBpm ?? 0) > 0
      ? (input.secondaryBpm as number)
      : 100;
  const safeSecondary =
    input.secondaryBpm && Number.isFinite(input.secondaryBpm) && input.secondaryBpm > 0
      ? input.secondaryBpm
      : undefined;

  const rawCandidates = new Set<number>();
  const addWithOctaves = (val: number) => {
    for (const mult of [0.5, 1, 2]) {
      const c = Math.round(val * mult);
      if (c >= minBpm && c <= maxBpm) {
        rawCandidates.add(c);
      }
    }
  };

  addWithOctaves(safePrimary);
  if (safeSecondary) addWithOctaves(safeSecondary);
  if (rawCandidates.size === 0) {
    rawCandidates.add(Math.max(minBpm, Math.min(maxBpm, Math.round(safePrimary))));
  }

  // Deduplicate near-identical candidates (within ±2 BPM), preferring primary when tied
  const sortedRaw = Array.from(rawCandidates).sort((a, b) => a - b);
  const candidates: number[] = [];
  for (const c of sortedRaw) {
    const existingIdx = candidates.findIndex(e => Math.abs(e - c) <= 2);
    if (existingIdx === -1) {
      candidates.push(c);
    } else if (Math.abs(c - safePrimary) < Math.abs(candidates[existingIdx] - safePrimary)) {
      candidates[existingIdx] = c;
    }
  }

  const onsetIois = buildIoiIntervals(input.onsets, 0.14, 2.2);
  const beatIois = buildIoiIntervals(input.beats, 0.25, 1.8);
  const harmonicIois = buildIoiIntervals(input.harmonicChangeTimes, 0.35, 6.0);
  const hasRhythmicEvidence = onsetIois.length >= 4 || beatIois.length >= 4;

  const scored = candidates.map(bpm => {
    const period = 60 / bpm;
    const ioiScore = onsetIois.length >= 4 ? scorePeriodAgainstIntervals(period, onsetIois) : 0.5;
    const beatScore = beatIois.length >= 4 ? scorePeriodAgainstIntervals(period, beatIois, 0.12) : 0.5;
    const harmonicScore =
      harmonicIois.length >= 3
        ? scorePeriodAgainstIntervals(period * 2, harmonicIois, 0.18)
        : 0.5;
    const priorScore = gaussianTactusPrior(bpm);

    const matchesPrimary = closeBpm(bpm, safePrimary, 0.045);
    const matchesSecondary = safeSecondary ? closeBpm(bpm, safeSecondary, 0.045) : false;
    const agreementBonus =
      matchesPrimary && matchesSecondary
        ? 0.22
        : matchesPrimary
        ? 0.11
        : matchesSecondary
        ? 0.09
        : 0;

    const total = hasRhythmicEvidence
      ? 0.36 * ioiScore + 0.18 * beatScore + 0.1 * harmonicScore + 0.26 * priorScore + agreementBonus
      : 0.65 * priorScore + agreementBonus + 0.15;

    return {
      bpm,
      score: Number(total.toFixed(4))
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const second = scored[1];

  // Determine source attribution for transparency
  let selectedFrom: TempoArbitrationResult['selectedFrom'] = 'primary';
  const matchesPrimary = closeBpm(best.bpm, safePrimary, 0.045);
  const matchesSecondary = safeSecondary ? closeBpm(best.bpm, safeSecondary, 0.045) : false;
  if (matchesPrimary && matchesSecondary) {
    selectedFrom = 'consensus';
  } else if (closeBpm(best.bpm, safePrimary * 2, 0.05) || (safeSecondary && closeBpm(best.bpm, safeSecondary * 2, 0.05))) {
    selectedFrom = 'double';
  } else if (closeBpm(best.bpm, safePrimary * 0.5, 0.05) || (safeSecondary && closeBpm(best.bpm, safeSecondary * 0.5, 0.05))) {
    selectedFrom = 'half';
  } else if (matchesSecondary) {
    selectedFrom = 'secondary';
  }

  const margin = second ? Math.max(0, best.score - second.score) : 0.2;
  const confidence = Number(
    Math.min(0.98, Math.max(0.55, 0.64 + margin * 1.15 + (selectedFrom === 'consensus' ? 0.12 : 0))).toFixed(2)
  );

  // Always expose viable octave toggle alternatives (x2 / ÷2) so the user can flip in 1 click
  const altSet: number[] = [];
  const pushAlt = (candidate: number) => {
    const rounded = Math.round(candidate);
    if (rounded < 45 || rounded > 200) return;
    if (closeBpm(rounded, best.bpm, 0.045)) return;
    if (altSet.some(a => closeBpm(a, rounded, 0.045))) return;
    altSet.push(rounded);
  };

  if (best.bpm < 100) {
    pushAlt(best.bpm * 2);
    pushAlt(best.bpm / 2);
  } else {
    pushAlt(best.bpm / 2);
    pushAlt(best.bpm * 2);
  }
  for (const s of scored.slice(1)) {
    if (altSet.length >= 3) break;
    pushAlt(s.bpm);
  }

  return {
    bpm: best.bpm,
    confidence,
    alternativeTempos: altSet.slice(0, 3),
    selectedFrom,
    scores: scored
  };
}

export interface TempoCurvePoint {
  time: number;
  endTime?: number;
  bpm: number;
  label?: string;
}

export interface TempoCurveAnalysis {
  points: TempoCurvePoint[];
  globalBpm: number;
  minBpm: number;
  maxBpm: number;
  driftBpm: number;
  stdBpm: number;
  isRubato: boolean;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Computes an outlier-resistant rolling BPM curve from detected beat timestamps
 * to detect rubato, accelerando, and ritardando across organic performances.
 */
export function computeLocalTempoCurve(
  beats: number[],
  options?: {
    windowBeats?: number;
    sections?: Array<{ label: string; startTime: number; endTime: number }>;
  }
): TempoCurveAnalysis {
  const sorted = (beats || [])
    .filter((t) => Number.isFinite(t) && t >= 0)
    .slice()
    .sort((a, b) => a - b);

  if (sorted.length < 3) {
    return {
      points: [],
      globalBpm: 0,
      minBpm: 0,
      maxBpm: 0,
      driftBpm: 0,
      stdBpm: 0,
      isRubato: false
    };
  }

  const allIbis: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const dt = sorted[i] - sorted[i - 1];
    if (dt >= 0.22 && dt <= 2.2) {
      allIbis.push(dt);
    }
  }
  if (allIbis.length < 2) {
    return {
      points: [],
      globalBpm: 0,
      minBpm: 0,
      maxBpm: 0,
      driftBpm: 0,
      stdBpm: 0,
      isRubato: false
    };
  }

  const globalMedianIbi = medianOf(allIbis);
  const globalBpm = Number((60 / globalMedianIbi).toFixed(1));

  // If sections are supplied, compute one BPM estimate per musical section
  const points: TempoCurvePoint[] = [];
  if (options?.sections && options.sections.length > 0) {
    for (const sec of options.sections) {
      const secBeats = sorted.filter((t) => t >= sec.startTime - 0.05 && t <= sec.endTime + 0.05);
      const secIbis: number[] = [];
      for (let i = 1; i < secBeats.length; i++) {
        const dt = secBeats[i] - secBeats[i - 1];
        if (dt >= 0.22 && dt <= 2.2) {
          secIbis.push(dt);
        }
      }
      if (secIbis.length >= 2) {
        const bpm = Number((60 / medianOf(secIbis)).toFixed(1));
        points.push({
          time: Number(sec.startTime.toFixed(2)),
          endTime: Number(sec.endTime.toFixed(2)),
          bpm,
          label: sec.label
        });
      }
    }
  }

  // Fallback to rolling window over beats when no sections yield enough intervals
  if (points.length === 0) {
    const win = Math.max(3, Math.min(12, options?.windowBeats ?? 6));
    const step = Math.max(1, Math.floor(win / 2));
    for (let start = 0; start < sorted.length - 1; start += step) {
      const end = Math.min(sorted.length - 1, start + win);
      if (end - start < 2) break;
      const localIbis: number[] = [];
      for (let i = start + 1; i <= end; i++) {
        const dt = sorted[i] - sorted[i - 1];
        if (dt >= 0.22 && dt <= 2.2) {
          localIbis.push(dt);
        }
      }
      if (localIbis.length >= 2) {
        points.push({
          time: Number(sorted[start].toFixed(2)),
          endTime: Number(sorted[end].toFixed(2)),
          bpm: Number((60 / medianOf(localIbis)).toFixed(1))
        });
      }
      if (end >= sorted.length - 1) break;
    }
  }

  if (points.length === 0) {
    return {
      points: [],
      globalBpm,
      minBpm: globalBpm,
      maxBpm: globalBpm,
      driftBpm: 0,
      stdBpm: 0,
      isRubato: false
    };
  }

  const bpms = points.map((p) => p.bpm);
  const minBpm = Number(Math.min(...bpms).toFixed(1));
  const maxBpm = Number(Math.max(...bpms).toFixed(1));
  const meanBpm = bpms.reduce((acc, b) => acc + b, 0) / bpms.length;
  const variance = bpms.reduce((acc, b) => acc + (b - meanBpm) ** 2, 0) / bpms.length;
  const stdBpm = Number(Math.sqrt(variance).toFixed(2));
  const driftBpm = Number((bpms[bpms.length - 1] - bpms[0]).toFixed(1));
  const isRubato =
    points.length >= 2 &&
    (maxBpm - minBpm >= 6.0 || stdBpm >= 2.8 || Math.abs(driftBpm) >= 4.5);

  return {
    points,
    globalBpm,
    minBpm,
    maxBpm,
    driftBpm,
    stdBpm,
    isRubato
  };
}

/**
 * Convenience wrapper computing BPM variation mapped onto detected musical sections.
 */
export function computeSectionTempoCurve(
  beats: number[],
  sections: Array<{ label: string; startTime: number; endTime: number }>
): TempoCurveAnalysis {
  return computeLocalTempoCurve(beats, { sections });
}
