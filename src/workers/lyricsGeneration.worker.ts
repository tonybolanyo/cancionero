import type {
  TextGenerationOutput,
  TextGenerationPipeline
} from '@huggingface/transformers';
import type {
  LocalTextGenDevice,
  LyricsGenerationProgressPhase
} from '../types/lyricsGeneration';

export interface LocalTextGenWorkerRequest {
  id: string;
  type: 'generate';
  payload: {
    model: string;
    systemPrompt: string;
    userPrompt: string;
    webgpuDtype: 'q4f16' | 'q4' | 'q8';
    wasmDtype: 'q4' | 'q8';
    temperature: number;
    maxNewTokens: number;
    allowWasmFallback: boolean;
  };
}

export interface LocalTextGenCapabilitiesRequest {
  id: string;
  type: 'capabilities';
}

export interface LocalTextGenDisposeRequest {
  id: string;
  type: 'dispose';
}

export type LyricsGenerationWorkerRequest =
  | LocalTextGenWorkerRequest
  | LocalTextGenCapabilitiesRequest
  | LocalTextGenDisposeRequest;

export interface LyricsGenerationWorkerProgress {
  id: string;
  type: 'progress';
  status: LyricsGenerationProgressPhase;
  message: string;
  progress?: number;
  loadedBytes?: number;
  totalBytes?: number;
  file?: string;
  partialText?: string;
}

export interface LyricsGenerationWorkerSuccess {
  id: string;
  success: true;
  type: 'capabilities' | 'generate' | 'dispose';
  capabilities?: {
    hasWebGpu: boolean;
    hasWasm: boolean;
  };
  result?: {
    text: string;
    model: string;
    device: LocalTextGenDevice;
  };
}

export interface LyricsGenerationWorkerError {
  id: string;
  success: false;
  type: 'error';
  error: string;
}

export type LyricsGenerationWorkerResponse =
  | LyricsGenerationWorkerSuccess
  | LyricsGenerationWorkerError
  | LyricsGenerationWorkerProgress;

type TransformersModule = typeof import('@huggingface/transformers');
type PipelineFactory = TransformersModule['pipeline'];
type PipelineEnv = TransformersModule['env'];
type TextStreamerCtor = TransformersModule['TextStreamer'];

interface TransformersProgressEvent {
  status?: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

let pipelineFactory: PipelineFactory | null = null;
let pipelineEnv: PipelineEnv | null = null;
let textStreamerCtor: TextStreamerCtor | null = null;
const pipelineCache = new Map<string, TextGenerationPipeline>();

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
  TextStreamer: TextStreamerCtor | null;
}> {
  if (pipelineFactory && pipelineEnv) {
    return { pipeline: pipelineFactory, env: pipelineEnv, TextStreamer: textStreamerCtor };
  }

  const runtime = await import('@huggingface/transformers');
  pipelineFactory = runtime.pipeline;
  pipelineEnv = runtime.env;
  textStreamerCtor = runtime.TextStreamer ?? null;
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
  return { pipeline: pipelineFactory, env: pipelineEnv, TextStreamer: textStreamerCtor };
}

type ProgressEmitFn = (
  status: LyricsGenerationProgressPhase,
  message: string,
  extra?: Partial<Omit<LyricsGenerationWorkerProgress, 'id' | 'type' | 'status' | 'message'>>
) => void;

