import type { jsPDF } from 'jspdf';
import { Song } from '../types/song';
import { Album, AlbumTrack } from '../types/album';
import {
  transposeChord,
  transposeLyrics,
  parseLyricLine,
  AccidentalPreference
} from './markdownParser';
import { siteMetadata } from './siteConfig';
import {
  extractUniqueChordsFromLyrics,
  getGuitarVoicing,
  FrettedVoicing
} from '../lib/music/chordDiagrams';
import { resolveAppUrl } from './appUrl';
import { getSessionCoverPreview, isSafeAlbumCoverSrc } from './albumCover';
import { GitHubSyncService } from '../services/githubSyncService';

export interface SongbookExportOptions {
  title?: string;
  subtitle?: string;
  author?: string;
  showChords?: boolean;
  chordPosition?: 'above' | 'inline';
  accidentalPreference?: AccidentalPreference;
  semitonesMap?: Record<string, number>;
  defaultSemitones?: number;
  fontSize?: 'sm' | 'base' | 'lg';
  includeCover?: boolean;
  includeIndex?: boolean;
  includeNotes?: boolean;
  includeDate?: boolean;
  includeChordDiagrams?: boolean;
  album?: Album;
  trackNumbers?: Record<string, number>;
  editionLabel?: string;
}

export interface ResolvedAlbumTrack {
  order: number;
  title: string;
  duration?: string;
  track: AlbumTrack;
  song?: Song;
}

export interface AlbumSongbookResolution {
  orderedTracks: ResolvedAlbumTrack[];
  songs: Song[];
  missingTracks: ResolvedAlbumTrack[];
  trackNumbers: Record<string, number>;
  totalDurationLabel: string | null;
}

/**
 * Normalizes strings for fallback title matching between AlbumTrack and Song.
 */
function normalizeTitleForMatch(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Resolves an Album's tracks in exact disc order (`track.order`) against catalog songs.
 */
export function resolveAlbumSongsInOrder(
  album: Album,
  catalogSongs: Song[]
): AlbumSongbookResolution {
  const byId = new Map<string, Song>();
  const byNormalizedTitle = new Map<string, Song>();
  for (const s of catalogSongs) {
    byId.set(s.id, s);
    const norm = normalizeTitleForMatch(s.title);
    if (norm && !byNormalizedTitle.has(norm)) {
      byNormalizedTitle.set(norm, s);
    }
  }

  const rawTracks = Array.isArray(album.tracks) ? [...album.tracks] : [];
  const sortedTracks = rawTracks
    .map((track, idx) => ({ track, idx }))
    .sort((a, b) => {
      const orderA = typeof a.track.order === 'number' && a.track.order > 0 ? a.track.order : a.idx + 1;
      const orderB = typeof b.track.order === 'number' && b.track.order > 0 ? b.track.order : b.idx + 1;
      if (orderA !== orderB) return orderA - orderB;
      return a.idx - b.idx;
    });

  const orderedTracks: ResolvedAlbumTrack[] = [];
  const songs: Song[] = [];
  const missingTracks: ResolvedAlbumTrack[] = [];
  const trackNumbers: Record<string, number> = {};
  let totalSeconds = 0;

  sortedTracks.forEach(({ track, idx }) => {
    const order = typeof track.order === 'number' && track.order > 0 ? track.order : idx + 1;
    let song = track.songId ? byId.get(track.songId) : undefined;
    if (!song && track.title) {
      song = byNormalizedTitle.get(normalizeTitleForMatch(track.title));
    }

    const duration = track.duration || song?.duration || undefined;
    if (duration) {
      const parts = duration.split(':').map(Number);
      if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
        totalSeconds += parts[0] * 60 + parts[1];
      }
    }

    const resolved: ResolvedAlbumTrack = {
      order,
      title: track.title || song?.title || `Pista ${order}`,
      duration,
      track,
      song
    };

    orderedTracks.push(resolved);
    if (song) {
      songs.push(song);
      trackNumbers[song.id] = order;
    } else {
      missingTracks.push(resolved);
    }
  });

  let totalDurationLabel: string | null = null;
  if (totalSeconds > 0) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    totalDurationLabel = secs > 0 ? `${mins} min ${secs} s` : `${mins} min`;
  }

  return {
    orderedTracks,
    songs,
    missingTracks,
    trackNumbers,
    totalDurationLabel
  };
}

/**
 * Escapes HTML characters safely for printable template generation
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Sanitizes text for jsPDF standard Type1 fonts (WinAnsi / Latin-1 encoding),
 * replacing non-WinAnsi musical/editorial Unicode symbols so no garbled glyphs appear.
 */
export function sanitizePdfText(input?: string | null): string {
  if (!input) return '';
  const replaced = String(input)
    .replace(/[\r\t]+/g, ' ')
    .replace(/\u2192|\u2794|\u279C/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2194/g, '<->')
    .replace(/\u266F/g, '#')
    .replace(/\u266D/g, 'b')
    .replace(/\u266E/g, '')
    .replace(/\u2205|\u00F8/g, 'm7b5')
    .replace(/\u25CB|\u25CF/g, 'o')
    .replace(/\u2715|\u2716/g, 'x')
    .replace(/\u2010|\u2011|\u2012/g, '-')
    .replace(/\u2212/g, '-')
    .replace(/\u00A0/g, ' ');

  // Keep ASCII, Latin-1 (<= 0xFF), and standard WinAnsi punctuation
  const winAnsiExtra = new Set([0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2026, 0x20AC]);
  let out = '';
  for (const ch of replaced) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp <= 0xFF || winAnsiExtra.has(cp)) {
      out += ch;
    }
  }
  return out;
}

/**
 * Generates an HTML document styled with the exact atril print CSS from index.css.
 * Designed for music stands (Atril): high contrast, A4 portrait, non-breaking verses,
 * and clear typography (Fraunces serif, JetBrains Mono chords).
 */
