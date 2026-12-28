/**
 * Pure, lossless utilities for repositioning, editing, and removing inline `[Chord]`
 * tokens across syllables and adjacent lines in lyrics markdown.
 *
 * Reuses the repository's nucleus-based syllabifier (`syllabifyLine`) and chord regex
 * (`CHORD_BRACKET_REGEX`) so quotes, accents, Spanish punctuation, performance cues (`[*nota]`),
 * headers, and tablature blocks are preserved verbatim.
 */

import { CHORD_BRACKET_REGEX } from './parseLrc';
import {
  annotateLineSyllableProsody,
  syllabifyLine,
  type Syllable,
  type SyllableProsody
} from './syllableAnalysis';

export type EditableLineKind = 'lyric' | 'chord-only' | 'header' | 'blank' | 'cue' | 'tab';

export interface PositionedChord {
  id: string;
  occurrenceIndex: number;
  chord: string;
  /** 0..syllables.length - 1 attaches before that syllable; === syllables.length attaches after line end */
  anchorIndex: number;
  isTrailing: boolean;
}

export interface EditableSyllable extends Syllable {
  isWordStart: boolean;
  isStressed: boolean;
  /** Raw text separating this syllable from the previous syllable (used for visual spacing) */
  precedingGap: string;
  /** Raw text right after the last syllable (trailing punctuation, quotes, etc.) */
  trailingSuffix: string;
}

export interface EditableLyricLine {
  lineIndex: number;
  raw: string;
  kind: EditableLineKind;
  /** Plain line text with inline `[Chord]` tokens removed (only populated for `lyric` and `chord-only`) */
  plainText: string;
  leadingPrefix: string;
  syllables: EditableSyllable[];
  chords: PositionedChord[];
}

export interface ChordSelection {
  lineIndex: number;
  occurrenceIndex: number;
}

export interface ChordEditResult {
  lyrics: string;
  selection: ChordSelection | null;
}

