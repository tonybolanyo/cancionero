import {
  AlbumCoverSet,
  AlbumCoverVariant,
  PendingAlbumCoverFile
} from '../types/album';
import { resolveAppUrl } from './appUrl';
import {
  computeTargetCoverWidths,
  MAX_COVER_UPLOAD_BYTES,
  sanitizeAlbumSlug,
  type ProcessedAlbumCoverResult
} from './albumCover';
import { isRuntimeAuthorVerified, isServerCookieAuthActive } from './authConfig';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif'
]);

async function computeShortHash(buffer: ArrayBuffer): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .slice(0, 4)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // fallback below
  }
  const view = new Uint8Array(buffer);
  let hash = 0x811c9dc5;
  for (let i = 0; i < view.length; i += Math.max(1, Math.floor(view.length / 4096))) {
    hash ^= view[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx < 0) {
        reject(new Error('No se pudo codificar la imagen redimensionada.'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Error leyendo el blob de imagen.'));
    reader.readAsDataURL(blob);
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

async function decodeImageInBrowser(
  file: File
): Promise<{ width: number; height: number; drawTo: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawTo: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close()
      };
    } catch {
      // fall back to HTMLImageElement
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo decodificar el archivo de imagen.'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      drawTo: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl)
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Browser-side Canvas fallback for static deployments (GitHub Pages) where server.ts is absent.
 */
export async function processAlbumCoverInBrowser(
  file: File,
  rawAlbumId: string
): Promise<ProcessedAlbumCoverResult> {
  const albumId = sanitizeAlbumSlug(rawAlbumId);
  const arrayBuffer = await file.arrayBuffer();
  const versionTag = await computeShortHash(arrayBuffer);
  const decoded = await decodeImageInBrowser(file);

  try {
    const originalWidth = decoded.width;
    const originalHeight = decoded.height;
    if (!originalWidth || !originalHeight || originalWidth < 16 || originalHeight < 16) {
      throw new Error('La imagen debe tener al menos 16x16 píxeles.');
    }

    const targetWidths = computeTargetCoverWidths(originalWidth);
    const webpVariants: AlbumCoverVariant[] = [];
    const fallbackVariants: AlbumCoverVariant[] = [];
    const files: PendingAlbumCoverFile[] = [];

    for (const targetWidth of targetWidths) {
      const targetHeight = Math.max(
        1,
        Math.round((originalHeight / originalWidth) * targetWidth)
      );

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Tu navegador no permite redimensionar imágenes mediante Canvas.');
      }

      // Fill dark neutral background before JPEG export in case PNG/WebP has transparency
      ctx.fillStyle = '#141210';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      decoded.drawTo(ctx, targetWidth, targetHeight);

      // Export JPEG fallback
      const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', 0.84);
      if (jpegBlob) {
        const jpegB64 = await blobToBase64(jpegBlob);
        const jpegPublicPath = `covers/${albumId}/cover-${versionTag}-${targetWidth}w.jpg`;
        fallbackVariants.push({
          width: targetWidth,
          height: targetHeight,
          path: jpegPublicPath,
          format: 'jpeg',
          bytes: jpegBlob.size
        });
        files.push({
          repoPath: `public/${jpegPublicPath}`,
          publicPath: jpegPublicPath,
          base64Content: jpegB64,
          width: targetWidth,
          height: targetHeight,
          format: 'jpeg',
          bytes: jpegBlob.size
        });
      }

      // Export WebP variant (with transparent canvas preservation if original was PNG/WebP/GIF)
      const webpCanvas = document.createElement('canvas');
      webpCanvas.width = targetWidth;
      webpCanvas.height = targetHeight;
      const webpCtx = webpCanvas.getContext('2d');
      if (webpCtx) {
        webpCtx.imageSmoothingEnabled = true;
        webpCtx.imageSmoothingQuality = 'high';
        decoded.drawTo(webpCtx, targetWidth, targetHeight);
        const webpBlob = await canvasToBlob(webpCanvas, 'image/webp', 0.82);
        if (webpBlob && webpBlob.type === 'image/webp') {
          const webpB64 = await blobToBase64(webpBlob);
          const webpPublicPath = `covers/${albumId}/cover-${versionTag}-${targetWidth}w.webp`;
          webpVariants.push({
            width: targetWidth,
            height: targetHeight,
            path: webpPublicPath,
            format: 'webp',
            bytes: webpBlob.size
          });
          files.push({
            repoPath: `public/${webpPublicPath}`,
            publicPath: webpPublicPath,
            base64Content: webpB64,
            width: targetWidth,
            height: targetHeight,
            format: 'webp',
            bytes: webpBlob.size
          });
        }
      }
    }

    if (fallbackVariants.length === 0 && webpVariants.length === 0) {
      throw new Error('No se pudieron generar las variantes redimensionadas de la portada.');
    }

    const preferredFallback =
      fallbackVariants.find((v) => v.width >= 640) ||
      fallbackVariants[fallbackVariants.length - 1] ||
      webpVariants[webpVariants.length - 1];

    const largest =
      webpVariants[webpVariants.length - 1] ||
      fallbackVariants[fallbackVariants.length - 1];

    const coverSet: AlbumCoverSet = {
      fallbackPath: preferredFallback.path,
      width: largest.width,
      height: largest.height,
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
  } finally {
    decoded.cleanup();
  }
}

/**
 * Validates and processes an uploaded cover image into responsive srcset variants.
 * Prefers server-side Sharp processing (`POST /api/albums/process-cover`) when available,
 * and falls back seamlessly to browser Canvas processing in static GitHub Pages deployments.
 */
export async function processAlbumCoverFile(
  file: File,
  albumId: string,
  token?: string | null
): Promise<ProcessedAlbumCoverResult> {
  if (!file) {
    throw new Error('No se seleccionó ningún archivo de imagen.');
  }

  const mime = (file.type || '').toLowerCase();
  const isImageByExt = /\.(jpe?g|png|webp|gif|avif)$/i.test(file.name || '');
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mime) && !isImageByExt) {
    throw new Error('Formato no soportado. Sube una imagen JPG, PNG, WebP, GIF o AVIF.');
  }

  if (file.size > MAX_COVER_UPLOAD_BYTES) {
    throw new Error('La imagen supera el límite máximo de 15 MB.');
  }

  const cleanToken = token?.trim();
  const canTryServer = (isServerCookieAuthActive() && isRuntimeAuthorVerified()) || Boolean(cleanToken);

  if (canTryServer) {
    try {
      const formData = new FormData();
      formData.append('albumId', sanitizeAlbumSlug(albumId));
      formData.append('cover', file, file.name || 'cover.jpg');

      const headers: Record<string, string> = {
        'X-Requested-With': 'cancionero-client'
      };
      if (cleanToken) {
        headers.Authorization = `Bearer ${cleanToken}`;
      }

      const res = await fetch(resolveAppUrl('api/albums/process-cover'), {
        method: 'POST',
        credentials: 'include',
        headers,
        body: formData
      });

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await res.json();
        if (res.ok && data?.success && data?.coverSet) {
          return {
            albumId: data.albumId,
            coverImage: data.coverImage,
            coverSet: data.coverSet,
            files: data.files || [],
            originalWidth: data.originalWidth,
            originalHeight: data.originalHeight
          };
        }
        // Propagate explicit server validation error (400/413) instead of hiding it
        if (res.status === 400 || res.status === 413) {
          throw new Error(data?.error || 'Error procesando la imagen de portada.');
        }
      }
    } catch (err: any) {
      if (
        err instanceof Error &&
        /no compatible|15 MB|16x16|inválid|límite/i.test(err.message)
      ) {
        throw err;
      }
      // Otherwise fallback to browser Canvas processing (e.g. static GitHub Pages)
    }
  }

  return processAlbumCoverInBrowser(file, albumId);
}

/**
 * Best-effort persistence of processed cover files to `public/covers/<albumId>/`
 * when running with `server.ts`, so local dev & Node server serve them immediately.
 */
export async function persistCoverFilesLocallyOnServer(
  albumId: string,
  files: PendingAlbumCoverFile[],
  deletePaths: string[] = [],
  token?: string | null
): Promise<boolean> {
  if (!(isServerCookieAuthActive() && isRuntimeAuthorVerified()) && !token?.trim()) {
    return false;
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'cancionero-client'
    };
    if (token?.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }

    const res = await fetch(resolveAppUrl('api/albums/save-cover'), {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({
        albumId: sanitizeAlbumSlug(albumId),
        files: files.map((f) => ({
          repoPath: f.repoPath,
          base64Content: f.base64Content
        })),
        deletePaths
      })
    });

    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    return Boolean(data?.success);
  } catch {
    return false;
  }
}
