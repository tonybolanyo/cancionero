import { extractMonoChannelData } from './bufferUtils';
import { computeWindowedChromagrams, WindowedChroma } from './chroma';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Krumhansl-Schmuckler Key Profiles for Major and Minor keys
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function normalize(v: number[]): number[] {
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const variance = v.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / v.length;
  const std = Math.sqrt(variance) || 1;
  return v.map(x => (x - mean) / std);
}

function correlation(a: number[], b: number[]): number {
  const normA = normalize(a);
  const normB = normalize(b);
  let sum = 0;
  for (let i = 0; i < normA.length; i++) {
    sum += normA[i] * normB[i];
  }
  return sum / normA.length;
}

/**
 * Returns typical songwriter chords for a given key
 */
export function getDiatonicChords(key: string, scale: string): string[] {
  const rootName = key.replace(/m$/, '');
  const rootIndex = NOTE_NAMES.indexOf(rootName);
  if (rootIndex === -1) return ['Am', 'C', 'G', 'F', 'Dm', 'Em'];

  if (scale === 'Menor') {
    // i, III, iv, v, VI, VII, V7
    return [
      `${NOTE_NAMES[rootIndex]}m`,
      `${NOTE_NAMES[(rootIndex + 3) % 12]}`,
      `${NOTE_NAMES[(rootIndex + 5) % 12]}m`,
      `${NOTE_NAMES[(rootIndex + 7) % 12]}m`,
      `${NOTE_NAMES[(rootIndex + 8) % 12]}`,
      `${NOTE_NAMES[(rootIndex + 10) % 12]}`,
      `${NOTE_NAMES[(rootIndex + 7) % 12]}7`
    ];
  }

  // I, IV, V, vi, ii, iii, V7
  return [
    `${NOTE_NAMES[rootIndex]}`,
    `${NOTE_NAMES[(rootIndex + 5) % 12]}`,
    `${NOTE_NAMES[(rootIndex + 7) % 12]}`,
    `${NOTE_NAMES[(rootIndex + 9) % 12]}m`,
    `${NOTE_NAMES[(rootIndex + 2) % 12]}m`,
    `${NOTE_NAMES[(rootIndex + 4) % 12]}m`,
    `${NOTE_NAMES[(rootIndex + 7) % 12]}7`
  ];
}

/**
 * Detects Musical Key & Scale from a 12-bin chromagram using Krumhansl-Schmuckler profiles
 */
export function detectKeyFromChroma(chromaArray: number[]): { key: string; scale: string; harmonicChords: string[] } {
  if (!Array.isArray(chromaArray) || chromaArray.length !== 12 || chromaArray.every(v => v === 0)) {
    return { key: 'Am', scale: 'Menor', harmonicChords: getDiatonicChords('Am', 'Menor') };
  }

  let bestScore = -Infinity;
  let bestKey = 'Am';
  let bestScale = 'Menor';

  // Test all 12 major and 12 minor keys
  for (let root = 0; root < 12; root++) {
    const rotated = [...chromaArray.slice(root), ...chromaArray.slice(0, root)];

    const majorScore = correlation(rotated, MAJOR_PROFILE);
    if (majorScore > bestScore) {
      bestScore = majorScore;
      bestKey = NOTE_NAMES[root];
      bestScale = 'Mayor';
    }

    const minorScore = correlation(rotated, MINOR_PROFILE);
    if (minorScore > bestScore) {
      bestScore = minorScore;
      bestKey = `${NOTE_NAMES[root]}m`;
      bestScale = 'Menor';
    }
  }

  const harmonicChords = getDiatonicChords(bestKey, bestScale);
  return { key: bestKey, scale: bestScale, harmonicChords };
}

/**
 * Averages a sequence of windowed chromagrams (weighted by RMS energy when available)
 * into a normalized 12-bin pitch class profile.
 */
