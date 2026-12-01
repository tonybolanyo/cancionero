import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import type {
  AlbumCoverSet,
  AlbumCoverVariant,
  PendingAlbumCoverFile
} from '../../types/album';
import {
  computeTargetCoverWidths,
  MAX_COVER_UPLOAD_BYTES,
  sanitizeAlbumSlug,
  type ProcessedAlbumCoverResult
} from '../../utils/albumCover';
import { ALLOWED_ALBUM_COVER_PATH_REGEX } from './authSession';

export const ALLOWED_INPUT_COVER_FORMATS = new Set([
  'jpeg',
  'jpg',
  'png',
  'webp',
  'gif',
  'avif',
  'tiff'
]);

export const MAX_COVER_INPUT_PIXELS = 64_000_000; // 64 MP decompression bomb cap
export const MAX_SINGLE_VARIANT_BYTES = 5 * 1024 * 1024; // 5 MB safety limit per generated variant

/**
 * Validates, auto-rotates (EXIF), strips metadata, and resizes an uploaded album cover
 * into responsive WebP and JPEG variants for multiple screen sizes and pixel densities.
 */
export async function processAlbumCoverBuffer(
  inputBuffer: Buffer,
  rawAlbumId: string
): Promise<ProcessedAlbumCoverResult> {
  if (!Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
    throw new Error('Archivo de imagen vacío o inválido.');
  }
  if (inputBuffer.length > MAX_COVER_UPLOAD_BYTES) {
    throw new Error('La imagen de portada supera el límite de 15 MB.');
  }

  const albumId = sanitizeAlbumSlug(rawAlbumId);
  const probe = sharp(inputBuffer, {
    limitInputPixels: MAX_COVER_INPUT_PIXELS,
    failOn: 'error'
  });

  const metadata = await probe.metadata();
  const format = (metadata.format || '').toLowerCase();
  if (!ALLOWED_INPUT_COVER_FORMATS.has(format)) {
    throw new Error(
      `Formato de imagen no compatible (${metadata.format || 'desconocido'}). Usa JPG, PNG, WebP, GIF o AVIF.`
    );
  }

  // Apply EXIF orientation before measuring final width/height
  const rotatedBuffer = await sharp(inputBuffer, {
    limitInputPixels: MAX_COVER_INPUT_PIXELS,
    failOn: 'error'
  })
    .rotate()
    .toBuffer({ resolveWithObject: true });

  const originalWidth = rotatedBuffer.info.width;
  const originalHeight = rotatedBuffer.info.height;
  if (!originalWidth || !originalHeight || originalWidth < 16 || originalHeight < 16) {
    throw new Error('La imagen debe tener al menos 16x16 píxeles.');
  }

  const versionTag = crypto
    .createHash('sha256')
    .update(inputBuffer)
    .digest('hex')
    .slice(0, 8);

  const targetWidths = computeTargetCoverWidths(originalWidth);
  const webpVariants: AlbumCoverVariant[] = [];
  const fallbackVariants: AlbumCoverVariant[] = [];
  const files: PendingAlbumCoverFile[] = [];

  for (const width of targetWidths) {
    const resizedWebp = await sharp(rotatedBuffer.data)
      .resize({
        width,
        withoutEnlargement: true,
        fit: 'inside',
        kernel: sharp.kernel.lanczos3
      })
      .webp({
        quality: 82,
        effort: 4
      })
      .toBuffer({ resolveWithObject: true });

    const webpPublicPath = `covers/${albumId}/cover-${versionTag}-${width}w.webp`;
    const webpRepoPath = `public/${webpPublicPath}`;

    webpVariants.push({
      width: resizedWebp.info.width,
      height: resizedWebp.info.height,
      path: webpPublicPath,
      format: 'webp',
      bytes: resizedWebp.data.length
    });
    files.push({
      repoPath: webpRepoPath,
      publicPath: webpPublicPath,
      base64Content: resizedWebp.data.toString('base64'),
      width: resizedWebp.info.width,
      height: resizedWebp.info.height,
      format: 'webp',
      bytes: resizedWebp.data.length
    });

    const resizedJpeg = await sharp(rotatedBuffer.data)
      .flatten({ background: '#141210' })
      .resize({
        width,
        withoutEnlargement: true,
        fit: 'inside',
        kernel: sharp.kernel.lanczos3
      })
      .jpeg({
        quality: 84,
        progressive: true,
        mozjpeg: true
      })
      .toBuffer({ resolveWithObject: true });

    const jpegPublicPath = `covers/${albumId}/cover-${versionTag}-${width}w.jpg`;
    const jpegRepoPath = `public/${jpegPublicPath}`;

    fallbackVariants.push({
      width: resizedJpeg.info.width,
      height: resizedJpeg.info.height,
      path: jpegPublicPath,
      format: 'jpeg',
      bytes: resizedJpeg.data.length
    });
    files.push({
      repoPath: jpegRepoPath,
      publicPath: jpegPublicPath,
      base64Content: resizedJpeg.data.toString('base64'),
      width: resizedJpeg.info.width,
      height: resizedJpeg.info.height,
      format: 'jpeg',
      bytes: resizedJpeg.data.length
    });
  }

  // Pick a balanced default fallback (preferring ~640w or closest available)
  const preferredFallback =
    fallbackVariants.find((v) => v.width >= 640) ||
    fallbackVariants[fallbackVariants.length - 1];
  const largestWebp = webpVariants[webpVariants.length - 1];

  const coverSet: AlbumCoverSet = {
    fallbackPath: preferredFallback.path,
    width: largestWebp.width,
    height: largestWebp.height,
    webp: webpVariants,
    fallback: fallbackVariants
  };

  return {
    albumId,
    coverImage: preferredFallback.path,
    coverSet,
    files,
    originalWidth,
    originalHeight
  };
}

