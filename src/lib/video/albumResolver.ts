import { Song } from '../../types/song';
import { Album } from '../../types/album';
import { resolveAppUrl } from '../../utils/appUrl';
import { getSessionCoverPreview, isSafeAlbumCoverSrc } from '../../utils/albumCover';
import { GitHubSyncService } from '../../services/githubSyncService';
import { normalizeMonth } from '../../utils/releaseDate';
import { VideoColorPalette } from './types';

export interface ResolvedSongAlbumContext {
  album: Album | null;
  coverUrl: string | null;
  fallbackCoverUrl: string | null;
  artistName: string;
  albumTitle: string;
  year?: number;
  month?: number;
  trackNumber?: number;
}

function buildRawGitHubCoverUrl(publicPath: string): string {
  const config = GitHubSyncService.getRemoteConfig();
  const clean = publicPath.replace(/^\/+/, '');
  return `https://raw.githubusercontent.com/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}/public/${clean}`;
}

function resolveCoverPath(rawPath?: string | null): { primary: string | null; fallback: string | null } {
  if (!rawPath || !isSafeAlbumCoverSrc(rawPath)) {
    return { primary: null, fallback: null };
  }
  const trimmed = rawPath.trim();
  const isExternal = /^https?:\/\//i.test(trimmed) || trimmed.startsWith('data:') || trimmed.startsWith('blob:');
  if (isExternal) {
    return { primary: trimmed, fallback: null };
  }
  const sessionCached = getSessionCoverPreview(trimmed);
  if (sessionCached) {
    return { primary: sessionCached, fallback: resolveAppUrl(trimmed) };
  }
  const localUrl = resolveAppUrl(trimmed);
  const githubFallback = trimmed.startsWith('covers/') ? buildRawGitHubCoverUrl(trimmed) : null;
  return { primary: localUrl, fallback: githubFallback };
}

export function resolveSongAlbumContext(song: Song, albums: Album[] = []): ResolvedSongAlbumContext {
  const matchedAlbum =
    albums.find((a) => song.albumId && a.id === song.albumId) ||
    albums.find((a) => a.tracks?.some((t) => t.songId === song.id)) ||
    albums.find((a) => song.albumTitle && a.title.toLowerCase() === song.albumTitle.toLowerCase()) ||
    null;

  const trackMatch = matchedAlbum?.tracks?.find((t) => t.songId === song.id);

  // Pick the highest resolution cover path available
  let rawCoverPath = song.coverImage || matchedAlbum?.coverImage || null;
  if (!song.coverImage && matchedAlbum?.coverSrcSet) {
    const variants = [
      ...(matchedAlbum.coverSrcSet.fallback || []),
      ...(matchedAlbum.coverSrcSet.webp || [])
    ].sort((a, b) => b.width - a.width);
    if (variants[0]?.path) {
      rawCoverPath = variants[0].path;
    } else if (matchedAlbum.coverSrcSet.fallbackPath) {
      rawCoverPath = matchedAlbum.coverSrcSet.fallbackPath;
    }
  }

  const { primary, fallback } = resolveCoverPath(rawCoverPath);

  return {
    album: matchedAlbum,
    coverUrl: primary,
    fallbackCoverUrl: fallback,
    artistName: matchedAlbum?.artist || 'Tony GB',
    albumTitle: song.albumTitle || matchedAlbum?.title || '',
    year: song.year || matchedAlbum?.year,
    month:
      normalizeMonth(song.month) ??
      (!song.year || song.year === matchedAlbum?.year ? normalizeMonth(matchedAlbum?.month) : undefined),
    trackNumber: song.trackNumber ?? trackMatch?.order
  };
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }

  return [h * 360, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * Extracts a balanced dark-studio color palette from a loaded album cover image.
 * Falls back safely to null if image pixels are tainted by CORS.
 */
export function extractPaletteFromCoverImage(img: HTMLImageElement | null): VideoColorPalette | null {
  if (!img || !img.complete || img.naturalWidth === 0) return null;

  try {
    const canvas = document.createElement('canvas');
    const size = 24;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;

    let bestScore = -1;
    let accentH = 38;
    let accentS = 0.78;
    let avgR = 0;
    let avgG = 0;
    let avgB = 0;
    let count = 0;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 128) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      avgR += r;
      avgG += g;
      avgB += b;
      count++;

      const [h, s, l] = rgbToHsl(r, g, b);
      // Prefer vivid, mid-luminance colors for accent
      const lumWeight = 1 - Math.abs(l - 0.52) * 1.4;
      const score = s * 2.2 + lumWeight;
      if (score > bestScore && l > 0.16 && l < 0.85) {
        bestScore = score;
        accentH = h;
        accentS = Math.max(0.48, Math.min(0.9, s));
      }
    }

    if (count === 0) return null;

    const [bgH, bgS] = rgbToHsl(avgR / count, avgG / count, avgB / count);
    const deepHue = bestScore > 0 ? bgH : accentH;
    const mutedSat = Math.min(0.42, Math.max(0.16, bgS * 0.65));

    const bgTop = hslToHex(deepHue, mutedSat, 0.08);
    const bgMid = hslToHex(deepHue, mutedSat * 1.15, 0.13);
    const bgBottom = hslToHex(deepHue, mutedSat * 0.85, 0.04);

    const primary = hslToHex(accentH, accentS, 0.6);
    const secondary = hslToHex((accentH + 18) % 360, accentS * 0.9, 0.46);
    const chordAccent = hslToHex(accentH, Math.min(0.95, accentS + 0.08), 0.72);

    // Compute approximate RGB for particles/spotlight
    const pr = parseInt(primary.slice(1, 3), 16);
    const pg = parseInt(primary.slice(3, 5), 16);
    const pb = parseInt(primary.slice(5, 7), 16);

    return {
      bgStops: [bgTop, bgMid, bgBottom],
      spotlightRgba: `rgba(${pr}, ${pg}, ${pb}, 0.18)`,
      surfaceBg: 'rgba(10, 11, 16, 0.72)',
      surfaceBorder: `rgba(${pr}, ${pg}, ${pb}, 0.30)`,
      primary,
      secondary,
      textPrimary: '#fafafa',
      textSecondary: 'rgba(250, 250, 250, 0.80)',
      textMuted: 'rgba(250, 250, 250, 0.56)',
      lyricBase: 'rgba(255, 255, 255, 0.36)',
      lyricHighlight: '#ffffff',
      chordAccent,
      particleRgb: `${pr}, ${pg}, ${pb}`
    };
  } catch {
    // Tainted canvas or image not CORS-accessible
    return null;
  }
}
