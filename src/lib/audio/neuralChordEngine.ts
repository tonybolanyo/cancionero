/**
 * Client-side neural Automatic Chord Recognition (ACR) engine for BTC-ISMIR19 /
 * ChordMini (`chordnet.onnx`, 170-class vocabulary) using Log-CQT features and
 * `onnxruntime-web` (WebGPU with automatic WASM fallback).
 *
 * Weights are downloaded on demand into browser Cache Storage so the static
 * Cloudflare Workers bundle remains compact.
 */

import { resampleLinear } from './stemStorage';
import {
  type NeuralChordFrameProb,
  type NeuralModelDescriptor,
  probeWebGpuChordSupport
} from './neuralChordAdapter';

export const BTC_SAMPLE_RATE = 22050;
export const BTC_HOP_LENGTH = 2048;
export const BTC_FRAME_RATE_HZ = BTC_SAMPLE_RATE / BTC_HOP_LENGTH; // ~10.7666 Hz
export const BTC_CQT_N_BINS = 144;
export const BTC_CQT_BINS_PER_OCTAVE = 24;
export const BTC_CQT_FMIN_HZ = 32.70319566257483; // C1
export const BTC_CONTEXT_FRAMES = 108;
export const BTC_WINDOW_HOP_FRAMES = 54;
export const BTC_VOCAB_SIZE = 170;

export const CHORDMINI_MODEL_CACHE_KEY = 'cancionero-chord-onnx-v1';
export const CHORDMINI_MODEL_URLS = [
  'https://huggingface.co/musetric/chordmini-onnx/resolve/main/chordnet.onnx'
] as const;

export const CHORDMINI_MODEL_DESCRIPTOR: NeuralModelDescriptor = {
  id: 'chordmini-btc-170',
  label: 'ChordMini / BTC-170 (ONNX)',
  modelUrl: CHORDMINI_MODEL_URLS[0],
  approxSizeMb: 12,
  vocabularySize: BTC_VOCAB_SIZE,
  frameRateHz: BTC_FRAME_RATE_HZ,
  cacheKey: CHORDMINI_MODEL_CACHE_KEY
};

export const BTC_170_ROOTS = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B'
] as const;

export const BTC_170_QUALITIES = [
  'min',
  'maj',
  'dim',
  'aug',
  'min6',
  'maj6',
  'min7',
  'minmaj7',
  'maj7',
  '7',
  'dim7',
  'hdim7',
  'sus2',
  'sus4'
] as const;

/**
 * Converts a BTC/MIR chord quality label (e.g. `A:min7`, `B:hdim7`, `C:maj`)
 * into Cancionero's compact lead-sheet notation (`Am7`, `Bm7b5`, `C`).
 */
export function formatBtcChordLabel(rawLabel: string): string {
  const trimmed = (rawLabel || '').trim();
  if (!trimmed || trimmed === 'N' || trimmed === 'X' || trimmed === 'NC' || trimmed === 'N.C.') {
    return trimmed === 'X' ? 'X' : 'N';
  }
  const [rootPart, qualPart] = trimmed.split(':');
  if (!qualPart) return trimmed;

  switch (qualPart) {
    case 'maj':
      return rootPart;
    case 'min':
      return `${rootPart}m`;
    case 'dim':
      return `${rootPart}dim`;
    case 'aug':
      return `${rootPart}aug`;
    case 'min6':
      return `${rootPart}m6`;
    case 'maj6':
      return `${rootPart}6`;
    case 'min7':
      return `${rootPart}m7`;
    case 'minmaj7':
      return `${rootPart}mMaj7`;
    case 'maj7':
      return `${rootPart}maj7`;
    case '7':
      return `${rootPart}7`;
    case 'dim7':
      return `${rootPart}dim7`;
    case 'hdim7':
      return `${rootPart}m7b5`;
    case 'sus2':
      return `${rootPart}sus2`;
    case 'sus4':
      return `${rootPart}sus4`;
    default:
      return `${rootPart}${qualPart}`;
  }
}

/**
 * Builds the canonical 170-class chord vocabulary used by BTC-ISMIR19 / ChordMini:
 * indices `0..167` = `12 roots × 14 qualities`, `168` = `'X'`, `169` = `'N'`.
 */
export function buildBtc170Vocabulary(): string[] {
  const vocab: string[] = [];
  for (const root of BTC_170_ROOTS) {
    for (const quality of BTC_170_QUALITIES) {
      vocab.push(formatBtcChordLabel(`${root}:${quality}`));
    }
  }
  vocab.push('X');
  vocab.push('N');
  return vocab;
}

