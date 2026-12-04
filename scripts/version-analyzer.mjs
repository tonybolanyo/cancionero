#!/usr/bin/env node

/**
 * Commit & file-aware semantic version analyzer.
 *
 * Rules:
 * - Commits that only modify non-code files (sitemaps, SEO files, songs,
 *   catalog/albums/setlists metadata, album covers, images, audio/video/LRC
 *   files, dictionaries, docs, or auto-generated files) NEVER trigger a
 *   MAJOR or MINOR version bump.
 * - Content/asset/sitemap/song/cover/audio commits trigger at most a PATCH bump,
 *   even if their commit message uses `feat:`, `feat!:`, or `BREAKING CHANGE:`.
 * - Pure documentation-only commits (`docs/`, `README.md`, `CHANGELOG.md`)
 *   do not trigger a release unless explicitly marked as `feat`/`fix`/`BREAKING CHANGE`,
 *   and even then are capped at PATCH.
 * - Automated release/changelog commits (`chore: release vX.Y.Z`) are ignored.
 * - Commits that include code changes follow standard Conventional Commits
 *   (`BREAKING CHANGE` / `!:` -> major, `feat` -> minor, `fix` -> patch).
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '..');

export const BUMP_PRIORITY = {
  none: 0,
  patch: 1,
  minor: 2,
  major: 3
};

const GENERATED_VERSION_FILE_REGEX = /^src\/config\/version\.ts$/i;

const NON_CODE_PATH_PATTERNS = [
  // Songs & catalog/album/setlist content
  /^songs\//i,
  /^(public\/)?(catalog|albums|setlists)\.json$/i,
  // Music theory data dictionaries (root data/ or public/data/, not src/data/*.ts)
  /^(public\/)?data\//i,
  // Sitemaps & SEO artifacts
  /(^|\/)sitemap[^/]*\.xml$/i,
  /(^|\/)robots\.txt$/i,
  /(^|\/)\.seo-config\.json$/i,
  // Covers & visual/audio asset folders
  /^(public\/)?covers\//i,
  /^(public\/)?assets\//i,
  /^(public\/)?audio\//i,
  // Documentation & generated build/version artifacts
  /^docs\//i,
  /^(dev-)?dist\//i,
  GENERATED_VERSION_FILE_REGEX
];

const NON_CODE_EXTENSION_REGEX =
  /\.(md|mdx|txt|png|jpe?g|webp|gif|svg|ico|avif|bmp|tiff?|heic|heif|mp3|wav|ogg|oga|opus|m4a|aac|flac|wma|aiff?|alac|mid|midi|weba|mp4|webm|mov|m4v|avi|mkv|lrc|srt|vtt|pdf|woff2?|ttf|otf|eot)$/i;

const DOCS_ONLY_EXTENSION_REGEX = /\.(md|mdx|txt)$/i;

export function normalizeRepoPath(filePath) {
  return String(filePath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

/**
 * Returns true if the file path represents a non-code file (songs, sitemaps,
 * covers, audio, media, docs, generated artifacts, etc.).
 */
export function isNonCodeFile(filePath) {
  const normalized = normalizeRepoPath(filePath);
  if (!normalized) return true;

  if (NON_CODE_PATH_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return true;
  }

  if (NON_CODE_EXTENSION_REGEX.test(normalized)) {
    return true;
  }

  return false;
}

/**
 * Returns true for pure documentation/changelog files (excluding songs/*.md).
 */
export function isDocumentationFile(filePath) {
  const normalized = normalizeRepoPath(filePath);
  if (!normalized) return true;
  if (/^songs\//i.test(normalized)) return false;
  if (/^docs\//i.test(normalized)) return true;
  if (DOCS_ONLY_EXTENSION_REGEX.test(normalized)) return true;
  return false;
}

/**
 * Parses conventional commit bump solely from commit message text.
 */
export function parseMessageBump(message) {
  const text = String(message || '').trim();
  if (!text) return 'none';

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const subject = lines[0] || '';

  const isBreaking =
    /BREAKING[\s-]CHANGE\s*:/i.test(text) ||
    /^[a-z]+(\([^)]+\))?!:/i.test(subject);
  if (isBreaking) return 'major';

  if (/^feat(\([^)]+\))?:/i.test(subject)) return 'minor';
  if (/^fix(\([^)]+\))?:/i.test(subject)) return 'patch';

  return 'none';
}

export function isAutomatedReleaseCommit(message) {
  const subject = String(message || '').trim().split(/\r?\n/)[0] || '';
  return (
    /^chore(\(release\))?:\s*release\s+v?\d+\.\d+\.\d+/i.test(subject) ||
    /^chore:\s*update changelog\b/i.test(subject)
  );
}

