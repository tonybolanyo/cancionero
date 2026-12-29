import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  resolveConfiguredAuthorIdentity,
  sanitizeSetupConfigPatch,
  createEmptySetupConfig,
  savePersistedSetupFile,
  loadPersistedSetupFile,
  computeSetupPublicStatus,
  sanitizeHttpUrl,
  isValidGitHubUsername,
  isValidAuthorEmail
} from '../src/lib/server/setupConfig';
import {
  buildEnvExportSnippet,
  buildCancioneroConfigJson,
  buildCloudflareCommandsSnippet,
  buildGitHubActionsChecklist,
  getStepProgressStatus
} from '../src/services/setupService';
import type { SetupPublicStatus } from '../src/types/setup';

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cancionero-setup-test-'));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('Setup Wizard: author identity resolution & strict gate', () => {
  it('reports unconfigured user when env, setup claim, and config file are empty', () => {
    withTempDir((dir) => {
      const identity = resolveConfiguredAuthorIdentity({}, dir);
      assert.equal(identity.hasConfiguredUser, false);
      assert.equal(identity.userSource, 'none');
      assert.equal(identity.githubUser, '');
      assert.equal(identity.authorEmail, '');
    });
  });

  it('prefers environment variables over setup claim and config file', () => {
    withTempDir((dir) => {
      fs.writeFileSync(
        path.join(dir, 'cancionero.config.json'),
        JSON.stringify({ author: { githubUser: 'fileuser', email: 'file@example.com' } }),
        'utf-8'
      );
      const claimConfig = createEmptySetupConfig({});
      claimConfig.author.githubUser = 'claimuser';
      claimConfig.author.email = 'claim@example.com';
      savePersistedSetupFile({ claimedAt: '2026-01-01T00:00:00.000Z', config: claimConfig }, dir);

      const envIdentity = resolveConfiguredAuthorIdentity(
        {
          AUTHORIZED_GITHUB_USER: 'EnvUser',
          AUTHORIZED_AUTHOR_EMAIL: 'ENV@EXAMPLE.COM'
        },
        dir
      );
      assert.equal(envIdentity.hasConfiguredUser, true);
      assert.equal(envIdentity.userSource, 'env');
      assert.equal(envIdentity.githubUser, 'envuser');
      assert.equal(envIdentity.authorEmail, 'env@example.com');

      const claimIdentity = resolveConfiguredAuthorIdentity({}, dir);
      assert.equal(claimIdentity.hasConfiguredUser, true);
      assert.equal(claimIdentity.userSource, 'setup_claim');
      assert.equal(claimIdentity.githubUser, 'claimuser');
      assert.equal(claimIdentity.authorEmail, 'claim@example.com');
    });
  });

  it('falls back to cancionero.config.json when env and setup claim are absent', () => {
    withTempDir((dir) => {
      fs.writeFileSync(
        path.join(dir, 'cancionero.config.json'),
        JSON.stringify({ author: { githubUser: 'TonyGB', email: 'tony@example.com' } }),
        'utf-8'
      );
      const identity = resolveConfiguredAuthorIdentity({}, dir);
      assert.equal(identity.hasConfiguredUser, true);
      assert.equal(identity.userSource, 'config_file');
      assert.equal(identity.githubUser, 'tonygb');
      assert.equal(identity.authorEmail, 'tony@example.com');
    });
  });
});

