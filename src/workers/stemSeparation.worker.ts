import {
  DEMUCS_OUTPUT_ORDER,
  STEM_MODEL_CACHE_NAME,
  buildStemChunkPlan,
  createTriangularWindow,
  resampleLinear,
  unpackOnnxStemOutput,
  type RawOnnxTensorLike
} from '../lib/audio/stemStorage';
import type { StemName } from '../lib/audio/stemRouter';

export type StemSeparationDevice = 'webgpu' | 'wasm';

export type StemSeparationPhase =
  | 'init'
  | 'downloading'
  | 'loading_session'
  | 'separating'
  | 'packing'
  | 'done';

export interface StemWorkerSeparateRequest {
  id: string;
  type: 'separate';
  payload: {
    left: Float32Array;
    right: Float32Array;
    sampleRate: number;
    targetSampleRate?: number;
    chunkSeconds?: number;
    overlapSeconds?: number;
    modelUrl?: string;
    modelBytes?: ArrayBuffer;
    modelCacheKey?: string;
    allowWasmFallback?: boolean;
  };
}

export interface StemWorkerCapabilitiesRequest {
  id: string;
  type: 'capabilities';
}

export interface StemWorkerCacheCheckRequest {
  id: string;
  type: 'check_cache' | 'clear_cache';
  payload: { modelUrl: string };
}

export interface StemWorkerDisposeRequest {
  id: string;
  type: 'dispose';
}

export type StemSeparationWorkerRequest =
  | StemWorkerSeparateRequest
  | StemWorkerCapabilitiesRequest
  | StemWorkerCacheCheckRequest
  | StemWorkerDisposeRequest;

export interface StemWorkerProgressEvent {
  id: string;
  type: 'progress';
  phase: StemSeparationPhase;
  message: string;
  progress?: number;
  loadedBytes?: number;
  totalBytes?: number;
  chunksCompleted?: number;
  totalChunks?: number;
}

export interface StemWorkerSuccessResponse {
  id: string;
  success: true;
  type: 'capabilities' | 'check_cache' | 'clear_cache' | 'separate' | 'dispose';
  capabilities?: {
    hasWebGpu: boolean;
    hasWasm: boolean;
    hasCacheStorage: boolean;
  };
  cached?: boolean;
  result?: {
    device: StemSeparationDevice;
    sampleRate: number;
    stems: Record<StemName, { left: Float32Array; right: Float32Array }>;
  };
}

export interface StemWorkerErrorResponse {
  id: string;
  success: false;
  type: 'error';
  error: string;
}

export type StemSeparationWorkerResponse =
  | StemWorkerProgressEvent
  | StemWorkerSuccessResponse
  | StemWorkerErrorResponse;

type OrtModule = typeof import('onnxruntime-web');
type OrtSession = import('onnxruntime-web').InferenceSession;

let ortRuntime: OrtModule | null = null;
const sessionCache = new Map<string, { session: OrtSession; device: StemSeparationDevice }>();

function hasWebGpuInWorker(): boolean {
  const nav = (self as unknown as { navigator?: { gpu?: unknown } }).navigator;
  return Boolean(nav?.gpu);
}

function hasWasmInWorker(): boolean {
  return typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
}

