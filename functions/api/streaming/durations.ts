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

export async function onRequestPost(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      spotifyUrls?: unknown;
      soundcloudUrls?: unknown;
    };

    const result = await resolveStreamingDurationsBatch(
      {
        spotifyUrls: Array.isArray(body?.spotifyUrls) ? body.spotifyUrls : undefined,
        soundcloudUrls: Array.isArray(body?.soundcloudUrls) ? body.soundcloudUrls : undefined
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
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600'
      }
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'No se pudieron consultar las duraciones en streaming.';
    return new Response(JSON.stringify({ success: false, error: message }), {
      status: 502,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    });
  }
}
