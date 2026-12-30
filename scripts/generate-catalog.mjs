#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as yaml from 'js-yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const songsDir = path.join(projectRoot, 'songs');
const repoAnalysisDir = path.join(projectRoot, 'analysis');
const catalogPath = path.join(projectRoot, 'catalog.json');
const publicDir = path.join(projectRoot, 'public');
const publicCatalogPath = path.join(publicDir, 'catalog.json');
const SAFE_SONG_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function parseJsonFrontmatterField(raw) {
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
  return current;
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

    if (typeof metadata.takeSyncMap === 'string') {
      const parsedTakeSync = parseJsonFrontmatterField(metadata.takeSyncMap);
      if (parsedTakeSync && typeof parsedTakeSync === 'object' && !Array.isArray(parsedTakeSync)) {
        metadata.takeSyncMap = parsedTakeSync;
      }
    }

    // Paso 12: Load decoupled analysis/<id>.json when inline audioAnalysis is absent
    const songId = typeof metadata.id === 'string' && metadata.id.trim()
      ? metadata.id.trim()
      : path.basename(filePath, '.md');
    if (SAFE_SONG_ID_REGEX.test(songId)) {
      const detachedPath = path.join(repoAnalysisDir, `${songId}.json`);
      if (fs.existsSync(detachedPath)) {
        try {
          const detached = JSON.parse(fs.readFileSync(detachedPath, 'utf-8'));
          if (detached && typeof detached === 'object' && !Array.isArray(detached)) {
            const { takeSyncMap: detachedTakeSync, ...detachedAnalysis } = detached;
            if (!metadata.audioAnalysis && Object.keys(detachedAnalysis).length > 0) {
              metadata.audioAnalysis = detachedAnalysis;
            }
            if (!metadata.takeSyncMap && detachedTakeSync && typeof detachedTakeSync === 'object' && !Array.isArray(detachedTakeSync)) {
              metadata.takeSyncMap = detachedTakeSync;
            }
            if (Object.keys(detachedAnalysis).length > 0) {
              metadata.hasAudioAnalysis = true;
            }
          }
        } catch (err) {
          console.warn(`⚠️  Could not parse analysis/${songId}.json: ${err.message}`);
        }
      }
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

// Format seconds into M:SS (returns undefined if invalid/out of range)
function formatDurationSeconds(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 15 || totalSeconds > 7200) {
    return undefined;
  }
  const rounded = Math.round(totalSeconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

// Parse last timestamp [mm:ss.xx] in LRC content to estimate track length
function extractMaxLrcSeconds(lrcText) {
  if (typeof lrcText !== 'string' || !lrcText.trim()) return 0;
  const regex = /\[(\d{1,2}):([0-5]?\d)(?:\.(\d{1,3}))?\]/g;
  let maxSec = 0;
  let match;
  while ((match = regex.exec(lrcText)) !== null) {
    const mins = Number(match[1]) || 0;
    const secs = Number(match[2]) || 0;
    const frac = match[3] ? Number(`0.${match[3]}`) : 0;
    const total = mins * 60 + secs + frac;
    if (total > maxSec) maxSec = total;
  }
  return maxSec;
}

// Derive best available duration string without mutating source markdown files
function deriveDurationString(song) {
  if (typeof song.duration === 'string' && /^\d+:[0-5]\d$/.test(song.duration.trim())) {
    return song.duration.trim();
  }
  if (typeof song.spotifyDuration === 'string' && /^\d+:[0-5]\d$/.test(song.spotifyDuration.trim())) {
    return song.spotifyDuration.trim();
  }
  if (typeof song.soundcloudDuration === 'string' && /^\d+:[0-5]\d$/.test(song.soundcloudDuration.trim())) {
    return song.soundcloudDuration.trim();
  }
  const analysis = song.audioAnalysis;
  if (analysis && typeof analysis === 'object') {
    if (Number.isFinite(analysis.durationSeconds) && analysis.durationSeconds > 15) {
      return formatDurationSeconds(analysis.durationSeconds);
    }
    let maxEnd = 0;
    if (Array.isArray(analysis.chords)) {
      for (const c of analysis.chords) {
        if (Number.isFinite(c?.endTime) && c.endTime > maxEnd) maxEnd = c.endTime;
      }
    }
    if (Array.isArray(analysis.sections)) {
      for (const s of analysis.sections) {
        if (Number.isFinite(s?.endTime) && s.endTime > maxEnd) maxEnd = s.endTime;
      }
    }
    if (maxEnd > 15) return formatDurationSeconds(maxEnd);
  }
  const lrcMax = extractMaxLrcSeconds(song.lrc);
  if (lrcMax > 15) {
    // Add modest outro tail since final timestamp marks the last sung line
    return formatDurationSeconds(lrcMax + 6);
  }
  return undefined;
}

// Sanitize a published song entry for public static delivery (no private takes, no inline DSP blobs)
function toPublicSongEntry(song) {
  const {
    audioAnalysis,
    takeSyncMap: _omitTakeSyncMap,
    driveFileId,
    driveFileName,
    isPrivateDemo,
    audioTakes,
    primaryAudioTakeId,
    ...rest
  } = song;

  const publicSong = { ...rest };

  // Strip local-only or private demo takes so private metadata never leaks to public JSON
  if (Array.isArray(audioTakes)) {
    const publicTakes = audioTakes
      .filter(
        (t) =>
          t &&
          !t.isPrivateDemo &&
          !t.localBlobKey &&
          !t.driveFileId &&
          typeof t.audioUrl === 'string' &&
          /^https?:\/\//i.test(t.audioUrl)
      )
      .map(({ localBlobKey, driveFileId: _df, driveFileName: _dn, isPrivateDemo: _ip, ...take }) => take);

    if (publicTakes.length > 0) {
      publicSong.audioTakes = publicTakes;
      if (primaryAudioTakeId && publicTakes.some((t) => t.id === primaryAudioTakeId)) {
        publicSong.primaryAudioTakeId = primaryAudioTakeId;
      }
    }
  }

  if (typeof publicSong.audioUrl === 'string' && publicSong.audioUrl.startsWith('gdrive://')) {
    delete publicSong.audioUrl;
  }

  if (audioAnalysis && typeof audioAnalysis === 'object') {
    publicSong.hasAudioAnalysis = true;
    if (Number.isFinite(audioAnalysis.referenceA4Hz)) {
      publicSong.referenceA4Hz = audioAnalysis.referenceA4Hz;
    }
    if (typeof audioAnalysis.analyzedAt === 'string' && audioAnalysis.analyzedAt) {
      publicSong.analysisUpdatedAt = audioAnalysis.analyzedAt;
    }
    if (typeof audioAnalysis.source === 'string' && audioAnalysis.source) {
      publicSong.analysisSource = audioAnalysis.source;
    }
  }

  const derivedDuration = deriveDurationString(song);
  if (derivedDuration && !publicSong.duration) {
    publicSong.duration = derivedDuration;
  }

  return publicSong;
}

// Generate single canonical catalog.json + lightweight public catalog.public.json + analysis/*.json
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

    // Write canonical root catalog.json (full author dataset)
    fs.writeFileSync(catalogPath, JSON.stringify(songs, null, 2) + '\n');
    console.log(`✅ Generated canonical catalog.json with ${songs.length} songs`);

    // Ensure public/ directory exists and never expose full catalog.json (drafts/private takes) in static deploys
    if (!fs.existsSync(publicDir)) {
      fs.mkdirSync(publicDir, { recursive: true });
    }
    if (fs.existsSync(publicCatalogPath)) {
      fs.rmSync(publicCatalogPath, { force: true });
    }

    // Emit minified, privacy-safe public/catalog.public.json (published + inéditas, no drafts or inline DSP)
    const publicSongs = songs.filter(
      (s) => s && (s.status === 'published' || s.status === 'private')
    );
    const publicCatalog = publicSongs.map(toPublicSongEntry);
    const publicLitePath = path.join(publicDir, 'catalog.public.json');
    fs.writeFileSync(publicLitePath, JSON.stringify(publicCatalog));

    // Emit on-demand public/analysis/<id>.json files for public songs with audioAnalysis
    const analysisDir = path.join(publicDir, 'analysis');
    if (fs.existsSync(analysisDir)) {
      fs.rmSync(analysisDir, { recursive: true, force: true });
    }
    fs.mkdirSync(analysisDir, { recursive: true });
    let analysisFilesCount = 0;
    for (const song of publicSongs) {
      if (song.id && song.audioAnalysis && typeof song.audioAnalysis === 'object') {
        const safeId = String(song.id).replace(/[^a-zA-Z0-9_-]/g, '');
        if (safeId && safeId === song.id) {
          // Never leak private takeSyncMap inside public static analysis JSONs
          const { takeSyncMap: _omitTakeSync, ...publicAnalysis } = song.audioAnalysis;
          fs.writeFileSync(
            path.join(analysisDir, `${safeId}.json`),
            JSON.stringify(publicAnalysis)
          );
          analysisFilesCount++;
        }
      }
    }

    const fullKb = Math.round(fs.statSync(catalogPath).size / 1024);
    const liteKb = Math.round(fs.statSync(publicLitePath).size / 1024);
    const derivedDurCount = publicCatalog.filter((s) => Boolean(s.duration)).length;
    console.log(
      `✅ Generated public/catalog.public.json (${publicCatalog.length} public songs [published + inéditas], ${liteKb} KB vs ${fullKb} KB full, ${derivedDurCount} with duration)`
    );
    console.log(`✅ Generated ${analysisFilesCount} on-demand analysis file(s) in public/analysis/`);

    for (const extraJson of ['albums.json', 'setlists.json']) {
      const srcPath = path.join(projectRoot, extraJson);
      if (fs.existsSync(srcPath)) {
        fs.copyFileSync(srcPath, path.join(publicDir, extraJson));
      }
    }
    console.log(`✅ Synced catalog.public.json, analysis/, albums.json, and setlists.json to public/ (catalog.json excluded from static output)`);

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
