export interface SpotifyAlbumTrack {
  trackNumber: number;
  title: string;
  artist?: string;
  duration?: string;
  durationMs?: number;
  spotifyTrackUrl?: string;
}

export interface SpotifyAlbumDetails {
  id: string;
  title: string;
  artist: string;
  year: number;
  month?: number;
  releaseDate?: string;
  coverImage?: string;
  spotifyUrl: string;
  tracks: SpotifyAlbumTrack[];
}

export interface SpotifyTrackDetails {
  id: string;
  title: string;
  artist?: string;
  durationMs?: number;
  duration?: string;
  spotifyUrl: string;
}

export type SpotifyTrackFetchResult =
  | {
      success: true;
      source: 'spotify_api' | 'spotify_embed';
      track: SpotifyTrackDetails;
    }
  | {
      success: false;
      statusCode: number;
      error: string;
    };

export type SpotifyAlbumFetchResult =
  | {
      success: true;
      source: 'spotify_api' | 'spotify_embed' | 'spotify_oembed';
      album: SpotifyAlbumDetails;
      partial?: boolean;
      warning?: string;
    }
  | {
      success: false;
      statusCode: number;
      error: string;
      fallbackToManual: true;
    };

const SPOTIFY_ALBUM_ID_REGEX = /^[a-zA-Z0-9]{10,40}$/;

interface CachedSpotifyToken {
  accessToken: string;
  expiresAt: number;
}

const spotifyTokenCache = new Map<string, CachedSpotifyToken>();

export function clearSpotifyTokenCacheForTesting(): void {
  spotifyTokenCache.clear();
}

export function isValidSpotifyAlbumId(albumId: unknown): albumId is string {
  return typeof albumId === 'string' && SPOTIFY_ALBUM_ID_REGEX.test(albumId.trim());
}

export function isValidSpotifyTrackId(trackId: unknown): trackId is string {
  return typeof trackId === 'string' && SPOTIFY_ALBUM_ID_REGEX.test(trackId.trim());
}

export function extractSpotifyAlbumId(input: string): string | null {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/album\/([a-zA-Z0-9]{10,40})/);
  if (urlMatch && isValidSpotifyAlbumId(urlMatch[1])) {
    return urlMatch[1];
  }
  const uriMatch = trimmed.match(/^spotify:album:([a-zA-Z0-9]{10,40})$/);
  if (uriMatch && isValidSpotifyAlbumId(uriMatch[1])) {
    return uriMatch[1];
  }
  if (isValidSpotifyAlbumId(trimmed)) {
    return trimmed;
  }
  return null;
}

export function extractSpotifyTrackId(input: string): string | null {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/track\/([a-zA-Z0-9]{10,40})/);
  if (urlMatch && isValidSpotifyTrackId(urlMatch[1])) {
    return urlMatch[1];
  }
  const uriMatch = trimmed.match(/^spotify:track:([a-zA-Z0-9]{10,40})$/);
  if (uriMatch && isValidSpotifyTrackId(uriMatch[1])) {
    return uriMatch[1];
  }
  return null;
}

export function formatDurationMs(durationMs: unknown): string | undefined {
  const num = Number(durationMs);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  const totalSeconds = Math.round(num / 1000);
  if (totalSeconds <= 0) return undefined;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function parseReleaseYear(releaseDate: unknown): number {
  if (typeof releaseDate === 'string') {
    const match = releaseDate.match(/^(\d{4})/);
    if (match) {
      const yr = Number(match[1]);
      if (yr >= 1900 && yr <= 2100) return yr;
    }
  }
  return new Date().getFullYear();
}

export function parseReleaseMonth(releaseDate: unknown): number | undefined {
  if (typeof releaseDate !== 'string') return undefined;
  const match = releaseDate.trim().match(/^\d{4}-(\d{2})(?:-\d{2})?/);
  if (!match) return undefined;
  const month = Number(match[1]);
  return Number.isInteger(month) && month >= 1 && month <= 12 ? month : undefined;
}

function spotifyTrackUriToUrl(uri: unknown): string | undefined {
  if (typeof uri !== 'string') return undefined;
  const m = uri.match(/^spotify:track:([a-zA-Z0-9]{10,40})$/);
  return m ? `https://open.spotify.com/track/${m[1]}` : undefined;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getClientCredentialsToken(
  clientId: string,
  clientSecret: string,
  fetchImpl: typeof fetch
): Promise<string | null> {
  const cached = spotifyTokenCache.get(clientId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.accessToken;
  }

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
  const res = await fetchWithTimeout(fetchImpl, 'https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: 'grant_type=client_credentials'
  });

  if (!res.ok) {
    return null;
  }

  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data?.access_token) return null;

  const ttlMs = Math.max(60_000, ((data.expires_in || 3600) - 30) * 1000);
  spotifyTokenCache.set(clientId, {
    accessToken: data.access_token,
    expiresAt: Date.now() + ttlMs
  });

  return data.access_token;
}

