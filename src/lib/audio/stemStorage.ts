import type { StemBuffers, StemName } from './stemRouter';
import { IndexedDbStore } from '../../services/indexedDbStore';
import { decodeAudioBuffer } from './tempo';
import { extractMonoChannelData } from './bufferUtils';

export const CORE_STEM_NAMES: readonly StemName[] = ['vocals', 'bass', 'drums', 'other'] as const;

export const STEM_NAMES: readonly StemName[] = [
  'vocals',
  'bass',
  'drums',
  'other',
  'guitar',
  'piano'
] as const;

export const STEM_LABELS_ES: Record<StemName, string> = {
  vocals: 'Voz',
  bass: 'Bajo',
  drums: 'Batería',
  other: 'Resto / Armonía',
  guitar: 'Guitarra',
  piano: 'Piano / Teclados'
};

export const STEM_MODEL_CACHE_NAME = 'cancionero-stem-models-v1';

/** Standard Demucs 4-stem output tensor order along axis 1. */
export const DEMUCS_OUTPUT_ORDER: readonly StemName[] = ['drums', 'bass', 'other', 'vocals'] as const;

/** Standard HTDemucs 6-stem output tensor order along axis 1 (`htdemucs_6s`). */
export const DEMUCS_6S_OUTPUT_ORDER: readonly StemName[] = [
  'drums',
  'bass',
  'other',
  'vocals',
  'guitar',
  'piano'
] as const;

/** Verified public ONNX mirrors for `htdemucs_6s` (downloaded on demand into Cache Storage). */
export const HTDEMUCS_6S_MODEL_URLS = [
  'https://huggingface.co/Acapellas/htdemucs-6s-onnx/resolve/main/htdemucs_6s.onnx',
  'https://huggingface.co/StemSplitio/htdemucs-6s-onnx/resolve/main/htdemucs_6s.onnx'
] as const;

export interface StoredStemEntry {
  stem: StemName;
  storageKey: string;
  blob: Blob;
  mimeType: string;
  fileName: string;
  createdAt: string;
}

export interface DecodedStemSet {
  buffers: StemBuffers;
  stereoByStem: Partial<Record<StemName, { left: Float32Array; right: Float32Array }>>;
  sampleRate: number;
  durations: Partial<Record<StemName, number>>;
  fileNames: Partial<Record<StemName, string>>;
}

export interface StemChunkPlan {
  startSample: number;
  endSample: number;
  validLength: number;
}

export function buildStemStorageKey(scopeId: string, stem: StemName): string {
  const safeScope = String(scopeId || 'default')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96);
  return `stem__${safeScope || 'default'}__${stem}`;
}

export function validateStemModelUrl(rawUrl: string): { valid: boolean; normalizedUrl?: string; reason?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'Introduce una URL válida de un modelo .onnx o selecciona un archivo local.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { valid: false, reason: 'Solo se permiten URLs http:// o https://.' };
    }
    return { valid: true, normalizedUrl: parsed.toString() };
  } catch {
    return { valid: false, reason: 'Formato de URL inválido.' };
  }
}

/**
 * Saves an imported or locally separated stem audio Blob into IndexedDB.
 */
export async function saveLocalStemBlob(
  scopeId: string,
  stem: StemName,
  blob: Blob,
  meta?: { mimeType?: string; fileName?: string }
): Promise<StoredStemEntry> {
  const storageKey = buildStemStorageKey(scopeId, stem);
  const mimeType = meta?.mimeType || blob.type || 'audio/wav';
  const fileName = meta?.fileName || `${stem}.wav`;
  await IndexedDbStore.putAudioBlob(storageKey, blob, { mimeType, fileName });
  return {
    stem,
    storageKey,
    blob,
    mimeType,
    fileName,
    createdAt: new Date().toISOString()
  };
}

/**
 * Loads all locally saved stems for a song/take scope from IndexedDB.
 */
export async function loadLocalStemRecords(scopeId: string): Promise<Partial<Record<StemName, StoredStemEntry>>> {
  const out: Partial<Record<StemName, StoredStemEntry>> = {};
  if (!IndexedDbStore.isAvailable()) return out;

  await Promise.all(
    STEM_NAMES.map(async (stem) => {
      const storageKey = buildStemStorageKey(scopeId, stem);
      try {
        const rec = await IndexedDbStore.getAudioBlob(storageKey);
        if (rec?.blob) {
          out[stem] = {
            stem,
            storageKey,
            blob: rec.blob,
            mimeType: rec.mimeType,
            fileName: rec.fileName,
            createdAt: rec.createdAt
          };
        }
      } catch {
        // ignore missing or unreadable blob
      }
    })
  );

  return out;
}

