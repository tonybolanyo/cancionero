#!/usr/bin/env node
/**
 * Genera docs/content/METADATA_GAPS.md con la lista accionable de canciones
 * publicadas a las que les faltan metadatos editoriales (duración, notas, LRC
 * o enlaces de streaming) para poder completarlos incluso desde el móvil.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const publicCatalogPath = path.join(projectRoot, 'public', 'catalog.public.json');
const outPath = path.join(projectRoot, 'docs', 'content', 'METADATA_GAPS.md');

function generateReport() {
  if (!fs.existsSync(publicCatalogPath)) {
    console.warn('⚠️  public/catalog.public.json no encontrado. Ejecuta npm run generate-catalog primero.');
    return;
  }

  const songs = JSON.parse(fs.readFileSync(publicCatalogPath, 'utf-8'));
  const sorted = [...songs].sort((a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }));

  const missingDuration = sorted.filter((s) => !s.duration);
  const missingNotes = sorted.filter((s) => !s.notes || !String(s.notes).trim());
  const missingLrc = sorted.filter((s) => !s.lrc || !String(s.lrc).trim());
  const missingStreaming = sorted.filter(
    (s) => !s.spotifyUrl && !s.youtubeUrl && !s.appleMusicUrl && !s.soundcloudUrl
  );
  const missingYoutube = sorted.filter((s) => !s.youtubeUrl);

  const pct = (part) => (sorted.length > 0 ? `${Math.round(((sorted.length - part) / sorted.length) * 100)}%` : '0%');

  const lines = [
    '# Auditoría de metadatos editoriales (canciones publicadas)',
    '',
    `Generado automáticamente sobre **${sorted.length} canciones publicadas** (\`public/catalog.public.json\`).`,
    '',
    '## Resumen de cobertura',
    '',
    '| Campo | Completado | Pendiente |',
    '| --- | ---: | ---: |',
    `| Duración (\`duration\`) | ${sorted.length - missingDuration.length} (${pct(missingDuration.length)}) | ${missingDuration.length} |`,
    `| Notas / descripción (\`notes\`) | ${sorted.length - missingNotes.length} (${pct(missingNotes.length)}) | ${missingNotes.length} |`,
    `| Letra sincronizada (\`lrc\`) | ${sorted.length - missingLrc.length} (${pct(missingLrc.length)}) | ${missingLrc.length} |`,
    `| Algún enlace de streaming | ${sorted.length - missingStreaming.length} (${pct(missingStreaming.length)}) | ${missingStreaming.length} |`,
    `| Enlace de YouTube (\`youtubeUrl\`) | ${sorted.length - missingYoutube.length} (${pct(missingYoutube.length)}) | ${missingYoutube.length} |`,
    '',
    '> **Desde el móvil:** puedes editar cualquiera de estos archivos en la app de GitHub (`songs/<id>.md`) o desde el Taller de Autor en la web.',
    '',
    '## Prioridad 1 — Sin notas / descripción SEO',
    '',
    ...(missingNotes.length > 0
      ? missingNotes.map((s) => `- [ ] **${s.title}** (\`songs/${s.id}.md\`)`)
      : ['- Todo completo.']),
    '',
    '## Prioridad 2 — Sin duración calculable ni declarada',
    '',
    ...(missingDuration.length > 0
      ? missingDuration.map((s) => `- [ ] **${s.title}** (\`songs/${s.id}.md\`)`)
      : ['- Todo completo.']),
    '',
    '## Prioridad 3 — Sin letra sincronizada (LRC)',
    '',
    ...(missingLrc.length > 0
      ? missingLrc.map((s) => `- [ ] **${s.title}** (\`songs/${s.id}.md\`)`)
      : ['- Todo completo.']),
    '',
    '## Prioridad 4 — Sin ningún enlace de streaming (Spotify / YouTube / Apple / SoundCloud)',
    '',
    ...(missingStreaming.length > 0
      ? missingStreaming.map((s) => `- [ ] **${s.title}** (\`songs/${s.id}.md\`)`)
      : ['- Todo completo.']),
    ''
  ];

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, lines.join('\n'), 'utf-8');
  console.log(`✅ Informe generado en docs/content/METADATA_GAPS.md (${sorted.length} publicadas).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  generateReport();
}
