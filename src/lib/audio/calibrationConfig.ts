/**
 * Local audio-analysis calibration profile, golden-set JSON helpers,
 * multi-song benchmark aggregation, and in-browser BTC-170 grid search.
 *
 * Strictly non-secret preferences persisted in `localStorage` so tuned
 * thresholds apply immediately in BTC-170 ONNX, Basic Pitch ONNX, and SwiftF0 ONNX.
 */

import type { ChordSegment } from './chords';
import {
  evaluateChordAlignment,
  evaluateSongBenchmark,
  type SongBenchmarkInput,
  type SongBenchmarkResult
} from './benchmarkMetrics';
import {
  decodeNeuralProbsWithFunctionalViterbi,
  type NeuralChordFrameProb
} from './neuralChordAdapter';
import type { FunctionalKeyContext } from '../music/functionalTransitions';

export const CALIBRATION_STORAGE_KEY = 'cancionero_audio_calibration_v1';
export const CALIBRATION_BASELINE_STORAGE_KEY = 'cancionero_audio_calibration_baseline_v1';

export interface Btc170CalibrationParams {
  switchPenalty: number;
  transitionWeight: number;
  minChordProbability: number;
  beamWidth: number;
}

export interface BasicPitchCalibrationParams {
  arpeggioOnsetThreshold: number;
  arpeggioFrameThreshold: number;
  soloOnsetThreshold: number;
  soloFrameThreshold: number;
  minNoteLengthSec: number;
}

export interface SwiftF0CalibrationParams {
  minConfidence: number;
  minNoteDurationSec: number;
}

export interface AudioCalibrationProfile {
  version: 1;
  btc170: Btc170CalibrationParams;
  basicPitch: BasicPitchCalibrationParams;
  swiftF0: SwiftF0CalibrationParams;
  note?: string;
  updatedAt?: string;
}

export interface CalibrationBenchmarkSummary {
  songs: SongBenchmarkResult[];
  chordCount: number;
  beatCount: number;
  lrcCount: number;
  avgRootAccuracy: number | null;
  avgWcsr: number | null;
  avgSlashFpRate: number | null;
  avgBeatF1: number | null;
  avgBpmMae: number | null;
  avgLrcMaeMs: number | null;
  capturedAt: string;
}

export interface GoldenSetFilePayload extends SongBenchmarkInput {
  beats?: number[];
  tempo?: number;
  chords?: Array<{ startTime: number; endTime: number; chord: string; locked?: boolean }>;
  durationSeconds?: number;
  keyContext?: FunctionalKeyContext | null;
  vocabulary?: string[];
  frames?: Array<{ time: number; probs: number[] }>;
}

export interface Btc170GridSearchCandidate {
  params: Btc170CalibrationParams;
  rootAccuracy: number;
  wcsr: number;
  slashFalsePositiveRate: number;
  score: number;
  segmentCount: number;
}

export const DEFAULT_CALIBRATION_PROFILE: AudioCalibrationProfile = {
  version: 1,
  btc170: {
    switchPenalty: 0.38,
    transitionWeight: 0.55,
    minChordProbability: 0.12,
    beamWidth: 8
  },
  basicPitch: {
    arpeggioOnsetThreshold: 0.42,
    arpeggioFrameThreshold: 0.25,
    soloOnsetThreshold: 0.48,
    soloFrameThreshold: 0.3,
    minNoteLengthSec: 0.08
  },
  swiftF0: {
    minConfidence: 0.68,
    minNoteDurationSec: 0.065
  }
};

function clampNumber(value: unknown, min: number, max: number, fallback: number, decimals = 3): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(min, Math.min(max, num));
  const factor = Math.pow(10, decimals);
  return Math.round(clamped * factor) / factor;
}