/**
 * Loads a single locally saved stem (e.g. isolated `guitar`) from IndexedDB.
 */
export async function loadLocalStemBlob(
  scopeId: string,
  stem: StemName
): Promise<StoredStemEntry | null> {
  if (!IndexedDbStore.isAvailable()) return null;
  const storageKey = buildStemStorageKey(scopeId, stem);
  try {
    const rec = await IndexedDbStore.getAudioBlob(storageKey);
    if (!rec?.blob) return null;
    return {
      stem,
      storageKey,
      blob: rec.blob,
      mimeType: rec.mimeType,
      fileName: rec.fileName,
      createdAt: rec.createdAt
    };
  } catch {
    return null;
  }
}

export async function deleteLocalStem(scopeId: string, stem: StemName): Promise<void> {
  const storageKey = buildStemStorageKey(scopeId, stem);
  await IndexedDbStore.deleteAudioBlob(storageKey);
}

export async function clearLocalStems(scopeId: string): Promise<void> {
  await Promise.all(STEM_NAMES.map((stem) => deleteLocalStem(scopeId, stem)));
}

/**
 * Decodes stored stem Blobs into mono Float32Arrays (for analysis routing) and stereo pairs.
 */
export async function decodeLocalStemRecords(
  records: Partial<Record<StemName, StoredStemEntry>>
): Promise<DecodedStemSet> {
  const buffers: StemBuffers = {};
  const stereoByStem: Partial<Record<StemName, { left: Float32Array; right: Float32Array }>> = {};
  const durations: Partial<Record<StemName, number>> = {};
  const fileNames: Partial<Record<StemName, string>> = {};
  let commonSampleRate = 44100;

  for (const stem of STEM_NAMES) {
    const entry = records[stem];
    if (!entry) continue;
    const file = new File([entry.blob], entry.fileName, { type: entry.mimeType || 'audio/wav' });
    const { audioBuffer, audioContext } = await decodeAudioBuffer(file);
    try {
      commonSampleRate = audioBuffer.sampleRate;
      const mono = extractMonoChannelData(audioBuffer);
      const left = new Float32Array(audioBuffer.getChannelData(0));
      const right =
        audioBuffer.numberOfChannels > 1
          ? new Float32Array(audioBuffer.getChannelData(1))
          : new Float32Array(left);

      buffers[stem] = mono;
      stereoByStem[stem] = { left, right };
      durations[stem] = audioBuffer.duration;
      fileNames[stem] = entry.fileName;
    } finally {
      if (audioContext.state !== 'closed') {
        try {
          await audioContext.close();
        } catch {
          // ignore close error
        }
      }
    }
  }

  return { buffers, stereoByStem, sampleRate: commonSampleRate, durations, fileNames };
}

/**
 * Builds an in-memory Web Audio `AudioBuffer` from a mono `Float32Array` so stem signals
 * can feed directly into existing beat/key/chord analyzers without extra re-decoding.
 */
export function createAudioBufferFromMono(
  mono: Float32Array,
  sampleRate: number
): AudioBuffer {
  if (typeof AudioBuffer !== 'undefined') {
    const buf = new AudioBuffer({
      length: Math.max(1, mono.length),
      numberOfChannels: 1,
      sampleRate: Math.max(8000, Math.round(sampleRate))
    });
    buf.getChannelData(0).set(mono);
    return buf;
  }
  const Ctx = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
    || (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) {
    throw new Error('Web Audio API no disponible para construir el buffer del stem.');
  }
  const ctx = new Ctx();
  const buf = ctx.createBuffer(1, Math.max(1, mono.length), Math.max(8000, Math.round(sampleRate)));
  buf.getChannelData(0).set(mono);
  void ctx.close().catch(() => {});
  return buf;
}

/**
 * Encodes mono or stereo Float32Array PCM samples into a downloadable/playable 16-bit WAV Blob.
 */
