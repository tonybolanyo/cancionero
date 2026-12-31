// Cloudflare Pages Function: GET/HEAD /api/media/<key>
// Optional zero-egress R2 audio/cover delivery endpoint with HTTP Range support for mobile seeking.
// Only serves keys under `public/` with an explicit safe media Content-Type allowlist.

interface R2ObjectBodyLike {
  body: ReadableStream | null;
  size: number;
  etag?: string;
  httpMetadata?: {
    contentType?: string;
    cacheControl?: string;
  };
}

interface R2BucketLike {
  get(key: string, options?: { range?: { offset?: number; length?: number } }): Promise<R2ObjectBodyLike | null>;
}

interface PagesEnv {
  AUDIO_BUCKET?: R2BucketLike;
}

interface PagesContext {
  request: Request;
  env: PagesEnv;
  params: { key?: string | string[] };
}

const SAFE_KEY_SEGMENT = /^[a-zA-Z0-9._-]+$/;
const MAX_KEY_LENGTH = 512;

const ALLOWED_MEDIA_CONTENT_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/flac',
  'audio/x-flac',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/opus',
  'audio/webm',
  'audio/aiff',
  'audio/x-aiff',
  'audio/x-caf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif'
]);

function resolveSafeMediaContentType(raw?: string): { contentType: string; isInlineSafe: boolean } {
  const base = String(raw || '').split(';')[0].trim().toLowerCase();
  if (ALLOWED_MEDIA_CONTENT_TYPES.has(base)) {
    return { contentType: base, isInlineSafe: true };
  }
  return { contentType: 'application/octet-stream', isInlineSafe: false };
}

function buildJsonError(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env, params } = context;
  if (!env.AUDIO_BUCKET) {
    return buildJsonError('R2 AUDIO_BUCKET no está configurado.', 404);
  }

  const rawParts = Array.isArray(params.key)
    ? params.key
    : typeof params.key === 'string'
    ? params.key.split('/')
    : [];

  const segments = rawParts.map((p) => p.trim()).filter(Boolean);
  const objectKey = segments.join('/');
  if (
    segments.length < 2 ||
    objectKey.length > MAX_KEY_LENGTH ||
    segments[0] !== 'public' ||
    segments.some((seg) => seg === '.' || seg === '..' || !SAFE_KEY_SEGMENT.test(seg))
  ) {
    return buildJsonError('Ruta de medio no válida.', 400);
  }

  const rangeHeader = request.headers.get('Range');

  let rangeOption: { offset?: number; length?: number } | undefined;
  let requestedStart = 0;
  let requestedEnd: number | undefined;
  let invalidRangeSyntax = false;

  if (rangeHeader) {
    const match = rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
    if (!match) {
      invalidRangeSyntax = true;
    } else {
      requestedStart = Number.parseInt(match[1], 10);
      requestedEnd = match[2] ? Number.parseInt(match[2], 10) : undefined;
      if (!Number.isFinite(requestedStart) || requestedStart < 0) {
        invalidRangeSyntax = true;
      } else if (requestedEnd !== undefined) {
        if (!Number.isFinite(requestedEnd) || requestedEnd < requestedStart) {
          invalidRangeSyntax = true;
        } else {
          rangeOption = { offset: requestedStart, length: requestedEnd - requestedStart + 1 };
        }
      } else {
        rangeOption = { offset: requestedStart };
      }
    }
  }

  if (invalidRangeSyntax) {
    return new Response(null, {
      status: 416,
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store'
      }
    });
  }

  const obj = await env.AUDIO_BUCKET.get(objectKey, rangeOption ? { range: rangeOption } : undefined);
  if (!obj || !obj.body) {
    return buildJsonError('Archivo no encontrado.', 404);
  }

  const { contentType, isInlineSafe } = resolveSafeMediaContentType(obj.httpMetadata?.contentType);
  const headers = new Headers();
  headers.set('Content-Type', contentType);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
  headers.set('Cache-Control', obj.httpMetadata?.cacheControl || 'public, max-age=86400');
  headers.set('Accept-Ranges', 'bytes');
  if (!isInlineSafe) {
    headers.set('Content-Disposition', 'attachment');
  }
  if (obj.etag) {
    headers.set('ETag', obj.etag);
  }

  const isHead = request.method === 'HEAD';

  if (rangeOption) {
    if (obj.size <= 0 || requestedStart >= obj.size) {
      headers.set('Content-Range', `bytes */${Math.max(0, obj.size)}`);
      return new Response(null, { status: 416, headers });
    }
    const safeEnd =
      requestedEnd !== undefined ? Math.min(requestedEnd, obj.size - 1) : obj.size - 1;
    headers.set('Content-Range', `bytes ${requestedStart}-${safeEnd}/${obj.size}`);
    headers.set('Content-Length', String(Math.max(0, safeEnd - requestedStart + 1)));
    return new Response(isHead ? null : obj.body, { status: 206, headers });
  }

  headers.set('Content-Length', String(obj.size));
  return new Response(isHead ? null : obj.body, { status: 200, headers });
}
