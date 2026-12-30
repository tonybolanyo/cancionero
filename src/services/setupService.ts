import type {
  SetupConfigState,
  SetupGuitarTranscriberModel,
  SetupPublicStatus,
  SetupStepId
} from '../types/setup';
import { resolveAppUrl } from '../utils/appUrl';
import { siteConfig } from '../utils/siteConfig';
import { AUTHORIZED_GITHUB_USER, AUTHORIZED_AUTHOR_EMAIL } from '../utils/authConfig';
import { GitHubSyncService } from './githubSyncService';

const LOCAL_STORAGE_KEY = 'cancionero_setup_wizard_v1';

export function buildDefaultClientSetupConfig(): SetupConfigState {
  const remote = GitHubSyncService.getRemoteConfig();
  return {
    author: {
      githubUser: (AUTHORIZED_GITHUB_USER || siteConfig.author.githubUser || '').trim().toLowerCase(),
      email: (AUTHORIZED_AUTHOR_EMAIL || siteConfig.author.email || '').trim().toLowerCase(),
      displayName: siteConfig.author.displayName || '',
      fullName: siteConfig.author.fullName || ''
    },
    github: {
      repo: remote.repo || 'cancionero',
      branch: remote.branch || 'main',
      autoCommit: GitHubSyncService.isAutoCommitEnabled()
    },
    r2: {
      bucketName: 'cancionero-audio',
      publicBaseUrl: '',
      defaultVisibility: 'public'
    },
    gemini: {
      audioModel: 'gemini-4-hydrogen',
      transcribeModel: 'gemini-4-hydrogen'
    },
    ollama: {
      baseUrl: 'http://localhost:11434',
      model: 'llama3.2'
    },
    stems: {
      separatorUrl: ''
    },
    guitarTranscriber: {
      url: '',
      model: 'fretnet'
    },
    site: {
      name: siteConfig.site.name,
      subtitle: siteConfig.site.subtitle,
      description: siteConfig.site.description,
      url: siteConfig.site.url,
      defaultLocale: siteConfig.site.defaultLocale,
      features: { ...siteConfig.features }
    },
    analyticsDeploy: {
      googleAnalyticsId: '',
      analyticsEventsEnabled: true,
      domain: (() => {
        try {
          return new URL(siteConfig.site.url).hostname;
        } catch {
          return '';
        }
      })(),
      basePath: '/cancionero',
      deployTarget: 'cloudflare-workers'
    },
    skippedSteps: [],
    completedSteps: []
  };
}

export function loadLocalSetupConfig(): SetupConfigState {
  const defaults = buildDefaultClientSetupConfig();
  try {
    if (typeof localStorage === 'undefined') return defaults;
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SetupConfigState>;
    return {
      ...defaults,
      ...parsed,
      author: { ...defaults.author, ...(parsed.author || {}) },
      github: { ...defaults.github, ...(parsed.github || {}) },
      r2: { ...defaults.r2, ...(parsed.r2 || {}) },
      gemini: { ...defaults.gemini, ...(parsed.gemini || {}) },
      ollama: { ...defaults.ollama, ...(parsed.ollama || {}) },
      stems: { ...defaults.stems, ...(parsed.stems || {}) },
      guitarTranscriber: { ...defaults.guitarTranscriber, ...(parsed.guitarTranscriber || {}) },
      site: {
        ...defaults.site,
        ...(parsed.site || {}),
        features: { ...defaults.site.features, ...(parsed.site?.features || {}) }
      },
      analyticsDeploy: {
        ...defaults.analyticsDeploy,
        ...(parsed.analyticsDeploy || {})
      },
      skippedSteps: Array.isArray(parsed.skippedSteps) ? parsed.skippedSteps : [],
      completedSteps: Array.isArray(parsed.completedSteps) ? parsed.completedSteps : []
    };
  } catch {
    return defaults;
  }
}

