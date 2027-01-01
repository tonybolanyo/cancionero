/**
 * Musical Structure Detection via Self-Similarity Matrix (SSM)
 *
 * Uses windowed dual-band chromagrams (harmonic profile) and RMS energy (dynamic profile)
 * to compute a time-lag smoothed Self-Similarity Matrix, detect structural boundaries via
 * Foote's Gaussian-tapered Checkerboard Kernel novelty curve, cluster repeated harmonic/dynamic
 * blocks, and label sections: Intro, Estrofa, Estribillo, Puente, Instrumental, Outro.
 */

import type { WindowedChroma } from './chroma';

export type MusicalSectionType =
  | 'Intro'
  | 'Estrofa'
  | 'Estribillo'
  | 'Puente'
  | 'Instrumental'
  | 'Outro';

export interface MusicalSection {
  id: string;
  type: MusicalSectionType;
  label: string;
  startTime: number;
  endTime: number;
  confidence: number;
  avgRms: number;
  repetitionGroup?: number;
  isVocal?: boolean;
}

export interface StructureAnalysisOptions {
  beats?: number[];
  downbeats?: number[];
  chords?: { startTime: number; endTime: number; chord: string }[];
  duration?: number;
  /** Minimum section length in seconds (default: 6.5s for full tracks, scaled for short clips) */
  minSectionDurationSec?: number;
  /** Similarity threshold [0..1] for grouping repeated harmonic/dynamic blocks (default: 0.78) */
  similarityThreshold?: number;
  /** Optional raw or chorded lyrics with Markdown headers or blank-line stanzas to guide boundaries and labels */
  lyrics?: string;
  /** Optional timestamped LRC content to anchor sections to actual vocal entrances, instrumental breaks, and repeated stanzas */
  lrc?: string;
}

export interface LyricsStructureBlock {
  type: MusicalSectionType;
  label: string;
  hasExplicitHeader: boolean;
  startLineIndex: number;
  endLineIndex: number;
  lineCount: number;
  weight: number;
  normalizedText: string;
  repetitionGroup: number;
}

export interface StructureAnalysisResult {
  sections: MusicalSection[];
  noveltyCurve: { time: number; value: number }[];
  boundaries: number[];
  algorithm: string;
}

interface NormalizedFrame {
  startTime: number;
  endTime: number;
  midTime: number;
  chroma: Float32Array;
  normRms: number;
  rawRms: number;
}

function l2Normalize12(vec: number[]): Float32Array {
  const out = new Float32Array(12);
  let sumSq = 0;
  for (let i = 0; i < 12; i++) {
    const v = vec[i] || 0;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm > 1e-9) {
    for (let i = 0; i < 12; i++) {
      out[i] = (vec[i] || 0) / norm;
    }
  }
  return out;
}

function selectHarmonicVector(w: WindowedChroma): number[] {
  if (w.midChroma && w.midChroma.length === 12) {
    let maxMid = 0;
    for (let i = 0; i < 12; i++) {
      if (w.midChroma[i] > maxMid) maxMid = w.midChroma[i];
    }
    if (maxMid > 0.05) return w.midChroma;
  }
  return w.chroma;
}

function cosineDotUnit(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < 12; i++) {
    dot += a[i] * b[i];
  }
  return Math.max(0, Math.min(1, dot));
}

/**
 * Downsamples/pools long WindowedChroma sequences to at most maxFrames
 * so the N x N Self-Similarity Matrix stays O(1) fast (< 2ms).
 */
function prepareNormalizedFrames(
  windowedChroma: WindowedChroma[],
  maxFrames: number = 240
): NormalizedFrame[] {
  if (windowedChroma.length === 0) return [];

  const step = Math.max(1, Math.ceil(windowedChroma.length / maxFrames));
  const rawList: {
    startTime: number;
    endTime: number;
    chromaSum: number[];
    rmsSum: number;
    count: number;
  }[] = [];

  for (let i = 0; i < windowedChroma.length; i += step) {
    const endIdx = Math.min(windowedChroma.length, i + step);
    const chromaSum = new Array<number>(12).fill(0);
    let rmsSum = 0;
    let count = 0;

    for (let k = i; k < endIdx; k++) {
      const vec = selectHarmonicVector(windowedChroma[k]);
      for (let p = 0; p < 12; p++) {
        chromaSum[p] += vec[p] || 0;
      }
      const rms = typeof windowedChroma[k].rmsEnergy === 'number'
        ? windowedChroma[k].rmsEnergy!
        : Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0) / 12);
      rmsSum += rms;
      count++;
    }

    const startTime = windowedChroma[i].startTime;
    const endTime = windowedChroma[endIdx - 1].endTime;
    rawList.push({
      startTime,
      endTime,
      chromaSum,
      rmsSum,
      count
    });
  }

  // Compute 95th percentile RMS for robust normalization against isolated spikes
  const rmsValues = rawList.map(r => r.rmsSum / Math.max(1, r.count));
  const sortedRms = [...rmsValues].sort((a, b) => a - b);
  const refRms = sortedRms[Math.min(sortedRms.length - 1, Math.floor(sortedRms.length * 0.95))] || 1e-6;
  const safeRef = Math.max(refRms, 1e-6);

  return rawList.map((item, idx) => {
    const avgChroma = item.chromaSum.map(v => v / Math.max(1, item.count));
    const rawRms = rmsValues[idx];
    return {
      startTime: item.startTime,
      endTime: item.endTime,
      midTime: (item.startTime + item.endTime) * 0.5,
      chroma: l2Normalize12(avgChroma),
      normRms: Math.min(1, rawRms / safeRef),
      rawRms
    };
  });
}

/**
 * Computes the N x N Self-Similarity Matrix (SSM) combining smoothed harmonic cosine similarity
 * and dynamic RMS similarity, then applies diagonal path-enhancement smoothing.
 */
export function computeSelfSimilarityMatrix(
  frames: NormalizedFrame[],
  textureRadiusFrames: number = 0
): Float32Array {
  const N = frames.length;
  const ssm = new Float32Array(N * N);
  if (N === 0) return ssm;

  // Apply short Gaussian texture pooling to chroma vectors when requested so
  // multi-chord section palettes (e.g. 4-bar chord loops) don't fracture at every chord change.
  let chromaForSsm: Float32Array[];
  if (textureRadiusFrames > 0 && N >= 12) {
    const sigma = Math.max(0.9, textureRadiusFrames * 0.65);
    chromaForSsm = frames.map((_, i) => {
      const acc = new Float32Array(12);
      for (let d = -textureRadiusFrames; d <= textureRadiusFrames; d++) {
        const k = Math.max(0, Math.min(N - 1, i + d));
        const w = Math.exp(-(d * d) / (2 * sigma * sigma));
        for (let p = 0; p < 12; p++) {
          acc[p] += frames[k].chroma[p] * w;
        }
      }
      let sumSq = 0;
      for (let p = 0; p < 12; p++) sumSq += acc[p] * acc[p];
      const norm = Math.sqrt(sumSq) || 1;
      for (let p = 0; p < 12; p++) acc[p] /= norm;
      return acc;
    });
  } else {
    chromaForSsm = frames.map(f => f.chroma);
  }

  for (let i = 0; i < N; i++) {
    ssm[i * N + i] = 1.0;
    for (let j = i + 1; j < N; j++) {
      const harmSim = cosineDotUnit(chromaForSsm[i], chromaForSsm[j]);
      const dynSim = 1.0 - Math.abs(frames[i].normRms - frames[j].normRms);
      const sim = 0.58 * harmSim + 0.42 * dynSim;
      ssm[i * N + j] = sim;
      ssm[j * N + i] = sim;
    }
  }

  // Diagonal smoothing enhances repeating progressions (Foote / Müller MIR standard)
  const lagRadius = N >= 16 ? 2 : N >= 8 ? 1 : 0;
  if (lagRadius === 0) return ssm;

  const smoothed = new Float32Array(N * N);
  for (let i = 0; i < N; i++) {
    for (let j = i; j < N; j++) {
      let sum = 0;
      let count = 0;
      for (let d = -lagRadius; d <= lagRadius; d++) {
        const ii = i + d;
        const jj = j + d;
        if (ii >= 0 && ii < N && jj >= 0 && jj < N) {
          sum += ssm[ii * N + jj];
          count++;
        }
      }
      const val = count > 0 ? sum / count : ssm[i * N + j];
      smoothed[i * N + j] = val;
      smoothed[j * N + i] = val;
    }
  }

  return smoothed;
}

