// Cloudflare Pages Function: POST /api/streaming/durations
// Reuses the pure, SSRF-validated batch lookup module from src/lib/server/streamingDurations.ts.

import { resolveStreamingDurationsBatch } from '../../../src/lib/server/streamingDurations';

interface PagesEnv {
  SPOTIFY_CLIENT_ID?: string;
  SPOTIFY_CLIENT_SECRET?: string;
}

interface PagesContext {
  request: Request;
  env: PagesEnv;
}

const MAX_BODY_BYTES = 16 * 1024; // 16 KB cap for URL batch JSON

export async function onRequestPost(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const commonHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff'
  };

  try {
    const contentLengthHeader = request.headers.get('Content-Length');
    if (contentLengthHeader) {
      const parsedLen = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(parsedLen) && parsedLen > MAX_BODY_BYTES) {
        return new Response(
          JSON.stringify({ success: false, error: 'La solicitud supera el tamaño máximo permitido.' }),
          {
            status: 413,
            headers: { ...commonHeaders, 'Cache-Control': 'no-store' }
          }
        );
      }
    }

    const rawText = await request.text();
    if (rawText.length > MAX_BODY_BYTES) {
      return new Response(
        JSON.stringify({ success: false, error: 'La solicitud supera el tamaño máximo permitido.' }),
        {
          status: 413,
          headers: { ...commonHeaders, 'Cache-Control': 'no-store' }
        }
      );
    }

    let body: { spotifyUrls?: unknown; soundcloudUrls?: unknown } = {};
    if (rawText.trim()) {
      try {
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          body = parsed as { spotifyUrls?: unknown; soundcloudUrls?: unknown };
        }
      } catch {
        return new Response(
          JSON.stringify({ success: false, error: 'Cuerpo JSON inválido.' }),
          {
            status: 400,
            headers: { ...commonHeaders, 'Cache-Control': 'no-store' }
          }
        );
      }
    }

    const result = await resolveStreamingDurationsBatch(
      {
        spotifyUrls: Array.isArray(body.spotifyUrls) ? body.spotifyUrls : undefined,
        soundcloudUrls: Array.isArray(body.soundcloudUrls) ? body.soundcloudUrls : undefined
      },
      {
        clientId: env.SPOTIFY_CLIENT_ID,
        clientSecret: env.SPOTIFY_CLIENT_SECRET,
        fetchImpl: fetch
      }
    );

    return new Response(JSON.stringify(result), {
      status: 200,
      headers: {
        ...commonHeaders,
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600'
      }
    });
  } catch {
    return new Response(
      JSON.stringify({ success: false, error: 'No se pudieron consultar las duraciones en streaming.' }),
      {
        status: 502,
        headers: {
          ...commonHeaders,
          'Cache-Control': 'no-store'
        }
      }
    );
  }
}
