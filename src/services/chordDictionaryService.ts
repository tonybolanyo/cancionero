export interface ChordPosition {
  name: string;
  frets: number[];
  baseFret: number;
  barre: number | null;
  difficulty: 'easy' | 'medium' | 'hard';
  description: string;
}

export interface ChordEntry {
  positions: ChordPosition[];
}

export interface ChordDictionary {
  chords: Record<string, ChordEntry>;
  metadata: {
    version: string;
    lastUpdated: string;
    instrument: string;
    tuning: string;
    description: string;
  };
}

import { resolveAppUrl } from '../utils/appUrl';

let chordDictionary: ChordDictionary | null = null;
let loadingPromise: Promise<ChordDictionary> | null = null;

export function resetChordDictionaryCache(): void {
  chordDictionary = null;
  loadingPromise = null;
}

export async function loadChordDictionary(): Promise<ChordDictionary> {
  if (chordDictionary) {
    return chordDictionary;
  }

  if (loadingPromise) {
    return loadingPromise;
  }

  loadingPromise = (async () => {
    const response = await fetch(resolveAppUrl('data/chord-dictionary.json'));
    if (!response.ok) {
      throw new Error(
        `No se pudo cargar el diccionario de acordes (${response.status}${response.statusText ? ` ${response.statusText}` : ''})`
      );
    }

    const data: ChordDictionary = await response.json();
    if (!data || typeof data !== 'object' || !data.chords || typeof data.chords !== 'object' || Array.isArray(data.chords)) {
      throw new Error('El diccionario de acordes tiene un formato inválido.');
    }

    chordDictionary = data;
    return data;
  })().finally(() => {
    loadingPromise = null;
  });

  return loadingPromise;
}

const FLAT_TO_SHARP: Record<string, string> = {
  Db: 'C#',
  Eb: 'D#',
  Gb: 'F#',
  Ab: 'G#',
  Bb: 'A#',
  Cb: 'B',
  Fb: 'E',
  'E#': 'F',
  'B#': 'C'
};

const SUFFIX_ALIASES: Record<string, string> = {
  maj: '',
  major: '',
  min: 'm',
  minor: 'm',
  min7: 'm7',
  min9: 'm9',
  min6: 'm6',
  min13: 'm13',
  M7: 'maj7',
  M9: 'maj9',
  M13: 'maj13',
  mMaj7: 'minmaj7',
  'm(maj7)': 'minmaj7',
  '°': 'dim',
  '°7': 'dim7',
  'ø': 'm7b5',
  'ø7': 'm7b5',
  '+': 'aug',
  sus: 'sus4',
  add2: 'add9',
  madd2: 'madd9'
};

export function resolveDictionaryChordKey(
  chords: Record<string, ChordEntry>,
  chordName: string
): string | null {
  const cleaned = (chordName || '').trim();
  if (!cleaned) return null;
  if (chords[cleaned]) return cleaned;

  // Strip slash bass note if present so chord dictionary still matches the main chord shape
  const slashMatch = cleaned.match(/^(.+?)\/([A-G][#b]?)$/i);
  const baseChord = slashMatch ? slashMatch[1].trim() : cleaned;
  if (chords[baseChord]) return baseChord;

  const match = baseChord.match(/^([A-G][#b]?)(.*)$/i);
  if (!match) return null;

  const rawRoot = match[1].charAt(0).toUpperCase() + match[1].slice(1);
  const rawSuffix = match[2].trim();

  const rootCandidates = FLAT_TO_SHARP[rawRoot]
    ? [rawRoot, FLAT_TO_SHARP[rawRoot]]
    : [rawRoot];
  const suffixCandidates = SUFFIX_ALIASES[rawSuffix] !== undefined
    ? [rawSuffix, SUFFIX_ALIASES[rawSuffix]]
    : [rawSuffix];

  for (const r of rootCandidates) {
    for (const s of suffixCandidates) {
      const candidate = `${r}${s}`;
      if (chords[candidate]) return candidate;
    }
  }

  return null;
}

export function getChordPositions(chordName: string): ChordPosition[] {
  if (!chordDictionary) {
    console.warn('Chord dictionary not loaded. Call loadChordDictionary() first.');
    return [];
  }

  const key = resolveDictionaryChordKey(chordDictionary.chords, chordName);
  if (!key) {
    return [];
  }

  const entry = chordDictionary.chords[key];
  if (!entry) {
    return [];
  }

  return entry.positions.map(pos => {
    const positive = pos.frets.filter(f => f > 0);
    const maxF = positive.length > 0 ? Math.max(...positive) : 1;
    const minF = positive.length > 0 ? Math.min(...positive) : 1;
    const normalizedBaseFret =
      pos.baseFret >= 1 ? pos.baseFret : maxF <= 4 ? 1 : minF;
    return normalizedBaseFret === pos.baseFret
      ? pos
      : { ...pos, baseFret: normalizedBaseFret };
  });
}

export function getChordPosition(chordName: string, positionIndex: number): ChordPosition | null {
  const positions = getChordPositions(chordName);
  if (positionIndex < 0 || positionIndex >= positions.length) {
    return null;
  }
  return positions[positionIndex];
}

export function hasMultiplePositions(chordName: string): boolean {
  const positions = getChordPositions(chordName);
  return positions.length > 1;
}

export function getAllChords(): string[] {
  if (!chordDictionary) {
    return [];
  }
  return Object.keys(chordDictionary.chords);
}

export function getDifficultyColor(difficulty: 'easy' | 'medium' | 'hard'): string {
  switch (difficulty) {
    case 'easy':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'medium':
      return 'text-amber-600 dark:text-amber-400';
    case 'hard':
      return 'text-rose-600 dark:text-rose-400';
    default:
      return 'text-[var(--text-muted)]';
  }
}

export function getDifficultyLabel(difficulty: 'easy' | 'medium' | 'hard'): string {
  switch (difficulty) {
    case 'easy':
      return 'Fácil';
    case 'medium':
      return 'Medio';
    case 'hard':
      return 'Difícil';
    default:
      return 'Desconocido';
  }
}
