import fs from 'fs';
import path from 'path';
import type {
  SetupConfigState,
  SetupFeatureReadiness,
  SetupGuitarTranscriberModel,
  SetupPublicStatus,
  SetupStepId,
  SetupUserSource
} from '../../types/setup';

const SETUP_STATE_RELATIVE_PATH = path.join('data', 'setup-state.json');

const GITHUB_USER_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const REPO_NAME_REGEX = /^[a-zA-Z0-9._-]{1,100}$/;
const BRANCH_NAME_REGEX = /^[a-zA-Z0-9._/-]{1,120}$/;
const R2_BUCKET_REGEX = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const GA4_ID_REGEX = /^G-[A-Z0-9]{4,20}$/i;
const MODEL_NAME_REGEX = /^[a-zA-Z0-9._:/-]{1,80}$/;

const VALID_STEP_IDS = new Set<SetupStepId>([
  'author',
  'github-sync',
  'r2-storage',
  'google-drive',
  'spotify-api',
  'gemini-ai',
  'ollama-local',
  'stem-separator',
  'guitar-transcriber',
  'site-features',
  'analytics-deploy',
  'summary'
]);

export interface PersistedSetupFile {
  claimedAt?: string;
  config: SetupConfigState;
}

export function getSetupStateFilePath(baseDir: string = process.cwd()): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, SETUP_STATE_RELATIVE_PATH);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Ruta de archivo de configuración fuera del directorio permitido.');
  }
  return resolvedTarget;
}

export function sanitizeHttpUrl(value: unknown, maxLen: number = 300): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().slice(0, maxLen);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return trimmed.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function sanitizePlainText(value: unknown, maxLen: number = 240): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

export function isValidGitHubUsername(value: unknown): value is string {
  return typeof value === 'string' && GITHUB_USER_REGEX.test(value.trim());
}

export function isValidAuthorEmail(value: unknown): value is string {
  return typeof value === 'string' && EMAIL_REGEX.test(value.trim());
}

export function normalizeGuitarTranscriberModel(value: unknown): SetupGuitarTranscriberModel {
  if (typeof value !== 'string') return 'fretnet';
  const lower = value.trim().toLowerCase();
  if (lower === 'yourmt3' || lower === 'yourmt3+') return 'yourmt3';
  if (lower === 'generic') return 'generic';
  return 'fretnet';
}

export function createEmptySetupConfig(env: NodeJS.ProcessEnv = process.env): SetupConfigState {
  const envGithubUser = (env.AUTHORIZED_GITHUB_USER || env.VITE_GITHUB_ALLOWED_USER || '')
    .trim()
    .toLowerCase();
  const envAuthorEmail = (env.AUTHORIZED_AUTHOR_EMAIL || env.VITE_AUTHORIZED_AUTHOR_EMAIL || '')
    .trim()
    .toLowerCase();

  return {
    author: {
      githubUser: envGithubUser,
      email: envAuthorEmail,
      displayName: '',
      fullName: ''
    },
    github: {
      repo: 'cancionero',
      branch: 'main',
      autoCommit: true
    },
    r2: {
      bucketName: (env.R2_BUCKET || 'cancionero-audio').trim(),
      publicBaseUrl: sanitizeHttpUrl(env.R2_PUBLIC_URL || ''),
      defaultVisibility: 'public'
    },
    gemini: {
      audioModel: (env.GEMINI_AUDIO_MODEL || 'gemini-4-hydrogen').trim(),
      transcribeModel: (env.GEMINI_TRANSCRIBE_MODEL || env.GEMINI_AUDIO_MODEL || 'gemini-4-hydrogen').trim()
    },
    ollama: {
      baseUrl: 'http://localhost:11434',
      model: 'llama3.2'
    },
    stems: {
      separatorUrl: sanitizeHttpUrl(env.STEM_SEPARATOR_URL || '')
    },
    guitarTranscriber: {
      url: sanitizeHttpUrl(env.GUITAR_TRANSCRIBER_URL || ''),
      model: normalizeGuitarTranscriberModel(env.GUITAR_TRANSCRIBER_MODEL)
    },
    site: {
      name: 'Cancionero de versos perdidos',
      subtitle: 'Canciones de autor, letras íntimas y poesía acústica',
      description: 'Versos que se perdieron un día y regresaron convertidos en canciones.',
      url: sanitizeHttpUrl(env.APP_URL || env.VITE_SITE_URL || ''),
      defaultLocale: 'es',
      features: {
        offlinePack: true,
        listeningQueue: true,
        universalImporter: true,
        languageSwitcher: true,
        ogImages: true
      }
    },
    analyticsDeploy: {
      googleAnalyticsId: sanitizePlainText(env.VITE_GOOGLE_ANALYTICS_ID || env.GOOGLE_ANALYTICS_ID || '', 40),
      analyticsEventsEnabled: env.VITE_ANALYTICS_EVENTS_ENABLED !== 'false',
      domain: sanitizePlainText(env.DOMAIN || '', 120),
      basePath: sanitizePlainText(env.VITE_BASE_URL || env.BASE_PATH || '/', 80) || '/',
      deployTarget: 'cloudflare-workers'
    },
    skippedSteps: [],
    completedSteps: []
  };
}

