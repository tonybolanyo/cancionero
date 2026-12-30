/**
 * SwiftF0 (ONNX) monophonic pitch-contour inference engine for expressive guitar solos.
 *
 * Uses `onnxruntime-web` (WASM) with an embedded STFT graph running at 16 kHz / 62.5 Hz
 * (16 ms hop). Produces a continuous `f0(t)` trajectory used to detect genuine guitar
 * bends (`b`), slides (`/` & `\`), vibrato (`~`), and legato (`h` / `p`) instead of
 * relying purely on duration heuristics.
 */

import { resampleLinear } from './stemStorage';

export const SWIFTF0_SAMPLE_RATE = 16000;
export const SWIFTF0_HOP_SAMPLES = 256;
export const SWIFTF0_FRAME_RATE_HZ = SWIFTF0_SAMPLE_RATE / SWIFTF0_HOP_SAMPLES; // 62.5 Hz (16 ms hop)
export const SWIFTF0_MIN_SAMPLES = 256;
export const SWIFTF0_MIN_HZ = 46.875;
export const SWIFTF0_MAX_HZ = 2093.75;

export const SWIFTF0_MODEL_CACHE_KEY = 'cancionero-swiftf0-onnx-v1';
export const SWIFTF0_MODEL_URLS = [
  'https://raw.githubusercontent.com/lars76/swift-f0/main/swift_f0/model.onnx',
  'https://huggingface.co/FredrikKarlssonSpeech/swift-f0-onnx/resolve/main/model.onnx'
] as const;

export interface SwiftF0Contour {
  timesSec: Float32Array;
  pitchHz: Float32Array;
  confidence: Float32Array;
  sampleRate: number;
  frameRateHz: number;
  modelCached?: boolean;
}

export interface SwiftF0ProgressEvent {
  phase: 'downloading' | 'loading_session' | 'inferring' | 'analyzing' | 'done';
  message: string;
  progress?: number;
}

export interface SwiftF0OrtTensorLike {
  dims: readonly number[];
  data: Float32Array | Float64Array | number[] | ArrayLike<number>;
}

export interface SwiftF0OrtSessionLike {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, SwiftF0OrtTensorLike>>;
}

export interface SwiftF0InferenceOptions {
  modelUrl?: string;
  modelBytes?: ArrayBuffer;
  /** Optional minimum pitch bound (Hz) passed to models that expose an `fmin` input. */
  fminHz?: number;
  /** Optional maximum pitch bound (Hz) passed to models that expose an `fmax` input. */
  fmaxHz?: number;
  onProgress?: (event: SwiftF0ProgressEvent) => void;
  signal?: AbortSignal;
  createSession?: (modelBytes: ArrayBuffer) => Promise<SwiftF0OrtSessionLike>;
  createTensor?: (data: Float32Array, dims: readonly number[]) => unknown;
}

export interface SoloNoteContourAnalysis {
  startTimeSec: number;
  durationSec: number;
  midi: number;
  medianCentsOffset: number;
  meanConfidence: number;
  hasBend: boolean;
  bendSemitones: number;
  hasVibrato: boolean;
  vibratoRateHz?: number;
  vibratoDepthCents?: number;
  transitionToNext?: 'h' | 'p' | '/' | '\\';
}

export interface SwiftF0SegmentOptions {
  minConfidence?: number;
  minMidi?: number;
  maxMidi?: number;
  minNoteDurationSec?: number;
  /** Optional known attack times (seconds) to help split repeated same-pitch plucks. */
  externalOnsetsSec?: number[];
}

function hzToMidiFloat(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? 0.5 * (sorted[mid - 1] + sorted[mid]) : sorted[mid];
}

/**
 * Computes native SwiftF0 frame center timestamps: `t[i] = (i * 256 + 127.5) / 16000`.
 */
export function buildSwiftF0Timestamps(numFrames: number): Float32Array {
  const times = new Float32Array(Math.max(0, numFrames));
  for (let i = 0; i < numFrames; i++) {
    times[i] = (i * SWIFTF0_HOP_SAMPLES + 127.5) / SWIFTF0_SAMPLE_RATE;
  }
  return times;
}