/**
 * Confines any cover repo path (`public/covers/<albumId>/<file>`) strictly inside `repoRootDir`.
 */
export function resolveSafeCoverDiskPath(
  repoRootDir: string,
  repoPath: string,
  relativeSubRoot: 'public' | 'dist' = 'public'
): string | null {
  if (typeof repoPath !== 'string') return null;
  const trimmed = repoPath.trim();
  if (!ALLOWED_ALBUM_COVER_PATH_REGEX.test(trimmed)) {
    return null;
  }

  const baseDir = path.resolve(repoRootDir, relativeSubRoot, 'covers');
  const relativeInsideCovers = trimmed.replace(/^public\/covers\//, '');
  const resolvedPath = path.resolve(baseDir, relativeInsideCovers);

  if (!resolvedPath.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolvedPath;
}

export async function persistCoverFilesToDisk(
  repoRootDir: string,
  files: Array<{ repoPath: string; base64Content: string }>,
  deletePaths: string[] = []
): Promise<{ written: string[]; deleted: string[] }> {
  const written: string[] = [];
  const deleted: string[] = [];

  const targetRoots: Array<'public' | 'dist'> = ['public'];
  const distCoversDir = path.resolve(repoRootDir, 'dist');
  if (fs.existsSync(distCoversDir)) {
    targetRoots.push('dist');
  }

  const newRepoPathSet = new Set(files.map((f) => f.repoPath));

  // Delete obsolete cover files first (if not overwritten by new set)
  for (const delPath of deletePaths) {
    if (newRepoPathSet.has(delPath)) continue;
    for (const rootKind of targetRoots) {
      const diskPath = resolveSafeCoverDiskPath(repoRootDir, delPath, rootKind);
      if (diskPath) {
        await fs.promises.unlink(diskPath).catch(() => {});
        if (rootKind === 'public') deleted.push(delPath);
      }
    }
  }

  // Write validated binary cover files
  for (const file of files) {
    const cleanB64 = String(file.base64Content || '').replace(/\s/g, '');
    if (!cleanB64 || !/^[A-Za-z0-9+/=]+$/.test(cleanB64)) {
      throw new Error(`Contenido base64 inválido para ${file.repoPath}`);
    }
    const buf = Buffer.from(cleanB64, 'base64');
    if (buf.length === 0 || buf.length > MAX_SINGLE_VARIANT_BYTES) {
      throw new Error(`Tamaño fuera de límites para ${file.repoPath}`);
    }

    for (const rootKind of targetRoots) {
      const diskPath = resolveSafeCoverDiskPath(repoRootDir, file.repoPath, rootKind);
      if (!diskPath) {
        throw new Error(`Ruta de portada no permitida: ${file.repoPath}`);
      }
      await fs.promises.mkdir(path.dirname(diskPath), { recursive: true });
      await fs.promises.writeFile(diskPath, buf);
      if (rootKind === 'public') {
        written.push(file.repoPath);
      }
    }
  }

  return { written, deleted };
}
