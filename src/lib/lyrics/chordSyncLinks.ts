/**
 * Paso 14: Bidirectional `lyrics ↔ audio` Harmonic Event Link Model
 *
 * Assigns stable anchor IDs linking every inline `[Chord]` token in sung lyric lines
 * to its corresponding `ChordSegment` in `audioAnalysis.chords`.
 * Allows editing a chord label from either the lyrics editor or `BeatTimeline`
 * and propagating the change immutably (marking `locked: true, editedByUser: true`
 * so Undo and subsequent DSP re-analysis both respect the author's edit).
 */

import type { ChordSegment } from '../audio/chords';
import { CHORD_BRACKET_REGEX } from './parseLrc';

export interface ChordLyricLink {
  id: string;
  lineIndex: number; // 0-based index into lyrics.split('\n')
  occurrenceIndex: number; // 0-based chord token occurrence within that line
  charStart: number; // Start offset of `[Chord]` inside the line
  charEnd: number; // End offset (exclusive) of `[Chord]` inside the line
  syllableIndex: number; // Approximate plain-text character anchor offset on the line
  chordIndex: number; // Index into the chords[] array
  chord: string;
  startTime: number;
  endTime?: number;
  locked?: boolean;
}

interface RawLyricChordToken {
  lineIndex: number;
  occurrenceIndex: number;
  charStart: number;
  charEnd: number;
  plainCharOffset: number;
  chord: string;
}

function isNonVocalOrHeaderLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('#') || trimmed.startsWith('>')) return true;
  if (/^```/.test(trimmed) || /^\{(?:start_of_tab|sot|end_of_tab|eot)/i.test(trimmed)) return true;
  return false;
}

function extractLyricChordTokens(lyrics: string): RawLyricChordToken[] {
  if (!lyrics) return [];
  const lines = lyrics.split('\n');
  const tokens: RawLyricChordToken[] = [];
  let inTabBlock = false;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const rawLine = lines[lineIndex];
    const trimmed = rawLine.trim();

    if (/^```/.test(trimmed)) {
      inTabBlock = !inTabBlock;
      continue;
    }
    if (/^\{(?:start_of_tab|sot)/i.test(trimmed)) {
      inTabBlock = true;
      continue;
    }
    if (/^\{(?:end_of_tab|eot)\}$/i.test(trimmed)) {
      inTabBlock = false;
      continue;
    }
    if (inTabBlock || isNonVocalOrHeaderLine(rawLine)) continue;

    // Clone regex with global flag to prevent shared lastIndex mutation
    const re = new RegExp(CHORD_BRACKET_REGEX.source, 'gi');
    let occurrenceIndex = 0;
    let removedLen = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(rawLine)) !== null) {
      const tokenText = match[0];
      const chordName = tokenText.slice(1, -1).trim();
      if (!chordName) continue;
      tokens.push({
        lineIndex,
        occurrenceIndex,
        charStart: match.index,
        charEnd: match.index + tokenText.length,
        plainCharOffset: Math.max(0, match.index - removedLen),
        chord: chordName
      });
      removedLen += tokenText.length;
      occurrenceIndex++;
    }
  }

  return tokens;
}

function normalizeChordLabel(chord: string): string {
  return (chord || '').trim();
}

/**
 * Builds stable bidirectional links between inline `[Chord]` tokens in `lyrics`
 * and timed `ChordSegment` entries in `chords`.
 *
 * Uses ordered greedy/LCS matching so small edits (inserting or deleting a chord
 * in one view) keep all surrounding links intact.
 */
