// Cloudflare Pages Function: GET /api/media/<key>
// Optional zero-egress R2 audio/cover delivery endpoint with HTTP Range support for mobile seeking.
// Only serves keys under `public/` to keep private recordings protected.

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

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env, params } = context;
  if (!env.AUDIO_BUCKET) {
    return new Response(JSON.stringify({ error: 'R2 AUDIO_BUCKET no está configurado.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  const rawParts = Array.isArray(params.key)
    ? params.key
    : typeof params.key === 'string'
    ? params.key.split('/')
    : [];

  const segments = rawParts.map((p) => p.trim()).filter(Boolean);
  if (
    segments.length === 0 ||
    segments[0] !== 'public' ||
    segments.some((seg) => seg === '.' || seg === '..' || !SAFE_KEY_SEGMENT.test(seg))
  ) {
    return new Response(JSON.stringify({ error: 'Ruta de medio no válida.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  const objectKey = segments.join('/');
  const rangeHeader = request.headers.get('Range');

  let rangeOption: { offset?: number; length?: number } | undefined;
  let requestedStart = 0;
  let requestedEnd: number | undefined;

  if (rangeHeader) {
    const match = rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
    if (match) {
      requestedStart = Number.parseInt(match[1], 10);
      requestedEnd = match[2] ? Number.parseInt(match[2], 10) : undefined;
      if (Number.isFinite(requestedStart) && requestedStart >= 0) {
        if (requestedEnd !== undefined && Number.isFinite(requestedEnd) && requestedEnd >= requestedStart) {
          rangeOption = { offset: requestedStart, length: requestedEnd - requestedStart + 1 };
        } else {
          rangeOption = { offset: requestedStart };
        }
      }
    }
  }

  const obj = await env.AUDIO_BUCKET.get(objectKey, rangeOption ? { range: rangeOption } : undefined);
  if (!obj || !obj.body) {
    return new Response(JSON.stringify({ error: 'Archivo no encontrado.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  const headers = new Headers();
  headers.set('Content-Type', obj.httpMetadata?.contentType || 'application/octet-stream');
  headers.set('Cache-Control', obj.httpMetadata?.cacheControl || 'public, max-age=86400');
  headers.set('Accept-Ranges', 'bytes');
  if (obj.etag) {
    headers.set('ETag', obj.etag);
  }

  if (rangeOption && obj.size > 0) {
    const safeEnd =
      requestedEnd !== undefined ? Math.min(requestedEnd, obj.size - 1) : obj.size - 1;
    headers.set('Content-Range', `bytes ${requestedStart}-${safeEnd}/${obj.size}`);
    headers.set('Content-Length', String(Math.max(0, safeEnd - requestedStart + 1)));
    return new Response(obj.body, { status: 206, headers });
  }

  headers.set('Content-Length', String(obj.size));
  return new Response(obj.body, { status: 200, headers });
}
