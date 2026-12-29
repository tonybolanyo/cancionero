import type { ChordCandidate, SavedChordSegment } from '../../types/song';
import {
  type FunctionalKeyContext,
  scoreFunctionalChordTransition
} from '../music/functionalTransitions';
import { mergeLockedChords } from './analysisMerge';

export type ChordEngineMode = 'hpcp_viterbi' | 'onnx_webgpu';

export interface NeuralModelDescriptor {
  id: string;
  label: string;
  modelUrl: string;
  approxSizeMb: number;
  vocabularySize: number;
  frameRateHz: number;
  cacheKey: string;
}

export interface WebGpuSupportStatus {
  supported: boolean;
  wasmAvailable: boolean;
  recommendedMode: ChordEngineMode;
  reason?: string;
}

export interface NeuralChordFrameProb {
  /** Frame center time in seconds. */
  time: number;
  /** Probability distribution aligned index-for-index with `vocabulary`. */
  probs: Float32Array | number[];
}

export interface NeuralChordDecodeOptions {
  /** Audio end time in seconds (defaults to last beat/frame end). */
  durationSeconds?: number;
  /** Minimum probability threshold to consider a beat non-N (no-chord). Default 0.12. */
  minChordProbability?: number;
  /** Number of Top-K candidate chords to attach per segment. Default 3. */
  topK?: number;
  /** Merge adjacent beat windows that resolve to the same chord symbol. Default true. */
  mergeAdjacentSameChord?: boolean;
  /** Optional previously locked (`locked: true`) segments to preserve verbatim. */
  lockedChords?: SavedChordSegment[];
}

/**
 * Safely probes WebGPU and WASM availability in browser, Worker, or SSR/Node runtimes.
 */
export async function probeWebGpuChordSupport(): Promise<WebGpuSupportStatus> {
  const wasmAvailable =
    typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';

  const nav = typeof globalThis !== 'undefined'
    ? (globalThis as { navigator?: { gpu?: { requestAdapter?: () => Promise<unknown | null> } } }).navigator
    : undefined;

  if (!nav?.gpu || typeof nav.gpu.requestAdapter !== 'function') {
    return {
      supported: false,
      wasmAvailable,
      recommendedMode: 'hpcp_viterbi',
      reason: 'WebGPU no está disponible en este entorno; se usa el motor nativo HPCP + Viterbi.'
    };
  }

  try {
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) {
      return {
        supported: false,
        wasmAvailable,
        recommendedMode: 'hpcp_viterbi',
        reason: 'No se encontró un adaptador GPU compatible con WebGPU.'
      };
    }
    return {
      supported: true,
      wasmAvailable,
      recommendedMode: 'onnx_webgpu'
    };
  } catch (err) {
    return {
      supported: false,
      wasmAvailable,
      recommendedMode: 'hpcp_viterbi',
      reason: err instanceof Error ? err.message : 'Fallo consultando el adaptador WebGPU.'
    };
  }
}

/**
 * Resolves the active chord recognition engine mode cleanly, falling back to
 * `hpcp_viterbi` whenever neural mode is unavailable or no model weights are cached.
 */
export function resolveChordEngineMode(
  requested: ChordEngineMode,
  context: { webGpuSupported: boolean; modelLoaded: boolean }
): { activeMode: ChordEngineMode; fallbackReason?: string } {
  if (requested === 'hpcp_viterbi') {
    return { activeMode: 'hpcp_viterbi' };
  }
  if (!context.webGpuSupported) {
    return {
      activeMode: 'hpcp_viterbi',
      fallbackReason: 'WebGPU no disponible; respaldo automático a HPCP + Viterbi.'
    };
  }
  if (!context.modelLoaded) {
    return {
      activeMode: 'hpcp_viterbi',
      fallbackReason: 'Pesos del modelo ONNX no descargados; respaldo automático a HPCP + Viterbi.'
    };
  }
  return { activeMode: 'onnx_webgpu' };
}