/**
 * Classifies the semantic version bump for a single commit given its message
 * and changed file list.
 */
export function classifyCommitBump({ message = '', files = [] } = {}) {
  if (isAutomatedReleaseCommit(message)) {
    return {
      bump: 'none',
      reason: 'automated-release-commit',
      codeFiles: [],
      nonCodeFiles: []
    };
  }

  const messageBump = parseMessageBump(message);
  const normalizedFiles = Array.from(
    new Set((files || []).map(normalizeRepoPath).filter(Boolean))
  );

  // If no files list is available (e.g. empty commit), use message bump
  if (normalizedFiles.length === 0) {
    return {
      bump: messageBump,
      reason: 'empty-file-list',
      codeFiles: [],
      nonCodeFiles: []
    };
  }

  // Ignore auto-generated version.ts when determining if code was touched
  const meaningfulFiles = normalizedFiles.filter(
    (f) => !GENERATED_VERSION_FILE_REGEX.test(f)
  );

  if (meaningfulFiles.length === 0) {
    return {
      bump: 'none',
      reason: 'generated-version-only',
      codeFiles: [],
      nonCodeFiles: normalizedFiles
    };
  }

  const nonCodeFiles = meaningfulFiles.filter(isNonCodeFile);
  const codeFiles = meaningfulFiles.filter((f) => !isNonCodeFile(f));

  if (codeFiles.length === 0) {
    const allDocs = nonCodeFiles.every(isDocumentationFile);
    if (allDocs) {
      const cappedBump = messageBump === 'none' ? 'none' : 'patch';
      return {
        bump: cappedBump,
        reason: 'docs-only-capped-at-patch',
        codeFiles,
        nonCodeFiles
      };
    }

    // Content/media/SEO non-code commit (sitemap, songs, covers, audio, etc.)
    // Never increases major or minor; bumps patch instead.
    return {
      bump: 'patch',
      reason: 'non-code-content-patch',
      codeFiles,
      nonCodeFiles
    };
  }

  return {
    bump: messageBump,
    reason: 'code-conventional-commit',
    codeFiles,
    nonCodeFiles
  };
}

export function maxBump(a, b) {
  return (BUMP_PRIORITY[a] || 0) >= (BUMP_PRIORITY[b] || 0) ? a : b;
}

/**
 * Analyzes an array of commit objects ({ hash?, message, files }).
 */
export function analyzeCommitsList(commits = []) {
  let overallBump = 'none';
  const details = [];

  for (const commit of commits) {
    const classification = classifyCommitBump(commit);
    overallBump = maxBump(overallBump, classification.bump);
    details.push({
      hash: commit.hash || '',
      subject: String(commit.message || '').trim().split(/\r?\n/)[0] || '',
      ...classification
    });
  }

  return {
    bump: overallBump,
    commitCount: commits.length,
    details
  };
}

export function compareSemver(a, b) {
  const [aMaj, aMin, aPat] = a.split('.').map(Number);
  const [bMaj, bMin, bPat] = b.split('.').map(Number);
  return (aMaj - bMaj) || (aMin - bMin) || (aPat - bPat);
}

export function parseSemver(raw) {
  const match = String(raw || '').trim().match(/^v?(\d+\.\d+\.\d+)$/);
  return match ? match[1] : null;
}

/**
 * Computes the next semantic version from a base version, bump type, and
 * existing tag versions (avoiding collisions).
 */
export function computeNextVersion({
  baseVersion = '0.0.0',
  bump = 'none',
  existingVersions = []
} = {}) {
  const cleanBase = parseSemver(baseVersion) || '0.0.0';
  let [major, minor, patch] = cleanBase.split('.').map(Number);

  if (bump === 'none') {
    return {
      version: cleanBase,
      tag: `v${cleanBase}`,
      shouldRelease: false
    };
  }

  switch (bump) {
    case 'major':
      major += 1;
      minor = 0;
      patch = 0;
      break;
    case 'minor':
      minor += 1;
      patch = 0;
      break;
    case 'patch':
    default:
      patch += 1;
      break;
  }

  let finalVersion = `${major}.${minor}.${patch}`;
  let collisionCount = 0;

  while (existingVersions.includes(finalVersion)) {
    const [fMaj, fMin, fPat] = finalVersion.split('.').map(Number);
    finalVersion = `${fMaj}.${fMin}.${fPat + 1}`;
    collisionCount += 1;
    if (collisionCount > 1000) {
      throw new Error('Too many version collision attempts');
    }
  }

  return {
    version: finalVersion,
    tag: `v${finalVersion}`,
    shouldRelease: true
  };
}

