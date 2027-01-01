/**
 * Hybrid Tablature & Riff Notation Engine
 * Supports:
 *  - Compact line blocks: `{tab: e:0-2-3 B:1-0}` or `{tab bass "Intro": 4:0-2-3}`
 *  - Compact inline snippets inside lyric lines: `[tab: 1:0-2-3]`
 *  - Classic fenced ASCII blocks: ```tab guitar "Intro" ... ```
 *  - Instruments: guitar (6 strings), bass (4 strings), ukulele (4 strings)
 *  - Techniques: hammer-on (h), pull-off (p), slide up (/), slide down (\), vibrato (~), bend (b), mute (x)
 *  - Transposition with string relocation & octave fallback
 *  - Multi-system geometry layout for responsive SVG & native jsPDF rendering
 */

import {
  isCompactRhythmOrPercussionLine,
  isFencedPercussionStartLine,
  isFencedRhythmOrPercussionStartLine,
  isFencedRhythmStartLine,
  parseCompactRhythmLine,
  parsePercussionFence,
  parseRhythmFence,
  type ParsedRhythmBlock
} from './rhythmNotation';

export type TabInstrument = 'guitar' | 'bass' | 'ukulele';

export type TabLinkTechnique = 'h' | 'p' | '/' | '\\' | 'b';
export type TabOrnament = '~' | 'b';

export interface TabNoteEvent {
  /** String index 0 = highest-pitched / top line in tab (e.g. 'e' on guitar, 'G' on bass, 'A' on uke) */
  stringIndex: number;
  /** Fret number (0..24) or 'x' for muted/percussive hit */
  fret: number | 'x';
  /** Technique connecting this note to the next note on the same string */
  linkToNext?: TabLinkTechnique;
  /** Ornament on the note itself (vibrato ~ or bend b) */
  ornament?: TabOrnament;
}

export interface TabColumn {
  /** True if this column represents a measure barline '|' */
  isBarline?: boolean;
  /** True if this column represents a rhythmic rest / silence */
  isRest?: boolean;
  /** Optional chord symbol displayed directly above this column (e.g. 'E7', 'B/D#'). */
  chord?: string;
  /** Simultaneous notes in this rhythmic slot */
  notes: TabNoteEvent[];
  /** Rhythmic duration in beats (1 = quarter note, 0.5 = eighth note, 0.25 = sixteenth, etc.) */
  durationBeats: number;
}

export interface TabTranspositionMeta {
  semitonesApplied: number;
  octavesShifted: number;
  relocatedNotes: number;
}

export interface ParsedTabBlock {
  id: string;
  instrument: TabInstrument;
  title?: string;
  /** Optional explicit tempo (BPM) stored on the tab block */
  tempo?: number;
  /** Optional explicit time signature (e.g. '4/4', '3/4', '6/8') */
  timeSignature?: string;
  /** True if tempo/timeSignature were explicitly stamped in source/UI */
  explicitRhythmMeta?: boolean;
  stringNames: string[];
  openMidi: number[];
  columns: TabColumn[];
  sourceFormat: 'compact' | 'ascii' | 'inline';
  rawSource: string;
  transpositionMeta?: TabTranspositionMeta;
}

export interface RhythmDurationPreset {
  beats: number;
  token: string;
  shortLabel: string;
  name: string;
  glyph: string;
}

export const RHYTHM_DURATION_PRESETS: RhythmDurationPreset[] = [
  { beats: 4, token: '4', shortLabel: '4t', name: 'Redonda (4 tiempos)', glyph: '𝅝' },
  { beats: 3, token: '3', shortLabel: '3t', name: 'Blanca con puntillo (3 tiempos)', glyph: '𝅗𝅥.' },
  { beats: 2, token: '2', shortLabel: '2t', name: 'Blanca (2 tiempos)', glyph: '𝅗𝅥' },
  { beats: 1.5, token: '1.5', shortLabel: '1.5t', name: 'Negra con puntillo (1.5 tiempos)', glyph: '♩.' },
  { beats: 1, token: '1', shortLabel: '1t', name: 'Negra (1 tiempo)', glyph: '♩' },
  { beats: 0.75, token: '0.75', shortLabel: '¾t', name: 'Corchea con puntillo (0.75)', glyph: '♪.' },
  { beats: 0.5, token: '0.5', shortLabel: '½t', name: 'Corchea (0.5 tiempos)', glyph: '♪' },
  { beats: 0.33, token: '0.33', shortLabel: '⅓t', name: 'Tresillo de corchea (0.33)', glyph: '³♪' },
  { beats: 0.25, token: '0.25', shortLabel: '¼t', name: 'Semicorchea (0.25)', glyph: '♬' }
];