function isTabFenceLine(trimmed: string): boolean {
  return /^```/.test(trimmed) || /^\{(?:start_of_tab|sot|end_of_tab|eot)/i.test(trimmed);
}

function isInlineTabOrCueLine(trimmed: string): boolean {
  return (
    /^\{tab\b/i.test(trimmed) ||
    /^>/.test(trimmed) ||
    /^\[\*[^\]]+\]$/.test(trimmed) ||
    /^(?:\([^)]*(?:instrumental|solo|intro|outro|pausa|puente)[^)]*\))$/i.test(trimmed)
  );
}

interface RawChordMatch {
  chord: string;
  charStart: number;
  charEnd: number;
  plainOffset: number;
}

function extractLineChordsAndPlainText(rawLine: string): {
  plainText: string;
  matches: RawChordMatch[];
} {
  const re = new RegExp(CHORD_BRACKET_REGEX.source, 'gi');
  const matches: RawChordMatch[] = [];
  let plainText = '';
  let cursor = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(rawLine)) !== null) {
    const token = m[0];
    const inner = token.slice(1, -1).trim();
    // Skip performance cues like [*hablado] or empty brackets
    if (!inner || inner.startsWith('*')) {
      continue;
    }

    plainText += rawLine.slice(cursor, m.index);
    const plainOffset = plainText.length;
    matches.push({
      chord: inner,
      charStart: m.index,
      charEnd: m.index + token.length,
      plainOffset
    });
    cursor = m.index + token.length;
  }

  plainText += rawLine.slice(cursor);
  return { plainText, matches };
}

function mapPlainOffsetToAnchor(plainOffset: number, plainText: string, syllables: Syllable[]): number {
  const count = syllables.length;
  if (count === 0) return 0;

  // Before the very first syllable
  if (plainOffset <= syllables[0].startChar) {
    return 0;
  }

  for (let i = 0; i < count; i++) {
    const syl = syllables[i];
    // Directly before or inside this syllable
    if (plainOffset >= syl.startChar && plainOffset < syl.endChar) {
      return i;
    }
    // In a gap between syllable i and syllable i+1
    if (i < count - 1) {
      const next = syllables[i + 1];
      if (plainOffset >= syl.endChar && plainOffset <= next.startChar) {
        const gap = plainText.slice(syl.endChar, plainOffset);
        // If there is only trailing punctuation right after syllable i with no whitespace yet, keep on next syllable if preceded by space
        const restGap = plainText.slice(plainOffset, next.startChar);
        if (/^\s*$/.test(gap) && restGap.length > 0 && !/^\s+$/.test(restGap)) {
          return i + 1;
        }
        return i + 1;
      }
    }
  }

  // Strictly after the last syllable -> trailing chord slot
  return count;
}

function normalizeWhitespaceOnlyChordGap(text: string): boolean {
  return text.replace(/[\s|().,;:\-–—]/g, '').length === 0;
}

/**
 * Parses an entire lyrics document into editable lines with syllable metadata and positioned chord tokens.
 */
export function parseEditableLyricLines(lyrics: string): EditableLyricLine[] {
  const rawLines = lyrics ? lyrics.split('\n') : [];
  const result: EditableLyricLine[] = [];
  let inTabBlock = false;

  for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex++) {
    const raw = rawLines[lineIndex];
    const trimmed = raw.trim();

    if (/^```/.test(trimmed)) {
      inTabBlock = !inTabBlock;
      result.push({
        lineIndex,
        raw,
        kind: 'tab',
        plainText: raw,
        leadingPrefix: '',
        syllables: [],
        chords: []
      });
      continue;
    }

    if (/^\{(?:start_of_tab|sot)/i.test(trimmed)) {
      inTabBlock = true;
      result.push({
        lineIndex,
        raw,
        kind: 'tab',
        plainText: raw,
        leadingPrefix: '',
        syllables: [],
        chords: []
      });
      continue;
    }

    if (/^\{(?:end_of_tab|eot)\}$/i.test(trimmed)) {
      inTabBlock = false;
      result.push({
        lineIndex,
        raw,
        kind: 'tab',
        plainText: raw,
        leadingPrefix: '',
        syllables: [],
        chords: []
      });
      continue;
    }

    if (inTabBlock || isTabFenceLine(trimmed)) {
      result.push({
        lineIndex,
        raw,
        kind: 'tab',
        plainText: raw,
        leadingPrefix: '',
        syllables: [],
        chords: []
      });
      continue;
    }

    if (!trimmed) {
      result.push({
        lineIndex,
        raw,
        kind: 'blank',
        plainText: '',
        leadingPrefix: '',
        syllables: [],
        chords: []
      });
      continue;
    }

    if (trimmed.startsWith('#')) {
      result.push({
        lineIndex,
        raw,
        kind: 'header',
        plainText: raw,
        leadingPrefix: '',
        syllables: [],
        chords: []
      });
      continue;
    }

    if (isInlineTabOrCueLine(trimmed)) {
      result.push({
        lineIndex,
        raw,
        kind: /^\{tab\b/i.test(trimmed) ? 'tab' : 'cue',
        plainText: raw,
        leadingPrefix: '',
        syllables: [],
        chords: []
      });
      continue;
    }

    const { plainText, matches } = extractLineChordsAndPlainText(raw);

    // Chord-only lines (e.g. Intro/Outro bars like `[G]  [D]  [Em]`)
    if (matches.length > 0 && normalizeWhitespaceOnlyChordGap(plainText)) {
      const chords: PositionedChord[] = matches.map((m, idx) => ({
        id: `${lineIndex}:${idx}`,
        occurrenceIndex: idx,
        chord: m.chord,
        anchorIndex: idx,
        isTrailing: false
      }));
      result.push({
        lineIndex,
        raw,
        kind: 'chord-only',
        plainText: plainText.trim(),
        leadingPrefix: '',
        syllables: [],
        chords
      });
      continue;
    }

    // Preserve a clean single-space-normalized plain text for syllable mapping ONLY at chord removal sites
    // while keeping original punctuation, accents, quotes, and word spacing intact.
    const cleanPlainText = plainText.replace(/^\s+/, (lead) => lead);
    const syllabized = syllabifyLine(cleanPlainText);

    // Collapse double spaces left only if a leading `[G] Hoy` chord was removed?
    // Wait: if raw was `[G] Hoy traes`, plainText is ` Hoy traes`. Trim the single leading space created by `[G] `.
    let normalizedPlain = cleanPlainText;
    let normalizedMatches = matches;
    const leadingMatch = cleanPlainText.match(/^(\s+)/);
    const hasChordBeforeFirstChar = matches.length > 0 && matches[0].plainOffset === 0;
    if (hasChordBeforeFirstChar && leadingMatch) {
      const stripLen = leadingMatch[1].length;
      normalizedPlain = cleanPlainText.slice(stripLen);
      normalizedMatches = matches.map((m) => ({
        ...m,
        plainOffset: Math.max(0, m.plainOffset - stripLen)
      }));
    }

    const sylResult = hasChordBeforeFirstChar && leadingMatch ? syllabifyLine(normalizedPlain) : syllabized;
    const prosody: SyllableProsody[] = annotateLineSyllableProsody(sylResult);
    const sylCount = sylResult.syllables.length;

    if (sylCount === 0) {
      result.push({
        lineIndex,
        raw,
        kind: matches.length > 0 ? 'chord-only' : 'cue',
        plainText: normalizedPlain,
        leadingPrefix: '',
        syllables: [],
        chords: matches.map((m, idx) => ({
          id: `${lineIndex}:${idx}`,
          occurrenceIndex: idx,
          chord: m.chord,
          anchorIndex: idx,
          isTrailing: false
        }))
      });
      continue;
    }

    const editableSyllables: EditableSyllable[] = sylResult.syllables.map((syl, i) => {
      const prevEnd = i === 0 ? 0 : sylResult.syllables[i - 1].endChar;
      const precedingGap = normalizedPlain.slice(prevEnd, syl.startChar);
      const trailingSuffix = i === sylCount - 1 ? normalizedPlain.slice(syl.endChar) : '';
      const p = prosody[i];
      return {
        ...syl,
        isWordStart: p ? p.isWordStart : i === 0,
        isStressed: p ? p.isStressed : false,
        precedingGap,
        trailingSuffix
      };
    });

    const positionedChords: PositionedChord[] = normalizedMatches.map((m, idx) => {
      const anchorIndex = mapPlainOffsetToAnchor(m.plainOffset, normalizedPlain, sylResult.syllables);
      return {
        id: `${lineIndex}:${idx}`,
        occurrenceIndex: idx,
        chord: m.chord,
        anchorIndex,
        isTrailing: anchorIndex >= sylCount
      };
    });

    result.push({
      lineIndex,
      raw,
      kind: 'lyric',
      plainText: normalizedPlain,
      leadingPrefix: '',
      syllables: editableSyllables,
      chords: positionedChords
    });
  }

  return result;
}

