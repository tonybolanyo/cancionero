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
import { parseChordIntervals, resolveGuitarTuning } from '../lib/music/chordDiagrams';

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

export interface DictionaryPositionSelectionCriteria {
  tuning?: string;
  targetBaseFret?: number;
  targetLowestMidi?: number;
  targetCentroidMidi?: number;
  previousFrets?: number[];
}

function getPositionMidiStats(position: ChordPosition, openMidi: number[]) {
  const soundedMidi = position.frets
    .map((f, s) => (f >= 0 ? (openMidi[s] ?? 40) + f : -1))
    .filter(m => m >= 0);
  const lowestMidi = soundedMidi.length > 0 ? Math.min(...soundedMidi) : 40;
  const centroidMidi =
    soundedMidi.length > 0 ? soundedMidi.reduce((a, b) => a + b, 0) / soundedMidi.length : 55;
  const positive = position.frets.filter(f => f > 0);
  const effectiveBaseFret =
    position.baseFret >= 1
      ? position.baseFret
      : positive.length > 0 && Math.max(...positive) > 4
      ? Math.min(...positive)
      : 1;
  return { soundedMidi, lowestMidi, centroidMidi, effectiveBaseFret };
}

/**
 * Filters dictionary positions for slash chords so shapes with an incompatible lowest bass note
 * are not silently displayed when a specific inversion/bass is required.
 */
export function filterPositionsForChordBass(
  positions: ChordPosition[],
  chordName: string,
  tuningStr?: string
): ChordPosition[] {
  const { bassPc, hasExplicitBass } = parseChordIntervals(chordName);
  if (!hasExplicitBass) return positions;
  const { openMidi } = resolveGuitarTuning(tuningStr);
  return positions.filter(pos => {
    const { lowestMidi } = getPositionMidiStats(pos, openMidi);
    return ((lowestMidi % 12) + 12) % 12 === bassPc;
  });
}

/**
 * Selects the dictionary position index that best matches the chord's bass note / inversion
 * and target fretboard register / voice-leading context instead of defaulting blindly to index 0.
 */
export function getBestDictionaryPositionIndex(
  positions: ChordPosition[],
  chordName: string,
  criteria: DictionaryPositionSelectionCriteria = {}
): number {
  if (positions.length <= 1) return 0;

  const { openMidi } = resolveGuitarTuning(criteria.tuning);
  const { bassPc, hasExplicitBass } = parseChordIntervals(chordName);
  const hasRegisterCriteria = Boolean(
    (typeof criteria.targetBaseFret === 'number' && criteria.targetBaseFret > 1) ||
      typeof criteria.targetLowestMidi === 'number' ||
      typeof criteria.targetCentroidMidi === 'number' ||
      (criteria.previousFrets && criteria.previousFrets.length > 0)
  );

  if (!hasExplicitBass && !hasRegisterCriteria) {
    return 0;
  }

  const prevPositive = criteria.previousFrets ? criteria.previousFrets.filter(f => f > 0) : [];
  const prevFretCenter =
    prevPositive.length > 0
      ? prevPositive.reduce((a, b) => a + b, 0) / prevPositive.length
      : null;

  let bestIndex = 0;
  let bestScore = -Infinity;

  positions.forEach((pos, idx) => {
    const { lowestMidi, centroidMidi, effectiveBaseFret } = getPositionMidiStats(pos, openMidi);
    const lowestPc = ((lowestMidi % 12) + 12) % 12;

    let score = 0;
    if (hasExplicitBass) {
      score += lowestPc === bassPc ? 120 : -200;
    } else if (lowestPc === bassPc) {
      score += 6;
    }

    if (typeof criteria.targetBaseFret === 'number' && criteria.targetBaseFret > 1) {
      const diffFret = Math.abs(effectiveBaseFret - criteria.targetBaseFret);
      score += Math.max(-25, 36 - diffFret * 6.5);
    }

    if (typeof criteria.targetLowestMidi === 'number' && Number.isFinite(criteria.targetLowestMidi)) {
      const diffLow = Math.abs(lowestMidi - criteria.targetLowestMidi);
      score += Math.max(-22, 30 - diffLow * 4.5);
    }

    if (typeof criteria.targetCentroidMidi === 'number' && Number.isFinite(criteria.targetCentroidMidi)) {
      const diffCentroid = Math.abs(centroidMidi - criteria.targetCentroidMidi);
      score += Math.max(-24, 34 - diffCentroid * 4.8);
    }

    if (prevFretCenter !== null) {
      const posPositive = pos.frets.filter(f => f > 0);
      const posCenter =
        posPositive.length > 0 ? posPositive.reduce((a, b) => a + b, 0) / posPositive.length : 1;
      const fretDist = Math.abs(posCenter - prevFretCenter);
      score += Math.max(-10, 14 - fretDist * 2.2);
    }

    // Small tie-breaker favoring earlier canonical entries when register scores tie
    score -= idx * 0.25;

    if (score > bestScore) {
      bestScore = score;
      bestIndex = idx;
    }
  });

  return bestIndex;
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

  const normalized = entry.positions.map(pos => {
    const positive = pos.frets.filter(f => f > 0);
    const maxF = positive.length > 0 ? Math.max(...positive) : 1;
    const minF = positive.length > 0 ? Math.min(...positive) : 1;
    const normalizedBaseFret =
      pos.baseFret >= 1 ? pos.baseFret : maxF <= 4 ? 1 : minF;
    return normalizedBaseFret === pos.baseFret
      ? pos
      : { ...pos, baseFret: normalizedBaseFret };
  });

  // For slash chords (e.g. D/F#, C/E, G/B), only return dictionary positions whose bass note actually matches!
  return filterPositionsForChordBass(normalized, chordName);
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
