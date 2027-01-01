import type {
  LyricsGenerationWorkerRequest,
  LyricsGenerationWorkerResponse
} from '../workers/lyricsGeneration.worker';
import {
  BROWSER_LLM_PROFILES,
  LocalTextGenSupport,
  LyricsGenerationProgressInfo,
  LyricsGenerationRequest,
  LyricsGenerationResult
} from '../types/lyricsGeneration';
import {
  buildLyricsPrompt,
  inferSuggestedTitle,
  sanitizeGeneratedLyrics
} from '../lib/lyrics/lyricsPromptBuilder';
import { generateLyricsFromTemplates } from '../lib/lyrics/templateLyricsGenerator';
import { generateLyricsWithOllama } from './ollamaLyricsService';
import { generateLyricsWithChromeAi } from './chromeAiLyricsService';

const DEFAULT_IDLE_TIMEOUT_MS = 90_000;

export class LyricsGenerationCancelledError extends Error {
  constructor(message: string = 'Generación cancelada por el usuario.') {
    super(message);
    this.name = 'AbortError';
  }
}

export function isLyricsGenerationCancelledError(err: unknown): boolean {
  return (
    err instanceof LyricsGenerationCancelledError ||
    (err instanceof Error && (err.name === 'AbortError' || /cancelad/i.test(err.message)))
  );
}

export type LyricsGenerationProgressCallback = (info: LyricsGenerationProgressInfo) => void;

interface PendingWorkerCall {
  resolve: (response: LyricsGenerationWorkerResponse) => void;
  reject: (reason: Error) => void;
  onProgress?: LyricsGenerationProgressCallback;
  timeoutId?: ReturnType<typeof setTimeout>;
}

export class LyricsGenerationService {
  private static worker: Worker | null = null;
  private static workerCreationPromise: Promise<Worker> | null = null;
  private static workerEpoch = 0;
  private static messageListener: ((event: MessageEvent<LyricsGenerationWorkerResponse>) => void) | null = null;
  private static errorListener: ((event: ErrorEvent) => void) | null = null;
  private static pending = new Map<string, PendingWorkerCall>();
  private static idleTimer: ReturnType<typeof setTimeout> | null = null;

  static hasPendingRequests(): boolean {
    return this.pending.size > 0;
  }

