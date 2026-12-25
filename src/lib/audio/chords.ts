import {
  PITCH_CLASSES,
  BassPitchEstimate,
  WindowedChroma,
  computeWindowedChromagrams,
  computeBeatSynchronousChromagrams
} from './chroma';
import { extractMonoChannelData } from './bufferUtils';
import { insertChordsIntoSyllables, InsertChordsOptions } from '../lyrics/lyricsChordIntegration';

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
  | 'dim'
  | 'm7b5'
  | 'aug';

export interface ChordTemplate {
  chord: string;
  rootIndex: number;
  type: ChordType;
  vector: Float32Array;
}

export interface KeyContext {
  /** Key root name, e.g. 'C', 'Am', 'F#', 'Bb' */
  key: string;
  /** Scale mode */
  scale: 'major' | 'minor';
  /** Key detection confidence 0..1 */
  confidence?: number;
}

export interface ViterbiOptions {
  keyContext?: KeyContext;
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
  return { tonicIndex, scale, confidence };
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
  } else if (suffix === 'sus2') {
    type = 'sus2';
    intervals = [0, 2, 7];
  } else if (suffix === 'sus4' || suffix === 'sus') {
    type = 'sus4';
    intervals = [0, 5, 7];
  } else if (suffix === 'dim') {
    type = 'dim';
    intervals = [0, 3, 6];
  } else if (suffix === 'm7b5' || suffix === 'ø') {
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
 * Builds standard 12-semitone pitch-class templates for:
 * 1. Major Triads: Root (1.0), Major 3rd (0.85), Perfect 5th (0.75)
 * 2. Minor Triads: Root (1.0), Minor 3rd (0.85), Perfect 5th (0.75)
 * 3. Power Chords (5): Root (1.0), Perfect 5th (0.85)
 * 4. Dominant 7th (7): Root (1.0), Major 3rd (0.85), Perfect 5th (0.70), Minor 7th (0.80)
 * 5. Major 7th (maj7): Root (1.0), Major 3rd (0.85), Perfect 5th (0.70), Major 7th (0.80)
 * 6. Minor 7th (m7): Root (1.0), Minor 3rd (0.85), Perfect 5th (0.70), Minor 7th (0.80)
 * 7. Suspended 2nd (sus2): Root (1.0), Major 2nd (0.85), Perfect 5th (0.75)
 * 8. Suspended 4th (sus4): Root (1.0), Perfect 4th (0.85), Perfect 5th (0.75)
 * 9. Diminished Triad (dim): Root (1.0), Minor 3rd (0.85), Diminished 5th (0.80)
 * 10. Half-Diminished 7th (m7b5): Root (1.0), Minor 3rd (0.85), Diminished 5th (0.75), Minor 7th (0.80)
 * 11. Augmented Triad (aug): Root (1.0), Major 3rd (0.85), Augmented 5th (0.80)
 */
export function buildAllChordTemplates(): ChordTemplate[] {
  const templates: ChordTemplate[] = [];

  for (let r = 0; r < 12; r++) {
    const rootName = PITCH_CLASSES[r];

    // 1. Major Triad (e.g. C = C, E, G)
    const maj = new Float32Array(12);
    maj[r] = 1.0;
    maj[(r + 4) % 12] = 0.85;
    maj[(r + 7) % 12] = 0.75;
    templates.push({
      chord: rootName,
      rootIndex: r,
      type: 'major',
      vector: maj
    });

    // 2. Minor Triad (e.g. Cm = C, Eb/D#, G)
    const min = new Float32Array(12);
    min[r] = 1.0;
    min[(r + 3) % 12] = 0.85;
    min[(r + 7) % 12] = 0.75;
    templates.push({
      chord: `${rootName}m`,
      rootIndex: r,
      type: 'minor',
      vector: min
    });

    // 3. Power Chord (Fifth chord, e.g. C5 = C, G)
    const p5 = new Float32Array(12);
    p5[r] = 1.0;
    p5[(r + 7) % 12] = 0.85;
    templates.push({
      chord: `${rootName}5`,
      rootIndex: r,
      type: 'power',
      vector: p5
    });

    // 4. Dominant 7th (e.g. C7 = C, E, G, Bb/A#)
    const d7 = new Float32Array(12);
    d7[r] = 1.0;
    d7[(r + 4) % 12] = 0.85;
    d7[(r + 7) % 12] = 0.70;
    d7[(r + 10) % 12] = 0.80;
    templates.push({
      chord: `${rootName}7`,
      rootIndex: r,
      type: 'dom7',
      vector: d7
    });

    // 5. Major 7th (e.g. Cmaj7 = C, E, G, B)
    const maj7 = new Float32Array(12);
    maj7[r] = 1.0;
    maj7[(r + 4) % 12] = 0.85;
    maj7[(r + 7) % 12] = 0.70;
    maj7[(r + 11) % 12] = 0.80;
    templates.push({
      chord: `${rootName}maj7`,
      rootIndex: r,
      type: 'maj7',
      vector: maj7
    });

    // 6. Minor 7th (e.g. Cm7 = C, Eb, G, Bb/A#)
    const m7 = new Float32Array(12);
    m7[r] = 1.0;
    m7[(r + 3) % 12] = 0.85;
    m7[(r + 7) % 12] = 0.70;
    m7[(r + 10) % 12] = 0.80;
    templates.push({
      chord: `${rootName}m7`,
      rootIndex: r,
      type: 'min7',
      vector: m7
    });

    // 7. Suspended 2nd (e.g. Csus2 = C, D, G)
    const sus2 = new Float32Array(12);
    sus2[r] = 1.0;
    sus2[(r + 2) % 12] = 0.85;
    sus2[(r + 7) % 12] = 0.75;
    templates.push({
      chord: `${rootName}sus2`,
      rootIndex: r,
      type: 'sus2',
      vector: sus2
    });

    // 8. Suspended 4th (e.g. Csus4 = C, F, G)
    const sus4 = new Float32Array(12);
    sus4[r] = 1.0;
    sus4[(r + 5) % 12] = 0.85;
    sus4[(r + 7) % 12] = 0.75;
    templates.push({
      chord: `${rootName}sus4`,
      rootIndex: r,
      type: 'sus4',
      vector: sus4
    });

    // 9. Diminished Triad (e.g. Cdim = C, Eb, Gb/F#)
    const dim = new Float32Array(12);
    dim[r] = 1.0;
    dim[(r + 3) % 12] = 0.85;
    dim[(r + 6) % 12] = 0.80;
    templates.push({
      chord: `${rootName}dim`,
      rootIndex: r,
      type: 'dim',
      vector: dim
    });

    // 10. Half-Diminished 7th / m7b5 (e.g. Cm7b5 = C, Eb, Gb, Bb)
    const m7b5 = new Float32Array(12);
    m7b5[r] = 1.0;
    m7b5[(r + 3) % 12] = 0.85;
    m7b5[(r + 6) % 12] = 0.75;
    m7b5[(r + 10) % 12] = 0.80;
    templates.push({
      chord: `${rootName}m7b5`,
      rootIndex: r,
      type: 'm7b5',
      vector: m7b5
    });

    // 11. Augmented Triad (e.g. Caug = C, E, G#/Ab)
    const aug = new Float32Array(12);
    aug[r] = 1.0;
    aug[(r + 4) % 12] = 0.85;
    aug[(r + 8) % 12] = 0.80;
    templates.push({
      chord: `${rootName}aug`,
      rootIndex: r,
      type: 'aug',
      vector: aug
    });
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
 * Initial template-based heuristic chord recognizer
 */
export class TemplateChordRecognizer implements ChordRecognizer {
  private templates: ChordTemplate[];

  constructor(customTemplates?: ChordTemplate[]) {
    this.templates = customTemplates || buildTriadAndPowerTemplates();
  }

  recognize(chroma: number[] | Float32Array): { chord: string; confidence: number } {
    let bestChord = 'C';
    let bestScore = -1;

    for (const t of this.templates) {
      const score = cosineSimilarity(chroma, t.vector);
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

  const isMajorFamily = type === 'major' || type === 'maj7' || type === 'dom7' || type === 'sus2' || type === 'sus4' || type === 'power';
  const isMinorFamily = type === 'minor' || type === 'min7' || type === 'sus2' || type === 'sus4' || type === 'power';

  if (parsedKey.scale === 'major') {
    // I (Tonic)
    if (degree === 0 && (type === 'major' || type === 'maj7' || type === 'sus2' || type === 'sus4' || type === 'power')) {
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
    if (degree === 11 && (type === 'dim' || type === 'm7b5')) {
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
    if (degree === 2 && (type === 'dim' || type === 'm7b5' || isMinorFamily)) {
      return 0.25 * strength;
    }
    // Common borrowed chords in Minor: IV (5 major - Dorian), I (0 major - Picardy/secondary), bII (1 major - Neapolitan)
    if (
      (degree === 5 && isMajorFamily) ||
      (degree === 0 && type === 'major') ||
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
    // Same root quality refinement (e.g. G -> G7 or Am -> Am7)
    bonus += 0.30;
  }

  // Shared pitch classes bonus
  const sharedNotes = countBits(maskA & maskB);
  bonus += Math.min(0.25, sharedNotes * 0.08);

  return bonus;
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
      return 0.02;
    case 'sus2':
    case 'sus4':
      return -0.24;
    case 'power':
      return -0.35;
    case 'dim':
    case 'm7b5':
      return isDiatonicDim ? -0.10 : -0.62;
    case 'aug':
      return -0.65;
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
      const requiredConfidence = bassEstimate.band === 'low-mid' ? 0.52 : 0.42;
      if (bassEstimate.confidence >= requiredConfidence) {
        return `${parsed.baseChord}/${bassEstimate.pitchName}`;
      }
    } else if (isCommonPedalOrWalking) {
      const requiredConfidence = bassEstimate.band === 'low-mid' ? 0.56 : 0.46;
      if (bassEstimate.confidence >= requiredConfidence) {
        return `${parsed.baseChord}/${bassEstimate.pitchName}`;
      }
    } else if (isDiatonicBass) {
      const requiredConfidence = bassEstimate.band === 'low-mid' ? 0.64 : 0.56;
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
      minDurationSec = options.minDurationSec ?? Math.min(1.5, Math.max(1.0, beatSec * 1.4));
      switchPenalty =
        options.switchPenalty ??
        Math.max(3.6, Math.min(6.4, 3.8 * Math.pow(0.5 / Math.max(0.05, hopDurationSec), 0.30)));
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

  // Precompute base harmonic affinity matrix; scale penalty per frame with metric weights
  const affinityMatrix = new Float64Array(N * N);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      if (i !== j) {
        affinityMatrix[i * N + j] = computeHarmonicAffinity(
          stateMeta[i].rootIndex,
          stateMeta[i].pitchMask,
          stateMeta[j].rootIndex,
          stateMeta[j].pitchMask
        );
      }
    }
  }

  const metricMultipliers = computeMetricTransitionMultipliers(
    rawFrames.map(f => f.startTime),
    options.beats,
    options.downbeats,
    options.meter
  );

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

  // Initialization (t = 0)
  computeFrameLogEmission(rawFrames[0], frameEmission);
  for (let s = 0; s < N; s++) {
    const score = frameEmission[s] + stateMeta[s].keyPrior;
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
    const rowOffset = t * N;
    const effectivePenalty = switchPenalty * (metricMultipliers ? metricMultipliers[t] : 1.0);

    for (let j = 0; j < N; j++) {
      let bestVal = -Infinity;
      let bestPrev = 0;
      for (let i = 0; i < N; i++) {
        const transCost = i === j ? 0 : -effectivePenalty + affinityMatrix[i * N + j];
        const candidate = prevDp[i] + transCost;
        if (candidate > bestVal) {
          bestVal = candidate;
          bestPrev = i;
        }
      }
      const localPrior = frameEmission[j] + stateMeta[j].keyPrior;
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
      minDurationSec = options.minDurationSec ?? Math.min(1.5, Math.max(1.0, beatSec * 1.4));
      switchPenalty = options.switchPenalty ?? 3.6;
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

  // Precompute harmonic affinity matrix
  const affinityMatrix = new Float64Array(N * N);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      if (i !== j) {
        affinityMatrix[i * N + j] = computeHarmonicAffinity(
          stateMeta[i].rootIndex,
          stateMeta[i].pitchMask,
          stateMeta[j].rootIndex,
          stateMeta[j].pitchMask
        );
      }
    }
  }

  const metricMultipliers = computeMetricTransitionMultipliers(
    windowedChroma.map(w => w.startTime),
    options.beats,
    options.downbeats,
    options.meter
  );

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
      let sim = cosineSimilarity(vec, templates[s].vector);
      if (hasHighChroma && w.highChroma) {
        const highSim = cosineSimilarity(w.highChroma, templates[s].vector);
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

  // Initialization (t = 0)
  computeEmissions(0);
  for (let s = 0; s < N; s++) {
    const score = logEmission[s] + stateMeta[s].keyPrior;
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
    const rowOffset = t * N;
    const effectivePenalty = switchPenalty * (metricMultipliers ? metricMultipliers[t] : 1.0);

    for (let j = 0; j < N; j++) {
      let bestVal = -Infinity;
      let bestPrev = 0;
      for (let i = 0; i < N; i++) {
        const transCost = i === j ? 0 : -effectivePenalty + affinityMatrix[i * N + j];
        const candidate = prevDp[i] + transCost;
        if (candidate > bestVal) {
          bestVal = candidate;
          bestPrev = i;
        }
      }
      const localPrior = logEmission[j] + stateMeta[j].keyPrior;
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
  const minSlashDurationSec = options.minSlashDurationSec ?? Math.max(minDurationSec, Math.min(1.15, beatSec * 1.45));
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
