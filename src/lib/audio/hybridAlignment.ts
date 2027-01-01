/**
 * Paso 13: Hybrid AI + DSP Alignment Engine
 *
 * Aligns Gemini's semantically rich chord symbols (e.g. `Am7`, `G/B`, `Fmaj7`)
 * — which arrive with coarse ~1-second `"mm:ss"` timestamps — onto the local
 * beat / downbeat grid and continuous HPCP chromagram using constrained
 * monotonic Dynamic Programming (elastic DTW / Viterbi alignment).
 *
 * Zero Node/DOM dependencies so it runs identically in browsers, workers, and tests.
 */

import {
  ChordCandidate,
  ChordSegment,
  ChordTemplate,
  ChordType,
  DEFAULT_OUT_OF_CHORD_PENALTY,
  DEFAULT_OVERTONE_DECAY,
  buildAllChordTemplates,
  buildOvertoneTemplateVector,
  classifyChordInversion,
  parseChordSymbol,
  scoreChordTemplateWithPenalty
} from './chords';
import type { MusicalSection } from './structure';

export interface AiChordEventInput {
  timestamp?: string;
  seconds?: number;
  chord: string;
  section?: string;
  confidence?: number;
}

export interface DspBeatWindowInput {
  startTime: number;
  endTime: number;
  chroma: number[] | Float32Array;
  bassChroma?: number[] | Float32Array;
  lowestMidi?: number;
  centroidMidi?: number;
  suggestedBaseFret?: number;
}

export interface HybridDspAnchorContext {
  tempo?: number;
  timeSignature?: string;
  key?: string;
  scale?: string;
  durationSeconds?: number;
  tempoOffset?: number;
  leadingSilenceSec?: number;
  tuning?: string;
  detuningCents?: number;
  referenceA4Hz?: number;
  suggestedCapoFret?: number;
  suggestedCapoKey?: string;
  beats?: number[];
  downbeats?: number[];
  beatWindows?: DspBeatWindowInput[];
  dspChords?: ChordSegment[];
  sections?: MusicalSection[];
  chroma?: number[];
}

export interface HybridDspPromptHints {
  tempo?: number;
  timeSignature?: string;
  key?: string;
  scale?: string;
  durationSeconds?: number;
  tuning?: string;
  barCount?: number;
  downbeatIntervalSec?: number;
  sections?: Array<{ label: string; startTime: number; endTime: number }>;
}

export interface HybridAlignedChordSegment extends ChordSegment {
  timestamp: string;
  seconds: number;
  aiTimestampSec?: number;
  shiftSec?: number;
  snappedToDownbeat?: boolean;
  dspChord?: string;
}

export interface HybridAlignmentStats {
  alignedCount: number;
  meanShiftSec: number;
  maxShiftSec: number;
  downbeatSnapRatio: number;
  dspAgreementRatio: number;
  usedDtw: boolean;
}

export interface HybridAlignmentParams {
  aiChords: AiChordEventInput[];
  beats?: number[];
  downbeats?: number[];
  beatWindows?: DspBeatWindowInput[];
  dspChords?: ChordSegment[];
  sections?: MusicalSection[];
  durationSeconds?: number;
  maxDriftSec?: number;
  sigmaSec?: number;
  outOfChordPenalty?: number;
}

export interface HybridAlignmentResult {
  chords: HybridAlignedChordSegment[];
  stats: HybridAlignmentStats;
}

const CHORD_TYPE_INTERVALS: Record<ChordType, number[]> = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  power: [0, 7],
  dom7: [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  '7sus4': [0, 5, 7, 10],
  add9: [0, 4, 7, 2],
  madd9: [0, 3, 7, 2],
  '6': [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  m9: [0, 3, 7, 10, 2],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10],
  aug: [0, 4, 8]
};

let cachedTemplateMap: Map<string, ChordTemplate> | null = null;
let cachedAllTemplates: ChordTemplate[] | null = null;

function getTemplateCache(): { map: Map<string, ChordTemplate>; list: ChordTemplate[] } {
  if (!cachedTemplateMap || !cachedAllTemplates) {
    cachedAllTemplates = buildAllChordTemplates(DEFAULT_OVERTONE_DECAY);
    cachedTemplateMap = new Map();
    for (const tpl of cachedAllTemplates) {
      cachedTemplateMap.set(tpl.chord, tpl);
    }
  }
  return { map: cachedTemplateMap, list: cachedAllTemplates };
}

