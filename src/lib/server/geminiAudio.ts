import fs from 'fs';
import { GoogleGenAI, FileState, createPartFromUri, type Part } from '@google/genai';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  ALLOWED_AUDIO_MIMES,
  MAX_AUDIO_FILE_BYTES,
  normalizeAudioMimeType
} from '../audio/audioFormats';

export const DEFAULT_GEMINI_AUDIO_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_INLINE_AUDIO_LIMIT_BYTES = 12 * 1024 * 1024; // 12 MB (~16 MB after base64, safely under 20 MB inline limit)
export const MAX_AUDIO_UPLOAD_BYTES = MAX_AUDIO_FILE_BYTES; // 200 MB server upload limit (supports lossless WAV/AIFF/FLAC)

export { ALLOWED_AUDIO_EXTENSIONS, ALLOWED_AUDIO_MIMES, normalizeAudioMimeType };

const GEMINI_MODEL_ALIAS_MAP: Record<string, string> = {
  flash: 'gemini-4-hydrogen',
  'gemini flash': 'gemini-4-hydrogen',
  'gemini 4 flash': 'gemini-4-hydrogen',
  hydrogen: 'gemini-4-hydrogen',
  'gemini hydrogen': 'gemini-4-hydrogen',
  'gemini 4 hydrogen': 'gemini-4-hydrogen',
  lite: 'gemini-3.5-flash-lite',
  'flash lite': 'gemini-3.5-flash-lite',
  'gemini lite': 'gemini-3.5-flash-lite',
  'gemini 3.5 flash lite': 'gemini-3.5-flash-lite',
  pro: 'gemini-4-neon',
  'gemini 4': 'gemini-4-neon',
  neon: 'gemini-4-neon',
  'gemini neon': 'gemini-4-neon',
  'gemini 4 neon': 'gemini-4-neon',
  carbon: 'gemini-4-carbon',
  'gemini carbon': 'gemini-4-carbon',
  'gemini 4 carbon': 'gemini-4-carbon',
  argon: 'gemini-4-argon',
  'gemini argon': 'gemini-4-argon',
  'gemini 4 argon': 'gemini-4-argon',
  transcribe: 'gemini-3.5-transcribe',
  'gemini transcribe': 'gemini-3.5-transcribe'
};

const DEPRECATED_GEMINI_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'lyria-realtime-exp'
]);

export function normalizeGeminiModelAlias(
  rawModel?: string,
  fallback: string = DEFAULT_GEMINI_AUDIO_MODEL
): string {
  const trimmed = (rawModel || '').trim();
  if (!trimmed) {
    return fallback;
  }

  const normalizedKey = trimmed.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const hyphenKey = trimmed.toLowerCase().replace(/\s+/g, '-');

  if (DEPRECATED_GEMINI_MODELS.has(hyphenKey)) {
    return fallback;
  }

  if (GEMINI_MODEL_ALIAS_MAP[normalizedKey]) {
    return GEMINI_MODEL_ALIAS_MAP[normalizedKey];
  }

  return trimmed;
}

export function resolveGeminiAudioModel(env: NodeJS.ProcessEnv = process.env): string {
  return normalizeGeminiModelAlias(env.GEMINI_AUDIO_MODEL, DEFAULT_GEMINI_AUDIO_MODEL);
}

export function resolveGeminiTranscribeModel(env: NodeJS.ProcessEnv = process.env): string {
  return normalizeGeminiModelAlias(
    env.GEMINI_TRANSCRIBE_MODEL || env.GEMINI_AUDIO_MODEL,
    DEFAULT_GEMINI_AUDIO_MODEL
  );
}

export function resolveInlineAudioLimitBytes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.GEMINI_INLINE_AUDIO_LIMIT_BYTES);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  return DEFAULT_INLINE_AUDIO_LIMIT_BYTES;
}

export interface AudioPartSource {
  filePath?: string;
  buffer?: Buffer;
  sizeBytes: number;
  mimeType: string;
  filename: string;
}

export interface PreparedGeminiAudioPart {
  part: Part;
  transport: 'inline' | 'files_api';
  uploadedFileName?: string;
  cleanup: () => Promise<void>;
}

