import {
  LyricsGenerationRequest,
  LyricsGenerationResult,
  OllamaModelInfo
} from '../types/lyricsGeneration';
import {
  buildLyricsPrompt,
  inferSuggestedTitle,
  sanitizeGeneratedLyrics
} from '../lib/lyrics/lyricsPromptBuilder';

export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';

/**
 * Validates and normalizes an Ollama server base URL to prevent invalid protocols.
 */
export function normalizeOllamaBaseUrl(rawUrl?: string): string {
  const candidate = (rawUrl || DEFAULT_OLLAMA_BASE_URL).trim();
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('La URL de Ollama no es válida. Ejemplo: http://localhost:11434');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('La URL de Ollama debe usar protocolo http:// o https://.');
  }
  // Remove trailing slash
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

function isMixedContentLikely(targetUrl: string): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.protocol === 'https:' && targetUrl.startsWith('http://');
}

function formatOllamaConnectionError(err: unknown, baseUrl: string): Error {
  const baseMessage = err instanceof Error ? err.message : String(err);
  if (err instanceof Error && err.name === 'AbortError') {
    return new Error('Generación con Ollama cancelada por el usuario.');
  }
  const hints: string[] = [
    `No se pudo conectar con Ollama en ${baseUrl}.`,
    'Verifica que Ollama esté en ejecución en tu equipo.'
  ];
  if (isMixedContentLikely(baseUrl)) {
    hints.push('Nota: al abrir la app por HTTPS, algunos navegadores bloquean peticiones HTTP locales (o usa un túnel HTTPS).');
  }
  hints.push('Si Ollama está abierto, habilita CORS con: OLLAMA_ORIGINS="*" ollama serve.');
  if (baseMessage && !/failed to fetch|networkerror/i.test(baseMessage)) {
    hints.push(`Detalle: ${baseMessage}`);
  }
  return new Error(hints.join(' '));
}

interface OllamaTagsPayload {
  models?: Array<{
    name?: string;
    model?: string;
    size?: number;
    modified_at?: string;
    details?: {
      parameter_size?: string;
    };
  }>;
}

export async function listOllamaModels(
  baseUrl?: string,
  signal?: AbortSignal
): Promise<OllamaModelInfo[]> {
  const normalized = normalizeOllamaBaseUrl(baseUrl);
  try {
    const response = await fetch(`${normalized}/api/tags`, {
      method: 'GET',
      signal
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const payload = (await response.json()) as OllamaTagsPayload;
    const rows = Array.isArray(payload.models) ? payload.models : [];
    return rows
      .map((item) => ({
        name: String(item.name || item.model || '').trim(),
        sizeBytes: typeof item.size === 'number' ? item.size : undefined,
        modifiedAt: item.modified_at,
        parameterSize: item.details?.parameter_size
      }))
      .filter((item) => item.name.length > 0);
  } catch (err) {
    throw formatOllamaConnectionError(err, normalized);
  }
}

interface OllamaChatChunk {
  message?: {
    content?: string;
  };
  response?: string;
  done?: boolean;
  error?: string;
}

export async function generateLyricsWithOllama(
  request: LyricsGenerationRequest,
  onPartial?: (partialText: string) => void,
  signal?: AbortSignal
): Promise<LyricsGenerationResult> {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const baseUrl = normalizeOllamaBaseUrl(request.ollamaBaseUrl);
  const model = (request.ollamaModel || '').trim();
  if (!model) {
    throw new Error('Selecciona o escribe el nombre de un modelo de Ollama (por ejemplo: llama3.2 o qwen2.5:3b).');
  }

  const { systemPrompt, userPrompt } = buildLyricsPrompt(request);

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      signal,
      body: JSON.stringify({
        model,
        stream: true,
        options: {
          temperature: request.temperature ?? 0.8
        },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
  } catch (err) {
    throw formatOllamaConnectionError(err, baseUrl);
  }

  if (!response.ok) {
    const errBody = await response.text().catch(() => '');
    throw new Error(
      `Ollama respondió con error (${response.status})${errBody ? `: ${errBody.slice(0, 180)}` : '.'} Comprueba que el modelo "${model}" esté descargado (ollama pull ${model}).`
    );
  }

  let accumulated = '';

  if (response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          let chunk: OllamaChatChunk;
          try {
            chunk = JSON.parse(line) as OllamaChatChunk;
          } catch {
            continue;
          }
          if (chunk.error) {
            throw new Error(`Error de Ollama: ${chunk.error}`);
          }
          const delta = chunk.message?.content ?? chunk.response ?? '';
          if (delta) {
            accumulated += delta;
            onPartial?.(sanitizeGeneratedLyrics(accumulated));
          }
        }
      }

      if (buffer.trim()) {
        try {
          const chunk = JSON.parse(buffer.trim()) as OllamaChatChunk;
          const delta = chunk.message?.content ?? chunk.response ?? '';
          if (delta) {
            accumulated += delta;
          }
        } catch {
          // ignore trailing partial chunk
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('Generación con Ollama cancelada por el usuario.');
      }
      throw err;
    }
  } else {
    const payload = (await response.json()) as OllamaChatChunk;
    accumulated = payload.message?.content ?? payload.response ?? '';
  }

  const lyrics = sanitizeGeneratedLyrics(accumulated);
  if (!lyrics) {
    throw new Error(`El modelo "${model}" en Ollama devolvió una respuesta vacía.`);
  }

  const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    lyrics,
    suggestedTitle: request.titleHint?.trim() || inferSuggestedTitle(request.description, request.language),
    engine: 'ollama',
    model,
    elapsedMs: Math.max(1, Math.round(finishedAt - startedAt))
  };
}