export function saveLocalSetupConfig(config: SetupConfigState): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(config));
    }
    if (config.author.githubUser && config.github.repo) {
      GitHubSyncService.saveRemoteConfig({
        owner: config.author.githubUser.trim().toLowerCase(),
        repo: config.github.repo.trim(),
        branch: (config.github.branch || 'main').trim()
      });
    }
    GitHubSyncService.setAutoCommitEnabled(config.github.autoCommit);
  } catch {
    // ignore storage errors
  }
}

export function hasLocalStaticConfiguredUser(): boolean {
  const envUser = (AUTHORIZED_GITHUB_USER || '').trim();
  const envEmail = (AUTHORIZED_AUTHOR_EMAIL || '').trim();
  if (envUser && envEmail) return true;
  const local = loadLocalSetupConfig();
  return Boolean(local.author.githubUser.trim() && local.author.email.trim());
}

export async function fetchSetupPublicStatus(): Promise<SetupPublicStatus | null> {
  try {
    const res = await fetch(resolveAppUrl('api/setup/status'), {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) return null;
    const data = await res.json();
    if (!data?.success) return null;
    return {
      hasConfiguredUser: Boolean(data.hasConfiguredUser),
      isProduction: Boolean(data.isProduction),
      userSource: data.userSource || 'none',
      hasFirebaseConfig: Boolean(data.hasFirebaseConfig),
      activeAudioModel: String(data.activeAudioModel || 'gemini-4-hydrogen'),
      features: {
        authorEnv: Boolean(data.features?.authorEnv),
        sessionSecret: Boolean(data.features?.sessionSecret),
        r2Storage: Boolean(data.features?.r2Storage),
        googleDrive: Boolean(data.features?.googleDrive),
        spotifyApi: Boolean(data.features?.spotifyApi),
        geminiApi: Boolean(data.features?.geminiApi),
        stemSeparator: Boolean(data.features?.stemSeparator),
        guitarTranscriber: Boolean(data.features?.guitarTranscriber),
        analytics: Boolean(data.features?.analytics)
      }
    };
  } catch {
    return null;
  }
}

export async function fetchAuthorizedSetupConfig(authorToken?: string | null): Promise<{
  ok: boolean;
  serverAvailable: boolean;
  config?: SetupConfigState;
  status?: SetupPublicStatus;
  firebaseProjectId?: string;
  error?: string;
}> {
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (authorToken) {
      headers.Authorization = `Bearer ${authorToken}`;
    }
    const res = await fetch(resolveAppUrl('api/setup/config'), {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { ok: false, serverAvailable: false };
    }
    const data = await res.json();
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        serverAvailable: true,
        error: data?.error || `Error al leer configuración (HTTP ${res.status}).`
      };
    }
    return {
      ok: true,
      serverAvailable: true,
      config: data.config as SetupConfigState,
      status: data.status as SetupPublicStatus,
      firebaseProjectId: data.firebaseProjectId
    };
  } catch {
    return { ok: false, serverAvailable: false };
  }
}

export async function bootstrapFirstRunAuthor(payload: {
  githubUser: string;
  email: string;
  displayName?: string;
  fullName?: string;
}): Promise<{ ok: boolean; serverAvailable: boolean; config?: SetupConfigState; error?: string }> {
  try {
    const res = await fetch(resolveAppUrl('api/setup/bootstrap-user'), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'cancionero-client'
      },
      body: JSON.stringify(payload)
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { ok: false, serverAvailable: false };
    }
    const data = await res.json();
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        serverAvailable: true,
        error: data?.error || `No se pudo registrar el usuario inicial (HTTP ${res.status}).`
      };
    }
    return { ok: true, serverAvailable: true, config: data.config as SetupConfigState };
  } catch {
    return { ok: false, serverAvailable: false };
  }
}