export function sanitizeCalibrationProfile(raw: unknown): AudioCalibrationProfile {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const btc = (input.btc170 && typeof input.btc170 === 'object' ? input.btc170 : {}) as Record<string, unknown>;
  const bp = (input.basicPitch && typeof input.basicPitch === 'object' ? input.basicPitch : {}) as Record<string, unknown>;
  const sf = (input.swiftF0 && typeof input.swiftF0 === 'object' ? input.swiftF0 : {}) as Record<string, unknown>;

  const def = DEFAULT_CALIBRATION_PROFILE;
  const note =
    typeof input.note === 'string'
      ? input.note.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 240)
      : undefined;
  const updatedAt = typeof input.updatedAt === 'string' ? input.updatedAt.slice(0, 40) : undefined;

  return {
    version: 1,
    btc170: {
      switchPenalty: clampNumber(btc.switchPenalty, 0.05, 2.0, def.btc170.switchPenalty, 2),
      transitionWeight: clampNumber(btc.transitionWeight, 0, 2.0, def.btc170.transitionWeight, 2),
      minChordProbability: clampNumber(btc.minChordProbability, 0.01, 0.6, def.btc170.minChordProbability, 2),
      beamWidth: Math.round(clampNumber(btc.beamWidth, 3, 16, def.btc170.beamWidth, 0))
    },
    basicPitch: {
      arpeggioOnsetThreshold: clampNumber(bp.arpeggioOnsetThreshold, 0.1, 0.9, def.basicPitch.arpeggioOnsetThreshold, 2),
      arpeggioFrameThreshold: clampNumber(bp.arpeggioFrameThreshold, 0.08, 0.85, def.basicPitch.arpeggioFrameThreshold, 2),
      soloOnsetThreshold: clampNumber(bp.soloOnsetThreshold, 0.1, 0.9, def.basicPitch.soloOnsetThreshold, 2),
      soloFrameThreshold: clampNumber(bp.soloFrameThreshold, 0.08, 0.85, def.basicPitch.soloFrameThreshold, 2),
      minNoteLengthSec: clampNumber(bp.minNoteLengthSec, 0.03, 0.3, def.basicPitch.minNoteLengthSec, 3)
    },
    swiftF0: {
      minConfidence: clampNumber(sf.minConfidence, 0.25, 0.95, def.swiftF0.minConfidence, 2),
      minNoteDurationSec: clampNumber(sf.minNoteDurationSec, 0.03, 0.25, def.swiftF0.minNoteDurationSec, 3)
    },
    ...(note ? { note } : {}),
    ...(updatedAt ? { updatedAt } : {})
  };
}

export function loadCalibrationProfile(): AudioCalibrationProfile {
  try {
    if (typeof localStorage === 'undefined') return sanitizeCalibrationProfile(DEFAULT_CALIBRATION_PROFILE);
    const raw = localStorage.getItem(CALIBRATION_STORAGE_KEY);
    if (!raw) return sanitizeCalibrationProfile(DEFAULT_CALIBRATION_PROFILE);
    return sanitizeCalibrationProfile(JSON.parse(raw));
  } catch {
    return sanitizeCalibrationProfile(DEFAULT_CALIBRATION_PROFILE);
  }
}

export function saveCalibrationProfile(profile: AudioCalibrationProfile): AudioCalibrationProfile {
  const clean = sanitizeCalibrationProfile({
    ...profile,
    updatedAt: new Date().toISOString()
  });
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // ignore storage quota errors
  }
  return clean;
}

export function resetCalibrationProfile(): AudioCalibrationProfile {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(CALIBRATION_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
  return sanitizeCalibrationProfile(DEFAULT_CALIBRATION_PROFILE);
}

export function loadCalibrationBaseline(): CalibrationBenchmarkSummary | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CALIBRATION_BASELINE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.songs)) return null;
    return parsed as CalibrationBenchmarkSummary;
  } catch {
    return null;
  }
}

export function saveCalibrationBaseline(summary: CalibrationBenchmarkSummary): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CALIBRATION_BASELINE_STORAGE_KEY, JSON.stringify(summary));
    }
  } catch {
    // ignore
  }
}

