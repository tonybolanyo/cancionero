import { Song, SongStatus, SavedSetlist } from '../types/song';
import { Album } from '../types/album';
import { isValidPlayableAudioUrl } from './markdownParser';

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Strips prototype-polluting keys defensively from parsed JSON objects.
 */
export function stripDangerousKeys<T extends Record<string, unknown>>(obj: T): T {
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (!FORBIDDEN_OBJECT_KEYS.has(key)) {
      clean[key] = val;
    }
  }
  return clean as T;
}

/**
 * Validates external URLs (Spotify, YouTube, SoundCloud, Apple Music, cover images).
 * Rejects javascript:, vbscript:, data: (unless allowRasterImageDataUri), control chars, etc.
 */
export function sanitizeCatalogUrl(
  rawUrl: unknown,
  options: { allowRelative?: boolean; allowRasterImageDataUri?: boolean } = {}
): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed) || trimmed.length > 2048) {
    return undefined;
  }

  const compact = trimmed.replace(/[\u0000-\u0020\u007F]+/g, '');
  if (/^https?:\/\//i.test(compact)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  if (
    options.allowRasterImageDataUri &&
    /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
  ) {
    return trimmed;
  }

  if (options.allowRelative) {
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\') || trimmed.startsWith('\\')) return undefined;
    const beforeDelim = trimmed.split(/[/?#]/, 1)[0] || '';
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(beforeDelim)) {
      return undefined;
    }
    if (!trimmed.includes('..')) {
      return trimmed;
    }
  }

  return undefined;
}

function sanitizeOptionalString(value: unknown, maxLen: number = 1000): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function sanitizeRemoteSong(raw: unknown): Song | null {
  if (!isPlainRecord(raw)) return null;
  const safeObj = stripDangerousKeys(raw);

  const id = sanitizeOptionalString(safeObj.id, 160);
  const title = sanitizeOptionalString(safeObj.title, 300);
  if (!id || !title || id.includes('..') || id.includes('/') || id.includes('\\')) {
    return null;
  }

  const rawStatus = safeObj.status;
  const status: SongStatus =
    rawStatus === 'published' || rawStatus === 'draft' || rawStatus === 'private'
      ? rawStatus
      : 'draft';

  const yearNum = Number(safeObj.year);
  const year =
    Number.isFinite(yearNum) && yearNum >= 1900 && yearNum <= 2100
      ? Math.trunc(yearNum)
      : new Date().getFullYear();

  const monthNum = Number(safeObj.month);
  const month =
    Number.isFinite(monthNum) && monthNum >= 1 && monthNum <= 12
      ? Math.trunc(monthNum)
      : undefined;

  const tempoNum = Number(safeObj.tempo);
  const tempo =
    Number.isFinite(tempoNum) && tempoNum > 0 && tempoNum <= 400
      ? Math.round(tempoNum)
      : undefined;

  const trackNumberNum = Number(safeObj.trackNumber);
  const trackNumber =
    Number.isFinite(trackNumberNum) && trackNumberNum > 0 && trackNumberNum <= 999
      ? Math.trunc(trackNumberNum)
      : undefined;

  const cleanAudioUrl =
    typeof safeObj.audioUrl === 'string' &&
    !safeObj.audioUrl.startsWith('blob:') &&
    isValidPlayableAudioUrl(safeObj.audioUrl)
      ? safeObj.audioUrl.trim()
      : undefined;

  const cleanTakes = Array.isArray(safeObj.audioTakes)
    ? safeObj.audioTakes
        .filter((take): take is Record<string, unknown> => isPlainRecord(take))
        .map((take) => {
          const cleanTake = stripDangerousKeys(take);
          const takeId = sanitizeOptionalString(cleanTake.id, 120);
          const label = sanitizeOptionalString(cleanTake.label, 200);
          if (!takeId || !label) return null;
          const takeAudioUrl =
            typeof cleanTake.audioUrl === 'string' &&
            !cleanTake.audioUrl.startsWith('blob:') &&
            isValidPlayableAudioUrl(cleanTake.audioUrl)
              ? cleanTake.audioUrl.trim()
              : undefined;
          return {
            ...cleanTake,
            id: takeId,
            label,
            ...(takeAudioUrl ? { audioUrl: takeAudioUrl } : { audioUrl: undefined }),
            createdAt: sanitizeOptionalString(cleanTake.createdAt, 64) || new Date().toISOString()
          };
        })
        .filter((t): t is NonNullable<typeof t> => t !== null)
    : undefined;

  const tags = Array.isArray(safeObj.tags)
    ? safeObj.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 60))
        .slice(0, 30)
    : undefined;

  let cleanTakeSyncMap: Song['takeSyncMap'] | undefined = undefined;
  if (isPlainRecord(safeObj.takeSyncMap)) {
    const rawMap = stripDangerousKeys(safeObj.takeSyncMap);
    const out: Record<string, NonNullable<Song['takeSyncMap']>[string]> = {};
    for (const [k, v] of Object.entries(rawMap)) {
      if (!isPlainRecord(v)) continue;
      const entry = stripDangerousKeys(v);
      const offsetVal = typeof entry.offsetMs === 'number' && Number.isFinite(entry.offsetMs)
        ? Math.round(entry.offsetMs)
        : undefined;
      const silenceVal = typeof entry.leadingSilenceSec === 'number' && Number.isFinite(entry.leadingSilenceSec) && entry.leadingSilenceSec >= 0
        ? Number(entry.leadingSilenceSec.toFixed(3))
        : undefined;
      out[k.slice(0, 120)] = {
        ...(typeof entry.lrc === 'string' ? { lrc: entry.lrc } : {}),
        ...(isPlainRecord(entry.audioAnalysis) ? { audioAnalysis: stripDangerousKeys(entry.audioAnalysis) as unknown as Song['audioAnalysis'] } : {}),
        ...(offsetVal !== undefined ? { offsetMs: offsetVal } : {}),
        ...(silenceVal !== undefined ? { leadingSilenceSec: silenceVal } : {})
      };
    }
    if (Object.keys(out).length > 0) cleanTakeSyncMap = out;
  }

  const now = new Date().toISOString();

  return {
    ...(safeObj as unknown as Song),
    id,
    title,
    status,
    year,
    ...(month !== undefined ? { month } : {}),
    genre: sanitizeOptionalString(safeObj.genre, 120) || 'Canción de Autor',
    key: sanitizeOptionalString(safeObj.key, 30) || 'Am',
    ...(tempo !== undefined ? { tempo } : {}),
    ...(trackNumber !== undefined ? { trackNumber } : {}),
    spotifyUrl: sanitizeCatalogUrl(safeObj.spotifyUrl),
    appleMusicUrl: sanitizeCatalogUrl(safeObj.appleMusicUrl),
    youtubeUrl: sanitizeCatalogUrl(safeObj.youtubeUrl),
    soundcloudUrl: sanitizeCatalogUrl(safeObj.soundcloudUrl),
    coverImage: sanitizeCatalogUrl(safeObj.coverImage, {
      allowRelative: true,
      allowRasterImageDataUri: true
    }),
    audioUrl: cleanAudioUrl,
    ...(cleanTakes && cleanTakes.length > 0 ? { audioTakes: cleanTakes } : { audioTakes: undefined }),
    ...(cleanTakeSyncMap ? { takeSyncMap: cleanTakeSyncMap } : { takeSyncMap: undefined }),
    ...(tags && tags.length > 0 ? { tags } : { tags: undefined }),
    lyrics: typeof safeObj.lyrics === 'string' ? safeObj.lyrics : '',
    createdAt: sanitizeOptionalString(safeObj.createdAt, 64) || now,
    updatedAt: sanitizeOptionalString(safeObj.updatedAt, 64) || now
  };
}

