/**
 * Continuous HPCP (Harmonic Pitch Class Profile) folding, clarity weighting,
 * and beat-synchronous pooling for feeding Essentia spectral frames directly
 * into Viterbi chord decoding without collapsing to top-1 strings first.
 */

import type { WindowedChroma } from './chroma';

export interface HpcpFrame {
  startTime: number;
  endTime: number;
  /** 12-bin HPCP vector aligned to C=0..B=11, normalized 0..1 */
  hpcp: number[];
  /** Frame RMS energy (0..1) */
  rms: number;
  /** Optional precomputed harmonic clarity (0..1) */
  clarity?: number;
  /** Optional chord strength / tonality hint (0..1) */
  strength?: number;
}

export interface FoldHpcpOptions {
  /**
   * Essentia's HPCP algorithm outputs A at index 0 (A, A#, B, C, ...).
   * Set to true to rotate the output to match PITCH_CLASSES (C=0, ..., A=9, ..., B=11).
   */
  rotateFromA?: boolean;
  /** Normalize the folded 12-bin vector by its maximum value (default: true). */
  normalize?: boolean;
}

export interface PoolHpcpOptions {
  /** Fraction of a beat window skipped at the start to avoid percussive attacks (default: 0.12). */
  attackTrimRatio?: number;
  /** Maximum attack trim in seconds (default: 0.04). */
  maxAttackTrimSec?: number;
  /** Minimum beat duration required before applying attack trim (default: 0.28). */
  minTrimDurationSec?: number;
  /** Blend weight assigned to pooled Essentia HPCP vs existing midChroma/chroma (default: 0.80). */
  hpcpWeight?: number;
  /** Minimum RMS energy required for a frame to contribute (default: 0.006). */
  minRmsThreshold?: number;
  /** Minimum total weight in a window required to replace/blend with HPCP (default: 0.01). */
  minWindowWeight?: number;
}

export interface PoolHpcpResult {
  windows: WindowedChroma[];
  coveredWindows: number;
  totalWindows: number;
  coverageRatio: number;
}

const LOG_12 = Math.log(12);

/**
 * Folds a 12-bin, 24-bin, 36-bin (or any multiple of 12) HPCP vector down to 12 semitone bins,
 * optionally rotating from Essentia's A=0 convention to C=0..B=11 and normalizing to unitMax.
 */
export function foldHpcpTo12Bins(
  rawHpcp: ArrayLike<number>,
  options: FoldHpcpOptions = {}
): number[] {
  const { rotateFromA = true, normalize = true } = options;
  const len = rawHpcp.length;

  if (len === 0) {
    return new Array<number>(12).fill(0);
  }

  const folded = new Array<number>(12).fill(0);

  if (len === 12) {
    for (let i = 0; i < 12; i++) {
      const val = Number(rawHpcp[i]);
      folded[i] = Number.isFinite(val) && val > 0 ? val : 0;
    }
  } else if (len >= 12 && len % 12 === 0) {
    const ratio = len / 12;
    for (let i = 0; i < 12; i++) {
      const center = i * ratio;
      if (ratio === 3) {
        // Peak-preserving weighting for 36-bin HPCP (handles slight detuning/vibrato without semitone smear)
        const prev = Math.max(0, Number(rawHpcp[(center - 1 + len) % len]) || 0);
        const mid = Math.max(0, Number(rawHpcp[center]) || 0);
        const next = Math.max(0, Number(rawHpcp[(center + 1) % len]) || 0);
        folded[i] = Math.max(mid, 0.5 * prev + 0.5 * mid, 0.5 * next + 0.5 * mid);
      } else {
        // General triangular/center-weighted fold for 24, 48, etc.
        let weightedSum = 0;
        let weightTotal = 0;
        const halfSpan = Math.floor(ratio / 2);
        for (let offset = -halfSpan; offset <= halfSpan; offset++) {
          const idx = (center + offset + len) % len;
          const dist = Math.abs(offset);
          const w = 1 - dist / (halfSpan + 1);
          const val = Number(rawHpcp[idx]);
          if (Number.isFinite(val) && val > 0) {
            weightedSum += val * w;
          }
          weightTotal += w;
        }
        folded[i] = weightTotal > 0 ? weightedSum / weightTotal : 0;
      }
    }
  } else {
    // Graceful linear resample fallback for non-multiple lengths
    for (let i = 0; i < len; i++) {
      const bin = Math.floor((i * 12) / len) % 12;
      const val = Number(rawHpcp[i]);
      if (Number.isFinite(val) && val > 0 && val > folded[bin]) {
        folded[bin] = val;
      }
    }
  }

  // Rotate from A=0 (Essentia default) to C=0 (PITCH_CLASSES convention)
  const aligned = new Array<number>(12);
  if (rotateFromA) {
    for (let c = 0; c < 12; c++) {
      aligned[c] = folded[(c + 3) % 12];
    }
  } else {
    for (let c = 0; c < 12; c++) {
      aligned[c] = folded[c];
    }
  }

  if (normalize) {
    let maxVal = 0;
    for (let c = 0; c < 12; c++) {
      if (aligned[c] > maxVal) maxVal = aligned[c];
    }
    if (maxVal > 0) {
      for (let c = 0; c < 12; c++) {
        aligned[c] = aligned[c] / maxVal;
      }
    }
  }

  return aligned;
}

