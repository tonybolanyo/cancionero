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
  confidence: number;
  chroma: number[];
  algorithm: string;
  chords?: ChordSegment[];
  detuningCents?: number;
  referenceA4Hz?: number;
}

export interface KeyWorkerRequest {
  id: string;
  channelData: Float32Array;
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
  let validFrames = 0;

  for (let f = 0; f < totalFrames; f += step) {
    const start = f * hopSize;
    const slice = signal.subarray(start, start + frameSize);
    let frameVec: any = null;
    let win: any = null;
    let spec: any = null;
    let peaks: any = null;
    let hpcpRes: any = null;

    try {
      frameVec = essentia.arrayToVector(slice);
      win = essentia.Windowing(frameVec);
      spec = essentia.Spectrum(win.frame);
      peaks = essentia.SpectralPeaks(spec.spectrum);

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
          12    // size
        );
        const chromaArr = essentia.vectorToArray(hpcpRes.hpcp);
        for (let i = 0; i < 12; i++) {
          avgChroma[i] += chromaArr[i] || 0;
        }
        validFrames++;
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

  if (validFrames > 0) {
    let maxVal = 0;
    for (let i = 0; i < 12; i++) {
      avgChroma[i] /= validFrames;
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
  signal: Float32Array,
  sampleRate: number,
  beats?: number[],
  keyContext?: KeyContext,
  referenceA4Hz: number = 440,
  tempo?: number,
  downbeats?: number[],
  meter?: string
): ChordSegment[] {
  const hopSize = signal.length > sampleRate * 75 ? 4096 : 2048;
  const frameSize = 4096;
  const hopDurationSec = hopSize / sampleRate;
  const hasBeatGrid = Boolean(beats && beats.length >= 4);

  // Use beat-synchronous triple-band chromagrams when beat grid is available;
  // otherwise use onset-masked 1.5s windows (0.75s hop).
  const chromaHopSec = 0.75;
  const syncWindows: WindowedChroma[] = hasBeatGrid
    ? computeBeatSynchronousChromagrams(signal, sampleRate, beats!, {
        downbeats,
        referenceA4Hz,
        suppressOnsets: true,
        onsetSilenceWindowMs: 70
      })
    : computeWindowedChromagrams(signal, sampleRate, {
        windowDurationSec: 1.5,
        hopDurationSec: chromaHopSec,
        dualBand: true,
        tripleBand: true,
        suppressOnsets: true,
        onsetSilenceWindowMs: 70,
        referenceA4Hz
      });

  const lookupChromaWindow = (timeSec: number) => {
    if (syncWindows.length === 0) return undefined;
    const idx = Math.max(0, Math.min(syncWindows.length - 1, Math.round(timeSec / chromaHopSec)));
    return syncWindows[idx];
  };

  let audioVec: any = null;
  let tonalRes: any = null;

  try {
    audioVec = essentia.arrayToVector(signal);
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
      return alignChordsToBeats(fallback, beats, undefined, downbeats).map(s => ({
        startTime: s.startTime,
        endTime: s.endTime,
        chord: s.chord,
        confidence: s.confidence ?? 0.75,
        strength: s.confidence ?? 0.75,
        lowestMidi: s.lowestMidi,
        centroidMidi: s.centroidMidi,
        suggestedBaseFret: s.suggestedBaseFret,
        inversion: s.inversion
      }));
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

    // Contextual Key-Weighted & Metric-Aware Viterbi smoothing + slash chord stabilization
    const viterbiSegments = smoothChordsWithViterbi(rawFrames, {
      keyContext,
      hopDurationSec: hasBeatGrid ? undefined : hopDurationSec,
      minDurationSec: tempo ? undefined : 0.9,
      detectedTempo: tempo,
      beats,
      downbeats,
      meter,
      enableSlashChords: true
    });

    const aligned = alignChordsToBeats(viterbiSegments, beats, undefined, downbeats);
    return aligned.map(seg => ({
      startTime: seg.startTime,
      endTime: seg.endTime,
      chord: seg.chord,
      confidence: seg.confidence ?? 0.75,
      strength: seg.confidence ?? 0.75,
      lowestMidi: seg.lowestMidi,
      centroidMidi: seg.centroidMidi,
      suggestedBaseFret: seg.suggestedBaseFret,
      inversion: seg.inversion
    }));
  } catch (err) {
    console.warn('Essentia continuous chord detection warning:', err);
    if (syncWindows.length > 0) {
      const fallback = recognizeChordsWithViterbi(syncWindows, {
        keyContext,
        minDurationSec: tempo ? undefined : 0.9,
        detectedTempo: tempo,
        beats,
        downbeats,
        meter,
        enableSlashChords: true
      });
      return alignChordsToBeats(fallback, beats, undefined, downbeats).map(s => ({
        startTime: s.startTime,
        endTime: s.endTime,
        chord: s.chord,
        confidence: s.confidence ?? 0.75,
        strength: s.confidence ?? 0.75,
        lowestMidi: s.lowestMidi,
        centroidMidi: s.centroidMidi,
        suggestedBaseFret: s.suggestedBaseFret,
        inversion: s.inversion
      }));
    }
    return [];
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
  const { id, channelData, sampleRate, beats, tempo, downbeats, meter } = e.data;

  try {
    const essentia = await getEssentia();

    // 1. Sample representative audio (up to 45s) and detect musical Key & Scale FIRST
    let processedSignal = channelData;
    const maxSamples = Math.floor(sampleRate * 45);

    if (channelData.length > maxSamples) {
      const startOffset = Math.floor(channelData.length * 0.1);
      const endOffset = Math.min(channelData.length, startOffset + maxSamples);
      processedSignal = channelData.subarray(startOffset, endOffset);
    }

    // 1. Estimate tuning deviation relative to A4=440Hz FIRST so KeyExtractor, TonalExtractor,
    //    and HPCP all compensate when |detuning| >= 12 cents.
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

    // 2. Continuous chord progression with Beat-Synchronous / Metric-Aware Viterbi & Slash Chords
    const keyContext: KeyContext = {
      key: keyResult.key,
      scale,
      confidence: keyConfidence
    };
    const chords = extractChordProgression(
      essentia,
      channelData,
      sampleRate,
      beats,
      keyContext,
      essentiaTuningHz,
      tempo,
      downbeats,
      meter
    );

    // 3. Compute averaged 12-bin chromagram profile with tuning compensation
    const chroma = computeAverageHpcp(essentia, processedSignal, sampleRate, essentiaTuningHz);

    const result: KeyAnalysis = {
      key: keyResult.key,
      scale,
      confidence: keyConfidence,
      chroma,
      algorithm: 'Essentia.js (KeyExtractor + Beat-Sync Metric Viterbi + Dual-Band Slash Chords)',
      chords,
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
