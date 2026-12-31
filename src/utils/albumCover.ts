import {
  AlbumCoverSet,
  AlbumCoverVariant,
  PendingAlbumCoverFile
} from '../types/album';
import { resolveAppUrl } from './appUrl';

/**
 * Standard responsive widths (in physical pixels) to cover:
 * - 160w: compact thumbnails & low-bandwidth mobile 1x
 * - 320w: desktop album card / detail view at 1x DPR
 * - 480w: mobile single-column card at 1x DPR
 * - 640w: desktop card / detail view at 2x Retina DPR
 * - 960w: mobile 2x DPR & desktop 3x DPR
 * - 1280w: mobile 3x DPR & crisp high-density displays
 */
export const ALBUM_COVER_WIDTHS = [160, 320, 480, 640, 960, 1280] as const;

export const MAX_COVER_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

export const ALBUM_CARD_COVER_SIZES =
  '(max-width: 639px) calc(100vw - 4.5rem), (max-width: 1023px) calc(50vw - 4rem), (max-width: 1279px) calc(33vw - 3.5rem), 320px';

export const ALBUM_DETAIL_COVER_SIZES =
  '(max-width: 767px) min(calc(100vw - 2rem), 320px), (max-width: 1023px) 260px, 320px';

// Session-local object/data URL cache for newly uploaded covers before static CDN/Pages rebuilds
const sessionCoverPreviewCache = new Map<string, string>();

export function registerSessionCoverPreviews(files: PendingAlbumCoverFile[]): void {
  for (const file of files) {
    if (!file.publicPath || !file.base64Content) continue;
    const mime =
      file.format === 'webp'
        ? 'image/webp'
        : file.format === 'png'
          ? 'image/png'
          : 'image/jpeg';
    sessionCoverPreviewCache.set(file.publicPath, `data:${mime};base64,${file.base64Content}`);
  }
}

export function getSessionCoverPreview(publicPath?: string | null): string | undefined {
  if (!publicPath) return undefined;
  return sessionCoverPreviewCache.get(publicPath.replace(/^\/+/, ''));
}

export function sanitizeAlbumSlug(raw: unknown): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/(^-+|-+$)/g, '')
    .slice(0, 80);
  return cleaned || 'album';
}

/**
 * Computes responsive target widths without upscaling beyond sourceWidth.
 */
export function computeTargetCoverWidths(sourceWidth: number): number[] {
  const safeWidth = Math.max(1, Math.round(sourceWidth));
  const cappedMax = Math.min(safeWidth, 1280);
  const widths: number[] = ALBUM_COVER_WIDTHS.filter((w) => w <= cappedMax);

  if (widths.length === 0) {
    return [cappedMax];
  }

  // If the source image is between standard breakpoints (e.g. 800px), include its exact capped width
  // so 2x/3x screens still get full crispness without upscaling.
  const largestPreset = widths[widths.length - 1];
  if (cappedMax - largestPreset >= 64) {
    widths.push(cappedMax);
  }

  return widths;
}

/**
 * Builds an HTML `srcset` attribute string from variants.
 */
export function buildAlbumCoverSrcSet(
  variants: AlbumCoverVariant[] | undefined,
  urlResolver: (path: string) => string = (p) => getSessionCoverPreview(p) || resolveAppUrl(p)
): string {
  if (!Array.isArray(variants) || variants.length === 0) {
    return '';
  }

  const sorted = [...variants].sort((a, b) => a.width - b.width);
  return sorted.map((v) => `${urlResolver(v.path)} ${v.width}w`).join(', ');
}

/**
 * Collects all repository paths (`public/covers/...`) referenced by an AlbumCoverSet.
 */
export function collectCoverRepoPaths(coverSrcSet?: AlbumCoverSet | null): string[] {
  if (!coverSrcSet) return [];
  const paths = new Set<string>();

  const addPath = (publicPath?: string) => {
    if (!publicPath || typeof publicPath !== 'string') return;
    const clean = publicPath.trim().replace(/^\/+/, '');
    if (clean.startsWith('covers/') && !clean.includes('..') && !clean.includes('\\')) {
      paths.add(`public/${clean}`);
    }
  };

  addPath(coverSrcSet.fallbackPath);
  for (const v of coverSrcSet.webp || []) addPath(v.path);
  for (const v of coverSrcSet.fallback || []) addPath(v.path);

  return Array.from(paths);
}

/**
 * Validates that a cover URL or relative path is safe to render in `<img src>`.
 */
export function isSafeAlbumCoverSrc(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();

  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return false;
  }

  if (lower.startsWith('data:')) {
    return /^data:image\/(webp|jpeg|jpg|png|gif|avif);base64,/i.test(trimmed);
  }

  if (lower.startsWith('blob:') || lower.startsWith('https://') || lower.startsWith('http://')) {
    return true;
  }

  // Relative app path (e.g. "covers/mi-album/cover-abc-640w.jpg")
  return (
    !trimmed.startsWith('//') &&
    !trimmed.startsWith('/\\') &&
    !trimmed.includes('..') &&
    !trimmed.includes('\\')
  );
}

export interface ProcessedAlbumCoverResult {
  albumId: string;
  coverImage: string;
  coverSet: AlbumCoverSet;
  files: PendingAlbumCoverFile[];
  originalWidth: number;
  originalHeight: number;
}

/**
 * Rewrites generated cover file paths if the user changed the album title (and thus slug)
 * after uploading the image on a newly created album.
 */
export function remapProcessedCoverAlbumId(
  processed: ProcessedAlbumCoverResult,
  targetAlbumId: string
): ProcessedAlbumCoverResult {
  const safeTarget = sanitizeAlbumSlug(targetAlbumId);
  if (processed.albumId === safeTarget) {
    return processed;
  }

  const rewritePublicPath = (p: string): string => {
    const clean = p.replace(/^\/+/, '');
    const parts = clean.split('/');
    if (parts[0] === 'covers' && parts.length >= 3) {
      parts[1] = safeTarget;
      return parts.join('/');
    }
    return clean;
  };

  const rewriteVariant = (v: AlbumCoverVariant): AlbumCoverVariant => ({
    ...v,
    path: rewritePublicPath(v.path)
  });

  const files: PendingAlbumCoverFile[] = processed.files.map((f) => {
    const publicPath = rewritePublicPath(f.publicPath);
    return {
      ...f,
      publicPath,
      repoPath: `public/${publicPath}`
    };
  });

  return {
    ...processed,
    albumId: safeTarget,
    coverImage: rewritePublicPath(processed.coverImage),
    coverSet: {
      ...processed.coverSet,
      fallbackPath: rewritePublicPath(processed.coverSet.fallbackPath),
      webp: processed.coverSet.webp.map(rewriteVariant),
      fallback: processed.coverSet.fallback.map(rewriteVariant)
    },
    files
  };
}

export function formatBytesCompact(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