/**
 * Computes a harmonic clarity weight (0..1) from a 12-bin HPCP vector and its frame RMS.
 * - Returns 0 for near-silent frames.
 * - Penalizes spectrally flat frames (percussive transients / broadband noise) via normalized entropy.
 * - Rewards peaked harmonic chords (1–4 dominant pitch classes) with moderate-to-high RMS energy.
 */
export function computeHpcpClarityWeight(
  hpcp: ArrayLike<number>,
  rms: number,
  minRmsThreshold: number = 0.006
): number {
  if (!Number.isFinite(rms) || rms < minRmsThreshold) {
    return 0;
  }

  let sum = 0;
  let maxVal = 0;
  const n = Math.min(12, hpcp.length);
  for (let i = 0; i < n; i++) {
    const v = Number(hpcp[i]);
    if (Number.isFinite(v) && v > 0) {
      sum += v;
      if (v > maxVal) maxVal = v;
    }
  }

  if (sum <= 1e-6 || maxVal <= 1e-6) {
    return 0;
  }

  // Normalized Shannon entropy: 0 for single pure tone, ~0.4-0.55 for clean triad, ~0.95-1.0 for noise
  let entropy = 0;
  for (let i = 0; i < n; i++) {
    const v = Number(hpcp[i]);
    if (Number.isFinite(v) && v > 0) {
      const p = v / sum;
      entropy -= p * Math.log(p);
    }
  }
  const normEntropy = Math.max(0, Math.min(1, entropy / LOG_12));
  const tonalClarity = Math.max(0, Math.min(1, (1 - normEntropy) * 1.25));

  // Suppress flat percussive noise aggressively while keeping triads/7th chords strong
  if (tonalClarity < 0.08) {
    return 0;
  }

  // Soft-saturating RMS energy factor so loud drum spikes don't crush sustained guitar rings
  const energyFactor = Math.min(1.0, Math.sqrt(rms / 0.08));

  return Number((energyFactor * tonalClarity * tonalClarity).toFixed(5));
}

function normalizeUnitMax(vec: number[]): number[] {
  let maxVal = 0;
  for (let i = 0; i < 12; i++) {
    if (vec[i] > maxVal) maxVal = vec[i];
  }
  if (maxVal <= 1e-6) return vec;
  const out = new Array<number>(12);
  for (let i = 0; i < 12; i++) {
    out[i] = Number((vec[i] / maxVal).toFixed(4));
  }
  return out;
}

function hasUsableEnergy(vec: number[] | undefined, minPeak: number = 0.05): boolean {
  if (!vec || vec.length !== 12) return false;
  for (let i = 0; i < 12; i++) {
    if (vec[i] > minPeak) return true;
  }
  return false;
}

/**
 * Pools continuous frame-level HPCP vectors into beat-synchronous (or windowed) chroma slots,
 * weighted by harmonic clarity and RMS energy while skipping initial percussive attacks.
 * Preserves bassEstimate, bassChroma, highChroma, lowestMidi, and centroidMidi for slash chords.
 */
