#!/usr/bin/env node
/**
 * Script para generar sitemap.xml de canciones, álbumes y vistas públicas
 * Lee los archivos markdown en /songs y /albums.json y genera URLs limpias
 * Se ejecuta durante el build
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const songsDir = path.join(projectRoot, 'songs');
const albumsFile = path.join(projectRoot, 'albums.json');
const distDir = path.join(projectRoot, 'dist');
const domain = process.env.DOMAIN || 'tonygb.com';
const basePath = '/cancionero';

console.log(`🎵 Generando sitemap de canciones y páginas limpias...`);
console.log(`   Dominio: ${domain}`);
console.log(`   Base path: ${basePath}`);

if (!fs.existsSync(distDir)) {
  fs.mkdirSync(distDir, { recursive: true });
}

function sanitizeUrl(url) {
  try {
    new URL(url);
    return url;
  } catch {
    console.warn(`⚠️  URL inválida ignorada: ${url}`);
    return null;
  }
}

function extractMetadata(content) {
  const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/);
  if (!frontmatterMatch) return null;

  const frontmatter = frontmatterMatch[1];
  const metadata = {};

  frontmatter.split('\n').forEach((line) => {
    if (!line.trim()) return;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) return;
    const key = line.slice(0, colonIdx).trim();
    let value = line.slice(colonIdx + 1).trim();
    value = value.replace(/^["']|["']$/g, '');
    metadata[key] = value;
  });

  return metadata;
}

function getSongs() {
  const songs = [];
  if (!fs.existsSync(songsDir)) {
    console.warn(`⚠️  Directorio de canciones no encontrado: ${songsDir}`);
    return songs;
  }

  for (const file of fs.readdirSync(songsDir)) {
    if (!file.endsWith('.md')) continue;
    const filePath = path.join(songsDir, file);
    const content = fs.readFileSync(filePath, 'utf-8');
    const metadata = extractMetadata(content);
    if (!metadata || metadata.status !== 'published') continue;

    const id = metadata.id || file.replace('.md', '');
    const safeId = encodeURIComponent(id.toLowerCase().replace(/\s+/g, '-'));
    const lastmod = metadata.updatedAt
      ? new Date(metadata.updatedAt).toISOString().split('T')[0]
      : new Date(fs.statSync(filePath).mtime).toISOString().split('T')[0];

    const url = `https://${domain}${basePath}/cancion/${safeId}`;
    if (!sanitizeUrl(url)) continue;

    songs.push({
      id,
      title: metadata.title || id,
      url,
      lastmod,
      priority: 0.8,
      changefreq: 'monthly'
    });
  }

  return songs;
}

function getAlbums() {
  if (!fs.existsSync(albumsFile)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(albumsFile, 'utf-8'));
    if (!Array.isArray(parsed)) return [];
    const today = new Date().toISOString().split('T')[0];
    return parsed
      .filter((a) => a && a.id)
      .map((album) => {
        const safeId = encodeURIComponent(String(album.id));
        const url = `https://${domain}${basePath}/album/${safeId}`;
        return {
          id: album.id,
          url,
          lastmod: album.updatedAt ? String(album.updatedAt).split('T')[0] : today,
          priority: 0.8,
          changefreq: 'monthly'
        };
      })
      .filter((a) => sanitizeUrl(a.url));
  } catch {
    return [];
  }
}

function generateSitemap(songs, albums) {
  const today = new Date().toISOString().split('T')[0];
  const staticPages = [
    { url: `https://${domain}${basePath}/`, lastmod: today, priority: 0.95, changefreq: 'weekly' },
    { url: `https://${domain}${basePath}/albumes`, lastmod: today, priority: 0.85, changefreq: 'weekly' },
    { url: `https://${domain}${basePath}/cancionero-atril`, lastmod: today, priority: 0.75, changefreq: 'monthly' },
    { url: `https://${domain}${basePath}/analizador-audio`, lastmod: today, priority: 0.75, changefreq: 'monthly' },
    { url: `https://${domain}${basePath}/diccionario-acordes`, lastmod: today, priority: 0.75, changefreq: 'monthly' },
    { url: `https://${domain}${basePath}/diccionario-escalas`, lastmod: today, priority: 0.75, changefreq: 'monthly' },
    { url: `https://${domain}${basePath}/acerca-de`, lastmod: today, priority: 0.7, changefreq: 'monthly' }
  ];

  const allUrls = [...staticPages, ...albums, ...songs];
  let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
`;

  for (const entry of allUrls) {
    if (!sanitizeUrl(entry.url)) continue;
    xml += `  <url>
    <loc>${entry.url}</loc>
    <lastmod>${entry.lastmod}</lastmod>
    <priority>${entry.priority}</priority>
    <changefreq>${entry.changefreq}</changefreq>
  </url>
`;
  }

  xml += `</urlset>`;
  return { xml, count: allUrls.length };
}

try {
  const songs = getSongs();
  const albums = getAlbums();
  const { xml, count } = generateSitemap(songs, albums);

  const cancioneroDir = path.join(distDir, 'cancionero');
  if (!fs.existsSync(cancioneroDir)) {
    fs.mkdirSync(cancioneroDir, { recursive: true });
  }

  fs.writeFileSync(path.join(cancioneroDir, 'sitemap.xml'), xml);
  console.log(`✅ sitemap.xml generado en /cancionero/ (${count} URLs limpias válidas: ${songs.length} canciones, ${albums.length} álbumes)`);
} catch (error) {
  console.error(`❌ Error generando sitemap:`, error.message);
  process.exit(1);
}
