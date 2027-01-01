/**
 * Smart Markdown Placement Utility for Rhythm & Acoustic Percussion Looper Patterns
 *
 * Implements the two-rule layout:
 *  1. Main (general) pattern placed at the beginning of the song.
 *  2. Section variations inserted immediately BEFORE the corresponding `## Section` block.
 *
 * Idempotent: automatically replaces previous auto-inserted rhythm/percussion blocks
 * matching the same heading/start position so re-running never duplicates clutter.
 */

import {
  isFencedRhythmOrPercussionStartLine,
  isCompactRhythmOrPercussionLine,
  serializeRhythmBlockToMarkdown,
  serializePercussionBlockToMarkdown,
  type ParsedRhythmBlock
} from '../lib/music/rhythmNotation';
import type { SectionRhythmVariation } from '../lib/audio/rhythmPatternExtractor';

export interface RhythmInsertionOptions {
  includeStrum?: boolean;
  includePercussion?: boolean;
  includeVariations?: boolean;
  /** Replace existing rhythm/percussion blocks right at the top or immediately before matched headings */
  replaceExisting?: boolean;
}

function normalizeSectionKey(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SECTION_SYNONYMS: Array<string[]> = [
  ['intro', 'introduccion'],
  ['estrofa', 'verso', 'verse'],
  ['pre estribillo', 'preestribillo', 'pre coro', 'precoro', 'pre chorus'],
  ['estribillo', 'coro', 'chorus'],
  ['puente', 'bridge'],
  ['instrumental', 'solo', 'interludio', 'break'],
  ['outro', 'final', 'coda', 'ending']
];

function canonicalSectionType(raw: string): string {
  const norm = normalizeSectionKey(raw);
  for (const group of SECTION_SYNONYMS) {
    if (group.some((alias) => norm === alias || norm.startsWith(`${alias} `))) {
      return group[0];
    }
  }
  return norm;
}

function extractTrailingNumber(raw: string): number | null {
  const match = normalizeSectionKey(raw).match(/(\d+)$/);
  return match ? parseInt(match[1], 10) : null;
}

/**
 * Finds the heading line index in `lyrics` that best matches a detected section variation.
 */
function findMatchingHeadingIndex(
  lines: string[],
  variationLabel: string,
  usedIndices: Set<number>
): number {
  const headings: Array<{ idx: number; title: string; norm: string; canon: string; num: number | null }> = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (trimmed.startsWith('#')) {
      const title = trimmed.replace(/^#+\s*/, '').trim();
      headings.push({
        idx: i,
        title,
        norm: normalizeSectionKey(title),
        canon: canonicalSectionType(title),
        num: extractTrailingNumber(title)
      });
    }
  }

  const targetNorm = normalizeSectionKey(variationLabel);
  const targetCanon = canonicalSectionType(variationLabel);
  const targetNum = extractTrailingNumber(variationLabel);

  // 1. Exact normalized match
  const exact = headings.find((h) => !usedIndices.has(h.idx) && h.norm === targetNorm);
  if (exact) return exact.idx;

  // 2. Same canonical type + same number (e.g. "Estribillo 2" -> "## Coro 2")
  if (targetNum !== null) {
    const sameTypeNum = headings.find(
      (h) => !usedIndices.has(h.idx) && h.canon === targetCanon && h.num === targetNum
    );
    if (sameTypeNum) return sameTypeNum.idx;
  }

  // 3. First unused heading of the same canonical type (e.g. "Estribillo" -> "## Estribillo")
  const sameType = headings.find((h) => !usedIndices.has(h.idx) && h.canon === targetCanon);
  if (sameType) return sameType.idx;

  // 4. Fallback: first heading of same type even if used? No, avoid stacking duplicates before the same heading
  return -1;
}

function serializePair(
  strum: ParsedRhythmBlock | undefined,
  perc: ParsedRhythmBlock | undefined,
  opts: { includeStrum: boolean; includePercussion: boolean }
): string[] {
  const blocks: string[] = [];
  if (opts.includeStrum && strum) {
    const md = serializeRhythmBlockToMarkdown(strum);
    if (md) blocks.push(md);
  }
  if (opts.includePercussion && perc) {
    const md = serializePercussionBlockToMarkdown(perc);
    if (md) blocks.push(md);
  }
  return blocks;
}

/**
 * Removes existing rhythm/percussion blocks only when positioned at top-of-song
 * or directly above a section heading, preserving custom user blocks placed inside verses.
 */
function stripExistingAutoRhythmBlocks(lyrics: string): string {
  const lines = lyrics.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (isFencedRhythmOrPercussionStartLine(trimmed)) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith('```')) {
        j++;
      }
      if (j < lines.length) {
        i = j + 1;
        // Swallow single blank line immediately following a stripped block
        if (i < lines.length && lines[i].trim() === '') i++;
        continue;
      }
    }
    if (isCompactRhythmOrPercussionLine(trimmed)) {
      i++;
      if (i < lines.length && lines[i].trim() === '') i++;
      continue;
    }
    out.push(lines[i]);
    i++;
  }

  return out.join('\n').replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n');
}

