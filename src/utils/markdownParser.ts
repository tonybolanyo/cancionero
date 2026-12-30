import { Song, SongStatus, SavedAudioAnalysis, SavedSetlist, AudioTake } from '../types/song';
import { Album } from '../types/album';
import { INITIAL_ALBUMS } from '../data/initialAlbums';
import { slugifySongTitle } from './songSlug';
import { normalizeMonth } from './releaseDate';
import * as yaml from 'js-yaml';
import { transposeTabsInLyrics } from '../lib/music/tabNotation';

// Musical notes scale for chord transposition
const CHROMATIC_SCALE_SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const CHROMATIC_SCALE_FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

// Map flats to sharps index
const NOTE_TO_SEMITONE: Record<string, number> = {
  'C': 0, 'B#': 0,
  'C#': 1, 'Db': 1,
  'D': 2,
  'D#': 3, 'Eb': 3,
  'E': 4, 'Fb': 4,
  'F': 5, 'E#': 5,
  'F#': 6, 'Gb': 6,
  'G': 7,
  'G#': 8, 'Ab': 8,
  'A': 9,
  'A#': 10, 'Bb': 10,
  'B': 11, 'Cb': 11
};

export type AccidentalPreference = 'sharps' | 'flats';

/**
 * Transpose a single chord symbol by N semitones with optional accidental preference ('sharps' | 'flats')
 * e.g. "F#" with preference "flats" -> "Gb"
 */