export function formatDurationBeatsNumber(beats: number): string {
  const safe = Math.max(0.125, Math.min(8, Number.isFinite(beats) ? beats : 0.5));
  const preset = RHYTHM_DURATION_PRESETS.find((p) => Math.abs(p.beats - safe) < 0.02);
  if (preset) return preset.token;
  const rounded = Math.round(safe * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

export function describeDurationBeats(beats: number): { shortLabel: string; name: string; glyph: string } {
  const safe = Math.max(0.125, Math.min(8, Number.isFinite(beats) ? beats : 0.5));
  const preset = RHYTHM_DURATION_PRESETS.find((p) => Math.abs(p.beats - safe) < 0.025);
  if (preset) {
    return { shortLabel: preset.shortLabel, name: preset.name, glyph: preset.glyph };
  }
  const rounded = Math.round(safe * 100) / 100;
  return {
    shortLabel: `${rounded}t`,
    name: `${rounded} tiempo${rounded === 1 ? '' : 's'}`,
    glyph: `${rounded}t`
  };
}

export function parseBeatsPerMeasureFromTimeSig(timeSignature?: string): number {
  const clean = (timeSignature || '4/4').trim();
  const match = clean.match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  if (!match) return 4;
  const num = parseInt(match[1], 10);
  const den = parseInt(match[2], 10);
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) return 4;
  return Math.max(1, Math.min(12, num * (4 / den)));
}

/**
 * Rebuilds measure barlines `|` in a column list based on accumulated `durationBeats`
 * and `timeSignature`.
 */
export function applyAutoBarlinesToColumns(
  columns: TabColumn[],
  timeSignature: string = '4/4'
): TabColumn[] {
  const beatsPerBar = parseBeatsPerMeasureFromTimeSig(timeSignature);
  const rawSteps = columns.filter((c) => !c.isBarline && (c.isRest || c.notes.length > 0));
  if (rawSteps.length === 0) return [];

  const out: TabColumn[] = [];
  let accBeats = 0;

  for (let i = 0; i < rawSteps.length; i++) {
    const col = rawSteps[i];
    const dur = Math.max(0.125, col.durationBeats || 0.5);
    if (accBeats >= beatsPerBar - 0.05 && out.length > 0 && !out[out.length - 1].isBarline) {
      out.push({ isBarline: true, notes: [], durationBeats: 0 });
      accBeats = 0;
    }
    out.push({ ...col, notes: col.notes.map((n) => ({ ...n })) });
    accBeats += dur;
  }

  return out;
}

export interface TabTuningProfile {
  instrument: TabInstrument;
  label: string;
  /** String labels ordered top-to-bottom on tablature (highest pitch to lowest pitch) */
  stringNames: string[];
  /** Open string MIDI notes matching stringNames order */
  openMidi: number[];
}

export const TAB_INSTRUMENT_LABELS: Record<TabInstrument, string> = {
  guitar: 'Guitarra',
  bass: 'Bajo',
  ukulele: 'Ukelele'
};

export const DEFAULT_TAB_PROFILES: Record<TabInstrument, TabTuningProfile> = {
  guitar: {
    instrument: 'guitar',
    label: 'Estándar (EADGBE)',
    stringNames: ['e', 'B', 'G', 'D', 'A', 'E'],
    openMidi: [64, 59, 55, 50, 45, 40]
  },
  bass: {
    instrument: 'bass',
    label: 'Estándar (EADG)',
    stringNames: ['G', 'D', 'A', 'E'],
    openMidi: [43, 38, 33, 28]
  },
  ukulele: {
    instrument: 'ukulele',
    label: 'Estándar (GCEA)',
    stringNames: ['A', 'E', 'C', 'G'],
    openMidi: [69, 64, 60, 67]
  }
};

export function normalizeTabInstrument(raw?: string | null): TabInstrument {
  const lower = (raw || '').trim().toLowerCase();
  if (lower === 'bass' || lower === 'bajo') return 'bass';
  if (lower === 'ukulele' || lower === 'ukelele' || lower === 'uke') return 'ukulele';
  return 'guitar';
}

export function resolveTabProfile(instrument: TabInstrument, songTuning?: string): TabTuningProfile {
  if (instrument === 'bass') {
    const t = (songTuning || '').toLowerCase();
    if (t.includes('drop d')) {
      return {
        instrument: 'bass',
        label: 'Drop D (DADG)',
        stringNames: ['G', 'D', 'A', 'D'],
        openMidi: [43, 38, 33, 26]
      };
    }
    return DEFAULT_TAB_PROFILES.bass;
  }

  if (instrument === 'ukulele') {
    const t = (songTuning || '').toLowerCase();
    if (t.includes('low g') || t.includes('grave')) {
      return {
        instrument: 'ukulele',
        label: 'Low-G (gCEA)',
        stringNames: ['A', 'E', 'C', 'g'],
        openMidi: [69, 64, 60, 55]
      };
    }
    return DEFAULT_TAB_PROFILES.ukulele;
  }

  const t = (songTuning || '').toLowerCase();
  if (t.includes('drop d') || t.includes('dadgbe')) {
    return {
      instrument: 'guitar',
      label: 'Drop D (DADGBE)',
      stringNames: ['e', 'B', 'G', 'D', 'A', 'D'],
      openMidi: [64, 59, 55, 50, 45, 38]
    };
  }
  if (t.includes('dadgad')) {
    return {
      instrument: 'guitar',
      label: 'DADGAD',
      stringNames: ['d', 'A', 'G', 'D', 'A', 'D'],
      openMidi: [62, 57, 55, 50, 45, 38]
    };
  }
  if (t.includes('medio tono') || t.includes('eb') || t.includes('half step')) {
    return {
      instrument: 'guitar',
      label: 'Eb (Medio tono abajo)',
      stringNames: ['eb', 'Bb', 'Gb', 'Db', 'Ab', 'Eb'],
      openMidi: [63, 58, 54, 49, 44, 39]
    };
  }

  return DEFAULT_TAB_PROFILES.guitar;
}

// ============================================================================
// REGEXES & QUICK DETECTORS
// ============================================================================

const TAB_HEADER_META_PART =
  '(?:\\s+(guitar|guitarra|bass|bajo|ukulele|ukelele))?(?:\\s+"([^"]+)")?(?:\\s+@(\\d{2,3})(?:bpm)?)?(?:\\s+(\\d{1,2}\\/\\d{1,2}))?';

export const COMPACT_TAB_LINE_REGEX = new RegExp(
  `^\\{(?:tab|punteo)${TAB_HEADER_META_PART}\\s*:\\s*(.+?)\\}$`,
  'i'
);

export const INLINE_TAB_TOKEN_REGEX = new RegExp(
  `\\[(?:tab|punteo)${TAB_HEADER_META_PART}\\s*:\\s*([^\\]]+)\\]`,
  'gi'
);

export const FENCED_TAB_START_REGEX = new RegExp(
  `^\`\`\`(?:tab|punteo)${TAB_HEADER_META_PART}\\s*$`,
  'i'
);

function parseHeaderTempoAndTimeSig(
  tempoRaw?: string,
  timeSigRaw?: string
): { tempo?: number; timeSignature?: string; explicitRhythmMeta: boolean } {
  const parsedTempo =
    tempoRaw && Number.isFinite(Number(tempoRaw)) && Number(tempoRaw) >= 35 && Number(tempoRaw) <= 260
      ? Math.round(Number(tempoRaw))
      : undefined;
  const parsedTimeSig = timeSigRaw?.trim() || undefined;
  return {
    tempo: parsedTempo,
    timeSignature: parsedTimeSig,
    explicitRhythmMeta: Boolean(parsedTempo || parsedTimeSig)
  };
}

export function isCompactTabLine(line: string): boolean {
  return COMPACT_TAB_LINE_REGEX.test((line || '').trim());
}

export function isFencedTabStartLine(line: string): boolean {
  return FENCED_TAB_START_REGEX.test((line || '').trim());
}

export function hasInlineTabTokens(line: string): boolean {
  if (!line) return false;
  INLINE_TAB_TOKEN_REGEX.lastIndex = 0;
  return INLINE_TAB_TOKEN_REGEX.test(line);
}

/**
 * Strips inline `[tab: ...]` tokens from a lyric line cleanly so LRC/poetic tools only see sung text.
 */
export function stripInlineTabTokens(line: string): string {
  if (!line) return '';
  return line
    .replace(INLINE_TAB_TOKEN_REGEX, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Removes all compact `{tab: ...}`, fenced ```tab ... ``` blocks, and inline `[tab: ...]`
 * from full lyrics text (useful for syllable analysis, LRC generation, and word counts).
 */
export function stripAllTabsFromLyrics(lyrics: string): string {
  if (!lyrics) return '';
  const lines = lyrics.split(/\r?\n/);
  const out: string[] = [];
  let inTabFence = false;
  let inChordProTab = false;

  for (const line of lines) {
    const trimmed = line.trim();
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
    out.push(hasInlineTabTokens(line) ? stripInlineTabTokens(line) : line);
  }

  return out.join('\n');
}

// ============================================================================
// STRING IDENTIFIER RESOLUTION
// ============================================================================

function resolveStringIndex(token: string, instrument: TabInstrument): number | null {
  const clean = token.trim();
  if (!clean) return null;

  const stringCount = instrument === 'guitar' ? 6 : 4;

  // Numeric string index: 1 = top/highest string (0-indexed), up to stringCount
  if (/^[1-6]$/.test(clean)) {
    const num = parseInt(clean, 10);
    if (num >= 1 && num <= stringCount) {
      return num - 1;
    }
    return null;
  }

  // Named shortcuts with explicit number like e1, E6
  const numberedName = clean.match(/^([a-gA-G][b#]?)\s*([1-6])$/);
  if (numberedName) {
    const num = parseInt(numberedName[2], 10);
    if (num >= 1 && num <= stringCount) return num - 1;
  }

  if (instrument === 'guitar') {
    if (clean === 'e' || clean === 'e1' || clean === '1e') return 0;
    if (clean === 'E' || clean === 'E6' || clean === '6E') return 5;
    const upper = clean.toUpperCase();
    if (upper === 'B' || upper === 'SI') return 1;
    if (upper === 'G' || upper === 'SOL') return 2;
    if (upper === 'D' || upper === 'RE') return 3;
    if (upper === 'A' || upper === 'LA') return 4;
    return null;
  }

  if (instrument === 'bass') {
    const upper = clean.toUpperCase();
    if (upper === 'G') return 0;
    if (upper === 'D') return 1;
    if (upper === 'A') return 2;
    if (upper === 'E') return 3;
    return null;
  }

  // ukulele: A (0), E (1), C (2), G (3)
  const upper = clean.toUpperCase();
  if (upper === 'A') return 0;
  if (upper === 'E') return 1;
  if (upper === 'C') return 2;
  if (upper === 'G') return 3;
  return null;
}

// ============================================================================
// COMPACT SYNTAX PARSER
// ============================================================================

interface SequenceStep {
  isRest?: boolean;
  notes: TabNoteEvent[];
  durationBeats: number;
}

function parseDurationSuffix(raw?: string): number {
  if (!raw) return 0.5;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0.5;
  return Math.max(0.125, Math.min(8, num));
}

/**
 * Parses a single-string sequence like `0-2-3h5p3-0`, `0@1-2@0.25-3~@2`, or `2/4~` into ordered columns.
 */
function parseStringFretSequence(stringIndex: number, seqRaw: string): SequenceStep[] {
  const steps: SequenceStep[] = [];
  const cleaned = seqRaw.trim();
  if (!cleaned) return steps;

  // Split by '-' while preserving chained techniques inside each segment
  const dashSegments = cleaned.split('-');
  for (let dIdx = 0; dIdx < dashSegments.length; dIdx++) {
    const seg = dashSegments[dIdx].trim();
    if (!seg) {
      // An extra '-' acts as an empty rhythmic rest / lengthens previous step
      if (steps.length > 0) {
        steps[steps.length - 1].durationBeats += 0.5;
      }
      continue;
    }

    // Rest inside sequence e.g. r or r@1
    const restMatch = seg.match(/^r(?:@(\d+(?:\.\d+)?))?$/i);
    if (restMatch) {
      steps.push({
        isRest: true,
        notes: [],
        durationBeats: parseDurationSuffix(restMatch[1])
      });
      continue;
    }

    // Parse chains inside seg: e.g. 3h5p3 or 2/4~@1.5 or 7b9 or 7b@1 or x@0.25
    const tokenRegex =
      /(x|X|\d{1,2})(~|b(?![0-9]))?(?:@(\d+(?:\.\d+)?))?(?:(h|p|\/|\\|b)(?=(?:x|X|\d{1,2})))?/g;
    let match: RegExpExecArray | null;
    let matchedAny = false;

    while ((match = tokenRegex.exec(seg)) !== null) {
      matchedAny = true;
      const fretRaw = match[1];
      const ornamentRaw = match[2] as TabOrnament | undefined;
      const durationRaw = match[3];
      const linkRaw = match[4] as TabLinkTechnique | undefined;
      const fret: number | 'x' =
        fretRaw.toLowerCase() === 'x' ? 'x' : Math.max(0, Math.min(24, parseInt(fretRaw, 10)));

      steps.push({
        notes: [
          {
            stringIndex,
            fret,
            ornament: ornamentRaw,
            linkToNext: linkRaw
          }
        ],
        durationBeats: parseDurationSuffix(durationRaw)
      });
    }

    // Handle trailing bend like "7b" without target fret
    if (!matchedAny && /^(\d{1,2})b(?:@(\d+(?:\.\d+)?))?$/i.test(seg)) {
      const m = seg.match(/^(\d{1,2})b(?:@(\d+(?:\.\d+)?))?$/i);
      if (m) {
        steps.push({
          notes: [{ stringIndex, fret: Math.min(24, parseInt(m[1], 10)), ornament: 'b' }],
          durationBeats: parseDurationSuffix(m[2])
        });
      }
    }
  }

  return steps;
}

/**
 * Splits a compact body into top-level tokens respecting parentheses `(5:3+2:1)@2` and barlines `|`.
 */
function tokenizeCompactBody(body: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let parenDepth = 0;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '(') {
      parenDepth++;
      current += ch;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
    } else if (parenDepth === 0 && ch === '|') {
      if (current.trim()) {
        tokens.push(current.trim());
        current = '';
      }
      tokens.push('|');
    } else if (parenDepth === 0 && (ch === ' ' || ch === '\t' || ch === ',' || ch === ';')) {
      if (current.trim()) {
        tokens.push(current.trim());
        current = '';
      }
    } else {
      current += ch;
    }
  }

  if (current.trim()) {
    tokens.push(current.trim());
  }

  return tokens;
}

/**
 * Parses compact notation such as:
 *   `e:0@1-2@0.5-3@1.5 B:1-0 | (5:3+2:1)@2 r@1 3:0 2:1-0`
 */
export function parseCompactTabBody(
  body: string,
  options: {
    id?: string;
    instrument?: TabInstrument;
    title?: string;
    tempo?: number;
    timeSignature?: string;
    explicitRhythmMeta?: boolean;
    songTuning?: string;
    sourceFormat?: 'compact' | 'inline';
    rawSource?: string;
  } = {}
): ParsedTabBlock | null {
  const instrument = options.instrument || 'guitar';
  const profile = resolveTabProfile(instrument, options.songTuning);
  const tokens = tokenizeCompactBody(body);
  if (tokens.length === 0) return null;

  const columns: TabColumn[] = [];
  let pendingChord: string | undefined;

  const consumeChord = (): { chord?: string } => {
    if (!pendingChord) return {};
    const c = pendingChord;
    pendingChord = undefined;
    return { chord: c };
  };

  for (const tok of tokens) {
    if (tok === '|') {
      if (columns.length > 0 && !columns[columns.length - 1].isBarline) {
        columns.push({ isBarline: true, notes: [], durationBeats: 0 });
      }
      continue;
    }

    // Inline chord marker token: `[E7]`, `[B/D#]`, `[C#m7]`, `[F#7/B]`
    const chordTokMatch = tok.match(/^\[([A-G][#b]?[^\]\s]{0,14})\]$/);
    if (chordTokMatch) {
      pendingChord = chordTokMatch[1].trim();
      continue;
    }

    // Standalone rest token: `r` or `r@1` or `r@0.5`
    const restTokMatch = tok.match(/^r(?:@(\d+(?:\.\d+)?))?$/i);
    if (restTokMatch) {
      columns.push({
        isRest: true,
        ...consumeChord(),
        notes: [],
        durationBeats: parseDurationSuffix(restTokMatch[1])
      });
      continue;
    }

    // Simultaneous group: `(5:3+2:1)` or `(5:3+2:1)@1.5` or `5:3+2:1`
    let innerTok = tok;
    let groupDurationOverride: number | undefined;
    const parenWithDur = tok.match(/^\(([^)]+)\)(?:@(\d+(?:\.\d+)?))?$/);
    if (parenWithDur) {
      innerTok = parenWithDur[1].trim();
      if (parenWithDur[2]) {
        groupDurationOverride = parseDurationSuffix(parenWithDur[2]);
      }
    }

    if (innerTok.includes('+')) {
      const subParts = innerTok
        .split('+')
        .map((p) => p.trim())
        .filter(Boolean);
      const simultaneousNotes: TabNoteEvent[] = [];
      let inferredDur = groupDurationOverride;
      for (const sp of subParts) {
        const colonIdx = sp.indexOf(':');
        if (colonIdx === -1) continue;
        const sId = sp.slice(0, colonIdx).trim();
        const fretSpec = sp.slice(colonIdx + 1).trim();
        const sIdx = resolveStringIndex(sId, instrument);
        if (sIdx === null) continue;
        const parsedSeq = parseStringFretSequence(sIdx, fretSpec);
        if (parsedSeq.length > 0) {
          simultaneousNotes.push(...parsedSeq[0].notes);
          if (inferredDur === undefined && parsedSeq[0].durationBeats !== 0.5) {
            inferredDur = parsedSeq[0].durationBeats;
          }
        }
      }
      if (simultaneousNotes.length > 0) {
        // Deduplicate by stringIndex (last wins)
        const byString = new Map<number, TabNoteEvent>();
        for (const n of simultaneousNotes) {
          byString.set(n.stringIndex, n);
        }
        columns.push({
          ...consumeChord(),
          notes: Array.from(byString.values()).sort((a, b) => a.stringIndex - b.stringIndex),
          durationBeats: inferredDur ?? 0.5
        });
      }
      continue;
    }

    // Standard `string:sequence`
    const colonIdx = innerTok.indexOf(':');
    if (colonIdx !== -1) {
      const sId = innerTok.slice(0, colonIdx).trim();
      const seq = innerTok.slice(colonIdx + 1).trim();
      const sIdx = resolveStringIndex(sId, instrument);
      if (sIdx !== null) {
        const steps = parseStringFretSequence(sIdx, seq);
        for (let sStep = 0; sStep < steps.length; sStep++) {
          const step = steps[sStep];
          columns.push({
            isRest: step.isRest,
            ...(sStep === 0 ? consumeChord() : {}),
            notes: step.notes,
            durationBeats: step.durationBeats
          });
        }
      }
    }
  }

  if (columns.length === 0) return null;

  return {
    id: options.id || 'tab-compact',
    instrument,
    title: options.title,
    tempo: options.tempo,
    timeSignature: options.timeSignature,
    explicitRhythmMeta: options.explicitRhythmMeta,
    stringNames: profile.stringNames,
    openMidi: profile.openMidi,
    columns,
    sourceFormat: options.sourceFormat || 'compact',
    rawSource: options.rawSource || body
  };
}

// ============================================================================
// ASCII BLOCK PARSER
// ============================================================================

function inferInstrumentFromAsciiLines(
  lines: string[],
  explicitInstrument?: TabInstrument
): TabInstrument {
  if (explicitInstrument) return explicitInstrument;
  if (lines.length <= 4) {
    // Inspect string labels on the left
    const labels = lines.map((l) => {
      const m = l.trim().match(/^([A-Ga-g][#b]?)\s*\|/);
      return m ? m[1].toUpperCase() : '';
    });
    if (labels.some((x) => x === 'C')) return 'ukulele';
    return 'bass';
  }
  return 'guitar';
}

interface ParsedAsciiLineInfo {
  label: string;
  track: string;
}

function splitAsciiStringLine(line: string): ParsedAsciiLineInfo | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const pipeIdx = trimmed.indexOf('|');
  if (pipeIdx !== -1 && pipeIdx <= 4) {
    return {
      label: trimmed.slice(0, pipeIdx).trim(),
      track: trimmed.slice(pipeIdx + 1)
    };
  }
  // Fallback if line has dashes without left pipe
  if (/[-0-9xhp/\\~b|]+/.test(trimmed)) {
    return { label: '', track: trimmed };
  }
  return null;
}

const ASCII_CHORD_TOKEN_RE = /^\[?([A-G][#b]?(?:maj|min|m|dim|aug|sus|add|M|°|\+|#|b|[0-9])*?(?:\/[A-G][#b]?)?)\]?$/;

function isLikelyAsciiTabStringLine(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (/^[A-Ga-g][#b]?\s*\|/.test(t) || /^\d\s*\|/.test(t)) return true;
  if (/\|[-0-9xhp/\\~b|]+/.test(t)) return true;
  if (/--/.test(t) && /^[-0-9xhp/\\~b\s|]+$/.test(t)) return true;
  return false;
}

function extractAsciiChordLineMarkers(
  line: string,
  trackStartOffset: number
): Array<{ chord: string; charCol: number }> {
  if (!line || line.includes('---') || line.includes('|')) return [];
  const markers: Array<{ chord: string; charCol: number }> = [];
  const tokenRe = /\S+/g;
  let match: RegExpExecArray | null;
  let allLookLikeChords = true;
  while ((match = tokenRe.exec(line)) !== null) {
    const raw = match[0];
    const cm = raw.match(ASCII_CHORD_TOKEN_RE);
    if (!cm) {
      allLookLikeChords = false;
      break;
    }
    markers.push({
      chord: cm[1],
      charCol: match.index - trackStartOffset
    });
  }
  return allLookLikeChords ? markers : [];
}

/**
 * Parses classic 4-line or 6-line ASCII tablature inside ```tab ... ``` blocks.
 * Supports an optional aligned chord header line directly above the top string line.
 */
export function parseAsciiTabLines(
  rawLines: string[],
  options: {
    id?: string;
    instrument?: TabInstrument;
    title?: string;
    tempo?: number;
    timeSignature?: string;
    explicitRhythmMeta?: boolean;
    songTuning?: string;
  } = {}
): ParsedTabBlock | null {
  const firstStringLineIdx = rawLines.findIndex(isLikelyAsciiTabStringLine);
  const chordHeaderLines =
    firstStringLineIdx > 0 ? rawLines.slice(0, firstStringLineIdx) : [];
  const stringRawLines =
    firstStringLineIdx >= 0 ? rawLines.slice(firstStringLineIdx) : rawLines;

  const firstStringLine = stringRawLines[0] || '';
  const firstPipePos = firstStringLine.indexOf('|');
  const trackStartOffset = firstPipePos >= 0 && firstPipePos <= 6 ? firstPipePos + 1 : 0;
  const chordMarkers = chordHeaderLines.flatMap((line) =>
    extractAsciiChordLineMarkers(line, trackStartOffset)
  );

  const stringInfos = stringRawLines
    .map(splitAsciiStringLine)
    .filter((x): x is ParsedAsciiLineInfo => x !== null && x.track.length > 0);

  if (stringInfos.length < 2) return null;

  const instrument = inferInstrumentFromAsciiLines(
    stringRawLines.filter((l) => l.trim().length > 0),
    options.instrument
  );
  const expectedCount = instrument === 'guitar' ? 6 : 4;
  const profile = resolveTabProfile(instrument, options.songTuning);

  // Normalize to expectedCount lines
  const normalizedTracks = stringInfos.slice(0, expectedCount);
  while (normalizedTracks.length < expectedCount) {
    normalizedTracks.push({ label: profile.stringNames[normalizedTracks.length] || '', track: '' });
  }

  const maxLen = normalizedTracks.reduce((max, item) => Math.max(max, item.track.length), 0);
  if (maxLen === 0) return null;

  const tracks = normalizedTracks.map((t) => t.track.padEnd(maxLen, '-'));
  const stringLabels = normalizedTracks.map((t, idx) => t.label || profile.stringNames[idx] || `${idx + 1}`);

  // Walk character-by-character across columns
  interface RawCol {
    charCol: number;
    isBarline: boolean;
    notes: TabNoteEvent[];
  }

  const rawCols: RawCol[] = [];
  const consumed = Array.from({ length: expectedCount }, () => new Set<number>());

  let col = 0;
  while (col < maxLen) {
    // Check if column is a barline across majority of strings
    const pipeCount = tracks.reduce((acc, tr) => acc + (tr[col] === '|' ? 1 : 0), 0);
    if (pipeCount >= Math.max(2, expectedCount - 1)) {
      rawCols.push({ charCol: col, isBarline: true, notes: [] });
      col++;
      continue;
    }

    const colNotes: TabNoteEvent[] = [];
    let maxSpan = 1;

    for (let s = 0; s < expectedCount; s++) {
      if (consumed[s].has(col)) continue;
      const ch = tracks[s][col];

      if (ch === 'x' || ch === 'X') {
        consumed[s].add(col);
        colNotes.push({ stringIndex: s, fret: 'x' });
      } else if (/[0-9]/.test(ch)) {
        let digits = ch;
        consumed[s].add(col);
        if (col + 1 < maxLen && /[0-9]/.test(tracks[s][col + 1])) {
          digits += tracks[s][col + 1];
          consumed[s].add(col + 1);
          maxSpan = Math.max(maxSpan, 2);
        }
        const fretNum = Math.max(0, Math.min(24, parseInt(digits, 10)));
        const afterIdx = col + digits.length;
        let ornament: TabOrnament | undefined;
        let linkToNext: TabLinkTechnique | undefined;

        if (afterIdx < maxLen) {
          const nextCh = tracks[s][afterIdx];
          if (nextCh === '~' || nextCh === 'v') {
            ornament = '~';
            consumed[s].add(afterIdx);
          } else if (nextCh === 'b') {
            // Check if followed by a fret number -> link, else ornament
            if (afterIdx + 1 < maxLen && /[0-9]/.test(tracks[s][afterIdx + 1])) {
              linkToNext = 'b';
            } else {
              ornament = 'b';
            }
            consumed[s].add(afterIdx);
          } else if (nextCh === 'h' || nextCh === 'p' || nextCh === '/' || nextCh === '\\') {
            linkToNext = nextCh as TabLinkTechnique;
            consumed[s].add(afterIdx);
          }
        }

        colNotes.push({
          stringIndex: s,
          fret: fretNum,
          ornament,
          linkToNext
        });
      }
    }

    if (colNotes.length > 0) {
      rawCols.push({ charCol: col, isBarline: false, notes: colNotes });
    }

    col += maxSpan;
  }

  // Remove trailing barline if duplicate or empty and track playable column char positions
  const columns: TabColumn[] = [];
  const playableColMeta: Array<{ colIdx: number; charCol: number }> = [];
  for (let i = 0; i < rawCols.length; i++) {
    const cur = rawCols[i];
    if (cur.isBarline) {
      if (columns.length > 0 && !columns[columns.length - 1].isBarline && i < rawCols.length - 1) {
        columns.push({ isBarline: true, notes: [], durationBeats: 0 });
      }
      continue;
    }

    // Estimate rhythmic beat value from distance to next note/barline
    const nextNonEmpty = rawCols[i + 1];
    const gap = nextNonEmpty ? Math.max(1, nextNonEmpty.charCol - cur.charCol) : 2;
    const durationBeats =
      gap >= 8 ? 2.0 : gap >= 6 ? 1.5 : gap >= 4 ? 1.0 : gap >= 3 ? 0.75 : gap === 1 ? 0.25 : 0.5;

    playableColMeta.push({ colIdx: columns.length, charCol: cur.charCol });
    columns.push({
      notes: cur.notes,
      durationBeats
    });
  }

  // Project aligned chord header markers onto the corresponding playable tab columns
  if (chordMarkers.length > 0 && playableColMeta.length > 0) {
    for (const marker of chordMarkers) {
      let best = playableColMeta[0];
      let bestDist = Infinity;
      for (const meta of playableColMeta) {
        // Prefer notes right at or slightly after the chord's horizontal start
        const diff = meta.charCol - marker.charCol;
        const dist = diff >= -1 ? Math.abs(diff) : Math.abs(diff) + 3;
        if (dist < bestDist) {
          bestDist = dist;
          best = meta;
        }
      }
      if (best && !columns[best.colIdx].chord) {
        columns[best.colIdx] = {
          ...columns[best.colIdx],
          chord: marker.chord
        };
      }
    }
  }

  if (columns.length === 0) return null;

  return {
    id: options.id || 'tab-ascii',
    instrument,
    title: options.title,
    tempo: options.tempo,
    timeSignature: options.timeSignature,
    explicitRhythmMeta: options.explicitRhythmMeta,
    stringNames: stringLabels,
    openMidi: profile.openMidi,
    columns,
    sourceFormat: 'ascii',
    rawSource: rawLines.join('\n')
  };
}

/**
 * Parses a single compact line `{tab: ...}` into a `ParsedTabBlock`.
 */
export function parseCompactTabLine(
  line: string,
  options: { id?: string; songTuning?: string } = {}
): ParsedTabBlock | null {
  const match = (line || '').trim().match(COMPACT_TAB_LINE_REGEX);
  if (!match) return null;
  const instrument = normalizeTabInstrument(match[1]);
  const title = match[2]?.trim() || undefined;
  const { tempo, timeSignature, explicitRhythmMeta } = parseHeaderTempoAndTimeSig(match[3], match[4]);
  const body = match[5].trim();
  return parseCompactTabBody(body, {
    id: options.id,
    instrument,
    title,
    tempo,
    timeSignature,
    explicitRhythmMeta,
    songTuning: options.songTuning,
    sourceFormat: 'compact',
    rawSource: line
  });
}

// ============================================================================
// SERIALIZATION (COMPACT & ASCII)
// ============================================================================

function formatNoteStep(note: TabNoteEvent, durationBeats?: number): string {
  const fretPart = note.fret === 'x' ? 'x' : String(note.fret);
  const ornPart = note.ornament || '';
  const durPart =
    durationBeats !== undefined && Math.abs(durationBeats - 0.5) > 0.015
      ? `@${formatDurationBeatsNumber(durationBeats)}`
      : '';
  return `${fretPart}${ornPart}${durPart}`;
}

function formatTabHeaderMeta(block: ParsedTabBlock): string {
  const instPart = block.instrument !== 'guitar' ? ` ${block.instrument}` : '';
  const titlePart = block.title ? ` "${block.title}"` : '';
  const tempoPart = block.explicitRhythmMeta && block.tempo ? ` @${Math.round(block.tempo)}` : '';
  const tsPart = block.explicitRhythmMeta && block.timeSignature ? ` ${block.timeSignature}` : '';
  return `${instPart}${titlePart}${tempoPart}${tsPart}`;
}

/**
 * Serializes a `ParsedTabBlock` into concise compact string-fret syntax (`{tab: ...}`).
 */
export function serializeTabBlockToCompact(
  block: ParsedTabBlock,
  options: { asInline?: boolean } = {}
): string {
  const parts: string[] = [];
  let i = 0;

  while (i < block.columns.length) {
    const col = block.columns[i];
    if (col.isBarline) {
      parts.push('|');
      i++;
      continue;
    }

    if (col.chord && !options.asInline) {
      parts.push(`[${col.chord}]`);
    }

    if (col.isRest || (col.notes.length === 0 && col.durationBeats > 0)) {
      const durPart =
        Math.abs(col.durationBeats - 0.5) > 0.015
          ? `@${formatDurationBeatsNumber(col.durationBeats)}`
          : '';
      parts.push(`r${durPart}`);
      i++;
      continue;
    }

    if (col.notes.length === 0) {
      i++;
      continue;
    }

    if (col.notes.length === 1) {
      const firstNote = col.notes[0];
      const sLabel = block.stringNames[firstNote.stringIndex] || String(firstNote.stringIndex + 1);
      // Group consecutive single-note steps on the same string unless a chord marker starts on next column
      let seq = formatNoteStep(firstNote, col.durationBeats);
      let prevNote = firstNote;
      let j = i + 1;

      while (
        j < block.columns.length &&
        !block.columns[j].isBarline &&
        !block.columns[j].isRest &&
        !(block.columns[j].chord && !options.asInline) &&
        block.columns[j].notes.length === 1 &&
        block.columns[j].notes[0].stringIndex === firstNote.stringIndex
      ) {
        const nextCol = block.columns[j];
        const nextNote = nextCol.notes[0];
        const connector = prevNote.linkToNext || '-';
        seq += `${connector}${formatNoteStep(nextNote, nextCol.durationBeats)}`;
        prevNote = nextNote;
        j++;
      }

      parts.push(`${sLabel}:${seq}`);
      i = j;
      continue;
    }

    // Simultaneous notes
    const chordGroup = col.notes
      .map((n) => {
        const sLabel = block.stringNames[n.stringIndex] || String(n.stringIndex + 1);
        return `${sLabel}:${formatNoteStep(n)}`;
      })
      .join('+');
    const durSuffix =
      Math.abs(col.durationBeats - 0.5) > 0.015
        ? `@${formatDurationBeatsNumber(col.durationBeats)}`
        : '';
    parts.push(`(${chordGroup})${durSuffix}`);
    i++;
  }

  const headerMeta = formatTabHeaderMeta(block);
  const body = parts.join(' ');

  if (options.asInline) {
    return `[tab${headerMeta}: ${body}]`;
  }
  return `{tab${headerMeta}: ${body}}`;
}

/**
 * Serializes a `ParsedTabBlock` into aligned ASCII tablature lines inside ```tab ... ```.
 * When any column has `.chord`, prepends an aligned chord line directly above the top string.
 */
export function serializeTabBlockToAscii(block: ParsedTabBlock, includeFence: boolean = true): string {
  const stringCount = block.stringNames.length;
  const rows: string[] = block.stringNames.map((name) => `${name.padEnd(2, ' ')}|--`);
  const hasChords = block.columns.some((c) => Boolean(c.chord));
  let chordLine = '     ';

  for (let cIdx = 0; cIdx < block.columns.length; cIdx++) {
    const col = block.columns[cIdx];
    const colStartLen = rows[0].length;
    if (col.isBarline) {
      for (let s = 0; s < stringCount; s++) {
        rows[s] += '|--';
      }
      continue;
    }

    // Compute cell width proportionally to durationBeats
    const rhythmCells = Math.max(1, Math.min(8, Math.round((col.durationBeats || 0.5) * 4)));
    let cellWidth = Math.max(2, rhythmCells);

    if (col.chord && hasChords) {
      if (col.chord.length + 1 > cellWidth) {
        cellWidth = col.chord.length + 1;
      }
      if (chordLine.length < colStartLen) {
        chordLine += ' '.repeat(colStartLen - chordLine.length);
      } else if (chordLine.length > colStartLen) {
        // Ensure chord text never overlaps the previous label
        chordLine += ' ';
      }
      chordLine += col.chord;
    }

    if (col.isRest || col.notes.length === 0) {
      for (let s = 0; s < stringCount; s++) {
        rows[s] += '-'.repeat(cellWidth);
      }
      continue;
    }

    const cellTextByString = new Map<number, string>();
    for (const n of col.notes) {
      const txt = `${n.fret === 'x' ? 'x' : n.fret}${n.ornament || ''}${n.linkToNext || ''}`;
      cellTextByString.set(n.stringIndex, txt);
      if (txt.length + 1 > cellWidth) {
        cellWidth = txt.length + 1;
      }
    }

    for (let s = 0; s < stringCount; s++) {
      const txt = cellTextByString.get(s) || '';
      rows[s] += txt.padEnd(cellWidth, '-');
    }
  }

  for (let s = 0; s < stringCount; s++) {
    rows[s] += '|';
  }

  const outputLines = hasChords ? [chordLine.trimEnd(), ...rows] : rows;

  if (!includeFence) {
    return outputLines.join('\n');
  }
  const headerMeta = formatTabHeaderMeta(block);
  return `\`\`\`tab${headerMeta}\n${outputLines.join('\n')}\n\`\`\``;
}

// ============================================================================
// TRANSPOSITION ENGINE
// ============================================================================

/**
 * Transposes all fret numbers in a `ParsedTabBlock` by `deltaSemitones`.
 * Preserves fingering shape whenever all frets remain in [0..24].
 * If any fret goes negative, attempts single-note string relocation to lower strings;
 * if still unplayable, shifts the whole block up by +12 semitones (1 octave) to keep melody intact.
 */
export function transposeTabBlock(block: ParsedTabBlock, deltaSemitones: number): ParsedTabBlock {
  if (!deltaSemitones || deltaSemitones === 0) return block;

  const stringCount = block.openMidi.length;
  let octavesShifted = 0;
  let relocatedNotes = 0;

  // Test if direct shift produces any negative fret or > 24
  let minFret = Infinity;
  let maxFret = -Infinity;
  for (const col of block.columns) {
    for (const n of col.notes) {
      if (typeof n.fret === 'number') {
        const shifted = n.fret + deltaSemitones;
        if (shifted < minFret) minFret = shifted;
        if (shifted > maxFret) maxFret = shifted;
      }
    }
  }

  if (minFret === Infinity) return block;

  // Check if relocation alone solves negative frets cleanly without octave jump
  const tryTransform = (shift: number): { columns: TabColumn[]; failed: boolean; relocated: number } => {
    let relocCount = 0;
    let failed = false;

    const nextCols: TabColumn[] = block.columns.map((col) => {
      if (col.isBarline) return col;
      const usedStrings = new Set<number>();
      const nextNotes: TabNoteEvent[] = [];

      for (const n of col.notes) {
        if (n.fret === 'x') {
          nextNotes.push(n);
          usedStrings.add(n.stringIndex);
          continue;
        }

        const directFret = n.fret + shift;
        if (directFret >= 0 && directFret <= 24 && !usedStrings.has(n.stringIndex)) {
          nextNotes.push({ ...n, fret: directFret });
          usedStrings.add(n.stringIndex);
          continue;
        }

        // Try relocating to an adjacent lower (or higher) string for the exact sounding MIDI
        const targetMidi = block.openMidi[n.stringIndex] + n.fret + shift;
        let foundAlt = false;
        for (let altS = n.stringIndex + 1; altS < stringCount; altS++) {
          if (usedStrings.has(altS)) continue;
          const altFret = targetMidi - block.openMidi[altS];
          if (altFret >= 0 && altFret <= 17) {
            nextNotes.push({ ...n, stringIndex: altS, fret: altFret });
            usedStrings.add(altS);
            relocCount++;
            foundAlt = true;
            break;
          }
        }
        if (!foundAlt) {
          for (let altS = n.stringIndex - 1; altS >= 0; altS--) {
            if (usedStrings.has(altS)) continue;
            const altFret = targetMidi - block.openMidi[altS];
            if (altFret >= 0 && altFret <= 19) {
              nextNotes.push({ ...n, stringIndex: altS, fret: altFret });
              usedStrings.add(altS);
              relocCount++;
              foundAlt = true;
              break;
            }
          }
        }

        if (!foundAlt) {
          failed = true;
          nextNotes.push({ ...n, fret: Math.max(0, Math.min(24, directFret)) });
        }
      }

      return {
        ...col,
        notes: nextNotes.sort((a, b) => a.stringIndex - b.stringIndex)
      };
    });

    return { columns: nextCols, failed, relocated: relocCount };
  };

  let effectiveShift = deltaSemitones;
  let attempt = tryTransform(effectiveShift);

  if (attempt.failed && minFret < 0) {
    // Shift up by octaves until playable
    while (attempt.failed && octavesShifted < 2) {
      octavesShifted += 1;
      effectiveShift += 12;
      attempt = tryTransform(effectiveShift);
    }
  } else if (attempt.failed && maxFret > 24) {
    while (attempt.failed && octavesShifted > -2) {
      octavesShifted -= 1;
      effectiveShift -= 12;
      attempt = tryTransform(effectiveShift);
    }
  }

  relocatedNotes = attempt.relocated;

  return {
    ...block,
    columns: attempt.columns,
    transpositionMeta: {
      semitonesApplied: deltaSemitones,
      octavesShifted,
      relocatedNotes
    }
  };
}

/**
 * Transposes all compact `{tab: ...}`, inline `[tab: ...]`, and fenced ```tab ... ``` blocks
 * inside Markdown lyrics text when `semitones !== 0`.
 */
export function transposeTabsInLyrics(
  lyrics: string,
  semitones: number,
  songTuning?: string
): string {
  if (!lyrics || semitones === 0) return lyrics;

  const lines = lyrics.split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // 0. Preserve fenced ```rhythm / ```percussion blocks verbatim (non-pitched)
    if (isFencedRhythmOrPercussionStartLine(trimmed)) {
      let j = i + 1;
      const body: string[] = [];
      while (j < lines.length) {
        body.push(lines[j]);
        if (lines[j].trim().startsWith('```')) {
          break;
        }
        j++;
      }
      out.push(line, ...body);
      i = j + 1;
      continue;
    }

    // 1. Fenced ```tab ... ```
    const fenceMatch = trimmed.match(FENCED_TAB_START_REGEX);
    if (fenceMatch) {
      const instrument = normalizeTabInstrument(fenceMatch[1]);
      const title = fenceMatch[2]?.trim() || undefined;
      const { tempo, timeSignature, explicitRhythmMeta } = parseHeaderTempoAndTimeSig(
        fenceMatch[3],
        fenceMatch[4]
      );
      const bodyLines: string[] = [];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        if (lines[j].trim().startsWith('```')) {
          closed = true;
          break;
        }
        bodyLines.push(lines[j]);
        j++;
      }

      if (closed) {
        const parsed = parseAsciiTabLines(bodyLines, {
          instrument,
          title,
          tempo,
          timeSignature,
          explicitRhythmMeta,
          songTuning
        });
        if (parsed) {
          const transposed = transposeTabBlock(parsed, semitones);
          out.push(serializeTabBlockToAscii(transposed, true));
        } else {
          out.push(line, ...bodyLines, lines[j]);
        }
        i = j + 1;
        continue;
      }
    }

    // 2. Standalone compact line `{tab: ...}`
    if (isCompactTabLine(trimmed)) {
      const parsed = parseCompactTabLine(trimmed, { songTuning });
      if (parsed) {
        const transposed = transposeTabBlock(parsed, semitones);
        out.push(serializeTabBlockToCompact(transposed, { asInline: false }));
      } else {
        out.push(line);
      }
      i++;
      continue;
    }

    // 3. Inline `[tab: ...]` within a lyric line
    if (hasInlineTabTokens(line)) {
      const updatedLine = line.replace(
        INLINE_TAB_TOKEN_REGEX,
        (
          fullMatch,
          instRaw?: string,
          titleRaw?: string,
          tempoRaw?: string,
          timeSigRaw?: string,
          bodyRaw?: string
        ) => {
          if (!bodyRaw) return fullMatch;
          const { tempo, timeSignature, explicitRhythmMeta } = parseHeaderTempoAndTimeSig(
            tempoRaw,
            timeSigRaw
          );
          const parsed = parseCompactTabBody(bodyRaw, {
            instrument: normalizeTabInstrument(instRaw),
            title: titleRaw?.trim() || undefined,
            tempo,
            timeSignature,
            explicitRhythmMeta,
            songTuning,
            sourceFormat: 'inline',
            rawSource: fullMatch
          });
          if (!parsed) return fullMatch;
          const transposed = transposeTabBlock(parsed, semitones);
          return serializeTabBlockToCompact(transposed, { asInline: true });
        }
      );
      out.push(updatedLine);
      i++;
      continue;
    }

    out.push(line);
    i++;
  }

  return out.join('\n');
}

// ============================================================================
// DOCUMENT SEGMENTATION FOR ALL RENDERERS
// ============================================================================

export type LyricDocumentBlock =
  | { type: 'heading'; title: string; rawLine: string; lineIndex: number }
  | { type: 'empty'; lineIndex: number }
  | { type: 'tab'; tab: ParsedTabBlock; lineIndex: number }
  | { type: 'rhythm'; rhythm: ParsedRhythmBlock; lineIndex: number }
  | { type: 'line'; rawLine: string; lineIndex: number };

/**
 * Splits song Markdown lyrics into ordered blocks, grouping multi-line fenced ```tab ... ```,
 * ```rhythm ... ```, ```percussion ... ``` blocks, and compact `{tab: ...}` / `{rhythm: ...}`
 * lines as atomic structured items.
 */
export function parseLyricsDocumentBlocks(
  lyrics: string,
  songTuning?: string
): LyricDocumentBlock[] {
  if (!lyrics) return [];
  const lines = lyrics.split('\n');
  const blocks: LyricDocumentBlock[] = [];
  let tabCounter = 0;
  let rhythmCounter = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced ```tab ... ```
    const fenceMatch = trimmed.match(FENCED_TAB_START_REGEX);
    if (fenceMatch) {
      const instrument = fenceMatch[1] ? normalizeTabInstrument(fenceMatch[1]) : undefined;
      const title = fenceMatch[2]?.trim() || undefined;
      const { tempo, timeSignature, explicitRhythmMeta } = parseHeaderTempoAndTimeSig(
        fenceMatch[3],
        fenceMatch[4]
      );
      const bodyLines: string[] = [];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        if (lines[j].trim().startsWith('```')) {
          closed = true;
          break;
        }
        bodyLines.push(lines[j]);
        j++;
      }

      if (closed) {
        const parsed = parseAsciiTabLines(bodyLines, {
          id: `tab-block-${tabCounter++}`,
          instrument,
          title,
          tempo,
          timeSignature,
          explicitRhythmMeta,
          songTuning
        });
        if (parsed) {
          blocks.push({ type: 'tab', tab: parsed, lineIndex: i });
          i = j + 1;
          continue;
        }
      }
    }

    // ChordPro {sot} / {start_of_tab}
    const sotMatch = trimmed.match(/^\{(?:start_of_tab|sot)(?:\s*:\s*(.*?))?\}$/i);
    if (sotMatch) {
      const title = sotMatch[1]?.trim() || undefined;
      const bodyLines: string[] = [];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        if (/^\{(?:end_of_tab|eot)\}$/i.test(lines[j].trim())) {
          closed = true;
          break;
        }
        bodyLines.push(lines[j]);
        j++;
      }
      if (closed) {
        const parsed = parseAsciiTabLines(bodyLines, {
          id: `tab-block-${tabCounter++}`,
          title,
          songTuning
        });
        if (parsed) {
          blocks.push({ type: 'tab', tab: parsed, lineIndex: i });
          i = j + 1;
          continue;
        }
      }
    }

    // Compact standalone `{tab: ...}`
    if (isCompactTabLine(trimmed)) {
      const parsed = parseCompactTabLine(trimmed, {
        id: `tab-block-${tabCounter++}`,
        songTuning
      });
      if (parsed) {
        blocks.push({ type: 'tab', tab: parsed, lineIndex: i });
        i++;
        continue;
      }
    }

    // Fenced ```rhythm ... ``` or ```percussion ... ```
    if (isFencedRhythmStartLine(trimmed) || isFencedPercussionStartLine(trimmed)) {
      const isPerc = isFencedPercussionStartLine(trimmed);
      const bodyLines: string[] = [];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        if (lines[j].trim().startsWith('```')) {
          closed = true;
          break;
        }
        bodyLines.push(lines[j]);
        j++;
      }
      if (closed) {
        const parsed = isPerc
          ? parsePercussionFence(line, bodyLines, { id: `rhythm-block-${rhythmCounter++}` })
          : parseRhythmFence(line, bodyLines, { id: `rhythm-block-${rhythmCounter++}` });
        if (parsed) {
          blocks.push({ type: 'rhythm', rhythm: parsed, lineIndex: i });
          i = j + 1;
          continue;
        }
      }
    }

    // Compact standalone `{rhythm: ...}` or `{percussion: ...}`
    if (isCompactRhythmOrPercussionLine(trimmed)) {
      const parsed = parseCompactRhythmLine(trimmed, {
        id: `rhythm-block-${rhythmCounter++}`
      });
      if (parsed) {
        blocks.push({ type: 'rhythm', rhythm: parsed, lineIndex: i });
        i++;
        continue;
      }
    }

    if (trimmed.startsWith('#')) {
      blocks.push({
        type: 'heading',
        title: trimmed.replace(/^#+\s*/, '').trim(),
        rawLine: line,
        lineIndex: i
      });
      i++;
      continue;
    }

    if (!trimmed) {
      blocks.push({ type: 'empty', lineIndex: i });
      i++;
      continue;
    }

    blocks.push({ type: 'line', rawLine: line, lineIndex: i });
    i++;
  }

  return blocks;
}

/**
 * Extracts inline `[tab: ...]` tokens from a single lyric line for rendering alongside chords & text.
 */
export interface InlineTabFragment {
  type: 'text' | 'tab';
  rawText?: string;
  tab?: ParsedTabBlock;
}

export function splitLineInlineTabs(
  line: string,
  options: { idPrefix?: string; songTuning?: string } = {}
): InlineTabFragment[] {
  if (!line || !hasInlineTabTokens(line)) {
    return [{ type: 'text', rawText: line }];
  }

  const fragments: InlineTabFragment[] = [];
  let lastIdx = 0;
  let tabIdx = 0;
  INLINE_TAB_TOKEN_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = INLINE_TAB_TOKEN_REGEX.exec(line)) !== null) {
    if (match.index > lastIdx) {
      fragments.push({ type: 'text', rawText: line.slice(lastIdx, match.index) });
    }
    const inst = normalizeTabInstrument(match[1]);
    const title = match[2]?.trim() || undefined;
    const { tempo, timeSignature, explicitRhythmMeta } = parseHeaderTempoAndTimeSig(
      match[3],
      match[4]
    );
    const body = match[5].trim();
    const parsed = parseCompactTabBody(body, {
      id: `${options.idPrefix || 'inline-tab'}-${tabIdx++}`,
      instrument: inst,
      title,
      tempo,
      timeSignature,
      explicitRhythmMeta,
      songTuning: options.songTuning,
      sourceFormat: 'inline',
      rawSource: match[0]
    });
    if (parsed) {
      fragments.push({ type: 'tab', tab: parsed });
    } else {
      fragments.push({ type: 'text', rawText: match[0] });
    }
    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < line.length) {
    fragments.push({ type: 'text', rawText: line.slice(lastIdx) });
  }

  return fragments;
}

// ============================================================================
// VECTOR GEOMETRY LAYOUT CALCULATOR (SHARED BY SVG & NATIVE jsPDF)
// ============================================================================

export interface TabPlacedNote {
  columnIndex: number;
  stringIndex: number;
  x: number;
  y: number;
  label: string;
  ornament?: TabOrnament;
  linkToNext?: TabLinkTechnique;
  /** Target note on same string in same system for drawing slur/slide */
  nextX?: number;
  nextY?: number;
}

export interface TabPlacedRest {
  columnIndex: number;
  x: number;
  y: number;
  durationBeats: number;
}

export interface TabPlacedRhythm {
  columnIndex: number;
  x: number;
  durationBeats: number;
  isRest: boolean;
}

export interface TabPlacedChord {
  columnIndex: number;
  x: number;
  y: number;
  chord: string;
}

export interface TabSystemLayout {
  systemIndex: number;
  width: number;
  height: number;
  topY: number;
  bottomY: number;
  chordY: number;
  leftPad: number;
  rightX: number;
  stringY: number[];
  barlinesX: number[];
  columnXByGlobalIndex: Record<number, number>;
  chords: TabPlacedChord[];
  notes: TabPlacedNote[];
  rests: TabPlacedRest[];
  rhythms: TabPlacedRhythm[];
}

export interface TabVectorLayout {
  stringCount: number;
  stringSpacing: number;
  stepWidth: number;
  fontSize: number;
  totalWidth: number;
  totalHeight: number;
  systems: TabSystemLayout[];
}

export interface TabLayoutOptions {
  /** Maximum available width in target units (px for SVG, mm for jsPDF) */
  maxWidth: number;
  /** Vertical spacing between strings (default 14 for SVG px, 2.8 for jsPDF mm) */
  stringSpacing?: number;
  /** Horizontal width per step column (default 24 for SVG px, 4.6 for jsPDF mm) */
  stepWidth?: number;
  /** Horizontal width for barline separator (default 12 for SVG px, 2.4 for jsPDF mm) */
  barWidth?: number;
  /** Left margin for tuning labels (default 26 for SVG px, 5.4 for jsPDF mm) */
  labelWidth?: number;
  /** Padding above top string and below bottom string */
  verticalPad?: number;
  /** Extra space above top string for aligned chord symbols */
  chordTrackHeight?: number;
  /** Extra space below bottom string for rhythm stems */
  rhythmTrackHeight?: number;
  /** Gap between wrapped systems */
  systemGap?: number;
  /** Base font size for fret digits */
  fontSize?: number;
  /** Compact inline mode removes extra padding */
  compact?: boolean;
}

function getColumnWidth(col: TabColumn, stepWidth: number, barWidth: number): number {
  if (col.isBarline) return barWidth;
  const ratio = Math.max(0.25, col.durationBeats || 0.5) / 0.5;
  return stepWidth * Math.max(0.75, Math.min(2.35, Math.sqrt(ratio)));
}

export function computeTabVectorLayout(
  block: ParsedTabBlock,
  options: TabLayoutOptions
): TabVectorLayout {
  const stringCount = block.stringNames.length;
  const compact = options.compact ?? block.sourceFormat === 'inline';
  const stringSpacing = options.stringSpacing ?? (compact ? 11 : 14);
  const stepWidth = options.stepWidth ?? (compact ? 20 : 25);
  const barWidth = options.barWidth ?? (compact ? 9 : 12);
  const labelWidth = options.labelWidth ?? (compact ? 20 : 26);
  const verticalPad = options.verticalPad ?? (compact ? 8 : 11);
  const chordTrackHeight = options.chordTrackHeight ?? 0;
  const rhythmTrackHeight = options.rhythmTrackHeight ?? 0;
  const systemGap = options.systemGap ?? (compact ? 10 : 14);
  const fontSize = options.fontSize ?? (compact ? 9.5 : 10.5);
  const rightPad = compact ? 8 : 10;

  const usableTrackWidth = Math.max(stepWidth * 3, options.maxWidth - labelWidth - rightPad);

  // Split columns into wrapped systems, preferring barline boundaries
  interface SystemBucket {
    indices: number[];
  }

  const buckets: SystemBucket[] = [];
  let currentIndices: number[] = [];
  let currentX = 0;
  let lastBarBreakInBucket = -1;

  for (let i = 0; i < block.columns.length; i++) {
    const col = block.columns[i];
    const colW = getColumnWidth(col, stepWidth, barWidth);

    if (currentIndices.length > 0 && currentX + colW > usableTrackWidth) {
      if (lastBarBreakInBucket > 0) {
        // Break cleanly at the last barline inside current bucket
        const kept = currentIndices.slice(0, lastBarBreakInBucket);
        const overflow = currentIndices.slice(lastBarBreakInBucket + 1); // skip redundant barline at start of next system
        buckets.push({ indices: kept });
        currentIndices = overflow;
        currentX = 0;
        for (const oIdx of currentIndices) {
          currentX += getColumnWidth(block.columns[oIdx], stepWidth, barWidth);
        }
        lastBarBreakInBucket = -1;
        if (currentIndices.length > 0 && currentX + colW > usableTrackWidth) {
          buckets.push({ indices: currentIndices });
          currentIndices = [];
          currentX = 0;
        }
      } else {
        buckets.push({ indices: currentIndices });
        currentIndices = [];
        currentX = 0;
        lastBarBreakInBucket = -1;
      }
    }

    if (col.isBarline && currentIndices.length === 0) {
      // Avoid leading barline at start of wrapped system
      continue;
    }

    currentIndices.push(i);
    if (col.isBarline) {
      lastBarBreakInBucket = currentIndices.length - 1;
    }
    currentX += colW;
  }

  if (currentIndices.length > 0) {
    buckets.push({ indices: currentIndices });
  }

  if (buckets.length === 0) {
    buckets.push({ indices: [] });
  }

  const singleSystemHeight =
    verticalPad * 2 + chordTrackHeight + (stringCount - 1) * stringSpacing + rhythmTrackHeight;
  const systems: TabSystemLayout[] = [];
  let maxSystemWidth = 0;

  buckets.forEach((bucket, sysIdx) => {
    const topOffset = sysIdx * (singleSystemHeight + systemGap);
    const chordY = topOffset + verticalPad * 0.4 + chordTrackHeight * 0.65;
    const sysTopY = topOffset + verticalPad + chordTrackHeight;
    const sysBottomY = sysTopY + (stringCount - 1) * stringSpacing;
    const stringY = Array.from({ length: stringCount }, (_, s) => sysTopY + s * stringSpacing);
    const centerStaffY = (sysTopY + sysBottomY) / 2;

    const barlinesX: number[] = [];
    const columnXByGlobalIndex: Record<number, number> = {};
    const chords: TabPlacedChord[] = [];
    const rawPlaced: TabPlacedNote[] = [];
    const rests: TabPlacedRest[] = [];
    const rhythms: TabPlacedRhythm[] = [];

    let cursorX = labelWidth + stepWidth * 0.45;
    for (const globalIdx of bucket.indices) {
      const col = block.columns[globalIdx];
      if (col.isBarline) {
        barlinesX.push(cursorX);
        cursorX += barWidth;
        continue;
      }

      const colW = getColumnWidth(col, stepWidth, barWidth);
      const centerX = cursorX + colW * 0.35;
      columnXByGlobalIndex[globalIdx] = centerX;

      if (col.chord && chordTrackHeight > 0) {
        chords.push({
          columnIndex: globalIdx,
          x: centerX,
          y: chordY,
          chord: col.chord
        });
      }

      const isRestCol = Boolean(col.isRest || (col.notes.length === 0 && col.durationBeats > 0));
      rhythms.push({
        columnIndex: globalIdx,
        x: centerX,
        durationBeats: col.durationBeats || 0.5,
        isRest: isRestCol
      });

      if (isRestCol) {
        rests.push({
          columnIndex: globalIdx,
          x: centerX,
          y: centerStaffY,
          durationBeats: col.durationBeats || 0.5
        });
      } else {
        for (const n of col.notes) {
          if (n.stringIndex < 0 || n.stringIndex >= stringCount) continue;
          rawPlaced.push({
            columnIndex: globalIdx,
            stringIndex: n.stringIndex,
            x: centerX,
            y: stringY[n.stringIndex],
            label: n.fret === 'x' ? '×' : String(n.fret),
            ornament: n.ornament,
            linkToNext: n.linkToNext
          });
        }
      }

      cursorX += colW;
    }

    const sysWidth = Math.max(labelWidth + stepWidth * 2, cursorX + rightPad);
    if (sysWidth > maxSystemWidth) maxSystemWidth = sysWidth;

    // Resolve linkToNext coordinates within the same system
    for (let p = 0; p < rawPlaced.length; p++) {
      const note = rawPlaced[p];
      if (!note.linkToNext) continue;
      // Find next note on the same string in this system
      for (let q = p + 1; q < rawPlaced.length; q++) {
        if (rawPlaced[q].stringIndex === note.stringIndex) {
          note.nextX = rawPlaced[q].x;
          note.nextY = rawPlaced[q].y;
          break;
        }
      }
    }

    systems.push({
      systemIndex: sysIdx,
      width: sysWidth,
      height: singleSystemHeight,
      topY: sysTopY,
      bottomY: sysBottomY,
      chordY,
      leftPad: labelWidth,
      rightX: sysWidth - rightPad * 0.5,
      stringY,
      barlinesX,
      columnXByGlobalIndex,
      chords,
      notes: rawPlaced,
      rests,
      rhythms
    });
  });

  const totalHeight =
    systems.length * singleSystemHeight + Math.max(0, systems.length - 1) * systemGap;

  return {
    stringCount,
    stringSpacing,
    stepWidth,
    fontSize,
    totalWidth: Math.min(options.maxWidth, Math.max(maxSystemWidth, labelWidth + stepWidth * 2)),
    totalHeight,
    systems
  };
}

/**
 * Parses either a single compact `{tab: ...}` line or a multi-line fenced ```tab ... ``` / `{sot}...{eot}` block.
 */
export function parseTabStringOrFence(
  raw: string,
  songTuning?: string
): ParsedTabBlock | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  if (isCompactTabLine(trimmed)) {
    return parseCompactTabLine(trimmed, { songTuning });
  }

  const lines = trimmed.split(/\r?\n/);
  if (lines.length >= 3) {
    const first = lines[0].trim();
    const last = lines[lines.length - 1].trim();

    const fenceMatch = first.match(FENCED_TAB_START_REGEX);
    if (fenceMatch && last.startsWith('```')) {
      const instrument = fenceMatch[1] ? normalizeTabInstrument(fenceMatch[1]) : undefined;
      const title = fenceMatch[2]?.trim() || undefined;
      const { tempo, timeSignature, explicitRhythmMeta } = parseHeaderTempoAndTimeSig(
        fenceMatch[3],
        fenceMatch[4]
      );
      return parseAsciiTabLines(lines.slice(1, -1), {
        instrument,
        title,
        tempo,
        timeSignature,
        explicitRhythmMeta,
        songTuning
      });
    }

    const sotMatch = first.match(/^\{(?:start_of_tab|sot)(?:\s*:\s*(.*?))?\}$/i);
    if (sotMatch && /^\{(?:end_of_tab|eot)\}$/i.test(last)) {
      const title = sotMatch[1]?.trim() || undefined;
      return parseAsciiTabLines(lines.slice(1, -1), { title, songTuning });
    }
  }

  return null;
}