/**
 * Computes Foote's Checkerboard Kernel novelty curve along the SSM main diagonal.
 * Peaks in the novelty curve correspond to structural transitions between musical blocks.
 */
export function computeCheckerboardNovelty(
  ssm: Float32Array,
  N: number,
  kernelHalfWidth: number
): number[] {
  const novelty = new Array<number>(N).fill(0);
  if (N < 4 || kernelHalfWidth < 1) return novelty;

  const M = Math.min(kernelHalfWidth, Math.floor((N - 1) / 2));
  if (M < 1) return novelty;

  const size = 2 * M;
  const sigma = Math.max(1.0, M * 0.55);
  const kernel = new Float32Array(size * size);

  // Build centered Gaussian-tapered checkerboard kernel:
  // [-M .. -1] x [-M .. -1] -> +1, [0 .. M-1] x [0 .. M-1] -> +1, off-diagonals -> -1
  let posSum = 0;
  for (let r = 0; r < size; r++) {
    const u = r - M + 0.5;
    for (let c = 0; c < size; c++) {
      const v = c - M + 0.5;
      const gauss = Math.exp(-(u * u + v * v) / (2 * sigma * sigma));
      const sign = (u < 0 && v < 0) || (u > 0 && v > 0) ? 1 : -1;
      const val = sign * gauss;
      kernel[r * size + c] = val;
      if (val > 0) posSum += val;
    }
  }

  const minHalfWidth = Math.max(2, Math.floor(M * 0.55));
  let maxNov = 0;

  for (let idx = minHalfWidth; idx <= N - minHalfWidth; idx++) {
    const effM = Math.min(M, idx, N - idx);
    let score = 0;
    let posWeight = 0;

    if (effM === M) {
      for (let r = 0; r < size; r++) {
        const i = idx - M + r;
        for (let c = 0; c < size; c++) {
          const j = idx - M + c;
          const kVal = kernel[r * size + c];
          score += kVal * ssm[i * N + j];
        }
      }
      posWeight = posSum;
    } else {
      const effSigma = Math.max(1.0, effM * 0.55);
      const effSize = 2 * effM;
      for (let r = 0; r < effSize; r++) {
        const u = r - effM + 0.5;
        const i = idx - effM + r;
        for (let c = 0; c < effSize; c++) {
          const v = c - effM + 0.5;
          const j = idx - effM + c;
          const gauss = Math.exp(-(u * u + v * v) / (2 * effSigma * effSigma));
          const sign = (u < 0 && v < 0) || (u > 0 && v > 0) ? 1 : -1;
          const kVal = sign * gauss;
          score += kVal * ssm[i * N + j];
          if (kVal > 0) posWeight += kVal;
        }
      }
    }

    const edgeScale = effM < M ? Math.pow(effM / M, 1.8) : 1.0;
    const nov = posWeight > 0 ? Math.max(0, (score / posWeight) * edgeScale) : 0;
    if (idx < N) {
      novelty[idx] = nov;
      if (nov > maxNov) maxNov = nov;
    }
  }

  if (maxNov > 1e-6) {
    for (let i = 0; i < N; i++) {
      novelty[i] = Number((novelty[i] / maxNov).toFixed(4));
    }
  }

  return novelty;
}

/**
 * Also computes local frame-to-frame contrast (chroma + RMS jump) to detect sharp
 * boundaries near song edges where the checkerboard kernel doesn't fully fit.
 */
function computeEdgeContrast(frames: NormalizedFrame[], idx: number, window: number = 2): number {
  const N = frames.length;
  if (idx <= 0 || idx >= N) return 0;

  const leftStart = Math.max(0, idx - window);
  const rightEnd = Math.min(N, idx + window);

  const leftChroma = new Array<number>(12).fill(0);
  let leftRms = 0;
  let leftCount = 0;
  for (let i = leftStart; i < idx; i++) {
    for (let p = 0; p < 12; p++) leftChroma[p] += frames[i].chroma[p];
    leftRms += frames[i].normRms;
    leftCount++;
  }

  const rightChroma = new Array<number>(12).fill(0);
  let rightRms = 0;
  let rightCount = 0;
  for (let i = idx; i < rightEnd; i++) {
    for (let p = 0; p < 12; p++) rightChroma[p] += frames[i].chroma[p];
    rightRms += frames[i].normRms;
    rightCount++;
  }

  if (leftCount === 0 || rightCount === 0) return 0;

  const cL = l2Normalize12(leftChroma);
  const cR = l2Normalize12(rightChroma);
  const harmDiff = 1.0 - cosineDotUnit(cL, cR);
  const rmsDiff = Math.abs(leftRms / leftCount - rightRms / rightCount);
  return 0.72 * harmDiff + 0.28 * rmsDiff;
}

function snapTimeToGrid(
  time: number,
  downbeats?: number[],
  beats?: number[],
  downbeatTol: number = 1.25,
  beatTol: number = 0.6
): number {
  if (downbeats && downbeats.length > 0) {
    let best = time;
    let bestDist = downbeatTol;
    for (const db of downbeats) {
      const dist = Math.abs(db - time);
      if (dist < bestDist) {
        bestDist = dist;
        best = db;
      }
    }
    if (bestDist < downbeatTol) return best;
  }

  if (beats && beats.length > 0) {
    let best = time;
    let bestDist = beatTol;
    for (const b of beats) {
      const dist = Math.abs(b - time);
      if (dist < bestDist) {
        bestDist = dist;
        best = b;
      }
    }
    if (bestDist < beatTol) return best;
  }

  return time;
}

interface SegmentProfile {
  startFrame: number;
  endFrame: number;
  startTime: number;
  endTime: number;
  meanChroma: Float32Array;
  trajectory: Float32Array[]; // 8-step temporal chroma profile to capture progression order
  avgRms: number;
  peakRms: number;
  chordChangeDensity: number;
}

function buildSegmentProfile(
  frames: NormalizedFrame[],
  startFrame: number,
  endFrame: number,
  startTime: number,
  endTime: number,
  chords?: { startTime: number; endTime: number; chord: string }[]
): SegmentProfile {
  const meanAcc = new Array<number>(12).fill(0);
  let rmsSum = 0;
  let peakRms = 0;
  const count = Math.max(1, endFrame - startFrame);

  for (let i = startFrame; i < endFrame; i++) {
    for (let p = 0; p < 12; p++) {
      meanAcc[p] += frames[i].chroma[p];
    }
    rmsSum += frames[i].normRms;
    if (frames[i].normRms > peakRms) peakRms = frames[i].normRms;
  }

  // 8-step temporal trajectory captures harmonic progression direction (e.g. C-G-Am-F vs F-C-G-Am)
  const steps = 8;
  const trajectory: Float32Array[] = [];
  for (let s = 0; s < steps; s++) {
    const fStart = startFrame + Math.floor((s / steps) * count);
    const fEnd = Math.max(fStart + 1, startFrame + Math.floor(((s + 1) / steps) * count));
    const stepAcc = new Array<number>(12).fill(0);
    for (let i = fStart; i < Math.min(endFrame, fEnd); i++) {
      for (let p = 0; p < 12; p++) {
        stepAcc[p] += frames[i].chroma[p];
      }
    }
    trajectory.push(l2Normalize12(stepAcc));
  }

  let chordChanges = 0;
  if (chords && chords.length > 0) {
    const segChords = chords.filter(c => c.endTime > startTime && c.startTime < endTime);
    for (let i = 1; i < segChords.length; i++) {
      if (segChords[i].chord !== segChords[i - 1].chord) chordChanges++;
    }
  }
  const dur = Math.max(1, endTime - startTime);

  return {
    startFrame,
    endFrame,
    startTime,
    endTime,
    meanChroma: l2Normalize12(meanAcc),
    trajectory,
    avgRms: rmsSum / count,
    peakRms,
    chordChangeDensity: chordChanges / dur
  };
}

