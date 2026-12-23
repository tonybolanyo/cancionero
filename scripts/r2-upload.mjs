#!/usr/bin/env node
/**
 * Helper CLI para subir maquetas/audios a Cloudflare R2 (10 GB gratis, 0 € egress)
 * usando `npx wrangler r2 object put`.
 *
 * Uso:
 *   node scripts/r2-upload.mjs ruta/al/audio.mp3 --bucket cancionero-audio --slug mi-cancion [--visibility public|private] [--dry-run]
 *
 * Imprime la URL final lista para pegar en el campo `audioUrl` / `audioTakes` de la canción.
 */

import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const MIME_BY_EXT = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm'
};

function parseArgs(argv) {
  const args = { file: null, bucket: process.env.R2_BUCKET || 'cancionero-audio', slug: '', visibility: 'public', publicBaseUrl: process.env.R2_PUBLIC_URL || '', dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--bucket' && argv[i + 1]) {
      args.bucket = argv[++i];
    } else if (a === '--slug' && argv[i + 1]) {
      args.slug = argv[++i];
    } else if (a === '--visibility' && argv[i + 1]) {
      args.visibility = argv[++i] === 'private' ? 'private' : 'public';
    } else if (a === '--public-url' && argv[i + 1]) {
      args.publicBaseUrl = argv[++i].replace(/\/+$/, '');
    } else if (a === '--dry-run') {
      args.dryRun = true;
    } else if (!a.startsWith('--') && !args.file) {
      args.file = a;
    }
  }
  return args;
}

function slugifyName(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'audio';
}

export function buildR2ObjectKey({ filePath, slug, visibility = 'public' }) {
  const ext = path.extname(filePath).toLowerCase() || '.mp3';
  const base = slug ? slugifyName(slug) : slugifyName(path.basename(filePath, ext));
  const prefix = visibility === 'private' ? 'private' : 'public';
  return `${prefix}/${base}${ext}`;
}

export function buildR2PlaybackUrl({ objectKey, publicBaseUrl }) {
  if (publicBaseUrl) {
    return `${publicBaseUrl.replace(/\/+$/, '')}/${objectKey}`;
  }
  return `/api/media/${objectKey}`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file) {
    console.error('Uso: node scripts/r2-upload.mjs <archivo> [--bucket cancionero-audio] [--slug nombre] [--visibility public|private] [--public-url https://...] [--dry-run]');
    process.exit(1);
  }

  const resolvedFile = path.resolve(args.file);
  if (!fs.existsSync(resolvedFile)) {
    console.error(`Archivo no encontrado: ${resolvedFile}`);
    process.exit(1);
  }

  const ext = path.extname(resolvedFile).toLowerCase();
  const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
  const objectKey = buildR2ObjectKey({ filePath: resolvedFile, slug: args.slug, visibility: args.visibility });
  const playbackUrl = buildR2PlaybackUrl({ objectKey, publicBaseUrl: args.publicBaseUrl });

  const wranglerArgs = [
    'wrangler',
    'r2',
    'object',
    'put',
    `${args.bucket}/${objectKey}`,
    '--file',
    resolvedFile,
    '--content-type',
    contentType,
    '--remote'
  ];

  console.log(`Bucket:       ${args.bucket}`);
  console.log(`Clave R2:     ${objectKey}`);
  console.log(`Content-Type: ${contentType}`);
  console.log(`URL audioUrl: ${playbackUrl}`);

  if (args.dryRun) {
    console.log(`[dry-run] npx ${wranglerArgs.join(' ')}`);
    return;
  }

  const result = spawnSync('npx', wranglerArgs, { stdio: 'inherit' });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }

  console.log(`\nSubida completada. Pega esta URL en "audioUrl" o en una toma de "audioTakes":\n  ${playbackUrl}`);
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isCli) {
  main();
}
