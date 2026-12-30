import {
  PITCH_CLASSES,
  BassPitchEstimate,
  WindowedChroma,
  computeWindowedChromagrams,
  computeBeatSynchronousChromagrams
} from './chroma';
import { extractMonoChannelData } from './bufferUtils';
import { insertChordsIntoSyllables, InsertChordsOptions } from '../lyrics/lyricsChordIntegration';
import {
  DetectedMode,
  LocalKeySegment,
  resolveLocalKeyAtTime
} from './keyDetection';
import { scoreFunctionalChordTransition } from '../music/functionalTransitions';

export type ChordInversion = 'root' | '1st' | '2nd' | '3rd' | 'slash';

export interface ChordCandidate {
  chord: string;
  score: number;
}

export interface ChordSegment {
  startTime: number;
  endTime: number;
  chord: string;
  confidence?: number;
  strength?: number;
  section?: string;
  lowestMidi?: number;
  centroidMidi?: number;
  suggestedBaseFret?: number;
  inversion?: ChordInversion;
  locked?: boolean;
  editedByUser?: boolean;
  candidates?: ChordCandidate[];
}

export type ChordConfidenceTier = 'high' | 'medium' | 'low' | 'unknown';

export function getChordConfidenceTier(confidence?: number): ChordConfidenceTier {
  if (typeof confidence !== 'number' || !Number.isFinite(confidence)) return 'unknown';
  if (confidence < 0.55) return 'low';
  if (confidence < 0.75) return 'medium';
  return 'high';
}

interface FrameCandidates {
  startTime: number;
  endTime: number;
  candidates: ChordCandidate[];
}

function topCandidatesFromScores(
  labels: string[],
  scores: Float64Array | number[],
  topK = 3
): ChordCandidate[] {
  const N = Math.min(labels.length, scores.length);
  if (N === 0) return [];

  let maxScore = -Infinity;
  for (let i = 0; i < N; i++) {
    if (scores[i] > maxScore) maxScore = scores[i];
  }

  let sumExp = 0;
  for (let i = 0; i < N; i++) {
    sumExp += Math.exp(scores[i] - maxScore);
  }
  const invSum = sumExp > 0 ? 1 / sumExp : 1;

  const ranked: Array<{ chord: string; prob: number }> = [];
  for (let i = 0; i < N; i++) {
    const prob = Math.exp(scores[i] - maxScore) * invSum;
    ranked.push({ chord: labels[i], prob });
  }
  ranked.sort((a, b) => b.prob - a.prob);

  const out: ChordCandidate[] = [];
  const seen = new Set<string>();
  for (const item of ranked) {
    if (seen.has(item.chord)) continue;
    seen.add(item.chord);
    out.push({ chord: item.chord, score: Number(Math.max(0.01, Math.min(1, item.prob)).toFixed(2)) });
    if (out.length >= topK) break;
  }
  return out;
}

