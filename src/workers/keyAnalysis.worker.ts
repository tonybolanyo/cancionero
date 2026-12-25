/**
 * Web Worker for Key (Tonalidad) and Scale Estimation using Essentia.js WebAssembly.
 * Runs completely in a background thread to prevent any UI stutter or frame drops.
 */

// Worker environment shims for Emscripten's web build
const workerCtx = self as unknown as { document?: any; window?: any };
if (typeof workerCtx.document === 'undefined') {
  workerCtx.document = { currentScript: null, title: '' };
}
if (typeof workerCtx.window === 'undefined') {
  workerCtx.window = self;
}

import EssentiaWASM from 'essentia.js/dist/essentia-wasm.web.js';
import Essentia from 'essentia.js/dist/essentia.js-core.es.js';
import {
  computeBeatSynchronousChromagrams,
  computeWindowedChromagrams,
  WindowedChroma
} from '../lib/audio/chroma';
import {
  KeyContext,
  RawChordFrame,
  alignChordsToBeats,
  recognizeChordsWithViterbi,
  smoothChordsWithViterbi
} from '../lib/audio/chords';
import {
  HpcpFrame,
  computeHpcpClarityWeight,
  foldHpcpTo12Bins,
  poolHpcpFramesWithStats
} from '../lib/audio/hpcpPooling';
import {
  applyHpssToSpectrogram,
  applyVocalPresenceAttenuationInPlace
} from '../lib/audio/hpssVocalSuppression';
import {
  DetectedMode,
  LocalKeySegment,
  detectLocalKeysTimeline,
  detectModeAndKeyFromChroma
} from '../lib/audio/keyDetection';
import { estimateDetuningCents } from '../lib/audio/tuning';
import { resolveAppUrl } from '../utils/appUrl';

export interface ChordSegment {
  startTime: number;
  endTime: number;
  chord: string;
  confidence: number;
  strength?: number;
  section?: string;
  lowestMidi?: number;
  centroidMidi?: number;
  suggestedBaseFret?: number;
  inversion?: 'root' | '1st' | '2nd' | '3rd' | 'slash';
  locked?: boolean;
  editedByUser?: boolean;
  candidates?: Array<{ chord: string; score: number }>;
}

export interface KeyAnalysis {
  key: string;
  scale: 'major' | 'minor';
  mode?: DetectedMode;
  confidence: number;
  chroma: number[];
  algorithm: string;
  chords?: ChordSegment[];
  localKeys?: LocalKeySegment[];
  detuningCents?: number;
  referenceA4Hz?: number;
}

export interface KeyWorkerRequest {
  id: string;
  channelData: Float32Array;
  /** Optional Mid/Side vocal-suppressed accompaniment signal (keeps mono <220 Hz intact). */
  harmonicChannelData?: Float32Array;
  /** True when stereo Mid/Side vocal suppression was applied on harmonicChannelData. */
  sideSuppressionApplied?: boolean;
  sampleRate: number;
  beats?: number[];
  tempo?: number;
  downbeats?: number[];
  meter?: string;
}

export interface KeyWorkerResponse {
  id: string;
  success: boolean;
  result?: KeyAnalysis;
  error?: string;
}

let essentiaInstance: any = null;
let initPromise: Promise<any> | null = null;

/**
 * Downloads the Essentia WebAssembly binary using local Vite assets first,
 * falling back to CDN only if local loading fails.
 */
async function fetchWasmBinary(): Promise<ArrayBuffer> {
  const candidates = Array.from(
    new Set([
      resolveAppUrl('essentia-wasm.web.wasm'),
      './essentia-wasm.web.wasm',
      '/essentia-wasm.web.wasm',
      '/cancionero/essentia-wasm.web.wasm'
    ])
  );

  for (const url of candidates) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        return await res.arrayBuffer();
      }
    } catch {
      // Continue to next candidate
    }
  }

  // Fallback to CDN for resilient deployment
  const cdnUrl = 'https://cdn.jsdelivr.net/npm/essentia.js@0.1.3/dist/essentia-wasm.web.wasm';
  try {
    const cdnRes = await fetch(cdnUrl);
    if (cdnRes.ok) {
      return await cdnRes.arrayBuffer();
    }
  } catch (cdnErr) {
    throw new Error(`No se pudo cargar Essentia WASM ni localmente ni desde CDN: ${cdnErr}`);
  }

  throw new Error('No se pudo localizar el archivo essentia-wasm.web.wasm.');
}

