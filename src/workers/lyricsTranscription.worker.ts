import type {
  AutomaticSpeechRecognitionOutput,
  AutomaticSpeechRecognitionPipeline
} from '@huggingface/transformers';
import type {
  LocalTranscriptionDevice,
  TranscriptionProgressPhase,
  TranscriptionSegment
} from '../types/transcription';

export interface LocalTranscriptionWorkerRequest {
  id: string;
  type: 'transcribe';
  payload: {
    audioData: Float32Array;
    sampleRate: number;
    model: string;
    language?: string;
    chunkLengthSeconds: number;
    strideLengthSeconds: number;
    allowWasmFallback: boolean;
  };
}

export interface LocalCapabilitiesWorkerRequest {
  id: string;
  type: 'capabilities';
}

export interface LocalTranscriptionProgressUpdate {
  id: string;
  type: 'progress';
  status: TranscriptionProgressPhase;
  message: string;
  progress?: number;
  loadedBytes?: number;
  totalBytes?: number;
  file?: string;
  chunksCompleted?: number;
  totalChunks?: number;
  partialText?: string;
}

export interface LocalDisposeWorkerRequest {
  id: string;
  type: 'dispose';
}

export type LyricsTranscriptionWorkerRequest =
  | LocalTranscriptionWorkerRequest
  | LocalCapabilitiesWorkerRequest
  | LocalDisposeWorkerRequest;

export interface LyricsTranscriptionWorkerSuccess {
  id: string;
  success: true;
  type: 'capabilities' | 'transcribe' | 'dispose';
  capabilities?: {
    hasWebGpu: boolean;
    hasWasm: boolean;
  };
  result?: {
    text: string;
    segments: TranscriptionSegment[];
    model: string;
    device: LocalTranscriptionDevice;
  };
}

export interface LyricsTranscriptionWorkerError {
  id: string;
  success: false;
  type: 'error';
  error: string;
}

export type LyricsTranscriptionWorkerResponse =
  | LyricsTranscriptionWorkerSuccess
  | LyricsTranscriptionWorkerError
  | LocalTranscriptionProgressUpdate;

type TransformersModule = typeof import('@huggingface/transformers');
type PipelineFactory = TransformersModule['pipeline'];
type PipelineEnv = TransformersModule['env'];
type WhisperTextStreamerCtor = TransformersModule['WhisperTextStreamer'];

interface TransformersProgressEvent {
  status?: string;
  name?: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
  task?: string;
  model?: string;
}

let pipelineFactory: PipelineFactory | null = null;
let pipelineEnv: PipelineEnv | null = null;
let whisperStreamerCtor: WhisperTextStreamerCtor | null = null;
const pipelineCache = new Map<string, AutomaticSpeechRecognitionPipeline>();

function hasWebGpuInWorker(): boolean {
  const navigatorLike = (self as unknown as { navigator?: { gpu?: unknown } }).navigator;
  return Boolean(navigatorLike?.gpu);
}

function hasWasmInWorker(): boolean {
  return typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
}

function formatMegabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

