#!/usr/bin/env node

/**
 * Version generator for semantic versioning with automatic build numbers.
 * Works with release-please for automated semantic versioning.
 * 
 * Features:
 * - Analyzes conventional commits (feat:, fix:, BREAKING CHANGE:)
 * - Implements full semantic versioning (MAJOR.MINOR.PATCH)
 * - Detects and avoids git tag collisions (increments patch if collision detected)
 * - Always ensures version increment
 * - Build Number Formula: commit_count (incremental with each build)
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { analyzeGitRepository } from './version-analyzer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

function parsePositiveInt(value) {
  if (value === undefined || value === null || value === '') return 0;
  const parsed = Number.parseInt(String(value).trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function runGit(command, cwd, options = {}) {
  return execSync(command, {
    cwd,
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'ignore'],
    ...options
  }).trim();
}

export function isShallowRepository(targetRoot = projectRoot) {
  try {
    return runGit('git rev-parse --is-shallow-repository', targetRoot) === 'true';
  } catch {
    return false;
  }
}

export function tryUnshallowRepository(targetRoot = projectRoot, env = process.env) {
  if (!isShallowRepository(targetRoot)) {
    return { isShallow: false, unshallowed: false };
  }

  if (env.SKIP_GIT_UNSHALLOW === 'true') {
    return { isShallow: true, unshallowed: false };
  }

  try {
    const remotes = runGit('git remote', targetRoot);
    if (!remotes) {
      return { isShallow: true, unshallowed: false };
    }
  } catch {
    return { isShallow: true, unshallowed: false };
  }

  const fetchEnv = { ...env, GIT_TERMINAL_PROMPT: '0' };
  const fetchOptions = { env: fetchEnv, timeout: 20000 };

  try {
    runGit('git fetch --unshallow --tags', targetRoot, fetchOptions);
  } catch {
    try {
      runGit('git fetch --unshallow', targetRoot, fetchOptions);
    } catch {
      return { isShallow: true, unshallowed: false };
    }
  }

  const stillShallow = isShallowRepository(targetRoot);
  if (!stillShallow) {
    console.log('✓ Unshallowed git repository for accurate build number and version analysis');
  }
  return { isShallow: stillShallow, unshallowed: !stillShallow };
}

export function readExistingBuildNumber(targetRoot = projectRoot) {
  try {
    const versionFilePath = path.join(targetRoot, 'src/config/version.ts');
    if (!fs.existsSync(versionFilePath)) return 0;
    const content = fs.readFileSync(versionFilePath, 'utf-8');
    const match = content.match(/export\s+const\s+BUILD_NUMBER\s*=\s*(\d+)\s*;/);
    return match ? parsePositiveInt(match[1]) : 0;
  } catch {
    return 0;
  }
}

export function countChangelogEntries(targetRoot = projectRoot) {
  try {
    const changelogPath = path.join(targetRoot, 'CHANGELOG.md');
    if (!fs.existsSync(changelogPath)) return 0;
    const content = fs.readFileSync(changelogPath, 'utf-8');
    const commitRefs = content.match(/commit\/[a-f0-9]{7,40}/gi) || [];
    if (commitRefs.length > 0) {
      return new Set(commitRefs.map((ref) => ref.toLowerCase())).size;
    }
    const releaseHeaders = content.match(/^##\s+\[[^\]]+\]/gm) || [];
    return releaseHeaders.length;
  } catch {
    return 0;
  }
}

export function resolveBuildNumber({
  targetRoot = projectRoot,
  env = process.env,
  gitAvailable = false,
  isShallow = false,
  gitCommitCount = 0
} = {}) {
  const explicitBuildNumber = parsePositiveInt(env.BUILD_NUMBER);
  if (explicitBuildNumber > 0) {
    return {
      buildNumber: explicitBuildNumber,
      source: 'env:BUILD_NUMBER',
      warning: null
    };
  }

  if (gitAvailable && !isShallow && gitCommitCount > 0) {
    return {
      buildNumber: gitCommitCount,
      source: 'git-full-history',
      warning: null
    };
  }

  const ciRunNumber = parsePositiveInt(env.GITHUB_RUN_NUMBER);
  const existingBuildNumber = readExistingBuildNumber(targetRoot);
  const changelogCount = countChangelogEntries(targetRoot);

  const candidates = [
    { value: ciRunNumber, source: 'env:GITHUB_RUN_NUMBER' },
    { value: existingBuildNumber, source: 'existing-version-file' },
    { value: changelogCount, source: 'changelog-commit-count' },
    { value: parsePositiveInt(gitCommitCount), source: 'git-shallow' }
  ];

  const best = candidates.reduce(
    (max, item) => (item.value > max.value ? item : max),
    { value: 0, source: 'none' }
  );

  let warning = null;
  if (isShallow) {
    warning =
      `Shallow git clone detected (commit count: ${gitCommitCount}); ` +
      `using fallback build number ${best.value} (${best.source}). ` +
      `Configure fetch-depth: 0 or set BUILD_NUMBER for exact commit counts.`;
  } else if (!gitAvailable) {
    warning =
      `Git history is unavailable; using fallback build number ${best.value} (${best.source}).`;
  }

  return {
    buildNumber: best.value,
    source: best.source,
    warning
  };
}

function getGitInfo(semanticVersion, targetRoot = projectRoot, options = {}) {
  const env = options.env || process.env;
  let gitAvailable = false;
  let isShallow = false;
  let gitCommitCount = 0;
  let commitHash = 'unknown';
  let branch = 'unknown';

  try {
    commitHash = runGit('git rev-parse --short HEAD', targetRoot);
    branch = runGit('git rev-parse --abbrev-ref HEAD', targetRoot);
    gitAvailable = true;
    isShallow = isShallowRepository(targetRoot);

    try {
      gitCommitCount = parsePositiveInt(runGit('git rev-list --count HEAD', targetRoot));
    } catch {
      gitCommitCount = 0;
    }
  } catch {
    gitAvailable = false;
  }

  const resolved = resolveBuildNumber({
    targetRoot,
    env,
    gitAvailable,
    isShallow,
    gitCommitCount
  });

  if (resolved.warning) {
    console.warn(`⚠️  ${resolved.warning}`);
  }

  return {
    version: semanticVersion,
    buildNumber: resolved.buildNumber,
    buildNumberSource: resolved.source,
    commitHash,
    branch,
    timestamp: new Date().toISOString()
  };
}

export function generateVersionFile(targetRoot = projectRoot, options = {}) {
  const env = options.env || process.env;

  if (!options.skipUnshallow) {
    tryUnshallowRepository(targetRoot, env);
  }

  const analysis = analyzeGitRepository(targetRoot);
  console.log(`📊 Commit Analysis: ${analysis.bump} bump`);
  if (analysis.latestTag) {
    console.log(`   Latest tag: ${analysis.latestTag}`);
  }
  console.log(`✓ Next version: ${analysis.version}`);
  console.log(`   Tag: ${analysis.tag}`);
  if (analysis.existingVersions.length > 0) {
    console.log(
      `   Previous versions: ${analysis.existingVersions.slice(0, 3).join(', ')}${analysis.existingVersions.length > 3 ? '...' : ''}`
    );
  }

  // Get git info
  const versionInfo = getGitInfo(analysis.version, targetRoot, options);

  const versionContent = `// Auto-generated version file - DO NOT EDIT
// Generated at ${versionInfo.timestamp}
// Managed by file-aware conventional commits analysis

export const APP_VERSION = '${versionInfo.version}';
export const BUILD_NUMBER = ${versionInfo.buildNumber};
export const COMMIT_HASH = '${versionInfo.commitHash}';
export const BUILD_BRANCH = '${versionInfo.branch}';
export const BUILD_TIMESTAMP = '${versionInfo.timestamp}';

/**
 * Version string including build metadata
 * Format: MAJOR.MINOR.PATCH+buildNumber
 * Example: 1.2.3+1042
 *
 * The semantic version (MAJOR.MINOR.PATCH) is automatically updated based on
 * file-aware Conventional Commits analysis:
 * - Code changes with BREAKING CHANGE / !: -> MAJOR version bump
 * - Code changes with feat: -> MINOR version bump
 * - Code changes with fix: -> PATCH version bump
 * - Non-code commits (songs, covers, audio, sitemap, metadata) -> PATCH version bump
 *
 * Collision Detection: If a version already exists as a git tag, the patch
 * version is automatically incremented to ensure uniqueness.
 */
export const FULL_VERSION = \`\$\{APP_VERSION\}+\$\{BUILD_NUMBER\}\`;

/**
 * Display version for UI
 * Format: v1.2.3 (build: 1042)
 */
export const DISPLAY_VERSION = \`v\$\{APP_VERSION\} (build: \$\{BUILD_NUMBER\})\`;
`;

  const outputPath = path.join(targetRoot, 'src/config/version.ts');
  const outputDir = path.dirname(outputPath);

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  fs.writeFileSync(outputPath, versionContent);
  console.log('✓ Version file generated at src/config/version.ts');
  console.log(`  App Version: ${versionInfo.version}`);
  console.log(`  Build Number: ${versionInfo.buildNumber} (${versionInfo.buildNumberSource})`);
  console.log(`  Commit: ${versionInfo.commitHash}`);
  console.log(`  Branch: ${versionInfo.branch}`);

  return versionInfo;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateVersionFile();
}