function readPackageVersion(projectRoot) {
  try {
    const pkgPath = path.join(projectRoot, 'package.json');
    if (!fs.existsSync(pkgPath)) return null;
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
    return parseSemver(pkg.version);
  } catch {
    return null;
  }
}

function runGit(command, cwd) {
  return execSync(command, {
    cwd,
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'ignore']
  }).trim();
}

/**
 * Inspects git history and tags in `projectRoot` and returns the complete
 * version analysis.
 */
export function analyzeGitRepository(projectRoot = DEFAULT_PROJECT_ROOT) {
  const packageVersion = readPackageVersion(projectRoot);

  try {
    const tagsOutput = runGit('git tag -l', projectRoot);
    const allTags = tagsOutput ? tagsOutput.split(/\r?\n/).map((t) => t.trim()).filter(Boolean) : [];

    const semverTags = allTags
      .map((tag) => ({ tag, version: parseSemver(tag) }))
      .filter((entry) => Boolean(entry.version))
      .sort((a, b) => compareSemver(b.version, a.version));

    const latestTagEntry = semverTags[0] || null;
    const latestTag = latestTagEntry ? latestTagEntry.tag : null;
    const latestTagVersion = latestTagEntry ? latestTagEntry.version : null;
    const existingVersions = semverTags.map((e) => e.version);

    let baseVersion = '0.0.0';
    if (packageVersion && latestTagVersion) {
      baseVersion = compareSemver(packageVersion, latestTagVersion) >= 0
        ? packageVersion
        : latestTagVersion;
    } else {
      baseVersion = latestTagVersion || packageVersion || '0.0.0';
    }

    const range = latestTag ? `${latestTag}..HEAD` : 'HEAD';
    const shasRaw = runGit(`git rev-list ${range}`, projectRoot);
    const shas = shasRaw ? shasRaw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];

    const commits = shas.map((sha) => {
      const message = runGit(`git show -s --format=%B ${sha}`, projectRoot);
      const filesRaw = runGit(
        `git -c core.quotepath=false diff-tree --no-commit-id --name-only -r --root -m --first-parent ${sha}`,
        projectRoot
      );
      const files = filesRaw
        ? filesRaw.split(/\r?\n/).map((f) => f.trim()).filter(Boolean)
        : [];
      return { hash: sha, message, files };
    });

    const analysis = analyzeCommitsList(commits);
    const next = computeNextVersion({
      baseVersion,
      bump: analysis.bump,
      existingVersions
    });

    return {
      gitAvailable: true,
      packageVersion,
      latestTag,
      baseVersion,
      existingVersions,
      bump: analysis.bump,
      commitCount: analysis.commitCount,
      details: analysis.details,
      version: next.version,
      tag: next.tag,
      shouldRelease: next.shouldRelease
    };
  } catch (error) {
    const fallbackVersion = packageVersion || '0.0.1';
    return {
      gitAvailable: false,
      error: error.message,
      packageVersion,
      latestTag: null,
      baseVersion: fallbackVersion,
      existingVersions: [],
      bump: 'none',
      commitCount: 0,
      details: [],
      version: fallbackVersion,
      tag: `v${fallbackVersion}`,
      shouldRelease: false
    };
  }
}

// CLI support for GitHub Actions (.github/workflows/release.yml)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Set(process.argv.slice(2));
  const result = analyzeGitRepository(DEFAULT_PROJECT_ROOT);

  console.log(`📊 Version Analysis: bump=${result.bump}, should_release=${result.shouldRelease}`);
  console.log(`   Base version: ${result.baseVersion} (latest tag: ${result.latestTag || 'none'})`);
  console.log(`   Next version: ${result.version} (commits analyzed: ${result.commitCount})`);

  for (const item of result.details) {
    const shortHash = item.hash ? item.hash.slice(0, 7) : '-------';
    console.log(
      `   - [${shortHash}] ${item.bump.toUpperCase()} (${item.reason}): ${item.subject}`
    );
  }

  if (args.has('--github-output') && process.env.GITHUB_OUTPUT) {
    const lines = [
      `current_version=${result.baseVersion}`,
      `version=${result.version}`,
      `bump=${result.bump}`,
      `should_release=${result.shouldRelease}`
    ].join('\n') + '\n';
    fs.appendFileSync(process.env.GITHUB_OUTPUT, lines);
  }

  if (args.has('--json')) {
    console.log(JSON.stringify(result, null, 2));
  }
}