export function buildGoldenSetEntryFromAnalysis(params: {
  id: string;
  chords: ChordSegment[];
  beats?: number[];
  bpm?: number | null;
  lrcTimes?: number[];
  durationSeconds?: number;
  keyContext?: FunctionalKeyContext | null;
  neuralFrames?: {
    frames: NeuralChordFrameProb[];
    vocabulary: string[];
  } | null;
}): GoldenSetFilePayload {
  const cleanId = params.id
    .trim()
    .toLowerCase()
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'cancion-referencia';

  const normalizedChords = params.chords
    .filter((c) => Number.isFinite(c.startTime) && Number.isFinite(c.endTime) && c.endTime > c.startTime)
    .map((c) => ({
      startTime: Number(c.startTime.toFixed(3)),
      endTime: Number(c.endTime.toFixed(3)),
      chord: c.chord
    }));

  // If the user already corrected some chords with lock, use locked segments as reference
  // and keep the top candidate or current chord as baseline prediction.
  const locked = params.chords.filter((c) => c.locked === true && c.endTime > c.startTime);
  const referenceChords =
    locked.length > 0
      ? locked.map((c) => ({
          startTime: Number(c.startTime.toFixed(3)),
          endTime: Number(c.endTime.toFixed(3)),
          chord: c.chord
        }))
      : normalizedChords;

  const predictedChords =
    locked.length > 0
      ? locked.map((c) => ({
          startTime: Number(c.startTime.toFixed(3)),
          endTime: Number(c.endTime.toFixed(3)),
          chord: c.candidates?.[0]?.chord || c.chord
        }))
      : normalizedChords;

  const cleanBeats = (params.beats || [])
    .filter((b) => Number.isFinite(b) && b >= 0)
    .map((b) => Number(b.toFixed(3)));

  const compactNeural =
    params.neuralFrames &&
    params.neuralFrames.frames.length > 0 &&
    params.neuralFrames.vocabulary.length > 0
      ? {
          vocabulary: [...params.neuralFrames.vocabulary],
          frames: params.neuralFrames.frames.map((f) => ({
            time: Number(f.time.toFixed(3)),
            probs: Array.from(f.probs, (p) => Number(Number(p).toFixed(3)))
          }))
        }
      : null;

  return {
    id: cleanId,
    referenceChords,
    predictedChords,
    ...(cleanBeats.length > 0 ? { referenceBeats: cleanBeats, predictedBeats: cleanBeats } : {}),
    ...(typeof params.bpm === 'number' && Number.isFinite(params.bpm) && params.bpm > 0
      ? { referenceBpm: Number(params.bpm.toFixed(1)), predictedBpm: Number(params.bpm.toFixed(1)) }
      : {}),
    ...(params.lrcTimes && params.lrcTimes.length > 0
      ? { referenceLrcTimes: params.lrcTimes, predictedLrcTimes: params.lrcTimes }
      : {}),
    ...(typeof params.durationSeconds === 'number' && Number.isFinite(params.durationSeconds)
      ? { durationSeconds: Number(params.durationSeconds.toFixed(3)) }
      : {}),
    ...(params.keyContext ? { keyContext: params.keyContext } : {}),
    ...(compactNeural ? compactNeural : {})
  };
}

export function buildBlankGoldenSetTemplate(): GoldenSetFilePayload {
  return {
    id: 'ejemplo-balada-acustica',
    referenceChords: [
      { startTime: 0.0, endTime: 4.0, chord: 'Am' },
      { startTime: 4.0, endTime: 8.0, chord: 'Fmaj7' },
      { startTime: 8.0, endTime: 12.0, chord: 'C' },
      { startTime: 12.0, endTime: 16.0, chord: 'G7' }
    ],
    predictedChords: [
      { startTime: 0.0, endTime: 4.0, chord: 'Am' },
      { startTime: 4.0, endTime: 8.0, chord: 'F' },
      { startTime: 8.0, endTime: 12.0, chord: 'C' },
      { startTime: 12.0, endTime: 16.0, chord: 'G' }
    ],
    referenceBeats: [0.0, 0.75, 1.5, 2.25, 3.0],
    predictedBeats: [0.02, 0.74, 1.51, 2.24, 3.03],
    referenceBpm: 80,
    predictedBpm: 79.8
  };
}