async function loadTransformersRuntime(): Promise<{
  pipeline: PipelineFactory;
  env: PipelineEnv;
  WhisperTextStreamer: WhisperTextStreamerCtor | null;
}> {
  if (pipelineFactory && pipelineEnv) {
    return { pipeline: pipelineFactory, env: pipelineEnv, WhisperTextStreamer: whisperStreamerCtor };
  }

  const runtime = await import('@huggingface/transformers');
  pipelineFactory = runtime.pipeline;
  pipelineEnv = runtime.env;
  whisperStreamerCtor = runtime.WhisperTextStreamer ?? null;
  pipelineEnv.allowLocalModels = false;
  pipelineEnv.useBrowserCache = true;
  if (pipelineEnv.backends.onnx.wasm) {
    pipelineEnv.backends.onnx.wasm.numThreads = 1;
    const onnxVersion = (pipelineEnv.backends.onnx as { versions?: { web?: string } }).versions?.web;
    if (onnxVersion) {
      const cdnPrefix = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${onnxVersion}/dist/`;
      pipelineEnv.backends.onnx.wasm.wasmPaths = {
        mjs: `${cdnPrefix}ort-wasm-simd-threaded.asyncify.mjs`,
        wasm: `${cdnPrefix}ort-wasm-simd-threaded.asyncify.wasm`
      };
    }
  }
  return { pipeline: pipelineFactory, env: pipelineEnv, WhisperTextStreamer: whisperStreamerCtor };
}

function normalizeAsrOutput(
  output: AutomaticSpeechRecognitionOutput | AutomaticSpeechRecognitionOutput[],
  fallbackDuration: number
): { text: string; segments: TranscriptionSegment[] } {
  if (Array.isArray(output)) {
    const joinedText = output.map((item) => item.text.trim()).filter(Boolean).join(' ').trim();
    const segmentRows: TranscriptionSegment[] = [];

    for (const item of output) {
      if (!item.chunks || item.chunks.length === 0) continue;
      for (const chunk of item.chunks) {
        const [start, end] = chunk.timestamp;
        segmentRows.push({
          start: Number.isFinite(start) ? Math.max(0, start) : 0,
          end: Number.isFinite(end) ? Math.max(0, end) : 0,
          text: chunk.text.trim()
        });
      }
    }

    if (segmentRows.length > 0) {
      return { text: joinedText, segments: segmentRows };
    }

    return {
      text: joinedText,
      segments: joinedText
        ? [{ start: 0, end: fallbackDuration, text: joinedText }]
        : []
    };
  }

  if (output.chunks && output.chunks.length > 0) {
    return {
      text: output.text.trim(),
      segments: output.chunks.map((chunk) => ({
        start: Number.isFinite(chunk.timestamp[0]) ? Math.max(0, chunk.timestamp[0]) : 0,
        end: Number.isFinite(chunk.timestamp[1]) ? Math.max(0, chunk.timestamp[1]) : 0,
        text: chunk.text.trim()
      }))
    };
  }

  const plainText = output.text.trim();
  return {
    text: plainText,
    segments: plainText ? [{ start: 0, end: fallbackDuration, text: plainText }] : []
  };
}

type ProgressEmitFn = (
  status: TranscriptionProgressPhase,
  message: string,
  extra?: Partial<Omit<LocalTranscriptionProgressUpdate, 'id' | 'type' | 'status' | 'message'>>
) => void;

async function getAsrPipeline(
  model: string,
  allowWasmFallback: boolean,
  onProgress?: ProgressEmitFn
): Promise<{
  transcriber: AutomaticSpeechRecognitionPipeline;
  device: LocalTranscriptionDevice;
  WhisperTextStreamer: WhisperTextStreamerCtor | null;
}> {
  const { pipeline, WhisperTextStreamer } = await loadTransformersRuntime();
  const canUseWebGpu = hasWebGpuInWorker();
  const preferredDevice: LocalTranscriptionDevice | null = canUseWebGpu ? 'webgpu' : null;

  const attemptOrder: LocalTranscriptionDevice[] = [];
  if (preferredDevice) {
    attemptOrder.push(preferredDevice);
  }
  if (allowWasmFallback || !preferredDevice) {
    attemptOrder.push('wasm');
  }

  let lastError: Error | null = null;

  for (const device of attemptOrder) {
    const cacheKey = `${model}::${device}`;
    const cached = pipelineCache.get(cacheKey);
    if (cached) {
      onProgress?.('loading-model', `Modelo ${model} cargado (${device}) desde caché.`, {
        progress: 100
      });
      return { transcriber: cached, device, WhisperTextStreamer };
    }

    try {
      const fileProgressMap = new Map<string, { loaded: number; total: number }>();
      let lastEmittedAt = 0;

      onProgress?.('downloading-model', `Preparando modelo ${model} (${device})...`, {
        progress: 0
      });

      const transcriber = await pipeline('automatic-speech-recognition', model, {
        device,
        progress_callback: (info: TransformersProgressEvent) => {
          const status = info.status;
          const fileName = info.file ? info.file.split('/').pop() || info.file : undefined;

          if (status === 'progress_total') {
            const pct = typeof info.progress === 'number' ? Math.max(0, Math.min(100, Math.round(info.progress))) : undefined;
            const loaded = typeof info.loaded === 'number' ? info.loaded : undefined;
            const total = typeof info.total === 'number' ? info.total : undefined;
            const sizeText = loaded && total ? ` (${formatMegabytes(loaded)} / ${formatMegabytes(total)} MB)` : '';
            onProgress?.('downloading-model', `Descargando ${model}${sizeText}...`, {
              progress: pct,
              loadedBytes: loaded,
              totalBytes: total
            });
            return;
          }

          if (status === 'progress' && info.file) {
            const loaded = Number.isFinite(info.loaded) ? Number(info.loaded) : 0;
            const total = Number.isFinite(info.total) ? Number(info.total) : 0;
            fileProgressMap.set(info.file, { loaded, total });

            const now = Date.now();
            if (now - lastEmittedAt < 120) return;
            lastEmittedAt = now;

            let sumLoaded = 0;
            let sumTotal = 0;
            for (const entry of fileProgressMap.values()) {
              sumLoaded += entry.loaded;
              sumTotal += entry.total;
            }

            const pct =
              sumTotal > 0
                ? Math.max(0, Math.min(100, Math.round((sumLoaded / sumTotal) * 100)))
                : typeof info.progress === 'number'
                ? Math.max(0, Math.min(100, Math.round(info.progress)))
                : undefined;

            const sizeText =
              sumTotal > 0 ? ` (${formatMegabytes(sumLoaded)} / ${formatMegabytes(sumTotal)} MB)` : '';

            onProgress?.(
              'downloading-model',
              `Descargando ${fileName || model}${sizeText}...`,
              {
                progress: pct,
                loadedBytes: sumLoaded > 0 ? sumLoaded : undefined,
                totalBytes: sumTotal > 0 ? sumTotal : undefined,
                file: fileName
              }
            );
            return;
          }

          if (status === 'initiate' || status === 'download') {
            onProgress?.(
              'downloading-model',
              `Iniciando descarga de ${fileName || model}...`,
              { file: fileName }
            );
            return;
          }

          if (status === 'done' && info.file) {
            const existing = fileProgressMap.get(info.file);
            if (existing && existing.total > 0) {
              fileProgressMap.set(info.file, { loaded: existing.total, total: existing.total });
            }
            return;
          }

          if (status === 'ready') {
            onProgress?.('loading-model', `Modelo ${model} listo (${device}).`, {
              progress: 100
            });
          }
        }
      });

      pipelineCache.set(cacheKey, transcriber);
      onProgress?.('loading-model', `Modelo ${model} listo (${device}).`, {
        progress: 100
      });
      return { transcriber, device, WhisperTextStreamer };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  if (!canUseWebGpu && !allowWasmFallback) {
    throw new Error(
      'Este navegador no dispone de WebGPU y el modo WASM de respaldo está deshabilitado para evitar esperas largas.'
    );
  }

  throw new Error(lastError?.message || 'No fue posible inicializar el motor local de transcripción.');
}

self.onmessage = async (event: MessageEvent<LyricsTranscriptionWorkerRequest>) => {
  const request = event.data;

  if (request.type === 'capabilities') {
    const response: LyricsTranscriptionWorkerSuccess = {
      id: request.id,
      success: true,
      type: 'capabilities',
      capabilities: {
        hasWebGpu: hasWebGpuInWorker(),
        hasWasm: hasWasmInWorker()
      }
    };
    self.postMessage(response);
    return;
  }

  if (request.type === 'dispose') {
    for (const pipelineInstance of pipelineCache.values()) {
      try {
        const disposable = pipelineInstance as unknown as { dispose?: () => Promise<void> | void };
        if (typeof disposable.dispose === 'function') {
          await disposable.dispose();
        }
      } catch {
        // ignore disposal errors
      }
    }
    pipelineCache.clear();
    const response: LyricsTranscriptionWorkerSuccess = {
      id: request.id,
      success: true,
      type: 'dispose'
    };
    self.postMessage(response);
    return;
  }

  const { id, payload } = request;

  try {
    const sendProgress: ProgressEmitFn = (status, message, extra) => {
      const progressMessage: LocalTranscriptionProgressUpdate = {
        id,
        type: 'progress',
        status,
        message,
        ...extra
      };
      self.postMessage(progressMessage);
    };

    sendProgress('loading-model', `Inicializando ${payload.model}...`, { progress: 0 });
    const { transcriber, device, WhisperTextStreamer } = await getAsrPipeline(
      payload.model,
      payload.allowWasmFallback,
      sendProgress
    );

    const duration = payload.audioData.length / payload.sampleRate;
    const jumpSec = Math.max(1, payload.chunkLengthSeconds - 2 * payload.strideLengthSeconds);
    const totalChunks =
      payload.chunkLengthSeconds > 0 ? Math.max(1, Math.ceil(duration / jumpSec)) : 1;

    let completedChunks = 0;
    let currentChunkTime = 0;
    let partialPreview = '';
    let lastInferenceEmitAt = 0;

    const emitInferenceProgress = (force: boolean = false) => {
      const now = Date.now();
      if (!force && now - lastInferenceEmitAt < 180) return;
      lastInferenceEmitAt = now;

      const chunkFraction =
        payload.chunkLengthSeconds > 0
          ? Math.min(0.95, Math.max(0, currentChunkTime / payload.chunkLengthSeconds))
          : 0.5;
      const pct = Math.min(
        99,
        Math.max(1, Math.round(((completedChunks + chunkFraction) / totalChunks) * 100))
      );

      sendProgress(
        'processing-audio',
        `Transcribiendo audio (${Math.min(completedChunks + 1, totalChunks)}/${totalChunks} bloques · ${pct}%)...`,
        {
          progress: pct,
          chunksCompleted: completedChunks,
          totalChunks,
          partialText: partialPreview.trim() || undefined
        }
      );
    };

    let streamer: InstanceType<WhisperTextStreamerCtor> | undefined;
    if (WhisperTextStreamer && transcriber.tokenizer) {
      try {
        streamer = new WhisperTextStreamer(
          transcriber.tokenizer as ConstructorParameters<WhisperTextStreamerCtor>[0],
          {
            skip_prompt: true,
            skip_special_tokens: true,
            on_chunk_start: (time: number) => {
              currentChunkTime = Number.isFinite(time) ? time : 0;
              emitInferenceProgress();
            },
            callback_function: (textPiece: string) => {
              if (textPiece) {
                partialPreview = `${partialPreview}${textPiece}`.slice(-220);
                emitInferenceProgress();
              }
            },
            on_finalize: () => {
              completedChunks = Math.min(totalChunks, completedChunks + 1);
              currentChunkTime = 0;
              emitInferenceProgress(true);
            }
          }
        );
      } catch {
        streamer = undefined;
      }
    }

    sendProgress('processing-audio', `Analizando voz con ${payload.model} (${device})...`, {
      progress: 2,
      chunksCompleted: 0,
      totalChunks
    });

    const asrOutput = await transcriber(payload.audioData, {
      return_timestamps: true,
      chunk_length_s: payload.chunkLengthSeconds,
      stride_length_s: payload.strideLengthSeconds,
      language: payload.language,
      task: 'transcribe',
      ...(streamer ? { streamer } : {})
    });

    sendProgress('extracting-timestamps', 'Extrayendo marcas de tiempo...', {
      progress: 98,
      chunksCompleted: totalChunks,
      totalChunks,
      partialText: partialPreview.trim() || undefined
    });
    const normalized = normalizeAsrOutput(asrOutput, duration);

    const response: LyricsTranscriptionWorkerSuccess = {
      id,
      success: true,
      type: 'transcribe',
      result: {
        text: normalized.text,
        segments: normalized.segments,
        model: payload.model,
        device
      }
    };
    self.postMessage(response);
  } catch (error) {
    const response: LyricsTranscriptionWorkerError = {
      id,
      success: false,
      type: 'error',
      error: error instanceof Error ? error.message : 'Error no controlado en worker de transcripción.'
    };
    self.postMessage(response);
  }
};
