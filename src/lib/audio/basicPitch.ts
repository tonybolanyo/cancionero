/**
 * Spotify Basic Pitch (ONNX) polyphonic audio-to-note inference engine.
 *
 * Runs completely client-side via `onnxruntime-web` (WASM by default; works
 * smoothly without WebGPU since `nmp.onnx` is ~230 KB). Model weights are
 * fetched on demand and cached in browser Cache Storage so the static bundle
 * stays well below Cloudflare's 25 MiB limit.
 */

import { resampleLinear } from './stemStorage';

export const BASIC_PITCH_SAMPLE_RATE = 22050;
export const BASIC_PITCH_FFT_HOP = 256;
export const BASIC_PITCH_ANNOTATIONS_FPS = BASIC_PITCH_SAMPLE_RATE / BASIC_PITCH_FFT_HOP;
export const BASIC_PITCH_FRAMES_PER_WINDOW = 172;
export const BASIC_PITCH_WINDOW_SAMPLES = BASIC_PITCH_SAMPLE_RATE * 2 - BASIC_PITCH_FFT_HOP; // 43844
export const BASIC_PITCH_OVERLAP_FRAMES = 30;
export const BASIC_PITCH_OVERLAP_SAMPLES = BASIC_PITCH_OVERLAP_FRAMES * BASIC_PITCH_FFT_HOP; // 7680
export const BASIC_PITCH_HOP_SAMPLES = BASIC_PITCH_WINDOW_SAMPLES - BASIC_PITCH_OVERLAP_SAMPLES; // 36164

export const BASIC_PITCH_MIDI_OFFSET = 21; // A0
export const BASIC_PITCH_N_FREQ_BINS_NOTE = 88;
export const BASIC_PITCH_N_FREQ_BINS_CONTOUR = 264; // 88 * 3 bins per semitone
export const BASIC_PITCH_CONTOURS_BINS_PER_SEMITONE = 3;
export const BASIC_PITCH_ANNOT_N_FRAMES = BASIC_PITCH_FRAMES_PER_WINDOW;

export const BASIC_PITCH_MODEL_CACHE_KEY = 'cancionero-basic-pitch-onnx-v1';
export const BASIC_PITCH_MODEL_URLS = [
  'https://huggingface.co/kjarni-ai/basic-pitch/resolve/main/nmp.onnx',
  'https://raw.githubusercontent.com/spotify/basic-pitch/main/basic_pitch/saved_models/icassp_2022/nmp.onnx'
] as const;

export interface BasicPitchWindowSpec {
  windowIndex: number;
  startSample: number;
  endSample: number;
  validSamples: number;
}

export interface BasicPitchNoteEvent {
  startTimeSec: number;
  durationSec: number;
  midi: number;
  amplitude: number;
  /** Third-of-semitone contour offsets relative to the note's center bin (0 = centered). */
  pitchBends?: number[];
  /** True when the continuous pitch contour bends by at least ~2/3 semitone. */
  hasBend?: boolean;
}

export interface BasicPitchRawOutputs {
  /** Row-major `[nFrames, 88]` active-note probabilities. */
  frames: Float32Array;
  /** Row-major `[nFrames, 88]` onset probabilities. */
  onsets: Float32Array;
  /** Row-major `[nFrames, 264]` pitch-contour probabilities (optional). */
  contours?: Float32Array;
  nFrames: number;
}

export interface BasicPitchNoteDecodeOptions {
  onsetThreshold?: number;
  frameThreshold?: number;
  minNoteLengthSec?: number;
  minFreqHz?: number;
  maxFreqHz?: number;
  inferOnsets?: boolean;
  includePitchBends?: boolean;
  melodiaTrick?: boolean;
  energyTol?: number;
}

export interface BasicPitchProgressEvent {
  phase: 'downloading' | 'loading_session' | 'inferring' | 'decoding' | 'done';
  message: string;
  progress?: number;
}

export interface BasicPitchOrtTensorLike {
  dims: readonly number[];
  data: Float32Array | Float64Array | number[] | ArrayLike<number>;
}

export interface BasicPitchOrtSessionLike {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, BasicPitchOrtTensorLike>>;
}

