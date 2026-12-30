#!/usr/bin/env node
/**
 * Script para generar sitemap.xml de canciones, álbumes y vistas públicas
 * Lee las canciones publicadas desde catalog.json y los álbumes desde albums.json
 * y genera dist/sitemap.xml con URLs limpias con barra final (/) para GitHub Pages.
 * Se ejecuta durante el build.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadFundamentosDocs } from './lib/fundamentosDocs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const catalogFile = path.join(projectRoot, 'catalog.json');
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

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatLastMod(rawDate, fallback) {
  if (!rawDate) return fallback;
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toISOString().split('T')[0];
}

function getSongs() {
  if (!fs.existsSync(catalogFile)) {
    console.warn(`⚠️  Catálogo no encontrado: ${catalogFile}`);
    return [];
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(catalogFile, 'utf-8'));
    if (!Array.isArray(parsed)) return [];
    const today = new Date().toISOString().split('T')[0];

    return parsed
      .filter((song) => song && song.id && (song.status === 'published' || song.status === 'private'))
      .map((song) => {
        const safeId = encodeURIComponent(String(song.id));
        const url = `https://${domain}${basePath}/cancion/${safeId}/`;
        return {
          id: song.id,
          title: song.title || song.id,
          url,
          lastmod: formatLastMod(song.updatedAt, today),
          priority: 0.8,
          changefreq: 'monthly'
        };
      })
      .filter((s) => sanitizeUrl(s.url));
  } catch (error) {
    console.warn(`⚠️  Error leyendo catalog.json: ${error.message}`);
    return [];
  }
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
        const url = `https://${domain}${basePath}/album/${safeId}/`;
        return {
          id: album.id,
          url,
          lastmod: formatLastMod(album.updatedAt, today),
          priority: 0.8,
          changefreq: 'monthly'
        };
      })
      .filter((a) => sanitizeUrl(a.url));
  } catch {
    return [];
  }
}

function getDocsEntries() {
  const siteUrl = `https://${domain}${basePath}`;
  const docs = loadFundamentosDocs({ projectRoot, siteUrl, basePath });
  return docs
    .map((doc) => ({
      url: doc.canonicalUrl,
      lastmod: doc.lastmod,
      priority: doc.slug ? 0.78 : 0.85,
      changefreq: 'monthly',
      images: (doc.diagrams || []).map((d) => {
        const bestWidth = d.widths?.includes(1200)
          ? 1200
          : d.widths?.[d.widths.length - 1];
        const relImg =
          (bestWidth && d.themes?.light?.png?.[String(bestWidth)]) ||
          d.themes?.light?.svg;
        return relImg
          ? {
              loc: `${siteUrl}/${relImg}`,
              title: d.title,
              caption: d.alt
            }
          : null;
      }).filter(Boolean)
    }))
    .filter((entry) => sanitizeUrl(entry.url));
}

function generateSitemap(songs, albums, docsPages) {
  const today = new Date().toISOString().split('T')[0];
  const staticPages = [
    { url: `https://${domain}${basePath}/`, lastmod: today, priority: 0.95, changefreq: 'weekly' },
    { url: `https://${domain}${basePath}/albumes/`, lastmod: today, priority: 0.85, changefreq: 'weekly' },
    { url: `https://${domain}${basePath}/cancionero-atril/`, lastmod: today, priority: 0.75, changefreq: 'monthly' },
    { url: `https://${domain}${basePath}/diccionario-acordes/`, lastmod: today, priority: 0.75, changefreq: 'monthly' },
    { url: `https://${domain}${basePath}/diccionario-escalas/`, lastmod: today, priority: 0.75, changefreq: 'monthly' },
    { url: `https://${domain}${basePath}/acerca-de/`, lastmod: today, priority: 0.7, changefreq: 'monthly' }
  ];

  const allUrls = [...staticPages, ...docsPages, ...albums, ...songs];
  let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
`;

  let validCount = 0;
  for (const entry of allUrls) {
    if (!sanitizeUrl(entry.url)) continue;
    validCount++;
    const imagesXml = Array.isArray(entry.images) && entry.images.length > 0
      ? entry.images
          .map(
            (img) => `    <image:image>
      <image:loc>${escapeXml(img.loc)}</image:loc>
      <image:title>${escapeXml(img.title)}</image:title>
      <image:caption>${escapeXml(img.caption)}</image:caption>
    </image:image>\n`
          )
          .join('')
      : '';
    xml += `  <url>
    <loc>${escapeXml(entry.url)}</loc>
    <lastmod>${entry.lastmod}</lastmod>
    <priority>${entry.priority}</priority>
    <changefreq>${entry.changefreq}</changefreq>
${imagesXml}  </url>
`;
  }

  xml += `</urlset>`;
  return { xml, count: validCount };
}

try {
  const songs = getSongs();
  const albums = getAlbums();
  const docsPages = getDocsEntries();
  const { xml, count } = generateSitemap(songs, albums, docsPages);

  fs.writeFileSync(path.join(distDir, 'sitemap.xml'), xml);
  console.log(`✅ sitemap.xml generado en dist/sitemap.xml (${count} URLs limpias válidas: ${songs.length} canciones, ${albums.length} álbumes, ${docsPages.length} páginas de documentación)`);
} catch (error) {
  console.error(`❌ Error generando sitemap:`, error.message);
  process.exit(1);
}