function getOrBuildTemplate(chord: string): ChordTemplate | null {
  const parsed = parseChordSymbol(chord);
  if (parsed.isNoChord || parsed.rootIndex < 0) return null;

  const { map } = getTemplateCache();
  const cached = map.get(parsed.baseChord);
  if (cached) return cached;

  const intervals = CHORD_TYPE_INTERVALS[parsed.type] ?? [0, 4, 7];
  const { vector, pitchMask } = buildOvertoneTemplateVector(
    parsed.rootIndex,
    intervals,
    undefined,
    DEFAULT_OVERTONE_DECAY
  );
  return {
    chord: parsed.baseChord,
    rootIndex: parsed.rootIndex,
    type: parsed.type,
    vector,
    pitchMask
  };
}

/**
 * Parses timestamps in `"mm:ss"`, `"mm:ss.xx"`, or `"hh:mm:ss"` format into seconds.
 */
export function parseTimestampToSeconds(raw: string | number | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, raw);
  }
  if (typeof raw !== 'string') return 0;
  const cleaned = raw.trim().replace(/^\[|\]$/g, '');
  if (!cleaned) return 0;

  const parts = cleaned.split(':').map((p) => Number(p.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 1) {
    return parts[0];
  }
  return 0;
}

/**
 * Formats seconds into `"m:ss"` clock notation used by chord timelines.
 */
