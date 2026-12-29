import type { StemName } from '../lib/audio/stemRouter';
import {
  encodeAudioToWavBlob,
  validateStemModelUrl
} from '../lib/audio/stemStorage';
import type {
  StemSeparationDevice,
  StemSeparationPhase,
  StemSeparationWorkerRequest,
  StemSeparationWorkerResponse
} from '../workers/stemSeparation.worker';

export interface StemSeparationCapabilities {
  hasWebGpu: boolean;
  hasWasm: boolean;
  hasCacheStorage: boolean;
}

export interface StemSeparationProgress {
  phase: StemSeparationPhase;
  message: string;
  progress?: number;
  loadedBytes?: number;
  totalBytes?: number;
  chunksCompleted?: number;
  totalChunks?: number;
}

export interface LocalStemSeparationOptions {
  modelUrl?: string;
  localModelFile?: File | null;
  allowWasmFallback?: boolean;
  chunkSeconds?: number;
  overlapSeconds?: number;
  signal?: AbortSignal;
}

export interface LocalStemSeparationResult {
  device: StemSeparationDevice;
  sampleRate: number;
  stemCount: 4 | 6;
  stemNames: StemName[];
  blobs: Partial<Record<StemName, Blob>>;
  mono: Partial<Record<StemName, Float32Array>>;
}

interface PendingStemRequest {
  resolve: (res: StemSeparationWorkerResponse) => void;
  reject: (err: Error) => void;
  onProgress?: (progress: StemSeparationProgress) => void;
}

export class StemSeparationCancelledError extends Error {
  constructor(message = 'Separación de stems cancelada.') {
    super(message);
    this.name = 'AbortError';
  }
}

export class StemSeparationService {
  private static worker: Worker | null = null;
  private static workerCreationPromise: Promise<Worker> | null = null;
  private static pending = new Map<string, PendingStemRequest>();
  private static listener: ((event: MessageEvent<StemSeparationWorkerResponse>) => void) | null = null;
  private static errorListener: ((event: ErrorEvent) => void) | null = null;

  private static attachListeners(worker: Worker) {
    this.listener = (event: MessageEvent<StemSeparationWorkerResponse>) => {
      const msg = event.data;
      if (!msg?.id) return;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      if (msg.type === 'progress') {
        entry.onProgress?.({
          phase: msg.phase,
          message: msg.message,
          progress: msg.progress,
          loadedBytes: msg.loadedBytes,
          totalBytes: msg.totalBytes,
          chunksCompleted: msg.chunksCompleted,
          totalChunks: msg.totalChunks
        });
        return;
      }
      this.pending.delete(msg.id);
      entry.resolve(msg);
    };
    this.errorListener = (event: ErrorEvent) => {
      const err = new Error(event.message || 'Error en el worker de separación de stems.');
      for (const entry of this.pending.values()) {
        entry.reject(err);
      }
      this.pending.clear();
      this.dispose();
    };
    worker.addEventListener('message', this.listener as EventListener);
    worker.addEventListener('error', this.errorListener as EventListener);
  }

  private static async ensureWorker(): Promise<Worker> {
    if (this.worker) return this.worker;
    if (typeof Worker === 'undefined') {
      throw new Error('Los Web Workers no están disponibles en este entorno.');
    }
    if (!this.workerCreationPromise) {
      this.workerCreationPromise = import('../workers/stemSeparation.worker?worker')
        .then(({ default: StemWorker }) => {
          if (!this.worker) {
            this.worker = new StemWorker();
            this.attachListeners(this.worker);
          }
          return this.worker;
        })
        .finally(() => {
          this.workerCreationPromise = null;
        });
    }
    return this.workerCreationPromise;
  }

  static cancel(): void {
    const err = new StemSeparationCancelledError();
    for (const entry of this.pending.values()) {
      entry.reject(err);
    }
    this.pending.clear();
    this.dispose();
  }