async function fetchViaSpotifyWebApi(
  albumId: string,
  clientId: string,
  clientSecret: string,
  fetchImpl: typeof fetch
): Promise<SpotifyAlbumDetails | null> {
  const token = await getClientCredentialsToken(clientId, clientSecret, fetchImpl);
  if (!token) return null;

  const albumUrl = `https://api.spotify.com/v1/albums/${encodeURIComponent(albumId)}?market=ES`;
  const res = await fetchWithTimeout(fetchImpl, albumUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json'
    }
  });

  if (!res.ok) return null;
  const data = (await res.json()) as any;
  if (!data || !data.name) return null;

  const rawItems: any[] = Array.isArray(data.tracks?.items) ? [...data.tracks.items] : [];
  let nextUrl: string | null = typeof data.tracks?.next === 'string' ? data.tracks.next : null;
  let pages = 0;

  while (nextUrl && pages < 4) {
    if (!nextUrl.startsWith('https://api.spotify.com/v1/')) break;
    pages += 1;
    const pageRes = await fetchWithTimeout(fetchImpl, nextUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json'
      }
    });
    if (!pageRes.ok) break;
    const pageData = (await pageRes.json()) as any;
    if (Array.isArray(pageData?.items)) {
      rawItems.push(...pageData.items);
    }
    nextUrl = typeof pageData?.next === 'string' ? pageData.next : null;
  }

  const albumArtists = Array.isArray(data.artists)
    ? data.artists.map((a: any) => a?.name).filter(Boolean).join(', ')
    : '';

  const tracks: SpotifyAlbumTrack[] = rawItems
    .filter(item => item && item.name)
    .map((item, idx) => ({
      trackNumber: Number(item.track_number) || idx + 1,
      title: String(item.name).trim(),
      artist:
        (Array.isArray(item.artists)
          ? item.artists.map((a: any) => a?.name).filter(Boolean).join(', ')
          : '') || albumArtists,
      durationMs: typeof item.duration_ms === 'number' ? item.duration_ms : undefined,
      duration: formatDurationMs(item.duration_ms),
      spotifyTrackUrl: item.external_urls?.spotify || spotifyTrackUriToUrl(item.uri)
    }));

  return {
    id: albumId,
    title: String(data.name).trim(),
    artist: albumArtists || 'Artista desconocido',
    year: parseReleaseYear(data.release_date),
    month: parseReleaseMonth(data.release_date),
    releaseDate: typeof data.release_date === 'string' ? data.release_date : undefined,
    coverImage: Array.isArray(data.images) && data.images[0]?.url ? String(data.images[0].url) : undefined,
    spotifyUrl: data.external_urls?.spotify || `https://open.spotify.com/album/${albumId}`,
    tracks
  };
}