export function loadRepoCancioneroConfig(baseDir: string = process.cwd()): {
  author?: { displayName?: string; fullName?: string; email?: string; githubUser?: string };
  site?: {
    name?: string;
    subtitle?: string;
    description?: string;
    url?: string;
    defaultLocale?: 'es' | 'en';
  };
  features?: Partial<SetupConfigState['site']['features']>;
} | null {
  try {
    const filePath = path.resolve(baseDir, 'cancionero.config.json');
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function loadFirebaseClientMeta(baseDir: string = process.cwd()): {
  configured: boolean;
  projectId?: string;
} {
  try {
    const filePath = path.resolve(baseDir, 'firebase-applet-config.json');
    if (!fs.existsSync(filePath)) return { configured: false };
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const projectId = typeof parsed?.projectId === 'string' ? parsed.projectId.trim() : '';
    const apiKey = typeof parsed?.apiKey === 'string' ? parsed.apiKey.trim() : '';
    const configured = Boolean(projectId && apiKey);
    return { configured, projectId: projectId || undefined };
  } catch {
    return { configured: false };
  }
}

export function loadPersistedSetupFile(baseDir: string = process.cwd()): PersistedSetupFile | null {
  try {
    const filePath = getSetupStateFilePath(baseDir);
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    if (!parsed || typeof parsed !== 'object' || !parsed.config) {
      return null;
    }
    return parsed as PersistedSetupFile;
  } catch {
    return null;
  }
}

export function savePersistedSetupFile(
  file: PersistedSetupFile,
  baseDir: string = process.cwd()
): void {
  const filePath = getSetupStateFilePath(baseDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(file, null, 2), 'utf-8');
  fs.renameSync(tempPath, filePath);
}

export function resolveConfiguredAuthorIdentity(
  env: NodeJS.ProcessEnv = process.env,
  baseDir: string = process.cwd()
): {
  hasConfiguredUser: boolean;
  githubUser: string;
  authorEmail: string;
  userSource: SetupUserSource;
} {
  const envGithubUser = (env.AUTHORIZED_GITHUB_USER || env.VITE_GITHUB_ALLOWED_USER || '')
    .trim()
    .toLowerCase();
  const envAuthorEmail = (env.AUTHORIZED_AUTHOR_EMAIL || env.VITE_AUTHORIZED_AUTHOR_EMAIL || '')
    .trim()
    .toLowerCase();

  // 1. Environment variables always take highest priority
  if (envGithubUser && envAuthorEmail) {
    return {
      hasConfiguredUser: true,
      githubUser: envGithubUser,
      authorEmail: envAuthorEmail,
      userSource: 'env'
    };
  }

  // 2. Claimed first-run setup state (non-secret)
  const persisted = loadPersistedSetupFile(baseDir);
  const claimedGithub = persisted?.config?.author?.githubUser?.trim().toLowerCase() || '';
  const claimedEmail = persisted?.config?.author?.email?.trim().toLowerCase() || '';
  if (claimedGithub && claimedEmail) {
    return {
      hasConfiguredUser: true,
      githubUser: envGithubUser || claimedGithub,
      authorEmail: envAuthorEmail || claimedEmail,
      userSource: envGithubUser || envAuthorEmail ? 'env' : 'setup_claim'
    };
  }

  // 3. Repository config file (`cancionero.config.json`)
  const repoCfg = loadRepoCancioneroConfig(baseDir);
  const cfgGithub = repoCfg?.author?.githubUser?.trim().toLowerCase() || '';
  const cfgEmail = repoCfg?.author?.email?.trim().toLowerCase() || '';
  if (cfgGithub && cfgEmail) {
    return {
      hasConfiguredUser: true,
      githubUser: envGithubUser || cfgGithub,
      authorEmail: envAuthorEmail || cfgEmail,
      userSource: envGithubUser || envAuthorEmail ? 'env' : 'config_file'
    };
  }

  return {
    hasConfiguredUser: false,
    githubUser: envGithubUser || claimedGithub || cfgGithub,
    authorEmail: envAuthorEmail || claimedEmail || cfgEmail,
    userSource: 'none'
  };
}

export function buildEffectiveSetupConfig(
  env: NodeJS.ProcessEnv = process.env,
  baseDir: string = process.cwd()
): SetupConfigState {
  const defaults = createEmptySetupConfig(env);
  const repoCfg = loadRepoCancioneroConfig(baseDir);
  const persisted = loadPersistedSetupFile(baseDir)?.config;

  const base: SetupConfigState = {
    ...defaults,
    author: {
      githubUser: defaults.author.githubUser || repoCfg?.author?.githubUser?.toLowerCase() || '',
      email: defaults.author.email || repoCfg?.author?.email?.toLowerCase() || '',
      displayName: repoCfg?.author?.displayName || defaults.author.displayName,
      fullName: repoCfg?.author?.fullName || defaults.author.fullName
    },
    site: {
      ...defaults.site,
      name: repoCfg?.site?.name || defaults.site.name,
      subtitle: repoCfg?.site?.subtitle || defaults.site.subtitle,
      description: repoCfg?.site?.description || defaults.site.description,
      url: sanitizeHttpUrl(repoCfg?.site?.url || defaults.site.url),
      defaultLocale: repoCfg?.site?.defaultLocale === 'en' ? 'en' : 'es',
      features: {
        ...defaults.site.features,
        ...(repoCfg?.features || {})
      }
    }
  };

  if (!persisted) {
    return base;
  }

  const identity = resolveConfiguredAuthorIdentity(env, baseDir);
  const mergedGithub = identity.userSource === 'env' ? base.author.githubUser : (persisted.author?.githubUser || base.author.githubUser);
  const mergedEmail = identity.userSource === 'env' ? base.author.email : (persisted.author?.email || base.author.email);

  return {
    author: {
      githubUser: mergedGithub,
      email: mergedEmail,
      displayName: persisted.author?.displayName ?? base.author.displayName,
      fullName: persisted.author?.fullName ?? base.author.fullName
    },
    github: {
      ...base.github,
      ...(persisted.github || {})
    },
    r2: {
      ...base.r2,
      ...(persisted.r2 || {})
    },
    gemini: {
      ...base.gemini,
      ...(persisted.gemini || {})
    },
    ollama: {
      ...base.ollama,
      ...(persisted.ollama || {})
    },
    stems: {
      ...base.stems,
      ...(persisted.stems || {})
    },
    guitarTranscriber: {
      ...base.guitarTranscriber,
      ...(persisted.guitarTranscriber || {})
    },
    site: {
      ...base.site,
      ...(persisted.site || {}),
      features: {
        ...base.site.features,
        ...(persisted.site?.features || {})
      }
    },
    analyticsDeploy: {
      ...base.analyticsDeploy,
      ...(persisted.analyticsDeploy || {})
    },
    skippedSteps: Array.isArray(persisted.skippedSteps)
      ? persisted.skippedSteps.filter((id): id is SetupStepId => VALID_STEP_IDS.has(id))
      : [],
    completedSteps: Array.isArray(persisted.completedSteps)
      ? persisted.completedSteps.filter((id): id is SetupStepId => VALID_STEP_IDS.has(id))
      : [],
    updatedAt: persisted.updatedAt
  };
}

export function sanitizeSetupConfigPatch(
  raw: unknown,
  current: SetupConfigState,
  options: { allowAuthorIdentityChange?: boolean } = {}
): SetupConfigState {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const rawAuthor = input.author && typeof input.author === 'object' ? input.author : {};
  const rawGitHub = input.github && typeof input.github === 'object' ? input.github : {};
  const rawR2 = input.r2 && typeof input.r2 === 'object' ? input.r2 : {};
  const rawGemini = input.gemini && typeof input.gemini === 'object' ? input.gemini : {};
  const rawOllama = input.ollama && typeof input.ollama === 'object' ? input.ollama : {};
  const rawStems = input.stems && typeof input.stems === 'object' ? input.stems : {};
  const rawGuitarTranscriber =
    input.guitarTranscriber && typeof input.guitarTranscriber === 'object' ? input.guitarTranscriber : {};
  const rawSite = input.site && typeof input.site === 'object' ? input.site : {};
  const rawFeatures = rawSite.features && typeof rawSite.features === 'object' ? rawSite.features : {};
  const rawAD = input.analyticsDeploy && typeof input.analyticsDeploy === 'object' ? input.analyticsDeploy : {};

  let nextGithubUser = current.author.githubUser;
  let nextEmail = current.author.email;
  if (options.allowAuthorIdentityChange) {
    const candidateUser = sanitizePlainText(rawAuthor.githubUser, 39).toLowerCase();
    const candidateEmail = sanitizePlainText(rawAuthor.email, 160).toLowerCase();
    if (isValidGitHubUsername(candidateUser)) nextGithubUser = candidateUser;
    if (isValidAuthorEmail(candidateEmail)) nextEmail = candidateEmail;
  }

  const candidateRepo = sanitizePlainText(rawGitHub.repo, 100);
  const candidateBranch = sanitizePlainText(rawGitHub.branch, 120);
  const candidateBucket = sanitizePlainText(rawR2.bucketName, 63).toLowerCase();
  const candidateAudioModel = sanitizePlainText(rawGemini.audioModel, 80);
  const candidateTranscribeModel = sanitizePlainText(rawGemini.transcribeModel, 80);
  const candidateOllamaModel = sanitizePlainText(rawOllama.model, 80);
  const candidateGa = sanitizePlainText(rawAD.googleAnalyticsId, 40).toUpperCase();
  const candidateBasePath = sanitizePlainText(rawAD.basePath, 80);
  const safeBasePath = candidateBasePath
    ? (candidateBasePath.startsWith('/') ? candidateBasePath : `/${candidateBasePath}`).replace(/\/+$/, '') || '/'
    : current.analyticsDeploy.basePath;

  const filterStepIds = (arr: unknown, fallback: SetupStepId[]): SetupStepId[] => {
    if (!Array.isArray(arr)) return fallback;
    const unique = new Set<SetupStepId>();
    for (const item of arr) {
      if (typeof item === 'string' && VALID_STEP_IDS.has(item as SetupStepId)) {
        unique.add(item as SetupStepId);
      }
    }
    return Array.from(unique);
  };

  return {
    author: {
      githubUser: nextGithubUser,
      email: nextEmail,
      displayName: rawAuthor.displayName !== undefined ? sanitizePlainText(rawAuthor.displayName, 80) : current.author.displayName,
      fullName: rawAuthor.fullName !== undefined ? sanitizePlainText(rawAuthor.fullName, 120) : current.author.fullName
    },
    github: {
      repo: candidateRepo && REPO_NAME_REGEX.test(candidateRepo) && candidateRepo !== '.' && candidateRepo !== '..'
        ? candidateRepo
        : current.github.repo,
      branch: candidateBranch && BRANCH_NAME_REGEX.test(candidateBranch) && !candidateBranch.includes('..') && !candidateBranch.startsWith('/')
        ? candidateBranch
        : current.github.branch,
      autoCommit: typeof rawGitHub.autoCommit === 'boolean' ? rawGitHub.autoCommit : current.github.autoCommit
    },
    r2: {
      bucketName: candidateBucket && R2_BUCKET_REGEX.test(candidateBucket)
        ? candidateBucket
        : current.r2.bucketName,
      publicBaseUrl: rawR2.publicBaseUrl !== undefined ? sanitizeHttpUrl(rawR2.publicBaseUrl) : current.r2.publicBaseUrl,
      defaultVisibility: rawR2.defaultVisibility === 'private' ? 'private' : (rawR2.defaultVisibility === 'public' ? 'public' : current.r2.defaultVisibility)
    },
    gemini: {
      audioModel: candidateAudioModel && MODEL_NAME_REGEX.test(candidateAudioModel) ? candidateAudioModel : current.gemini.audioModel,
      transcribeModel: candidateTranscribeModel && MODEL_NAME_REGEX.test(candidateTranscribeModel) ? candidateTranscribeModel : current.gemini.transcribeModel
    },
    ollama: {
      baseUrl: rawOllama.baseUrl !== undefined ? (sanitizeHttpUrl(rawOllama.baseUrl) || 'http://localhost:11434') : current.ollama.baseUrl,
      model: candidateOllamaModel && MODEL_NAME_REGEX.test(candidateOllamaModel) ? candidateOllamaModel : current.ollama.model
    },
    stems: {
      separatorUrl: rawStems.separatorUrl !== undefined ? sanitizeHttpUrl(rawStems.separatorUrl) : current.stems.separatorUrl
    },
    guitarTranscriber: {
      url:
        rawGuitarTranscriber.url !== undefined
          ? sanitizeHttpUrl(rawGuitarTranscriber.url)
          : current.guitarTranscriber.url,
      model:
        rawGuitarTranscriber.model !== undefined
          ? normalizeGuitarTranscriberModel(rawGuitarTranscriber.model)
          : current.guitarTranscriber.model
    },
    site: {
      name: rawSite.name !== undefined ? sanitizePlainText(rawSite.name, 120) || current.site.name : current.site.name,
      subtitle: rawSite.subtitle !== undefined ? sanitizePlainText(rawSite.subtitle, 180) : current.site.subtitle,
      description: rawSite.description !== undefined ? sanitizePlainText(rawSite.description, 400) : current.site.description,
      url: rawSite.url !== undefined ? sanitizeHttpUrl(rawSite.url) : current.site.url,
      defaultLocale: rawSite.defaultLocale === 'en' ? 'en' : (rawSite.defaultLocale === 'es' ? 'es' : current.site.defaultLocale),
      features: {
        offlinePack: typeof rawFeatures.offlinePack === 'boolean' ? rawFeatures.offlinePack : current.site.features.offlinePack,
        listeningQueue: typeof rawFeatures.listeningQueue === 'boolean' ? rawFeatures.listeningQueue : current.site.features.listeningQueue,
        universalImporter: typeof rawFeatures.universalImporter === 'boolean' ? rawFeatures.universalImporter : current.site.features.universalImporter,
        languageSwitcher: typeof rawFeatures.languageSwitcher === 'boolean' ? rawFeatures.languageSwitcher : current.site.features.languageSwitcher,
        ogImages: typeof rawFeatures.ogImages === 'boolean' ? rawFeatures.ogImages : current.site.features.ogImages
      }
    },
    analyticsDeploy: {
      googleAnalyticsId:
        rawAD.googleAnalyticsId === ''
          ? ''
          : candidateGa && GA4_ID_REGEX.test(candidateGa)
          ? candidateGa
          : current.analyticsDeploy.googleAnalyticsId,
      analyticsEventsEnabled:
        typeof rawAD.analyticsEventsEnabled === 'boolean'
          ? rawAD.analyticsEventsEnabled
          : current.analyticsDeploy.analyticsEventsEnabled,
      domain: rawAD.domain !== undefined ? sanitizePlainText(rawAD.domain, 120).replace(/^https?:\/\//i, '').replace(/\/.*$/, '') : current.analyticsDeploy.domain,
      basePath: safeBasePath,
      deployTarget:
        rawAD.deployTarget === 'github-pages' || rawAD.deployTarget === 'node-server' || rawAD.deployTarget === 'cloudflare-workers'
          ? rawAD.deployTarget
          : current.analyticsDeploy.deployTarget
    },
    skippedSteps: filterStepIds(input.skippedSteps, current.skippedSteps),
    completedSteps: filterStepIds(input.completedSteps, current.completedSteps),
    updatedAt: new Date().toISOString()
  };
}

export function computeSetupPublicStatus(
  env: NodeJS.ProcessEnv = process.env,
  baseDir: string = process.cwd(),
  activeAudioModel: string = 'gemini-4-hydrogen'
): SetupPublicStatus {
  const identity = resolveConfiguredAuthorIdentity(env, baseDir);
  const firebase = loadFirebaseClientMeta(baseDir);
  const effective = buildEffectiveSetupConfig(env, baseDir);
  const isProduction = env.NODE_ENV === 'production';

  const features: SetupFeatureReadiness = {
    authorEnv: Boolean(
      (env.AUTHORIZED_GITHUB_USER || env.VITE_GITHUB_ALLOWED_USER) &&
      (env.AUTHORIZED_AUTHOR_EMAIL || env.VITE_AUTHORIZED_AUTHOR_EMAIL)
    ),
    sessionSecret: Boolean(env.AUTH_SESSION_SECRET?.trim()),
    r2Storage: Boolean(env.R2_BUCKET?.trim() || env.R2_PUBLIC_URL?.trim() || effective.r2.publicBaseUrl),
    googleDrive: firebase.configured,
    spotifyApi: Boolean(env.SPOTIFY_CLIENT_ID?.trim() && env.SPOTIFY_CLIENT_SECRET?.trim()),
    geminiApi: Boolean(env.GEMINI_API_KEY?.trim()),
    stemSeparator: Boolean(sanitizeHttpUrl(env.STEM_SEPARATOR_URL || '')),
    guitarTranscriber: Boolean(sanitizeHttpUrl(env.GUITAR_TRANSCRIBER_URL || '')),
    analytics: Boolean(
      (env.VITE_GOOGLE_ANALYTICS_ID || env.GOOGLE_ANALYTICS_ID || effective.analyticsDeploy.googleAnalyticsId || '').trim()
    )
  };

  return {
    hasConfiguredUser: identity.hasConfiguredUser,
    isProduction,
    userSource: identity.userSource,
    hasFirebaseConfig: firebase.configured,
    firebaseProjectId: firebase.projectId,
    activeAudioModel,
    features
  };
}