/**
 * Reconstructs a single `EditableLyricLine` back into lossless markdown text.
 */
export function reconstructEditableLine(line: EditableLyricLine): string {
  if (line.kind === 'chord-only') {
    return line.chords.map((c) => `[${c.chord}]`).join('  ');
  }

  if (line.kind !== 'lyric') {
    return line.raw;
  }

  const sylCount = line.syllables.length;
  if (sylCount === 0) {
    return line.raw;
  }

  const byAnchor = new Map<number, PositionedChord[]>();
  const trailing: PositionedChord[] = [];

  for (const ch of line.chords) {
    if (ch.anchorIndex >= sylCount) {
      trailing.push(ch);
    } else {
      const idx = Math.max(0, ch.anchorIndex);
      const list = byAnchor.get(idx) ?? [];
      list.push(ch);
      byAnchor.set(idx, list);
    }
  }

  const parts: string[] = [];
  let lastEndChar = 0;

  for (let i = 0; i < sylCount; i++) {
    const syl = line.syllables[i];
    const attached = byAnchor.get(i);
    const gap = line.plainText.slice(lastEndChar, syl.startChar);

    if (i === 0 && attached && attached.length > 0) {
      const leadingSpaces = gap.match(/^\s*/)?.[0] ?? '';
      const leadingPunct = gap.slice(leadingSpaces.length);
      const chordStr = attached.map((c) => `[${c.chord}]`).join(' ');
      parts.push(`${leadingSpaces}${chordStr} ${leadingPunct}${syl.text}`);
    } else {
      parts.push(gap);
      if (attached && attached.length > 0) {
        const chordStr = attached.map((c) => `[${c.chord}]`).join(' ');
        parts.push(chordStr);
      }
      parts.push(syl.text);
    }

    lastEndChar = syl.endChar;
  }

  if (lastEndChar < line.plainText.length) {
    parts.push(line.plainText.slice(lastEndChar));
  }

  let out = parts.join('').trimEnd();
  if (trailing.length > 0) {
    const trailingStr = trailing.map((c) => `[${c.chord}]`).join(' ');
    out = out ? `${out} ${trailingStr}` : trailingStr;
  }

  return out;
}

function updateLineInLyrics(lyrics: string, lineIndex: number, updatedLine: string): string {
  const lines = lyrics.split('\n');
  if (lineIndex < 0 || lineIndex >= lines.length) return lyrics;
  lines[lineIndex] = updatedLine;
  return lines.join('\n');
}