export function buildChordLyricLinks(
  lyrics: string,
  chords: ChordSegment[]
): ChordLyricLink[] {
  const lyricTokens = extractLyricChordTokens(lyrics);
  if (lyricTokens.length === 0 || !Array.isArray(chords) || chords.length === 0) {
    return [];
  }

  const L = lyricTokens.length;
  const C = chords.length;
  const links: ChordLyricLink[] = [];

  // Exact fast-path when lengths match closely and labels align sequentially
  if (L === C) {
    for (let i = 0; i < L; i++) {
      const tok = lyricTokens[i];
      const seg = chords[i];
      links.push({
        id: `link-${tok.lineIndex}-${tok.occurrenceIndex}-c${i}`,
        lineIndex: tok.lineIndex,
        occurrenceIndex: tok.occurrenceIndex,
        charStart: tok.charStart,
        charEnd: tok.charEnd,
        syllableIndex: tok.plainCharOffset,
        chordIndex: i,
        chord: tok.chord,
        startTime: seg.startTime,
        endTime: seg.endTime,
        locked: seg.locked
      });
    }
    return links;
  }

  // Ordered LCS alignment for mismatched counts (e.g. lyrics skip Intro chords)
  const dp: number[][] = Array.from({ length: L + 1 }, () => new Array(C + 1).fill(0));
  for (let i = L - 1; i >= 0; i--) {
    const lt = normalizeChordLabel(lyricTokens[i].chord).toLowerCase();
    for (let j = C - 1; j >= 0; j--) {
      const ct = normalizeChordLabel(chords[j].chord).toLowerCase();
      if (lt === ct) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  let i = 0;
  let j = 0;
  while (i < L && j < C) {
    const lt = normalizeChordLabel(lyricTokens[i].chord).toLowerCase();
    const ct = normalizeChordLabel(chords[j].chord).toLowerCase();
    if (lt === ct) {
      const tok = lyricTokens[i];
      const seg = chords[j];
      links.push({
        id: `link-${tok.lineIndex}-${tok.occurrenceIndex}-c${j}`,
        lineIndex: tok.lineIndex,
        occurrenceIndex: tok.occurrenceIndex,
        charStart: tok.charStart,
        charEnd: tok.charEnd,
        syllableIndex: tok.plainCharOffset,
        chordIndex: j,
        chord: tok.chord,
        startTime: seg.startTime,
        endTime: seg.endTime,
        locked: seg.locked
      });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }

  return links;
}

/**
 * Replaces a single `[Chord]` token in `lyrics` at `(lineIndex, occurrenceIndex)`
 * without touching any surrounding text, spacing, punctuation, or section headers.
 */
function replaceChordTokenInLyrics(
  lyrics: string,
  lineIndex: number,
  occurrenceIndex: number,
  newChord: string
): string {
  const lines = lyrics.split('\n');
  if (lineIndex < 0 || lineIndex >= lines.length) return lyrics;
  const line = lines[lineIndex];
  const re = new RegExp(CHORD_BRACKET_REGEX.source, 'gi');
  let occ = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    if (occ === occurrenceIndex) {
      const before = line.slice(0, match.index);
      const after = line.slice(match.index + match[0].length);
      lines[lineIndex] = `${before}[${newChord.trim()}]${after}`;
      return lines.join('\n');
    }
    occ++;
  }
  return lyrics;
}

/**
 * Propagates a chord rename from the lyrics editor into `audioAnalysis.chords[]`.
 * Marks the updated segment as `locked: true, editedByUser: true` so re-analysis preserves it.
 */
export function propagateChordEditFromLyric(params: {
  lyrics: string;
  chords: ChordSegment[];
  lineIndex: number;
  occurrenceIndex: number;
  newChord: string;
  links?: ChordLyricLink[];
  lock?: boolean;
}): {
  lyrics: string;
  chords: ChordSegment[];
  links: ChordLyricLink[];
  updatedChordIndex: number | null;
} {
  const cleanChord = params.newChord.trim();
  if (!cleanChord) {
    return {
      lyrics: params.lyrics,
      chords: params.chords,
      links: params.links ?? buildChordLyricLinks(params.lyrics, params.chords),
      updatedChordIndex: null
    };
  }

  const currentLinks = params.links ?? buildChordLyricLinks(params.lyrics, params.chords);
  const targetLink = currentLinks.find(
    (l) => l.lineIndex === params.lineIndex && l.occurrenceIndex === params.occurrenceIndex
  );

  const nextLyrics = replaceChordTokenInLyrics(
    params.lyrics,
    params.lineIndex,
    params.occurrenceIndex,
    cleanChord
  );

  const nextChords = params.chords.map((seg, idx) => {
    if (targetLink && idx === targetLink.chordIndex) {
      return {
        ...seg,
        chord: cleanChord,
        locked: params.lock ?? true,
        editedByUser: true
      };
    }
    return seg;
  });

  const nextLinks = currentLinks.map((link) =>
    targetLink && link.id === targetLink.id
      ? {
          ...link,
          chord: cleanChord,
          locked: params.lock ?? true
        }
      : link
  );

  return {
    lyrics: nextLyrics,
    chords: nextChords,
    links: nextLinks,
    updatedChordIndex: targetLink ? targetLink.chordIndex : null
  };
}

/**
 * Propagates a chord rename from the audio timeline (`BeatTimeline` / `AnalyzerChordsTab`)
 * into `lyrics`, keeping every word, header, and punctuation mark untouched.
 */
export function propagateChordEditFromAudio(params: {
  lyrics: string;
  chords: ChordSegment[];
  chordIndex: number;
  newChord: string;
  links?: ChordLyricLink[];
  lock?: boolean;
}): {
  lyrics: string;
  chords: ChordSegment[];
  links: ChordLyricLink[];
  updatedLink: ChordLyricLink | null;
} {
  const cleanChord = params.newChord.trim();
  if (!cleanChord || params.chordIndex < 0 || params.chordIndex >= params.chords.length) {
    return {
      lyrics: params.lyrics,
      chords: params.chords,
      links: params.links ?? buildChordLyricLinks(params.lyrics, params.chords),
      updatedLink: null
    };
  }

  const currentLinks = params.links ?? buildChordLyricLinks(params.lyrics, params.chords);
  const targetLink = currentLinks.find((l) => l.chordIndex === params.chordIndex) ?? null;

  const nextChords = params.chords.map((seg, idx) =>
    idx === params.chordIndex
      ? {
          ...seg,
          chord: cleanChord,
          locked: params.lock ?? true,
          editedByUser: true
        }
      : seg
  );

  const nextLyrics = targetLink
    ? replaceChordTokenInLyrics(
        params.lyrics,
        targetLink.lineIndex,
        targetLink.occurrenceIndex,
        cleanChord
      )
    : params.lyrics;

  const nextLinks = targetLink
    ? currentLinks.map((link) =>
        link.id === targetLink.id
          ? {
              ...link,
              chord: cleanChord,
              locked: params.lock ?? true
            }
          : link
      )
    : currentLinks;

  return {
    lyrics: nextLyrics,
    chords: nextChords,
    links: nextLinks,
    updatedLink: targetLink ? { ...targetLink, chord: cleanChord, locked: params.lock ?? true } : null
  };
}
