// Cloudflare Pages Function: GET /api/health
// Lightweight edge health check compatible with the frontend's api/health probe.

interface PagesEnv {
  SPOTIFY_CLIENT_ID?: string;
  SPOTIFY_CLIENT_SECRET?: string;
  GEMINI_API_KEY?: string;
  AUDIO_BUCKET?: unknown;
}

interface PagesContext {
  env: PagesEnv;
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { env } = context;
  return new Response(
    JSON.stringify({
      ok: true,
      runtime: 'cloudflare-pages-functions',
      capabilities: {
        streamingDurations: Boolean(env.SPOTIFY_CLIENT_ID && env.SPOTIFY_CLIENT_SECRET),
        geminiConfigured: Boolean(env.GEMINI_API_KEY),
        r2AudioConfigured: Boolean(env.AUDIO_BUCKET)
      }
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      }
    }
  );
}