/**
 * Aggregates frame-level neural chord probabilities onto beat boundaries, attaches Top-K
 * candidates + confidence, optionally merges consecutive identical chords, and strictly
 * preserves any `locked: true` human edits via `mergeLockedChords`.
 */
export function decodeNeuralProbsToBeatChords(
  frames: NeuralChordFrameProb[],
  beats: number[],
  vocabulary: string[],
  options: NeuralChordDecodeOptions = {}
): SavedChordSegment[] {
  if (frames.length === 0 || vocabulary.length === 0) {
    return mergeLockedChords([], options.lockedChords) ?? [];
  }

  const minProb = options.minChordProbability ?? 0.12;
  const topK = Math.max(1, Math.min(5, options.topK ?? 3));
  const mergeAdjacent = options.mergeAdjacentSameChord ?? true;
  const vocabSize = vocabulary.length;

  const sortedFrames = [...frames]
    .filter((f) => f && Number.isFinite(f.time) && f.probs.length > 0)
    .sort((a, b) => a.time - b.time);

  if (sortedFrames.length === 0) {
    return mergeLockedChords([], options.lockedChords) ?? [];
  }

  const maxFrameTime = sortedFrames[sortedFrames.length - 1].time;
  const inferredEnd =
    options.durationSeconds && options.durationSeconds > 0
      ? options.durationSeconds
      : maxFrameTime + 0.25;

  // Build beat windows [start, end)
  const cleanBeats = beats
    .filter((b) => Number.isFinite(b) && b >= 0)
    .sort((a, b) => a - b);

  const windows: Array<{ start: number; end: number }> = [];
  if (cleanBeats.length >= 2) {
    if (cleanBeats[0] > 0.2) {
      windows.push({ start: 0, end: cleanBeats[0] });
    }
    for (let i = 0; i < cleanBeats.length - 1; i++) {
      if (cleanBeats[i + 1] > cleanBeats[i]) {
        windows.push({ start: cleanBeats[i], end: cleanBeats[i + 1] });
      }
    }
    const lastBeat = cleanBeats[cleanBeats.length - 1];
    if (inferredEnd > lastBeat + 0.05) {
      windows.push({ start: lastBeat, end: inferredEnd });
    }
  } else {
    // Fixed 0.5s grid fallback if no beat grid was supplied
    for (let t = 0; t < inferredEnd; t += 0.5) {
      windows.push({ start: t, end: Math.min(inferredEnd, t + 0.5) });
    }
  }

  const rawSegments: SavedChordSegment[] = [];
  const acc = new Float64Array(vocabSize);

  for (const win of windows) {
    acc.fill(0);
    let count = 0;

    for (let i = 0; i < sortedFrames.length; i++) {
      const f = sortedFrames[i];
      if (f.time >= win.start && f.time < win.end) {
        const len = Math.min(vocabSize, f.probs.length);
        for (let c = 0; c < len; c++) {
          const p = f.probs[c];
          if (Number.isFinite(p) && p > 0) acc[c] += p;
        }
        count++;
      }
    }

    if (count === 0) {
      // Pick closest frame to window midpoint
      const mid = 0.5 * (win.start + win.end);
      let bestFrame = sortedFrames[0];
      let bestDist = Math.abs(bestFrame.time - mid);
      for (let i = 1; i < sortedFrames.length; i++) {
        const d = Math.abs(sortedFrames[i].time - mid);
        if (d < bestDist) {
          bestDist = d;
          bestFrame = sortedFrames[i];
        }
      }
      const len = Math.min(vocabSize, bestFrame.probs.length);
      for (let c = 0; c < len; c++) {
        const p = bestFrame.probs[c];
        if (Number.isFinite(p) && p > 0) acc[c] = p;
      }
      count = 1;
    }

    const ranked: Array<{ idx: number; prob: number }> = [];
    for (let c = 0; c < vocabSize; c++) {
      ranked.push({ idx: c, prob: acc[c] / count });
    }
    ranked.sort((a, b) => b.prob - a.prob);

    const best = ranked[0];
    if (!best || best.prob < minProb) continue;

    const bestLabel = vocabulary[best.idx];
    if (!bestLabel || bestLabel === 'N' || bestLabel === 'X') continue;

    const candidates: ChordCandidate[] = ranked
      .slice(0, topK)
      .filter((r) => vocabulary[r.idx] && vocabulary[r.idx] !== 'N' && vocabulary[r.idx] !== 'X')
      .map((r) => ({
        chord: vocabulary[r.idx],
        score: Number(r.prob.toFixed(4))
      }));

    rawSegments.push({
      startTime: Number(win.start.toFixed(3)),
      endTime: Number(win.end.toFixed(3)),
      chord: bestLabel,
      confidence: Number(Math.max(0, Math.min(1, best.prob)).toFixed(3)),
      candidates
    });
  }

  let output = rawSegments;
  if (mergeAdjacent && rawSegments.length > 1) {
    const merged: SavedChordSegment[] = [];
    for (const seg of rawSegments) {
      const prev = merged[merged.length - 1];
      if (prev && prev.chord === seg.chord && Math.abs(seg.startTime - prev.endTime) < 0.08) {
        const prevDur = Math.max(0.01, prev.endTime - prev.startTime);
        const segDur = Math.max(0.01, seg.endTime - seg.startTime);
        const totalDur = prevDur + segDur;
        prev.endTime = seg.endTime;
        if (typeof prev.confidence === 'number' && typeof seg.confidence === 'number') {
          prev.confidence = Number(
            ((prev.confidence * prevDur + seg.confidence * segDur) / totalDur).toFixed(3)
          );
        }
      } else {
        merged.push({ ...seg });
      }
    }
    output = merged;
  }

  return mergeLockedChords(output, options.lockedChords) ?? output;
}

