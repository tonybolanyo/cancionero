#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as yaml from 'js-yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const songsDir = path.join(projectRoot, 'songs');
const catalogPath = path.join(projectRoot, 'catalog.json');
const publicDir = path.join(projectRoot, 'public');
const publicCatalogPath = path.join(publicDir, 'catalog.json');

function parseJsonFrontmatterField(raw) {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

// Parse markdown frontmatter with js-yaml to preserve nested/array fields accurately
function parseMarkdownFile(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/);
    if (!frontmatterMatch) {
      console.warn(`⚠️  No frontmatter found in ${path.basename(filePath)}`);
      return null;
    }

    const frontmatterRaw = frontmatterMatch[1];
    const body = (frontmatterMatch[2] ?? '').trim();

    let meta = {};
    if (frontmatterRaw.trim()) {
      const loaded = yaml.load(frontmatterRaw, { schema: yaml.CORE_SCHEMA });
      if (loaded && typeof loaded === 'object' && !Array.isArray(loaded)) {
        meta = loaded;
      }
    }

    const metadata = { ...meta };
    for (const dateField of ['createdAt', 'updatedAt']) {
      if (metadata[dateField] instanceof Date) {
        metadata[dateField] = metadata[dateField].toISOString();
      }
    }

    if (typeof metadata.audioAnalysis === 'string') {
      const parsedAnalysis = parseJsonFrontmatterField(metadata.audioAnalysis);
      if (parsedAnalysis) metadata.audioAnalysis = parsedAnalysis;
    }

    if (typeof metadata.audioTakes === 'string') {
      const parsedTakes = parseJsonFrontmatterField(metadata.audioTakes);
      if (Array.isArray(parsedTakes)) metadata.audioTakes = parsedTakes;
    }

    if (typeof metadata.audioUrl === 'string' && metadata.audioUrl.startsWith('blob:')) {
      delete metadata.audioUrl;
    }

    if (metadata.month !== undefined && metadata.month !== null && metadata.month !== '') {
      const m = Number(metadata.month);
      if (Number.isInteger(m) && m >= 1 && m <= 12) {
        metadata.month = m;
      } else {
        delete metadata.month;
      }
    }

    metadata.lyrics = body;
    return metadata;
  } catch (err) {
    console.error(`❌ Error parsing ${path.basename(filePath)}:`, err.message);
    return null;
  }
}

// Generate single canonical catalog.json from markdown files
function generateCatalog() {
  try {
    if (!fs.existsSync(songsDir)) {
      console.error(`❌ Songs directory not found: ${songsDir}`);
      process.exit(1);
    }

    const files = fs.readdirSync(songsDir).filter((f) => f.endsWith('.md'));
    const songs = [];
    let parseErrors = 0;

    for (const file of files) {
      const filePath = path.join(songsDir, file);
      const metadata = parseMarkdownFile(filePath);

      if (metadata) {
        songs.push(metadata);
      } else {
        parseErrors++;
      }
    }

    // Sort: published first, then drafts, then private; then by recency/year
    songs.sort((a, b) => {
      const statusOrder = { published: 1, draft: 2, private: 3 };
      const orderDiff = (statusOrder[a.status] || 99) - (statusOrder[b.status] || 99);
      if (orderDiff !== 0) return orderDiff;
      const bTs = Date.parse(b.updatedAt || new Date(0).toISOString());
      const aTs = Date.parse(a.updatedAt || new Date(0).toISOString());
      if (bTs !== aTs) return bTs - aTs;
      const yearDiff = (b.year || 0) - (a.year || 0);
      if (yearDiff !== 0) return yearDiff;
      return (b.month || 0) - (a.month || 0);
    });

    // Write to single canonical root catalog.json
    fs.writeFileSync(catalogPath, JSON.stringify(songs, null, 2) + '\n');
    console.log(`✅ Generated canonical catalog.json with ${songs.length} songs`);

    // Copy to gitignored public/*.json for Vite static serving & build output
    if (!fs.existsSync(publicDir)) {
      fs.mkdirSync(publicDir, { recursive: true });
    }
    fs.copyFileSync(catalogPath, publicCatalogPath);
    for (const extraJson of ['albums.json', 'setlists.json']) {
      const srcPath = path.join(projectRoot, extraJson);
      if (fs.existsSync(srcPath)) {
        fs.copyFileSync(srcPath, path.join(publicDir, extraJson));
      }
    }
    console.log(`✅ Synced catalog.json, albums.json, and setlists.json to public/ (generated artifacts)`);

    if (parseErrors > 0) {
      console.warn(`⚠️  ${parseErrors} file(s) had parsing errors`);
    }

    return songs.length;
  } catch (err) {
    console.error('❌ Failed to generate catalog:', err);
    process.exit(1);
  }
}

generateCatalog();
