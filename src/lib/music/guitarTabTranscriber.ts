import {
  ParsedTabBlock,
  TabColumn,
  TabLinkTechnique,
  TabNoteEvent,
  TabOrnament,
  TabTuningProfile,
  applyAutoBarlinesToColumns,
  parseBeatsPerMeasureFromTimeSig,
  parseCompactTabLine,
  resolveTabProfile,
  serializeTabBlockToAscii,
  serializeTabBlockToCompact
} from './tabNotation';
import { getChordVoicing, FrettedVoicing } from './chordDiagrams';
import { PITCH_CLASSES, computeFrameChroma } from '../audio/chroma';
import { applyGuitarFocusBandFilter, extractAudioFragmentSamples } from '../audio/wavEncoder';
import {
  type BasicPitchInferenceOptions,
  type BasicPitchNoteEvent,
  groupBasicPitchNotesToChordSteps,
  runBasicPitchOnnxInference
} from '../audio/basicPitch';
import {
  type SwiftF0Contour,
  type SwiftF0InferenceOptions,
  type SwiftF0SegmentOptions,
  runSwiftF0OnnxInference,
  segmentSwiftF0ContourToSoloNotes
} from '../audio/swiftF0';
import {
  type ExternalGuitarModelKind,
  normalizeExternalGuitarResponse
} from '../audio/externalGuitarTranscriber';

export type GuitarTabTranscriptionMode = 'solo' | 'arpeggio' | 'auto';
export type GuitarTabAudioSourceKind = 'stem' | 'fragment';
export type RhythmQuantizeGrid = 'free' | 'eighth' | 'sixteenth' | 'triplet';

export interface TranscribedTabEvent {
  timeSec: number;
  durationSec: number;
  midiNotes: number[];
  stringNotes: TabNoteEvent[];
  chordSymbol?: string;
  isRest?: boolean;
}

export interface GuitarTabTranscriptionResult {
  mode: 'solo' | 'arpeggio';
  engine: 'local_dsp' | 'basic_pitch_onnx' | 'swiftf0_onnx' | 'gemini_ai' | 'external_fretnet';
  sourceKind: GuitarTabAudioSourceKind;
  title: string;
  detectedKey?: string;
  tempo: number;
  timeSignature: string;
  tuning: string;
  tabBlock: ParsedTabBlock;
  compactSnippet: string;
  asciiSnippet: string;
  inlineSnippet: string;
  chordsUsed: string[];
  chordAnnotatedSnippet: string;
  events: TranscribedTabEvent[];
  notesSummary: string;
  warnings: string[];
}

export interface LocalGuitarTabTranscribeOptions {
  mode?: GuitarTabTranscriptionMode;
  sourceKind?: GuitarTabAudioSourceKind;
  tuning?: string;
  tempo?: number;
  timeSignature?: string;
  rhythmQuantize?: RhythmQuantizeGrid;
  explicitRhythmMeta?: boolean;
  keyHint?: string;
  title?: string;
  startSec?: number;
  endSec?: number;
  maxNotes?: number;
}

interface ChordTemplateSpec {
  suffix: string;
  intervals: number[];
}

