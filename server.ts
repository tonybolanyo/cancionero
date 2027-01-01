import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import multer from 'multer';
import { GoogleGenAI, Type } from '@google/genai';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  ALLOWED_AUDIO_MIMES,
  MAX_AUDIO_UPLOAD_BYTES,
  normalizeAudioMimeType,
  prepareGeminiAudioPart,
  prepareGeminiInteractionAudioContent,
  resolveGeminiAudioModel,
  resolveGeminiTranscribeModel,
  type AudioPartSource,
  type PreparedGeminiAudioPart,
  type PreparedGeminiInteractionAudio
} from './src/lib/server/geminiAudio';
import {
  buildHybridAnchorPromptSummary,
  type HybridDspPromptHints
} from './src/lib/audio/hybridAlignment';
import {
  formatGuitarTabDspHintsForPrompt,
  sanitizeGuitarTabDspHints
} from './src/lib/audio/guitarDspHints';
import {
  normalizeExternalGuitarResponse,
  normalizeExternalModelKind,
  validateExternalTranscriberUrl
} from './src/lib/audio/externalGuitarTranscriber';

import {
  resolveServerAuthConfig,
  resolveSessionSecretKey,
  sealSessionPayload,
  unsealSessionPayload,
  parseCookies,
  buildSessionCookieHeader,
  buildClearSessionCookieHeader,
  verifyCsrfRequest,
  validateSafeRepoTarget,
  validateSafeGitHubRepoPath,
  SESSION_COOKIE_NAME,
  SESSION_DEFAULT_TTL_MS,
  SESSION_REMEMBER_TTL_MS,
  type ServerAuthConfig
} from './src/lib/server/authSession';
import {
  fetchSpotifyAlbumDetails,
  isValidSpotifyAlbumId
} from './src/lib/server/spotifyAlbum';
import { resolveStreamingDurationsBatch } from './src/lib/server/streamingDurations';
import {
  MAX_SINGLE_VARIANT_BYTES,
  persistCoverFilesToDisk,
  processAlbumCoverBuffer
} from './src/lib/server/albumCover';
import { MAX_COVER_UPLOAD_BYTES, sanitizeAlbumSlug } from './src/utils/albumCover';
import { ALLOWED_ALBUM_COVER_PATH_REGEX } from './src/lib/server/authSession';
import {
  HashedTokenVerificationCache,
  SlidingWindowRateLimiter,
  cleanupStaleTempAudioFiles,
  resolveClientIp
} from './src/lib/server/requestSecurity';
import {
  buildEffectiveSetupConfig,
  computeSetupPublicStatus,
  isValidAuthorEmail,
  isValidGitHubUsername,
  loadFirebaseClientMeta,
  loadPersistedSetupFile,
  resolveConfiguredAuthorIdentity,
  sanitizePlainText,
  sanitizeSetupConfigPatch,
  savePersistedSetupFile
} from './src/lib/server/setupConfig';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProdEnv = process.env.NODE_ENV === 'production';
let serverAuthConfig: ServerAuthConfig = resolveServerAuthConfig(process.env, isProdEnv);
if (!serverAuthConfig.isGithubConfigured || !serverAuthConfig.isEmailConfigured) {
  const claimedIdentity = resolveConfiguredAuthorIdentity(process.env, __dirname);
  if (claimedIdentity.hasConfiguredUser && claimedIdentity.userSource === 'setup_claim') {
    serverAuthConfig = {
      ...serverAuthConfig,
      authorizedGithubUser: serverAuthConfig.authorizedGithubUser || claimedIdentity.githubUser,
      authorizedAuthorEmail: serverAuthConfig.authorizedAuthorEmail || claimedIdentity.authorEmail,
      isGithubConfigured: Boolean(serverAuthConfig.authorizedGithubUser || claimedIdentity.githubUser),
      isEmailConfigured: Boolean(serverAuthConfig.authorizedAuthorEmail || claimedIdentity.authorEmail),
      usedDevFallback: false
    };
  }
}
const sessionSecretKey = resolveSessionSecretKey(process.env);

if (isProdEnv && (!serverAuthConfig.isGithubConfigured || !serverAuthConfig.isEmailConfigured)) {
  console.error(
    '[auth] CRÍTICO: AUTHORIZED_GITHUB_USER y/o AUTHORIZED_AUTHOR_EMAIL no están configurados en .env en producción. Las rutas protegidas rechazarán el acceso (fail-closed).'
  );
} else if (!isProdEnv && serverAuthConfig.usedDevFallback) {
  console.warn(
    '[auth] AUTHORIZED_GITHUB_USER / AUTHORIZED_AUTHOR_EMAIL no definidos en .env; usando valores de desarrollo. En producción es obligatorio definirlos en .env.'
  );
}

// HMAC-keyed, bounded token verification cache (never stores raw PATs as Map keys)
const tokenVerificationCache = new HashedTokenVerificationCache(sessionSecretKey, 500);

// Bounded sliding-window rate limiters (uses Express trust-proxy req.ip)
const generalApiLimiter = new SlidingWindowRateLimiter(60 * 1000, 40, 2000);
const authLoginRateLimiter = new SlidingWindowRateLimiter(5 * 60 * 1000, 10, 1000);

/**
 * Middleware: Rate limiter for API endpoints to prevent DoS & credit abuse
 */
function apiRateLimiter(req: Request, res: Response, next: NextFunction) {
  const ip = resolveClientIp(req);
  const verdict = generalApiLimiter.consume(ip);
  if (!verdict.allowed) {
    res.setHeader('Retry-After', String(verdict.retryAfterSeconds));
    return res.status(429).json({
      success: false,
      error: 'Demasiadas solicitudes al servidor. Por favor, inténtalo de nuevo en un minuto.'
    });
  }
  next();
}

function strictAuthRateLimiter(req: Request, res: Response, next: NextFunction) {
  const ip = resolveClientIp(req);
  const verdict = authLoginRateLimiter.consume(ip);
  if (!verdict.allowed) {
    res.setHeader('Retry-After', String(verdict.retryAfterSeconds));
    return res.status(429).json({
      success: false,
      error: 'Demasiados intentos de autenticación. Espera unos minutos antes de reintentar.'
    });
  }
  next();
}

function getSealedSessionFromRequest(req: Request) {
  const cookies = parseCookies(req.headers.cookie);
  const raw = cookies[SESSION_COOKIE_NAME];
  return unsealSessionPayload(raw, sessionSecretKey);
}

async function verifyGitHubTokenIdentity(
  token: string,
  expectedLogin: string
): Promise<{ authorized: boolean; login?: string; user?: any; reason?: string }> {
  if (!expectedLogin) {
    return {
      authorized: false,
      reason: 'AUTHORIZED_GITHUB_USER no está configurado en el servidor.'
    };
  }

  const cached = tokenVerificationCache.get(token);
  if (cached) {
    return {
      authorized: cached.authorized,
      login: cached.userIdentifier,
      reason: cached.authorized ? undefined : 'Token no autorizado.'
    };
  }

  try {
    const ghRes = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'tony-cancionero-server'
      }
    });

    if (!ghRes.ok) {
      return { authorized: false, reason: `GitHub rechazó el token (HTTP ${ghRes.status}).` };
    }

    const ghUser = await ghRes.json();
    const login = String(ghUser.login || '').trim().toLowerCase();
    const isAllowed = Boolean(login) && login === expectedLogin;

    tokenVerificationCache.set(token, {
      authorized: isAllowed,
      userIdentifier: login,
      expiresAt: Date.now() + 5 * 60 * 1000
    });

    if (isAllowed) {
      return { authorized: true, login, user: ghUser };
    }
    return {
      authorized: false,
      login,
      reason: `Usuario @${login} no coincide con el autor autorizado (@${expectedLogin}).`
    };
  } catch {
    return { authorized: false, reason: 'Error de red validando credenciales con GitHub.' };
  }
}

/**
 * Verifies if the request carries a valid HttpOnly session cookie or Bearer token
 * belonging to the authorized author. Enforces CSRF checks on cookie-authenticated mutations.
 */
async function verifyAuthorRequest(
  req: Request
): Promise<{ authorized: boolean; githubToken?: string; authSource?: 'cookie' | 'bearer'; reason?: string }> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7).trim();
    if (!token) {
      return { authorized: false, reason: 'Token de autorización ausente.' };
    }

    // 1. Check cache
    const cached = tokenVerificationCache.get(token);
    if (cached) {
      return {
        authorized: cached.authorized,
        githubToken: cached.authorized ? token : undefined,
        authSource: 'bearer',
        reason: cached.authorized ? undefined : 'Token no autorizado.'
      };
    }

    // 2. Try GitHub REST API (PAT)
    if (serverAuthConfig.authorizedGithubUser) {
      const ghCheck = await verifyGitHubTokenIdentity(token, serverAuthConfig.authorizedGithubUser);
      if (ghCheck.authorized) {
        return { authorized: true, githubToken: token, authSource: 'bearer' };
      }
      if (ghCheck.login) {
        return { authorized: false, reason: ghCheck.reason };
      }
    }

    // 3. Try Google OAuth tokeninfo (POST form body so access_token never leaks into URL logs)
    if (serverAuthConfig.authorizedAuthorEmail) {
      try {
        const googleRes = await fetch('https://oauth2.googleapis.com/tokeninfo', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json'
          },
          body: new URLSearchParams({ access_token: token }).toString()
        });
        if (googleRes.ok) {
          const googleData = await googleRes.json();
          const email = String(googleData.email || '').trim().toLowerCase();
          const emailVerified = googleData.email_verified !== false && googleData.email_verified !== 'false';
          const isAllowed = emailVerified && Boolean(email) && email === serverAuthConfig.authorizedAuthorEmail;

          tokenVerificationCache.set(token, {
            authorized: isAllowed,
            userIdentifier: email,
            expiresAt: Date.now() + 5 * 60 * 1000
          });

          if (isAllowed) {
            return { authorized: true, authSource: 'bearer' };
          }
          return {
            authorized: false,
            reason: `Cuenta Google (${email}) no coincide con el correo propietario (${serverAuthConfig.authorizedAuthorEmail}).`
          };
        }
      } catch {
        // Google check failed
      }
    }

    tokenVerificationCache.set(token, {
      authorized: false,
      userIdentifier: 'invalid',
      expiresAt: Date.now() + 60 * 1000
    });

    return { authorized: false, reason: 'Token de autorización inválido o no reconocido.' };
  }

  // Fallback to encrypted HttpOnly session cookie
  const sealedSession = getSealedSessionFromRequest(req);
  if (!sealedSession) {
    return { authorized: false, reason: 'Sesión de autor o cabecera Authorization Bearer requerida.' };
  }

  // Enforce CSRF protection on cookie-authenticated mutating requests
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    const csrf = verifyCsrfRequest(req);
    if (!csrf.ok) {
      return { authorized: false, reason: csrf.reason };
    }
  }

  if (
    !serverAuthConfig.authorizedGithubUser ||
    sealedSession.login.trim().toLowerCase() !== serverAuthConfig.authorizedGithubUser
  ) {
    return { authorized: false, reason: 'Sesión de cookie no coincide con el autor autorizado.' };
  }

  const ghCheck = await verifyGitHubTokenIdentity(
    sealedSession.token,
    serverAuthConfig.authorizedGithubUser
  );
  if (!ghCheck.authorized) {
    return { authorized: false, reason: ghCheck.reason || 'Sesión de GitHub expirada o revocada.' };
  }

  return {
    authorized: true,
    githubToken: sealedSession.token,
    authSource: 'cookie'
  };
}

