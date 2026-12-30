import type { SavedChordSegment } from '../../types/song';

export interface ParsedChordLabel {
  raw: string;
  rootPc: number; // 0..11, -1 for N/unknown
  quality: 'maj' | 'min' | 'dim' | 'aug' | 'sus' | 'dom7' | 'maj7' | 'min7' | 'none' | 'other';
  bassPc: number | null; // 0..11 if slash chord
  isSlash: boolean;
}

export interface ChordBenchmarkMetrics {
  /** Fraction [0..1] of annotated duration where predicted root matches reference root. */
  rootAccuracy: number;
  /** Weighted Chord Symbol Recall (duration-weighted root + normalized quality match) [0..1]. */
  wcsr: number;
  /** Fraction [0..1] of predicted slash chords that are NOT slash chords (or wrong bass) in reference. */
  slashFalsePositiveRate: number;
  evaluatedDurationSec: number;
  predictedSlashCount: number;
  falsePositiveSlashCount: number;
}

export interface BeatBenchmarkMetrics {
  /** Beat tracking F-measure at +/- toleranceSec (default 0.070 s = 70 ms). */
  fMeasure: number;
  precision: number;
  recall: number;
  matchedBeats: number;
  predictedBeats: number;
  referenceBeats: number;
  /** BPM Mean Absolute Error (0 if either BPM is missing). */
  bpmMae: number;
}

export interface LrcAlignmentMetrics {
  /** Mean Absolute Error in milliseconds across paired line timestamps. */
  maeMs: number;
  /** Median Absolute Error in milliseconds. */
  medianAeMs: number;
  pairedLines: number;
}

export interface SongBenchmarkInput {
  id: string;
  referenceChords?: Array<{ startTime: number; endTime: number; chord: string }>;
  predictedChords?: Array<{ startTime: number; endTime: number; chord: string }>;
  referenceBeats?: number[];
  predictedBeats?: number[];
  referenceBpm?: number;
  predictedBpm?: number;
  referenceLrcTimes?: number[];
  predictedLrcTimes?: number[];
}

export interface SongBenchmarkResult {
  id: string;
  chords?: ChordBenchmarkMetrics;
  beats?: BeatBenchmarkMetrics;
  lrc?: LrcAlignmentMetrics;
}

export interface CalibrationSample {
  startTime: number;
  endTime: number;
  chord: string;
  durationSec: number;
  chromaMean?: number[];
  originalTopCandidate?: string;
  wasCorrected: boolean;
}

const NOTE_PC: Record<string, number> = {
  C: 0, 'B#': 0,
  'C#': 1, Db: 1,
  D: 2,
  'D#': 3, Eb: 3,
  E: 4, Fb: 4,
  F: 5, 'E#': 5,
  'F#': 6, Gb: 6,
  G: 7,
  'G#': 8, Ab: 8,
  A: 9,
  'A#': 10, Bb: 10,
  B: 11, Cb: 11
};

/**
 * Normalizes a chord symbol into enharmonic pitch-class root, coarse quality family,
 * and optional slash bass pitch class for MIR evaluation.
 */
