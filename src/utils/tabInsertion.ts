import { isCompactTabLine, isFencedTabStartLine } from '../lib/music/tabNotation';
import {
  isCompactRhythmOrPercussionLine,
  isFencedRhythmOrPercussionStartLine
} from '../lib/music/rhythmNotation';

export type TabInsertionTargetKind =
  | 'cursor'
  | 'song_start'
  | 'song_end'
  | 'section_start'
  | 'section_end'
  | 'after_line'
  | 'inline_line'
  | 'new_section';

export interface TabInsertionTarget {
  kind: TabInsertionTargetKind;
  sectionIndex?: number;
  lineIndex?: number;
  newSectionTitle?: string;
  newSectionAtTop?: boolean;
}

export interface TabRolePreset {
  id: string;
  label: string;
  title: string;
  suggestedHeading: string;
  defaultMode: 'solo' | 'arpeggio';
}

export const TAB_ROLE_PRESETS: TabRolePreset[] = [
  { id: 'intro', label: 'Intro', title: 'Intro', suggestedHeading: 'Intro', defaultMode: 'arpeggio' },
  {
    id: 'frase',
    label: 'Frase intermedia',
    title: 'Frase intermedia',
    suggestedHeading: 'Frase instrumental',
    defaultMode: 'solo'
  },
  { id: 'riff', label: 'Riff', title: 'Riff', suggestedHeading: 'Riff', defaultMode: 'solo' },
  {
    id: 'arpegio',
    label: 'Arpegio',
    title: 'Arpegio',
    suggestedHeading: 'Arpegio',
    defaultMode: 'arpeggio'
  },
  { id: 'solo', label: 'Solo', title: 'Solo', suggestedHeading: 'Solo', defaultMode: 'solo' },
  { id: 'puente', label: 'Puente', title: 'Puente', suggestedHeading: 'Puente', defaultMode: 'solo' },
  { id: 'final', label: 'Final / Outro', title: 'Final', suggestedHeading: 'Final', defaultMode: 'solo' }
];

export interface SongInsertionLine {
  lineIndex: number;
  rawText: string;
  cleanPreview: string;
  isTabBlock: boolean;
}

export interface SongInsertionSection {
  sectionIndex: number;
  title: string;
  headingLineIndex: number;
  lastContentLineIndex: number;
  lines: SongInsertionLine[];
}