/**
 * Resolves `pitch_hz` and `confidence` tensors robustly by name or statistical range.
 */
export function resolveSwiftF0OutputTensors(
  outputNames: readonly string[],
  outputs: Record<string, SwiftF0OrtTensorLike>
): { pitchHz: Float32Array; confidence: Float32Array } {
  const entries = outputNames
    .filter((name) => outputs[name] && outputs[name].data)
    .map((name) => {
      const tensor = outputs[name];
      const data =
        tensor.data instanceof Float32Array
          ? tensor.data
          : Float32Array.from(tensor.data as ArrayLike<number>);
      return { name, lower: name.toLowerCase(), data };
    });

  let pitchEntry = entries.find((e) => e.lower.includes('pitch') || e.lower.includes('f0'));
  let confEntry = entries.find((e) => e !== pitchEntry && e.lower.includes('conf'));

  if ((!pitchEntry || !confEntry) && entries.length >= 2) {
    const a = entries[0];
    const b = entries[1];
    const maxOf = (arr: Float32Array) => {
      let m = 0;
      for (let i = 0; i < arr.length; i++) if (arr[i] > m) m = arr[i];
      return m;
    };
    const maxA = maxOf(a.data);
    const maxB = maxOf(b.data);
    if (maxA > maxB) {
      pitchEntry = a;
      confEntry = b;
    } else {
      pitchEntry = b;
      confEntry = a;
    }
  }

  if (!pitchEntry || !confEntry) {
    throw new Error('La salida de SwiftF0 ONNX no contiene tensores válidos de pitch_hz y confidence.');
  }

  return { pitchHz: pitchEntry.data, confidence: confEntry.data };
}

/**
 * Detects periodic guitar vibrato (rate 3.5..9 Hz, depth >= 20 cents peak-to-peak)
 * on a detrended midi-float contour segment.
 */
function detectVibratoInSegment(
  midiFloats: number[],
  frameRateHz: number
): { hasVibrato: boolean; rateHz?: number; depthCents?: number } {
  // Require at least ~0.26s (~16 frames) of sustained pitch
  if (midiFloats.length < 16 || frameRateHz <= 0) {
    return { hasVibrato: false };
  }

  // Skip the first 2 attack frames and last frame
  const body = midiFloats.slice(2, midiFloats.length - 1);
  if (body.length < 14) return { hasVibrato: false };

  // Check it's not a large monotonic bend (compare start/end medians)
  const q = Math.max(2, Math.floor(body.length * 0.25));
  const headMed = median(body.slice(0, q));
  const tailMed = median(body.slice(body.length - q));
  const linearDriftCents = (tailMed - headMed) * 100;

  // Linearly detrend so subtle vibrato on a bent note or slightly drifting note still registers
  const n = body.length;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += body[i];
    sumXX += i * i;
    sumXY += i * body[i];
  }
  const denom = n * sumXX - sumX * sumX;
  const slope = denom > 1e-9 ? (n * sumXY - sumX * sumY) / denom : 0;
  const intercept = (sumY - slope * sumX) / n;

  // Convert residuals to cents
  const residualsCents = new Array<number>(n);
  let minRes = Infinity;
  let maxRes = -Infinity;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const r = (body[i] - (intercept + slope * i)) * 100;
    residualsCents[i] = r;
    if (r < minRes) minRes = r;
    if (r > maxRes) maxRes = r;
    sumSq += r * r;
  }

  const rmsCents = Math.sqrt(sumSq / n);
  const depthCents = maxRes - minRes;

  // Reject pure noise/flat notes (< 20 cents pp) and huge wild pitch errors (> 180 cents pp)
  if (depthCents < 20 || depthCents > 180 || rmsCents < 7) {
    return { hasVibrato: false };
  }

  // Smooth residuals lightly (3-tap) before counting zero crossings
  const smooth = residualsCents.map((v, idx) => {
    const prev = residualsCents[Math.max(0, idx - 1)];
    const next = residualsCents[Math.min(n - 1, idx + 1)];
    return 0.25 * prev + 0.5 * v + 0.25 * next;
  });

  // Count sign changes across a small hysteresis band (±3 cents)
  let zeroCrossings = 0;
  let lastSign = 0;
  for (let i = 0; i < n; i++) {
    const val = smooth[i];
    const sign = val > 3 ? 1 : val < -3 ? -1 : 0;
    if (sign !== 0) {
      if (lastSign !== 0 && sign !== lastSign) {
        zeroCrossings++;
      }
      lastSign = sign;
    }
  }

  const durationSec = n / frameRateHz;
  const estimatedRateHz = zeroCrossings / (2 * Math.max(0.05, durationSec));

  // Ignore slow drift masquerading as vibrato
  if (Math.abs(linearDriftCents) > 130 && zeroCrossings < 4) {
    return { hasVibrato: false };
  }

  const hasVibrato = zeroCrossings >= 3 && estimatedRateHz >= 3.2 && estimatedRateHz <= 9.5;
  if (!hasVibrato) {
    return { hasVibrato: false };
  }

  return {
    hasVibrato: true,
    rateHz: Number(estimatedRateHz.toFixed(1)),
    depthCents: Math.round(depthCents)
  };
}