export function averageWindowedChroma(
  windows: Pick<WindowedChroma, 'chroma' | 'rmsEnergy'>[]
): number[] {
  const avgChroma = new Array<number>(12).fill(0);
  if (!Array.isArray(windows) || windows.length === 0) {
    return avgChroma;
  }

  let totalWeight = 0;
  for (const w of windows) {
    if (!Array.isArray(w.chroma) || w.chroma.length !== 12) continue;
    const hasRms = typeof w.rmsEnergy === 'number' && Number.isFinite(w.rmsEnergy);
    const weight = hasRms ? Math.max(0, w.rmsEnergy!) : 1;
    if (hasRms && weight <= 0) continue;

    for (let i = 0; i < 12; i++) {
      avgChroma[i] += (w.chroma[i] || 0) * weight;
    }
    totalWeight += weight;
  }

  if (totalWeight <= 0) {
    return new Array<number>(12).fill(0);
  }

  let maxVal = 0;
  for (let i = 0; i < 12; i++) {
    avgChroma[i] /= totalWeight;
    if (avgChroma[i] > maxVal) maxVal = avgChroma[i];
  }

  if (maxVal > 0) {
    for (let i = 0; i < 12; i++) {
      avgChroma[i] = Number((avgChroma[i] / maxVal).toFixed(4));
    }
  }

  return avgChroma;
}

/**
 * Detects Musical Key & Scale directly from pre-computed windowed chromagrams.
 */
export function detectKeyFromWindowedChroma(
  windows: Pick<WindowedChroma, 'chroma' | 'rmsEnergy'>[]
): { key: string; scale: string; harmonicChords: string[] } {
  const avgChroma = averageWindowedChroma(windows);
  return detectKeyFromChroma(avgChroma);
}

/**
 * Detects Musical Key & Scale from an AudioBuffer using Goertzel windowed chromagrams
 * and Krumhansl-Schmuckler tonal profile correlation.
 */
export function detectKey(audioBuffer: AudioBuffer): { key: string; scale: string; harmonicChords: string[] } {
  const sampleRate = audioBuffer.sampleRate;
  const duration = audioBuffer.duration;

  if (!audioBuffer || audioBuffer.length === 0 || sampleRate <= 0 || duration <= 0) {
    return { key: 'Am', scale: 'Menor', harmonicChords: getDiatonicChords('Am', 'Menor') };
  }

  const mono = extractMonoChannelData(audioBuffer);

  // Analyze up to 45 seconds of audio around the body to capture harmonic center
  const startSec = duration > 40 ? Math.min(10, duration * 0.2) : 0;
  const endSec = Math.min(duration, startSec + 45);
  const startSample = Math.floor(startSec * sampleRate);
  const endSample = Math.floor(endSec * sampleRate);

  if (endSample - startSample <= 0) {
    return { key: 'Am', scale: 'Menor', harmonicChords: getDiatonicChords('Am', 'Menor') };
  }

  const slice = startSample === 0 && endSample === mono.length
    ? mono
    : mono.subarray(startSample, endSample);

  const windows = computeWindowedChromagrams(slice, sampleRate, {
    windowDurationSec: 1.0,
    hopDurationSec: 0.5,
    dualBand: false,
    tripleBand: false
  });

  return detectKeyFromWindowedChroma(windows);
}

/**
 * Musical modes supported by Paso 10 modal detection (aligned with MODE_SPECS in harmonyEngine.ts).
 */
export type DetectedMode =
  | 'major'
  | 'minor'
  | 'harmonic_minor'
  | 'dorian'
  | 'mixolydian'
  | 'phrygian';

export interface ModalKeyEstimate {
  /** Root pitch class name (e.g. 'A', 'D', 'E', 'C') */
  root: string;
  /** Display key name ('C', 'Am', 'Dm', etc.) */
  key: string;
  /** Binary scale family for legacy consumers */
  scale: 'major' | 'minor';
  /** Detected musical mode */
  mode: DetectedMode;
  /** Confidence score 0..1 */
  confidence: number;
  /** Raw Pearson correlation score (-1..1) */
  score: number;
  /** Suggested diatonic chords for this key/mode */
  harmonicChords: string[];
}

export interface LocalKeySegment {
  startTime: number;
  endTime: number;
  /** Root pitch class name (e.g. 'C', 'A', 'E') */
  key: string;
  /** Binary scale family */
  scale: 'major' | 'minor';
  /** Detected mode */
  mode: DetectedMode;
  /** Confidence score 0..1 */
  confidence: number;
}

