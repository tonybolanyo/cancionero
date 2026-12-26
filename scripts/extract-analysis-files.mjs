#!/usr/bin/env node
/**
 * Paso 12: One-time (and idempotent) migration script that extracts inline
 * `audioAnalysis` and `takeSyncMap` single-line JSON blobs from `songs/*.md`
 * into pretty-printed `analysis/<songId>.json` files for clean Git diffs.
 *
 * Preserves every other frontmatter field and the exact lyrics body untouched,
 * and writes lightweight summary keys (`hasAudioAnalysis`, `referenceA4Hz`,
 * `analysisUpdatedAt`, `analysisSource`) into `songs/*.md`.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as yaml from 'js-yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const songsDir = path.join(projectRoot, 'songs');
const repoAnalysisDir = path.join(projectRoot, 'analysis');
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function parseMaybeJson(raw) {
  let current = raw;
  for (let depth = 0; depth < 5 && typeof current === 'string'; depth++) {
    const trimmed = current.trim();
    if (!trimmed) return undefined;
    try {
      current = JSON.parse(trimmed);
    } catch {
      if (trimmed.startsWith('{\\"') && trimmed.endsWith('}')) {
        try {
          current = JSON.parse(`"${trimmed}"`);
          continue;
        } catch {
          return undefined;
        }
      }
      return undefined;
    }
  }
  return current && typeof current === 'object' && !Array.isArray(current) ? current : undefined;
}

function quoteYamlString(val) {
  return JSON.stringify(String(val));
}

function main() {
  if (!fs.existsSync(songsDir)) {
    console.error(`❌ Songs directory not found: ${songsDir}`);
    process.exit(1);
  }
  if (!fs.existsSync(repoAnalysisDir)) {
    fs.mkdirSync(repoAnalysisDir, { recursive: true });
  }

  const mdFiles = fs.readdirSync(songsDir).filter((f) => f.endsWith('.md')).sort();
  let migratedCount = 0;
  let bytesBefore = 0;
  let bytesAfter = 0;
  let skippedInvalidId = 0;

  for (const file of mdFiles) {
    const filePath = path.join(songsDir, file);
    const rawContent = fs.readFileSync(filePath, 'utf-8');
    bytesBefore += Buffer.byteLength(rawContent, 'utf-8');

    const normalized = rawContent.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const match = normalized.match(/^---\n([\s\S]*?)\n---(\n[\s\S]*)?$/);
    if (!match) {
      bytesAfter += Buffer.byteLength(rawContent, 'utf-8');
      continue;
    }

    const frontmatterRaw = match[1];
    const tail = match[2] ?? '';

    let meta;
    try {
      const loaded = yaml.load(frontmatterRaw, { schema: yaml.CORE_SCHEMA });
      if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
        bytesAfter += Buffer.byteLength(rawContent, 'utf-8');
        continue;
      }
      meta = loaded;
    } catch (err) {
      console.warn(`⚠️  Skipping ${file}: YAML parse failed (${err.message})`);
      bytesAfter += Buffer.byteLength(rawContent, 'utf-8');
      continue;
    }

    const inlineAnalysis = parseMaybeJson(meta.audioAnalysis);
    const inlineTakeSync = parseMaybeJson(meta.takeSyncMap);

    if (!inlineAnalysis && !inlineTakeSync) {
      bytesAfter += Buffer.byteLength(rawContent, 'utf-8');
      continue;
    }

    const fallbackId = path.basename(file, '.md');
    const songId = typeof meta.id === 'string' && meta.id.trim() ? meta.id.trim() : fallbackId;
    if (!SAFE_ID_REGEX.test(songId)) {
      console.warn(`⚠️  Skipping ${file}: unsafe song id "${songId}"`);
      skippedInvalidId++;
      bytesAfter += Buffer.byteLength(rawContent, 'utf-8');
      continue;
    }

    // Merge with any existing analysis/<id>.json so migration is strictly idempotent
    const analysisPath = path.join(repoAnalysisDir, `${songId}.json`);
    let existingPayload = {};
    if (fs.existsSync(analysisPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(analysisPath, 'utf-8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          existingPayload = parsed;
        }
      } catch {
        // Overwrite corrupt JSON cleanly
      }
    }

    const nextPayload = {
      ...existingPayload,
      ...(inlineAnalysis || {})
    };
    if (inlineTakeSync && Object.keys(inlineTakeSync).length > 0) {
      nextPayload.takeSyncMap = {
        ...(existingPayload.takeSyncMap && typeof existingPayload.takeSyncMap === 'object'
          ? existingPayload.takeSyncMap
          : {}),
        ...inlineTakeSync
      };
    }

    // Write pretty-printed JSON for clean line-by-line Git diffs
    fs.writeFileSync(analysisPath, JSON.stringify(nextPayload, null, 2) + '\n', 'utf-8');

    // Remove inline audioAnalysis / takeSyncMap keys from YAML frontmatter while keeping all other lines verbatim
    const lines = frontmatterRaw.split('\n');
    const filteredLines = [];
    let skippingBlock = false;
    let hasSummaryFlag = false;
    let hasRefA4 = false;
    let hasUpdatedAt = false;
    let hasSource = false;

    for (const line of lines) {
      const isTopLevelKey = /^[a-zA-Z0-9_-]+:/.test(line);
      if (isTopLevelKey) {
        if (/^(audioAnalysis|takeSyncMap):/.test(line)) {
          skippingBlock = true;
          continue;
        }
        skippingBlock = false;
        if (/^hasAudioAnalysis:/.test(line)) hasSummaryFlag = true;
        if (/^referenceA4Hz:/.test(line)) hasRefA4 = true;
        if (/^analysisUpdatedAt:/.test(line)) hasUpdatedAt = true;
        if (/^analysisSource:/.test(line)) hasSource = true;
      } else if (skippingBlock) {
        // Skip indented continuation lines of multi-line YAML audioAnalysis/takeSyncMap if any
        continue;
      }
      filteredLines.push(line);
    }

    const summaryLines = [];
    if (!hasSummaryFlag) summaryLines.push('hasAudioAnalysis: true');
    if (
      !hasRefA4 &&
      typeof nextPayload.referenceA4Hz === 'number' &&
      Number.isFinite(nextPayload.referenceA4Hz)
    ) {
      summaryLines.push(`referenceA4Hz: ${nextPayload.referenceA4Hz}`);
    }
    if (!hasUpdatedAt && typeof nextPayload.analyzedAt === 'string' && nextPayload.analyzedAt.trim()) {
      summaryLines.push(`analysisUpdatedAt: ${quoteYamlString(nextPayload.analyzedAt.trim())}`);
    }
    if (!hasSource && typeof nextPayload.source === 'string' && nextPayload.source.trim()) {
      summaryLines.push(`analysisSource: ${quoteYamlString(nextPayload.source.trim())}`);
    }

    // Insert summary metadata right before `createdAt:` if present, otherwise at end of frontmatter
    const createdAtIdx = filteredLines.findIndex((l) => /^createdAt:/.test(l));
    if (createdAtIdx >= 0 && summaryLines.length > 0) {
      filteredLines.splice(createdAtIdx, 0, ...summaryLines);
    } else if (summaryLines.length > 0) {
      filteredLines.push(...summaryLines);
    }

    const nextFrontmatter = filteredLines.join('\n');
    // Safety verification: confirm rewritten frontmatter parses cleanly with js-yaml
    const verifyLoaded = yaml.load(nextFrontmatter, { schema: yaml.CORE_SCHEMA });
    if (!verifyLoaded || typeof verifyLoaded !== 'object' || Array.isArray(verifyLoaded)) {
      throw new Error(`Verification failed after rewriting frontmatter for ${file}`);
    }

    const nextContent = `---\n${nextFrontmatter}\n---${tail}`;
    fs.writeFileSync(filePath, nextContent, 'utf-8');
    bytesAfter += Buffer.byteLength(nextContent, 'utf-8');
    migratedCount++;
  }

  const kbBefore = Math.round(bytesBefore / 1024);
  const kbAfter = Math.round(bytesAfter / 1024);
  const pct = kbBefore > 0 ? Math.round(((kbBefore - kbAfter) / kbBefore) * 100) : 0;
  console.log(
    `✅ Extracted ${migratedCount} song analysis file(s) to analysis/<id>.json (${kbBefore} KB -> ${kbAfter} KB in songs/, -${pct}%)`
  );
  if (skippedInvalidId > 0) {
    console.warn(`⚠️  Skipped ${skippedInvalidId} file(s) with unsafe IDs.`);
  }
}

main();