export function formatSecondsToTimestamp(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function l2Normalize12(vec: number[] | Float32Array): Float32Array {
  const out = new Float32Array(12);
  let sumSq = 0;
  for (let i = 0; i < 12; i++) {
    const v = Math.max(0, Number(vec[i]) || 0);
    out[i] = v;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm > 1e-8) {
    for (let i = 0; i < 12; i++) out[i] /= norm;
  }
  return out;
}

/**
 * Computes a normalized [0..1] harmonic change novelty curve from sequential
 * beat/window chroma vectors using cosine distance between consecutive frames.
 */
export function computeChromaNoveltyCurve(
  windows: ReadonlyArray<{ chroma: number[] | Float32Array }>
): number[] {
  const n = windows.length;
  if (n === 0) return [];
  const raw = new Float32Array(n);
  let prev = l2Normalize12(windows[0].chroma);
  let maxVal = 0;

  for (let i = 1; i < n; i++) {
    const cur = l2Normalize12(windows[i].chroma);
    let dot = 0;
    for (let c = 0; c < 12; c++) {
      dot += prev[c] * cur[c];
    }
    const dist = clamp(1 - dot, 0, 1);
    raw[i] = dist;
    if (dist > maxVal) maxVal = dist;
    prev = cur;
  }

  // First frame always has moderate change salience so song-start chords anchor cleanly
  raw[0] = maxVal > 0 ? maxVal * 0.65 : 0.5;
  const denom = maxVal > 1e-6 ? maxVal : 1;
  return Array.from(raw, (v) => Number(clamp(v / denom, 0, 1).toFixed(4)));
}

/**
 * Scores a chord symbol (including slash bass bonus if bassChroma is provided)
 * against a 12-bin chroma vector using the shared overtone template scorer.
 */
export function scoreChordAgainstChroma(
  chord: string,
  chroma: number[] | Float32Array,
  options?: {
    bassChroma?: number[] | Float32Array;
    outOfChordPenalty?: number;
  }
): number {
  const tpl = getOrBuildTemplate(chord);
  if (!tpl) return 0;

  const baseScore = scoreChordTemplateWithPenalty(
    chroma,
    tpl,
    options?.outOfChordPenalty ?? DEFAULT_OUT_OF_CHORD_PENALTY
  );

  // Subtle bonus when a slash chord's explicit bass matches low-band energy
  const parsed = parseChordSymbol(chord);
  if (parsed.bassIndex >= 0 && options?.bassChroma && options.bassChroma.length >= 12) {
    let bassMax = 0;
    for (let i = 0; i < 12; i++) {
      const v = options.bassChroma[i] || 0;
      if (v > bassMax) bassMax = v;
    }
    if (bassMax > 1e-6) {
      const bassRatio = (options.bassChroma[parsed.bassIndex] || 0) / bassMax;
      return clamp(baseScore + (bassRatio - 0.35) * 0.14, -0.5, 1.1);
    }
  }

  return clamp(baseScore, -0.5, 1.0);
}

/**
 * Extracts compact, serializable DSP hints safe to send alongside `/api/analyze-audio`.
 */
export function extractHybridDspPromptHints(
  anchor?: HybridDspAnchorContext | null
): HybridDspPromptHints | null {
  if (!anchor) return null;

  const hints: HybridDspPromptHints = {};
  if (typeof anchor.tempo === 'number' && Number.isFinite(anchor.tempo) && anchor.tempo >= 30 && anchor.tempo <= 260) {
    hints.tempo = Math.round(anchor.tempo);
  }
  if (typeof anchor.timeSignature === 'string' && anchor.timeSignature.trim()) {
    hints.timeSignature = anchor.timeSignature.trim().slice(0, 12);
  }
  if (typeof anchor.key === 'string' && anchor.key.trim()) {
    hints.key = anchor.key.trim().slice(0, 12);
  }
  if (typeof anchor.scale === 'string' && anchor.scale.trim()) {
    hints.scale = anchor.scale.trim().slice(0, 24);
  }
  if (typeof anchor.durationSeconds === 'number' && Number.isFinite(anchor.durationSeconds) && anchor.durationSeconds > 0) {
    hints.durationSeconds = Number(anchor.durationSeconds.toFixed(1));
  }
  if (typeof anchor.tuning === 'string' && anchor.tuning.trim()) {
    hints.tuning = anchor.tuning.trim().slice(0, 48);
  }
  if (Array.isArray(anchor.downbeats) && anchor.downbeats.length > 0) {
    hints.barCount = anchor.downbeats.length;
    if (anchor.downbeats.length >= 2) {
      const diffs: number[] = [];
      for (let i = 1; i < anchor.downbeats.length; i++) {
        const d = anchor.downbeats[i] - anchor.downbeats[i - 1];
        if (d > 0.3 && d < 12) diffs.push(d);
      }
      if (diffs.length > 0) {
        diffs.sort((a, b) => a - b);
        hints.downbeatIntervalSec = Number(diffs[Math.floor(diffs.length / 2)].toFixed(2));
      }
    }
  }
  if (Array.isArray(anchor.sections) && anchor.sections.length > 0) {
    hints.sections = anchor.sections.slice(0, 20).map((sec) => ({
      label: String(sec.label || sec.type || 'Sección').slice(0, 32),
      startTime: Number(Math.max(0, sec.startTime || 0).toFixed(1)),
      endTime: Number(Math.max(0, sec.endTime || 0).toFixed(1))
    }));
  }

  return Object.keys(hints).length > 0 ? hints : null;
}

/**
 * Formats DSP anchor hints into a compact Spanish context block for Gemini's prompt.
 */
export function buildHybridAnchorPromptSummary(hints?: HybridDspPromptHints | null): string {
  if (!hints) return '';
  const lines: string[] = [];
  if (hints.tempo) lines.push(`- Tempo local estimado: ${hints.tempo} BPM`);
  if (hints.timeSignature) lines.push(`- Compás local estimado: ${hints.timeSignature}`);
  if (hints.key) {
    lines.push(`- Tonalidad local orientativa: ${hints.key}${hints.scale ? ` (${hints.scale})` : ''}`);
  }
  if (hints.tuning) lines.push(`- Afinación estimada: ${hints.tuning}`);
  if (hints.durationSeconds) lines.push(`- Duración total: ${hints.durationSeconds.toFixed(1)} s`);
  if (hints.barCount) {
    const barHint = hints.downbeatIntervalSec ? ` (~${hints.downbeatIntervalSec}s por compás)` : '';
    lines.push(`- Compases detectados en la rejilla: ${hints.barCount}${barHint}`);
  }
  if (Array.isArray(hints.sections) && hints.sections.length > 0) {
    const secList = hints.sections
      .slice(0, 12)
      .map((s) => `${s.label} [${formatSecondsToTimestamp(s.startTime)}–${formatSecondsToTimestamp(s.endTime)}]`)
      .join(', ');
    lines.push(`- Secciones detectadas localmente: ${secList}`);
  }
  if (lines.length === 0) return '';
  return `\nReferencia métrica y estructural precalculada con DSP local (úsalas como guía para alinear cambios a inicios de compás sin inventar cortes innecesarios; corrige tonalidad o acordes si el audio demuestra otra cosa):\n${lines.join('\n')}\n`;
}

function isNearAnyDownbeat(time: number, downbeats: number[], tolSec: number): boolean {
  if (downbeats.length === 0) return false;
  let lo = 0;
  let hi = downbeats.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const d = downbeats[mid];
    if (Math.abs(d - time) <= tolSec) return true;
    if (d < time) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

function averageChromaRange(
  windows: DspBeatWindowInput[],
  startTime: number,
  endTime: number
): Float32Array | null {
  const sum = new Float32Array(12);
  let count = 0;
  for (const w of windows) {
    if (w.endTime > startTime && w.startTime < endTime) {
      for (let i = 0; i < 12; i++) {
        sum[i] += Math.max(0, Number(w.chroma[i]) || 0);
      }
      count++;
    }
  }
  if (count === 0) return null;
  for (let i = 0; i < 12; i++) sum[i] /= count;
  return sum;
}

function findOverlappingDspChord(
  dspChords: ChordSegment[] | undefined,
  startTime: number,
  endTime: number
): ChordSegment | undefined {
  if (!dspChords || dspChords.length === 0) return undefined;
  let best: ChordSegment | undefined;
  let bestOverlap = 0;
  for (const seg of dspChords) {
    const overlap = Math.min(endTime, seg.endTime) - Math.max(startTime, seg.startTime);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = seg;
    }
  }
  return best;
}

function chordsHarmonicMatch(a: string, b: string): boolean {
  const pa = parseChordSymbol(a);
  const pb = parseChordSymbol(b);
  if (pa.isNoChord || pb.isNoChord) return false;
  if (pa.rootIndex !== pb.rootIndex) return false;
  const minorSet = new Set<ChordType>(['minor', 'min7', 'madd9', 'm6', 'm9', 'dim', 'dim7', 'm7b5']);
  return minorSet.has(pa.type) === minorSet.has(pb.type);
}

function buildTopCandidates(
  aiChord: string,
  aiScore: number,
  avgChroma: Float32Array | null,
  dspSeg?: ChordSegment
): ChordCandidate[] {
  const candidates: ChordCandidate[] = [];
  const seen = new Set<string>();
  const pushUnique = (chord: string, score: number) => {
    const clean = chord.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    candidates.push({ chord: clean, score: Number(clamp(score, 0.05, 0.99).toFixed(2)) });
  };

  pushUnique(aiChord, aiScore);
  if (dspSeg?.chord) {
    const dspScore = avgChroma ? Math.max(0.25, scoreChordAgainstChroma(dspSeg.chord, avgChroma)) : (dspSeg.confidence ?? 0.6);
    pushUnique(dspSeg.chord, dspScore);
  }
  if (avgChroma) {
    const { list } = getTemplateCache();
    const scored = list
      .filter((t) => !seen.has(t.chord))
      .map((t) => ({
        chord: t.chord,
        score: scoreChordTemplateWithPenalty(avgChroma, t, DEFAULT_OUT_OF_CHORD_PENALTY)
      }))
      .sort((a, b) => b.score - a.score);
    for (const item of scored) {
      if (candidates.length >= 3) break;
      if (item.score > 0.25) pushUnique(item.chord, item.score);
    }
  }
  return candidates.slice(0, 3);
}

function normalizeAnchorGrid(
  params: HybridAlignmentParams
): { gridTimes: number[]; windows: Array<DspBeatWindowInput | null>; hasChroma: boolean } {
  const beatWindows = Array.isArray(params.beatWindows)
    ? [...params.beatWindows].sort((a, b) => a.startTime - b.startTime)
    : [];
  const beats = Array.isArray(params.beats)
    ? [...params.beats].filter((t) => Number.isFinite(t) && t >= 0).sort((a, b) => a - b)
    : [];

  if (beats.length >= 2) {
    const windows = beats.map((t) => {
      if (beatWindows.length === 0) return null;
      let best: DspBeatWindowInput | null = null;
      let bestDist = Infinity;
      for (const w of beatWindows) {
        const d = Math.abs(w.startTime - t);
        if (d < bestDist) {
          bestDist = d;
          best = w;
        }
      }
      return bestDist <= 0.85 ? best : null;
    });
    const hasChroma = windows.some((w) => w !== null && w.chroma.length >= 12);
    return { gridTimes: beats, windows, hasChroma };
  }

  if (beatWindows.length >= 2) {
    return {
      gridTimes: beatWindows.map((w) => w.startTime),
      windows: beatWindows,
      hasChroma: beatWindows.some((w) => w.chroma.length >= 12)
    };
  }

  return { gridTimes: [], windows: [], hasChroma: false };
}

/**
 * Aligns coarse Gemini chord change events onto the local beat/downbeat & HPCP
 * chromagram grid using constrained monotonic Dynamic Programming.
 */
export function alignAiChordsToDspGrid(params: HybridAlignmentParams): HybridAlignmentResult {
  const rawList = (params.aiChords || [])
    .map((item) => ({
      chord: String(item.chord || '').trim(),
      section: item.section,
      aiTime: parseTimestampToSeconds(item.seconds !== undefined ? item.seconds : item.timestamp),
      aiConfidence: item.confidence
    }))
    .filter((item) => item.chord && item.chord !== 'N.C.')
    .sort((a, b) => a.aiTime - b.aiTime);

  // Deduplicate consecutive identical chords while preserving section tags
  const aiEvents: typeof rawList = [];
  for (const item of rawList) {
    const prev = aiEvents[aiEvents.length - 1];
    if (prev && prev.chord === item.chord) {
      if (!prev.section && item.section) prev.section = item.section;
      continue;
    }
    aiEvents.push({ ...item });
  }

  if (aiEvents.length === 0) {
    return {
      chords: [],
      stats: {
        alignedCount: 0,
        meanShiftSec: 0,
        maxShiftSec: 0,
        downbeatSnapRatio: 0,
        dspAgreementRatio: 0,
        usedDtw: false
      }
    };
  }

  const downbeats = Array.isArray(params.downbeats)
    ? [...params.downbeats].filter((t) => Number.isFinite(t) && t >= 0).sort((a, b) => a - b)
    : [];
  const { gridTimes, windows, hasChroma } = normalizeAnchorGrid(params);
  const inferredEnd =
    (typeof params.durationSeconds === 'number' && params.durationSeconds > 0
      ? params.durationSeconds
      : undefined) ??
    (gridTimes.length > 0 ? gridTimes[gridTimes.length - 1] + 2.0 : undefined) ??
    aiEvents[aiEvents.length - 1].aiTime + 4.0;

  // Fallback when no beat/window grid is available
  if (gridTimes.length < 2) {
    const fallbackChords: HybridAlignedChordSegment[] = aiEvents.map((ev, idx) => {
      const startTime = Number(ev.aiTime.toFixed(3));
      const endTime = Number(
        Math.max(startTime + 0.5, idx + 1 < aiEvents.length ? aiEvents[idx + 1].aiTime : inferredEnd).toFixed(3)
      );
      const dspSeg = findOverlappingDspChord(params.dspChords, startTime, endTime);
      const agrees = dspSeg ? chordsHarmonicMatch(ev.chord, dspSeg.chord) : false;
      return {
        startTime,
        endTime,
        seconds: Number(startTime.toFixed(2)),
        timestamp: formatSecondsToTimestamp(startTime),
        aiTimestampSec: Number(ev.aiTime.toFixed(3)),
        shiftSec: 0,
        snappedToDownbeat: isNearAnyDownbeat(startTime, downbeats, 0.12),
        chord: ev.chord,
        section: ev.section,
        dspChord: dspSeg?.chord,
        confidence: Number((ev.aiConfidence ?? (agrees ? 0.88 : 0.78)).toFixed(2)),
        inversion: classifyChordInversion(ev.chord),
        candidates: buildTopCandidates(ev.chord, ev.aiConfidence ?? 0.78, null, dspSeg)
      };
    });
    const agreeCount = fallbackChords.filter((c) => c.dspChord && chordsHarmonicMatch(c.chord, c.dspChord)).length;
    return {
      chords: fallbackChords,
      stats: {
        alignedCount: fallbackChords.length,
        meanShiftSec: 0,
        maxShiftSec: 0,
        downbeatSnapRatio: 0,
        dspAgreementRatio: fallbackChords.length > 0 ? Number((agreeCount / fallbackChords.length).toFixed(2)) : 0,
        usedDtw: false
      }
    };
  }

  const B = gridTimes.length;
  const K = aiEvents.length;
  const medianBeatSec = (() => {
    const diffs: number[] = [];
    for (let i = 1; i < B; i++) {
      const d = gridTimes[i] - gridTimes[i - 1];
      if (d > 0.15 && d < 2.5) diffs.push(d);
    }
    if (diffs.length === 0) return 0.5;
    diffs.sort((a, b) => a - b);
    return diffs[Math.floor(diffs.length / 2)];
  })();

  const downbeatTol = Math.max(0.08, medianBeatSec * 0.25);
  const isDownbeat = gridTimes.map((t) => isNearAnyDownbeat(t, downbeats, downbeatTol));

  const validChromaWindows = windows.map((w) => ({
    chroma: w && w.chroma.length >= 12 ? w.chroma : new Float32Array(12)
  }));
  const novelty = hasChroma ? computeChromaNoveltyCurve(validChromaWindows) : new Array(B).fill(0);

  const maxDriftSec = params.maxDriftSec ?? Math.max(2.0, medianBeatSec * 4.5);
  const sigmaSec = params.sigmaSec ?? Math.max(0.95, medianBeatSec * 2.8);
  const strictMonotonic = B >= K;

  // Build candidate beat indices for each AI event k (always non-empty)
  const candidateBeats: number[][] = aiEvents.map((ev) => {
    const list: number[] = [];
    for (let b = 0; b < B; b++) {
      if (Math.abs(gridTimes[b] - ev.aiTime) <= maxDriftSec) {
        list.push(b);
      }
    }
    if (list.length === 0) {
      // Nearest beat fallback if AI timestamp lies slightly outside range
      let nearest = 0;
      let bestDist = Infinity;
      for (let b = 0; b < B; b++) {
        const d = Math.abs(gridTimes[b] - ev.aiTime);
        if (d < bestDist) {
          bestDist = d;
          nearest = b;
        }
      }
      list.push(nearest);
    }
    return list;
  });

  // Precompute local score S[k][b] = chroma match (averaged over next 1..2 beats) + novelty + downbeat + temporal prior
  const localScore = (k: number, b: number): number => {
    const ev = aiEvents[k];
    const dt = gridTimes[b] - ev.aiTime;
    const temporalPrior = Math.exp(-0.5 * (dt / sigmaSec) * (dt / sigmaSec));

    let acousticScore = 0.5;
    if (hasChroma) {
      // Look ahead up to 2 beats (or until next event's nominal time) to measure sustained chord fit
      const w0 = windows[b];
      const w1 = b + 1 < B ? windows[b + 1] : null;
      if (w0 && w0.chroma.length >= 12) {
        const s0 = scoreChordAgainstChroma(ev.chord, w0.chroma, {
          bassChroma: w0.bassChroma,
          outOfChordPenalty: params.outOfChordPenalty
        });
        if (w1 && w1.chroma.length >= 12 && gridTimes[b + 1] - gridTimes[b] <= medianBeatSec * 1.6) {
          const s1 = scoreChordAgainstChroma(ev.chord, w1.chroma, {
            bassChroma: w1.bassChroma,
            outOfChordPenalty: params.outOfChordPenalty
          });
          acousticScore = s0 * 0.65 + s1 * 0.35;
        } else {
          acousticScore = s0;
        }
      }
      // Bonus when the chord actually transitions cleanly at beat b (prev beat was different)
      if (k > 0 && b > 0 && windows[b - 1] && windows[b - 1]!.chroma.length >= 12) {
        const prevChordFitHere = scoreChordAgainstChroma(aiEvents[k - 1].chord, windows[b]!.chroma, {
          outOfChordPenalty: params.outOfChordPenalty
        });
        const curChordFitPrev = scoreChordAgainstChroma(ev.chord, windows[b - 1]!.chroma, {
          outOfChordPenalty: params.outOfChordPenalty
        });
        const prevChordFitPrev = scoreChordAgainstChroma(aiEvents[k - 1].chord, windows[b - 1]!.chroma, {
          outOfChordPenalty: params.outOfChordPenalty
        });
        const switchContrast = (acousticScore - prevChordFitHere) + (prevChordFitPrev - curChordFitPrev);
        acousticScore += clamp(switchContrast * 0.45, -0.35, 0.72);
      }
    }

    const downbeatBonus = isDownbeat[b] ? 0.48 : 0;
    const noveltyBonus = novelty[b] * 0.62;

    return temporalPrior * 0.55 + acousticScore * 1.35 + downbeatBonus + noveltyBonus;
  };

  // Monotonic DP over candidate beat indices
  const dp: number[][] = Array.from({ length: K }, (_, k) => new Array(candidateBeats[k].length).fill(-Infinity));
  const back: number[][] = Array.from({ length: K }, (_, k) => new Array(candidateBeats[k].length).fill(-1));

  for (let i = 0; i < candidateBeats[0].length; i++) {
    dp[0][i] = localScore(0, candidateBeats[0][i]);
  }

  for (let k = 1; k < K; k++) {
    const curList = candidateBeats[k];
    const prevList = candidateBeats[k - 1];
    const expectedGap = Math.max(medianBeatSec * 0.75, aiEvents[k].aiTime - aiEvents[k - 1].aiTime);

    for (let i = 0; i < curList.length; i++) {
      const b = curList[i];
      const em = localScore(k, b);
      let bestScore = -Infinity;
      let bestPrev = -1;

      for (let j = 0; j < prevList.length; j++) {
        const pb = prevList[j];
        if (strictMonotonic && b <= pb) continue;
        if (!strictMonotonic && b < pb) continue;
        if (dp[k - 1][j] === -Infinity) continue;

        const actualGap = gridTimes[b] - gridTimes[pb];
        // Gentle duration-consistency penalty so aligned spacing tracks Gemini's phrasing without fighting real barlines
        const gapRatio = (actualGap - expectedGap) / Math.max(1.0, expectedGap);
        const gapPenalty = Math.min(0.65, gapRatio * gapRatio * 0.12);

        const cand = dp[k - 1][j] + em - gapPenalty;
        if (cand > bestScore) {
          bestScore = cand;
          bestPrev = j;
        }
      }

      // If strict monotonic window left no valid predecessor, allow the closest reachable predecessor
      if (bestPrev === -1) {
        for (let j = 0; j < prevList.length; j++) {
          if (dp[k - 1][j] === -Infinity) continue;
          const penalty = Math.abs(gridTimes[b] - gridTimes[prevList[j]]) * 0.25 + (b <= prevList[j] ? 2.5 : 0);
          const cand = dp[k - 1][j] + em - penalty;
          if (cand > bestScore) {
            bestScore = cand;
            bestPrev = j;
          }
        }
      }

      dp[k][i] = bestScore;
      back[k][i] = bestPrev;
    }
  }

  // Backtrack optimal beat assignment
  let lastIdx = 0;
  let lastBest = -Infinity;
  for (let i = 0; i < dp[K - 1].length; i++) {
    if (dp[K - 1][i] > lastBest) {
      lastBest = dp[K - 1][i];
      lastIdx = i;
    }
  }

  const chosenBeatIdx = new Array<number>(K);
  let ptr = lastIdx;
  for (let k = K - 1; k >= 0; k--) {
    chosenBeatIdx[k] = candidateBeats[k][Math.max(0, ptr)];
    ptr = ptr >= 0 ? back[k][ptr] : 0;
  }

  // Assemble aligned segments with confidence, DSP agreement, and Top-3 candidates
  const chromaSource = windows.filter((w): w is DspBeatWindowInput => w !== null && w.chroma.length >= 12);
  let shiftSum = 0;
  let maxShift = 0;
  let downbeatCount = 0;
  let dspAgreeCount = 0;

  const aligned: HybridAlignedChordSegment[] = [];
  for (let k = 0; k < K; k++) {
    const bIdx = chosenBeatIdx[k];
    const ev = aiEvents[k];
    const startTime = Number(gridTimes[bIdx].toFixed(3));
    const nextStart =
      k + 1 < K
        ? gridTimes[chosenBeatIdx[k + 1]]
        : inferredEnd;
    const endTime = Number(Math.max(startTime + Math.max(0.25, medianBeatSec * 0.5), nextStart).toFixed(3));
    const shiftSec = Number((startTime - ev.aiTime).toFixed(3));
    const snapped = isDownbeat[bIdx];

    shiftSum += Math.abs(shiftSec);
    if (Math.abs(shiftSec) > maxShift) maxShift = Math.abs(shiftSec);
    if (snapped) downbeatCount++;

    const avgChroma = chromaSource.length > 0 ? averageChromaRange(chromaSource, startTime, endTime) : null;
    const chromaFit = avgChroma
      ? clamp(scoreChordAgainstChroma(ev.chord, avgChroma, { outOfChordPenalty: params.outOfChordPenalty }), 0, 1)
      : 0.72;
    const dspSeg = findOverlappingDspChord(params.dspChords, startTime, endTime);
    const agreesWithDsp = dspSeg ? chordsHarmonicMatch(ev.chord, dspSeg.chord) : false;
    if (agreesWithDsp) dspAgreeCount++;

    const proximity = Math.exp(-0.5 * (shiftSec / (sigmaSec * 1.4)) * (shiftSec / (sigmaSec * 1.4)));
    const confidence = clamp(
      chromaFit * 0.48 + proximity * 0.22 + (agreesWithDsp ? 0.22 : 0.08) + (snapped ? 0.08 : 0),
      0.25,
      0.98
    );

    aligned.push({
      startTime,
      endTime,
      seconds: Number(startTime.toFixed(2)),
      timestamp: formatSecondsToTimestamp(startTime),
      aiTimestampSec: Number(ev.aiTime.toFixed(3)),
      shiftSec,
      snappedToDownbeat: snapped,
      chord: ev.chord,
      confidence: Number(confidence.toFixed(2)),
      strength: Number(chromaFit.toFixed(2)),
      ...(ev.section ? { section: ev.section } : {}),
      ...(dspSeg?.chord ? { dspChord: dspSeg.chord } : {}),
      ...(dspSeg?.lowestMidi !== undefined ? { lowestMidi: dspSeg.lowestMidi } : {}),
      ...(dspSeg?.centroidMidi !== undefined ? { centroidMidi: dspSeg.centroidMidi } : {}),
      ...(dspSeg?.suggestedBaseFret !== undefined ? { suggestedBaseFret: dspSeg.suggestedBaseFret } : {}),
      inversion: classifyChordInversion(ev.chord),
      candidates: buildTopCandidates(ev.chord, confidence, avgChroma, dspSeg)
    });
  }

  return {
    chords: aligned,
    stats: {
      alignedCount: aligned.length,
      meanShiftSec: Number((shiftSum / aligned.length).toFixed(3)),
      maxShiftSec: Number(maxShift.toFixed(3)),
      downbeatSnapRatio: Number((downbeatCount / aligned.length).toFixed(2)),
      dspAgreementRatio: Number((dspAgreeCount / aligned.length).toFixed(2)),
      usedDtw: true
    }
  };
}

/**
 * Merges Gemini's semantic analysis with local DSP rhythmic/tuning/spectral anchors.
 * Returns a unified result tagged `source: 'hybrid_ai_dsp'`.
 */
export function mergeHybridAnalysisResult<
  T extends {
    tempo: number;
    tempoConfidence?: number;
    tempoOffset?: number;
    leadingSilenceSec?: number;
    rawTempo?: number;
    alternativeTempos?: number[];
    beats?: number[];
    downbeats?: number[];
    key: string;
    scale: string;
    chroma?: number[];
    timeSignature: string;
    tuning?: string;
    detuningCents?: number;
    referenceA4Hz?: number;
    suggestedCapoFret?: number;
    suggestedCapoKey?: string;
    durationSeconds: number;
    chordProgression: string;
    chords: Array<{
      timestamp: string;
      seconds?: number;
      startTime?: number;
      endTime?: number;
      chord: string;
      section?: string;
      confidence?: number;
      strength?: number;
      lowestMidi?: number;
      centroidMidi?: number;
      suggestedBaseFret?: number;
      inversion?: 'root' | '1st' | '2nd' | '3rd' | 'slash';
      candidates?: ChordCandidate[];
    }>;
    sections?: MusicalSection[];
    musicalNotes?: string;
    suggestedLyricsChords?: string;
    rhythmAnalysis?: import('./rhythmPatternExtractor').ExtractedRhythmAnalysis;
    pipelineTag?: string;
    source: string;
  }
>(
  aiResult: T,
  dspAnchor?: HybridDspAnchorContext | null
): { merged: T & { source: 'hybrid_ai_dsp'; pipelineTag: string }; stats: HybridAlignmentStats } {
  const alignment = alignAiChordsToDspGrid({
    aiChords: aiResult.chords,
    beats: dspAnchor?.beats,
    downbeats: dspAnchor?.downbeats,
    beatWindows: dspAnchor?.beatWindows,
    dspChords: dspAnchor?.dspChords,
    sections: dspAnchor?.sections,
    durationSeconds: dspAnchor?.durationSeconds || aiResult.durationSeconds
  });

  const mergedChords = alignment.chords.length > 0
    ? alignment.chords.map((c) => ({
        timestamp: c.timestamp,
        seconds: c.seconds,
        startTime: c.startTime,
        endTime: c.endTime,
        chord: c.chord,
        section: c.section,
        confidence: c.confidence,
        strength: c.strength,
        lowestMidi: c.lowestMidi,
        centroidMidi: c.centroidMidi,
        suggestedBaseFret: c.suggestedBaseFret,
        inversion: c.inversion,
        candidates: c.candidates
      }))
    : aiResult.chords;

  const snapPct = Math.round(alignment.stats.downbeatSnapRatio * 100);
  const hybridNoteSuffix = alignment.stats.usedDtw
    ? ` [Fusión híbrida IA+DSP: ${alignment.stats.alignedCount} acordes alineados a la rejilla local, desfase medio ${alignment.stats.meanShiftSec.toFixed(2)}s, ${snapPct}% en inicio de compás.]`
    : '';

  const merged: T & { source: 'hybrid_ai_dsp'; pipelineTag: string } = {
    ...aiResult,
    // Keep precise local DSP rhythm/tuning anchors when present
    tempo: dspAnchor?.tempo && dspAnchor.tempo > 0 ? dspAnchor.tempo : aiResult.tempo,
    tempoOffset: dspAnchor?.tempoOffset ?? aiResult.tempoOffset,
    leadingSilenceSec: dspAnchor?.leadingSilenceSec ?? aiResult.leadingSilenceSec,
    beats: dspAnchor?.beats && dspAnchor.beats.length > 0 ? dspAnchor.beats : aiResult.beats,
    downbeats: dspAnchor?.downbeats && dspAnchor.downbeats.length > 0 ? dspAnchor.downbeats : aiResult.downbeats,
    timeSignature: dspAnchor?.timeSignature || aiResult.timeSignature,
    detuningCents: dspAnchor?.detuningCents ?? aiResult.detuningCents,
    referenceA4Hz: dspAnchor?.referenceA4Hz ?? aiResult.referenceA4Hz,
    tuning: dspAnchor?.tuning || aiResult.tuning,
    suggestedCapoFret: dspAnchor?.suggestedCapoFret ?? aiResult.suggestedCapoFret,
    suggestedCapoKey: dspAnchor?.suggestedCapoKey ?? aiResult.suggestedCapoKey,
    chroma: dspAnchor?.chroma ?? aiResult.chroma,
    sections: dspAnchor?.sections && dspAnchor.sections.length > 0 ? dspAnchor.sections : aiResult.sections,
    durationSeconds:
      dspAnchor?.durationSeconds && dspAnchor.durationSeconds > 0
        ? dspAnchor.durationSeconds
        : aiResult.durationSeconds,
    chords: mergedChords,
    musicalNotes: `${aiResult.musicalNotes || 'Análisis armónico híbrido IA + DSP.'}${hybridNoteSuffix}`,
    pipelineTag: 'Hybrid Gemini+DSP DTW',
    source: 'hybrid_ai_dsp'
  };

  return { merged, stats: alignment.stats };
}