export interface GeminiFilesClientLike {
  files: {
    upload: (params: {
      file: string | Blob;
      config?: { mimeType?: string; displayName?: string };
    }) => Promise<{ name?: string; uri?: string; mimeType?: string; state?: string }>;
    get: (params: {
      name: string;
    }) => Promise<{ name?: string; uri?: string; mimeType?: string; state?: string }>;
    delete: (params: { name: string }) => Promise<unknown>;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Prepares an audio Part for Gemini generateContent:
 * - Files <= inlineLimitBytes are sent as inlineData.
 * - Larger files are uploaded via Gemini Files API (`ai.files.upload`) and deleted in cleanup().
 */
export async function prepareGeminiAudioPart(
  ai: GeminiFilesClientLike | GoogleGenAI,
  source: AudioPartSource,
  options?: {
    inlineLimitBytes?: number;
    pollIntervalMs?: number;
    maxPollAttempts?: number;
  }
): Promise<PreparedGeminiAudioPart> {
  const inlineLimitBytes = options?.inlineLimitBytes ?? resolveInlineAudioLimitBytes();
  const pollIntervalMs = options?.pollIntervalMs ?? 1000;
  const maxPollAttempts = options?.maxPollAttempts ?? 60;

  if (source.sizeBytes > inlineLimitBytes) {
    const uploadTarget: string | Blob = source.filePath
      ? source.filePath
      : new Blob([new Uint8Array(source.buffer || Buffer.alloc(0))], { type: source.mimeType });

    let uploaded = await ai.files.upload({
      file: uploadTarget,
      config: {
        mimeType: source.mimeType,
        displayName: source.filename
      }
    });

    const remoteName = uploaded.name;
    let attempts = 0;
    while (uploaded.state === FileState.PROCESSING && remoteName && attempts < maxPollAttempts) {
      attempts += 1;
      await sleep(pollIntervalMs);
      uploaded = await ai.files.get({ name: remoteName });
    }

    if (uploaded.state === FileState.FAILED) {
      if (remoteName) {
        await ai.files.delete({ name: remoteName }).catch(() => {});
      }
      throw new Error('Gemini Files API no pudo procesar el archivo de audio.');
    }

    if (uploaded.state === FileState.PROCESSING) {
      if (remoteName) {
        await ai.files.delete({ name: remoteName }).catch(() => {});
      }
      throw new Error('Tiempo de espera agotado procesando el audio en Gemini Files API.');
    }

    if (!uploaded.uri) {
      if (remoteName) {
        await ai.files.delete({ name: remoteName }).catch(() => {});
      }
      throw new Error('Gemini Files API no devolvió una URI válida para el archivo subido.');
    }

    return {
      part: createPartFromUri(uploaded.uri, uploaded.mimeType || source.mimeType),
      transport: 'files_api',
      uploadedFileName: remoteName,
      cleanup: async () => {
        if (remoteName) {
          await ai.files.delete({ name: remoteName }).catch(() => {});
        }
      }
    };
  }

  const audioBuffer = source.buffer ?? (source.filePath ? await fs.promises.readFile(source.filePath) : Buffer.alloc(0));
  if (audioBuffer.length === 0) {
    throw new Error('No se recibieron datos de audio válidos.');
  }

  return {
    part: {
      inlineData: {
        mimeType: source.mimeType,
        data: audioBuffer.toString('base64')
      }
    },
    transport: 'inline',
    cleanup: async () => {}
  };
}

export interface GeminiInteractionAudioContent {
  type: 'audio';
  mime_type: string;
  data?: string;
  uri?: string;
}

export interface PreparedGeminiInteractionAudio {
  content: GeminiInteractionAudioContent;
  transport: 'inline' | 'files_api';
  uploadedFileName?: string;
  cleanup: () => Promise<void>;
}

/**
 * Prepares an `AudioContent` block compatible with `ai.interactions.create()`.
 */
export async function prepareGeminiInteractionAudioContent(
  ai: GeminiFilesClientLike | GoogleGenAI,
  source: AudioPartSource,
  options?: {
    inlineLimitBytes?: number;
    pollIntervalMs?: number;
    maxPollAttempts?: number;
  }
): Promise<PreparedGeminiInteractionAudio> {
  const prepared = await prepareGeminiAudioPart(ai, source, options);

  if (prepared.transport === 'files_api' && 'fileData' in prepared.part && prepared.part.fileData) {
    return {
      content: {
        type: 'audio',
        mime_type: prepared.part.fileData.mimeType || source.mimeType,
        uri: prepared.part.fileData.fileUri
      },
      transport: prepared.transport,
      uploadedFileName: prepared.uploadedFileName,
      cleanup: prepared.cleanup
    };
  }

  const inlineData = 'inlineData' in prepared.part ? prepared.part.inlineData : undefined;
  return {
    content: {
      type: 'audio',
      mime_type: inlineData?.mimeType || source.mimeType,
      data: inlineData?.data
    },
    transport: prepared.transport,
    uploadedFileName: prepared.uploadedFileName,
    cleanup: prepared.cleanup
  };
}