async function fetchViaSpotifyEmbed(
  albumId: string,
  fetchImpl: typeof fetch
): Promise<SpotifyAlbumDetails | null> {
  const embedUrl = `https://open.spotify.com/embed/album/${encodeURIComponent(albumId)}`;
  const res = await fetchWithTimeout(fetchImpl, embedUrl, {
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': 'Mozilla/5.0 (compatible; Cancionero/1.0)'
    }
  });
  if (!res.ok) return null;

  const html = await res.text();
  const nextDataMatch = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!nextDataMatch || !nextDataMatch[1]) return null;

  let nextData: any;
  try {
    nextData = JSON.parse(nextDataMatch[1]);
  } catch {
    return null;
  }

  const entity = nextData?.props?.pageProps?.state?.data?.entity;
  if (!entity || (!entity.name && !entity.title)) return null;

  const title = String(entity.name || entity.title).trim();
  const artistFromList = Array.isArray(entity.artists)
    ? entity.artists.map((a: any) => a?.name).filter(Boolean).join(', ')
    : '';
  const artist = String(artistFromList || entity.subtitle || '').trim();
  const releaseIso = entity.releaseDate?.isoString;

  const coverSources: any[] =
    entity.coverArt?.sources ||
    entity.visualIdentity?.image ||
    [];
  const bestCover = Array.isArray(coverSources) && coverSources.length > 0
    ? String(coverSources[0]?.url || '')
    : undefined;

  const rawTracks: any[] = Array.isArray(entity.trackList) ? entity.trackList : [];
  const tracks: SpotifyAlbumTrack[] = rawTracks
    .filter(item => item && (item.title || item.name))
    .map((item, idx) => ({
      trackNumber: idx + 1,
      title: String(item.title || item.name).trim(),
      artist: typeof item.subtitle === 'string' && item.subtitle.trim() ? item.subtitle.trim() : artist || undefined,
      durationMs: typeof item.duration === 'number' ? item.duration : undefined,
      duration: formatDurationMs(item.duration),
      spotifyTrackUrl: spotifyTrackUriToUrl(item.uri)
    }));

  if (tracks.length === 0) return null;

  return {
    id: albumId,
    title,
    artist: artist || 'Artista desconocido',
    year: parseReleaseYear(releaseIso),
    month: parseReleaseMonth(releaseIso),
    releaseDate: typeof releaseIso === 'string' ? releaseIso : undefined,
    coverImage: bestCover || undefined,
    spotifyUrl: `https://open.spotify.com/album/${albumId}`,
    tracks
  };
}

async function fetchViaSpotifyOEmbed(
  albumId: string,
  fetchImpl: typeof fetch
): Promise<SpotifyAlbumDetails | null> {
  const targetUrl = `https://open.spotify.com/album/${encodeURIComponent(albumId)}`;
  const oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(targetUrl)}`;
  const res = await fetchWithTimeout(fetchImpl, oembedUrl, {
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) return null;

  const data = (await res.json()) as any;
  if (!data || !data.title) return null;

  return {
    id: albumId,
    title: String(data.title).trim(),
    artist: typeof data.author_name === 'string' ? data.author_name.trim() : '',
    year: new Date().getFullYear(),
    coverImage: typeof data.thumbnail_url === 'string' ? data.thumbnail_url : undefined,
    spotifyUrl: targetUrl,
    tracks: []
  };
}

export async function fetchSpotifyAlbumDetails(
  rawAlbumId: string,
  options: {
    clientId?: string;
    clientSecret?: string;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<SpotifyAlbumFetchResult> {
  const albumId = typeof rawAlbumId === 'string' ? rawAlbumId.trim() : '';
  if (!isValidSpotifyAlbumId(albumId)) {
    return {
      success: false,
      statusCode: 400,
      error: 'ID de álbum de Spotify inválido. Verifica el enlace e inténtalo de nuevo.',
      fallbackToManual: true
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const clientId = (options.clientId ?? process.env.SPOTIFY_CLIENT_ID ?? '').trim();
  const clientSecret = (options.clientSecret ?? process.env.SPOTIFY_CLIENT_SECRET ?? '').trim();

  // 1. Official Spotify Web API via Client Credentials Flow when configured
  if (clientId && clientSecret) {
    try {
      const apiAlbum = await fetchViaSpotifyWebApi(albumId, clientId, clientSecret, fetchImpl);
      if (apiAlbum) {
        return {
          success: true,
          source: 'spotify_api',
          album: apiAlbum
        };
      }
    } catch {
      // Fall through to public embed/oEmbed fallback
    }
  }

  // 2. Public Spotify Embed (__NEXT_DATA__) fallback
  try {
    const embedAlbum = await fetchViaSpotifyEmbed(albumId, fetchImpl);
    if (embedAlbum) {
      return {
        success: true,
        source: 'spotify_embed',
        album: embedAlbum
      };
    }
  } catch {
    // Fall through to oEmbed fallback
  }

  // 3. Spotify oEmbed partial metadata fallback (title + coverImage)
  try {
    const oembedAlbum = await fetchViaSpotifyOEmbed(albumId, fetchImpl);
    if (oembedAlbum) {
      return {
        success: true,
        source: 'spotify_oembed',
        partial: true,
        warning:
          'Se recuperaron el título y la portada vía Spotify oEmbed. Completa el artista y la lista de pistas manualmente.',
        album: oembedAlbum
      };
    }
  } catch {
    // Fall through to manual mode
  }

  return {
    success: false,
    statusCode: 502,
    error:
      'No se pudo obtener automáticamente el álbum desde Spotify. Completa los detalles manualmente.',
    fallbackToManual: true
  };
}

async function fetchSpotifyTrackViaWebApi(
  trackId: string,
  clientId: string,
  clientSecret: string,
  fetchImpl: typeof fetch
): Promise<SpotifyTrackDetails | null> {
  const token = await getClientCredentialsToken(clientId, clientSecret, fetchImpl);
  if (!token) return null;

  const trackUrl = `https://api.spotify.com/v1/tracks/${encodeURIComponent(trackId)}?market=ES`;
  const res = await fetchWithTimeout(fetchImpl, trackUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json'
    }
  });
  if (!res.ok) return null;

  const data = (await res.json()) as any;
  if (!data || !data.name) return null;

  const durationMs = typeof data.duration_ms === 'number' && data.duration_ms > 0 ? data.duration_ms : undefined;
  const artist = Array.isArray(data.artists)
    ? data.artists.map((a: any) => a?.name).filter(Boolean).join(', ')
    : undefined;

  return {
    id: trackId,
    title: String(data.name).trim(),
    artist: artist || undefined,
    durationMs,
    duration: formatDurationMs(durationMs),
    spotifyUrl: data.external_urls?.spotify || `https://open.spotify.com/track/${trackId}`
  };
}