export async function saveAuthorizedSetupConfig(
  config: SetupConfigState,
  authorToken?: string | null
): Promise<{ ok: boolean; serverAvailable: boolean; config?: SetupConfigState; status?: SetupPublicStatus; error?: string }> {
  saveLocalSetupConfig(config);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'cancionero-client'
    };
    if (authorToken) {
      headers.Authorization = `Bearer ${authorToken}`;
    }
    const res = await fetch(resolveAppUrl('api/setup/config'), {
      method: 'PUT',
      credentials: 'include',
      headers,
      body: JSON.stringify({ config })
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { ok: true, serverAvailable: false, config };
    }
    const data = await res.json();
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        serverAvailable: true,
        error: data?.error || `Error guardando la configuración (HTTP ${res.status}).`
      };
    }
    return {
      ok: true,
      serverAvailable: true,
      config: data.config as SetupConfigState,
      status: data.status as SetupPublicStatus
    };
  } catch {
    return { ok: true, serverAvailable: false, config };
  }
}

export async function checkStemSeparatorStatus(): Promise<{
  available: boolean;
  configured: boolean;
} | null> {
  try {
    const res = await fetch(resolveAppUrl('api/separate-stems/status'), {
      method: 'GET',
      cache: 'no-store'
    });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      available: Boolean(data?.available),
      configured: Boolean(data?.configured)
    };
  } catch {
    return null;
  }
}

export async function checkGuitarTranscriberStatus(): Promise<{
  available: boolean;
  configured: boolean;
  model: SetupGuitarTranscriberModel;
  supportsFretboard: boolean;
} | null> {
  try {
    const res = await fetch(resolveAppUrl('api/transcribe-guitar-tab/external/status'), {
      method: 'GET',
      cache: 'no-store'
    });
    if (!res.ok) return null;
    const data = await res.json();
    const rawModel = String(data?.model || '').trim().toLowerCase();
    const model: SetupGuitarTranscriberModel =
      rawModel.includes('yourmt3') || rawModel.includes('mt3')
        ? 'yourmt3'
        : rawModel.includes('fretnet')
        ? 'fretnet'
        : 'generic';
    return {
      available: Boolean(data?.available),
      configured: Boolean(data?.configured),
      model,
      supportsFretboard:
        typeof data?.supportsFretboard === 'boolean' ? data.supportsFretboard : model === 'fretnet'
    };
  } catch {
    return null;
  }
}

export function buildEnvExportSnippet(config: SetupConfigState): string {
  const ghUser = config.author.githubUser || 'tu_usuario_github';
  const email = config.author.email || 'tu_correo@gmail.com';
  const appUrl = config.site.url || 'http://localhost:3000';
  const lines = [
    '# ==============================================================================',
    '# CANCIONERO - ARCHIVO .env GENERADO POR EL ASISTENTE DE CONFIGURACIÓN',
    '# Completa manualmente los secretos marcados entre <> (nunca los subas a Git).',
    '# ==============================================================================',
    '',
    '# 1. Identidad y seguridad del autor (Obligatorio en servidor)',
    `VITE_GITHUB_ALLOWED_USER="${ghUser}"`,
    `AUTHORIZED_GITHUB_USER="${ghUser}"`,
    `VITE_AUTHORIZED_AUTHOR_EMAIL="${email}"`,
    `AUTHORIZED_AUTHOR_EMAIL="${email}"`,
    'AUTH_SESSION_SECRET=""',
    '',
    '# 2. URL y rutas de despliegue',
    `APP_URL="${appUrl}"`,
    `DOMAIN="${config.analyticsDeploy.domain || 'tonygb.com'}"`,
    `VITE_BASE_URL="${config.analyticsDeploy.basePath || '/'}"`,
    '',
    '# 3. Cloudflare R2 (Maquetas de audio multi-dispositivo)',
    `R2_BUCKET="${config.r2.bucketName || 'cancionero-audio'}"`,
    `R2_PUBLIC_URL="${config.r2.publicBaseUrl || ''}"`,
    '',
    '# 4. Spotify Web API (Opcional: metadatos oficiales de álbumes)',
    'SPOTIFY_CLIENT_ID=""',
    'SPOTIFY_CLIENT_SECRET=""',
    '',
    '# 5. Gemini API (Opcional: análisis musical y transcripción IA en servidor)',
    'GEMINI_API_KEY=""',
    `GEMINI_AUDIO_MODEL="${config.gemini.audioModel || 'gemini-4-hydrogen'}"`,
    `GEMINI_TRANSCRIBE_MODEL="${config.gemini.transcribeModel || config.gemini.audioModel || 'gemini-4-hydrogen'}"`,
    '',
    '# 6. Separación por stems Demucs (Opcional)',
    `STEM_SEPARATOR_URL="${config.stems.separatorUrl || ''}"`,
    'STEM_SEPARATOR_TOKEN=""',
    '',
    '# 7. Transcriptor externo de guitarra FretNet / YourMT3+ (Opcional)',
    `GUITAR_TRANSCRIBER_URL="${config.guitarTranscriber.url || ''}"`,
    `GUITAR_TRANSCRIBER_MODEL="${config.guitarTranscriber.model || 'fretnet'}"`,
    'GUITAR_TRANSCRIBER_TOKEN=""',
    '',
    '# 8. Google Analytics 4 (Opcional)',
    `VITE_GOOGLE_ANALYTICS_ID="${config.analyticsDeploy.googleAnalyticsId || ''}"`,
    `VITE_ANALYTICS_EVENTS_ENABLED=${config.analyticsDeploy.analyticsEventsEnabled ? 'true' : 'false'}`
  ];
  return lines.join('\n');
}

