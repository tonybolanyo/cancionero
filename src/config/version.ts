// Auto-generated version file - DO NOT EDIT
// Generated at 2026-12-25T09:42:05.931Z
// Managed by file-aware conventional commits analysis

export const APP_VERSION = '2.39.0';
export const BUILD_NUMBER = 356;
export const COMMIT_HASH = 'unknown';
export const BUILD_BRANCH = 'unknown';
export const BUILD_TIMESTAMP = '2026-12-25T09:42:05.931Z';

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
export const FULL_VERSION = `${APP_VERSION}+${BUILD_NUMBER}`;

/**
 * Display version for UI
 * Format: v1.2.3 (build: 1042)
 */
export const DISPLAY_VERSION = `v${APP_VERSION} (build: ${BUILD_NUMBER})`;