/**
 * Initializes the Essentia singleton inside this worker thread
 */
async function getEssentia(): Promise<any> {
  if (essentiaInstance) return essentiaInstance;
  if (!initPromise) {
    initPromise = (async () => {
      const wasmBinary = await fetchWasmBinary();
      const wasmModule = await EssentiaWASM({
        wasmBinary,
        print: () => {},
        printErr: (msg: any) => console.warn('Essentia WASM:', msg)
      });
      essentiaInstance = new Essentia(wasmModule);
      return essentiaInstance;
    })();
  }
  return initPromise;
}

/**
 * Computes the 12-bin Harmonic Pitch Class Profile (HPCP / Chromagram)
 * averaged over key harmonic sections of the audio.
 */
function computeAverageHpcp(
  essentia: any,
  signal: Float32Array,
  sampleRate: number = 44100,
  referenceFrequency: number = 440
): number[] {
  const frameSize = 4096;
  const hopSize = 4096;
  const totalFrames = Math.floor((signal.length - frameSize) / hopSize);

  if (totalFrames <= 0) {
    return new Array(12).fill(0);
  }

  const maxFramesToAnalyze = 60;
  const step = Math.max(1, Math.floor(totalFrames / maxFramesToAnalyze));
  const avgChroma = new Float32Array(12);
  let totalWeight = 0;

  for (let f = 0; f < totalFrames; f += step) {
    const start = f * hopSize;
    const slice = signal.subarray(start, start + frameSize);
    const rms = computeFrameRms(slice);
    if (rms < 0.006) continue;

    let frameVec: any = null;
    let win: any = null;
    let spec: any = null;
    let peaks: any = null;
    let hpcpRes: any = null;

    try {
      frameVec = essentia.arrayToVector(slice);
      win = essentia.Windowing(frameVec, true, frameSize, 'hann');
      spec = essentia.Spectrum(win.frame);
      peaks = essentia.SpectralPeaks(spec.spectrum, 0.0005, 5000, 60, 40, 'magnitude', sampleRate);

      if (peaks.frequencies && peaks.frequencies.size() > 0) {
        hpcpRes = essentia.HPCP(
          peaks.frequencies,
          peaks.magnitudes,
          true, // bandPreset
          500,  // bandSplitFrequency
          0,    // harmonics
          5000, // maxFrequency
          false, // maxShifted
          40,   // minFrequency
          false, // nonLinear
          'unitMax', // normalized
          referenceFrequency,
          sampleRate,
          36,   // size (36 bins folded cleanly to 12 for detuning robustness)
          'squaredCosine',
          1
        );
        const rawArr = essentia.vectorToArray(hpcpRes.hpcp);
        const chromaArr = foldHpcpTo12Bins(rawArr, { rotateFromA: true, normalize: true });
        const weight = Math.max(0.05, computeHpcpClarityWeight(chromaArr, rms));
        for (let i = 0; i < 12; i++) {
          avgChroma[i] += chromaArr[i] * weight;
        }
        totalWeight += weight;
      }
    } catch {
      // Ignore individual frame errors
    } finally {
      if (frameVec?.delete) frameVec.delete();
      if (win?.frame?.delete) win.frame.delete();
      if (spec?.spectrum?.delete) spec.spectrum.delete();
      if (peaks?.frequencies?.delete) peaks.frequencies.delete();
      if (peaks?.magnitudes?.delete) peaks.magnitudes.delete();
      if (hpcpRes?.hpcp?.delete) hpcpRes.hpcp.delete();
    }
  }

  if (totalWeight > 0) {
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
  }

  return Array.from(avgChroma);
}