export interface BasicPitchInferenceOptions extends BasicPitchNoteDecodeOptions {
  modelUrl?: string;
  modelBytes?: ArrayBuffer;
  onProgress?: (event: BasicPitchProgressEvent) => void;
  signal?: AbortSignal;
  /** Optional custom session factory for testing or alternate runtimes. */
  createSession?: (modelBytes: ArrayBuffer) => Promise<BasicPitchOrtSessionLike>;
  createTensor?: (data: Float32Array, dims: readonly number[]) => unknown;
}

export interface BasicPitchInferenceResult {
  notes: BasicPitchNoteEvent[];
  nFrames: number;
  durationSec: number;
  sampleRate: number;
  modelCached: boolean;
}

export interface GroupedBasicPitchStep {
  timeSec: number;
  durationSec: number;
  midiNotes: number[];
  hasBend: boolean;
  amplitude: number;
}

function hzToMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

function midiToContourBin(midi: number): number {
  return Math.round((midi - BASIC_PITCH_MIDI_OFFSET) * BASIC_PITCH_CONTOURS_BINS_PER_SEMITONE);
}

/**
 * Splits a mono 22.05 kHz signal into overlapping 43,844-sample Basic Pitch windows.
 */
export function planBasicPitchWindows(totalSamples: number): BasicPitchWindowSpec[] {
  if (!Number.isFinite(totalSamples) || totalSamples <= 0) return [];
  const specs: BasicPitchWindowSpec[] = [];
  let start = 0;
  let idx = 0;
  while (start < totalSamples) {
    const end = Math.min(totalSamples, start + BASIC_PITCH_WINDOW_SAMPLES);
    specs.push({
      windowIndex: idx++,
      startSample: start,
      endSample: end,
      validSamples: end - start
    });
    if (end >= totalSamples) break;
    start += BASIC_PITCH_HOP_SAMPLES;
  }
  return specs;
}

/**
 * Extracts a zero-padded Float32Array chunk of length `43844` for a window spec.
 */
export function extractBasicPitchWindowInput(
  samples22k: Float32Array,
  spec: BasicPitchWindowSpec
): Float32Array {
  const input = new Float32Array(BASIC_PITCH_WINDOW_SAMPLES);
  const copyLen = Math.min(spec.validSamples, BASIC_PITCH_WINDOW_SAMPLES, samples22k.length - spec.startSample);
  if (copyLen > 0 && spec.startSample >= 0) {
    input.set(samples22k.subarray(spec.startSample, spec.startSample + copyLen), 0);
  }
  return input;
}

/**
 * Stitches overlapping `[172, nBins]` window predictions back into a single
 * continuous `[nFrames, nBins]` row-major array using half-overlap trimming.
 */
export function unwrapBasicPitchOutput(
  windowOutputs: Float32Array[],
  nBins: number,
  totalSamples: number
): { data: Float32Array; nFrames: number } {
  if (windowOutputs.length === 0 || nBins <= 0 || totalSamples <= 0) {
    return { data: new Float32Array(0), nFrames: 0 };
  }

  const halfOverlap = Math.floor(BASIC_PITCH_OVERLAP_FRAMES / 2); // 15
  const slices: Array<{ src: Float32Array; fromFrame: number; toFrame: number }> = [];
  let totalFrames = 0;

  for (let w = 0; w < windowOutputs.length; w++) {
    const buf = windowOutputs[w];
    const availableFrames = Math.floor(buf.length / nBins);
    const fromFrame = w === 0 ? 0 : halfOverlap;
    const toFrame = w === windowOutputs.length - 1 ? availableFrames : Math.max(fromFrame, availableFrames - halfOverlap);
    if (toFrame > fromFrame) {
      slices.push({ src: buf, fromFrame, toFrame });
      totalFrames += toFrame - fromFrame;
    }
  }

  // Clamp trailing padding frames to match original audio duration
  const targetFrames = Math.max(
    1,
    Math.min(
      totalFrames,
      Math.ceil((totalSamples / BASIC_PITCH_SAMPLE_RATE) * BASIC_PITCH_ANNOTATIONS_FPS) + 2
    )
  );

  const out = new Float32Array(targetFrames * nBins);
  let dstFrame = 0;
  for (const slice of slices) {
    for (let f = slice.fromFrame; f < slice.toFrame && dstFrame < targetFrames; f++) {
      const srcOffset = f * nBins;
      const dstOffset = dstFrame * nBins;
      out.set(slice.src.subarray(srcOffset, srcOffset + nBins), dstOffset);
      dstFrame++;
    }
  }

  return { data: out, nFrames: dstFrame };
}

