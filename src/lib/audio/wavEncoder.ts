/**
 * Audio fragment slicing & PCM 16-bit WAV encoding utilities.
 * Works both in Browser (Web Audio API AudioBuffer + File) and Node tests (raw sample arrays).
 */
import { decodeAudioArrayBufferWithFallback } from './aiffDecoder';

export interface WavSliceOptions {
  /** Fragment start in seconds (default 0) */
  startSec?: number;
  /** Fragment end in seconds (default full buffer duration) */
  endSec?: number;
  /** Target output sample rate in Hz (default 22050 for compact fast upload & clear guitar bandwidth) */
  targetSampleRate?: number;
  /** Apply mild guitar-range bandpass emphasis (100Hz - 3600Hz) for mixed tracks */
  guitarBandFilter?: boolean;
  /** Output WAV filename */
  filename?: string;
}

export interface SlicedWavResult {
  file: File;
  wavBytes: Uint8Array;
  samples: Float32Array;
  sampleRate: number;
  startSec: number;
  endSec: number;
  durationSec: number;
}

/**
 * Downmixes an AudioBuffer (or channel slice) to mono, extracts [startSec, endSec],
 * and optionally resamples linearly to targetSampleRate.
 */
export function extractAudioFragmentSamples(
  audioBuffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>,
  options: {
    startSec?: number;
    endSec?: number;
    targetSampleRate?: number;
  } = {}
): { samples: Float32Array; sampleRate: number; startSec: number; endSec: number } {
  const srcRate = audioBuffer.sampleRate || 44100;
  const totalDuration = audioBuffer.length / srcRate;
  const clampedStart = Math.max(0, Math.min(totalDuration, options.startSec ?? 0));
  const rawEnd = options.endSec ?? totalDuration;
  const clampedEnd = Math.max(clampedStart + 0.05, Math.min(totalDuration, rawEnd));

  const startIdx = Math.max(0, Math.floor(clampedStart * srcRate));
  const endIdx = Math.min(audioBuffer.length, Math.max(startIdx + 1, Math.floor(clampedEnd * srcRate)));
  const sliceLen = endIdx - startIdx;

  const numChannels = Math.max(1, audioBuffer.numberOfChannels);
  const monoSlice = new Float32Array(sliceLen);

  if (numChannels === 1) {
    const ch0 = audioBuffer.getChannelData(0);
    monoSlice.set(ch0.subarray(startIdx, endIdx));
  } else {
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.getChannelData(1);
    for (let i = 0; i < sliceLen; i++) {
      monoSlice[i] = (ch0[startIdx + i] + ch1[startIdx + i]) * 0.5;
    }
  }

  const targetRate =
    options.targetSampleRate && options.targetSampleRate > 0 && options.targetSampleRate < srcRate
      ? Math.round(options.targetSampleRate)
      : srcRate;

  const finalSamples = targetRate === srcRate ? monoSlice : resampleMonoLinear(monoSlice, srcRate, targetRate);

  return {
    samples: finalSamples,
    sampleRate: targetRate,
    startSec: Number(clampedStart.toFixed(3)),
    endSec: Number(Math.min(totalDuration, clampedEnd).toFixed(3))
  };
}

/**
 * Simple linear resampler for mono Float32Array PCM buffers.
 */
export function resampleMonoLinear(
  input: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (fromRate <= 0 || toRate <= 0 || fromRate === toRate || input.length === 0) {
    return input;
  }
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(input.length - 1, idx0 + 1);
    const frac = srcPos - idx0;
    output[i] = input[idx0] * (1 - frac) + input[idx1] * frac;
  }

  return output;
}

/**
 * Applies a lightweight zero-dependency first-order high-pass + low-pass filter
 * focusing on guitar fundamentals & harmonics (~85 Hz to ~3600 Hz) and attenuating sub-bass kick/rumble.
 */
export function applyGuitarFocusBandFilter(samples: Float32Array, sampleRate: number): Float32Array {
  if (samples.length === 0 || sampleRate <= 0) return samples;
  const out = new Float32Array(samples.length);

  // 1st-order HPF around 85 Hz
  const dt = 1 / sampleRate;
  const rcHigh = 1 / (2 * Math.PI * 85);
  const alphaHigh = rcHigh / (rcHigh + dt);

  // 1st-order LPF around 3600 Hz
  const rcLow = 1 / (2 * Math.PI * 3600);
  const alphaLow = dt / (rcLow + dt);

  let prevX = samples[0];
  let prevHp = 0;
  let prevLp = 0;

  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const hp = alphaHigh * (prevHp + x - prevX);
    prevX = x;
    prevHp = hp;

    const lp = prevLp + alphaLow * (hp - prevLp);
    prevLp = lp;
    out[i] = lp;
  }

  return out;
}

/**
 * Encodes a mono Float32Array [-1..1] into a standard 44-byte RIFF WAVE PCM 16-bit byte array.
 */
export function encodeMonoPcm16Wav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const bytesPerSample = 2;
  const dataSize = numSamples * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, Math.round(sampleRate), true);
  view.setUint32(28, Math.round(sampleRate) * bytesPerSample, true); // Byte rate
  view.setUint16(32, bytesPerSample, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * Slices an AudioBuffer fragment into a compact mono WAV File ready for local DSP or server upload.
 */
export function sliceAudioBufferToWavFile(
  audioBuffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>,
  options: WavSliceOptions = {}
): SlicedWavResult {
  const extracted = extractAudioFragmentSamples(audioBuffer, {
    startSec: options.startSec,
    endSec: options.endSec,
    targetSampleRate: options.targetSampleRate ?? 22050
  });

  const processedSamples = options.guitarBandFilter
    ? applyGuitarFocusBandFilter(extracted.samples, extracted.sampleRate)
    : extracted.samples;

  const wavBytes = encodeMonoPcm16Wav(processedSamples, extracted.sampleRate);
  const safeName = (options.filename || 'fragmento-guitarra.wav').replace(/\.[^/.]+$/, '') + '.wav';
  const arrayCopy = new Uint8Array(wavBytes.byteLength);
  arrayCopy.set(wavBytes);
  const file = new File([arrayCopy], safeName, { type: 'audio/wav' });

  return {
    file,
    wavBytes,
    samples: processedSamples,
    sampleRate: extracted.sampleRate,
    startSec: extracted.startSec,
    endSec: extracted.endSec,
    durationSec: Number((extracted.endSec - extracted.startSec).toFixed(3))
  };
}

/**
 * Decodes an uploaded or active audio File/Blob into a Web Audio AudioBuffer in the browser.
 */
export async function decodeAudioFileToBuffer(file: Blob): Promise<AudioBuffer> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API no está disponible en este navegador.');
  }
  const arrayBuffer = await file.arrayBuffer();
  const ctx = new AudioCtx();
  try {
    return await decodeAudioArrayBufferWithFallback(ctx, arrayBuffer);
  } finally {
    await ctx.close().catch(() => {});
  }
}