export interface LogCqtResult {
  /** Row-major `[nFrames, 144]` normalized Log-CQT spectrogram. */
  data: Float32Array;
  nFrames: number;
  nBins: number;
  hopLength: number;
  sampleRate: number;
  frameRateHz: number;
}

export interface NeuralChordProgressEvent {
  phase: 'cqt' | 'downloading' | 'loading_session' | 'inferring' | 'decoding' | 'done';
  message: string;
  progress?: number;
}

export interface NeuralChordOrtTensorLike {
  dims: readonly number[];
  data: Float32Array | Float64Array | number[] | ArrayLike<number>;
}

export interface NeuralChordOrtSessionLike {
  inputNames: readonly string[];
  outputNames: readonly string[];
  inputMetadata?: ReadonlyArray<{
    name?: string;
    shape?: ReadonlyArray<number | string>;
  }>;
  run(feeds: Record<string, unknown>): Promise<Record<string, NeuralChordOrtTensorLike>>;
}

export interface NeuralChordInferenceOptions {
  modelUrl?: string;
  modelBytes?: ArrayBuffer;
  vocabulary?: string[];
  onProgress?: (event: NeuralChordProgressEvent) => void;
  signal?: AbortSignal;
  createSession?: (modelBytes: ArrayBuffer, device: 'webgpu' | 'wasm') => Promise<NeuralChordOrtSessionLike>;
  createTensor?: (data: Float32Array, dims: readonly number[]) => unknown;
  /** Optional hint for input layout when session metadata isn't exposed. */
  inputLayout?: 'n_t_f' | 'n_f_t' | 'n_1_t_f';
}

export interface NeuralChordInferenceResult {
  frames: NeuralChordFrameProb[];
  vocabulary: string[];
  device: 'webgpu' | 'wasm';
  modelCached: boolean;
  durationSec: number;
}

/**
 * Pure TypeScript Constant-Q Transform (144 bins, 24 bins/octave from C1 = 32.7 Hz,
 * hop = 2048 at 22,050 Hz) with log-amplitude compression and global z-score normalization.
 * Compatible with both browser workers and Node unit tests.
 */