function computeFrameRms(slice: Float32Array): number {
  let sumSq = 0;
  for (let i = 0; i < slice.length; i++) {
    const s = slice[i];
    sumSq += s * s;
  }
  return slice.length > 0 ? Math.sqrt(sumSq / slice.length) : 0;
}

/**
 * Extracts continuous frame-level 36->12 HPCP vectors (aligned to C=0..B=11) using a
 * 2-pass pipeline (Paso 7 + Paso 8):
 *   Pass 1: STFT magnitude frames (up to ~5.2 kHz) via Essentia Windowing + Spectrum.
 *   Pass 1.5: Lightweight 2D HPSS Wiener soft masking + vocal-presence band (800-2400 Hz)
 *             attenuation during modulated singing phrases.
 *   Pass 2: SpectralPeaks + 36->12 HPCP extraction (rotated A=0 -> C=0) with clarity weighting.
 */
function extractContinuousHpcpFrames(
  essentia: any,
  signal: Float32Array,
  sampleRate: number,
  referenceFrequency: number = 440,
  frameSize: number = 4096,
  hopSize: number = 2048
): { frames: HpcpFrame[]; hpssApplied: boolean; vocalAttenuatedFrames: number } {
  const totalFrames = Math.floor((signal.length - frameSize) / hopSize) + 1;
  if (totalFrames <= 0) {
    return { frames: [], hpssApplied: false, vocalAttenuatedFrames: 0 };
  }

  const frameDurationSec = frameSize / sampleRate;
  const hopDurationSec = hopSize / sampleRate;
  const fullSpecSize = Math.floor(frameSize / 2) + 1;
  const hzPerBin = sampleRate / frameSize;
  const maxBin = Math.min(fullSpecSize, Math.ceil(5200 / hzPerBin) + 2);

  // Pass 1: Extract compact STFT magnitudes (0..~5.2 kHz) & RMS per frame
  const rawMagnitudes: Float32Array[] = new Array(totalFrames);
  const frameRms = new Float32Array(totalFrames);
  let activeFrames = 0;

  for (let f = 0; f < totalFrames; f++) {
    const startSample = f * hopSize;
    const slice = signal.subarray(startSample, startSample + frameSize);
    const rms = computeFrameRms(slice);
    frameRms[f] = rms;

    if (rms < 0.006) {
      rawMagnitudes[f] = new Float32Array(maxBin);
      continue;
    }

    activeFrames++;
    let frameVec: any = null;
    let win: any = null;
    let spec: any = null;
    const compactSpec = new Float32Array(maxBin);

    try {
      frameVec = essentia.arrayToVector(slice);
      win = essentia.Windowing(frameVec, true, frameSize, 'hann');
      spec = essentia.Spectrum(win.frame);
      const specArr = essentia.vectorToArray(spec.spectrum);
      const copyLen = Math.min(maxBin, specArr.length);
      for (let k = 0; k < copyLen; k++) {
        compactSpec[k] = specArr[k];
      }
    } catch {
      // Leave compactSpec zeroed on individual frame error
    } finally {
      if (frameVec?.delete) frameVec.delete();
      if (win?.frame?.delete) win.frame.delete();
      if (spec?.spectrum?.delete) spec.spectrum.delete();
    }

    rawMagnitudes[f] = compactSpec;
  }

  if (activeFrames === 0) {
    return { frames: [], hpssApplied: false, vocalAttenuatedFrames: 0 };
  }

  // Pass 1.5: 2D HPSS Wiener soft masking + dynamic vocal-presence attenuation (800-2400 Hz)
  let filteredMagnitudes = rawMagnitudes;
  let hpssApplied = false;
  let vocalAttenuatedFrames = 0;

  try {
    const hpssResult = applyHpssToSpectrogram(rawMagnitudes, {
      timeKernelSize: 11,
      freqKernelSize: 11,
      wienerPower: 2,
      maskFloor: 0.05,
      maxBin
    });
    filteredMagnitudes = hpssResult.harmonicMagnitudes;
    hpssApplied = hpssResult.frameCount >= 3;

    const vocalResult = applyVocalPresenceAttenuationInPlace(filteredMagnitudes, {
      sampleRate,
      fftSize: frameSize,
      minGain: 0.42
    });
    vocalAttenuatedFrames = vocalResult.attenuatedFrames;
  } catch (hpssErr) {
    console.warn('HPSS/vocal attenuation warning, using raw magnitudes:', hpssErr);
  }

  // Pass 2: SpectralPeaks + 36->12 HPCP over harmonic-filtered spectra
  const frames: HpcpFrame[] = [];
  const paddedSpec = new Float32Array(fullSpecSize);

  for (let f = 0; f < totalFrames; f++) {
    const rms = frameRms[f];
    const startTime = f * hopDurationSec;
    const endTime = startTime + frameDurationSec;

    if (rms < 0.006) {
      frames.push({
        startTime,
        endTime,
        hpcp: new Array<number>(12).fill(0),
        rms,
        clarity: 0
      });
      continue;
    }

    const harmSpec = filteredMagnitudes[f];
    paddedSpec.fill(0);
    paddedSpec.set(harmSpec.subarray(0, Math.min(maxBin, fullSpecSize)));

    let specVec: any = null;
    let peaks: any = null;
    let hpcpRes: any = null;

    try {
      specVec = essentia.arrayToVector(paddedSpec);
      peaks = essentia.SpectralPeaks(specVec, 0.0005, 5000, 60, 40, 'magnitude', sampleRate);

      if (peaks.frequencies && peaks.frequencies.size() > 0) {
        hpcpRes = essentia.HPCP(
          peaks.frequencies,
          peaks.magnitudes,
          true, // bandPreset
          500,  // bandSplitFrequency
          0,    // harmonics
          5000, // maxFrequency
          false, // maxShifted
          40,   // minFrequency
          false, // nonLinear
          'unitMax', // normalized
          referenceFrequency,
          sampleRate,
          36,   // 36 bins folded to 12 for slight detuning/vibrato resilience
          'squaredCosine',
          1
        );
        const rawArr = essentia.vectorToArray(hpcpRes.hpcp);
        const hpcp = foldHpcpTo12Bins(rawArr, { rotateFromA: true, normalize: true });
        const clarity = computeHpcpClarityWeight(hpcp, rms);
        frames.push({
          startTime,
          endTime,
          hpcp,
          rms,
          clarity
        });
      }
    } catch {
      // Ignore individual frame extraction failures and keep pipeline resilient
    } finally {
      if (specVec?.delete) specVec.delete();
      if (peaks?.frequencies?.delete) peaks.frequencies.delete();
      if (peaks?.magnitudes?.delete) peaks.magnitudes.delete();
      if (hpcpRes?.hpcp?.delete) hpcpRes.hpcp.delete();
    }
  }

  return { frames, hpssApplied, vocalAttenuatedFrames };
}