/**
 * Segments a continuous SwiftF0 pitch contour into discrete guitar solo notes
 * and classifies expressive techniques (`b`, `~`, `/`, `\`, `h`, `p`) directly from
 * the measured `f0(t)` trajectory.
 */
export function segmentSwiftF0ContourToSoloNotes(
  contour: SwiftF0Contour,
  options: SwiftF0SegmentOptions = {}
): SoloNoteContourAnalysis[] {
  const n = Math.min(contour.timesSec.length, contour.pitchHz.length, contour.confidence.length);
  if (n < 3) return [];

  const minConfidence = options.minConfidence ?? 0.68;
  const minMidi = options.minMidi ?? 40; // E2
  const maxMidi = options.maxMidi ?? 88; // E6
  const minNoteDurationSec = options.minNoteDurationSec ?? 0.065;
  const externalOnsets = (options.externalOnsetsSec || []).slice().sort((a, b) => a - b);
  const frameRate = contour.frameRateHz || SWIFTF0_FRAME_RATE_HZ;

  const isVoiced = (idx: number): boolean => {
    const hz = contour.pitchHz[idx];
    const conf = contour.confidence[idx];
    if (!Number.isFinite(hz) || !Number.isFinite(conf)) return false;
    if (conf < minConfidence || hz < SWIFTF0_MIN_HZ || hz > SWIFTF0_MAX_HZ) return false;
    const m = hzToMidiFloat(hz);
    return m >= minMidi - 0.5 && m <= maxMidi + 0.5;
  };

  interface RawSegment {
    startIdx: number;
    endIdx: number; // exclusive
    baseMidi: number;
    isSlideBridge?: boolean;
  }

  const segments: RawSegment[] = [];
  let curStart = -1;
  let curAnchorMidi = 0;
  let unvoicedStreak = 0;
  let nextExternalOnsetIdx = 0;

  const closeCurrent = (endExclusive: number) => {
    if (curStart >= 0 && endExclusive > curStart) {
      const midiVals: number[] = [];
      for (let k = curStart; k < endExclusive; k++) {
        if (isVoiced(k)) midiVals.push(hzToMidiFloat(contour.pitchHz[k]));
      }
      if (midiVals.length >= 2) {
        const med = median(midiVals.slice(0, Math.min(midiVals.length, 6)));
        segments.push({ startIdx: curStart, endIdx: endExclusive, baseMidi: Math.round(med) });
      }
    }
    curStart = -1;
    unvoicedStreak = 0;
  };

  // Detect sharp discontinuities vs smooth continuous pitch glides/bends
  for (let i = 0; i < n; i++) {
    const t = contour.timesSec[i];

    // Check external onset split for repeated same-pitch plucks
    if (curStart >= 0 && nextExternalOnsetIdx < externalOnsets.length) {
      while (
        nextExternalOnsetIdx < externalOnsets.length &&
        externalOnsets[nextExternalOnsetIdx] <= contour.timesSec[curStart] + 0.05
      ) {
        nextExternalOnsetIdx++;
      }
      if (
        nextExternalOnsetIdx < externalOnsets.length &&
        t >= externalOnsets[nextExternalOnsetIdx] &&
        i - curStart >= 4
      ) {
        closeCurrent(i);
        nextExternalOnsetIdx++;
      }
    }

    if (!isVoiced(i)) {
      if (curStart >= 0) {
        unvoicedStreak++;
        if (unvoicedStreak >= 2) {
          closeCurrent(i - unvoicedStreak + 1);
        }
      }
      continue;
    }

    unvoicedStreak = 0;
    const m = hzToMidiFloat(contour.pitchHz[i]);

    if (curStart < 0) {
      curStart = i;
      curAnchorMidi = m;
      continue;
    }

    const prevM = i > curStart && isVoiced(i - 1) ? hzToMidiFloat(contour.pitchHz[i - 1]) : curAnchorMidi;
    const stepJump = Math.abs(m - prevM);
    const totalDrift = m - curAnchorMidi;

    // A sudden jump >= 0.72 semitone between consecutive 16 ms frames indicates a new note (legato/slide target)
    // rather than a gradual bend or vibrato!
    if (stepJump >= 0.72 && i - curStart >= 2) {
      // Check whether the new pitch holds close to itself (not a single-frame spike)
      const nextOk = i + 1 >= n || !isVoiced(i + 1) || Math.abs(hzToMidiFloat(contour.pitchHz[i + 1]) - m) < 0.85;
      if (nextOk) {
        closeCurrent(i);
        curStart = i;
        curAnchorMidi = m;
        continue;
      }
    }

    // If a slide climbed steadily > 2.4 semitones and then stabilizes, split at the arrival plateau
    if (Math.abs(totalDrift) >= 2.4 && i - curStart >= 5 && i + 2 < n && isVoiced(i + 1) && isVoiced(i + 2)) {
      const m1 = hzToMidiFloat(contour.pitchHz[i + 1]);
      const m2 = hzToMidiFloat(contour.pitchHz[i + 2]);
      const isFlatPlateau = Math.abs(m1 - m) < 0.35 && Math.abs(m2 - m) < 0.35;
      // Only split if there was also a steady start plateau (otherwise it could be a fast wide bend)
      const firstTwo = [
        hzToMidiFloat(contour.pitchHz[curStart]),
        hzToMidiFloat(contour.pitchHz[curStart + 1])
      ];
      const startWasFlat = Math.abs(firstTwo[1] - firstTwo[0]) < 0.35;
      if (isFlatPlateau && startWasFlat && Math.abs(totalDrift) >= 2.75) {
        // Locate last frame still near start pitch to preserve slide bridge detection
        let plateauStart = i;
        while (
          plateauStart > curStart + 2 &&
          isVoiced(plateauStart - 1) &&
          Math.abs(hzToMidiFloat(contour.pitchHz[plateauStart - 1]) - m) < 0.45
        ) {
          plateauStart--;
        }
        closeCurrent(plateauStart);
        curStart = plateauStart;
        curAnchorMidi = hzToMidiFloat(contour.pitchHz[plateauStart]);
        continue;
      }
    }
  }
  closeCurrent(n);

  // Filter ultra-short transient blips and build rich analyses
  const validSegs: RawSegment[] = [];
  for (const seg of segments) {
    const dur = (seg.endIdx - seg.startIdx) / frameRate;
    if (dur < minNoteDurationSec) {
      // Mark short monotonic ramps sitting between two longer notes as slide bridges
      if (validSegs.length > 0) {
        const prev = validSegs[validSegs.length - 1];
        if (seg.startIdx - prev.endIdx <= 2) {
          const vals: number[] = [];
          for (let k = seg.startIdx; k < seg.endIdx; k++) {
            if (isVoiced(k)) vals.push(hzToMidiFloat(contour.pitchHz[k]));
          }
          if (vals.length >= 2 && Math.abs(vals[vals.length - 1] - vals[0]) >= 0.8) {
            validSegs.push({ ...seg, isSlideBridge: true });
          }
        }
      }
      continue;
    }
    validSegs.push(seg);
  }

  // Collapse bridge segments into transition hints on preceding note
  const noteSegs = validSegs.filter((s) => !s.isSlideBridge);
  const analyses: SoloNoteContourAnalysis[] = [];

  for (let sIdx = 0; sIdx < noteSegs.length; sIdx++) {
    const seg = noteSegs[sIdx];
    const midiFloats: number[] = [];
    const confs: number[] = [];
    for (let k = seg.startIdx; k < seg.endIdx; k++) {
      if (isVoiced(k)) {
        midiFloats.push(hzToMidiFloat(contour.pitchHz[k]));
        confs.push(contour.confidence[k]);
      }
    }
    if (midiFloats.length < 2) continue;

    // Anchor MIDI using the early stable plateau (so a +2 semitone bend reports the fretted base note!)
    const headCount = Math.max(2, Math.min(6, Math.floor(midiFloats.length * 0.35)));
    const headSlice = midiFloats.slice(0, headCount);
    const headMed = median(headSlice);
    const roundedMidi = Math.max(minMidi, Math.min(maxMidi, Math.round(headMed)));
    const medianCentsOffset = Math.round((median(midiFloats) - roundedMidi) * 100);
    const meanConfidence = Number(
      (confs.reduce((a, b) => a + b, 0) / Math.max(1, confs.length)).toFixed(3)
    );

    // Measure upward sustained bend relative to the fretted starting plateau
    let hasBend = false;
    let bendSemitones = 0;
    if (midiFloats.length >= 6) {
      let maxDeltaSemis = 0;
      let bendFrames = 0;
      const tailCheckStart = Math.min(midiFloats.length - 1, Math.max(2, Math.floor(midiFloats.length * 0.25)));
      for (let i = tailCheckStart; i < midiFloats.length; i++) {
        const delta = midiFloats[i] - headMed;
        if (delta > maxDeltaSemis) maxDeltaSemis = delta;
        if (delta >= 0.72) bendFrames++;
      }
      if (maxDeltaSemis >= 0.75 && bendFrames >= 2) {
        hasBend = true;
        bendSemitones = Number((Math.round(maxDeltaSemis * 2) / 2).toFixed(1));
      }
    }

    // Measure periodic vibrato on the note body (skip vibrato false positives when pure bend)
    const vib = hasBend && bendSemitones >= 1.5
      ? { hasVibrato: false }
      : detectVibratoInSegment(midiFloats, frameRate);

    const startTimeSec = Number(contour.timesSec[seg.startIdx].toFixed(3));
    const endTimeSec = contour.timesSec[Math.min(n - 1, seg.endIdx - 1)] + 1 / frameRate;
    const durationSec = Number(Math.max(0.06, endTimeSec - startTimeSec).toFixed(3));

    analyses.push({
      startTimeSec,
      durationSec,
      midi: roundedMidi,
      medianCentsOffset,
      meanConfidence,
      hasBend,
      bendSemitones,
      hasVibrato: vib.hasVibrato,
      ...(vib.rateHz !== undefined ? { vibratoRateHz: vib.rateHz } : {}),
      ...(vib.depthCents !== undefined ? { vibratoDepthCents: vib.depthCents } : {})
    });
  }

  // Classify inter-note legato transitions (`/` `\` `h` `p`) from actual contour frames
  for (let i = 0; i < analyses.length - 1; i++) {
    const cur = analyses[i];
    const next = analyses[i + 1];
    const curSeg = noteSegs[i];
    const nextSeg = noteSegs[i + 1];
    const semitoneDelta = next.midi - cur.midi;
    if (semitoneDelta === 0) continue;

    const frameGap = nextSeg.startIdx - curSeg.endIdx;
    const timeGapSec = next.startTimeSec - (cur.startTimeSec + cur.durationSec);
    if (timeGapSec > 0.16) continue;

    // Inspect pitch values around boundary (last 3 frames of cur + bridge gap + first 3 frames of next)
    const probeStart = Math.max(curSeg.startIdx, curSeg.endIdx - 3);
    const probeEnd = Math.min(n, nextSeg.startIdx + 3);
    const lowBound = Math.min(cur.midi, next.midi) + 0.35;
    const highBound = Math.max(cur.midi, next.midi) - 0.35;

    let intermediateFrames = 0;
    for (let k = probeStart; k < probeEnd; k++) {
      if (!isVoiced(k)) continue;
      const m = hzToMidiFloat(contour.pitchHz[k]);
      if (m > lowBound && m < highBound) intermediateFrames++;
    }

    const hasBridgeSegment = validSegs.some(
      (s) => s.isSlideBridge && s.startIdx >= curSeg.endIdx - 1 && s.endIdx <= nextSeg.startIdx + 1
    );

    if ((hasBridgeSegment || intermediateFrames >= 2) && Math.abs(semitoneDelta) >= 2 && Math.abs(semitoneDelta) <= 12) {
      cur.transitionToNext = semitoneDelta > 0 ? '/' : '\\';
    } else if (frameGap <= 1 && Math.abs(semitoneDelta) >= 1 && Math.abs(semitoneDelta) <= 4) {
      // Smooth continuous legato jump with zero silent gap -> hammer-on / pull-off
      cur.transitionToNext = semitoneDelta > 0 ? 'h' : 'p';
    }
  }

  return analyses;
}