const GUITAR_CHORD_TEMPLATES: ChordTemplateSpec[] = [
  { suffix: '', intervals: [0, 4, 7] },
  { suffix: 'm', intervals: [0, 3, 7] },
  { suffix: '7', intervals: [0, 4, 7, 10] },
  { suffix: 'm7', intervals: [0, 3, 7, 10] },
  { suffix: 'maj7', intervals: [0, 4, 7, 11] },
  { suffix: 'sus2', intervals: [0, 2, 7] },
  { suffix: 'sus4', intervals: [0, 5, 7] },
  { suffix: 'add9', intervals: [0, 4, 7, 2] },
  { suffix: 'dim', intervals: [0, 3, 6] }
];

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function hzToMidiFloat(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

function quantizeDurationBeats(beats: number, grid: RhythmQuantizeGrid = 'free'): number {
  const safe = Math.max(0.2, Math.min(4.0, Number.isFinite(beats) ? beats : 0.5));
  if (grid === 'eighth') {
    return Math.max(0.5, Math.min(4.0, Math.round(safe * 2) / 2));
  }
  if (grid === 'sixteenth') {
    return Math.max(0.25, Math.min(4.0, Math.round(safe * 4) / 4));
  }
  if (grid === 'triplet') {
    const snapped = Math.max(0.33, Math.min(4.0, Math.round(safe * 3) / 3));
    return Number(snapped.toFixed(2));
  }
  // Free: snap gently toward canonical musical values if within 12%, else 2 decimals
  const canonical = [0.25, 0.33, 0.5, 0.75, 1, 1.5, 2, 3, 4];
  for (const c of canonical) {
    if (Math.abs(safe - c) <= Math.max(0.05, c * 0.12)) {
      return c;
    }
  }
  return Math.max(0.25, Math.min(4.0, Number(safe.toFixed(2))));
}

/**
 * Estimates the underlying tempo (BPM) from guitar fragment onsets via inter-onset interval histogram.
 */
export function estimateBpmFromAudioSamples(
  samples: Float32Array,
  sampleRate: number
): number | null {
  if (samples.length < sampleRate * 0.6 || sampleRate <= 0) return null;
  const onsets = detectPluckedGuitarOnsets(samples, sampleRate);
  if (onsets.length < 3) return null;

  const minBpm = 62;
  const maxBpm = 176;
  const bins = new Float64Array(maxBpm + 1);

  for (let i = 0; i < onsets.length - 1; i++) {
    for (let j = i + 1; j <= Math.min(onsets.length - 1, i + 4); j++) {
      const dt = onsets[j] - onsets[i];
      if (dt < 0.14 || dt > 1.8) continue;
      const baseBpm = 60 / dt;
      const candidates = [baseBpm, baseBpm * 2, baseBpm * 0.5];
      for (const cand of candidates) {
        if (cand < minBpm || cand > maxBpm) continue;
        const rounded = Math.round(cand);
        const weight = j === i + 1 ? 1.5 : 0.75;
        for (let d = -2; d <= 2; d++) {
          const b = rounded + d;
          if (b >= minBpm && b <= maxBpm) {
            bins[b] += weight * (d === 0 ? 1 : d === 1 || d === -1 ? 0.55 : 0.25);
          }
        }
      }
    }
  }

  let bestBpm = 0;
  let bestScore = 0;
  for (let b = minBpm; b <= maxBpm; b++) {
    // Mild bias toward typical guitar tempos (78..132 BPM) when octave-ambiguous
    const prior = b >= 76 && b <= 134 ? 1.08 : 1.0;
    const score = bins[b] * prior;
    if (score > bestScore) {
      bestScore = score;
      bestBpm = b;
    }
  }

  return bestScore > 0 ? bestBpm : null;
}

function estimateSegmentSoundingDurationSec(
  samples: Float32Array,
  sampleRate: number,
  startSec: number,
  nextSec: number
): number {
  const maxAvailable = Math.max(0.08, nextSec - startSec);
  if (maxAvailable <= 0.35) return maxAvailable;

  const startSample = Math.max(0, Math.floor(startSec * sampleRate));
  const endSample = Math.min(samples.length, Math.floor(nextSec * sampleRate));
  const hopSamples = Math.max(128, Math.floor(sampleRate * 0.025));

  // Measure initial peak RMS across first ~120ms
  let peakRms = 0;
  const peakCheckEnd = Math.min(endSample, startSample + Math.floor(sampleRate * 0.14));
  for (let pos = startSample; pos < peakCheckEnd; pos += hopSamples) {
    const winEnd = Math.min(peakCheckEnd, pos + hopSamples);
    let sq = 0;
    for (let k = pos; k < winEnd; k++) sq += samples[k] * samples[k];
    const rms = Math.sqrt(sq / Math.max(1, winEnd - pos));
    if (rms > peakRms) peakRms = rms;
  }

  if (peakRms < 0.01) return maxAvailable;

  const silenceThreshold = Math.max(0.005, peakRms * 0.045);
  let silentStreak = 0;
  const scanStart = startSample + Math.floor(sampleRate * 0.08);
  for (let pos = scanStart; pos < endSample; pos += hopSamples) {
    const winEnd = Math.min(endSample, pos + hopSamples);
    let sq = 0;
    for (let k = pos; k < winEnd; k++) sq += samples[k] * samples[k];
    const rms = Math.sqrt(sq / Math.max(1, winEnd - pos));
    if (rms < silenceThreshold) {
      silentStreak++;
      if (silentStreak >= 3) {
        const decayEndSec = Math.max(0.12, (pos - hopSamples * 2 - startSample) / sampleRate);
        if (maxAvailable - decayEndSec >= 0.16) {
          return decayEndSec;
        }
        return maxAvailable;
      }
    } else {
      silentStreak = 0;
    }
  }

  return maxAvailable;
}

/**
 * Computes Goertzel power across all guitar MIDI pitches [minMidi..maxMidi].
 */
function computeGuitarMidiSpectrum(
  samples: Float32Array,
  sampleRate: number,
  minMidi: number,
  maxMidi: number
): { midi: number[]; power: Float64Array; maxPower: number } {
  const n = samples.length;
  if (n < 64 || sampleRate <= 0) {
    return { midi: [], power: new Float64Array(0), maxPower: 0 };
  }

  // Cap effective window to ~3072 samples at >= 11025 Hz for speed + frequency precision
  const maxFreq = midiToHz(maxMidi) * 1.15;
  const maxSafeStep = Math.max(1, Math.floor(sampleRate / Math.max(1, 2.4 * maxFreq)));
  const desiredStep = Math.max(1, Math.floor(n / 3072));
  const step = Math.min(maxSafeStep, desiredStep);
  const effectiveRate = sampleRate / step;
  const mLen = Math.floor((n + step - 1) / step);
  if (mLen < 16) {
    return { midi: [], power: new Float64Array(0), maxPower: 0 };
  }

  const windowed = new Float64Array(mLen);
  const twoPiDenom = (2 * Math.PI) / Math.max(1, mLen - 1);
  for (let m = 0, idx = 0; m < mLen; m++, idx += step) {
    const hann = 0.5 * (1 - Math.cos(twoPiDenom * m));
    windowed[m] = samples[idx] * hann;
  }

  const norm = Math.pow(0.5 * mLen, 2) || 1;
  const midi: number[] = [];
  const rawPowers: number[] = [];
  let maxPower = 0;

  for (let note = minMidi; note <= maxMidi; note++) {
    const freq = midiToHz(note);
    if (freq >= effectiveRate * 0.46) continue;
    const omega = (2 * Math.PI * freq) / effectiveRate;
    const coeff = 2 * Math.cos(omega);
    let s1 = 0;
    let s2 = 0;
    for (let m = 0; m < mLen; m++) {
      const s0 = windowed[m] + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    const p = Math.max(0, (s1 * s1 + s2 * s2 - coeff * s1 * s2) / norm);
    midi.push(note);
    rawPowers.push(p);
    if (p > maxPower) maxPower = p;
  }

  return { midi, power: Float64Array.from(rawPowers), maxPower };
}

/**
 * YIN-style Cumulative Mean Normalized Difference pitch estimator for monophonic guitar fundamentals.
 * Eliminates octave-up errors common in pure FFT/Goertzel peak pickers on plucked strings.
 */
function estimateYinPitchMidi(
  samples: Float32Array,
  sampleRate: number,
  minHz: number,
  maxHz: number
): { midi: number; confidence: number } | null {
  if (samples.length < 256 || sampleRate <= 0) return null;

  // Use at most 2048 samples from the steady sustain body
  const frameLen = Math.min(samples.length, 2048);
  const halfLen = Math.floor(frameLen / 2);
  const minLag = Math.max(2, Math.floor(sampleRate / Math.max(80, maxHz)));
  const maxLag = Math.min(halfLen - 1, Math.ceil(sampleRate / Math.max(55, minHz)));
  if (maxLag <= minLag + 2) return null;

  // Check RMS energy to reject silence
  let sumSq = 0;
  for (let i = 0; i < frameLen; i++) sumSq += samples[i] * samples[i];
  const rms = Math.sqrt(sumSq / frameLen);
  if (rms < 0.005) return null;

  const diff = new Float64Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    for (let j = 0; j < halfLen; j++) {
      const d = samples[j] - samples[j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float64Array(maxLag + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  // Search for first dip below threshold (0.22) -> local minimum
  const threshold = 0.24;
  let bestTau = -1;
  for (let tau = minLag; tau <= maxLag - 1; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= maxLag && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  // Fallback to global minimum if slightly noisy
  if (bestTau === -1) {
    let minVal = Infinity;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        bestTau = tau;
      }
    }
    if (minVal > 0.45) return null;
  }

  // Parabolic interpolation around bestTau
  let refinedTau = bestTau;
  if (bestTau > minLag && bestTau < maxLag) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-9) {
      refinedTau = bestTau + (s2 - s0) / denom;
    }
  }

  const freq = sampleRate / Math.max(1, refinedTau);
  const midi = Math.round(hzToMidiFloat(freq));
  const confidence = Math.max(0, Math.min(1, 1 - cmndf[bestTau]));
  return { midi, confidence };
}

interface DetectedOnsetCandidate {
  timeSec: number;
  attackPeakRms: number;
  preRms: number;
  rmsJumpRatio: number;
  hfJumpRatio: number;
  bandFluxPeak: number;
  isStartAnchor?: boolean;
}

/**
 * Refined onset detector combining broadband positive energy surges, high-frequency
 * pick transients, and 4-band log-compressed positive spectral flux.
 * Avoids false re-triggers inside sustained/decaying note tails while keeping
 * genuine new plucks (even over ringing bass strings in arpeggios) cleanly separated.
 */
function detectPluckedGuitarOnsetsDetailed(
  samples: Float32Array,
  sampleRate: number
): DetectedOnsetCandidate[] {
  if (samples.length < 512 || sampleRate <= 0) return [];

  const hopSamples = Math.max(64, Math.floor(sampleRate * 0.01)); // 10ms hop
  const winSamples = hopSamples * 2; // 20ms overlapping window
  const frameCount = Math.floor(samples.length / hopSamples);
  if (frameCount < 3) {
    let sumSq = 0;
    for (let i = 0; i < samples.length; i++) sumSq += samples[i] * samples[i];
    const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
    return rms >= 0.008
      ? [
          {
            timeSec: 0,
            attackPeakRms: rms,
            preRms: 0,
            rmsJumpRatio: 10,
            hfJumpRatio: 10,
            bandFluxPeak: 2,
            isStartAnchor: true
          }
        ]
      : [];
  }

  // Lightweight 1-pole low-pass cascade to split guitar range into 4 pseudo-bands:
  // [80-220 Hz], [220-480 Hz], [480-1050 Hz], [1050-2800 Hz]
  const dt = 1 / sampleRate;
  const alphaFor = (fc: number) => {
    const rc = 1 / (2 * Math.PI * fc);
    return dt / (rc + dt);
  };
  const a0 = alphaFor(80);
  const a1 = alphaFor(220);
  const a2 = alphaFor(480);
  const a3 = alphaFor(1050);
  const a4 = alphaFor(2800);

  const b0Samples = new Float32Array(samples.length);
  const b1Samples = new Float32Array(samples.length);
  const b2Samples = new Float32Array(samples.length);
  const b3Samples = new Float32Array(samples.length);

  let lp0 = samples[0];
  let lp1 = samples[0];
  let lp2 = samples[0];
  let lp3 = samples[0];
  let lp4 = samples[0];

  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    lp0 += a0 * (x - lp0);
    lp1 += a1 * (x - lp1);
    lp2 += a2 * (x - lp2);
    lp3 += a3 * (x - lp3);
    lp4 += a4 * (x - lp4);
    b0Samples[i] = lp1 - lp0;
    b1Samples[i] = lp2 - lp1;
    b2Samples[i] = lp3 - lp2;
    b3Samples[i] = lp4 - lp3;
  }

  const rmsEnv = new Float64Array(frameCount);
  const hfEnv = new Float64Array(frameCount);
  const bandEnv: Float64Array[] = [
    new Float64Array(frameCount),
    new Float64Array(frameCount),
    new Float64Array(frameCount),
    new Float64Array(frameCount)
  ];

  let maxRms = 0;
  let maxHf = 0;
  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSamples;
    const end = Math.min(samples.length, start + winSamples);
    let sumSq = 0;
    let hfSq = 0;
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    let s3 = 0;
    for (let i = start; i < end; i++) {
      const s = samples[i];
      sumSq += s * s;
      if (i > start) {
        const diff = s - samples[i - 1];
        hfSq += diff * diff;
      }
      const v0 = b0Samples[i];
      const v1 = b1Samples[i];
      const v2 = b2Samples[i];
      const v3 = b3Samples[i];
      s0 += v0 * v0;
      s1 += v1 * v1;
      s2 += v2 * v2;
      s3 += v3 * v3;
    }
    const len = Math.max(1, end - start);
    const rms = Math.sqrt(sumSq / len);
    const hf = Math.sqrt(hfSq / len);
    rmsEnv[f] = rms;
    hfEnv[f] = hf;
    bandEnv[0][f] = Math.sqrt(s0 / len);
    bandEnv[1][f] = Math.sqrt(s1 / len);
    bandEnv[2][f] = Math.sqrt(s2 / len);
    bandEnv[3][f] = Math.sqrt(s3 / len);
    if (rms > maxRms) maxRms = rms;
    if (hf > maxHf) maxHf = hf;
  }

  if (maxRms < 0.008) return [];

  // True positive onset novelty functions (no decay-inflating multiplier!)
  const energyOdf = new Float64Array(frameCount);
  const bandFluxOdf = new Float64Array(frameCount);
  const combinedOdf = new Float64Array(frameCount);
  const mu = 20 / Math.max(0.01, maxRms);

  let meanEnergyOdf = 0;
  let meanBandFlux = 0;
  for (let f = 1; f < frameCount; f++) {
    const prevRmsRef = Math.min(rmsEnv[f - 1], f >= 2 ? rmsEnv[f - 2] : rmsEnv[f - 1]);
    const prevHfRef = Math.min(hfEnv[f - 1], f >= 2 ? hfEnv[f - 2] : hfEnv[f - 1]);
    const dRms = Math.max(0, rmsEnv[f] - prevRmsRef);
    const dHf = Math.max(0, hfEnv[f] - prevHfRef);
    energyOdf[f] = dRms + 0.75 * dHf;

    let flux = 0;
    for (let b = 0; b < 4; b++) {
      const prevB = Math.min(
        bandEnv[b][f - 1],
        f >= 2 ? bandEnv[b][f - 2] : bandEnv[b][f - 1]
      );
      const currLog = Math.log1p(mu * bandEnv[b][f]);
      const prevLog = Math.log1p(mu * prevB);
      if (currLog > prevLog) {
        flux += currLog - prevLog;
      }
    }
    bandFluxOdf[f] = flux;
    combinedOdf[f] = energyOdf[f] / Math.max(1e-6, maxRms) + 0.35 * flux;
    meanEnergyOdf += energyOdf[f];
    meanBandFlux += flux;
  }
  meanEnergyOdf /= Math.max(1, frameCount);
  meanBandFlux /= Math.max(1, frameCount);

  const minGapSec = 0.085;
  const localHalfWin = 15; // ±150ms adaptive window
  const preLookFrames = 4; // 40ms pre-attack floor window
  const postPeakFrames = 4; // 40ms attack peak window

  const picked: DetectedOnsetCandidate[] = [];

  // Check if fragment starts right on a real note attack (not a weak dying tail remnant)
  if (rmsEnv[0] > maxRms * 0.22 || rmsEnv[1] > maxRms * 0.25) {
    const startPeak = Math.max(rmsEnv[0], rmsEnv[1], rmsEnv[2] ?? 0);
    const tailProbeIdx = Math.min(frameCount - 1, 6); // ~60ms
    const looksLikeDyingRemnant =
      startPeak < maxRms * 0.72 &&
      frameCount > 8 &&
      rmsEnv[tailProbeIdx] < startPeak * 0.58 &&
      rmsEnv[Math.min(frameCount - 1, 3)] < startPeak * 0.85 &&
      rmsEnv[1] <= rmsEnv[0] * 1.02 &&
      (rmsEnv[2] ?? rmsEnv[1]) <= rmsEnv[1] * 1.02;

    if (!looksLikeDyingRemnant) {
      picked.push({
        timeSec: 0,
        attackPeakRms: startPeak,
        preRms: 0,
        rmsJumpRatio: 10,
        hfJumpRatio: 10,
        bandFluxPeak: 2,
        isStartAnchor: true
      });
    }
  }

  for (let f = 1; f < frameCount - 1; f++) {
    const score = combinedOdf[f];
    if (score <= combinedOdf[f - 1] || score < combinedOdf[f + 1]) continue;

    // Require local peak within ±1 frame for both energy and band novelty
    const eVal = energyOdf[f];
    const bVal = bandFluxOdf[f];

    // Local adaptive averages
    const wStart = Math.max(1, f - localHalfWin);
    const wEnd = Math.min(frameCount - 1, f + localHalfWin);
    let localESum = 0;
    let localBSum = 0;
    for (let k = wStart; k <= wEnd; k++) {
      localESum += energyOdf[k];
      localBSum += bandFluxOdf[k];
    }
    const wLen = Math.max(1, wEnd - wStart + 1);
    const localEMean = localESum / wLen;
    const localBMean = localBSum / wLen;

    // Pre-attack valley & post-onset attack peak
    let preRms = Infinity;
    let preHf = Infinity;
    for (let k = Math.max(0, f - preLookFrames); k < f; k++) {
      if (rmsEnv[k] < preRms) preRms = rmsEnv[k];
      if (hfEnv[k] < preHf) preHf = hfEnv[k];
    }
    if (!Number.isFinite(preRms)) preRms = 0;
    if (!Number.isFinite(preHf)) preHf = 0;

    let attackPeakRms = rmsEnv[f];
    let attackPeakHf = hfEnv[f];
    const pEnd = Math.min(frameCount - 1, f + postPeakFrames);
    for (let k = f + 1; k <= pEnd; k++) {
      if (rmsEnv[k] > attackPeakRms) attackPeakRms = rmsEnv[k];
      if (hfEnv[k] > attackPeakHf) attackPeakHf = hfEnv[k];
    }

    if (attackPeakRms < maxRms * 0.13) continue;

    const rmsJumpRatio = attackPeakRms / Math.max(1e-5, preRms);
    const hfJumpRatio = attackPeakHf / Math.max(1e-5, preHf);
    const rmsDelta = attackPeakRms - preRms;
    const hfDelta = attackPeakHf - preHf;

    const passesBroadband =
      eVal >= Math.max(meanEnergyOdf * 1.9, localEMean * 1.45, maxRms * 0.085) &&
      attackPeakRms >= maxRms * 0.14 &&
      rmsJumpRatio >= 1.28 &&
      rmsDelta >= maxRms * 0.065;

    const passesBandFlux =
      bVal >= Math.max(meanBandFlux * 2.1, localBMean * 1.55, 0.78) &&
      ((hfJumpRatio >= 1.38 && hfDelta >= maxHf * 0.06) ||
        (bVal >= 1.25 && hfJumpRatio >= 1.25)) &&
      (attackPeakRms >= preRms * 1.03 || bVal >= 1.35);

    if (!passesBroadband && !passesBandFlux) continue;

    const t = Number(((f * hopSamples) / sampleRate).toFixed(3));
    const candidate: DetectedOnsetCandidate = {
      timeSec: t,
      attackPeakRms,
      preRms,
      rmsJumpRatio,
      hfJumpRatio,
      bandFluxPeak: bVal
    };

    const prev = picked[picked.length - 1];
    if (!prev || t - prev.timeSec >= minGapSec) {
      picked.push(candidate);
    } else if (
      !prev.isStartAnchor &&
      candidate.attackPeakRms > prev.attackPeakRms * 1.15 &&
      candidate.rmsJumpRatio >= prev.rmsJumpRatio * 0.9
    ) {
      // Replace weak pre-transient click inside refractory window with the stronger true attack
      picked[picked.length - 1] = candidate;
    }
  }

  if (picked.length === 0) {
    picked.push({
      timeSec: 0,
      attackPeakRms: maxRms,
      preRms: 0,
      rmsJumpRatio: 10,
      hfJumpRatio: 10,
      bandFluxPeak: 2,
      isStartAnchor: true
    });
  }

  return picked;
}