function computeSegmentSimilarity(a: SegmentProfile, b: SegmentProfile): number {
  const meanHarmSim = cosineDotUnit(a.meanChroma, b.meanChroma);

  const steps = Math.min(a.trajectory.length, b.trajectory.length);
  let bestTrajSim = 0;
  for (let shift = -1; shift <= 1; shift++) {
    let trajSum = 0;
    let count = 0;
    for (let s = 0; s < steps; s++) {
      const sb = s + shift;
      if (sb < 0 || sb >= steps) continue;
      trajSum += cosineDotUnit(a.trajectory[s], b.trajectory[sb]);
      count++;
    }
    if (count > 0) {
      const avg = (trajSum / count) * (shift === 0 ? 1.0 : 0.97);
      if (avg > bestTrajSim) bestTrajSim = avg;
    }
  }

  const dynSim = 1.0 - Math.abs(a.avgRms - b.avgRms);

  // Emphasize progression trajectory + mean harmony so louder final choruses
  // still group with earlier choruses instead of becoming false bridges.
  return 0.50 * bestTrajSim + 0.36 * meanHarmSim + 0.14 * dynSim;
}

function computeSegmentHarmonySimilarity(a: SegmentProfile, b: SegmentProfile): number {
  const meanHarmSim = cosineDotUnit(a.meanChroma, b.meanChroma);
  const steps = Math.min(a.trajectory.length, b.trajectory.length);
  let bestTrajSim = 0;
  for (let shift = -1; shift <= 1; shift++) {
    let trajSum = 0;
    let count = 0;
    for (let s = 0; s < steps; s++) {
      const sb = s + shift;
      if (sb < 0 || sb >= steps) continue;
      trajSum += cosineDotUnit(a.trajectory[s], b.trajectory[sb]);
      count++;
    }
    if (count > 0) {
      const avg = (trajSum / count) * (shift === 0 ? 1.0 : 0.97);
      if (avg > bestTrajSim) bestTrajSim = avg;
    }
  }
  return 0.58 * bestTrajSim + 0.42 * meanHarmSim;
}

/**
 * Classifies a Markdown section heading into a canonical MusicalSectionType.
 */
export function classifySectionHeaderType(headingText: string): MusicalSectionType {
  const lower = headingText
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/\b(intro|introduccion|preludio)\b/.test(lower)) return 'Intro';
  if (/\b(estribillo|coro|chorus|refrain)\b/.test(lower)) return 'Estribillo';
  if (/\b(puente|bridge|pre-estribillo|preestribillo|pre-coro|precoro|pre-chorus|prechorus)\b/.test(lower)) {
    return 'Puente';
  }
  if (/\b(instrumental|solo|interludio|intermezzo|punteo|break)\b/.test(lower)) return 'Instrumental';
  if (/\b(outro|final|coda|desenlace)\b/.test(lower)) return 'Outro';
  return 'Estrofa';
}