async function fetchSpotifyTrackViaEmbed(
  trackId: string,
  fetchImpl: typeof fetch
): Promise<SpotifyTrackDetails | null> {
  const embedUrl = `https://open.spotify.com/embed/track/${encodeURIComponent(trackId)}`;
  const res = await fetchWithTimeout(fetchImpl, embedUrl, {
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': 'Mozilla/5.0 (compatible; Cancionero/1.0)'
    }
  });
  if (!res.ok) return null;

  const html = await res.text();
  const nextDataMatch = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!nextDataMatch || !nextDataMatch[1]) return null;

  let nextData: any;
  try {
    nextData = JSON.parse(nextDataMatch[1]);
  } catch {
    return null;
  }

  const entity = nextData?.props?.pageProps?.state?.data?.entity;
  if (!entity || (!entity.name && !entity.title)) return null;

  const durationMs = typeof entity.duration === 'number' && entity.duration > 0 ? entity.duration : undefined;
  if (!durationMs) return null;

  const artistFromList = Array.isArray(entity.artists)
    ? entity.artists.map((a: any) => a?.name).filter(Boolean).join(', ')
    : '';
  const artist = String(artistFromList || entity.subtitle || '').trim() || undefined;

  return {
    id: trackId,
    title: String(entity.name || entity.title).trim(),
    artist,
    durationMs,
    duration: formatDurationMs(durationMs),
    spotifyUrl: `https://open.spotify.com/track/${trackId}`
  };
}

export async function fetchSpotifyTrackDetails(
  rawTrackId: string,
  options: {
    clientId?: string;
    clientSecret?: string;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<SpotifyTrackFetchResult> {
  const trackId = typeof rawTrackId === 'string' ? rawTrackId.trim() : '';
  if (!isValidSpotifyTrackId(trackId)) {
    return {
      success: false,
      statusCode: 400,
      error: 'ID de pista de Spotify inválido.'
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const clientId = (options.clientId ?? process.env.SPOTIFY_CLIENT_ID ?? '').trim();
  const clientSecret = (options.clientSecret ?? process.env.SPOTIFY_CLIENT_SECRET ?? '').trim();

  if (clientId && clientSecret) {
    try {
      const apiTrack = await fetchSpotifyTrackViaWebApi(trackId, clientId, clientSecret, fetchImpl);
      if (apiTrack && apiTrack.durationMs) {
        return {
          success: true,
          source: 'spotify_api',
          track: apiTrack
        };
      }
    } catch {
      // Fall through to public embed fallback
    }
  }

  try {
    const embedTrack = await fetchSpotifyTrackViaEmbed(trackId, fetchImpl);
    if (embedTrack && embedTrack.durationMs) {
      return {
        success: true,
        source: 'spotify_embed',
        track: embedTrack
      };
    }
  } catch {
    // Fall through
  }

  return {
    success: false,
    statusCode: 502,
    error: 'No se pudo obtener la duración de la pista desde Spotify.'
  };
}
