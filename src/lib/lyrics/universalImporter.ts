import { chordProToSong } from '../music/chordPro';

export type DetectedImportFormat =
  | 'chordpro'
  | 'chords_above'
  | 'inline_chords'
  | 'tab'
  | 'plain_text';

export interface UniversalImportResult {
  format: DetectedImportFormat;
  formatLabel: string;
  lyrics: string;
  metadata: {
    title?: string;
    key?: string;
    tempo?: number;
    capo?: number;
    timeSignature?: string;
    tuning?: string;
  };
  stats: {
    chordCount: number;
    sectionCount: number;
    tabBlockCount: number;
    lineCount: number;
  };
}

// Single chord token (supports slash chords, extensions, sharps/flats, Latin minor/maj, N.C.)
const CHORD_TOKEN_RE =
  /^(?:[A-G][#b]?(?:maj|min|m|M|aug|dim|sus|add)?(?:2|4|5|6|7|9|11|13)?(?:\([^)]*\))?(?:[#b](?:5|9|11|13))*(?:\/[A-G][#b]?)?|N\.C\.)$/;

const SECTION_KEYWORDS_ES: Record<string, string> = {
  intro: 'Intro',
  introduccion: 'Intro',
  'introducción': 'Intro',
  verse: 'Estrofa',
  estrofa: 'Estrofa',
  verso: 'Estrofa',
  'pre-chorus': 'Pre-Estribillo',
  prechorus: 'Pre-Estribillo',
  'pre-estribillo': 'Pre-Estribillo',
  preestribillo: 'Pre-Estribillo',
  chorus: 'Estribillo',
  estribillo: 'Estribillo',
  coro: 'Estribillo',
  bridge: 'Puente',
  puente: 'Puente',
  solo: 'Solo',
  instrumental: 'Instrumental',
  interlude: 'Interludio',
  interludio: 'Interludio',
  outro: 'Outro',
  final: 'Final',
  coda: 'Coda',
  riff: 'Riff',
  tag: 'Tag',
  break: 'Break'
};

const TAB_LINE_RE = /^\s*(?:[eBGDAEa]|F#|C#|Db|Eb|Gb|Ab|Bb)?\s*\|[\-0-9hpbrs\/\\~xX^().|\s]{4,}\|?\s*$/;

const FORMAT_LABELS: Record<DetectedImportFormat, string> = {
  chordpro: 'ChordPro ({directivas} y [Acordes])',
  chords_above: 'Ultimate Guitar / Acordes sobre letra',
  inline_chords: 'Markdown con acordes en línea [Acorde]',
  tab: 'Tablatura ASCII + letra',
  plain_text: 'Texto plano / Letra sin acordes'
};

function isTabLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  if (!/[-0-9]/.test(trimmed)) return false;
  // Require at least 3 dashes or digit/dash pattern typical of tab lines
  const dashCount = (trimmed.match(/-/g) || []).length;
  return dashCount >= 2 && TAB_LINE_RE.test(line);
}

function isSectionHeaderLine(rawLine: string): { isSection: boolean; label: string } {
  const trimmed = rawLine.trim();
  if (!trimmed) return { isSection: false, label: '' };

  // Already markdown header
  const mdMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
  if (mdMatch) {
    return { isSection: true, label: mdMatch[1].trim() };
  }

  // Bracketed Ultimate Guitar style: [Verse 1], [Chorus], [Estribillo]
  const bracketMatch = trimmed.match(/^\[([^\]]{2,32})\]$/);
  if (bracketMatch) {
    const inner = bracketMatch[1].trim();
    // Make sure it's not a single chord like [Am] or [G/B]
    if (!CHORD_TOKEN_RE.test(inner)) {
      return { isSection: true, label: normalizeSectionLabel(inner) };
    }
  }

  // Colon style: Chorus:, Estrofa 1:, Bridge:
  const colonMatch = trimmed.match(/^([A-Za-zÁÉÍÓÚáéíóúÑñ\- ]{2,24}?)(?:\s+(\d+))?\s*:$/);
  if (colonMatch) {
    const base = colonMatch[1].trim().toLowerCase();
    if (base in SECTION_KEYWORDS_ES) {
      const mapped = SECTION_KEYWORDS_ES[base];
      return { isSection: true, label: colonMatch[2] ? `${mapped} ${colonMatch[2]}` : mapped };
    }
  }

  return { isSection: false, label: '' };
}

function normalizeSectionLabel(raw: string): string {
  const m = raw.trim().match(/^([A-Za-zÁÉÍÓÚáéíóúÑñ\-]+)(?:\s+(.+))?$/);
  if (!m) return raw.trim();
  const key = m[1].toLowerCase();
  if (key in SECTION_KEYWORDS_ES) {
    const mapped = SECTION_KEYWORDS_ES[key];
    return m[2] ? `${mapped} ${m[2].trim()}` : mapped;
  }
  return raw.trim();
}

export function isChordOnlyLine(line: string): boolean {
  const stripped = line.trim();
  if (!stripped) return false;
  // Remove bar separators, repetition markers like x2, and parentheses around chords
  const cleaned = stripped
    .replace(/\|/g, ' ')
    .replace(/\(\s*x\d+\s*\)/gi, ' ')
    .replace(/\bx\d+\b/gi, ' ')
    .replace(/[()]/g, ' ')
    .trim();
  if (!cleaned) return false;

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;

  let chordMatches = 0;
  for (const token of tokens) {
    if (CHORD_TOKEN_RE.test(token)) {
      chordMatches += 1;
    } else if (token === '-' || token === '—' || token === '/') {
      continue;
    } else {
      return false;
    }
  }
  return chordMatches > 0;
}

function extractChordsWithColumns(line: string): Array<{ chord: string; col: number }> {
  const results: Array<{ chord: string; col: number }> = [];
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    const clean = match[0].replace(/^[|(]+|[|),]+$/g, '');
    if (CHORD_TOKEN_RE.test(clean)) {
      results.push({ chord: clean, col: match.index });
    }
  }
  return results;
}