export function transposeChord(
  chord: string,
  semitones: number,
  preference?: AccidentalPreference | 'auto'
): string {
  if (semitones === 0 && !preference) return chord;

  // Match root note (e.g. C, C#, Bb) and chord suffix (m, 7, maj7, sus4, dim, m7b5, aug, /G)
  const match = chord.match(/^([A-G][#b]?)(.*)$/);
  if (!match) return chord;

  const root = match[1];
  const suffix = match[2];

  // If there's a bass note like C/E, transpose the bass note as well
  if (suffix.includes('/')) {
    const [mainSuffix, bass] = suffix.split('/');
    const transposedRoot = shiftNote(root, semitones, preference);
    const transposedBass = shiftNote(bass, semitones, preference);
    return `${transposedRoot}${mainSuffix}/${transposedBass}`;
  }

  const transposedRoot = shiftNote(root, semitones, preference);
  return `${transposedRoot}${suffix}`;
}

export function shiftNote(
  note: string,
  semitones: number,
  preference?: AccidentalPreference | 'auto'
): string {
  const currentSemitone = NOTE_TO_SEMITONE[note];
  if (currentSemitone === undefined) return note;

  let newSemitone = (currentSemitone + semitones) % 12;
  if (newSemitone < 0) newSemitone += 12;

  if (preference === 'flats') {
    return CHROMATIC_SCALE_FLATS[newSemitone];
  }
  if (preference === 'sharps') {
    return CHROMATIC_SCALE_SHARPS[newSemitone];
  }

  // Choose sharps by default unless original had flat
  const useFlats = note.includes('b');
  return useFlats ? CHROMATIC_SCALE_FLATS[newSemitone] : CHROMATIC_SCALE_SHARPS[newSemitone];
}

/**
 * Respell a chord to the desired enharmonic accidental preference ('sharps' vs 'flats') without changing pitch
 */
export function respellChord(chord: string, preference: AccidentalPreference): string {
  return transposeChord(chord, 0, preference);
}

/**
 * Structure of a lyric segment for rendering lyrics with chords
 */
export interface LyricSegment {
  chord: string | null;
  text: string;
}

/**
 * Transpose all chords enclosed in brackets [Am] inside lyrics text
 */
export function transposeLyrics(
  lyrics: string,
  semitones: number,
  preference?: AccidentalPreference | 'auto',
  songTuning?: string
): string {
  if (semitones === 0 && !preference) return lyrics;
  const chordsTransposed = lyrics.replace(/\[([A-G][#b]?[^\]]*)\]/g, (_, chord) => {
    return `[${transposeChord(chord, semitones, preference)}]`;
  });
  return semitones !== 0
    ? transposeTabsInLyrics(chordsTransposed, semitones, songTuning)
    : chordsTransposed;
}

/**
 * Respell all chords in lyrics to either sharps (#) or flats (b) without transposing pitch
 */
export function respellLyrics(lyrics: string, preference: AccidentalPreference): string {
  return transposeLyrics(lyrics, 0, preference);
}

/**
 * Parses a single line of lyrics with embedded chords [Chord] into structured segments.
 * Accurately aligns chords with syllables, avoids collisions between adjacent chords,
 * and preserves proper spacing.
 */
export function parseLyricLine(line: string): LyricSegment[] {
  if (!line) return [];

  // If no chords present, return the whole line as a single segment
  if (!/\[([A-G][#b]?[^\]]*)\]/.test(line)) {
    return [{ chord: null, text: line }];
  }

  // Split line keeping bracketed chord tokens
  const parts = line.split(/(\[[A-G][#b]?[^\]]*\])/g);
  const rawSegments: { chord: string | null; text: string }[] = [];
  let pendingChord: string | null = null;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part === '') continue;

    if (part.startsWith('[') && part.endsWith(']')) {
      if (pendingChord !== null) {
        // Consecutive chords with no text in between (e.g. [C][G])
        rawSegments.push({ chord: pendingChord, text: '' });
      }
      pendingChord = part.slice(1, -1);
    } else {
      rawSegments.push({ chord: pendingChord, text: part });
      pendingChord = null;
    }
  }

  if (pendingChord !== null) {
    rawSegments.push({ chord: pendingChord, text: '' });
  }

  // Refine segments so words can wrap smoothly on mobile screens while keeping chords attached to exact syllables
  const finalSegments: LyricSegment[] = [];

  for (const seg of rawSegments) {
    if (!seg.text) {
      finalSegments.push({ chord: seg.chord, text: '' });
      continue;
    }

    if (seg.chord) {
      // If the text starts with spaces, preserve the leading space before the chord-bearing word
      const matchLeadingSpaces = seg.text.match(/^(\s+)(.*)$/);
      let leadingSpaces = '';
      let restText = seg.text;

      if (matchLeadingSpaces && matchLeadingSpaces[2].length > 0) {
        leadingSpaces = matchLeadingSpaces[1];
        restText = matchLeadingSpaces[2];
        finalSegments.push({ chord: null, text: leadingSpaces });
      }

      // Split remaining text into word tokens preserving trailing spaces
      const words = restText.match(/\S+\s*|\s+/g) || (restText ? [restText] : ['']);

      if (words.length > 0) {
        finalSegments.push({ chord: seg.chord, text: words[0] });
        for (let w = 1; w < words.length; w++) {
          finalSegments.push({ chord: null, text: words[w] });
        }
      } else {
        finalSegments.push({ chord: seg.chord, text: '' });
      }
    } else {
      // Segment without chord: split into word chunks so text wraps naturally
      const words = seg.text.match(/\S+\s*|\s+/g) || [seg.text];
      for (const word of words) {
        finalSegments.push({ chord: null, text: word });
      }
    }
  }

  return finalSegments;
}

/**
 * Validates if an audio URL is currently playable in a standard HTML5 audio element
 * without causing MEDIA_ERR_SRC_NOT_SUPPORTED ("The element has no supported sources").
 * Excludes empty strings, pseudo-protocols like gdrive://, and cross-origin or expired blob URLs.
 */
export function isValidPlayableAudioUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;

  // Pseudo-protocols cannot be used directly in <audio src="...">
  if (trimmed.startsWith('gdrive://')) return false;

  // Blob URLs must belong to the active window session origin
  if (trimmed.startsWith('blob:')) {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return trimmed.startsWith(`blob:${window.location.origin}/`);
    }
    return false;
  }

  // Standard web audio sources
  return (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('data:audio/')
  );
}

const quoteYamlString = (value: string): string => JSON.stringify(value);

const asOptionalString = (value: unknown): string | undefined => {
  if (value === null || value === undefined) return undefined;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
};

const parseOptionalInt = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.trunc(value) : undefined;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = parseInt(value, 10);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
};

function sanitizeSerializableAudioTake(take: AudioTake): AudioTake {
  const safeAudioUrl =
    take.audioUrl && isValidPlayableAudioUrl(take.audioUrl) && !take.audioUrl.startsWith('blob:')
      ? take.audioUrl
      : undefined;

  return {
    id: take.id,
    label: take.label || 'Toma de audio',
    ...(take.category ? { category: take.category } : {}),
    ...(safeAudioUrl ? { audioUrl: safeAudioUrl } : {}),
    ...(take.localBlobKey ? { localBlobKey: take.localBlobKey } : {}),
    ...(take.driveFileId ? { driveFileId: take.driveFileId } : {}),
    ...(take.driveFileName ? { driveFileName: take.driveFileName } : {}),
    ...(typeof take.isPrivateDemo === 'boolean' ? { isPrivateDemo: take.isPrivateDemo } : {}),
    ...(take.mimeType ? { mimeType: take.mimeType } : {}),
    ...(typeof take.durationSeconds === 'number' && Number.isFinite(take.durationSeconds)
      ? { durationSeconds: Math.round(take.durationSeconds * 100) / 100 }
      : {}),
    ...(typeof take.leadingSilenceSec === 'number' && Number.isFinite(take.leadingSilenceSec) && take.leadingSilenceSec >= 0
      ? { leadingSilenceSec: Number(take.leadingSilenceSec.toFixed(3)) }
      : {}),
    ...(take.notes ? { notes: take.notes } : {}),
    createdAt: take.createdAt || new Date().toISOString()
  };
}

/**
 * Returns the song's audio takes list, synthesizing a primary take from legacy
 * audioUrl/driveFileId fields when audioTakes is not populated yet.
 */
export function getSongAudioTakes(song: Partial<Song> | null | undefined): AudioTake[] {
  if (!song) return [];

  if (Array.isArray(song.audioTakes) && song.audioTakes.length > 0) {
    return song.audioTakes.filter(
      (t): t is AudioTake => Boolean(t && typeof t === 'object' && t.id && t.label)
    );
  }

  const hasLegacyAudio = Boolean(song.driveFileId || song.audioUrl);
  if (!hasLegacyAudio) return [];

  const derivedLabel = song.driveFileName
    ? song.driveFileName.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ')
    : song.isPrivateDemo
      ? 'Maqueta principal'
      : 'Pista de audio';

  return [
    {
      id: song.primaryAudioTakeId || 'take-primary',
      label: derivedLabel,
      category: song.isPrivateDemo ? 'Demo' : 'Otra',
      audioUrl: song.audioUrl,
      driveFileId: song.driveFileId,
      driveFileName: song.driveFileName,
      isPrivateDemo: song.isPrivateDemo ?? Boolean(song.driveFileId),
      createdAt: song.updatedAt || song.createdAt || new Date().toISOString()
    }
  ];
}

/**
 * Synchronizes top-level legacy audio fields with the active/primary AudioTake.
 */
export function syncSongPrimaryAudioFields(
  takes: AudioTake[],
  preferredPrimaryId?: string
): {
  audioTakes?: AudioTake[];
  primaryAudioTakeId?: string;
  audioUrl?: string;
  driveFileId?: string;
  driveFileName?: string;
  isPrivateDemo?: boolean;
} {
  if (!takes || takes.length === 0) {
    return {
      audioTakes: undefined,
      primaryAudioTakeId: undefined,
      audioUrl: undefined,
      driveFileId: undefined,
      driveFileName: undefined,
      isPrivateDemo: undefined
    };
  }

  const primary =
    (preferredPrimaryId ? takes.find((t) => t.id === preferredPrimaryId) : undefined) || takes[0];

  return {
    audioTakes: takes,
    primaryAudioTakeId: primary.id,
    audioUrl: primary.audioUrl || undefined,
    driveFileId: primary.driveFileId || undefined,
    driveFileName: primary.driveFileName || undefined,
    isPrivateDemo: primary.isPrivateDemo ?? Boolean(primary.driveFileId || primary.localBlobKey)
  };
}

export interface SongToMarkdownOptions {
  /**
   * When true, omits heavy inline `audioAnalysis` and `takeSyncMap` JSON blobs from YAML
   * frontmatter and writes lightweight summary metadata (`hasAudioAnalysis`, `referenceA4Hz`,
   * `analysisUpdatedAt`, `analysisSource`) so dense DSP data can live in `analysis/<id>.json`.
   */
  detachAnalysis?: boolean;
}

export interface DetachedSongAnalysisFile extends Record<string, unknown> {
  takeSyncMap?: Song['takeSyncMap'];
}

/**
 * Extracts the serializable payload for `analysis/<songId>.json` (pretty-printed in Git).
 * Returns null if the song has neither `audioAnalysis` nor `takeSyncMap`.
 */
export function extractSongAnalysisPayload(song: Partial<Song> | null | undefined): DetachedSongAnalysisFile | null {
  if (!song) return null;
  const hasAnalysis = Boolean(song.audioAnalysis && typeof song.audioAnalysis === 'object' && !Array.isArray(song.audioAnalysis));
  const hasTakeSync = Boolean(song.takeSyncMap && typeof song.takeSyncMap === 'object' && Object.keys(song.takeSyncMap).length > 0);
  if (!hasAnalysis && !hasTakeSync) return null;

  const base: DetachedSongAnalysisFile = hasAnalysis
    ? { ...(song.audioAnalysis as unknown as Record<string, unknown>) }
    : {};
  if (hasTakeSync) {
    base.takeSyncMap = song.takeSyncMap;
  }
  return base;
}

/**
 * Serializes a song's detached analysis file as clean, 2-space-indented JSON for readable Git diffs.
 */
export function formatSongAnalysisJson(song: Partial<Song> | null | undefined): string | null {
  const payload = extractSongAnalysisPayload(song);
  if (!payload) return null;
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/**
 * Serialize a Song object to Markdown with YAML frontmatter.
 * Pass `{ detachAnalysis: true }` to keep `songs/*.md` lean when storing DSP data in `analysis/<id>.json`.
 */
export function songToMarkdown(song: Song, options?: SongToMarkdownOptions): string {
  const detachAnalysis = Boolean(options?.detachAnalysis);
  const safeId = song?.id || '';
  const safeTitle = song?.title || 'Sin título';
  const safeStatus = song?.status || 'draft';
  const safeYear = typeof song?.year === 'number' && Number.isFinite(song.year) ? song.year : new Date().getFullYear();
  const safeMonth = normalizeMonth(song?.month);
  const safeGenre = song?.genre || 'Canción de Autor';
  const safeKey = song?.key || 'Am';
  const safeCreatedAt = song?.createdAt || new Date().toISOString();
  const safeUpdatedAt = song?.updatedAt || new Date().toISOString();
  const safeLyrics = (song?.lyrics || '').replace(/\r\n?/g, '\n').trim();

  const hasDetachedPayload = Boolean(extractSongAnalysisPayload(song)) || Boolean(song?.hasAudioAnalysis);
  const resolvedRefA4 =
    typeof song?.audioAnalysis?.referenceA4Hz === 'number' && Number.isFinite(song.audioAnalysis.referenceA4Hz)
      ? song.audioAnalysis.referenceA4Hz
      : typeof song?.referenceA4Hz === 'number' && Number.isFinite(song.referenceA4Hz)
        ? song.referenceA4Hz
        : undefined;
  const resolvedAnalysisUpdatedAt = song?.audioAnalysis?.analyzedAt || song?.analysisUpdatedAt;
  const resolvedAnalysisSource =
    (song?.audioAnalysis as { source?: string } | undefined)?.source || song?.analysisSource;

  const frontmatterLines = [
    '---',
    `id: ${quoteYamlString(safeId)}`,
    `title: ${quoteYamlString(safeTitle)}`,
    `status: ${quoteYamlString(safeStatus)}`,
    `year: ${safeYear}`,
    safeMonth !== undefined ? `month: ${safeMonth}` : null,
    `genre: ${quoteYamlString(safeGenre)}`,
    `key: ${quoteYamlString(safeKey)}`,
    typeof song?.tempo === 'number' && Number.isFinite(song.tempo) && song.tempo > 0 ? `tempo: ${song.tempo}` : null,
    song?.albumId ? `albumId: ${quoteYamlString(song.albumId)}` : null,
    song?.albumTitle ? `albumTitle: ${quoteYamlString(song.albumTitle)}` : null,
    typeof song?.trackNumber === 'number' && Number.isFinite(song.trackNumber) ? `trackNumber: ${song.trackNumber}` : null,
    song?.timeSignature ? `timeSignature: ${quoteYamlString(song.timeSignature)}` : null,
    song?.tuning ? `tuning: ${quoteYamlString(song.tuning)}` : null,
    typeof song?.capoFret === 'number' && Number.isFinite(song.capoFret) && song.capoFret > 0
      ? `capoFret: ${Math.max(0, Math.min(9, Math.trunc(song.capoFret)))}`
      : null,
    song?.duration ? `duration: ${quoteYamlString(song.duration)}` : null,
    song?.spotifyDuration ? `spotifyDuration: ${quoteYamlString(song.spotifyDuration)}` : null,
    song?.soundcloudDuration ? `soundcloudDuration: ${quoteYamlString(song.soundcloudDuration)}` : null,
    song?.spotifyUrl ? `spotifyUrl: ${quoteYamlString(song.spotifyUrl)}` : null,
    song?.appleMusicUrl ? `appleMusicUrl: ${quoteYamlString(song.appleMusicUrl)}` : null,
    song?.youtubeUrl ? `youtubeUrl: ${quoteYamlString(song.youtubeUrl)}` : null,
    song?.soundcloudUrl ? `soundcloudUrl: ${quoteYamlString(song.soundcloudUrl)}` : null,
    song?.audioUrl && isValidPlayableAudioUrl(song.audioUrl) && !song.audioUrl.startsWith('blob:')
      ? `audioUrl: ${quoteYamlString(song.audioUrl)}`
      : null,
    song?.driveFileId ? `driveFileId: ${quoteYamlString(song.driveFileId)}` : null,
    song?.driveFileName ? `driveFileName: ${quoteYamlString(song.driveFileName)}` : null,
    typeof song?.isPrivateDemo === 'boolean' ? `isPrivateDemo: ${song.isPrivateDemo}` : null,
    song?.primaryAudioTakeId ? `primaryAudioTakeId: ${quoteYamlString(song.primaryAudioTakeId)}` : null,
    song?.audioTakes && song.audioTakes.length > 0
      ? `audioTakes: ${quoteYamlString(JSON.stringify(song.audioTakes.map(sanitizeSerializableAudioTake)))}`
      : null,
    song?.coverImage ? `coverImage: ${quoteYamlString(song.coverImage)}` : null,
    song?.notes ? `notes: ${quoteYamlString(song.notes)}` : null,
    song?.lrc ? `lrc: ${quoteYamlString(song.lrc)}` : null,
    !detachAnalysis && song?.audioAnalysis
      ? `audioAnalysis: ${quoteYamlString(JSON.stringify(song.audioAnalysis))}`
      : null,
    !detachAnalysis && song?.takeSyncMap && Object.keys(song.takeSyncMap).length > 0
      ? `takeSyncMap: ${quoteYamlString(JSON.stringify(song.takeSyncMap))}`
      : null,
    detachAnalysis && hasDetachedPayload ? `hasAudioAnalysis: true` : null,
    detachAnalysis && resolvedRefA4 !== undefined ? `referenceA4Hz: ${resolvedRefA4}` : null,
    detachAnalysis && resolvedAnalysisUpdatedAt ? `analysisUpdatedAt: ${quoteYamlString(resolvedAnalysisUpdatedAt)}` : null,
    detachAnalysis && resolvedAnalysisSource ? `analysisSource: ${quoteYamlString(resolvedAnalysisSource)}` : null,
    song?.chordVoicings && Object.keys(song.chordVoicings).length > 0
      ? `chordVoicings: ${quoteYamlString(JSON.stringify(song.chordVoicings))}`
      : null,
    song?.tags && song.tags.length > 0
      ? `tags: [${song.tags.map((t) => quoteYamlString(String(t))).join(', ')}]`
      : null,
    `createdAt: ${quoteYamlString(safeCreatedAt)}`,
    `updatedAt: ${quoteYamlString(safeUpdatedAt)}`,
    song?.gitHash ? `gitHash: ${quoteYamlString(song.gitHash)}` : null,
    '---'
  ].filter(Boolean);

  return safeLyrics
    ? `${frontmatterLines.join('\n')}\n${safeLyrics}`
    : `${frontmatterLines.join('\n')}\n`;
}

/**
 * Parse Markdown with YAML frontmatter into a Song object
 */
export function markdownToSong(markdown: string, fallbackId?: string): Song {
  const normalizedMarkdown = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const frontmatterMatch = normalizedMarkdown.match(/^---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/);
  const emptyFrontmatterMatch = !frontmatterMatch
    ? normalizedMarkdown.match(/^---\n---(?:\n([\s\S]*))?$/)
    : null;

  const now = new Date().toISOString();

  if (!frontmatterMatch && !emptyFrontmatterMatch) {
    // If no frontmatter, treat whole file as lyrics
    const derivedTitle = fallbackId ? fallbackId.replace(/-/g, ' ') : 'Canción sin título';
    const resolvedFallbackId = fallbackId
      ? slugifySongTitle(fallbackId) || fallbackId
      : slugifySongTitle(derivedTitle) || `cancion-${Date.now()}`;
    return {
      id: resolvedFallbackId,
      title: derivedTitle,
      status: 'draft',
      year: new Date().getFullYear(),
      genre: 'Canción de Autor',
      key: 'C',
      lyrics: normalizedMarkdown.trim(),
      createdAt: now,
      updatedAt: now
    };
  }

  const frontmatterRaw = frontmatterMatch ? frontmatterMatch[1] : '';
  const lyricsBody = ((frontmatterMatch ? frontmatterMatch[2] : emptyFrontmatterMatch?.[1]) ?? '').trim();

  let meta: Record<string, unknown> = {};
  if (frontmatterRaw.trim()) {
    const loaded = yaml.load(frontmatterRaw, { schema: yaml.CORE_SCHEMA });
    if (loaded !== null && loaded !== undefined) {
      if (typeof loaded !== 'object' || Array.isArray(loaded)) {
        throw new Error('El frontmatter YAML debe ser un mapa clave-valor.');
      }
      meta = loaded as Record<string, unknown>;
    }
  }

  const rawId = asOptionalString(meta.id);
  const rawTitle = asOptionalString(meta.title);
  const rawStatus = asOptionalString(meta.status);
  const titleSlug = slugifySongTitle(rawTitle);
  const normalizedFallbackId = fallbackId ? slugifySongTitle(fallbackId) || fallbackId : '';
  const id = rawId || titleSlug || normalizedFallbackId || `nueva-cancion-${Date.now()}`;
  const status: SongStatus = (rawStatus === 'published' || rawStatus === 'draft' || rawStatus === 'private')
    ? rawStatus
    : 'draft';

  let parsedTags: string[] | undefined = undefined;
  if (Array.isArray(meta.tags)) {
    parsedTags = meta.tags
      .map((t) => asOptionalString(t))
      .filter((t): t is string => typeof t === 'string' && t.length > 0);
  } else if (typeof meta.tags === 'string' && meta.tags.trim()) {
    const rawTags = meta.tags.trim();
    try {
      if (rawTags.startsWith('[') && rawTags.endsWith(']')) {
        const jsonTags = JSON.parse(rawTags);
        if (Array.isArray(jsonTags)) {
          parsedTags = jsonTags.map((t) => String(t)).filter(Boolean);
        }
      } else {
        parsedTags = rawTags.split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      }
    } catch {
      parsedTags = rawTags.replace(/[\[\]"]/g, '').split(',').map((s) => s.trim()).filter(Boolean);
    }
  }

  let parsedAudioAnalysis: SavedAudioAnalysis | undefined = undefined;
  if (meta.audioAnalysis && typeof meta.audioAnalysis === 'object' && !Array.isArray(meta.audioAnalysis)) {
    parsedAudioAnalysis = meta.audioAnalysis as SavedAudioAnalysis;
  } else if (typeof meta.audioAnalysis === 'string' && meta.audioAnalysis.trim()) {
    try {
      parsedAudioAnalysis = JSON.parse(meta.audioAnalysis);
    } catch (e) {
      console.warn('Failed to parse audioAnalysis from markdown frontmatter', e);
    }
  }

  let parsedTakeSyncMap: Song['takeSyncMap'] | undefined = undefined;
  if (meta.takeSyncMap && typeof meta.takeSyncMap === 'object' && !Array.isArray(meta.takeSyncMap)) {
    parsedTakeSyncMap = meta.takeSyncMap as Song['takeSyncMap'];
  } else if (typeof meta.takeSyncMap === 'string' && meta.takeSyncMap.trim()) {
    try {
      const candidate = JSON.parse(meta.takeSyncMap);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsedTakeSyncMap = candidate as Song['takeSyncMap'];
      }
    } catch (e) {
      console.warn('Failed to parse takeSyncMap from markdown frontmatter', e);
    }
  }

  let parsedChordVoicings: Song['chordVoicings'] | undefined = undefined;
  if (meta.chordVoicings && typeof meta.chordVoicings === 'object' && !Array.isArray(meta.chordVoicings)) {
    parsedChordVoicings = meta.chordVoicings as Song['chordVoicings'];
  } else if (typeof meta.chordVoicings === 'string' && meta.chordVoicings.trim()) {
    try {
      const candidate = JSON.parse(meta.chordVoicings);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsedChordVoicings = candidate as Song['chordVoicings'];
      }
    } catch (e) {
      console.warn('Failed to parse chordVoicings from markdown frontmatter', e);
    }
  }

  let parsedAudioTakes: AudioTake[] | undefined = undefined;
  if (Array.isArray(meta.audioTakes)) {
    parsedAudioTakes = (meta.audioTakes as AudioTake[])
      .filter((t) => Boolean(t && typeof t === 'object' && t.id && t.label))
      .map((t) => ({
        ...t,
        audioUrl: isValidPlayableAudioUrl(t.audioUrl) ? t.audioUrl : undefined
      }));
  } else if (typeof meta.audioTakes === 'string' && meta.audioTakes.trim()) {
    try {
      const loadedTakes = JSON.parse(meta.audioTakes);
      if (Array.isArray(loadedTakes)) {
        parsedAudioTakes = (loadedTakes as AudioTake[])
          .filter((t) => Boolean(t && typeof t === 'object' && t.id && t.label))
          .map((t) => ({
            ...t,
            audioUrl: isValidPlayableAudioUrl(t.audioUrl) ? t.audioUrl : undefined
          }));
      }
    } catch (e) {
      console.warn('Failed to parse audioTakes from markdown frontmatter', e);
    }
  }

  const rawAudioUrl = asOptionalString(meta.audioUrl);
  const rawDriveFileId = asOptionalString(meta.driveFileId);
  const parsedIsPrivateDemo =
    typeof meta.isPrivateDemo === 'boolean'
      ? meta.isPrivateDemo
      : typeof meta.isPrivateDemo === 'string'
        ? meta.isPrivateDemo === 'true'
        : Boolean(rawDriveFileId)
          ? true
          : undefined;

  const parsedMonth = normalizeMonth(meta.month);

  return {
    id,
    title: rawTitle || 'Sin título',
    status,
    albumId: asOptionalString(meta.albumId) || undefined,
    albumTitle: asOptionalString(meta.albumTitle) || undefined,
    trackNumber: parseOptionalInt(meta.trackNumber),
    year: parseOptionalInt(meta.year) ?? new Date().getFullYear(),
    ...(parsedMonth !== undefined ? { month: parsedMonth } : {}),
    genre: asOptionalString(meta.genre) || 'Acústica',
    key: asOptionalString(meta.key) || 'Am',
    tempo: parseOptionalInt(meta.tempo),
    timeSignature: asOptionalString(meta.timeSignature),
    tuning: asOptionalString(meta.tuning),
    ...(() => {
      const parsedCapo = parseOptionalInt(meta.capoFret);
      return parsedCapo !== undefined && parsedCapo >= 0
        ? { capoFret: Math.max(0, Math.min(9, parsedCapo)) }
        : {};
    })(),
    duration: asOptionalString(meta.duration),
    spotifyDuration: asOptionalString(meta.spotifyDuration) || undefined,
    soundcloudDuration: asOptionalString(meta.soundcloudDuration) || undefined,
    spotifyUrl: asOptionalString(meta.spotifyUrl) || undefined,
    appleMusicUrl: asOptionalString(meta.appleMusicUrl) || undefined,
    youtubeUrl: asOptionalString(meta.youtubeUrl) || undefined,
    soundcloudUrl: asOptionalString(meta.soundcloudUrl) || undefined,
    audioUrl: isValidPlayableAudioUrl(rawAudioUrl) ? rawAudioUrl : undefined,
    driveFileId: rawDriveFileId || undefined,
    driveFileName: asOptionalString(meta.driveFileName) || undefined,
    isPrivateDemo: parsedIsPrivateDemo,
    audioTakes: parsedAudioTakes && parsedAudioTakes.length > 0 ? parsedAudioTakes : undefined,
    primaryAudioTakeId: asOptionalString(meta.primaryAudioTakeId) || undefined,
    coverImage: asOptionalString(meta.coverImage) || undefined,
    notes: asOptionalString(meta.notes) || undefined,
    lrc: asOptionalString(meta.lrc) || undefined,
    audioAnalysis: parsedAudioAnalysis,
    ...(meta.hasAudioAnalysis === true || meta.hasAudioAnalysis === 'true'
      ? { hasAudioAnalysis: true }
      : parsedAudioAnalysis
        ? { hasAudioAnalysis: true }
        : {}),
    ...(typeof meta.referenceA4Hz === 'number' && Number.isFinite(meta.referenceA4Hz)
      ? { referenceA4Hz: meta.referenceA4Hz }
      : typeof meta.referenceA4Hz === 'string' && Number.isFinite(Number(meta.referenceA4Hz))
        ? { referenceA4Hz: Number(meta.referenceA4Hz) }
        : {}),
    ...(asOptionalString(meta.analysisUpdatedAt) ? { analysisUpdatedAt: asOptionalString(meta.analysisUpdatedAt) } : {}),
    ...(asOptionalString(meta.analysisSource) ? { analysisSource: asOptionalString(meta.analysisSource) } : {}),
    takeSyncMap: parsedTakeSyncMap && Object.keys(parsedTakeSyncMap).length > 0 ? parsedTakeSyncMap : undefined,
    chordVoicings: parsedChordVoicings && Object.keys(parsedChordVoicings).length > 0 ? parsedChordVoicings : undefined,
    tags: parsedTags && parsedTags.length > 0 ? parsedTags : undefined,
    lyrics: lyricsBody,
    createdAt: asOptionalString(meta.createdAt) || now,
    updatedAt: asOptionalString(meta.updatedAt) || now,
    gitHash: asOptionalString(meta.gitHash) || undefined
  };
}

/**
 * Extract YouTube embed video ID
 */
export function getYouTubeEmbedUrl(url?: string): string | null {
  if (!url) return null;
  // formats: youtube.com/watch?v=ID, youtu.be/ID, youtube.com/embed/ID
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
  const match = url.match(regExp);
  if (match && match[2].length === 11) {
    return `https://www.youtube.com/embed/${match[2]}?autoplay=0&rel=0`;
  }
  return null;
}

/**
 * Extract Spotify Embed URL
 */
export function getSpotifyEmbedUrl(url?: string): string | null {
  if (!url) return null;
  // formats: open.spotify.com/track/ID
  const trackMatch = url.match(/track\/([a-zA-Z0-9]+)/);
  if (trackMatch && trackMatch[1]) {
    return `https://open.spotify.com/embed/track/${trackMatch[1]}?utm_source=generator&theme=0`;
  }
  return null;
}

/**
 * Generate a complete ZIP archive for Git repository download
 */
export async function generateGitRepositoryZip(
  songs: Song[],
  options?: { albums?: Album[]; setlists?: SavedSetlist[] }
): Promise<Blob> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  // Create directory structure:
  // /songs/
  //   cancion-1.md
  //   cancion-2.md
  // /catalog.json
  // /albums.json
  // /setlists.json
  // /README.md
  // /.gitignore

  const songsFolder = zip.folder('songs');
  const analysisFolder = zip.folder('analysis');

  songs.forEach(song => {
    const markdown = songToMarkdown(song, { detachAnalysis: true });
    songsFolder?.file(`${song.id}.md`, markdown);
    const analysisJson = formatSongAnalysisJson(song);
    if (analysisJson) {
      analysisFolder?.file(`${song.id}.json`, analysisJson);
    }
  });

  // catalog.json, albums.json & setlists.json
  zip.file('catalog.json', JSON.stringify(songs, null, 2));
  const albumsToExport = options?.albums ?? [...INITIAL_ALBUMS];
  const setlistsToExport = options?.setlists ?? [];
  zip.file('albums.json', JSON.stringify(albumsToExport, null, 2));
  zip.file('setlists.json', JSON.stringify(setlistsToExport, null, 2));

  // README.md
  const readmeContent = `# Archivo de Canciones de Autor

Este repositorio contiene la colección de canciones originales compuestas por Tony.
Cada tema se almacena de forma independiente como archivo Markdown (.md) con cabecera YAML (frontmatter) y letra con acordes anotados en formato \`[Acorde]\`.

## Estructura del Repositorio
- \`/songs/\`: Archivos individuales en Markdown ligero para cada tema (publicados, borradores y privados).
- \`/analysis/\`: Archivos JSON indentados (\`analysis/<id>.json\`) con datos densos de análisis de audio (acordes, secciones, beats, tonalidades locales y sincronización por toma) para diffs limpios en Git.
- \`catalog.json\`: Catálogo serializado completo con metadatos musicales (tonalidad, tempo, compás, afinación y enlaces a Spotify, YouTube y SoundCloud).
- \`albums.json\`: Discografía y álbumes vinculados a las canciones del catálogo.
- \`setlists.json\`: Repertorios y listas de directo guardadas para el Modo Atril y Escenario.

## Sincronización con Git
Para versionar los cambios con Git local o GitHub:
\`\`\`bash
# 1. Añadir cambios
git add songs/*.md analysis/*.json catalog.json albums.json setlists.json

# 2. Registrar commit
git commit -m "feat: actualización de letras, análisis, álbumes y repertorios"

# 3. Subir a repositorio remoto
git push origin main
\`\`\`

Generado automáticamente desde la aplicación de Cancionero.
`;
  zip.file('README.md', readmeContent);

  // .gitignore
  zip.file('.gitignore', `# Dependencias y temporales
node_modules/
.DS_Store
*.tmp
`);

  return await zip.generateAsync({ type: 'blob' });
}