type OrtModule = typeof import('onnxruntime-web');
let cachedOrtModule: OrtModule | null = null;
const cachedSessions = new Map<string, SwiftF0OrtSessionLike>();

async function loadOrtForSwiftF0(): Promise<OrtModule> {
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

export async function isSwiftF0ModelCached(
  modelUrl: string = SWIFTF0_MODEL_URLS[0]
): Promise<boolean> {
  if (!hasCacheStorage()) return false;
  try {
    const cache = await caches.open(SWIFTF0_MODEL_CACHE_KEY);
    if (await cache.match(modelUrl)) return true;
    for (const url of SWIFTF0_MODEL_URLS) {
      if (await cache.match(url)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function clearSwiftF0ModelCache(): Promise<void> {
  cachedSessions.clear();
  if (!hasCacheStorage()) return;
  try {
    await caches.delete(SWIFTF0_MODEL_CACHE_KEY);
  } catch {
    // ignore cache errors
  }
}

async function fetchSwiftF0ModelBytes(
  preferredUrl?: string,
  onProgress?: (event: SwiftF0ProgressEvent) => void,
  signal?: AbortSignal
): Promise<{ bytes: ArrayBuffer; cacheKeyUrl: string; fromCache: boolean }> {
  const candidates = preferredUrl
    ? [preferredUrl, ...SWIFTF0_MODEL_URLS.filter((u) => u !== preferredUrl)]
    : [...SWIFTF0_MODEL_URLS];

  if (hasCacheStorage()) {
    try {
      const cache = await caches.open(SWIFTF0_MODEL_CACHE_KEY);
      for (const url of candidates) {
        const hit = await cache.match(url);
        if (hit) {
          onProgress?.({
            phase: 'downloading',
            message: 'Modelo SwiftF0 recuperado de la caché local.',
            progress: 100
          });
          return { bytes: await hit.arrayBuffer(), cacheKeyUrl: url, fromCache: true };
        }
      }
    } catch {
      // fall through
    }
  }

  let lastError: unknown = null;
  for (const url of candidates) {
    try {
      onProgress?.({
        phase: 'downloading',
        message: 'Descargando modelo SwiftF0 (~400 KB)…',
        progress: 15
      });
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength < 10_000) throw new Error('Archivo ONNX incompleto o inválido.');

      if (hasCacheStorage()) {
        try {
          const cache = await caches.open(SWIFTF0_MODEL_CACHE_KEY);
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
        message: 'Modelo SwiftF0 descargado y guardado en caché.',
        progress: 100
      });
      return { bytes, cacheKeyUrl: url, fromCache: false };
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }

  throw new Error(
    `No se pudo descargar el modelo SwiftF0 ONNX (${
      lastError instanceof Error ? lastError.message : 'error de red'
    }).`
  );
}

/**
 * Runs SwiftF0 (`model.onnx`) on a mono Float32Array signal (auto-resampled to 16 kHz)
 * and returns a continuous `f0(t)` pitch + confidence contour at 62.5 Hz.
 */
export async function runSwiftF0OnnxInference(
  samples: Float32Array,
  sampleRate: number,
  options: SwiftF0InferenceOptions = {}
): Promise<SwiftF0Contour> {
  if (!samples || samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return {
      timesSec: new Float32Array(0),
      pitchHz: new Float32Array(0),
      confidence: new Float32Array(0),
      sampleRate: SWIFTF0_SAMPLE_RATE,
      frameRateHz: SWIFTF0_FRAME_RATE_HZ
    };
  }

  let audio16k =
    Math.abs(sampleRate - SWIFTF0_SAMPLE_RATE) < 1
      ? samples
      : resampleLinear(samples, sampleRate, SWIFTF0_SAMPLE_RATE);

  if (audio16k.length < SWIFTF0_MIN_SAMPLES) {
    const padded = new Float32Array(SWIFTF0_MIN_SAMPLES);
    padded.set(audio16k, 0);
    audio16k = padded;
  }

  let session: SwiftF0OrtSessionLike;
  let createTensor: (data: Float32Array, dims: readonly number[]) => unknown;
  let modelCached = false;

  if (options.createSession) {
    session = await options.createSession(options.modelBytes ?? new ArrayBuffer(0));
    createTensor =
      options.createTensor ?? ((data, dims) => ({ type: 'float32', data, dims }));
  } else {
    let modelBytes: ArrayBuffer;
    let sessionKey: string;
    if (options.modelBytes) {
      modelBytes = options.modelBytes;
      sessionKey = `inline-${modelBytes.byteLength}`;
    } else {
      const fetched = await fetchSwiftF0ModelBytes(
        options.modelUrl,
        options.onProgress,
        options.signal
      );
      modelBytes = fetched.bytes;
      sessionKey = fetched.cacheKeyUrl;
      modelCached = fetched.fromCache;
    }

    const ort = await loadOrtForSwiftF0();
    createTensor = (data, dims) => new ort.Tensor('float32', data, dims as number[]);

    const cached = cachedSessions.get(sessionKey);
    if (cached) {
      session = cached;
    } else {
      options.onProgress?.({
        phase: 'loading_session',
        message: 'Inicializando SwiftF0 en WebAssembly…',
        progress: 30
      });
      const created = await ort.InferenceSession.create(new Uint8Array(modelBytes), {
        executionProviders: ['wasm']
      });
      session = created as unknown as SwiftF0OrtSessionLike;
      cachedSessions.set(sessionKey, session);
    }
  }

  options.onProgress?.({
    phase: 'inferring',
    message: 'Extrayendo curva de pitch continua f0(t) con SwiftF0…',
    progress: 65
  });

  const audioInputName =
    session.inputNames.find((name) => /audio|wav|signal/i.test(name)) ||
    session.inputNames[0] ||
    'audio';
  const feeds: Record<string, unknown> = {
    [audioInputName]: createTensor(audio16k, [1, audio16k.length])
  };
  const fminInputName = session.inputNames.find((name) => name.toLowerCase() === 'fmin');
  if (fminInputName) {
    const fminVal = Number.isFinite(options.fminHz) ? (options.fminHz as number) : SWIFTF0_MIN_HZ;
    feeds[fminInputName] = createTensor(new Float32Array([fminVal]), []);
  }
  const fmaxInputName = session.inputNames.find((name) => name.toLowerCase() === 'fmax');
  if (fmaxInputName) {
    const fmaxVal = Number.isFinite(options.fmaxHz) ? (options.fmaxHz as number) : SWIFTF0_MAX_HZ;
    feeds[fmaxInputName] = createTensor(new Float32Array([fmaxVal]), []);
  }
  const outputs = await session.run(feeds);
  const { pitchHz, confidence } = resolveSwiftF0OutputTensors(session.outputNames, outputs);
  const numFrames = Math.min(pitchHz.length, confidence.length);
  const timesSec = buildSwiftF0Timestamps(numFrames);

  options.onProgress?.({
    phase: 'done',
    message: `Curva f0(t) lista (${numFrames} fotogramas).`,
    progress: 100
  });

  return {
    timesSec,
    pitchHz: pitchHz.subarray(0, numFrames),
    confidence: confidence.subarray(0, numFrames),
    sampleRate: SWIFTF0_SAMPLE_RATE,
    frameRateHz: SWIFTF0_FRAME_RATE_HZ,
    modelCached
  };
}