/**
 * Classifies the three Basic Pitch ONNX output tensors robustly, never relying
 * solely on TensorFlow signature index ordering (`:1` vs `:2` can vary across exports).
 */
export function resolveBasicPitchOutputTensors(
  outputNames: readonly string[],
  outputs: Record<string, BasicPitchOrtTensorLike>
): { frames: Float32Array; onsets: Float32Array; contours?: Float32Array } {
  const entries = outputNames
    .filter((name) => outputs[name] && outputs[name].data)
    .map((name) => {
      const tensor = outputs[name];
      const lastDim = tensor.dims[tensor.dims.length - 1] ?? 0;
      const data = tensor.data instanceof Float32Array
        ? tensor.data
        : Float32Array.from(tensor.data as ArrayLike<number>);
      return { name, lower: name.toLowerCase(), lastDim, data };
    });

  let contourEntry = entries.find(
    (e) => e.lastDim === BASIC_PITCH_N_FREQ_BINS_CONTOUR || e.lower.includes('contour')
  );
  const noteCandidates = entries.filter(
    (e) => e !== contourEntry && e.lastDim === BASIC_PITCH_N_FREQ_BINS_NOTE
  );

  let onsetEntry = noteCandidates.find((e) => e.lower.includes('onset'));
  let frameEntry = noteCandidates.find((e) => e !== onsetEntry && (e.lower.includes('note') || e.lower.includes('frame')));

  if (!onsetEntry || !frameEntry) {
    if (noteCandidates.length >= 2) {
      const a = noteCandidates[0];
      const b = noteCandidates[1];
      // Statistical invariant: onset activations are sharp, sparse spikes (lower mean
      // & active-frame ratio), whereas active note frames remain elevated over sustain.
      const stats = (arr: Float32Array) => {
        let sum = 0;
        let active = 0;
        for (let i = 0; i < arr.length; i++) {
          const v = arr[i];
          if (v > 0) sum += v;
          if (v >= 0.3) active++;
        }
        const denom = Math.max(1, arr.length);
        return { mean: sum / denom, activeRatio: active / denom };
      };
      const sa = stats(a.data);
      const sb = stats(b.data);
      const aLooksLikeOnset =
        sa.activeRatio < sb.activeRatio - 0.002 ||
        (Math.abs(sa.activeRatio - sb.activeRatio) <= 0.002 && sa.mean < sb.mean);
      if (aLooksLikeOnset) {
        onsetEntry = a;
        frameEntry = b;
      } else {
        onsetEntry = b;
        frameEntry = a;
      }
    } else if (noteCandidates.length === 1) {
      frameEntry = noteCandidates[0];
      onsetEntry = noteCandidates[0];
    }
  }

  if (!frameEntry || !onsetEntry) {
    throw new Error('La salida del modelo Basic Pitch ONNX no contiene tensores válidos de notas y ataques.');
  }

  return {
    frames: frameEntry.data,
    onsets: onsetEntry.data,
    contours: contourEntry?.data
  };
}

/**
 * Enhances raw onset activations using positive frame-to-frame differences
 * (mirrors `infer_onsets` from Spotify's `basic_pitch/note_creation.py`).
 */
function inferOnsetsFromFrames(onsets: Float32Array, frames: Float32Array, nFrames: number): Float32Array {
  const nBins = BASIC_PITCH_N_FREQ_BINS_NOTE;
  const maxDiffs = new Float32Array(nFrames * nBins);
  let maxOnset = 0;
  let maxDiff = 0;

  for (let i = 0; i < onsets.length; i++) {
    if (onsets[i] > maxOnset) maxOnset = onsets[i];
  }

  for (let f = 2; f < nFrames; f++) {
    for (let k = 0; k < nBins; k++) {
      const idx = f * nBins + k;
      const d1 = frames[idx] - frames[(f - 1) * nBins + k];
      const d2 = frames[idx] - frames[(f - 2) * nBins + k];
      const m = Math.min(d1, d2);
      if (m > 0) {
        maxDiffs[idx] = m;
        if (m > maxDiff) maxDiff = m;
      }
    }
  }

  const out = new Float32Array(onsets.length);
  const scale = maxDiff > 1e-6 && maxOnset > 1e-6 ? maxOnset / maxDiff : 0;
  for (let i = 0; i < onsets.length; i++) {
    out[i] = Math.max(onsets[i], maxDiffs[i] * scale);
  }
  return out;
}

