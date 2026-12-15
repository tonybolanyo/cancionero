export interface LyricCueSegment {
  chord: string | null;
  cue: string | null;
  text: string;
}

export interface ParsedCueLine {
  text: string;
  variant: 'note' | 'box';
  rawFormat: 'blockquote' | 'chordpro';
}

export type InlineLyricToken =
  | { type: 'chord'; value: string }
  | { type: 'cue'; value: string }
  | { type: 'text'; value: string };

export interface PerformanceCuePreset {
  id: string;
  label: string;
  cue: string;
  mode: 'inline' | 'block' | 'box';
  category: 'dinamica' | 'voz' | 'ritmo' | 'estructura';
  description: string;
}

/**
 * Official ChordPro v6 inline annotation token: [*nota]
 */
export const INLINE_CUE_REGEX = /\[\*([^\]]+)\]/g;

/**
 * Standard chord bracket token: [Am], [C#m7], [G/B], etc.
 */
export const CHORD_TOKEN_REGEX = /\[([A-G][#b]?[^\]]*)\]/g;

export const PERFORMANCE_CUE_PRESETS: PerformanceCuePreset[] = [
  {
    id: 'hablado',
    label: 'hablado',
    cue: 'hablado',
    mode: 'inline',
    category: 'voz',
    description: 'Verso recitado o hablado sin melodía estricta'
  },
  {
    id: 'susurrado',
    label: 'susurrado',
    cue: 'susurrado',
    mode: 'inline',
    category: 'voz',
    description: 'Voz íntima, muy cerca del micrófono'
  },
  {
    id: 'sincopado',
    label: 'sincopado',
    cue: 'sincopado',
    mode: 'inline',
    category: 'ritmo',
    description: 'Fraseo o rasgueo anticipado / a contratiempo'
  },
  {
    id: 'pp',
    label: 'pp',
    cue: 'pp',
    mode: 'inline',
    category: 'dinamica',
    description: 'Pianissimo · intensidad mínima'
  },
  {
    id: 'mf',
    label: 'mf',
    cue: 'mf',
    mode: 'inline',
    category: 'dinamica',
    description: 'Mezzoforte · intensidad media'
  },
  {
    id: 'cresc',
    label: 'cresc.',
    cue: 'cresc.',
    mode: 'inline',
    category: 'dinamica',
    description: 'Subida gradual de intensidad'
  },
  {
    id: 'f',
    label: 'f',
    cue: 'f',
    mode: 'inline',
    category: 'dinamica',
    description: 'Forte · máxima intensidad'
  },
  {
    id: 'rit',
    label: 'rit.',
    cue: 'rit.',
    mode: 'inline',
    category: 'ritmo',
    description: 'Frenar el tempo progresivamente'
  },
  {
    id: 'a-tempo',
    label: 'a tempo',
    cue: 'a tempo',
    mode: 'inline',
    category: 'ritmo',
    description: 'Volver al tempo original'
  },
  {
    id: 'corte',
    label: 'corte',
    cue: 'corte',
    mode: 'inline',
    category: 'estructura',
    description: 'Parada seca o corte de banda'
  },
  {
    id: 'nc',
    label: 'N.C.',
    cue: 'N.C.',
    mode: 'inline',
    category: 'estructura',
    description: 'Sin acorde (solo voz o percusión)'
  },
  {
    id: 'arpegio',
    label: 'arpegio',
    cue: 'arpegio',
    mode: 'inline',
    category: 'dinamica',
    description: 'Pasar a arpegio suave'
  },
  {
    id: 'block-pp-arpegio',
    label: 'Dinámica pp · arpegio',
    cue: 'Dinámica: pp · arpegio suave',
    mode: 'block',
    category: 'dinamica',
    description: 'Indicación general al inicio de sección'
  },
  {
    id: 'block-hablado-sincopado',
    label: 'Hablado · sincopado',
    cue: 'Hablado sobre ritmo sincopado',
    mode: 'block',
    category: 'voz',
    description: 'Indicación de entrada recitada con pulso rítmico'
  },
  {
    id: 'block-corte',
    label: 'Corte seco',
    cue: 'Corte seco en el último tiempo antes del estribillo',
    mode: 'box',
    category: 'estructura',
    description: 'Aviso destacado para todo el ensayo'
  }
];

/**
 * Checks whether a single line contains standard bracketed chords [Am], [C7], etc.
 */
export function hasChordBrackets(line: string): boolean {
  if (!line) return false;
  return /\[([A-G][#b]?[^\]]*)\]/.test(line);
}

/**
 * Checks whether text contains ChordPro inline performance cues (`[*nota]`).
 */
export function hasInlinePerformanceCues(text: string): boolean {
  if (!text) return false;
  return /\[\*([^\]]+)\]/.test(text);
}

/**
 * Strips `[*nota]` inline performance cues from text while preserving sung lyrics cleanly.
 */
export function stripInlinePerformanceCues(text: string): string {
  if (!text) return '';
  const leadingSpaces = text.match(/^\s*/)?.[0] || '';
  const stripped = text.replace(INLINE_CUE_REGEX, '');
  if (!stripped.trim()) return '';
  const compact = stripped.trim().replace(/[ \t]{2,}/g, ' ');
  return `${leadingSpaces}${compact}`;
}

/**
 * Parses a block/line-level performance cue:
 * - Markdown blockquote: `> Dinámica: pp` or highlighted `> ! Corte seco`
 * - ChordPro comments: `{c: ...}`, `{ci: ...}`, `{cb: ...}`, `{comment: ...}`, `{comment_italic: ...}`, `{comment_box: ...}`
 */
export function parsePerformanceCueLine(line: string): ParsedCueLine | null {
  if (!line) return null;
  const trimmed = line.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('>')) {
    const afterArrow = trimmed.slice(1).trim();
    if (!afterArrow) return null;

    if (afterArrow.startsWith('[!]')) {
      const boxText = afterArrow.slice(3).trim();
      return boxText ? { text: boxText, variant: 'box', rawFormat: 'blockquote' } : null;
    }

    if (afterArrow === '!' || /^!\s+/.test(afterArrow) || (afterArrow.startsWith('!') && afterArrow.length > 1 && afterArrow[1] !== '=')) {
      const boxText = afterArrow.slice(1).trim();
      return boxText ? { text: boxText, variant: 'box', rawFormat: 'blockquote' } : null;
    }

    return { text: afterArrow, variant: 'note', rawFormat: 'blockquote' };
  }

  const directiveMatch = trimmed.match(
    /^\{(c|comment|ci|comment_italic|cb|comment_box)\s*:\s*(.*?)\}$/i
  );
  if (directiveMatch) {
    const key = directiveMatch[1].toLowerCase();
    const val = (directiveMatch[2] || '').trim();
    if (!val) return null;
    const variant: 'note' | 'box' =
      key === 'cb' || key === 'comment_box' ? 'box' : 'note';
    return { text: val, variant, rawFormat: 'chordpro' };
  }

  return null;
}

/**
 * Tokenizes a lyric line into ordered `chord`, `cue`, and `text` chunks for inline rendering.
 */
export function tokenizeLineWithChordsAndCues(
  line: string,
  options?: { includeChords?: boolean }
): InlineLyricToken[] {
  if (!line) return [];
  const includeChords = options?.includeChords ?? true;

  let working = line;
  if (!includeChords) {
    const hadLeadingSpace = /^\s/.test(line);
    working = line.replace(CHORD_TOKEN_REGEX, '');
    if (!hadLeadingSpace) {
      working = working.replace(/^\s+/, '');
    }
    working = working.replace(/[ \t]{2,}/g, ' ');
  }

  const tokenRegex = /(\[\*[^\]]+\]|\[[A-G][#b]?[^\]]*\])/g;
  const parts = working.split(tokenRegex);
  const tokens: InlineLyricToken[] = [];

  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('[*') && part.endsWith(']')) {
      const cueVal = part.slice(2, -1).trim();
      if (cueVal) {
        tokens.push({ type: 'cue', value: cueVal });
      }
    } else if (part.startsWith('[') && part.endsWith(']') && /^\[([A-G][#b]?[^\]]*)\]$/.test(part)) {
      if (includeChords) {
        tokens.push({ type: 'chord', value: part.slice(1, -1).trim() });
      }
    } else {
      tokens.push({ type: 'text', value: part });
    }
  }

  return tokens;
}

/**
 * Parses a single lyric line supporting both `[Chord]` and inline `[*cue]` tokens.
 * When `includeChords === false`, chord tokens are omitted while keeping inline `[*cue]` tags
 * accurately aligned over their target syllables.
 */
export function parseLyricLineWithCues(
  line: string,
  options?: { includeChords?: boolean }
): LyricCueSegment[] {
  if (!line) return [];
  const includeChords = options?.includeChords ?? true;

  let workingLine = line;
  if (!includeChords) {
    const hadLeadingSpaces = /^\s/.test(line);
    workingLine = line.replace(CHORD_TOKEN_REGEX, '');
    if (!hadLeadingSpaces) {
      workingLine = workingLine.replace(/^\s+/, '');
    }
    workingLine = workingLine.replace(/[ \t]{2,}/g, ' ');
  }

  if (!workingLine) return [];

  const hasChordsToParse = includeChords && hasChordBrackets(workingLine);
  const hasCuesToParse = hasInlinePerformanceCues(workingLine);

  if (!hasChordsToParse && !hasCuesToParse) {
    return [{ chord: null, cue: null, text: workingLine }];
  }

  const splitRegex = includeChords
    ? /(\[\*[^\]]+\]|\[[A-G][#b]?[^\]]*\])/g
    : /(\[\*[^\]]+\])/g;

  const parts = workingLine.split(splitRegex);
  const rawSegments: { chord: string | null; cue: string | null; text: string }[] = [];
  let pendingChord: string | null = null;
  let pendingCue: string | null = null;

  for (const part of parts) {
    if (part === '') continue;

    if (part.startsWith('[*') && part.endsWith(']')) {
      const cueVal = part.slice(2, -1).trim();
      if (!cueVal) continue;
      if (pendingCue !== null) {
        rawSegments.push({ chord: pendingChord, cue: pendingCue, text: '' });
        pendingChord = null;
      }
      pendingCue = cueVal;
    } else if (
      includeChords &&
      part.startsWith('[') &&
      part.endsWith(']') &&
      /^\[([A-G][#b]?[^\]]*)\]$/.test(part)
    ) {
      if (pendingChord !== null) {
        rawSegments.push({ chord: pendingChord, cue: pendingCue, text: '' });
        pendingCue = null;
      }
      pendingChord = part.slice(1, -1);
    } else {
      rawSegments.push({ chord: pendingChord, cue: pendingCue, text: part });
      pendingChord = null;
      pendingCue = null;
    }
  }

  if (pendingChord !== null || pendingCue !== null) {
    rawSegments.push({ chord: pendingChord, cue: pendingCue, text: '' });
  }

  const finalSegments: LyricCueSegment[] = [];

  for (const seg of rawSegments) {
    if (!seg.text) {
      finalSegments.push({ chord: seg.chord, cue: seg.cue, text: '' });
      continue;
    }

    if (seg.chord || seg.cue) {
      const matchLeadingSpaces = seg.text.match(/^(\s+)(.*)$/);
      let restText = seg.text;

      if (matchLeadingSpaces && matchLeadingSpaces[2].length > 0) {
        const leadingSpaces = matchLeadingSpaces[1];
        restText = matchLeadingSpaces[2];
        finalSegments.push({ chord: null, cue: null, text: leadingSpaces });
      }

      const words = restText.match(/\S+\s*|\s+/g) || (restText ? [restText] : ['']);

      if (words.length > 0) {
        finalSegments.push({ chord: seg.chord, cue: seg.cue, text: words[0] });
        for (let w = 1; w < words.length; w++) {
          finalSegments.push({ chord: null, cue: null, text: words[w] });
        }
      } else {
        finalSegments.push({ chord: seg.chord, cue: seg.cue, text: '' });
      }
    } else {
      const words = seg.text.match(/\S+\s*|\s+/g) || [seg.text];
      for (const word of words) {
        finalSegments.push({ chord: null, cue: null, text: word });
      }
    }
  }

  return finalSegments;
}

/**
 * Returns true when a parsed lyric line/fragment contains only chords and/or cues
 * (no non-whitespace sung lyrics).
 */
export function areSegmentsChordOrCueOnly(segments: LyricCueSegment[]): boolean {
  return segments.length > 0 && segments.every((seg) => !seg.text.trim());
}

/**
 * Prevents whitespace-only lyric segments (such as spaces between consecutive chords)
 * from collapsing to 0px height inside flex-column chord-above-lyric layouts.
 */
export function formatChordSegmentLyricText(text: string): string {
  if (!text) return '\u00A0';
  if (!text.trim()) return text.replace(/[ \t]/g, '\u00A0');
  return text;
}

/**
 * Inserts an inline cue (`[*nota]`) or block cue (`> nota` / `> ! nota`) cleanly
 * at the editor cursor or selection range.
 */
export function insertCueAtCursor(
  lyrics: string,
  cueText: string,
  mode: 'inline' | 'block' | 'box',
  selectionStart: number,
  selectionEnd: number = selectionStart
): { text: string; cursorOffset: number } {
  const safeStart = Math.max(0, Math.min(selectionStart, lyrics.length));
  const safeEnd = Math.max(safeStart, Math.min(selectionEnd, lyrics.length));
  const sanitized = cueText.replace(/[\[\]]/g, '').replace(/^\*+/, '').trim();

  if (!sanitized) {
    return { text: lyrics, cursorOffset: safeStart };
  }

  if (mode === 'inline') {
    const tag = `[*${sanitized}]`;
    const before = lyrics.slice(0, safeStart);
    const selected = lyrics.slice(safeStart, safeEnd);
    const after = lyrics.slice(safeEnd);

    if (safeStart !== safeEnd) {
      const needsSpaceAfterTag = selected.length > 0 && !/^\s/.test(selected);
      const inserted = `${tag}${needsSpaceAfterTag ? ' ' : ''}${selected}`;
      return {
        text: `${before}${inserted}${after}`,
        cursorOffset: before.length + tag.length + (needsSpaceAfterTag ? 1 : 0) + selected.length
      };
    }

    const afterIsWordBoundary =
      after.length > 0 &&
      !/^[\s.,;:!?)]/.test(after) &&
      (before.length === 0 || /[\s\]]$/.test(before));
    const inserted = afterIsWordBoundary ? `${tag} ` : tag;
    return {
      text: `${before}${inserted}${after}`,
      cursorOffset: before.length + inserted.length
    };
  }

  // Block / Box blockquote line
  const cueBody = sanitized.replace(/^>\s*/, '').replace(/^!\s*/, '').trim();
  const formattedLine = mode === 'box' ? `> ! ${cueBody}` : `> ${cueBody}`;

  const before = lyrics.slice(0, safeStart);
  const after = lyrics.slice(safeEnd);

  const lastNewlineIdx = before.lastIndexOf('\n');
  const currentLineBefore = lastNewlineIdx === -1 ? before : before.slice(lastNewlineIdx + 1);

  let beforeBase = before;
  let prefix = '';

  if (currentLineBefore.trim() === '') {
    beforeBase = lastNewlineIdx === -1 ? '' : before.slice(0, lastNewlineIdx + 1);
  } else {
    prefix = '\n';
  }

  const suffix = after.startsWith('\n') ? '' : '\n';
  const inserted = `${prefix}${formattedLine}${suffix}`;
  return {
    text: `${beforeBase}${inserted}${after}`,
    cursorOffset: beforeBase.length + prefix.length + formattedLine.length + (suffix ? 1 : 0)
  };
}
