#!/usr/bin/env node
/**
 * Generates dist/feed.xml (RSS 2.0) with published songs and albums.
 * Zero backend cost: rebuilt automatically during npm run build.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const publicLiteFile = path.join(projectRoot, 'public', 'catalog.public.json');
const catalogFile = path.join(projectRoot, 'catalog.json');
const albumsFile = path.join(projectRoot, 'albums.json');
const metadataFile = path.join(projectRoot, 'metadata.json');
const distDir = path.join(projectRoot, 'dist');

const domain = process.env.DOMAIN || 'tonygb.com';
const rawBase = process.env.VITE_BASE_URL || '/cancionero/';
const normalizedBase = rawBase.startsWith('/') ? rawBase : `/${rawBase}`;
const basePath = normalizedBase.endsWith('/') ? normalizedBase : `${normalizedBase}/`;
const siteUrl = `https://${domain}${basePath}`;

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeRfc822(dateLike, fallbackYear) {
  if (dateLike) {
    const parsed = new Date(dateLike);
    if (!Number.isNaN(parsed.getTime())) return parsed.toUTCString();
  }
  if (Number.isFinite(Number(fallbackYear)) && Number(fallbackYear) > 1990) {
    return new Date(`${Number(fallbackYear)}-01-01T12:00:00Z`).toUTCString();
  }
  return new Date().toUTCString();
}

function stripChordBrackets(lyrics) {
  if (typeof lyrics !== 'string') return '';
  return lyrics
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
    .slice(0, 3)
    .map((l) => l.replace(/\[[^\]]+\]/g, '').trim())
    .filter(Boolean)
    .join(' / ');
}

function generateFeed() {
  if (!fs.existsSync(distDir)) {
    fs.mkdirSync(distDir, { recursive: true });
  }

  let siteName = 'Cancionero de versos perdidos';
  let siteDesc = 'Canciones propias, letras íntimas y poesía acústica.';
  if (fs.existsSync(metadataFile)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metadataFile, 'utf-8'));
      if (meta.name) siteName = meta.name;
      if (meta.description) siteDesc = meta.description;
    } catch {
      // use defaults
    }
  }

  let songs = [];
  const sourcePath = fs.existsSync(publicLiteFile) ? publicLiteFile : catalogFile;
  if (fs.existsSync(sourcePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(sourcePath, 'utf-8'));
      songs = Array.isArray(parsed)
        ? parsed.filter((s) => s && s.id && (s.status === 'published' || s.status === 'private'))
        : [];
    } catch {
      songs = [];
    }
  }

  let albums = [];
  if (fs.existsSync(albumsFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(albumsFile, 'utf-8'));
      albums = Array.isArray(parsed) ? parsed.filter((a) => a && a.id) : [];
    } catch {
      albums = [];
    }
  }

  const items = [];

  for (const album of albums) {
    const link = `${siteUrl}album/${encodeURIComponent(String(album.id))}/`;
    const dateVal = album.releaseDate || album.updatedAt || album.createdAt;
    const timestamp = Date.parse(dateVal || '') || (album.year ? Date.UTC(album.year, 0, 1) : 0);
    items.push({
      timestamp,
      xml: `    <item>
      <title>${escapeXml(`Álbum: ${album.title || album.id}`)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(link)}</guid>
      <category>Álbum</category>
      <pubDate>${escapeXml(safeRfc822(dateVal, album.year))}</pubDate>
      <description>${escapeXml(album.description || `Nuevo álbum "${album.title || album.id}" en ${siteName}.`)}</description>
    </item>`
    });
  }

  for (const song of songs) {
    const link = `${siteUrl}cancion/${encodeURIComponent(String(song.id))}/`;
    const dateVal = song.updatedAt || song.createdAt;
    const timestamp = Date.parse(dateVal || '') || (song.year ? Date.UTC(song.year, Math.max(0, (song.month || 1) - 1), 1) : 0);
    const metaParts = [
      song.genre,
      song.key ? `Tono ${song.key}` : '',
      song.tempo ? `${song.tempo} BPM` : '',
      song.duration || ''
    ].filter(Boolean);
    const excerpt = stripChordBrackets(song.lyrics);
    const description = [metaParts.join(' · '), excerpt].filter(Boolean).join(' — ');
    items.push({
      timestamp,
      xml: `    <item>
      <title>${escapeXml(song.title || song.id)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(link)}</guid>
      <category>${escapeXml(song.genre || 'Canción')}</category>
      <pubDate>${escapeXml(safeRfc822(dateVal, song.year))}</pubDate>
      <description>${escapeXml(description || `Letra y acordes de ${song.title || song.id}.`)}</description>
    </item>`
    });
  }

  items.sort((a, b) => b.timestamp - a.timestamp);
  const feedItems = items.slice(0, 60).map((i) => i.xml).join('\n');
  const feedUrl = `${siteUrl}feed.xml`;

  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(siteName)}</title>
    <link>${escapeXml(siteUrl)}</link>
    <description>${escapeXml(siteDesc)}</description>
    <language>es</language>
    <lastBuildDate>${escapeXml(new Date().toUTCString())}</lastBuildDate>
    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />
${feedItems}
  </channel>
</rss>
`;

  const outPath = path.join(distDir, 'feed.xml');
  fs.writeFileSync(outPath, rssXml, 'utf-8');
  console.log(`✅ Generated dist/feed.xml with ${Math.min(items.length, 60)} entries`);
}

generateFeed();