export function computeLogCqtSpectrogram(
  samples: Float32Array,
  sampleRate: number = BTC_SAMPLE_RATE,
  options?: { hopLength?: number; nBins?: number; normalize?: boolean }
): LogCqtResult {
  const hopLength = options?.hopLength ?? BTC_HOP_LENGTH;
  const nBins = options?.nBins ?? BTC_CQT_N_BINS;
  const normalize = options?.normalize ?? true;

  if (!samples || samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return {
      data: new Float32Array(0),
      nFrames: 0,
      nBins,
      hopLength,
      sampleRate: BTC_SAMPLE_RATE,
      frameRateHz: BTC_FRAME_RATE_HZ
    };
  }

  const audio =
    Math.abs(sampleRate - BTC_SAMPLE_RATE) < 1
      ? samples
      : resampleLinear(samples, sampleRate, BTC_SAMPLE_RATE);

  const nFrames = Math.max(1, Math.floor((audio.length - 1) / hopLength) + 1);
  const out = new Float32Array(nFrames * nBins);

  // Precompute bin center frequencies and lightweight adaptive window lengths (capped for speed)
  const q = 1 / (Math.pow(2, 1 / BTC_CQT_BINS_PER_OCTAVE) - 1); // ~34.1
  const binFreqs = new Float64Array(nBins);
  const binWinLens = new Int32Array(nBins);
  const binSteps = new Int32Array(nBins);

  for (let b = 0; b < nBins; b++) {
    const f = BTC_CQT_FMIN_HZ * Math.pow(2, b / BTC_CQT_BINS_PER_OCTAVE);
    binFreqs[b] = f;
    // Choose a downsampling stride keeping Nyquist safe (> 2.4 * f) while cutting MACs dramatically
    const maxSafeStep = Math.max(1, Math.floor(BTC_SAMPLE_RATE / (2.5 * f)));
    const step = Math.min(maxSafeStep, f < 220 ? 12 : f < 660 ? 6 : f < 1600 ? 3 : 1);
    binSteps[b] = step;
    const rawWin = Math.min(4096, Math.max(512, Math.round((q * BTC_SAMPLE_RATE) / f)));
    binWinLens[b] = rawWin;
  }

  for (let frame = 0; frame < nFrames; frame++) {
    const center = frame * hopLength;
    const rowBase = frame * nBins;

    for (let b = 0; b < nBins; b++) {
      const f = binFreqs[b];
      if (f >= BTC_SAMPLE_RATE * 0.48) {
        out[rowBase + b] = Math.log(1e-6);
        continue;
      }

      const winLen = binWinLens[b];
      const half = winLen >> 1;
      const step = binSteps[b];
      const effRate = BTC_SAMPLE_RATE / step;
      const omega = (2 * Math.PI * f) / effRate;
      const cosW = Math.cos(omega);
      const sinW = Math.sin(omega);

      const startIdx = center - half;
      const endIdx = center + half;
      const mCount = Math.max(1, Math.floor(winLen / step));
      const twoPiDenom = (2 * Math.PI) / Math.max(1, mCount - 1);

      // Phase recurrence DFT (fast inner loop, no Math.sin/Math.cos per sample)
      let real = 0;
      let imag = 0;
      let c = 1;
      let s = 0;
      let m = 0;
      let wSum = 0;

      for (let i = startIdx; i < endIdx; i += step) {
        const sample = i >= 0 && i < audio.length ? audio[i] : 0;
        const hann = 0.5 * (1 - Math.cos(twoPiDenom * m));
        const ws = sample * hann;
        real += ws * c;
        imag -= ws * s;
        wSum += hann;

        const nextC = c * cosW - s * sinW;
        const nextS = s * cosW + c * sinW;
        c = nextC;
        s = nextS;
        m++;
      }

      const mag = Math.hypot(real, imag) / Math.max(1e-6, wSum);
      out[rowBase + b] = Math.log(Math.max(1e-6, mag));
    }
  }

  if (normalize && out.length > 0) {
    let sum = 0;
    for (let i = 0; i < out.length; i++) sum += out[i];
    const mean = sum / out.length;
    let varSum = 0;
    for (let i = 0; i < out.length; i++) {
      const d = out[i] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / out.length) || 1;
    for (let i = 0; i < out.length; i++) {
      out[i] = (out[i] - mean) / std;
    }
  }

  return {
    data: out,
    nFrames,
    nBins,
    hopLength,
    sampleRate: BTC_SAMPLE_RATE,
    frameRateHz: BTC_SAMPLE_RATE / hopLength
  };
}

/**
 * Converts a vector of unnormalized logits into a probability distribution via numerically stable softmax.
 */
export function softmaxLogits(logits: ArrayLike<number>, startOffset = 0, length = logits.length): Float32Array {
  let maxLogit = -Infinity;
  for (let i = 0; i < length; i++) {
    const v = logits[startOffset + i];
    if (Number.isFinite(v) && v > maxLogit) maxLogit = v;
  }
  const out = new Float32Array(length);
  if (!Number.isFinite(maxLogit)) {
    out.fill(1 / Math.max(1, length));
    return out;
  }
  let sumExp = 0;
  for (let i = 0; i < length; i++) {
    const v = logits[startOffset + i];
    const e = Number.isFinite(v) ? Math.exp(v - maxLogit) : 0;
    out[i] = e;
    sumExp += e;
  }
  const inv = sumExp > 0 ? 1 / sumExp : 1 / Math.max(1, length);
  for (let i = 0; i < length; i++) {
    out[i] *= inv;
  }
  return out;
}

/**
 * Plans overlapping `108`-frame context windows over a CQT spectrogram.
 */
export function planNeuralChordWindows(
  nFrames: number,
  windowFrames: number = BTC_CONTEXT_FRAMES,
  hopFrames: number = BTC_WINDOW_HOP_FRAMES
): Array<{ startFrame: number; validFrames: number }> {
  if (nFrames <= 0) return [];
  const specs: Array<{ startFrame: number; validFrames: number }> = [];
  let start = 0;
  while (start < nFrames) {
    const valid = Math.min(windowFrames, nFrames - start);
    specs.push({ startFrame: start, validFrames: valid });
    if (start + valid >= nFrames) break;
    start += hopFrames;
  }
  return specs;
}

type OrtModule = typeof import('onnxruntime-web');
let cachedOrtModule: OrtModule | null = null;
const cachedChordSessions = new Map<string, { session: NeuralChordOrtSessionLike; device: 'webgpu' | 'wasm' }>();