/**
 * Middleware: Strictly enforce author authorization on sensitive endpoints
 */
async function requireAuthorAuth(req: Request, res: Response, next: NextFunction) {
  const check = await verifyAuthorRequest(req);
  if (!check.authorized) {
    const configuredHint = serverAuthConfig.authorizedGithubUser || 'no-configurado';
    return res.status(403).json({
      success: false,
      error: `Acceso denegado: Operación reservada exclusivamente para el autor propietario (@${configuredHint}). ${check.reason || ''}`
    });
  }
  (req as any).verifiedAuthorGithubToken = check.githubToken;
  (req as any).verifiedAuthSource = check.authSource;
  next();
}

/**
 * Sanitize filename to prevent directory traversal or control characters
 */
function sanitizeFileName(filename: unknown): string {
  if (typeof filename !== 'string') return 'audio';
  return filename
    .replace(/[/\\?%*:|"<>]/g, '-')
    .replace(/\.\.+/g, '.')
    .trim()
    .slice(0, 100);
}

const AUDIO_UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'cancionero-audio-uploads');
fs.mkdirSync(AUDIO_UPLOAD_TMP_DIR, { recursive: true });
void cleanupStaleTempAudioFiles(AUDIO_UPLOAD_TMP_DIR, 60 * 60 * 1000);
setInterval(() => {
  void cleanupStaleTempAudioFiles(AUDIO_UPLOAD_TMP_DIR, 60 * 60 * 1000);
}, 15 * 60 * 1000).unref();

const audioUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, AUDIO_UPLOAD_TMP_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = ALLOWED_AUDIO_EXTENSIONS.has(ext) ? ext : '.audio';
      cb(null, `${crypto.randomUUID()}${safeExt}`);
    }
  }),
  limits: {
    fileSize: MAX_AUDIO_UPLOAD_BYTES,
    files: 1
  },
  fileFilter: (_req, file, cb) => {
    const baseMime = (file.mimetype || '').split(';')[0].toLowerCase().trim();
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isAllowed =
      ALLOWED_AUDIO_MIMES.has(baseMime) ||
      baseMime.startsWith('audio/') ||
      ALLOWED_AUDIO_EXTENSIONS.has(ext);
    if (!isAllowed) {
      return cb(new Error('Formato de audio no soportado.'));
    }
    cb(null, true);
  }
});

function handleAudioUpload(req: Request, res: Response, next: NextFunction) {
  if (!req.is('multipart/form-data')) {
    return next();
  }

  audioUpload.single('audio')(req, res, (err: any) => {
    if (!err) {
      return next();
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          success: false,
          error: `El archivo de audio supera el límite máximo permitido (${Math.round(MAX_AUDIO_UPLOAD_BYTES / (1024 * 1024))} MB).`
        });
      }
      return res.status(400).json({
        success: false,
        error: `Error procesando el archivo subido: ${err.message}`
      });
    }
    return res.status(400).json({
      success: false,
      error: err?.message || 'Archivo de audio inválido.'
    });
  });
}

