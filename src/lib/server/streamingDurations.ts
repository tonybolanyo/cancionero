import {
  extractSpotifyAlbumId,
  extractSpotifyTrackId,
  fetchSpotifyAlbumDetails,
  fetchSpotifyTrackDetails,
  SpotifyAlbumDetails,
  SpotifyTrackDetails
} from './spotifyAlbum';
import {
  fetchSoundCloudResourceDetails,
  normalizeSoundCloudResourceUrl,
  SoundCloudResourceDetails
} from './soundcloudMetadata';

export interface StreamingDurationBatchRequest {
  spotifyUrls?: unknown;
  soundcloudUrls?: unknown;
}

export interface StreamingDurationBatchResponse {
  success: true;
  spotifyAlbums: Record<string, SpotifyAlbumDetails>;
  spotifyTracks: Record<string, SpotifyTrackDetails>;
  soundcloud: Record<string, SoundCloudResourceDetails>;
}

interface CacheEntry<T> {
  value: T | null;
  expiresAt: number;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 2 * 60 * 1000;
const MAX_URLS_PER_PLATFORM = 12;

const spotifyAlbumCache = new Map<string, CacheEntry<SpotifyAlbumDetails>>();
const spotifyTrackCache = new Map<string, CacheEntry<SpotifyTrackDetails>>();
const soundcloudCache = new Map<string, CacheEntry<SoundCloudResourceDetails>>();

export function clearStreamingDurationCacheForTesting(): void {
  spotifyAlbumCache.clear();
  spotifyTrackCache.clear();
  soundcloudCache.clear();
}

function isAllowedSpotifyUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('spotify:album:') || trimmed.startsWith('spotify:track:')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.hostname.toLowerCase() === 'open.spotify.com' &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

export async function resolveStreamingDurationsBatch(
  body: StreamingDurationBatchRequest,
  options: {
    clientId?: string;
    clientSecret?: string;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<StreamingDurationBatchResponse> {
  const now = Date.now();
  const rawSpotifyUrls = Array.isArray(body?.spotifyUrls) ? body.spotifyUrls : [];
  const rawSoundcloudUrls = Array.isArray(body?.soundcloudUrls) ? body.soundcloudUrls : [];

  const spotifyAlbumIds: string[] = [];
  const spotifyTrackIds: string[] = [];
  const seenAlbumIds = new Set<string>();
  const seenTrackIds = new Set<string>();

  for (const raw of rawSpotifyUrls) {
    if (!isAllowedSpotifyUrl(raw)) continue;
    const albumId = extractSpotifyAlbumId(raw);
    if (albumId && !seenAlbumIds.has(albumId) && spotifyAlbumIds.length < MAX_URLS_PER_PLATFORM) {
      seenAlbumIds.add(albumId);
      spotifyAlbumIds.push(albumId);
      continue;
    }
    const trackId = extractSpotifyTrackId(raw);
    if (trackId && !seenTrackIds.has(trackId) && spotifyTrackIds.length < MAX_URLS_PER_PLATFORM) {
      seenTrackIds.add(trackId);
      spotifyTrackIds.push(trackId);
    }
  }

  const normalizedScUrls: string[] = [];
  const seenScUrls = new Set<string>();
  for (const raw of rawSoundcloudUrls) {
    const normalized = normalizeSoundCloudResourceUrl(raw);
    if (normalized && !seenScUrls.has(normalized) && normalizedScUrls.length < MAX_URLS_PER_PLATFORM) {
      seenScUrls.add(normalized);
      normalizedScUrls.push(normalized);
    }
  }

  const spotifyAlbums: Record<string, SpotifyAlbumDetails> = {};
  const spotifyTracks: Record<string, SpotifyTrackDetails> = {};
  const soundcloud: Record<string, SoundCloudResourceDetails> = {};

  await Promise.all([
    ...spotifyAlbumIds.map(async (albumId) => {
      const cached = spotifyAlbumCache.get(albumId);
      if (cached && now < cached.expiresAt) {
        if (cached.value) spotifyAlbums[albumId] = cached.value;
        return;
      }
      const res = await fetchSpotifyAlbumDetails(albumId, options);
      if (res.success && res.album.tracks.length > 0) {
        spotifyAlbumCache.set(albumId, { value: res.album, expiresAt: Date.now() + CACHE_TTL_MS });
        spotifyAlbums[albumId] = res.album;
      } else {
        spotifyAlbumCache.set(albumId, { value: null, expiresAt: Date.now() + NEGATIVE_CACHE_TTL_MS });
      }
    }),
    ...spotifyTrackIds.map(async (trackId) => {
      const cached = spotifyTrackCache.get(trackId);
      if (cached && now < cached.expiresAt) {
        if (cached.value) spotifyTracks[trackId] = cached.value;
        return;
      }
      const res = await fetchSpotifyTrackDetails(trackId, options);
      if (res.success && res.track.durationMs) {
        spotifyTrackCache.set(trackId, { value: res.track, expiresAt: Date.now() + CACHE_TTL_MS });
        spotifyTracks[trackId] = res.track;
      } else {
        spotifyTrackCache.set(trackId, { value: null, expiresAt: Date.now() + NEGATIVE_CACHE_TTL_MS });
      }
    }),
    ...normalizedScUrls.map(async (scUrl) => {
      const cached = soundcloudCache.get(scUrl);
      if (cached && now < cached.expiresAt) {
        if (cached.value) soundcloud[scUrl] = cached.value;
        return;
      }
      const res = await fetchSoundCloudResourceDetails(scUrl, { fetchImpl: options.fetchImpl });
      if (res.success) {
        soundcloudCache.set(scUrl, { value: res.resource, expiresAt: Date.now() + CACHE_TTL_MS });
        soundcloud[scUrl] = res.resource;
      } else {
        soundcloudCache.set(scUrl, { value: null, expiresAt: Date.now() + NEGATIVE_CACHE_TTL_MS });
      }
    })
  ]);

  return {
    success: true,
    spotifyAlbums,
    spotifyTracks,
    soundcloud
  };
}
