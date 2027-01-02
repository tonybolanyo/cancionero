import type { jsPDF } from 'jspdf';
import { Song } from '../types/song';
import { Album, AlbumTrack } from '../types/album';
import {
  transposeChord,
  transposeLyrics,
  AccidentalPreference
} from './markdownParser';
import {
  areSegmentsChordOrCueOnly,
  formatChordSegmentLyricText,
  hasChordBrackets,
  hasInlinePerformanceCues,
  parseLyricLineWithCues,
  parsePerformanceCueLine,
  tokenizeLineWithChordsAndCues
} from '../lib/lyrics/performanceCues';
import {
  computeTabVectorLayout,
  hasInlineTabTokens,
  isFencedTabStartLine,
  ParsedTabBlock,
  parseTabStringOrFence,
  splitLineInlineTabs,
  stripInlineTabTokens,
  TAB_INSTRUMENT_LABELS
} from '../lib/music/tabNotation';
import { renderTabSvgMarkup } from '../lib/music/tabSvg';
import { isFencedRhythmOrPercussionStartLine } from '../lib/music/rhythmNotation';
import {
  buildLooperArrangementPlan,
  findLooperCueForHeading,
  type LooperArrangementPlan,
  type LooperPedalProfile,
  type LooperStrategyMode
} from '../lib/music/looperArrangement';
import { siteMetadata } from './siteConfig';
import {
  extractUniqueChordsFromLyrics,
  getGuitarVoicing,
  resolveSongChordVoicings,
  FrettedVoicing
} from '../lib/music/chordDiagrams';
import { resolveAppUrl } from './appUrl';
import { getSessionCoverPreview, isSafeAlbumCoverSrc } from './albumCover';
import { GitHubSyncService } from '../services/githubSyncService';
import {
  formatAlbumTotalDurationLabel,
  normalizeTitleForDurationMatch,
  ResolveAlbumDurationOptions,
  resolveTrackDuration
} from './albumDuration';
import { formatYearMonth } from './releaseDate';