describe('Setup Wizard: validation, sanitization, and persistence', () => {
  it('validates GitHub usernames, emails, and safe HTTP URLs', () => {
    assert.equal(isValidGitHubUsername('tonygb'), true);
    assert.equal(isValidGitHubUsername('tony-gb-99'), true);
    assert.equal(isValidGitHubUsername('@tonygb'), false);
    assert.equal(isValidGitHubUsername('-invalid'), false);

    assert.equal(isValidAuthorEmail('autor@ejemplo.com'), true);
    assert.equal(isValidAuthorEmail('not-an-email'), false);

    assert.equal(sanitizeHttpUrl('https://media.ejemplo.com/'), 'https://media.ejemplo.com');
    assert.equal(sanitizeHttpUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeHttpUrl('data:text/html,hi'), '');
  });

  it('sanitizes config patches and protects author identity when locked', () => {
    const base = createEmptySetupConfig({
      AUTHORIZED_GITHUB_USER: 'owner',
      AUTHORIZED_AUTHOR_EMAIL: 'owner@example.com'
    });

    const patched = sanitizeSetupConfigPatch(
      {
        author: {
          githubUser: 'attacker',
          email: 'attacker@evil.com',
          displayName: 'Autor\u0000'
        },
        github: {
          repo: '../escape',
          branch: 'main..bad',
          autoCommit: false
        },
        r2: {
          bucketName: 'my-bucket-01',
          publicBaseUrl: 'javascript:alert(1)',
          defaultVisibility: 'private'
        },
        stems: {
          separatorUrl: 'https://demucs.example.com/'
        },
        guitarTranscriber: {
          url: 'https://fretnet.example.com/',
          model: 'yourmt3'
        },
        analyticsDeploy: {
          googleAnalyticsId: 'G-ABC12345',
          deployTarget: 'github-pages',
          basePath: 'cancionero/'
        },
        completedSteps: ['author', 'invalid-step', 'r2-storage', 'guitar-transcriber'],
        skippedSteps: ['spotify-api', 'nope']
      },
      base,
      { allowAuthorIdentityChange: false }
    );

    assert.equal(patched.author.githubUser, 'owner');
    assert.equal(patched.author.email, 'owner@example.com');
    assert.equal(patched.author.displayName, 'Autor');
    assert.equal(patched.github.repo, 'cancionero');
    assert.equal(patched.github.branch, 'main');
    assert.equal(patched.github.autoCommit, false);
    assert.equal(patched.r2.bucketName, 'my-bucket-01');
    assert.equal(patched.r2.publicBaseUrl, '');
    assert.equal(patched.r2.defaultVisibility, 'private');
    assert.equal(patched.stems.separatorUrl, 'https://demucs.example.com');
    assert.equal(patched.guitarTranscriber.url, 'https://fretnet.example.com');
    assert.equal(patched.guitarTranscriber.model, 'yourmt3');
    assert.equal(patched.analyticsDeploy.googleAnalyticsId, 'G-ABC12345');
    assert.equal(patched.analyticsDeploy.deployTarget, 'github-pages');
    assert.equal(patched.analyticsDeploy.basePath, '/cancionero');
    assert.deepEqual(patched.completedSteps, ['author', 'r2-storage', 'guitar-transcriber']);
    assert.deepEqual(patched.skippedSteps, ['spotify-api']);

    const sanitizedInvalid = sanitizeSetupConfigPatch(
      {
        guitarTranscriber: {
          url: 'javascript:alert(1)',
          model: 'arbitrary-model'
        }
      },
      base
    );
    assert.equal(sanitizedInvalid.guitarTranscriber.url, '');
    assert.equal(sanitizedInvalid.guitarTranscriber.model, 'fretnet');
  });

  it('persists and loads setup state atomically in temp directory', () => {
    withTempDir((dir) => {
      const cfg = createEmptySetupConfig({});
      cfg.author.githubUser = 'cantautor';
      cfg.author.email = 'cantautor@example.com';
      cfg.r2.bucketName = 'mis-maquetas';

      savePersistedSetupFile({ claimedAt: '2026-06-01T12:00:00.000Z', config: cfg }, dir);
      const loaded = loadPersistedSetupFile(dir);
      assert.ok(loaded);
      assert.equal(loaded.claimedAt, '2026-06-01T12:00:00.000Z');
      assert.equal(loaded.config.author.githubUser, 'cantautor');
      assert.equal(loaded.config.r2.bucketName, 'mis-maquetas');
    });
  });

  it('computes boolean readiness flags without leaking secret values', () => {
    withTempDir((dir) => {
      const secretSpotify = 'super-secret-spotify-token';
      const secretGemini = 'super-secret-gemini-key';
      const secretSession = 'super-secret-session-value';
      const secretGuitar = 'super-secret-guitar-token';
      const status = computeSetupPublicStatus(
        {
          SPOTIFY_CLIENT_ID: 'client-id',
          SPOTIFY_CLIENT_SECRET: secretSpotify,
          GEMINI_API_KEY: secretGemini,
          AUTH_SESSION_SECRET: secretSession,
          GUITAR_TRANSCRIBER_URL: 'https://fretnet.example.com',
          GUITAR_TRANSCRIBER_TOKEN: secretGuitar,
          NODE_ENV: 'production'
        },
        dir,
        'gemini-4-hydrogen'
      );

      assert.equal(status.isProduction, true);
      assert.equal(status.features.spotifyApi, true);
      assert.equal(status.features.geminiApi, true);
      assert.equal(status.features.sessionSecret, true);
      assert.equal(status.features.guitarTranscriber, true);
      assert.equal(status.features.r2Storage, false);
      const serialized = JSON.stringify(status);
      assert.equal(serialized.includes(secretSpotify), false);
      assert.equal(serialized.includes(secretGemini), false);
      assert.equal(serialized.includes(secretSession), false);
      assert.equal(serialized.includes(secretGuitar), false);
    });
  });
});

