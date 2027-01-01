import {
  ChromeAiSupport,
  LyricsGenerationProgressInfo,
  LyricsGenerationRequest,
  LyricsGenerationResult,
  LyricsLanguage
} from '../types/lyricsGeneration';
import {
  buildLyricsPrompt,
  inferSuggestedTitle,
  sanitizeGeneratedLyrics
} from '../lib/lyrics/lyricsPromptBuilder';

export const CHROME_AI_MODEL_LABEL = 'Gemini Nano (Chrome)';

type NativeAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

interface NativeDownloadProgressEvent {
  loaded?: number;
  total?: number;
}

interface NativeMonitor {
  addEventListener: (
    type: 'downloadprogress',
    listener: (event: NativeDownloadProgressEvent) => void
  ) => void;
}

interface NativeLanguageModelExpectedIO {
  type: 'text';
  languages?: string[];
}

interface NativeLanguageModelAvailabilityOptions {
  expectedInputs?: NativeLanguageModelExpectedIO[];
  expectedOutputs?: NativeLanguageModelExpectedIO[];
}

interface NativeLanguageModelCreateOptions extends NativeLanguageModelAvailabilityOptions {
  initialPrompts?: Array<{
    role: 'system' | 'user' | 'assistant';
    content: string;
  }>;
  signal?: AbortSignal;
  monitor?: (monitor: NativeMonitor) => void;
}

export interface NativeLanguageModelSession {
  prompt: (input: string, options?: { signal?: AbortSignal }) => Promise<string>;
  promptStreaming?: (
    input: string,
    options?: { signal?: AbortSignal }
  ) => ReadableStream<string> | AsyncIterable<string>;
  destroy?: () => void;
}

export interface NativeLanguageModelAPI {
  availability: (options?: NativeLanguageModelAvailabilityOptions) => Promise<NativeAvailability>;
  create: (options?: NativeLanguageModelCreateOptions) => Promise<NativeLanguageModelSession>;
}

export function getChromeLanguageModelAPI(): NativeLanguageModelAPI | null {
  const scope = globalThis as unknown as { LanguageModel?: Partial<NativeLanguageModelAPI> };
  const api = scope?.LanguageModel;
  if (!api || typeof api.availability !== 'function' || typeof api.create !== 'function') {
    return null;
  }
  return api as NativeLanguageModelAPI;
}

function buildLanguageIOOptions(language: LyricsLanguage): NativeLanguageModelAvailabilityOptions {
  return {
    expectedInputs: [{ type: 'text', languages: [language] }],
    expectedOutputs: [{ type: 'text', languages: [language] }]
  };
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || /cancelad|aborted/i.test(err.message))
  );
}

function isPermissionsPolicyError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'SecurityError' ||
    /permissions?[- ]policy|not allowed.*iframe|disallowed/i.test(err.message)
  );
}

function formatChromeAiError(err: unknown): Error {
  if (isAbortError(err)) {
    return new Error('Generación con Gemini Nano cancelada por el usuario.');
  }
  if (isPermissionsPolicyError(err)) {
    return new Error(
      'Chrome bloqueó el acceso a Gemini Nano en este contexto (política de permisos / iframe). Abre la app directamente en una pestaña de Chrome de escritorio.'
    );
  }
  if (err instanceof Error && err.name === 'NotAllowedError') {
    return new Error(
      'Chrome requiere una acción directa del usuario (clic) para iniciar o descargar Gemini Nano. Pulsa de nuevo en Generar.'
    );
  }
  if (err instanceof Error && err.name === 'NotSupportedError') {
    return new Error(
      'Esta configuración de idioma o el modelo Gemini Nano no está soportado en tu versión actual de Chrome.'
    );
  }
  const detail = err instanceof Error ? err.message : String(err);
  return new Error(`No se pudo usar Gemini Nano en Chrome${detail ? `: ${detail}` : '.'}`);
}

/**
 * Checks whether Chrome's Built-in AI Prompt API (Gemini Nano) is available
 * for the requested lyrics language.
 */
export async function checkChromeAiSupport(
  language: LyricsLanguage = 'es',
  apiOverride?: NativeLanguageModelAPI | null
): Promise<ChromeAiSupport> {
  const api = apiOverride !== undefined ? apiOverride : getChromeLanguageModelAPI();
  if (!api) {
    return {
      supported: false,
      availability: 'unsupported',
      canUse: false,
      message:
        'Tu navegador no expone la API LanguageModel de Chrome (disponible en Chrome de escritorio reciente).'
    };
  }

  try {
    const status = await api.availability(buildLanguageIOOptions(language));
    switch (status) {
      case 'available':
        return {
          supported: true,
          availability: 'available',
          canUse: true,
          message: 'Gemini Nano está listo en este navegador. Funciona local y sin conexión.'
        };
      case 'downloadable':
        return {
          supported: true,
          availability: 'downloadable',
          canUse: true,
          requiresUserActivation: true,
          message:
            'Compatible. Al pulsar Generar, Chrome descargará y gestionará Gemini Nano una sola vez.'
        };
      case 'downloading':
        return {
          supported: true,
          availability: 'downloading',
          canUse: true,
          message: 'Chrome está descargando Gemini Nano en segundo plano.'
        };
      case 'unavailable':
      default:
        return {
          supported: true,
          availability: 'unavailable',
          canUse: false,
          message:
            language === 'es'
              ? 'Gemini Nano no está disponible para español en este equipo (revisa requisitos de hardware/espacio en Chrome).'
              : 'Gemini Nano no está disponible en este equipo (revisa requisitos de hardware/espacio en Chrome).'
        };
    }
  } catch (err) {
    if (isPermissionsPolicyError(err)) {
      return {
        supported: true,
        availability: 'unavailable',
        canUse: false,
        message:
          'El acceso a Gemini Nano está restringido en este iframe o contexto. Ábrelo en una pestaña propia de Chrome.'
      };
    }
    return {
      supported: true,
      availability: 'unavailable',
      canUse: false,
      message: err instanceof Error ? err.message : 'No se pudo comprobar el estado de Gemini Nano.'
    };
  }
}

