import type { ChordSegment } from '../audio/chords';
import type { LrcMetadata, SyncedLyricLine } from '../../types/lyrics';
import { formatLrcTimestamp } from '../../types/lyrics';
import {
  buildHarmonicPalette,
  MusicalMode,
  suggestNextChords
} from '../music/harmonyEngine';
import {
  CHORD_BRACKET_REGEX,
  parseLrc,
  serializeToLrc,
  stripChordsFromText
} from './parseLrc';
import { reconstructLineWithChords, syllabifyLine } from './syllableAnalysis';
import { INLINE_CUE_REGEX, parsePerformanceCueLine, stripInlinePerformanceCues } from './performanceCues';
import {
  INLINE_TAB_TOKEN_REGEX,
  isCompactTabLine,
  isFencedTabStartLine,
  stripInlineTabTokens
} from '../music/tabNotation';
import {
  isCompactRhythmOrPercussionLine,
  isFencedRhythmOrPercussionStartLine
} from '../music/rhythmNotation';

export interface EditorVerseLine {
  rawLineIndex: number;
  verseIndex: number;
  sectionTitle?: string;
  rawText: string;
  cleanText: string;
  chords: string[];
  timestamp: number | null;
}

export interface SuggestedChordOption {
  chord: string;
  source: 'detected' | 'contextual' | 'diatonic';
  reason?: string;
  isCurrentAtPlayhead?: boolean;
}