export function normalizeUploadedBenchmarkEntry(
  raw: unknown,
  fallbackId: string
): GoldenSetFilePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 80) : fallbackId;

  const sanitizeChordList = (val: unknown) => {
    if (!Array.isArray(val)) return undefined;
    const out = val
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        startTime: Number(item.startTime),
        endTime: Number(item.endTime),
        chord: String(item.chord || '').trim()
      }))
      .filter(
        (item) =>
          Number.isFinite(item.startTime) &&
          Number.isFinite(item.endTime) &&
          item.endTime > item.startTime &&
          item.chord.length > 0
      );
    return out.length > 0 ? out : undefined;
  };

  const sanitizeTimeList = (val: unknown) => {
    if (!Array.isArray(val)) return undefined;
    const out = val.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 0);
    return out.length > 0 ? out : undefined;
  };

  const referenceChords = sanitizeChordList(obj.referenceChords ?? obj.chords);
  const predictedChords = sanitizeChordList(obj.predictedChords ?? obj.chords);
  const referenceBeats = sanitizeTimeList(obj.referenceBeats ?? obj.beats);
  const predictedBeats = sanitizeTimeList(obj.predictedBeats ?? obj.beats);
  const referenceLrcTimes = sanitizeTimeList(obj.referenceLrcTimes);
  const predictedLrcTimes = sanitizeTimeList(obj.predictedLrcTimes);
  const referenceBpm = Number.isFinite(Number(obj.referenceBpm ?? obj.tempo))
    ? Number(obj.referenceBpm ?? obj.tempo)
    : undefined;
  const predictedBpm = Number.isFinite(Number(obj.predictedBpm ?? obj.tempo))
    ? Number(obj.predictedBpm ?? obj.tempo)
    : undefined;

  if (!referenceChords && !predictedChords && !referenceBeats && !referenceLrcTimes) {
    return null;
  }

  return {
    id,
    ...(referenceChords ? { referenceChords } : {}),
    ...(predictedChords ? { predictedChords } : {}),
    ...(referenceBeats ? { referenceBeats } : {}),
    ...(predictedBeats ? { predictedBeats } : {}),
    ...(referenceBpm !== undefined ? { referenceBpm } : {}),
    ...(predictedBpm !== undefined ? { predictedBpm } : {}),
    ...(referenceLrcTimes ? { referenceLrcTimes } : {}),
    ...(predictedLrcTimes ? { predictedLrcTimes } : {})
  };
}

function avgOrNull(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  return Number((sum / values.length).toFixed(4));
}

export function evaluateGoldenSetEntries(entries: SongBenchmarkInput[]): CalibrationBenchmarkSummary {
  const songs = entries.map((entry) => evaluateSongBenchmark(entry));
  const chordRows = songs.map((s) => s.chords).filter((c): c is NonNullable<typeof c> => Boolean(c));
  const beatRows = songs.map((s) => s.beats).filter((b): b is NonNullable<typeof b> => Boolean(b));
  const lrcRows = songs.map((s) => s.lrc).filter((l): l is NonNullable<typeof l> => Boolean(l));

  return {
    songs,
    chordCount: chordRows.length,
    beatCount: beatRows.length,
    lrcCount: lrcRows.length,
    avgRootAccuracy: avgOrNull(chordRows.map((c) => c.rootAccuracy)),
    avgWcsr: avgOrNull(chordRows.map((c) => c.wcsr)),
    avgSlashFpRate: avgOrNull(chordRows.map((c) => c.slashFalsePositiveRate)),
    avgBeatF1: avgOrNull(beatRows.map((b) => b.fMeasure)),
    avgBpmMae: avgOrNull(beatRows.map((b) => b.bpmMae)),
    avgLrcMaeMs: avgOrNull(lrcRows.map((l) => l.maeMs)),
    capturedAt: new Date().toISOString()
  };
}

/**
 * Evaluates a focused grid of BTC-170 functional Viterbi hyperparameters
 * entirely in memory over already-cached neural frames.
 */