/**
 * Extracts discrete polyphonic MIDI notes (plus optional pitch-bend contours)
 * from Basic Pitch `frames`, `onsets`, and `contours` probability matrices.
 */
export function extractNotesFromBasicPitchOutputs(
  raw: BasicPitchRawOutputs,
  options: BasicPitchNoteDecodeOptions = {}
): BasicPitchNoteEvent[] {
  const nFrames = raw.nFrames;
  const nBins = BASIC_PITCH_N_FREQ_BINS_NOTE;
  if (nFrames < 2 || raw.frames.length < nFrames * nBins || raw.onsets.length < nFrames * nBins) {
    return [];
  }

  const onsetThresh = options.onsetThreshold ?? 0.45;
  const frameThresh = options.frameThreshold ?? 0.28;
  const minNoteLenFrames = Math.max(
    2,
    Math.round((options.minNoteLengthSec ?? 0.08) * BASIC_PITCH_ANNOTATIONS_FPS)
  );
  const energyTol = options.energyTol ?? 11;
  const inferOnsets = options.inferOnsets ?? true;
  const melodiaTrick = options.melodiaTrick ?? true;
  const includePitchBends = options.includePitchBends ?? true;

  const minMidi =
    typeof options.minFreqHz === 'number' && options.minFreqHz > 0
      ? Math.max(BASIC_PITCH_MIDI_OFFSET, Math.floor(hzToMidi(options.minFreqHz)))
      : BASIC_PITCH_MIDI_OFFSET;
  const maxMidi =
    typeof options.maxFreqHz === 'number' && options.maxFreqHz > 0
      ? Math.min(BASIC_PITCH_MIDI_OFFSET + nBins - 1, Math.ceil(hzToMidi(options.maxFreqHz)))
      : BASIC_PITCH_MIDI_OFFSET + nBins - 1;

  const minBin = Math.max(0, minMidi - BASIC_PITCH_MIDI_OFFSET);
  const maxBin = Math.min(nBins - 1, maxMidi - BASIC_PITCH_MIDI_OFFSET);

  const onsets = inferOnsets
    ? inferOnsetsFromFrames(raw.onsets, raw.frames, nFrames)
    : raw.onsets;
  const remainingEnergy = new Float32Array(raw.frames);

  // Zero out bins outside allowed frequency range
  for (let f = 0; f < nFrames; f++) {
    const base = f * nBins;
    for (let k = 0; k < minBin; k++) remainingEnergy[base + k] = 0;
    for (let k = maxBin + 1; k < nBins; k++) remainingEnergy[base + k] = 0;
  }

  interface RawFrameNote {
    startFrame: number;
    endFrame: number;
    bin: number;
    amplitude: number;
  }

  const rawNotes: RawFrameNote[] = [];

  // 1) Collect local onset maxima above `onsetThresh`
  const onsetPeaks: Array<{ frame: number; bin: number; val: number }> = [];
  for (let f = 1; f < nFrames - 1; f++) {
    const base = f * nBins;
    for (let k = minBin; k <= maxBin; k++) {
      const v = onsets[base + k];
      if (v < onsetThresh) continue;
      if (v >= onsets[(f - 1) * nBins + k] && v >= onsets[(f + 1) * nBins + k]) {
        onsetPeaks.push({ frame: f, bin: k, val: v });
      }
    }
  }

  // Process from end to start (matches Spotify's reference so trailing re-attacks claim their own frames)
  onsetPeaks.sort((a, b) => b.frame - a.frame || b.val - a.val);

  const consumeNoteFromStart = (noteStart: number, bin: number, allowBelowThresholdEnd: boolean): RawFrameNote | null => {
    let i = noteStart + 1;
    let kSilent = 0;
    while (i < nFrames - 1 && kSilent < energyTol) {
      if (remainingEnergy[i * nBins + bin] < frameThresh) {
        kSilent++;
      } else {
        kSilent = 0;
      }
      i++;
    }
    const noteEnd = allowBelowThresholdEnd ? Math.min(nFrames, i - kSilent) : i - kSilent;
    if (noteEnd - noteStart < minNoteLenFrames) {
      return null;
    }

    let sumAmp = 0;
    let countAmp = 0;
    for (let f = noteStart; f < noteEnd; f++) {
      const val = remainingEnergy[f * nBins + bin];
      sumAmp += val;
      countAmp++;
      // Suppress main pitch and immediate adjacent semitone leakage
      remainingEnergy[f * nBins + bin] = 0;
      if (bin > 0) remainingEnergy[f * nBins + bin - 1] = 0;
      if (bin + 1 < nBins) remainingEnergy[f * nBins + bin + 1] = 0;
    }
    return {
      startFrame: noteStart,
      endFrame: noteEnd,
      bin,
      amplitude: countAmp > 0 ? sumAmp / countAmp : 0
    };
  };

  for (const peak of onsetPeaks) {
    // Require frame energy near the onset to confirm a genuine sounding note
    const fVal = remainingEnergy[peak.frame * nBins + peak.bin];
    const nextVal = remainingEnergy[(peak.frame + 1) * nBins + peak.bin];
    if (fVal < frameThresh && nextVal < frameThresh) continue;
    const note = consumeNoteFromStart(peak.frame, peak.bin, true);
    if (note) rawNotes.push(note);
  }

  // 2) Optional Melodia trick: pick up sustained notes/slurs/hammer-ons without sharp pick transients
  if (melodiaTrick) {
    const maxIters = 128;
    for (let iter = 0; iter < maxIters; iter++) {
      let bestVal = 0;
      let bestFrame = -1;
      let bestBin = -1;

      for (let f = 0; f < nFrames; f++) {
        const base = f * nBins;
        for (let k = minBin; k <= maxBin; k++) {
          const v = remainingEnergy[base + k];
          if (v > bestVal) {
            bestVal = v;
            bestFrame = f;
            bestBin = k;
          }
        }
      }

      if (bestVal <= frameThresh || bestFrame < 0 || bestBin < 0) break;

      // Expand forward
      let forward = bestFrame + 1;
      let kSilent = 0;
      while (forward < nFrames && kSilent < energyTol) {
        if (remainingEnergy[forward * nBins + bestBin] < frameThresh) {
          kSilent++;
        } else {
          kSilent = 0;
        }
        forward++;
      }
      const noteEnd = Math.min(nFrames, forward - kSilent);

      // Expand backward
      let backward = bestFrame - 1;
      kSilent = 0;
      while (backward >= 0 && kSilent < energyTol) {
        if (remainingEnergy[backward * nBins + bestBin] < frameThresh) {
          kSilent++;
        } else {
          kSilent = 0;
        }
        backward--;
      }
      const noteStart = Math.max(0, backward + kSilent + 1);

      let sumAmp = 0;
      let countAmp = 0;
      for (let f = noteStart; f < noteEnd; f++) {
        sumAmp += remainingEnergy[f * nBins + bestBin];
        countAmp++;
        remainingEnergy[f * nBins + bestBin] = 0;
        if (bestBin > 0) remainingEnergy[f * nBins + bestBin - 1] = 0;
        if (bestBin + 1 < nBins) remainingEnergy[f * nBins + bestBin + 1] = 0;
      }

      if (noteEnd - noteStart >= minNoteLenFrames) {
        rawNotes.push({
          startFrame: noteStart,
          endFrame: noteEnd,
          bin: bestBin,
          amplitude: countAmp > 0 ? sumAmp / countAmp : 0
        });
      }
    }
  }

  rawNotes.sort((a, b) => a.startFrame - b.startFrame || a.bin - b.bin);

  const contours = includePitchBends ? raw.contours : undefined;
  const contourBins = BASIC_PITCH_N_FREQ_BINS_CONTOUR;
  const hasValidContours = Boolean(contours && contours.length >= nFrames * contourBins);

  return rawNotes.map((rn) => {
    const midi = BASIC_PITCH_MIDI_OFFSET + rn.bin;
    const startTimeSec = Number((rn.startFrame / BASIC_PITCH_ANNOTATIONS_FPS).toFixed(4));
    const durationSec = Number(((rn.endFrame - rn.startFrame) / BASIC_PITCH_ANNOTATIONS_FPS).toFixed(4));

    let pitchBends: number[] | undefined;
    let hasBend = false;

    if (hasValidContours && contours) {
      const centerBin = midiToContourBin(midi);
      const halfWindow = 5; // ±5/3 semitones around the note center
      const bends: number[] = [];
      let maxAbsShift = 0;
      let sustainedBendFrames = 0;

      for (let f = rn.startFrame; f < rn.endFrame; f++) {
        const base = f * contourBins;
        let bestOffset = 0;
        let bestWeighted = -1;
        for (let off = -halfWindow; off <= halfWindow; off++) {
          const cBin = centerBin + off;
          if (cBin < 0 || cBin >= contourBins) continue;
          const gaussWeight = Math.exp(-0.5 * Math.pow(off / 5, 2));
          const score = contours[base + cBin] * gaussWeight;
          if (score > bestWeighted) {
            bestWeighted = score;
            bestOffset = off;
          }
        }
        bends.push(bestOffset);
        if (Math.abs(bestOffset) > maxAbsShift) maxAbsShift = Math.abs(bestOffset);
        if (bestOffset >= 2) sustainedBendFrames++;
      }

      pitchBends = bends;
      // Genuine upward guitar bend: contour rises >= +2 bins (~67 cents) for >= 2 frames
      hasBend = maxAbsShift >= 2 && sustainedBendFrames >= 2;
    }

    return {
      startTimeSec,
      durationSec,
      midi,
      amplitude: Number(Math.max(0, Math.min(1, rn.amplitude)).toFixed(3)),
      ...(pitchBends ? { pitchBends, hasBend } : {})
    };
  });
}