export function encodeAudioToWavBlob(
  left: Float32Array,
  right: Float32Array | null | undefined,
  sampleRate: number
): Blob {
  const numChannels = right && right.length > 0 ? 2 : 1;
  const numFrames = numChannels === 2 ? Math.min(left.length, right!.length) : left.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = Math.round(sampleRate) * blockAlign;
  const dataSize = numFrames * blockAlign;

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
  view.setUint16(22, numChannels, true);
  view.setUint32(24, Math.round(sampleRate), true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const sl = Math.max(-1, Math.min(1, left[i]));
    view.setInt16(offset, sl < 0 ? Math.round(sl * 32768) : Math.round(sl * 32767), true);
    offset += 2;
    if (numChannels === 2) {
      const sr = Math.max(-1, Math.min(1, right![i]));
      view.setInt16(offset, sr < 0 ? Math.round(sr * 32768) : Math.round(sr * 32767), true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Linear resampler for matching audio tracks to an ONNX stem model's native sample rate (e.g. 44100 Hz).
 */
export function resampleLinear(
  input: Float32Array,
  sourceRate: number,
  targetRate: number
): Float32Array {
  if (!Number.isFinite(sourceRate) || sourceRate <= 0 || !Number.isFinite(targetRate) || targetRate <= 0) {
    throw new Error('Frecuencia de muestreo inválida para remuestreo.');
  }
  if (Math.round(sourceRate) === Math.round(targetRate) || input.length === 0) {
    return new Float32Array(input);
  }
  const ratio = sourceRate / targetRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  const last = input.length - 1;
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const i0 = Math.min(last, Math.floor(pos));
    const i1 = Math.min(last, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

/**
 * Creates a symmetric triangular window used for smooth overlap-add stem stitching.
 */
export function createTriangularWindow(length: number): Float32Array {
  const win = new Float32Array(Math.max(1, length));
  if (length <= 1) {
    win[0] = 1;
    return win;
  }
  const half = (length - 1) / 2;
  for (let i = 0; i < length; i++) {
    // Tiny positive floor prevents zero-weight division on exact outer boundaries
    win[i] = Math.max(1e-3, 1 - Math.abs(i - half) / half);
  }
  return win;
}

/**
 * Plans overlapping audio chunks for bounded-memory ONNX inference.
 */
export function buildStemChunkPlan(
  totalSamples: number,
  chunkSamples: number,
  overlapSamples: number
): StemChunkPlan[] {
  if (totalSamples <= 0 || chunkSamples <= 0) return [];
  const safeOverlap = Math.max(0, Math.min(overlapSamples, Math.floor(chunkSamples / 2)));
  const stride = Math.max(1, chunkSamples - safeOverlap);

  if (totalSamples <= chunkSamples) {
    return [{ startSample: 0, endSample: chunkSamples, validLength: totalSamples }];
  }

  const chunks: StemChunkPlan[] = [];
  for (let start = 0; start < totalSamples; start += stride) {
    const end = start + chunkSamples;
    const validLength = Math.min(chunkSamples, totalSamples - start);
    chunks.push({ startSample: start, endSample: end, validLength });
    if (start + chunkSamples >= totalSamples) break;
  }
  return chunks;
}

export interface RawOnnxTensorLike {
  data: Float32Array | number[];
  dims: readonly number[];
}

export type UnpackedStereoStems = Partial<Record<StemName, { left: Float32Array; right: Float32Array }>>;

/**
 * Unpacks ONNX stem separation outputs into stereo `{ left, right }` arrays per stem.
 * Supports both 4-stem (`htdemucs`) and 6-stem (`htdemucs_6s`) layouts:
 *  - Named outputs (`drums`, `bass`, `other`, `vocals`, optional `guitar`, `piano`)
 *  - Combined Demucs 4D tensor `[batch, 4|6, 2, samples]`
 *  - Combined Demucs 3D tensor `[4|6, 2, samples]` or mono `[1, 4|6, samples]`
 */
export function unpackOnnxStemOutput(
  outputs: Record<string, RawOnnxTensorLike>,
  expectedSamples: number
): UnpackedStereoStems {
  const createEmpty = (order: readonly StemName[]): UnpackedStereoStems => {
    const map: UnpackedStereoStems = {};
    for (const stem of order) {
      map[stem] = {
        left: new Float32Array(expectedSamples),
        right: new Float32Array(expectedSamples)
      };
    }
    return map;
  };

  const keys = Object.keys(outputs);
  if (keys.length === 0) {
    throw new Error('El modelo ONNX no devolvió ningún tensor de salida.');
  }

  // Case A: separate named outputs matching 6-stem or 4-stem Demucs
  const lowerMap = new Map(keys.map((k) => [k.toLowerCase(), k]));
  const hasAll6Named = DEMUCS_6S_OUTPUT_ORDER.every((s) => lowerMap.has(s));
  const hasAll4Named = DEMUCS_OUTPUT_ORDER.every((s) => lowerMap.has(s));
  if (hasAll6Named || hasAll4Named) {
    const order = hasAll6Named ? DEMUCS_6S_OUTPUT_ORDER : DEMUCS_OUTPUT_ORDER;
    const out = createEmpty(order);
    for (const stem of order) {
      const t = outputs[lowerMap.get(stem)!];
      const d = t.dims;
      const samples = Math.min(expectedSamples, d[d.length - 1] ?? expectedSamples);
      const isStereo = d.length >= 2 && d[d.length - 2] === 2;
      const dst = out[stem]!;
      for (let i = 0; i < samples; i++) {
        dst.left[i] = t.data[i];
        dst.right[i] = isStereo ? t.data[samples + i] : t.data[i];
      }
    }
    return out;
  }

  // Case B: single stacked tensor (use first output)
  const first = outputs[keys[0]];
  const dims = first.dims;
  const data = first.data;

  // [batch, 4|6, 2, samples]
  if (dims.length === 4 && dims[1] >= 4 && dims[2] >= 2) {
    const stemCount = dims[1] >= 6 ? 6 : 4;
    const order = stemCount === 6 ? DEMUCS_6S_OUTPUT_ORDER : DEMUCS_OUTPUT_ORDER;
    const out = createEmpty(order);
    const ch = dims[2];
    const tSamples = dims[3];
    const copyLen = Math.min(expectedSamples, tSamples);
    for (let sIdx = 0; sIdx < stemCount; sIdx++) {
      const stem = order[sIdx];
      const dst = out[stem]!;
      const leftOff = sIdx * ch * tSamples;
      const rightOff = leftOff + tSamples;
      for (let i = 0; i < copyLen; i++) {
        dst.left[i] = data[leftOff + i];
        dst.right[i] = data[rightOff + i];
      }
    }
    return out;
  }

  // [4|6, 2, samples]
  if (dims.length === 3 && dims[0] >= 4 && dims[1] >= 2) {
    const stemCount = dims[0] >= 6 ? 6 : 4;
    const order = stemCount === 6 ? DEMUCS_6S_OUTPUT_ORDER : DEMUCS_OUTPUT_ORDER;
    const out = createEmpty(order);
    const ch = dims[1];
    const tSamples = dims[2];
    const copyLen = Math.min(expectedSamples, tSamples);
    for (let sIdx = 0; sIdx < stemCount; sIdx++) {
      const stem = order[sIdx];
      const dst = out[stem]!;
      const leftOff = sIdx * ch * tSamples;
      const rightOff = leftOff + tSamples;
      for (let i = 0; i < copyLen; i++) {
        dst.left[i] = data[leftOff + i];
        dst.right[i] = data[rightOff + i];
      }
    }
    return out;
  }

  // [1, 4|6, samples] (mono per stem)
  if (dims.length === 3 && dims[0] === 1 && dims[1] >= 4) {
    const stemCount = dims[1] >= 6 ? 6 : 4;
    const order = stemCount === 6 ? DEMUCS_6S_OUTPUT_ORDER : DEMUCS_OUTPUT_ORDER;
    const out = createEmpty(order);
    const tSamples = dims[2];
    const copyLen = Math.min(expectedSamples, tSamples);
    for (let sIdx = 0; sIdx < stemCount; sIdx++) {
      const stem = order[sIdx];
      const dst = out[stem]!;
      const off = sIdx * tSamples;
      for (let i = 0; i < copyLen; i++) {
        const v = data[off + i];
        dst.left[i] = v;
        dst.right[i] = v;
      }
    }
    return out;
  }

  throw new Error(
    `Forma de salida ONNX no compatible: [${dims.join(', ')}]. Se esperaba [1, 4|6, 2, muestras], [4|6, 2, muestras], [1, 4|6, muestras] o salidas nombradas drums/bass/other/vocals(/guitar/piano).`
  );
}
