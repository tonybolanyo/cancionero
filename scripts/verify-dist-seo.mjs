#!/usr/bin/env node
/**
 * Verifica que el build en dist/ cumpla garantías de privacidad y SEO/OpenGraph:
 * - No existe dist/catalog.json ni public/catalog.json
 * - Existen dist/og/default.png y tarjetas PNG (> 5 KB) para cada canción publicada y álbum
 * - Cada HTML prerenderizado contiene og:image, twitter:card=summary_large_image y rel="canonical"
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');
const publicDir = path.join(projectRoot, 'public');

export function verifyDistSeo() {
  const errors = [];

  if (fs.existsSync(path.join(distDir, 'catalog.json'))) {
    errors.push('dist/catalog.json no debe existir en el despliegue estático.');
  }
  if (fs.existsSync(path.join(publicDir, 'catalog.json'))) {
    errors.push('public/catalog.json no debe existir en el directorio público.');
  }

  // Verify no asset in dist/ exceeds Cloudflare Workers' 25 MiB per-file limit
  const MAX_DIST_FILE_BYTES = 24 * 1024 * 1024;
  const walkDist = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkDist(fullPath);
      } else {
        const size = fs.statSync(fullPath).size;
        if (size > MAX_DIST_FILE_BYTES) {
          errors.push(`Asset supera el límite de 24 MiB (Cloudflare Workers 25 MiB): ${path.relative(distDir, fullPath)} (${(size / 1024 / 1024).toFixed(1)} MiB)`);
        }
      }
    }
  };
  if (fs.existsSync(distDir)) {
    walkDist(distDir);
  }

  // Cloudflare Workers Static Assets rejects /* /index.html 200 as an infinite loop (code 100324)
  // because SPA fallback is already handled via not_found_handling = "single-page-application" in wrangler.toml.
  const distRedirectsPath = path.join(distDir, '_redirects');
  if (fs.existsSync(distRedirectsPath)) {
    const lines = fs.readFileSync(distRedirectsPath, 'utf-8').split(/\r?\n/);
    const hasSpaCatchAll = lines.some((line) => {
      const trimmed = line.trim();
      return trimmed && !trimmed.startsWith('#') && /^\/\*\s+\/index\.html\s+200\b/.test(trimmed);
    });
    if (hasSpaCatchAll) {
      errors.push('dist/_redirects contiene "/* /index.html 200", incompatible con Cloudflare Workers Static Assets (error 100324). Usa not_found_handling = "single-page-application" en wrangler.toml.');
    }
  }

  const defaultOg = path.join(distDir, 'og', 'default.png');
  if (!fs.existsSync(defaultOg) || fs.statSync(defaultOg).size < 5000) {
    errors.push('dist/og/default.png falta o es demasiado pequeño.');
  }

  const pubCatalogPath = path.join(distDir, 'catalog.public.json');
  const songs = fs.existsSync(pubCatalogPath) ? JSON.parse(fs.readFileSync(pubCatalogPath, 'utf-8')) : [];
  const albumsPath = path.join(distDir, 'albums.json');
  const albums = fs.existsSync(albumsPath) ? JSON.parse(fs.readFileSync(albumsPath, 'utf-8')) : [];

  let checkedSongs = 0;
  for (const song of songs) {
    const ogPath = path.join(distDir, 'og', 'songs', `${song.id}.png`);
    if (!fs.existsSync(ogPath) || fs.statSync(ogPath).size < 5000) {
      errors.push(`OG PNG inválida o ausente para canción: ${song.id}`);
      continue;
    }
    const htmlPath = path.join(distDir, 'cancion', song.id, 'index.html');
    if (!fs.existsSync(htmlPath)) {
      errors.push(`HTML prerenderizado ausente para canción: ${song.id}`);
      continue;
    }
    const html = fs.readFileSync(htmlPath, 'utf-8');
    if (!html.includes(`og/songs/${encodeURIComponent(song.id)}.png`)) {
      errors.push(`og:image no coincide en HTML de canción: ${song.id}`);
    }
    if (!html.includes('summary_large_image')) {
      errors.push(`twitter:card=summary_large_image ausente en HTML de canción: ${song.id}`);
    }
    if (!html.includes('rel="canonical"')) {
      errors.push(`rel="canonical" ausente en HTML de canción: ${song.id}`);
    }
    checkedSongs += 1;
  }

  let checkedAlbums = 0;
  for (const album of albums) {
    const ogPath = path.join(distDir, 'og', 'albums', `${album.id}.png`);
    if (!fs.existsSync(ogPath) || fs.statSync(ogPath).size < 5000) {
      errors.push(`OG PNG inválida o ausente para álbum: ${album.id}`);
      continue;
    }
    const htmlPath = path.join(distDir, 'album', album.id, 'index.html');
    if (!fs.existsSync(htmlPath)) {
      errors.push(`HTML prerenderizado ausente para álbum: ${album.id}`);
      continue;
    }
    const html = fs.readFileSync(htmlPath, 'utf-8');
    if (!html.includes(`og/albums/${encodeURIComponent(album.id)}.png`)) {
      errors.push(`og:image no coincide en HTML de álbum: ${album.id}`);
    }
    checkedAlbums += 1;
  }

  let checkedDiagrams = 0;
  const manifestPath = path.join(projectRoot, 'src', 'lib', 'docs', 'mermaidManifest.json');
  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    const entries = Object.values(manifest?.diagrams || {});
    for (const entry of entries) {
      for (const theme of ['light', 'dark']) {
        const themeAssets = entry?.themes?.[theme];
        if (!themeAssets) {
          errors.push(`Faltan assets de tema "${theme}" para diagrama: ${entry?.id}`);
          continue;
        }
        const relFiles = [
          themeAssets.svg,
          ...Object.values(themeAssets.webp || {}),
          ...Object.values(themeAssets.png || {})
        ].filter(Boolean);
        for (const rel of relFiles) {
          const full = path.join(distDir, rel);
          if (!fs.existsSync(full) || fs.statSync(full).size < 100) {
            errors.push(`Imagen de diagrama ausente o vacía en dist/: ${rel}`);
          }
        }
      }
      checkedDiagrams += 1;
    }
  }

  return { ok: errors.length === 0, errors, checkedSongs, checkedAlbums, checkedDiagrams };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const result = verifyDistSeo();
  if (!result.ok) {
    console.error('❌ Verificación dist SEO/privacidad fallida:');
    for (const err of result.errors) console.error('  -', err);
    process.exit(1);
  }
  console.log(`✅ Verificación dist SEO/privacidad OK: ${result.checkedSongs} canciones, ${result.checkedAlbums} álbumes, ${result.checkedDiagrams} diagramas Mermaid pre-renderizados y tarjetas OG PNG válidas.`);
}