  private static clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private static scheduleIdleDispose(): void {
    this.clearIdleTimer();
    if (!this.worker || this.pending.size > 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.pending.size === 0) {
        this.dispose();
      }
    }, DEFAULT_IDLE_TIMEOUT_MS);
  }

  private static teardownWorker(rejectionError: Error): void {
    this.clearIdleTimer();
    this.workerEpoch += 1;
    this.workerCreationPromise = null;

    if (this.pending.size > 0) {
      for (const pending of this.pending.values()) {
        if (pending.timeoutId) clearTimeout(pending.timeoutId);
        pending.reject(rejectionError);
      }
      this.pending.clear();
    }

    if (this.worker) {
      if (this.messageListener) {
        this.worker.removeEventListener('message', this.messageListener as EventListener);
        this.messageListener = null;
      }
      if (this.errorListener) {
        this.worker.removeEventListener('error', this.errorListener as EventListener);
        this.errorListener = null;
      }
      try {
        this.worker.terminate();
      } catch {
        // ignore terminate errors
      }
      this.worker = null;
    }
  }

  static cancel(): void {
    this.teardownWorker(new LyricsGenerationCancelledError());
  }

  static dispose(): void {
    this.teardownWorker(new Error('El worker de generación de letras se cerró antes de terminar.'));
  }

  private static attachWorkerListeners(worker: Worker): void {
    this.messageListener = (event: MessageEvent<LyricsGenerationWorkerResponse>) => {
      const data = event.data;
      if (data.type === 'progress') {
        const call = this.pending.get(data.id);
        call?.onProgress?.({
          phase: data.status,
          message: data.message,
          progress: data.progress,
          loadedBytes: data.loadedBytes,
          totalBytes: data.totalBytes,
          file: data.file,
          partialText: data.partialText
        });
        return;
      }

      const call = this.pending.get(data.id);
      if (!call) return;
      if (call.timeoutId) clearTimeout(call.timeoutId);
      this.pending.delete(data.id);
      if (this.pending.size === 0) {
        this.scheduleIdleDispose();
      }
      call.resolve(data);
    };

    this.errorListener = (event: ErrorEvent) => {
      const err = new Error(`Error en el worker de generación: ${event.message || 'fallo desconocido'}`);
      for (const call of this.pending.values()) {
        if (call.timeoutId) clearTimeout(call.timeoutId);
        call.reject(err);
      }
      this.pending.clear();
      this.dispose();
    };

    worker.addEventListener('message', this.messageListener as EventListener);
    worker.addEventListener('error', this.errorListener as EventListener);
  }

  private static async ensureWorker(): Promise<Worker> {
    if (this.worker) return this.worker;
    if (typeof Worker === 'undefined') {
      throw new Error('Web Workers no están disponibles en este navegador.');
    }

    const epoch = this.workerEpoch;
    if (!this.workerCreationPromise) {
      this.workerCreationPromise = import('../workers/lyricsGeneration.worker?worker')
        .then(({ default: LyricsGenWorker }) => {
          if (epoch !== this.workerEpoch) {
            throw new LyricsGenerationCancelledError();
          }
          if (!this.worker) {
            this.worker = new LyricsGenWorker();
            this.attachWorkerListeners(this.worker);
          }
          return this.worker;
        })
        .finally(() => {
          this.workerCreationPromise = null;
        });
    }

    return this.workerCreationPromise;
  }

  private static async postRequest(
    request: LyricsGenerationWorkerRequest,
    onProgress?: LyricsGenerationProgressCallback,
    signal?: AbortSignal,
    timeoutMs: number = 600_000
  ): Promise<LyricsGenerationWorkerResponse> {
    if (signal?.aborted) {
      throw new LyricsGenerationCancelledError();
    }

    this.clearIdleTimer();
    const worker = await this.ensureWorker();

    if (signal?.aborted) {
      throw new LyricsGenerationCancelledError();
    }

    return new Promise((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        if (signal) signal.removeEventListener('abort', handleAbort);
      };

      const handleAbort = () => {
        if (settled) return;
        this.cancel();
        settled = true;
        cleanup();
        reject(new LyricsGenerationCancelledError());
      };

      if (signal) {
        signal.addEventListener('abort', handleAbort, { once: true });
      }

      const timeoutId = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        this.pending.delete(request.id);
        this.scheduleIdleDispose();
        reject(new Error('La generación en el navegador tardó demasiado. Prueba un modelo más ligero o Plantillas locales.'));
      }, timeoutMs);

      this.pending.set(request.id, {
        resolve: (value) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(value);
        },
        reject: (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        },
        onProgress,
        timeoutId
      });

      worker.postMessage(request);
    });
  }

  static getLocalSupport(): LocalTextGenSupport {
    const hasWorker = typeof Worker !== 'undefined';
    const hasWasm = typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
    const hasWebGpu = Boolean((globalThis.navigator as { gpu?: unknown } | undefined)?.gpu);

    if (!hasWorker) {
      return {
        hasWebGpu: false,
        hasWasm,
        canRunLocal: false,
        reason: 'Web Workers no disponibles en este navegador.'
      };
    }

    if (hasWebGpu) {
      return {
        hasWebGpu: true,
        hasWasm,
        canRunLocal: true,
        recommendedDevice: 'webgpu'
      };
    }

    if (hasWasm) {
      return {
        hasWebGpu: false,
        hasWasm: true,
        canRunLocal: true,
        recommendedDevice: 'wasm',
        reason: 'Sin WebGPU detectado: se usará respaldo WASM (más lento; se recomienda un modelo pequeño).'
      };
    }

    return {
      hasWebGpu: false,
      hasWasm: false,
      canRunLocal: false,
      reason: 'Este navegador no soporta WebGPU ni WebAssembly.'
    };
  }

  static async generate(
    request: LyricsGenerationRequest,
    onProgress?: LyricsGenerationProgressCallback,
    signal?: AbortSignal
  ): Promise<LyricsGenerationResult> {
    if (!request.description.trim()) {
      throw new Error('Describe brevemente de qué trata la canción antes de generar la letra.');
    }

    if (request.engine === 'templates') {
      onProgress?.({
        phase: 'generating',
        message: 'Combinando versos, rima y palabras clave...',
        progress: 60
      });
      return generateLyricsFromTemplates(request);
    }

    if (request.engine === 'chrome_ai') {
      return generateLyricsWithChromeAi(request, onProgress, signal);
    }

    if (request.engine === 'ollama') {
      onProgress?.({
        phase: 'preparing',
        message: `Conectando con Ollama (${request.ollamaBaseUrl || 'http://localhost:11434'})...`,
        progress: 10
      });
      return generateLyricsWithOllama(
        request,
        (partialText) => {
          onProgress?.({
            phase: 'generating',
            message: `Escribiendo con ${request.ollamaModel || 'Ollama'}...`,
            partialText
          });
        },
        signal
      );
    }

    // browser_llm
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const profileKey = request.browserModelProfile || 'qwen25-05b';
    const profile = BROWSER_LLM_PROFILES[profileKey] || BROWSER_LLM_PROFILES['qwen25-05b'];
    const { systemPrompt, userPrompt } = buildLyricsPrompt(request);
    const requestId = `txtgen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const response = await this.postRequest(
      {
        id: requestId,
        type: 'generate',
        payload: {
          model: profile.modelId,
          systemPrompt,
          userPrompt,
          webgpuDtype: profile.webgpuDtype,
          wasmDtype: profile.wasmDtype,
          temperature: request.temperature ?? 0.8,
          maxNewTokens: request.maxNewTokens ?? 420,
          allowWasmFallback: request.allowWasmFallback ?? true
        }
      },
      (progressInfo) => {
        onProgress?.({
          ...progressInfo,
          partialText: progressInfo.partialText ? sanitizeGeneratedLyrics(progressInfo.partialText) : undefined
        });
      },
      signal
    );

    if (response.type === 'error') {
      throw new Error(response.error || 'No se pudo generar la letra en el navegador.');
    }

    if (response.type !== 'generate' || !response.success || !response.result) {
      throw new Error('El modelo local no devolvió una letra válida.');
    }

    const cleanedLyrics = sanitizeGeneratedLyrics(response.result.text);
    const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

    return {
      lyrics: cleanedLyrics,
      suggestedTitle: request.titleHint?.trim() || inferSuggestedTitle(request.description, request.language),
      engine: 'browser_llm',
      model: profile.shortTag,
      device: response.result.device,
      elapsedMs: Math.max(1, Math.round(finishedAt - startedAt))
    };
  }
}
