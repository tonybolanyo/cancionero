import type { SavedChordSegment, SavedMusicalSection } from '../../types/song';

export interface BarlineFormatOptions {
  meter?: string;
  tempo?: number;
  chords?: SavedChordSegment[];
  lineStart?: number;
  lineEnd?: number;
  maxDotsPerChord?: number;
}

export interface BarlineChordSlot {
  chord: string;
  beats: number;
  barIndex: number;
  startsBar: boolean;
  endsBar: boolean;
}

/**
 * Extracts beats per bar from a time signature string (e.g. "4/4" -> 4, "3/4" -> 3, "6/8" -> 6).
 */
export function parseMeterBeatsPerBar(timeSignature?: string): number {
  if (!timeSignature) return 4;
  const match = String(timeSignature).trim().match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!match) return 4;
  const numerator = Number(match[1]);
  const denominator = Number(match[2]);
  if (!Number.isFinite(numerator) || numerator <= 0 || !Number.isFinite(denominator) || denominator <= 0) {
    return 4;
  }
  return Math.max(2, Math.min(12, Math.trunc(numerator)));
}

/**
 * Finds the active analyzed chord at `currentTime` seconds.
 */
export function findActiveAudioChord(
  chords: SavedChordSegment[] | undefined,
  currentTime: number
): SavedChordSegment | null {
  if (!Array.isArray(chords) || chords.length === 0 || !Number.isFinite(currentTime)) {
    return null;
  }
  for (let i = 0; i < chords.length; i++) {
    const seg = chords[i];
    if (
      seg &&
      typeof seg.startTime === 'number' &&
      typeof seg.endTime === 'number' &&
      currentTime >= seg.startTime &&
      currentTime < seg.endTime
    ) {
      return seg;
    }
  }
  const last = chords[chords.length - 1];
  if (last && typeof last.endTime === 'number' && Math.abs(currentTime - last.endTime) < 0.05) {
    return last;
  }
  return null;
}

/**
 * Finds the active analyzed section at `currentTime` seconds.
 */
export function findActiveAudioSection(
  sections: SavedMusicalSection[] | undefined,
  currentTime: number
): SavedMusicalSection | null {
  if (!Array.isArray(sections) || sections.length === 0 || !Number.isFinite(currentTime)) {
    return null;
  }
  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    if (
      sec &&
      typeof sec.startTime === 'number' &&
      typeof sec.endTime === 'number' &&
      currentTime >= sec.startTime &&
      currentTime < sec.endTime
    ) {
      return sec;
    }
  }
  return null;
}

/**
 * Groups an ordered chord list into measure slots with approximate beat counts.
 * When `chords` segments + `tempo` cover the optional `[lineStart, lineEnd]` window,
 * durations come from the audio analysis; otherwise chords split evenly across bars.
 */
export function computeBarlineChordSlots(
  chordSymbols: string[],
  options: BarlineFormatOptions = {}
): BarlineChordSlot[] {
  if (chordSymbols.length === 0) return [];
  const beatsPerBar = parseMeterBeatsPerBar(options.meter);
  const beatSec = options.tempo && Number.isFinite(options.tempo) && options.tempo > 0
    ? 60 / options.tempo
    : 60 / 96;
  const maxDots = options.maxDotsPerChord ?? beatsPerBar;

  // Derive beat lengths from overlapping analysis segments when provided
  let derivedBeats: number[] | null = null;
  if (
    Array.isArray(options.chords) &&
    options.chords.length > 0 &&
    typeof options.lineStart === 'number' &&
    typeof options.lineEnd === 'number' &&
    options.lineEnd > options.lineStart
  ) {
    const windowChords = options.chords.filter(
      (c) => c.endTime > options.lineStart! && c.startTime < options.lineEnd!
    );
    if (windowChords.length === chordSymbols.length) {
      derivedBeats = windowChords.map((seg) => {
        const clampedStart = Math.max(seg.startTime, options.lineStart!);
        const clampedEnd = Math.min(seg.endTime, options.lineEnd!);
        const rawBeats = Math.round((clampedEnd - clampedStart) / beatSec);
        return Math.max(1, Math.min(maxDots, rawBeats || 1));
      });
    }
  }

  const defaultBeatsPerChord =
    chordSymbols.length === 1
      ? beatsPerBar
      : chordSymbols.length === 2
        ? Math.max(1, Math.round(beatsPerBar / 2))
        : chordSymbols.length === 4 && beatsPerBar === 4
          ? 2
          : Math.max(1, Math.min(maxDots, Math.round(beatsPerBar / 2)));

  let beatCursor = 0;
  const slots: BarlineChordSlot[] = [];
  for (let i = 0; i < chordSymbols.length; i++) {
    const beats = derivedBeats ? derivedBeats[i] : defaultBeatsPerChord;
    const barIndex = Math.floor(beatCursor / beatsPerBar);
    const beatInBar = beatCursor % beatsPerBar;
    const startsBar = beatInBar === 0;
    beatCursor += beats;
    const endsBar = beatCursor % beatsPerBar === 0 || i === chordSymbols.length - 1;
    slots.push({
      chord: chordSymbols[i],
      beats,
      barIndex,
      startsBar,
      endsBar
    });
  }
  return slots;
}

/**
 * Formats a bracketed chord line into barline notation, e.g. `| [Am]·· [G]·· |`.
 * Leaves non-chord text intact when mixed lyrics are passed.
 */
export function formatLyricLineWithBarlines(
  line: string,
  options: BarlineFormatOptions = {}
): string {
  const trimmed = line.trim();
  if (!trimmed) return line;

  const chordMatches = Array.from(trimmed.matchAll(/\[([A-G][#b]?[^\]]*)\]/g));
  if (chordMatches.length === 0) return line;

  const strippedText = trimmed.replace(/\[([A-G][#b]?[^\]]*)\]/g, '').replace(/[|\s·]+/g, '');
  const chords = chordMatches.map((m) => m[1]);
  const slots = computeBarlineChordSlots(chords, options);

  // Chord-only line: render full barline representation `| [Am]·· [G]·· |`
  if (strippedText.length === 0) {
    const tokens: string[] = [];
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (slot.startsBar) tokens.push('|');
      const dots = '·'.repeat(Math.max(1, Math.min(4, slot.beats)));
      tokens.push(`[${slot.chord}]${dots}`);
      if (slot.endsBar) tokens.push('|');
    }
    return tokens.join(' ').replace(/\|\s+\|/g, '|');
  }

  // Mixed lyric + chord line: prepend subtle barlines on measure downbeats
  let slotIdx = 0;
  return line.replace(/\[([A-G][#b]?[^\]]*)\]/g, (fullMatch) => {
    const slot = slots[slotIdx++];
    if (!slot) return fullMatch;
    if (slot.startsBar && slotIdx > 1) {
      return `| ${fullMatch}`;
    }
    return fullMatch;
  });
}
