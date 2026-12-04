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

function getGitInfo(semanticVersion, targetRoot = projectRoot) {
  try {
    // Get total commit count (standard build number formula in industry)
    let buildNumber = 0;
    try {
      buildNumber = parseInt(
        execSync('git rev-list --count HEAD', {
          cwd: targetRoot,
          encoding: 'utf-8',
          stdio: ['pipe', 'pipe', 'ignore']
        }).trim(),
        10
      ) || 0;
    } catch {
      buildNumber = 0;
    }

    // Get short commit hash
    const commitHash = execSync('git rev-parse --short HEAD', {
      cwd: targetRoot,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'ignore']
    }).trim();

    // Get branch name
    const branch = execSync('git rev-parse --abbrev-ref HEAD', {
      cwd: targetRoot,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'ignore']
    }).trim();

    return {
      version: semanticVersion,
      buildNumber,
      commitHash,
      branch,
      timestamp: new Date().toISOString()
    };
  } catch {
    return {
      version: semanticVersion,
      buildNumber: 0,
      commitHash: 'unknown',
      branch: 'unknown',
      timestamp: new Date().toISOString()
    };
  }
}

export function generateVersionFile(targetRoot = projectRoot) {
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
  const versionInfo = getGitInfo(analysis.version, targetRoot);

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
  console.log(`  Build Number: ${versionInfo.buildNumber}`);
  console.log(`  Commit: ${versionInfo.commitHash}`);
  console.log(`  Branch: ${versionInfo.branch}`);

  return versionInfo;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateVersionFile();
}