export interface LocalKeysOptions {
  /** Sliding window length in seconds when no sections are provided (default: 20s). */
  windowDurationSec?: number;
  /** Hop step between sliding windows in seconds (default: 10s). */
  hopDurationSec?: number;
  /** Minimum segment duration before absorbing brief key fluctuations (default: 9s). */
  minSegmentDurationSec?: number;
  /** Optional structural sections to align key windows directly to song form. */
  sections?: Array<{ startTime: number; endTime: number }>;
}

// Modal tonal profiles aligned with Krumhansl-Schmuckler & MODE_SPECS in harmonyEngine.ts
const MODAL_PROFILES: Record<DetectedMode, number[]> = {
  major: MAJOR_PROFILE,
  minor: MINOR_PROFILE,
  // Raised leading tone (7) + strong V major dominant
  harmonic_minor: [6.35, 2.25, 3.45, 5.20, 2.25, 3.70, 2.25, 5.10, 4.05, 2.20, 2.15, 4.45],
  // Raised natural 6th (IV major color chord)
  dorian: [6.30, 2.20, 3.55, 5.15, 2.20, 4.20, 2.20, 4.95, 2.20, 4.55, 3.35, 2.20],
  // Flat 7th (bVII major cadence chord)
  mixolydian: [6.35, 2.20, 3.45, 2.20, 4.55, 4.05, 2.20, 5.15, 2.20, 3.55, 4.65, 2.20],
  // Flat 2nd (bII) + Spanish Phrygian / Andalusian cadence tolerance (major III / bII / iv)
  phrygian: [6.30, 4.55, 2.15, 4.70, 3.85, 3.85, 2.15, 4.80, 4.15, 2.15, 3.40, 2.15]
};

const MODE_SCALE_FAMILY: Record<DetectedMode, 'major' | 'minor'> = {
  major: 'major',
  mixolydian: 'major',
  minor: 'minor',
  harmonic_minor: 'minor',
  dorian: 'minor',
  phrygian: 'minor'
};

// Slight conservative parsimony bias so standard major/minor aren't overridden by noise
const MODE_PARSIMONY_BIAS: Record<DetectedMode, number> = {
  major: 0.035,
  minor: 0.035,
  harmonic_minor: 0.0,
  dorian: 0.0,
  mixolydian: 0.0,
  phrygian: 0.0
};

const ALL_DETECTED_MODES: DetectedMode[] = [
  'major',
  'minor',
  'harmonic_minor',
  'dorian',
  'mixolydian',
  'phrygian'
];

function getModalDiatonicChords(rootIndex: number, mode: DetectedMode): string[] {
  const n = (semi: number) => NOTE_NAMES[(rootIndex + semi) % 12];
  switch (mode) {
    case 'major':
      return getDiatonicChords(n(0), 'Mayor');
    case 'minor':
      return getDiatonicChords(`${n(0)}m`, 'Menor');
    case 'harmonic_minor':
      return [`${n(0)}m`, `${n(2)}dim`, n(3), `${n(5)}m`, n(7), n(8), `${n(11)}dim7`];
    case 'dorian':
      return [`${n(0)}m`, `${n(2)}m`, n(3), n(5), `${n(7)}m`, `${n(9)}dim`, n(10)];
    case 'mixolydian':
      return [n(0), `${n(2)}m`, `${n(4)}dim`, n(5), `${n(7)}m`, `${n(9)}m`, n(10)];
    case 'phrygian':
      return [`${n(0)}m`, n(1), n(3), `${n(5)}m`, `${n(7)}dim`, n(8), `${n(10)}m`];
  }
}

/**
 * Evaluates a 12-bin HPCP/chroma profile against all 12 roots x 6 modes
 * (major, minor, harmonic_minor, dorian, mixolydian, phrygian).
 */