function attachCandidatesToSegments(
  segments: ChordSegment[],
  frameCandidates: FrameCandidates[],
  topK = 3
): ChordSegment[] {
  if (segments.length === 0 || frameCandidates.length === 0) return segments;
  return segments.map(seg => {
    const accum = new Map<string, { sum: number; count: number }>();
    let overlapping = 0;

    for (const fc of frameCandidates) {
      if (fc.endTime <= seg.startTime || fc.startTime >= seg.endTime) continue;
      overlapping++;
      for (const cand of fc.candidates) {
        const entry = accum.get(cand.chord) || { sum: 0, count: 0 };
        entry.sum += cand.score;
        entry.count += 1;
        accum.set(cand.chord, entry);
      }
    }

    if (overlapping === 0 || accum.size === 0) return seg;

    // Include winner with average probability so UI always shows it alongside close runner-ups
    const averaged: ChordCandidate[] = Array.from(accum.entries())
      .map(([chord, { sum }]) => ({
        chord,
        score: Number(Math.max(0.01, Math.min(1, sum / overlapping)).toFixed(2))
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    // Ensure the segment's decoded chord is present in the top-K list when relevant
    if (!averaged.some(c => c.chord === seg.chord)) {
      const winnerEntry = accum.get(seg.chord);
      const winnerScore = winnerEntry
        ? Number(Math.max(0.01, Math.min(1, winnerEntry.sum / overlapping)).toFixed(2))
        : Number(Math.max(0.01, Math.min(1, seg.confidence ?? 0.5)).toFixed(2));
      averaged.unshift({ chord: seg.chord, score: winnerScore });
    }

    return {
      ...seg,
      candidates: averaged.slice(0, topK)
    };
  });
}

export type ChordType =
  | 'major'
  | 'minor'
  | 'power'
  | 'dom7'
  | 'maj7'
  | 'min7'
  | 'sus2'
  | 'sus4'
  | '7sus4'
  | 'add9'
  | 'madd9'
  | '6'
  | 'm6'
  | 'm9'
  | 'dim'
  | 'dim7'
  | 'm7b5'
  | 'aug';

export interface ChordTemplate {
  chord: string;
  rootIndex: number;
  type: ChordType;
  /** L2-normalized 12-bin overtone-modeled spectral template */
  vector: Float32Array;
  /** Fundamental chord-tone bitmask (excluding synthetic overtones) for out-of-chord penalty */
  pitchMask?: number;
}

export interface KeyContext {
  /** Key root name, e.g. 'C', 'Am', 'F#', 'Bb' */
  key: string;
  /** Scale mode */
  scale: 'major' | 'minor';
  /** Specific musical mode (Paso 10: major, minor, harmonic_minor, dorian, mixolydian, phrygian) */
  mode?: DetectedMode;
  /** Key detection confidence 0..1 */
  confidence?: number;
}

export interface ViterbiOptions {
  keyContext?: KeyContext;
  /** Time-varying local keys/modes for tracks with modulations (Paso 10) */
  localKeys?: LocalKeySegment[];
  /** Transition penalty when switching between different chords */
  switchPenalty?: number;
  /** Temperature scaling for cosine similarity softmax emissions (default: 10.0) */
  emissionTemperature?: number;
  /** Weight of the detected key prior in log-probability space (default: 1.0) */
  keyWeight?: number;
  /** Minimum segment duration in seconds after decoding */
  minDurationSec?: number;
  /** Hop duration in seconds between consecutive frames (auto-detected if omitted) */
  hopDurationSec?: number;
  /** Whether to resolve 40–180 Hz bass inversions into slash chords (default: true) */
  enableSlashChords?: boolean;
  /** Detected BPM for tempo-adaptive templating */
  detectedTempo?: number;
  /** Detected beat timestamps for metric-aware Viterbi & alignment */
  beats?: number[];
  /** Detected downbeat timestamps (beat 1 of each measure) */
  downbeats?: number[];
  /** Musical meter / time signature (e.g. '4/4', '3/4', '6/8') */
  meter?: string;
  /** Minimum duration (s) for a distinct slash-chord inversion before collapsing into parent chord */
  minSlashDurationSec?: number;
  /** Weight of directed functional harmony transitions (V→I, ii→V, secondary dominants). Default: 1.0 */
  functionalTransitionWeight?: number;
  /** Weight of adaptive harmonic-rhythm transition penalty scaling. Default: 1.0 */
  harmonicRhythmWeight?: number;
  /** Optional structural sections to relax chord-change penalty at section boundaries */
  sections?: Array<{ startTime: number; endTime: number; label?: string }>;
}

export interface RawChordFrame {
  startTime: number;
  endTime: number;
  chord: string;
  confidence: number;
  bassEstimate?: BassPitchEstimate;
  midChroma?: number[];
  highChroma?: number[]; // NEW: Triple-band high-frequency (600–2000 Hz) for guitar harmonics
  lowestMidi?: number;
  centroidMidi?: number;
}

/**
 * Decoupled interface for chord classification from a 12-bin chromagram vector.
 * Allows replacing this initial template heuristic with a machine learning model in the future.
 */
export interface ChordRecognizer {
  recognize(chroma: number[] | Float32Array): { chord: string; confidence: number };
}

const NOTE_TO_INDEX: Record<string, number> = {
  C: 0,
  'B#': 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  Fb: 4,
  F: 5,
  'E#': 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
  Cb: 11
};

/**
 * Normalizes any note spelling (sharps or flats) to pitch class index 0..11, or -1 if invalid.
 */
export function normalizePitchClassIndex(note: string): number {
  if (!note) return -1;
  const cleaned = note.trim();
  if (NOTE_TO_INDEX[cleaned] !== undefined) {
    return NOTE_TO_INDEX[cleaned];
  }
  const match = cleaned.match(/^([A-Ga-g][#b]?)/);
  if (!match) return -1;
  const normalized = match[1].charAt(0).toUpperCase() + match[1].slice(1);
  return NOTE_TO_INDEX[normalized] ?? -1;
}

/**
 * Parses a KeyContext into canonical tonic index (0..11), scale, and confidence.
 */
export function parseKeyContext(keyContext?: KeyContext): {
  tonicIndex: number;
  scale: 'major' | 'minor';
  mode?: DetectedMode;
  confidence: number;
} | null {
  if (!keyContext || !keyContext.key) return null;
  const raw = keyContext.key.trim();
  const isMinorSuffix = raw.endsWith('m') && !raw.endsWith('dim');
  const rootPart = isMinorSuffix ? raw.slice(0, -1) : raw;
  const tonicIndex = normalizePitchClassIndex(rootPart);
  if (tonicIndex < 0) return null;

  const scale: 'major' | 'minor' =
    keyContext.scale === 'minor' || isMinorSuffix ? 'minor' : 'major';
  const confidence = Math.max(0, Math.min(1, keyContext.confidence ?? 0.75));
  return {
    tonicIndex,
    scale,
    ...(keyContext.mode ? { mode: keyContext.mode } : {}),
    confidence
  };
}

/**
 * Parses a chord symbol (including slash chords like "D/F#", "Am/G", "C#m7")
 * into its structural components and pitch-class bitmask.
 */
export function parseChordSymbol(chord: string): {
  baseChord: string;
  rootIndex: number;
  type: ChordType;
  bassIndex: number;
  pitchMask: number;
  isNoChord: boolean;
} {
  const trimmed = (chord || '').trim();
  if (!trimmed || trimmed === 'N.C.' || trimmed === 'N' || trimmed === 'NC') {
    return {
      baseChord: 'N.C.',
      rootIndex: -1,
      type: 'major',
      bassIndex: -1,
      pitchMask: 0,
      isNoChord: true
    };
  }

  const [mainPart, bassPart] = trimmed.split('/');
  const bassIndex = bassPart ? normalizePitchClassIndex(bassPart) : -1;

  const match = mainPart.match(/^([A-Ga-g][#b]?)(.*)$/);
  if (!match) {
    return {
      baseChord: trimmed,
      rootIndex: -1,
      type: 'major',
      bassIndex,
      pitchMask: 0,
      isNoChord: true
    };
  }

  const rootIndex = normalizePitchClassIndex(match[1]);
  const suffix = match[2].trim();

  let type: ChordType = 'major';
  let intervals: number[] = [0, 4, 7];

  if (suffix === '' || suffix === 'maj') {
    type = 'major';
    intervals = [0, 4, 7];
  } else if (suffix === 'm' || suffix === 'min') {
    type = 'minor';
    intervals = [0, 3, 7];
  } else if (suffix === '5') {
    type = 'power';
    intervals = [0, 7];
  } else if (suffix === '7') {
    type = 'dom7';
    intervals = [0, 4, 7, 10];
  } else if (suffix === 'maj7' || suffix === 'M7') {
    type = 'maj7';
    intervals = [0, 4, 7, 11];
  } else if (suffix === 'm7' || suffix === 'min7') {
    type = 'min7';
    intervals = [0, 3, 7, 10];
  } else if (suffix === '7sus4') {
    type = '7sus4';
    intervals = [0, 5, 7, 10];
  } else if (suffix === 'add9' || suffix === 'add2') {
    type = 'add9';
    intervals = [0, 4, 7, 2];
  } else if (suffix === 'madd9' || suffix === 'madd2') {
    type = 'madd9';
    intervals = [0, 3, 7, 2];
  } else if (suffix === '6') {
    type = '6';
    intervals = [0, 4, 7, 9];
  } else if (suffix === 'm6') {
    type = 'm6';
    intervals = [0, 3, 7, 9];
  } else if (suffix === 'm9' || suffix === 'min9') {
    type = 'm9';
    intervals = [0, 3, 7, 10, 2];
  } else if (suffix === 'dim7' || suffix === '°7') {
    type = 'dim7';
    intervals = [0, 3, 6, 9];
  } else if (suffix === 'sus2') {
    type = 'sus2';
    intervals = [0, 2, 7];
  } else if (suffix === 'sus4' || suffix === 'sus') {
    type = 'sus4';
    intervals = [0, 5, 7];
  } else if (suffix === 'dim' || suffix === '°') {
    type = 'dim';
    intervals = [0, 3, 6];
  } else if (suffix === 'm7b5' || suffix === 'ø' || suffix === 'ø7') {
    type = 'm7b5';
    intervals = [0, 3, 6, 10];
  } else if (suffix === 'aug' || suffix === '+') {
    type = 'aug';
    intervals = [0, 4, 8];
  } else if (suffix.startsWith('m')) {
    type = 'minor';
    intervals = [0, 3, 7];
  }

  let pitchMask = 0;
  if (rootIndex >= 0) {
    for (const iv of intervals) {
      pitchMask |= 1 << ((rootIndex + iv) % 12);
    }
  }

  return {
    baseChord: mainPart,
    rootIndex,
    type,
    bassIndex,
    pitchMask,
    isNoChord: rootIndex < 0
  };
}

/**
 * Classifies the harmonic inversion of a chord symbol relative to its root.
 */
export function classifyChordInversion(chord: string): ChordInversion {
  const parsed = parseChordSymbol(chord);
  if (parsed.isNoChord || parsed.rootIndex < 0 || parsed.bassIndex < 0 || parsed.bassIndex === parsed.rootIndex) {
    return 'root';
  }
  const interval = (parsed.bassIndex - parsed.rootIndex + 12) % 12;
  if (interval === 3 || interval === 4) return '1st';
  if (interval === 6 || interval === 7 || interval === 8) return '2nd';
  if (interval === 10 || interval === 11) return '3rd';
  return 'slash';
}

/**
 * Estimates a rough guitar base fret (1..12) from detected lowest MIDI pitch and spectral centroid.
 */
export function estimateSuggestedBaseFretFromRegister(
  lowestMidi?: number,
  centroidMidi?: number
): number | undefined {
  if (lowestMidi === undefined && centroidMidi === undefined) return undefined;

  const low = lowestMidi ?? (centroidMidi! - 10);
  const cent = centroidMidi ?? (lowestMidi! + 10);

  // Open chords / low root chords stay in 1st position
  if (low <= 50 && cent <= 58.5) {
    return 1;
  }

  // Approximate fretboard offset above open standard tuning (~E2=40..D3=50 low, E3=52..G3=55 avg)
  const lowShift = low > 50 ? Math.max(0, Math.round((low - 48) * 0.72)) : 0;
  const centShift = cent > 58.5 ? Math.max(0, Math.round((cent - 56) * 0.82)) : 0;
  const combinedShift = low > 51 && cent > 59
    ? Math.round(0.45 * lowShift + 0.55 * centShift)
    : Math.max(lowShift, centShift);

  if (combinedShift <= 1) return 1;
  return Math.max(2, Math.min(12, combinedShift));
}

function enrichSegmentsWithVoicingContext(
  segments: ChordSegment[],
  frames: Array<{
    startTime: number;
    endTime: number;
    lowestMidi?: number;
    centroidMidi?: number;
    bassEstimate?: BassPitchEstimate;
  }>
): ChordSegment[] {
  return segments.map(seg => {
    const scoredFrames = frames
      .map(f => {
        const frameDur = Math.max(1e-4, f.endTime - f.startTime);
        const overlap = Math.max(0, Math.min(f.endTime, seg.endTime) - Math.max(f.startTime, seg.startTime));
        const overlapRatio = overlap / frameDur;
        const mid = (f.startTime + f.endTime) * 0.5;
        const midInside = mid > seg.startTime + 1e-4 && mid < seg.endTime - 1e-4;
        return { frame: f, overlapRatio, midInside, overlap };
      })
      .filter(item => item.overlap > 1e-4);

    // Prefer frames mostly inside this chord segment so sliding-window overlap from neighboring chords does not bleed in
    const highOverlap = scoredFrames.filter(item => item.overlapRatio >= 0.65 || (item.midInside && item.overlapRatio >= 0.45));
    const selected = highOverlap.length > 0 ? highOverlap : scoredFrames;

    const lowValues: number[] = [];
    const centValues: number[] = [];

    for (const { frame: f } of selected) {
      const low = f.lowestMidi ?? f.bassEstimate?.estimatedMidiNote;
      if (typeof low === 'number' && Number.isFinite(low)) {
        lowValues.push(low);
      }
      if (typeof f.centroidMidi === 'number' && Number.isFinite(f.centroidMidi)) {
        centValues.push(f.centroidMidi);
      }
    }

    let lowestMidi = seg.lowestMidi;
    if (lowestMidi === undefined && lowValues.length > 0) {
      const sorted = lowValues.slice().sort((a, b) => a - b);
      // Use median/lower-middle so isolated boundary/attack transients do not skew the lowest pitch
      lowestMidi = sorted[Math.floor(sorted.length * 0.45)];
    }

    let centroidMidi = seg.centroidMidi;
    if (centroidMidi === undefined && centValues.length > 0) {
      const sortedCent = centValues.slice().sort((a, b) => a - b);
      centroidMidi = Number(sortedCent[Math.floor(sortedCent.length * 0.5)].toFixed(2));
    }

    const suggestedBaseFret =
      seg.suggestedBaseFret ?? estimateSuggestedBaseFretFromRegister(lowestMidi, centroidMidi);
    const inversion = seg.inversion ?? classifyChordInversion(seg.chord);

    return {
      ...seg,
      ...(lowestMidi !== undefined ? { lowestMidi } : {}),
      ...(centroidMidi !== undefined ? { centroidMidi } : {}),
      ...(suggestedBaseFret !== undefined ? { suggestedBaseFret } : {}),
      inversion
    };
  });
}

/**
 * Semitone offsets (mod 12) for the first 6 natural harmonics of a pitched string/pipe:
 *   h=1: 0 (fundamental), h=2: 0 (octave), h=3: 7 (P5),
 *   h=4: 0 (2 octaves), h=5: 4 (M3), h=6: 7 (P5 + oct)
 */
const HARMONIC_SEMITONE_OFFSETS = [0, 0, 7, 0, 4, 7] as const;

export const DEFAULT_OVERTONE_DECAY = 0.6;
export const DEFAULT_OUT_OF_CHORD_PENALTY = 0.22;

/**
 * Generates an L2-normalized 12-bin chord template summing natural harmonics h=1..6
 * with geometric decay s^(h-1) (default s = 0.6, calibrated for acoustic guitar/piano).
 * Modeling overtones prevents natural 3rd/5th harmonics from mimicking maj7, add9, or
 * relative minor chords.
 */
export function buildOvertoneTemplateVector(
  rootIndex: number,
  intervals: ReadonlyArray<number>,
  noteWeights?: ReadonlyArray<number>,
  overtoneDecay: number = DEFAULT_OVERTONE_DECAY
): { vector: Float32Array; pitchMask: number } {
  const vec = new Float32Array(12);
  let pitchMask = 0;

  for (let i = 0; i < intervals.length; i++) {
    const pc = (rootIndex + ((intervals[i] % 12) + 12)) % 12;
    const baseWeight = noteWeights?.[i] ?? (i === 0 ? 1.0 : 0.85);
    pitchMask |= 1 << pc;

    // Accumulate harmonics h=1..6 with decay s^(h-1)
    // Scale upper harmonics down slightly (0.42 on h>=2) so fundamental pitch classes stay clearly
    // dominant in L2 cosine matching against both synthetic HPCP and real acoustic spectra.
    for (let h = 0; h < HARMONIC_SEMITONE_OFFSETS.length; h++) {
      const targetPc = (pc + HARMONIC_SEMITONE_OFFSETS[h]) % 12;
      const harmonicWeight = h === 0 ? 1.0 : 0.42 * Math.pow(overtoneDecay, h);
      vec[targetPc] += baseWeight * harmonicWeight;
    }
  }

  let normSq = 0;
  for (let i = 0; i < 12; i++) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-8) {
    for (let i = 0; i < 12; i++) {
      vec[i] /= norm;
    }
  }

  return { vector: vec, pitchMask };
}

/**
 * Builds L2-normalized overtone-modeled 12-semitone chord templates unified with
 * `src/lib/music/chordDiagrams.ts`:
 * major, minor, 5, 7, maj7, m7, sus2, sus4, 7sus4, add9, madd9, 6, m6, m9, dim, dim7, m7b5, aug.
 */
export function buildAllChordTemplates(overtoneDecay: number = DEFAULT_OVERTONE_DECAY): ChordTemplate[] {
  const templates: ChordTemplate[] = [];

  const specs: Array<{
    suffix: string;
    type: ChordType;
    intervals: number[];
    weights: number[];
  }> = [
    { suffix: '', type: 'major', intervals: [0, 4, 7], weights: [1.0, 0.88, 0.78] },
    { suffix: 'm', type: 'minor', intervals: [0, 3, 7], weights: [1.0, 0.88, 0.78] },
    { suffix: '5', type: 'power', intervals: [0, 7], weights: [1.0, 0.86] },
    { suffix: '7', type: 'dom7', intervals: [0, 4, 7, 10], weights: [1.0, 0.86, 0.72, 0.82] },
    { suffix: 'maj7', type: 'maj7', intervals: [0, 4, 7, 11], weights: [1.0, 0.86, 0.72, 0.84] },
    { suffix: 'm7', type: 'min7', intervals: [0, 3, 7, 10], weights: [1.0, 0.86, 0.72, 0.82] },
    { suffix: 'sus2', type: 'sus2', intervals: [0, 2, 7], weights: [1.0, 0.88, 0.76] },
    { suffix: 'sus4', type: 'sus4', intervals: [0, 5, 7], weights: [1.0, 0.88, 0.76] },
    { suffix: '7sus4', type: '7sus4', intervals: [0, 5, 7, 10], weights: [1.0, 0.86, 0.72, 0.82] },
    { suffix: 'add9', type: 'add9', intervals: [0, 4, 7, 2], weights: [1.0, 0.86, 0.74, 0.84] },
    { suffix: 'madd9', type: 'madd9', intervals: [0, 3, 7, 2], weights: [1.0, 0.86, 0.74, 0.84] },
    { suffix: '6', type: '6', intervals: [0, 4, 7, 9], weights: [1.0, 0.85, 0.72, 0.82] },
    { suffix: 'm6', type: 'm6', intervals: [0, 3, 7, 9], weights: [1.0, 0.85, 0.72, 0.82] },
    { suffix: 'm9', type: 'm9', intervals: [0, 3, 7, 10, 2], weights: [1.0, 0.84, 0.70, 0.80, 0.80] },
    { suffix: 'dim', type: 'dim', intervals: [0, 3, 6], weights: [1.0, 0.88, 0.84] },
    { suffix: 'dim7', type: 'dim7', intervals: [0, 3, 6, 9], weights: [1.0, 0.86, 0.82, 0.80] },
    { suffix: 'm7b5', type: 'm7b5', intervals: [0, 3, 6, 10], weights: [1.0, 0.86, 0.80, 0.82] },
    { suffix: 'aug', type: 'aug', intervals: [0, 4, 8], weights: [1.0, 0.88, 0.84] }
  ];

  for (let r = 0; r < 12; r++) {
    const rootName = PITCH_CLASSES[r];
    for (const spec of specs) {
      const { vector, pitchMask } = buildOvertoneTemplateVector(
        r,
        spec.intervals,
        spec.weights,
        overtoneDecay
      );
      templates.push({
        chord: `${rootName}${spec.suffix}`,
        rootIndex: r,
        type: spec.type,
        vector,
        pitchMask
      });
    }
  }

  return templates;
}

/**
 * Backward compatibility alias for template generation.
 */
export function buildTriadAndPowerTemplates(): ChordTemplate[] {
  return buildAllChordTemplates();
}

function cosineSimilarity(a: number[] | Float32Array, b: Float32Array): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < 12; i++) {
    const valA = a[i] || 0;
    const valB = b[i];
    dot += valA * valB;
    normA += valA * valA;
    normB += valB * valB;
  }

  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Scores a 12-bin chroma vector against an overtone-modeled chord template using
 * cosine similarity minus a calibrated out-of-chord penalty for strong pitch peaks
 * outside the chord's true tones (beyond what natural overtones explain).
 */
export function scoreChordTemplateWithPenalty(
  chroma: number[] | Float32Array,
  template: ChordTemplate,
  penaltyWeight: number = DEFAULT_OUT_OF_CHORD_PENALTY
): number {
  const sim = cosineSimilarity(chroma, template.vector);
  if (penaltyWeight <= 0 || sim <= 0) return sim;

  const pitchMask = template.pitchMask ?? parseChordSymbol(template.chord).pitchMask;
  if (!pitchMask) return sim;

  let maxA = 0;
  for (let i = 0; i < 12; i++) {
    const v = chroma[i] || 0;
    if (v > maxA) maxA = v;
  }
  if (maxA <= 1e-6) return 0;

  let maxT = 0;
  for (let i = 0; i < 12; i++) {
    if (template.vector[i] > maxT) maxT = template.vector[i];
  }

  const noiseFloor = 0.18;
  let outExcessSq = 0;
  let totalSq = 0;

  for (let i = 0; i < 12; i++) {
    const val = chroma[i] || 0;
    if (val <= 0) continue;
    const normVal = val / maxA;
    totalSq += normVal * normVal;

    if ((pitchMask & (1 << i)) === 0) {
      const expectedOvertone = maxT > 1e-6 ? (template.vector[i] / maxT) * 0.9 : 0;
      const excess = normVal - Math.max(noiseFloor, expectedOvertone);
      if (excess > 0) {
        outExcessSq += excess * excess;
      }
    }
  }

  if (totalSq <= 1e-6 || outExcessSq <= 1e-6) return sim;
  const penalty = penaltyWeight * Math.sqrt(outExcessSq / totalSq);
  return Math.max(0, sim - penalty);
}

/**
 * Initial template-based heuristic chord recognizer
 */
export class TemplateChordRecognizer implements ChordRecognizer {
  private templates: ChordTemplate[];
  private penaltyWeight: number;

  constructor(customTemplates?: ChordTemplate[], penaltyWeight: number = DEFAULT_OUT_OF_CHORD_PENALTY) {
    this.templates = customTemplates || buildTriadAndPowerTemplates();
    this.penaltyWeight = penaltyWeight;
  }

  recognize(chroma: number[] | Float32Array): { chord: string; confidence: number } {
    let bestChord = 'C';
    let bestScore = -1;

    for (const t of this.templates) {
      const score = scoreChordTemplateWithPenalty(chroma, t, this.penaltyWeight);
      if (score > bestScore) {
        bestScore = score;
        bestChord = t.chord;
      }
    }

    return {
      chord: bestChord,
      confidence: Number(Math.max(0, Math.min(1, bestScore)).toFixed(2))
    };
  }
}

// Global default recognizer instance
export const defaultChordRecognizer = new TemplateChordRecognizer();

/**
 * Computes log-prior harmonic weights for a candidate chord given a detected musical key.
 * Favors diatonic degrees (I, IV, V, vi, ii, iii in major; i, III, iv, v/V, VI, VII in minor),
 * gently accommodates common borrowed/secondary dominants, and penalizes chromatic outliers
 * caused by passing vocal notes or percussive transients.
 */
export function getKeyPriorLogProb(
  chord: string,
  keyContext?: KeyContext,
  keyWeight: number = 1.0
): number {
  const parsedKey = parseKeyContext(keyContext);
  if (!parsedKey || keyWeight <= 0) return 0;

  const parsedChord = parseChordSymbol(chord);
  if (parsedChord.isNoChord || parsedChord.rootIndex < 0) return -0.8 * keyWeight;

  const degree = (parsedChord.rootIndex - parsedKey.tonicIndex + 12) % 12;
  const type = parsedChord.type;
  const strength = keyWeight * (0.45 + 0.75 * parsedKey.confidence);

  const isMajorFamily =
    type === 'major' ||
    type === 'maj7' ||
    type === 'dom7' ||
    type === 'add9' ||
    type === '6' ||
    type === 'sus2' ||
    type === 'sus4' ||
    type === '7sus4' ||
    type === 'power';
  const isMinorFamily =
    type === 'minor' ||
    type === 'min7' ||
    type === 'madd9' ||
    type === 'm6' ||
    type === 'm9' ||
    type === 'sus2' ||
    type === 'sus4' ||
    type === '7sus4' ||
    type === 'power';

  const mode = parsedKey.mode ?? parsedKey.scale;

  if (mode === 'mixolydian') {
    // I, IV, bVII (primary major), ii, v, vi (minor), iii° (dim)
    if (degree === 0 && isMajorFamily) return 0.85 * strength;
    if ((degree === 5 || degree === 10) && isMajorFamily) return 0.65 * strength;
    if ((degree === 7 || degree === 2 || degree === 9) && isMinorFamily) return 0.55 * strength;
    if (degree === 4 && (type === 'dim' || type === 'm7b5')) return 0.15 * strength;
    if (degree === 7 && isMajorFamily) return -0.10 * strength; // borrowed V major
    return -1.25 * strength;
  }

  if (mode === 'dorian') {
    // i, ii, v (minor), bIII, IV (signature Dorian major), bVII (major), vi° (dim)
    if (degree === 0 && isMinorFamily) return 0.85 * strength;
    if ((degree === 5 || degree === 3 || degree === 10) && isMajorFamily) return 0.65 * strength;
    if ((degree === 2 || degree === 7) && isMinorFamily) return 0.50 * strength;
    if (degree === 9 && (type === 'dim' || type === 'm7b5')) return 0.15 * strength;
    if (degree === 7 && isMajorFamily) return -0.15 * strength; // V7 turnaround
    return -1.25 * strength;
  }

  if (mode === 'phrygian') {
    // i / I (Spanish Phrygian dominant major allowed!), bII, bIII, iv, bVI, bvii
    if (degree === 0 && (isMinorFamily || isMajorFamily)) return 0.85 * strength;
    if ((degree === 1 || degree === 3 || degree === 8) && isMajorFamily) return 0.65 * strength;
    if ((degree === 5 || degree === 10) && isMinorFamily) return 0.60 * strength;
    if (degree === 7 && (type === 'dim' || type === 'm7b5')) return 0.15 * strength;
    if (degree === 7 && isMajorFamily) return 0.15 * strength;
    return -1.25 * strength;
  }

  if (mode === 'harmonic_minor') {
    // i, iv (minor), V / V7 (strong harmonic dominant major), bVI, bIII (major), ii°, vii°7
    if (degree === 0 && isMinorFamily) return 0.85 * strength;
    if (degree === 7 && isMajorFamily) return 0.72 * strength; // Harmonic V / V7
    if ((degree === 5) && isMinorFamily) return 0.60 * strength;
    if ((degree === 8 || degree === 10 || degree === 3) && isMajorFamily) return 0.60 * strength;
    if (degree === 11 && (type === 'dim' || type === 'dim7' || type === 'm7b5')) return 0.25 * strength;
    if (degree === 2 && (type === 'dim' || type === 'm7b5' || isMinorFamily)) return 0.25 * strength;
    if (degree === 7 && isMinorFamily) return 0.20 * strength;
    return -1.25 * strength;
  }

  if (parsedKey.scale === 'major') {
    // I (Tonic)
    if (
      degree === 0 &&
      (type === 'major' ||
        type === 'maj7' ||
        type === 'add9' ||
        type === '6' ||
        type === 'sus2' ||
        type === 'sus4' ||
        type === 'power')
    ) {
      return 0.85 * strength;
    }
    // IV, V (Primary subdominant/dominant)
    if ((degree === 5 || degree === 7) && isMajorFamily) {
      return 0.65 * strength;
    }
    // vi (Relative minor)
    if (degree === 9 && isMinorFamily) {
      return 0.60 * strength;
    }
    // ii, iii (Secondary diatonic)
    if ((degree === 2 || degree === 4) && isMinorFamily) {
      return 0.35 * strength;
    }
    // vii° (Leading tone)
    if (degree === 11 && (type === 'dim' || type === 'm7b5' || type === 'dim7')) {
      return 0.15 * strength;
    }
    // Common songwriter borrowed / secondary dominants in Major:
    // bVII (10), iv (5 minor), II7 (2 dom7), III7 (4 dom7), VI7 (9 dom7), bVI (8 major), bIII (3 major)
    if (
      (degree === 10 && isMajorFamily) ||
      (degree === 5 && isMinorFamily) ||
      ((degree === 2 || degree === 4 || degree === 9) && type === 'dom7') ||
      ((degree === 8 || degree === 3) && isMajorFamily)
    ) {
      return -0.25 * strength;
    }
    return -1.25 * strength;
  } else {
    // Minor key (Natural + Harmonic V/V7)
    // i (Tonic)
    if (degree === 0 && isMinorFamily) {
      return 0.85 * strength;
    }
    // VI, VII, III (Primary major chords in minor)
    if ((degree === 8 || degree === 10 || degree === 3) && isMajorFamily) {
      return 0.60 * strength;
    }
    // iv (Subdominant)
    if (degree === 5 && isMinorFamily) {
      return 0.60 * strength;
    }
    // v / V / V7 (Dominant minor or harmonic major/dom7)
    if (degree === 7 && (isMinorFamily || isMajorFamily)) {
      return 0.60 * strength;
    }
    // ii° (Supertonic diminished / minor)
    if (degree === 2 && (type === 'dim' || type === 'm7b5' || type === 'dim7' || isMinorFamily)) {
      return 0.25 * strength;
    }
    // vii°7 (Harmonic minor leading tone diminished)
    if (degree === 11 && (type === 'dim' || type === 'dim7')) {
      return 0.15 * strength;
    }
    // Common borrowed chords in Minor: IV (5 major - Dorian), I (0 major - Picardy/secondary), bII (1 major - Neapolitan)
    if (
      (degree === 5 && isMajorFamily) ||
      (degree === 0 && (type === 'major' || type === 'add9')) ||
      (degree === 1 && isMajorFamily)
    ) {
      return -0.25 * strength;
    }
    return -1.25 * strength;
  }
}

function countBits(n: number): number {
  let count = 0;
  let x = n;
  while (x > 0) {
    count += x & 1;
    x >>= 1;
  }
  return count;
}

/**
 * Computes harmonic transition affinity bonus between two distinct chords
 * based on circle-of-fifths proximity, shared pitch classes, and relative major/minor closeness.
 */
function computeHarmonicAffinity(
  rootA: number,
  maskA: number,
  rootB: number,
  maskB: number
): number {
  if (rootA < 0 || rootB < 0) return 0;

  let bonus = 0;
  const interval = (rootB - rootA + 12) % 12;

  // Circle of fifths neighbors (P5 / P4, e.g. G -> C, C -> F, Am -> Dm)
  if (interval === 5 || interval === 7) {
    bonus += 0.35;
  } else if (interval === 3 || interval === 9) {
    // Relative major/minor root movement (e.g. C <-> Am)
    bonus += 0.25;
  } else if (interval === 0) {
    // Gentle same-root refinement without incentivizing sus/add9 chatter
    bonus += 0.08;
  }

  // Shared pitch classes bonus
  const sharedNotes = countBits(maskA & maskB);
  bonus += Math.min(0.25, sharedNotes * 0.08);

  return bonus;
}

export interface HarmonicRhythmProfile {
  /** Estimated average duration (seconds) between real harmonic changes */
  avgChangeIntervalSec: number;
  /** Estimated chord changes per beat */
  changesPerBeat: number;
  /** Estimated chord changes per bar */
  changesPerBar: number;
  /** Global transition-penalty multiplier (>1 slower ballad, <1 faster pop) */
  penaltyScale: number;
  /** Per-frame normalized harmonic novelty (0..1) */
  frameNovelty: Float64Array;
  /** Per-frame transition penalty multiplier combining global regime & local novelty */
  framePenaltyMultipliers: Float64Array;
  /** Qualitative harmonic-rhythm regime */
  regime: 'slow' | 'moderate' | 'fast';
}

function parseMeterBeats(meter?: string): number {
  const parsed = parseInt((meter || '4/4').split('/')[0], 10);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 16 ? parsed : 4;
}

function computeCosineDistance(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < 12; i++) {
    const va = a[i] || 0;
    const vb = b[i] || 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA <= 1e-8 || normB <= 1e-8) return 0;
  const sim = Math.max(0, Math.min(1, dot / (Math.sqrt(normA) * Math.sqrt(normB))));
  return 1 - sim;
}

function buildHarmonicRhythmProfileFromNovelty(
  frameStartTimes: number[],
  frameEndTimes: number[],
  rawNovelty: Float64Array,
  options: {
    detectedTempo?: number;
    meter?: string;
    sections?: Array<{ startTime: number; endTime: number; label?: string }>;
    hopDurationSec?: number;
  } = {}
): HarmonicRhythmProfile {
  const T = frameStartTimes.length;
  const frameNovelty = new Float64Array(T);
  const framePenaltyMultipliers = new Float64Array(T);
  framePenaltyMultipliers.fill(1.0);

  if (T === 0) {
    return {
      avgChangeIntervalSec: 2.0,
      changesPerBeat: 0.25,
      changesPerBar: 1.0,
      penaltyScale: 1.0,
      frameNovelty,
      framePenaltyMultipliers,
      regime: 'moderate'
    };
  }

  // Normalize novelty gently into [0, 1] using robust 90th-percentile scale
  const sortedPos: number[] = [];
  for (let t = 1; t < T; t++) {
    if (rawNovelty[t] > 1e-4) sortedPos.push(rawNovelty[t]);
  }
  sortedPos.sort((a, b) => a - b);
  const refHigh = sortedPos.length > 0 ? Math.max(0.22, sortedPos[Math.floor(sortedPos.length * 0.9)]) : 0.4;

  for (let t = 0; t < T; t++) {
    frameNovelty[t] = Math.max(0, Math.min(1, rawNovelty[t] / refHigh));
  }

  const totalDurationSec = Math.max(0.5, frameEndTimes[T - 1] - frameStartTimes[0]);
  const beatSec = options.detectedTempo && options.detectedTempo > 0 ? 60 / options.detectedTempo : 0.55;
  const meterBeats = parseMeterBeats(options.meter);
  const barSec = beatSec * meterBeats;

  // Keep short synthetic sequences neutral so small unit tests are not distorted
  if (T < 6 || totalDurationSec < 3.0) {
    return {
      avgChangeIntervalSec: barSec,
      changesPerBeat: 1 / meterBeats,
      changesPerBar: 1.0,
      penaltyScale: 1.0,
      frameNovelty,
      framePenaltyMultipliers,
      regime: 'moderate'
    };
  }

  // Peak-pick genuine harmonic transitions separated by at least 0.75 beat (min 0.35s)
  const minPeakGapSec = Math.max(0.35, beatSec * 0.75);
  const medianNov = sortedPos.length > 0 ? sortedPos[Math.floor(sortedPos.length * 0.5)] : 0;
  const changeThreshold = Math.max(0.14, Math.min(0.32, medianNov * 1.45 + 0.06));
  const changeTimes: number[] = [];
  let lastPeakTime = -Infinity;

  for (let t = 1; t < T; t++) {
    const val = rawNovelty[t];
    if (val < changeThreshold) continue;
    const prev = rawNovelty[t - 1] ?? 0;
    const next = t + 1 < T ? rawNovelty[t + 1] : 0;
    const isLocalPeak = val >= prev && val >= next;
    const time = frameStartTimes[t];
    if (isLocalPeak && time - lastPeakTime >= minPeakGapSec) {
      changeTimes.push(time);
      lastPeakTime = time;
    }
  }

  const estimatedChanges = Math.max(1, changeTimes.length);
  const avgChangeIntervalSec = Math.max(0.35, totalDurationSec / estimatedChanges);
  const changesPerBeat = Number((beatSec / avgChangeIntervalSec).toFixed(4));
  const changesPerBar = Number((barSec / avgChangeIntervalSec).toFixed(3));

  let regime: HarmonicRhythmProfile['regime'] = 'moderate';
  let penaltyScale = 1.0;

  if (changesPerBar <= 0.65) {
    regime = 'slow';
    // Slow ballads (<= ~1 chord every 1.5–2+ bars): strengthen switchPenalty to avoid over-segmenting
    penaltyScale = Math.min(1.42, 1.0 + (0.65 - changesPerBar) * 0.85);
  } else if (changesPerBar > 1.45) {
    regime = 'fast';
    // Fast harmonic rhythm (~1.5–2+ chords/bar): relax switchPenalty so rapid progressions breathe
    penaltyScale = Math.max(0.72, 1.0 - (changesPerBar - 1.45) * 0.28);
  }

  // Per-frame modulation using local harmonic novelty & section boundaries
  const hopSec =
    options.hopDurationSec && options.hopDurationSec > 0
      ? options.hopDurationSec
      : T > 1
        ? Math.max(0.05, frameStartTimes[1] - frameStartTimes[0])
        : 0.5;
  const boundaryTol = Math.max(0.35, hopSec * 0.9);
  const sectionStarts = (options.sections || [])
    .map(s => s.startTime)
    .filter(t => Number.isFinite(t));

  for (let t = 0; t < T; t++) {
    const nov = frameNovelty[t];
    // High novelty relaxes penalty (~0.68x); sustained steady chord tightens penalty (~1.24x)
    const noveltyMod = nov >= 0.5 ? 1.0 - (nov - 0.5) * 0.64 : 1.0 + (0.5 - nov) * 0.44;
    let mult = penaltyScale * noveltyMod;

    // Relax penalty right on structural section boundaries (verse/chorus/bridge)
    if (sectionStarts.length > 0) {
      const time = frameStartTimes[t];
      for (let s = 0; s < sectionStarts.length; s++) {
        if (Math.abs(time - sectionStarts[s]) <= boundaryTol) {
          mult *= 0.78;
          break;
        }
      }
    }

    framePenaltyMultipliers[t] = Math.max(0.55, Math.min(1.55, mult));
  }

  return {
    avgChangeIntervalSec: Number(avgChangeIntervalSec.toFixed(3)),
    changesPerBeat,
    changesPerBar,
    penaltyScale: Number(penaltyScale.toFixed(3)),
    frameNovelty,
    framePenaltyMultipliers,
    regime
  };
}

/**
 * Estimates adaptive harmonic rhythm directly from beat-synchronous or windowed chromagrams.
 */
export function estimateHarmonicRhythmFromChroma(
  windows: WindowedChroma[],
  options: {
    detectedTempo?: number;
    meter?: string;
    sections?: Array<{ startTime: number; endTime: number; label?: string }>;
    hopDurationSec?: number;
  } = {}
): HarmonicRhythmProfile {
  const T = windows.length;
  const rawNovelty = new Float64Array(T);
  const startTimes = windows.map(w => w.startTime);
  const endTimes = windows.map(w => w.endTime);

  const getVec = (w: WindowedChroma): number[] => {
    if (w.midChroma && w.midChroma.length === 12 && w.midChroma.some(v => v > 0.05)) {
      const out = new Array<number>(12);
      for (let i = 0; i < 12; i++) {
        out[i] = 0.7 * w.midChroma[i] + 0.3 * (w.chroma[i] ?? 0);
      }
      return out;
    }
    return w.chroma;
  };

  let prevVec = T > 0 ? getVec(windows[0]) : [];
  for (let t = 1; t < T; t++) {
    const currVec = getVec(windows[t]);
    rawNovelty[t] = computeCosineDistance(prevVec, currVec);
    prevVec = currVec;
  }

  return buildHarmonicRhythmProfileFromNovelty(startTimes, endTimes, rawNovelty, options);
}

/**
 * Estimates adaptive harmonic rhythm from raw chord frames (uses midChroma cosine novelty when
 * available, falling back to chord-label changes).
 */
export function estimateHarmonicRhythmFromFrames(
  frames: RawChordFrame[],
  options: {
    detectedTempo?: number;
    meter?: string;
    sections?: Array<{ startTime: number; endTime: number; label?: string }>;
    hopDurationSec?: number;
  } = {}
): HarmonicRhythmProfile {
  const T = frames.length;
  const rawNovelty = new Float64Array(T);
  const startTimes = frames.map(f => f.startTime);
  const endTimes = frames.map(f => f.endTime);

  for (let t = 1; t < T; t++) {
    const prev = frames[t - 1];
    const curr = frames[t];
    if (
      prev.midChroma &&
      curr.midChroma &&
      prev.midChroma.length === 12 &&
      curr.midChroma.length === 12 &&
      prev.midChroma.some(v => v > 0.05) &&
      curr.midChroma.some(v => v > 0.05)
    ) {
      rawNovelty[t] = computeCosineDistance(prev.midChroma, curr.midChroma);
    } else {
      const pBase = parseChordSymbol(prev.chord).baseChord;
      const cBase = parseChordSymbol(curr.chord).baseChord;
      rawNovelty[t] = pBase !== cBase && cBase !== 'N.C.' ? 0.55 * Math.max(0.3, curr.confidence || 0.7) : 0;
    }
  }

  return buildHarmonicRhythmProfileFromNovelty(startTimes, endTimes, rawNovelty, options);
}

/**
 * Builds an ASYMMETRIC directed Viterbi transition affinity matrix A(i -> j | key, mode)
 * combining gentle symmetric harmonic proximity (circle of fifths + shared tones) with
 * directed functional harmony grammar (`harmonyEngine` / `functionalTransitions`).
 */
export function buildDirectedTransitionMatrix(
  stateMeta: ReadonlyArray<{ chord: string; rootIndex: number; pitchMask: number }>,
  keyContext?: KeyContext | null,
  functionalWeight: number = 1.0
): Float64Array {
  const N = stateMeta.length;
  const matrix = new Float64Array(N * N);

  for (let i = 0; i < N; i++) {
    const from = stateMeta[i];
    for (let j = 0; j < N; j++) {
      if (i === j) continue;
      const to = stateMeta[j];
      const baseAffinity = computeHarmonicAffinity(
        from.rootIndex,
        from.pitchMask,
        to.rootIndex,
        to.pitchMask
      );
      const funcBonus =
        functionalWeight > 0
          ? scoreFunctionalChordTransition(from.chord, to.chord, keyContext) * functionalWeight
          : 0;
      matrix[i * N + j] = 0.55 * baseAffinity + funcBonus;
    }
  }

  return matrix;
}

/**
 * Harmonic parsimony prior by chord quality.
 * Prevents overtones and passing vocal melody notes from spuriously picking
 * rare/ambiguous qualities (power, aug, dim, m7b5, sus) over clean triads.
 */
function getChordQualityParsimonyPrior(
  chord: string,
  keyContext?: KeyContext
): number {
  const parsed = parseChordSymbol(chord);
  if (parsed.isNoChord) return -0.4;

  const parsedKey = parseKeyContext(keyContext);
  let isDiatonicDim = false;
  if (parsedKey) {
    const degree = (parsed.rootIndex - parsedKey.tonicIndex + 12) % 12;
    if (
      (parsedKey.scale === 'major' && degree === 11) ||
      (parsedKey.scale === 'minor' && degree === 2)
    ) {
      isDiatonicDim = true;
    }
  }

  switch (parsed.type) {
    case 'major':
    case 'minor':
      return 0.36;
    case 'dom7':
      return 0.12;
    case 'min7':
    case 'maj7':
      return 0.0;
    case '6':
    case 'm6':
      return -0.22;
    case 'add9':
    case 'madd9':
      return -0.30;
    case 'sus2':
    case 'sus4':
    case '7sus4':
      return -0.36;
    case 'm9':
      return -0.44;
    case 'power':
      return -0.48;
    case 'dim':
    case 'm7b5':
    case 'dim7':
      return isDiatonicDim ? -0.10 : -0.68;
    case 'aug':
      return -0.72;
    default:
      return 0;
  }
}

/**
 * Computes per-frame metric transition multipliers when beat/downbeat grids are known:
 * - Downbeat (beat 1 of bar): 0.62x penalty (favors harmonic changes on bar boundaries)
 * - Secondary strong beat (e.g. beat 3 in 4/4, beat 4 in 6/8): 0.88x penalty
 * - Weak beat (beat 2, beat 4): 1.45x penalty (resists off-beat passing glitches)
 * - Non-beat / mid-beat frame: 1.75x penalty
 */
function computeMetricTransitionMultipliers(
  frameStartTimes: number[],
  beats?: number[],
  downbeats?: number[],
  meter?: string
): Float64Array | null {
  const T = frameStartTimes.length;
  if (T === 0 || (!beats?.length && !downbeats?.length)) {
    return null;
  }

  const mults = new Float64Array(T);
  mults.fill(1.0);

  const sortedBeats = (beats || []).slice().sort((a, b) => a - b);
  let beatIOI = 0.55;
  if (sortedBeats.length >= 2) {
    const diffs: number[] = [];
    for (let i = 1; i < sortedBeats.length; i++) {
      const d = sortedBeats[i] - sortedBeats[i - 1];
      if (d > 0.15 && d < 2.0) diffs.push(d);
    }
    if (diffs.length > 0) {
      diffs.sort((a, b) => a - b);
      beatIOI = diffs[Math.floor(diffs.length / 2)];
    }
  }

  const tol = Math.min(0.18, Math.max(0.06, beatIOI * 0.28));
  const parsedMeterNum = parseInt((meter || '4/4').split('/')[0], 10);
  const meterBeats = Number.isFinite(parsedMeterNum) && parsedMeterNum > 0 ? parsedMeterNum : 4;

  // Derive effective downbeats if only beats + meter were supplied
  const effectiveDownbeats =
    downbeats && downbeats.length > 0
      ? downbeats.slice().sort((a, b) => a - b)
      : sortedBeats.filter((_, idx) => idx % meterBeats === 0);

  // Secondary strong beats (beat 3 in 4/4, beat 4 in 6/8)
  const secondaryStrongBeats: number[] = [];
  if (sortedBeats.length >= 4 && (meterBeats === 4 || meterBeats === 6 || meterBeats === 12)) {
    const halfStep = meterBeats === 4 ? 2 : meterBeats === 6 ? 3 : 6;
    for (const db of effectiveDownbeats) {
      const bIdx = sortedBeats.findIndex(b => Math.abs(b - db) <= tol);
      if (bIdx >= 0 && bIdx + halfStep < sortedBeats.length) {
        secondaryStrongBeats.push(sortedBeats[bIdx + halfStep]);
      }
    }
  }

  const isNearAny = (t: number, list: number[]): boolean => {
    for (let i = 0; i < list.length; i++) {
      if (Math.abs(list[i] - t) <= tol) return true;
      if (list[i] > t + tol) break;
    }
    return false;
  };

  for (let t = 0; t < T; t++) {
    const time = frameStartTimes[t];
    if (effectiveDownbeats.length > 0 && isNearAny(time, effectiveDownbeats)) {
      mults[t] = 0.62;
    } else if (secondaryStrongBeats.length > 0 && isNearAny(time, secondaryStrongBeats)) {
      mults[t] = 0.88;
    } else if (sortedBeats.length > 0 && isNearAny(time, sortedBeats)) {
      mults[t] = 1.45;
    } else {
      mults[t] = 1.75;
    }
  }

  return mults;
}

function circularSemitoneDist(a: number, b: number): number {
  const diff = Math.abs(a - b) % 12;
  return Math.min(diff, 12 - diff);
}

function isDiatonicBassInKey(bassPc: number, keyContext?: KeyContext): boolean {
  const parsedKey = parseKeyContext(keyContext);
  if (!parsedKey) return false;
  const keyDegree = (bassPc - parsedKey.tonicIndex + 12) % 12;
  const majorDegrees = [0, 2, 4, 5, 7, 9, 11];
  const minorDegrees = [0, 2, 3, 5, 7, 8, 10, 11];
  const scaleSet = parsedKey.scale === 'major' ? majorDegrees : minorDegrees;
  return scaleSet.includes(keyDegree);
}

function isStepwiseNeighborBass(
  bassPc: number,
  neighborBassPc: number | undefined,
  keyContext?: KeyContext
): boolean {
  if (neighborBassPc === undefined || neighborBassPc < 0) return false;
  const dist = circularSemitoneDist(bassPc, neighborBassPc);
  if (dist < 1 || dist > 2) return false;
  if (keyContext && !isDiatonicBassInKey(bassPc, keyContext)) {
    return false;
  }
  return true;
}

export interface SlashChordContext {
  prevBassPc?: number;
  nextBassPc?: number;
  beatSec?: number;
}

/**
 * Collapses brief transient slash-chord fluctuations:
 * 1. Adjacent same-base fluctuations (e.g. C -> C/G (0.5s) -> C).
 * 2. Cross-chord invalid/chromatic slash artifacts (e.g. C -> F/C# -> G) back to their baseChord
 *    when the bass is neither a proper chord inversion nor a diatonic walking bass transition.
 */
function consolidateTransientSlashChords(
  segments: ChordSegment[],
  minSlashDurationSec: number,
  keyContext?: KeyContext
): ChordSegment[] {
  if (segments.length <= 1 || minSlashDurationSec <= 0) return segments;

  const working = segments.map(s => ({ ...s }));
  let changed = true;

  while (changed) {
    changed = false;
    for (let i = 0; i < working.length; i++) {
      const curr = working[i];
      if (!curr.chord.includes('/')) continue;
      const dur = curr.endTime - curr.startTime;
      if (dur >= minSlashDurationSec) continue;

      const parsedCurr = parseChordSymbol(curr.chord);
      const currBase = parsedCurr.baseChord;
      const prev = i > 0 ? working[i - 1] : null;
      const next = i < working.length - 1 ? working[i + 1] : null;
      const prevMatches = prev && parseChordSymbol(prev.chord).baseChord === currBase;
      const nextMatches = next && parseChordSymbol(next.chord).baseChord === currBase;

      if (prevMatches || nextMatches) {
        if (prevMatches && prev) {
          prev.endTime = curr.endTime;
          working.splice(i, 1);
          if (i < working.length && working[i].chord === prev.chord) {
            prev.endTime = working[i].endTime;
            working.splice(i, 1);
          }
        } else if (nextMatches && next) {
          next.startTime = curr.startTime;
          working.splice(i, 1);
        }
        changed = true;
        break;
      }

      // Cross-chord absorption: strip slash suffix if bass is not a proper inversion
      // and does not form a diatonic walking bass step with adjacent segments.
      const slashParts = curr.chord.split('/');
      const bassName = slashParts[1] || '';
      const bassPc = PITCH_CLASSES.indexOf(bassName as (typeof PITCH_CLASSES)[number]);
      if (bassPc >= 0 && parsedCurr.rootIndex >= 0) {
        const isProperInversion = (parsedCurr.pitchMask & (1 << bassPc)) !== 0;
        const getEffectiveBassPc = (seg: ChordSegment | null): number | undefined => {
          if (!seg) return undefined;
          const parts = seg.chord.split('/');
          if (parts.length === 2) {
            const idx = PITCH_CLASSES.indexOf(parts[1] as (typeof PITCH_CLASSES)[number]);
            if (idx >= 0) return idx;
          }
          const r = parseChordSymbol(seg.chord).rootIndex;
          return r >= 0 ? r : undefined;
        };
        const isWalkingStep =
          isStepwiseNeighborBass(bassPc, getEffectiveBassPc(prev), keyContext) ||
          isStepwiseNeighborBass(bassPc, getEffectiveBassPc(next), keyContext);
        if (!isProperInversion && !isWalkingStep) {
          curr.chord = currBase;
          changed = true;
          break;
        }
      }
    }
  }

  return working;
}

/**
 * Resolves a chord + 40–180 Hz bass estimate into a slash chord (e.g. C/G, D/F#, Am/G)
 * using strict harmonic grammar:
 * 1. Proper chord inversions (3rd, 5th, 7th).
 * 2. Diatonic walking bass / pedal bass (±1 or ±2 semitones within active key).
 * 3. Non-diatonic / chromatic basses (e.g. C/C#, F/A#, D/A#) are rejected unless
 *    genuine bass band (40–180 Hz), confidence >= 0.90, and sustained >= 1 full beat.
 */
export function resolveSlashChord(
  baseChord: string,
  bassEstimate?: BassPitchEstimate,
  keyContext?: KeyContext,
  context?: SlashChordContext
): string {
  if (!bassEstimate || bassEstimate.pitchClass < 0 || !bassEstimate.pitchName) {
    return baseChord;
  }

  const parsed = parseChordSymbol(baseChord);
  if (parsed.isNoChord || parsed.rootIndex < 0) {
    return baseChord;
  }

  // Validate bass with temporal persistence information
  if (!isValidBassPitch(bassEstimate, parsed.rootIndex, parsed.pitchMask)) {
    return baseChord;
  }

  // Root-position bass matches the chord root -> no slash suffix needed
  if (bassEstimate.pitchClass === parsed.rootIndex) {
    return parsed.baseChord;
  }

  // Require real bass presence in 40–180 Hz, or high tonal confidence in 180–370 Hz low-mid acoustic fallback
  if (bassEstimate.band === 'low-mid') {
    if (bassEstimate.confidence < 0.42) {
      return parsed.baseChord;
    }
  } else if (bassEstimate.energyRatio < 0.08 && bassEstimate.confidence < 0.55) {
    return parsed.baseChord;
  }

  const bassPc = bassEstimate.pitchClass;
  const intervalFromRoot = (bassPc - parsed.rootIndex + 12) % 12;
  const enhanced = bassEstimate as {
    estimatedDurationMs?: number;
    isTransient?: boolean;
    consecutiveFrames?: number;
  };
  const minOneBeatMs = Math.max(400, (context?.beatSec ?? 0.5) * 1000);

  // 1. Proper chord tone inversion (1st inversion 3rd, 2nd inversion 5th, or 7th)
  const isChordTone = (parsed.pitchMask & (1 << bassPc)) !== 0;

  // 2. Diatonic bass note & stepwise walking bass transitions
  const hasKey = Boolean(parseKeyContext(keyContext));
  const isDiatonicBass = isDiatonicBassInKey(bassPc, keyContext);
  const isMinorSecondClash = intervalFromRoot === 1;
  const isCommonPedalOrWalking =
    intervalFromRoot === 10 || // minor 7th in bass (Am/G, D/C, G/F, Em/D)
    intervalFromRoot === 11 || // major 7th in bass (C/B, Am/G#)
    intervalFromRoot === 2 ||  // 2nd/9th in bass (G/A, F/G)
    intervalFromRoot === 5;    // 4th pedal bass (G/C, A/D)
  const hasWalkingNeighbor =
    isStepwiseNeighborBass(bassPc, context?.prevBassPc, keyContext) ||
    isStepwiseNeighborBass(bassPc, context?.nextBassPc, keyContext);

  // Strict grammar gate for proper inversions
  if (isChordTone) {
    const requiredConfidence = bassEstimate.band === 'low-mid' ? 0.42 : 0.36;
    if (bassEstimate.confidence >= requiredConfidence) {
      return `${parsed.baseChord}/${bassEstimate.pitchName}`;
    }
    return parsed.baseChord;
  }

  // Strict grammar gate for diatonic walking bass / songwriter pedal intervals
  if (!isMinorSecondClash && ((hasKey && isDiatonicBass) || (!hasKey && isCommonPedalOrWalking))) {
    if (hasWalkingNeighbor && (isCommonPedalOrWalking || isDiatonicBass)) {
      const requiredConfidence = bassEstimate.band === 'low-mid' ? 0.60 : 0.42;
      if (bassEstimate.confidence >= requiredConfidence) {
        return `${parsed.baseChord}/${bassEstimate.pitchName}`;
      }
    } else if (isCommonPedalOrWalking) {
      const requiredConfidence = bassEstimate.band === 'low-mid' ? 0.64 : 0.48;
      if (bassEstimate.confidence >= requiredConfidence) {
        return `${parsed.baseChord}/${bassEstimate.pitchName}`;
      }
    } else if (isDiatonicBass) {
      const requiredConfidence = bassEstimate.band === 'low-mid' ? 0.72 : 0.58;
      if (
        bassEstimate.confidence >= requiredConfidence &&
        (enhanced.estimatedDurationMs === undefined || enhanced.estimatedDurationMs >= 300)
      ) {
        return `${parsed.baseChord}/${bassEstimate.pitchName}`;
      }
    }
    return parsed.baseChord;
  }

  // 3. Non-diatonic or minor-2nd clashing bass (e.g. C/C#, F/C#, F/A#, D/A#):
  // Require genuine bass band (never low-mid), extreme confidence >= 0.90, and >= 1 full beat sustained.
  const isGenuineSustainedBass =
    bassEstimate.band === 'bass' &&
    bassEstimate.confidence >= 0.9 &&
    (enhanced.estimatedDurationMs === undefined || enhanced.estimatedDurationMs >= minOneBeatMs);

  if (isGenuineSustainedBass) {
    return `${parsed.baseChord}/${bassEstimate.pitchName}`;
  }

  return parsed.baseChord;
}

/**
 * Validates whether a bass note is a real chord note or a passing tone.
 * Distinguishes held bass notes from rapid passing tones using temporal persistence.
 */
export function isValidBassPitch(
  bassEstimate: BassPitchEstimate | undefined,
  chordRootIndex: number,
  chordPitchMask: number
): boolean {
  if (!bassEstimate || bassEstimate.pitchClass < 0) {
    return false;
  }

  const bassPc = bassEstimate.pitchClass;

  // 1. Bass must be present (energy ratio > threshold, or valid acoustic low-mid fundamental)
  if (bassEstimate.band === 'low-mid') {
    if (bassEstimate.confidence < 0.42) {
      return false;
    }
  } else if (bassEstimate.energyRatio < 0.08 && bassEstimate.confidence < 0.5) {
    return false;
  }

  // 2. Reject minor-2nd dissonant clashes against the chord root from low-mid or sub-extreme confidence;
  // allow moderate-confidence non-chord tones through so resolveSlashChord can apply walking-bass grammar.
  const intervalFromRoot = chordRootIndex >= 0 ? (bassPc - chordRootIndex + 12) % 12 : -1;
  const isChordTone = (chordPitchMask & (1 << bassPc)) !== 0;
  if (!isChordTone) {
    if (intervalFromRoot === 1 && (bassEstimate.band !== 'bass' || bassEstimate.confidence < 0.9)) {
      return false;
    }
    if (bassEstimate.confidence < 0.42) {
      return false;
    }
  }

  // 3. Enforce real temporal persistence when populated by smoothBassEstimates / estimateBassNoteDuration
  const enhanced = bassEstimate as { isTransient?: boolean; estimatedDurationMs?: number };
  if (enhanced.isTransient && (enhanced.estimatedDurationMs ?? 0) < 250) {
    return false;
  }

  return true;
}

/**
 * Applies temporal stabilization and duration persistence tagging to per-window bass estimates
 * so isolated single-frame kick/thud glitches do not trigger spurious slash chords, while real
 * walking basslines (Am -> Am/G) and sustained inversions (C/G, D/F#) are preserved.
 */
function smoothBassEstimates(
  estimates: (BassPitchEstimate | undefined)[],
  hopDurationSec: number
): (BassPitchEstimate | undefined)[] {
  const n = estimates.length;
  if (n <= 2) return estimates;

  // At fast frame rates (< 0.35s hop), examine a +/-2 frame neighborhood (~0.4s);
  // at slower window hops (>= 0.35s), examine +/-1 window.
  const radius = hopDurationSec < 0.35 ? 2 : 1;
  const smoothed: (BassPitchEstimate | undefined)[] = new Array(n);

  for (let i = 0; i < n; i++) {
    const curr = estimates[i];
    if (!curr || curr.pitchClass < 0) {
      smoothed[i] = curr;
      continue;
    }

    // Count neighbor votes for pitch classes weighted by confidence
    const votes = new Float64Array(12);
    let totalWeight = 0;

    for (let j = Math.max(0, i - radius); j <= Math.min(n - 1, i + radius); j++) {
      const est = estimates[j];
      if (!est || est.pitchClass < 0) continue;
      const distWeight = j === i ? 1.0 : 0.7;
      const w = est.confidence * distWeight;
      votes[est.pitchClass] += w;
      totalWeight += w;
    }

    let bestPc = curr.pitchClass;
    let bestVote = -1;
    for (let pc = 0; pc < 12; pc++) {
      if (votes[pc] > bestVote) {
        bestVote = votes[pc];
        bestPc = pc;
      }
    }

    // If neighbors strongly disagree with an isolated low-to-moderate spike, adopt neighbor consensus
    if (bestPc !== curr.pitchClass && curr.confidence < 0.72) {
      smoothed[i] = {
        ...curr,
        pitchClass: bestPc,
        pitchName: PITCH_CLASSES[bestPc],
        confidence: Number(Math.min(1, bestVote / Math.max(1e-6, totalWeight)).toFixed(3))
      };
    } else {
      smoothed[i] = { ...curr };
    }
  }

  // Populate real temporal persistence (estimatedDurationMs, isHeldTone, isTransient)
  // across consecutive frames so isValidBassPitch & resolveSlashChord filter single-frame glitches.
  const hopDurationMs = Math.max(50, hopDurationSec * 1000);
  const annotated: (BassPitchEstimate | undefined)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const curr = smoothed[i];
    if (!curr || curr.pitchClass < 0) {
      annotated[i] = curr;
      continue;
    }

    let consecutiveFrames = 1;
    for (let f = i + 1; f < n && f < i + 16; f++) {
      const next = smoothed[f];
      if (!next || next.pitchClass !== curr.pitchClass || next.confidence < 0.35) break;
      consecutiveFrames++;
    }
    for (let b = i - 1; b >= Math.max(0, i - 15); b--) {
      const prev = smoothed[b];
      if (!prev || prev.pitchClass !== curr.pitchClass || prev.confidence < 0.35) break;
      consecutiveFrames++;
    }

    const estimatedDurationMs = Math.round(consecutiveFrames * hopDurationMs);
    const requiresTwoFrames = hopDurationSec < 0.35;
    const isTransient = estimatedDurationMs < 250 || (requiresTwoFrames && consecutiveFrames < 2);
    const isHeldTone = !isTransient && estimatedDurationMs >= 250;

    annotated[i] = {
      ...curr,
      estimatedDurationMs,
      isHeldTone,
      isTransient,
      consecutiveFrames
    } as BassPitchEstimate;
  }

  return annotated;
}

/**
 * Merges consecutive identical chord segments and absorbs micro-segments shorter
 * than minDurationSec into adjacent chords.
 */
function aggregateAndMergeSegments(
  frames: { startTime: number; endTime: number; chord: string; confidence: number }[],
  minDurationSec: number
): ChordSegment[] {
  if (frames.length === 0) return [];

  const grouped: { startTime: number; endTime: number; chord: string; confSum: number; count: number }[] = [];
  let current: { startTime: number; endTime: number; chord: string; confSum: number; count: number } | null = null;

  for (const frame of frames) {
    if (!current || current.chord !== frame.chord) {
      if (current) grouped.push(current);
      current = {
        startTime: frame.startTime,
        endTime: frame.endTime,
        chord: frame.chord,
        confSum: frame.confidence,
        count: 1
      };
    } else {
      current.endTime = frame.endTime;
      current.confSum += frame.confidence;
      current.count++;
    }
  }
  if (current) grouped.push(current);

  const initialSegments: ChordSegment[] = grouped.map(s => ({
    startTime: Number(s.startTime.toFixed(3)),
    endTime: Number(s.endTime.toFixed(3)),
    chord: s.chord,
    confidence: Number((s.confSum / s.count).toFixed(2))
  }));

  if (minDurationSec <= 0) return initialSegments;

  const finalSegments: ChordSegment[] = [];
  for (const seg of initialSegments) {
    const dur = seg.endTime - seg.startTime;
    if (dur < minDurationSec && finalSegments.length > 0) {
      finalSegments[finalSegments.length - 1].endTime = seg.endTime;
    } else {
      if (finalSegments.length > 0 && finalSegments[finalSegments.length - 1].chord === seg.chord) {
        finalSegments[finalSegments.length - 1].endTime = seg.endTime;
      } else {
        finalSegments.push({ ...seg });
      }
    }
  }

  // Also absorb a short leading micro-segment at index 0 into the following chord
  while (
    finalSegments.length > 1 &&
    finalSegments[0].endTime - finalSegments[0].startTime < minDurationSec
  ) {
    finalSegments[1].startTime = finalSegments[0].startTime;
    finalSegments.shift();
  }

  // Merge any adjacent identical chords that resulted from absorbing micro-segments
  const merged: ChordSegment[] = [];
  for (const seg of finalSegments) {
    if (merged.length > 0 && merged[merged.length - 1].chord === seg.chord) {
      merged[merged.length - 1].endTime = seg.endTime;
    } else {
      merged.push(seg);
    }
  }

  return merged;
}

/**
 * Contextual Harmonic Smoothing using a lightweight Key-Weighted Viterbi Decoder
 * for frame-by-frame chord predictions (such as Essentia TonalExtractor output).
 * Eliminates isolated and multi-frame passing-note / percussion glitches while
 * optionally resolving 40–180 Hz bass inversions into slash chords (C/G, D/F#, Am/G).
 */
export function smoothChordsWithViterbi(
  rawFrames: RawChordFrame[],
  options: ViterbiOptions = {}
): ChordSegment[] {
  if (rawFrames.length === 0) return [];

  const keyWeight = options.keyWeight ?? 1.0;
  const enableSlashChords = options.enableSlashChords ?? true;

  // Estimate hop duration from frames
  let hopDurationSec = options.hopDurationSec ?? 0;
  if (hopDurationSec <= 0) {
    if (rawFrames.length > 1) {
      hopDurationSec = Math.max(0.02, rawFrames[1].startTime - rawFrames[0].startTime);
    } else {
      hopDurationSec = Math.max(0.05, rawFrames[0].endTime - rawFrames[0].startTime);
    }
  }

  // Tempo-adaptive templating
  let minDurationSec = options.minDurationSec ?? 0.75;
  let switchPenalty: number;

  if (options.detectedTempo && options.detectedTempo > 0) {
    const bpm = options.detectedTempo;
    const beatSec = 60 / bpm;
    if (bpm < 70) {
      minDurationSec = options.minDurationSec ?? Math.min(1.9, Math.max(1.2, beatSec * 1.75));
      switchPenalty =
        options.switchPenalty ??
        Math.max(4.0, Math.min(6.4, 4.2 * Math.pow(0.5 / Math.max(0.05, hopDurationSec), 0.30)));
    } else if (bpm > 130) {
      minDurationSec = options.minDurationSec ?? Math.max(0.55, beatSec * 1.3);
      switchPenalty =
        options.switchPenalty ??
        Math.max(2.0, Math.min(4.8, 2.2 * Math.pow(0.5 / Math.max(0.05, hopDurationSec), 0.30)));
    } else {
      minDurationSec = options.minDurationSec ?? Math.min(1.25, Math.max(0.75, beatSec * 1.45));
      switchPenalty =
        options.switchPenalty ??
        Math.max(2.4, Math.min(6.2, 2.65 * Math.pow(0.5 / Math.max(0.03, hopDurationSec), 0.35)));
    }
  } else {
    minDurationSec = options.minDurationSec ?? 0.65;
    switchPenalty =
      options.switchPenalty ??
      Math.max(2.2, Math.min(6.2, 2.5 * Math.pow(0.5 / Math.max(0.03, hopDurationSec), 0.35)));
  }

  // Build state vocabulary: 24 standard Major & Minor triads + genuinely supported observed chords
  const obsCounts = new Map<string, { count: number; maxConf: number }>();
  for (const f of rawFrames) {
    const parsed = parseChordSymbol(f.chord);
    if (!parsed.isNoChord) {
      const prev = obsCounts.get(parsed.baseChord);
      obsCounts.set(parsed.baseChord, {
        count: (prev?.count ?? 0) + 1,
        maxConf: Math.max(prev?.maxConf ?? 0, f.confidence || 0)
      });
    }
  }

  const stateSet = new Set<string>();
  for (let pc = 0; pc < 12; pc++) {
    stateSet.add(PITCH_CLASSES[pc]);
    stateSet.add(`${PITCH_CLASSES[pc]}m`);
  }
  const minObsForExotic = rawFrames.length <= 6 ? 1 : 2;
  for (const [chordName, stats] of obsCounts.entries()) {
    const parsed = parseChordSymbol(chordName);
    const isBasicTriad = parsed.type === 'major' || parsed.type === 'minor';
    if (isBasicTriad || stats.count >= minObsForExotic || stats.maxConf >= 0.78) {
      stateSet.add(chordName);
    }
  }

  const states = Array.from(stateSet);
  const N = states.length;
  const T = rawFrames.length;

  const stateIndexMap = new Map<string, number>();
  const stateMeta = states.map((s, idx) => {
    stateIndexMap.set(s, idx);
    const parsed = parseChordSymbol(s);
    const tmplVec = new Float32Array(12);
    if (parsed.rootIndex >= 0) {
      for (let pc = 0; pc < 12; pc++) {
        if ((parsed.pitchMask & (1 << pc)) !== 0) {
          tmplVec[pc] = pc === parsed.rootIndex ? 1.0 : 0.82;
        }
      }
    }
    return {
      chord: s,
      rootIndex: parsed.rootIndex,
      pitchMask: parsed.pitchMask,
      vector: tmplVec,
      keyPrior:
        getKeyPriorLogProb(s, options.keyContext, keyWeight) +
        getChordQualityParsimonyPrior(s, options.keyContext)
    };
  });

  // Precompute asymmetric directed functional transition matrix conditioned on (key, mode) (Paso 11)
  const functionalWeight = options.functionalTransitionWeight ?? 1.0;
  const harmonicRhythmWeight = options.harmonicRhythmWeight ?? 1.0;
  const baseTransitionMatrix = buildDirectedTransitionMatrix(
    stateMeta,
    options.keyContext,
    functionalWeight
  );

  const metricMultipliers = computeMetricTransitionMultipliers(
    rawFrames.map(f => f.startTime),
    options.beats,
    options.downbeats,
    options.meter
  );

  const harmonicRhythm =
    harmonicRhythmWeight > 0
      ? estimateHarmonicRhythmFromFrames(rawFrames, {
          detectedTempo: options.detectedTempo,
          meter: options.meter,
          sections: options.sections,
          hopDurationSec
        })
      : null;

  // Viterbi DP tables
  let prevDp = new Float64Array(N);
  let currDp = new Float64Array(N);
  const backptr = new Int16Array(T * N);
  const frameEmission = new Float64Array(N);

  const computeFrameLogEmission = (frame: RawChordFrame, out: Float64Array) => {
    const obsParsed = parseChordSymbol(frame.chord);
    const conf = Math.max(0.05, Math.min(1, frame.confidence || 0.65));

    const hasMidChroma =
      Array.isArray(frame.midChroma) &&
      frame.midChroma.length === 12 &&
      frame.midChroma.some(v => v > 0.05);

    const hasHighChroma =
      Array.isArray(frame.highChroma) &&
      frame.highChroma.length === 12 &&
      frame.highChroma.some(v => v > 0.05);

    if (obsParsed.isNoChord) {
      out.fill(0);
      if (hasMidChroma && frame.midChroma) {
        for (let s = 0; s < N; s++) {
          out[s] = 4.0 * cosineSimilarity(frame.midChroma, stateMeta[s].vector);
        }
      }
      return;
    }

    const obsIdx = stateIndexMap.get(obsParsed.baseChord) ?? -1;
    const matchScore = 2.6 + 2.4 * conf;

    for (let s = 0; s < N; s++) {
      let score = 0;
      if (s === obsIdx) {
        score = matchScore;
      } else {
        const shared = countBits(obsParsed.pitchMask & stateMeta[s].pitchMask);
        if (shared >= 2) {
          score = 0.85 * conf;
        } else if (shared === 1) {
          score = 0.25 * conf;
        }
      }

      if (hasMidChroma && frame.midChroma) {
        const midSim = cosineSimilarity(frame.midChroma, stateMeta[s].vector);
        score = 0.56 * score + 0.44 * (6.5 * midSim);
      }

      if (hasHighChroma && frame.highChroma) {
        const highSim = cosineSimilarity(frame.highChroma, stateMeta[s].vector);
        if (hasMidChroma && frame.midChroma) {
          score = 0.72 * score + 0.28 * (6.5 * highSim);
        } else {
          score = 0.55 * score + 0.45 * (6.5 * highSim);
        }
      }

      out[s] = score;
    }
  };

  // Track per-frame top-3 chord candidates for quick 1-click user disambiguation
  const stateLabels = stateMeta.map(m => m.chord);
  const frameCandidates: FrameCandidates[] = new Array(T);
  const combinedScores = new Float64Array(N);

  // Cache per-key priors AND directed functional transition matrices for localKeys (Paso 10 + 11)
  const hasLocalKeys = Boolean(options.localKeys && options.localKeys.length > 0);
  const localPriorCache = new Map<string, Float64Array>();
  const localTransCache = new Map<string, Float64Array>();
  const getFrameKeyContext = (timeSec: number): { priors: Float64Array; trans: Float64Array } | null => {
    if (!hasLocalKeys) return null;
    const lk = resolveLocalKeyAtTime(options.localKeys, timeSec, options.keyContext);
    if (!lk) return null;
    const cacheKey = `${lk.key}:${lk.scale}:${lk.mode ?? lk.scale}:${(lk.confidence ?? 0.75).toFixed(2)}`;
    let priors = localPriorCache.get(cacheKey);
    let trans = localTransCache.get(cacheKey);
    if (!priors) {
      priors = new Float64Array(N);
      for (let s = 0; s < N; s++) {
        const chord = stateMeta[s].chord;
        priors[s] =
          getKeyPriorLogProb(chord, lk, keyWeight) +
          getChordQualityParsimonyPrior(chord, lk);
      }
      localPriorCache.set(cacheKey, priors);
    }
    if (!trans) {
      trans = buildDirectedTransitionMatrix(stateMeta, lk, functionalWeight);
      localTransCache.set(cacheKey, trans);
    }
    return { priors, trans };
  };

  // Initialization (t = 0)
  computeFrameLogEmission(rawFrames[0], frameEmission);
  const initCtx = getFrameKeyContext(rawFrames[0].startTime);
  for (let s = 0; s < N; s++) {
    const score = frameEmission[s] + (initCtx ? initCtx.priors[s] : stateMeta[s].keyPrior);
    prevDp[s] = score;
    combinedScores[s] = score;
    backptr[s] = 0;
  }
  frameCandidates[0] = {
    startTime: rawFrames[0].startTime,
    endTime: rawFrames[0].endTime,
    candidates: topCandidatesFromScores(stateLabels, combinedScores, 4)
  };

  // Forward pass
  for (let t = 1; t < T; t++) {
    computeFrameLogEmission(rawFrames[t], frameEmission);
    const frameCtx = getFrameKeyContext(rawFrames[t].startTime);
    const activeTrans = frameCtx ? frameCtx.trans : baseTransitionMatrix;
    const rowOffset = t * N;
    const metricMult = metricMultipliers ? metricMultipliers[t] : 1.0;
    const rhythmMult = harmonicRhythm
      ? 1 + (harmonicRhythm.framePenaltyMultipliers[t] - 1) * harmonicRhythmWeight
      : 1.0;
    const effectivePenalty = switchPenalty * metricMult * rhythmMult;

    for (let j = 0; j < N; j++) {
      let bestVal = -Infinity;
      let bestPrev = 0;
      for (let i = 0; i < N; i++) {
        const transCost = i === j ? 0 : -effectivePenalty + activeTrans[i * N + j];
        const candidate = prevDp[i] + transCost;
        if (candidate > bestVal) {
          bestVal = candidate;
          bestPrev = i;
        }
      }
      const localPrior = frameEmission[j] + (frameCtx ? frameCtx.priors[j] : stateMeta[j].keyPrior);
      combinedScores[j] = localPrior;
      currDp[j] = bestVal + localPrior;
      backptr[rowOffset + j] = bestPrev;
    }
    frameCandidates[t] = {
      startTime: rawFrames[t].startTime,
      endTime: rawFrames[t].endTime,
      candidates: topCandidatesFromScores(stateLabels, combinedScores, 4)
    };

    let maxDp = -Infinity;
    for (let j = 0; j < N; j++) {
      if (currDp[j] > maxDp) maxDp = currDp[j];
    }
    for (let j = 0; j < N; j++) {
      currDp[j] -= maxDp;
    }

    const tmp = prevDp;
    prevDp = currDp;
    currDp = tmp;
  }

  // Backtrace optimal state sequence
  const bestPath = new Int16Array(T);
  let bestLastState = 0;
  let bestLastScore = -Infinity;
  for (let s = 0; s < N; s++) {
    if (prevDp[s] > bestLastScore) {
      bestLastScore = prevDp[s];
      bestLastState = s;
    }
  }
  bestPath[T - 1] = bestLastState;
  for (let t = T - 2; t >= 0; t--) {
    bestPath[t] = backptr[(t + 1) * N + bestPath[t + 1]];
  }

  // Stabilize bass estimates across neighboring frames before attaching slash chords
  const smoothedBass = enableSlashChords
    ? smoothBassEstimates(rawFrames.map(f => f.bassEstimate), hopDurationSec)
    : new Array(T).fill(undefined);

  const beatSec = options.detectedTempo && options.detectedTempo > 0 ? 60 / options.detectedTempo : 0.625;
  const decodedFrames = rawFrames.map((f, t) => {
    const baseChord = stateMeta[bestPath[t]].chord;
    const prevBassPc = t > 0 ? smoothedBass[t - 1]?.pitchClass : undefined;
    const nextBassPc = t < T - 1 ? smoothedBass[t + 1]?.pitchClass : undefined;
    const finalChord = enableSlashChords
      ? resolveSlashChord(baseChord, smoothedBass[t], options.keyContext, {
          prevBassPc,
          nextBassPc,
          beatSec
        })
      : baseChord;
    return {
      startTime: f.startTime,
      endTime: f.endTime,
      chord: finalChord,
      confidence: Number(Math.max(0, Math.min(1, f.confidence || 0.75)).toFixed(2))
    };
  });

  const merged = aggregateAndMergeSegments(decodedFrames, minDurationSec);
  const minSlashDurationSec = options.minSlashDurationSec ?? Math.max(minDurationSec, Math.min(1.15, beatSec * 1.45));
  const stabilized = enableSlashChords
    ? consolidateTransientSlashChords(merged, minSlashDurationSec, options.keyContext)
    : merged;
  const enriched = enrichSegmentsWithVoicingContext(stabilized, rawFrames);
  return attachCandidatesToSegments(enriched, frameCandidates, 3);
}

/**
 * Full Chromagram-Matrix Viterbi Decoder + Dual-Band Slash Chord Resolution.
 * Scores every chord template via cosine similarity (preferring midChroma 180–1200 Hz
 * when available), weights probabilities by detected key, decodes the globally optimal
 * harmonic sequence, and attaches 40–180 Hz bass inversions (C/G, D/F#, Am/G).
 */
export function recognizeChordsWithViterbi(
  windowedChroma: WindowedChroma[],
  options: ViterbiOptions = {},
  customTemplates?: ChordTemplate[]
): ChordSegment[] {
  if (windowedChroma.length === 0) return [];

  const templates = customTemplates || buildAllChordTemplates();
  const N = templates.length;
  const T = windowedChroma.length;

  const baseTemp = options.emissionTemperature ?? 10.0;
  const keyWeight = options.keyWeight ?? 1.0;
  const enableSlashChords = options.enableSlashChords ?? true;

  let hopDurationSec = options.hopDurationSec ?? 0;
  if (hopDurationSec <= 0) {
    hopDurationSec =
      T > 1
        ? Math.max(0.05, windowedChroma[1].startTime - windowedChroma[0].startTime)
        : Math.max(0.5, windowedChroma[0].endTime - windowedChroma[0].startTime);
  }

  // Tempo-adaptive templating
  let minDurationSec = options.minDurationSec ?? 0.85;
  let switchPenalty: number;

  if (options.detectedTempo && options.detectedTempo > 0) {
    const bpm = options.detectedTempo;
    const beatSec = 60 / bpm;
    if (bpm < 70) {
      minDurationSec = options.minDurationSec ?? Math.min(1.9, Math.max(1.2, beatSec * 1.75));
      switchPenalty =
        options.switchPenalty ??
        Math.max(4.0, Math.min(6.0, 4.2 * Math.pow(0.75 / Math.max(0.05, hopDurationSec), 0.30)));
    } else if (bpm > 130) {
      minDurationSec = options.minDurationSec ?? Math.max(0.55, beatSec * 1.3);
      switchPenalty = options.switchPenalty ?? 1.9;
    } else {
      minDurationSec = options.minDurationSec ?? Math.min(1.25, Math.max(0.75, beatSec * 1.45));
      switchPenalty =
        options.switchPenalty ??
        Math.max(1.8, Math.min(4.8, 2.15 * Math.pow(0.75 / Math.max(0.05, hopDurationSec), 0.35)));
    }
  } else {
    minDurationSec = options.minDurationSec ?? 0.85;
    switchPenalty =
      options.switchPenalty ??
      Math.max(1.8, Math.min(4.8, 2.15 * Math.pow(0.75 / Math.max(0.05, hopDurationSec), 0.35)));
  }

  const stateMeta = templates.map(tmpl => {
    const parsed = parseChordSymbol(tmpl.chord);
    return {
      chord: tmpl.chord,
      rootIndex: tmpl.rootIndex,
      pitchMask: parsed.pitchMask,
      keyPrior:
        getKeyPriorLogProb(tmpl.chord, options.keyContext, keyWeight) +
        getChordQualityParsimonyPrior(tmpl.chord, options.keyContext)
    };
  });

  // Precompute asymmetric directed functional transition matrix conditioned on (key, mode) (Paso 11)
  const functionalWeight = options.functionalTransitionWeight ?? 1.0;
  const harmonicRhythmWeight = options.harmonicRhythmWeight ?? 1.0;
  const baseTransitionMatrix = buildDirectedTransitionMatrix(
    stateMeta,
    options.keyContext,
    functionalWeight
  );

  const metricMultipliers = computeMetricTransitionMultipliers(
    windowedChroma.map(w => w.startTime),
    options.beats,
    options.downbeats,
    options.meter
  );

  const harmonicRhythm =
    harmonicRhythmWeight > 0
      ? estimateHarmonicRhythmFromChroma(windowedChroma, {
          detectedTempo: options.detectedTempo,
          meter: options.meter,
          sections: options.sections,
          hopDurationSec
        })
      : null;

  const selectTriadVector = (w: WindowedChroma): number[] => {
    if (w.midChroma && w.midChroma.length === 12) {
      let maxMid = 0;
      for (let i = 0; i < 12; i++) {
        if (w.midChroma[i] > maxMid) maxMid = w.midChroma[i];
      }
      if (maxMid > 0.05) {
        // Retain 30% full-band chroma so lower guitar/piano roots (C3–F3 < 180 Hz) are still represented
        const blended = new Array<number>(12);
        for (let i = 0; i < 12; i++) {
          blended[i] = 0.7 * w.midChroma[i] + 0.3 * (w.chroma[i] ?? 0);
        }
        return blended;
      }
    }
    return w.chroma;
  };

  let prevDp = new Float64Array(N);
  let currDp = new Float64Array(N);
  const backptr = new Int16Array(T * N);
  const simScores = new Float64Array(N);
  const logEmission = new Float64Array(N);
  const frameConfidences = new Float64Array(T);

  const computeEmissions = (t: number) => {
    const w = windowedChroma[t];
    const vec = selectTriadVector(w);
    const hasHighChroma =
      Array.isArray(w.highChroma) &&
      w.highChroma.length === 12 &&
      w.highChroma.some(v => v > 0.05);

    let maxSim = 0;
    for (let s = 0; s < N; s++) {
      let sim = scoreChordTemplateWithPenalty(vec, templates[s]);
      if (hasHighChroma && w.highChroma) {
        const highSim = scoreChordTemplateWithPenalty(w.highChroma, templates[s]);
        sim = 0.78 * sim + 0.22 * highSim;
      }
      simScores[s] = sim;
      if (sim > maxSim) maxSim = sim;
    }

    frameConfidences[t] = Math.max(0, Math.min(1, maxSim));

    // Modulate emission sharpness by harmonic clarity so noisy/percussive frames flatten naturally
    const clarity = Math.max(0.25, Math.min(1.0, (maxSim - 0.35) / 0.5));
    const temp = baseTemp * clarity;

    // Log-softmax over chord templates
    let maxLogit = -Infinity;
    for (let s = 0; s < N; s++) {
      const logit = temp * simScores[s];
      logEmission[s] = logit;
      if (logit > maxLogit) maxLogit = logit;
    }

    let sumExp = 0;
    for (let s = 0; s < N; s++) {
      sumExp += Math.exp(logEmission[s] - maxLogit);
    }
    const logZ = maxLogit + Math.log(sumExp || 1);
    for (let s = 0; s < N; s++) {
      logEmission[s] -= logZ;
    }
  };

  const templateLabels = templates.map(tmpl => tmpl.chord);
  const frameCandidates: FrameCandidates[] = new Array(T);
  const combinedScores = new Float64Array(N);

  const getBassRootBonus = (t: number, rootIndex: number): number => {
    const bass = windowedChroma[t].bassEstimate;
    if (!bass || bass.pitchClass < 0 || bass.confidence < 0.5) return 0;
    return bass.pitchClass === rootIndex ? 0.55 * Math.min(1, bass.confidence) : 0;
  };

  // Cache per-key priors AND directed functional transition matrices for localKeys (Paso 10 + 11)
  const hasLocalKeys = Boolean(options.localKeys && options.localKeys.length > 0);
  const localPriorCache = new Map<string, Float64Array>();
  const localTransCache = new Map<string, Float64Array>();
  const getFrameKeyContext = (timeSec: number): { priors: Float64Array; trans: Float64Array } | null => {
    if (!hasLocalKeys) return null;
    const lk = resolveLocalKeyAtTime(options.localKeys, timeSec, options.keyContext);
    if (!lk) return null;
    const cacheKey = `${lk.key}:${lk.scale}:${lk.mode ?? lk.scale}:${(lk.confidence ?? 0.75).toFixed(2)}`;
    let priors = localPriorCache.get(cacheKey);
    let trans = localTransCache.get(cacheKey);
    if (!priors) {
      priors = new Float64Array(N);
      for (let s = 0; s < N; s++) {
        const chord = stateMeta[s].chord;
        priors[s] =
          getKeyPriorLogProb(chord, lk, keyWeight) +
          getChordQualityParsimonyPrior(chord, lk);
      }
      localPriorCache.set(cacheKey, priors);
    }
    if (!trans) {
      trans = buildDirectedTransitionMatrix(stateMeta, lk, functionalWeight);
      localTransCache.set(cacheKey, trans);
    }
    return { priors, trans };
  };

  // Initialization (t = 0)
  computeEmissions(0);
  const initCtx = getFrameKeyContext(windowedChroma[0].startTime);
  for (let s = 0; s < N; s++) {
    const score =
      logEmission[s] +
      (initCtx ? initCtx.priors[s] : stateMeta[s].keyPrior) +
      getBassRootBonus(0, stateMeta[s].rootIndex);
    prevDp[s] = score;
    combinedScores[s] = score;
    backptr[s] = 0;
  }
  frameCandidates[0] = {
    startTime: windowedChroma[0].startTime,
    endTime: windowedChroma[0].endTime,
    candidates: topCandidatesFromScores(templateLabels, combinedScores, 4)
  };

  // Forward pass
  for (let t = 1; t < T; t++) {
    computeEmissions(t);
    const frameCtx = getFrameKeyContext(windowedChroma[t].startTime);
    const activeTrans = frameCtx ? frameCtx.trans : baseTransitionMatrix;
    const rowOffset = t * N;
    const metricMult = metricMultipliers ? metricMultipliers[t] : 1.0;
    const rhythmMult = harmonicRhythm
      ? 1 + (harmonicRhythm.framePenaltyMultipliers[t] - 1) * harmonicRhythmWeight
      : 1.0;
    const effectivePenalty = switchPenalty * metricMult * rhythmMult;

    for (let j = 0; j < N; j++) {
      let bestVal = -Infinity;
      let bestPrev = 0;
      for (let i = 0; i < N; i++) {
        const transCost = i === j ? 0 : -effectivePenalty + activeTrans[i * N + j];
        const candidate = prevDp[i] + transCost;
        if (candidate > bestVal) {
          bestVal = candidate;
          bestPrev = i;
        }
      }
      const localPrior =
        logEmission[j] +
        (frameCtx ? frameCtx.priors[j] : stateMeta[j].keyPrior) +
        getBassRootBonus(t, stateMeta[j].rootIndex);
      combinedScores[j] = localPrior;
      currDp[j] = bestVal + localPrior;
      backptr[rowOffset + j] = bestPrev;
    }
    frameCandidates[t] = {
      startTime: windowedChroma[t].startTime,
      endTime: windowedChroma[t].endTime,
      candidates: topCandidatesFromScores(templateLabels, combinedScores, 4)
    };

    let maxDp = -Infinity;
    for (let j = 0; j < N; j++) {
      if (currDp[j] > maxDp) maxDp = currDp[j];
    }
    for (let j = 0; j < N; j++) {
      currDp[j] -= maxDp;
    }

    const tmp = prevDp;
    prevDp = currDp;
    currDp = tmp;
  }

  // Backtrace
  const bestPath = new Int16Array(T);
  let bestLastState = 0;
  let bestLastScore = -Infinity;
  for (let s = 0; s < N; s++) {
    if (prevDp[s] > bestLastScore) {
      bestLastScore = prevDp[s];
      bestLastState = s;
    }
  }
  bestPath[T - 1] = bestLastState;
  for (let t = T - 2; t >= 0; t--) {
    bestPath[t] = backptr[(t + 1) * N + bestPath[t + 1]];
  }

  // Smooth bass estimates & resolve slash chords
  const smoothedBass = enableSlashChords
    ? smoothBassEstimates(windowedChroma.map(w => w.bassEstimate), hopDurationSec)
    : new Array(T).fill(undefined);

  const beatSec = options.detectedTempo && options.detectedTempo > 0 ? 60 / options.detectedTempo : 0.625;
  const decodedFrames = windowedChroma.map((w, t) => {
    const baseChord = templates[bestPath[t]].chord;
    const prevBassPc = t > 0 ? smoothedBass[t - 1]?.pitchClass : undefined;
    const nextBassPc = t < T - 1 ? smoothedBass[t + 1]?.pitchClass : undefined;
    const finalChord = enableSlashChords
      ? resolveSlashChord(baseChord, smoothedBass[t], options.keyContext, {
          prevBassPc,
          nextBassPc,
          beatSec
        })
      : baseChord;
    return {
      startTime: w.startTime,
      endTime: w.endTime,
      chord: finalChord,
      confidence: Number(frameConfidences[t].toFixed(2))
    };
  });

  const merged = aggregateAndMergeSegments(decodedFrames, minDurationSec);
  const minSlashDurationSec =
    options.minSlashDurationSec ?? Math.max(minDurationSec, Math.min(1.85, beatSec * 1.75));
  const stabilized = enableSlashChords
    ? consolidateTransientSlashChords(merged, minSlashDurationSec, options.keyContext)
    : merged;
  const enriched = enrichSegmentsWithVoicingContext(stabilized, windowedChroma);
  return attachCandidatesToSegments(enriched, frameCandidates, 3);
}

/**
 * Applies temporal smoothing across consecutive window predictions:
 * 1. 3-window majority vote to eliminate isolated 1-frame transient noise.
 * 2. Merging consecutive identical chords.
 * 3. Merging segments shorter than minDurationSec into adjacent harmonies.
 */
export function smoothChordWindows(
  rawWindows: { startTime: number; endTime: number; chord: string; confidence: number }[],
  minDurationSec: number = 0.8
): ChordSegment[] {
  if (rawWindows.length === 0) return [];

  // Step 1: 3-window majority filter for isolated glitches
  const filtered = [];
  for (let i = 0; i < rawWindows.length; i++) {
    const prev = rawWindows[i - 1]?.chord;
    const curr = rawWindows[i].chord;
    const next = rawWindows[i + 1]?.chord;

    if (prev && next && prev === next && curr !== prev) {
      filtered.push({
        ...rawWindows[i],
        chord: prev,
        confidence: Number(((rawWindows[i - 1].confidence + rawWindows[i + 1].confidence) * 0.5).toFixed(2))
      });
    } else {
      filtered.push(rawWindows[i]);
    }
  }

  return aggregateAndMergeSegments(filtered, minDurationSec);
}

/**
 * Aligns chord segment transitions to the beat/downbeat timeline if beats are available.
 * Snaps chord change boundaries to the closest beat (preferring measure downbeats when close)
 * and prevents collapsed zero-duration segments.
 */
export function alignChordsToBeats(
  segments: ChordSegment[],
  beats?: number[],
  toleranceSec?: number,
  downbeats?: number[]
): ChordSegment[] {
  if (!beats || beats.length === 0 || segments.length === 0) {
    return segments;
  }

  const sortedBeats = beats.filter(b => Number.isFinite(b)).slice().sort((a, b) => a - b);
  if (sortedBeats.length === 0) return segments;

  // Dynamic tolerance based on beat spacing when not explicitly supplied
  let effectiveTol = toleranceSec;
  if (effectiveTol === undefined) {
    let beatIOI = 0.55;
    if (sortedBeats.length >= 2) {
      const diffs: number[] = [];
      for (let i = 1; i < sortedBeats.length; i++) {
        const d = sortedBeats[i] - sortedBeats[i - 1];
        if (d > 0.15 && d < 2.0) diffs.push(d);
      }
      if (diffs.length > 0) {
        diffs.sort((a, b) => a - b);
        beatIOI = diffs[Math.floor(diffs.length / 2)];
      }
    }
    effectiveTol = Math.min(0.42, Math.max(0.18, beatIOI * 0.45));
  }

  const sortedDownbeats = (downbeats || []).filter(b => Number.isFinite(b)).slice().sort((a, b) => a - b);

  const findClosestBeat = (targetTime: number): number => {
    let closest = targetTime;
    let minDiff = effectiveTol!;
    for (const b of sortedBeats) {
      const diff = Math.abs(b - targetTime);
      if (diff < minDiff) {
        minDiff = diff;
        closest = b;
      }
    }

    // Bias toward measure downbeats (beat 1) when a downbeat is within tolerance and within 140ms of the closest beat
    if (sortedDownbeats.length > 0) {
      let bestDb = closest;
      let minDbDiff = effectiveTol!;
      for (const db of sortedDownbeats) {
        const diff = Math.abs(db - targetTime);
        if (diff < minDbDiff) {
          minDbDiff = diff;
          bestDb = db;
        }
      }
      if (minDbDiff <= effectiveTol! && minDbDiff <= minDiff + 0.14) {
        return bestDb;
      }
    }

    return closest;
  };

  const aligned = segments.map(s => ({ ...s }));
  for (let i = 0; i < aligned.length; i++) {
    if (i === 0) {
      aligned[i].startTime = Math.max(0, aligned[i].startTime === 0 ? 0 : aligned[i].startTime);
    } else {
      aligned[i].startTime = aligned[i - 1].endTime;
    }

    if (i < aligned.length - 1) {
      const snapped = findClosestBeat(aligned[i].endTime);
      // Never allow snapping backward past current segment's startTime or forward past next segment's endTime
      const minAllowed = aligned[i].startTime + 0.12;
      const maxAllowed = aligned[i + 1].endTime - 0.12;
      if (snapped >= minAllowed && snapped <= maxAllowed) {
        aligned[i].endTime = Number(snapped.toFixed(3));
      } else {
        aligned[i].endTime = Number(Math.max(aligned[i].startTime, aligned[i].endTime).toFixed(3));
      }
    }
  }

  // Drop degenerate segments and merge any consecutive duplicates that emerged
  const cleaned: ChordSegment[] = [];
  for (const seg of aligned) {
    if (seg.endTime <= seg.startTime + 0.05) continue;
    if (cleaned.length > 0 && cleaned[cleaned.length - 1].chord === seg.chord) {
      cleaned[cleaned.length - 1].endTime = seg.endTime;
    } else {
      cleaned.push(seg);
    }
  }

  return cleaned.length > 0 ? cleaned : aligned;
}

/**
 * Detects chord progression from a temporal sequence of windowed chromagrams.
 * Uses Key-Weighted, Metric-Aware Viterbi smoothing and dual-band slash-chord detection.
 */
export function detectChordsFromChromagram(
  windowedChroma: WindowedChroma[],
  recognizer: ChordRecognizer = defaultChordRecognizer,
  beats?: number[],
  options: {
    keyContext?: KeyContext;
    enableViterbi?: boolean;
    enableSlashChords?: boolean;
    minDurationSec?: number;
    detectedTempo?: number;
    downbeats?: number[];
    meter?: string;
  } = {}
): ChordSegment[] {
  if (windowedChroma.length === 0) return [];

  const useViterbi = options.enableViterbi ?? (recognizer === defaultChordRecognizer);

  let smoothed: ChordSegment[];
  if (useViterbi && recognizer === defaultChordRecognizer) {
    smoothed = recognizeChordsWithViterbi(windowedChroma, {
      keyContext: options.keyContext,
      enableSlashChords: options.enableSlashChords ?? true,
      minDurationSec: options.minDurationSec,
      detectedTempo: options.detectedTempo,
      beats,
      downbeats: options.downbeats,
      meter: options.meter
    });
  } else if (useViterbi) {
    const rawFrames: RawChordFrame[] = windowedChroma.map(w => {
      const vec = w.midChroma && w.midChroma.some(v => v > 0.05) ? w.midChroma : w.chroma;
      const res = recognizer.recognize(vec);
      return {
        startTime: w.startTime,
        endTime: w.endTime,
        chord: res.chord,
        confidence: res.confidence,
        bassEstimate: w.bassEstimate,
        midChroma: w.midChroma,
        highChroma: w.highChroma,
        lowestMidi: w.lowestMidi,
        centroidMidi: w.centroidMidi
      };
    });
    smoothed = smoothChordsWithViterbi(rawFrames, {
      keyContext: options.keyContext,
      enableSlashChords: options.enableSlashChords ?? true,
      minDurationSec: options.minDurationSec,
      detectedTempo: options.detectedTempo,
      beats,
      downbeats: options.downbeats,
      meter: options.meter
    });
  } else {
    const windowPredictions = windowedChroma.map(w => {
      const res = recognizer.recognize(w.chroma);
      return {
        startTime: w.startTime,
        endTime: w.endTime,
        chord: res.chord,
        confidence: res.confidence
      };
    });
    smoothed = smoothChordWindows(windowPredictions, options.minDurationSec ?? 0.75);
  }

  const aligned = alignChordsToBeats(smoothed, beats, undefined, options.downbeats);
  return enrichSegmentsWithVoicingContext(aligned, windowedChroma);
}

/**
 * Analyzes chords for an AudioBuffer. Uses beat-synchronous triple-band chromagrams
 * when >= 4 beats are provided, or overlapping 1.5s windows otherwise, followed by
 * Key-Weighted, Metric-Aware Viterbi smoothing and slash-chord stabilization.
 */
export function analyzeChordsDSP(
  audioBuffer: AudioBuffer,
  options: {
    beats?: number[];
    downbeats?: number[];
    meter?: string;
    detectedTempo?: number;
    windowDurationSec?: number;
    hopDurationSec?: number;
    recognizer?: ChordRecognizer;
    keyContext?: KeyContext;
    enableViterbi?: boolean;
    enableSlashChords?: boolean;
    minDurationSec?: number;
  } = {}
): ChordSegment[] {
  const channelData = extractMonoChannelData(audioBuffer);
  const sampleRate = audioBuffer.sampleRate;

  const windowedChroma =
    options.beats && options.beats.length >= 4 && !options.windowDurationSec
      ? computeBeatSynchronousChromagrams(channelData, sampleRate, options.beats, {
          downbeats: options.downbeats,
          suppressOnsets: true
        })
      : computeWindowedChromagrams(channelData, sampleRate, {
          windowDurationSec: options.windowDurationSec ?? 1.5,
          hopDurationSec: options.hopDurationSec ?? 0.75,
          dualBand: true,
          tripleBand: true,
          suppressOnsets: true
        });

  return detectChordsFromChromagram(
    windowedChroma,
    options.recognizer || defaultChordRecognizer,
    options.beats,
    {
      keyContext: options.keyContext,
      enableViterbi: options.enableViterbi,
      enableSlashChords: options.enableSlashChords,
      minDurationSec: options.minDurationSec,
      detectedTempo: options.detectedTempo,
      downbeats: options.downbeats,
      meter: options.meter
    }
  );
}

/**
 * Exports chord progression sequence to clean, formatted JSON.
 */
export function exportChordsToJSON(chords: ChordSegment[], songTitle?: string): string {
  const exportPayload = {
    title: songTitle || 'Progresión de Acordes',
    totalSegments: chords.length,
    exportedAt: new Date().toISOString(),
    segments: chords.map(c => ({
      chord: c.chord,
      startTime: Number(c.startTime.toFixed(3)),
      endTime: Number(c.endTime.toFixed(3)),
      duration: Number((c.endTime - c.startTime).toFixed(3)),
      confidence: Number((c.confidence ?? 1).toFixed(2))
    }))
  };
  return JSON.stringify(exportPayload, null, 2);
}

/**
 * Exports chord progression sequence to CSV format.
 */
export function exportChordsToCSV(chords: ChordSegment[]): string {
  const headers = 'chord,start_time,end_time,duration_seconds,confidence\n';
  const rows = chords.map(c => {
    const dur = (c.endTime - c.startTime).toFixed(3);
    return `${c.chord},${c.startTime.toFixed(3)},${c.endTime.toFixed(3)},${dur},${(c.confidence ?? 1).toFixed(2)}`;
  }).join('\n');
  return headers + rows;
}

/**
 * Triggers a browser file download of the exported chord progression.
 */
export function downloadChordExport(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Extracts a deduplicated and sanitized chord sequence (ignoring consecutive duplicates and 'N.C.').
 */
export function getCleanChordSequence(
  chords: (ChordSegment | { timestamp?: string; seconds?: number; chord?: string; [key: string]: unknown } | string)[]
): string[] {
  const seq: string[] = [];
  for (const item of chords) {
    const chordName = typeof item === 'string' ? item.trim() : (item.chord ? String(item.chord).trim() : '');
    if (!chordName || chordName === 'N.C.') continue;
    if (seq.length === 0 || seq[seq.length - 1] !== chordName) {
      seq.push(chordName);
    }
  }
  return seq;
}

export { insertChordsIntoSyllables };
export type { InsertChordsOptions };

/**
 * Automatically integrates detected musical chords into the song's lyrics editor text
 * positioned at the corresponding syllables according to audio analysis.
 */
export function insertChordsIntoLyrics(
  currentLyrics: string,
  detectedChords: (ChordSegment | string)[],
  options?: InsertChordsOptions
): string {
  return insertChordsIntoSyllables(currentLyrics, detectedChords, options);
}