  static dispose(): void {
    if (this.worker) {
      if (this.listener) {
        this.worker.removeEventListener('message', this.listener as EventListener);
        this.listener = null;
      }
      if (this.errorListener) {
        this.worker.removeEventListener('error', this.errorListener as EventListener);
        this.errorListener = null;
      }
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
  }

  private static async send(
    request: StemSeparationWorkerRequest,
    transfer?: Transferable[],
    onProgress?: (progress: StemSeparationProgress) => void,
    signal?: AbortSignal
  ): Promise<StemSeparationWorkerResponse> {
    if (signal?.aborted) {
      throw new StemSeparationCancelledError();
    }
    const worker = await this.ensureWorker();
    if (signal?.aborted) {
      throw new StemSeparationCancelledError();
    }

    return new Promise((resolve, reject) => {
      const cleanupAbort = () => {
        if (signal) signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanupAbort();
        this.cancel();
        reject(new StemSeparationCancelledError());
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this.pending.set(request.id, {
        resolve: (res) => {
          cleanupAbort();
          resolve(res);
        },
        reject: (err) => {
          cleanupAbort();
          reject(err);
        },
        onProgress
      });

      try {
        if (transfer && transfer.length > 0) {
          worker.postMessage(request, transfer);
        } else {
          worker.postMessage(request);
        }
      } catch (err) {
        cleanupAbort();
        this.pending.delete(request.id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  static async getCapabilities(): Promise<StemSeparationCapabilities> {
    const fallbackGpu = Boolean(
      typeof globalThis !== 'undefined' &&
        (globalThis.navigator as { gpu?: unknown } | undefined)?.gpu
    );
    const fallbackWasm = typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
    const fallbackCache = typeof caches !== 'undefined';

    if (typeof Worker === 'undefined') {
      return { hasWebGpu: false, hasWasm: fallbackWasm, hasCacheStorage: fallbackCache };
    }
    try {
      const res = await this.send({
        id: `stem-cap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'capabilities'
      });
      if (res.type === 'capabilities' && res.success && res.capabilities) {
        return res.capabilities;
      }
    } catch {
      // fall through
    }
    return { hasWebGpu: fallbackGpu, hasWasm: fallbackWasm, hasCacheStorage: fallbackCache };
  }

  static async isModelCached(modelUrl: string): Promise<boolean> {
    const check = validateStemModelUrl(modelUrl);
    if (!check.valid || !check.normalizedUrl || typeof Worker === 'undefined') return false;
    try {
      const res = await this.send({
        id: `stem-chk-${Date.now()}`,
        type: 'check_cache',
        payload: { modelUrl: check.normalizedUrl }
      });
      return res.type === 'check_cache' && res.success && Boolean(res.cached);
    } catch {
      return false;
    }
  }

  static async clearCachedModel(modelUrl: string): Promise<void> {
    const check = validateStemModelUrl(modelUrl);
    if (!check.valid || !check.normalizedUrl || typeof Worker === 'undefined') return;
    await this.send({
      id: `stem-clr-${Date.now()}`,
      type: 'clear_cache',
      payload: { modelUrl: check.normalizedUrl }
    });
  }

  static async separateFromAudioBuffer(
    audioBuffer: AudioBuffer,
    options: LocalStemSeparationOptions,
    onProgress?: (progress: StemSeparationProgress) => void
  ): Promise<LocalStemSeparationResult> {
    const left = new Float32Array(audioBuffer.getChannelData(0));
    const right =
      audioBuffer.numberOfChannels > 1
        ? new Float32Array(audioBuffer.getChannelData(1))
        : new Float32Array(left);

    let modelUrl: string | undefined;
    let modelBytes: ArrayBuffer | undefined;
    let modelCacheKey: string | undefined;
    const transfer: Transferable[] = [left.buffer, right.buffer];

    if (options.localModelFile) {
      modelBytes = await options.localModelFile.arrayBuffer();
      modelCacheKey = `local:${options.localModelFile.name}:${options.localModelFile.size}`;
      transfer.push(modelBytes);
    } else if (options.modelUrl) {
      const validation = validateStemModelUrl(options.modelUrl);
      if (!validation.valid || !validation.normalizedUrl) {
        throw new Error(validation.reason || 'URL de modelo ONNX inválida.');
      }
      modelUrl = validation.normalizedUrl;
    } else {
      throw new Error('Selecciona un archivo .onnx local o introduce una URL de modelo ONNX compatible.');
    }

    const res = await this.send(
      {
        id: `stem-sep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'separate',
        payload: {
          left,
          right,
          sampleRate: audioBuffer.sampleRate,
          modelUrl,
          modelBytes,
          modelCacheKey,
          chunkSeconds: options.chunkSeconds,
          overlapSeconds: options.overlapSeconds,
          allowWasmFallback: options.allowWasmFallback ?? true
        }
      },
      transfer,
      onProgress,
      options.signal
    );

    if (res.type === 'error') {
      throw new Error(res.error);
    }
    if (res.type !== 'separate' || !res.success || !res.result) {
      throw new Error('Respuesta inesperada del worker de separación.');
    }

    const { stems, sampleRate, device, stemCount } = res.result;
    const stemNames = Object.keys(stems) as StemName[];
    const blobs: Partial<Record<StemName, Blob>> = {};
    const mono: Partial<Record<StemName, Float32Array>> = {};

    for (const stem of stemNames) {
      const pair = stems[stem];
      if (!pair) continue;
      blobs[stem] = encodeAudioToWavBlob(pair.left, pair.right, sampleRate);
      const m = new Float32Array(pair.left.length);
      for (let i = 0; i < pair.left.length; i++) {
        m[i] = 0.5 * (pair.left[i] + pair.right[i]);
      }
      mono[stem] = m;
    }

    return { device, sampleRate, stemCount, stemNames, blobs, mono };
  }
}