export function buildCancioneroConfigJson(config: SetupConfigState): string {
  const obj = {
    site: {
      name: config.site.name || 'Cancionero de versos perdidos',
      subtitle: config.site.subtitle || '',
      description: config.site.description || '',
      url: config.site.url || 'https://tonygb.com/cancionero',
      defaultLocale: config.site.defaultLocale,
      supportedLocales: ['es', 'en']
    },
    author: {
      displayName: config.author.displayName || config.author.githubUser || 'Autor',
      fullName: config.author.fullName || config.author.displayName || 'Autor',
      email: config.author.email || 'autor@ejemplo.com',
      githubUser: config.author.githubUser || 'tu_usuario_github'
    },
    features: {
      offlinePack: config.site.features.offlinePack,
      listeningQueue: config.site.features.listeningQueue,
      universalImporter: config.site.features.universalImporter,
      languageSwitcher: config.site.features.languageSwitcher,
      ogImages: config.site.features.ogImages
    },
    theme: {
      ogBackground: siteConfig.theme.ogBackground,
      ogSurface: siteConfig.theme.ogSurface,
      ogAccent: siteConfig.theme.ogAccent,
      ogText: siteConfig.theme.ogText,
      ogMuted: siteConfig.theme.ogMuted
    }
  };
  return JSON.stringify(obj, null, 2);
}

export function buildCloudflareCommandsSnippet(config: SetupConfigState): string {
  const bucket = config.r2.bucketName || 'cancionero-audio';
  const visibility = config.r2.defaultVisibility || 'public';
  const publicFlag = config.r2.publicBaseUrl ? ` --public-url ${config.r2.publicBaseUrl}` : '';
  return [
    '# 1. Crear el bucket gratuito en Cloudflare R2 (10 GB gratis, 0 € egress)',
    `npx wrangler r2 bucket create ${bucket}`,
    '',
    '# 2. Subir una maqueta de prueba (--dry-run para previsualizar)',
    `node scripts/r2-upload.mjs ./maquetas/mi-cancion.mp3 --bucket ${bucket} --slug mi-cancion --visibility ${visibility}${publicFlag} --dry-run`,
    '',
    '# 3. Cargar secretos en Cloudflare Workers (nunca los subas al repositorio)',
    'npx wrangler secret put SPOTIFY_CLIENT_ID',
    'npx wrangler secret put SPOTIFY_CLIENT_SECRET',
    'npx wrangler secret put GEMINI_API_KEY',
    'npx wrangler secret put AUTH_SESSION_SECRET',
    '',
    '# 4. Compilar y desplegar',
    `VITE_BASE_URL=${config.analyticsDeploy.basePath || '/'} npm run build`,
    'npx wrangler deploy'
  ].join('\n');
}