function hasCacheStorage(): boolean {
  return typeof caches !== 'undefined';
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

async function loadOrtRuntime(): Promise<OrtModule> {
  if (ortRuntime) return ortRuntime;
  const ort = await import('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  const version = ort.env.versions?.web;
  if (version) {
    const cdnPrefix = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/dist/`;
    ort.env.wasm.wasmPaths = {
      mjs: `${cdnPrefix}ort-wasm-simd-threaded.asyncify.mjs`,
      wasm: `${cdnPrefix}ort-wasm-simd-threaded.asyncify.wasm`
    };
  }
  ortRuntime = ort;
  return ort;
}

function emitProgress(
  id: string,
  phase: StemSeparationPhase,
  message: string,
  extra?: Partial<Omit<StemWorkerProgressEvent, 'id' | 'type' | 'phase' | 'message'>>
) {
  const payload: StemWorkerProgressEvent = {
    id,
    type: 'progress',
    phase,
    message,
    ...extra
  };
  self.postMessage(payload);
}

async function fetchModelWithCache(
  id: string,
  modelUrl: string
): Promise<ArrayBuffer> {
  if (hasCacheStorage()) {
    try {
      const cache = await caches.open(STEM_MODEL_CACHE_NAME);
      const cached = await cache.match(modelUrl);
      if (cached) {
        emitProgress(id, 'downloading', 'Modelo ONNX recuperado de la caché local del navegador.', {
          progress: 100
        });
        return await cached.arrayBuffer();
      }
    } catch {
      // proceed to network fetch if cache read fails
    }
  }

  emitProgress(id, 'downloading', 'Descargando modelo ONNX bajo demanda…', { progress: 0 });
  const response = await fetch(modelUrl);
  if (!response.ok) {
    throw new Error(`No se pudo descargar el modelo ONNX (HTTP ${response.status}).`);
  }

  const contentLengthHeader = response.headers.get('content-length');
  const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;

  let modelBytes: ArrayBuffer;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;
    let lastReport = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loadedBytes += value.byteLength;
        const now = Date.now();
        if (now - lastReport > 200 || (totalBytes > 0 && loadedBytes >= totalBytes)) {
          lastReport = now;
          const pct = totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : undefined;
          emitProgress(
            id,
            'downloading',
            totalBytes > 0
              ? `Descargando modelo ONNX (${formatMb(loadedBytes)} / ${formatMb(totalBytes)} MB)…`
              : `Descargando modelo ONNX (${formatMb(loadedBytes)} MB)…`,
            { progress: pct, loadedBytes, totalBytes: totalBytes || undefined }
          );
        }
      }
    }

    const merged = new Uint8Array(loadedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    modelBytes = merged.buffer;
  } else {
    modelBytes = await response.arrayBuffer();
  }

  if (hasCacheStorage()) {
    try {
      const cache = await caches.open(STEM_MODEL_CACHE_NAME);
      await cache.put(
        modelUrl,
        new Response(modelBytes.slice(0), {
          headers: { 'Content-Type': 'application/octet-stream' }
        })
      );
    } catch {
      // Cache quota exceeded or blocked — still usable in memory for this session
    }
  }

  emitProgress(id, 'downloading', `Modelo descargado (${formatMb(modelBytes.byteLength)} MB).`, {
    progress: 100,
    loadedBytes: modelBytes.byteLength,
    totalBytes: modelBytes.byteLength
  });

  return modelBytes;
}

async function getOrCreateSession(
  id: string,
  cacheKey: string,
  bytes: ArrayBuffer,
  allowWasmFallback: boolean
): Promise<{ session: OrtSession; device: StemSeparationDevice; ort: OrtModule }> {
  const ort = await loadOrtRuntime();
  const cached = sessionCache.get(cacheKey);
  if (cached) {
    return { session: cached.session, device: cached.device, ort };
  }

  const canWebGpu = hasWebGpuInWorker();
  if (!canWebGpu && !allowWasmFallback) {
    throw new Error(
      'WebGPU no está disponible en este navegador. Activa el modo alternativo WASM (más lento) o importa stems locales.'
    );
  }

  const providersToTry: StemSeparationDevice[] = canWebGpu
    ? allowWasmFallback
      ? ['webgpu', 'wasm']
      : ['webgpu']
    : ['wasm'];

  let lastErr: unknown = null;
  for (const device of providersToTry) {
    try {
      emitProgress(
        id,
        'loading_session',
        device === 'webgpu'
          ? 'Inicializando modelo ONNX en WebGPU…'
          : 'Inicializando modelo ONNX en CPU (WASM)…'
      );
      const session = await ort.InferenceSession.create(new Uint8Array(bytes), {
        executionProviders: [device]
      });
      sessionCache.set(cacheKey, { session, device });
      return { session, device, ort };
    } catch (err) {
      lastErr = err;
    }
  }

  throw new Error(
    `No se pudo inicializar el modelo ONNX: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`
  );
}

self.addEventListener('message', async (event: MessageEvent<StemSeparationWorkerRequest>) => {
  const req = event.data;
  if (!req || !req.id) return;

  try {
    if (req.type === 'capabilities') {
      const reply: StemWorkerSuccessResponse = {
        id: req.id,
        success: true,
        type: 'capabilities',
        capabilities: {
          hasWebGpu: hasWebGpuInWorker(),
          hasWasm: hasWasmInWorker(),
          hasCacheStorage: hasCacheStorage()
        }
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === 'check_cache') {
      let cached = false;
      if (hasCacheStorage() && req.payload?.modelUrl) {
        try {
          const cache = await caches.open(STEM_MODEL_CACHE_NAME);
          cached = Boolean(await cache.match(req.payload.modelUrl));
        } catch {
          cached = false;
        }
      }
      const reply: StemWorkerSuccessResponse = {
        id: req.id,
        success: true,
        type: 'check_cache',
        cached
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === 'clear_cache') {
      if (hasCacheStorage() && req.payload?.modelUrl) {
        try {
          const cache = await caches.open(STEM_MODEL_CACHE_NAME);
          await cache.delete(req.payload.modelUrl);
        } catch {
          // ignore
        }
      }
      sessionCache.delete(req.payload.modelUrl);
      const reply: StemWorkerSuccessResponse = {
        id: req.id,
        success: true,
        type: 'clear_cache',
        cached: false
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === 'dispose') {
      sessionCache.clear();
      const reply: StemWorkerSuccessResponse = {
        id: req.id,
        success: true,
        type: 'dispose'
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === 'separate') {
      const {
        left,
        right,
        sampleRate,
        targetSampleRate = 44100,
        chunkSeconds = 7.8,
        overlapSeconds = 1.0,
        modelUrl,
        modelBytes: rawLocalBytes,
        modelCacheKey,
        allowWasmFallback = true
      } = req.payload;

      emitProgress(req.id, 'init', 'Preparando audio para separación ONNX…');

      let bytes: ArrayBuffer;
      let resolvedCacheKey: string;
      if (rawLocalBytes && rawLocalBytes.byteLength > 0) {
        bytes = rawLocalBytes;
        resolvedCacheKey = modelCacheKey || `local:${rawLocalBytes.byteLength}`;
      } else if (modelUrl) {
        bytes = await fetchModelWithCache(req.id, modelUrl);
        resolvedCacheKey = modelUrl;
      } else {
        throw new Error('Selecciona un archivo .onnx local o indica una URL de modelo válida.');
      }

      const { session, device, ort } = await getOrCreateSession(
        req.id,
        resolvedCacheKey,
        bytes,
        allowWasmFallback
      );

      const inputName = session.inputNames[0];
      if (!inputName) {
        throw new Error('El modelo ONNX no declara ninguna entrada de audio.');
      }

      const resLeft = resampleLinear(left, sampleRate, targetSampleRate);
      const resRight = resampleLinear(right, sampleRate, targetSampleRate);
      const totalSamples = Math.min(resLeft.length, resRight.length);

      const chunkSamples = Math.max(1024, Math.round(chunkSeconds * targetSampleRate));
      const overlapSamples = Math.max(0, Math.round(overlapSeconds * targetSampleRate));
      const chunks = buildStemChunkPlan(totalSamples, chunkSamples, overlapSamples);
      const win = createTriangularWindow(chunkSamples);

      const acc: Record<StemName, { left: Float32Array; right: Float32Array }> = {
        drums: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) },
        bass: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) },
        other: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) },
        vocals: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) }
      };
      const weightSum = new Float32Array(totalSamples);
      const chunkBuf = new Float32Array(2 * chunkSamples);

      for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
        const plan = chunks[cIdx];
        chunkBuf.fill(0);
        for (let i = 0; i < plan.validLength; i++) {
          const srcIdx = plan.startSample + i;
          chunkBuf[i] = resLeft[srcIdx];
          chunkBuf[chunkSamples + i] = resRight[srcIdx];
        }

        const pct = Math.round(((cIdx) / Math.max(1, chunks.length)) * 100);
        emitProgress(
          req.id,
          'separating',
          `Separando pistas en ${device.toUpperCase()} (bloque ${cIdx + 1}/${chunks.length})…`,
          { progress: pct, chunksCompleted: cIdx, totalChunks: chunks.length }
        );

        const inputTensor = new ort.Tensor('float32', chunkBuf, [1, 2, chunkSamples]);
        const feeds: Record<string, import('onnxruntime-web').Tensor> = { [inputName]: inputTensor };
        const rawOutputs = await session.run(feeds);

        const normalizedOutputs: Record<string, RawOnnxTensorLike> = {};
        for (const [k, tensor] of Object.entries(rawOutputs)) {
          normalizedOutputs[k] = {
            data: tensor.data as Float32Array,
            dims: tensor.dims
          };
        }

        const unpacked = unpackOnnxStemOutput(normalizedOutputs, chunkSamples);

        for (let i = 0; i < plan.validLength; i++) {
          const dst = plan.startSample + i;
          const w = win[i];
          weightSum[dst] += w;
          for (const stem of DEMUCS_OUTPUT_ORDER) {
            acc[stem].left[dst] += unpacked[stem].left[i] * w;
            acc[stem].right[dst] += unpacked[stem].right[i] * w;
          }
        }
      }

      emitProgress(req.id, 'packing', 'Empaquetando las 4 pistas separadas…', {
        progress: 98,
        chunksCompleted: chunks.length,
        totalChunks: chunks.length
      });

      const finalStems: Record<StemName, { left: Float32Array; right: Float32Array }> = {
        drums: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) },
        bass: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) },
        other: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) },
        vocals: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) }
      };

      const transferables: Transferable[] = [];
      for (const stem of DEMUCS_OUTPUT_ORDER) {
        const outL = finalStems[stem].left;
        const outR = finalStems[stem].right;
        const srcL = acc[stem].left;
        const srcR = acc[stem].right;
        for (let i = 0; i < totalSamples; i++) {
          const w = weightSum[i] > 1e-6 ? 1 / weightSum[i] : 1;
          outL[i] = Math.max(-1, Math.min(1, srcL[i] * w));
          outR[i] = Math.max(-1, Math.min(1, srcR[i] * w));
        }
        transferables.push(outL.buffer, outR.buffer);
      }

      emitProgress(req.id, 'done', 'Separación completada en el navegador.', {
        progress: 100,
        chunksCompleted: chunks.length,
        totalChunks: chunks.length
      });

      const reply: StemWorkerSuccessResponse = {
        id: req.id,
        success: true,
        type: 'separate',
        result: {
          device,
          sampleRate: targetSampleRate,
          stems: finalStems
        }
      };
      (self as unknown as { postMessage: (msg: unknown, transfer?: Transferable[]) => void }).postMessage(
        reply,
        transferables
      );
    }
  } catch (err) {
    const reply: StemWorkerErrorResponse = {
      id: req.id,
      success: false,
      type: 'error',
      error: err instanceof Error ? err.message : String(err)
    };
    self.postMessage(reply);
  }
});