function cleanLineForPickerPreview(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '(línea vacía)';
  if (isCompactTabLine(trimmed)) return '[Tablatura]';
  if (isCompactRhythmOrPercussionLine(trimmed)) return '[Patrón rítmico]';
  return trimmed
    .replace(/\[[^\]]+\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim() || trimmed;
}

/**
 * Parses song Markdown lyrics into sections & addressable lines for tab insertion,
 * skipping internal lines inside multi-line ```tab``` or `{sot}` blocks.
 */
export function parseSongInsertionStructure(lyrics: string): {
  totalLines: number;
  sections: SongInsertionSection[];
  lines: SongInsertionLine[];
} {
  if (!lyrics || !lyrics.trim()) {
    return { totalLines: 0, sections: [], lines: [] };
  }

  const rawLines = lyrics.split(/\r?\n/);
  const sections: SongInsertionSection[] = [];
  const allLines: SongInsertionLine[] = [];

  let currentSection: SongInsertionSection = {
    sectionIndex: 0,
    title: 'Inicio (sin encabezado)',
    headingLineIndex: -1,
    lastContentLineIndex: -1,
    lines: []
  };

  let inFence = false;
  let inSot = false;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const trimmed = line.trim();

    if (inFence) {
      if (trimmed.startsWith('```')) {
        inFence = false;
      }
      currentSection.lastContentLineIndex = i;
      continue;
    }

    if (inSot) {
      if (/^\{(?:end_of_tab|eot)\}$/i.test(trimmed)) {
        inSot = false;
      }
      currentSection.lastContentLineIndex = i;
      continue;
    }

    if (
      isFencedTabStartLine(trimmed) ||
      isFencedRhythmOrPercussionStartLine(trimmed) ||
      trimmed.startsWith('```')
    ) {
      inFence = true;
      const isRhythm = isFencedRhythmOrPercussionStartLine(trimmed);
      const item: SongInsertionLine = {
        lineIndex: i,
        rawText: line,
        cleanPreview: isRhythm ? '[Bloque de ritmo / percusión]' : '[Bloque de tablatura]',
        isTabBlock: true
      };
      allLines.push(item);
      currentSection.lines.push(item);
      currentSection.lastContentLineIndex = i;
      continue;
    }

    if (/^\{(?:start_of_tab|sot)(?:\s*:.*)?\}$/i.test(trimmed)) {
      inSot = true;
      const item: SongInsertionLine = {
        lineIndex: i,
        rawText: line,
        cleanPreview: '[Bloque de tablatura]',
        isTabBlock: true
      };
      allLines.push(item);
      currentSection.lines.push(item);
      currentSection.lastContentLineIndex = i;
      continue;
    }

    if (trimmed.startsWith('#')) {
      if (currentSection.headingLineIndex >= 0 || currentSection.lines.length > 0) {
        sections.push(currentSection);
      }
      const secTitle = trimmed.replace(/^#+\s*/, '').trim() || `Sección ${sections.length + 1}`;
      currentSection = {
        sectionIndex: sections.length,
        title: secTitle,
        headingLineIndex: i,
        lastContentLineIndex: i,
        lines: []
      };
      continue;
    }

    if (!trimmed) {
      continue;
    }

    const item: SongInsertionLine = {
      lineIndex: i,
      rawText: line,
      cleanPreview: cleanLineForPickerPreview(line),
      isTabBlock: isCompactTabLine(trimmed) || isCompactRhythmOrPercussionLine(trimmed)
    };
    allLines.push(item);
    currentSection.lines.push(item);
    currentSection.lastContentLineIndex = i;
  }

  if (currentSection.headingLineIndex >= 0 || currentSection.lines.length > 0) {
    sections.push(currentSection);
  }

  // Re-index sectionIndex sequentially
  sections.forEach((sec, idx) => {
    sec.sectionIndex = idx;
  });

  return {
    totalLines: rawLines.length,
    sections,
    lines: allLines
  };
}

function toInlineSnippetIfCompact(snippet: string): string {
  const clean = snippet.trim();
  if (clean.startsWith('[') && clean.endsWith(']')) return clean;
  if (clean.startsWith('{tab') && clean.endsWith('}')) {
    return `[${clean.slice(1, -1)}]`;
  }
  return clean;
}

function computeLineStartOffset(lines: string[], lineIdx: number): number {
  let offset = 0;
  for (let i = 0; i < lineIdx && i < lines.length; i++) {
    offset += lines[i].length + 1;
  }
  return offset;
}

/**
 * Inserts a tablatura snippet at any user-selected structural location inside lyrics.
 */
export function applyTabInsertion(
  lyrics: string,
  snippet: string,
  target: TabInsertionTarget = { kind: 'cursor' },
  cursorOffset?: number
): { nextLyrics: string; cursorPosition: number } {
  const cleanSnippet = snippet.trim();
  if (!cleanSnippet) {
    return { nextLyrics: lyrics, cursorPosition: cursorOffset ?? lyrics.length };
  }

  const isMultiLine = cleanSnippet.includes('\n');
  const isBlockLike =
    isMultiLine || cleanSnippet.startsWith('```') || cleanSnippet.startsWith('{');

  if (!lyrics.trim()) {
    if (target.kind === 'new_section') {
      const heading = (target.newSectionTitle || 'Solo').trim();
      const nextLyrics = `## ${heading}\n${cleanSnippet}\n`;
      return { nextLyrics, cursorPosition: nextLyrics.length };
    }
    return { nextLyrics: cleanSnippet, cursorPosition: cleanSnippet.length };
  }

  // 1. Cursor position mode (fallback to song_end if no valid cursorOffset)
  if (target.kind === 'cursor') {
    if (typeof cursorOffset !== 'number' || !Number.isFinite(cursorOffset)) {
      return applyTabInsertion(lyrics, cleanSnippet, { kind: 'song_end' });
    }
    const start = Math.max(0, Math.min(lyrics.length, cursorOffset));
    let insertStr = cleanSnippet;
    if (isBlockLike) {
      const before = lyrics.slice(0, start);
      const after = lyrics.slice(start);
      const needsLead = before.length > 0 && !before.endsWith('\n');
      const needsTrail = after.length > 0 && !after.startsWith('\n');
      insertStr = `${needsLead ? '\n' : ''}${cleanSnippet}${needsTrail ? '\n' : ''}`;
    } else {
      const beforeChar = start > 0 ? lyrics[start - 1] : '';
      const afterChar = start < lyrics.length ? lyrics[start] : '';
      const padLeft = beforeChar && !/\s/.test(beforeChar) ? ' ' : '';
      const padRight = afterChar && !/\s/.test(afterChar) ? ' ' : '';
      insertStr = `${padLeft}${cleanSnippet}${padRight}`;
    }
    const nextLyrics = lyrics.slice(0, start) + insertStr + lyrics.slice(start);
    return { nextLyrics, cursorPosition: start + insertStr.length };
  }

  // 2. Song start
  if (target.kind === 'song_start') {
    const trimmedStart = lyrics.replace(/^\n+/, '');
    const nextLyrics = `${cleanSnippet}\n\n${trimmedStart}`;
    return { nextLyrics, cursorPosition: cleanSnippet.length };
  }

  // 3. Song end
  if (target.kind === 'song_end') {
    const trimmedEnd = lyrics.replace(/\s+$/, '');
    const nextLyrics = isBlockLike
      ? `${trimmedEnd}\n\n${cleanSnippet}\n`
      : `${trimmedEnd}\n${cleanSnippet}`;
    return { nextLyrics, cursorPosition: nextLyrics.length };
  }

  // 4. New section
  if (target.kind === 'new_section') {
    const heading = (target.newSectionTitle || 'Solo').trim();
    const blockText = `## ${heading}\n${cleanSnippet}`;
    if (target.newSectionAtTop) {
      const trimmedStart = lyrics.replace(/^\n+/, '');
      const nextLyrics = `${blockText}\n\n${trimmedStart}`;
      return { nextLyrics, cursorPosition: blockText.length };
    }
    const trimmedEnd = lyrics.replace(/\s+$/, '');
    const nextLyrics = `${trimmedEnd}\n\n${blockText}\n`;
    return { nextLyrics, cursorPosition: nextLyrics.length };
  }

  const normalizedLyrics = lyrics.replace(/\r\n/g, '\n');
  const lines = normalizedLyrics.split('\n');
  const structure = parseSongInsertionStructure(normalizedLyrics);

  // 5. Section start / end
  if (target.kind === 'section_start' || target.kind === 'section_end') {
    const secIdx = Math.max(
      0,
      Math.min(structure.sections.length - 1, target.sectionIndex ?? 0)
    );
    const sec = structure.sections[secIdx];
    if (!sec) {
      return applyTabInsertion(lyrics, cleanSnippet, { kind: 'song_end' });
    }

    const insertAfterLineIdx =
      target.kind === 'section_start' ? sec.headingLineIndex : sec.lastContentLineIndex;

    if (insertAfterLineIdx < 0) {
      return applyTabInsertion(lyrics, cleanSnippet, { kind: 'song_start' });
    }

    const insertedLines = cleanSnippet.split('\n');
    const nextLines = [
      ...lines.slice(0, insertAfterLineIdx + 1),
      ...insertedLines,
      ...lines.slice(insertAfterLineIdx + 1)
    ];
    const nextLyrics = nextLines.join('\n');
    const cursorPos =
      computeLineStartOffset(nextLines, insertAfterLineIdx + 1) + cleanSnippet.length;
    return { nextLyrics, cursorPosition: cursorPos };
  }

  // 6. After specific line
  if (target.kind === 'after_line') {
    const lineIdx = Math.max(
      0,
      Math.min(lines.length - 1, target.lineIndex ?? lines.length - 1)
    );
    const insertedLines = cleanSnippet.split('\n');
    const nextLines = [
      ...lines.slice(0, lineIdx + 1),
      ...insertedLines,
      ...lines.slice(lineIdx + 1)
    ];
    const nextLyrics = nextLines.join('\n');
    const cursorPos = computeLineStartOffset(nextLines, lineIdx + 1) + cleanSnippet.length;
    return { nextLyrics, cursorPosition: cursorPos };
  }

  // 7. Inline inside specific line
  if (target.kind === 'inline_line') {
    const lineIdx = Math.max(
      0,
      Math.min(lines.length - 1, target.lineIndex ?? lines.length - 1)
    );
    const inlineVer = isMultiLine ? cleanSnippet : toInlineSnippetIfCompact(cleanSnippet);
    if (isMultiLine) {
      const insertedLines = inlineVer.split('\n');
      const nextLines = [
        ...lines.slice(0, lineIdx + 1),
        ...insertedLines,
        ...lines.slice(lineIdx + 1)
      ];
      const nextLyrics = nextLines.join('\n');
      return {
        nextLyrics,
        cursorPosition: computeLineStartOffset(nextLines, lineIdx + 1) + inlineVer.length
      };
    }

    const targetLine = lines[lineIdx] || '';
    const updatedLine = targetLine.trim()
      ? `${targetLine.replace(/\s+$/, '')} ${inlineVer}`
      : inlineVer;
    const nextLines = [...lines];
    nextLines[lineIdx] = updatedLine;
    const nextLyrics = nextLines.join('\n');
    const cursorPos = computeLineStartOffset(nextLines, lineIdx) + updatedLine.length;
    return { nextLyrics, cursorPosition: cursorPos };
  }

  return applyTabInsertion(lyrics, cleanSnippet, { kind: 'song_end' });
}

export interface TabInsertionPreview {
  beforeLines: string[];
  insertedLines: string[];
  afterLines: string[];
  targetSummary: string;
}

/**
 * Produces a 2-line context preview showing exactly where `snippet` will be inserted.
 */
export function previewTabInsertion(
  lyrics: string,
  snippet: string,
  target: TabInsertionTarget,
  cursorOffset?: number
): TabInsertionPreview {
  const cleanSnippet = snippet.trim();
  const structure = parseSongInsertionStructure(lyrics);
  const { nextLyrics } = applyTabInsertion(lyrics, cleanSnippet, target, cursorOffset);

  const snippetLines = cleanSnippet ? cleanSnippet.split('\n') : ['(punteo)'];
  const firstSnippetLine = snippetLines[0];

  const afterSplit = nextLyrics.split('\n');
  const insertedStartIdx = afterSplit.findIndex((l) => l.includes(firstSnippetLine));

  let beforeLines: string[] = [];
  let afterLines: string[] = [];

  if (insertedStartIdx >= 0) {
    beforeLines = afterSplit
      .slice(Math.max(0, insertedStartIdx - 2), insertedStartIdx)
      .filter((l) => l.trim().length > 0);
    afterLines = afterSplit
      .slice(
        insertedStartIdx + snippetLines.length,
        insertedStartIdx + snippetLines.length + 2
      )
      .filter((l) => l.trim().length > 0);
  }

  let targetSummary = 'En la posición actual del cursor';
  if (target.kind === 'song_start') targetSummary = 'Al principio de la canción';
  else if (target.kind === 'song_end') targetSummary = 'Al final de la canción';
  else if (target.kind === 'new_section') {
    targetSummary = `Nueva sección "${target.newSectionTitle || 'Solo'}" (${
      target.newSectionAtTop ? 'al principio' : 'al final'
    })`;
  } else if (target.kind === 'section_start') {
    const sec = structure.sections[target.sectionIndex ?? 0];
    targetSummary = `Al principio de "${sec?.title || 'la sección'}"`;
  } else if (target.kind === 'section_end') {
    const sec = structure.sections[target.sectionIndex ?? 0];
    targetSummary = `Al final de "${sec?.title || 'la sección'}"`;
  } else if (target.kind === 'after_line' || target.kind === 'inline_line') {
    const lineObj = structure.lines.find((l) => l.lineIndex === target.lineIndex);
    const desc = lineObj ? `"${lineObj.cleanPreview.slice(0, 34)}"` : `línea ${(target.lineIndex ?? 0) + 1}`;
    targetSummary =
      target.kind === 'inline_line' ? `En línea junto a ${desc}` : `Justo debajo de ${desc}`;
  }

  return {
    beforeLines,
    insertedLines: snippetLines.slice(0, 3),
    afterLines,
    targetSummary
  };
}