export function detectModeAndKeyFromChroma(chromaArray: number[]): ModalKeyEstimate {
  if (!Array.isArray(chromaArray) || chromaArray.length !== 12 || chromaArray.every(v => v === 0)) {
    return {
      root: 'A',
      key: 'Am',
      scale: 'minor',
      mode: 'minor',
      confidence: 0,
      score: 0,
      harmonicChords: getDiatonicChords('Am', 'Menor')
    };
  }

  let bestAdjusted = -Infinity;
  let secondAdjusted = -Infinity;
  let bestScore = -1;
  let bestRoot = 9;
  let bestMode: DetectedMode = 'minor';

  for (let root = 0; root < 12; root++) {
    const rotated = [...chromaArray.slice(root), ...chromaArray.slice(0, root)];

    for (const mode of ALL_DETECTED_MODES) {
      const rawScore = correlation(rotated, MODAL_PROFILES[mode]);
      const adjusted = rawScore + MODE_PARSIMONY_BIAS[mode];

      if (adjusted > bestAdjusted) {
        secondAdjusted = bestAdjusted;
        bestAdjusted = adjusted;
        bestScore = rawScore;
        bestRoot = root;
        bestMode = mode;
      } else if (adjusted > secondAdjusted) {
        secondAdjusted = adjusted;
      }
    }
  }

  const margin = Math.max(0, bestAdjusted - (Number.isFinite(secondAdjusted) ? secondAdjusted : 0));
  const rawConf = Math.max(0, bestScore) * 0.72 + Math.min(1, margin * 3.5) * 0.28;
  const confidence = Number(Math.max(0.1, Math.min(1, rawConf)).toFixed(2));
  const scale = MODE_SCALE_FAMILY[bestMode];
  const root = NOTE_NAMES[bestRoot];
  const key = scale === 'minor' ? `${root}m` : root;

  return {
    root,
    key,
    scale,
    mode: bestMode,
    confidence,
    score: Number(bestScore.toFixed(4)),
    harmonicChords: getModalDiatonicChords(bestRoot, bestMode)
  };
}

function sameLocalKey(a: LocalKeySegment, b: LocalKeySegment): boolean {
  return a.key === b.key && a.mode === b.mode;
}

/**
 * Merges consecutive identical keys and absorbs short transient key deviations
 * below `minSegmentDurationSec` (hysteresis smoothing for modulations).
 */
function smoothLocalKeySegments(
  rawSegments: LocalKeySegment[],
  minSegmentDurationSec: number
): LocalKeySegment[] {
  if (rawSegments.length === 0) return [];

  const mergeAdjacent = (segs: LocalKeySegment[]): LocalKeySegment[] => {
    const merged: LocalKeySegment[] = [];
    for (const seg of segs) {
      if (seg.endTime <= seg.startTime) continue;
      const last = merged[merged.length - 1];
      if (last && sameLocalKey(last, seg)) {
        const durA = Math.max(0.01, last.endTime - last.startTime);
        const durB = Math.max(0.01, seg.endTime - seg.startTime);
        last.confidence = Number(
          ((last.confidence * durA + seg.confidence * durB) / (durA + durB)).toFixed(2)
        );
        last.endTime = seg.endTime;
      } else {
        merged.push({ ...seg });
      }
    }
    return merged;
  };

  let working = mergeAdjacent(rawSegments);
  if (working.length <= 1 || minSegmentDurationSec <= 0) {
    return working;
  }

  let changed = true;
  while (changed && working.length > 1) {
    changed = false;
    for (let i = 0; i < working.length; i++) {
      const seg = working[i];
      const dur = seg.endTime - seg.startTime;
      if (dur >= minSegmentDurationSec) continue;

      const prev = i > 0 ? working[i - 1] : null;
      const next = i < working.length - 1 ? working[i + 1] : null;
      if (!prev && !next) break;

      // Pick the stronger / longer neighboring key segment
      let target: LocalKeySegment;
      if (prev && next) {
        if (sameLocalKey(prev, next)) {
          target = prev;
        } else {
          const prevScore = (prev.endTime - prev.startTime) * prev.confidence;
          const nextScore = (next.endTime - next.startTime) * next.confidence;
          target = prevScore >= nextScore ? prev : next;
        }
      } else {
        target = prev ?? next!;
      }

      seg.key = target.key;
      seg.scale = target.scale;
      seg.mode = target.mode;
      seg.confidence = target.confidence;
      changed = true;
      working = mergeAdjacent(working);
      break;
    }
  }

  return working;
}