function detectPluckedGuitarOnsets(samples: Float32Array, sampleRate: number): number[] {
  return detectPluckedGuitarOnsetsDetailed(samples, sampleRate).map((o) => o.timeSec);
}

/**
 * Detects the best-matching guitar chord symbol for a multi-note window using pitch-class chroma.
 */
function matchGuitarChordFromChroma(
  samples: Float32Array,
  sampleRate: number,
  keyHint?: string
): { chord: string; confidence: number } | null {
  if (samples.length < 256) return null;
  const chroma = computeFrameChroma(samples, sampleRate, 70, 1400);
  const chromaNorm = Math.sqrt(chroma.reduce((acc, v) => acc + v * v, 0));
  if (chromaNorm < 1e-6) return null;

  let keyRootPc = -1;
  if (keyHint) {
    const m = keyHint.trim().match(/^([A-Ga-g][#b]?)/);
    if (m) {
      const idx = PITCH_CLASSES.findIndex((p) => p.toUpperCase() === m[1].toUpperCase());
      if (idx >= 0) keyRootPc = idx;
    }
  }

  let bestChord = '';
  let bestScore = -1;

  for (let root = 0; root < 12; root++) {
    for (const tpl of GUITAR_CHORD_TEMPLATES) {
      const vec = new Float64Array(12);
      for (const interval of tpl.intervals) {
        vec[(root + interval) % 12] = 1;
      }
      // Slight root emphasis
      vec[root] = 1.25;

      let dot = 0;
      let tNormSq = 0;
      for (let i = 0; i < 12; i++) {
        dot += chroma[i] * vec[i];
        tNormSq += vec[i] * vec[i];
      }
      let score = dot / (chromaNorm * Math.sqrt(tNormSq));
      // Mild simplicity prior favoring triads over extended chords when tied
      if (tpl.suffix === '' || tpl.suffix === 'm') score += 0.03;
      if (keyRootPc >= 0 && root === keyRootPc) score += 0.02;

      if (score > bestScore) {
        bestScore = score;
        bestChord = `${PITCH_CLASSES[root]}${tpl.suffix}`;
      }
    }
  }

  if (!bestChord || bestScore < 0.45) return null;
  return { chord: bestChord, confidence: Number(bestScore.toFixed(3)) };
}

/**
 * Extracts dominant pitch(es) inside an onset segment [startTime, endTime].
 */
function analyzeSegmentPitches(
  segment: Float32Array,
  sampleRate: number,
  profile: TabTuningProfile,
  mode: 'solo' | 'arpeggio'
): number[] {
  const minMidi = Math.min(...profile.openMidi);
  const maxMidi = Math.max(...profile.openMidi) + 20;

  // Skip initial 10ms pick transient if segment is long enough
  const skipSamples = segment.length > Math.floor(sampleRate * 0.05) ? Math.floor(sampleRate * 0.01) : 0;
  const body = segment.subarray(skipSamples);
  if (body.length < 128) return [];

  const spectrum = computeGuitarMidiSpectrum(body, sampleRate, minMidi, maxMidi);
  if (spectrum.midi.length === 0 || spectrum.maxPower <= 1e-9) return [];

  const yin = estimateYinPitchMidi(
    body,
    sampleRate,
    midiToHz(minMidi) * 0.9,
    midiToHz(maxMidi) * 1.05
  );

  // Harmonic-weighted spectral score to reward true fundamentals over isolated upper harmonics
  const powerMap = new Map<number, number>();
  for (let i = 0; i < spectrum.midi.length; i++) {
    powerMap.set(spectrum.midi[i], spectrum.power[i]);
  }

  const scored = spectrum.midi.map((m, idx) => {
    const p0 = spectrum.power[idx];
    const pOct = powerMap.get(m + 12) || 0;
    const pFifth = powerMap.get(m + 19) || 0;
    const pSubOct = powerMap.get(m - 12) || 0;

    // Penalize pure 2nd harmonic if sub-octave fundamental is actually strong
    const subPenalty = pSubOct > p0 * 0.55 ? 0.45 : 1.0;
    let total = (p0 + 0.35 * pOct + 0.15 * pFifth) * subPenalty;

    if (yin && yin.confidence >= 0.65) {
      if (m === yin.midi) {
        total *= 1.65;
      } else if (Math.abs(m - yin.midi) === 1) {
        total *= 1.15;
      }
    }

    return { midi: m, rawPower: p0, score: total };
  });

  scored.sort((a, b) => b.score - a.score);
  if (scored.length === 0) return [];

  const primary = scored[0];

  if (mode === 'solo') {
    // Prefer YIN if high confidence & within playable guitar range with spectral support
    let chosenPrimary = primary.midi;
    if (yin && yin.confidence >= 0.78 && yin.midi >= minMidi && yin.midi <= maxMidi) {
      const yinSupport = powerMap.get(yin.midi) || 0;
      if (yinSupport >= spectrum.maxPower * 0.18) {
        chosenPrimary = yin.midi;
      }
    }

    // Check if there is a genuine simultaneous double-stop (non-octave harmony note >= 62% strength)
    const secondary = scored.find(
      (cand) =>
        Math.abs(cand.midi - chosenPrimary) >= 3 &&
        Math.abs(cand.midi - chosenPrimary) !== 12 &&
        Math.abs(cand.midi - chosenPrimary) !== 19 &&
        cand.rawPower >= primary.rawPower * 0.65 &&
        cand.score >= primary.score * 0.62
    );

    return secondary ? [chosenPrimary, secondary.midi].sort((a, b) => a - b) : [chosenPrimary];
  }

  // Arpeggio mode: keep fundamental + up to 2 simultaneous plucked voices (e.g. bass + treble pinch)
  // while filtering harmonics (m+12, m+19, m+24)
  const chosen: number[] = [];
  const topScore = primary.score;
  const minAcceptedScore = topScore * 0.52;

  for (const cand of scored) {
    if (cand.score < minAcceptedScore) break;
    const isHarmonicOfExisting = chosen.some((existing) => {
      const diff = cand.midi - existing;
      return diff === 12 || diff === 19 || diff === 24;
    });
    if (isHarmonicOfExisting) continue;
    // Ignore adjacent semitones within +/-1 of a stronger peak (spectral leakage)
    if (chosen.some((existing) => Math.abs(cand.midi - existing) <= 1)) continue;
    chosen.push(cand.midi);
    if (chosen.length >= 2) break;
  }

  if (chosen.length === 0 && yin && yin.midi >= minMidi && yin.midi <= maxMidi) {
    chosen.push(yin.midi);
  }

  return chosen.sort((a, b) => a - b);
}

interface FretCandidate {
  stringIndex: number;
  fret: number;
}

function getGuitarCandidatesForMidi(
  midi: number,
  profile: TabTuningProfile,
  maxFret: number = 21
): FretCandidate[] {
  const candidates: FretCandidate[] = [];
  for (let s = 0; s < profile.openMidi.length; s++) {
    const fret = midi - profile.openMidi[s];
    if (fret >= 0 && fret <= maxFret) {
      candidates.push({ stringIndex: s, fret });
    }
  }
  return candidates;
}

/**
 * Dynamic-programming Viterbi solver mapping a solo MIDI note sequence onto natural guitar positions.
 */
function solveGuitarFingeringSequence(
  noteGroups: Array<{
    midiNotes: number[];
    timeSec: number;
    durationSec: number;
    chordHint?: string;
  }>,
  profile: TabTuningProfile,
  mode: 'solo' | 'arpeggio',
  tuningLabel: string,
  options?: { skipHeuristicTechniques?: boolean }
): TabNoteEvent[][] {
  if (noteGroups.length === 0) return [];

  // Pre-compute chord voicing maps (tab stringIndex -> chord fret) for arpeggio grip biasing
  const chordGripCache = new Map<string, Map<number, number>>();
  const getChordGripMap = (chordName?: string): Map<number, number> | null => {
    if (!chordName) return null;
    if (chordGripCache.has(chordName)) return chordGripCache.get(chordName)!;
    try {
      const voicing = getChordVoicing(chordName, 'guitar', tuningLabel) as FrettedVoicing;
      const map = new Map<number, number>();
      if (Array.isArray(voicing?.frets) && voicing.frets.length === 6) {
        for (let lowIdx = 0; lowIdx < 6; lowIdx++) {
          const fretVal = voicing.frets[lowIdx];
          if (fretVal >= 0) {
            const tabStrIdx = 5 - lowIdx; // chordDiagrams: 0=E(low)..5=e(high) -> tab: 0=e..5=E
            map.set(tabStrIdx, fretVal);
          }
        }
      }
      chordGripCache.set(chordName, map);
      return map;
    } catch {
      return null;
    }
  };

  // For single notes use full Viterbi; for simultaneous notes assign distinct strings minimizing hand span
  interface StepCandidateSet {
    notes: TabNoteEvent[];
    anchorFret: number;
    baseCost: number;
  }

  const allStepOptions: StepCandidateSet[][] = noteGroups.map((group) => {
    const gripMap = mode === 'arpeggio' ? getChordGripMap(group.chordHint) : null;

    if (group.midiNotes.length === 1) {
      const m = group.midiNotes[0];
      const rawCands = getGuitarCandidatesForMidi(m, profile, mode === 'arpeggio' ? 15 : 22);
      // Fallback clamp if note slightly outside tuning range
      const cands =
        rawCands.length > 0
          ? rawCands
          : [
              {
                stringIndex: m < profile.openMidi[profile.openMidi.length - 1] ? profile.openMidi.length - 1 : 0,
                fret: Math.max(
                  0,
                  Math.min(
                    22,
                    m -
                      profile.openMidi[
                        m < profile.openMidi[profile.openMidi.length - 1] ? profile.openMidi.length - 1 : 0
                      ]
                  )
                )
              }
            ];

      return cands.map((c) => {
        let baseCost = 0;
        if (mode === 'arpeggio') {
          // Strongly favor open position & exact chord grip positions!
          if (c.fret === 0) baseCost -= 1.5;
          if (c.fret > 7) baseCost += (c.fret - 7) * 0.9;
          if (gripMap && gripMap.get(c.stringIndex) === c.fret) {
            baseCost -= 5.0; // Huge reward for matching chord diagram shape
          }
        } else {
          // Solo: comfortable mid-neck frets [3..15] have slight ergonomic preference over extreme 19+
          if (c.fret > 15) baseCost += (c.fret - 15) * 0.45;
          if (c.fret === 0) baseCost += 0.25;
        }
        return {
          notes: [{ stringIndex: c.stringIndex, fret: c.fret }],
          anchorFret: c.fret,
          baseCost
        };
      });
    }

    // Simultaneous 2..6-note polyphonic combo (distinct strings, low-to-high pitch order, ergonomic span)
    const sortedMidi = [...group.midiNotes]
      .sort((a, b) => a - b)
      .slice(0, profile.openMidi.length);
    const maxFretCap = mode === 'arpeggio' ? 15 : 19;
    const perNoteCands = sortedMidi.map((m, idx) => {
      const cands = getGuitarCandidatesForMidi(
        m,
        profile,
        idx === sortedMidi.length - 1 ? 19 : maxFretCap
      );
      if (cands.length > 0) return cands;
      const fallbackStr = idx === 0 ? profile.openMidi.length - 1 : Math.max(0, profile.openMidi.length - 1 - idx);
      return [
        {
          stringIndex: fallbackStr,
          fret: Math.max(0, Math.min(22, m - profile.openMidi[fallbackStr]))
        }
      ];
    });

    const combos: StepCandidateSet[] = [];
    const maxSpan = sortedMidi.length <= 2 ? 5 : 4;
    const maxCombos = 48;

    const picked: FretCandidate[] = [];
    const usedStrings = new Set<number>();

    const buildCombos = (noteIdx: number, minFret: number, maxFret: number) => {
      if (combos.length >= maxCombos) return;
      if (noteIdx === perNoteCands.length) {
        const fretSpan = minFret <= maxFret ? maxFret - minFret : 0;
        let cost = fretSpan * 0.7;
        for (const p of picked) {
          if (mode === 'arpeggio' && p.fret === 0) cost -= 1.0;
          if (mode === 'arpeggio' && p.fret > 7) cost += (p.fret - 7) * 0.65;
          if (gripMap && gripMap.get(p.stringIndex) === p.fret) cost -= 4.0;
        }
        const notes: TabNoteEvent[] = picked
          .map((p) => ({ stringIndex: p.stringIndex, fret: p.fret }))
          .sort((a, b) => a.stringIndex - b.stringIndex);
        const nonZeroFrets = notes.map((n) => n.fret as number).filter((f) => f > 0);
        const anchor =
          nonZeroFrets.length > 0
            ? nonZeroFrets.reduce((a, b) => a + b, 0) / nonZeroFrets.length
            : 0;
        combos.push({ notes, anchorFret: anchor, baseCost: cost });
        return;
      }

      const prevPicked = picked.length > 0 ? picked[picked.length - 1] : null;
      const orderedCands = [...perNoteCands[noteIdx]].sort((a, b) => {
        const ga = gripMap && gripMap.get(a.stringIndex) === a.fret ? -1 : 0;
        const gb = gripMap && gripMap.get(b.stringIndex) === b.fret ? -1 : 0;
        if (ga !== gb) return ga - gb;
        return a.fret - b.fret;
      });

      for (const cand of orderedCands) {
        if (usedStrings.has(cand.stringIndex)) continue;
        // Keep lower pitch on thicker string (higher stringIndex)
        if (prevPicked && cand.stringIndex > prevPicked.stringIndex) continue;

        const nextMin = cand.fret > 0 ? Math.min(minFret, cand.fret) : minFret;
        const nextMax = cand.fret > 0 ? Math.max(maxFret, cand.fret) : maxFret;
        if (nextMin <= nextMax && nextMax - nextMin > maxSpan) continue;

        usedStrings.add(cand.stringIndex);
        picked.push(cand);
        buildCombos(noteIdx + 1, nextMin, nextMax);
        picked.pop();
        usedStrings.delete(cand.stringIndex);
      }
    };

    buildCombos(0, Infinity, -Infinity);

    if (combos.length === 0) {
      // Safe fallback assigning distinct strings from bass to treble
      const usedFallback = new Set<number>();
      const fallbackNotes: TabNoteEvent[] = [];
      for (let idx = 0; idx < sortedMidi.length; idx++) {
        const m = sortedMidi[idx];
        const cands = getGuitarCandidatesForMidi(m, profile, 22).filter(
          (c) => !usedFallback.has(c.stringIndex)
        );
        if (cands.length > 0) {
          cands.sort((a, b) => a.fret - b.fret);
          usedFallback.add(cands[0].stringIndex);
          fallbackNotes.push({ stringIndex: cands[0].stringIndex, fret: cands[0].fret });
        }
      }
      if (fallbackNotes.length === 0) {
        const sLow = profile.openMidi.length - 1;
        fallbackNotes.push({
          stringIndex: sLow,
          fret: Math.max(0, Math.min(22, sortedMidi[0] - profile.openMidi[sLow]))
        });
      }
      fallbackNotes.sort((a, b) => a.stringIndex - b.stringIndex);
      const nonZero = fallbackNotes.map((n) => n.fret as number).filter((f) => f > 0);
      combos.push({
        notes: fallbackNotes,
        anchorFret: nonZero.length > 0 ? nonZero[0] : 0,
        baseCost: 5
      });
    }

    return combos;
  });

  // Viterbi forward pass
  const nSteps = allStepOptions.length;
  const dpCost: number[][] = allStepOptions.map((opts) => opts.map(() => Infinity));
  const dpPrev: number[][] = allStepOptions.map((opts) => opts.map(() => -1));

  for (let k = 0; k < allStepOptions[0].length; k++) {
    dpCost[0][k] = allStepOptions[0][k].baseCost;
  }

  for (let i = 1; i < nSteps; i++) {
    const dt = noteGroups[i].timeSec - noteGroups[i - 1].timeSec;
    const prevOpts = allStepOptions[i - 1];
    const currOpts = allStepOptions[i];

    for (let cIdx = 0; cIdx < currOpts.length; cIdx++) {
      const curr = currOpts[cIdx];
      let bestCost = Infinity;
      let bestPrev = 0;

      for (let pIdx = 0; pIdx < prevOpts.length; pIdx++) {
        const prev = prevOpts[pIdx];
        let transCost = 0;

        const fretJump =
          curr.anchorFret > 0 && prev.anchorFret > 0
            ? Math.abs(curr.anchorFret - prev.anchorFret)
            : Math.abs(curr.anchorFret - prev.anchorFret) * 0.35;

        transCost += fretJump * (dt < 0.2 ? 1.4 : 0.9);
        if (fretJump > 4) transCost += (fretJump - 4) * 1.8;

        // Solo bonus for smooth consecutive notes on same string within a single position or small slide
        if (
          mode === 'solo' &&
          curr.notes.length === 1 &&
          prev.notes.length === 1 &&
          curr.notes[0].stringIndex === prev.notes[0].stringIndex &&
          typeof curr.notes[0].fret === 'number' &&
          typeof prev.notes[0].fret === 'number'
        ) {
          const diff = Math.abs(curr.notes[0].fret - prev.notes[0].fret);
          if (diff > 0 && diff <= 5 && dt < 0.25) {
            transCost -= 1.2; // Encourages natural h/p/slide lines on one string
          } else if (diff === 0) {
            transCost -= 0.4;
          }
        }

        // Arpeggio bonus for distinct strings across adjacent plucked notes (rolling across strings!)
        if (
          mode === 'arpeggio' &&
          curr.notes.length === 1 &&
          prev.notes.length === 1 &&
          curr.notes[0].stringIndex !== prev.notes[0].stringIndex
        ) {
          transCost -= 0.8;
        }

        const total = dpCost[i - 1][pIdx] + transCost + curr.baseCost;
        if (total < bestCost) {
          bestCost = total;
          bestPrev = pIdx;
        }
      }

      dpCost[i][cIdx] = bestCost;
      dpPrev[i][cIdx] = bestPrev;
    }
  }

  // Backtrack best path
  let lastBestIdx = 0;
  let minLast = Infinity;
  for (let k = 0; k < dpCost[nSteps - 1].length; k++) {
    if (dpCost[nSteps - 1][k] < minLast) {
      minLast = dpCost[nSteps - 1][k];
      lastBestIdx = k;
    }
  }

  const chosen: TabNoteEvent[][] = new Array(nSteps);
  let curIdx = lastBestIdx;
  for (let i = nSteps - 1; i >= 0; i--) {
    chosen[i] = allStepOptions[i][curIdx].notes.map((n) => ({ ...n }));
    curIdx = dpPrev[i][curIdx];
  }

  // Infer solo legato techniques (hammer-on, pull-off, slide, vibrato) when no f0 contour overrides them
  if (mode === 'solo' && !options?.skipHeuristicTechniques) {
    for (let i = 0; i < chosen.length - 1; i++) {
      const curGroup = chosen[i];
      const nextGroup = chosen[i + 1];
      if (curGroup.length !== 1 || nextGroup.length !== 1) continue;

      const cur = curGroup[0];
      const next = nextGroup[0];
      const dt = noteGroups[i + 1].timeSec - noteGroups[i].timeSec;

      if (
        cur.stringIndex === next.stringIndex &&
        typeof cur.fret === 'number' &&
        typeof next.fret === 'number' &&
        cur.fret !== next.fret &&
        dt <= 0.19
      ) {
        const fretDelta = next.fret - cur.fret;
        if (fretDelta > 0 && fretDelta <= 3) {
          cur.linkToNext = 'h';
        } else if (fretDelta < 0 && fretDelta >= -3) {
          cur.linkToNext = 'p';
        } else if (fretDelta >= 4 && fretDelta <= 7) {
          cur.linkToNext = '/';
        } else if (fretDelta <= -4 && fretDelta >= -7) {
          cur.linkToNext = '\\';
        }
      }

      if (noteGroups[i].durationSec >= 0.55 && cur.fret !== 0 && typeof cur.fret === 'number') {
        cur.ornament = '~';
      }
    }

    const lastIdx = chosen.length - 1;
    if (
      lastIdx >= 0 &&
      chosen[lastIdx].length === 1 &&
      noteGroups[lastIdx].durationSec >= 0.45 &&
      typeof chosen[lastIdx][0].fret === 'number' &&
      (chosen[lastIdx][0].fret as number) > 0
    ) {
      chosen[lastIdx][0].ornament = '~';
    }
  }

  return chosen;
}

/**
 * Classifies whether a guitar audio slice is primarily a melodic solo or a polyphonic arpeggio.
 */
function classifySoloVsArpeggio(
  samples: Float32Array,
  sampleRate: number,
  onsetTimes: number[],
  profile: TabTuningProfile
): 'solo' | 'arpeggio' {
  if (onsetTimes.length < 2) return 'solo';

  const minMidi = Math.min(...profile.openMidi);
  const maxMidi = Math.max(...profile.openMidi) + 18;
  let polyphonicSegments = 0;
  let wideIntervalSegments = 0;
  const checkCount = Math.min(onsetTimes.length, 16);

  for (let i = 0; i < checkCount; i++) {
    const startIdx = Math.floor(onsetTimes[i] * sampleRate);
    const nextSec = i + 1 < onsetTimes.length ? onsetTimes[i + 1] : Math.min(samples.length / sampleRate, onsetTimes[i] + 0.35);
    const endIdx = Math.min(samples.length, Math.max(startIdx + 512, Math.floor(nextSec * sampleRate)));
    const seg = samples.subarray(startIdx, endIdx);
    const spec = computeGuitarMidiSpectrum(seg, sampleRate, minMidi, maxMidi);
    if (spec.maxPower <= 0) continue;

    // Count strong non-octave spectral peaks
    const strongMidis: number[] = [];
    for (let k = 0; k < spec.midi.length; k++) {
      if (spec.power[k] >= spec.maxPower * 0.42) {
        const m = spec.midi[k];
        if (!strongMidis.some((e) => Math.abs(e - m) <= 1 || Math.abs(e - m) === 12)) {
          strongMidis.push(m);
        }
      }
    }
    if (strongMidis.length >= 2) polyphonicSegments++;
    if (strongMidis.length >= 3) wideIntervalSegments++;
  }

  const polyRatio = polyphonicSegments / Math.max(1, checkCount);
  return polyRatio >= 0.48 || wideIntervalSegments >= 2 ? 'arpeggio' : 'solo';
}

/**
 * Projects time-stamped chord detections onto the exact corresponding `TabColumn`s
 * based on cumulative rhythmic beats and tempo, emitting a chord label whenever the chord changes.
 */
export function alignChordsToTabColumns(
  columns: readonly TabColumn[],
  chordSegments: ReadonlyArray<{ startTime: number; endTime: number; chord: string }>,
  tempo: number,
  startOffsetSec: number = 0
): TabColumn[] {
  const safeTempo = Number.isFinite(tempo) && tempo >= 35 && tempo <= 260 ? tempo : 96;
  const secPerBeat = 60 / safeTempo;
  const validSegs = chordSegments
    .filter((s) => s && s.chord && s.chord !== 'N' && s.chord !== 'X' && s.endTime > s.startTime)
    .map((s) => ({ ...s, chord: s.chord.trim() }));

  if (validSegs.length === 0) {
    return columns.map((c) => ({ ...c, notes: c.notes.map((n) => ({ ...n })) }));
  }

  let cursorSec = startOffsetSec;
  let lastChord = '';

  return columns.map((col) => {
    const cloned: TabColumn = { ...col, notes: col.notes.map((n) => ({ ...n })) };
    if (col.isBarline) return cloned;

    const colStartSec = cursorSec;
    const colDurSec = Math.max(0.05, (col.durationBeats || 0.5) * secPerBeat);
    const probeSec = colStartSec + colDurSec * 0.2;
    cursorSec += colDurSec;

    if (col.isRest || col.notes.length === 0) return cloned;

    const match = validSegs.find((s) => probeSec >= s.startTime && probeSec < s.endTime);
    if (match && match.chord !== lastChord) {
      cloned.chord = match.chord;
      lastChord = match.chord;
    } else if (match && match.chord === lastChord) {
      delete cloned.chord;
    }
    return cloned;
  });
}

/**
 * Builds final ParsedTabBlock + snippets from events & measure cadence.
 */
export function buildGuitarTabTranscriptionResult(params: {
  mode: 'solo' | 'arpeggio';
  engine: 'local_dsp' | 'basic_pitch_onnx' | 'swiftf0_onnx' | 'gemini_ai' | 'external_fretnet';
  sourceKind: GuitarTabAudioSourceKind;
  title?: string;
  detectedKey?: string;
  tempo: number;
  timeSignature: string;
  rhythmQuantize?: RhythmQuantizeGrid;
  explicitRhythmMeta?: boolean;
  tuning: string;
  events: TranscribedTabEvent[];
  chordsUsed?: string[];
  notesSummary?: string;
  warnings?: string[];
}): GuitarTabTranscriptionResult {
  const profile = resolveTabProfile('guitar', params.tuning);
  const safeTempo =
    Number.isFinite(params.tempo) && params.tempo >= 40 && params.tempo <= 240
      ? Math.round(params.tempo)
      : 96;
  const timeSig = (params.timeSignature || '4/4').trim();
  const beatsPerMeasure = parseBeatsPerMeasureFromTimeSig(timeSig);
  const secPerBeat = 60 / safeTempo;
  const grid: RhythmQuantizeGrid = params.rhythmQuantize || 'free';

  const rawSteps: TabColumn[] = [];
  let prevEndSec = 0;
  let lastEmittedChord = '';

  for (let idx = 0; idx < params.events.length; idx++) {
    const ev = params.events[idx];
    const isExplicitRest = Boolean(ev.isRest) || ev.stringNotes.length === 0;

    // Insert rest if there is a clear silent gap before this event
    if (ev.timeSec > prevEndSec) {
      const gapSec = ev.timeSec - prevEndSec;
      const gapThreshold = rawSteps.length === 0 ? secPerBeat * 0.35 : secPerBeat * 0.28;
      if (gapSec >= gapThreshold) {
        const restBeats = quantizeDurationBeats(gapSec / secPerBeat, grid);
        rawSteps.push({
          isRest: true,
          notes: [],
          durationBeats: restBeats
        });
      }
    }

    const rawDurSec = Math.max(0.08, ev.durationSec || secPerBeat * 0.5);
    const durBeats = quantizeDurationBeats(rawDurSec / secPerBeat, grid);

    if (isExplicitRest) {
      rawSteps.push({
        isRest: true,
        notes: [],
        durationBeats: durBeats
      });
    } else {
      const evChord = ev.chordSymbol?.trim();
      const shouldStampChord =
        Boolean(evChord) && evChord !== 'N' && evChord !== 'X' && evChord !== lastEmittedChord;
      if (shouldStampChord && evChord) {
        lastEmittedChord = evChord;
      }

      rawSteps.push({
        ...(shouldStampChord && evChord ? { chord: evChord } : {}),
        notes: ev.stringNotes.map((n) => ({
          stringIndex: Math.max(0, Math.min(profile.stringNames.length - 1, n.stringIndex)),
          fret: n.fret === 'x' ? 'x' : Math.max(0, Math.min(24, Math.round(n.fret))),
          linkToNext: n.linkToNext,
          ornament: n.ornament
        })),
        durationBeats: durBeats
      });
    }

    prevEndSec = Math.max(prevEndSec, ev.timeSec + rawDurSec);
  }

  const totalBeats = rawSteps.reduce((acc, c) => acc + (c.durationBeats || 0.5), 0);
  const columns: TabColumn[] =
    totalBeats >= beatsPerMeasure + 0.05
      ? applyAutoBarlinesToColumns(rawSteps, timeSig)
      : rawSteps;

  const finalTitle =
    params.title?.trim() || (params.mode === 'arpeggio' ? 'Arpegio' : 'Solo');

  const tabBlock: ParsedTabBlock = {
    id: `tab-transcribed-${Date.now()}`,
    instrument: 'guitar',
    title: finalTitle,
    tempo: safeTempo,
    timeSignature: timeSig,
    explicitRhythmMeta: Boolean(params.explicitRhythmMeta),
    stringNames: profile.stringNames,
    openMidi: profile.openMidi,
    columns,
    sourceFormat: 'compact',
    rawSource: ''
  };

  const compactSnippet = serializeTabBlockToCompact(tabBlock, { asInline: false });
  tabBlock.rawSource = compactSnippet;
  const asciiSnippet = serializeTabBlockToAscii(tabBlock, true);
  const inlineSnippet = serializeTabBlockToCompact(tabBlock, { asInline: true });

  const chordsUsed = Array.from(
    new Set(
      (params.chordsUsed && params.chordsUsed.length > 0
        ? params.chordsUsed
        : params.events.map((e) => e.chordSymbol).filter((c): c is string => Boolean(c)))
        .map((c) => c.trim())
        .filter(Boolean)
    )
  );

  const chordLine = chordsUsed.length > 0 ? chordsUsed.map((c) => `[${c}]`).join(' ') : '';
  const chordAnnotatedSnippet = chordLine ? `${chordLine}\n${compactSnippet}` : compactSnippet;

  const noteCount = columns.filter((c) => !c.isBarline && !c.isRest).length;
  const restCount = columns.filter((c) => !c.isBarline && c.isRest).length;

  return {
    mode: params.mode,
    engine: params.engine,
    sourceKind: params.sourceKind,
    title: finalTitle,
    detectedKey: params.detectedKey,
    tempo: safeTempo,
    timeSignature: timeSig,
    tuning: profile.label,
    tabBlock,
    compactSnippet,
    asciiSnippet,
    inlineSnippet,
    chordsUsed,
    chordAnnotatedSnippet,
    events: params.events,
    notesSummary:
      params.notesSummary ||
      `${noteCount} notas/pasos${restCount > 0 ? ` y ${restCount} silencios` : ''} transcritos en modo ${
        params.mode === 'arpeggio' ? 'arpegio' : 'solo'
      }.`,
    warnings: params.warnings || []
  };
}

/**
 * Core pure-PCM DSP transcriber (browser + Node test compatible).
 * Transcribes raw mono Float32Array samples into Guitar Solo or Arpeggio tablature.
 */
export function transcribeAudioSamplesToGuitarTab(
  samples: Float32Array,
  sampleRate: number,
  options: LocalGuitarTabTranscribeOptions = {}
): GuitarTabTranscriptionResult {
  const sourceKind: GuitarTabAudioSourceKind = options.sourceKind || 'stem';
  const tuning = options.tuning || 'Estándar (EADGBE)';
  const profile = resolveTabProfile('guitar', tuning);
  const tempo = options.tempo && Number.isFinite(options.tempo) && options.tempo > 0 ? options.tempo : 96;
  const timeSignature = options.timeSignature || '4/4';
  const maxNotes =
    typeof options.maxNotes === 'number' && Number.isFinite(options.maxNotes) && options.maxNotes > 0
      ? Math.floor(options.maxNotes)
      : null;

  const conditioned =
    sourceKind === 'fragment' ? applyGuitarFocusBandFilter(samples, sampleRate) : samples;

  const onsetCandidates = detectPluckedGuitarOnsetsDetailed(conditioned, sampleRate);
  const onsetTimes = onsetCandidates.map((o) => o.timeSec);
  const totalSec = samples.length / Math.max(1, sampleRate);
  const warnings: string[] = [];

  if (onsetCandidates.length === 0) {
    warnings.push('No se detectaron ataques claros de guitarra en el fragmento seleccionado.');
  }

  const resolvedMode: 'solo' | 'arpeggio' =
    options.mode === 'solo' || options.mode === 'arpeggio'
      ? options.mode
      : classifySoloVsArpeggio(conditioned, sampleRate, onsetTimes, profile);

  // Measure-window chord detection for arpeggio mode
  const beatsPerBar = parseBeatsPerMeasureFromTimeSig(timeSignature);
  const barSec = (60 / tempo) * beatsPerBar;
  const chordByBarIdx = new Map<number, string>();
  const detectedChordsOrdered: string[] = [];

  if (resolvedMode === 'arpeggio') {
    const windowSec = Math.max(0.75, Math.min(4.0, barSec));
    for (let t = 0; t < totalSec - 0.15; t += windowSec) {
      const sIdx = Math.floor(t * sampleRate);
      const eIdx = Math.min(conditioned.length, Math.floor((t + windowSec) * sampleRate));
      const slice = conditioned.subarray(sIdx, eIdx);
      const match = matchGuitarChordFromChroma(slice, sampleRate, options.keyHint);
      if (match) {
        const barIdx = Math.floor(t / windowSec);
        chordByBarIdx.set(barIdx, match.chord);
        if (detectedChordsOrdered[detectedChordsOrdered.length - 1] !== match.chord) {
          detectedChordsOrdered.push(match.chord);
        }
      }
    }
  }

  const selectedCandidates =
    maxNotes !== null ? onsetCandidates.slice(0, maxNotes) : onsetCandidates;
  const rawGroups: Array<{
    timeSec: number;
    durationSec: number;
    midiNotes: number[];
    chordHint?: string;
  }> = [];

  const arpeggioWindowSec = Math.max(0.75, Math.min(4.0, barSec));
  let prevAcceptedMeta: {
    attackPeakRms: number;
    midiNotes: number[];
    timeSec: number;
  } | null = null;

  for (let i = 0; i < selectedCandidates.length; i++) {
    const cand = selectedCandidates[i];
    const startSec = cand.timeSec;
    const nextSec = i + 1 < selectedCandidates.length ? selectedCandidates[i + 1].timeSec : totalSec;
    const soundingSec = estimateSegmentSoundingDurationSec(conditioned, sampleRate, startSec, nextSec);
    const durationSec = Math.max(0.08, Math.min(4.5, soundingSec));

    const startSample = Math.max(0, Math.floor(startSec * sampleRate));
    // Limit pitch analysis window to at most 0.42s so subsequent notes don't bleed in
    const analysisEndSec = Math.min(nextSec, startSec + 0.42);
    const endSample = Math.min(conditioned.length, Math.max(startSample + 256, Math.floor(analysisEndSec * sampleRate)));
    const seg = conditioned.subarray(startSample, endSample);

    const midiNotes = analyzeSegmentPitches(seg, sampleRate, profile, resolvedMode);
    if (midiNotes.length === 0) continue;

    // Suppress phantom re-triggers produced by the decaying tail ("cola") of the previous note
    if (prevAcceptedMeta && rawGroups.length > 0 && !cand.isStartAnchor) {
      const dt = startSec - prevAcceptedMeta.timeSec;
      const isSamePitchSet =
        midiNotes.length <= prevAcceptedMeta.midiNotes.length &&
        midiNotes.every((m) => prevAcceptedMeta!.midiNotes.includes(m));
      const isUpperHarmonicTail =
        midiNotes.length === 1 &&
        prevAcceptedMeta.midiNotes.some((pm) => {
          const diff = midiNotes[0] - pm;
          return diff === 12 || diff === 19 || diff === 24;
        });

      const weakReattack = cand.rmsJumpRatio < 1.38 && cand.hfJumpRatio < 1.55;
      const tailSamePitch =
        isSamePitchSet &&
        cand.attackPeakRms <= prevAcceptedMeta.attackPeakRms * 0.88 &&
        weakReattack;
      const tailHarmonic =
        isUpperHarmonicTail &&
        dt <= 0.45 &&
        cand.attackPeakRms < prevAcceptedMeta.attackPeakRms * 0.48 &&
        cand.rmsJumpRatio < 1.45 &&
        cand.hfJumpRatio < 1.55;
      const tailBlip =
        dt <= 0.14 &&
        cand.attackPeakRms < prevAcceptedMeta.attackPeakRms * 0.35 &&
        cand.rmsJumpRatio < 1.35 &&
        cand.hfJumpRatio < 1.4;

      if (tailSamePitch || tailHarmonic || tailBlip) {
        const lastGrp = rawGroups[rawGroups.length - 1];
        lastGrp.durationSec = Math.min(
          4.5,
          Math.max(lastGrp.durationSec, startSec - lastGrp.timeSec + durationSec)
        );
        continue;
      }
    }

    const barIdx = Math.floor((startSec + 0.03) / arpeggioWindowSec);
    const chordHint = resolvedMode === 'arpeggio' ? chordByBarIdx.get(barIdx) : undefined;

    rawGroups.push({
      timeSec: startSec,
      durationSec,
      midiNotes,
      chordHint
    });
    prevAcceptedMeta = {
      attackPeakRms: cand.attackPeakRms,
      midiNotes,
      timeSec: startSec
    };
  }

  if (maxNotes !== null && onsetCandidates.length > maxNotes) {
    warnings.push(`Fragmento recortado a los primeros ${maxNotes} ataques para mantener una tablatura legible.`);
  }

  const solvedNotes = solveGuitarFingeringSequence(rawGroups, profile, resolvedMode, tuning);
  const events: TranscribedTabEvent[] = rawGroups.map((grp, idx) => ({
    timeSec: grp.timeSec,
    durationSec: grp.durationSec,
    midiNotes: grp.midiNotes,
    stringNotes: solvedNotes[idx] || [],
    chordSymbol: grp.chordHint
  }));

  return buildGuitarTabTranscriptionResult({
    mode: resolvedMode,
    engine: 'local_dsp',
    sourceKind,
    title: options.title,
    detectedKey: options.keyHint,
    tempo,
    timeSignature,
    rhythmQuantize: options.rhythmQuantize,
    explicitRhythmMeta: options.explicitRhythmMeta,
    tuning,
    events,
    chordsUsed: detectedChordsOrdered,
    warnings
  });
}

/**
 * Browser convenience wrapper taking an AudioBuffer + optional fragment range [startSec, endSec].
 */
export function transcribeAudioBufferToGuitarTab(
  audioBuffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>,
  options: LocalGuitarTabTranscribeOptions = {}
): GuitarTabTranscriptionResult {
  const { samples, sampleRate } = extractAudioFragmentSamples(audioBuffer, {
    startSec: options.startSec,
    endSec: options.endSec,
    targetSampleRate: 22050
  });
  return transcribeAudioSamplesToGuitarTab(samples, sampleRate, options);
}

/**
 * Classifies Basic Pitch polyphonic note events as a melodic solo or polyphonic arpeggio.
 */
function classifyBasicPitchSoloVsArpeggio(notes: BasicPitchNoteEvent[]): 'solo' | 'arpeggio' {
  if (notes.length < 2) return 'solo';
  const sorted = [...notes].sort((a, b) => a.startTimeSec - b.startTimeSec);
  let overlappingPairs = 0;
  let simultaneousClusters = 0;

  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const aEnd = a.startTimeSec + a.durationSec;
    let overlaps = 0;
    let simCount = 0;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      if (b.startTimeSec >= aEnd - 0.03) break;
      overlaps++;
      if (b.startTimeSec - a.startTimeSec <= 0.06) simCount++;
    }
    if (overlaps > 0) overlappingPairs++;
    if (simCount >= 1) simultaneousClusters++;
  }

  const overlapRatio = overlappingPairs / Math.max(1, sorted.length);
  return overlapRatio >= 0.35 || simultaneousClusters >= 2 ? 'arpeggio' : 'solo';
}

/**
 * Converts polyphonic Basic Pitch MIDI note events into ergonomic guitar tablature
 * using the Viterbi fretboard fingering solver and optional PCM chroma chord matching.
 */
export function transcribeBasicPitchNotesToGuitarTab(
  notes: BasicPitchNoteEvent[],
  options: LocalGuitarTabTranscribeOptions & {
    audioSamples?: Float32Array;
    sampleRate?: number;
    warnings?: string[];
  } = {}
): GuitarTabTranscriptionResult {
  const sourceKind: GuitarTabAudioSourceKind = options.sourceKind || 'stem';
  const tuning = options.tuning || 'Estándar (EADGBE)';
  const profile = resolveTabProfile('guitar', tuning);
  const tempo =
    options.tempo && Number.isFinite(options.tempo) && options.tempo > 0 ? options.tempo : 96;
  const timeSignature = options.timeSignature || '4/4';
  const minMidi = Math.min(...profile.openMidi);
  const maxMidi = Math.max(...profile.openMidi) + 22;
  const warnings = [...(options.warnings || [])];

  const maxNotes =
    typeof options.maxNotes === 'number' && Number.isFinite(options.maxNotes) && options.maxNotes > 0
      ? Math.floor(options.maxNotes)
      : null;

  const guitarNotes = notes.filter((n) => n.midi >= minMidi && n.midi <= maxMidi);
  const resolvedMode: 'solo' | 'arpeggio' =
    options.mode === 'solo' || options.mode === 'arpeggio'
      ? options.mode
      : classifyBasicPitchSoloVsArpeggio(guitarNotes);

  const groupedAll = groupBasicPitchNotesToChordSteps(guitarNotes, {
    mode: resolvedMode,
    minMidi,
    maxMidi,
    maxVoices: resolvedMode === 'arpeggio' ? 6 : 2
  });

  if (groupedAll.length === 0) {
    warnings.push('Basic Pitch no detectó notas claras dentro del registro de la guitarra.');
  }

  const grouped = maxNotes !== null ? groupedAll.slice(0, maxNotes) : groupedAll;
  if (maxNotes !== null && groupedAll.length > maxNotes) {
    warnings.push(
      `Fragmento recortado a los primeros ${maxNotes} pasos para mantener una tablatura legible.`
    );
  }

  // Optional measure-window chord detection from PCM chroma (fallback to pitch-class union of notes)
  const beatsPerBar = parseBeatsPerMeasureFromTimeSig(timeSignature);
  const barSec = (60 / tempo) * beatsPerBar;
  const arpeggioWindowSec = Math.max(0.75, Math.min(4.0, barSec));
  const chordByBarIdx = new Map<number, string>();
  const detectedChordsOrdered: string[] = [];

  if (resolvedMode === 'arpeggio') {
    const audioSamples = options.audioSamples;
    const sampleRate = options.sampleRate || 22050;
    const totalSec =
      audioSamples && audioSamples.length > 0
        ? audioSamples.length / sampleRate
        : grouped.length > 0
        ? grouped[grouped.length - 1].timeSec + grouped[grouped.length - 1].durationSec
        : 0;

    if (audioSamples && audioSamples.length > 0) {
      for (let t = 0; t < totalSec - 0.15; t += arpeggioWindowSec) {
        const sIdx = Math.floor(t * sampleRate);
        const eIdx = Math.min(audioSamples.length, Math.floor((t + arpeggioWindowSec) * sampleRate));
        const match = matchGuitarChordFromChroma(
          audioSamples.subarray(sIdx, eIdx),
          sampleRate,
          options.keyHint
        );
        if (match) {
          const barIdx = Math.floor(t / arpeggioWindowSec);
          chordByBarIdx.set(barIdx, match.chord);
          if (detectedChordsOrdered[detectedChordsOrdered.length - 1] !== match.chord) {
            detectedChordsOrdered.push(match.chord);
          }
        }
      }
    }

    // Fallback: match chord from MIDI pitch classes present in each bar window
    if (detectedChordsOrdered.length === 0 && grouped.length > 0) {
      const notesByBar = new Map<number, number[]>();
      for (const grp of grouped) {
        const barIdx = Math.floor((grp.timeSec + 0.03) / arpeggioWindowSec);
        const list = notesByBar.get(barIdx) || [];
        list.push(...grp.midiNotes);
        notesByBar.set(barIdx, list);
      }
      const keyRootPc = options.keyHint
        ? (PITCH_CLASSES as readonly string[]).indexOf(options.keyHint.replace(/m.*$/i, '').trim())
        : -1;
      for (const [barIdx, midis] of Array.from(notesByBar.entries()).sort((a, b) => a[0] - b[0])) {
        const chroma = new Float64Array(12);
        for (const m of midis) chroma[m % 12] += 1;
        let normSq = 0;
        for (let i = 0; i < 12; i++) normSq += chroma[i] * chroma[i];
        const norm = Math.sqrt(normSq);
        if (norm < 1e-6) continue;
        let bestChord = '';
        let bestScore = -1;
        for (let root = 0; root < 12; root++) {
          for (const tpl of GUITAR_CHORD_TEMPLATES) {
            let dot = 0;
            for (const iv of tpl.intervals) dot += chroma[(root + iv) % 12];
            let score = dot / (norm * Math.sqrt(tpl.intervals.length));
            if (tpl.suffix === '' || tpl.suffix === 'm') score += 0.03;
            if (keyRootPc >= 0 && root === keyRootPc) score += 0.02;
            if (score > bestScore) {
              bestScore = score;
              bestChord = `${PITCH_CLASSES[root]}${tpl.suffix}`;
            }
          }
        }
        if (bestChord && bestScore >= 0.45) {
          chordByBarIdx.set(barIdx, bestChord);
          if (detectedChordsOrdered[detectedChordsOrdered.length - 1] !== bestChord) {
            detectedChordsOrdered.push(bestChord);
          }
        }
      }
    }
  }

  const solverGroups = grouped.map((grp) => {
    const barIdx = Math.floor((grp.timeSec + 0.03) / arpeggioWindowSec);
    return {
      timeSec: grp.timeSec,
      durationSec: grp.durationSec,
      midiNotes: grp.midiNotes,
      chordHint: resolvedMode === 'arpeggio' ? chordByBarIdx.get(barIdx) : undefined
    };
  });

  const solvedNotes = solveGuitarFingeringSequence(solverGroups, profile, resolvedMode, tuning);
  const events: TranscribedTabEvent[] = grouped.map((grp, idx) => {
    const stringNotes = (solvedNotes[idx] || []).map((n) => ({ ...n }));
    // Apply real pitch-bend ornament inferred from Basic Pitch's contour output
    if (
      resolvedMode === 'solo' &&
      grp.hasBend &&
      stringNotes.length === 1 &&
      typeof stringNotes[0].fret === 'number' &&
      stringNotes[0].fret > 0
    ) {
      stringNotes[0].ornament = 'b';
    }
    return {
      timeSec: grp.timeSec,
      durationSec: grp.durationSec,
      midiNotes: grp.midiNotes,
      stringNotes,
      chordSymbol: solverGroups[idx]?.chordHint
    };
  });

  const maxVoicesSeen = events.reduce((m, e) => Math.max(m, e.midiNotes.length), 0);
  const polyLabel =
    resolvedMode === 'arpeggio' && maxVoicesSeen >= 3
      ? ` (hasta ${maxVoicesSeen} voces simultáneas)`
      : '';

  return buildGuitarTabTranscriptionResult({
    mode: resolvedMode,
    engine: 'basic_pitch_onnx',
    sourceKind,
    title: options.title,
    detectedKey: options.keyHint,
    tempo,
    timeSignature,
    rhythmQuantize: options.rhythmQuantize,
    explicitRhythmMeta: options.explicitRhythmMeta,
    tuning,
    events,
    chordsUsed: detectedChordsOrdered,
    notesSummary: `${events.length} pasos polifónicos${polyLabel} transcritos con Basic Pitch ONNX.`,
    warnings
  });
}

/**
 * Browser convenience wrapper running Spotify Basic Pitch (ONNX/WASM) on an AudioBuffer
 * fragment and mapping the resulting polyphonic MIDI notes onto guitar tablature.
 */
export async function transcribeAudioBufferWithBasicPitch(
  audioBuffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>,
  options: LocalGuitarTabTranscribeOptions & BasicPitchInferenceOptions = {}
): Promise<GuitarTabTranscriptionResult> {
  const sourceKind: GuitarTabAudioSourceKind = options.sourceKind || 'stem';
  const { samples, sampleRate } = extractAudioFragmentSamples(audioBuffer, {
    startSec: options.startSec,
    endSec: options.endSec,
    targetSampleRate: 22050
  });
  const conditioned =
    sourceKind === 'fragment' ? applyGuitarFocusBandFilter(samples, sampleRate) : samples;

  const profile = resolveTabProfile('guitar', options.tuning || 'Estándar (EADGBE)');
  const minMidi = Math.min(...profile.openMidi);
  const maxMidi = Math.max(...profile.openMidi) + 22;

  const inference = await runBasicPitchOnnxInference(conditioned, sampleRate, {
    ...options,
    minFreqHz: options.minFreqHz ?? midiToHz(minMidi - 1),
    maxFreqHz: options.maxFreqHz ?? midiToHz(maxMidi + 1),
    onsetThreshold: options.onsetThreshold ?? (options.mode === 'arpeggio' ? 0.42 : 0.48),
    frameThreshold: options.frameThreshold ?? (options.mode === 'arpeggio' ? 0.25 : 0.3),
    includePitchBends: options.includePitchBends ?? true
  });

  return transcribeBasicPitchNotesToGuitarTab(inference.notes, {
    ...options,
    audioSamples: conditioned,
    sampleRate
  });
}

/**
 * Converts a continuous SwiftF0 `f0(t)` pitch contour into an expressive solo guitar tab,
 * applying contour-measured bends (`b`), vibrato (`~`), slides (`/` `\`), and legato (`h` `p`).
 */
export function transcribeSwiftF0ContourToGuitarTab(
  contour: SwiftF0Contour,
  options: LocalGuitarTabTranscribeOptions & SwiftF0SegmentOptions & { warnings?: string[] } = {}
): GuitarTabTranscriptionResult {
  const sourceKind: GuitarTabAudioSourceKind = options.sourceKind || 'stem';
  const tuning = options.tuning || 'Estándar (EADGBE)';
  const profile = resolveTabProfile('guitar', tuning);
  const tempo =
    options.tempo && Number.isFinite(options.tempo) && options.tempo > 0 ? options.tempo : 96;
  const timeSignature = options.timeSignature || '4/4';
  const minMidi = Math.min(...profile.openMidi);
  const maxMidi = Math.max(...profile.openMidi) + 22;
  const warnings = [...(options.warnings || [])];

  const allNotes = segmentSwiftF0ContourToSoloNotes(contour, {
    minConfidence: options.minConfidence,
    minMidi: options.minMidi ?? minMidi,
    maxMidi: options.maxMidi ?? maxMidi,
    minNoteDurationSec: options.minNoteDurationSec,
    externalOnsetsSec: options.externalOnsetsSec
  });

  if (allNotes.length === 0) {
    warnings.push('SwiftF0 no detectó una melodía monofónica clara en el fragmento seleccionado.');
  }

  const maxNotes =
    typeof options.maxNotes === 'number' && Number.isFinite(options.maxNotes) && options.maxNotes > 0
      ? Math.floor(options.maxNotes)
      : null;
  const soloNotes = maxNotes !== null ? allNotes.slice(0, maxNotes) : allNotes;
  if (maxNotes !== null && allNotes.length > maxNotes) {
    warnings.push(
      `Fragmento recortado a las primeras ${maxNotes} notas para mantener una tablatura legible.`
    );
  }

  const solverGroups = soloNotes.map((n) => ({
    timeSec: n.startTimeSec,
    durationSec: n.durationSec,
    midiNotes: [n.midi]
  }));

  const solvedNotes = solveGuitarFingeringSequence(solverGroups, profile, 'solo', tuning, {
    skipHeuristicTechniques: true
  });

  // Keep slides/legato pairs on the same string whenever physically playable
  for (let i = 0; i < soloNotes.length - 1; i++) {
    const tech = soloNotes[i].transitionToNext;
    if (!tech) continue;
    const curArr = solvedNotes[i];
    const nextArr = solvedNotes[i + 1];
    if (!curArr || !nextArr || curArr.length !== 1 || nextArr.length !== 1) continue;

    const curNote = curArr[0];
    const nextNote = nextArr[0];
    if (curNote.stringIndex !== nextNote.stringIndex) {
      const targetMidi = soloNotes[i + 1].midi;
      const sameStrFret = targetMidi - profile.openMidi[curNote.stringIndex];
      if (sameStrFret >= 0 && sameStrFret <= 22) {
        nextNote.stringIndex = curNote.stringIndex;
        nextNote.fret = sameStrFret;
      } else {
        const curOnNextFret = soloNotes[i].midi - profile.openMidi[nextNote.stringIndex];
        if (curOnNextFret >= 0 && curOnNextFret <= 22) {
          curNote.stringIndex = nextNote.stringIndex;
          curNote.fret = curOnNextFret;
        }
      }
    }
  }

  let bendCount = 0;
  let vibratoCount = 0;
  let slideCount = 0;
  let legatoCount = 0;

  const events: TranscribedTabEvent[] = soloNotes.map((note, idx) => {
    const stringNotes = (solvedNotes[idx] || []).map((sn) => ({ ...sn }));
    if (stringNotes.length === 1 && typeof stringNotes[0].fret === 'number') {
      const sn = stringNotes[0];
      const fretNum = sn.fret as number;
      if (note.hasBend && fretNum > 0) {
        sn.ornament = 'b';
        bendCount++;
      } else if (note.hasVibrato && fretNum > 0) {
        sn.ornament = '~';
        vibratoCount++;
      }

      const nextSn = solvedNotes[idx + 1]?.[0];
      if (
        note.transitionToNext &&
        nextSn &&
        nextSn.stringIndex === sn.stringIndex &&
        typeof nextSn.fret === 'number' &&
        nextSn.fret !== sn.fret
      ) {
        sn.linkToNext = note.transitionToNext;
        if (note.transitionToNext === '/' || note.transitionToNext === '\\') {
          slideCount++;
        } else {
          legatoCount++;
        }
      }
    }

    return {
      timeSec: note.startTimeSec,
      durationSec: note.durationSec,
      midiNotes: [note.midi],
      stringNotes
    };
  });

  const techParts: string[] = [];
  if (bendCount > 0) techParts.push(`${bendCount} bend${bendCount > 1 ? 's' : ''}`);
  if (slideCount > 0) techParts.push(`${slideCount} slide${slideCount > 1 ? 's' : ''}`);
  if (legatoCount > 0) techParts.push(`${legatoCount} ligado${legatoCount > 1 ? 's' : ''}`);
  if (vibratoCount > 0) techParts.push(`${vibratoCount} vibrato${vibratoCount > 1 ? 's' : ''}`);
  const techSummary = techParts.length > 0 ? ` (${techParts.join(', ')})` : '';

  return buildGuitarTabTranscriptionResult({
    mode: 'solo',
    engine: 'swiftf0_onnx',
    sourceKind,
    title: options.title,
    detectedKey: options.keyHint,
    tempo,
    timeSignature,
    rhythmQuantize: options.rhythmQuantize,
    explicitRhythmMeta: options.explicitRhythmMeta,
    tuning,
    events,
    notesSummary: `${events.length} notas de solo${techSummary} extraídas con SwiftF0 ONNX.`,
    warnings
  });
}

/**
 * Browser convenience wrapper running SwiftF0 (ONNX/WASM) on an AudioBuffer fragment
 * and mapping the continuous `f0(t)` pitch trajectory into an expressive solo tab.
 */
export async function transcribeAudioBufferWithSwiftF0(
  audioBuffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>,
  options: LocalGuitarTabTranscribeOptions & SwiftF0InferenceOptions & SwiftF0SegmentOptions = {}
): Promise<GuitarTabTranscriptionResult> {
  const sourceKind: GuitarTabAudioSourceKind = options.sourceKind || 'stem';
  const { samples, sampleRate } = extractAudioFragmentSamples(audioBuffer, {
    startSec: options.startSec,
    endSec: options.endSec,
    targetSampleRate: 22050
  });
  const conditioned =
    sourceKind === 'fragment' ? applyGuitarFocusBandFilter(samples, sampleRate) : samples;

  // Use local plucked guitar onsets to cleanly split repeated same-pitch notes
  const detectedOnsets = detectPluckedGuitarOnsets(conditioned, sampleRate);

  const contour = await runSwiftF0OnnxInference(conditioned, sampleRate, options);
  return transcribeSwiftF0ContourToGuitarTab(contour, {
    ...options,
    externalOnsetsSec: options.externalOnsetsSec ?? detectedOnsets
  });
}

export interface GeminiGuitarTabStepPayload {
  notes?: Array<{
    string?: string | number;
    stringIndex?: number;
    fret?: number | 'x' | string;
    linkToNext?: string;
    ornament?: string;
  }>;
  timeSec?: number;
  durationBeats?: number;
  chordSymbol?: string;
  measureBreakBefore?: boolean;
}

export interface GeminiGuitarTabRawResponse {
  mode?: string;
  title?: string;
  detectedKey?: string;
  tempo?: number;
  timeSignature?: string;
  chordsUsed?: string[];
  steps?: GeminiGuitarTabStepPayload[];
  compactTab?: string;
  notesSummary?: string;
}

function mapGeminiStringToIndex(rawStr: string | number | undefined, fallbackIdx?: number): number | null {
  if (typeof fallbackIdx === 'number' && Number.isFinite(fallbackIdx)) {
    if (fallbackIdx >= 0 && fallbackIdx <= 5) return Math.round(fallbackIdx);
    if (fallbackIdx >= 1 && fallbackIdx <= 6) return Math.round(fallbackIdx) - 1;
  }
  if (typeof rawStr === 'number' && Number.isFinite(rawStr)) {
    if (rawStr >= 1 && rawStr <= 6) return Math.round(rawStr) - 1;
    if (rawStr >= 0 && rawStr <= 5) return Math.round(rawStr);
  }
  const s = String(rawStr || '').trim();
  if (!s) return null;
  if (s === 'e' || s === '1' || s === 'e1') return 0;
  if (s.toUpperCase() === 'B' || s === '2') return 1;
  if (s.toUpperCase() === 'G' || s === '3') return 2;
  if (s.toUpperCase() === 'D' || s === '4') return 3;
  if (s.toUpperCase() === 'A' || s === '5') return 4;
  if (s === 'E' || s === '6' || s === 'E6') return 5;
  return null;
}

/**
 * Validates and normalizes a structured JSON response from Gemini AI into a playable `GuitarTabTranscriptionResult`.
 */
export function normalizeGeminiGuitarTabResponse(
  raw: GeminiGuitarTabRawResponse,
  options: {
    requestedMode: GuitarTabTranscriptionMode;
    sourceKind: GuitarTabAudioSourceKind;
    tuning: string;
    tempoHint: number;
    timeSignatureHint: string;
    rhythmQuantize?: RhythmQuantizeGrid;
    explicitRhythmMeta?: boolean;
    keyHint?: string;
    titleHint?: string;
  }
): GuitarTabTranscriptionResult {
  const mode: 'solo' | 'arpeggio' =
    raw.mode === 'arpeggio'
      ? 'arpeggio'
      : raw.mode === 'solo'
      ? 'solo'
      : options.requestedMode === 'arpeggio'
      ? 'arpeggio'
      : 'solo';

  const tempo =
    typeof raw.tempo === 'number' && Number.isFinite(raw.tempo) && raw.tempo >= 40 && raw.tempo <= 240
      ? Math.round(raw.tempo)
      : options.tempoHint || 96;
  const timeSignature = (raw.timeSignature || options.timeSignatureHint || '4/4').trim();
  const profile = resolveTabProfile('guitar', options.tuning);
  const secPerBeat = 60 / tempo;

  const events: TranscribedTabEvent[] = [];
  let runningTimeSec = 0;

  if (Array.isArray(raw.steps) && raw.steps.length > 0) {
    for (const step of raw.steps) {
      const notesList: TabNoteEvent[] = [];
      const midiNotes: number[] = [];

      if (Array.isArray(step.notes)) {
        for (const n of step.notes) {
          const sIdx = mapGeminiStringToIndex(n.string, n.stringIndex);
          if (sIdx === null) continue;
          const rawFret = n.fret;
          const fret: number | 'x' =
            String(rawFret).toLowerCase() === 'x'
              ? 'x'
              : Math.max(0, Math.min(24, Math.round(Number(rawFret) || 0)));

          const linkRaw = n.linkToNext;
          const linkToNext: TabLinkTechnique | undefined =
            linkRaw === 'h' || linkRaw === 'p' || linkRaw === '/' || linkRaw === '\\' || linkRaw === 'b'
              ? linkRaw
              : undefined;

          const ornRaw = n.ornament;
          const ornament: TabOrnament | undefined = ornRaw === '~' || ornRaw === 'b' ? ornRaw : undefined;

          notesList.push({ stringIndex: sIdx, fret, linkToNext, ornament });
          if (typeof fret === 'number') {
            midiNotes.push(profile.openMidi[sIdx] + fret);
          }
        }
      }

      const durBeats =
        typeof step.durationBeats === 'number' && step.durationBeats > 0
          ? Math.min(4, Math.max(0.25, step.durationBeats))
          : 0.5;
      const tSec =
        typeof step.timeSec === 'number' && Number.isFinite(step.timeSec) && step.timeSec >= 0
          ? step.timeSec
          : runningTimeSec;

      if (notesList.length === 0) {
        events.push({
          timeSec: tSec,
          durationSec: durBeats * secPerBeat,
          midiNotes: [],
          stringNotes: [],
          isRest: true,
          chordSymbol: step.chordSymbol?.trim() || undefined
        });
        runningTimeSec = tSec + durBeats * secPerBeat;
        continue;
      }

      // Deduplicate by stringIndex
      const uniqueByString = new Map<number, TabNoteEvent>();
      for (const note of notesList) uniqueByString.set(note.stringIndex, note);

      events.push({
        timeSec: tSec,
        durationSec: durBeats * secPerBeat,
        midiNotes,
        stringNotes: Array.from(uniqueByString.values()).sort((a, b) => a.stringIndex - b.stringIndex),
        chordSymbol: step.chordSymbol?.trim() || undefined
      });
      runningTimeSec = tSec + durBeats * secPerBeat;
    }
  }

  // Fallback: if Gemini returned compactTab without valid steps, parse via parseCompactTabLine
  if (events.length === 0 && typeof raw.compactTab === 'string' && raw.compactTab.trim()) {
    const normalizedCompact = raw.compactTab.trim().startsWith('{')
      ? raw.compactTab.trim()
      : `{tab "${options.titleHint || raw.title || (mode === 'arpeggio' ? 'Arpegio' : 'Solo')}": ${raw.compactTab.trim()}}`;
    const parsed = parseCompactTabLine(normalizedCompact, { songTuning: options.tuning });
    if (parsed) {
      let t = 0;
      for (const col of parsed.columns) {
        if (col.isBarline) continue;
        const durSec = (col.durationBeats || 0.5) * secPerBeat;
        if (col.isRest || col.notes.length === 0) {
          events.push({
            timeSec: t,
            durationSec: durSec,
            midiNotes: [],
            stringNotes: [],
            isRest: true
          });
        } else {
          events.push({
            timeSec: t,
            durationSec: durSec,
            midiNotes: col.notes
              .filter((n) => typeof n.fret === 'number')
              .map((n) => profile.openMidi[n.stringIndex] + (n.fret as number)),
            stringNotes: col.notes
          });
        }
        t += durSec;
      }
    }
  }

  return buildGuitarTabTranscriptionResult({
    mode,
    engine: 'gemini_ai',
    sourceKind: options.sourceKind,
    title: options.titleHint || raw.title,
    detectedKey: raw.detectedKey || options.keyHint,
    tempo,
    timeSignature,
    rhythmQuantize: options.rhythmQuantize,
    explicitRhythmMeta: options.explicitRhythmMeta,
    tuning: options.tuning,
    events,
    chordsUsed: Array.isArray(raw.chordsUsed) ? raw.chordsUsed : undefined,
    notesSummary: raw.notesSummary
  });
}

/**
 * Converts a FretNet / YourMT3+ external backend response into a playable
 * `GuitarTabTranscriptionResult`.
 * - Preserves explicit `(stringIndex, fret)` coordinates when supplied (FretNet).
 * - Runs `solveGuitarFingeringSequence` (up to 6 simultaneous strings) for MIDI-only notes (YourMT3+).
 */
export function normalizeExternalGuitarTabResponse(
  raw: unknown,
  options: {
    model?: ExternalGuitarModelKind;
    mode: GuitarTabTranscriptionMode;
    sourceKind: GuitarTabAudioSourceKind;
    tuning: string;
    tempo: number;
    timeSignature: string;
    rhythmQuantize?: RhythmQuantizeGrid;
    explicitRhythmMeta?: boolean;
    keyHint?: string;
    titleHint?: string;
  }
): GuitarTabTranscriptionResult {
  const normalized = normalizeExternalGuitarResponse(raw, {
    model: options.model,
    mode: options.mode === 'arpeggio' ? 'arpeggio' : 'solo',
    tempo: options.tempo,
    timeSignature: options.timeSignature
  });

  const profile = resolveTabProfile('guitar', options.tuning);
  const mode = options.mode === 'auto' ? normalized.mode : options.mode;
  const tempo = normalized.tempo ?? options.tempo ?? 96;
  const timeSignature = normalized.timeSignature ?? options.timeSignature ?? '4/4';

  const events: TranscribedTabEvent[] = [];
  if (normalized.steps.length > 0) {
    // Check whether all steps already have explicit string+fret positions
    const allHaveFretboard = normalized.steps.every(
      (s) => s.notes.length > 0 && s.notes.every((n) => n.stringIndex !== undefined && n.fret !== undefined)
    );

    if (allHaveFretboard) {
      for (const step of normalized.steps) {
        const uniqueByString = new Map<number, TabNoteEvent>();
        const midiNotes: number[] = [];
        for (const n of step.notes) {
          if (n.stringIndex === undefined || n.fret === undefined) continue;
          const midi = n.midi ?? profile.openMidi[n.stringIndex] + n.fret;
          midiNotes.push(midi);
          uniqueByString.set(n.stringIndex, {
            stringIndex: n.stringIndex,
            fret: n.fret,
            ...(n.linkToNext ? { linkToNext: n.linkToNext } : {}),
            ...(n.ornament ? { ornament: n.ornament } : {})
          });
        }
        const stringNotes = Array.from(uniqueByString.values()).sort(
          (a, b) => a.stringIndex - b.stringIndex
        );
        if (stringNotes.length === 0) continue;
        events.push({
          timeSec: step.timeSec,
          durationSec: step.durationSec,
          midiNotes,
          stringNotes,
          ...(step.chordSymbol ? { chordSymbol: step.chordSymbol } : {})
        });
      }
    } else {
      // Solve playable guitar fingerings for MIDI-only events (e.g. YourMT3+)
      const rawEvents = normalized.steps.map((step) => {
        const midiNotes = step.notes
          .map((n) =>
            n.midi !== undefined
              ? n.midi
              : n.stringIndex !== undefined && n.fret !== undefined
              ? profile.openMidi[n.stringIndex] + n.fret
              : null
          )
          .filter((m): m is number => m !== null && Number.isFinite(m));
        return {
          timeSec: step.timeSec,
          durationSec: step.durationSec,
          midiNotes
        };
      });

      const solved = solveGuitarFingeringSequence(rawEvents, profile, mode, options.tuning);
      for (let i = 0; i < solved.length; i++) {
        const stringNotes = solved[i];
        const origStep = normalized.steps[i];
        const rawEv = rawEvents[i];
        if (!stringNotes || stringNotes.length === 0 || !rawEv) continue;
        events.push({
          timeSec: rawEv.timeSec,
          durationSec: rawEv.durationSec,
          midiNotes: rawEv.midiNotes,
          stringNotes,
          ...(origStep?.chordSymbol ? { chordSymbol: origStep.chordSymbol } : {})
        });
      }
    }
  }

  const label =
    normalized.model === 'yourmt3'
      ? 'YourMT3+'
      : normalized.model === 'fretnet'
      ? 'FretNet'
      : 'Backend externo';

  return buildGuitarTabTranscriptionResult({
    mode,
    engine: 'external_fretnet',
    sourceKind: options.sourceKind,
    title: options.titleHint || normalized.title,
    detectedKey: normalized.detectedKey || options.keyHint,
    tempo,
    timeSignature,
    rhythmQuantize: options.rhythmQuantize,
    explicitRhythmMeta: options.explicitRhythmMeta,
    tuning: options.tuning,
    events,
    chordsUsed: normalized.chordsUsed,
    notesSummary:
      normalized.notesSummary ||
      `${label} · ${events.length} pasos${normalized.hasExplicitFretboard ? ' (cuerda/traste nativos)' : ' (digitación optimizada)'}`
  });
}