describe('Setup Wizard: export snippets & progress status', () => {
  it('generates templates with user non-secret values and empty placeholders for private keys', () => {
    const cfg = createEmptySetupConfig({});
    cfg.author.githubUser = 'maria-voz';
    cfg.author.email = 'maria@ejemplo.com';
    cfg.r2.bucketName = 'maria-audios';
    cfg.r2.publicBaseUrl = 'https://audio.ejemplo.com';
    cfg.guitarTranscriber.url = 'https://fretnet.ejemplo.com';
    cfg.guitarTranscriber.model = 'yourmt3';
    cfg.analyticsDeploy.domain = 'ejemplo.com';
    cfg.analyticsDeploy.basePath = '/canciones';
    cfg.analyticsDeploy.googleAnalyticsId = 'G-TEST9999';

    const envSnippet = buildEnvExportSnippet(cfg);
    assert.ok(envSnippet.includes('AUTHORIZED_GITHUB_USER="maria-voz"'));
    assert.ok(envSnippet.includes('R2_BUCKET="maria-audios"'));
    assert.ok(envSnippet.includes('GEMINI_API_KEY=""'));
    assert.ok(envSnippet.includes('SPOTIFY_CLIENT_SECRET=""'));
    assert.ok(envSnippet.includes('AUTH_SESSION_SECRET=""'));
    assert.ok(envSnippet.includes('STEM_SEPARATOR_TOKEN=""'));
    assert.ok(envSnippet.includes('GUITAR_TRANSCRIBER_URL="https://fretnet.ejemplo.com"'));
    assert.ok(envSnippet.includes('GUITAR_TRANSCRIBER_MODEL="yourmt3"'));
    assert.ok(envSnippet.includes('GUITAR_TRANSCRIBER_TOKEN=""'));

    const jsonCfg = JSON.parse(buildCancioneroConfigJson(cfg));
    assert.equal(jsonCfg.author.githubUser, 'maria-voz');
    assert.equal(jsonCfg.author.email, 'maria@ejemplo.com');

    const cfSnippet = buildCloudflareCommandsSnippet(cfg);
    assert.ok(cfSnippet.includes('wrangler r2 bucket create maria-audios'));
    assert.ok(cfSnippet.includes('https://audio.ejemplo.com'));

    const ghChecklist = buildGitHubActionsChecklist(cfg);
    assert.ok(ghChecklist.includes('VITE_GITHUB_ALLOWED_USER=maria-voz'));
    assert.ok(ghChecklist.includes('GOOGLE_ANALYTICS_ID=G-TEST9999'));
  });

  it('tracks step statuses across configured, skipped, pending, and optional', () => {
    const cfg = createEmptySetupConfig({});
    cfg.author.githubUser = 'maria';
    cfg.author.email = 'maria@ejemplo.com';
    cfg.skippedSteps = ['ollama-local'];

    const status: SetupPublicStatus = {
      hasConfiguredUser: true,
      isProduction: false,
      userSource: 'config_file',
      hasFirebaseConfig: true,
      activeAudioModel: 'gemini-4-hydrogen',
      features: {
        authorEnv: false,
        sessionSecret: false,
        r2Storage: false,
        googleDrive: true,
        spotifyApi: true,
        geminiApi: false,
        stemSeparator: false,
        guitarTranscriber: false,
        analytics: false
      }
    };

    assert.equal(
      getStepProgressStatus('author', cfg, status, { isAuthor: true, isGoogleDriveConnected: false }),
      'configured'
    );
    assert.equal(
      getStepProgressStatus('spotify-api', cfg, status, { isAuthor: true, isGoogleDriveConnected: false }),
      'configured'
    );
    assert.equal(
      getStepProgressStatus('ollama-local', cfg, status, { isAuthor: true, isGoogleDriveConnected: false }),
      'skipped'
    );
    assert.equal(
      getStepProgressStatus('google-drive', cfg, status, { isAuthor: true, isGoogleDriveConnected: false }),
      'pending'
    );
    assert.equal(
      getStepProgressStatus('gemini-ai', cfg, status, { isAuthor: true, isGoogleDriveConnected: false }),
      'optional'
    );
    assert.equal(
      getStepProgressStatus('guitar-transcriber', cfg, status, { isAuthor: true, isGoogleDriveConnected: false }),
      'optional'
    );
    cfg.guitarTranscriber.url = 'https://fretnet.ejemplo.com';
    assert.equal(
      getStepProgressStatus('guitar-transcriber', cfg, status, { isAuthor: true, isGoogleDriveConnected: false }),
      'configured'
    );
  });
});