/**
 * Inserts the general rhythm/percussion pattern at the beginning of the song,
 * and inserts each detected variation immediately BEFORE its matching `## Sección` heading.
 */
export function insertRhythmAndVariationsIntoLyrics(
  lyrics: string,
  payload: {
    mainStrum?: ParsedRhythmBlock;
    mainPercussion?: ParsedRhythmBlock;
    variations?: SectionRhythmVariation[];
  },
  options: RhythmInsertionOptions = {}
): {
  nextLyrics: string;
  insertedTopCount: number;
  insertedVariationsCount: number;
  matchedSections: string[];
  unmatchedVariations: string[];
} {
  const includeStrum = options.includeStrum !== false;
  const includePercussion = options.includePercussion !== false;
  const includeVariations = options.includeVariations !== false;
  const replaceExisting = options.replaceExisting !== false;

  const working = replaceExisting ? stripExistingAutoRhythmBlocks(lyrics || '') : (lyrics || '');
  const lines = working.length > 0 ? working.replace(/\r\n/g, '\n').split('\n') : [];

  const mainBlocks = serializePair(payload.mainStrum, payload.mainPercussion, {
    includeStrum,
    includePercussion
  });

  const insertionsBeforeLine = new Map<number, string[]>();
  const usedHeadingIndices = new Set<number>();
  const matchedSections: string[] = [];
  const unmatchedVariations: string[] = [];
  const trailingVariations: string[] = [];

  if (includeVariations && Array.isArray(payload.variations)) {
    for (const v of payload.variations) {
      const pair = serializePair(v.strumPattern, v.percussionPattern, {
        includeStrum,
        includePercussion
      });
      if (pair.length === 0) continue;

      const idx = findMatchingHeadingIndex(lines, v.sectionLabel, usedHeadingIndices);
      if (idx >= 0) {
        usedHeadingIndices.add(idx);
        const existing = insertionsBeforeLine.get(idx) || [];
        existing.push(...pair);
        insertionsBeforeLine.set(idx, existing);
        matchedSections.push(v.sectionLabel);
      } else {
        unmatchedVariations.push(v.sectionLabel);
        trailingVariations.push(pair.join('\n\n'));
      }
    }
  }

  const outLines: string[] = [];

  // 1. Place the general song pattern at the very start of the song
  if (mainBlocks.length > 0) {
    outLines.push(mainBlocks.join('\n\n'));
    if (lines.length > 0) outLines.push('');
  }

  // 2. Emit song lines, inserting each section variation directly BEFORE its matching heading
  for (let i = 0; i < lines.length; i++) {
    const varBlocks = insertionsBeforeLine.get(i);
    if (varBlocks && varBlocks.length > 0) {
      // Ensure clean blank line separation before the variation block
      if (outLines.length > 0 && outLines[outLines.length - 1].trim() !== '') {
        outLines.push('');
      }
      outLines.push(varBlocks.join('\n\n'));
    }
    outLines.push(lines[i]);
  }

  // If a detected variation has no matching heading in the lyrics yet, append cleanly as a labeled section
  if (trailingVariations.length > 0) {
    if (outLines.length > 0 && outLines[outLines.length - 1].trim() !== '') {
      outLines.push('');
    }
    trailingVariations.forEach((block, idx) => {
      outLines.push(`## Variación rítmica (${unmatchedVariations[idx]})`);
      outLines.push(block);
      if (idx < trailingVariations.length - 1) outLines.push('');
    });
  }

  const nextLyrics = outLines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  return {
    nextLyrics,
    insertedTopCount: mainBlocks.length,
    insertedVariationsCount: matchedSections.length + trailingVariations.length,
    matchedSections,
    unmatchedVariations
  };
}