export type SongbookColumnLayout = 'auto' | 1 | 2;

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
  includeLooperSheet?: boolean;
  looperPedalProfile?: LooperPedalProfile;
  looperStrategyMode?: LooperStrategyMode;
  columnLayout?: SongbookColumnLayout;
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
  catalogSongs: Song[],
  options: ResolveAlbumDurationOptions = {}
): AlbumSongbookResolution {
  const byId = new Map<string, Song>();
  const byNormalizedTitle = new Map<string, Song>();
  for (const s of catalogSongs) {
    byId.set(s.id, s);
    const norm = normalizeTitleForDurationMatch(s.title);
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
      song = byNormalizedTitle.get(normalizeTitleForDurationMatch(track.title));
    }

    const resolvedDuration = resolveTrackDuration(track, song, album, options);
    const duration = resolvedDuration.duration;
    if (resolvedDuration.durationSeconds && resolvedDuration.durationSeconds > 0) {
      totalSeconds += resolvedDuration.durationSeconds;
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

  const totalDurationLabel = formatAlbumTotalDurationLabel(totalSeconds);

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

interface SongSectionWithStanzas {
  title?: string;
  isChorus: boolean;
  isInstrumental: boolean;
  stanzas: string[][];
}

function parseLyricsWithStanzas(lyrics: string): SongSectionWithStanzas[] {
  const sections = parseLyricsIntoSections(lyrics);
  return sections.map((sec) => {
    const stanzas: string[][] = [];
    let currentStanza: string[] = [];
    for (const line of sec.lines) {
      if (!line.trim()) {
        if (currentStanza.length > 0) {
          stanzas.push(currentStanza);
          currentStanza = [];
        }
      } else {
        currentStanza.push(line);
      }
    }
    if (currentStanza.length > 0) {
      stanzas.push(currentStanza);
    }
    return {
      title: sec.title,
      isChorus: sec.isChorus,
      isInstrumental: sec.isInstrumental,
      stanzas
    };
  });
}

function estimateLineVisualUnits(
  line: string,
  showChords: boolean,
  chordPosition: 'above' | 'inline'
): number {
  const trimmed = line.trim();
  if (!trimmed) return 0;

  const cueLine = parsePerformanceCueLine(trimmed);
  if (cueLine) {
    return cueLine.text.length * 0.92 + (cueLine.variant === 'box' ? 6 : 2);
  }

  const lineHasChords = hasChordBrackets(line);
  const lineHasCues = hasInlinePerformanceCues(line);

  if ((showChords && lineHasChords) || lineHasCues) {
    if (chordPosition === 'above' || !showChords) {
      const segments = parseLyricLineWithCues(line, {
        includeChords: showChords && lineHasChords
      });
      let units = 0;
      for (const seg of segments) {
        const chordUnits = seg.chord ? seg.chord.length * 0.92 + 1.1 : 0;
        const cueUnits = seg.cue ? seg.cue.length * 0.78 + 1.5 : 0;
        const topUnits = chordUnits + (chordUnits > 0 && cueUnits > 0 ? 1.0 : 0) + cueUnits;
        const textUnits = seg.text.length;
        units += Math.max(topUnits, textUnits);
      }
      return units;
    }
    // Inline chords & cues
    const tokens = tokenizeLineWithChordsAndCues(line, { includeChords: showChords });
    return tokens.reduce((acc, tok) => {
      if (tok.type === 'chord' || tok.type === 'cue') return acc + tok.value.length + 3;
      return acc + tok.value.length;
    }, 0);
  }

  return trimmed.length;
}

function evaluateTwoColumnForHtml(
  displayedLyrics: string,
  sections: SongSectionWithStanzas[],
  options: {
    showChords: boolean;
    chordPosition: 'above' | 'inline';
    fontScaleNum: number;
    hasNotes: boolean;
    columnLayout: SongbookColumnLayout;
  }
): { useTwoColumns: boolean; isMultiPage: boolean } {
  const { showChords, chordPosition, fontScaleNum, hasNotes, columnLayout } = options;

  const allLines = displayedLyrics.split('\n');
  let lyricLineCount = 0;
  let longLineCount = 0;
  let maxVisualUnits = 0;

  // Approximate character capacity of an ~88mm A4 column at 14.5px * fontScaleNum
  const colCharLimit = (chordPosition === 'inline' && showChords ? 41 : 44) / fontScaleNum;

  let singleColUnits = 0;
  let twoColUnits = 0;

  for (const sec of sections) {
    if (sec.title) {
      singleColUnits += 1.6;
      twoColUnits += 1.4;
    }
    sec.stanzas.forEach((stanza, sIdx) => {
      if (sIdx > 0) {
        singleColUnits += 0.6;
        twoColUnits += 0.5;
      }
      for (const line of stanza) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const tabBlock = parseTabStringOrFence(line);
        if (tabBlock) {
          if (showChords) {
            singleColUnits += 4.2;
            twoColUnits += 4.8;
          }
          continue;
        }
        const cueLine = parsePerformanceCueLine(trimmed);
        if (cueLine) {
          const singleWraps = Math.max(1, Math.ceil(cueLine.text.length / (80 / fontScaleNum)));
          const twoColWraps = Math.max(1, Math.ceil(cueLine.text.length / colCharLimit));
          singleColUnits += singleWraps * 1.15 + 0.35;
          twoColUnits += twoColWraps * 1.15 + 0.35;
          continue;
        }
        if (showChords && isChordOnlyLine(line)) {
          singleColUnits += 1.1;
          twoColUnits += 1.25;
          continue;
        }
        lyricLineCount++;
        const vUnits = estimateLineVisualUnits(line, showChords, chordPosition);
        if (vUnits > maxVisualUnits) maxVisualUnits = vUnits;
        if (vUnits > colCharLimit) longLineCount++;

        const singleWraps = Math.max(1, Math.ceil(vUnits / (84 / fontScaleNum)));
        const twoColWraps = Math.max(1, Math.ceil(vUnits / colCharLimit));
        const hasTopTrack =
          (showChords && chordPosition === 'above' && hasChordBrackets(line)) ||
          hasInlinePerformanceCues(line);
        const stepUnits = hasTopTrack ? 1.45 : 1.0;
        singleColUnits += singleWraps * stepUnits;
        twoColUnits += twoColWraps * stepUnits;
      }
      singleColUnits += 0.7;
      twoColUnits += 0.55;
    });
  }

  // Fallback check if sections were empty
  if (lyricLineCount === 0 && allLines.length === 0) {
    return { useTwoColumns: false, isMultiPage: false };
  }

  const notesUnits = hasNotes ? 4.5 : 0;
  // Usable Page 1 height in units (~28 lines at 16.5px -> ~36 units)
  const page1CapSingle = 33 / fontScaleNum;
  const pageNextCapSingle = 41 / fontScaleNum;
  const page1CapTwo = (38 / fontScaleNum) * 2;
  const pageNextCapTwo = (46 / fontScaleNum) * 2;

  const singleTotal = singleColUnits + notesUnits;
  const twoTotal = twoColUnits + notesUnits;

  const singlePages =
    singleTotal <= page1CapSingle
      ? 1
      : 1 + Math.ceil((singleTotal - page1CapSingle) / pageNextCapSingle);
  const twoPages =
    twoTotal <= page1CapTwo
      ? 1
      : 1 + Math.ceil((twoTotal - page1CapTwo) / pageNextCapTwo);

  if (columnLayout === 1) {
    return { useTwoColumns: false, isMultiPage: singlePages > 1 };
  }
  if (columnLayout === 2) {
    return { useTwoColumns: true, isMultiPage: twoPages > 1 };
  }

  // Auto mode: verses must not be too long, and 2 columns should be possible & helpful
  const totalStanzas = sections.reduce((sum, s) => sum + s.stanzas.length, 0);
  const maxAllowedLongLines = Math.max(2, Math.floor(lyricLineCount * 0.12));
  const versesFitTwoColumns =
    longLineCount <= maxAllowedLongLines && maxVisualUnits <= colCharLimit * 1.18;

  if (!versesFitTwoColumns) {
    return { useTwoColumns: false, isMultiPage: singlePages > 1 };
  }

  if (totalStanzas < 2 && lyricLineCount < 10) {
    return { useTwoColumns: false, isMultiPage: singlePages > 1 };
  }

  if (twoPages < singlePages) {
    return { useTwoColumns: true, isMultiPage: twoPages > 1 };
  }

  if (twoPages === singlePages) {
    // On a single-page song, keep 1 column only if it's very short (< 62% of page 1);
    // otherwise use 2 columns for cleaner atril layout and margin safety.
    if (singlePages === 1 && singleTotal < page1CapSingle * 0.62) {
      return { useTwoColumns: false, isMultiPage: false };
    }
    return { useTwoColumns: true, isMultiPage: twoPages > 1 };
  }

  return { useTwoColumns: false, isMultiPage: singlePages > 1 };
}

/**
 * Generates an HTML document styled with the exact atril print CSS from index.css.
 * Designed for music stands (Atril): high contrast, A4 portrait, non-breaking stanzas,
 * automatic two-column layout for short-verse songs to minimize printed pages,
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
    includeLooperSheet = false,
    looperPedalProfile = 'rc20xl',
    looperStrategyMode = 'auto',
    columnLayout = 'auto',
    trackNumbers = {}
  } = options;

  const fontScaleNum = fontSize === 'sm' ? 0.9 : fontSize === 'lg' ? 1.12 : 1;
  const fontScale = String(fontScaleNum);
  const currentDate = new Date().toLocaleDateString('es-ES', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  // Build Table of Contents HTML (uses 2 columns when catalog has > 22 songs to save sheets)
  let tocHtml = '';
  if (includeIndex) {
    const useTwoColToc = songs.length > 22;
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
        <div class="musician-toc-list ${useTwoColToc ? 'is-two-columns' : ''}">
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
  const renderHtmlLine = (
    line: string,
    useTwoColumns: boolean,
    songTuning?: string
  ): string => {
    if (!line.trim()) {
      return '<div class="musician-empty-gap"></div>';
    }

    const tabBlock = parseTabStringOrFence(line, songTuning);
    if (tabBlock) {
      if (!showChords) return '';
      return renderTabSvgMarkup(tabBlock, {
        maxWidth: useTwoColumns ? 260 : 530,
        compact: false,
        showHeader: true
      });
    }

    const cueLine = parsePerformanceCueLine(line);
    if (cueLine) {
      if (cueLine.variant === 'box') {
        return `<div class="musician-cue-line is-box"><span class="musician-cue-kicker">IND.</span><span>${escapeHtml(cueLine.text)}</span></div>`;
      }
      return `<div class="musician-cue-line">${escapeHtml(cueLine.text)}</div>`;
    }

    const renderTextSegmentHtml = (segLine: string): string => {
      const lineHasChords = hasChordBrackets(segLine);
      const lineHasCues = hasInlinePerformanceCues(segLine);

      if ((showChords && lineHasChords) || lineHasCues) {
        if (chordPosition === 'above') {
          const segments = parseLyricLineWithCues(segLine, {
            includeChords: showChords && lineHasChords
          });
          const chordOnlyRow = areSegmentsChordOrCueOnly(segments);
          if (chordOnlyRow) {
            const segsHtml = segments
              .map((segment) => {
                const hasChord = !!segment.chord;
                const hasCue = !!segment.cue;
                if (!hasChord && !hasCue) return '';
                let topHtml = '';
                if (hasChord && hasCue) {
                  topHtml = `<span class="musician-chord-text musician-seg-top-duo"><span>${escapeHtml(segment.chord!)}</span><span class="musician-cue-above">${escapeHtml(segment.cue!)}</span></span>`;
                } else if (hasChord) {
                  topHtml = `<span class="musician-chord-text">${escapeHtml(segment.chord!)}</span>`;
                } else if (hasCue) {
                  topHtml = `<span class="musician-cue-above">${escapeHtml(segment.cue!)}</span>`;
                }
                return `<span class="musician-chord-segment is-chord-only">${topHtml}</span>`;
              })
              .join('');

            return `<div class="musician-line-above is-chord-only">${segsHtml}</div>`;
          }

          const segsHtml = segments
            .map((segment) => {
              const hasChord = !!segment.chord;
              const hasCue = !!segment.cue;
              let topHtml = `<span class="musician-chord-text is-spacer">&nbsp;</span>`;
              if (hasChord && hasCue) {
                topHtml = `<span class="musician-chord-text musician-seg-top-duo"><span>${escapeHtml(segment.chord!)}</span><span class="musician-cue-above">${escapeHtml(segment.cue!)}</span></span>`;
              } else if (hasChord) {
                topHtml = `<span class="musician-chord-text">${escapeHtml(segment.chord!)}</span>`;
              } else if (hasCue) {
                topHtml = `<span class="musician-cue-above">${escapeHtml(segment.cue!)}</span>`;
              }
              const displayText = segment.text
                ? formatChordSegmentLyricText(segment.text)
                : hasChord || hasCue
                ? '\u00A0'
                : '';
              return `
              <span class="musician-chord-segment">
                ${topHtml}
                <span class="musician-lyric-text">${escapeHtml(displayText)}</span>
              </span>
            `;
            })
            .join('');

          return `<div class="musician-line-above">${segsHtml}</div>`;
        }

        const tokens = tokenizeLineWithChordsAndCues(segLine, { includeChords: showChords });
        const inlinePartsHtml = tokens
          .map((token) => {
            if (token.type === 'chord') {
              return `<strong class="musician-chord-inline">${escapeHtml(token.value)}</strong>`;
            }
            if (token.type === 'cue') {
              return `<span class="musician-cue-inline">${escapeHtml(token.value)}</span>`;
            }
            return `<span class="musician-lyric-text">${escapeHtml(token.value)}</span>`;
          })
          .join('');

        return `<p class="musician-line-inline">${inlinePartsHtml}</p>`;
      }

      return `<p class="musician-line-plain">${escapeHtml(segLine)}</p>`;
    };

    if (hasInlineTabTokens(line)) {
      const frags = splitLineInlineTabs(line, { songTuning });
      const htmlParts = frags
        .map((frag) => {
          if (frag.type === 'tab' && frag.tab) {
            if (!showChords) return '';
            return renderTabSvgMarkup(frag.tab, {
              maxWidth: useTwoColumns ? 190 : 240,
              compact: true,
              showHeader: false
            });
          }
          const txt = frag.rawText || '';
          if (!txt) return '';
          return `<span class="musician-inline-frag">${renderTextSegmentHtml(txt)}</span>`;
        })
        .join('');
      return `<div class="musician-inline-tab-row">${htmlParts}</div>`;
    }

    return renderTextSegmentHtml(line);
  };

  const songsHtml = songs
    .map((song, songIdx) => {
      const semitones = semitonesMap[song.id] ?? defaultSemitones;
      const currentKey = transposeChord(song.key, semitones, accidentalPreference);
      const displayedLyrics = transposeLyrics(
        song.lyrics,
        semitones,
        accidentalPreference,
        song.tuning
      );
      const displayNum = trackNumbers[song.id] ?? songIdx + 1;

      const sections = parseLyricsWithStanzas(displayedLyrics);
      const hasNotes = Boolean(includeNotes && song.notes && song.notes.trim());
      const { useTwoColumns, isMultiPage } = evaluateTwoColumnForHtml(
        displayedLyrics,
        sections,
        {
          showChords,
          chordPosition,
          fontScaleNum,
          hasNotes,
          columnLayout
        }
      );

      const songLooperPlan = includeLooperSheet
        ? buildLooperArrangementPlan({
            title: song.title,
            lyrics: displayedLyrics,
            tempo: song.tempo,
            timeSignature: song.timeSignature,
            audioAnalysis: song.audioAnalysis || null,
            pedalProfile: looperPedalProfile,
            strategyMode: looperStrategyMode
          })
        : null;
      const htmlHeadingSeen = new Map<string, number>();

      const sectionsHtml = sections
        .map((sec) => {
          let looperTagHtml = '';
          if (sec.title && songLooperPlan) {
            const norm = sec.title.toLowerCase();
            const occ = htmlHeadingSeen.get(norm) || 0;
            htmlHeadingSeen.set(norm, occ + 1);
            const cue = findLooperCueForHeading(songLooperPlan, sec.title, occ);
            if (cue) {
              const phrasePart = songLooperPlan.totalPhrases > 1 ? ` ${cue.phraseShortCode}` : '';
              const extra = cue.layerAddedOrRemoved ? ` · ${escapeHtml(cue.layerAddedOrRemoved)}` : '';
              looperTagHtml = `<span style="margin-left:6px;padding:1px 5px;border:1px solid #999;border-radius:3px;font-family:monospace;font-size:0.62rem;font-weight:700;letter-spacing:0.03em;color:#222;background:#f5f3ee;">${escapeHtml(cue.shortBadge + phrasePart)}${extra}</span>`;
            }
          }
          const headerHtml = sec.title
            ? `
            <div class="musician-print-section-header">
              <span class="musician-section-badge ${sec.isChorus ? 'is-chorus' : ''}">
                ${sec.isChorus ? `[ ${escapeHtml(sec.title.toUpperCase())} ]` : escapeHtml(sec.title.toUpperCase())}
              </span>
              ${looperTagHtml}
            </div>
          `
            : '';

          const stanzasHtml = sec.stanzas
            .map((stanzaLines) => {
              const linesHtml = stanzaLines
                .map((stLine) => renderHtmlLine(stLine, useTwoColumns, song.tuning))
                .join('\n');
              return `<div class="musician-stanza-block">${linesHtml}</div>`;
            })
            .join('\n');

          const isSingleStanza = sec.stanzas.length <= 1;

          return `
          <div class="musician-print-section ${isSingleStanza ? 'is-single-stanza' : 'is-multi-stanza'} ${sec.isChorus ? 'is-chorus-section' : ''}">
            ${headerHtml}
            <div class="musician-section-body">
              ${stanzasHtml}
            </div>
          </div>
        `;
        })
        .join('\n');

      const notesHtml = hasNotes
        ? `
          <div class="musician-notes-box">
            <h4 class="musician-notes-title">Notas de Interpretación & Arreglos</h4>
            <p class="musician-notes-text">${escapeHtml(song.notes!)}</p>
          </div>
        `
        : '';

      const looperHtml =
        songLooperPlan && songLooperPlan.cues.length > 0
          ? `
          <div class="musician-notes-box" style="margin-top:10px;border-left-color:#333;">
            <h4 class="musician-notes-title">Guía de Looper en Directo · ${escapeHtml(songLooperPlan.pedalName)} (${songLooperPlan.totalPhrases} ${songLooperPlan.totalPhrases === 1 ? 'frase' : 'frases'} · ${songLooperPlan.totalLayers} capas)</h4>
            <p class="musician-notes-text" style="margin-bottom:6px;font-size:0.72rem;">${escapeHtml(songLooperPlan.undoRuleSummary)}</p>
            <table style="width:100%;border-collapse:collapse;font-size:0.68rem;font-family:sans-serif;">
              <thead>
                <tr style="border-bottom:1px solid #bbb;text-align:left;text-transform:uppercase;color:#555;">
                  <th style="padding:3px 4px;">Sección</th>
                  <th style="padding:3px 4px;">Acción</th>
                  <th style="padding:3px 4px;">Qué pisar</th>
                  <th style="padding:3px 4px;">En loop</th>
                </tr>
              </thead>
              <tbody>
                ${songLooperPlan.cues
                  .map(
                    (cue) => `
                  <tr style="border-bottom:0.5px solid #e0ddd7;">
                    <td style="padding:3px 4px;font-weight:700;">${escapeHtml(cue.sectionTitle)}</td>
                    <td style="padding:3px 4px;font-family:monospace;font-weight:700;">${escapeHtml(cue.shortBadge)}${songLooperPlan.totalPhrases > 1 ? ` ${escapeHtml(cue.phraseShortCode)}` : ''}</td>
                    <td style="padding:3px 4px;">${escapeHtml(cue.pedalInstruction)}</td>
                    <td style="padding:3px 4px;font-family:monospace;">${escapeHtml(cue.activeLayers.length > 0 ? cue.activeLayers.join(' + ') : 'Directo')}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `
          : '';

      const flowClasses = [
        'musician-lyrics-flow',
        useTwoColumns ? 'is-two-columns' : 'is-single-column',
        useTwoColumns ? (isMultiPage ? 'is-multi-page' : 'is-single-page') : ''
      ]
        .filter(Boolean)
        .join(' ');

      return `
        <div class="musician-print-sheet musician-song-page ${useTwoColumns ? 'is-two-columns' : ''}" data-song-id="${escapeHtml(song.id)}" data-columns="${useTwoColumns ? '2' : '1'}">
          <!-- Song Top Banner -->
          <div class="musician-song-header">
            <div class="musician-song-kicker-row">
              <span class="musician-song-kicker">CANCIONERO DE AUTOR · EDICIÓN ATRIL</span>
              <span class="musician-song-genre-year">${escapeHtml(song.genre)}${formatYearMonth(song.year, song.month, 'short') ? ` · ${escapeHtml(formatYearMonth(song.year, song.month, 'short'))}` : ''}</span>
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
          <div class="${flowClasses}">
            ${sectionsHtml}
          </div>

          ${notesHtml}
          ${looperHtml}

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
      min-height: 26.2cm;
      width: 100%;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      text-align: center;
      padding: 2.5cm 1.5cm;
      border: 4px double #111111;
      margin: 0 auto;
    }

    .musician-cover-kicker {
      font-family: var(--font-mono);
      font-size: 11px;
      letter-spacing: 0.25em;
      padding-left: 0.25em;
      text-transform: uppercase;
      font-weight: 700;
      color: #555555;
      margin: 0 0 1.2rem 0;
    }

    .musician-cover-title {
      font-family: var(--font-serif);
      font-size: 38px;
      font-weight: 800;
      line-height: 1.15;
      letter-spacing: -0.02em;
      color: #000000;
      margin: 0 0 0.9rem 0;
      max-width: 15cm;
    }

    .musician-cover-subtitle {
      font-family: var(--font-serif);
      font-size: 18px;
      font-style: italic;
      color: #444444;
      margin: 0 auto;
      max-width: 500px;
    }

    .musician-cover-divider {
      width: 80px;
      height: 2px;
      background: #000000;
      margin: 1.6rem auto;
    }

    .musician-cover-meta {
      font-family: var(--font-sans);
      font-size: 14px;
      color: #222222;
      line-height: 1.55;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.35rem;
    }

    .musician-cover-meta p {
      margin: 0;
    }

    .musician-cover-author strong {
      font-weight: 700;
    }

    .musician-cover-date {
      font-family: var(--font-mono);
      font-size: 12px;
      color: #666666;
      margin-top: 0.45rem !important;
    }

    .musician-cover-footer-note {
      font-family: var(--font-sans);
      font-size: 11px;
      color: #777777;
      margin-top: 2.5rem;
      max-width: 460px;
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

    .musician-toc-list.is-two-columns {
      display: block;
      column-count: 2;
      column-gap: 1cm;
      column-rule: 1px solid #dddddd;
    }

    .musician-toc-list.is-two-columns .musician-toc-row {
      break-inside: avoid;
      page-break-inside: avoid;
      margin-bottom: 0.42rem;
      font-size: 12px;
      gap: 0.35rem;
    }

    .musician-toc-list.is-two-columns .musician-toc-song-title {
      font-size: 13px;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 55%;
    }

    .musician-toc-list.is-two-columns .musician-toc-meta {
      font-size: 10.5px;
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
      flex-shrink: 0;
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

    .musician-song-page.is-two-columns {
      padding-top: 0.2cm;
    }

    .musician-song-page.is-two-columns .musician-song-header {
      padding-bottom: 0.55rem;
      margin-bottom: 0.95rem;
    }

    .musician-song-page.is-two-columns .musician-song-title-row {
      margin: 0.15rem 0 0.55rem 0;
    }

    .musician-song-page.is-two-columns .musician-song-title {
      font-size: 24px;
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

    /* Two-Column Flow for Short-Verse Songs (Atril Sheet Optimization) */
    .musician-lyrics-flow.is-two-columns {
      column-count: 2;
      column-gap: 0.85cm;
      column-rule: 1px solid #dddddd;
      column-fill: balance;
    }

    .musician-lyrics-flow.is-two-columns.is-multi-page {
      column-fill: auto;
    }

    /* Section & Stanza Control (Prevent stanzas breaking midway) */
    .musician-print-section {
      margin-bottom: 1.3rem;
    }

    .musician-print-section.is-single-stanza {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }

    .musician-stanza-block {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
      display: block;
      margin-bottom: 0.75rem;
    }

    .musician-stanza-block:last-child {
      margin-bottom: 0;
    }

    .musician-print-section.is-chorus-section .musician-stanza-block {
      border-left: 2.5px solid #111111;
      padding-left: 0.55rem;
    }

    .musician-lyrics-flow.is-two-columns .musician-print-section {
      margin-bottom: 0.85rem;
    }

    .musician-lyrics-flow.is-two-columns .musician-stanza-block {
      margin-bottom: 0.6rem;
    }

    .musician-print-section-header {
      break-after: avoid !important;
      page-break-after: avoid !important;
      border-bottom: 1.5px solid #000000;
      padding-bottom: 3px;
      margin-bottom: 0.6rem;
    }

    .musician-lyrics-flow.is-two-columns .musician-print-section-header {
      margin-bottom: 0.45rem;
      padding-bottom: 2px;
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
      display: block;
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
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }

    .musician-line-above.is-chord-only {
      align-items: center;
      gap: 4px 10px;
      margin: 4px 0;
    }

    .musician-chord-segment {
      display: inline-flex;
      flex-direction: column;
      justify-content: flex-end;
      vertical-align: bottom;
    }

    .musician-chord-segment.is-chord-only {
      justify-content: center;
      align-items: center;
      vertical-align: middle;
    }

    .musician-line-above.is-chord-only .musician-chord-text {
      padding-bottom: 0;
      padding-right: 0;
    }

    .musician-line-above.is-chord-only .musician-cue-above {
      margin-bottom: 0;
      margin-right: 0;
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

    .musician-lyrics-flow.is-two-columns .musician-chord-text {
      font-size: calc(11.5px * ${fontScale});
      padding-bottom: 2px;
      padding-right: 3px;
    }

    .musician-lyrics-flow.is-two-columns .musician-lyric-text {
      font-size: calc(14.5px * ${fontScale});
      line-height: 1.28;
      white-space: pre-wrap;
    }

    /* Inline Chords */
    .musician-line-inline {
      margin: 4px 0;
      font-size: calc(16.5px * ${fontScale});
      line-height: 1.5;
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }

    .musician-lyrics-flow.is-two-columns .musician-line-inline {
      margin: 2.5px 0;
      font-size: calc(14.5px * ${fontScale});
      line-height: 1.4;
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

    .musician-lyrics-flow.is-two-columns .musician-chord-inline {
      font-size: calc(11.5px * ${fontScale});
      padding: 0.5px 3px;
      margin: 0 2px;
    }

    /* Plain Lyrics */
    .musician-line-plain {
      font-family: var(--font-serif);
      font-size: calc(16.5px * ${fontScale});
      line-height: 1.4;
      color: #111111;
      margin: 3px 0;
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }

    /* Vector Tablature Blocks */
    .musician-tab-block {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
      margin: 0.45rem 0 0.65rem 0;
      padding: 0.35rem 0.5rem;
      border: 1px solid #d6d3d1;
      border-radius: 6px;
      background: #ffffff;
    }

    .musician-tab-header {
      font-family: var(--font-sans);
      font-size: 10px;
      font-weight: 700;
      color: #57534e;
      margin-bottom: 0.25rem;
      letter-spacing: 0.02em;
    }

    .musician-tab-svg {
      max-width: 100%;
      height: auto;
      display: block;
    }

    .musician-inline-tab-row {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: 4px;
      margin: 3px 0;
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }

    .musician-inline-frag {
      display: inline-flex;
      align-items: flex-end;
    }

    .musician-inline-frag > p,
    .musician-inline-frag > div {
      margin: 0;
    }

    .musician-inline-tab {
      display: inline-block;
      vertical-align: middle;
      padding: 2px 4px;
      border: 1px solid #e7e5e4;
      border-radius: 4px;
      background: #fafaf9;
    }

    .musician-lyrics-flow.is-two-columns .musician-line-plain {
      font-size: calc(14.5px * ${fontScale});
      line-height: 1.32;
      margin: 2px 0;
    }

    /* Performance / Interpretation Cues (Atril Print) */
    .musician-cue-line {
      margin: 5px 0;
      padding: 3px 8px;
      border: 1px solid #d4d4d8;
      border-radius: 5px;
      background: #f6f5f2;
      font-family: var(--font-sans);
      font-style: italic;
      font-size: calc(12.5px * ${fontScale});
      line-height: 1.35;
      color: #27272a;
      display: inline-flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 4px;
      max-width: 100%;
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }

    .musician-cue-line.is-box {
      border: 1px solid #18181b;
      background: #efede8;
      font-weight: 600;
      color: #09090b;
    }

    .musician-cue-kicker {
      font-family: var(--font-mono);
      font-style: normal;
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #3f3f46;
    }

    .musician-seg-top-duo {
      display: inline-flex;
      align-items: baseline;
      gap: 4px;
    }

    .musician-cue-above {
      font-family: var(--font-sans);
      font-style: italic;
      font-weight: 600;
      font-size: calc(10.5px * ${fontScale});
      line-height: 1.1;
      color: #3f3f46;
      border: 1px solid #a1a1aa;
      border-radius: 3px;
      background: #f4f4f5;
      padding: 0.5px 4px;
      white-space: nowrap;
    }

    .musician-chord-segment > .musician-cue-above {
      margin-bottom: 3px;
      margin-right: 4px;
      align-self: flex-start;
    }

    .musician-cue-inline {
      font-family: var(--font-sans);
      font-style: italic;
      font-weight: 600;
      font-size: calc(11.5px * ${fontScale});
      border: 1px dashed #71717a;
      border-radius: 3px;
      padding: 0.5px 5px;
      background: #f4f4f5;
      color: #27272a;
      margin: 0 3px;
      display: inline-block;
      vertical-align: 1px;
    }

    .musician-lyrics-flow.is-two-columns .musician-cue-line {
      font-size: calc(11.5px * ${fontScale});
      padding: 2px 6px;
    }

    .musician-lyrics-flow.is-two-columns .musician-cue-above {
      font-size: calc(9.5px * ${fontScale});
      padding: 0 3px;
    }

    /* Composition Notes Box */
    .musician-notes-box {
      margin-top: 1.6rem;
      padding: 0.8rem 1rem;
      border: 1px solid #444444;
      background: #fafafa;
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }

    .musician-song-page.is-two-columns .musician-notes-box {
      margin-top: 1rem;
      padding: 0.55rem 0.8rem;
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

    .musician-song-page.is-two-columns .musician-notes-text {
      font-size: 12.5px;
      line-height: 1.4;
    }

    /* Running Song Footer */
    .musician-song-footer {
      margin-top: 1.8rem;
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

    .musician-song-page.is-two-columns .musician-song-footer {
      margin-top: 1rem;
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

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Group fenced ```tab / ```rhythm / ```percussion ... ``` or ChordPro {sot}...{eot} blocks atomically
    if (isFencedTabStartLine(trimmed) || isFencedRhythmOrPercussionStartLine(trimmed)) {
      const fenceLines: string[] = [line];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        fenceLines.push(lines[j]);
        if (lines[j].trim().startsWith('```')) {
          closed = true;
          break;
        }
        j++;
      }
      if (closed) {
        current.lines.push(fenceLines.join('\n'));
        i = j + 1;
        continue;
      }
    }

    if (/^\{(?:start_of_tab|sot)(?:\s*:.*)?\}$/i.test(trimmed)) {
      const sotLines: string[] = [line];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        sotLines.push(lines[j]);
        if (/^\{(?:end_of_tab|eot)\}$/i.test(lines[j].trim())) {
          closed = true;
          break;
        }
        j++;
      }
      if (closed) {
        current.lines.push(sotLines.join('\n'));
        i = j + 1;
        continue;
      }
    }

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
    i++;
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
  if (parsePerformanceCueLine(line)) return false;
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
 * Draws text centered horizontally at `cx` while accurately compensating for `charSpace`,
 * because jsPDF's `{ align: 'center', charSpace }` ignores inter-character spacing when
 * computing the text origin and shifts tracked text to the right.
 */
function drawCenteredTrackedText(
  doc: jsPDF,
  text: string,
  cx: number,
  y: number,
  charSpace: number,
  maxWidth?: number
): void {
  const clean = text.trim();
  if (!clean) return;

  let effectiveCharSpace = Math.max(0, charSpace);
  const baseWidth = doc.getTextWidth(clean);

  if (maxWidth && clean.length > 1) {
    const fullTrackedWidth = baseWidth + (clean.length - 1) * effectiveCharSpace;
    if (fullTrackedWidth > maxWidth) {
      effectiveCharSpace = Math.max(0, (maxWidth - baseWidth) / (clean.length - 1));
    }
  }

  if (effectiveCharSpace <= 0.01 || clean.length <= 1) {
    doc.text(clean, cx, y, { align: 'center' });
    return;
  }

  const trackedWidth = baseWidth + (clean.length - 1) * effectiveCharSpace;
  doc.text(clean, cx - trackedWidth / 2, y, { charSpace: effectiveCharSpace });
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
  // Subtle square matte frame (matches photo matte padding)
  const matteHalf = radius + 6;
  doc.setFillColor(...PDF_COLORS.paperTint);
  doc.setDrawColor(...PDF_COLORS.ruleLight);
  doc.setLineWidth(0.4);
  doc.rect(cx - matteHalf, cy - matteHalf, matteHalf * 2, matteHalf * 2, 'FD');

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
  doc.circle(cx, cy, radius * 0.3, 'S');

  // Label text cleanly wrapped/fitted inside the upper label arc
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(255, 255, 255);
  const rawUpper = sanitizePdfText(labelText).trim().toUpperCase();
  if (rawUpper) {
    const labelLines = (doc.splitTextToSize(rawUpper, radius * 0.44) as string[])
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 2);
    if (labelLines.length === 1) {
      doc.text(labelLines[0], cx, cy - 4.4, { align: 'center' });
    } else if (labelLines.length === 2) {
      doc.text(labelLines[0], cx, cy - 6.0, { align: 'center' });
      doc.text(labelLines[1], cx, cy - 3.3, { align: 'center' });
    }
  }

  // Spindle hole centered on the disc
  doc.setFillColor(255, 255, 255);
  doc.circle(cx, cy + 1.5, 1.5, 'F');
}

/**
 * Draws a single commercial-grade vector guitar chord diagram inside cell (x, y, cellW, cellH).
 */
function drawChordDiagramPdf(
  doc: jsPDF,
  voicing: FrettedVoicing,
  x: number,
  y: number,
  cellW: number,
  subLabel?: string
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

  if (subLabel) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.0);
    doc.setTextColor(...PDF_COLORS.slate);
    doc.text(sanitizePdfText(subLabel), x + cellW / 2, gridY + gridH + 2.3, { align: 'center' });
  }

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
 * Automatically uses two-column layout for songs whose verses fit comfortably in half-page columns
 * to facilitate reading on a music stand (atril) and minimize printed sheets.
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
    includeLooperSheet = false,
    looperPedalProfile = 'rc20xl',
    looperStrategyMode = 'auto',
    columnLayout = 'auto',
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
  const margin = 15;
  const contentWidth = pageWidth - margin * 2; // 180mm
  const colGap = 8;
  const colWidth = (contentWidth - colGap) / 2; // 86mm
  const col0X = margin;
  const col1X = margin + colWidth + colGap;
  const dividerX = margin + colWidth + colGap / 2;
  const topHeaderY = 11.5;
  const contentStartY = 19.5;
  const bottomSafeY = pageHeight - 15.5; // 281.5mm

  const scaleFactor = fontSize === 'sm' ? 0.92 : fontSize === 'lg' ? 1.08 : 1;

  interface PdfTypoParams {
    lyricFontPt: number;
    chordFontPt: number;
    stackedLineStep: number;
    plainLineStep: number;
    chordOnlyStep: number;
    blockGap: number;
    chordPillPad: number;
    chorusIndent: number;
  }

  const makeTypoParams = (
    compaction: number,
    isTwoCol: boolean
  ): PdfTypoParams => {
    const fScale = scaleFactor * (compaction < 1 ? 0.94 : 1);
    const vScale = scaleFactor * compaction;
    return {
      lyricFontPt: 10.5 * fScale,
      chordFontPt: 8.4 * fScale,
      stackedLineStep: 8.4 * vScale,
      plainLineStep: 5.3 * vScale,
      chordOnlyStep: 7.0 * vScale,
      blockGap: isTwoCol ? (compaction < 1 ? 2.1 : 2.8) : 3.4,
      chordPillPad: isTwoCol ? 4.4 : 5.4,
      chorusIndent: isTwoCol ? 3.0 : 3.8
    };
  };

  const singleColTypo = makeTypoParams(1, false);
  const twoColStandardTypo = makeTypoParams(1, true);
  const twoColCompactTypo = makeTypoParams(0.89, true);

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
    const centerX = pageWidth / 2;

    // Outer double border frame
    doc.setDrawColor(...PDF_COLORS.ruleDark);
    doc.setLineWidth(0.9);
    doc.rect(12, 12, pageWidth - 24, pageHeight - 24);
    doc.setLineWidth(0.25);
    doc.setDrawColor(...PDF_COLORS.gold);
    doc.rect(14.5, 14.5, pageWidth - 29, pageHeight - 29);

    // Top edition kicker (centered accurately with charSpace compensation)
    const topRuleY = 31;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...PDF_COLORS.accent);
    drawCenteredTrackedText(
      doc,
      sanitizePdfText(editionLabel.toUpperCase()),
      centerX,
      26.2,
      1.2,
      contentWidth - 34
    );

    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.3);
    doc.line(margin + 15, topRuleY, pageWidth - margin - 15, topRuleY);

    // Artwork showcase (Album Cover or Vector Emblem, identical 92x92mm matte box)
    const artSize = 86;
    const artX = (pageWidth - artSize) / 2;
    const artY = 43;
    const matteBottomY = artY + artSize + 3;

    if (coverDataUrl) {
      doc.setFillColor(...PDF_COLORS.paperTint);
      doc.setDrawColor(...PDF_COLORS.ruleLight);
      doc.setLineWidth(0.4);
      doc.rect(artX - 3, artY - 3, artSize + 6, artSize + 6, 'FD');

      doc.addImage(coverDataUrl, 'JPEG', artX, artY, artSize, artSize);

      doc.setDrawColor(...PDF_COLORS.ruleDark);
      doc.setLineWidth(0.35);
      doc.rect(artX, artY, artSize, artSize, 'S');
    } else {
      drawVectorVinylCoverEmblem(doc, centerX, artY + artSize / 2, 40, title);
    }

    // Bottom Imprint geometry (computed before middle block so vertical spacing stays balanced)
    const bottomRuleY = pageHeight - 34;

    // Prepare Title & Subtitle lines to measure exact vertical span
    doc.setFont('times', 'bold');
    doc.setFontSize(28);
    const titleLines = (doc.splitTextToSize(sanitizePdfText(title), contentWidth - 18) as string[])
      .map((l) => l.trim())
      .filter(Boolean);

    doc.setFont('times', 'italic');
    doc.setFontSize(12.5);
    const subLines = (doc.splitTextToSize(sanitizePdfText(subtitle), contentWidth - 26) as string[])
      .map((l) => l.trim())
      .filter(Boolean);

    const titleCapH = 6.8;
    const titleLineStep = 10.8;
    const subLineStep = 5.4;
    const titleGapToSub = 12.5;
    const subGapToOrnament = 10.5;
    const ornamentGapToAuthor = 12.5;
    const authorGapToMeta = 7.5;

    const extraTitleH = Math.max(0, titleLines.length - 1) * titleLineStep;
    const extraSubH = Math.max(0, subLines.length - 1) * subLineStep;
    const middleVisualSpan =
      titleCapH +
      extraTitleH +
      (subLines.length > 0 ? titleGapToSub + extraSubH : 0) +
      subGapToOrnament +
      ornamentGapToAuthor +
      authorGapToMeta;

    const availableMiddleH = bottomRuleY - matteBottomY;
    const topSpace = Math.max(14, (availableMiddleH - middleVisualSpan) * 0.38);
    let coverCursorY = matteBottomY + topSpace + titleCapH;

    // Album / Book Title
    doc.setFont('times', 'bold');
    doc.setFontSize(28);
    doc.setTextColor(...PDF_COLORS.ink);
    titleLines.forEach((line, idx) => {
      doc.text(line, centerX, coverCursorY + idx * titleLineStep, { align: 'center' });
    });
    coverCursorY += extraTitleH;

    // Subtitle
    if (subLines.length > 0) {
      coverCursorY += titleGapToSub;
      doc.setFont('times', 'italic');
      doc.setFontSize(12.5);
      doc.setTextColor(...PDF_COLORS.slate);
      subLines.forEach((line, idx) => {
        doc.text(line, centerX, coverCursorY + idx * subLineStep, { align: 'center' });
      });
      coverCursorY += extraSubH;
    }

    // Ornamental divider (equidistant visual spacing above and below)
    coverCursorY += subGapToOrnament;
    drawDiamondOrnament(doc, centerX, coverCursorY, 28);
    coverCursorY += ornamentGapToAuthor;

    // Artist & Metadata (author centered accurately with charSpace compensation)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...PDF_COLORS.ink);
    drawCenteredTrackedText(
      doc,
      sanitizePdfText(author).toUpperCase(),
      centerX,
      coverCursorY,
      0.9,
      contentWidth - 30
    );
    coverCursorY += authorGapToMeta;

    const metaParts: string[] = [];
    metaParts.push(`${songs.length} ${songs.length === 1 ? 'canción' : 'canciones'}`);
    if (totalDurationText) metaParts.push(totalDurationText);
    const albumDateLabel = formatYearMonth(album?.year, album?.month, 'long');
    if (albumDateLabel) metaParts.push(albumDateLabel);
    else metaParts.push(String(new Date().getFullYear()));

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...PDF_COLORS.slate);
    doc.text(sanitizePdfText(metaParts.join('  ·  ')), centerX, coverCursorY, {
      align: 'center'
    });

    // Bottom Imprint
    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.25);
    doc.line(margin + 25, bottomRuleY, pageWidth - margin - 25, bottomRuleY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...PDF_COLORS.slate);
    drawCenteredTrackedText(
      doc,
      sanitizePdfText((siteMetadata.name || 'CANCIONERO DE VERSOS PERDIDOS').toUpperCase()),
      centerX,
      pageHeight - 26.5,
      0.8,
      contentWidth - 40
    );

    doc.setFont('times', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...PDF_COLORS.muted);
    doc.text(
      album
        ? 'Colección completa ordenada según la secuencia original del álbum · Formato Atril A4'
        : 'Edición optimizada para lectura en atril, ensayos en estudio y directo acústico',
      centerX,
      pageHeight - 21,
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
    const creditsAlbumDateLabel = formatYearMonth(album?.year, album?.month, 'long');
    doc.text(
      sanitizePdfText(`${author}${creditsAlbumDateLabel ? ` · Publicado en ${creditsAlbumDateLabel}` : ''}`),
      margin,
      cy
    );
    cy += 5;

    doc.setDrawColor(...PDF_COLORS.ruleDark);
    doc.setLineWidth(0.5);
    doc.line(margin, cy, pageWidth - margin, cy);
    cy += 9;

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
      ['Cifrado', showChords ? (chordPosition === 'above' ? 'Acordes sobre la sílaba exacta' : 'Acordes en línea [Am]') : 'Solo letra'],
      [
        'Disposición',
        columnLayout === 1
          ? 'Una columna'
          : columnLayout === 2
            ? 'Dos columnas para atril'
            : 'Adaptativa (2 columnas si los versos caben para ahorrar hojas)'
      ]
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
        '• Notas en cursiva recuadradas (ej. hablado, sincopado, pp, cresc.) indican dinámica o matiz interpretativo.',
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
        '• Formato optimizado para lectura en atril con estrofas indivisibles y disposición en dos columnas cuando los versos caben.',
        '• Las indicaciones en cursiva (sobre versos o en recuadro) señalan matices de voz, dinámica o ritmo.',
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
  const tocUseTwoColumns = tocEntriesCount > 21;
  const tocRowsPerCol = tocUseTwoColumns ? 26 : 21;
  const tocRowsPerPage = tocUseTwoColumns ? tocRowsPerCol * 2 : tocRowsPerCol;
  const tocPageCount = includeIndex ? Math.max(1, Math.ceil(tocEntriesCount / tocRowsPerPage)) : 0;
  const tocPageNumbers: number[] = [];

  if (includeIndex) {
    for (let i = 0; i < tocPageCount; i++) {
      addFreshPage();
      tocPageNumbers.push(doc.getCurrentPageInfo().pageNumber);
    }
  }

  // --------------------------------------------------------------------------
  // 4. SHARED MEASUREMENT & RENDERING HELPERS FOR SONG SHEETS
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

  interface PdfRenderBlock {
    title?: string;
    isChorus: boolean;
    lines: string[];
  }

  const buildRenderBlocks = (displayedLyrics: string): PdfRenderBlock[] => {
    const sections = parseLyricsWithStanzas(displayedLyrics);
    const blocks: PdfRenderBlock[] = [];
    for (const sec of sections) {
      if (sec.stanzas.length === 0) {
        if (sec.title) {
          blocks.push({ title: sec.title, isChorus: sec.isChorus, lines: [] });
        }
      } else {
        sec.stanzas.forEach((stanza, idx) => {
          blocks.push({
            title: idx === 0 ? sec.title : undefined,
            isChorus: sec.isChorus,
            lines: stanza
          });
        });
      }
    }
    return blocks;
  };

  const measureLyricLineWidth = (line: string, typo: PdfTypoParams): number => {
    const trimmed = line.trim();
    if (!trimmed) return 0;

    if (parseTabStringOrFence(line)) {
      return 38;
    }

    if (hasInlineTabTokens(line)) {
      const stripped = stripInlineTabTokens(line);
      return stripped ? measureLyricLineWidth(stripped, typo) + 18 : 28;
    }

    const cueLine = parsePerformanceCueLine(trimmed);
    if (cueLine) {
      doc.setFont('helvetica', 'oblique');
      doc.setFontSize(Math.max(6.8, typo.lyricFontPt - 1.3));
      return doc.getTextWidth(sanitizePdfText(cueLine.text)) + 6;
    }

    const lineHasChords = hasChordBrackets(line);
    const lineHasCues = hasInlinePerformanceCues(line);

    if ((showChords && lineHasChords) || lineHasCues) {
      if (chordPosition === 'above' || !showChords) {
        const segments = parseLyricLineWithCues(line, {
          includeChords: showChords && lineHasChords
        });
        let w = 0;
        for (const seg of segments) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(typo.chordFontPt);
          const cText = sanitizePdfText(seg.chord || '');
          const cW = cText ? doc.getTextWidth(cText) + 1.8 : 0;

          doc.setFont('helvetica', 'oblique');
          doc.setFontSize(Math.max(6.2, typo.chordFontPt - 0.7));
          const cueText = sanitizePdfText(seg.cue || '');
          const cueW = cueText ? doc.getTextWidth(cueText) + 2.6 : 0;

          const topW = cW + (cW > 0 && cueW > 0 ? 1.0 : 0) + cueW;

          doc.setFont('times', 'normal');
          doc.setFontSize(typo.lyricFontPt);
          const lText = sanitizePdfText(seg.text || '');
          const lW = lText ? doc.getTextWidth(lText) : 0;
          w += Math.max(topW, lW);
        }
        return w;
      }

      // Inline chords & cues
      const tokens = tokenizeLineWithChordsAndCues(line, { includeChords: showChords });
      let w = 0;
      for (const token of tokens) {
        if (token.type === 'chord') {
          const chord = sanitizePdfText(token.value);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(typo.chordFontPt);
          w += doc.getTextWidth(`[${chord}] `);
        } else if (token.type === 'cue') {
          doc.setFont('helvetica', 'oblique');
          doc.setFontSize(Math.max(6.2, typo.chordFontPt - 0.5));
          w += doc.getTextWidth(`(${sanitizePdfText(token.value)}) `) + 1.5;
        } else if (token.value) {
          doc.setFont('times', 'normal');
          doc.setFontSize(typo.lyricFontPt);
          w += doc.getTextWidth(sanitizePdfText(token.value));
        }
      }
      return w;
    }

    const cleanLine = sanitizePdfText(line);
    doc.setFont('times', 'normal');
    doc.setFontSize(typo.lyricFontPt);
    return doc.getTextWidth(cleanLine);
  };

  const measureTabPdfBlock = (
    tab: ParsedTabBlock,
    effectiveWidth: number,
    compact: boolean = false
  ) => {
    const innerMaxW = Math.max(24, effectiveWidth - (compact ? 2 : 5));
    const layout = computeTabVectorLayout(tab, {
      maxWidth: innerMaxW,
      compact,
      stringSpacing: compact ? 2.1 : 2.55,
      stepWidth: compact ? 3.8 : 4.6,
      barWidth: compact ? 1.8 : 2.3,
      labelWidth: compact ? 4.4 : 5.4,
      verticalPad: compact ? 1.8 : 2.3,
      systemGap: compact ? 2.2 : 3.2,
      fontSize: compact ? 5.6 : 6.4
    });
    const hasHeader = !compact && Boolean(tab.title || tab.instrument);
    const headerH = hasHeader ? 4.2 : 0;
    const boxPadY = compact ? 1.5 : 2.6;
    return {
      layout,
      hasHeader,
      headerH,
      boxPadY,
      totalHeight: headerH + layout.totalHeight + boxPadY * 2
    };
  };

  const drawTabPdfVector = (
    tab: ParsedTabBlock,
    x: number,
    y: number,
    effectiveWidth: number,
    compact: boolean = false
  ): number => {
    const { layout, hasHeader, headerH, boxPadY, totalHeight } = measureTabPdfBlock(
      tab,
      effectiveWidth,
      compact
    );
    const boxW = Math.max(layout.totalWidth + (compact ? 2 : 5), compact ? layout.totalWidth + 2 : Math.min(effectiveWidth, layout.totalWidth + 6));

    // Container box
    doc.setFillColor(...PDF_COLORS.paperTint);
    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.22);
    doc.roundedRect(x, y, boxW, totalHeight, 1.1, 1.1, 'FD');

    let curY = y + boxPadY;

    if (hasHeader) {
      const headerParts: string[] = [];
      if (tab.title) headerParts.push(sanitizePdfText(tab.title));
      headerParts.push(sanitizePdfText(TAB_INSTRUMENT_LABELS[tab.instrument]));
      if (tab.transpositionMeta && tab.transpositionMeta.octavesShifted !== 0) {
        headerParts.push('Octava ajustada');
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.6);
      doc.setTextColor(...PDF_COLORS.slate);
      doc.text(headerParts.join(' · '), x + 2.4, curY + 2.2);
      curY += headerH;
    }

    const originX = x + (compact ? 1 : 2.4);

    for (const sys of layout.systems) {
      const nutX = originX + sys.leftPad;
      const endX = originX + sys.rightX;
      const sysTopY = curY + sys.topY;
      const sysBottomY = curY + sys.bottomY;

      // Nut & closing bar
      doc.setDrawColor(...PDF_COLORS.ruleDark);
      doc.setLineWidth(0.35);
      doc.line(nutX, sysTopY, nutX, sysBottomY);
      doc.setLineWidth(0.24);
      doc.line(endX, sysTopY, endX, sysBottomY);

      // String lines and tuning labels
      sys.stringY.forEach((syOffset, sIdx) => {
        const sy = curY + syOffset;
        const sLabel = sanitizePdfText(tab.stringNames[sIdx] || '');
        doc.setFont('courier', 'bold');
        doc.setFontSize(Math.max(5.2, layout.fontSize - 0.8));
        doc.setTextColor(...PDF_COLORS.slate);
        doc.text(sLabel, nutX - 1.3, sy + 0.8, { align: 'right' });

        doc.setDrawColor(168, 162, 158);
        doc.setLineWidth(0.18);
        doc.line(nutX, sy, endX, sy);
      });

      // Measure barlines
      doc.setDrawColor(...PDF_COLORS.ruleDark);
      doc.setLineWidth(0.24);
      for (const bxOffset of sys.barlinesX) {
        doc.line(originX + bxOffset, sysTopY, originX + bxOffset, sysBottomY);
      }

      // Ligatures, slurs, slides, and bends
      for (const note of sys.notes) {
        if (!note.linkToNext || note.nextX === undefined || note.nextY === undefined) continue;
        const sx = originX + note.x;
        const sy = curY + note.y;
        const nx = originX + note.nextX;
        const ny = curY + note.nextY;

        doc.setDrawColor(...PDF_COLORS.accent);
        doc.setLineWidth(0.26);

        if (note.linkToNext === 'h' || note.linkToNext === 'p') {
          const p0x = sx + 0.7;
          const p0y = sy - 0.7;
          const p2x = nx - 0.7;
          const p2y = ny - 0.7;
          const pcx = (p0x + p2x) / 2;
          const pcy = sy - layout.stringSpacing * 0.75;
          // Convert quadratic Bezier to cubic Bezier relative coords for jsPDF
          const cp1x = p0x + (2 / 3) * (pcx - p0x);
          const cp1y = p0y + (2 / 3) * (pcy - p0y);
          const cp2x = p2x + (2 / 3) * (pcx - p2x);
          const cp2y = p2y + (2 / 3) * (pcy - p2y);
          doc.lines(
            [[cp1x - p0x, cp1y - p0y, cp2x - p0x, cp2y - p0y, p2x - p0x, p2y - p0y]],
            p0x,
            p0y
          );
          doc.setFont('helvetica', 'boldoblique');
          doc.setFontSize(4.6);
          doc.setTextColor(...PDF_COLORS.accent);
          doc.text(note.linkToNext, pcx, pcy - 0.2, { align: 'center' });
        } else if (note.linkToNext === '/' || note.linkToNext === '\\') {
          const dy = note.linkToNext === '/' ? 0.55 : -0.55;
          doc.line(sx + 1.1, sy + dy, nx - 1.1, ny - dy);
        } else if (note.linkToNext === 'b') {
          const p0x = sx + 0.8;
          const p0y = sy - 0.3;
          const p2x = nx - 0.8;
          const p2y = ny - 0.5;
          const pcx = (p0x + p2x) / 2;
          const pcy = sy - 1.8;
          const cp1x = p0x + (2 / 3) * (pcx - p0x);
          const cp1y = p0y + (2 / 3) * (pcy - p0y);
          const cp2x = p2x + (2 / 3) * (pcx - p2x);
          const cp2y = p2y + (2 / 3) * (pcy - p2y);
          doc.lines(
            [[cp1x - p0x, cp1y - p0y, cp2x - p0x, cp2y - p0y, p2x - p0x, p2y - p0y]],
            p0x,
            p0y
          );
        }
      }

      // Fret masks & digits
      for (const note of sys.notes) {
        const nx = originX + note.x;
        const ny = curY + note.y;
        const disp = sanitizePdfText(
          `${note.label === '×' ? 'x' : note.label}${
            note.ornament === '~' ? '~' : note.ornament === 'b' ? '^' : ''
          }`
        );
        const boxW = disp.length > 1 ? 2.9 : 2.1;
        const boxH = 2.2;
        doc.setFillColor(...PDF_COLORS.paperTint);
        doc.rect(nx - boxW / 2, ny - boxH / 2, boxW, boxH, 'F');

        doc.setFont('courier', 'bold');
        doc.setFontSize(layout.fontSize);
        doc.setTextColor(...PDF_COLORS.ink);
        doc.text(disp, nx, ny + 0.72, { align: 'center' });
      }
    }

    return totalHeight;
  };

  const measureLineHeightInWidth = (
    line: string,
    effectiveWidth: number,
    typo: PdfTypoParams,
    songTuning?: string
  ): number => {
    const trimmed = line.trim();
    if (!trimmed) return 2.8;

    const tabBlock = parseTabStringOrFence(line, songTuning);
    if (tabBlock) {
      if (!showChords) return 0;
      return measureTabPdfBlock(tabBlock, effectiveWidth, false).totalHeight + 2.2;
    }

    if (hasInlineTabTokens(line)) {
      const textOnly = stripInlineTabTokens(line);
      const baseH = textOnly ? measureLineHeightInWidth(textOnly, effectiveWidth, typo, songTuning) : 0;
      if (!showChords) return baseH;
      const frags = splitLineInlineTabs(line, { songTuning });
      const tabsH = frags
        .filter((f): f is { type: 'tab'; tab: ParsedTabBlock } => f.type === 'tab' && Boolean(f.tab))
        .reduce((acc, f) => acc + measureTabPdfBlock(f.tab, effectiveWidth, true).totalHeight + 1.5, 0);
      return baseH + tabsH;
    }

    const cueLine = parsePerformanceCueLine(trimmed);
    if (cueLine) {
      const cueFontPt = Math.max(6.8, typo.lyricFontPt - 1.3);
      doc.setFont('helvetica', 'oblique');
      doc.setFontSize(cueFontPt);
      const displayCue = cueLine.variant === 'box' ? `IND: ${cueLine.text}` : cueLine.text;
      const splitCue = doc.splitTextToSize(sanitizePdfText(displayCue), Math.max(16, effectiveWidth - 6));
      const rowH = Math.max(3.6, typo.plainLineStep - 0.6);
      return Math.max(1, splitCue.length) * rowH + 3.4;
    }

    const lineHasChords = hasChordBrackets(line);
    const lineHasCues = hasInlinePerformanceCues(line);

    if ((showChords && lineHasChords) || lineHasCues) {
      if (showChords && isChordOnlyLine(line)) {
        const chords = extractChordsInOrder(line);
        let cx = 0;
        let rows = 1;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(typo.chordFontPt + 0.3);
        chords.forEach((ch, idx) => {
          const w = doc.getTextWidth(sanitizePdfText(ch)) + typo.chordPillPad;
          if (cx + w > effectiveWidth && cx > 0) {
            rows++;
            cx = 0;
          }
          cx += w + (idx < chords.length - 1 ? 1.5 : 0);
        });
        return rows * typo.chordOnlyStep;
      }

      if (chordPosition === 'above' || !showChords) {
        const segments = parseLyricLineWithCues(line, {
          includeChords: showChords && lineHasChords
        });
        let posX = 0;
        let wraps = 1;
        for (const seg of segments) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(typo.chordFontPt);
          const cText = sanitizePdfText(seg.chord || '');
          const cW = cText ? doc.getTextWidth(cText) + 1.8 : 0;

          doc.setFont('helvetica', 'oblique');
          doc.setFontSize(Math.max(6.2, typo.chordFontPt - 0.7));
          const cueText = sanitizePdfText(seg.cue || '');
          const cueW = cueText ? doc.getTextWidth(cueText) + 2.6 : 0;

          const topW = cW + (cW > 0 && cueW > 0 ? 1.0 : 0) + cueW;

          doc.setFont('times', 'normal');
          doc.setFontSize(typo.lyricFontPt);
          const lText = sanitizePdfText(seg.text || '');
          const lW = lText ? doc.getTextWidth(lText) : 0;
          const segW = Math.max(topW, lW);

          if (posX + segW > effectiveWidth && posX > 0) {
            wraps++;
            posX = 0;
          }
          posX += segW;
        }
        return wraps * typo.stackedLineStep;
      }

      // Inline chords & cues
      const tokens = tokenizeLineWithChordsAndCues(line, { includeChords: showChords });
      let posX = 0;
      let wraps = 1;
      for (const token of tokens) {
        if (token.type === 'chord') {
          const chord = sanitizePdfText(token.value);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(typo.chordFontPt);
          const chordW = doc.getTextWidth(`[${chord}] `);
          if (posX + chordW > effectiveWidth && posX > 0) {
            wraps++;
            posX = 0;
          }
          posX += chordW;
        } else if (token.type === 'cue') {
          doc.setFont('helvetica', 'oblique');
          doc.setFontSize(Math.max(6.2, typo.chordFontPt - 0.5));
          const cueW = doc.getTextWidth(`(${sanitizePdfText(token.value)}) `) + 1.5;
          if (posX + cueW > effectiveWidth && posX > 0) {
            wraps++;
            posX = 0;
          }
          posX += cueW;
        } else if (token.value) {
          doc.setFont('times', 'normal');
          doc.setFontSize(typo.lyricFontPt);
          const words = sanitizePdfText(token.value).split(' ');
          words.forEach((word, wIdx) => {
            const wText = wIdx === 0 ? word : ' ' + word;
            if (!wText) return;
            const wW = doc.getTextWidth(wText);
            if (posX + wW > effectiveWidth && posX > 0) {
              wraps++;
              posX = 0;
            }
            posX += wW;
          });
        }
      }
      return wraps * (typo.plainLineStep + 0.5);
    }

    const cleanLine = sanitizePdfText(line);
    doc.setFont('times', 'normal');
    doc.setFontSize(typo.lyricFontPt);
    const splitLines = doc.splitTextToSize(cleanLine, Math.max(20, effectiveWidth));
    return Math.max(1, splitLines.length) * typo.plainLineStep;
  };

  const measureBlockHeight = (
    block: PdfRenderBlock,
    boxWidth: number,
    typo: PdfTypoParams,
    songTuning?: string
  ): number => {
    const effectiveWidth = block.isChorus ? boxWidth - typo.chorusIndent : boxWidth;
    const headerH = block.title ? 7.8 : 0;
    const bodyH = block.lines.reduce(
      (acc, line) => acc + measureLineHeightInWidth(line, effectiveWidth, typo, songTuning),
      0
    );
    return headerH + bodyH + typo.blockGap;
  };

  interface TwoColPagePlan {
    leftBlocks: PdfRenderBlock[];
    rightBlocks: PdfRenderBlock[];
    leftHeight: number;
    rightHeight: number;
  }

  interface TwoColLayoutPlan {
    typo: PdfTypoParams;
    pages: TwoColPagePlan[];
    notesPlacement: 'none' | 'full-bottom' | 'right-col' | 'new-page';
    totalPages: number;
  }

  const findBalancedSinglePageSplit = (
    blocks: PdfRenderBlock[],
    heights: number[],
    colCap: number
  ): number | null => {
    const totalH = heights.reduce((a, b) => a + b, 0);
    if (totalH > colCap * 2) return null;

    let bestK: number | null = null;
    let bestScore = Infinity;

    let leftSum = 0;
    for (let k = 1; k <= blocks.length; k++) {
      leftSum += heights[k - 1];
      if (leftSum > colCap) break;
      const rightSum = totalH - leftSum;
      if (rightSum <= colCap) {
        // Favor balanced columns with left column >= right column slightly
        const diff = Math.abs(leftSum - rightSum) + (leftSum < rightSum ? 2.5 : 0);
        if (diff < bestScore) {
          bestScore = diff;
          bestK = k;
        }
      }
    }
    return bestK;
  };

  const simulateTwoColumnPlan = (
    blocks: PdfRenderBlock[],
    lyricsStartY: number,
    notesText: string | null,
    typo: PdfTypoParams,
    songTuning?: string
  ): TwoColLayoutPlan => {
    const heights = blocks.map((b) => measureBlockHeight(b, colWidth, typo, songTuning));
    const p1Cap = bottomSafeY - lyricsStartY;
    const pNextCap = bottomSafeY - contentStartY;

    const pages: TwoColPagePlan[] = [];
    let idx = 0;
    let pageIdx = 0;

    while (idx < blocks.length) {
      const cap = pageIdx === 0 ? p1Cap : pNextCap;
      const remBlocks = blocks.slice(idx);
      const remHeights = heights.slice(idx);

      // If all remaining blocks fit on this single page in 2 columns, balance them cleanly!
      const balancedK = findBalancedSinglePageSplit(remBlocks, remHeights, cap);
      if (balancedK !== null) {
        const leftBlocks = remBlocks.slice(0, balancedK);
        const rightBlocks = remBlocks.slice(balancedK);
        const leftHeight = remHeights.slice(0, balancedK).reduce((a, b) => a + b, 0);
        const rightHeight = remHeights.slice(balancedK).reduce((a, b) => a + b, 0);
        pages.push({ leftBlocks, rightBlocks, leftHeight, rightHeight });
        idx = blocks.length;
        break;
      }

      // Greedy fill Left column, then Right column
      const leftBlocks: PdfRenderBlock[] = [];
      let leftHeight = 0;
      while (idx < blocks.length) {
        const h = heights[idx];
        if (leftBlocks.length === 0 || leftHeight + h <= cap) {
          leftBlocks.push(blocks[idx]);
          leftHeight += h;
          idx++;
        } else {
          break;
        }
      }

      const rightBlocks: PdfRenderBlock[] = [];
      let rightHeight = 0;
      while (idx < blocks.length) {
        const h = heights[idx];
        if (rightBlocks.length === 0 || rightHeight + h <= cap) {
          rightBlocks.push(blocks[idx]);
          rightHeight += h;
          idx++;
        } else {
          break;
        }
      }

      pages.push({ leftBlocks, rightBlocks, leftHeight, rightHeight });
      pageIdx++;
    }

    if (pages.length === 0) {
      pages.push({ leftBlocks: [], rightBlocks: [], leftHeight: 0, rightHeight: 0 });
    }

    let notesPlacement: TwoColLayoutPlan['notesPlacement'] = 'none';
    let extraPages = 0;

    if (notesText) {
      const lastPageIdx = pages.length - 1;
      const lastPage = pages[lastPageIdx];
      const lastStartY = lastPageIdx === 0 ? lyricsStartY : contentStartY;

      const fullNoteLines = doc.splitTextToSize(sanitizePdfText(notesText), contentWidth - 10);
      const fullBoxH = fullNoteLines.length * 4.5 + 10;

      const colNoteLines = doc.splitTextToSize(sanitizePdfText(notesText), colWidth - 8);
      const colBoxH = colNoteLines.length * 4.3 + 9;

      const maxLastY = lastStartY + Math.max(lastPage.leftHeight, lastPage.rightHeight);
      const rightEndY = lastStartY + lastPage.rightHeight;

      if (maxLastY + 3 + fullBoxH <= bottomSafeY) {
        notesPlacement = 'full-bottom';
      } else if (rightEndY + 3 + colBoxH <= bottomSafeY) {
        notesPlacement = 'right-col';
      } else {
        notesPlacement = 'new-page';
        extraPages = 1;
      }
    }

    return {
      typo,
      pages,
      notesPlacement,
      totalPages: pages.length + extraPages
    };
  };

  const simulateSingleColumnPages = (
    blocks: PdfRenderBlock[],
    lyricsStartY: number,
    notesText: string | null,
    typo: PdfTypoParams,
    songTuning?: string
  ): { pageCount: number; totalHeight: number } => {
    const heights = blocks.map((b) => measureBlockHeight(b, contentWidth, typo, songTuning));
    const totalHeight = heights.reduce((a, b) => a + b, 0);
    const maxSinglePageHeight = bottomSafeY - contentStartY;

    let cursorY = lyricsStartY;
    let pageCount = 1;

    blocks.forEach((_, idx) => {
      const h = heights[idx];
      if (h <= maxSinglePageHeight && cursorY + h > bottomSafeY) {
        pageCount++;
        cursorY = contentStartY;
      }
      cursorY += h;
      if (cursorY > bottomSafeY) {
        // Approximate overflow for giant unbreakable block
        const overflow = cursorY - bottomSafeY;
        const addedPages = Math.ceil(overflow / maxSinglePageHeight);
        pageCount += addedPages;
        cursorY = contentStartY + (overflow % maxSinglePageHeight);
      }
    });

    if (notesText) {
      const noteLines = doc.splitTextToSize(sanitizePdfText(notesText), contentWidth - 10);
      const boxH = noteLines.length * 4.5 + 10;
      if (cursorY + boxH + 6 > bottomSafeY) {
        pageCount++;
      }
    }

    return { pageCount, totalHeight };
  };

  // --------------------------------------------------------------------------
  // 5. RENDER SONG SHEETS (Recording exact start page for TOC links)
  // --------------------------------------------------------------------------
  songs.forEach((song, songIdx) => {
    addFreshPage();
    const startPage = doc.getCurrentPageInfo().pageNumber;
    songStartPageMap.set(song.id, startPage);

    const trackNum = resolvedTrackNumbers[song.id] ?? songIdx + 1;
    const semitones = semitonesMap[song.id] ?? defaultSemitones;
    const currentKey = transposeChord(song.key, semitones, accidentalPreference);
    const displayedLyrics = transposeLyrics(
      song.lyrics,
      semitones,
      accidentalPreference,
      song.tuning
    );
    const pdfLooperPlan: LooperArrangementPlan | null = includeLooperSheet
      ? buildLooperArrangementPlan({
          title: song.title,
          lyrics: displayedLyrics,
          tempo: song.tempo,
          timeSignature: song.timeSignature,
          audioAnalysis: song.audioAnalysis || null,
          pedalProfile: looperPedalProfile,
          strategyMode: looperStrategyMode
        })
      : null;
    const pdfHeadingSeen = new Map<string, number>();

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
    const songDateShort = formatYearMonth(song.year, song.month, 'short');
    const rightHeader = album
      ? `${sanitizePdfText(album.title)} · ${sanitizePdfText(song.genre)}`
      : `${sanitizePdfText(song.genre)}${songDateShort ? ` · ${songDateShort}` : ''}`;
    doc.text(rightHeader, pageWidth - margin, topHeaderY, { align: 'right' });

    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.25);
    doc.line(margin, topHeaderY + 2.5, pageWidth - margin, topHeaderY + 2.5);

    // Song Title
    doc.setFont('times', 'bold');
    doc.setFontSize(21);
    doc.setTextColor(...PDF_COLORS.ink);
    const songTitleLines = doc.splitTextToSize(sanitizePdfText(song.title), contentWidth);
    doc.text(songTitleLines, margin, cursorY + 1.8);
    cursorY += songTitleLines.length * 7.6 + 1.8;

    // Technical Metadata Strip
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

    const specBoxH = 12;
    doc.setFillColor(...PDF_COLORS.paperTint);
    doc.setDrawColor(...PDF_COLORS.ruleDark);
    doc.setLineWidth(0.35);
    doc.rect(margin, cursorY, contentWidth, specBoxH, 'F');
    doc.line(margin, cursorY, pageWidth - margin, cursorY);
    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.line(margin, cursorY + specBoxH, pageWidth - margin, cursorY + specBoxH);

    const specColW = contentWidth / specs.length;
    specs.forEach((spec, idx) => {
      const colX = margin + idx * specColW;
      if (idx > 0) {
        doc.setDrawColor(...PDF_COLORS.ruleLight);
        doc.setLineWidth(0.2);
        doc.line(colX, cursorY + 2.2, colX, cursorY + specBoxH - 2.2);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.6);
      doc.setTextColor(...PDF_COLORS.slate);
      doc.text(spec.label, colX + 2.8, cursorY + 4.2);

      doc.setFont('helvetica', spec.highlight ? 'bold' : 'normal');
      doc.setFontSize(8.8);
      if (spec.highlight) {
        doc.setTextColor(...PDF_COLORS.accent);
      } else {
        doc.setTextColor(...PDF_COLORS.ink);
      }
      const maxVal = doc.splitTextToSize(spec.value, specColW - 5)[0] || spec.value;
      doc.text(maxVal, colX + 2.8, cursorY + 9.3);
    });

    cursorY += specBoxH + 4.5;

    // Chord Diagrams Vocabulary Strip (Guitar voicings used in this song)
    if (showChords && includeChordDiagrams) {
      const uniqueChords = extractUniqueChordsFromLyrics(displayedLyrics);
      if (uniqueChords.length > 0) {
        const maxDiagramsPerRow = 7;
        const cellW = contentWidth / maxDiagramsPerRow;
        const rowH = 19.5;
        const cappedChords = uniqueChords.slice(0, 21);
        const numRows = Math.ceil(cappedChords.length / maxDiagramsPerRow);
        const totalDiagramsH = 5.0 + numRows * rowH + 2;

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        doc.setTextColor(...PDF_COLORS.slate);
        doc.text(
          `VOCABULARIO DE ACORDES (${cappedChords.length}${uniqueChords.length > cappedChords.length ? ` de ${uniqueChords.length}` : ''})`,
          margin,
          cursorY + 2
        );
        cursorY += 4.2;

        doc.setFillColor(253, 252, 250);
        doc.setDrawColor(...PDF_COLORS.ruleLight);
        doc.setLineWidth(0.25);
        doc.roundedRect(margin, cursorY, contentWidth, numRows * rowH + 2.2, 1.2, 1.2, 'FD');

        const resolvedPdfVoicings = resolveSongChordVoicings(cappedChords, {
          instrument: 'guitar',
          tuning: song.tuning,
          semitones,
          accidentalPreference,
          referenceKey: currentKey,
          audioAnalysisChords: song.audioAnalysis?.chords,
          savedVoicings: song.chordVoicings
        });

        cappedChords.forEach((chordSymbol, cIdx) => {
          const row = Math.floor(cIdx / maxDiagramsPerRow);
          const col = cIdx % maxDiagramsPerRow;
          const dx = margin + col * cellW;
          const dy = cursorY + 1.3 + row * rowH;
          const entry = resolvedPdfVoicings.entries[chordSymbol];
          const voicing =
            entry?.voicing && entry.voicing.instrument !== 'piano'
              ? entry.voicing
              : getGuitarVoicing(chordSymbol, song.tuning);
          const pdfSubLabel = entry?.inversionLabel
            ? entry.inversionLabel
            : voicing.baseFret > 1
            ? `Traste ${voicing.baseFret}`
            : undefined;
          drawChordDiagramPdf(doc, voicing, dx, dy, cellW, pdfSubLabel);
        });

        cursorY += totalDiagramsH + 2.5;
      }
    }

    const lyricsStartY = cursorY;
    const blocks = buildRenderBlocks(displayedLyrics);
    const notesText = includeNotes && song.notes && song.notes.trim() ? song.notes.trim() : null;

    // Evaluate verse lengths against 2-column width
    const colEffectiveWidth = colWidth - twoColStandardTypo.chorusIndent;
    let lyricLineCount = 0;
    let longLineCount = 0;
    let maxLineWidth = 0;

    for (const block of blocks) {
      for (const line of block.lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (parsePerformanceCueLine(trimmed)) continue;
        if (showChords && isChordOnlyLine(line)) continue;
        lyricLineCount++;
        const lw = measureLyricLineWidth(line, twoColStandardTypo);
        if (lw > maxLineWidth) maxLineWidth = lw;
        if (lw > colEffectiveWidth) longLineCount++;
      }
    }

    const maxAllowedLongLines = Math.max(2, Math.floor(lyricLineCount * 0.12));
    const versesFitTwoColumns =
      longLineCount <= maxAllowedLongLines && maxLineWidth <= colEffectiveWidth * 1.16;

    const singleSim = simulateSingleColumnPages(blocks, lyricsStartY, notesText, singleColTypo, song.tuning);

    let chosenTwoPlan: TwoColLayoutPlan | null = null;
    if (columnLayout === 2 || (columnLayout === 'auto' && versesFitTwoColumns)) {
      const standardTwoPlan = simulateTwoColumnPlan(
        blocks,
        lyricsStartY,
        notesText,
        twoColStandardTypo,
        song.tuning
      );
      chosenTwoPlan = standardTwoPlan;

      // Try gentle compaction ONLY if it strictly reduces the total printed pages
      if (standardTwoPlan.totalPages > 1) {
        const compactTwoPlan = simulateTwoColumnPlan(
          blocks,
          lyricsStartY,
          notesText,
          twoColCompactTypo,
          song.tuning
        );
        if (compactTwoPlan.totalPages < standardTwoPlan.totalPages) {
          chosenTwoPlan = compactTwoPlan;
        }
      }
    }

    let useTwoColumns = false;
    if (columnLayout === 1) {
      useTwoColumns = false;
    } else if (columnLayout === 2) {
      useTwoColumns = true;
    } else if (chosenTwoPlan) {
      if (blocks.length < 2 && lyricLineCount < 10) {
        useTwoColumns = false;
      } else if (chosenTwoPlan.totalPages < singleSim.pageCount) {
        useTwoColumns = true;
      } else if (chosenTwoPlan.totalPages === singleSim.pageCount) {
        const availP1 = bottomSafeY - lyricsStartY;
        // For short 1-page songs (< 65% of page 1), 1 column is spacious and already 1 sheet;
        // for medium/multi-page songs, 2 columns provides cleaner atril reading & room for notes.
        if (singleSim.pageCount === 1 && singleSim.totalHeight < availP1 * 0.65) {
          useTwoColumns = false;
        } else {
          useTwoColumns = true;
        }
      }
    }

    const renderBlockAt = (
      block: PdfRenderBlock,
      boxX: number,
      boxW: number,
      startY: number,
      typo: PdfTypoParams,
      allowPageBreakInside: boolean
    ): number => {
      let y = startY;
      const boxRight = boxX + boxW;
      const indentX = block.isChorus ? boxX + typo.chorusIndent : boxX;
      const effectiveW = boxRight - indentX;

      const ensureBoxSpace = (neededH: number) => {
        if (!allowPageBreakInside) return;
        if (y + neededH > bottomSafeY) {
          doc.addPage();
          drawContinuationHeader(song.title, trackNum);
          y = contentStartY;
        }
      };

      if (block.title) {
        ensureBoxSpace(11);
        y += 1.2;
        const secLabel = sanitizePdfText(block.title).toUpperCase();
        let looperPdfBadge = '';
        if (pdfLooperPlan) {
          const normTitle = block.title.toLowerCase();
          const occ = pdfHeadingSeen.get(normTitle) || 0;
          pdfHeadingSeen.set(normTitle, occ + 1);
          const cue = findLooperCueForHeading(pdfLooperPlan, block.title, occ);
          if (cue) {
            const pTag = pdfLooperPlan.totalPhrases > 1 ? ` ${cue.phraseShortCode}` : '';
            looperPdfBadge = sanitizePdfText(`[${cue.shortBadge}${pTag}]`);
          }
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(typo.lyricFontPt <= 9.8 ? 7.8 : 8.2);
        let headEndX = boxX;
        if (block.isChorus) {
          const chorusText = `[ ${secLabel} ]`;
          doc.setTextColor(...PDF_COLORS.accent);
          doc.text(chorusText, boxX, y);
          headEndX = boxX + doc.getTextWidth(chorusText);
          y += 1.5;
          doc.setDrawColor(...PDF_COLORS.accent);
          doc.setLineWidth(0.4);
          doc.line(boxX, y, headEndX + 3.5, y);
        } else {
          doc.setTextColor(...PDF_COLORS.slate);
          doc.text(secLabel, boxX, y);
          headEndX = boxX + doc.getTextWidth(secLabel);
          y += 1.5;
          doc.setDrawColor(...PDF_COLORS.ruleLight);
          doc.setLineWidth(0.25);
          doc.line(boxX, y, boxX + Math.max(22, headEndX - boxX + 3.5), y);
        }
        if (looperPdfBadge) {
          doc.setFont('courier', 'bold');
          doc.setFontSize(6.6);
          doc.setTextColor(...PDF_COLORS.accent);
          const badgeX = Math.min(boxRight - doc.getTextWidth(looperPdfBadge) - 1, headEndX + 2.8);
          doc.text(looperPdfBadge, Math.max(boxX, badgeX), y - 1.5);
        }
        y += 4.5;
      }

      const bodyStartY = y;

      block.lines.forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed) {
          y += 2.8;
          return;
        }

        const tabBlock = parseTabStringOrFence(line, song.tuning);
        if (tabBlock) {
          if (!showChords) return;
          const tabMetrics = measureTabPdfBlock(tabBlock, effectiveW, false);
          ensureBoxSpace(tabMetrics.totalHeight + 2.2);
          const drawnH = drawTabPdfVector(tabBlock, indentX, y - 2.2, effectiveW, false);
          y += drawnH + 2.2;
          return;
        }

        if (hasInlineTabTokens(line)) {
          const textOnly = stripInlineTabTokens(line);
          if (textOnly) {
            const cleanText = sanitizePdfText(textOnly.replace(/\[([A-G][#b]?[^\]]*)\]/g, showChords ? '[$1]' : ''));
            doc.setFont('times', 'normal');
            doc.setFontSize(typo.lyricFontPt);
            doc.setTextColor(...PDF_COLORS.ink);
            const splitLines = doc.splitTextToSize(cleanText, Math.max(20, effectiveW));
            splitLines.forEach((sLine: string) => {
              ensureBoxSpace(typo.plainLineStep + 1);
              doc.text(sLine, indentX, y);
              y += typo.plainLineStep;
            });
          }
          if (showChords) {
            const frags = splitLineInlineTabs(line, { songTuning: song.tuning });
            for (const frag of frags) {
              if (frag.type === 'tab' && frag.tab) {
                const tabMetrics = measureTabPdfBlock(frag.tab, effectiveW, true);
                ensureBoxSpace(tabMetrics.totalHeight + 1.5);
                const drawnH = drawTabPdfVector(frag.tab, indentX, y - 2.0, effectiveW, true);
                y += drawnH + 1.5;
              }
            }
          }
          return;
        }

        const cueLine = parsePerformanceCueLine(trimmed);
        if (cueLine) {
          const cueFontPt = Math.max(6.8, typo.lyricFontPt - 1.3);
          doc.setFont('helvetica', 'oblique');
          doc.setFontSize(cueFontPt);
          const displayCue = cueLine.variant === 'box' ? `IND: ${cueLine.text}` : cueLine.text;
          const wrapWidth = Math.max(16, effectiveW - 6);
          const splitCue: string[] = doc.splitTextToSize(sanitizePdfText(displayCue), wrapWidth);
          const rowH = Math.max(3.6, typo.plainLineStep - 0.6);
          const boxH = Math.max(1, splitCue.length) * rowH + 1.8;
          ensureBoxSpace(boxH + 2);

          if (cueLine.variant === 'box') {
            doc.setFillColor(...PDF_COLORS.accentSoft);
            doc.setDrawColor(...PDF_COLORS.accent);
            doc.setLineWidth(0.32);
          } else {
            doc.setFillColor(...PDF_COLORS.paperTint);
            doc.setDrawColor(...PDF_COLORS.ruleLight);
            doc.setLineWidth(0.22);
          }
          doc.roundedRect(indentX, y - 2.6, Math.max(20, effectiveW), boxH, 0.9, 0.9, 'FD');

          doc.setTextColor(...(cueLine.variant === 'box' ? PDF_COLORS.ink : PDF_COLORS.slate));
          doc.setFont('helvetica', 'oblique');
          doc.setFontSize(cueFontPt);
          splitCue.forEach((cLine: string, cIdx: number) => {
            doc.text(cLine, indentX + 2.8, y + 0.5 + cIdx * rowH);
          });
          y += boxH + 1.6;
          return;
        }

        const lineHasChords = hasChordBrackets(line);
        const lineHasCues = hasInlinePerformanceCues(line);

        if ((showChords && lineHasChords) || lineHasCues) {
          if (showChords && isChordOnlyLine(line)) {
            const chords = extractChordsInOrder(line);
            ensureBoxSpace(typo.chordOnlyStep + 1);
            let cx = indentX;
            chords.forEach((ch, idx) => {
              const sanitized = sanitizePdfText(ch);
              doc.setFont('helvetica', 'bold');
              doc.setFontSize(typo.chordFontPt + 0.3);
              const w = doc.getTextWidth(sanitized) + typo.chordPillPad;
              if (cx + w > boxRight && cx > indentX) {
                y += typo.chordOnlyStep;
                ensureBoxSpace(typo.chordOnlyStep + 1);
                cx = indentX;
              }
              doc.setFillColor(...PDF_COLORS.paperTint);
              doc.setDrawColor(...PDF_COLORS.ruleLight);
              doc.setLineWidth(0.2);
              doc.roundedRect(cx, y - 3.5, w, 5.1, 0.8, 0.8, 'FD');
              doc.setTextColor(...PDF_COLORS.accent);
              doc.text(sanitized, cx + w / 2, y + 0.1, { align: 'center' });
              cx += w + (idx < chords.length - 1 ? 1.5 : 0);
            });
            y += typo.chordOnlyStep;
            return;
          }

          if (chordPosition === 'above' || !showChords) {
            const segments = parseLyricLineWithCues(line, {
              includeChords: showChords && lineHasChords
            });
            ensureBoxSpace(typo.stackedLineStep + 1.5);
            let posX = indentX;

            segments.forEach((seg) => {
              doc.setFont('helvetica', 'bold');
              doc.setFontSize(typo.chordFontPt);
              const chordText = sanitizePdfText(seg.chord || '');
              const chordW = chordText ? doc.getTextWidth(chordText) + 1.8 : 0;

              const cueFontPt = Math.max(6.2, typo.chordFontPt - 0.7);
              doc.setFont('helvetica', 'oblique');
              doc.setFontSize(cueFontPt);
              const cueText = sanitizePdfText(seg.cue || '');
              const cueW = cueText ? doc.getTextWidth(cueText) + 2.6 : 0;

              const topW = chordW + (chordW > 0 && cueW > 0 ? 1.0 : 0) + cueW;

              doc.setFont('times', 'normal');
              doc.setFontSize(typo.lyricFontPt);
              const lyricText = sanitizePdfText(seg.text || '');
              const lyricW = lyricText ? doc.getTextWidth(lyricText) : 0;
              const segW = Math.max(topW, lyricW);

              if (posX + segW > boxRight && posX > indentX) {
                y += typo.stackedLineStep;
                ensureBoxSpace(typo.stackedLineStep + 1.5);
                posX = indentX;
              }

              let topX = posX;
              if (chordText) {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(typo.chordFontPt);
                doc.setTextColor(...PDF_COLORS.accent);
                doc.text(chordText, topX, y - 0.8);
                topX += chordW + (cueW > 0 ? 1.0 : 0);
              }

              if (cueText) {
                doc.setFillColor(...PDF_COLORS.paperTint);
                doc.setDrawColor(...PDF_COLORS.ruleLight);
                doc.setLineWidth(0.18);
                doc.roundedRect(topX, y - 3.6, cueW - 0.4, 3.6, 0.6, 0.6, 'FD');
                doc.setFont('helvetica', 'oblique');
                doc.setFontSize(cueFontPt);
                doc.setTextColor(...PDF_COLORS.slate);
                doc.text(cueText, topX + 1.1, y - 0.9);
              }

              if (lyricText) {
                doc.setFont('times', 'normal');
                doc.setFontSize(typo.lyricFontPt);
                doc.setTextColor(...PDF_COLORS.ink);
                doc.text(lyricText, posX, y + 3.5);
              }

              posX += segW;
            });

            y += typo.stackedLineStep;
          } else {
            // Inline chords & cues
            const tokens = tokenizeLineWithChordsAndCues(line, { includeChords: showChords });
            ensureBoxSpace(typo.plainLineStep + 1);
            let posX = indentX;

            tokens.forEach((token) => {
              if (token.type === 'chord') {
                const chord = sanitizePdfText(token.value);
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(typo.chordFontPt);
                const tagText = `[${chord}] `;
                const chordW = doc.getTextWidth(tagText);
                if (posX + chordW > boxRight && posX > indentX) {
                  y += typo.plainLineStep + 0.5;
                  ensureBoxSpace(typo.plainLineStep + 1);
                  posX = indentX;
                }
                doc.setTextColor(...PDF_COLORS.accent);
                doc.text(tagText, posX, y);
                posX += chordW;
              } else if (token.type === 'cue') {
                const cueFontPt = Math.max(6.2, typo.chordFontPt - 0.5);
                doc.setFont('helvetica', 'oblique');
                doc.setFontSize(cueFontPt);
                const cueLabel = `(${sanitizePdfText(token.value)}) `;
                const cueW = doc.getTextWidth(cueLabel) + 1.5;
                if (posX + cueW > boxRight && posX > indentX) {
                  y += typo.plainLineStep + 0.5;
                  ensureBoxSpace(typo.plainLineStep + 1);
                  posX = indentX;
                }
                doc.setTextColor(...PDF_COLORS.slate);
                doc.text(cueLabel, posX, y);
                posX += cueW;
              } else if (token.value) {
                doc.setFont('times', 'normal');
                doc.setFontSize(typo.lyricFontPt);
                doc.setTextColor(...PDF_COLORS.ink);
                const words = sanitizePdfText(token.value).split(' ');
                words.forEach((word, wIdx) => {
                  const wText = wIdx === 0 ? word : ' ' + word;
                  if (!wText) return;
                  const wW = doc.getTextWidth(wText);
                  if (posX + wW > boxRight && posX > indentX) {
                    y += typo.plainLineStep + 0.5;
                    ensureBoxSpace(typo.plainLineStep + 1);
                    posX = indentX;
                  }
                  doc.text(wText, posX, y);
                  posX += wW;
                });
              }
            });
            y += typo.plainLineStep + 0.5;
          }
        } else {
          const cleanLine = sanitizePdfText(line);
          doc.setFont('times', 'normal');
          doc.setFontSize(typo.lyricFontPt);
          doc.setTextColor(...PDF_COLORS.ink);
          const splitLines = doc.splitTextToSize(cleanLine, Math.max(20, effectiveW));
          splitLines.forEach((sLine: string) => {
            ensureBoxSpace(typo.plainLineStep + 1);
            doc.text(sLine, indentX, y);
            y += typo.plainLineStep;
          });
        }
      });

      if (block.isChorus && y > bodyStartY) {
        doc.setFillColor(...PDF_COLORS.accent);
        doc.rect(boxX + 0.4, bodyStartY - 2.3, 0.75, y - bodyStartY + 0.4, 'F');
      }

      return y + typo.blockGap;
    };

    const drawNotesBox = (text: string, boxX: number, boxW: number, boxY: number) => {
      const noteLines = doc.splitTextToSize(sanitizePdfText(text), boxW - 10);
      const boxH = noteLines.length * 4.5 + 10;

      doc.setFillColor(...PDF_COLORS.paperTint);
      doc.setDrawColor(...PDF_COLORS.ruleLight);
      doc.setLineWidth(0.25);
      doc.rect(boxX, boxY, boxW, boxH, 'FD');

      doc.setFillColor(...PDF_COLORS.gold);
      doc.rect(boxX, boxY, 1.2, boxH, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...PDF_COLORS.slate);
      doc.text('NOTAS DE INTERPRETACIÓN & ARREGLOS', boxX + 4.5, boxY + 4.8);

      doc.setFont('times', 'italic');
      doc.setFontSize(9.1);
      doc.setTextColor(...PDF_COLORS.ink);
      doc.text(noteLines, boxX + 4.5, boxY + 9.4);
    };

    if (useTwoColumns && chosenTwoPlan) {
      const { typo, pages, notesPlacement } = chosenTwoPlan;

      let lastPageMaxY = lyricsStartY;
      let lastPageRightEndY = lyricsStartY;

      pages.forEach((planPage, pIdx) => {
        if (pIdx > 0) {
          doc.addPage();
          drawContinuationHeader(song.title, trackNum);
        }

        const pageStartY = pIdx === 0 ? lyricsStartY : contentStartY;

        let leftY = pageStartY;
        planPage.leftBlocks.forEach((b) => {
          leftY = renderBlockAt(b, col0X, colWidth, leftY, typo, false);
        });

        let rightY = pageStartY;
        planPage.rightBlocks.forEach((b) => {
          rightY = renderBlockAt(b, col1X, colWidth, rightY, typo, false);
        });

        const pageMaxY = Math.max(leftY, rightY);
        if (planPage.rightBlocks.length > 0 && pageMaxY > pageStartY) {
          doc.setDrawColor(...PDF_COLORS.ruleLight);
          doc.setLineWidth(0.2);
          doc.line(dividerX, pageStartY - 1.5, dividerX, Math.min(bottomSafeY, pageMaxY - 1));
        }

        lastPageMaxY = pageMaxY;
        lastPageRightEndY = rightY;
      });

      if (notesText) {
        if (notesPlacement === 'full-bottom') {
          drawNotesBox(notesText, margin, contentWidth, lastPageMaxY + 2.5);
        } else if (notesPlacement === 'right-col') {
          drawNotesBox(notesText, col1X, colWidth, lastPageRightEndY + 2.5);
        } else if (notesPlacement === 'new-page') {
          doc.addPage();
          drawContinuationHeader(song.title, trackNum);
          drawNotesBox(notesText, margin, contentWidth, contentStartY + 2);
        }
      }
    } else {
      // Single-column rendering (e.g., long-verse songs, very short songs, or explicit 1-col)
      const typo = singleColTypo;
      const maxSinglePageHeight = bottomSafeY - contentStartY;

      blocks.forEach((block) => {
        const blockH = measureBlockHeight(block, contentWidth, typo);
        if (blockH <= maxSinglePageHeight && cursorY + blockH > bottomSafeY) {
          doc.addPage();
          drawContinuationHeader(song.title, trackNum);
          cursorY = contentStartY;
        }
        cursorY = renderBlockAt(block, margin, contentWidth, cursorY, typo, true);
      });

      if (notesText) {
        const noteLines = doc.splitTextToSize(sanitizePdfText(notesText), contentWidth - 10);
        const boxH = noteLines.length * 4.5 + 10;
        if (cursorY + boxH + 6 > bottomSafeY) {
          doc.addPage();
          drawContinuationHeader(song.title, trackNum);
          cursorY = contentStartY;
        } else {
          cursorY += 3;
        }
        drawNotesBox(notesText, margin, contentWidth, cursorY);
      }
    }

    // Optional Looper Live Sheet table (Boss RC-20XL / multitrack)
    if (pdfLooperPlan && pdfLooperPlan.cues.length > 0) {
      const colSecW = 28;
      const colActW = 20;
      const colLoopW = 30;
      const colInstW = contentWidth - colSecW - colActW - colLoopW - 6;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      const rowHeights = pdfLooperPlan.cues.map((cue) => {
        const instLines = doc.splitTextToSize(sanitizePdfText(cue.pedalInstruction), colInstW);
        const layerLines = doc.splitTextToSize(
          sanitizePdfText(cue.activeLayers.length > 0 ? cue.activeLayers.join(' + ') : 'Directo'),
          colLoopW - 2
        );
        return Math.max(instLines.length, layerLines.length, 1) * 3.4 + 2.4;
      });
      const ruleLines = doc.splitTextToSize(sanitizePdfText(pdfLooperPlan.undoRuleSummary), contentWidth - 8);
      const headerH = 12 + ruleLines.length * 3.4;
      const totalTableH = headerH + 5 + rowHeights.reduce((a, b) => a + b, 0) + 4;

      let ly = useTwoColumns
        ? bottomSafeY + 10 // force clean continuation page after 2-column lyric sheet
        : cursorY + (notesText ? 26 : 8);

      if (ly + totalTableH > bottomSafeY) {
        doc.addPage();
        drawContinuationHeader(song.title, trackNum);
        ly = contentStartY + 2;
      }

      // Header Banner
      doc.setFillColor(...PDF_COLORS.accentSoft);
      doc.setDrawColor(...PDF_COLORS.ruleLight);
      doc.setLineWidth(0.25);
      doc.roundedRect(margin, ly, contentWidth, headerH, 1.2, 1.2, 'FD');
      doc.setFillColor(...PDF_COLORS.accent);
      doc.rect(margin, ly, 1.4, headerH, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(...PDF_COLORS.ink);
      doc.text(
        sanitizePdfText(
          `GUÍA DE LOOPER EN DIRECTO · ${pdfLooperPlan.pedalName.toUpperCase()} (${pdfLooperPlan.totalPhrases} ${pdfLooperPlan.totalPhrases === 1 ? 'FRASE' : 'FRASES'} · ${pdfLooperPlan.totalLayers} CAPAS)`
        ),
        margin + 4.5,
        ly + 5.2
      );
      doc.setFont('times', 'italic');
      doc.setFontSize(7.8);
      doc.setTextColor(...PDF_COLORS.slate);
      doc.text(ruleLines, margin + 4.5, ly + 9.4);
      ly += headerH + 3.5;

      // Table Column Headers
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(...PDF_COLORS.slate);
      doc.text('SECCIÓN', margin + 2, ly + 3);
      doc.text('ACCIÓN', margin + 2 + colSecW, ly + 3);
      doc.text('QUÉ PISAR / INSTRUCCIÓN', margin + 2 + colSecW + colActW, ly + 3);
      doc.text('CAPAS EN LOOP', margin + 2 + colSecW + colActW + colInstW + 2, ly + 3);
      ly += 4.2;
      doc.setDrawColor(...PDF_COLORS.ruleDark);
      doc.setLineWidth(0.3);
      doc.line(margin, ly, pageWidth - margin, ly);
      ly += 1.2;

      pdfLooperPlan.cues.forEach((cue, cIdx) => {
        const rh = rowHeights[cIdx];
        if (ly + rh > bottomSafeY) {
          doc.addPage();
          drawContinuationHeader(song.title, trackNum);
          ly = contentStartY + 2;
        }
        if (cIdx % 2 === 1) {
          doc.setFillColor(250, 248, 244);
          doc.rect(margin, ly - 0.5, contentWidth, rh, 'F');
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(...PDF_COLORS.ink);
        const secShort = doc.splitTextToSize(sanitizePdfText(cue.sectionTitle), colSecW - 2)[0] || cue.sectionTitle;
        doc.text(secShort, margin + 2, ly + 3.3);

        doc.setFont('courier', 'bold');
        doc.setFontSize(6.8);
        doc.setTextColor(...PDF_COLORS.accent);
        const pTag = pdfLooperPlan.totalPhrases > 1 ? ` ${cue.phraseShortCode}` : '';
        doc.text(sanitizePdfText(`${cue.shortBadge}${pTag}`), margin + 2 + colSecW, ly + 3.3);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(...PDF_COLORS.ink);
        const instLines = doc.splitTextToSize(sanitizePdfText(cue.pedalInstruction), colInstW);
        doc.text(instLines, margin + 2 + colSecW + colActW, ly + 3.3);

        doc.setFont('courier', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(...PDF_COLORS.slate);
        const layerText = cue.activeLayers.length > 0 ? cue.activeLayers.join(' + ') : 'Directo';
        const layerLines = doc.splitTextToSize(sanitizePdfText(layerText), colLoopW - 2);
        doc.text(layerLines, margin + 2 + colSecW + colActW + colInstW + 2, ly + 3.3);

        ly += rh;
        doc.setDrawColor(...PDF_COLORS.ruleLight);
        doc.setLineWidth(0.15);
        doc.line(margin, ly - 0.5, pageWidth - margin, ly - 0.5);
      });
    }
  });

  // --------------------------------------------------------------------------
  // 6. POPULATE TABLE OF CONTENTS WITH EXACT PAGE NUMBERS & INTERNAL LINKS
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
      cy += 8;

      const slice = entries.slice(
        pageSliceIdx * tocRowsPerPage,
        (pageSliceIdx + 1) * tocRowsPerPage
      );

      if (tocUseTwoColumns) {
        // 2-Column Compact TOC for large songbooks (> 21 songs)
        const tocHeaderY = cy;
        [col0X, col1X].forEach((cX) => {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.6);
          doc.setTextColor(...PDF_COLORS.slate);
          doc.text('PISTA', cX, tocHeaderY);
          doc.text('TÍTULO', cX + 8.5, tocHeaderY);
          doc.text('PÁG.', cX + colWidth, tocHeaderY, { align: 'right' });

          doc.setDrawColor(...PDF_COLORS.ruleLight);
          doc.setLineWidth(0.2);
          doc.line(cX, tocHeaderY + 2.5, cX + colWidth, tocHeaderY + 2.5);
        });

        const rowsStartY = tocHeaderY + 7.5;
        const rowStep = 8.1;
        const leftCount = Math.min(tocRowsPerCol, slice.length);
        const maxRowsInPage = Math.min(tocRowsPerCol, Math.max(leftCount, slice.length - leftCount));

        doc.setDrawColor(...PDF_COLORS.ruleLight);
        doc.setLineWidth(0.2);
        doc.line(dividerX, tocHeaderY, dividerX, rowsStartY + maxRowsInPage * rowStep - 3);

        slice.forEach((entry, idxInSlice) => {
          const isRightCol = idxInSlice >= tocRowsPerCol;
          const rowInCol = isRightCol ? idxInSlice - tocRowsPerCol : idxInSlice;
          const cX = isRightCol ? col1X : col0X;
          const rowY = rowsStartY + rowInCol * rowStep;

          const song = entry.song;
          const targetPage = song ? songStartPageMap.get(song.id) : undefined;
          const semitones = song ? semitonesMap[song.id] ?? defaultSemitones : 0;
          const currentKey = song ? transposeChord(song.key, semitones, accidentalPreference) : '';

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8.2);
          doc.setTextColor(...PDF_COLORS.accent);
          doc.text(`${String(entry.order).padStart(2, '0')}`, cX + 3.5, rowY, { align: 'right' });

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9);
          doc.setTextColor(...(targetPage ? PDF_COLORS.ink : PDF_COLORS.muted));
          const pageStr = targetPage ? String(targetPage) : '—';
          doc.text(pageStr, cX + colWidth, rowY, { align: 'right' });
          const pageStrW = doc.getTextWidth(pageStr);

          const metaLabel = song
            ? sanitizePdfText([currentKey, song.timeSignature || '4/4'].filter(Boolean).join('·'))
            : '';
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.2);
          doc.setTextColor(...PDF_COLORS.slate);
          const metaRightX = cX + colWidth - pageStrW - 3.5;
          if (metaLabel) {
            doc.text(metaLabel, metaRightX, rowY, { align: 'right' });
          }
          const metaW = metaLabel ? doc.getTextWidth(metaLabel) : 0;

          doc.setFont('times', 'bold');
          doc.setFontSize(10);
          doc.setTextColor(...(song ? PDF_COLORS.ink : PDF_COLORS.muted));
          const titleMaxW = Math.max(25, colWidth - 8.5 - pageStrW - metaW - 7);
          let safeTitle = sanitizePdfText(entry.title);
          if (doc.getTextWidth(safeTitle) > titleMaxW) {
            while (safeTitle.length > 3 && doc.getTextWidth(safeTitle + '…') > titleMaxW) {
              safeTitle = safeTitle.slice(0, -1);
            }
            safeTitle = safeTitle.trimEnd() + '…';
          }
          doc.text(safeTitle, cX + 8.5, rowY);

          if (targetPage) {
            doc.link(cX, rowY - 4.5, colWidth, 7, { pageNumber: targetPage });
          }
        });
      } else {
        // Standard 1-Column TOC (<= 21 entries)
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

        slice.forEach((entry) => {
          const song = entry.song;
          const targetPage = song ? songStartPageMap.get(song.id) : undefined;
          const semitones = song ? semitonesMap[song.id] ?? defaultSemitones : 0;
          const currentKey = song ? transposeChord(song.key, semitones, accidentalPreference) : '';

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.5);
          doc.setTextColor(...PDF_COLORS.accent);
          doc.text(`${String(entry.order).padStart(2, '0')}`, margin + 4.5, cy, { align: 'right' });

          doc.setFont('times', 'bold');
          doc.setFontSize(11.5);
          doc.setTextColor(...(song ? PDF_COLORS.ink : PDF_COLORS.muted));
          const safeTitle = sanitizePdfText(entry.title);
          doc.text(safeTitle, margin + 12, cy);
          const titleW = doc.getTextWidth(safeTitle);

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(10.5);
          doc.setTextColor(...(targetPage ? PDF_COLORS.ink : PDF_COLORS.muted));
          const pageStr = targetPage ? String(targetPage) : '—';
          doc.text(pageStr, pageWidth - margin, cy, { align: 'right' });
          const pageStrW = doc.getTextWidth(pageStr);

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

          const dotStartX = margin + 12 + titleW + 3;
          const dotEndX = metaRightX - metaW - 3;
          if (dotEndX > dotStartX + 4) {
            doc.setDrawColor(...PDF_COLORS.ruleLight);
            doc.setLineWidth(0.25);
            (doc as unknown as { setLineDashPattern?: (a: number[], p: number) => void }).setLineDashPattern?.([0.6, 1.5], 0);
            doc.line(dotStartX, cy - 0.5, dotEndX, cy - 0.5);
            (doc as unknown as { setLineDashPattern?: (a: number[], p: number) => void }).setLineDashPattern?.([], 0);
          }

          if (targetPage) {
            doc.link(margin, cy - 5, contentWidth, 8, { pageNumber: targetPage });
          }

          cy += 9.8;
        });
      }
    });
  }

  // --------------------------------------------------------------------------
  // 7. RUNNING PAGE FOOTERS ACROSS ALL INTERIOR PAGES
  // --------------------------------------------------------------------------
  const totalPages = doc.internal.pages.length - 1;
  for (let p = 1; p <= totalPages; p++) {
    if (includeCover && p === 1) continue;
    doc.setPage(p);

    doc.setDrawColor(...PDF_COLORS.ruleLight);
    doc.setLineWidth(0.22);
    doc.line(margin, pageHeight - 13, pageWidth - margin, pageHeight - 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...PDF_COLORS.muted);
    doc.text(
      sanitizePdfText(`${title}  ·  ${author}`),
      margin,
      pageHeight - 8.8
    );

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...PDF_COLORS.slate);
    doc.text(
      `Página ${p} de ${totalPages}`,
      pageWidth - margin,
      pageHeight - 8.8,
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