export function buildGitHubActionsChecklist(config: SetupConfigState): string {
  const ghUser = config.author.githubUser || 'tu_usuario_github';
  return [
    '# GitHub Repository -> Settings -> Secrets and variables -> Actions',
    '',
    '## Variables (públicas de compilación)',
    `VITE_GITHUB_ALLOWED_USER=${ghUser}`,
    `VITE_AUTHORIZED_AUTHOR_EMAIL=${config.author.email || 'tu_correo@gmail.com'}`,
    `DOMAIN=${config.analyticsDeploy.domain || 'tonygb.com'}`,
    `VITE_BASE_URL=${config.analyticsDeploy.basePath || '/cancionero/'}`,
    `VITE_ANALYTICS_EVENTS_ENABLED=${config.analyticsDeploy.analyticsEventsEnabled ? 'true' : 'false'}`,
    ...(config.analyticsDeploy.googleAnalyticsId ? [`GOOGLE_ANALYTICS_ID=${config.analyticsDeploy.googleAnalyticsId}`] : []),
    '',
    '## Secrets (opcionales, solo si usas el despliegue correspondiente)',
    '# CLOUDFLARE_API_TOKEN  (permiso Zone.Cache.Purge o Cloudflare Pages: Edit)',
    '# CLOUDFLARE_ACCOUNT_ID',
    '# CLOUDFLARE_ZONE_ID'
  ].join('\n');
}

export function getStepProgressStatus(
  stepId: SetupStepId,
  config: SetupConfigState,
  status: SetupPublicStatus | null,
  flags: {
    isAuthor: boolean;
    isGoogleDriveConnected: boolean;
  }
): 'configured' | 'pending' | 'skipped' | 'optional' {
  if (stepId === 'summary') {
    return config.author.githubUser && config.author.email ? 'configured' : 'pending';
  }
  if (config.skippedSteps.includes(stepId)) {
    return 'skipped';
  }

  switch (stepId) {
    case 'author':
      return config.author.githubUser.trim() && config.author.email.trim() ? 'configured' : 'pending';
    case 'github-sync':
      if (config.github.repo.trim() && config.github.branch.trim() && flags.isAuthor) {
        return 'configured';
      }
      return config.completedSteps.includes('github-sync') ? 'configured' : 'pending';
    case 'r2-storage':
      if (status?.features.r2Storage || config.r2.publicBaseUrl.trim() || config.completedSteps.includes('r2-storage')) {
        return 'configured';
      }
      return 'optional';
    case 'google-drive':
      if (flags.isGoogleDriveConnected || config.completedSteps.includes('google-drive')) {
        return 'configured';
      }
      return status?.hasFirebaseConfig ? 'pending' : 'optional';
    case 'spotify-api':
      return status?.features.spotifyApi || config.completedSteps.includes('spotify-api')
        ? 'configured'
        : 'optional';
    case 'gemini-ai':
      return status?.features.geminiApi || config.completedSteps.includes('gemini-ai')
        ? 'configured'
        : 'optional';
    case 'ollama-local':
      return config.completedSteps.includes('ollama-local') ? 'configured' : 'optional';
    case 'stem-separator':
      return status?.features.stemSeparator || config.stems.separatorUrl.trim() || config.completedSteps.includes('stem-separator')
        ? 'configured'
        : 'optional';
    case 'guitar-transcriber':
      return status?.features.guitarTranscriber ||
        config.guitarTranscriber.url.trim() ||
        config.completedSteps.includes('guitar-transcriber')
        ? 'configured'
        : 'optional';
    case 'site-features':
      return config.site.name.trim() && config.completedSteps.includes('site-features')
        ? 'configured'
        : 'optional';
    case 'analytics-deploy':
      return status?.features.analytics || config.analyticsDeploy.googleAnalyticsId.trim() || config.completedSteps.includes('analytics-deploy')
        ? 'configured'
        : 'optional';
  }
}

export function triggerTextFileDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