/**
 * Estimates a local key/mode timeline across the entire audio track using either
 * structural sections (when provided) or overlapping 16–24s windows (default 20s / 10s hop),
 * smoothed with hysteresis so key changes shorter than 8–12s are ignored.
 */
export function detectLocalKeysTimeline(
  windows: Pick<WindowedChroma, 'startTime' | 'endTime' | 'chroma' | 'rmsEnergy'>[],
  options: LocalKeysOptions = {}
): LocalKeySegment[] {
  if (!Array.isArray(windows) || windows.length === 0) {
    return [];
  }

  const {
    windowDurationSec = 20,
    hopDurationSec = 10,
    minSegmentDurationSec = 9,
    sections
  } = options;

  const trackStart = windows[0].startTime;
  const trackEnd = windows[windows.length - 1].endTime;
  const totalDur = trackEnd - trackStart;

  if (totalDur <= 0) {
    return [];
  }

  const evalSpan = (startTime: number, endTime: number): LocalKeySegment | null => {
    const slice = windows.filter(w => {
      const mid = (w.startTime + w.endTime) * 0.5;
      return mid >= startTime && mid <= endTime;
    });
    if (slice.length === 0) return null;
    const avg = averageWindowedChroma(slice);
    if (avg.every(v => v === 0)) return null;
    const est = detectModeAndKeyFromChroma(avg);
    return {
      startTime: Number(startTime.toFixed(3)),
      endTime: Number(endTime.toFixed(3)),
      key: est.root,
      scale: est.scale,
      mode: est.mode,
      confidence: est.confidence
    };
  };

  const rawSegments: LocalKeySegment[] = [];

  if (sections && sections.length >= 2) {
    for (const sec of sections) {
      if (sec.endTime <= sec.startTime) continue;
      const seg = evalSpan(sec.startTime, sec.endTime);
      if (seg) rawSegments.push(seg);
    }
  } else if (totalDur <= windowDurationSec * 1.15) {
    const single = evalSpan(trackStart, trackEnd);
    if (single) return [single];
  } else {
    // Non-overlapping step spans centered on overlapping analysis windows give clean contiguous segments
    for (let cursor = trackStart; cursor < trackEnd; cursor += hopDurationSec) {
      const segStart = cursor;
      const segEnd = Math.min(trackEnd, cursor + hopDurationSec);
      if (segEnd - segStart < 1.0 && rawSegments.length > 0) {
        rawSegments[rawSegments.length - 1].endTime = Number(trackEnd.toFixed(3));
        break;
      }
      const center = (segStart + segEnd) * 0.5;
      const analysisStart = Math.max(trackStart, center - windowDurationSec * 0.5);
      const analysisEnd = Math.min(trackEnd, center + windowDurationSec * 0.5);
      const seg = evalSpan(analysisStart, analysisEnd);
      if (seg) {
        rawSegments.push({
          ...seg,
          startTime: Number(segStart.toFixed(3)),
          endTime: Number(segEnd.toFixed(3))
        });
      }
    }
  }

  return smoothLocalKeySegments(rawSegments, minSegmentDurationSec);
}

/**
 * Looks up the active local key/mode at a given timestamp, falling back cleanly
 * to the global KeyContext when localKeys is empty or out of range.
 */
export function resolveLocalKeyAtTime<
  T extends { key: string; scale: 'major' | 'minor'; mode?: DetectedMode; confidence?: number }
>(
  localKeys:
    | Array<{
        startTime: number;
        endTime: number;
        key: string;
        scale: 'major' | 'minor';
        mode?: DetectedMode;
        confidence?: number;
      }>
    | undefined,
  timeSec: number,
  fallback?: T
): T | { key: string; scale: 'major' | 'minor'; mode?: DetectedMode; confidence?: number } | undefined {
  if (!localKeys || localKeys.length === 0) return fallback;
  for (let i = 0; i < localKeys.length; i++) {
    const seg = localKeys[i];
    if (timeSec >= seg.startTime && timeSec < seg.endTime) {
      return seg;
    }
  }
  if (timeSec < localKeys[0].startTime) return localKeys[0];
  return localKeys[localKeys.length - 1];
}