async function loadOrtForChordModel(): Promise<OrtModule> {
  if (cachedOrtModule) return cachedOrtModule;
  const ort = await import('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  const version = ort.env.versions?.web;
  if (version) {
    const cdnPrefix = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/dist/`;
    ort.env.wasm.wasmPaths = cdnPrefix;
  }
  cachedOrtModule = ort;
  return ort;
}

function hasCacheStorage(): boolean {
  return typeof caches !== 'undefined';
}

export async function isNeuralChordModelCached(
  modelUrl: string = CHORDMINI_MODEL_URLS[0]
): Promise<boolean> {
  if (!hasCacheStorage()) return false;
  try {
    const cache = await caches.open(CHORDMINI_MODEL_CACHE_KEY);
    return Boolean(await cache.match(modelUrl));
  } catch {
    return false;
  }
}

export async function clearNeuralChordModelCache(): Promise<void> {
  cachedChordSessions.clear();
  if (!hasCacheStorage()) return;
  try {
    await caches.delete(CHORDMINI_MODEL_CACHE_KEY);
  } catch {
    // ignore
  }
}

async function fetchChordModelBytes(
  preferredUrl?: string,
  onProgress?: (event: NeuralChordProgressEvent) => void,
  signal?: AbortSignal
): Promise<{ bytes: ArrayBuffer; cacheKeyUrl: string; fromCache: boolean }> {
  const url = preferredUrl || CHORDMINI_MODEL_URLS[0];
  if (hasCacheStorage()) {
    try {
      const cache = await caches.open(CHORDMINI_MODEL_CACHE_KEY);
      const hit = await cache.match(url);
      if (hit) {
        onProgress?.({
          phase: 'downloading',
          message: 'Modelo ChordMini/BTC-170 recuperado de la caché local.',
          progress: 100
        });
        return { bytes: await hit.arrayBuffer(), cacheKeyUrl: url, fromCache: true };
      }
    } catch {
      // fall through
    }
  }

  onProgress?.({
    phase: 'downloading',
    message: 'Descargando modelo ChordMini/BTC-170 ONNX…',
    progress: 10
  });
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`No se pudo descargar el modelo ChordMini ONNX (HTTP ${response.status}).`);
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength < 50_000) {
    throw new Error('Archivo ONNX de acordes incompleto o inválido.');
  }
  if (hasCacheStorage()) {
    try {
      const cache = await caches.open(CHORDMINI_MODEL_CACHE_KEY);
      await cache.put(
        url,
        new Response(bytes.slice(0), {
          headers: { 'Content-Type': 'application/octet-stream' }
        })
      );
    } catch {
      // cache optional
    }
  }

  onProgress?.({
    phase: 'downloading',
    message: 'Modelo ChordMini/BTC-170 descargado y guardado en caché.',
    progress: 100
  });
  return { bytes, cacheKeyUrl: url, fromCache: false };
}

/**
 * Runs ChordMini / BTC-170 ONNX inference on mono PCM audio and returns
 * per-frame probability distributions ready for `neuralChordAdapter.ts`.
 */
export async function runNeuralChordOnnxInference(
  samples: Float32Array,
  sampleRate: number,
  options: NeuralChordInferenceOptions = {}
): Promise<NeuralChordInferenceResult> {
  const vocab = options.vocabulary ?? buildBtc170Vocabulary();
  const vocabSize = vocab.length;

  if (!samples || samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return {
      frames: [],
      vocabulary: vocab,
      device: 'wasm',
      modelCached: false,
      durationSec: 0
    };
  }

  options.onProgress?.({
    phase: 'cqt',
    message: 'Calculando espectrograma Log-CQT (144 bins, 24/octava)…',
    progress: 10
  });

  const cqt = computeLogCqtSpectrogram(samples, sampleRate);
  const durationSec = samples.length / sampleRate;

  let session: NeuralChordOrtSessionLike;
  let createTensor: (data: Float32Array, dims: readonly number[]) => unknown;
  let device: 'webgpu' | 'wasm' = 'wasm';
  let modelCached = false;

  if (options.createSession) {
    const support = await probeWebGpuChordSupport();
    device = support.supported ? 'webgpu' : 'wasm';
    session = await options.createSession(options.modelBytes ?? new ArrayBuffer(0), device);
    createTensor =
      options.createTensor ?? ((data, dims) => ({ type: 'float32', data, dims }));
  } else {
    let modelBytes: ArrayBuffer;
    let sessionKey: string;
    if (options.modelBytes) {
      modelBytes = options.modelBytes;
      sessionKey = `inline-chord-${modelBytes.byteLength}`;
    } else {
      const fetched = await fetchChordModelBytes(
        options.modelUrl,
        options.onProgress,
        options.signal
      );
      modelBytes = fetched.bytes;
      sessionKey = fetched.cacheKeyUrl;
      modelCached = fetched.fromCache;
    }

    const ort = await loadOrtForChordModel();
    createTensor = (data, dims) => new ort.Tensor('float32', data, dims as number[]);

    const cached = cachedChordSessions.get(sessionKey);
    if (cached) {
      session = cached.session;
      device = cached.device;
    } else {
      const support = await probeWebGpuChordSupport();
      options.onProgress?.({
        phase: 'loading_session',
        message: support.supported
          ? 'Inicializando ChordMini/BTC-170 en WebGPU…'
          : 'Inicializando ChordMini/BTC-170 en WebAssembly…',
        progress: 25
      });

      const providers: Array<'webgpu' | 'wasm'> = support.supported
        ? ['webgpu', 'wasm']
        : ['wasm'];
      let created: NeuralChordOrtSessionLike | null = null;
      let chosenDevice: 'webgpu' | 'wasm' = 'wasm';
      const providerErrors: string[] = [];
      for (const provider of providers) {
        try {
          const s = await ort.InferenceSession.create(new Uint8Array(modelBytes), {
            executionProviders: [provider]
          });
          created = s as unknown as NeuralChordOrtSessionLike;
          chosenDevice = provider;
          break;
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          providerErrors.push(`${provider}: ${detail}`);
        }
      }
      if (!created) {
        const details = providerErrors.length > 0 ? ` (${providerErrors.join(' | ')})` : '';
        throw new Error(
          `No se pudo crear la sesión ONNX para reconocimiento neuronal de acordes${details}.`
        );
      }
      session = created;
      device = chosenDevice;
      cachedChordSessions.set(sessionKey, { session, device });
    }
  }

  const windows = planNeuralChordWindows(cqt.nFrames, BTC_CONTEXT_FRAMES, BTC_WINDOW_HOP_FRAMES);
  const probAcc = Array.from({ length: cqt.nFrames }, () => new Float64Array(vocabSize));
  const counts = new Float64Array(cqt.nFrames);

  const inputName = session.inputNames[0] || 'input';
  const inputMeta =
    session.inputMetadata?.find((meta) => meta.name === inputName) ?? session.inputMetadata?.[0];
  const rawBatchDim = inputMeta?.shape?.[0];
  const fixedBatchSize =
    typeof rawBatchDim === 'number' && Number.isInteger(rawBatchDim) && rawBatchDim > 0
      ? rawBatchDim
      : 1;

  // Infer layout from model metadata when available (e.g. [16, 108, 144] vs [1, 144, 108]).
  const detectedLayout: 'n_t_f' | 'n_f_t' | 'n_1_t_f' = options.inputLayout
    ? options.inputLayout
    : inputMeta?.shape?.length === 4
    ? 'n_1_t_f'
    : inputMeta?.shape?.length === 3 &&
      inputMeta.shape[1] === BTC_CQT_N_BINS &&
      inputMeta.shape[2] === BTC_CONTEXT_FRAMES
    ? 'n_f_t'
    : 'n_t_f';

  const windowStride = BTC_CONTEXT_FRAMES * BTC_CQT_N_BINS;

  for (let wStart = 0; wStart < windows.length; wStart += fixedBatchSize) {
    if (options.signal?.aborted) {
      throw new Error('Análisis neuronal de acordes cancelado.');
    }
    const batchCount = Math.min(fixedBatchSize, windows.length - wStart);
    const batchBuf = new Float32Array(fixedBatchSize * windowStride);

    for (let b = 0; b < batchCount; b++) {
      const spec = windows[wStart + b];
      const batchOffset = b * windowStride;

      if (detectedLayout === 'n_f_t') {
        // [B, 144, 108]
        for (let t = 0; t < spec.validFrames; t++) {
          const srcRow = (spec.startFrame + t) * BTC_CQT_N_BINS;
          for (let bin = 0; bin < BTC_CQT_N_BINS; bin++) {
            batchBuf[batchOffset + bin * BTC_CONTEXT_FRAMES + t] = cqt.data[srcRow + bin];
          }
        }
      } else {
        // [B, 108, 144] or [B, 1, 108, 144]
        for (let t = 0; t < spec.validFrames; t++) {
          const srcRow = (spec.startFrame + t) * BTC_CQT_N_BINS;
          batchBuf.set(
            cqt.data.subarray(srcRow, srcRow + BTC_CQT_N_BINS),
            batchOffset + t * BTC_CQT_N_BINS
          );
        }
      }
    }

    const dims =
      detectedLayout === 'n_f_t'
        ? [fixedBatchSize, BTC_CQT_N_BINS, BTC_CONTEXT_FRAMES]
        : detectedLayout === 'n_1_t_f'
        ? [fixedBatchSize, 1, BTC_CONTEXT_FRAMES, BTC_CQT_N_BINS]
        : [fixedBatchSize, BTC_CONTEXT_FRAMES, BTC_CQT_N_BINS];

    const completedAfterBatch = wStart + batchCount;
    const progressPct = 30 + Math.round(((wStart + batchCount * 0.5) / Math.max(1, windows.length)) * 62);
    options.onProgress?.({
      phase: 'inferring',
      message:
        batchCount > 1
          ? `Reconociendo acordes BTC-170 (${wStart + 1}–${completedAfterBatch}/${windows.length})…`
          : `Reconociendo acordes BTC-170 (${completedAfterBatch}/${windows.length})…`,
      progress: progressPct
    });

    const outputs = await session.run({ [inputName]: createTensor(batchBuf, dims) });
    const outName = session.outputNames[0] || Object.keys(outputs)[0];
    const outTensor = outputs[outName];
    if (!outTensor || !outTensor.data) {
      throw new Error('La salida del modelo ChordMini ONNX está vacía.');
    }

    const outData = outTensor.data;
    const outDims = outTensor.dims;
    const outClasses = outDims[outDims.length - 1] || vocabSize;
    const outSteps =
      outDims.length >= 2
        ? outDims[outDims.length - 2]
        : Math.floor(outData.length / Math.max(1, fixedBatchSize * outClasses));
    const outBatchStride = outSteps * outClasses;

    const copyClasses = Math.min(vocabSize, outClasses);

    for (let b = 0; b < batchCount; b++) {
      const spec = windows[wStart + b];
      const copySteps = Math.min(spec.validFrames, outSteps);
      const batchOutOffset = b * outBatchStride;

      for (let t = 0; t < copySteps; t++) {
        const targetFrame = spec.startFrame + t;
        if (targetFrame >= cqt.nFrames) break;
        const offset = batchOutOffset + t * outClasses;

        // Detect whether output already looks like probabilities vs raw logits
        let rowSum = 0;
        let hasNeg = false;
        let maxVal = -Infinity;
        for (let c = 0; c < outClasses; c++) {
          const v = outData[offset + c];
          if (v < 0) hasNeg = true;
          if (v > maxVal) maxVal = v;
          rowSum += v;
        }
        const alreadyProbs = !hasNeg && maxVal <= 1.001 && rowSum >= 0.95 && rowSum <= 1.05;
        const probs = alreadyProbs
          ? null
          : softmaxLogits(outData, offset, outClasses);

        const dest = probAcc[targetFrame];
        for (let c = 0; c < copyClasses; c++) {
          dest[c] += probs ? probs[c] : outData[offset + c];
        }
        counts[targetFrame] += 1;
      }
    }
  }

  options.onProgress?.({
    phase: 'decoding',
    message: 'Fusionando probabilidades neuronales con reglas armónicas…',
    progress: 96
  });

  const frames: NeuralChordFrameProb[] = [];
  for (let f = 0; f < cqt.nFrames; f++) {
    const denom = counts[f] || 1;
    const probs = new Float32Array(vocabSize);
    const src = probAcc[f];
    for (let c = 0; c < vocabSize; c++) {
      probs[c] = src[c] / denom;
    }
    frames.push({
      time: Number(((f * cqt.hopLength) / cqt.sampleRate).toFixed(4)),
      probs
    });
  }

  options.onProgress?.({
    phase: 'done',
    message: `Inferencia completada en ${device === 'webgpu' ? 'WebGPU' : 'WASM'} (${frames.length} fotogramas).`,
    progress: 100
  });

  return {
    frames,
    vocabulary: vocab,
    device,
    modelCached,
    durationSec
  };
}