export function poolHpcpFramesWithStats(
  windows: WindowedChroma[],
  hpcpFrames: HpcpFrame[],
  options: PoolHpcpOptions = {}
): PoolHpcpResult {
  if (windows.length === 0 || hpcpFrames.length === 0) {
    return {
      windows,
      coveredWindows: 0,
      totalWindows: windows.length,
      coverageRatio: 0
    };
  }

  const {
    attackTrimRatio = 0.12,
    maxAttackTrimSec = 0.04,
    minTrimDurationSec = 0.28,
    hpcpWeight = 0.80,
    minRmsThreshold = 0.006,
    minWindowWeight = 0.01
  } = options;

  const clampedWeight = Math.max(0, Math.min(1, hpcpWeight));
  const pooledWindows: WindowedChroma[] = new Array(windows.length);
  let coveredWindows = 0;

  // Use a moving index pointer assuming frames are ordered chronologically
  let frameCursor = 0;
  const totalFrames = hpcpFrames.length;

  for (let wIdx = 0; wIdx < windows.length; wIdx++) {
    const win = windows[wIdx];
    const dur = Math.max(0, win.endTime - win.startTime);
    const attackTrim =
      dur >= minTrimDurationSec ? Math.min(maxAttackTrimSec, dur * attackTrimRatio) : 0;
    const activeStart = win.startTime + attackTrim;

    // Advance cursor to first frame whose midpoint could lie in [win.startTime, win.endTime]
    while (
      frameCursor < totalFrames &&
      (hpcpFrames[frameCursor].startTime + hpcpFrames[frameCursor].endTime) * 0.5 < win.startTime
    ) {
      frameCursor++;
    }

    const accum = new Array<number>(12).fill(0);
    const fallbackAccum = new Array<number>(12).fill(0);
    let weightSum = 0;
    let fallbackWeightSum = 0;
    let prevRms = frameCursor > 0 ? hpcpFrames[frameCursor - 1].rms : hpcpFrames[frameCursor]?.rms ?? 0;

    for (let f = frameCursor; f < totalFrames; f++) {
      const frame = hpcpFrames[f];
      const midTime = (frame.startTime + frame.endTime) * 0.5;
      if (midTime > win.endTime) break;

      const baseClarity =
        typeof frame.clarity === 'number' && Number.isFinite(frame.clarity)
          ? Math.max(0, Math.min(1, frame.clarity))
          : computeHpcpClarityWeight(frame.hpcp, frame.rms, minRmsThreshold);

      if (baseClarity <= 0) {
        prevRms = frame.rms;
        continue;
      }

      // Downweight sudden percussive onset jumps paired with mediocre tonal clarity
      const isSharpAttack = prevRms > 0 && frame.rms > prevRms * 1.9 && baseClarity < 0.45;
      const attackFactor = isSharpAttack ? 0.25 : 1.0;
      const strengthFactor =
        typeof frame.strength === 'number' && Number.isFinite(frame.strength)
          ? Math.max(0.15, Math.min(1, frame.strength))
          : 1.0;
      const w = baseClarity * attackFactor * strengthFactor;
      prevRms = frame.rms;

      // Always keep un-trimmed fallback in case the beat is too short to yield post-trim frames
      for (let i = 0; i < 12; i++) {
        fallbackAccum[i] += (frame.hpcp[i] || 0) * w;
      }
      fallbackWeightSum += w;

      if (midTime >= activeStart) {
        for (let i = 0; i < 12; i++) {
          accum[i] += (frame.hpcp[i] || 0) * w;
        }
        weightSum += w;
      }
    }

    const useMain = weightSum >= minWindowWeight;
    const chosenAccum = useMain ? accum : fallbackAccum;
    const chosenWeight = useMain ? weightSum : fallbackWeightSum;

    if (chosenWeight < minWindowWeight) {
      pooledWindows[wIdx] = win;
      continue;
    }

    coveredWindows++;
    const pooledHpcp = normalizeUnitMax(chosenAccum);

    // Blend with existing midChroma / chroma so both Essentia spectral peaks and
    // low-mid acoustic fundamentals contribute cleanly into recognizeChordsWithViterbi.
    const hasMid = hasUsableEnergy(win.midChroma);
    const hasChroma = hasUsableEnergy(win.chroma);

    const blendedMid = new Array<number>(12);
    const blendedFull = new Array<number>(12);

    for (let i = 0; i < 12; i++) {
      blendedMid[i] = hasMid
        ? clampedWeight * pooledHpcp[i] + (1 - clampedWeight) * (win.midChroma![i] || 0)
        : pooledHpcp[i];
      blendedFull[i] = hasChroma
        ? clampedWeight * pooledHpcp[i] + (1 - clampedWeight) * (win.chroma[i] || 0)
        : pooledHpcp[i];
    }

    pooledWindows[wIdx] = {
      ...win,
      chroma: normalizeUnitMax(blendedFull),
      midChroma: normalizeUnitMax(blendedMid)
    };
  }

  return {
    windows: pooledWindows,
    coveredWindows,
    totalWindows: windows.length,
    coverageRatio: windows.length > 0 ? coveredWindows / windows.length : 0
  };
}

/**
 * Convenience wrapper returning only the pooled WindowedChroma[] sequence.
 */
export function poolHpcpFramesToBeatWindows(
  windows: WindowedChroma[],
  hpcpFrames: HpcpFrame[],
  options: PoolHpcpOptions = {}
): WindowedChroma[] {
  return poolHpcpFramesWithStats(windows, hpcpFrames, options).windows;
}