function stripChordsAndTags(line: string): string {
  return line
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[-?\d{1,2}:[0-5]?\d(?::[0-5]?\d)?(?:\.\d{1,3})?\]/g, ' ')
    .replace(/\[[A-G][#b]?[^\]]*\]/g, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeStanzaText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSimpleCueLine(line: string): boolean {
  const stripped = stripChordsAndTags(line);
  if (!stripped) return false;
  return /^\((?:instrumental|solo|interludio|intermezzo|punteo|guitarra|piano|musica|intro|outro|coda|silencio|break)[^)]*\)$/i.test(
    stripped
  );
}

function isSimpleChordOnlyLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return false;
  if (!/\[([A-G][#b]?[^\]]*)\]/.test(trimmed)) return false;
  const remainder = trimmed
    .replace(/\[[^\]]+\]/g, '')
    .replace(/[\s\-–—|/\\·.,:()]+/g, '')
    .trim();
  return remainder.length === 0;
}

function isPlaceholderLyricsText(lyrics: string): boolean {
  return (
    lyrics.includes('Escribe el primer verso aquí') ||
    lyrics.includes('Escribe aquí el primer verso') ||
    lyrics.includes('Segundo verso con acordes')
  );
}

/**
 * Computes word bigram Jaccard similarity (with unigram fallback for short stanzas)
 * between two normalized stanza texts.
 */
export function computeStanzaTextSimilarity(a: string, b: string): number {
  const na = normalizeStanzaText(a);
  const nb = normalizeStanzaText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1.0;

  const wordsA = na.split(' ').filter(Boolean);
  const wordsB = nb.split(' ').filter(Boolean);
  if (wordsA.length < 4 || wordsB.length < 4) {
    const setA = new Set(wordsA);
    const setB = new Set(wordsB);
    let inter = 0;
    for (const w of setA) {
      if (setB.has(w)) inter++;
    }
    const union = setA.size + setB.size - inter;
    return union > 0 ? inter / union : 0;
  }

  const bigramsA = new Set<string>();
  for (let i = 0; i < wordsA.length - 1; i++) {
    bigramsA.add(`${wordsA[i]} ${wordsA[i + 1]}`);
  }
  const bigramsB = new Set<string>();
  for (let i = 0; i < wordsB.length - 1; i++) {
    bigramsB.add(`${wordsB[i]} ${wordsB[i + 1]}`);
  }

  let inter = 0;
  for (const bg of bigramsA) {
    if (bigramsB.has(bg)) inter++;
  }
  const union = bigramsA.size + bigramsB.size - inter;
  return union > 0 ? inter / union : 0;
}

function assignSequentialSectionLabels(
  types: MusicalSectionType[],
  explicitLabels?: (string | undefined)[]
): string[] {
  const typeCounts: Record<MusicalSectionType, number> = {
    Intro: 0,
    Estrofa: 0,
    Estribillo: 0,
    Puente: 0,
    Instrumental: 0,
    Outro: 0
  };
  for (const t of types) typeCounts[t]++;

  const running: Record<MusicalSectionType, number> = {
    Intro: 0,
    Estrofa: 0,
    Estribillo: 0,
    Puente: 0,
    Instrumental: 0,
    Outro: 0
  };

  return types.map((t, idx) => {
    running[t]++;
    const explicit = explicitLabels?.[idx];
    if (explicit && explicit.trim()) return explicit.trim();
    if (t === 'Estrofa' && typeCounts.Estrofa > 1) return `Estrofa ${running.Estrofa}`;
    if (t === 'Puente' && typeCounts.Puente > 1) return `Puente ${running.Puente}`;
    if (t === 'Instrumental' && typeCounts.Instrumental > 1) {
      return `Instrumental ${running.Instrumental}`;
    }
    return t;
  });
}

function inferVocalBlockTypesFromTexts(
  texts: string[],
  afterInstrumentalFlags?: boolean[]
): { types: MusicalSectionType[]; repetitionGroups: number[] } {
  const n = texts.length;
  const repetitionGroups = new Array<number>(n).fill(-1);
  const groups: number[][] = [];

  for (let i = 0; i < n; i++) {
    if (repetitionGroups[i] !== -1) continue;
    const gid = groups.length;
    const members = [i];
    repetitionGroups[i] = gid;
    for (let j = i + 1; j < n; j++) {
      if (repetitionGroups[j] !== -1) continue;
      if (computeStanzaTextSimilarity(texts[i], texts[j]) >= 0.58) {
        repetitionGroups[j] = gid;
        members.push(j);
      }
    }
    groups.push(members);
  }

  // Pick the repeated group most likely to be the Estribillo:
  // highest repetition count, then shortest text length (choruses tend to be punchier), then later first appearance.
  const repeatedGroups = groups
    .map((members, gid) => ({
      gid,
      members,
      count: members.length,
      avgLen: members.reduce((s, m) => s + normalizeStanzaText(texts[m]).length, 0) / members.length,
      firstIdx: members[0]
    }))
    .filter(g => g.count >= 2)
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (Math.abs(a.avgLen - b.avgLen) > 15) return a.avgLen - b.avgLen;
      return b.firstIdx - a.firstIdx;
    });

  const chorusGid = repeatedGroups.length > 0 ? repeatedGroups[0].gid : null;
  const types = new Array<MusicalSectionType>(n).fill('Estrofa');

  if (chorusGid !== null) {
    const chorusIndices: number[] = [];
    for (let i = 0; i < n; i++) {
      if (repetitionGroups[i] === chorusGid) {
        types[i] = 'Estribillo';
        chorusIndices.push(i);
      }
    }
    const lastChorusIdx = chorusIndices[chorusIndices.length - 1];
    const firstChorusIdx = chorusIndices[0];

    // Identify Puente: unique vocal block appearing after an instrumental break
    // OR strictly between two choruses once the song is well underway (at least 2 verses/choruses before it).
    let versesSeen = 0;
    for (let i = 0; i < n; i++) {
      if (types[i] === 'Estribillo') continue;
      const isUnique = groups[repetitionGroups[i]].length === 1;
      const progressRatio = i / Math.max(1, n - 1);
      const afterInst = afterInstrumentalFlags?.[i] === true;
      const betweenChoruses = i > firstChorusIdx && i < lastChorusIdx;
      if (
        isUnique &&
        n >= 5 &&
        i >= 2 &&
        ((afterInst && i < lastChorusIdx) ||
          (betweenChoruses && versesSeen >= 2 && progressRatio >= 0.45 && progressRatio <= 0.85))
      ) {
        const nextIsChorus = i + 1 < n && types[i + 1] === 'Estribillo';
        const prevIsChorusOrInst = i > 0 && (types[i - 1] === 'Estribillo' || afterInst);
        if (afterInst || (prevIsChorusOrInst && nextIsChorus)) {
          types[i] = 'Puente';
          continue;
        }
      }
      versesSeen++;
    }
  }

  return { types, repetitionGroups };
}

/**
 * Parses Markdown headers and blank-line-separated stanzas from raw or chorded lyrics.
 * Automatically clusters repeated stanzas as Estribillo and contrasting mid-song stanzas as Puente
 * when explicit headers are omitted.
 */
export function parseLyricsStructureBlocks(lyrics: string): LyricsStructureBlock[] {
  if (!lyrics || !lyrics.trim() || isPlaceholderLyricsText(lyrics)) return [];

  const rawLines = lyrics.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  interface DraftBlock {
    explicitType?: MusicalSectionType;
    explicitLabel?: string;
    hasExplicitHeader: boolean;
    startLineIndex: number;
    endLineIndex: number;
    sungLines: string[];
    hasNonVocalContent: boolean;
  }

  const drafts: DraftBlock[] = [];
  let active: DraftBlock | null = null;
  let inFence = false;
  let inChordProTab = false;

  const flush = () => {
    if (!active) return;
    if (active.sungLines.length > 0 || active.hasNonVocalContent || active.hasExplicitHeader) {
      drafts.push(active);
    }
    active = null;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (inFence) {
      if (trimmed.startsWith('```')) inFence = false;
      continue;
    }
    if (inChordProTab) {
      if (/^\{(?:end_of_tab|eot)\}$/i.test(trimmed)) inChordProTab = false;
      continue;
    }
    if (/^```/.test(trimmed)) {
      inFence = true;
      continue;
    }
    if (/^\{(?:start_of_tab|sot)(?:\s*:.*)?\}$/i.test(trimmed)) {
      inChordProTab = true;
      continue;
    }

    if (!trimmed) {
      // Blank line closes current stanza/block when it already contains lines
      if (active && (active.sungLines.length > 0 || active.hasNonVocalContent)) {
        flush();
      }
      continue;
    }

    if (trimmed.startsWith('#')) {
      flush();
      const headingText = trimmed.replace(/^#+\s*/, '').trim();
      if (!headingText) continue;
      active = {
        explicitType: classifySectionHeaderType(headingText),
        explicitLabel: headingText,
        hasExplicitHeader: true,
        startLineIndex: i,
        endLineIndex: i,
        sungLines: [],
        hasNonVocalContent: false
      };
      continue;
    }

    // Skip compact tab / rhythm lines
    if (/^[eBGDAE]\|[\d\-hbp/\\~xs()| ]+/i.test(trimmed)) continue;

    if (!active) {
      active = {
        hasExplicitHeader: false,
        startLineIndex: i,
        endLineIndex: i,
        sungLines: [],
        hasNonVocalContent: false
      };
    }

    const isCue = isSimpleCueLine(trimmed);
    const isChordBar = isSimpleChordOnlyLine(trimmed);
    const isExplicitNonVocal =
      active.explicitType === 'Intro' ||
      active.explicitType === 'Instrumental' ||
      active.explicitType === 'Outro';

    if (isCue || isChordBar) {
      active.hasNonVocalContent = true;
      active.endLineIndex = i;
    } else if (isExplicitNonVocal && active.hasNonVocalContent) {
      // A line of actual sung lyrics following an Intro/Instrumental chord bar starts a new vocal block
      flush();
      active = {
        hasExplicitHeader: false,
        startLineIndex: i,
        endLineIndex: i,
        sungLines: [stripChordsAndTags(trimmed)],
        hasNonVocalContent: false
      };
    } else {
      const clean = stripChordsAndTags(trimmed);
      if (clean.length > 0) {
        active.sungLines.push(clean);
        active.endLineIndex = i;
      }
    }
  }
  flush();

  if (drafts.length === 0) return [];

  // Determine types for blocks without explicit headers
  const vocalDraftIndices: number[] = [];
  const afterInstFlags: boolean[] = [];
  let prevWasNonVocal = false;
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    const isNonVocal =
      d.sungLines.length === 0 &&
      (d.hasNonVocalContent ||
        d.explicitType === 'Intro' ||
        d.explicitType === 'Instrumental' ||
        d.explicitType === 'Outro');
    if (isNonVocal) {
      // Only a mid-song Instrumental break (never an opening Intro) signals a following Puente
      prevWasNonVocal = i > 0 && d.explicitType !== 'Intro' && d.explicitType !== 'Outro';
      continue;
    }
    vocalDraftIndices.push(i);
    afterInstFlags.push(prevWasNonVocal);
    prevWasNonVocal = false;
  }

  const inferredVocal = inferVocalBlockTypesFromTexts(
    vocalDraftIndices.map(idx => drafts[idx].sungLines.join(' ')),
    afterInstFlags
  );

  const types: MusicalSectionType[] = drafts.map((d, i) => {
    if (d.explicitType) return d.explicitType;
    if (d.sungLines.length === 0) {
      if (i === 0) return 'Intro';
      if (i === drafts.length - 1) return 'Outro';
      return 'Instrumental';
    }
    const vPos = vocalDraftIndices.indexOf(i);
    return vPos >= 0 ? inferredVocal.types[vPos] : 'Estrofa';
  });

  const repGroups: number[] = drafts.map((_, i) => {
    const vPos = vocalDraftIndices.indexOf(i);
    return vPos >= 0 ? inferredVocal.repetitionGroups[vPos] : -1;
  });

  const labels = assignSequentialSectionLabels(
    types,
    drafts.map(d => d.explicitLabel)
  );

  return drafts.map((d, i) => {
    const text = d.sungLines.join(' ');
    const charWeight = Math.max(1, text.length / 32);
    const weight = d.sungLines.length > 0 ? Math.max(1.5, d.sungLines.length * 0.7 + charWeight * 0.3) : 2.5;
    return {
      type: types[i],
      label: labels[i],
      hasExplicitHeader: d.hasExplicitHeader,
      startLineIndex: d.startLineIndex,
      endLineIndex: d.endLineIndex,
      lineCount: d.sungLines.length,
      weight,
      normalizedText: normalizeStanzaText(text),
      repetitionGroup: repGroups[i]
    };
  });
}

interface ParsedLrcStanza {
  startTime: number;
  endTime: number;
  lastLineTime: number;
  lines: Array<{ time: number; text: string }>;
  fullText: string;
}

function parseLrcTimestampedStanzas(lrc: string): ParsedLrcStanza[] {
  if (!lrc || !lrc.trim()) return [];
  const normalized = lrc.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const hasExplicitBlankLines = /\n\s*\n/.test(normalized);
  const rawLines = normalized.split('\n');
  const timeRegex = /\[(-?\d{1,2}:[0-5]?\d(?::[0-5]?\d)?(?:\.\d{1,3})?)\]/;

  const stanzas: Array<Array<{ time: number; text: string }>> = [];
  let current: Array<{ time: number; text: string }> = [];
  let sawBlank = false;

  const parseSec = (ts: string): number => {
    const parts = ts.trim().split(':');
    if (parts.length === 3) {
      return (parseFloat(parts[0]) || 0) * 3600 + (parseFloat(parts[1]) || 0) * 60 + (parseFloat(parts[2]) || 0);
    }
    if (parts.length === 2) {
      return (parseFloat(parts[0]) || 0) * 60 + (parseFloat(parts[1]) || 0);
    }
    return parseFloat(ts) || 0;
  };

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (current.length > 0) sawBlank = true;
      continue;
    }
    // Skip metadata tags like [ti:...]
    if (/^\[[a-zA-Z]+\s*:[^\]]*\]$/.test(trimmed)) continue;

    const match = trimmed.match(timeRegex);
    if (!match) continue;
    const sec = Math.max(0, parseSec(match[1]));
    const cleanText = stripChordsAndTags(trimmed);
    if (!cleanText) continue;

    if (sawBlank && current.length > 0) {
      stanzas.push(current);
      current = [];
      sawBlank = false;
    } else if (!hasExplicitBlankLines && current.length > 0 && sec - current[current.length - 1].time >= 7.5) {
      // Split stanzas on large pause only when blank lines were omitted
      stanzas.push(current);
      current = [];
    }
    current.push({ time: sec, text: cleanText });
  }
  if (current.length > 0) stanzas.push(current);

  const estimateLastLineDuration = (text: string): number => {
    const words = text.split(/\s+/).filter(Boolean).length;
    return Math.min(7.5, Math.max(2.8, words * 0.58 + 0.8));
  };

  return stanzas.map((lines, idx) => {
    const startTime = lines[0].time;
    const lastLine = lines[lines.length - 1];
    const estEnd = lastLine.time + estimateLastLineDuration(lastLine.text);
    const nextStart = idx + 1 < stanzas.length ? stanzas[idx + 1][0].time : undefined;
    const endTime = nextStart !== undefined ? Math.min(estEnd, nextStart) : estEnd;
    return {
      startTime,
      endTime: Math.max(startTime + 1.0, endTime),
      lastLineTime: lastLine.time,
      lines,
      fullText: lines.map(l => l.text).join(' ')
    };
  });
}

function computeAvgRmsInRange(frames: NormalizedFrame[], startTime: number, endTime: number): number {
  let sum = 0;
  let count = 0;
  for (const f of frames) {
    if (f.endTime > startTime && f.startTime < endTime) {
      sum += f.normRms;
      count++;
    }
  }
  return count > 0 ? sum / count : 0.4;
}

function buildSectionsFromLrcAndAudio(
  lrc: string,
  lyrics: string | undefined,
  frames: NormalizedFrame[],
  totalDuration: number,
  noveltyCurve: { time: number; value: number }[],
  beats?: number[],
  downbeats?: number[]
): StructureAnalysisResult | null {
  const stanzas = parseLrcTimestampedStanzas(lrc);
  if (stanzas.length < 2) return null;

  const minGapForInstrumental = 4.0;
  const minIntroSec = 3.0;
  const minOutroSec = 4.0;

  interface RawSectionSpan {
    type: MusicalSectionType;
    explicitLabel?: string;
    startTime: number;
    endTime: number;
    isVocal: boolean;
    repetitionGroup: number;
    confidence: number;
  }

  // Check if lyrics has explicit vocal headers matching stanza count
  const parsedLyricsBlocks = lyrics ? parseLyricsStructureBlocks(lyrics) : [];
  const lyricsVocalBlocks = parsedLyricsBlocks.filter(
    b => b.lineCount > 0 && b.type !== 'Intro' && b.type !== 'Instrumental' && b.type !== 'Outro'
  );
  const lyricsAllVocalBlocks = parsedLyricsBlocks.filter(b => b.lineCount > 0);
  const hasMatchingExplicitHeaders =
    lyricsAllVocalBlocks.length === stanzas.length &&
    lyricsAllVocalBlocks.some(b => b.hasExplicitHeader);

  // Detect instrumental gaps between consecutive stanzas so we know which stanza follows an instrumental break
  const afterInstFlags = stanzas.map((st, idx) => {
    if (idx === 0) return false;
    const prev = stanzas[idx - 1];
    return st.startTime - prev.endTime >= minGapForInstrumental;
  });

  const inferred = inferVocalBlockTypesFromTexts(
    stanzas.map(s => s.fullText),
    afterInstFlags
  );

  const spans: RawSectionSpan[] = [];

  // 1. Pre-vocal Intro
  if (stanzas[0].startTime >= minIntroSec) {
    spans.push({
      type: 'Intro',
      startTime: 0,
      endTime: Number(stanzas[0].startTime.toFixed(3)),
      isVocal: false,
      repetitionGroup: -1,
      confidence: 0.92
    });
  }

  // 2. Vocal stanzas + inter-stanza instrumental breaks
  for (let i = 0; i < stanzas.length; i++) {
    const st = stanzas[i];
    const nextStart = i + 1 < stanzas.length ? stanzas[i + 1].startTime : totalDuration;
    const gapAfter = nextStart - st.endTime;
    const hasBreakAfter = i + 1 < stanzas.length && gapAfter >= minGapForInstrumental;
    const hasOutroAfter = i === stanzas.length - 1 && totalDuration - st.endTime >= minOutroSec;

    const spanStart = i === 0 && spans.length === 0 ? 0 : st.startTime;
    const spanEnd = hasBreakAfter || hasOutroAfter ? st.endTime : Math.min(totalDuration, nextStart);

    const matchedExplicit = hasMatchingExplicitHeaders
      ? lyricsAllVocalBlocks[i]
      : lyricsVocalBlocks.length === stanzas.length && lyricsVocalBlocks[i].hasExplicitHeader
      ? lyricsVocalBlocks[i]
      : undefined;

    const type = matchedExplicit ? matchedExplicit.type : inferred.types[i];
    const explicitLabel = matchedExplicit?.hasExplicitHeader ? matchedExplicit.label : undefined;

    spans.push({
      type,
      explicitLabel,
      startTime: Number(spanStart.toFixed(3)),
      endTime: Number(Math.max(spanStart + 0.5, spanEnd).toFixed(3)),
      isVocal: true,
      repetitionGroup: inferred.repetitionGroups[i],
      confidence: matchedExplicit ? 0.95 : type === 'Estribillo' ? 0.93 : 0.88
    });

    if (hasBreakAfter) {
      spans.push({
        type: 'Instrumental',
        startTime: Number(spanEnd.toFixed(3)),
        endTime: Number(nextStart.toFixed(3)),
        isVocal: false,
        repetitionGroup: -1,
        confidence: 0.91
      });
    } else if (hasOutroAfter) {
      spans.push({
        type: 'Outro',
        startTime: Number(spanEnd.toFixed(3)),
        endTime: totalDuration,
        isVocal: false,
        repetitionGroup: -1,
        confidence: 0.91
      });
    }
  }

  // Ensure last span ends cleanly at totalDuration
  if (spans.length > 0 && spans[spans.length - 1].endTime < totalDuration) {
    spans[spans.length - 1].endTime = totalDuration;
  }

  // Snap internal boundaries gently only if a beat/downbeat is very close (<= 0.35s)
  const boundaries: number[] = [0];
  for (let i = 1; i < spans.length; i++) {
    const snapped = snapTimeToGrid(spans[i].startTime, downbeats, beats, 0.3, 0.2);
    if (snapped > spans[i - 1].startTime + 0.5 && snapped < spans[i].endTime - 0.5) {
      spans[i - 1].endTime = Number(snapped.toFixed(3));
      spans[i].startTime = Number(snapped.toFixed(3));
    }
    boundaries.push(spans[i].startTime);
  }
  boundaries.push(totalDuration);

  const labels = assignSequentialSectionLabels(
    spans.map(s => s.type),
    spans.map(s => s.explicitLabel)
  );

  const sections: MusicalSection[] = spans.map((sp, k) => ({
    id: `section-${k}`,
    type: sp.type,
    label: labels[k],
    startTime: sp.startTime,
    endTime: sp.endTime,
    confidence: sp.confidence,
    avgRms: Number(computeAvgRmsInRange(frames, sp.startTime, sp.endTime).toFixed(3)),
    repetitionGroup: sp.repetitionGroup >= 0 ? sp.repetitionGroup : undefined,
    isVocal: sp.isVocal
  }));

  return {
    sections,
    noveltyCurve,
    boundaries,
    algorithm: 'LRC + Lyrics Guided Structure Alignment'
  };
}

function buildSectionsFromLyricsHintsAndNovelty(
  lyrics: string,
  frames: NormalizedFrame[],
  novelty: number[],
  noveltyCurve: { time: number; value: number }[],
  totalDuration: number,
  beats?: number[],
  downbeats?: number[]
): StructureAnalysisResult | null {
  const blocks = parseLyricsStructureBlocks(lyrics);
  const hasUsefulStructure =
    blocks.length >= 2 &&
    (blocks.some(b => b.hasExplicitHeader) || blocks.length >= 3);
  if (!hasUsefulStructure) return null;

  const K = blocks.length;
  const totalWeight = blocks.reduce((acc, b) => acc + b.weight, 0);
  const minSegSec = Math.max(2.5, Math.min(5.0, totalDuration / (K * 3.2)));

  // Expected cumulative boundary times weighted by block size
  const boundaries: number[] = [0];
  let cumW = 0;
  for (let b = 0; b < K - 1; b++) {
    cumW += blocks[b].weight;
    const prevBound = boundaries[boundaries.length - 1];
    const remainingMin = (K - 1 - b) * minSegSec;
    const expectedTime = (cumW / Math.max(1e-6, totalWeight)) * totalDuration;
    const prevSpan = Math.max(minSegSec, expectedTime - prevBound);
    const nextSpan = Math.max(minSegSec, ((blocks[b + 1].weight / Math.max(1e-6, totalWeight)) * totalDuration));
    const searchStart = Math.max(prevBound + minSegSec, expectedTime - prevSpan * 0.35);
    const searchEnd = Math.min(totalDuration - remainingMin, expectedTime + nextSpan * 0.35);

    let bestTime = Math.max(prevBound + minSegSec, Math.min(totalDuration - remainingMin, expectedTime));
    let bestScore = -1;
    for (let i = 1; i < frames.length - 1; i++) {
      const t = frames[i].startTime;
      if (t < searchStart || t > searchEnd) continue;
      // Favor novelty peaks close to expected weighted position
      const distPenalty = Math.abs(t - expectedTime) / Math.max(1, searchEnd - searchStart);
      const score = novelty[i] - 0.32 * distPenalty;
      if (score > bestScore && novelty[i] > 0.12) {
        bestScore = score;
        bestTime = t;
      }
    }

    const snapped = snapTimeToGrid(bestTime, downbeats, beats, 1.0, 0.5);
    const clamped = Math.max(prevBound + minSegSec, Math.min(totalDuration - remainingMin, snapped));
    boundaries.push(Number(clamped.toFixed(3)));
  }
  boundaries.push(totalDuration);

  const labels = assignSequentialSectionLabels(
    blocks.map(b => b.type),
    blocks.map(b => (b.hasExplicitHeader ? b.label : undefined))
  );

  const sections: MusicalSection[] = blocks.map((b, k) => {
    const startTime = boundaries[k];
    const endTime = boundaries[k + 1];
    const avgRms = computeAvgRmsInRange(frames, startTime, endTime);
    const isVocal =
      b.lineCount > 0 || b.type === 'Estrofa' || b.type === 'Estribillo' || b.type === 'Puente';
    return {
      id: `section-${k}`,
      type: b.type,
      label: labels[k],
      startTime,
      endTime,
      confidence: b.hasExplicitHeader ? 0.87 : 0.82,
      avgRms: Number(avgRms.toFixed(3)),
      repetitionGroup: b.repetitionGroup >= 0 ? b.repetitionGroup : undefined,
      isVocal
    };
  });

  return {
    sections,
    noveltyCurve,
    boundaries,
    algorithm: 'Lyrics-Guided SSM Novelty Alignment'
  };
}

/**
 * Analyzes musical structure from WindowedChroma[] (with rmsEnergy) using a Self-Similarity Matrix
 * and Foote's Checkerboard Novelty Curve.
 */
export function analyzeStructureFromChroma(
  windowedChroma: WindowedChroma[],
  options: StructureAnalysisOptions = {}
): StructureAnalysisResult {
  if (!windowedChroma || windowedChroma.length === 0) {
    return {
      sections: [],
      noveltyCurve: [],
      boundaries: [],
      algorithm: 'SSM + Checkerboard Novelty + Repetition Clustering'
    };
  }

  const totalDuration = Number(
    (options.duration ?? windowedChroma[windowedChroma.length - 1].endTime).toFixed(3)
  );

  const frames = prepareNormalizedFrames(windowedChroma, 240);
  const N = frames.length;

  if (N < 4 || totalDuration <= 3.0) {
    const avgRms = frames.reduce((s, f) => s + f.normRms, 0) / Math.max(1, N);
    return {
      sections: [
        {
          id: 'section-0',
          type: 'Estrofa',
          label: 'Estrofa 1',
          startTime: 0,
          endTime: totalDuration,
          confidence: 0.75,
          avgRms: Number(avgRms.toFixed(3)),
          repetitionGroup: 0,
          isVocal: true
        }
      ],
      noveltyCurve: frames.map(f => ({ time: Number(f.midTime.toFixed(2)), value: 0 })),
      boundaries: [0, totalDuration],
      algorithm: 'SSM + Checkerboard Novelty + Repetition Clustering'
    };
  }

  const hopSec = totalDuration / N;
  const textureRadiusSec = totalDuration >= 45 ? 4.5 : totalDuration >= 24 ? 1.5 : 0;
  const textureRadiusFrames = textureRadiusSec > 0
    ? Math.min(5, Math.max(1, Math.round(textureRadiusSec / Math.max(0.25, hopSec))))
    : 0;
  const ssm = computeSelfSimilarityMatrix(frames, textureRadiusFrames);

  // Calibrate checkerboard kernel half-width to section/phrase scale (~8-12s for full tracks, scaled for short clips)
  // so individual 2-4s chord changes inside a verse blend into one harmonic texture
  const targetKernelSec =
    totalDuration < 35
      ? Math.max(1.8, totalDuration * 0.14)
      : Math.min(12.0, Math.max(8.0, totalDuration * 0.095));
  const kernelHalfWidth = Math.max(2, Math.min(18, Math.round(targetKernelSec / Math.max(0.25, hopSec))));
  const novelty = computeCheckerboardNovelty(ssm, N, kernelHalfWidth);

  const noveltyCurve = novelty.map((val, idx) => ({
    time: Number(frames[idx].startTime.toFixed(2)),
    value: val
  }));

  // Tier 1: LRC-guided alignment (exact vocal entrance/stanza/break timestamps + text repetition)
  if (options.lrc && options.lrc.trim()) {
    const lrcResult = buildSectionsFromLrcAndAudio(
      options.lrc,
      options.lyrics,
      frames,
      totalDuration,
      noveltyCurve,
      options.beats,
      options.downbeats
    );
    if (lrcResult) return lrcResult;
  }

  // Tier 2: Pre-marked lyrics-guided alignment (explicit headers or >= 3 stanzas snapped to SSM novelty peaks)
  if (options.lyrics && options.lyrics.trim()) {
    const lyricsResult = buildSectionsFromLyricsHintsAndNovelty(
      options.lyrics,
      frames,
      novelty,
      noveltyCurve,
      totalDuration,
      options.beats,
      options.downbeats
    );
    if (lyricsResult) return lyricsResult;
  }

  // Peak picking with adaptive threshold, topographic prominence, & minimum section duration
  const defaultMinSec = totalDuration < 40
    ? Math.max(2.2, totalDuration * 0.14)
    : Math.max(8.0, Math.min(12.0, totalDuration * 0.075));
  const minSectionSec = options.minSectionDurationSec ?? defaultMinSec;
  const minFrames = Math.max(2, Math.round(minSectionSec / Math.max(0.2, hopSec)));
  const edgeGuardFrames = Math.max(2, Math.round((minSectionSec * 0.9) / Math.max(0.2, hopSec)));

  const nonZeroNov = novelty.filter(v => v > 0);
  const meanNov = nonZeroNov.length > 0
    ? nonZeroNov.reduce((a, b) => a + b, 0) / nonZeroNov.length
    : 0;
  const stdNov = nonZeroNov.length > 0
    ? Math.sqrt(nonZeroNov.reduce((a, b) => a + Math.pow(b - meanNov, 2), 0) / nonZeroNov.length)
    : 0;
  const adaptiveThreshold = Math.max(0.22, Math.min(0.48, meanNov + 0.22 * stdNov));
  const minProminence = totalDuration >= 45 ? 0.22 : 0.14;

  const computePeakProminence = (idx: number): number => {
    const val = novelty[idx];
    let leftMin = val;
    for (let i = idx - 1; i >= 0; i--) {
      if (novelty[i] > val) break;
      if (novelty[i] < leftMin) leftMin = novelty[i];
    }
    let rightMin = val;
    for (let i = idx + 1; i < N; i++) {
      if (novelty[i] > val) break;
      if (novelty[i] < rightMin) rightMin = novelty[i];
    }
    return val - Math.max(leftMin, rightMin);
  };

  const candidatePeaks: { idx: number; score: number }[] = [];
  for (let i = 2; i < N - 2; i++) {
    const v = novelty[i];
    if (v >= adaptiveThreshold && v >= novelty[i - 1] && v >= novelty[i + 1]) {
      // Check slightly wider neighborhood (i-2..i+2) to avoid plateau duplicates
      if (v >= novelty[i - 2] && v >= novelty[i + 2]) {
        const prominence = computePeakProminence(i);
        if (prominence >= minProminence) {
          candidatePeaks.push({ idx: i, score: v });
        }
      }
    }
  }

  // Greedy non-maximum suppression enforcing minFrames spacing
  candidatePeaks.sort((a, b) => b.score - a.score);
  const selectedIndices: number[] = [];

  for (const peak of candidatePeaks) {
    const tooCloseToExisting = selectedIndices.some(s => Math.abs(s - peak.idx) < minFrames);
    const tooCloseToStart = peak.idx < edgeGuardFrames;
    const tooCloseToEnd = (N - peak.idx) < edgeGuardFrames;
    if (!tooCloseToExisting && !tooCloseToStart && !tooCloseToEnd) {
      selectedIndices.push(peak.idx);
    }
  }

  selectedIndices.sort((a, b) => a - b);

  // Convert boundary indices to snapped timestamps
  const rawBoundaries: number[] = [0];
  const boundaryFrameIndices: number[] = [0];

  for (const idx of selectedIndices) {
    const rawTime = frames[idx].startTime;
    const snapped = snapTimeToGrid(rawTime, options.downbeats, options.beats);
    const prevTime = rawBoundaries[rawBoundaries.length - 1];
    if (snapped - prevTime >= minSectionSec * 0.7 && totalDuration - snapped >= minSectionSec * 0.6) {
      rawBoundaries.push(Number(snapped.toFixed(3)));
      boundaryFrameIndices.push(idx);
    }
  }

  rawBoundaries.push(totalDuration);
  boundaryFrameIndices.push(N);

  // Build segment profiles
  const segments: SegmentProfile[] = [];
  for (let k = 0; k < rawBoundaries.length - 1; k++) {
    const sFrame = boundaryFrameIndices[k];
    const eFrame = boundaryFrameIndices[k + 1];
    segments.push(
      buildSegmentProfile(
        frames,
        sFrame,
        eFrame,
        rawBoundaries[k],
        rawBoundaries[k + 1],
        options.chords
      )
    );
  }

  const K = segments.length;
  const similarityThreshold = options.similarityThreshold ?? 0.78;

  // Cluster segments into repetition groups via pairwise segment similarity
  const segSimMatrix = Array.from({ length: K }, () => new Float64Array(K));
  for (let a = 0; a < K; a++) {
    segSimMatrix[a][a] = 1.0;
    for (let b = a + 1; b < K; b++) {
      const sim = computeSegmentSimilarity(segments[a], segments[b]);
      segSimMatrix[a][b] = sim;
      segSimMatrix[b][a] = sim;
    }
  }

  const groupAssignment = new Array<number>(K).fill(-1);
  const groups: number[][] = [];
  const trackAvgRms = segments.reduce((s, seg) => s + seg.avgRms, 0) / Math.max(1, K);

  for (let a = 0; a < K; a++) {
    if (groupAssignment[a] !== -1) continue;
    const groupId = groups.length;
    const members = [a];
    groupAssignment[a] = groupId;

    for (let b = a + 1; b < K; b++) {
      if (groupAssignment[b] !== -1) continue;
      const harmSim = computeSegmentHarmonySimilarity(segments[a], segments[b]);
      const bothActive =
        segments[a].avgRms >= trackAvgRms * 0.72 &&
        segments[b].avgRms >= trackAvgRms * 0.72;
      if (
        segSimMatrix[a][b] >= similarityThreshold ||
        (bothActive && harmSim >= Math.max(0.84, similarityThreshold + 0.06))
      ) {
        groupAssignment[b] = groupId;
        members.push(b);
      }
    }
    groups.push(members);
  }

  // Assign MusicalSectionType to each segment
  const assignedTypes = new Array<MusicalSectionType>(K).fill('Estrofa');

  // 1. Detect Intro (first segment if K >= 2 and genuinely quieter or shorter unique opening)
  // Avoid stealing a normal-volume verse that repeats later in the song (e.g., when a very loud
  // final chorus pulls trackAvgRms upward).
  const sortedRms = segments.map(s => s.avgRms).sort((a, b) => a - b);
  const medianRms = sortedRms[Math.floor(sortedRms.length / 2)] || trackAvgRms;
  let hasIntro = false;
  if (K >= 2) {
    const first = segments[0];
    const second = segments[1];
    const firstDur = first.endTime - first.startTime;
    const firstGroupMembers = groups[groupAssignment[0]] || [0];
    const repeatsInBody = firstGroupMembers.some(m => m > 0 && m < K - 1);
    const isQuieterThanNext = first.avgRms < second.avgRms * 0.86;
    const isSignificantlyQuieter =
      first.avgRms < medianRms * 0.65 || (!repeatsInBody && first.avgRms < trackAvgRms * 0.80);
    const isUniqueOpening = firstGroupMembers.length === 1;

    if (
      ((!repeatsInBody && isQuieterThanNext && first.avgRms < trackAvgRms * 0.90) ||
        isSignificantlyQuieter ||
        (isUniqueOpening && K >= 4 && first.avgRms < second.avgRms * 0.95 && firstDur <= totalDuration * 0.24)) &&
      firstDur <= totalDuration * 0.32
    ) {
      assignedTypes[0] = 'Intro';
      hasIntro = true;
    }
  }

  // 2. Detect Outro (last segment if K >= 3 and quieter decay or unique ending after main body)
  let hasOutro = false;
  if (K >= 3) {
    const last = segments[K - 1];
    const prev = segments[K - 2];
    const lastDur = last.endTime - last.startTime;
    const isDecaying = last.avgRms < prev.avgRms * 0.82 && last.avgRms < trackAvgRms * 0.88;
    const isUniqueEnding = groups[groupAssignment[K - 1]].length === 1;

    if ((isDecaying || (isUniqueEnding && K >= 4 && last.avgRms < trackAvgRms * 0.96)) && lastDur <= totalDuration * 0.28) {
      assignedTypes[K - 1] = 'Outro';
      hasOutro = true;
    }
  }

  // 3. Identify Chorus (Estribillo) vs Verse (Estrofa) among body segments
  const bodyIndices: number[] = [];
  for (let k = 0; k < K; k++) {
    if (k === 0 && hasIntro) continue;
    if (k === K - 1 && hasOutro) continue;
    bodyIndices.push(k);
  }

  // Count how many times each group appears in bodyIndices
  const bodyGroups = new Map<number, { indices: number[]; avgRms: number }>();
  for (const idx of bodyIndices) {
    const gid = groupAssignment[idx];
    const entry = bodyGroups.get(gid) || { indices: [], avgRms: 0 };
    entry.indices.push(idx);
    bodyGroups.set(gid, entry);
  }
  for (const entry of bodyGroups.values()) {
    entry.avgRms = entry.indices.reduce((s, i) => s + segments[i].avgRms, 0) / entry.indices.length;
  }

  const repeatedBodyGroups = Array.from(bodyGroups.entries())
    .filter(([, g]) => g.indices.length >= 2)
    .sort((a, b) => b[1].avgRms - a[1].avgRms);

  let chorusGroupId: number | null = null;
  if (repeatedBodyGroups.length >= 2) {
    // Highest-energy repeated block = Estribillo
    chorusGroupId = repeatedBodyGroups[0][0];
  } else if (repeatedBodyGroups.length === 1) {
    const [gid, gData] = repeatedBodyGroups[0];
    // If there's only 1 repeated group, check if it's louder than track average or occurs later than another block
    const otherGroupAvgRms = Array.from(bodyGroups.entries())
      .filter(([otherId]) => otherId !== gid)
      .map(([, other]) => other.avgRms);
    const maxOtherRms = otherGroupAvgRms.length > 0 ? Math.max(...otherGroupAvgRms) : 0;

    if (gData.avgRms >= trackAvgRms * 0.98 || gData.avgRms >= maxOtherRms) {
      chorusGroupId = gid;
    }
  } else if (bodyIndices.length >= 2) {
    // No repeated body groups (e.g., short clip A-B): highest RMS block after first body block = Estribillo
    let maxRms = -1;
    let bestIdx = -1;
    for (let i = 1; i < bodyIndices.length; i++) {
      const idx = bodyIndices[i];
      if (segments[idx].avgRms > maxRms) {
        maxRms = segments[idx].avgRms;
        bestIdx = idx;
      }
    }
    if (bestIdx !== -1 && segments[bestIdx].avgRms > segments[bodyIndices[0]].avgRms * 1.05) {
      chorusGroupId = groupAssignment[bestIdx];
    }
  }

  // Assign Estribillo, Estrofa, Puente, Instrumental
  let hasSeenEstrofaOrEstribillo = false;
  for (const k of bodyIndices) {
    const gid = groupAssignment[k];
    const groupCount = bodyGroups.get(gid)?.indices.length ?? 1;

    if (chorusGroupId !== null && gid === chorusGroupId) {
      assignedTypes[k] = 'Estribillo';
      hasSeenEstrofaOrEstribillo = true;
    } else if (groupCount >= 2) {
      assignedTypes[k] = 'Estrofa';
      hasSeenEstrofaOrEstribillo = true;
    } else {
      // Unique body segment
      const seg = segments[k];
      const progressRatio = seg.startTime / Math.max(1, totalDuration);

      if (!hasSeenEstrofaOrEstribillo && k <= 1) {
        assignedTypes[k] = 'Estrofa';
        hasSeenEstrofaOrEstribillo = true;
      } else if (progressRatio >= 0.35 && k >= (hasIntro ? 2 : 1)) {
        // Distinguish Instrumental break vs Puente (Bridge):
        // Notable energy dip (< 80% track avg) or low vocal-range steadiness -> Instrumental;
        // Contrasting energetic/harmonic middle section -> Puente
        if (seg.avgRms < trackAvgRms * 0.78) {
          assignedTypes[k] = 'Instrumental';
        } else {
          assignedTypes[k] = 'Puente';
        }
      } else {
        assignedTypes[k] = 'Estrofa';
        hasSeenEstrofaOrEstribillo = true;
      }
    }
  }

  // Merge adjacent segments that received the same type and repetition group
  // (or back-to-back Estribillo segments) when the boundary novelty wasn't extreme.
  interface MergedSegment {
    seg: SegmentProfile;
    type: MusicalSectionType;
    groupId: number;
    confidence: number;
  }

  const merged: MergedSegment[] = [];
  for (let k = 0; k < K; k++) {
    const seg = segments[k];
    const t = assignedTypes[k];
    const gid = groupAssignment[k];
    const boundaryScore = k > 0 ? Math.max(0.55, Math.min(0.98, 0.55 + novelty[seg.startFrame] * 0.43)) : 0.88;
    const members = groups[gid] || [k];
    let repConfidence = boundaryScore;
    if (members.length > 1) {
      const other = members.find(m => m !== k) ?? k;
      repConfidence = Math.min(0.98, 0.5 * boundaryScore + 0.5 * segSimMatrix[k][other]);
    }

    const prev = merged[merged.length - 1];
    const sameType = prev && prev.type === t;
    const shouldMerge =
      sameType &&
      t !== 'Intro' &&
      t !== 'Outro' &&
      ((t === 'Estribillo' && novelty[seg.startFrame] < 0.78) ||
        (prev.groupId === gid && novelty[seg.startFrame] < 0.72));

    if (shouldMerge && prev) {
      const prevDur = Math.max(0.1, prev.seg.endTime - prev.seg.startTime);
      const currDur = Math.max(0.1, seg.endTime - seg.startTime);
      const totalDur = prevDur + currDur;
      prev.seg = {
        ...prev.seg,
        endFrame: seg.endFrame,
        endTime: seg.endTime,
        avgRms: (prev.seg.avgRms * prevDur + seg.avgRms * currDur) / totalDur,
        peakRms: Math.max(prev.seg.peakRms, seg.peakRms)
      };
      prev.confidence = Math.max(prev.confidence, repConfidence);
    } else {
      merged.push({ seg, type: t, groupId: gid, confidence: repConfidence });
    }
  }

  const finalLabels = assignSequentialSectionLabels(merged.map(m => m.type));
  const finalBoundaries = [0, ...merged.slice(1).map(m => Number(m.seg.startTime.toFixed(3))), totalDuration];

  const sections: MusicalSection[] = merged.map((m, k) => ({
    id: `section-${k}`,
    type: m.type,
    label: finalLabels[k],
    startTime: Number(m.seg.startTime.toFixed(3)),
    endTime: Number(m.seg.endTime.toFixed(3)),
    confidence: Number(m.confidence.toFixed(2)),
    avgRms: Number(m.seg.avgRms.toFixed(3)),
    repetitionGroup: m.groupId,
    isVocal: m.type === 'Estrofa' || m.type === 'Estribillo' || m.type === 'Puente'
  }));

  return {
    sections,
    noveltyCurve,
    boundaries: finalBoundaries,
    algorithm: 'SSM (Chroma + RMS) + Checkerboard Novelty + Repetition Clustering'
  };
}