export function generateSongbookHtml(
  songs: Song[],
  options: SongbookExportOptions = {}
): string {
  const {
    title = siteMetadata.name || 'Cancionero de Versos Perdidos',
    subtitle = siteMetadata.subtitle || 'Letras, acordes y notas de ensayo para atril',
    author = 'Tony',
    showChords = true,
    chordPosition = 'above',
    accidentalPreference = 'sharps',
    semitonesMap = {},
    defaultSemitones = 0,
    fontSize = 'base',
    includeCover = songs.length > 1,
    includeIndex = songs.length > 1,
    includeNotes = true,
    includeDate = true,
    trackNumbers = {}
  } = options;

  const fontScale = fontSize === 'sm' ? '0.9' : fontSize === 'lg' ? '1.12' : '1';
  const currentDate = new Date().toLocaleDateString('es-ES', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  // Build Table of Contents HTML
  let tocHtml = '';
  if (includeIndex) {
    const tocRows = songs
      .map((song, idx) => {
        const semitones = semitonesMap[song.id] ?? defaultSemitones;
        const currentKey = transposeChord(song.key, semitones, accidentalPreference);
        const displayNum = trackNumbers[song.id] ?? idx + 1;
        return `
        <div class="musician-toc-row">
          <span class="musician-toc-num">${displayNum}.</span>
          <span class="musician-toc-song-title">${escapeHtml(song.title)}</span>
          <span class="musician-toc-dots"></span>
          <span class="musician-toc-meta">
            ${escapeHtml(currentKey)} · ${escapeHtml(song.timeSignature || '4/4')}${
          song.tempo ? ` · ${song.tempo} BPM` : ''
        }
          </span>
        </div>
      `;
      })
      .join('\n');

    tocHtml = `
      <div class="musician-print-sheet musician-toc-page">
        <div class="musician-toc-header">
          <span class="musician-song-kicker">REPERTORIO & ESTRUCTURA ARMÓNICA</span>
          <h2 class="musician-toc-title">Índice del Cancionero</h2>
        </div>
        <div class="musician-toc-list">
          ${tocRows}
        </div>
        <div class="musician-toc-footer">
          <span>${songs.length} canciones catalogadas para directo y atril</span>
          <span>Edición de Autor · ${escapeHtml(author)}</span>
        </div>
      </div>
    `;
  }

  // Build Songs HTML
  const songsHtml = songs
    .map((song, songIdx) => {
      const semitones = semitonesMap[song.id] ?? defaultSemitones;
      const currentKey = transposeChord(song.key, semitones, accidentalPreference);
      const displayedLyrics = transposeLyrics(song.lyrics, semitones, accidentalPreference);
      const displayNum = trackNumbers[song.id] ?? songIdx + 1;

      // Parse verses and sections
      const lines = displayedLyrics.split('\n');
      const sections: { title?: string; isChorus?: boolean; lines: string[] }[] = [];
      let currentSection: { title?: string; isChorus?: boolean; lines: string[] } = { lines: [] };

      lines.forEach((line) => {
        if (line.startsWith('##') || line.startsWith('#')) {
          if (currentSection.lines.length > 0 || currentSection.title) {
            sections.push(currentSection);
          }
          const secTitle = line.replace(/^#+\s*/, '').trim();
          const isChorus =
            secTitle.toLowerCase().includes('estribillo') ||
            secTitle.toLowerCase().includes('coro');
          currentSection = { title: secTitle, isChorus, lines: [] };
        } else {
          currentSection.lines.push(line);
        }
      });
      if (currentSection.lines.length > 0 || currentSection.title) {
        sections.push(currentSection);
      }

      const sectionsHtml = sections
        .map((sec) => {
          const headerHtml = sec.title
            ? `
            <div class="musician-print-section-header">
              <span class="musician-section-badge ${sec.isChorus ? 'is-chorus' : ''}">
                ${sec.isChorus ? `[ ${escapeHtml(sec.title.toUpperCase())} ]` : escapeHtml(sec.title.toUpperCase())}
              </span>
            </div>
          `
            : '';

          const linesHtml = sec.lines
            .map((line) => {
              if (!line.trim()) {
                return '<div class="musician-empty-gap"></div>';
              }

              if (showChords && /\[([A-G][#b]?[^\]]*)\]/.test(line)) {
                if (chordPosition === 'above') {
                  const segments = parseLyricLine(line);
                  const segsHtml = segments
                    .map((segment) => {
                      const hasChord = !!segment.chord;
                      return `
                      <span class="musician-chord-segment">
                        <span class="musician-chord-text ${hasChord ? '' : 'is-spacer'}">
                          ${hasChord && segment.chord ? escapeHtml(segment.chord) : '&nbsp;'}
                        </span>
                        <span class="musician-lyric-text">${escapeHtml(segment.text || (hasChord ? '\u00A0' : ''))}</span>
                      </span>
                    `;
                    })
                    .join('');

                  return `<div class="musician-line-above">${segsHtml}</div>`;
                }

                // Inline chords
                const parts = line.split(/(\[[A-G][#b]?[^\]]*\])/g);
                const inlinePartsHtml = parts
                  .map((part) => {
                    if (part.startsWith('[') && part.endsWith(']')) {
                      return `<strong class="musician-chord-inline">${escapeHtml(part.slice(1, -1))}</strong>`;
                    }
                    return `<span class="musician-lyric-text">${escapeHtml(part)}</span>`;
                  })
                  .join('');

                return `<p class="musician-line-inline">${inlinePartsHtml}</p>`;
              }

              const cleanLine = line.replace(/\[[^\]]+\]/g, '');
              return `<p class="musician-line-plain">${escapeHtml(cleanLine)}</p>`;
            })
            .join('\n');

          return `
          <div class="musician-print-section">
            ${headerHtml}
            <div class="musician-section-body">
              ${linesHtml}
            </div>
          </div>
        `;
        })
        .join('\n');

      const notesHtml =
        includeNotes && song.notes
          ? `
          <div class="musician-notes-box">
            <h4 class="musician-notes-title">Notas de Interpretación & Arreglos</h4>
            <p class="musician-notes-text">${escapeHtml(song.notes)}</p>
          </div>
        `
          : '';

      return `
        <div class="musician-print-sheet musician-song-page" data-song-id="${escapeHtml(song.id)}">
          <!-- Song Top Banner -->
          <div class="musician-song-header">
            <div class="musician-song-kicker-row">
              <span class="musician-song-kicker">CANCIONERO DE AUTOR · EDICIÓN ATRIL</span>
              <span class="musician-song-genre-year">${escapeHtml(song.genre)} · ${song.year}</span>
            </div>
            <div class="musician-song-title-row">
              <span class="musician-song-num">${displayNum}.</span>
              <h1 class="musician-song-title">${escapeHtml(song.title)}</h1>
            </div>

            <!-- Musician Technical Strip -->
            <div class="musician-metadata-strip">
              <div class="musician-meta-col">
                <span class="musician-meta-label">TONO</span>
                <span class="musician-meta-val">${escapeHtml(currentKey)}${
        semitones !== 0 ? ` (${semitones > 0 ? `+${semitones}` : semitones})` : ''
      }</span>
              </div>
              <div class="musician-meta-col">
                <span class="musician-meta-label">AFINACIÓN</span>
                <span class="musician-meta-val">${escapeHtml(song.tuning || 'Estándar (EADGBE)')}</span>
              </div>
              <div class="musician-meta-col">
                <span class="musician-meta-label">COMPÁS</span>
                <span class="musician-meta-val">${escapeHtml(song.timeSignature || '4/4')}</span>
              </div>
              <div class="musician-meta-col">
                <span class="musician-meta-label">TEMPO</span>
                <span class="musician-meta-val">${song.tempo ? `${song.tempo} BPM` : 'Libre'}</span>
              </div>
            </div>
          </div>

          <!-- Lyrics and Chords Content -->
          <div class="musician-lyrics-flow">
            ${sectionsHtml}
          </div>

          ${notesHtml}

          <!-- Song Page Footer -->
          <div class="musician-song-footer">
            <span>${escapeHtml(song.title)} · ${escapeHtml(author)}</span>
            <span>Cancionero de Versos Perdidos · Edición Atril</span>
          </div>
        </div>
      `;
    })
    .join('\n');

  // Build Cover Page HTML
  let coverHtml = '';
  if (includeCover) {
    coverHtml = `
      <div class="musician-print-sheet musician-cover-page">
        <div class="musician-cover-kicker">ARCHIVO & REPERTORIO MUSICAL</div>
        <h1 class="musician-cover-title">${escapeHtml(title)}</h1>
        <p class="musician-cover-subtitle">${escapeHtml(subtitle)}</p>
        <div class="musician-cover-divider"></div>
        <div class="musician-cover-meta">
          <p class="musician-cover-author">Composiciones y letras de <strong>${escapeHtml(author)}</strong></p>
          <p class="musician-cover-count">${songs.length} canciones con cifrado armónico y notas de ensayo</p>
          ${includeDate ? `<p class="musician-cover-date">${currentDate}</p>` : ''}
        </div>
        <div class="musician-cover-footer-note">
          Optimizado para lectura en atril, ensayos en estudio y conciertos en acústico.
        </div>
      </div>
    `;
  }

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(title)} - Edición Atril</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400..800;1,9..144,400&family=JetBrains+Mono:wght@500;700&family=Plus+Jakarta+Sans:wght@400;600;700&display=swap" rel="stylesheet">
  <style>
    /* =========================================================================
       ESTILOS DE IMPRESIÓN PARA ATRIL (CANCIONERO DESIGN SYSTEM)
       Inspirado directamente en index.css para máxima nitidez y contraste.
       ========================================================================= */
    :root {
      --font-serif: "Fraunces", Georgia, Cambria, "Times New Roman", serif;
      --font-sans: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, Menlo, Monaco, Consolas, monospace;
    }

    @page {
      size: A4 portrait;
      margin: 1.5cm 1.2cm 1.5cm 1.2cm;
    }

    *, *::before, *::after {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff !important;
      color: #000000 !important;
      font-family: var(--font-serif);
      font-size: calc(16px * ${fontScale});
      line-height: 1.4;
      -webkit-font-smoothing: antialiased;
    }

    /* Page Breaks for Multi-song Songbook */
    .musician-song-page {
      break-before: page !important;
      page-break-before: always !important;
      padding-top: 0.5cm;
    }

    .musician-song-page:first-of-type {
      break-before: auto !important;
      page-break-before: auto !important;
    }

    .musician-cover-page {
      break-after: page !important;
      page-break-after: always !important;
      min-height: 85vh;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      text-align: center;
      padding: 4cm 1.5cm;
      border: 4px double #111111;
      margin-bottom: 2cm;
    }

    .musician-cover-kicker {
      font-family: var(--font-mono);
      font-size: 11px;
      letter-spacing: 0.25em;
      text-transform: uppercase;
      font-weight: 700;
      color: #555555;
      margin-bottom: 1.2rem;
    }

    .musician-cover-title {
      font-family: var(--font-serif);
      font-size: 38px;
      font-weight: 800;
      line-height: 1.15;
      letter-spacing: -0.02em;
      color: #000000;
      margin: 0 0 1rem 0;
    }

    .musician-cover-subtitle {
      font-family: var(--font-serif);
      font-size: 18px;
      font-style: italic;
      color: #444444;
      margin: 0 0 2rem 0;
      max-width: 500px;
    }

    .musician-cover-divider {
      width: 80px;
      height: 2px;
      background: #000000;
      margin: 1.5rem 0;
    }

    .musician-cover-meta {
      font-family: var(--font-sans);
      font-size: 14px;
      color: #222222;
      line-height: 1.6;
    }

    .musician-cover-author strong {
      font-weight: 700;
    }

    .musician-cover-date {
      font-family: var(--font-mono);
      font-size: 12px;
      color: #666666;
      margin-top: 0.8rem;
    }

    .musician-cover-footer-note {
      font-family: var(--font-sans);
      font-size: 11px;
      color: #777777;
      margin-top: 3rem;
      font-style: italic;
    }

    /* Table of Contents */
    .musician-toc-page {
      break-after: page !important;
      page-break-after: always !important;
      padding: 1cm 0 2cm 0;
    }

    .musician-toc-header {
      border-bottom: 2px solid #000000;
      padding-bottom: 0.8rem;
      margin-bottom: 1.5rem;
    }

    .musician-toc-title {
      font-family: var(--font-serif);
      font-size: 26px;
      font-weight: 800;
      margin: 0.3rem 0 0 0;
      color: #000000;
    }

    .musician-toc-list {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
    }

    .musician-toc-row {
      display: flex;
      align-items: baseline;
      font-size: 14px;
      gap: 0.5rem;
    }

    .musician-toc-num {
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 700;
      width: 24px;
      color: #555555;
      text-align: right;
      shrink: 0;
    }

    .musician-toc-song-title {
      font-family: var(--font-serif);
      font-weight: 700;
      font-size: 16px;
      color: #000000;
      white-space: nowrap;
    }

    .musician-toc-dots {
      flex: 1;
      border-bottom: 1px dotted #888888;
      margin: 0 0.4rem;
      height: 1px;
    }

    .musician-toc-meta {
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 600;
      color: #222222;
      white-space: nowrap;
    }

    .musician-toc-footer {
      margin-top: 2rem;
      padding-top: 0.8rem;
      border-top: 1px solid #cccccc;
      display: flex;
      justify-content: space-between;
      font-family: var(--font-sans);
      font-size: 11px;
      color: #666666;
    }

    /* Song Header & Metadata Strip */
    .musician-song-header {
      border-bottom: 2px solid #000000;
      padding-bottom: 0.8rem;
      margin-bottom: 1.5rem;
      break-after: avoid !important;
      page-break-after: avoid !important;
    }

    .musician-song-kicker-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      font-family: var(--font-mono);
      font-size: 10px;
      letter-spacing: 0.15em;
      text-transform: uppercase;
      color: #555555;
      font-weight: 700;
      margin-bottom: 0.3rem;
    }

    .musician-song-title-row {
      display: flex;
      align-items: baseline;
      gap: 0.5rem;
      margin: 0.2rem 0 0.8rem 0;
    }

    .musician-song-num {
      font-family: var(--font-mono);
      font-size: 18px;
      font-weight: 700;
      color: #444444;
    }

    .musician-song-title {
      font-family: var(--font-serif);
      font-size: 28px;
      font-weight: 800;
      letter-spacing: -0.01em;
      margin: 0;
      color: #000000;
    }

    .musician-metadata-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 1.5rem;
      border-top: 1px solid #000000;
      padding-top: 0.5rem;
      font-family: var(--font-mono);
      font-size: 12px;
      color: #000000;
    }

    .musician-meta-col {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
    }

    .musician-meta-label {
      font-size: 10px;
      font-weight: 700;
      color: #555555;
      letter-spacing: 0.05em;
    }

    .musician-meta-val {
      font-weight: 700;
      color: #000000;
    }

    /* Section Control (Prevent verses breaking midway) */
    .musician-print-section {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
      margin-bottom: 1.4rem;
    }

    .musician-print-section-header {
      break-after: avoid !important;
      page-break-after: avoid !important;
      border-bottom: 1.5px solid #000000;
      padding-bottom: 3px;
      margin-bottom: 0.7rem;
    }

    .musician-section-badge {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.15em;
      color: #222222;
    }

    .musician-section-badge.is-chorus {
      color: #000000;
      font-weight: 800;
    }

    .musician-section-body {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
    }

    .musician-empty-gap {
      height: 0.7rem;
    }

    /* Chords Above Lyrics (Stacked Segments) */
    .musician-line-above {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      line-height: 1;
      margin: 2px 0;
    }

    .musician-chord-segment {
      display: inline-flex;
      flex-direction: column;
      justify-content: flex-end;
      vertical-align: bottom;
    }

    .musician-chord-text {
      font-family: var(--font-mono);
      font-weight: 700;
      font-size: 13px;
      line-height: 1;
      padding-bottom: 3px;
      padding-right: 4px;
      color: #000000;
    }

    .musician-chord-text.is-spacer {
      color: transparent;
      user-select: none;
    }

    .musician-lyric-text {
      font-family: var(--font-serif);
      font-size: calc(16.5px * ${fontScale});
      line-height: 1.35;
      color: #000000;
      white-space: pre;
    }

    /* Inline Chords */
    .musician-line-inline {
      margin: 4px 0;
      font-size: calc(16.5px * ${fontScale});
      line-height: 1.5;
    }

    .musician-chord-inline {
      font-family: var(--font-mono);
      font-size: 13px;
      font-weight: 700;
      border: 1px solid #000000;
      border-radius: 3px;
      padding: 1px 4px;
      background: #f4f4f4;
      margin: 0 3px;
      display: inline-block;
      vertical-align: 1px;
    }

    /* Plain Lyrics */
    .musician-line-plain {
      font-family: var(--font-serif);
      font-size: calc(16.5px * ${fontScale});
      line-height: 1.4;
      color: #111111;
      margin: 3px 0;
    }

    /* Composition Notes Box */
    .musician-notes-box {
      margin-top: 1.8rem;
      padding: 0.8rem 1rem;
      border: 1px solid #444444;
      background: #fafafa;
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }

    .musician-notes-title {
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.15em;
      text-transform: uppercase;
      color: #222222;
      margin: 0 0 0.4rem 0;
    }

    .musician-notes-text {
      font-family: var(--font-serif);
      font-size: 13.5px;
      font-style: italic;
      color: #333333;
      margin: 0;
      line-height: 1.5;
    }

    /* Running Song Footer */
    .musician-song-footer {
      margin-top: 2.2rem;
      padding-top: 0.5rem;
      border-top: 1px solid #cccccc;
      display: flex;
      justify-content: space-between;
      font-family: var(--font-sans);
      font-size: 10px;
      color: #777777;
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
  </style>
</head>
<body>
  ${coverHtml}
  ${tocHtml}
  ${songsHtml}
</body>
</html>`;
}

/**
 * Triggers an exact, high-contrast, vector A4 print of the songbook or single song.
 */
export function exportSongbookToAtrilPrint(
  songs: Song[],
  options: SongbookExportOptions = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      reject(new Error('exportSongbookToAtrilPrint requires a browser environment'));
      return;
    }

    if (songs.length === 0) {
      reject(new Error('No hay canciones seleccionadas para exportar'));
      return;
    }

    try {
      const htmlContent = generateSongbookHtml(songs, options);

      const iframe = document.createElement('iframe');
      iframe.setAttribute('style', 'position:fixed;right:100%;bottom:100%;width:0;height:0;border:0;opacity:0;');
      iframe.setAttribute('title', 'Atril Print Frame');
      document.body.appendChild(iframe);

      const iframeDoc = iframe.contentWindow?.document || iframe.contentDocument;
      if (!iframeDoc) {
        document.body.removeChild(iframe);
        reject(new Error('No se pudo acceder al documento del frame de impresión'));
        return;
      }

      iframeDoc.open();
      iframeDoc.write(htmlContent);
      iframeDoc.close();

      const triggerPrint = () => {
        setTimeout(() => {
          try {
            iframe.contentWindow?.focus();
            iframe.contentWindow?.print();
            resolve();
          } catch (err) {
            reject(err);
          } finally {
            setTimeout(() => {
              if (document.body.contains(iframe)) {
                document.body.removeChild(iframe);
              }
            }, 3000);
          }
        }, 350);
      };

      if (iframe.contentWindow) {
        iframe.contentWindow.onload = triggerPrint;
      } else {
        triggerPrint();
      }
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Convenience wrapper to print a single song with atril styling
 */
export function exportSingleSongToAtrilPrint(
  song: Song,
  options: SongbookExportOptions = {}
): Promise<void> {
  return exportSongbookToAtrilPrint([song], {
    includeCover: false,
    includeIndex: false,
    ...options
  });
}

// ============================================================================
// COMMERCIAL SONGBOOK PDF ENGINE (jsPDF)
// ============================================================================

const PDF_COLORS = {
  ink: [22, 22, 26] as [number, number, number],
  slate: [92, 92, 102] as [number, number, number],
  muted: [142, 142, 152] as [number, number, number],
  accent: [154, 52, 18] as [number, number, number], // Rich warm terracotta/amber ink
  accentSoft: [250, 245, 240] as [number, number, number],
  paperTint: [248, 247, 244] as [number, number, number],
  ruleDark: [45, 45, 52] as [number, number, number],
  ruleLight: [215, 213, 208] as [number, number, number],
  gold: [176, 138, 82] as [number, number, number]
};

interface ParsedSection {
  title?: string;
  isChorus: boolean;
  isInstrumental: boolean;
  lines: string[];
}

function parseLyricsIntoSections(lyrics: string): ParsedSection[] {
  const lines = lyrics.split('\n');
  const sections: ParsedSection[] = [];
  let current: ParsedSection = { isChorus: false, isInstrumental: false, lines: [] };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('##') || trimmed.startsWith('#')) {
      if (current.lines.length > 0 || current.title) {
        sections.push(current);
      }
      const secTitle = trimmed.replace(/^#+\s*/, '').trim();
      const lower = secTitle.toLowerCase();
      const isChorus = lower.includes('estribillo') || lower.includes('coro');
      const isInstrumental =
        lower.includes('intro') ||
        lower.includes('outro') ||
        lower.includes('instrumental') ||
        lower.includes('solo') ||
        lower.includes('interludio');
      current = { title: secTitle, isChorus, isInstrumental, lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.lines.length > 0 || current.title) {
    sections.push(current);
  }

  // Trim trailing blank lines inside each section
  for (const sec of sections) {
    while (sec.lines.length > 0 && !sec.lines[sec.lines.length - 1].trim()) {
      sec.lines.pop();
    }
    while (sec.lines.length > 0 && !sec.lines[0].trim()) {
      sec.lines.shift();
    }
  }

  return sections.filter((s) => s.title || s.lines.length > 0);
}

/**
 * Checks whether a line consists solely of bracketed chord tokens and spacing/bar symbols.
 */
function isChordOnlyLine(line: string): boolean {
  const hasChords = /\[([A-G][#b]?[^\]]*)\]/.test(line);
  if (!hasChords) return false;
  const remainder = line.replace(/\[([A-G][#b]?[^\]]*)\]/g, '').replace(/[\s|\-/·•]+/g, '');
  return remainder.length === 0;
}

function extractChordsInOrder(line: string): string[] {
  const matches = line.match(/\[([A-G][#b]?[^\]]*)\]/g);
  if (!matches) return [];
  return matches.map((m) => m.slice(1, -1).trim()).filter(Boolean);
}

/**
 * Loads an album cover image into a high-res JPEG Data URL using an offscreen canvas.
 * Safely handles WebP, responsive cover sets, session previews, and CORS/offline failures.
 */
async function loadAlbumCoverDataUrl(album?: Album): Promise<string | null> {
  if (!album || typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  const candidateUrls: string[] = [];
  const pushCandidate = (url?: string | null) => {
    if (!url || !isSafeAlbumCoverSrc(url)) return;
    if (!candidateUrls.includes(url)) candidateUrls.push(url);
  };

  const coverSet = album.coverSrcSet;
  if (coverSet) {
    const fallbacks = [...(coverSet.fallback || [])].sort((a, b) => b.width - a.width);
    const preferredFallback =
      fallbacks.find((v) => v.width <= 960) || fallbacks[fallbacks.length - 1];
    if (preferredFallback?.path) {
      pushCandidate(getSessionCoverPreview(preferredFallback.path));
      pushCandidate(resolveAppUrl(preferredFallback.path));
    }
    if (coverSet.fallbackPath) {
      pushCandidate(getSessionCoverPreview(coverSet.fallbackPath));
      pushCandidate(resolveAppUrl(coverSet.fallbackPath));
    }
    const webps = [...(coverSet.webp || [])].sort((a, b) => b.width - a.width);
    const preferredWebp = webps.find((v) => v.width <= 960) || webps[0];
    if (preferredWebp?.path) {
      pushCandidate(getSessionCoverPreview(preferredWebp.path));
      pushCandidate(resolveAppUrl(preferredWebp.path));
    }
  }

  if (album.coverImage) {
    const raw = album.coverImage.trim();
    const isExternal = /^https?:\/\//i.test(raw);
    if (isExternal) {
      pushCandidate(raw);
    } else {
      pushCandidate(getSessionCoverPreview(raw));
      pushCandidate(resolveAppUrl(raw));
      if (raw.startsWith('covers/')) {
        try {
          const cfg = GitHubSyncService.getRemoteConfig();
          pushCandidate(
            `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/${encodeURIComponent(cfg.branch)}/public/${raw.replace(/^\/+/, '')}`
          );
        } catch {
          // ignore if config unavailable
        }
      }
    }
  }

  const tryLoad = (src: string): Promise<string | null> =>
    new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, 3500);

      const img = new Image();
      if (!src.startsWith('data:') && !src.startsWith('blob:')) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        try {
          const targetSize = 720;
          const canvas = document.createElement('canvas');
          canvas.width = targetSize;
          canvas.height = targetSize;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetSize, targetSize);

          // Center-crop square cover fit
          const sw = img.naturalWidth || targetSize;
          const sh = img.naturalHeight || targetSize;
          const side = Math.min(sw, sh);
          const sx = (sw - side) / 2;
          const sy = (sh - side) / 2;
          ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

          resolve(canvas.toDataURL('image/jpeg', 0.9));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(null);
        }
      };
      img.src = src;
    });

  for (const url of candidateUrls) {
    const dataUrl = await tryLoad(url);
    if (dataUrl) return dataUrl;
  }

  return null;
}

/**
 * Draws a crisp vector diamond ornament centered at (cx, cy).
 */
function drawDiamondOrnament(doc: jsPDF, cx: number, cy: number, halfSpan: number): void {
  doc.setDrawColor(...PDF_COLORS.ruleDark);
  doc.setLineWidth(0.35);
  doc.line(cx - halfSpan, cy, cx - 3.5, cy);
  doc.line(cx + 3.5, cy, cx + halfSpan, cy);

  doc.setFillColor(...PDF_COLORS.accent);
  doc.triangle(cx, cy - 1.7, cx + 1.7, cy, cx, cy + 1.7, 'F');
  doc.triangle(cx, cy - 1.7, cx - 1.7, cy, cx, cy + 1.7, 'F');
}

/**
 * Draws a tasteful vector vinyl / acoustic emblem when no cover photo is available.
 */
function drawVectorVinylCoverEmblem(
  doc: jsPDF,
  cx: number,
  cy: number,
  radius: number,
  labelText: string
): void {
  // Subtle square matte frame
  doc.setFillColor(...PDF_COLORS.paperTint);
  doc.setDrawColor(...PDF_COLORS.ruleLight);
  doc.setLineWidth(0.4);
  doc.rect(cx - radius - 6, cy - radius - 6, (radius + 6) * 2, (radius + 6) * 2, 'FD');

  // Outer vinyl disc
  doc.setFillColor(28, 28, 32);
  doc.circle(cx, cy, radius, 'F');

  // Vinyl grooves
  doc.setDrawColor(56, 56, 62);
  doc.setLineWidth(0.2);
  [0.86, 0.74, 0.62, 0.5].forEach((ratio) => {
    doc.circle(cx, cy, radius * ratio, 'S');
  });

  // Center label
  doc.setFillColor(...PDF_COLORS.accent);
  doc.circle(cx, cy, radius * 0.34, 'F');
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.25);
  doc.circle(cx, cy, radius * 0.30, 'S');

  // Label text
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(255, 255, 255);
  const shortLabel = sanitizePdfText(labelText).slice(0, 14).toUpperCase();
  if (shortLabel) {
    doc.text(shortLabel, cx, cy - 2.5, { align: 'center' });
  }

  // Spindle hole
  doc.setFillColor(255, 255, 255);
  doc.circle(cx, cy + 1.8, 1.5, 'F');
}

/**
 * Draws a single commercial-grade vector guitar chord diagram inside cell (x, y, cellW, cellH).
 */
function drawChordDiagramPdf(
  doc: jsPDF,
  voicing: FrettedVoicing,
  x: number,
  y: number,
  cellW: number
): void {
  const numStrings = 6;
  const numFrets = 4;
  const gridW = 10.5;
  const gridH = 9.6;
  const stringSpacing = gridW / (numStrings - 1);
  const fretSpacing = gridH / numFrets;
  const gridX = x + (cellW - gridW) / 2;
  const gridY = y + 6.8;

  // 1. Chord Symbol Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...PDF_COLORS.ink);
  doc.text(sanitizePdfText(voicing.chord), x + cellW / 2, y + 3.2, { align: 'center' });

  // 2. Nut or Base Fret Indicator
  if (voicing.baseFret <= 1) {
    doc.setFillColor(...PDF_COLORS.ink);
    doc.rect(gridX - 0.15, gridY - 0.65, gridW + 0.3, 0.8, 'F');
  } else {
    doc.setDrawColor(...PDF_COLORS.ruleDark);
    doc.setLineWidth(0.25);
    doc.line(gridX, gridY, gridX + gridW, gridY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(...PDF_COLORS.slate);
    doc.text(`${voicing.baseFret}fr`, gridX - 1.1, gridY + fretSpacing * 0.72, { align: 'right' });
  }

  // 3. Fret Lines (horizontal)
  doc.setDrawColor(165, 165, 172);
  doc.setLineWidth(0.2);
  for (let f = 1; f <= numFrets; f++) {
    const fy = gridY + f * fretSpacing;
    doc.line(gridX, fy, gridX + gridW, fy);
  }

  // 4. String Lines (vertical)
  doc.setDrawColor(115, 115, 122);
  doc.setLineWidth(0.22);
  for (let s = 0; s < numStrings; s++) {
    const sx = gridX + s * stringSpacing;
    doc.line(sx, gridY, sx, gridY + gridH);
  }

  // 5. Barre bar (if present)
  if (voicing.barre && voicing.barre > 0) {
    const relBarre = voicing.barre - voicing.baseFret + 1;
    if (relBarre >= 1 && relBarre <= numFrets) {
      const barreStrings = voicing.frets
        .map((f, idx) => (f === voicing.barre ? idx : -1))
        .filter((idx) => idx >= 0);
      if (barreStrings.length >= 2) {
        const minS = Math.min(...barreStrings);
        const maxS = Math.max(...barreStrings);
        const bx1 = gridX + minS * stringSpacing - 0.65;
        const bx2 = gridX + maxS * stringSpacing + 0.65;
        const by = gridY + (relBarre - 0.5) * fretSpacing;
        doc.setFillColor(...PDF_COLORS.ink);
        doc.roundedRect(bx1, by - 0.72, bx2 - bx1, 1.44, 0.7, 0.7, 'F');
      }
    }
  }

  // 6. Open/Muted Markers & Finger Dots
  for (let s = 0; s < numStrings; s++) {
    const fret = voicing.frets[s] ?? -1;
    const sx = gridX + s * stringSpacing;

    if (fret < 0) {
      // Vector 'X' above nut
      const cy = gridY - 1.65;
      const r = 0.52;
      doc.setDrawColor(...PDF_COLORS.slate);
      doc.setLineWidth(0.25);
      doc.line(sx - r, cy - r, sx + r, cy + r);
      doc.line(sx - r, cy + r, sx + r, cy - r);
    } else if (fret === 0) {
      // Vector 'O' above nut
      const cy = gridY - 1.65;
      doc.setDrawColor(...PDF_COLORS.ink);
      doc.setLineWidth(0.24);
      doc.circle(sx, cy, 0.55, 'S');
    } else {
      const relFret = fret - voicing.baseFret + 1;
      if (relFret >= 1 && relFret <= numFrets) {
        const dy = gridY + (relFret - 0.5) * fretSpacing;
        doc.setFillColor(...PDF_COLORS.ink);
        doc.circle(sx, dy, 0.74, 'F');
      }
    }
  }
}

/**
 * Builds the complete jsPDF commercial songbook document for either an Album or a custom song list.
 * Exposed separately from file saving so it can also be unit-tested cleanly.
 */
export async function buildSongbookPdfDocument(
  songs: Song[],
  options: SongbookExportOptions = {}
): Promise<jsPDF> {
  const {
    album,
    title = album?.title || siteMetadata.name || 'Cancionero de Versos Perdidos',
    subtitle = album
      ? 'Edición Songbook para Atril · Letras, Acordes y Diagramas de Guitarra'
      : siteMetadata.subtitle || 'Letras, acordes y notas de ensayo para atril',
    author = album?.artist || siteMetadata.author || 'Tony Bolaño',
    showChords = true,
    chordPosition = 'above',
    accidentalPreference = 'sharps',
    semitonesMap = {},
    defaultSemitones = 0,
    fontSize = 'base',
    includeCover = songs.length > 1 || Boolean(album),
    includeIndex = songs.length > 1 || Boolean(album),
    includeNotes = true,
    includeChordDiagrams = showChords,
    trackNumbers = {},
    editionLabel = 'EDICIÓN OFICIAL PARA ATRIL'
  } = options;

  const { jsPDF: JsPDFCtor } = await import('jspdf');
  const doc = new JsPDFCtor({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
  const margin = 17;
  const contentWidth = pageWidth - margin * 2; // 176mm
  const topHeaderY = 12;
  const contentStartY = 20;
  const bottomSafeY = pageHeight - 17; // 280mm

  const scaleFactor = fontSize === 'sm' ? 0.92 : fontSize === 'lg' ? 1.08 : 1;
  const lyricFontPt = 10.5 * scaleFactor;
  const chordFontPt = 8.4 * scaleFactor;
  const stackedLineStep = 8.6 * scaleFactor;
  const plainLineStep = 5.4 * scaleFactor;

  const albumResolution = album ? resolveAlbumSongsInOrder(album, songs) : null;
  const resolvedTrackNumbers: Record<string, number> = albumResolution
    ? { ...albumResolution.trackNumbers, ...trackNumbers }
    : trackNumbers;

  const totalTracksCount = albumResolution
    ? albumResolution.orderedTracks.length
    : songs.length;

  const totalDurationText = albumResolution?.totalDurationLabel || (() => {
    let secs = 0;
    for (const s of songs) {
      if (s.duration) {
        const parts = s.duration.split(':').map(Number);
        if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
          secs += parts[0] * 60 + parts[1];
        }
      }
    }
    if (secs <= 0) return null;
    const m = Math.floor(secs / 60);
    const r = secs % 60;
    return r > 0 ? `${m} min ${r} s` : `${m} min`;
  })();

  const coverDataUrl = includeCover && album ? await loadAlbumCoverDataUrl(album) : null;

  let isFirstPage = true;
  const addFreshPage = () => {
    if (!isFirstPage) {
      doc.addPage();
    }
    isFirstPage = false;
  };

  // --------------------------------------------------------------------------
  // 1. COMMERCIAL FRONT COVER (Portada Editorial)
  // --------------------------------------------------------------------------
  if (includeCover) {
    addFreshPage();

    // Outer double border frame
    doc.setDrawColor(...PDF_COLORS.ruleDark);
    doc.setLineWidth(0.9);
    doc.rect(12, 12, pageWidth - 24, pageHeight - 24);
    doc.setLineWidth(0.25);
    doc.setDrawColor(...PDF_COLORS.gold);
    doc.rect(14.5, 14.5, pageWidth - 29, pageHeight - 29);

    // Top edition kicker
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...PDF_COLORS.accent);
    doc.text(sanitizePdfText(editionLabel.toUpperCase()), pageWidth / 2, 27, {
      align: 'center',
      charSpace: 1.2
    });

    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.3);
    doc.line(margin + 15, 31, pageWidth - margin - 15, 31);

    // Artwork showcase (Album Cover or Vector Emblem)
    const artSize = 86;
    const artX = (pageWidth - artSize) / 2;
    const artY = 42;

    if (coverDataUrl) {
      // Soft matte framing
      doc.setFillColor(...PDF_COLORS.paperTint);
      doc.setDrawColor(...PDF_COLORS.ruleLight);
      doc.setLineWidth(0.4);
      doc.rect(artX - 3, artY - 3, artSize + 6, artSize + 6, 'FD');

      doc.addImage(coverDataUrl, 'JPEG', artX, artY, artSize, artSize);

      doc.setDrawColor(...PDF_COLORS.ruleDark);
      doc.setLineWidth(0.35);
      doc.rect(artX, artY, artSize, artSize, 'S');
    } else {
      drawVectorVinylCoverEmblem(doc, pageWidth / 2, artY + artSize / 2, 37, title);
    }

    // Album / Book Title
    let coverCursorY = artY + artSize + 22;
    doc.setFont('times', 'bold');
    doc.setFontSize(28);
    doc.setTextColor(...PDF_COLORS.ink);
    const titleLines = doc.splitTextToSize(sanitizePdfText(title), contentWidth - 18);
    doc.text(titleLines, pageWidth / 2, coverCursorY, { align: 'center' });
    coverCursorY += titleLines.length * 10.5 + 3;

    // Subtitle
    doc.setFont('times', 'italic');
    doc.setFontSize(12.5);
    doc.setTextColor(...PDF_COLORS.slate);
    const subLines = doc.splitTextToSize(sanitizePdfText(subtitle), contentWidth - 26);
    doc.text(subLines, pageWidth / 2, coverCursorY, { align: 'center' });
    coverCursorY += subLines.length * 5.8 + 8;

    // Ornamental divider
    drawDiamondOrnament(doc, pageWidth / 2, coverCursorY, 28);
    coverCursorY += 13;

    // Artist & Metadata
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...PDF_COLORS.ink);
    doc.text(sanitizePdfText(author).toUpperCase(), pageWidth / 2, coverCursorY, {
      align: 'center',
      charSpace: 0.9
    });
    coverCursorY += 7.5;

    const metaParts: string[] = [];
    metaParts.push(`${songs.length} ${songs.length === 1 ? 'canción' : 'canciones'}`);
    if (totalDurationText) metaParts.push(totalDurationText);
    if (album?.year) metaParts.push(String(album.year));
    else metaParts.push(String(new Date().getFullYear()));

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...PDF_COLORS.slate);
    doc.text(sanitizePdfText(metaParts.join('  ·  ')), pageWidth / 2, coverCursorY, {
      align: 'center'
    });

    // Bottom Imprint
    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.25);
    doc.line(margin + 25, pageHeight - 36, pageWidth - margin - 25, pageHeight - 36);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...PDF_COLORS.slate);
    doc.text(
      sanitizePdfText((siteMetadata.name || 'CANCIONERO DE VERSOS PERDIDOS').toUpperCase()),
      pageWidth / 2,
      pageHeight - 29,
      { align: 'center', charSpace: 0.8 }
    );

    doc.setFont('times', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...PDF_COLORS.muted);
    doc.text(
      album
        ? 'Colección completa ordenada según la secuencia original del álbum · Formato Atril A4'
        : 'Edición optimizada para lectura en atril, ensayos en estudio y directo acústico',
      pageWidth / 2,
      pageHeight - 23.5,
      { align: 'center' }
    );
  }

  // --------------------------------------------------------------------------
  // 2. INSIDE CREDITS, LINER NOTES & READING GUIDE (Página de Créditos y Guía)
  // --------------------------------------------------------------------------
  if (includeCover && (album || includeChordDiagrams)) {
    addFreshPage();
    let cy = contentStartY + 4;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...PDF_COLORS.accent);
    doc.text(album ? 'FICHA TÉCNICA Y NOTAS DE EDICIÓN' : 'GUÍA DE LECTURA PARA ATRIL', margin, cy);
    cy += 7;

    doc.setFont('times', 'bold');
    doc.setFontSize(20);
    doc.setTextColor(...PDF_COLORS.ink);
    doc.text(sanitizePdfText(title), margin, cy);
    cy += 6;

    doc.setFont('times', 'italic');
    doc.setFontSize(11);
    doc.setTextColor(...PDF_COLORS.slate);
    doc.text(
      sanitizePdfText(`${author}${album?.year ? ` · Publicado en ${album.year}` : ''}`),
      margin,
      cy
    );
    cy += 5;

    doc.setDrawColor(...PDF_COLORS.ruleDark);
    doc.setLineWidth(0.5);
    doc.line(margin, cy, pageWidth - margin, cy);
    cy += 9;

    // Summary specs box
    const uniqueTunings = Array.from(
      new Set(songs.map((s) => s.tuning?.trim() || 'Estándar (EADGBE)'))
    );
    const summaryRows: Array<[string, string]> = [
      ['Obra / Repertorio', sanitizePdfText(title)],
      ['Artista / Autor', sanitizePdfText(author)],
      [
        'Contenido',
        `${songs.length} ${songs.length === 1 ? 'partitura' : 'partituras'} con letra${showChords ? ' y cifrado armónico' : ''}`
      ],
      ['Duración estimada', totalDurationText || 'No especificada'],
      ['Afinaciones', sanitizePdfText(uniqueTunings.join(' · '))],
      ['Cifrado', showChords ? (chordPosition === 'above' ? 'Acordes sobre la sílaba exacta' : 'Acordes en línea [Am]') : 'Solo letra']
    ];

    doc.setFillColor(...PDF_COLORS.paperTint);
    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.3);
    const boxH = summaryRows.length * 6.5 + 6;
    doc.roundedRect(margin, cy, contentWidth, boxH, 1.5, 1.5, 'FD');

    let rowY = cy + 6;
    for (const [label, value] of summaryRows) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(...PDF_COLORS.slate);
      doc.text(label.toUpperCase(), margin + 4, rowY);

      doc.setFont('times', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(...PDF_COLORS.ink);
      const valText = doc.splitTextToSize(value, contentWidth - 52)[0] || '';
      doc.text(valText, margin + 46, rowY);
      rowY += 6.5;
    }
    cy += boxH + 10;

    // Album Liner Notes (if present)
    if (album?.notes && album.notes.trim()) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...PDF_COLORS.accent);
      doc.text('NOTAS DEL ÁLBUM', margin, cy);
      cy += 5;

      const noteLines = doc.splitTextToSize(sanitizePdfText(album.notes.trim()), contentWidth - 10);
      const notesBoxH = noteLines.length * 5.2 + 8;

      doc.setFillColor(...PDF_COLORS.accentSoft);
      doc.rect(margin, cy, contentWidth, notesBoxH, 'F');
      doc.setFillColor(...PDF_COLORS.accent);
      doc.rect(margin, cy, 1.4, notesBoxH, 'F');

      doc.setFont('times', 'italic');
      doc.setFontSize(10);
      doc.setTextColor(...PDF_COLORS.ink);
      doc.text(noteLines, margin + 5.5, cy + 6);
      cy += notesBoxH + 12;
    }

    // Visual Notation & Chord Diagram Reading Guide
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...PDF_COLORS.ink);
    doc.text('GUÍA DE LECTURA Y SIMBOLOGÍA PARA ATRIL', margin, cy);
    cy += 3;
    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.25);
    doc.line(margin, cy, pageWidth - margin, cy);
    cy += 7;

    if (showChords && includeChordDiagrams) {
      const sampleVoicing = getGuitarVoicing('C', 'Estándar (EADGBE)');
      drawChordDiagramPdf(doc, sampleVoicing, margin, cy, 24);

      const guideX = margin + 30;
      const guideItems = [
        '• Diagrama de guitarra: líneas verticales = cuerdas (6ª grave a la izquierda -> 1ª aguda a la derecha).',
        '• "x" encima de la cejuela = cuerda apagada/muda; "o" = cuerda tocada al aire.',
        '• Barra gruesa superior = cejuela (traste 1). Indicador lateral (ej. "3fr") = traste inicial.',
        '• Barra horizontal entre cuerdas = cejilla con el dedo índice.',
        '• Acordes sobre sílaba: el cambio armónico ocurre exactamente en la sílaba bajo el acorde.',
        '• Bloques con barra lateral destacada señalan Estribillos y secciones principales.'
      ];
      doc.setFont('times', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(...PDF_COLORS.slate);
      let gy = cy + 3;
      for (const item of guideItems) {
        const wrapped = doc.splitTextToSize(sanitizePdfText(item), contentWidth - 32);
        doc.text(wrapped, guideX, gy);
        gy += wrapped.length * 4.5 + 1.2;
      }
      cy = Math.max(cy + 30, gy + 6);
    } else {
      const guideItems = [
        '• Formato optimizado para lectura en atril con secciones indivisibles por página.',
        '• Cada canción comienza en página nueva para evitar pasos de página innecesarios en directo.'
      ];
      doc.setFont('times', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(...PDF_COLORS.slate);
      for (const item of guideItems) {
        doc.text(sanitizePdfText(item), margin, cy);
        cy += 5.5;
      }
      cy += 6;
    }

    // Note any missing tracks if an album track has no linked song sheet yet
    if (albumResolution && albumResolution.missingTracks.length > 0 && cy < bottomSafeY - 22) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(...PDF_COLORS.slate);
      doc.text('PISTAS SIN FICHA DE LETRA/ACORDES EN EL CATÁLOGO:', margin, cy);
      cy += 4.5;
      doc.setFont('times', 'italic');
      doc.setFontSize(9);
      const missingText = albumResolution.missingTracks
        .map((t) => `${String(t.order).padStart(2, '0')}. ${sanitizePdfText(t.title)}`)
        .join('  ·  ');
      const wrappedMissing = doc.splitTextToSize(missingText, contentWidth);
      doc.text(wrappedMissing, margin, cy);
    }
  }

  // --------------------------------------------------------------------------
  // 3. RESERVE TABLE OF CONTENTS PAGES (Rendered in Pass 2 with Exact Page Numbers)
  // --------------------------------------------------------------------------
  const tocEntriesCount = albumResolution ? albumResolution.orderedTracks.length : songs.length;
  const tocRowsPerPage = 21;
  const tocPageCount = includeIndex ? Math.max(1, Math.ceil(tocEntriesCount / tocRowsPerPage)) : 0;
  const tocPageNumbers: number[] = [];

  if (includeIndex) {
    for (let i = 0; i < tocPageCount; i++) {
      addFreshPage();
      tocPageNumbers.push(doc.getCurrentPageInfo().pageNumber);
    }
  }

  // --------------------------------------------------------------------------
  // 4. RENDER SONG SHEETS (Recording exact start page for TOC links)
  // --------------------------------------------------------------------------
  const songStartPageMap = new Map<string, number>();

  const drawContinuationHeader = (songTitle: string, trackNum: number) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...PDF_COLORS.slate);
    const leftText = `${String(trackNum).padStart(2, '0')} · ${sanitizePdfText(songTitle).toUpperCase()} (cont.)`;
    doc.text(leftText, margin, topHeaderY);
    doc.setFont('helvetica', 'normal');
    doc.text(sanitizePdfText(title), pageWidth - margin, topHeaderY, { align: 'right' });

    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.25);
    doc.line(margin, topHeaderY + 2.5, pageWidth - margin, topHeaderY + 2.5);
  };

  songs.forEach((song, songIdx) => {
    addFreshPage();
    const startPage = doc.getCurrentPageInfo().pageNumber;
    songStartPageMap.set(song.id, startPage);

    const trackNum = resolvedTrackNumbers[song.id] ?? songIdx + 1;
    const semitones = semitonesMap[song.id] ?? defaultSemitones;
    const currentKey = transposeChord(song.key, semitones, accidentalPreference);
    const displayedLyrics = transposeLyrics(song.lyrics, semitones, accidentalPreference);

    let cursorY = contentStartY;

    // Top Song Folio Strip
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(...PDF_COLORS.accent);
    const trackLabel = album
      ? `PISTA ${String(trackNum).padStart(2, '0')} DE ${String(totalTracksCount).padStart(2, '0')}`
      : `PIEZA ${String(trackNum).padStart(2, '0')} DE ${String(totalTracksCount).padStart(2, '0')}`;
    doc.text(trackLabel, margin, topHeaderY);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...PDF_COLORS.slate);
    const rightHeader = album
      ? `${sanitizePdfText(album.title)} · ${sanitizePdfText(song.genre)}`
      : `${sanitizePdfText(song.genre)} · ${song.year}`;
    doc.text(rightHeader, pageWidth - margin, topHeaderY, { align: 'right' });

    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.25);
    doc.line(margin, topHeaderY + 2.5, pageWidth - margin, topHeaderY + 2.5);

    // Song Title
    doc.setFont('times', 'bold');
    doc.setFontSize(22);
    doc.setTextColor(...PDF_COLORS.ink);
    const songTitleLines = doc.splitTextToSize(sanitizePdfText(song.title), contentWidth);
    doc.text(songTitleLines, margin, cursorY + 2);
    cursorY += songTitleLines.length * 8 + 2;

    // Technical Metadata Strip (5 columns if duration exists, 4 otherwise)
    const albumTrackMeta = albumResolution?.orderedTracks.find((t) => t.song?.id === song.id);
    const effectiveDuration = albumTrackMeta?.duration || song.duration;

    const specs: Array<{ label: string; value: string; highlight?: boolean }> = [
      {
        label: 'TONALIDAD',
        value:
          semitones === 0
            ? sanitizePdfText(currentKey || '—')
            : `${sanitizePdfText(currentKey)} (${semitones > 0 ? `+${semitones}` : semitones})`,
        highlight: true
      },
      { label: 'COMPÁS', value: sanitizePdfText(song.timeSignature || '4/4') },
      { label: 'TEMPO', value: song.tempo ? `${song.tempo} BPM` : 'Libre' },
      { label: 'AFINACIÓN', value: sanitizePdfText(song.tuning || 'Estándar (EADGBE)') }
    ];
    if (effectiveDuration) {
      specs.push({ label: 'DURACIÓN', value: sanitizePdfText(effectiveDuration) });
    }

    const specBoxH = 12.5;
    doc.setFillColor(...PDF_COLORS.paperTint);
    doc.setDrawColor(...PDF_COLORS.ruleDark);
    doc.setLineWidth(0.35);
    doc.line(margin, cursorY, pageWidth - margin, cursorY);
    doc.rect(margin, cursorY, contentWidth, specBoxH, 'F');
    doc.setDrawColor(...PDF_COLORS.ruleDark);
    doc.line(margin, cursorY, pageWidth - margin, cursorY);
    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.line(margin, cursorY + specBoxH, pageWidth - margin, cursorY + specBoxH);

    const colW = contentWidth / specs.length;
    specs.forEach((spec, idx) => {
      const colX = margin + idx * colW;
      if (idx > 0) {
        doc.setDrawColor(...PDF_COLORS.ruleLight);
        doc.setLineWidth(0.2);
        doc.line(colX, cursorY + 2.2, colX, cursorY + specBoxH - 2.2);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.6);
      doc.setTextColor(...PDF_COLORS.slate);
      doc.text(spec.label, colX + 2.8, cursorY + 4.3);

      doc.setFont('helvetica', spec.highlight ? 'bold' : 'normal');
      doc.setFontSize(8.8);
      if (spec.highlight) {
        doc.setTextColor(...PDF_COLORS.accent);
      } else {
        doc.setTextColor(...PDF_COLORS.ink);
      }
      const maxVal = doc.splitTextToSize(spec.value, colW - 5)[0] || spec.value;
      doc.text(maxVal, colX + 2.8, cursorY + 9.6);
    });

    cursorY += specBoxH + 5;

    // Chord Diagrams Vocabulary Strip (Guitar voicings used in this song)
    if (showChords && includeChordDiagrams) {
      const uniqueChords = extractUniqueChordsFromLyrics(displayedLyrics);
      if (uniqueChords.length > 0) {
        const maxDiagramsPerRow = 7;
        const cellW = contentWidth / maxDiagramsPerRow; // ~25.1mm
        const rowH = 20.5;
        const cappedChords = uniqueChords.slice(0, 21); // up to 3 clean rows
        const numRows = Math.ceil(cappedChords.length / maxDiagramsPerRow);
        const totalDiagramsH = 5.5 + numRows * rowH + 2;

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        doc.setTextColor(...PDF_COLORS.slate);
        doc.text(
          `VOCABULARIO DE ACORDES (${cappedChords.length}${uniqueChords.length > cappedChords.length ? ` de ${uniqueChords.length}` : ''})`,
          margin,
          cursorY + 2
        );
        cursorY += 4.5;

        doc.setFillColor(253, 252, 250);
        doc.setDrawColor(...PDF_COLORS.ruleLight);
        doc.setLineWidth(0.25);
        doc.roundedRect(margin, cursorY, contentWidth, numRows * rowH + 2.5, 1.2, 1.2, 'FD');

        cappedChords.forEach((chordSymbol, cIdx) => {
          const row = Math.floor(cIdx / maxDiagramsPerRow);
          const col = cIdx % maxDiagramsPerRow;
          const dx = margin + col * cellW;
          const dy = cursorY + 1.5 + row * rowH;
          const voicing = getGuitarVoicing(chordSymbol, song.tuning);
          drawChordDiagramPdf(doc, voicing, dx, dy, cellW);
        });

        cursorY += totalDiagramsH + 2;
      }
    }

    const ensureSongSpace = (neededH: number) => {
      if (cursorY + neededH > bottomSafeY) {
        doc.addPage();
        drawContinuationHeader(song.title, trackNum);
        cursorY = contentStartY;
      }
    };

    // Estimate a lyric line's rendered height (accounting for wraps)
    const measureLineHeight = (line: string): number => {
      const trimmed = line.trim();
      if (!trimmed) return 3.2;

      if (showChords && /\[([A-G][#b]?[^\]]*)\]/.test(line)) {
        if (isChordOnlyLine(line)) {
          return 7.5;
        }
        if (chordPosition === 'above') {
          const segments = parseLyricLine(line);
          let posX = margin;
          let wraps = 1;
          for (const seg of segments) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(chordFontPt);
            const cText = sanitizePdfText(seg.chord || '');
            const cW = cText ? doc.getTextWidth(cText) + 2.0 : 0;

            doc.setFont('times', 'normal');
            doc.setFontSize(lyricFontPt);
            const lText = sanitizePdfText(seg.text || '');
            const lW = lText ? doc.getTextWidth(lText) : 0;
            const segW = Math.max(cW, lW);

            if (posX + segW > pageWidth - margin && posX > margin) {
              wraps++;
              posX = margin;
            }
            posX += segW;
          }
          return wraps * stackedLineStep;
        }
        // Inline
        const plainApprox = sanitizePdfText(line.replace(/\[|\]/g, ' '));
        doc.setFont('times', 'normal');
        doc.setFontSize(lyricFontPt);
        const wrapped = doc.splitTextToSize(plainApprox, contentWidth - 6);
        return wrapped.length * (plainLineStep + 0.6);
      }

      const cleanLine = sanitizePdfText(line.replace(/\[[^\]]+\]/g, ''));
      doc.setFont('times', 'normal');
      doc.setFontSize(lyricFontPt);
      const splitLines = doc.splitTextToSize(cleanLine, contentWidth - 6);
      return Math.max(1, splitLines.length) * plainLineStep;
    };

    // Parse into Sections and keep sections together when possible
    const sections = parseLyricsIntoSections(displayedLyrics);
    const maxSinglePageHeight = bottomSafeY - contentStartY;

    sections.forEach((sec) => {
      const headerH = sec.title ? 8.5 : 0;
      const bodyH = sec.lines.reduce((acc, l) => acc + measureLineHeight(l), 0);
      const totalSecH = headerH + bodyH + 4;

      if (totalSecH <= maxSinglePageHeight && cursorY + totalSecH > bottomSafeY) {
        doc.addPage();
        drawContinuationHeader(song.title, trackNum);
        cursorY = contentStartY;
      }

      const indentX = sec.isChorus ? margin + 3.8 : margin;
      const effectiveRight = pageWidth - margin;
      const effectiveWidth = effectiveRight - indentX;

      if (sec.title) {
        ensureSongSpace(13);
        cursorY += 1.5;
        const secLabel = sanitizePdfText(sec.title).toUpperCase();
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        if (sec.isChorus) {
          doc.setTextColor(...PDF_COLORS.accent);
          doc.text(`[ ${secLabel} ]`, margin, cursorY);
          cursorY += 1.6;
          doc.setDrawColor(...PDF_COLORS.accent);
          doc.setLineWidth(0.4);
          doc.line(margin, cursorY, margin + doc.getTextWidth(`[ ${secLabel} ]`) + 4, cursorY);
        } else {
          doc.setTextColor(...PDF_COLORS.slate);
          doc.text(secLabel, margin, cursorY);
          cursorY += 1.6;
          doc.setDrawColor(...PDF_COLORS.ruleLight);
          doc.setLineWidth(0.25);
          doc.line(margin, cursorY, margin + Math.max(26, doc.getTextWidth(secLabel) + 4), cursorY);
        }
        cursorY += 4.8;
      }

      const sectionBodyStartY = cursorY;

      sec.lines.forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed) {
          cursorY += 3.2;
          return;
        }

        if (showChords && /\[([A-G][#b]?[^\]]*)\]/.test(line)) {
          // Chord-only instrumental progression line (e.g. Intro / Solo / Outro)
          if (isChordOnlyLine(line)) {
            const chords = extractChordsInOrder(line);
            ensureSongSpace(8);

            let cx = indentX;
            const barY = cursorY + 1;
            doc.setFillColor(...PDF_COLORS.paperTint);
            doc.setDrawColor(...PDF_COLORS.ruleLight);
            doc.setLineWidth(0.2);

            // Render chord progression strip cleanly
            chords.forEach((ch, idx) => {
              const sanitized = sanitizePdfText(ch);
              doc.setFont('helvetica', 'bold');
              doc.setFontSize(chordFontPt + 0.4);
              const w = doc.getTextWidth(sanitized) + 5.5;
              if (cx + w > effectiveRight && cx > indentX) {
                cursorY += 7.2;
                ensureSongSpace(7.5);
                cx = indentX;
              }
              doc.setFillColor(...PDF_COLORS.paperTint);
              doc.setDrawColor(...PDF_COLORS.ruleLight);
              doc.roundedRect(cx, cursorY - 3.6, w, 5.4, 0.8, 0.8, 'FD');
              doc.setTextColor(...PDF_COLORS.accent);
              doc.text(sanitized, cx + w / 2, cursorY + 0.1, { align: 'center' });
              cx += w + (idx < chords.length - 1 ? 1.8 : 0);
            });
            void barY;
            cursorY += 7.2;
            return;
          }

          if (chordPosition === 'above') {
            const segments = parseLyricLine(line);
            ensureSongSpace(stackedLineStep + 2);
            let posX = indentX;

            segments.forEach((seg) => {
              doc.setFont('helvetica', 'bold');
              doc.setFontSize(chordFontPt);
              const chordText = sanitizePdfText(seg.chord || '');
              const chordW = chordText ? doc.getTextWidth(chordText) + 2.0 : 0;

              doc.setFont('times', 'normal');
              doc.setFontSize(lyricFontPt);
              const lyricText = sanitizePdfText(seg.text || '');
              const lyricW = lyricText ? doc.getTextWidth(lyricText) : 0;
              const segW = Math.max(chordW, lyricW);

              if (posX + segW > effectiveRight && posX > indentX) {
                cursorY += stackedLineStep;
                ensureSongSpace(stackedLineStep + 2);
                posX = indentX;
              }

              if (chordText) {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(chordFontPt);
                doc.setTextColor(...PDF_COLORS.accent);
                doc.text(chordText, posX, cursorY - 0.8);
              }

              if (lyricText) {
                doc.setFont('times', 'normal');
                doc.setFontSize(lyricFontPt);
                doc.setTextColor(...PDF_COLORS.ink);
                doc.text(lyricText, posX, cursorY + 3.6);
              }

              posX += segW;
            });

            cursorY += stackedLineStep;
          } else {
            // Inline chords
            const parts = line.split(/(\[[A-G][#b]?[^\]]*\])/g);
            ensureSongSpace(plainLineStep + 1);
            let posX = indentX;

            parts.forEach((part) => {
              if (part.startsWith('[') && part.endsWith(']')) {
                const chord = sanitizePdfText(part.slice(1, -1));
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(chordFontPt);
                const tagText = `[${chord}] `;
                const chordW = doc.getTextWidth(tagText);
                if (posX + chordW > effectiveRight && posX > indentX) {
                  cursorY += plainLineStep + 0.6;
                  ensureSongSpace(plainLineStep + 1);
                  posX = indentX;
                }
                doc.setTextColor(...PDF_COLORS.accent);
                doc.text(tagText, posX, cursorY);
                posX += chordW;
              } else if (part) {
                doc.setFont('times', 'normal');
                doc.setFontSize(lyricFontPt);
                doc.setTextColor(...PDF_COLORS.ink);
                const words = sanitizePdfText(part).split(' ');
                words.forEach((word, wIdx) => {
                  const wText = wIdx === 0 ? word : ' ' + word;
                  if (!wText) return;
                  const wW = doc.getTextWidth(wText);
                  if (posX + wW > effectiveRight && posX > indentX) {
                    cursorY += plainLineStep + 0.6;
                    ensureSongSpace(plainLineStep + 1);
                    posX = indentX;
                  }
                  doc.text(wText, posX, cursorY);
                  posX += wW;
                });
              }
            });
            cursorY += plainLineStep + 0.6;
          }
        } else {
          // Plain lyric line
          const cleanLine = sanitizePdfText(line.replace(/\[[^\]]+\]/g, ''));
          doc.setFont('times', 'normal');
          doc.setFontSize(lyricFontPt);
          doc.setTextColor(...PDF_COLORS.ink);
          const splitLines = doc.splitTextToSize(cleanLine, effectiveWidth);
          splitLines.forEach((sLine: string) => {
            ensureSongSpace(plainLineStep + 1);
            doc.text(sLine, indentX, cursorY);
            cursorY += plainLineStep;
          });
        }
      });

      // Draw Chorus left vertical accent stripe if section remained on same page
      if (sec.isChorus && cursorY > sectionBodyStartY) {
        doc.setFillColor(...PDF_COLORS.accent);
        doc.rect(margin + 0.5, sectionBodyStartY - 2.5, 0.85, cursorY - sectionBodyStartY + 0.5, 'F');
      }

      cursorY += 3.5;
    });

    // Performance & Arrangement Notes Box
    if (includeNotes && song.notes && song.notes.trim()) {
      const noteLines = doc.splitTextToSize(sanitizePdfText(song.notes.trim()), contentWidth - 10);
      const boxH = noteLines.length * 4.5 + 10;
      ensureSongSpace(boxH + 6);
      cursorY += 3;

      doc.setFillColor(...PDF_COLORS.paperTint);
      doc.setDrawColor(...PDF_COLORS.ruleLight);
      doc.setLineWidth(0.25);
      doc.rect(margin, cursorY, contentWidth, boxH, 'FD');

      doc.setFillColor(...PDF_COLORS.gold);
      doc.rect(margin, cursorY, 1.2, boxH, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...PDF_COLORS.slate);
      doc.text('NOTAS DE INTERPRETACIÓN & ARREGLOS', margin + 4.5, cursorY + 4.8);

      doc.setFont('times', 'italic');
      doc.setFontSize(9.2);
      doc.setTextColor(...PDF_COLORS.ink);
      doc.text(noteLines, margin + 4.5, cursorY + 9.5);
    }
  });

  // --------------------------------------------------------------------------
  // 5. POPULATE TABLE OF CONTENTS WITH EXACT PAGE NUMBERS & INTERNAL LINKS
  // --------------------------------------------------------------------------
  if (includeIndex && tocPageNumbers.length > 0) {
    const entries = albumResolution
      ? albumResolution.orderedTracks.map((tr) => ({
          order: tr.order,
          title: tr.title,
          duration: tr.duration || tr.song?.duration,
          song: tr.song
        }))
      : songs.map((s, idx) => ({
          order: resolvedTrackNumbers[s.id] ?? idx + 1,
          title: s.title,
          duration: s.duration,
          song: s
        }));

    tocPageNumbers.forEach((tocPageNum, pageSliceIdx) => {
      doc.setPage(tocPageNum);
      let cy = contentStartY + 3;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(...PDF_COLORS.accent);
      doc.text(
        album ? 'ORDEN OFICIAL DEL DISCO · SONGBOOK' : 'REPERTORIO & ESTRUCTURA ARMÓNICA',
        margin,
        cy
      );
      cy += 7;

      doc.setFont('times', 'bold');
      doc.setFontSize(22);
      doc.setTextColor(...PDF_COLORS.ink);
      doc.text(
        pageSliceIdx === 0 ? 'Índice de Canciones' : 'Índice de Canciones (cont.)',
        margin,
        cy
      );
      cy += 4.5;

      doc.setFont('times', 'italic');
      doc.setFontSize(10.5);
      doc.setTextColor(...PDF_COLORS.slate);
      doc.text(sanitizePdfText(`${title} — ${author}`), margin, cy);
      cy += 4.5;

      doc.setDrawColor(...PDF_COLORS.ruleDark);
      doc.setLineWidth(0.5);
      doc.line(margin, cy, pageWidth - margin, cy);
      cy += 9;

      // Column headers
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...PDF_COLORS.slate);
      doc.text('PISTA', margin, cy);
      doc.text('TÍTULO Y DATOS MUSICALES', margin + 12, cy);
      doc.text('PÁG.', pageWidth - margin, cy, { align: 'right' });
      cy += 3;

      doc.setDrawColor(...PDF_COLORS.ruleLight);
      doc.setLineWidth(0.2);
      doc.line(margin, cy, pageWidth - margin, cy);
      cy += 6;

      const slice = entries.slice(
        pageSliceIdx * tocRowsPerPage,
        (pageSliceIdx + 1) * tocRowsPerPage
      );

      slice.forEach((entry) => {
        const song = entry.song;
        const targetPage = song ? songStartPageMap.get(song.id) : undefined;
        const semitones = song ? semitonesMap[song.id] ?? defaultSemitones : 0;
        const currentKey = song ? transposeChord(song.key, semitones, accidentalPreference) : '';

        // Track Number
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(...PDF_COLORS.accent);
        doc.text(`${String(entry.order).padStart(2, '0')}`, margin + 4.5, cy, { align: 'right' });

        // Song Title
        doc.setFont('times', 'bold');
        doc.setFontSize(11.5);
        doc.setTextColor(...(song ? PDF_COLORS.ink : PDF_COLORS.muted));
        const safeTitle = sanitizePdfText(entry.title);
        doc.text(safeTitle, margin + 12, cy);
        const titleW = doc.getTextWidth(safeTitle);

        // Right-aligned Page Number
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.setTextColor(...(targetPage ? PDF_COLORS.ink : PDF_COLORS.muted));
        const pageStr = targetPage ? String(targetPage) : '—';
        doc.text(pageStr, pageWidth - margin, cy, { align: 'right' });
        const pageStrW = doc.getTextWidth(pageStr);

        // Meta Info (placed before page number)
        const metaItems: string[] = [];
        if (song) {
          if (currentKey) metaItems.push(currentKey);
          metaItems.push(song.timeSignature || '4/4');
          if (song.tempo) metaItems.push(`${song.tempo} BPM`);
          if (entry.duration) metaItems.push(entry.duration);
        } else {
          metaItems.push('Sin ficha en catálogo');
        }
        const metaStr = sanitizePdfText(metaItems.join(' · '));
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(...PDF_COLORS.slate);
        const metaRightX = pageWidth - margin - pageStrW - 6;
        doc.text(metaStr, metaRightX, cy, { align: 'right' });
        const metaW = doc.getTextWidth(metaStr);

        // Dotted leader between title and meta
        const dotStartX = margin + 12 + titleW + 3;
        const dotEndX = metaRightX - metaW - 3;
        if (dotEndX > dotStartX + 4) {
          doc.setDrawColor(...PDF_COLORS.ruleLight);
          doc.setLineWidth(0.25);
          (doc as unknown as { setLineDashPattern?: (a: number[], p: number) => void }).setLineDashPattern?.([0.6, 1.5], 0);
          doc.line(dotStartX, cy - 0.5, dotEndX, cy - 0.5);
          (doc as unknown as { setLineDashPattern?: (a: number[], p: number) => void }).setLineDashPattern?.([], 0);
        }

        // Clickable PDF link to song page
        if (targetPage) {
          doc.link(margin, cy - 5, contentWidth, 8, { pageNumber: targetPage });
        }

        cy += 9.8;
      });
    });
  }

  // --------------------------------------------------------------------------
  // 6. RUNNING PAGE FOOTERS ACROSS ALL INTERIOR PAGES
  // --------------------------------------------------------------------------
  const totalPages = doc.internal.pages.length - 1;
  for (let p = 1; p <= totalPages; p++) {
    if (includeCover && p === 1) continue;
    doc.setPage(p);

    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.22);
    doc.line(margin, pageHeight - 14, pageWidth - margin, pageHeight - 14);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...PDF_COLORS.muted);
    doc.text(
      sanitizePdfText(`${title}  ·  ${author}`),
      margin,
      pageHeight - 9.5
    );

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...PDF_COLORS.slate);
    doc.text(
      `Página ${p} de ${totalPages}`,
      pageWidth - margin,
      pageHeight - 9.5,
      { align: 'right' }
    );
  }

  return doc;
}

/**
 * Generates and downloads a complete, commercial-style, print-ready PDF file for the entire Cancionero
 * using jsPDF with atril-ready formatting, cover page, chord diagrams, table of contents with page numbers,
 * and clickable links.
 */
export async function exportSongbookToPdfFile(
  songs: Song[],
  options: SongbookExportOptions = {}
): Promise<void> {
  if (songs.length === 0) return;

  const doc = await buildSongbookPdfDocument(songs, options);
  const title = options.album?.title || options.title || siteMetadata.name || 'Cancionero';
  const cleanTitle = title.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ\s-_]/g, '').trim() || 'Cancionero';

  const filename =
    songs.length === 1 && !options.album
      ? `${songs[0].title.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ\s-_]/g, '').trim()} - Letra y Acordes.pdf`
      : options.album
        ? `${cleanTitle} - Songbook Atril.pdf`
        : `${cleanTitle} - Edicion Atril.pdf`;

  doc.save(filename);
}

/**
 * Generates and downloads a commercial Songbook PDF for a specific Album,
 * strictly preserving the disc's track order and including album artwork, liner notes,
 * table of contents with exact page numbers, guitar chord diagrams, and atril-ready lyrics.
 */
export async function exportAlbumSongbookToPdfFile(
  album: Album,
  catalogSongs: Song[],
  options: Omit<SongbookExportOptions, 'album' | 'title' | 'author' | 'trackNumbers'> = {}
): Promise<{ exportedCount: number; missingCount: number }> {
  const resolution = resolveAlbumSongsInOrder(album, catalogSongs);
  if (resolution.songs.length === 0) {
    throw new Error('Este álbum todavía no tiene canciones con ficha de letra y acordes.');
  }

  await exportSongbookToPdfFile(resolution.songs, {
    includeCover: true,
    includeIndex: true,
    includeNotes: true,
    showChords: true,
    includeChordDiagrams: true,
    chordPosition: 'above',
    accidentalPreference: 'sharps',
    ...options,
    album,
    title: album.title,
    author: album.artist || siteMetadata.author || 'Tony Bolaño',
    trackNumbers: resolution.trackNumbers
  });

  return {
    exportedCount: resolution.songs.length,
    missingCount: resolution.missingTracks.length
  };
}

/**
 * Enhanced single song export keeping backward compatibility
 */
export async function exportSongToPdf(song: Song, options: SongbookExportOptions = {}): Promise<void> {
  await exportSongbookToPdfFile([song], {
    includeCover: false,
    includeIndex: false,
    ...options
  });
}
