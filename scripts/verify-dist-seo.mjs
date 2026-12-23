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

  return { ok: errors.length === 0, errors, checkedSongs, checkedAlbums };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const result = verifyDistSeo();
  if (!result.ok) {
    console.error('❌ Verificación dist SEO/privacidad fallida:');
    for (const err of result.errors) console.error('  -', err);
    process.exit(1);
  }
  console.log(`✅ Verificación dist SEO/privacidad OK: ${result.checkedSongs} canciones, ${result.checkedAlbums} álbumes y tarjetas OG PNG válidas.`);
}