/**
 * Groups overlapping/nearly-simultaneous Basic Pitch MIDI notes into chordal steps
 * suitable for guitar tab fingering. Unlike the legacy Goertzel/YIN path, arpeggio
 * mode keeps up to 6 simultaneous plucked/ringing voices.
 */
export function groupBasicPitchNotesToChordSteps(
  notes: BasicPitchNoteEvent[],
  options: {
    mode: 'solo' | 'arpeggio';
    minMidi: number;
    maxMidi: number;
    onsetClusterSec?: number;
    maxVoices?: number;
  }
): GroupedBasicPitchStep[] {
  const filtered = notes
    .filter((n) => n.midi >= options.minMidi && n.midi <= options.maxMidi && n.durationSec >= 0.04)
    .sort((a, b) => a.startTimeSec - b.startTimeSec || b.amplitude - a.amplitude);

  if (filtered.length === 0) return [];

  const clusterSec = options.onsetClusterSec ?? (options.mode === 'arpeggio' ? 0.05 : 0.035);
  const maxVoices = options.maxVoices ?? (options.mode === 'arpeggio' ? 6 : 2);

  const clusters: BasicPitchNoteEvent[][] = [];
  for (const note of filtered) {
    const last = clusters[clusters.length - 1];
    if (last && note.startTimeSec - last[0].startTimeSec <= clusterSec) {
      last.push(note);
    } else {
      clusters.push([note]);
    }
  }

  const steps: GroupedBasicPitchStep[] = [];
  for (const cluster of clusters) {
    // Deduplicate same MIDI pitch keeping strongest amplitude
    const byMidi = new Map<number, BasicPitchNoteEvent>();
    for (const n of cluster) {
      const prev = byMidi.get(n.midi);
      if (!prev || n.amplitude > prev.amplitude) {
        byMidi.set(n.midi, n);
      }
    }

    const picked = Array.from(byMidi.values())
      .sort((a, b) => b.amplitude - a.amplitude)
      .slice(0, maxVoices)
      .sort((a, b) => a.midi - b.midi);

    if (picked.length === 0) continue;

    const avgStart = picked.reduce((acc, n) => acc + n.startTimeSec, 0) / picked.length;
    const maxDur = Math.max(...picked.map((n) => n.durationSec));
    const maxAmp = Math.max(...picked.map((n) => n.amplitude));
    const hasBend = picked.some((n) => Boolean(n.hasBend));

    steps.push({
      timeSec: Number(avgStart.toFixed(3)),
      durationSec: Number(Math.max(0.08, Math.min(4.5, maxDur)).toFixed(3)),
      midiNotes: picked.map((n) => n.midi),
      hasBend,
      amplitude: Number(maxAmp.toFixed(3))
    });
  }

  return steps;
}