function extractAudioSourceFromRequest(req: Request, defaultMime: string): AudioPartSource | null {
  if (req.file) {
    const cleanFilename = sanitizeFileName(req.body?.filename || req.file.originalname || 'audio');
    const validMime = normalizeAudioMimeType(req.body?.mimeType || req.file.mimetype, cleanFilename, defaultMime);
    return {
      filePath: req.file.path,
      sizeBytes: req.file.size,
      mimeType: validMime,
      filename: cleanFilename
    };
  }

  const { audioBase64, mimeType, filename } = req.body || {};
  if (audioBase64 && typeof audioBase64 === 'string') {
    const cleanData = audioBase64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanData, 'base64');
    if (buffer.length > 0) {
      const cleanFilename = sanitizeFileName(filename);
      const validMime = normalizeAudioMimeType(mimeType, cleanFilename, defaultMime);
      return {
        buffer,
        sizeBytes: buffer.length,
        mimeType: validMime,
        filename: cleanFilename
      };
    }
  }

  return null;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  // Dev server must always run on port 3000 as required by the environment
  const isProd = process.env.NODE_ENV === 'production';
  const PORT = isProd ? Number(process.env.PORT) || 3000 : 3000;

  // Compute inline script hashes from dist/index.html in production so strict CSP preserves the SPA restore script
  const prodInlineScriptHashes: string[] = [];
  if (isProd) {
    try {
      const distIndexPath = path.resolve(process.cwd(), 'dist', 'index.html');
      if (fs.existsSync(distIndexPath)) {
        const html = fs.readFileSync(distIndexPath, 'utf-8');
        const inlineScriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
        let match: RegExpExecArray | null;
        while ((match = inlineScriptRegex.exec(html)) !== null) {
          const attrs = match[1] || '';
          const body = match[2] || '';
          if (/\bsrc\s*=/.test(attrs)) continue;
          if (/type\s*=\s*["']application\/ld\+json["']/i.test(attrs)) continue;
          if (!body.trim()) continue;
          const hash = crypto.createHash('sha256').update(body, 'utf8').digest('base64');
          prodInlineScriptHashes.push(`'sha256-${hash}'`);
        }
      }
    } catch {
      // Ignore if dist/index.html is not yet generated
    }
  }

  // Security Headers Middleware
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (isProd && (req.secure || forwardedProto === 'https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        isProd
          ? [
              "script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://apis.google.com https://accounts.google.com https://www.googletagmanager.com",
              ...prodInlineScriptHashes
            ].join(' ')
          : "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://apis.google.com https://accounts.google.com https://www.googletagmanager.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob: https:",
        "media-src 'self' blob: data: https:",
        "worker-src 'self' blob:",
        "connect-src 'self' https://api.github.com https://raw.githubusercontent.com https://cdn.jsdelivr.net https://huggingface.co https://*.hf.co https://open.spotify.com https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://accounts.google.com https://securetoken.googleapis.com https://identitytoolkit.googleapis.com https://fonts.googleapis.com https://fonts.gstatic.com https://www.googletagmanager.com https://www.google-analytics.com",
        "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://open.spotify.com https://*.firebaseapp.com https://accounts.google.com",
        "object-src 'none'",
        "base-uri 'self'"
      ].join('; ')
    );
    next();
  });

  // Block direct access to sensitive config, secrets, git metadata, and server source files
  const blockedServerFilePattern = /^\/(?:cancionero\/)?(?:\.env(?:[./]|$)|\.git(?:\/|$)|wrangler\.toml$|server\.ts$|worker\.ts$|data\/setup-state\.json$)/i;
  app.use((req, res, next) => {
    let decodedPath = req.path;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      return res.status(400).json({ success: false, error: 'Ruta de solicitud mal formada.' });
    }
    if (decodedPath.includes('\0') || blockedServerFilePattern.test(decodedPath)) {
      return res.status(404).type('text/plain').send('Not Found');
    }
    next();
  });

  const coverUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_COVER_UPLOAD_BYTES,
      files: 1
    }
  });

  function handleCoverUpload(req: Request, res: Response, next: NextFunction) {
    coverUpload.single('cover')(req, res, (err: any) => {
      if (!err) {
        return next();
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            success: false,
            error: `La imagen supera el límite máximo permitido (${Math.round(MAX_COVER_UPLOAD_BYTES / (1024 * 1024))} MB).`
          });
        }
        return res.status(400).json({
          success: false,
          error: `Error procesando la imagen subida: ${err.message}`
        });
      }
      return res.status(400).json({
        success: false,
        error: err?.message || 'Imagen de portada inválida.'
      });
    });
  }

  // Safe JSON/urlencoded limits (15MB only on atomic Git push / cover save routes)
  const json5mb = express.json({ limit: '5mb' });
  const json15mb = express.json({ limit: '15mb' });
  app.use((req, res, next) => {
    if (req.path.endsWith('/github/push') || req.path.endsWith('/albums/save-cover')) {
      return json15mb(req, res, next);
    }
    return json5mb(req, res, next);
  });
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  const rawBase =
    process.env.VITE_BASE_URL ||
    process.env.BASE_PATH ||
    (process.env.GITHUB_ACTIONS === 'true' ? '/cancionero/' : '/');
  const normalizedBase = rawBase.startsWith('/') ? rawBase : `/${rawBase}`;
  const basePath = normalizedBase.endsWith('/') ? normalizedBase : `${normalizedBase}/`;
  const baseMount = basePath === '/' ? '/' : basePath.slice(0, -1);

  const apiRouter = express.Router();
  apiRouter.use(apiRateLimiter);

  // Auth Session Check (HttpOnly cookie)
  apiRouter.get('/auth/session', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const sealed = getSealedSessionFromRequest(req);
    if (!sealed) {
      return res.json({
        authMode: 'server_cookie',
        authenticated: false,
        isAuthor: false,
        user: null,
        storageMode: 'http_only_cookie',
        authorizedUsername: serverAuthConfig.authorizedGithubUser
      });
    }

    if (
      !serverAuthConfig.authorizedGithubUser ||
      sealed.login.trim().toLowerCase() !== serverAuthConfig.authorizedGithubUser
    ) {
      res.setHeader('Set-Cookie', buildClearSessionCookieHeader(req));
      return res.json({
        authMode: 'server_cookie',
        authenticated: false,
        isAuthor: false,
        user: null,
        storageMode: 'http_only_cookie',
        authorizedUsername: serverAuthConfig.authorizedGithubUser
      });
    }

    const ghCheck = await verifyGitHubTokenIdentity(
      sealed.token,
      serverAuthConfig.authorizedGithubUser
    );
    if (!ghCheck.authorized) {
      res.setHeader('Set-Cookie', buildClearSessionCookieHeader(req));
      return res.json({
        authMode: 'server_cookie',
        authenticated: false,
        isAuthor: false,
        user: null,
        storageMode: 'http_only_cookie',
        authorizedUsername: serverAuthConfig.authorizedGithubUser
      });
    }

    return res.json({
      authMode: 'server_cookie',
      authenticated: true,
      isAuthor: true,
      user: sealed.user,
      rememberMe: sealed.rememberMe,
      storageMode: 'http_only_cookie',
      authorizedUsername: serverAuthConfig.authorizedGithubUser
    });
  });

  // Auth Login: Validates GitHub PAT server-side and stores it ONLY in an encrypted HttpOnly cookie
  apiRouter.post('/auth/github', strictAuthRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const csrf = verifyCsrfRequest(req);
    if (!csrf.ok) {
      return res.status(403).json({ success: false, error: csrf.reason });
    }

    if (!serverAuthConfig.isGithubConfigured || !serverAuthConfig.authorizedGithubUser) {
      return res.status(503).json({
        success: false,
        error: 'AUTHORIZED_GITHUB_USER no está configurado en las variables de entorno del servidor (.env).'
      });
    }

    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const rememberMe = Boolean(req.body?.rememberMe);

    if (!rawToken) {
      return res.status(400).json({
        success: false,
        error: 'Por favor introduce tu Personal Access Token (PAT) de GitHub.'
      });
    }

    try {
      const ghRes = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${rawToken}`,
          Accept: 'application/vnd.github.v3+json',
          'User-Agent': 'tony-cancionero-server'
        }
      });

      if (!ghRes.ok) {
        if (ghRes.status === 401) {
          return res.status(401).json({
            success: false,
            error: 'Token de GitHub no válido o expirado (HTTP 401 Unauthorized).'
          });
        }
        if (ghRes.status === 403) {
          return res.status(403).json({
            success: false,
            error: 'Límite de solicitudes de la API de GitHub superado o acceso denegado (HTTP 403).'
          });
        }
        return res.status(ghRes.status).json({
          success: false,
          error: `Error al conectar con la API de GitHub (código HTTP ${ghRes.status}).`
        });
      }

      const userData = await ghRes.json();
      const login = String(userData.login || '').trim().toLowerCase();

      if (!login || login !== serverAuthConfig.authorizedGithubUser) {
        return res.status(403).json({
          success: false,
          error: `Acceso denegado: Te has identificado en GitHub como @${login || 'desconocido'}, pero solamente el usuario @${serverAuthConfig.authorizedGithubUser} tiene permisos de autor en este cancionero.`
        });
      }

      const githubUser = {
        login: userData.login,
        name: userData.name || userData.login,
        avatar_url: userData.avatar_url,
        html_url: userData.html_url,
        bio: userData.bio,
        email: userData.email
      };

      const ttlMs = rememberMe ? SESSION_REMEMBER_TTL_MS : SESSION_DEFAULT_TTL_MS;
      const now = Date.now();
      const sealed = sealSessionPayload(
        {
          token: rawToken,
          login: userData.login,
          user: githubUser,
          rememberMe,
          iat: now,
          exp: now + ttlMs
        },
        sessionSecretKey
      );

      tokenVerificationCache.set(rawToken, {
        authorized: true,
        userIdentifier: login,
        expiresAt: now + 5 * 60 * 1000
      });

      res.setHeader(
        'Set-Cookie',
        buildSessionCookieHeader(sealed, {
          rememberMe,
          maxAgeSeconds: rememberMe ? Math.floor(ttlMs / 1000) : undefined,
          req
        })
      );

      return res.json({
        success: true,
        authMode: 'server_cookie',
        storageMode: 'http_only_cookie',
        user: githubUser
      });
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: `Error de red al conectar con api.github.com: ${err?.message || 'Comprueba tu conexión.'}`
      });
    }
  });

  // Auth Logout: Clears HttpOnly cookie and verification cache
  apiRouter.post('/auth/logout', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const csrf = verifyCsrfRequest(req);
    if (!csrf.ok) {
      return res.status(403).json({ success: false, error: csrf.reason });
    }
    const sealed = getSealedSessionFromRequest(req);
    if (sealed?.token) {
      tokenVerificationCache.delete(sealed.token);
    }
    res.setHeader('Set-Cookie', buildClearSessionCookieHeader(req));
    return res.json({ success: true });
  });

  // Authenticated GitHub Proxy: Atomic multi-file push using HttpOnly session PAT
  apiRouter.post('/github/push', requireAuthorAuth, async (req, res) => {
    const githubToken = (req as any).verifiedAuthorGithubToken as string | undefined;
    if (!githubToken) {
      return res.status(403).json({
        success: false,
        message: 'Se requiere sesión de GitHub válida para hacer push al repositorio.'
      });
    }

    const { owner, repo, branch, commitMessage, files } = req.body || {};
    const targetCheck = validateSafeRepoTarget(
      owner,
      repo,
      branch,
      serverAuthConfig.authorizedGithubUser
    );
    if (!targetCheck.valid) {
      return res.status(400).json({ success: false, message: targetCheck.error });
    }

    const cleanMessage = typeof commitMessage === 'string' ? commitMessage.trim().slice(0, 500) : '';
    if (!cleanMessage) {
      return res.status(400).json({ success: false, message: 'Mensaje de commit requerido.' });
    }

    if (!Array.isArray(files) || files.length === 0 || files.length > 500) {
      return res.status(400).json({ success: false, message: 'Lista de archivos inválida para commit atómico.' });
    }

    const dedupMap = new Map<
      string,
      { path: string; content?: string; encoding?: 'utf8' | 'base64'; delete?: boolean }
    >();
    for (const item of files) {
      if (!item || !validateSafeGitHubRepoPath(item.path)) {
        return res.status(400).json({
          success: false,
          message: `Ruta de archivo no permitida en repositorio: ${String(item?.path || '')}`
        });
      }
      const cleanPath = item.path.trim();
      const encoding = item.encoding === 'base64' ? 'base64' : 'utf8';
      let contentStr = typeof item.content === 'string' ? item.content : '';

      if (!item.delete && encoding === 'base64') {
        const cleanB64 = contentStr.replace(/\s/g, '');
        if (!cleanB64 || !/^[A-Za-z0-9+/=]+$/.test(cleanB64)) {
          return res.status(400).json({
            success: false,
            message: `Contenido base64 inválido para ${cleanPath}`
          });
        }
        const byteSize = Buffer.from(cleanB64, 'base64').length;
        if (byteSize === 0 || byteSize > MAX_SINGLE_VARIANT_BYTES) {
          return res.status(413).json({
            success: false,
            message: `El archivo binario ${cleanPath} supera el límite permitido.`
          });
        }
        contentStr = cleanB64;
      }

      dedupMap.set(cleanPath, {
        path: cleanPath,
        content: contentStr,
        encoding,
        delete: Boolean(item.delete)
      });
    }

    const targetRepo = `${targetCheck.owner}/${targetCheck.repo}`;
    const apiBase = `https://api.github.com/repos/${targetCheck.owner}/${targetCheck.repo}`;
    const encodedBranch = encodeURIComponent(targetCheck.branch);
    const ghHeaders: Record<string, string> = {
      Authorization: `Bearer ${githubToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'tony-cancionero-server'
    };

    try {
      const refRes = await fetch(`${apiBase}/git/ref/heads/${encodedBranch}`, {
        method: 'GET',
        headers: ghHeaders,
        cache: 'no-cache'
      });
      if (!refRes.ok) {
        const errData = await refRes.json().catch(() => ({}));
        return res.status(refRes.status).json({
          success: false,
          requiresPermissions: refRes.status === 401 || refRes.status === 403 || refRes.status === 404,
          targetRepo,
          message: errData.message || `Error GitHub ref (${refRes.status})`
        });
      }
      const refData = await refRes.json();
      const baseCommitSha: string | undefined = refData?.object?.sha;
      if (!baseCommitSha) {
        return res.status(502).json({ success: false, targetRepo, message: 'No se pudo obtener SHA de la rama.' });
      }

      const baseCommitRes = await fetch(`${apiBase}/git/commits/${baseCommitSha}`, {
        method: 'GET',
        headers: ghHeaders,
        cache: 'no-cache'
      });
      if (!baseCommitRes.ok) {
        const errData = await baseCommitRes.json().catch(() => ({}));
        return res.status(baseCommitRes.status).json({
          success: false,
          targetRepo,
          message: errData.message || `Error obteniendo commit base (${baseCommitRes.status})`
        });
      }
      const baseCommitData = await baseCommitRes.json();
      const baseTreeSha: string | undefined = baseCommitData?.tree?.sha;
      if (!baseTreeSha) {
        return res.status(502).json({ success: false, targetRepo, message: 'No se pudo obtener árbol base.' });
      }

      const filesToCommit = Array.from(dedupMap.values());
      const filesToCreate = filesToCommit.filter(f => !f.delete);
      const filesToDelete = filesToCommit.filter(f => f.delete);
      const treeEntries: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string | null }> = [];
      let catalogBlobSha: string | null = null;

      const BATCH_SIZE = 6;
      for (let i = 0; i < filesToCreate.length; i += BATCH_SIZE) {
        const batch = filesToCreate.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map(async file => {
            const encodedContent =
              file.encoding === 'base64'
                ? file.content ?? ''
                : Buffer.from(file.content ?? '', 'utf8').toString('base64');
            const blobRes = await fetch(`${apiBase}/git/blobs`, {
              method: 'POST',
              headers: ghHeaders,
              body: JSON.stringify({
                content: encodedContent,
                encoding: 'base64'
              })
            });
            if (!blobRes.ok) {
              const errData = await blobRes.json().catch(() => ({}));
              throw Object.assign(new Error(errData.message || 'Error creando blob'), { status: blobRes.status });
            }
            const blobData = await blobRes.json();
            if (file.path === 'catalog.json') {
              catalogBlobSha = blobData.sha;
            }
            return {
              path: file.path,
              mode: '100644' as const,
              type: 'blob' as const,
              sha: blobData.sha as string
            };
          })
        );
        treeEntries.push(...batchResults);
      }

      let effectiveFilesToDelete = filesToDelete;
      if (filesToDelete.length > 0) {
        try {
          const baseTreeRes = await fetch(`${apiBase}/git/trees/${baseTreeSha}?recursive=1`, {
            method: 'GET',
            headers: ghHeaders,
            cache: 'no-cache'
          });
          if (baseTreeRes.ok) {
            const baseTreeData = await baseTreeRes.json();
            if (Array.isArray(baseTreeData?.tree) && !baseTreeData.truncated) {
              const existingTreePaths = new Set(
                baseTreeData.tree.map((entry: { path?: string }) => entry?.path).filter(Boolean)
              );
              effectiveFilesToDelete = filesToDelete.filter(f => existingTreePaths.has(f.path));
            }
          }
        } catch {
          // Fall back to sending requested deletions if tree lookup fails
        }
      }

      for (const delFile of effectiveFilesToDelete) {
        treeEntries.push({
          path: delFile.path,
          mode: '100644',
          type: 'blob',
          sha: null
        });
      }

      const treeRes = await fetch(`${apiBase}/git/trees`, {
        method: 'POST',
        headers: ghHeaders,
        body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries })
      });
      if (!treeRes.ok) {
        const errData = await treeRes.json().catch(() => ({}));
        return res.status(treeRes.status).json({
          success: false,
          targetRepo,
          message: errData.message || `Error creando árbol Git (${treeRes.status})`
        });
      }
      const treeData = await treeRes.json();

      const commitRes = await fetch(`${apiBase}/git/commits`, {
        method: 'POST',
        headers: ghHeaders,
        body: JSON.stringify({
          message: cleanMessage,
          tree: treeData.sha,
          parents: [baseCommitSha]
        })
      });
      if (!commitRes.ok) {
        const errData = await commitRes.json().catch(() => ({}));
        return res.status(commitRes.status).json({
          success: false,
          targetRepo,
          message: errData.message || `Error creando commit (${commitRes.status})`
        });
      }
      const newCommitData = await commitRes.json();

      const patchRefRes = await fetch(`${apiBase}/git/refs/heads/${encodedBranch}`, {
        method: 'PATCH',
        headers: ghHeaders,
        body: JSON.stringify({ sha: newCommitData.sha, force: false })
      });
      if (!patchRefRes.ok) {
        const errData = await patchRefRes.json().catch(() => ({}));
        return res.status(patchRefRes.status).json({
          success: false,
          isConflict: patchRefRes.status === 409 || patchRefRes.status === 422,
          targetRepo,
          message: errData.message || `Error actualizando rama (${patchRefRes.status})`
        });
      }

      const newCommitSha = String(newCommitData.sha);
      const shortSha = newCommitSha.substring(0, 7);
      const committedPaths = filesToCommit.map(f => f.path);

      return res.json({
        success: true,
        commitSha: shortSha,
        fullCommitSha: newCommitSha,
        catalogBlobSha,
        commitUrl: newCommitData.html_url || `https://github.com/${targetRepo}/commit/${newCommitSha}`,
        targetRepo,
        filesCommitted: committedPaths,
        message: `Commit atómico completado en GitHub: [${shortSha}] (${committedPaths.length} archivos sincronizados en ${targetRepo}@${targetCheck.branch})`
      });
    } catch (err: any) {
      console.error('[github/push] Error:', err?.message || err);
      return res.status(err?.status || 502).json({
        success: false,
        targetRepo,
        message: 'Error al ejecutar push atómico vía servidor.'
      });
    }
  });

  // Authenticated GitHub Proxy: Fetch catalog.json using HttpOnly session PAT
  apiRouter.get('/github/catalog', requireAuthorAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const githubToken = (req as any).verifiedAuthorGithubToken as string | undefined;
    if (!githubToken) {
      return res.status(403).json({ success: false, error: 'Sesión de GitHub requerida.' });
    }

    const targetCheck = validateSafeRepoTarget(
      req.query.owner,
      req.query.repo,
      req.query.branch,
      serverAuthConfig.authorizedGithubUser
    );
    if (!targetCheck.valid) {
      return res.status(400).json({ success: false, error: targetCheck.error });
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${githubToken}`,
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'tony-cancionero-server'
    };
    const ifNoneMatch = typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'] : '';
    if (ifNoneMatch) {
      headers['If-None-Match'] = ifNoneMatch;
    }

    try {
      const ghRes = await fetch(
        `https://api.github.com/repos/${targetCheck.owner}/${targetCheck.repo}/contents/catalog.json?ref=${encodeURIComponent(targetCheck.branch)}&_t=${Date.now()}`,
        { headers, cache: 'no-cache' }
      );
      if (ghRes.status === 304) {
        return res.json({
          success: true,
          notModified: true,
          etag: ghRes.headers.get('etag') || ifNoneMatch
        });
      }
      if (!ghRes.ok) {
        return res.status(ghRes.status).json({ success: false, error: `GitHub HTTP ${ghRes.status}` });
      }
      const data = await ghRes.json();
      const contentStr = data?.content ? Buffer.from(String(data.content), 'base64').toString('utf8') : '[]';
      const songs = JSON.parse(contentStr);
      return res.json({
        success: true,
        notModified: false,
        etag: ghRes.headers.get('etag'),
        sha: data?.sha || null,
        songs: Array.isArray(songs) ? songs : []
      });
    } catch (err: any) {
      return res.status(502).json({ success: false, error: err?.message || 'Error leyendo catálogo remoto.' });
    }
  });

  // Authenticated GitHub Proxy: Fetch albums.json / setlists.json using HttpOnly session PAT
  apiRouter.get('/github/json-file', requireAuthorAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const githubToken = (req as any).verifiedAuthorGithubToken as string | undefined;
    if (!githubToken) {
      return res.status(403).json({ success: false, error: 'Sesión de GitHub requerida.' });
    }

    const targetCheck = validateSafeRepoTarget(
      req.query.owner,
      req.query.repo,
      req.query.branch,
      serverAuthConfig.authorizedGithubUser
    );
    if (!targetCheck.valid) {
      return res.status(400).json({ success: false, error: targetCheck.error });
    }

    const requestedPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    if (
      !validateSafeGitHubRepoPath(requestedPath) ||
      !['catalog.json', 'albums.json', 'setlists.json'].includes(requestedPath)
    ) {
      return res.status(400).json({ success: false, error: 'Ruta JSON no permitida.' });
    }

    try {
      const ghRes = await fetch(
        `https://api.github.com/repos/${targetCheck.owner}/${targetCheck.repo}/contents/${requestedPath}?ref=${encodeURIComponent(targetCheck.branch)}&_t=${Date.now()}`,
        {
          headers: {
            Authorization: `Bearer ${githubToken}`,
            Accept: 'application/vnd.github.v3+json',
            'User-Agent': 'tony-cancionero-server'
          },
          cache: 'no-cache'
        }
      );
      if (ghRes.status === 404) {
        return res.status(404).json({ success: false, notFound: true });
      }
      if (!ghRes.ok) {
        return res.status(ghRes.status).json({ success: false, error: `GitHub HTTP ${ghRes.status}` });
      }
      const data = await ghRes.json();
      const contentStr = data?.content ? Buffer.from(String(data.content), 'base64').toString('utf8') : '[]';
      const payload = JSON.parse(contentStr);
      return res.json({
        success: true,
        sha: data?.sha || null,
        data: Array.isArray(payload) ? payload : []
      });
    } catch (err: any) {
      return res.status(502).json({ success: false, error: err?.message || 'Error leyendo archivo JSON remoto.' });
    }
  });

  // Spotify Album Metadata Lookup (Client Credentials Flow + Embed/oEmbed fallback)
  apiRouter.get('/spotify/album/:id', requireAuthorAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const albumId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!isValidSpotifyAlbumId(albumId)) {
      return res.status(400).json({
        success: false,
        fallbackToManual: true,
        error: 'ID de álbum de Spotify inválido. Verifica el enlace e inténtalo de nuevo.'
      });
    }

    const result = await fetchSpotifyAlbumDetails(albumId);
    if (!result.success) {
      return res.status(result.statusCode).json({
        success: false,
        fallbackToManual: true,
        error: result.error
      });
    }

    return res.json(result);
  });

  // Public read-only batch lookup for Spotify & SoundCloud durations (SSRF-validated + cached)
  apiRouter.post('/streaming/durations', async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await resolveStreamingDurationsBatch({
        spotifyUrls: body.spotifyUrls,
        soundcloudUrls: body.soundcloudUrls
      });
      return res.json(result);
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: err?.message || 'No se pudieron consultar las duraciones en streaming.'
      });
    }
  });

  // Album Cover Resize & Optimization (WebP + JPEG srcset variants)
  apiRouter.post('/albums/process-cover', requireAuthorAuth, handleCoverUpload, async (req, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({
          success: false,
          error: 'No se recibió ningún archivo de imagen válido.'
        });
      }
      const rawAlbumId = typeof req.body?.albumId === 'string' ? req.body.albumId : 'album';
      const processed = await processAlbumCoverBuffer(req.file.buffer, rawAlbumId);
      return res.json({
        success: true,
        ...processed
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        error: err?.message || 'Error al procesar y redimensionar la imagen de portada.'
      });
    }
  });

  // Persist processed album cover variants locally under public/covers/<albumId>/
  apiRouter.post('/albums/save-cover', requireAuthorAuth, async (req, res) => {
    try {
      const { albumId, files, deletePaths } = req.body || {};
      const safeAlbumId = sanitizeAlbumSlug(albumId);
      const expectedPrefix = `public/covers/${safeAlbumId}/`;

      const safeFiles: Array<{ repoPath: string; base64Content: string }> = [];
      if (Array.isArray(files)) {
        if (files.length > 30) {
          return res.status(400).json({ success: false, error: 'Demasiados archivos de portada.' });
        }
        for (const item of files) {
          const repoPath = typeof item?.repoPath === 'string' ? item.repoPath.trim() : '';
          const base64Content = typeof item?.base64Content === 'string' ? item.base64Content : '';
          if (
            !ALLOWED_ALBUM_COVER_PATH_REGEX.test(repoPath) ||
            !repoPath.startsWith(expectedPrefix)
          ) {
            return res.status(400).json({
              success: false,
              error: `Ruta de portada inválida: ${repoPath}`
            });
          }
          safeFiles.push({ repoPath, base64Content });
        }
      }

      const safeDeletePaths: string[] = [];
      if (Array.isArray(deletePaths)) {
        for (const delItem of deletePaths.slice(0, 60)) {
          const delPath = typeof delItem === 'string' ? delItem.trim() : '';
          if (ALLOWED_ALBUM_COVER_PATH_REGEX.test(delPath)) {
            safeDeletePaths.push(delPath);
          }
        }
      }

      const result = await persistCoverFilesToDisk(__dirname, safeFiles, safeDeletePaths);
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        error: err?.message || 'No se pudieron guardar las portadas en el servidor.'
      });
    }
  });

  // Authenticated GitHub Proxy: Delete file using HttpOnly session PAT
  apiRouter.post('/github/delete-file', requireAuthorAuth, async (req, res) => {
    const githubToken = (req as any).verifiedAuthorGithubToken as string | undefined;
    if (!githubToken) {
      return res.status(403).json({ success: false, error: 'Sesión de GitHub requerida.' });
    }

    const { owner, repo, branch, path: filePath, message } = req.body || {};
    const targetCheck = validateSafeRepoTarget(
      owner,
      repo,
      branch,
      serverAuthConfig.authorizedGithubUser
    );
    if (!targetCheck.valid) {
      return res.status(400).json({ success: false, error: targetCheck.error });
    }

    if (!validateSafeGitHubRepoPath(filePath) || !String(filePath).startsWith('songs/')) {
      return res.status(400).json({ success: false, error: 'Solo se permite eliminar archivos en songs/*.md.' });
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${githubToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'tony-cancionero-server'
    };

    try {
      const getRes = await fetch(
        `https://api.github.com/repos/${targetCheck.owner}/${targetCheck.repo}/contents/${filePath}?ref=${encodeURIComponent(targetCheck.branch)}`,
        { headers }
      );
      if (!getRes.ok) {
        return res.json({ success: false });
      }
      const getData = await getRes.json();
      if (!getData?.sha) {
        return res.json({ success: false });
      }

      const delRes = await fetch(
        `https://api.github.com/repos/${targetCheck.owner}/${targetCheck.repo}/contents/${filePath}`,
        {
          method: 'DELETE',
          headers,
          body: JSON.stringify({
            message: typeof message === 'string' && message.trim() ? message.trim().slice(0, 300) : `delete: ${filePath}`,
            sha: getData.sha,
            branch: targetCheck.branch
          })
        }
      );
      return res.json({ success: delRes.ok });
    } catch {
      return res.json({ success: false });
    }
  });

  // API Endpoint: Audio Musical Analysis via Gemini AI (Protected: Author Only)
  apiRouter.post('/analyze-audio', requireAuthorAuth, handleAudioUpload, async (req, res) => {
    const tempFilePath = req.file?.path;
    let preparedAudio: PreparedGeminiAudioPart | null = null;

    try {
      const audioSource = extractAudioSourceFromRequest(req, 'audio/mpeg');
      if (!audioSource) {
        return res.status(400).json({ success: false, error: 'No se recibieron datos de audio válidos.' });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          success: false,
          error: 'GEMINI_API_KEY no configurada en variables de entorno del servidor.',
          needsApiKey: true
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build'
          }
        }
      });

      const model = resolveGeminiAudioModel();
      preparedAudio = await prepareGeminiAudioPart(ai, audioSource);

      // Paso 13: Parse and strictly sanitize optional local DSP anchor hints
      let dspHintsBlock = '';
      if (req.body?.dspHints !== undefined && req.body?.dspHints !== null && req.body?.dspHints !== '') {
        try {
          const rawHintsStr = typeof req.body.dspHints === 'string'
            ? req.body.dspHints
            : JSON.stringify(req.body.dspHints);
          if (rawHintsStr.length <= 4096) {
            const rawHints = JSON.parse(rawHintsStr) as Record<string, unknown>;
            if (rawHints && typeof rawHints === 'object' && !Array.isArray(rawHints)) {
              const sanitized: HybridDspPromptHints = {};
              const tempoNum = Number(rawHints.tempo);
              if (Number.isFinite(tempoNum) && tempoNum >= 30 && tempoNum <= 260) {
                sanitized.tempo = Math.round(tempoNum);
              }
              if (typeof rawHints.timeSignature === 'string' && /^[0-9]{1,2}\/[0-9]{1,2}$/.test(rawHints.timeSignature.trim())) {
                sanitized.timeSignature = rawHints.timeSignature.trim();
              }
              if (typeof rawHints.key === 'string' && /^[A-G][#b]?m?$/.test(rawHints.key.trim())) {
                sanitized.key = rawHints.key.trim();
              }
              if (typeof rawHints.scale === 'string' && rawHints.scale.trim()) {
                sanitized.scale = rawHints.scale.trim().slice(0, 24);
              }
              if (typeof rawHints.tuning === 'string' && rawHints.tuning.trim()) {
                sanitized.tuning = rawHints.tuning.trim().slice(0, 48);
              }
              const durNum = Number(rawHints.durationSeconds);
              if (Number.isFinite(durNum) && durNum > 0 && durNum <= 3600) {
                sanitized.durationSeconds = Number(durNum.toFixed(1));
              }
              const barNum = Number(rawHints.barCount);
              if (Number.isInteger(barNum) && barNum > 0 && barNum <= 2000) {
                sanitized.barCount = barNum;
              }
              const barSec = Number(rawHints.downbeatIntervalSec);
              if (Number.isFinite(barSec) && barSec > 0.3 && barSec < 12) {
                sanitized.downbeatIntervalSec = Number(barSec.toFixed(2));
              }
              if (Array.isArray(rawHints.sections)) {
                sanitized.sections = rawHints.sections
                  .slice(0, 20)
                  .filter((s: unknown): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && !Array.isArray(s)))
                  .map((s) => ({
                    label: String(s.label || 'Sección').replace(/[\r\n<>]/g, '').trim().slice(0, 32),
                    startTime: Math.max(0, Math.min(3600, Number(s.startTime) || 0)),
                    endTime: Math.max(0, Math.min(3600, Number(s.endTime) || 0))
                  }))
                  .filter((s) => s.label && s.endTime > s.startTime);
              }
              dspHintsBlock = buildHybridAnchorPromptSummary(sanitized);
            }
          }
        } catch {
          // Ignore malformed optional hints rather than failing audio analysis
          dspHintsBlock = '';
        }
      }

      const response = await ai.models.generateContent({
        model,
        contents: {
          parts: [
            preparedAudio.part,
            {
              text: `Actúa como un productor musical, guitarrista y transcriptor experto de canciones acústicas y de autor.
Analiza con precisión este archivo de audio (${audioSource.filename || 'maqueta o grabación de audio'}).
${dspHintsBlock}Detecta de forma rigurosa:
1. tempo: entero en BPM (pulsaciones por minuto, ej. 85, 96, 110, 128).
2. key: tonalidad principal en notación estándar anglosajona (ej. 'Am', 'G', 'C', 'Em', 'D', 'Dm', 'F#m', 'E').
3. scale: escala o modo musical (ej. 'Menor natural', 'Mayor', 'Menor armónica', 'Dórico').
4. timeSignature: compás musical (ej. '4/4', '3/4', '6/8', '2/4', '5/4', '7/8', '7/4', '5/8', '9/8', '12/8').
5. tuning: afinación estimada del instrumento (ej. 'Estándar (EADGBE)', 'Drop D', 'Capo 2').
6. chordProgression: resumen sintético de la secuencia armónica principal (ej. 'Am - F - C - G').
7. chords: lista cronológica ÚNICAMENTE de los cambios reales de acorde alineados a inicio de compás o tiempo fuerte (habitualmente 1 o 2 acordes por compás). Ignora notas de paso vocales, rasgueos percusivos o adornos transitorios de guitarra; no repitas el mismo acorde en entradas consecutivas y usa cifrado limpio estándar (solo añade bajos tipo C/G si el bajo invertido se sostiene claramente todo el compás).
8. musicalNotes: observaciones estilísticas sobre ritmo, dinámica y arpegio.
9. suggestedLyricsChords: versos sugeridos con acordes entre corchetes colocados exactamente delante de la sílaba tónica o inicio de palabra donde ocurre el cambio real de compás (ej. '[Am] Verso inicial... [G] siguiente línea').
10. rhythmPattern: patrón rítmico general de un compás representativo (strumming + transcripción percusiva acústica estilo Ed Sheeran para looper) y variaciones si alguna sección cambia claramente de ritmo:
   - strumPattern: símbolos separados por espacio para un compás (D=abajo, U=arriba, x=apagado/chuck, T=pulgar/bajo, -=silencio/sostener). Ej 4/4 corcheas: 'D - D U - U D U'.
   - accents: cadena alineada con strumPattern donde '>' marca acento y '.' golpe normal.
   - percussion: matriz de 4 pistas para tocar SOLO con golpes, chasquidos y percusión de guitarra acústica (cuerdas, puente, caja, bombo), alineada a los mismos pasos que strumPattern:
     * cuerdas (x=chasquido/chuck, s=slap, .=silencio)
     * puente (k=golpe madera/aro, .=silencio)
     * caja (S=palm slap tapa, f=dedos, .=silencio)
     * bombo (B=pulgar/muñeca curva inferior, b=suave, .=silencio)
   - sectionVariations: lista OPCIONAL solo con secciones que cambien realmente de patrón respecto al general (ej. Estribillo más intenso o Puente en silencio/pulgar).`
            }
          ]
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              tempo: { type: Type.INTEGER, description: 'Tempo en BPM estimado' },
              key: { type: Type.STRING, description: 'Tonalidad musical ej. Am, C, G' },
              scale: { type: Type.STRING, description: 'Escala musical ej. Menor natural, Mayor' },
              timeSignature: { type: Type.STRING, description: 'Compás métrico ej. 4/4, 3/4, 6/8, 5/4, 7/8, 7/4, 5/8, 9/8, 12/8' },
              tuning: { type: Type.STRING, description: 'Afinación del instrumento' },
              chordProgression: { type: Type.STRING, description: 'Secuencia principal ej. Am - F - C - G' },
              chords: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timestamp: { type: Type.STRING, description: 'Marca de tiempo ej. 0:00, 0:15' },
                    chord: { type: Type.STRING, description: 'Acorde ej. Am, F, C, G, Dm' },
                    section: { type: Type.STRING, description: 'Sección musical ej. Intro, Estrofa, Estribillo' }
                  },
                  required: ['timestamp', 'chord']
                }
              },
              rhythmPattern: {
                type: Type.OBJECT,
                description: 'Patrón rítmico general de un compás y transcripción percusiva acústica para looper',
                properties: {
                  styleTag: { type: Type.STRING, description: 'Etiqueta breve de estilo ej. pop-acustico, folk-perc, balada' },
                  timeSignature: { type: Type.STRING, description: 'Compás del patrón ej. 4/4' },
                  strumPattern: { type: Type.STRING, description: 'Rasgueo por pasos separados por espacio ej. D - D U - U D U' },
                  accents: { type: Type.STRING, description: 'Acentos alineados ej. > . . . . . > .' },
                  percussion: {
                    type: Type.OBJECT,
                    properties: {
                      cuerdas: { type: Type.STRING, description: 'Pista cuerdas muteadas (x/s/.)' },
                      puente: { type: Type.STRING, description: 'Pista puente/aro (k/.)' },
                      caja: { type: Type.STRING, description: 'Pista tapa/caja (S/f/.)' },
                      bombo: { type: Type.STRING, description: 'Pista curva inferior/bombo (B/b/.)' },
                      notes: { type: Type.STRING, description: 'Indicaciones breves para grabarlo en pedal looper' }
                    }
                  },
                  sectionVariations: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        sectionLabel: { type: Type.STRING, description: 'Nombre de sección ej. Estribillo, Puente' },
                        styleTag: { type: Type.STRING },
                        strumPattern: { type: Type.STRING },
                        accents: { type: Type.STRING },
                        percussion: {
                          type: Type.OBJECT,
                          properties: {
                            cuerdas: { type: Type.STRING },
                            puente: { type: Type.STRING },
                            caja: { type: Type.STRING },
                            bombo: { type: Type.STRING },
                            notes: { type: Type.STRING }
                          }
                        }
                      },
                      required: ['sectionLabel', 'strumPattern']
                    }
                  }
                }
              },
              musicalNotes: { type: Type.STRING, description: 'Notas musicales y estilo' },
              suggestedLyricsChords: { type: Type.STRING, description: 'Letra con acordes entre corchetes' }
            },
            required: ['tempo', 'key', 'scale', 'timeSignature', 'chordProgression']
          }
        }
      });

      const parsed = JSON.parse(response.text || '{}');
      if (Array.isArray(parsed.chords)) {
        const parseTs = (ts: unknown): number => {
          if (typeof ts !== 'string') return 0;
          const parts = ts.trim().split(':').map(Number);
          if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
            return parts[0] * 60 + parts[1];
          }
          return 0;
        };
        const sortedChords = [...parsed.chords]
          .filter((item: any) => item && typeof item.chord === 'string' && item.chord.trim())
          .sort((a: any, b: any) => parseTs(a.timestamp) - parseTs(b.timestamp));

        const dedupedChords: any[] = [];
        for (const item of sortedChords) {
          const cleanChord = String(item.chord).trim();
          if (cleanChord === 'N.C.') continue;
          const prev = dedupedChords[dedupedChords.length - 1];
          if (prev && prev.chord === cleanChord) {
            if (!prev.section && item.section) prev.section = item.section;
            continue;
          }
          dedupedChords.push({
            ...item,
            chord: cleanChord
          });
        }
        parsed.chords = dedupedChords;
      }

      return res.json({
        success: true,
        source: 'gemini_ai',
        model,
        transport: preparedAudio.transport,
        analysis: parsed
      });
    } catch (err: any) {
      const isDepleted =
        err?.status === 'RESOURCE_EXHAUSTED' ||
        err?.status === 402 ||
        String(err?.message).includes('402') ||
        String(err?.message).includes('prepayment credits are depleted') ||
        String(err?.message).includes('RESOURCE_EXHAUSTED');

      if (isDepleted) {
        console.warn('Audio analysis API: Gemini prepayment credits depleted. Delegating to client-side Web Audio DSP.');
        return res.status(200).json({
          success: false,
          creditsDepleted: true,
          error: 'Créditos de prepago agotados en AI Studio. Procesamiento delegado al motor local Web Audio DSP.'
        });
      }

      console.warn('Audio analysis API warning:', err?.message || err);
      return res.status(200).json({
        success: false,
        error: 'Error procesando el análisis con el modelo IA. Usa el motor local Web Audio.'
      });
    } finally {
      await preparedAudio?.cleanup();
      if (tempFilePath) {
        await fs.promises.unlink(tempFilePath).catch(() => {});
      }
    }
  });

  // API Endpoint: Lyrics transcription (Protected: Author Only)
  apiRouter.post('/transcribe-lyrics', requireAuthorAuth, handleAudioUpload, async (req, res) => {
    const tempFilePath = req.file?.path;
    let preparedAudio: PreparedGeminiAudioPart | null = null;

    try {
      const audioSource = extractAudioSourceFromRequest(req, 'audio/mpeg');
      if (!audioSource) {
        return res.status(400).json({ success: false, error: 'No se recibieron datos de audio válidos.' });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          success: false,
          error: 'GEMINI_API_KEY no configurada en variables de entorno del servidor.',
          needsApiKey: true
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build'
          }
        }
      });

      const model = resolveGeminiTranscribeModel();
      preparedAudio = await prepareGeminiAudioPart(ai, audioSource);

      const rawMode = typeof req.body?.mode === 'string' ? req.body.mode.trim().toLowerCase() : 'transcribe';
      const rawRefLyrics =
        typeof req.body?.referenceLyrics === 'string'
          ? req.body.referenceLyrics.replace(/\r\n?/g, '\n').trim().slice(0, 20000)
          : '';
      const isAlignMode = rawMode === 'align' && rawRefLyrics.length > 0;

      const promptText = isAlignMode
        ? `Alinea temporalmente la siguiente letra de referencia con el audio (${audioSource.filename || 'canción'}).
NO inventes, reescribas ni omitas versos: usa la letra exacta proporcionada como guía para detectar el instante en segundos en que se canta cada línea.
Letra de referencia:
"""
${rawRefLyrics.replace(/\[[A-G][#b]?[^\]]*\]/g, '').trim()}
"""

Devuelve SOLO JSON con esta estructura:
{
  "text": "transcripción o letra alineada",
  "segments": [
    { "start": 0.0, "end": 3.2, "text": "línea cantada" }
  ]
}
Reglas:
- start y end en segundos (número decimal).
- Mantén orden temporal estricto.
- Si una línea no aparece cantada en el audio, omite ese segmento.`
        : `Transcribe la letra cantada del audio (${audioSource.filename || 'canción'}) en idioma original.
Devuelve SOLO JSON con esta estructura:
{
  "text": "transcripción completa",
  "segments": [
    { "start": 0.0, "end": 3.2, "text": "línea o frase" }
  ]
}
Reglas:
- start y end en segundos (número decimal).
- Mantén orden temporal.
- Omite texto dudoso en lugar de inventarlo.
- Si no hay voz cantada comprensible, devuelve text vacío y segments vacío.`;

      const response = await ai.models.generateContent({
        model,
        contents: {
          parts: [
            preparedAudio.part,
            { text: promptText }
          ]
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              text: { type: Type.STRING },
              segments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    start: { type: Type.NUMBER },
                    end: { type: Type.NUMBER },
                    text: { type: Type.STRING }
                  },
                  required: ['start', 'end', 'text']
                }
              }
            },
            required: ['text', 'segments']
          }
        }
      });

      const parsed = JSON.parse(response.text || '{}');
      const segments = Array.isArray(parsed.segments)
        ? parsed.segments
            .map((segment: { start?: number; end?: number; text?: string }) => ({
              start: Number.isFinite(segment.start) ? Math.max(0, Number(segment.start)) : 0,
              end: Number.isFinite(segment.end) ? Math.max(0, Number(segment.end)) : 0,
              text: String(segment.text || '').trim()
            }))
            .filter((segment: { text: string }) => segment.text.length > 0)
        : [];

      return res.json({
        success: true,
        source: 'gemini_ai',
        mode: isAlignMode ? 'align' : 'transcribe',
        model,
        transport: preparedAudio.transport,
        transcription: {
          text: String(parsed.text || '').trim(),
          segments
        }
      });
    } catch (err: any) {
      console.warn('Lyrics transcription API warning:', err?.message || err);
      return res.status(200).json({
        success: false,
        error: 'Error procesando la transcripción con el modelo IA.'
      });
    } finally {
      await preparedAudio?.cleanup();
      if (tempFilePath) {
        await fs.promises.unlink(tempFilePath).catch(() => {});
      }
    }
  });

  // Paso 19: Optional external 4-stem separation proxy (Demucs / compatible microservice)
  const resolveValidatedStemSeparatorUrl = (): string | null => {
    return validateExternalTranscriberUrl(process.env.STEM_SEPARATOR_URL);
  };

  apiRouter.get('/separate-stems/status', (_req, res) => {
    const configured = Boolean(resolveValidatedStemSeparatorUrl());
    return res.json({
      success: true,
      configured,
      available: configured,
      stems: ['vocals', 'bass', 'drums', 'other']
    });
  });

  apiRouter.post('/separate-stems', requireAuthorAuth, handleAudioUpload, async (req, res) => {
    const tempFilePath = req.file?.path;
    try {
      const separatorBaseUrl = resolveValidatedStemSeparatorUrl();
      if (!separatorBaseUrl) {
        return res.status(501).json({
          success: false,
          available: false,
          error:
            'Separación por stems externa no configurada (define STEM_SEPARATOR_URL en el servidor para habilitar un backend Demucs compatible).'
        });
      }

      if (!req.file || !tempFilePath) {
        return res.status(400).json({
          success: false,
          error: 'No se recibió ningún archivo de audio para separar.'
        });
      }

      const audioBuffer = await fs.promises.readFile(tempFilePath);
      const upstreamForm = new FormData();
      const mimeType = req.file.mimetype || 'audio/mpeg';
      const safeFilename = path.basename(req.file.originalname || 'audio.mp3').replace(/[^a-zA-Z0-9._-]/g, '_');
      upstreamForm.append('audio', new Blob([audioBuffer], { type: mimeType }), safeFilename);

      const upstreamHeaders: Record<string, string> = {};
      const stemToken = process.env.STEM_SEPARATOR_TOKEN?.trim();
      if (stemToken) {
        upstreamHeaders.Authorization = `Bearer ${stemToken}`;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 180_000);
      try {
        const upstreamRes = await fetch(`${separatorBaseUrl}/separate`, {
          method: 'POST',
          redirect: 'manual',
          headers: upstreamHeaders,
          body: upstreamForm,
          signal: controller.signal
        });
        const textBody = await upstreamRes.text();
        if (!upstreamRes.ok) {
          return res.status(502).json({
            success: false,
            error: `El servicio externo de stems respondió con estado ${upstreamRes.status}.`
          });
        }
        try {
          const parsed = JSON.parse(textBody);
          const safePayload =
            parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? Object.fromEntries(
                  Object.entries(parsed).filter(
                    ([k]) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype'
                  )
                )
              : {};
          return res.json({ ...safePayload, success: true, available: true });
        } catch {
          return res.status(502).json({
            success: false,
            error: 'El servicio externo de stems devolvió una respuesta no JSON.'
          });
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch (err: any) {
      const isAbort = err?.name === 'AbortError';
      console.warn('[separate-stems] Upstream error:', err?.message || err);
      return res.status(isAbort ? 504 : 502).json({
        success: false,
        error: isAbort
          ? 'Tiempo de espera agotado al contactar el servicio externo de stems.'
          : 'Error al contactar el servicio externo de separación por stems.'
      });
    } finally {
      if (tempFilePath) {
        await fs.promises.unlink(tempFilePath).catch(() => {});
      }
    }
  });

  // Optional external polyphonic guitar transcription proxy (FretNet / YourMT3+ compatible microservice)
  apiRouter.get('/transcribe-guitar-tab/external/status', (_req, res) => {
    const baseUrl = validateExternalTranscriberUrl(process.env.GUITAR_TRANSCRIBER_URL);
    const model = normalizeExternalModelKind(process.env.GUITAR_TRANSCRIBER_MODEL || 'fretnet');
    const configured = Boolean(baseUrl);
    return res.json({
      success: true,
      configured,
      available: configured,
      model,
      supportsFretboard: model === 'fretnet'
    });
  });

  apiRouter.post('/transcribe-guitar-tab/external', requireAuthorAuth, handleAudioUpload, async (req, res) => {
    const tempFilePath = req.file?.path;
    try {
      const transcriberBaseUrl = validateExternalTranscriberUrl(process.env.GUITAR_TRANSCRIBER_URL);
      const model = normalizeExternalModelKind(process.env.GUITAR_TRANSCRIBER_MODEL || 'fretnet');
      if (!transcriberBaseUrl) {
        return res.status(501).json({
          success: false,
          available: false,
          error:
            'Transcripción externa FretNet/YourMT3+ no configurada (define GUITAR_TRANSCRIBER_URL en el servidor).'
        });
      }

      if (!req.file || !tempFilePath) {
        return res.status(400).json({
          success: false,
          error: 'No se recibió ningún archivo de audio para transcribir.'
        });
      }

      const mode =
        req.body?.mode === 'arpeggio'
          ? 'arpeggio'
          : req.body?.mode === 'solo'
          ? 'solo'
          : 'auto';
      const tuning =
        typeof req.body?.tuning === 'string' && req.body.tuning.trim()
          ? req.body.tuning.trim().slice(0, 48)
          : 'Estándar (EADGBE)';
      const tempo =
        Number.isFinite(Number(req.body?.tempo)) && Number(req.body?.tempo) > 0
          ? Math.max(30, Math.min(260, Math.round(Number(req.body.tempo))))
          : 96;
      const timeSignature =
        typeof req.body?.timeSignature === 'string' && /^\d{1,2}\/\d{1,2}$/.test(req.body.timeSignature.trim())
          ? req.body.timeSignature.trim()
          : '4/4';

      const audioBuffer = await fs.promises.readFile(tempFilePath);
      const upstreamForm = new FormData();
      const mimeType = req.file.mimetype || 'audio/wav';
      const safeFilename = path.basename(req.file.originalname || 'guitar.wav').replace(/[^a-zA-Z0-9._-]/g, '_');
      upstreamForm.append('audio', new Blob([audioBuffer], { type: mimeType }), safeFilename);
      upstreamForm.append('mode', mode);
      upstreamForm.append('tuning', tuning);
      upstreamForm.append('tempo', String(tempo));
      upstreamForm.append('timeSignature', timeSignature);
      upstreamForm.append('model', model);

      const upstreamHeaders: Record<string, string> = {};
      const externalToken = process.env.GUITAR_TRANSCRIBER_TOKEN?.trim();
      if (externalToken) {
        upstreamHeaders.Authorization = `Bearer ${externalToken}`;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 120_000);
      try {
        const upstreamRes = await fetch(`${transcriberBaseUrl}/transcribe`, {
          method: 'POST',
          redirect: 'manual',
          headers: upstreamHeaders,
          body: upstreamForm,
          signal: controller.signal
        });
        const textBody = await upstreamRes.text();
        if (!upstreamRes.ok) {
          return res.status(502).json({
            success: false,
            error: `El servicio externo de guitarra respondió con estado ${upstreamRes.status}.`
          });
        }
        try {
          const parsed = JSON.parse(textBody);
          const normalized = normalizeExternalGuitarResponse(parsed, {
            model,
            mode: mode === 'arpeggio' ? 'arpeggio' : 'solo',
            tempo,
            timeSignature
          });
          return res.json({
            success: true,
            source: 'external_fretnet',
            model: normalized.model,
            transcription: normalized
          });
        } catch {
          return res.status(502).json({
            success: false,
            error: 'El servicio externo de guitarra devolvió una respuesta no JSON.'
          });
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch (err: any) {
      const isAbort = err?.name === 'AbortError';
      console.warn('[transcribe-guitar-tab/external] Upstream error:', err?.message || err);
      return res.status(isAbort ? 504 : 502).json({
        success: false,
        error: isAbort
          ? 'Tiempo de espera agotado al contactar el servicio externo FretNet/YourMT3+.'
          : 'Error al contactar el servicio externo de transcripción de guitarra.'
      });
    } finally {
      if (tempFilePath) {
        await fs.promises.unlink(tempFilePath).catch(() => {});
      }
    }
  });

  // API Endpoint: Guitar Solo & Arpeggio Tab Transcription via Gemini Interactions API (Protected: Author Only)
  apiRouter.post('/transcribe-guitar-tab', requireAuthorAuth, handleAudioUpload, async (req, res) => {
    const tempFilePath = req.file?.path;
    let preparedAudio: PreparedGeminiInteractionAudio | null = null;

    try {
      const audioSource = extractAudioSourceFromRequest(req, 'audio/wav');
      if (!audioSource) {
        return res.status(400).json({ success: false, error: 'No se recibieron datos de audio válidos.' });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          success: false,
          error: 'GEMINI_API_KEY no configurada en variables de entorno del servidor.',
          needsApiKey: true
        });
      }

      const mode =
        req.body?.mode === 'arpeggio'
          ? 'arpeggio'
          : req.body?.mode === 'solo'
          ? 'solo'
          : 'auto';
      const sourceKind = req.body?.sourceKind === 'fragment' ? 'fragment' : 'stem';
      const tuning = sanitizePlainText(req.body?.tuning, 48) || 'Estándar (EADGBE)';
      const rawTempo = Number(req.body?.tempo);
      const tempo = Number.isFinite(rawTempo) && rawTempo > 0
        ? Math.max(30, Math.min(260, Math.round(rawTempo)))
        : 96;
      const rawTimeSig = typeof req.body?.timeSignature === 'string' ? req.body.timeSignature.trim() : '';
      const timeSignature = /^\d{1,2}\/\d{1,2}$/.test(rawTimeSig) ? rawTimeSig : '4/4';
      const rawKeyHint = typeof req.body?.keyHint === 'string' ? req.body.keyHint.trim() : '';
      const keyHint = /^[A-G][#b]?m?$/.test(rawKeyHint) ? rawKeyHint : '';
      const titleHint = sanitizePlainText(req.body?.titleHint, 80);
      const sanitizedDspHints = sanitizeGuitarTabDspHints(req.body?.dspHints);
      const dspHintsBlock = sanitizedDspHints
        ? formatGuitarTabDspHintsForPrompt(sanitizedDspHints)
        : '';

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build'
          }
        }
      });

      const model = resolveGeminiAudioModel();
      preparedAudio = await prepareGeminiInteractionAudioContent(ai, audioSource);

      const prompt = `Eres un guitarrista profesional de estudio y transcriptor experto de tablaturas.
Analiza este audio de guitarra (${sourceKind === 'stem' ? 'stem o pista aislada de guitarra' : 'fragmento de mezcla donde destaca la guitarra'}).
Parámetros de referencia de la canción:
- Modo solicitado: ${mode === 'solo' ? 'SOLO melódico' : mode === 'arpeggio' ? 'ARPEGIO / fingerpicking armónico' : 'Detectar automáticamente si es solo o arpegio'}
- Afinación: ${tuning}
- Tempo aproximado: ${tempo} BPM (${timeSignature})
${keyHint ? `- Tonalidad orientativa: ${keyHint}` : ''}
${titleHint ? `- Título sugerido: ${titleHint}` : ''}
${dspHintsBlock}
Convierte lo que toca la guitarra en notación de tablatura exacta de 6 cuerdas (stringIndex 0=cuerda 1 aguda 'e', 1='B', 2='G', 3='D', 4='A', 5=cuerda 6 grave 'E'; trastes 0..24).
Reglas estrictas:
- En modo SOLO: transcribe fraseo melódico fiel, posiciones cómodas en el mástil, ligados reales ('h', 'p', '/', '\\', 'b') y vibrato ('~') cuando se perciban.
- En modo ARPEGIO: transcribe las notas pulsadas cuerda a cuerda (incluyendo pellizcos simultáneos en el mismo paso cuando suenen bajo y prima juntos) sobre posturas naturales de acorde, e incluye en chordsUsed y chordSymbol los acordes subyacentes reales (ej. Am, G, F, C).
- No inventes notas si hay silencio; ajusta durationBeats (ej. 0.25 semicorchea, 0.5 corchea, 1.0 negra).
- Incluye también compactTab usando la sintaxis compacta del sistema: {tab "${titleHint || (mode === 'arpeggio' ? 'Arpegio' : 'Solo')}": e:0-2-3 B:1 | (A:0+e:0) G:2 ...} (sin texto explicativo fuera del JSON).`;

      const interaction = await ai.interactions.create({
        model,
        input: [
          preparedAudio.content,
          {
            type: 'text',
            text: prompt
          }
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              mode: { type: 'string', enum: ['solo', 'arpeggio'] },
              title: { type: 'string' },
              detectedKey: { type: 'string' },
              tempo: { type: 'integer' },
              timeSignature: { type: 'string' },
              chordsUsed: {
                type: 'array',
                items: { type: 'string' }
              },
              steps: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    timeSec: { type: 'number' },
                    durationBeats: { type: 'number' },
                    chordSymbol: { type: 'string' },
                    notes: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          stringIndex: { type: 'integer' },
                          fret: { type: 'integer' },
                          linkToNext: { type: 'string', enum: ['h', 'p', '/', '\\', 'b'] },
                          ornament: { type: 'string', enum: ['~', 'b'] }
                        },
                        required: ['stringIndex', 'fret']
                      }
                    }
                  },
                  required: ['notes']
                }
              },
              compactTab: { type: 'string' },
              notesSummary: { type: 'string' }
            },
            required: ['mode', 'steps']
          }
        },
        store: false
      });

      const rawText = (interaction.output_text || '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/, '');
      const parsed = JSON.parse(rawText || '{}');

      return res.json({
        success: true,
        source: 'gemini_ai',
        model,
        transport: preparedAudio.transport,
        dspHintsUsed: Boolean(sanitizedDspHints),
        transcription: parsed
      });
    } catch (err: any) {
      const isDepleted =
        err?.status === 'RESOURCE_EXHAUSTED' ||
        err?.status === 402 ||
        String(err?.message).includes('402') ||
        String(err?.message).includes('prepayment credits are depleted') ||
        String(err?.message).includes('RESOURCE_EXHAUSTED');

      if (isDepleted) {
        console.warn('Guitar tab transcription API: Gemini prepayment credits depleted. Delegating to local DSP.');
        return res.status(200).json({
          success: false,
          creditsDepleted: true,
          error: 'Créditos de prepago agotados en AI Studio. Se recomienda usar el motor local DSP.'
        });
      }

      console.warn('Guitar tab transcription API warning:', err?.message || err);
      return res.status(200).json({
        success: false,
        error: 'Error procesando la transcripción de guitarra con IA.'
      });
    } finally {
      await preparedAudio?.cleanup();
      if (tempFilePath) {
        await fs.promises.unlink(tempFilePath).catch(() => {});
      }
    }
  });

  // Setup Wizard: Public read-only status (boolean readiness flags only, no secrets or user identity)
  apiRouter.get('/setup/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const status = computeSetupPublicStatus(process.env, __dirname, resolveGeminiAudioModel());
    return res.json({
      success: true,
      hasConfiguredUser: status.hasConfiguredUser,
      isProduction: status.isProduction,
      userSource: status.userSource,
      hasFirebaseConfig: status.hasFirebaseConfig,
      activeAudioModel: status.activeAudioModel,
      features: status.features
    });
  });

  // Setup Wizard: Non-secret configuration read (strictly author-only whenever a user is configured)
  apiRouter.get('/setup/config', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const identity = resolveConfiguredAuthorIdentity(process.env, __dirname);
    if (identity.hasConfiguredUser) {
      const check = await verifyAuthorRequest(req);
      if (!check.authorized) {
        return res.status(403).json({
          success: false,
          error: 'Acceso denegado: inicia sesión en modo autor para ver la configuración.'
        });
      }
    }

    const config = buildEffectiveSetupConfig(process.env, __dirname);
    const firebase = loadFirebaseClientMeta(__dirname);
    const status = computeSetupPublicStatus(process.env, __dirname, resolveGeminiAudioModel());

    return res.json({
      success: true,
      hasConfiguredUser: identity.hasConfiguredUser,
      userSource: identity.userSource,
      firebaseProjectId: identity.hasConfiguredUser ? firebase.projectId : undefined,
      config,
      status
    });
  });

  // Setup Wizard: One-time first-run author bootstrap (locks permanently once a user is configured)
  apiRouter.post('/setup/bootstrap-user', strictAuthRateLimiter, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const csrf = verifyCsrfRequest(req);
    if (!csrf.ok) {
      return res.status(403).json({ success: false, error: csrf.reason });
    }

    const identity = resolveConfiguredAuthorIdentity(process.env, __dirname);
    if (identity.hasConfiguredUser) {
      return res.status(409).json({
        success: false,
        error: 'Ya existe un usuario autor configurado. Inicia sesión en modo autor para modificar la configuración.'
      });
    }

    const rawGithubUser = sanitizePlainText(req.body?.githubUser, 39).toLowerCase();
    const rawEmail = sanitizePlainText(req.body?.email, 160).toLowerCase();
    if (!isValidGitHubUsername(rawGithubUser)) {
      return res.status(400).json({
        success: false,
        error: 'Introduce un nombre de usuario de GitHub válido (letras, números y guiones).'
      });
    }
    if (!isValidAuthorEmail(rawEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Introduce un correo electrónico de autor válido.'
      });
    }

    const current = buildEffectiveSetupConfig(process.env, __dirname);
    const nextConfig = sanitizeSetupConfigPatch(
      {
        ...current,
        author: {
          githubUser: rawGithubUser,
          email: rawEmail,
          displayName: req.body?.displayName ?? rawGithubUser,
          fullName: req.body?.fullName ?? ''
        },
        completedSteps: Array.from(new Set([...(current.completedSteps || []), 'author']))
      },
      current,
      { allowAuthorIdentityChange: true }
    );

    savePersistedSetupFile(
      {
        claimedAt: new Date().toISOString(),
        config: nextConfig
      },
      __dirname
    );

    // Immediately enforce the newly claimed author identity in runtime auth checks
    serverAuthConfig = {
      ...serverAuthConfig,
      authorizedGithubUser: rawGithubUser,
      authorizedAuthorEmail: rawEmail,
      isGithubConfigured: true,
      isEmailConfigured: true,
      usedDevFallback: false
    };

    return res.status(201).json({
      success: true,
      hasConfiguredUser: true,
      userSource: 'setup_claim',
      config: nextConfig
    });
  });

  // Setup Wizard: Save non-secret configuration (always requires verified author session)
  apiRouter.put('/setup/config', requireAuthorAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const identity = resolveConfiguredAuthorIdentity(process.env, __dirname);
    const existingFile = loadPersistedSetupFile(__dirname);
    const current = buildEffectiveSetupConfig(process.env, __dirname);
    // Allow updating displayName/fullName freely; only allow githubUser/email edits if not overridden by env
    const allowAuthorIdentityChange = identity.userSource !== 'env';
    const nextConfig = sanitizeSetupConfigPatch(req.body?.config ?? req.body, current, {
      allowAuthorIdentityChange
    });

    savePersistedSetupFile(
      {
        claimedAt: existingFile?.claimedAt,
        config: nextConfig
      },
      __dirname
    );

    if (allowAuthorIdentityChange && nextConfig.author.githubUser && nextConfig.author.email) {
      serverAuthConfig = {
        ...serverAuthConfig,
        authorizedGithubUser: nextConfig.author.githubUser.toLowerCase(),
        authorizedAuthorEmail: nextConfig.author.email.toLowerCase(),
        isGithubConfigured: true,
        isEmailConfigured: true,
        usedDevFallback: false
      };
    }

    const status = computeSetupPublicStatus(process.env, __dirname, resolveGeminiAudioModel());
    return res.json({
      success: true,
      config: nextConfig,
      status
    });
  });

  // Healthcheck endpoint
  apiRouter.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
      audioModel: resolveGeminiAudioModel(),
      authMode: 'server_cookie',
      hasServerAuthorConfig:
        serverAuthConfig.isGithubConfigured && serverAuthConfig.isEmailConfigured
    });
  });

  // Return JSON 404 for unknown API endpoints
  apiRouter.use((req, res) => {
    res.status(404).json({ success: false, error: 'Endpoint de API no encontrado.' });
  });

  app.use('/api', apiRouter);
  if (baseMount !== '/') {
    app.use(`${baseMount}/api`, apiRouter);
  }

  // Direct endpoints to serve fresh catalog.json, albums.json & setlists.json with no-cache headers
  const isViteModuleRequest = (req: Request) =>
    !isProd &&
    ('import' in req.query ||
      'raw' in req.query ||
      'url' in req.query ||
      'inline' in req.query ||
      'direct' in req.query ||
      req.headers['sec-fetch-dest'] === 'script');

  const catalogRoutes = Array.from(
    new Set(['/catalog.json', `${basePath}catalog.json`, '/cancionero/catalog.json'])
  );
  app.get(catalogRoutes, async (req, res, next) => {
    if (isViteModuleRequest(req)) {
      return next();
    }
    if (isProd) {
      const check = await verifyAuthorRequest(req);
      if (!check.authorized) {
        return res.status(404).json({ success: false, error: 'catalog.json is restricted; use catalog.public.json' });
      }
    }
    const catalogPath = path.resolve(__dirname, 'catalog.json');
    if (!fs.existsSync(catalogPath)) {
      return res.status(404).json({ success: false, error: 'catalog.json not found' });
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Content-Type', 'application/json');
    return res.sendFile(catalogPath);
  });

  for (const jsonFileName of ['albums.json', 'setlists.json'] as const) {
    const jsonRoutes = Array.from(
      new Set([`/${jsonFileName}`, `${basePath}${jsonFileName}`, `/cancionero/${jsonFileName}`])
    );
    app.get(jsonRoutes, (req, res, next) => {
      if (isViteModuleRequest(req)) {
        return next();
      }
      const filePath = path.resolve(__dirname, jsonFileName);
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ success: false, error: `${jsonFileName} not found` });
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Content-Type', 'application/json');
      return res.sendFile(filePath);
    });
  }

  // Serve lightweight public catalog (published + inéditas, no inline DSP analysis or private drafts)
  const publicCatalogRoutes = Array.from(
    new Set(['/catalog.public.json', `${basePath}catalog.public.json`, '/cancionero/catalog.public.json'])
  );
  app.get(publicCatalogRoutes, (req, res, next) => {
    if (isViteModuleRequest(req)) {
      return next();
    }
    const litePath = path.resolve(__dirname, 'public', 'catalog.public.json');
    if (!fs.existsSync(litePath)) {
      return res.status(404).json({ success: false, error: 'catalog.public.json not found' });
    }
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.setHeader('Content-Type', 'application/json');
    return res.sendFile(litePath);
  });

  // Serve per-song analysis JSON files on demand
  const publicAnalysisDir = path.resolve(__dirname, 'public', 'analysis');
  fs.mkdirSync(publicAnalysisDir, { recursive: true });
  const analysisMountPaths = Array.from(
    new Set(['/analysis', `${basePath}analysis`, '/cancionero/analysis'])
  );
  for (const mountPath of analysisMountPaths) {
    app.use(
      mountPath,
      express.static(publicAnalysisDir, {
        maxAge: '1d',
        fallthrough: true
      })
    );
  }

  // Serve generated/committed responsive album covers directly from public/covers
  const publicCoversDir = path.resolve(__dirname, 'public', 'covers');
  fs.mkdirSync(publicCoversDir, { recursive: true });
  const coverMountPaths = Array.from(
    new Set(['/covers', `${basePath}covers`, '/cancionero/covers'])
  );
  for (const mountPath of coverMountPaths) {
    app.use(
      mountPath,
      express.static(publicCoversDir, {
        maxAge: '30d',
        immutable: true,
        fallthrough: true
      })
    );
  }

  // Serve Vite in dev mode or static files in production
  if (!isProd) {
    const disableHmr = process.env.DISABLE_HMR === 'true' || Boolean(process.env.K_SERVICE);
    const vitePromise = createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : { server: httpServer },
        watch: disableHmr ? null : undefined
      },
      appType: 'spa'
    });

    vitePromise.catch((err) => {
      console.error('[vite] Error inicializando Vite dev middleware:', err);
      process.exit(1);
    });

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        const cleanReqPath = (req.url || '').split('?')[0];
        if (
          disableHmr &&
          req.method === 'GET' &&
          (cleanReqPath === '/@vite/client' || cleanReqPath === `${basePath}@vite/client`)
        ) {
          delete req.headers['accept-encoding'];
          const chunks: Buffer[] = [];
          const origWriteHead = res.writeHead.bind(res);
          const origEnd = res.end.bind(res);

          res.writeHead = ((statusCode: number, ...args: any[]) => {
            if (args.length > 0 && typeof args[args.length - 1] === 'object' && args[args.length - 1] !== null) {
              const hdrs = { ...args[args.length - 1] };
              delete hdrs['content-length'];
              delete hdrs['Content-Length'];
              args[args.length - 1] = hdrs;
            }
            res.removeHeader('Content-Length');
            return origWriteHead(statusCode, ...args);
          }) as typeof res.writeHead;

          res.write = ((chunk: any, encoding?: any, cb?: any) => {
            if (chunk) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'));
            }
            if (typeof encoding === 'function') encoding();
            else if (typeof cb === 'function') cb();
            return true;
          }) as typeof res.write;

          res.end = ((chunk?: any, encoding?: any, cb?: any) => {
            if (chunk) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'));
            }
            let body = Buffer.concat(chunks).toString('utf8');
            body = body.replace(
              /const createWebSocketModuleRunnerTransport\s*=\s*\(options\)\s*=>\s*\{[\s\S]*?\n\};/,
              'const createWebSocketModuleRunnerTransport = () => ({ connect() {}, disconnect() {}, send() {} });'
            );
            if (!res.headersSent) {
              res.removeHeader('Content-Length');
              res.setHeader('Content-Length', Buffer.byteLength(body, 'utf8'));
            }
            return origEnd(body, 'utf8', typeof encoding === 'function' ? encoding : cb);
          }) as typeof res.end;
        }
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (baseMount !== '/') {
      app.use(baseMount, express.static(distPath));
    }
    app.use(express.static(distPath));

    // Avoid serving index.html with 200 OK for missing static assets/data files
    const missingAssetPattern = /\/(assets|data|covers)\/|\.wasm$|\.json$/i;
    app.get('*', (req, res) => {
      if (missingAssetPattern.test(req.path)) {
        return res.status(404).type('text/plain').send('Not Found');
      }
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  httpServer.on('error', (err) => {
    console.error('[server] Error en servidor HTTP:', err);
    process.exit(1);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[server] Error fatal al iniciar el servidor:', err);
  process.exit(1);
});
