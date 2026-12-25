// Cloudflare Worker with Static Assets entry point (works directly with `npx wrangler deploy`)
// Serves dist/ at the edge with 0 Worker invocations for static assets, and routes /api/*
// to the same edge handlers in functions/api/.

import { onRequestGet as handleHealthGet } from './functions/api/health';
import { onRequestPost as handleDurationsPost } from './functions/api/streaming/durations';
import { onRequestGet as handleMediaGet } from './functions/api/media/[[key]]';

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  ASSETS: AssetsBinding;
  SPOTIFY_CLIENT_ID?: string;
  SPOTIFY_CLIENT_SECRET?: string;
  GEMINI_API_KEY?: string;
  AUDIO_BUCKET?: {
    get(
      key: string,
      options?: { range?: { offset?: number; length?: number } }
    ): Promise<{
      body: ReadableStream | null;
      size: number;
      etag?: string;
      httpMetadata?: { contentType?: string; cacheControl?: string };
    } | null>;
  };
}

const MOUNT_PREFIX = '/cancionero';

function normalizePathname(pathname: string): string {
  // Support deployments hosted under /cancionero/*
  const stripped = pathname.replace(/^\/cancionero(?=\/|$)/, '');
  return stripped || '/';
}

function rewriteSubpathRedirect(response: Response, requestOrigin: string): Response {
  if (response.status < 300 || response.status >= 400) {
    return response;
  }
  const location = response.headers.get('Location');
  if (!location) {
    return response;
  }

  let nextLocation: string | null = null;
  if (location.startsWith('/') && !location.startsWith(`${MOUNT_PREFIX}/`) && location !== MOUNT_PREFIX) {
    nextLocation = `${MOUNT_PREFIX}${location}`;
  } else {
    try {
      const target = new URL(location, requestOrigin);
      if (
        target.origin === requestOrigin &&
        !target.pathname.startsWith(`${MOUNT_PREFIX}/`) &&
        target.pathname !== MOUNT_PREFIX
      ) {
        target.pathname = `${MOUNT_PREFIX}${target.pathname}`;
        nextLocation = target.toString();
      }
    } catch {
      nextLocation = null;
    }
  }

  if (!nextLocation) {
    return response;
  }

  const headers = new Headers(response.headers);
  headers.set('Location', nextLocation);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const hasMountPrefix =
      url.pathname === MOUNT_PREFIX || url.pathname.startsWith(`${MOUNT_PREFIX}/`);
    const pathname = normalizePathname(url.pathname);

    // Canonical trailing slash for subpath mount so relative assets and SW scope resolve cleanly
    if (url.pathname === MOUNT_PREFIX) {
      const redirectUrl = new URL(url.toString());
      redirectUrl.pathname = `${MOUNT_PREFIX}/`;
      return Response.redirect(redirectUrl.toString(), 301);
    }

    // Health check
    if (pathname === '/api/health' && (request.method === 'GET' || request.method === 'HEAD')) {
      return handleHealthGet({ env });
    }

    // Streaming durations batch lookup (Spotify / SoundCloud)
    if (pathname === '/api/streaming/durations' && request.method === 'POST') {
      return handleDurationsPost({ request, env });
    }

    // Public R2 audio/media streaming with HTTP Range support
    if (pathname.startsWith('/api/media/') && (request.method === 'GET' || request.method === 'HEAD')) {
      const key = decodeURIComponent(pathname.slice('/api/media/'.length));
      return handleMediaGet({
        request,
        env,
        params: { key }
      });
    }

    // Unknown /api/* routes return JSON 404 instead of SPA index.html
    if (pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ error: 'Endpoint no encontrado en Cloudflare Worker.' }), {
        status: 404,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      });
    }

    // Never serve full author catalog.json from edge
    if (pathname === '/catalog.json') {
      return new Response('Not Found', { status: 404 });
    }

    if (hasMountPrefix) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = pathname;
      const assetRequest = new Request(assetUrl.toString(), {
        method: request.method,
        headers: request.headers
      });
      const response = await env.ASSETS.fetch(assetRequest);
      return rewriteSubpathRedirect(response, url.origin);
    }

    return env.ASSETS.fetch(request);
  }
};
