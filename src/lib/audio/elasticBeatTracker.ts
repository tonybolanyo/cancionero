/**
 * Elastic Dynamic-Programming Beat Tracker (Ellis 2007)
 *
 * Tracks variable-tempo performances (rubato, accelerando, ritardando) using
 * a lightweight dual-band onset strength envelope (~10 ms hop) and dynamic
 * programming constrained around the unified global BPM period.
 */

import { computeLocalTempoCurve, type TempoCurveAnalysis } from './tempo';

export type BeatElasticityPreset = 'strict' | 'balanced' | 'rubato';

export const ELASTICITY_ALPHA_MAP: Record<BeatElasticityPreset, number> = {
  strict: 120,
  balanced: 42,
  rubato: 14
};

export interface OnsetEnvelopeResult {
  envelope: number[];
  hopSec: number;
  durationSec: number;
}

export interface EllisBeatTrackResult {
  beats: number[];
  tempo: number;
  alphaUsed: number;
  elasticityUsed: BeatElasticityPreset;
  tempoCurve: TempoCurveAnalysis;
}

/**
 * Computes a normalized dual-band onset strength envelope (~10 ms hop):
 * - Low-band (~220 Hz low-pass) emphasizes kick drum / bass downbeats (weight 0.55)
 * - Broadband positive energy flux emphasizes guitar strums / snare attacks (weight 0.45)
 */
export function computeOnsetStrengthEnvelope(
  channelData: Float32Array,
  sampleRate: number,
  hopSec = 0.01
): OnsetEnvelopeResult {
  if (!channelData || channelData.length === 0 || sampleRate <= 0) {
    return { envelope: [], hopSec, durationSec: 0 };
  }

  const safeHopSec = Math.max(0.005, Math.min(0.04, hopSec));
  const hopSamples = Math.max(1, Math.round(sampleRate * safeHopSec));
  const numFrames = Math.floor(channelData.length / hopSamples);
  if (numFrames < 4) {
    return {
      envelope: [],
      hopSec: safeHopSec,
      durationSec: channelData.length / sampleRate
    };
  }

  // 1-pole low-pass coefficient (~220 Hz cutoff) for kick/bass emphasis
  const rc = 1 / (2 * Math.PI * 220);
  const dt = 1 / sampleRate;
  const lpAlpha = dt / (rc + dt);
  let lpState = 0;

  const fullEnergies = new Float32Array(numFrames);
  const lowEnergies = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSamples;
    const end = Math.min(channelData.length, start + hopSamples);
    let fullSq = 0;
    let lowSq = 0;
    let count = 0;
    for (let i = start; i < end; i++) {
      const s = channelData[i];
      fullSq += s * s;
      lpState += lpAlpha * (s - lpState);
      lowSq += lpState * lpState;
      count++;
    }
    const inv = count > 0 ? 1 / count : 0;
    // Log compression reduces dominance of isolated loud peaks over quiet strums
    fullEnergies[f] = Math.log1p(100 * Math.sqrt(fullSq * inv));
    lowEnergies[f] = Math.log1p(100 * Math.sqrt(lowSq * inv));
  }

  const rawFlux = new Float32Array(numFrames);
  for (let f = 1; f < numFrames; f++) {
    const dFull = Math.max(0, fullEnergies[f] - fullEnergies[f - 1]);
    const dLow = Math.max(0, lowEnergies[f] - lowEnergies[f - 1]);
    rawFlux[f] = 0.45 * dFull + 0.55 * dLow;
  }

  // Subtract local moving average (~0.35s) to suppress sustained pad/chord floors
  const halfWin = Math.max(2, Math.round(0.18 / safeHopSec));
  const cleaned = new Float32Array(numFrames);
  let maxVal = 0;

  // Prefix sum for O(N) local moving average
  const prefix = new Float64Array(numFrames + 1);
  for (let i = 0; i < numFrames; i++) {
    prefix[i + 1] = prefix[i] + rawFlux[i];
  }

  for (let f = 0; f < numFrames; f++) {
    const lo = Math.max(0, f - halfWin);
    const hi = Math.min(numFrames - 1, f + halfWin);
    const localMean = (prefix[hi + 1] - prefix[lo]) / Math.max(1, hi - lo + 1);
    const val = Math.max(0, rawFlux[f] - localMean * 0.72);
    cleaned[f] = val;
    if (val > maxVal) maxVal = val;
  }

  const envelope = new Array<number>(numFrames);
  if (maxVal > 1e-6) {
    const invMax = 1 / maxVal;
    for (let f = 0; f < numFrames; f++) {
      envelope[f] = cleaned[f] * invMax;
    }
  } else {
    envelope.fill(0);
  }

  return {
    envelope,
    hopSec: safeHopSec,
    durationSec: Number((channelData.length / sampleRate).toFixed(3))
  };
}