function findChordIndex(line: EditableLyricLine, occurrenceIndex: number): number {
  return line.chords.findIndex((c) => c.occurrenceIndex === occurrenceIndex);
}

function sortChordsAndFindNewOccurrence(
  chords: PositionedChord[],
  targetId: string
): { sorted: PositionedChord[]; newOccurrenceIndex: number } {
  const sorted = [...chords].sort((a, b) => {
    if (a.anchorIndex !== b.anchorIndex) return a.anchorIndex - b.anchorIndex;
    return a.occurrenceIndex - b.occurrenceIndex;
  });
  const newOccurrenceIndex = sorted.findIndex((c) => c.id === targetId);
  return {
    sorted: sorted.map((c, idx) => ({ ...c, occurrenceIndex: idx })),
    newOccurrenceIndex: Math.max(0, newOccurrenceIndex)
  };
}

/**
 * Moves a selected chord to a specific syllable (or trailing slot === syllables.length).
 */
export function moveChordToSyllable(
  lyrics: string,
  lineIndex: number,
  occurrenceIndex: number,
  targetAnchorIndex: number
): ChordEditResult {
  const parsed = parseEditableLyricLines(lyrics);
  const line = parsed[lineIndex];
  if (!line || line.kind !== 'lyric') {
    return { lyrics, selection: null };
  }

  const chordIdx = findChordIndex(line, occurrenceIndex);
  if (chordIdx < 0) {
    return { lyrics, selection: null };
  }

  const maxAnchor = line.syllables.length; // === trailing slot
  const clamped = Math.max(0, Math.min(maxAnchor, targetAnchorIndex));
  const target = line.chords[chordIdx];

  const updatedChords = line.chords.map((c, i) =>
    i === chordIdx ? { ...c, anchorIndex: clamped, isTrailing: clamped >= line.syllables.length } : c
  );
  const { sorted, newOccurrenceIndex } = sortChordsAndFindNewOccurrence(updatedChords, target.id);
  const rebuilt = reconstructEditableLine({ ...line, chords: sorted });

  return {
    lyrics: updateLineInLyrics(lyrics, lineIndex, rebuilt),
    selection: { lineIndex, occurrenceIndex: newOccurrenceIndex }
  };
}

/**
 * Nudges a selected chord left (-1) or right (+1) by one syllable.
 * On `chord-only` lines, swaps order left/right.
 */
export function moveChordBySyllables(
  lyrics: string,
  lineIndex: number,
  occurrenceIndex: number,
  delta: -1 | 1
): ChordEditResult {
  const parsed = parseEditableLyricLines(lyrics);
  const line = parsed[lineIndex];
  if (!line) return { lyrics, selection: null };

  if (line.kind === 'chord-only') {
    const idx = findChordIndex(line, occurrenceIndex);
    const swapIdx = idx + delta;
    if (idx < 0 || swapIdx < 0 || swapIdx >= line.chords.length) {
      return { lyrics, selection: { lineIndex, occurrenceIndex } };
    }
    const nextChords = [...line.chords];
    [nextChords[idx], nextChords[swapIdx]] = [nextChords[swapIdx], nextChords[idx]];
    const reindexed = nextChords.map((c, i) => ({ ...c, occurrenceIndex: i, anchorIndex: i }));
    return {
      lyrics: updateLineInLyrics(lyrics, lineIndex, reconstructEditableLine({ ...line, chords: reindexed })),
      selection: { lineIndex, occurrenceIndex: swapIdx }
    };
  }

  if (line.kind !== 'lyric') return { lyrics, selection: null };
  const idx = findChordIndex(line, occurrenceIndex);
  if (idx < 0) return { lyrics, selection: null };

  const current = line.chords[idx];
  const nextAnchor = current.anchorIndex + delta;
  if (nextAnchor < 0 || nextAnchor > line.syllables.length) {
    return { lyrics, selection: { lineIndex, occurrenceIndex } };
  }

  return moveChordToSyllable(lyrics, lineIndex, occurrenceIndex, nextAnchor);
}

/**
 * Moves a selected chord to the previous (-1) or next (+1) editable lyric line.
 * When moving up, attaches at the end of the previous line (last syllable or trailing).
 * When moving down, attaches at syllable 0 of the next line.
 */