async function getTextGenPipeline(
  model: string,
  webgpuDtype: 'q4f16' | 'q4' | 'q8',
  wasmDtype: 'q4' | 'q8',
  allowWasmFallback: boolean,
  onProgress?: ProgressEmitFn
): Promise<{
  generator: TextGenerationPipeline;
  device: LocalTextGenDevice;
  TextStreamer: TextStreamerCtor | null;
}> {
  const { pipeline, TextStreamer } = await loadTransformersRuntime();
  const canUseWebGpu = hasWebGpuInWorker();

  const attempts: Array<{ device: LocalTextGenDevice; dtype: 'q4f16' | 'q4' | 'q8' }> = [];
  if (canUseWebGpu) {
    attempts.push({ device: 'webgpu', dtype: webgpuDtype });
  }
  if (allowWasmFallback || !canUseWebGpu) {
    attempts.push({ device: 'wasm', dtype: wasmDtype });
  }

  let lastError: Error | null = null;

  for (const { device, dtype } of attempts) {
    const cacheKey = `${model}::${device}::${dtype}`;
    const cached = pipelineCache.get(cacheKey);
    if (cached) {
      onProgress?.('loading-model', `Modelo ${model} listo desde caché (${device}).`, {
        progress: 100
      });
      return { generator: cached, device, TextStreamer };
    }

    try {
      const fileProgressMap = new Map<string, { loaded: number; total: number }>();
      let lastEmittedAt = 0;

      onProgress?.('downloading-model', `Preparando modelo ${model} (${device}, ${dtype})...`, {
        progress: 0
      });

      const generator = await pipeline('text-generation', model, {
        device,
        dtype,
        progress_callback: (info: TransformersProgressEvent) => {
          const status = info.status;
          const fileName = info.file ? info.file.split('/').pop() || info.file : undefined;

          if (status === 'progress' && info.file) {
            const loaded = Number.isFinite(info.loaded) ? Number(info.loaded) : 0;
            const total = Number.isFinite(info.total) ? Number(info.total) : 0;
            fileProgressMap.set(info.file, { loaded, total });

            const now = Date.now();
            if (now - lastEmittedAt < 140) return;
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

            onProgress?.('downloading-model', `Descargando ${fileName || model}${sizeText}...`, {
              progress: pct,
              loadedBytes: sumLoaded > 0 ? sumLoaded : undefined,
              totalBytes: sumTotal > 0 ? sumTotal : undefined,
              file: fileName
            });
            return;
          }

          if (status === 'initiate' || status === 'download') {
            onProgress?.('downloading-model', `Descargando ${fileName || model}...`, {
              file: fileName
            });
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
            onProgress?.('loading-model', `Modelo ${model} cargado (${device}).`, {
              progress: 100
            });
          }
        }
      });

      pipelineCache.set(cacheKey, generator);
      onProgress?.('loading-model', `Modelo ${model} listo (${device}).`, {
        progress: 100
      });
      return { generator, device, TextStreamer };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  if (!canUseWebGpu && !allowWasmFallback) {
    throw new Error(
      'Este navegador no tiene WebGPU y el respaldo WASM está deshabilitado. Activa el modo WASM o usa Plantillas / Ollama.'
    );
  }

  throw new Error(lastError?.message || 'No fue posible cargar el modelo de texto en el navegador.');
}

function extractGeneratedAssistantText(output: TextGenerationOutput | TextGenerationOutput[]): string {
  const first = Array.isArray(output) ? output[0] : output;
  const candidate = Array.isArray(first) ? first[0] : first;
  const raw =
    candidate && typeof candidate === 'object' && 'generated_text' in candidate
      ? (candidate as { generated_text?: unknown }).generated_text
      : undefined;

  if (typeof raw === 'string') {
    return raw.trim();
  }

  if (Array.isArray(raw)) {
    const assistantMsg = [...raw].reverse().find(
      (msg) => typeof msg === 'object' && msg !== null && (msg as { role?: string }).role === 'assistant'
    ) as { content?: string } | undefined;
    if (assistantMsg && typeof assistantMsg.content === 'string') {
      return assistantMsg.content.trim();
    }
    const last = raw[raw.length - 1] as { content?: string } | undefined;
    if (last && typeof last.content === 'string') {
      return last.content.trim();
    }
  }

  return '';
}

self.onmessage = async (event: MessageEvent<LyricsGenerationWorkerRequest>) => {
  const request = event.data;

  if (request.type === 'capabilities') {
    const response: LyricsGenerationWorkerSuccess = {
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
    for (const instance of pipelineCache.values()) {
      try {
        const disposable = instance as unknown as { dispose?: () => Promise<void> | void };
        if (typeof disposable.dispose === 'function') {
          await disposable.dispose();
        }
      } catch {
        // ignore disposal errors
      }
    }
    pipelineCache.clear();
    const response: LyricsGenerationWorkerSuccess = {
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
      const msg: LyricsGenerationWorkerProgress = {
        id,
        type: 'progress',
        status,
        message,
        ...extra
      };
      self.postMessage(msg);
    };

    sendProgress('preparing', `Inicializando ${payload.model}...`, { progress: 0 });
    const { generator, device, TextStreamer } = await getTextGenPipeline(
      payload.model,
      payload.webgpuDtype,
      payload.wasmDtype,
      payload.allowWasmFallback,
      sendProgress
    );

    const messages = [
      { role: 'system', content: payload.systemPrompt },
      { role: 'user', content: payload.userPrompt }
    ];

    let streamedText = '';
    let lastStreamEmitAt = 0;
    let streamer: InstanceType<TextStreamerCtor> | undefined;

    if (TextStreamer && generator.tokenizer) {
      try {
        streamer = new TextStreamer(
          generator.tokenizer as ConstructorParameters<TextStreamerCtor>[0],
          {
            skip_prompt: true,
            skip_special_tokens: true,
            callback_function: (piece: string) => {
              if (!piece) return;
              streamedText += piece;
              const now = Date.now();
              if (now - lastStreamEmitAt < 120) return;
              lastStreamEmitAt = now;
              sendProgress('generating', `Escribiendo letra en local (${device})...`, {
                partialText: streamedText.trim()
              });
            }
          }
        );
      } catch {
        streamer = undefined;
      }
    }

    sendProgress('generating', `Escribiendo letra con ${payload.model} (${device})...`, {
      progress: 5
    });

    const output = await generator(messages, {
      max_new_tokens: payload.maxNewTokens,
      do_sample: true,
      temperature: payload.temperature,
      top_p: 0.92,
      repetition_penalty: 1.12,
      ...(streamer ? { streamer } : {})
    });

    const finalText = extractGeneratedAssistantText(output) || streamedText.trim();
    if (!finalText) {
      throw new Error('El modelo local no devolvió texto. Intenta de nuevo o prueba otro perfil.');
    }

    const response: LyricsGenerationWorkerSuccess = {
      id,
      success: true,
      type: 'generate',
      result: {
        text: finalText,
        model: payload.model,
        device
      }
    };
    self.postMessage(response);
  } catch (err) {
    const response: LyricsGenerationWorkerError = {
      id,
      success: false,
      type: 'error',
      error: err instanceof Error ? err.message : 'Error inesperado al generar letra en el navegador.'
    };
    self.postMessage(response);
  }
};
