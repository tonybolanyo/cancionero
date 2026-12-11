import { formatDurationMs } from './spotifyAlbum';

export interface SoundCloudTrackMetadata {
  title: string;
  durationMs?: number;
  duration?: string;
  url?: string;
}

export interface SoundCloudResourceDetails {
  kind: 'track' | 'playlist';
  url: string;
  title?: string;
  totalDurationMs?: number;
  totalDuration?: string;
  tracks: SoundCloudTrackMetadata[];
}

export type SoundCloudFetchResult =
  | {
      success: true;
      source: 'soundcloud_hydration' | 'soundcloud_meta';
      resource: SoundCloudResourceDetails;
    }
  | {
      success: false;
      statusCode: number;
      unavailable: true;
      error: string;
    };

const SOUNDCLOUD_ALLOWED_HOSTS = new Set([
  'soundcloud.com',
  'www.soundcloud.com',
  'm.soundcloud.com'
]);

const NON_RESOURCE_ROOT_SEGMENTS = new Set([
  '',
  'search',
  'discover',
  'stream',
  'charts',
  'upload',
  'you',
  'settings',
  'pages',
  'terms-of-use',
  'privacy',
  'pro',
  'creators',
  'stations',
  'tags'
]);

/**
 * Validates and normalizes a SoundCloud track or set/playlist URL.
 * Rejects generic homepage/search/user-profile URLs and non-SoundCloud hosts (SSRF protection).
 */
export function normalizeSoundCloudResourceUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port && parsed.port !== '443' && parsed.port !== '80') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!SOUNDCLOUD_ALLOWED_HOSTS.has(host)) {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  // SoundCloud tracks are /<user>/<track> (>= 2 segments)
  // SoundCloud playlists/sets are /<user>/sets/<playlist> (>= 3 segments)
  if (segments.length < 2) {
    return null;
  }
  if (NON_RESOURCE_ROOT_SEGMENTS.has(segments[0].toLowerCase())) {
    return null;
  }
  if (segments.length === 2 && NON_RESOURCE_ROOT_SEGMENTS.has(segments[1].toLowerCase())) {
    return null;
  }

  // Canonicalize to https://soundcloud.com/<segments> without tracking query params
  return `https://soundcloud.com/${segments.join('/')}`;
}

/**
 * Parses ISO 8601 duration strings like `PT3M45S` or `PT1H02M15S` into milliseconds.
 */
export function parseIso8601DurationToMs(isoDuration: unknown): number | undefined {
  if (typeof isoDuration !== 'string') return undefined;
  const match = isoDuration.trim().match(/^PT?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (!match) return undefined;

  const hours = match[1] ? Number(match[1]) : 0;
  const mins = match[2] ? Number(match[2]) : 0;
  const secs = match[3] ? Number(match[3]) : 0;

  if (!Number.isFinite(hours) || !Number.isFinite(mins) || !Number.isFinite(secs)) {
    return undefined;
  }
  const totalSeconds = hours * 3600 + mins * 60 + secs;
  return totalSeconds > 0 ? Math.round(totalSeconds * 1000) : undefined;
}

function pickDurationMs(item: any): number | undefined {
  const candidates = [item?.full_duration, item?.duration];
  for (const val of candidates) {
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) {
      return Math.round(num);
    }
  }
  return undefined;
}

/**
 * Extracts SoundCloud track or playlist durations from HTML (`window.__sc_hydration` or schema metadata).
 */