export function runBtc170GridSearch(params: {
  frames: NeuralChordFrameProb[];
  beats: number[];
  vocabulary: string[];
  referenceChords: Array<{ startTime: number; endTime: number; chord: string }>;
  durationSeconds?: number;
  keyContext?: FunctionalKeyContext | null;
  beamWidth?: number;
  switchPenalties?: number[];
  transitionWeights?: number[];
  minChordProbabilities?: number[];
}): Btc170GridSearchCandidate[] {
  if (params.frames.length === 0 || params.vocabulary.length === 0 || params.referenceChords.length === 0) {
    return [];
  }

  const switchPenalties = params.switchPenalties ?? [0.25, 0.38, 0.55, 0.7];
  const transitionWeights = params.transitionWeights ?? [0.35, 0.55, 0.75];
  const minProbs = params.minChordProbabilities ?? [0.08, 0.12, 0.18];
  const beamWidth = Math.max(3, Math.min(16, params.beamWidth ?? 8));

  const results: Btc170GridSearchCandidate[] = [];

  for (const switchPenalty of switchPenalties) {
    for (const transitionWeight of transitionWeights) {
      for (const minChordProbability of minProbs) {
        const predicted = decodeNeuralProbsWithFunctionalViterbi(
          params.frames,
          params.beats,
          params.vocabulary,
          {
            durationSeconds: params.durationSeconds,
            keyContext: params.keyContext ?? null,
            switchPenalty,
            transitionWeight,
            minChordProbability,
            beamWidth
          }
        );

        const metrics = evaluateChordAlignment(params.referenceChords, predicted);
        // Primary target: WCSR + modest tie-break bonus for Root Acc and low slash FP rate.
        const score = Number(
          (
            metrics.wcsr * 0.65 +
            metrics.rootAccuracy * 0.35 -
            metrics.slashFalsePositiveRate * 0.1
          ).toFixed(4)
        );

        results.push({
          params: {
            switchPenalty,
            transitionWeight,
            minChordProbability,
            beamWidth
          },
          rootAccuracy: metrics.rootAccuracy,
          wcsr: metrics.wcsr,
          slashFalsePositiveRate: metrics.slashFalsePositiveRate,
          score,
          segmentCount: predicted.length
        });
      }
    }
  }

  return results.sort((a, b) => b.score - a.score);
}

export function buildCalibrationCodeSnippet(profile: AudioCalibrationProfile): string {
  const { btc170, basicPitch, swiftF0 } = sanitizeCalibrationProfile(profile);
  return [
    '# Resumen de constantes calibradas',
    '',
    '## BTC-170 ONNX (src/lib/audio/neuralChordAdapter.ts)',
    `switchPenalty = ${btc170.switchPenalty}`,
    `transitionWeight = ${btc170.transitionWeight}`,
    `minChordProbability = ${btc170.minChordProbability}`,
    `beamWidth = ${btc170.beamWidth}`,
    '',
    '## Basic Pitch ONNX (src/lib/music/guitarTabTranscriber.ts / src/lib/audio/basicPitch.ts)',
    `arpeggio: onsetThreshold = ${basicPitch.arpeggioOnsetThreshold}, frameThreshold = ${basicPitch.arpeggioFrameThreshold}`,
    `solo:     onsetThreshold = ${basicPitch.soloOnsetThreshold}, frameThreshold = ${basicPitch.soloFrameThreshold}`,
    `minNoteLengthSec = ${basicPitch.minNoteLengthSec}`,
    '',
    '## SwiftF0 ONNX (src/lib/audio/swiftF0.ts)',
    `minConfidence = ${swiftF0.minConfidence}`,
    `minNoteDurationSec = ${swiftF0.minNoteDurationSec}`,
    '',
    '# Comandos para validar fuera de la app',
    'node scripts/benchmark-analysis.mjs --dir ./benchmark/golden',
    'npx tsx scripts/grid-search-btc170.ts --dir ./benchmark/golden --out ./benchmark/calibracion-audio.json',
    'npx tsx --test test/functionalViterbiAndRhythm.test.ts test/neuralChordEngine.test.ts test/chordCandidatesAndConfidence.test.ts test/basicPitchTranscription.test.ts test/swiftF0Transcription.test.ts test/guitarDspHints.test.ts test/externalGuitarTranscriber.test.ts test/calibrationConfig.test.ts'
  ].join('\n');
}