function mergeChordsAboveLyric(chordLine: string, lyricLine: string): string {
  const chords = extractChordsWithColumns(chordLine);
  if (chords.length === 0) return lyricLine;

  let out = lyricLine.trimEnd();
  // Insert from right to left so column indices remain exact
  const sorted = [...chords].sort((a, b) => b.col - a.col);
  for (const { chord, col } of sorted) {
    const tag = `[${chord}]`;
    if (col >= out.length) {
      out = out + ' '.repeat(Math.max(0, col - out.length)) + tag;
    } else {
      out = out.slice(0, col) + tag + out.slice(col);
    }
  }
  // Collapse excessive trailing spaces inserted before far-right chords
  return out.replace(/\s{2,}(\[[^\]]+\])/g, ' $1').trimEnd();
}

function extractHeaderMetadata(lines: string[]): {
  metadata: UniversalImportResult['metadata'];
  bodyStartIndex: number;
} {
  const metadata: UniversalImportResult['metadata'] = {};
  let idx = 0;

  while (idx < lines.length && idx < 12) {
    const line = lines[idx].trim();
    if (!line) {
      if (Object.keys(metadata).length > 0) {
        idx += 1;
        continue;
      }
      idx += 1;
      continue;
    }

    const titleMatch = line.match(/^(?:title|t[ií]tulo|canci[oó]n)\s*:\s*(.+)$/i);
    if (titleMatch && !metadata.title) {
      metadata.title = titleMatch[1].trim();
      idx += 1;
      continue;
    }

    const keyMatch = line.match(/^(?:key|tono|tonalidad)\s*:\s*([A-G][#b]?m?)/i);
    if (keyMatch && !metadata.key) {
      metadata.key = keyMatch[1].trim();
      idx += 1;
      continue;
    }

    const tempoMatch = line.match(/^(?:tempo|bpm)\s*:\s*(\d{2,3})(?:\s*bpm)?$/i);
    if (tempoMatch && !metadata.tempo) {
      const bpm = parseInt(tempoMatch[1], 10);
      if (bpm >= 30 && bpm <= 300) metadata.tempo = bpm;
      idx += 1;
      continue;
    }

    const capoMatch = line.match(/^(?:capo|cejilla)\s*:\s*(?:traste|fret)?\s*(\d{1,2})/i);
    if (capoMatch && metadata.capo === undefined) {
      const capo = parseInt(capoMatch[1], 10);
      if (capo >= 0 && capo <= 12) metadata.capo = capo;
      idx += 1;
      continue;
    }

    const tuningMatch = line.match(/^(?:tuning|afinaci[oó]n)\s*:\s*(.+)$/i);
    if (tuningMatch && !metadata.tuning) {
      metadata.tuning = tuningMatch[1].trim();
      idx += 1;
      continue;
    }

    const tsMatch = line.match(/^(?:time|comp[aá]s)\s*:\s*(\d{1,2}\/\d{1,2})/i);
    if (tsMatch && !metadata.timeSignature) {
      metadata.timeSignature = tsMatch[1].trim();
      idx += 1;
      continue;
    }

    break;
  }

  return { metadata, bodyStartIndex: idx };
}

function formatChordOnlyLine(line: string): string {
  const chords = extractChordsWithColumns(line);
  if (chords.length === 0) return line.trim();
  return chords.map((c) => `[${c.chord}]`).join(' ');
}

export function detectImportFormat(rawText: string): DetectedImportFormat {
  const text = rawText.replace(/\r\n?/g, '\n');
  if (/^\s*\{(?:title|t|subtitle|st|artist|key|tempo|capo|start_of_verse|start_of_chorus|sov|soc|comment|c)\b/im.test(text)) {
    return 'chordpro';
  }

  const lines = text.split('\n');
  let chordOnlyCount = 0;
  let inlineChordCount = 0;
  let tabLineCount = 0;

  for (const line of lines) {
    if (isTabLine(line)) {
      tabLineCount += 1;
      continue;
    }
    if (isChordOnlyLine(line)) {
      chordOnlyCount += 1;
    }
    const inlineMatches = line.match(/\[[A-G][#b]?[^\]]{0,10}\]/g);
    if (inlineMatches) {
      inlineChordCount += inlineMatches.length;
    }
  }

  if (chordOnlyCount >= 2 || (chordOnlyCount >= 1 && inlineChordCount === 0)) {
    return 'chords_above';
  }
  if (inlineChordCount >= 2) {
    return 'inline_chords';
  }
  if (tabLineCount >= 4) {
    return 'tab';
  }
  return 'plain_text';
}

export function importUniversalSongText(rawText: string): UniversalImportResult {
  const normalized = String(rawText || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
  const format = detectImportFormat(normalized);

  if (!normalized.trim()) {
    return {
      format: 'plain_text',
      formatLabel: FORMAT_LABELS.plain_text,
      lyrics: '',
      metadata: {},
      stats: { chordCount: 0, sectionCount: 0, tabBlockCount: 0, lineCount: 0 }
    };
  }

  if (format === 'chordpro') {
    const parsed = chordProToSong(normalized);
    const cleanedLyrics = parsed.lyrics.trim();
    const chordCount = (cleanedLyrics.match(/\[[A-G][#b]?[^\]]{0,10}\]/g) || []).length;
    const sectionCount = (cleanedLyrics.match(/^##\s+/gm) || []).length;
    const tabBlockCount = (cleanedLyrics.match(/```tab/gi) || []).length;
    const capoDirective = normalized.match(/^\s*\{capo\s*:\s*(\d{1,2})\s*\}/im);
    const parsedCapo = capoDirective ? parseInt(capoDirective[1], 10) : undefined;
    return {
      format,
      formatLabel: FORMAT_LABELS[format],
      lyrics: cleanedLyrics,
      metadata: {
        title: parsed.title || undefined,
        key: parsed.key || undefined,
        tempo: parsed.tempo || undefined,
        capo: parsedCapo !== undefined && parsedCapo >= 0 && parsedCapo <= 12 ? parsedCapo : undefined,
        timeSignature: parsed.timeSignature || undefined
      },
      stats: {
        chordCount,
        sectionCount,
        tabBlockCount,
        lineCount: cleanedLyrics.split('\n').length
      }
    };
  }

  const rawLines = normalized.split('\n');
  const { metadata, bodyStartIndex } = extractHeaderMetadata(rawLines);
  const lines = rawLines.slice(bodyStartIndex);

  const output: string[] = [];
  let tabBlockCount = 0;
  let sectionCount = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 1. Preserve already-fenced code/tab blocks verbatim
    if (/^\s*```/.test(line)) {
      const blockLines = [line];
      if (/```tab/i.test(line)) tabBlockCount += 1;
      i += 1;
      while (i < lines.length) {
        blockLines.push(lines[i]);
        if (/^\s*```/.test(lines[i])) {
          i += 1;
          break;
        }
        i += 1;
      }
      output.push(...blockLines);
      continue;
    }

    // 2. Detect consecutive ASCII tab lines (4–6 strings) and wrap in ```tab
    if (isTabLine(line)) {
      const tabLines: string[] = [];
      while (i < lines.length && isTabLine(lines[i])) {
        tabLines.push(lines[i].trimEnd());
        i += 1;
      }
      if (tabLines.length >= 3) {
        tabBlockCount += 1;
        output.push('```tab', ...tabLines, '```');
      } else {
        output.push(...tabLines);
      }
      continue;
    }

    // 3. Section headers ([Verse 1], Chorus:, ## Estrofa)
    const sectionInfo = isSectionHeaderLine(line);
    if (sectionInfo.isSection) {
      if (output.length > 0 && output[output.length - 1] !== '') {
        output.push('');
      }
      output.push(`## ${sectionInfo.label}`);
      sectionCount += 1;
      i += 1;
      continue;
    }

    // 4. Chord-only line paired with lyric line below (Ultimate Guitar format)
    if (isChordOnlyLine(line)) {
      const nextLine = i + 1 < lines.length ? lines[i + 1] : undefined;
      const canPairWithNext =
        nextLine !== undefined &&
        nextLine.trim() !== '' &&
        !isChordOnlyLine(nextLine) &&
        !isTabLine(nextLine) &&
        !isSectionHeaderLine(nextLine).isSection &&
        !/^\s*```/.test(nextLine);

      if (canPairWithNext) {
        output.push(mergeChordsAboveLyric(line, nextLine));
        i += 2;
      } else {
        output.push(formatChordOnlyLine(line));
        i += 1;
      }
      continue;
    }

    // 5. Regular lyric or blank line
    if (line.trim() === '') {
      if (output.length > 0 && output[output.length - 1] !== '') {
        output.push('');
      }
    } else {
      output.push(line.trimEnd());
    }
    i += 1;
  }

  const lyrics = output.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const chordCount = (lyrics.match(/\[[A-G][#b]?[^\]]{0,10}\]/g) || []).length;

  return {
    format,
    formatLabel: FORMAT_LABELS[format],
    lyrics,
    metadata,
    stats: {
      chordCount,
      sectionCount,
      tabBlockCount,
      lineCount: lyrics ? lyrics.split('\n').length : 0
    }
  };
}
