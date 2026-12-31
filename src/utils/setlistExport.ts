import JSZip from 'jszip';
import type { SetlistSongOverride, Song } from '../types/song';
import { AccidentalPreference, transposeChord } from './markdownParser';
import { stripChordsFromText } from '../lib/lyrics/parseLrc';
import { songToChordPro } from '../lib/music/chordPro';
import {
  SongbookExportOptions,
  buildSongbookPdfDocument
} from './songbookPdf';
import {
  formatSongDurationSeconds,
  resolveSongDurationSeconds
} from './songDuration';

export interface SetlistExportOptions {
  setlistName: string;
  cuesBySongId?: Record<string, string>;
  overridesBySongId?: Record<string, SetlistSongOverride>;
  accidentalPreference?: AccidentalPreference;
  songbookOptions?: SongbookExportOptions;
}

function escapeCsvCell(value: string | number | undefined): string {
  const raw = String(value ?? '');
  const str = typeof value === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeFilename(input: string): string {
  return (
    input
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'repertorio'
  );
}

function formatCumulativeMinutes(totalSeconds: number): string {
  const rounded = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export async function buildSetlistZipBlob(
  songs: Song[],
  options: SetlistExportOptions
): Promise<Blob> {
  const zip = new JSZip();
  const safeSetlistName = sanitizeFilename(options.setlistName);
  const cues = options.cuesBySongId || {};
  const overrides = options.overridesBySongId || {};
  const pref = options.accidentalPreference ?? 'sharps';

  const chordProFolder = zip.folder('chordpro');
  const lyricsFolder = zip.folder('letras');

  const csvRows: string[] = [
    ['Orden', 'ID', 'Titulo', 'Tono', 'Cejilla', 'BPM', 'Duracion', 'Acumulado', 'Aviso'].join(',')
  ];

  const jsonItems: Array<Record<string, unknown>> = [];
  let cumulativeSec = 0;

  songs.forEach((song, idx) => {
    const orderNum = String(idx + 1).padStart(2, '0');
    const override = overrides[song.id];
    const semitones = override?.semitones ?? 0;
    const capoFret = override?.capoFret ?? 0;
    const cue = (cues[song.id] || '').trim();
    const effectiveKey = transposeChord(song.key || 'Am', semitones, pref);
    const durSec = resolveSongDurationSeconds(song) ?? 210;
    const durLabel = formatSongDurationSeconds(durSec) || '3:30';
    cumulativeSec += durSec;
    const cumLabel = formatCumulativeMinutes(cumulativeSec);
    const slug = sanitizeFilename(song.id || song.title);

    const choContent = songToChordPro(song, {
      semitones,
      capoFret,
      accidentalPreference: pref
    });
    chordProFolder?.file(`${orderNum}-${slug}.cho`, choContent);

    const plainLyrics = stripChordsFromText(song.lyrics || '')
      .replace(/\{[^}]*\}/g, '')
      .trim();
    const txtContent = `${song.title}\n${'='.repeat(Math.max(4, song.title.length))}\nTono: ${effectiveKey}${capoFret > 0 ? ` · Cejilla ${capoFret}` : ''}${song.tempo ? ` · ${song.tempo} BPM` : ''}${cue ? ` · ${cue}` : ''}\n\n${plainLyrics}\n`;
    lyricsFolder?.file(`${orderNum}-${slug}.txt`, txtContent);

    csvRows.push(
      [
        idx + 1,
        song.id,
        song.title,
        effectiveKey,
        capoFret > 0 ? capoFret : '',
        song.tempo ?? '',
        durLabel,
        cumLabel,
        cue
      ]
        .map(escapeCsvCell)
        .join(',')
    );

    jsonItems.push({
      order: idx + 1,
      id: song.id,
      title: song.title,
      key: effectiveKey,
      semitones,
      capoFret,
      tempo: song.tempo ?? null,
      durationSeconds: durSec,
      duration: durLabel,
      cumulative: cumLabel,
      cue: cue || null
    });
  });

  zip.file('orden.csv', '\uFEFF' + csvRows.join('\n') + '\n');
  zip.file(
    'setlist.json',
    JSON.stringify(
      {
        name: options.setlistName,
        exportedAt: new Date().toISOString(),
        totalSongs: songs.length,
        totalDuration: formatCumulativeMinutes(cumulativeSec),
        items: jsonItems
      },
      null,
      2
    ) + '\n'
  );

  // Include PDF songbook ready for music stand
  if (songs.length > 0) {
    const doc = await buildSongbookPdfDocument(songs, {
      ...options.songbookOptions,
      title: options.setlistName
    });
    const pdfBytes = doc.output('arraybuffer');
    zip.file(`${safeSetlistName}-atril.pdf`, pdfBytes);
  }

  return zip.generateAsync({ type: 'blob' });
}

export async function exportSetlistZipBundle(
  songs: Song[],
  options: SetlistExportOptions
): Promise<void> {
  if (songs.length === 0) return;
  const blob = await buildSetlistZipBlob(songs, options);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${sanitizeFilename(options.setlistName)}-paquete.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Prints a compact single-page A4 stage setlist sheet using a hidden iframe (no window.open popup).
 */
export function printQuickSetlistSheet(
  songs: Song[],
  options: SetlistExportOptions
): void {
  if (typeof document === 'undefined' || songs.length === 0) return;
  const cues = options.cuesBySongId || {};
  const overrides = options.overridesBySongId || {};
  const pref = options.accidentalPreference ?? 'sharps';

  let cumulativeSec = 0;
  const rowsHtml = songs
    .map((song, idx) => {
      const override = overrides[song.id];
      const semitones = override?.semitones ?? 0;
      const capoFret = override?.capoFret ?? 0;
      const cue = (cues[song.id] || '').trim();
      const effectiveKey = transposeChord(song.key || 'Am', semitones, pref);
      const durSec = resolveSongDurationSeconds(song) ?? 210;
      const durLabel = formatSongDurationSeconds(durSec) || '3:30';
      cumulativeSec += durSec;
      const cumLabel = formatCumulativeMinutes(cumulativeSec);

      return `
        <tr>
          <td class="num">${idx + 1}</td>
          <td class="title">${escapeHtml(song.title)}${cue ? `<div class="cue">${escapeHtml(cue)}</div>` : ''}</td>
          <td class="mono">${escapeHtml(effectiveKey)}${capoFret > 0 ? `<span class="capo"> · C${capoFret}</span>` : ''}</td>
          <td class="mono">${song.tempo ? `${song.tempo}` : '—'}</td>
          <td class="mono">${durLabel}</td>
          <td class="mono muted">${cumLabel}</td>
        </tr>`;
    })
    .join('');

  const totalLabel = formatCumulativeMinutes(cumulativeSec);
  const dateStr = new Date().toLocaleDateString('es-ES', { dateStyle: 'long' });

  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(options.setlistName)} — Hoja de Escenario</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 14mm; }
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, sans-serif; color: #111; margin: 0; }
    header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2.5px solid #111; padding-bottom: 8px; margin-bottom: 12px; }
    h1 { font-size: 20pt; margin: 0; letter-spacing: -0.02em; }
    .meta { font-size: 9.5pt; color: #444; text-align: right; font-variant-numeric: tabular-nums; }
    table { width: 100%; border-collapse: collapse; }
    th { font-size: 8pt; text-transform: uppercase; letter-spacing: 0.06em; text-align: left; border-bottom: 1.5px solid #222; padding: 5px 6px; color: #444; }
    td { padding: 7px 6px; border-bottom: 1px solid #ddd; vertical-align: middle; font-size: 11.5pt; }
    td.num { width: 32px; font-weight: 800; font-size: 12.5pt; text-align: center; }
    td.title { font-weight: 700; }
    .cue { font-size: 8.5pt; font-weight: 500; color: #555; margin-top: 2px; }
    .mono { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 10pt; white-space: nowrap; text-align: right; font-variant-numeric: tabular-nums; }
    th.mono { text-align: right; }
    .capo { font-weight: 700; color: #000; }
    .muted { color: #666; }
    footer { margin-top: 12px; font-size: 8pt; color: #666; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(options.setlistName)}</h1>
    <div class="meta"><strong>${songs.length} temas</strong> · Duración est.: ${totalLabel}<br/>${escapeHtml(dateStr)}</div>
  </header>
  <table>
    <thead>
      <tr>
        <th style="width:32px;text-align:center">#</th>
        <th>Canción / Aviso</th>
        <th class="mono">Tono / Cej.</th>
        <th class="mono">BPM</th>
        <th class="mono">Dur.</th>
        <th class="mono">Acum.</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <footer>
    <span>Hoja rápida de escenario (1 página)</span>
    <span>Total estimado: ${totalLabel}</span>
  </footer>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.srcdoc = html;

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  };

  document.body.appendChild(iframe);
}