/**
 * Finds the globally optimal variable-tempo beat sequence using Ellis (2007) DP:
 *   C(t) = O(t) + max_{p in [t - 2*tau, t - 0.5*tau]} [ C(p) - alpha * (log((t-p)/tau))^2 ]
 *
 * Smaller `alpha` allows stronger tempo drift (rubato / accelerando / ritardando);
 * larger `alpha` keeps the grid rigid for click-tracked recordings.
 */
export function trackBeatsWithEllisDp(
  envelope: number[],
  options: {
    hopSec: number;
    targetBpm: number;
    elasticity?: BeatElasticityPreset;
    alpha?: number;
  }
): number[] {
  const n = envelope.length;
  const hopSec = Math.max(0.005, options.hopSec);
  const safeBpm = Math.max(40, Math.min(220, options.targetBpm || 110));
  const tauFrames = Math.max(4, Math.round(60 / (safeBpm * hopSec)));

  if (n < tauFrames * 2) {
    return [];
  }

  const elasticity = options.elasticity ?? 'balanced';
  const alpha =
    typeof options.alpha === 'number' && Number.isFinite(options.alpha) && options.alpha > 0
      ? options.alpha
      : ELASTICITY_ALPHA_MAP[elasticity];

  // Smooth the envelope with a tiny triangular kernel (width ~40ms) to bridge tiny timing jitter
  // while keeping peaks razor sharp for guitar strums and drum transients.
  const smoothHalf = Math.max(1, Math.round(0.02 / hopSec));
  const localOdf = new Float64Array(n);
  let maxOdf = 0;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let weightSum = 0;
    for (let k = -smoothHalf; k <= smoothHalf; k++) {
      const idx = i + k;
      if (idx < 0 || idx >= n) continue;
      const w = smoothHalf + 1 - Math.abs(k);
      sum += envelope[idx] * w;
      weightSum += w;
    }
    const v = weightSum > 0 ? sum / weightSum : 0;
    localOdf[i] = v;
    if (v > maxOdf) maxOdf = v;
  }

  if (maxOdf <= 1e-6) {
    return [];
  }

  // Normalize smoothed envelope to [0, 1] scaled slightly so onset peaks trade off cleanly with alpha
  const scoreScale = 1.0 / maxOdf;
  const minLag = Math.max(2, Math.round(tauFrames * 0.5));
  const maxLag = Math.min(n - 1, Math.round(tauFrames * 2.0));

  // Precompute Ellis log-period transition penalties for every allowed lag
  const lagPenalty = new Float64Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    const ratio = lag / tauFrames;
    const logErr = Math.log(ratio);
    lagPenalty[lag] = alpha * logErr * logErr;
  }

  const cumScore = new Float64Array(n);
  const backPtr = new Int32Array(n);
  backPtr.fill(-1);

  for (let t = 0; t < n; t++) {
    const oVal = localOdf[t] * scoreScale;
    let bestPrevScore = 0;
    let bestPrev = -1;

    const pStart = Math.max(0, t - maxLag);
    const pEnd = t - minLag;
    for (let p = pStart; p <= pEnd; p++) {
      const lag = t - p;
      const candidate = cumScore[p] - lagPenalty[lag];
      if (candidate > bestPrevScore) {
        bestPrevScore = candidate;
        bestPrev = p;
      }
    }

    cumScore[t] = oVal + bestPrevScore;
    backPtr[t] = bestPrev;
  }

  // Select best ending beat inside the final 2 * tauFrames window
  const tailStart = Math.max(0, n - maxLag);
  let bestEnd = tailStart;
  let bestEndScore = -Infinity;
  for (let t = tailStart; t < n; t++) {
    if (cumScore[t] > bestEndScore) {
      bestEndScore = cumScore[t];
      bestEnd = t;
    }
  }

  // Backtrack optimal beat sequence
  const beatFrames: number[] = [];
  let cursor = bestEnd;
  while (cursor >= 0) {
    beatFrames.push(cursor);
    cursor = backPtr[cursor];
  }
  beatFrames.reverse();

  // Trim weak leading silence beat frames if the very first frames had zero energy
  const firstActiveFrame = envelope.findIndex((v) => v >= 0.12);
  const trimmed =
    firstActiveFrame > 0
      ? beatFrames.filter((f) => f >= Math.max(0, firstActiveFrame - 2))
      : beatFrames;

  // Refine each beat frame to the sharpest raw onset peak within ±25 ms
  const snapRadius = Math.max(1, Math.round(0.025 / hopSec));
  return trimmed.map((frame) => {
    let bestF = frame;
    let bestE = envelope[frame] ?? 0;
    const lo = Math.max(0, frame - snapRadius);
    const hi = Math.min(n - 1, frame + snapRadius);
    for (let f = lo; f <= hi; f++) {
      if (envelope[f] > bestE * 1.05) {
        bestE = envelope[f];
        bestF = f;
      }
    }
    return Number((bestF * hopSec).toFixed(3));
  });
}

