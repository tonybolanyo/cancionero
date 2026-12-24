#!/usr/bin/env node
/**
 * Genera tarjetas OpenGraph PNG (1200x630) automáticamente para:
 * - dist/og/default.png
 * - dist/og/albums/<id>.png
 * - dist/og/songs/<id>.png (SOLO canciones publicadas)
 *
 * Usa `sharp` (ya instalado en package.json) a partir de plantillas SVG limpias.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');
const ogDir = path.join(distDir, 'og');
const configPath = path.join(projectRoot, 'cancionero.config.json');
const catalogPath = path.join(projectRoot, 'catalog.json');
const albumsPath = path.join(projectRoot, 'albums.json');

function loadConfig() {
  const defaults = {
    site: { name: 'Cancionero de versos perdidos', subtitle: 'Canciones de autor, letras íntimas y poesía acústica' },
    author: { fullName: 'Tony García Bernal' },
    features: { ogImages: true },
    theme: {
      ogBackground: '#141210',
      ogSurface: '#211c17',
      ogAccent: '#d97706',
      ogText: '#faf5ef',
      ogMuted: '#a8a095'
    }
  };
  if (!fs.existsSync(configPath)) return defaults;
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    return {
      site: { ...defaults.site, ...(parsed.site || {}) },
      author: { ...defaults.author, ...(parsed.author || {}) },
      features: { ...defaults.features, ...(parsed.features || {}) },
      theme: { ...defaults.theme, ...(parsed.theme || {}) }
    };
  } catch {
    return defaults;
  }
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapLines(text, maxChars = 34, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length + 1) {
    lines[maxLines - 1] = lines[maxLines - 1].replace(/[.,;:!?-]*$/, '') + '…';
  }
  return lines;
}

export function buildOgSvg({ eyebrow, title, subtitle, footer, theme }) {
  const titleLines = wrapLines(title, 30, 2);
  const titleFontSize = titleLines.length > 1 ? 60 : 68;
  const titleStartY = titleLines.length > 1 ? 268 : 300;
  const subtitleLines = wrapLines(subtitle, 60, 2);

  const titleTspans = titleLines
    .map((line, idx) => `<tspan x="92" dy="${idx === 0 ? 0 : titleFontSize * 1.15}">${escapeXml(line)}</tspan>`)
    .join('');

  const subtitleTspans = subtitleLines
    .map((line, idx) => `<tspan x="92" dy="${idx === 0 ? 0 : 38}">${escapeXml(line)}</tspan>`)
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escapeXml(theme.ogBackground)}" />
      <stop offset="100%" stop-color="${escapeXml(theme.ogSurface)}" />
    </linearGradient>
    <radialGradient id="glow" cx="85%" cy="18%" r="55%">
      <stop offset="0%" stop-color="${escapeXml(theme.ogAccent)}" stop-opacity="0.24" />
      <stop offset="100%" stop-color="${escapeXml(theme.ogAccent)}" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)" />
  <rect width="1200" height="630" fill="url(#glow)" />
  <rect x="44" y="44" width="1112" height="542" rx="28" fill="none" stroke="${escapeXml(theme.ogAccent)}" stroke-opacity="0.32" stroke-width="2" />
  <circle cx="1050" cy="470" r="145" fill="none" stroke="${escapeXml(theme.ogAccent)}" stroke-opacity="0.12" stroke-width="18" />
  <circle cx="1050" cy="470" r="95" fill="none" stroke="${escapeXml(theme.ogAccent)}" stroke-opacity="0.12" stroke-width="2" />
  <circle cx="1050" cy="470" r="24" fill="${escapeXml(theme.ogAccent)}" fill-opacity="0.28" />
  <text x="92" y="148" fill="${escapeXml(theme.ogAccent)}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="22" font-weight="700" letter-spacing="3">${escapeXml(String(eyebrow || '').toUpperCase())}</text>
  <text x="92" y="${titleStartY}" fill="${escapeXml(theme.ogText)}" font-family="Georgia, 'Times New Roman', serif" font-size="${titleFontSize}" font-weight="700">${titleTspans}</text>
  <text x="92" y="${titleStartY + (titleLines.length > 1 ? 140 : 88)}" fill="${escapeXml(theme.ogMuted)}" font-family="system-ui, -apple-system, sans-serif" font-size="28">${subtitleTspans}</text>
  <line x1="92" y1="504" x2="480" y2="504" stroke="${escapeXml(theme.ogAccent)}" stroke-opacity="0.55" stroke-width="2" />
  <text x="92" y="544" fill="${escapeXml(theme.ogMuted)}" font-family="system-ui, -apple-system, sans-serif" font-size="22">${escapeXml(footer)}</text>
</svg>`;
}

export async function generateOgImages() {
  const config = loadConfig();
  if (config.features?.ogImages === false) {
    console.log('ℹ️  Generación de imágenes OpenGraph desactivada en cancionero.config.json.');
    return { count: 0 };
  }
  if (!fs.existsSync(distDir)) {
    console.warn('⚠️  dist/ no encontrado; se omite la generación de imágenes OpenGraph.');
    return { count: 0 };
  }

  let sharp;
  try {
    sharp = (await import('sharp')).default;
  } catch {
    console.warn('⚠️  sharp no disponible; se omite la generación de imágenes OpenGraph PNG.');
    return { count: 0 };
  }

  fs.mkdirSync(path.join(ogDir, 'songs'), { recursive: true });
  fs.mkdirSync(path.join(ogDir, 'albums'), { recursive: true });

  const renderCard = async (outPath, spec) => {
    const svg = buildOgSvg({ ...spec, theme: config.theme });
    await sharp(Buffer.from(svg)).png({ quality: 88, compressionLevel: 9 }).toFile(outPath);
  };

  let count = 0;

  // 1. Default site card
  await renderCard(path.join(ogDir, 'default.png'), {
    eyebrow: config.author.fullName,
    title: config.site.name,
    subtitle: config.site.subtitle,
    footer: `${config.site.name} · Acordes, letras y repertorio`
  });
  count += 1;

  // 2. Albums
  const albums = fs.existsSync(albumsPath) ? JSON.parse(fs.readFileSync(albumsPath, 'utf-8')) : [];
  for (const album of Array.isArray(albums) ? albums : []) {
    if (!album || !album.id) continue;
    const trackCount = Array.isArray(album.tracks) ? album.tracks.length : 0;
    const meta = [
      album.year ? String(album.year) : '',
      trackCount > 0 ? `${trackCount} canciones` : ''
    ]
      .filter(Boolean)
      .join(' · ');
    await renderCard(path.join(ogDir, 'albums', `${album.id}.png`), {
      eyebrow: `Álbum · ${album.artist || config.author.fullName}`,
      title: album.title,
      subtitle: meta || album.notes || config.site.subtitle,
      footer: config.site.name
    });
    count += 1;
  }

  // 3. Public songs ONLY (published + inéditas; never drafts)
  const songs = fs.existsSync(catalogPath) ? JSON.parse(fs.readFileSync(catalogPath, 'utf-8')) : [];
  for (const song of Array.isArray(songs) ? songs : []) {
    if (!song || !song.id || (song.status !== 'published' && song.status !== 'private')) continue;
    const meta = [
      song.genre || '',
      song.key ? `Tono ${song.key}` : '',
      song.tempo ? `${song.tempo} BPM` : '',
      song.year ? String(song.year) : ''
    ]
      .filter(Boolean)
      .join(' · ');
    await renderCard(path.join(ogDir, 'songs', `${song.id}.png`), {
      eyebrow: `Canción · ${config.author.fullName}`,
      title: song.title,
      subtitle: meta || config.site.subtitle,
      footer: config.site.name
    });
    count += 1;
  }

  console.log(`✅ OpenGraph PNG generadas: ${count} tarjetas (1200x630) en dist/og/`);
  return { count };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await generateOgImages();
}
