import type { SavedAudioAnalysis } from '../types/song';
import { resolveAppUrl } from '../utils/appUrl';

const SAFE_SONG_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const analysisCache = new Map<string, SavedAudioAnalysis | null>();
const inflightRequests = new Map<string, Promise<SavedAudioAnalysis | null>>();

function isValidAnalysisPayload(payload: unknown): payload is SavedAudioAnalysis {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }
  const obj = payload as Record<string, unknown>;
  return (
    Array.isArray(obj.chords) ||
    Array.isArray(obj.sections) ||
    typeof obj.durationSeconds === 'number' ||
    typeof obj.referenceA4Hz === 'number' ||
    typeof obj.bpm === 'number' ||
    typeof obj.key === 'string'
  );
}

/**
 * Loads per-song audio analysis emitted at `public/analysis/<id>.json` on demand.
 * Results are cached in memory for the session (and by Workbox CacheFirst offline).
 */
export async function loadSongAudioAnalysis(
  songId: string,
  options: { forceRefresh?: boolean } = {}
): Promise<SavedAudioAnalysis | null> {
  const safeId = typeof songId === 'string' ? songId.trim() : '';
  if (!safeId || !SAFE_SONG_ID_REGEX.test(safeId)) {
    return null;
  }

  if (options.forceRefresh) {
    analysisCache.delete(safeId);
  } else if (analysisCache.has(safeId)) {
    return analysisCache.get(safeId) ?? null;
  }

  if (!options.forceRefresh) {
    const existingPromise = inflightRequests.get(safeId);
    if (existingPromise) {
      return existingPromise;
    }
  }

  const request = (async (): Promise<SavedAudioAnalysis | null> => {
    const bust = options.forceRefresh ? `?t=${Date.now()}` : '';
    const candidateUrls = Array.from(
      new Set([
        `${resolveAppUrl(`analysis/${encodeURIComponent(safeId)}.json`)}${bust}`,
        `/analysis/${encodeURIComponent(safeId)}.json${bust}`
      ])
    );

    for (const url of candidateUrls) {
      try {
        const res = await fetch(url, {
          headers: { Accept: 'application/json' },
          ...(options.forceRefresh ? { cache: 'no-store' as RequestCache } : {})
        });
        if (!res.ok) continue;
        const contentType = res.headers?.get?.('content-type') || '';
        if (contentType.includes('text/html')) continue;
        const parsed = await res.json();
        if (isValidAnalysisPayload(parsed)) {
          analysisCache.set(safeId, parsed);
          return parsed;
        }
      } catch {
        // Ignore network errors and try next candidate URL
      }
    }

    analysisCache.set(safeId, null);
    return null;
  })();

  inflightRequests.set(safeId, request);
  try {
    return await request;
  } finally {
    inflightRequests.delete(safeId);
  }
}

export function clearSongAnalysisCache(): void {
  analysisCache.clear();
  inflightRequests.clear();
}