export function parseSoundCloudHtml(html: string, canonicalUrl: string): SoundCloudResourceDetails | null {
  if (!html || typeof html !== 'string') return null;

  // 1. Parse window.__sc_hydration JSON payload embedded in SoundCloud pages
  const hydrationMarker = 'window.__sc_hydration';
  const markerIdx = html.indexOf(hydrationMarker);
  if (markerIdx >= 0) {
    const equalsIdx = html.indexOf('=', markerIdx);
    const scriptEndIdx = html.indexOf('</script>', markerIdx);
    if (equalsIdx >= 0 && scriptEndIdx > equalsIdx) {
      const rawSlice = html.slice(equalsIdx + 1, scriptEndIdx).trim().replace(/;\s*$/, '');
      try {
        const hydration = JSON.parse(rawSlice);
        if (Array.isArray(hydration)) {
          const playlistEntry = hydration.find((e: any) => e?.hydratable === 'playlist' && e?.data);
          if (playlistEntry?.data) {
            const p = playlistEntry.data;
            const rawTracks: any[] = Array.isArray(p.tracks) ? p.tracks : [];
            const tracks: SoundCloudTrackMetadata[] = rawTracks
              .filter((t) => t && (t.title || pickDurationMs(t)))
              .map((t) => {
                const dMs = pickDurationMs(t);
                return {
                  title: String(t.title || '').trim(),
                  durationMs: dMs,
                  duration: formatDurationMs(dMs),
                  url: typeof t.permalink_url === 'string' ? t.permalink_url : undefined
                };
              });

            const summedMs = tracks.reduce((acc, t) => acc + (t.durationMs || 0), 0);
            const totalDurationMs = pickDurationMs(p) || (summedMs > 0 ? summedMs : undefined);

            if (totalDurationMs || tracks.length > 0) {
              return {
                kind: 'playlist',
                url: canonicalUrl,
                title: typeof p.title === 'string' ? p.title.trim() : undefined,
                totalDurationMs,
                totalDuration: formatDurationMs(totalDurationMs),
                tracks
              };
            }
          }

          const soundEntry = hydration.find((e: any) => e?.hydratable === 'sound' && e?.data);
          if (soundEntry?.data) {
            const s = soundEntry.data;
            const dMs = pickDurationMs(s);
            if (dMs) {
              const title = typeof s.title === 'string' ? s.title.trim() : '';
              const trackUrl = typeof s.permalink_url === 'string' ? s.permalink_url : canonicalUrl;
              return {
                kind: 'track',
                url: canonicalUrl,
                title: title || undefined,
                totalDurationMs: dMs,
                totalDuration: formatDurationMs(dMs),
                tracks: [
                  {
                    title,
                    durationMs: dMs,
                    duration: formatDurationMs(dMs),
                    url: trackUrl
                  }
                ]
              };
            }
          }
        }
      } catch {
        // Fall through to metadata parser
      }
    }
  }

  // 2. Fallback: <meta itemprop="duration" content="PT3M45S"> + og:title
  const isoMatch =
    html.match(/<meta[^>]*itemprop=["']duration["'][^>]*content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*itemprop=["']duration["']/i);
  if (isoMatch?.[1]) {
    const durationMs = parseIso8601DurationToMs(isoMatch[1]);
    if (durationMs) {
      const titleMatch = html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i);
      const title = titleMatch?.[1]?.trim() || '';
      return {
        kind: canonicalUrl.includes('/sets/') ? 'playlist' : 'track',
        url: canonicalUrl,
        title: title || undefined,
        totalDurationMs: durationMs,
        totalDuration: formatDurationMs(durationMs),
        tracks: canonicalUrl.includes('/sets/')
          ? []
          : [
              {
                title,
                durationMs,
                duration: formatDurationMs(durationMs),
                url: canonicalUrl
              }
            ]
      };
    }
  }

  return null;
}

export async function fetchSoundCloudResourceDetails(
  rawUrl: string,
  options: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {}
): Promise<SoundCloudFetchResult> {
  const canonicalUrl = normalizeSoundCloudResourceUrl(rawUrl);
  if (!canonicalUrl) {
    return {
      success: false,
      statusCode: 400,
      unavailable: true,
      error: 'URL de SoundCloud no compatible o genérica (debe apuntar a una pista o playlist).'
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 7000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(canonicalUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': 'Mozilla/5.0 (compatible; Cancionero/1.0)'
      },
      signal: controller.signal
    });

    if (!res.ok) {
      return {
        success: false,
        statusCode: res.status || 502,
        unavailable: true,
        error: 'SoundCloud no devolvió información de duración disponible.'
      };
    }

    const html = await res.text();
    const parsed = parseSoundCloudHtml(html, canonicalUrl);
    if (!parsed) {
      return {
        success: false,
        statusCode: 404,
        unavailable: true,
        error: 'No se encontró duración en la página de SoundCloud.'
      };
    }

    return {
      success: true,
      source: parsed.tracks.length > 0 ? 'soundcloud_hydration' : 'soundcloud_meta',
      resource: parsed
    };
  } catch {
    return {
      success: false,
      statusCode: 502,
      unavailable: true,
      error: 'No se pudo consultar SoundCloud en este momento.'
    };
  } finally {
    clearTimeout(timer);
  }
}