export function moveChordToAdjacentLine(
  lyrics: string,
  lineIndex: number,
  occurrenceIndex: number,
  direction: -1 | 1
): ChordEditResult {
  const parsed = parseEditableLyricLines(lyrics);
  const sourceLine = parsed[lineIndex];
  if (!sourceLine || (sourceLine.kind !== 'lyric' && sourceLine.kind !== 'chord-only')) {
    return { lyrics, selection: null };
  }

  const chordIdx = findChordIndex(sourceLine, occurrenceIndex);
  if (chordIdx < 0) return { lyrics, selection: null };

  let targetLineIdx = lineIndex + direction;
  while (targetLineIdx >= 0 && targetLineIdx < parsed.length) {
    if (parsed[targetLineIdx].kind === 'lyric') break;
    targetLineIdx += direction;
  }

  if (targetLineIdx < 0 || targetLineIdx >= parsed.length) {
    return { lyrics, selection: { lineIndex, occurrenceIndex } };
  }

  const targetLine = parsed[targetLineIdx];
  const moving = sourceLine.chords[chordIdx];

  const remainingSource = sourceLine.chords
    .filter((_, i) => i !== chordIdx)
    .map((c, i) => ({ ...c, occurrenceIndex: i }));

  const targetAnchor =
    direction < 0
      ? Math.max(0, targetLine.syllables.length - 1)
      : 0;

  const movedId = `moved:${moving.id}`;
  const insertedChord: PositionedChord = {
    id: movedId,
    occurrenceIndex: targetLine.chords.length,
    chord: moving.chord,
    anchorIndex: targetAnchor,
    isTrailing: false
  };
  const { sorted, newOccurrenceIndex } = sortChordsAndFindNewOccurrence(
    [...targetLine.chords, insertedChord],
    movedId
  );

  const lines = lyrics.split('\n');
  lines[lineIndex] = reconstructEditableLine({ ...sourceLine, chords: remainingSource });
  lines[targetLineIdx] = reconstructEditableLine({ ...targetLine, chords: sorted });

  return {
    lyrics: lines.join('\n'),
    selection: { lineIndex: targetLineIdx, occurrenceIndex: newOccurrenceIndex }
  };
}

/**
 * Deletes an unwanted chord token from a lyric or chord-only line.
 */
export function deleteChordAt(
  lyrics: string,
  lineIndex: number,
  occurrenceIndex: number
): ChordEditResult {
  const parsed = parseEditableLyricLines(lyrics);
  const line = parsed[lineIndex];
  if (!line || (line.kind !== 'lyric' && line.kind !== 'chord-only')) {
    return { lyrics, selection: null };
  }

  const idx = findChordIndex(line, occurrenceIndex);
  if (idx < 0) return { lyrics, selection: null };

  const remaining = line.chords
    .filter((_, i) => i !== idx)
    .map((c, i) => ({ ...c, occurrenceIndex: i }));

  const rebuilt = reconstructEditableLine({ ...line, chords: remaining });
  const nextSelection: ChordSelection | null =
    remaining.length > 0
      ? { lineIndex, occurrenceIndex: Math.min(idx, remaining.length - 1) }
      : null;

  return {
    lyrics: updateLineInLyrics(lyrics, lineIndex, rebuilt),
    selection: nextSelection
  };
}

/**
 * Renames a chord token in place without shifting its anchored syllable.
 */
export function renameChordAt(
  lyrics: string,
  lineIndex: number,
  occurrenceIndex: number,
  newChord: string
): ChordEditResult {
  const clean = newChord.replace(/[\[\]]/g, '').trim();
  if (!clean) return { lyrics, selection: { lineIndex, occurrenceIndex } };

  const parsed = parseEditableLyricLines(lyrics);
  const line = parsed[lineIndex];
  if (!line || (line.kind !== 'lyric' && line.kind !== 'chord-only')) {
    return { lyrics, selection: null };
  }

  const idx = findChordIndex(line, occurrenceIndex);
  if (idx < 0) return { lyrics, selection: null };

  const updated = line.chords.map((c, i) => (i === idx ? { ...c, chord: clean } : c));
  const rebuilt = reconstructEditableLine({ ...line, chords: updated });

  return {
    lyrics: updateLineInLyrics(lyrics, lineIndex, rebuilt),
    selection: { lineIndex, occurrenceIndex }
  };
}

export function countTotalEditableChords(lines: EditableLyricLine[]): number {
  let total = 0;
  for (const line of lines) {
    if (line.kind === 'lyric' || line.kind === 'chord-only') {
      total += line.chords.length;
    }
  }
  return total;
}