function mapAlignedToWorkerSegments(aligned: Array<any>): ChordSegment[] {
  return aligned.map(seg => ({
    startTime: seg.startTime,
    endTime: seg.endTime,
    chord: seg.chord,
    confidence: seg.confidence ?? 0.75,
    strength: seg.strength ?? seg.confidence ?? 0.75,
    lowestMidi: seg.lowestMidi,
    centroidMidi: seg.centroidMidi,
    suggestedBaseFret: seg.suggestedBaseFret,
    inversion: seg.inversion,
    ...(Array.isArray(seg.candidates) && seg.candidates.length > 0
      ? { candidates: seg.candidates.slice(0, 3) }
      : {})
  }));
}

/**
 * Pools fine-grained Essentia TonalExtractor predictions onto beat intervals
 * using confidence-weighted voting while skipping initial percussive attacks.
 */
function poolEssentiaFramesToBeatWindows(
  beatWindows: WindowedChroma[],
  progression: any,
  strengthVec: any,
  numFrames: number,
  hopDurationSec: number
): RawChordFrame[] {
  const pooled: RawChordFrame[] = [];

  for (const w of beatWindows) {
    const dur = w.endTime - w.startTime;
    const attackTrim = dur >= 0.28 ? Math.min(0.035, dur * 0.12) : 0;
    const activeStart = w.startTime + attackTrim;

    let firstFrame = Math.max(0, Math.floor(activeStart / hopDurationSec));
    let lastFrame = Math.min(numFrames - 1, Math.floor(w.endTime / hopDurationSec));
    if (lastFrame < firstFrame) {
      firstFrame = Math.max(0, Math.floor(w.startTime / hopDurationSec));
      lastFrame = Math.min(numFrames - 1, Math.floor(w.endTime / hopDurationSec));
    }

    const votes = new Map<string, { weight: number; count: number; confSum: number }>();
    for (let idx = firstFrame; idx <= lastFrame; idx++) {
      const midTime = (idx + 0.5) * hopDurationSec;
      if (midTime < w.startTime || midTime > w.endTime) continue;

      const chord = String(progression.get(idx) || 'N.C.');
      const rawStrength = strengthVec ? Number(strengthVec.get(idx)) : 0.7;
      const conf = Number.isFinite(rawStrength) ? Math.max(0.05, Math.min(1, rawStrength)) : 0.7;
      const weight = chord === 'N.C.' ? conf * 0.35 : conf;

      const entry = votes.get(chord);
      if (entry) {
        entry.weight += weight;
        entry.count += 1;
        entry.confSum += conf;
      } else {
        votes.set(chord, { weight, count: 1, confSum: conf });
      }
    }

    let bestChord = 'N.C.';
    let bestWeight = -1;
    let bestConf = 0.6;
    for (const [chord, stats] of votes.entries()) {
      if (stats.weight > bestWeight) {
        bestWeight = stats.weight;
        bestChord = chord;
        bestConf = stats.confSum / stats.count;
      }
    }

    pooled.push({
      startTime: w.startTime,
      endTime: w.endTime,
      chord: bestChord,
      confidence: Number(Math.max(0, Math.min(1, bestConf)).toFixed(3)),
      bassEstimate: w.bassEstimate,
      midChroma: w.midChroma,
      highChroma: w.highChroma,
      lowestMidi: w.lowestMidi,
      centroidMidi: w.centroidMidi
    });
  }

  return pooled;
}