type OrtModule = typeof import('onnxruntime-web');
let cachedOrtModule: OrtModule | null = null;
const cachedOrtSessions = new Map<string, BasicPitchOrtSessionLike>();

async function loadOrtForBasicPitch(): Promise<OrtModule> {
  if (cachedOrtModule) return cachedOrtModule;
  const ort = await import('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  const version = ort.env.versions?.web;
  if (version) {
    const cdnPrefix = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/dist/`;
    ort.env.wasm.wasmPaths = {
      mjs: `${cdnPrefix}ort-wasm-simd-threaded.asyncify.mjs`,
      wasm: `${cdnPrefix}ort-wasm-simd-threaded.asyncify.wasm`
    };
  }
  cachedOrtModule = ort;
  return ort;
}

function hasCacheStorage(): boolean {
  return typeof caches !== 'undefined';
}

export async function isBasicPitchModelCached(
  modelUrl: string = BASIC_PITCH_MODEL_URLS[0]
): Promise<boolean> {
  if (!hasCacheStorage()) return false;
  try {
    const cache = await caches.open(BASIC_PITCH_MODEL_CACHE_KEY);
    if (await cache.match(modelUrl)) return true;
    for (const url of BASIC_PITCH_MODEL_URLS) {
      if (await cache.match(url)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function clearBasicPitchModelCache(): Promise<void> {
  cachedOrtSessions.clear();
  if (!hasCacheStorage()) return;
  try {
    await caches.delete(BASIC_PITCH_MODEL_CACHE_KEY);
  } catch {
    // ignore cache errors
  }
}

async function fetchBasicPitchModelBytes(
  preferredUrl?: string,
  onProgress?: (event: BasicPitchProgressEvent) => void,
  signal?: AbortSignal
): Promise<{ bytes: ArrayBuffer; cacheKeyUrl: string; fromCache: boolean }> {
  const candidates = preferredUrl
    ? [preferredUrl, ...BASIC_PITCH_MODEL_URLS.filter((u) => u !== preferredUrl)]
    : [...BASIC_PITCH_MODEL_URLS];

  if (hasCacheStorage()) {
    try {
      const cache = await caches.open(BASIC_PITCH_MODEL_CACHE_KEY);
      for (const url of candidates) {
        const hit = await cache.match(url);
        if (hit) {
          onProgress?.({
            phase: 'downloading',
            message: 'Modelo Basic Pitch recuperado de la caché local.',
            progress: 100
          });
          return { bytes: await hit.arrayBuffer(), cacheKeyUrl: url, fromCache: true };
        }
      }
    } catch {
      // fall through to network fetch
    }
  }

  let lastError: unknown = null;
  for (const url of candidates) {
    try {
      onProgress?.({
        phase: 'downloading',
        message: 'Descargando modelo Basic Pitch (~230 KB)…',
        progress: 10
      });
      const response = await fetch(url, { signal });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength < 10_000) {
        throw new Error('Archivo ONNX incompleto o inválido.');
      }
      if (hasCacheStorage()) {
        try {
          const cache = await caches.open(BASIC_PITCH_MODEL_CACHE_KEY);
          await cache.put(
            url,
            new Response(bytes.slice(0), {
              headers: { 'Content-Type': 'application/octet-stream' }
            })
          );
        } catch {
          // cache persistence is optional
        }
      }
      onProgress?.({
        phase: 'downloading',
        message: 'Modelo Basic Pitch descargado y guardado en caché.',
        progress: 100
      });
      return { bytes, cacheKeyUrl: url, fromCache: false };
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }

  throw new Error(
    `No se pudo descargar el modelo Basic Pitch ONNX (${
      lastError instanceof Error ? lastError.message : 'error de red'
    }).`
  );
}

/**
 * Runs Spotify Basic Pitch (`nmp.onnx`) inference on a mono Float32Array signal
 * and returns decoded polyphonic MIDI note events with optional pitch bends.
 */
export async function runBasicPitchOnnxInference(
  samples: Float32Array,
  sampleRate: number,
  options: BasicPitchInferenceOptions = {}
): Promise<BasicPitchInferenceResult> {
  if (!samples || samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return {
      notes: [],
      nFrames: 0,
      durationSec: 0,
      sampleRate: BASIC_PITCH_SAMPLE_RATE,
      modelCached: false
    };
  }

  const resampled =
    Math.abs(sampleRate - BASIC_PITCH_SAMPLE_RATE) < 1
      ? samples
      : resampleLinear(samples, sampleRate, BASIC_PITCH_SAMPLE_RATE);

  const durationSec = resampled.length / BASIC_PITCH_SAMPLE_RATE;
  let session: BasicPitchOrtSessionLike;
  let createTensor: (data: Float32Array, dims: readonly number[]) => unknown;
  let modelCached = false;

  if (options.createSession) {
    const modelBytes = options.modelBytes ?? new ArrayBuffer(0);
    session = await options.createSession(modelBytes);
    createTensor =
      options.createTensor ?? ((data, dims) => ({ type: 'float32', data, dims }));
  } else {
    let modelBytes: ArrayBuffer;
    let sessionKey: string;
    if (options.modelBytes) {
      modelBytes = options.modelBytes;
      sessionKey = `inline-${modelBytes.byteLength}`;
    } else {
      const fetched = await fetchBasicPitchModelBytes(
        options.modelUrl,
        options.onProgress,
        options.signal
      );
      modelBytes = fetched.bytes;
      sessionKey = fetched.cacheKeyUrl;
      modelCached = fetched.fromCache;
    }

    const ort = await loadOrtForBasicPitch();
    createTensor = (data, dims) => new ort.Tensor('float32', data, dims as number[]);

    const cachedSession = cachedOrtSessions.get(sessionKey);
    if (cachedSession) {
      session = cachedSession;
    } else {
      options.onProgress?.({
        phase: 'loading_session',
        message: 'Inicializando Basic Pitch en WebAssembly…',
        progress: 20
      });
      const created = await ort.InferenceSession.create(new Uint8Array(modelBytes), {
        executionProviders: ['wasm']
      });
      session = created as unknown as BasicPitchOrtSessionLike;
      cachedOrtSessions.set(sessionKey, session);
    }
  }

  const windows = planBasicPitchWindows(resampled.length);
  const frameChunks: Float32Array[] = [];
  const onsetChunks: Float32Array[] = [];
  const contourChunks: Float32Array[] = [];
  let hasContours = true;

  const inputName = session.inputNames[0] || 'serving_default_input_2:0';

  for (let i = 0; i < windows.length; i++) {
    if (options.signal?.aborted) {
      throw new Error('Transcripción cancelada por el usuario.');
    }
    const spec = windows[i];
    const chunk = extractBasicPitchWindowInput(resampled, spec);
    const inputTensor = createTensor(chunk, [1, BASIC_PITCH_WINDOW_SAMPLES, 1]);

    const progressPct = Math.round(((i + 0.5) / Math.max(1, windows.length)) * 100);
    options.onProgress?.({
      phase: 'inferring',
      message: `Analizando notas con Basic Pitch (${i + 1}/${windows.length})…`,
      progress: progressPct
    });

    const outputs = await session.run({ [inputName]: inputTensor });
    const resolved = resolveBasicPitchOutputTensors(session.outputNames, outputs);
    frameChunks.push(resolved.frames);
    onsetChunks.push(resolved.onsets);
    if (resolved.contours) {
      contourChunks.push(resolved.contours);
    } else {
      hasContours = false;
    }
  }

  options.onProgress?.({
    phase: 'decoding',
    message: 'Decodificando notas polifónicas y acordes…',
    progress: 95
  });

  const framesUnwrapped = unwrapBasicPitchOutput(
    frameChunks,
    BASIC_PITCH_N_FREQ_BINS_NOTE,
    resampled.length
  );
  const onsetsUnwrapped = unwrapBasicPitchOutput(
    onsetChunks,
    BASIC_PITCH_N_FREQ_BINS_NOTE,
    resampled.length
  );
  const contoursUnwrapped =
    hasContours && contourChunks.length === windows.length
      ? unwrapBasicPitchOutput(contourChunks, BASIC_PITCH_N_FREQ_BINS_CONTOUR, resampled.length)
      : undefined;

  const nFrames = Math.min(framesUnwrapped.nFrames, onsetsUnwrapped.nFrames);
  const notes = extractNotesFromBasicPitchOutputs(
    {
      frames: framesUnwrapped.data,
      onsets: onsetsUnwrapped.data,
      contours: contoursUnwrapped?.data,
      nFrames
    },
    options
  );

  options.onProgress?.({
    phase: 'done',
    message: `${notes.length} notas detectadas con Basic Pitch.`,
    progress: 100
  });

  return {
    notes,
    nFrames,
    durationSec,
    sampleRate: BASIC_PITCH_SAMPLE_RATE,
    modelCached
  };
}