export interface NeuralFunctionalViterbiOptions extends NeuralChordDecodeOptions {
  /** Key/mode context used to score functional chord transitions (e.g. V7 -> I). */
  keyContext?: FunctionalKeyContext | null;
  /** Weight of the directed functional transition score relative to log-probability. Default 0.55. */
  transitionWeight?: number;
  /** Penalty incurred when changing to a different chord on consecutive beat windows. Default 0.38. */
  switchPenalty?: number;
  /** Number of top candidate chords per beat considered in Viterbi DP. Default 8. */
  beamWidth?: number;
}

/**
 * Decodes neural frame-level chord probabilities onto beat windows using a
 * lightweight beam Viterbi pass guided by `scoreFunctionalChordTransition`.
 * Resolves ambiguous harmonies (e.g. relative minors, dom7/dim7, sus4) while
 * keeping Top-K candidates, confidence, and all `locked: true` human edits.
 */
export function decodeNeuralProbsWithFunctionalViterbi(
  frames: NeuralChordFrameProb[],
  beats: number[],
  vocabulary: string[],
  options: NeuralFunctionalViterbiOptions = {}
): SavedChordSegment[] {
  if (frames.length === 0 || vocabulary.length === 0) {
    return mergeLockedChords([], options.lockedChords) ?? [];
  }

  const minProb = options.minChordProbability ?? 0.12;
  const topK = Math.max(1, Math.min(5, options.topK ?? 3));
  const mergeAdjacent = options.mergeAdjacentSameChord ?? true;
  const beamWidth = Math.max(3, Math.min(16, options.beamWidth ?? 8));
  const transitionWeight = options.transitionWeight ?? 0.55;
  const switchPenalty = options.switchPenalty ?? 0.38;
  const keyContext = options.keyContext ?? null;
  const vocabSize = vocabulary.length;

  const sortedFrames = [...frames]
    .filter((f) => f && Number.isFinite(f.time) && f.probs.length > 0)
    .sort((a, b) => a.time - b.time);

  if (sortedFrames.length === 0) {
    return mergeLockedChords([], options.lockedChords) ?? [];
  }

  const maxFrameTime = sortedFrames[sortedFrames.length - 1].time;
  const inferredEnd =
    options.durationSeconds && options.durationSeconds > 0
      ? options.durationSeconds
      : maxFrameTime + 0.25;

  const cleanBeats = beats
    .filter((b) => Number.isFinite(b) && b >= 0)
    .sort((a, b) => a - b);

  const windows: Array<{ start: number; end: number }> = [];
  if (cleanBeats.length >= 2) {
    if (cleanBeats[0] > 0.2) windows.push({ start: 0, end: cleanBeats[0] });
    for (let i = 0; i < cleanBeats.length - 1; i++) {
      if (cleanBeats[i + 1] > cleanBeats[i]) {
        windows.push({ start: cleanBeats[i], end: cleanBeats[i + 1] });
      }
    }
    const lastBeat = cleanBeats[cleanBeats.length - 1];
    if (inferredEnd > lastBeat + 0.05) windows.push({ start: lastBeat, end: inferredEnd });
  } else {
    for (let t = 0; t < inferredEnd; t += 0.5) {
      windows.push({ start: t, end: Math.min(inferredEnd, t + 0.5) });
    }
  }

  interface BeatBeam {
    start: number;
    end: number;
    candidates: Array<{ label: string; prob: number; logProb: number }>;
    topDisplayCandidates: ChordCandidate[];
  }

  const acc = new Float64Array(vocabSize);
  const beatBeams: BeatBeam[] = [];

  for (const win of windows) {
    acc.fill(0);
    let count = 0;

    for (let i = 0; i < sortedFrames.length; i++) {
      const f = sortedFrames[i];
      if (f.time >= win.start && f.time < win.end) {
        const len = Math.min(vocabSize, f.probs.length);
        for (let c = 0; c < len; c++) {
          const p = f.probs[c];
          if (Number.isFinite(p) && p > 0) acc[c] += p;
        }
        count++;
      }
    }

    if (count === 0) {
      const mid = 0.5 * (win.start + win.end);
      let bestFrame = sortedFrames[0];
      let bestDist = Math.abs(bestFrame.time - mid);
      for (let i = 1; i < sortedFrames.length; i++) {
        const d = Math.abs(sortedFrames[i].time - mid);
        if (d < bestDist) {
          bestDist = d;
          bestFrame = sortedFrames[i];
        }
      }
      const len = Math.min(vocabSize, bestFrame.probs.length);
      for (let c = 0; c < len; c++) {
        const p = bestFrame.probs[c];
        if (Number.isFinite(p) && p > 0) acc[c] = p;
      }
      count = 1;
    }

    const ranked: Array<{ label: string; prob: number }> = [];
    for (let c = 0; c < vocabSize; c++) {
      const label = vocabulary[c];
      if (!label || label === 'N' || label === 'X') continue;
      ranked.push({ label, prob: acc[c] / count });
    }
    ranked.sort((a, b) => b.prob - a.prob);

    if (ranked.length === 0 || ranked[0].prob < minProb) continue;

    const candidates = ranked.slice(0, beamWidth).map((r) => ({
      label: r.label,
      prob: r.prob,
      logProb: Math.log(Math.max(1e-5, r.prob))
    }));

    const topDisplayCandidates: ChordCandidate[] = ranked.slice(0, topK).map((r) => ({
      chord: r.label,
      score: Number(r.prob.toFixed(4))
    }));

    beatBeams.push({ start: win.start, end: win.end, candidates, topDisplayCandidates });
  }

  if (beatBeams.length === 0) {
    return mergeLockedChords([], options.lockedChords) ?? [];
  }

  // Forward DP with functional transition scoring
  const dpScore: number[][] = beatBeams.map((b) => b.candidates.map(() => -Infinity));
  const dpPrev: number[][] = beatBeams.map((b) => b.candidates.map(() => -1));

  for (let k = 0; k < beatBeams[0].candidates.length; k++) {
    dpScore[0][k] = beatBeams[0].candidates[k].logProb;
  }

  for (let i = 1; i < beatBeams.length; i++) {
    const prevCands = beatBeams[i - 1].candidates;
    const currCands = beatBeams[i].candidates;

    for (let cIdx = 0; cIdx < currCands.length; cIdx++) {
      const curr = currCands[cIdx];
      let best = -Infinity;
      let bestPrev = 0;

      for (let pIdx = 0; pIdx < prevCands.length; pIdx++) {
        const prev = prevCands[pIdx];
        const stayOrSwitch =
          prev.label === curr.label
            ? 0
            : -switchPenalty + transitionWeight * scoreFunctionalChordTransition(prev.label, curr.label, keyContext);
        const total = dpScore[i - 1][pIdx] + stayOrSwitch + curr.logProb;
        if (total > best) {
          best = total;
          bestPrev = pIdx;
        }
      }

      dpScore[i][cIdx] = best;
      dpPrev[i][cIdx] = bestPrev;
    }
  }

  // Backtrack optimal sequence
  const chosenIdx = new Array<number>(beatBeams.length).fill(0);
  let lastBest = -Infinity;
  for (let k = 0; k < dpScore[beatBeams.length - 1].length; k++) {
    if (dpScore[beatBeams.length - 1][k] > lastBest) {
      lastBest = dpScore[beatBeams.length - 1][k];
      chosenIdx[beatBeams.length - 1] = k;
    }
  }
  for (let i = beatBeams.length - 1; i > 0; i--) {
    chosenIdx[i - 1] = dpPrev[i][chosenIdx[i]];
  }

  const rawSegments: SavedChordSegment[] = beatBeams.map((beam, i) => {
    const chosen = beam.candidates[chosenIdx[i]];
    return {
      startTime: Number(beam.start.toFixed(3)),
      endTime: Number(beam.end.toFixed(3)),
      chord: chosen.label,
      confidence: Number(Math.max(0, Math.min(1, chosen.prob)).toFixed(3)),
      candidates: beam.topDisplayCandidates
    };
  });

  let output = rawSegments;
  if (mergeAdjacent && rawSegments.length > 1) {
    const merged: SavedChordSegment[] = [];
    for (const seg of rawSegments) {
      const prev = merged[merged.length - 1];
      if (prev && prev.chord === seg.chord && Math.abs(seg.startTime - prev.endTime) < 0.08) {
        const prevDur = Math.max(0.01, prev.endTime - prev.startTime);
        const segDur = Math.max(0.01, seg.endTime - seg.startTime);
        const totalDur = prevDur + segDur;
        prev.endTime = seg.endTime;
        if (typeof prev.confidence === 'number' && typeof seg.confidence === 'number') {
          prev.confidence = Number(
            ((prev.confidence * prevDur + seg.confidence * segDur) / totalDur).toFixed(3)
          );
        }
      } else {
        merged.push({ ...seg });
      }
    }
    output = merged;
  }

  return mergeLockedChords(output, options.lockedChords) ?? output;
}

/**
 * Checks whether a user's browser Cache Storage holds the requested neural chord model weights.
 * Never downloads weights automatically.
 */
export async function isNeuralModelCached(descriptor: NeuralModelDescriptor): Promise<boolean> {
  if (typeof caches === 'undefined' || !descriptor.modelUrl) return false;
  try {
    const cache = await caches.open(descriptor.cacheKey);
    const hit = await cache.match(descriptor.modelUrl);
    return Boolean(hit);
  } catch {
    return false;
  }
}