/**
 * Detects frame-by-frame or beat-synchronous chords using Essentia's TonalExtractor
 * combined with triple-band chromagrams (bass 40–180 Hz, mid 180–1200 Hz, high 600–2000 Hz),
 * then applies Key-Weighted, Metric-Aware Viterbi smoothing and slash-chord stabilization.
 */
function extractChordProgression(
  essentia: any,
  monoSignal: Float32Array,
  harmonicSignal: Float32Array,
  sampleRate: number,
  beats?: number[],
  keyContext?: KeyContext,
  referenceA4Hz: number = 440,
  tempo?: number,
  downbeats?: number[],
  meter?: string
): {
  chords: ChordSegment[];
  usedContinuousHpcp: boolean;
  hpssApplied: boolean;
  localKeys: LocalKeySegment[];
} {
  const hopSize = monoSignal.length > sampleRate * 90 ? 4096 : 2048;
  const frameSize = 4096;
  const hopDurationSec = hopSize / sampleRate;
  const hasBeatGrid = Boolean(beats && beats.length >= 4);

  // Use original monoSignal for bass/low-end & slash-chord chromagrams so mono fundamentals (<220 Hz)
  // are never hollowed out by Mid/Side vocal suppression.
  const chromaHopSec = 0.75;
  const syncWindows: WindowedChroma[] = hasBeatGrid
    ? computeBeatSynchronousChromagrams(monoSignal, sampleRate, beats!, {
        downbeats,
        referenceA4Hz,
        suppressOnsets: true,
        onsetSilenceWindowMs: 70
      })
    : computeWindowedChromagrams(monoSignal, sampleRate, {
        windowDurationSec: 1.5,
        hopDurationSec: chromaHopSec,
        dualBand: true,
        tripleBand: true,
        suppressOnsets: true,
        onsetSilenceWindowMs: 70,
        referenceA4Hz
      });

  // Paso 10: Estimate time-varying local keys/modes across the ENTIRE song (20s window / 10s hop, 9s hysteresis)
  let localKeys = detectLocalKeysTimeline(syncWindows, {
    windowDurationSec: 20,
    hopDurationSec: 10,
    minSegmentDurationSec: 9
  });

  // PRIMARY PATH (Paso 7 + Paso 8 + Paso 10): Extract continuous 36->12 HPCP vectors per frame
  // over the HPSS + vocal-attenuated harmonic accompaniment signal, pool onto beat windows
  // weighted by harmonic clarity + RMS (attack-trimmed), and decode via recognizeChordsWithViterbi.
  if (syncWindows.length > 0) {
    try {
      const { frames: hpcpFrames, hpssApplied } = extractContinuousHpcpFrames(
        essentia,
        harmonicSignal,
        sampleRate,
        referenceA4Hz,
        frameSize,
        hopSize
      );

      if (hpcpFrames.length > 0) {
        const pooled = poolHpcpFramesWithStats(syncWindows, hpcpFrames, {
          attackTrimRatio: 0.12,
          maxAttackTrimSec: 0.04,
          minTrimDurationSec: 0.28,
          hpcpWeight: 0.80
        });

        // Re-estimate localKeys over the cleaner HPSS-pooled HPCP windows!
        const hpcpLocalKeys = detectLocalKeysTimeline(pooled.windows, {
          windowDurationSec: 20,
          hopDurationSec: 10,
          minSegmentDurationSec: 9
        });
        if (hpcpLocalKeys.length > 0) {
          localKeys = hpcpLocalKeys;
        }

        if (pooled.coveredWindows >= Math.min(2, syncWindows.length) && pooled.coverageRatio >= 0.45) {
          const decoded = recognizeChordsWithViterbi(pooled.windows, {
            keyContext,
            localKeys: localKeys.length > 1 || (localKeys[0]?.mode && localKeys[0].mode !== keyContext?.scale)
              ? localKeys
              : undefined,
            minDurationSec: tempo ? undefined : 0.9,
            detectedTempo: tempo,
            beats,
            downbeats,
            meter,
            enableSlashChords: true
          });
          const aligned = alignChordsToBeats(decoded, beats, undefined, downbeats);
          if (aligned.length > 0) {
            return {
              chords: mapAlignedToWorkerSegments(aligned),
              usedContinuousHpcp: true,
              hpssApplied,
              localKeys
            };
          }
        }
      }
    } catch (hpcpErr) {
      console.warn('Continuous HPCP Viterbi warning, falling back to TonalExtractor:', hpcpErr);
    }
  }

  // FALLBACK PATH: Legacy TonalExtractor frame progression + Viterbi smoothing
  const lookupChromaWindow = (timeSec: number) => {
    if (syncWindows.length === 0) return undefined;
    const idx = Math.max(0, Math.min(syncWindows.length - 1, Math.round(timeSec / chromaHopSec)));
    return syncWindows[idx];
  };

  let audioVec: any = null;
  let tonalRes: any = null;

  try {
    audioVec = essentia.arrayToVector(harmonicSignal);
    tonalRes = essentia.TonalExtractor(audioVec, frameSize, hopSize, referenceA4Hz);

    const progression = tonalRes.chords_progression;
    const strengthVec = tonalRes.chords_strength;
    const numFrames = progression && progression.size ? progression.size() : 0;

    if (numFrames === 0) {
      const fallback = recognizeChordsWithViterbi(syncWindows, {
        keyContext,
        minDurationSec: tempo ? undefined : 0.9,
        detectedTempo: tempo,
        beats,
        downbeats,
        meter,
        enableSlashChords: true
      });
      return {
        chords: mapAlignedToWorkerSegments(alignChordsToBeats(fallback, beats, undefined, downbeats)),
        usedContinuousHpcp: false,
        hpssApplied: false,
        localKeys
      };
    }

    let rawFrames: RawChordFrame[];
    if (hasBeatGrid && syncWindows.length >= 4) {
      rawFrames = poolEssentiaFramesToBeatWindows(
        syncWindows,
        progression,
        strengthVec,
        numFrames,
        hopDurationSec
      );
    } else {
      rawFrames = [];
      for (let i = 0; i < numFrames; i++) {
        const chord = String(progression.get(i) || 'N.C.');
        const strength = strengthVec ? Number(strengthVec.get(i)) : 0.7;
        const startTime = Number((i * hopDurationSec).toFixed(3));
        const endTime = Number(((i + 1) * hopDurationSec).toFixed(3));
        const win = lookupChromaWindow(startTime + hopDurationSec * 0.5);

        rawFrames.push({
          startTime,
          endTime,
          chord,
          confidence: Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 0.7,
          bassEstimate: win?.bassEstimate,
          midChroma: win?.midChroma,
          highChroma: win?.highChroma,
          lowestMidi: win?.lowestMidi,
          centroidMidi: win?.centroidMidi
        });
      }
    }

    // Contextual Key-Weighted & Metric-Aware Viterbi smoothing + local key modulation curve
    const viterbiSegments = smoothChordsWithViterbi(rawFrames, {
      keyContext,
      localKeys: localKeys.length > 1 ? localKeys : undefined,
      hopDurationSec: hasBeatGrid ? undefined : hopDurationSec,
      minDurationSec: tempo ? undefined : 0.9,
      detectedTempo: tempo,
      beats,
      downbeats,
      meter,
      enableSlashChords: true
    });

    const aligned = alignChordsToBeats(viterbiSegments, beats, undefined, downbeats);
    return {
      chords: mapAlignedToWorkerSegments(aligned),
      usedContinuousHpcp: false,
      hpssApplied: false,
      localKeys
    };
  } catch (err) {
    console.warn('Essentia continuous chord detection warning:', err);
    if (syncWindows.length > 0) {
      const fallback = recognizeChordsWithViterbi(syncWindows, {
        keyContext,
        localKeys: localKeys.length > 1 ? localKeys : undefined,
        minDurationSec: tempo ? undefined : 0.9,
        detectedTempo: tempo,
        beats,
        downbeats,
        meter,
        enableSlashChords: true
      });
      return {
        chords: mapAlignedToWorkerSegments(alignChordsToBeats(fallback, beats, undefined, downbeats)),
        usedContinuousHpcp: false,
        hpssApplied: false,
        localKeys
      };
    }
    return { chords: [], usedContinuousHpcp: false, hpssApplied: false, localKeys };
  } finally {
    if (tonalRes) {
      if (tonalRes.chords_progression?.delete) tonalRes.chords_progression.delete();
      if (tonalRes.chords_strength?.delete) tonalRes.chords_strength.delete();
      if (tonalRes.hpcp?.delete) tonalRes.hpcp.delete();
      if (tonalRes.hpcp_highres?.delete) tonalRes.hpcp_highres.delete();
      if (tonalRes.chords_histogram?.delete) tonalRes.chords_histogram.delete();
    }
    if (audioVec?.delete) audioVec.delete();
  }
}