export function normalizeChordSymbol(raw: string): ParsedChordLabel {
  const clean = String(raw || '').trim();
  if (!clean || clean === 'N' || clean === 'X' || clean === 'NC' || clean === 'N.C.') {
    return { raw: clean, rootPc: -1, quality: 'none', bassPc: null, isSlash: false };
  }

  const [mainPart, bassPart] = clean.split('/');
  const mainMatch = mainPart.match(/^([A-G][#b]?)(.*)$/);
  if (!mainMatch) {
    return { raw: clean, rootPc: -1, quality: 'other', bassPc: null, isSlash: false };
  }

  const rootPc = NOTE_PC[mainMatch[1]];
  if (rootPc === undefined) {
    return { raw: clean, rootPc: -1, quality: 'other', bassPc: null, isSlash: false };
  }

  const suffix = mainMatch[2].replace(/[:()]/g, '').toLowerCase();
  let quality: ParsedChordLabel['quality'] = 'maj';
  if (!suffix || suffix === 'maj' || suffix === 'm' === false && suffix === '5') {
    quality = 'maj';
  } else if (suffix.startsWith('maj7') || suffix.startsWith('Δ7') || suffix.startsWith('ma7')) {
    quality = 'maj7';
  } else if (suffix.startsWith('min7') || suffix.startsWith('m7') || suffix.startsWith('-7')) {
    quality = 'min7';
  } else if (suffix.startsWith('min') || suffix.startsWith('m') || suffix.startsWith('-')) {
    quality = 'min';
  } else if (suffix.startsWith('dim') || suffix.includes('°')) {
    quality = 'dim';
  } else if (suffix.startsWith('aug') || suffix.includes('+')) {
    quality = 'aug';
  } else if (suffix.startsWith('sus')) {
    quality = 'sus';
  } else if (suffix.includes('7')) {
    quality = 'dom7';
  }

  let bassPc: number | null = null;
  if (bassPart) {
    const bassMatch = bassPart.trim().match(/^([A-G][#b]?)/);
    if (bassMatch && NOTE_PC[bassMatch[1]] !== undefined) {
      bassPc = NOTE_PC[bassMatch[1]];
    }
  }
  const isSlash = bassPc !== null && bassPc !== rootPc;

  return {
    raw: clean,
    rootPc,
    quality,
    bassPc,
    isSlash
  };
}

function qualityMatches(ref: ParsedChordLabel['quality'], pred: ParsedChordLabel['quality']): boolean {
  if (ref === pred) return true;
  // MIREX standard major/minor equivalence for 7th extensions
  if ((ref === 'maj' || ref === 'maj7' || ref === 'dom7') && (pred === 'maj' || pred === 'maj7' || pred === 'dom7')) {
    return ref === pred || ref === 'maj';
  }
  if ((ref === 'min' || ref === 'min7') && (pred === 'min' || pred === 'min7')) {
    return ref === pred || ref === 'min';
  }
  return false;
}

/**
 * Evaluates Root Accuracy, duration-weighted WCSR, and Slash/Bass False Positive Rate.
 */
export function evaluateChordAlignment(
  reference: Array<{ startTime: number; endTime: number; chord: string }>,
  predicted: Array<{ startTime: number; endTime: number; chord: string }>
): ChordBenchmarkMetrics {
  const cleanRef = reference.filter((s) => s.endTime > s.startTime);
  const cleanPred = predicted.filter((s) => s.endTime > s.startTime);
  if (cleanRef.length === 0) {
    return {
      rootAccuracy: 0,
      wcsr: 0,
      slashFalsePositiveRate: 0,
      evaluatedDurationSec: 0,
      predictedSlashCount: 0,
      falsePositiveSlashCount: 0
    };
  }

  const parsedRef = cleanRef.map((s) => ({ ...s, label: normalizeChordSymbol(s.chord) }));
  const parsedPred = cleanPred.map((s) => ({ ...s, label: normalizeChordSymbol(s.chord) }));

  // Build sorted event boundaries for exact analytical overlap integration
  const boundsSet = new Set<number>();
  for (const s of parsedRef) {
    boundsSet.add(s.startTime);
    boundsSet.add(s.endTime);
  }
  for (const s of parsedPred) {
    boundsSet.add(s.startTime);
    boundsSet.add(s.endTime);
  }
  const bounds = Array.from(boundsSet).sort((a, b) => a - b);

  let totalDur = 0;
  let rootMatchDur = 0;
  let wcsrMatchDur = 0;
  let predictedSlashDur = 0;
  let fpSlashDur = 0;

  let ri = 0;
  let pi = 0;
  for (let b = 0; b < bounds.length - 1; b++) {
    const t0 = bounds[b];
    const t1 = bounds[b + 1];
    const dt = t1 - t0;
    if (dt <= 1e-6) continue;
    const mid = 0.5 * (t0 + t1);

    while (ri < parsedRef.length && parsedRef[ri].endTime <= mid) ri++;
    while (pi < parsedPred.length && parsedPred[pi].endTime <= mid) pi++;

    const rSeg = ri < parsedRef.length && parsedRef[ri].startTime <= mid && parsedRef[ri].endTime > mid
      ? parsedRef[ri]
      : null;
    if (!rSeg || rSeg.label.rootPc < 0) continue;

    const pSeg = pi < parsedPred.length && parsedPred[pi].startTime <= mid && parsedPred[pi].endTime > mid
      ? parsedPred[pi]
      : null;

    totalDur += dt;
    if (!pSeg) continue;

    if (pSeg.label.rootPc === rSeg.label.rootPc) {
      rootMatchDur += dt;
      if (qualityMatches(rSeg.label.quality, pSeg.label.quality)) {
        wcsrMatchDur += dt;
      }
    }

    if (pSeg.label.isSlash) {
      predictedSlashDur += dt;
      if (!rSeg.label.isSlash || rSeg.label.bassPc !== pSeg.label.bassPc) {
        fpSlashDur += dt;
      }
    }
  }

  // Segment-level counts reported alongside duration-weighted FP rate
  let predictedSlashCount = 0;
  let falsePositiveSlashCount = 0;
  for (const pSeg of parsedPred) {
    if (!pSeg.label.isSlash) continue;
    predictedSlashCount++;
    const mid = 0.5 * (pSeg.startTime + pSeg.endTime);
    const refAtMid = parsedRef.find((r) => r.startTime <= mid && r.endTime > mid);
    if (!refAtMid || !refAtMid.label.isSlash || refAtMid.label.bassPc !== pSeg.label.bassPc) {
      falsePositiveSlashCount++;
    }
  }

  return {
    rootAccuracy: totalDur > 0 ? Number((rootMatchDur / totalDur).toFixed(4)) : 0,
    wcsr: totalDur > 0 ? Number((wcsrMatchDur / totalDur).toFixed(4)) : 0,
    slashFalsePositiveRate:
      predictedSlashDur > 0 ? Number((fpSlashDur / predictedSlashDur).toFixed(4)) : 0,
    evaluatedDurationSec: Number(totalDur.toFixed(3)),
    predictedSlashCount,
    falsePositiveSlashCount
  };
}

/**
 * Evaluates beat tracking F-measure using a greedy one-to-one matching window
 * (default +/- 70 ms, MIREX standard) plus BPM MAE.
 */
export function evaluateBeatTracking(
  referenceBeats: number[],
  predictedBeats: number[],
  options?: { toleranceSec?: number; referenceBpm?: number; predictedBpm?: number }
): BeatBenchmarkMetrics {
  const tol = options?.toleranceSec ?? 0.07;
  const ref = [...referenceBeats].filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  const pred = [...predictedBeats].filter((t) => Number.isFinite(t)).sort((a, b) => a - b);

  const usedPred = new Set<number>();
  let matched = 0;

  let jStart = 0;
  for (let i = 0; i < ref.length; i++) {
    const r = ref[i];
    while (jStart < pred.length && pred[jStart] < r - tol) jStart++;
    let bestJ = -1;
    let bestDist = tol + 1e-9;
    for (let j = jStart; j < pred.length && pred[j] <= r + tol; j++) {
      if (usedPred.has(j)) continue;
      const dist = Math.abs(pred[j] - r);
      if (dist < bestDist) {
        bestDist = dist;
        bestJ = j;
      }
    }
    if (bestJ >= 0) {
      usedPred.add(bestJ);
      matched++;
    }
  }

  const precision = pred.length > 0 ? matched / pred.length : 0;
  const recall = ref.length > 0 ? matched / ref.length : 0;
  const fMeasure = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  const bpmMae =
    typeof options?.referenceBpm === 'number' &&
    typeof options?.predictedBpm === 'number' &&
    Number.isFinite(options.referenceBpm) &&
    Number.isFinite(options.predictedBpm)
      ? Math.abs(options.predictedBpm - options.referenceBpm)
      : 0;

  return {
    fMeasure: Number(fMeasure.toFixed(4)),
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    matchedBeats: matched,
    predictedBeats: pred.length,
    referenceBeats: ref.length,
    bpmMae: Number(bpmMae.toFixed(2))
  };
}

/**
 * Evaluates LRC timestamp alignment MAE and median AE in milliseconds across paired lines.
 */
export function evaluateLrcAlignment(
  referenceTimesSec: number[],
  predictedTimesSec: number[]
): LrcAlignmentMetrics {
  const n = Math.min(referenceTimesSec.length, predictedTimesSec.length);
  if (n === 0) {
    return { maeMs: 0, medianAeMs: 0, pairedLines: 0 };
  }
  const errorsMs: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = referenceTimesSec[i];
    const p = predictedTimesSec[i];
    if (!Number.isFinite(r) || !Number.isFinite(p)) continue;
    errorsMs.push(Math.abs(p - r) * 1000);
  }
  if (errorsMs.length === 0) {
    return { maeMs: 0, medianAeMs: 0, pairedLines: 0 };
  }
  const sum = errorsMs.reduce((a, b) => a + b, 0);
  const sorted = [...errorsMs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
  return {
    maeMs: Number((sum / errorsMs.length).toFixed(1)),
    medianAeMs: Number(median.toFixed(1)),
    pairedLines: errorsMs.length
  };
}

/**
 * Runs all applicable MIR benchmark metrics on a single song golden/prediction pair.
 */
export function evaluateSongBenchmark(input: SongBenchmarkInput): SongBenchmarkResult {
  const result: SongBenchmarkResult = { id: input.id };
  if (input.referenceChords && input.predictedChords) {
    result.chords = evaluateChordAlignment(input.referenceChords, input.predictedChords);
  }
  if (
    (input.referenceBeats && input.predictedBeats) ||
    (typeof input.referenceBpm === 'number' && typeof input.predictedBpm === 'number')
  ) {
    result.beats = evaluateBeatTracking(
      input.referenceBeats ?? [],
      input.predictedBeats ?? [],
      {
        referenceBpm: input.referenceBpm,
        predictedBpm: input.predictedBpm
      }
    );
  }
  if (input.referenceLrcTimes && input.predictedLrcTimes) {
    result.lrc = evaluateLrcAlignment(input.referenceLrcTimes, input.predictedLrcTimes);
  }
  return result;
}

/**
 * Extracts self-calibration training pairs from user-locked (`locked: true`) chord edits,
 * optionally summarizing the mean 12-bin chroma vector across each verified interval.
 */
export function extractCalibrationSamples(
  chords: SavedChordSegment[] | undefined,
  frameChroma?: Array<{ time: number; chroma: number[] }>
): CalibrationSample[] {
  if (!Array.isArray(chords) || chords.length === 0) return [];
  const samples: CalibrationSample[] = [];

  for (const seg of chords) {
    if (!seg.locked && !seg.editedByUser) continue;
    if (!Number.isFinite(seg.startTime) || !Number.isFinite(seg.endTime) || seg.endTime <= seg.startTime) {
      continue;
    }

    let chromaMean: number[] | undefined;
    if (Array.isArray(frameChroma) && frameChroma.length > 0) {
      const bins = new Float64Array(12);
      let count = 0;
      for (const f of frameChroma) {
        if (f.time >= seg.startTime && f.time < seg.endTime && f.chroma.length >= 12) {
          for (let b = 0; b < 12; b++) bins[b] += f.chroma[b];
          count++;
        }
      }
      if (count > 0) {
        chromaMean = Array.from(bins, (v) => Number((v / count).toFixed(4)));
      }
    }

    const originalTopCandidate = seg.candidates?.[0]?.chord;
    samples.push({
      startTime: seg.startTime,
      endTime: seg.endTime,
      chord: seg.chord,
      durationSec: Number((seg.endTime - seg.startTime).toFixed(3)),
      ...(chromaMean ? { chromaMean } : {}),
      ...(originalTopCandidate ? { originalTopCandidate } : {}),
      wasCorrected: Boolean(originalTopCandidate && originalTopCandidate !== seg.chord)
    });
  }

  return samples;
}
