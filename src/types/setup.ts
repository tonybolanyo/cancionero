export type SetupStepId =
  | 'author'
  | 'github-sync'
  | 'r2-storage'
  | 'google-drive'
  | 'spotify-api'
  | 'gemini-ai'
  | 'ollama-local'
  | 'stem-separator'
  | 'guitar-transcriber'
  | 'site-features'
  | 'analytics-deploy'
  | 'summary';

export type SetupStepStatus = 'configured' | 'pending' | 'skipped' | 'optional';

export type SetupUserSource = 'env' | 'setup_claim' | 'config_file' | 'none';

export interface SetupAuthorConfig {
  githubUser: string;
  email: string;
  displayName: string;
  fullName: string;
}

export interface SetupGitHubConfig {
  repo: string;
  branch: string;
  autoCommit: boolean;
}

export interface SetupR2Config {
  bucketName: string;
  publicBaseUrl: string;
  defaultVisibility: 'public' | 'private';
}

export interface SetupGeminiConfig {
  audioModel: string;
  transcribeModel: string;
}

export interface SetupOllamaConfig {
  baseUrl: string;
  model: string;
}

export interface SetupStemConfig {
  separatorUrl: string;
}

export type SetupGuitarTranscriberModel = 'fretnet' | 'yourmt3' | 'generic';

export interface SetupGuitarTranscriberConfig {
  url: string;
  model: SetupGuitarTranscriberModel;
}

export interface SetupSiteConfig {
  name: string;
  subtitle: string;
  description: string;
  url: string;
  defaultLocale: 'es' | 'en';
  features: {
    offlinePack: boolean;
    listeningQueue: boolean;
    universalImporter: boolean;
    languageSwitcher: boolean;
    ogImages: boolean;
  };
}

export interface SetupAnalyticsDeployConfig {
  googleAnalyticsId: string;
  analyticsEventsEnabled: boolean;
  domain: string;
  basePath: string;
  deployTarget: 'github-pages' | 'cloudflare-workers' | 'node-server';
}

/**
 * Strictly non-secret configuration managed by the Setup Wizard.
 * Private secrets (PAT, SPOTIFY_CLIENT_SECRET, GEMINI_API_KEY, AUTH_SESSION_SECRET,
 * STEM_SEPARATOR_TOKEN, GUITAR_TRANSCRIBER_TOKEN) are NEVER stored in browser storage,
 * JSON files, or API responses.
 */
export interface SetupConfigState {
  author: SetupAuthorConfig;
  github: SetupGitHubConfig;
  r2: SetupR2Config;
  gemini: SetupGeminiConfig;
  ollama: SetupOllamaConfig;
  stems: SetupStemConfig;
  guitarTranscriber: SetupGuitarTranscriberConfig;
  site: SetupSiteConfig;
  analyticsDeploy: SetupAnalyticsDeployConfig;
  skippedSteps: SetupStepId[];
  completedSteps: SetupStepId[];
  updatedAt?: string;
}

export interface SetupFeatureReadiness {
  authorEnv: boolean;
  sessionSecret: boolean;
  r2Storage: boolean;
  googleDrive: boolean;
  spotifyApi: boolean;
  geminiApi: boolean;
  stemSeparator: boolean;
  guitarTranscriber: boolean;
  analytics: boolean;
}

export interface SetupPublicStatus {
  hasConfiguredUser: boolean;
  isProduction: boolean;
  userSource: SetupUserSource;
  hasFirebaseConfig: boolean;
  firebaseProjectId?: string;
  activeAudioModel: string;
  features: SetupFeatureReadiness;
}