self.onmessage = async (e: MessageEvent<KeyWorkerRequest>) => {
  const {
    id,
    channelData,
    harmonicChannelData,
    sideSuppressionApplied,
    sampleRate,
    beats,
    tempo,
    downbeats,
    meter
  } = e.data;

  try {
    const essentia = await getEssentia();
    const harmonicSignal = harmonicChannelData ?? channelData;

    // 1. Sample representative audio (up to 45s) and detect musical Key & Scale FIRST
    let processedSignal = harmonicSignal;
    const maxSamples = Math.floor(sampleRate * 45);

    if (harmonicSignal.length > maxSamples) {
      const startOffset = Math.floor(harmonicSignal.length * 0.1);
      const endOffset = Math.min(harmonicSignal.length, startOffset + maxSamples);
      processedSignal = harmonicSignal.subarray(startOffset, endOffset);
    }

    // 1. Estimate tuning deviation relative to A4=440Hz FIRST so KeyExtractor, HPSS/HPCP,
    //    and TonalExtractor all compensate when |detuning| >= 12 cents.
    const detuning = estimateDetuningCents(processedSignal, sampleRate);
    const calibratedA4 = detuning.confidence >= 0.35 ? detuning.referenceA4Hz : 440;
    const essentiaTuningHz =
      detuning.confidence >= 0.35 && Math.abs(detuning.cents) >= 12 ? calibratedA4 : 440;

    // 1.5 Detect musical Key & Scale with tuning compensation
    const audioVec = essentia.arrayToVector(processedSignal);
    let keyResult: any = null;

    try {
      keyResult = essentia.KeyExtractor(
        audioVec,
        true, // averageDetuningCorrection
        4096, // frameSize
        4096, // hopSize
        12,   // hpcpSize
        3500, // maxFrequency
        60,   // maximumSpectralPeaks
        25,   // minFrequency
        0.2,  // pcpThreshold
        'bgate', // profileType
        sampleRate,
        0.0001, // spectralPeaksThreshold
        essentiaTuningHz // tuningFrequency
      );
    } finally {
      if (audioVec?.delete) audioVec.delete();
    }

    if (!keyResult || !keyResult.key) {
      throw new Error('Essentia no pudo determinar la tonalidad del audio.');
    }

    const scale: 'major' | 'minor' =
      keyResult.scale === 'minor' || keyResult.scale === 'min' ? 'minor' : 'major';
    const keyConfidence = Number(Math.min(1, Math.max(0, keyResult.strength || 0.75)).toFixed(2));

    // 2. Continuous chord progression with HPSS + Mid/Side vocal suppression + Metric Viterbi
    const keyContext: KeyContext = {
      key: keyResult.key,
      scale,
      confidence: keyConfidence
    };
    const { chords, usedContinuousHpcp, hpssApplied, localKeys } = extractChordProgression(
      essentia,
      channelData,
      harmonicSignal,
      sampleRate,
      beats,
      keyContext,
      essentiaTuningHz,
      tempo,
      downbeats,
      meter
    );

    // 3. Compute averaged 12-bin chromagram profile with tuning compensation & modal classification
    const chroma = computeAverageHpcp(essentia, processedSignal, sampleRate, essentiaTuningHz);
    const modalEstimate = detectModeAndKeyFromChroma(chroma);
    const detectedMode: DetectedMode =
      modalEstimate.root === keyResult.key && modalEstimate.scale === scale
        ? modalEstimate.mode
        : scale;

    const tags = [
      'KeyExtractor',
      ...(hpssApplied ? ['HPSS'] : []),
      ...(sideSuppressionApplied ? ['Mid/Side'] : []),
      ...(localKeys.length > 1 || detectedMode !== scale ? ['Modal/LocalKeys'] : []),
      usedContinuousHpcp ? 'Continuous 36→12 HPCP' : 'TonalExtractor Fallback',
      'Beat-Sync Functional Viterbi'
    ];

    const result: KeyAnalysis = {
      key: keyResult.key,
      scale,
      mode: detectedMode,
      confidence: keyConfidence,
      chroma,
      algorithm: `Essentia.js (${tags.join(' + ')})`,
      chords,
      localKeys,
      detuningCents: detuning.cents,
      referenceA4Hz: calibratedA4
    };

    const response: KeyWorkerResponse = {
      id,
      success: true,
      result
    };
    self.postMessage(response);
  } catch (err: any) {
    const response: KeyWorkerResponse = {
      id,
      success: false,
      error: err?.message || 'Error en el cálculo de tonalidad con Essentia WASM'
    };
    self.postMessage(response);
  }
};