/**
 * High-level elastic beat tracker combining dual-band onset strength envelope,
 * Ellis (2007) dynamic programming, and outlier-resistant local tempo curve analysis.
 * Falls back safely to `initialBeats` on silence or very short clips.
 */
export function refineBeatsForRubato(
  channelData: Float32Array,
  sampleRate: number,
  options: {
    targetBpm: number;
    initialBeats?: number[];
    elasticity?: BeatElasticityPreset;
    alpha?: number;
    hopSec?: number;
  }
): EllisBeatTrackResult {
  const elasticity = options.elasticity ?? 'balanced';
  const alphaUsed =
    typeof options.alpha === 'number' && Number.isFinite(options.alpha) && options.alpha > 0
      ? options.alpha
      : ELASTICITY_ALPHA_MAP[elasticity];
  const fallbackBeats = options.initialBeats ?? [];

  if (!channelData || channelData.length < sampleRate * 1.5 || sampleRate <= 0) {
    const curve = computeLocalTempoCurve(fallbackBeats);
    return {
      beats: fallbackBeats,
      tempo: curve.globalBpm || options.targetBpm,
      alphaUsed,
      elasticityUsed: elasticity,
      tempoCurve: curve
    };
  }

  const env = computeOnsetStrengthEnvelope(channelData, sampleRate, options.hopSec ?? 0.01);
  const dpBeats = trackBeatsWithEllisDp(env.envelope, {
    hopSec: env.hopSec,
    targetBpm: options.targetBpm,
    elasticity,
    alpha: alphaUsed
  });

  const finalBeats = dpBeats.length >= 4 ? dpBeats : fallbackBeats;
  const tempoCurve = computeLocalTempoCurve(finalBeats);
  const tempo = tempoCurve.globalBpm > 0 ? tempoCurve.globalBpm : options.targetBpm;

  return {
    beats: finalBeats,
    tempo: Number(tempo.toFixed(2)),
    alphaUsed,
    elasticityUsed: elasticity,
    tempoCurve
  };
}
