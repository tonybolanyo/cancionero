import { SyncedLyricLine } from './lyrics';

export type LocalTranscriptionDevice = 'webgpu' | 'wasm';

export type WhisperModelProfileId = 'tiny' | 'base' | 'small';

export type WhisperModelId =
  | 'Xenova/whisper-tiny'
  | 'Xenova/whisper-base'
  | 'Xenova/whisper-small';

export interface WhisperModelProfile {
  id: WhisperModelProfileId;
  modelId: WhisperModelId;
  label: string;
  modelTag: string;
  approxSize: string;
  description: string;
  recommended?: boolean;
}

export const WHISPER_MODEL_PROFILES: Record<WhisperModelProfileId, WhisperModelProfile> = {
  tiny: {
    id: 'tiny',
    modelId: 'Xenova/whisper-tiny',
    label: 'Rápido',
    modelTag: 'tiny',
    approxSize: '~75 MB',
    description: 'Descarga ligera e inferencia ágil para bocetos rápidos.'
  },
  base: {
    id: 'base',
    modelId: 'Xenova/whisper-base',
    label: 'Equilibrado',
    modelTag: 'base',
    approxSize: '~145 MB',
    description: 'Equilibrio recomendado para voz cantada en español.',
    recommended: true
  },
  small: {
    id: 'small',
    modelId: 'Xenova/whisper-small',
    label: 'Preciso',
    modelTag: 'small',
    approxSize: '~470 MB',
    description: 'Máxima precisión en español y frases con instrumentación densa.'
  }
};

export function resolveWhisperModelId(options?: {
  model?: string;
  profile?: WhisperModelProfileId;
}): string {
  const explicit = options?.model?.trim();
  if (explicit) return explicit;
  if (options?.profile && WHISPER_MODEL_PROFILES[options.profile]) {
    return WHISPER_MODEL_PROFILES[options.profile].modelId;
  }
  return WHISPER_MODEL_PROFILES.base.modelId;
}

export type TranscriptionProgressPhase =
  | 'loading-model'
  | 'downloading-model'
  | 'processing-audio'
  | 'extracting-timestamps';

export interface TranscriptionProgressInfo {
  phase: TranscriptionProgressPhase;
  message: string;
  progress?: number;
  loadedBytes?: number;
  totalBytes?: number;
  file?: string;
  chunksCompleted?: number;
  totalChunks?: number;
  partialText?: string;
}

export interface TranscriptionSegment {
  start: number;
  end: number;
  text: string;
}

export interface LyricsTranscriptionResult {
  text: string;
  segments: TranscriptionSegment[];
  lines: SyncedLyricLine[];
  engine: 'local_whisper' | 'backend';
  device?: LocalTranscriptionDevice;
  model?: string;
}

export interface LocalTranscriptionSupport {
  hasWebGpu: boolean;
  hasWasm?: boolean;
  canRunLocal: boolean;
  recommendedDevice?: LocalTranscriptionDevice;
  reason?: string;
}

export interface LocalTranscriptionOptions {
  model?: string;
  profile?: WhisperModelProfileId;
  language?: string;
  chunkLengthSeconds?: number;
  strideLengthSeconds?: number;
  allowWasmFallback?: boolean;
  signal?: AbortSignal;
}