/**
 * Merges a streaming chunk supporting both incremental delta streams (Chrome 138+/148+)
 * and legacy cumulative streams.
 */
export function mergeStreamingChunk(accumulated: string, chunk: string): string {
  if (!chunk) return accumulated;
  if (!accumulated) return chunk;
  if (chunk.length > accumulated.length && chunk.startsWith(accumulated)) {
    return chunk;
  }
  return accumulated + chunk;
}

async function readStreamChunks(
  stream: ReadableStream<string> | AsyncIterable<string>,
  onChunk: (chunk: string) => void
): Promise<void> {
  if (typeof (stream as ReadableStream<string>).getReader === 'function') {
    const reader = (stream as ReadableStream<string>).getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (typeof value === 'string' && value.length > 0) {
          onChunk(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    return;
  }

  for await (const value of stream as AsyncIterable<string>) {
    if (typeof value === 'string' && value.length > 0) {
      onChunk(value);
    }
  }
}

function buildVariationAwareUserPrompt(
  userPrompt: string,
  language: LyricsLanguage,
  variationSeed?: number
): string {
  if (!variationSeed || variationSeed <= 0) return userPrompt;
  const suffix =
    language === 'es'
      ? `\nPropón una variación fresca (#${variationSeed + 1}) con imágenes poéticas distintas y un enfoque nuevo.`
      : `\nOffer a fresh variation (#${variationSeed + 1}) with new poetic imagery and phrasing.`;
  return `${userPrompt}${suffix}`;
}

export async function generateLyricsWithChromeAi(
  request: LyricsGenerationRequest,
  onProgress?: (info: LyricsGenerationProgressInfo) => void,
  signal?: AbortSignal,
  apiOverride?: NativeLanguageModelAPI | null
): Promise<LyricsGenerationResult> {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const api = apiOverride !== undefined ? apiOverride : getChromeLanguageModelAPI();

  if (!api) {
    throw new Error(
      'Gemini Nano no está disponible en este navegador. Usa Chrome de escritorio actualizado o elige otro motor local.'
    );
  }

  if (signal?.aborted) {
    throw new Error('Generación con Gemini Nano cancelada por el usuario.');
  }

  const ioOptions = buildLanguageIOOptions(request.language);
  const support = await checkChromeAiSupport(request.language, api);
  if (!support.canUse) {
    throw new Error(support.message);
  }

  if (support.availability === 'downloadable' || support.availability === 'downloading') {
    onProgress?.({
      phase: 'downloading-model',
      message: 'Descargando Gemini Nano desde Chrome (solo la primera vez)...',
      progress: 5
    });
  } else {
    onProgress?.({
      phase: 'loading-model',
      message: 'Iniciando sesión de Gemini Nano en Chrome...',
      progress: 15
    });
  }

  const { systemPrompt, userPrompt } = buildLyricsPrompt(request);
  const promptText = buildVariationAwareUserPrompt(
    userPrompt,
    request.language,
    request.variationSeed
  );

  let session: NativeLanguageModelSession | null = null;
  try {
    session = await api.create({
      ...ioOptions,
      initialPrompts: [{ role: 'system', content: systemPrompt }],
      signal,
      monitor(monitor) {
        monitor.addEventListener('downloadprogress', (event) => {
          const loaded = typeof event.loaded === 'number' ? event.loaded : 0;
          const total = typeof event.total === 'number' && event.total > 0 ? event.total : 1;
          const ratio = total === 1 && loaded <= 1 ? loaded : loaded / total;
          const pct = Math.max(1, Math.min(100, Math.round(ratio * 100)));
          onProgress?.({
            phase: 'downloading-model',
            message: `Descargando Gemini Nano (${pct}%)...`,
            progress: pct,
            loadedBytes: event.total && event.total > 1 ? loaded : undefined,
            totalBytes: event.total && event.total > 1 ? total : undefined
          });
        });
      }
    });

    if (signal?.aborted) {
      throw new Error('Generación con Gemini Nano cancelada por el usuario.');
    }

    onProgress?.({
      phase: 'generating',
      message: `Escribiendo con ${CHROME_AI_MODEL_LABEL}...`
    });

    let accumulated = '';
    if (typeof session.promptStreaming === 'function') {
      const stream = session.promptStreaming(promptText, { signal });
      await readStreamChunks(stream, (chunk) => {
        accumulated = mergeStreamingChunk(accumulated, chunk);
        onProgress?.({
          phase: 'generating',
          message: `Escribiendo con ${CHROME_AI_MODEL_LABEL}...`,
          partialText: sanitizeGeneratedLyrics(accumulated)
        });
      });
    } else {
      accumulated = await session.prompt(promptText, { signal });
    }

    const lyrics = sanitizeGeneratedLyrics(accumulated);
    if (!lyrics) {
      throw new Error(`${CHROME_AI_MODEL_LABEL} devolvió una respuesta vacía.`);
    }

    const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      lyrics,
      suggestedTitle:
        request.titleHint?.trim() || inferSuggestedTitle(request.description, request.language),
      engine: 'chrome_ai',
      model: CHROME_AI_MODEL_LABEL,
      elapsedMs: Math.max(1, Math.round(finishedAt - startedAt))
    };
  } catch (err) {
    throw formatChromeAiError(err);
  } finally {
    try {
      session?.destroy?.();
    } catch {
      // ignore destroy errors
    }
  }
}