export function sanitizeRemoteSongs(rawList: unknown): Song[] {
  if (!Array.isArray(rawList)) return [];
  const out: Song[] = [];
  for (const item of rawList) {
    const clean = sanitizeRemoteSong(item);
    if (clean) out.push(clean);
  }
  return out;
}

export function sanitizeRemoteAlbum(raw: unknown): Album | null {
  if (!isPlainRecord(raw)) return null;
  const safeObj = stripDangerousKeys(raw);

  const id = sanitizeOptionalString(safeObj.id, 140);
  const title = sanitizeOptionalString(safeObj.title, 250);
  if (!id || !title || id.includes('..') || id.includes('/') || id.includes('\\')) {
    return null;
  }

  const tracks = Array.isArray(safeObj.tracks)
    ? safeObj.tracks
        .filter((t): t is Record<string, unknown> => isPlainRecord(t))
        .map((t, idx) => {
          const ct = stripDangerousKeys(t);
          const trackTitle = sanitizeOptionalString(ct.title, 250);
          if (!trackTitle) return null;
          const orderNum = Number(ct.order);
          return {
            ...ct,
            title: trackTitle,
            order: Number.isFinite(orderNum) && orderNum > 0 ? Math.trunc(orderNum) : idx + 1
          };
        })
        .filter((t): t is NonNullable<typeof t> => t !== null)
    : [];

  return {
    ...(safeObj as unknown as Album),
    id,
    title,
    coverImage: sanitizeCatalogUrl(safeObj.coverImage, {
      allowRelative: true,
      allowRasterImageDataUri: true
    }),
    spotifyUrl: sanitizeCatalogUrl(safeObj.spotifyUrl),
    youtubeUrl: sanitizeCatalogUrl(safeObj.youtubeUrl),
    appleMusicUrl: sanitizeCatalogUrl(safeObj.appleMusicUrl),
    soundcloudUrl: sanitizeCatalogUrl(safeObj.soundcloudUrl),
    tracks
  };
}

export function sanitizeRemoteAlbums(rawList: unknown): Album[] {
  if (!Array.isArray(rawList)) return [];
  const out: Album[] = [];
  for (const item of rawList) {
    const clean = sanitizeRemoteAlbum(item);
    if (clean) out.push(clean);
  }
  return out;
}

export function sanitizeRemoteSetlists(rawList: unknown): SavedSetlist[] {
  if (!Array.isArray(rawList)) return [];
  const out: SavedSetlist[] = [];
  for (const item of rawList) {
    if (!isPlainRecord(item)) continue;
    const safeObj = stripDangerousKeys(item);
    const id = sanitizeOptionalString(safeObj.id, 140);
    const name = sanitizeOptionalString(safeObj.name, 200);
    if (!id || !name || !Array.isArray(safeObj.songIds)) continue;

    const songIds = safeObj.songIds
      .filter((sid): sid is string => typeof sid === 'string' && sid.trim().length > 0)
      .map((sid) => sid.trim().slice(0, 160));

    const cleanCues: Record<string, string> = {};
    if (isPlainRecord(safeObj.cues)) {
      for (const [k, v] of Object.entries(stripDangerousKeys(safeObj.cues))) {
        if (typeof v === 'string') {
          cleanCues[k] = v.slice(0, 500);
        }
      }
    }

    out.push({
      id,
      name,
      songIds,
      cues: cleanCues,
      updatedAt: sanitizeOptionalString(safeObj.updatedAt, 64) || new Date().toISOString()
    });
  }
  return out;
}