const CHORD_TOKEN_CAPTURE_REGEX =
  /\[\s*((?:[A-G]|Do|Re|Mi|Fa|Sol|La|Si)[#b]?(?:maj|min|m|M|dim|aug|sus|add|b|#)?[0-9]*(?:[\+\-b#][0-9]+)?(?:\/(?:[A-G]|Do|Re|Mi|Fa|Sol|La|Si)[#b]?)?)\s*\]/gi;

export function extractChordsFromLine(line: string): string[] {
  const chords: string[] = [];
  for (const match of line.matchAll(CHORD_TOKEN_CAPTURE_REGEX)) {
    const token = match[1]?.trim();
    if (token) {
      chords.push(token);
    }
  }
  return chords;
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isChordOnlyLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#') || parsePerformanceCueLine(trimmed)) return false;
  if (!CHORD_BRACKET_REGEX.test(trimmed)) {
    CHORD_BRACKET_REGEX.lastIndex = 0;
    return false;
  }
  CHORD_BRACKET_REGEX.lastIndex = 0;
  const remainder = trimmed
    .replace(CHORD_BRACKET_REGEX, '')
    .replace(/[\s\-–—|/\\·.,:()]+/g, '')
    .trim();
  return remainder.length === 0;
}

/**
 * Extracts editable sung verse lines from markdown lyrics and pairs them with
 * existing LRC timestamps when present.
 */
export function parseEditorVerseLines(lyrics: string, lrc?: string): EditorVerseLine[] {
  const rawLines = (lyrics || '').split(/\r?\n/);
  const parsedLrc = lrc && lrc.trim() ? parseLrc(lrc) : null;
  const lrcLines = parsedLrc ? parsedLrc.lines.filter((l) => l.text.trim().length > 0) : [];

  const verses: EditorVerseLine[] = [];
  let currentSection: string | undefined;
  let inTabFence = false;
  let inChordProTab = false;

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    if (inTabFence) {
      if (trimmed.startsWith('```')) {
        inTabFence = false;
      }
      continue;
    }
    if (inChordProTab) {
      if (/^\{(?:end_of_tab|eot)\}$/i.test(trimmed)) {
        inChordProTab = false;
      }
      continue;
    }
    if (isFencedTabStartLine(trimmed) || isFencedRhythmOrPercussionStartLine(trimmed)) {
      inTabFence = true;
      continue;
    }
    if (/^\{(?:start_of_tab|sot)(?:\s*:.*)?\}$/i.test(trimmed)) {
      inChordProTab = true;
      continue;
    }
    if (isCompactTabLine(trimmed) || isCompactRhythmOrPercussionLine(trimmed)) {
      continue;
    }

    if (trimmed.startsWith('#')) {
      currentSection = trimmed.replace(/^#+\s*/, '').trim() || undefined;
      continue;
    }

    if (parsePerformanceCueLine(trimmed) || isChordOnlyLine(trimmed)) {
      continue;
    }

    const clean = stripInlinePerformanceCues(stripChordsFromText(stripInlineTabTokens(trimmed)))
      .replace(/^\[\d{1,2}:[0-5]?\d(?:\.\d{1,3})?\]\s*/, '')
      .trim();

    if (!clean) continue;

    verses.push({
      rawLineIndex: i,
      verseIndex: verses.length,
      sectionTitle: currentSection,
      rawText: raw,
      cleanText: clean,
      chords: extractChordsFromLine(raw),
      timestamp: null
    });
  }

  if (lrcLines.length > 0 && verses.length > 0) {
    const usedLrcIndices = new Set<number>();

    // First pass: exact normalized text match in chronological order
    let searchStart = 0;
    for (const verse of verses) {
      const normVerse = normalizeForMatch(verse.cleanText);
      if (!normVerse) continue;
      for (let j = searchStart; j < lrcLines.length; j++) {
        if (usedLrcIndices.has(j)) continue;
        const normLrc = normalizeForMatch(stripChordsFromText(lrcLines[j].text));
        if (normLrc && normLrc === normVerse) {
          verse.timestamp = lrcLines[j].time;
          usedLrcIndices.add(j);
          searchStart = j + 1;
          break;
        }
      }
    }

    // Second pass: positional fallback for unstamped verses if LRC count aligns
    if (usedLrcIndices.size === 0) {
      for (let i = 0; i < verses.length && i < lrcLines.length; i++) {
        verses[i].timestamp = lrcLines[i].time;
      }
    }
  }

  return verses;
}

/**
 * Ranks detected chords at the current audio playhead, followed by contextual
 * harmonic suggestions and diatonic palette chords for quick 1-6 tapping.
 */
export function getSuggestedChordsForTime(params: {
  timeSeconds: number;
  detectedChords?: ChordSegment[];
  keySignature?: string;
  musicalMode?: MusicalMode;
  lastChord?: string | null;
  maxOptions?: number;
}): SuggestedChordOption[] {
  const {
    timeSeconds,
    detectedChords = [],
    keySignature = 'Am',
    musicalMode,
    lastChord = null,
    maxOptions = 6
  } = params;

  const options: SuggestedChordOption[] = [];
  const seen = new Set<string>();

  const pushOption = (opt: SuggestedChordOption) => {
    const clean = opt.chord.trim();
    if (!clean || clean === 'N.C.' || seen.has(clean)) return;
    seen.add(clean);
    options.push({ ...opt, chord: clean });
  };

  // 1. Chord active right at timeSeconds from audio detection
  const activeDetected = detectedChords.find(
    (c) => timeSeconds >= c.startTime - 0.15 && timeSeconds <= c.endTime + 0.15
  );
  if (activeDetected) {
    pushOption({
      chord: activeDetected.chord,
      source: 'detected',
      reason: 'Detectado ahora',
      isCurrentAtPlayhead: true
    });
  }

  // 2. Nearby/upcoming detected chords in the track
  if (detectedChords.length > 0) {
    const sortedByProximity = [...detectedChords].sort((a, b) => {
      const distA = a.startTime >= timeSeconds ? a.startTime - timeSeconds : (timeSeconds - a.startTime) * 2.5;
      const distB = b.startTime >= timeSeconds ? b.startTime - timeSeconds : (timeSeconds - b.startTime) * 2.5;
      return distA - distB;
    });
    for (const seg of sortedByProximity.slice(0, 4)) {
      pushOption({
        chord: seg.chord,
        source: 'detected',
        reason: 'Detectado en maqueta'
      });
    }
  }

  // 3. Contextual next-chord harmony suggestions
  const contextual = suggestNextChords(lastChord, keySignature, musicalMode);
  for (const sug of contextual) {
    pushOption({
      chord: sug.chord,
      source: 'contextual',
      reason: sug.reason
    });
  }

  // 4. Diatonic palette chords for the song's key
  const palette = buildHarmonicPalette(keySignature, musicalMode);
  for (const entry of palette.diatonicTriads) {
    pushOption({
      chord: entry.chord,
      source: 'diatonic',
      reason: `${entry.roman} · ${entry.functionLabel}`
    });
  }

  return options.slice(0, Math.max(1, maxOptions));
}

function maskInlineCues(line: string): {
  masked: string;
  placeholders: Map<string, string>;
} {
  const placeholders = new Map<string, string>();
  let nextCode = 0xe100;
  const allocatePlaceholder = (match: string) => {
    let token = String.fromCharCode(nextCode++);
    while (line.includes(token)) {
      token = String.fromCharCode(nextCode++);
    }
    placeholders.set(token, match);
    return token;
  };
  INLINE_CUE_REGEX.lastIndex = 0;
  let masked = line.replace(INLINE_CUE_REGEX, allocatePlaceholder);
  INLINE_TAB_TOKEN_REGEX.lastIndex = 0;
  masked = masked.replace(INLINE_TAB_TOKEN_REGEX, allocatePlaceholder);
  return { masked, placeholders };
}

function unmaskInlineCues(line: string, placeholders: Map<string, string>): string {
  if (placeholders.size === 0) return line;
  let result = line;
  for (const [token, original] of placeholders.entries()) {
    result = result.replace(token, original);
  }
  return result;
}

/**
 * Parses existing [Chord] tags in a line into character offsets relative to the
 * chord-free lyric text.
 */
function extractPositionedChords(rawLine: string): {
  cleanLine: string;
  leadingSpaces: string;
  chordsByOffset: Map<number, string>;
} {
  const leadingSpaces = rawLine.match(/^\s*/)?.[0] || '';
  const body = rawLine.slice(leadingSpaces.length);
  const chordsByOffset = new Map<number, string>();
  let cleanLine = '';
  let lastIndex = 0;

  CHORD_BRACKET_REGEX.lastIndex = 0;
  for (const match of body.matchAll(CHORD_BRACKET_REGEX)) {
    const idx = match.index ?? 0;
    const textChunk = body.slice(lastIndex, idx);
    cleanLine += textChunk;
    const chordName = match[0].replace(/^\[|\]$/g, '').trim();
    const offset = cleanLine.length;
    if (chordName && !chordsByOffset.has(offset)) {
      chordsByOffset.set(offset, chordName);
    }
    lastIndex = idx + match[0].length;
    // Skip single space immediately following a leading chord so re-reconstruction doesn't accumulate spaces
    if (offset === 0 && body[lastIndex] === ' ') {
      lastIndex += 1;
    }
  }
  cleanLine += body.slice(lastIndex);

  return { cleanLine: cleanLine.replace(/[ \t]{2,}/g, ' ').trimStart(), leadingSpaces, chordsByOffset };
}

/**
 * Places a chord onto a lyric line cleanly without corrupting syllables or existing chords.
 * - If the line has no chords yet, inserts `[chordName] ` at the start of the line.
 * - If the line already has chords, places `[chordName]` on an appropriate later syllable
 *   (or replaces the starting chord if `position === 'start'`).
 */
export function placeChordInLyricLine(
  rawLine: string,
  chordName: string,
  options?: {
    position?: 'auto' | 'start' | 'mid' | 'end';
    tapProgressRatio?: number;
  }
): string {
  const cleanChord = chordName.trim();
  if (!cleanChord) return rawLine;

  const trimmed = rawLine.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    parsePerformanceCueLine(trimmed) ||
    isCompactTabLine(trimmed) ||
    isFencedTabStartLine(trimmed) ||
    isCompactRhythmOrPercussionLine(trimmed) ||
    isFencedRhythmOrPercussionStartLine(trimmed)
  ) {
    return rawLine;
  }

  const { masked: maskedRawLine, placeholders } = maskInlineCues(rawLine);
  const { cleanLine, leadingSpaces, chordsByOffset } = extractPositionedChords(maskedRawLine);
  if (!cleanLine) {
    return `${leadingSpaces}[${cleanChord}]`;
  }

  const syllabized = syllabifyLine(cleanLine);
  if (syllabized.syllableCount === 0) {
    return `${leadingSpaces}[${cleanChord}] ${unmaskInlineCues(cleanLine, placeholders)}`;
  }

  const positionMode = options?.position ?? 'auto';
  const existingChords = Array.from(chordsByOffset.entries()).sort((a, b) => a[0] - b[0]);

  if (existingChords.length === 0 || positionMode === 'start') {
    const chordMap = new Map<number, string>();
    // Preserve any chords beyond syllable 0 if replacing start
    for (const [offset, existingChord] of existingChords) {
      if (offset === 0 && positionMode === 'start') continue;
      const sylIdx = syllabized.syllables.findIndex((s) => s.startChar >= offset);
      if (sylIdx > 0) {
        chordMap.set(sylIdx, existingChord);
      }
    }
    chordMap.set(0, cleanChord);
    return `${leadingSpaces}${unmaskInlineCues(reconstructLineWithChords(syllabized, chordMap), placeholders)}`;
  }

  // Line already has >= 1 chord: reconstruct chordMap by syllable index and find next slot
  const chordMap = new Map<number, string>();
  let maxExistingSyl = 0;
  for (const [offset, existingChord] of existingChords) {
    let targetSyl = syllabized.syllables.findIndex((s) => s.startChar >= offset);
    if (targetSyl < 0) targetSyl = Math.max(0, syllabized.syllables.length - 1);
    chordMap.set(targetSyl, existingChord);
    if (targetSyl > maxExistingSyl) maxExistingSyl = targetSyl;
  }

  const lastPlacedChord = chordMap.get(maxExistingSyl);
  if (lastPlacedChord === cleanChord && positionMode === 'auto') {
    // Avoid spamming identical consecutive chord tags on the same line
    return rawLine;
  }

  let targetSylIdx: number;
  if (positionMode === 'end') {
    targetSylIdx = Math.max(1, syllabized.syllables.length - 1);
  } else if (positionMode === 'mid') {
    targetSylIdx = Math.max(1, Math.floor(syllabized.syllables.length / 2));
  } else if (typeof options?.tapProgressRatio === 'number' && Number.isFinite(options.tapProgressRatio)) {
    const clamped = Math.max(0.25, Math.min(0.9, options.tapProgressRatio));
    targetSylIdx = Math.max(
      maxExistingSyl + 1,
      Math.min(syllabized.syllables.length - 1, Math.round(clamped * (syllabized.syllables.length - 1)))
    );
  } else {
    const remaining = syllabized.syllables.length - 1 - maxExistingSyl;
    targetSylIdx =
      remaining >= 2
        ? maxExistingSyl + Math.max(1, Math.ceil(remaining / 2))
        : Math.min(syllabized.syllables.length - 1, maxExistingSyl + 1);
  }

  // If the line is very short and already full at targetSylIdx, replace the last chord slot
  if (targetSylIdx >= syllabized.syllables.length) {
    targetSylIdx = syllabized.syllables.length - 1;
  }
  chordMap.set(targetSylIdx, cleanChord);

  return `${leadingSpaces}${unmaskInlineCues(reconstructLineWithChords(syllabized, chordMap), placeholders)}`;
}

export function updateLyricLineAtRawIndex(
  lyrics: string,
  rawLineIndex: number,
  nextLine: string
): string {
  const lines = (lyrics || '').split(/\r?\n/);
  if (rawLineIndex < 0 || rawLineIndex >= lines.length) {
    return lyrics;
  }
  const updated = [...lines];
  updated[rawLineIndex] = nextLine;
  return updated.join('\n');
}

/**
 * Updates or clears an LRC timestamp for a given editor verse and serializes clean LRC.
 */
export function buildLrcFromVerseTimestamps(
  verses: EditorVerseLine[],
  existingLrc: string,
  metadata?: LrcMetadata
): string {
  const parsedExisting = existingLrc && existingLrc.trim() ? parseLrc(existingLrc) : null;
  const mergedMeta: LrcMetadata = {
    title: metadata?.title || parsedExisting?.metadata.title,
    artist: metadata?.artist || parsedExisting?.metadata.artist,
    album: metadata?.album || parsedExisting?.metadata.album,
    by: metadata?.by || parsedExisting?.metadata.by || 'Cancionero Tap-to-Sync'
  };

  const syncedLines: SyncedLyricLine[] = verses
    .filter((v) => v.timestamp !== null && v.cleanText.trim().length > 0)
    .map((v, idx) => ({
      id: `tap-lrc-${idx}-${Math.round((v.timestamp || 0) * 100)}`,
      time: Math.max(0, Math.round((v.timestamp || 0) * 100) / 100),
      text: v.cleanText
    }))
    .sort((a, b) => a.time - b.time);

  if (syncedLines.length === 0) {
    return '';
  }

  return serializeToLrc(syncedLines, mergedMeta);
}

export function applyTapChordAssignmentsToLyrics(
  lyrics: string,
  assignments: Array<{ verseIndex: number; chords: string[] }>
): string {
  if (!lyrics.trim() || assignments.length === 0) return lyrics;
  const verses = parseEditorVerseLines(lyrics);
  const rawLines = lyrics.split(/\r?\n/);

  for (const item of assignments) {
    if (!item.chords || item.chords.length === 0) continue;
    const verse = verses[item.verseIndex];
    if (!verse) continue;

    let updatedLine = rawLines[verse.rawLineIndex];
    for (let cIdx = 0; cIdx < item.chords.length; cIdx++) {
      const chord = item.chords[cIdx];
      updatedLine = placeChordInLyricLine(updatedLine, chord, {
        position: cIdx === 0 ? 'start' : 'auto'
      });
    }
    rawLines[verse.rawLineIndex] = updatedLine;
  }

  return rawLines.join('\n');
}

export function formatVerseStampLabel(timestamp: number | null): string {
  if (timestamp === null || !Number.isFinite(timestamp)) return '--:--.--';
  return `[${formatLrcTimestamp(timestamp)}]`;
}
