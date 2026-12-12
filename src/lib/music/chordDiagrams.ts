import { AccidentalPreference, transposeChord } from '../../utils/markdownParser';
import { parsePerformanceCueLine } from '../lyrics/performanceCues';
import { stripAllTabsFromLyrics } from './tabNotation';

export type InstrumentType = 'guitar' | 'ukulele' | 'piano';

export interface FrettedVoicing {
  chord: string;
  instrument: 'guitar' | 'ukulele';
  /** Fret number per string (-1 = muted X, 0 = open O, >0 = fret number) */
  frets: number[];
  /** Base fret shown at top of diagram (1 for open chords) */
  baseFret: number;
  /** Optional barre fret indicator */
  barre?: number;
  /** Exact MIDI note numbers for audio synthesis */
  midiNotes: number[];
  /** String labels from lowest to highest */
  stringNames: string[];
}

export interface PianoVoicing {
  chord: string;
  instrument: 'piano';
  /** Exact MIDI notes (e.g. C4=60, E4=64, G4=67) */
  midiNotes: number[];
  /** Pitch classes 0..11 present in chord */
  pitchClasses: number[];
  /** Optional bass pitch class */
  bassPitchClass: number;
  noteNames: string[];
}

export type ChordVoicing = FrettedVoicing | PianoVoicing;

export type ChordInversionType = 'root' | '1st' | '2nd' | '3rd' | 'slash';

export interface CapoSuggestion {
  capoFret: number;
  playedKey: string;
  openChordCount: number;
  totalUniqueChords: number;
  openChordRatio: number;
  chordMapping: Array<{ sounding: string; shape: string }>;
  summary: string;
}

export interface VoicingContextOptions {
  targetBaseFret?: number;
  targetLowestMidi?: number;
  targetCentroidMidi?: number;
  previousVoicing?: ChordVoicing;
  referenceKey?: string;
  preferFittedPosition?: boolean;
  explicitFrets?: number[];
  explicitBaseFret?: number;
  explicitBarre?: number;
}

export interface ChordVoicingCandidate {
  voicing: FrettedVoicing;
  positionName: string;
  inversionLabel?: string;
  score: number;
  baseFret: number;
  centroidMidi: number;
  lowestMidi: number;
}

export interface SavedChordVoicingOverride {
  frets: number[];
  baseFret: number;
  barre?: number;
  positionName?: string;
  chord?: string;
}

export interface AudioChordContextHint {
  chord: string;
  startTime?: number;
  endTime?: number;
  lowestMidi?: number;
  centroidMidi?: number;
  suggestedBaseFret?: number;
  inversion?: ChordInversionType;
}

export interface ResolvedChordVoicingEntry {
  soundingChord: string;
  shapeChord: string;
  voicing: ChordVoicing;
  positionLabel?: string;
  inversionLabel?: string;
  candidates?: ChordVoicingCandidate[];
}

const NOTE_TO_PC: Record<string, number> = {
  'C': 0, 'B#': 0,
  'C#': 1, 'Db': 1,
  'D': 2,
  'D#': 3, 'Eb': 3,
  'E': 4, 'Fb': 4,
  'F': 5, 'E#': 5,
  'F#': 6, 'Gb': 6,
  'G': 7,
  'G#': 8, 'Ab': 8,
  'A': 9,
  'A#': 10, 'Bb': 10,
  'B': 11, 'Cb': 11
};

const PC_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const PC_NAMES_FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const FLAT_PREF_ROOTS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb']);

export interface GuitarTuningSpec {
  id: string;
  label: string;
  openMidi: number[]; // 6 strings low-to-high
  stringNames: string[];
}

export const GUITAR_TUNINGS: GuitarTuningSpec[] = [
  { id: 'standard', label: 'Estándar (EADGBE)', openMidi: [40, 45, 50, 55, 59, 64], stringNames: ['E', 'A', 'D', 'G', 'B', 'e'] },
  { id: 'drop_d', label: 'Drop D (DADGBE)', openMidi: [38, 45, 50, 55, 59, 64], stringNames: ['D', 'A', 'D', 'G', 'B', 'e'] },
  { id: 'dadgad', label: 'DADGAD', openMidi: [38, 45, 50, 55, 57, 62], stringNames: ['D', 'A', 'D', 'G', 'A', 'd'] },
  { id: 'half_down', label: 'Medio tono abajo (Eb)', openMidi: [39, 44, 49, 54, 58, 63], stringNames: ['Eb', 'Ab', 'Db', 'Gb', 'Bb', 'eb'] },
  { id: 'open_g', label: 'Open G (DGDGBD)', openMidi: [38, 43, 50, 55, 59, 62], stringNames: ['D', 'G', 'D', 'G', 'B', 'd'] },
  { id: 'open_d', label: 'Open D (DADF#AD)', openMidi: [38, 45, 50, 54, 57, 62], stringNames: ['D', 'A', 'D', 'F#', 'A', 'd'] }
];

export const UKULELE_OPEN_MIDI = [67, 60, 64, 69]; // G4, C4, E4, A4
export const UKULELE_STRING_NAMES = ['G', 'C', 'E', 'A'];

export function resolveGuitarTuning(tuningStr?: string): GuitarTuningSpec {
  const lower = (tuningStr || '').toLowerCase();
  if (lower.includes('drop d')) return GUITAR_TUNINGS[1];
  if (lower.includes('dadgad')) return GUITAR_TUNINGS[2];
  if (lower.includes('medio tono') || lower.includes('eb ab') || lower.includes('half')) return GUITAR_TUNINGS[3];
  if (lower.includes('open g')) return GUITAR_TUNINGS[4];
  if (lower.includes('open d')) return GUITAR_TUNINGS[5];
  return GUITAR_TUNINGS[0];
}

export function parseChordIntervals(chordSymbol: string): {
  rootPc: number;
  bassPc: number;
  hasExplicitBass: boolean;
  intervals: number[];
  canonicalName: string;
} {
  const cleaned = (chordSymbol || 'C').trim();
  const slashMatch = cleaned.match(/^(.+?)\/([A-G][#b]?)$/i);
  const mainPart = slashMatch ? slashMatch[1].trim() : cleaned;
  const bassPart = slashMatch ? slashMatch[2].trim() : '';

  const match = mainPart.match(/^([A-G][#b]?)(.*)$/i);
  if (!match) {
    return { rootPc: 0, bassPc: 0, hasExplicitBass: false, intervals: [0, 4, 7], canonicalName: cleaned };
  }

  const rootName = match[1].charAt(0).toUpperCase() + match[1].slice(1);
  const rootPc = NOTE_TO_PC[rootName] ?? 0;
  const suffix = match[2].trim();

  let bassPc = rootPc;
  let hasExplicitBass = false;
  if (bassPart) {
    const bassName = bassPart.charAt(0).toUpperCase() + bassPart.slice(1);
    if (NOTE_TO_PC[bassName] !== undefined) {
      bassPc = NOTE_TO_PC[bassName];
      hasExplicitBass = bassPc !== rootPc;
    }
  }

  let intervals = [0, 4, 7];
  if (suffix === '' || suffix === 'maj' || suffix === 'major') intervals = [0, 4, 7];
  else if (suffix === 'm' || suffix === 'min' || suffix === 'minor') intervals = [0, 3, 7];
  else if (suffix === '5') intervals = [0, 7];
  else if (suffix === '7') intervals = [0, 4, 7, 10];
  else if (suffix === 'maj7' || suffix === 'M7') intervals = [0, 4, 7, 11];
  else if (suffix === 'm7' || suffix === 'min7') intervals = [0, 3, 7, 10];
  else if (suffix === 'mMaj7' || suffix === 'm(maj7)' || suffix === 'minmaj7') intervals = [0, 3, 7, 11];
  else if (suffix === 'sus2') intervals = [0, 2, 7];
  else if (suffix === 'sus4' || suffix === 'sus') intervals = [0, 5, 7];
  else if (suffix === '7sus4') intervals = [0, 5, 7, 10];
  else if (suffix === '9sus4') intervals = [0, 5, 7, 10, 14];
  else if (suffix === '7sus2') intervals = [0, 2, 7, 10];
  else if (suffix === 'dim' || suffix === '°') intervals = [0, 3, 6];
  else if (suffix === 'dim7' || suffix === '°7') intervals = [0, 3, 6, 9];
  else if (suffix === 'm7b5' || suffix === 'ø' || suffix === 'ø7') intervals = [0, 3, 6, 10];
  else if (suffix === 'aug' || suffix === '+') intervals = [0, 4, 8];
  else if (suffix === 'add9' || suffix === 'add2') intervals = [0, 4, 7, 14];
  else if (suffix === 'add11') intervals = [0, 4, 7, 17];
  else if (suffix === 'madd9' || suffix === 'madd2') intervals = [0, 3, 7, 14];
  else if (suffix === '6') intervals = [0, 4, 7, 9];
  else if (suffix === 'm6') intervals = [0, 3, 7, 9];
  else if (suffix === '6/9') intervals = [0, 4, 7, 9, 14];
  else if (suffix === 'm6/9') intervals = [0, 3, 7, 9, 14];
  else if (suffix === '9' || suffix === '7/9') intervals = [0, 4, 7, 10, 14];
  else if (suffix === 'm9') intervals = [0, 3, 7, 10, 14];
  else if (suffix === 'maj9' || suffix === 'M9') intervals = [0, 4, 7, 11, 14];
  else if (suffix === '7b9') intervals = [0, 4, 7, 10, 13];
  else if (suffix === '7#9') intervals = [0, 4, 7, 10, 15];
  else if (suffix === '7b5') intervals = [0, 4, 6, 10];
  else if (suffix === '7#5') intervals = [0, 4, 8, 10];
  else if (suffix === 'maj7#5') intervals = [0, 4, 8, 11];
  else if (suffix === '7#11') intervals = [0, 4, 7, 10, 18];
  else if (suffix === '9#11') intervals = [0, 4, 7, 10, 14, 18];
  else if (suffix === 'maj7#11') intervals = [0, 4, 7, 11, 18];
  else if (suffix === '7alt') intervals = [0, 4, 10, 13, 15, 18, 20];
  else if (suffix === '11') intervals = [0, 4, 7, 10, 17];
  else if (suffix === '13') intervals = [0, 4, 7, 10, 14, 21];
  else if (suffix === 'maj13' || suffix === 'M13') intervals = [0, 4, 7, 11, 14, 21];
  else if (suffix === 'm13') intervals = [0, 3, 7, 10, 14, 21];
  else if (suffix.startsWith('m')) intervals = [0, 3, 7];

  return { rootPc, bassPc, hasExplicitBass, intervals, canonicalName: cleaned };
}

/**
 * Curated canonical open & common guitar chord shapes in Standard EADGBE tuning
 * for best idiomatic fingerings.
 */
const STANDARD_GUITAR_VOICINGS: Record<string, { frets: number[]; barre?: number }> = {
  'C': { frets: [-1, 3, 2, 0, 1, 0] },
  'C7': { frets: [-1, 3, 2, 3, 1, 0] },
  'Cmaj7': { frets: [-1, 3, 2, 0, 0, 0] },
  'Cadd9': { frets: [-1, 3, 2, 0, 3, 0] },
  'C/E': { frets: [0, 3, 2, 0, 1, 0] },
  'C/G': { frets: [3, 3, 2, 0, 1, 0] },
  'C/B': { frets: [-1, 2, 2, 0, 1, 0] },
  'C/D': { frets: [-1, -1, 0, 0, 1, 0] },
  'C/A': { frets: [-1, 0, 2, 0, 1, 0] },
  'Cm': { frets: [-1, 3, 5, 5, 4, 3], barre: 3 },
  'Cm7': { frets: [-1, 3, 5, 3, 4, 3], barre: 3 },
  'D': { frets: [-1, -1, 0, 2, 3, 2] },
  'D7': { frets: [-1, -1, 0, 2, 1, 2] },
  'Dmaj7': { frets: [-1, -1, 0, 2, 2, 2] },
  'Dsus2': { frets: [-1, -1, 0, 2, 3, 0] },
  'Dsus4': { frets: [-1, -1, 0, 2, 3, 3] },
  'D/A': { frets: [-1, 0, 0, 2, 3, 2] },
  'D/B': { frets: [-1, 2, 0, 2, 3, 2] },
  'D/E': { frets: [0, 0, 0, 2, 3, 2] },
  'D/F#': { frets: [2, -1, 0, 2, 3, 2] },
  'Dm': { frets: [-1, -1, 0, 2, 3, 1] },
  'Dm7': { frets: [-1, -1, 0, 2, 1, 1] },
  'E': { frets: [0, 2, 2, 1, 0, 0] },
  'E7': { frets: [0, 2, 0, 1, 0, 0] },
  'Emaj7': { frets: [0, 2, 1, 1, 0, 0] },
  'Em': { frets: [0, 2, 2, 0, 0, 0] },
  'Em7': { frets: [0, 2, 2, 0, 3, 0] },
  'Em/G': { frets: [3, 2, 2, 0, 0, 0] },
  'Em/B': { frets: [-1, 2, 2, 0, 0, 0] },
  'Em/C': { frets: [-1, 3, 2, 0, 0, 0] },
  'Em/F#': { frets: [2, 2, 2, 0, 0, 0] },
  'F': { frets: [1, 3, 3, 2, 1, 1], barre: 1 },
  'Fmaj7': { frets: [-1, -1, 3, 2, 1, 0] },
  'F/A': { frets: [-1, 0, 3, 2, 1, 1] },
  'F/C': { frets: [-1, 3, 3, 2, 1, 1] },
  'F/D': { frets: [-1, -1, 0, 2, 1, 1] },
  'F/G': { frets: [3, -1, 3, 2, 1, 1] },
  'Fm': { frets: [1, 3, 3, 1, 1, 1], barre: 1 },
  'F#': { frets: [2, 4, 4, 3, 2, 2], barre: 2 },
  'F#m': { frets: [2, 4, 4, 2, 2, 2], barre: 2 },
  'F#7': { frets: [2, 4, 2, 3, 2, 2], barre: 2 },
  'G': { frets: [3, 2, 0, 0, 0, 3] },
  'G7': { frets: [3, 2, 0, 0, 0, 1] },
  'Gmaj7': { frets: [3, 2, 0, 0, 0, 2] },
  'Gsus4': { frets: [3, 3, 0, 0, 1, 3] },
  'G/A': { frets: [-1, 0, 0, 0, 0, 3] },
  'G/B': { frets: [-1, 2, 0, 0, 3, 3] },
  'G/C': { frets: [-1, 3, 0, 0, 0, 3] },
  'G/D': { frets: [-1, -1, 0, 0, 0, 3] },
  'G/E': { frets: [0, 2, 0, 0, 0, 3] },
  'G/F#': { frets: [2, 2, 0, 0, 0, 3] },
  'Gm': { frets: [3, 5, 5, 3, 3, 3], barre: 3 },
  'A': { frets: [-1, 0, 2, 2, 2, 0] },
  'A7': { frets: [-1, 0, 2, 0, 2, 0] },
  'Amaj7': { frets: [-1, 0, 2, 1, 2, 0] },
  'Asus2': { frets: [-1, 0, 2, 2, 0, 0] },
  'Asus4': { frets: [-1, 0, 2, 2, 3, 0] },
  'A/E': { frets: [0, 0, 2, 2, 2, 0] },
  'Am': { frets: [-1, 0, 2, 2, 1, 0] },
  'Am7': { frets: [-1, 0, 2, 0, 1, 0] },
  'Am/C': { frets: [-1, 3, 2, 2, 1, 0] },
  'Am/E': { frets: [0, 0, 2, 2, 1, 0] },
  'Am/F#': { frets: [2, 0, 2, 2, 1, 0] },
  'Am/G': { frets: [3, 0, 2, 2, 1, 0] },
  'B': { frets: [-1, 2, 4, 4, 4, 2], barre: 2 },
  'B7': { frets: [-1, 2, 1, 2, 0, 2] },
  'Bm': { frets: [-1, 2, 4, 4, 3, 2], barre: 2 },
  'Bm7': { frets: [-1, 2, 4, 2, 3, 2], barre: 2 },
  'Bm7b5': { frets: [-1, 2, 3, 2, 3, -1] },
  'Bm/D': { frets: [-1, -1, 0, 4, 3, 2] },
  'Bm/E': { frets: [0, 2, 4, 4, 3, 2], barre: 2 },
  'Bb': { frets: [-1, 1, 3, 3, 3, 1], barre: 1 },
  'Bbm': { frets: [-1, 1, 3, 3, 2, 1], barre: 1 },
  'Eb': { frets: [-1, -1, 1, 3, 4, 3] },
  'Ab': { frets: [4, 6, 6, 5, 4, 4], barre: 4 },
  'C#m': { frets: [-1, 4, 6, 6, 5, 4], barre: 4 },
  'G#m': { frets: [4, 6, 6, 4, 4, 4], barre: 4 }
};

const UKULELE_VOICINGS: Record<string, number[]> = {
  'C': [0, 0, 0, 3],
  'Cm': [0, 3, 3, 3],
  'C7': [0, 0, 0, 1],
  'Cmaj7': [0, 0, 0, 2],
  'D': [2, 2, 2, 0],
  'Dm': [2, 2, 1, 0],
  'D7': [2, 2, 2, 3],
  'E': [1, 4, 0, 2],
  'Em': [0, 4, 3, 2],
  'E7': [1, 2, 0, 2],
  'F': [2, 0, 1, 0],
  'Fm': [1, 0, 1, 3],
  'F7': [2, 3, 1, 0],
  'G': [0, 2, 3, 2],
  'Gm': [0, 2, 3, 1],
  'G7': [0, 2, 1, 2],
  'A': [2, 1, 0, 0],
  'Am': [2, 0, 0, 0],
  'A7': [0, 1, 0, 0],
  'Am7': [0, 0, 0, 0],
  'B': [4, 3, 2, 2],
  'Bm': [4, 2, 2, 2],
  'B7': [2, 3, 2, 2],
  'Bb': [3, 2, 1, 1]
};

interface PlayabilityEvaluation {
  playable: boolean;
  fingersNeeded: number;
  barreFret?: number;
}

/**
 * Checks physical playability of a fretted voicing (<= 4 fingers, valid barre geometry, <= 3 fret span).
 */
function evaluatePlayability(frets: number[]): PlayabilityEvaluation {
  const numStrings = frets.length;
  const pos = frets.filter(f => f > 0);
  if (pos.length === 0) {
    return { playable: true, fingersNeeded: 0 };
  }

  const minF = Math.min(...pos);
  const maxF = Math.max(...pos);
  if (maxF - minF > 3) {
    return { playable: false, fingersNeeded: 99 };
  }

  // Check if a barre at minF is physically possible
  const minIndices: number[] = [];
  for (let s = 0; s < numStrings; s++) {
    if (frets[s] === minF) minIndices.push(s);
  }
  const firstMin = minIndices[0];
  const lastMin = minIndices[minIndices.length - 1];
  const hasOpenAboveOrInBarre = frets.slice(firstMin).some(f => f === 0);
  const hasMuteInsideBarre = frets.slice(firstMin, lastMin + 1).some(f => f === -1);
  const canBarreAtMin = minIndices.length >= 2 && !hasOpenAboveOrInBarre && !hasMuteInsideBarre;

  if (pos.length <= 4) {
    // Only show a barre bar for <=4 fretted notes if it spans 4+ strings cleanly (e.g. partial 4-string barre)
    const shouldShowBarre = canBarreAtMin && lastMin - firstMin >= 3;
    if (shouldShowBarre && frets.slice(0, firstMin).some(f => f > 0)) {
      return { playable: false, fingersNeeded: 99 };
    }

    return {
      playable: true,
      fingersNeeded: shouldShowBarre ? 1 + pos.filter(f => f > minF).length : pos.length,
      barreFret: shouldShowBarre ? minF : undefined
    };
  }

  // More than 4 fretted strings requires a barre at minF
  if (!canBarreAtMin) {
    return { playable: false, fingersNeeded: 99 };
  }

  // Disallow inverted barres where lower strings are fretted above a barre
  if (frets.slice(0, firstMin).some(f => f > 0)) {
    return { playable: false, fingersNeeded: 99 };
  }

  const fingersAboveMin = pos.filter(f => f > minF).length;
  const totalFingers = 1 + fingersAboveMin;
  if (totalFingers > 4) {
    return { playable: false, fingersNeeded: totalFingers };
  }

  return {
    playable: true,
    fingersNeeded: totalFingers,
    barreFret: minF
  };
}

function hasActiveVoicingContext(options?: VoicingContextOptions): boolean {
  if (!options) return false;
  return Boolean(
    options.explicitFrets ||
      options.preferFittedPosition ||
      options.previousVoicing ||
      (typeof options.targetBaseFret === 'number' && options.targetBaseFret > 1) ||
      typeof options.targetLowestMidi === 'number' ||
      typeof options.targetCentroidMidi === 'number'
  );
}

function shouldAttenuateOpenBias(options?: VoicingContextOptions): boolean {
  if (!options) return false;
  return Boolean(
    options.preferFittedPosition ||
      (typeof options.targetBaseFret === 'number' && options.targetBaseFret > 1) ||
      (typeof options.targetLowestMidi === 'number' && options.targetLowestMidi > 51) ||
      (typeof options.targetCentroidMidi === 'number' && options.targetCentroidMidi > 59.5)
  );
}

export function describeVoicingInversion(
  chordSymbol: string,
  voicing: ChordVoicing,
  referenceKey?: string
): string | undefined {
  if (!voicing.midiNotes || voicing.midiNotes.length === 0) return undefined;
  const lowestMidi = Math.min(...voicing.midiNotes);
  const lowestPc = ((lowestMidi % 12) + 12) % 12;
  const { rootPc, intervals, hasExplicitBass, bassPc } = parseChordIntervals(chordSymbol);

  // If the chord was explicitly notated as a slash chord with another bass and we matched root instead
  const activeBassPc = hasExplicitBass ? lowestPc : bassPc;
  if (activeBassPc === rootPc && lowestPc === rootPc) {
    return undefined;
  }

  if (intervals.length >= 2 && lowestPc === (rootPc + intervals[1]) % 12) {
    return '1ª inversión';
  }
  if (intervals.length >= 3 && lowestPc === (rootPc + intervals[2]) % 12) {
    return '2ª inversión';
  }
  if (intervals.length >= 4 && lowestPc === (rootPc + intervals[3]) % 12) {
    return '3ª inversión';
  }
  const noteName = getPitchClassNoteName(lowestPc, chordSymbol, getChordAccidentalPreference(chordSymbol, referenceKey));
  return `Bajo en ${noteName}`;
}

export function formatFrettedPositionLabel(
  frets: number[],
  baseFret: number,
  barre?: number,
  inversionLabel?: string
): string {
  const positive = frets.filter(f => f > 0);
  const openCount = frets.filter(f => f === 0).length;
  const minPos = positive.length > 0 ? Math.min(...positive) : 1;
  const effectiveFret = baseFret > 1 ? baseFret : minPos;

  let baseLabel: string;
  if (baseFret <= 1 && openCount > 0) {
    baseLabel = barre ? `Cejilla · Traste ${barre}` : 'Abierta';
  } else if (barre) {
    baseLabel = `Cejilla · Traste ${barre}`;
  } else if (effectiveFret <= 1) {
    baseLabel = '1ª posición';
  } else {
    baseLabel = `Traste ${effectiveFret}`;
  }

  return inversionLabel ? `${baseLabel} · ${inversionLabel}` : baseLabel;
}

interface InternalCandidate {
  frets: number[];
  barre?: number;
  score: number;
  baseFret: number;
  lowestMidi: number;
  centroidMidi: number;
}

function collectFrettedCandidates(
  chordSymbol: string,
  openMidi: number[],
  stringNames: string[],
  instrument: 'guitar' | 'ukulele',
  options?: VoicingContextOptions,
  curatedStandardShape?: { frets: number[]; barre?: number }
): InternalCandidate[] {
  const { rootPc, bassPc, hasExplicitBass, intervals } = parseChordIntervals(chordSymbol);
  const targetPcs = new Set(intervals.map(iv => (rootPc + iv) % 12));
  const thirdPc = intervals.length >= 2 ? (rootPc + intervals[1]) % 12 : null;
  const fifthPc = intervals.length >= 3 ? (rootPc + intervals[2]) % 12 : null;
  const extensionPc = intervals.length >= 4 ? (rootPc + intervals[3]) % 12 : null;
  const numStrings = openMidi.length;
  const minRequiredStrings = numStrings >= 6 ? 4 : 3;
  const attenuateOpen = shouldAttenuateOpenBias(options);

  const prevFrets =
    options?.previousVoicing && options.previousVoicing.instrument === instrument
      ? options.previousVoicing.frets
      : null;
  const prevPositive = prevFrets ? prevFrets.filter(f => f > 0) : [];
  const prevFretCenter =
    prevPositive.length > 0
      ? prevPositive.reduce((a, b) => a + b, 0) / prevPositive.length
      : prevFrets
      ? 1
      : null;
  const prevMidi = options?.previousVoicing?.midiNotes ?? [];
  const prevMidiSet = new Set(prevMidi);
  const prevCentroid =
    prevMidi.length > 0 ? prevMidi.reduce((a, b) => a + b, 0) / prevMidi.length : null;

  const runSearch = (enforceBassAsLowest: boolean): InternalCandidate[] => {
    const candidates: InternalCandidate[] = [];
    const seenKeys = new Set<string>();

    const evaluateCandidate = (frets: number[]) => {
      const key = frets.join(',');
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      const play = evaluatePlayability(frets);
      if (!play.playable) return;

      const soundedMidi: number[] = [];
      const soundedStrings: number[] = [];
      for (let s = 0; s < numStrings; s++) {
        if (frets[s] >= 0) {
          soundedMidi.push(openMidi[s] + frets[s]);
          soundedStrings.push(s);
        }
      }
      if (soundedStrings.length < minRequiredStrings) return;

      const firstSounded = soundedStrings[0];
      const lastSounded = soundedStrings[soundedStrings.length - 1];
      const firstMidi = openMidi[firstSounded] + frets[firstSounded];
      const lowestMidi = Math.min(...soundedMidi);

      // Avoid pitch-crossover where a higher string sounds lower than the first sounded string on guitar
      if (instrument === 'guitar' && firstMidi > lowestMidi) return;

      const lowestPc = lowestMidi % 12;
      if (enforceBassAsLowest && lowestPc !== bassPc) return;

      // Count interior & trailing mutes
      let interiorMutes = 0;
      for (let s = firstSounded + 1; s < lastSounded; s++) {
        if (frets[s] === -1) {
          // On guitar, allow at most 1 damped A-string mute when low E string is fretted/sounded
          if (instrument === 'guitar' && s === 1 && firstSounded === 0 && interiorMutes === 0) {
            interiorMutes++;
          } else {
            return;
          }
        }
      }
      const trailingMutes = numStrings - 1 - lastSounded;
      if (trailingMutes > 1) return;

      // Evaluate covered chord tones
      const coveredChordPcs = new Set<number>();
      let includesBass = false;
      for (let s = 0; s < numStrings; s++) {
        if (frets[s] < 0) continue;
        const pc = (openMidi[s] + frets[s]) % 12;
        if (pc === bassPc) includesBass = true;
        if (targetPcs.has(pc)) {
          // If this is a slash chord whose bass is not a chord tone, don't count bass string toward chord tones
          if (!(s === firstSounded && hasExplicitBass && !targetPcs.has(bassPc))) {
            coveredChordPcs.add(pc);
          }
        }
      }

      const pos = frets.filter(f => f > 0);
      const minF = pos.length > 0 ? Math.min(...pos) : 0;
      const maxF = pos.length > 0 ? Math.max(...pos) : 0;
      const openCount = frets.filter(f => f === 0).length;
      const baseFret = maxF <= 4 ? 1 : minF;
      const centroidMidi = soundedMidi.reduce((a, b) => a + b, 0) / soundedMidi.length;

      let score = 0;
      score += coveredChordPcs.size * 26;
      if (!coveredChordPcs.has(rootPc)) score -= 65;
      if (thirdPc !== null && !coveredChordPcs.has(thirdPc)) score -= 42;
      if (extensionPc !== null && !coveredChordPcs.has(extensionPc)) score -= 32;
      if (fifthPc !== null && !coveredChordPcs.has(fifthPc)) score -= 12;

      if (hasExplicitBass && lowestPc === bassPc) score += 50;
      else if (includesBass) score += 12;

      score += soundedStrings.length * (attenuateOpen ? 2.8 : 6);
      score += openCount * (attenuateOpen ? 0.6 : 4.5);
      score -= interiorMutes * 14;
      score -= trailingMutes * (attenuateOpen ? 5 : 10);
      score -= minF * (attenuateOpen ? 0.35 : 3.0);
      score -= (maxF - minF) * 0.8;
      score -= play.fingersNeeded * 1.2;
      if (play.barreFret !== undefined) score -= attenuateOpen ? 1.5 : 3;

      // Low-register clarity penalty for adjacent minor/major 2nd or unison on the lowest two strings
      if (instrument === 'guitar' && frets[0] >= 0 && frets[1] >= 0) {
        const lowGap = (openMidi[1] + frets[1]) - (openMidi[0] + frets[0]);
        if (lowGap === 0) score -= 16;
        else if (lowGap === 1) score -= 20;
        else if (lowGap === 2) score -= 8;
      }

      // Context-aware register, inversion & voice-leading scoring
      if (options) {
        if (typeof options.targetLowestMidi === 'number' && Number.isFinite(options.targetLowestMidi)) {
          const diffLow = Math.abs(lowestMidi - options.targetLowestMidi);
          score += Math.max(-24, 34 - diffLow * 5.2);
          if (lowestPc === bassPc && diffLow <= 2.5) {
            score += 10;
          }
        }

        if (typeof options.targetCentroidMidi === 'number' && Number.isFinite(options.targetCentroidMidi)) {
          const diffCentroid = Math.abs(centroidMidi - options.targetCentroidMidi);
          score += Math.max(-28, 42 - diffCentroid * 5.0);
        }

        if (typeof options.targetBaseFret === 'number' && options.targetBaseFret > 1) {
          const diffFret = Math.abs(baseFret - options.targetBaseFret);
          score += Math.max(-26, 38 - diffFret * 5.8);
          if (baseFret <= 1 && options.targetBaseFret >= 4) {
            score -= 18;
          }
        }

        if (prevCentroid !== null) {
          const centroidDist = Math.abs(centroidMidi - prevCentroid);
          score += Math.max(-10, 14 - centroidDist * 1.8);
        }

        if (prevFretCenter !== null) {
          const candCenter = pos.length > 0 ? pos.reduce((a, b) => a + b, 0) / pos.length : 1;
          const fretDist = Math.abs(candCenter - prevFretCenter);
          score += Math.max(-12, 16 - fretDist * 2.4);
        }

        if (prevMidiSet.size > 0) {
          let sharedMidi = 0;
          for (const m of soundedMidi) {
            if (prevMidiSet.has(m)) sharedMidi++;
          }
          score += Math.min(12, sharedMidi * 3);
        }
      }

      candidates.push({
        frets: [...frets],
        barre: play.barreFret,
        score,
        baseFret,
        lowestMidi,
        centroidMidi
      });
    };

    const searchWindow = (minPos: number, maxPos: number) => {
      const frets = new Array<number>(numStrings).fill(-1);

      const backtrack = (
        s: number,
        hasSounded: boolean,
        hasBassNote: boolean,
        minFSoFar: number,
        maxFSoFar: number,
        interiorMutes: number
      ) => {
        if (s === numStrings) {
          if (hasSounded && (!enforceBassAsLowest || hasBassNote)) {
            evaluateCandidate(frets);
          }
          return;
        }

        const openPc = openMidi[s] % 12;
        const candidateFrets: number[] = [];
        if (minPos <= 3) candidateFrets.push(0);
        const startF = minPos === 0 ? 1 : minPos;
        for (let f = startF; f <= maxPos; f++) {
          candidateFrets.push(f);
        }

        // Option 1: sounded frets on string s
        for (const f of candidateFrets) {
          const pc = (openPc + f) % 12;
          if (!hasSounded) {
            if (enforceBassAsLowest && instrument === 'guitar' && pc !== bassPc) continue;
            if (!targetPcs.has(pc) && pc !== bassPc) continue;
          } else {
            if (!targetPcs.has(pc)) continue;
          }

          const nextMinF = f > 0 ? Math.min(minFSoFar, f) : minFSoFar;
          const nextMaxF = f > 0 ? Math.max(maxFSoFar, f) : maxFSoFar;
          if (nextMaxF > 0 && nextMinF < 99 && nextMaxF - nextMinF > 3) continue;

          frets[s] = f;
          backtrack(
            s + 1,
            true,
            hasBassNote || pc === bassPc,
            nextMinF,
            nextMaxF,
            interiorMutes
          );
          frets[s] = -1;
        }

        // Option 2: muted string (-1)
        const canMuteLeading = !hasSounded && (numStrings - 1 - s) >= minRequiredStrings;
        const canMuteInteriorA = hasSounded && instrument === 'guitar' && s === 1 && interiorMutes === 0;
        const canMuteTrailingLast = hasSounded && s === numStrings - 1;
        if (canMuteLeading || canMuteInteriorA || canMuteTrailingLast) {
          frets[s] = -1;
          backtrack(
            s + 1,
            hasSounded,
            hasBassNote,
            minFSoFar,
            maxFSoFar,
            hasSounded && s < numStrings - 1 ? interiorMutes + 1 : interiorMutes
          );
        }
      };

      backtrack(0, false, false, 99, 0, 0);
    };

    if (curatedStandardShape && curatedStandardShape.frets.length === numStrings) {
      evaluateCandidate(curatedStandardShape.frets);
    }

    searchWindow(0, 4);
    const maxStartFret = hasActiveVoicingContext(options) ? 11 : 9;
    for (let startFret = 1; startFret <= maxStartFret; startFret++) {
      searchWindow(startFret, startFret + 3);
    }

    candidates.sort((a, b) => b.score - a.score);
    return candidates;
  };

  // On guitar: when register/centroid target is active and NOT an explicit slash chord,
  // try strict root-bass first, and also consider non-root-bass inversions if register strongly asks for mid-neck shapes
  const strictBass = instrument === 'guitar' || hasExplicitBass;
  let results = runSearch(strictBass);

  if (!hasExplicitBass && hasActiveVoicingContext(options) && instrument === 'guitar') {
    const relaxed = runSearch(false);
    const seen = new Set(results.map(r => r.frets.join(',')));
    for (const r of relaxed) {
      if (!seen.has(r.frets.join(','))) {
        seen.add(r.frets.join(','));
        results.push(r);
      }
    }
    results.sort((a, b) => b.score - a.score);
  } else if (results.length === 0 && strictBass) {
    results = runSearch(false);
  }

  return results;
}

/**
 * Exact backtracking fretted voicing solver that works for ANY tuning (Drop D, DADGAD, Open G, etc.)
 * and ANY chord symbol (including slash chords with non-chord-tone basses such as G/E or F/D).
 */
function solveFrettedVoicing(
  chordSymbol: string,
  openMidi: number[],
  stringNames: string[],
  instrument: 'guitar' | 'ukulele',
  options?: VoicingContextOptions,
  curatedStandardShape?: { frets: number[]; barre?: number }
): FrettedVoicing {
  const candidates = collectFrettedCandidates(
    chordSymbol,
    openMidi,
    stringNames,
    instrument,
    options,
    curatedStandardShape
  );
  const result = candidates[0] ?? null;
  const numStrings = openMidi.length;
  const chosenFrets = result?.frets ?? new Array(numStrings).fill(-1);

  const positiveFrets = chosenFrets.filter(f => f > 0);
  const minPos = positiveFrets.length > 0 ? Math.min(...positiveFrets) : 1;
  const maxPos = positiveFrets.length > 0 ? Math.max(...positiveFrets) : 1;
  const baseFret = maxPos <= 4 ? 1 : minPos;

  const midiNotes: number[] = [];
  for (let s = 0; s < numStrings; s++) {
    if (chosenFrets[s] >= 0) {
      midiNotes.push(openMidi[s] + chosenFrets[s]);
    }
  }

  return {
    chord: chordSymbol,
    instrument,
    frets: chosenFrets,
    baseFret,
    barre: result?.barre,
    midiNotes,
    stringNames
  };
}

const ENHARMONIC_PAIRS: Record<string, string> = {
  'Db': 'C#', 'C#': 'Db',
  'Eb': 'D#', 'D#': 'Eb',
  'Gb': 'F#', 'F#': 'Gb',
  'Ab': 'G#', 'G#': 'Ab',
  'Bb': 'A#', 'A#': 'Bb'
};

function findCuratedVoicing<T>(
  table: Record<string, T>,
  chord: string
): T | undefined {
  const clean = chord.trim();
  if (table[clean]) return table[clean];

  const slashMatch = clean.match(/^(.+?)\/([A-G][#b]?)$/i);
  const mainPart = slashMatch ? slashMatch[1].trim() : clean;
  const bassPart = slashMatch ? slashMatch[2].trim() : '';

  const m = mainPart.match(/^([A-G][#b]?)(.*)$/i);
  if (!m) return undefined;

  const root = m[1].charAt(0).toUpperCase() + m[1].slice(1);
  const suffix = m[2];
  const rootVariants = ENHARMONIC_PAIRS[root] ? [root, ENHARMONIC_PAIRS[root]] : [root];

  let bassVariants = [''];
  if (bassPart) {
    const normBass = bassPart.charAt(0).toUpperCase() + bassPart.slice(1);
    bassVariants = ENHARMONIC_PAIRS[normBass] ? [normBass, ENHARMONIC_PAIRS[normBass]] : [normBass];
  }

  for (const r of rootVariants) {
    for (const b of bassVariants) {
      const candidate = b ? `${r}${suffix}/${b}` : `${r}${suffix}`;
      if (table[candidate]) return table[candidate];
    }
  }
  return undefined;
}

export function buildFrettedVoicingFromFrets(
  chordSymbol: string,
  frets: number[],
  tuningStr?: string,
  instrument: 'guitar' | 'ukulele' = 'guitar',
  explicitBaseFret?: number,
  explicitBarre?: number
): FrettedVoicing {
  const openMidi = instrument === 'ukulele' ? UKULELE_OPEN_MIDI : resolveGuitarTuning(tuningStr).openMidi;
  const stringNames = instrument === 'ukulele' ? UKULELE_STRING_NAMES : resolveGuitarTuning(tuningStr).stringNames;
  const positive = frets.filter(f => f > 0);
  const minF = positive.length > 0 ? Math.min(...positive) : 1;
  const maxF = positive.length > 0 ? Math.max(...positive) : 1;
  const baseFret =
    typeof explicitBaseFret === 'number' && explicitBaseFret >= 1
      ? explicitBaseFret
      : maxF <= 4
      ? 1
      : minF;
  const midiNotes = frets
    .map((f, s) => (f >= 0 ? (openMidi[s] ?? 40) + f : -1))
    .filter(n => n >= 0);

  return {
    chord: chordSymbol.trim(),
    instrument,
    frets: [...frets],
    baseFret,
    barre: explicitBarre,
    midiNotes,
    stringNames
  };
}

export function getGuitarVoicing(
  chordSymbol: string,
  tuningStr?: string,
  options?: VoicingContextOptions
): FrettedVoicing {
  const tuning = resolveGuitarTuning(tuningStr);
  const clean = chordSymbol.trim();

  if (options?.explicitFrets && options.explicitFrets.length === tuning.openMidi.length) {
    return buildFrettedVoicingFromFrets(
      clean,
      options.explicitFrets,
      tuningStr,
      'guitar',
      options.explicitBaseFret,
      options.explicitBarre
    );
  }

  const direct = tuning.id === 'standard' ? findCuratedVoicing(STANDARD_GUITAR_VOICINGS, clean) : undefined;
  const hasContext = hasActiveVoicingContext(options);

  if (!hasContext && direct) {
    const positive = direct.frets.filter(f => f > 0);
    const maxF = positive.length > 0 ? Math.max(...positive) : 1;
    const minF = positive.length > 0 ? Math.min(...positive) : 1;
    const baseFret = maxF <= 4 ? 1 : minF;
    const midiNotes = direct.frets
      .map((f, s) => (f >= 0 ? tuning.openMidi[s] + f : -1))
      .filter(n => n >= 0);

    return {
      chord: clean,
      instrument: 'guitar',
      frets: direct.frets,
      baseFret,
      barre: direct.barre,
      midiNotes,
      stringNames: tuning.stringNames
    };
  }

  return solveFrettedVoicing(clean, tuning.openMidi, tuning.stringNames, 'guitar', options, direct);
}

export function getGuitarVoicingCandidates(
  chordSymbol: string,
  tuningStr?: string,
  options?: VoicingContextOptions,
  limit: number = 6
): ChordVoicingCandidate[] {
  const tuning = resolveGuitarTuning(tuningStr);
  const clean = chordSymbol.trim();
  const direct = tuning.id === 'standard' ? findCuratedVoicing(STANDARD_GUITAR_VOICINGS, clean) : undefined;

  const raw = collectFrettedCandidates(clean, tuning.openMidi, tuning.stringNames, 'guitar', options, direct);
  const picked: ChordVoicingCandidate[] = [];
  const usedFretRegions = new Set<string>();

  for (const item of raw) {
    const voicing = buildFrettedVoicingFromFrets(
      clean,
      item.frets,
      tuningStr,
      'guitar',
      item.baseFret,
      item.barre
    );
    const invLabel = describeVoicingInversion(clean, voicing, options?.referenceKey);
    const regionKey = `${item.baseFret <= 1 ? '1' : Math.floor((item.baseFret - 1) / 3)}:${invLabel ?? 'root'}`;

    if (picked.length === 0 || !usedFretRegions.has(regionKey)) {
      usedFretRegions.add(regionKey);
      picked.push({
        voicing,
        positionName: formatFrettedPositionLabel(item.frets, item.baseFret, item.barre, invLabel),
        inversionLabel: invLabel,
        score: item.score,
        baseFret: item.baseFret,
        centroidMidi: item.centroidMidi,
        lowestMidi: item.lowestMidi
      });
    }
    if (picked.length >= limit) break;
  }

  return picked;
}

export function getUkuleleVoicing(chordSymbol: string, options?: VoicingContextOptions): FrettedVoicing {
  const clean = chordSymbol.trim();
  const direct = findCuratedVoicing(UKULELE_VOICINGS, clean);
  if (direct && !hasActiveVoicingContext(options)) {
    const maxF = Math.max(...direct);
    const minF = Math.min(...direct.filter(f => f > 0), 1);
    const baseFret = maxF <= 4 ? 1 : minF;
    const midiNotes = direct.map((f, s) => UKULELE_OPEN_MIDI[s] + f);
    return {
      chord: clean,
      instrument: 'ukulele',
      frets: direct,
      baseFret,
      midiNotes,
      stringNames: UKULELE_STRING_NAMES
    };
  }
  return solveFrettedVoicing(
    clean,
    UKULELE_OPEN_MIDI,
    UKULELE_STRING_NAMES,
    'ukulele',
    options,
    direct ? { frets: direct } : undefined
  );
}

export function getPianoVoicing(
  chordSymbol: string,
  options?: VoicingContextOptions
): PianoVoicing {
  const { rootPc, bassPc, intervals } = parseChordIntervals(chordSymbol);
  const pitchClasses = Array.from(new Set(intervals.map(iv => (rootPc + iv) % 12)));

  if (!hasActiveVoicingContext(options)) {
    const baseOctave = 60; // C4
    const chordMidi = intervals.map(iv => baseOctave + rootPc + iv);
    const bassMidi = 48 + bassPc; // C3 bass octave
    const midiNotes = [bassMidi, ...chordMidi];
    const noteNames = pitchClasses.map(pc => PC_NAMES[pc]);

    return {
      chord: chordSymbol.trim(),
      instrument: 'piano',
      midiNotes,
      pitchClasses,
      bassPitchClass: bassPc,
      noteNames
    };
  }

  // Choose octave for bass note matching targetLowestMidi (clamped to readable piano bass C2..B3)
  let bassMidi = 48 + bassPc;
  if (typeof options?.targetLowestMidi === 'number' && Number.isFinite(options.targetLowestMidi)) {
    const candidates = [36 + bassPc, 48 + bassPc, 60 + bassPc].filter(m => m >= 36 && m <= 67);
    bassMidi = candidates.reduce((best, cur) =>
      Math.abs(cur - options.targetLowestMidi!) < Math.abs(best - options.targetLowestMidi!) ? cur : best
    , bassMidi);
  }

  // Generate close-position upper voicings across pitch-class rotations to minimize hand jump / match centroid
  const targetCenter =
    typeof options?.targetCentroidMidi === 'number' && Number.isFinite(options.targetCentroidMidi)
      ? Math.max(60, Math.min(79, options.targetCentroidMidi))
      : options?.previousVoicing?.midiNotes?.length
      ? options.previousVoicing.midiNotes.slice(1).reduce((a, b) => a + b, 0) /
        Math.max(1, options.previousVoicing.midiNotes.length - 1)
      : 66;

  const uniqueRhPcs = pitchClasses.length > 0 ? pitchClasses : [rootPc];
  let bestUpper: number[] = intervals.map(iv => 60 + rootPc + iv);
  let bestDist = Infinity;

  for (let startIdx = 0; startIdx < uniqueRhPcs.length; startIdx++) {
    for (const octaveBase of [48, 60, 72]) {
      const notes: number[] = [];
      let prev = octaveBase + uniqueRhPcs[startIdx] - 1;
      for (let i = 0; i < uniqueRhPcs.length; i++) {
        const pc = uniqueRhPcs[(startIdx + i) % uniqueRhPcs.length];
        let note = octaveBase + pc;
        while (note <= prev) note += 12;
        notes.push(note);
        prev = note;
      }
      if (notes[0] <= bassMidi + 2) continue;
      if (notes[notes.length - 1] > 83 || notes[0] < 55) continue;

      const mean = notes.reduce((a, b) => a + b, 0) / notes.length;
      let penalty = Math.abs(mean - targetCenter);
      if (options?.previousVoicing?.midiNotes?.length) {
        const prevUpper = options.previousVoicing.midiNotes.slice(1);
        const prevSet = new Set(prevUpper);
        const common = notes.filter(n => prevSet.has(n)).length;
        penalty -= common * 1.5;
      }
      if (penalty < bestDist) {
        bestDist = penalty;
        bestUpper = notes;
      }
    }
  }

  const midiNotes = [bassMidi, ...bestUpper];
  const noteNames = pitchClasses.map(pc => PC_NAMES[pc]);

  return {
    chord: chordSymbol.trim(),
    instrument: 'piano',
    midiNotes,
    pitchClasses,
    bassPitchClass: bassPc,
    noteNames
  };
}

export function getChordVoicing(
  chordSymbol: string,
  instrument: InstrumentType,
  tuning?: string,
  options?: VoicingContextOptions
): ChordVoicing {
  if (instrument === 'piano') return getPianoVoicing(chordSymbol, options);
  if (instrument === 'ukulele') return getUkuleleVoicing(chordSymbol, options);
  return getGuitarVoicing(chordSymbol, tuning, options);
}

/**
 * Resolves fitted chord voicings and inversion/position labels for an entire song sequence
 * using detected audio register hints (lowestMidi, centroidMidi, suggestedBaseFret),
 * saved manual overrides, capo transposition, and progression voice-leading.
 */
export function resolveSongChordVoicings(
  uniqueSoundingChords: string[],
  params: {
    instrument: InstrumentType;
    tuning?: string;
    capoFret?: number;
    semitones?: number;
    accidentalPreference?: AccidentalPreference;
    referenceKey?: string;
    audioAnalysisChords?: AudioChordContextHint[];
    savedVoicings?: Record<string, SavedChordVoicingOverride>;
  }
): {
  bySoundingChord: Record<string, ChordVoicing>;
  entries: Record<string, ResolvedChordVoicingEntry>;
} {
  const {
    instrument,
    tuning,
    capoFret = 0,
    semitones = 0,
    accidentalPreference = 'sharps',
    referenceKey,
    audioAnalysisChords = [],
    savedVoicings
  } = params;

  const tuningSpec = resolveGuitarTuning(tuning);

  // Aggregate audio register context per sounding chord (transposed by `semitones` if song is transposed)
  const hintMap = new Map<
    string,
    {
      lowestMidiSum: number;
      lowestWeight: number;
      centroidSum: number;
      centroidWeight: number;
      fretSum: number;
      fretWeight: number;
    }
  >();

  for (const seg of audioAnalysisChords) {
    if (!seg.chord || seg.chord === 'N.C.') continue;
    const dur =
      typeof seg.endTime === 'number' && typeof seg.startTime === 'number'
        ? Math.max(0.2, seg.endTime - seg.startTime)
        : 1;
    const transposedSegChord =
      semitones !== 0 ? transposeChord(seg.chord, semitones, accidentalPreference) : seg.chord;
    const key = transposedSegChord.trim();

    let acc = hintMap.get(key);
    if (!acc) {
      acc = {
        lowestMidiSum: 0,
        lowestWeight: 0,
        centroidSum: 0,
        centroidWeight: 0,
        fretSum: 0,
        fretWeight: 0
      };
      hintMap.set(key, acc);
    }

    if (typeof seg.lowestMidi === 'number' && Number.isFinite(seg.lowestMidi)) {
      acc.lowestMidiSum += (seg.lowestMidi + semitones) * dur;
      acc.lowestWeight += dur;
    }
    if (typeof seg.centroidMidi === 'number' && Number.isFinite(seg.centroidMidi)) {
      acc.centroidSum += (seg.centroidMidi + semitones) * dur;
      acc.centroidWeight += dur;
    }
    if (typeof seg.suggestedBaseFret === 'number' && Number.isFinite(seg.suggestedBaseFret)) {
      acc.fretSum += seg.suggestedBaseFret * dur;
      acc.fretWeight += dur;
    }
  }

  const hasAnySongAudioHints = hintMap.size > 0;
  const bySoundingChord: Record<string, ChordVoicing> = {};
  const entries: Record<string, ResolvedChordVoicingEntry> = {};
  let previousVoicing: ChordVoicing | undefined;

  for (const soundingChord of uniqueSoundingChords) {
    const shapeChord =
      capoFret > 0 && instrument !== 'piano'
        ? chordShapeWithCapo(soundingChord, capoFret, accidentalPreference)
        : soundingChord;

    const saved =
      instrument === 'guitar'
        ? savedVoicings?.[soundingChord] ?? savedVoicings?.[shapeChord]
        : undefined;

    if (
      saved &&
      Array.isArray(saved.frets) &&
      saved.frets.length === tuningSpec.openMidi.length &&
      (!saved.chord || saved.chord === shapeChord || saved.chord === soundingChord)
    ) {
      const voicing = buildFrettedVoicingFromFrets(
        shapeChord,
        saved.frets,
        tuning,
        'guitar',
        saved.baseFret,
        saved.barre
      );
      const invLabel = describeVoicingInversion(shapeChord, voicing, referenceKey);
      const posLabel =
        saved.positionName ||
        formatFrettedPositionLabel(voicing.frets, voicing.baseFret, voicing.barre, invLabel);
      const candidates = getGuitarVoicingCandidates(shapeChord, tuning, { referenceKey, preferFittedPosition: true });

      bySoundingChord[soundingChord] = voicing;
      entries[soundingChord] = {
        soundingChord,
        shapeChord,
        voicing,
        positionLabel: posLabel,
        inversionLabel: invLabel,
        candidates
      };
      previousVoicing = voicing;
      continue;
    }

    const agg = hintMap.get(soundingChord.trim());
    const capoShift = capoFret > 0 && instrument !== 'piano' ? capoFret : 0;
    const targetLowestMidi =
      agg && agg.lowestWeight > 0 ? agg.lowestMidiSum / agg.lowestWeight - capoShift : undefined;
    const targetCentroidMidi =
      agg && agg.centroidWeight > 0 ? agg.centroidSum / agg.centroidWeight - capoShift : undefined;
    const rawTargetFret =
      agg && agg.fretWeight > 0 ? Math.round(agg.fretSum / agg.fretWeight) - capoShift : undefined;
    const targetBaseFret =
      rawTargetFret !== undefined ? Math.max(1, Math.min(12, rawTargetFret)) : undefined;

    const prevBaseFret =
      previousVoicing && previousVoicing.instrument !== 'piano' ? previousVoicing.baseFret : 1;
    const useVoiceLeading =
      Boolean(agg) || (hasAnySongAudioHints && prevBaseFret >= 3) || capoShift > 0;

    const context: VoicingContextOptions | undefined =
      agg || useVoiceLeading
        ? {
            targetLowestMidi,
            targetCentroidMidi,
            targetBaseFret,
            previousVoicing: useVoiceLeading ? previousVoicing : undefined,
            referenceKey,
            preferFittedPosition: Boolean(
              (targetBaseFret && targetBaseFret > 1) ||
                (targetCentroidMidi && targetCentroidMidi > 59.5) ||
                (targetLowestMidi && targetLowestMidi > 51)
            )
          }
        : undefined;

    const voicing = getChordVoicing(shapeChord, instrument, tuning, context);
    let positionLabel: string | undefined;
    let inversionLabel: string | undefined;
    let candidates: ChordVoicingCandidate[] | undefined;

    if (voicing.instrument !== 'piano') {
      inversionLabel = describeVoicingInversion(shapeChord, voicing, referenceKey);
      if (
        voicing.baseFret > 1 ||
        inversionLabel ||
        agg ||
        instrument === 'guitar'
      ) {
        positionLabel = formatFrettedPositionLabel(
          voicing.frets,
          voicing.baseFret,
          voicing.barre,
          inversionLabel
        );
      }
      if (instrument === 'guitar') {
        candidates = getGuitarVoicingCandidates(shapeChord, tuning, context ?? { referenceKey });
        // Guarantee current resolved voicing is at index 0 of candidates if identical or first
        const curKey = voicing.frets.join(',');
        const existingIdx = candidates.findIndex(c => c.voicing.frets.join(',') === curKey);
        if (existingIdx > 0) {
          const [matched] = candidates.splice(existingIdx, 1);
          candidates.unshift(matched);
        } else if (existingIdx < 0) {
          candidates.unshift({
            voicing,
            positionName: positionLabel || formatFrettedPositionLabel(voicing.frets, voicing.baseFret, voicing.barre, inversionLabel),
            inversionLabel,
            score: 100,
            baseFret: voicing.baseFret,
            centroidMidi: voicing.midiNotes.length > 0 ? voicing.midiNotes.reduce((a, b) => a + b, 0) / voicing.midiNotes.length : 55,
            lowestMidi: voicing.midiNotes.length > 0 ? Math.min(...voicing.midiNotes) : 45
          });
        }
      }
    } else {
      inversionLabel = describeVoicingInversion(shapeChord, voicing, referenceKey);
      if (inversionLabel) {
        positionLabel = inversionLabel;
      }
    }

    bySoundingChord[soundingChord] = voicing;
    entries[soundingChord] = {
      soundingChord,
      shapeChord,
      voicing,
      positionLabel,
      inversionLabel,
      candidates
    };
    previousVoicing = voicing;
  }

  return { bySoundingChord, entries };
}

/**
 * Extracts unique ordered chord symbols from lyrics markdown [Am] [G7]...
 */
export function extractUniqueChordsFromLyrics(lyrics: string): string[] {
  if (!lyrics) return [];
  const withoutTabs = stripAllTabsFromLyrics(lyrics);
  const filteredLyrics = withoutTabs
    .split('\n')
    .filter((line) => !parsePerformanceCueLine(line))
    .join('\n');
  const matches = filteredLyrics.match(/\[([A-G][#b]?[^\]]*)\]/g);
  if (!matches) return [];
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const token of matches) {
    const chord = token.slice(1, -1).trim();
    if (chord && !seen.has(chord)) {
      seen.add(chord);
      ordered.push(chord);
    }
  }
  return ordered;
}

const OPEN_FRIENDLY_CHORDS = new Set([
  'C', 'G', 'D', 'A', 'E', 'Am', 'Em', 'Dm',
  'C7', 'G7', 'D7', 'A7', 'E7', 'Am7', 'Em7', 'Dm7',
  'Cmaj7', 'Fmaj7', 'G6', 'Asus2', 'Asus4', 'Dsus2', 'Dsus4', 'Cadd9', 'C/G', 'Am/G'
]);

/**
 * Computes the played chord shape when a capo is placed at `capoFret` (1..9).
 */
export function chordShapeWithCapo(
  soundingChord: string,
  capoFret: number,
  preference: AccidentalPreference = 'sharps'
): string {
  if (capoFret <= 0) return soundingChord;
  return transposeChord(soundingChord, -capoFret, preference);
}

/**
 * Suggests the optimal guitar capo fret (0..9) that maximizes comfortable open chord shapes
 * for a given song's chord set and sounding key.
 */
export function suggestOptimalCapo(
  chordsInSong: string[],
  soundingKey: string = 'Am',
  preference: AccidentalPreference = 'sharps'
): CapoSuggestion[] {
  const uniqueChords = Array.from(new Set(chordsInSong.filter(Boolean)));
  if (uniqueChords.length === 0) {
    return [
      {
        capoFret: 0,
        playedKey: soundingKey,
        openChordCount: 0,
        totalUniqueChords: 0,
        openChordRatio: 1,
        chordMapping: [],
        summary: `Sin cejilla · Tocar en ${soundingKey}`
      }
    ];
  }

  const results: CapoSuggestion[] = [];

  for (let fret = 0; fret <= 9; fret++) {
    const chordMapping = uniqueChords.map(sounding => ({
      sounding,
      shape: chordShapeWithCapo(sounding, fret, preference)
    }));

    let score = 0;
    let openCount = 0;

    for (const item of chordMapping) {
      const baseNoBass = item.shape.split('/')[0];
      if (OPEN_FRIENDLY_CHORDS.has(item.shape) || OPEN_FRIENDLY_CHORDS.has(baseNoBass)) {
        openCount++;
        score += 10;
      } else if (baseNoBass === 'F' || baseNoBass === 'Bm' || baseNoBass === 'F#m') {
        score += 3; // common single barre
      } else if (!baseNoBass.includes('#') && !baseNoBass.includes('b')) {
        score += 4;
      } else {
        score -= 3; // sharp/flat barre chords penalized
      }
    }

    // Gentle preference for lower capo positions (0..5) when tied
    score -= fret * 0.35;
    if (fret === 0) score += 1.5;

    const playedKey = transposeChord(soundingKey, -fret, preference);
    const ratio = Number((openCount / uniqueChords.length).toFixed(2));
    const summary =
      fret === 0
        ? `Sin cejilla · Tocar en ${playedKey}`
        : `Tono real: ${soundingKey} → Cejilla en ${fret}.º traste, tocar en ${playedKey}`;

    results.push({
      capoFret: fret,
      playedKey,
      openChordCount: openCount,
      totalUniqueChords: uniqueChords.length,
      openChordRatio: ratio,
      chordMapping,
      summary,
      _score: score
    } as CapoSuggestion & { _score: number });
  }

  results.sort((a: any, b: any) => b._score - a._score);
  return results.map(({ _score, ...rest }: any) => rest);
}

export type StringLabelMode = 'notes' | 'roman';

export interface StringNoteDetail {
  stringIndex: number;
  openStringName: string;
  fret: number;
  midi: number | null;
  pitchClass: number | null;
  noteName: string;
  romanDegree: string;
  isRoot: boolean;
}

export interface PianoNoteDetail {
  midi: number;
  pitchClass: number;
  noteName: string;
  romanDegree: string;
  isRoot: boolean;
  isBass: boolean;
}

function parseRootToken(symbol?: string): { rootName: string; rootPc: number; suffix: string } {
  const cleaned = (symbol || 'C').trim();
  const slashMatch = cleaned.match(/^(.+?)\/([A-G][#b]?)$/i);
  const mainPart = slashMatch ? slashMatch[1].trim() : cleaned;
  const match = mainPart.match(/^([A-G][#b]?)(.*)$/i);
  if (!match) {
    return { rootName: 'C', rootPc: 0, suffix: '' };
  }
  const rootName = match[1].charAt(0).toUpperCase() + match[1].slice(1);
  return {
    rootName,
    rootPc: NOTE_TO_PC[rootName] ?? 0,
    suffix: match[2].trim()
  };
}

export function getChordAccidentalPreference(
  chordSymbol: string,
  referenceKey?: string
): AccidentalPreference {
  const { rootName, suffix } = parseRootToken(chordSymbol);
  if (rootName.includes('b') || FLAT_PREF_ROOTS.has(rootName)) {
    return 'flats';
  }
  if (referenceKey) {
    const ref = parseRootToken(referenceKey);
    if (ref.rootName.includes('b') || FLAT_PREF_ROOTS.has(ref.rootName)) {
      return 'flats';
    }
  }
  if (
    suffix.includes('b5') ||
    suffix.includes('b9') ||
    suffix.includes('dim') ||
    suffix.includes('ø')
  ) {
    return 'flats';
  }
  return 'sharps';
}

/**
 * Returns a musically accurate note name for a pitch class in the context of a chord/scale.
 * Ensures e.g. Cm spells Eb instead of D#, C7 spells Bb instead of A#, A spells C#, etc.
 */
export function getPitchClassNoteName(
  pitchClass: number,
  chordSymbol: string,
  preference?: AccidentalPreference
): string {
  const pc = ((pitchClass % 12) + 12) % 12;
  const { rootName, rootPc, suffix } = parseRootToken(chordSymbol);
  const semiFromRoot = ((pc - rootPc) % 12 + 12) % 12;

  if (semiFromRoot === 0 && (rootName === 'Db' || rootName === 'Eb' || rootName === 'Gb' || rootName === 'Ab' || rootName === 'Bb' || rootName.includes('#'))) {
    return rootName;
  }

  const basePref = preference ?? getChordAccidentalPreference(chordSymbol);
  const hasSharpRoot = rootName.includes('#') || rootName === 'E' || rootName === 'B' || rootName === 'A' || rootName === 'D';

  // Interval-aware accidental choice for clearest chord spelling
  if (semiFromRoot === 10) {
    // Minor 7th (b7) is flat in natural/flat chords (C7->Bb, G7->F), sharp in sharp-root chords (G#7->F#)
    return rootName.includes('#') ? PC_NAMES[pc] : PC_NAMES_FLATS[pc];
  }
  if (semiFromRoot === 3) {
    // Minor 3rd is sharp in C#m(E), F#m(A), G#m(B), D#m(F#), A#m(C#), and #9 in C7#9(D#)
    if (suffix.includes('#9') || hasSharpRoot) {
      return PC_NAMES[pc];
    }
    return PC_NAMES_FLATS[pc];
  }
  if (semiFromRoot === 8) {
    // Augmented 5th (#5) uses sharps (Caug -> G#), minor 6th / b13 uses flats
    if (suffix.includes('aug') || suffix.includes('+') || suffix.includes('#5')) {
      return PC_NAMES[pc];
    }
    return PC_NAMES_FLATS[pc];
  }
  if (semiFromRoot === 6) {
    if (suffix.includes('#11')) return PC_NAMES[pc];
    if (suffix.includes('dim') || suffix.includes('b5') || suffix.includes('ø')) {
      return hasSharpRoot && (rootName.includes('#')) ? PC_NAMES[pc] : PC_NAMES_FLATS[pc];
    }
  }
  if (semiFromRoot === 11) {
    // Major 7th is natural/sharp (e.g. Bbmaj7 -> A, Ebmaj7 -> D, Bmaj7 -> A#, Emaj7 -> D#)
    return basePref === 'flats' ? PC_NAMES_FLATS[pc] : PC_NAMES[pc];
  }

  return basePref === 'flats' ? PC_NAMES_FLATS[pc] : PC_NAMES[pc];
}

/**
 * Returns a Nashville-style scale degree written in Roman numerals (I, bII, II, bIII, III, IV, bV/#IV, V, #V/bVI, VI, bVII, VII).
 */
export function getRomanDegreeLabel(
  pitchClass: number,
  referenceRootPc: number,
  chordSymbol?: string
): string {
  const semi = (((pitchClass - referenceRootPc) % 12) + 12) % 12;
  const suffix = chordSymbol ? parseRootToken(chordSymbol).suffix : '';

  switch (semi) {
    case 0: return 'I';
    case 1: return 'bII';
    case 2: return 'II';
    case 3: return suffix.includes('#9') && !suffix.startsWith('m') ? '#II' : 'bIII';
    case 4: return 'III';
    case 5: return 'IV';
    case 6:
      if (suffix.includes('#11') && !suffix.includes('b5')) return '#IV';
      return 'bV';
    case 7: return 'V';
    case 8:
      if (suffix.includes('aug') || suffix.includes('+') || suffix.includes('#5')) return '#V';
      return 'bVI';
    case 9: return 'VI';
    case 10: return 'bVII';
    case 11: return 'VII';
    default: return 'I';
  }
}

/**
 * Computes the sounding note name and Roman-numeral scale degree for every string of a fretted chord voicing.
 * If `referenceKey` is provided, degrees are computed relative to that scale; otherwise relative to the chord's own root.
 */
export function getFrettedStringDetails(
  voicing: FrettedVoicing,
  tuningStr?: string,
  referenceKey?: string
): StringNoteDetail[] {
  const openMidi =
    voicing.instrument === 'ukulele'
      ? UKULELE_OPEN_MIDI
      : resolveGuitarTuning(tuningStr).openMidi;
  const { rootPc: chordRootPc } = parseChordIntervals(voicing.chord);
  const referenceRootPc = referenceKey
    ? parseRootToken(referenceKey).rootPc
    : chordRootPc;
  const pref = getChordAccidentalPreference(voicing.chord, referenceKey);

  return voicing.frets.map((fret, stringIndex) => {
    const openStringName = voicing.stringNames[stringIndex] ?? '';
    if (fret < 0) {
      return {
        stringIndex,
        openStringName,
        fret,
        midi: null,
        pitchClass: null,
        noteName: '×',
        romanDegree: '×',
        isRoot: false
      };
    }

    const baseMidi = openMidi[stringIndex] ?? 40;
    const midi = baseMidi + fret;
    const pitchClass = ((midi % 12) + 12) % 12;
    const noteName = getPitchClassNoteName(pitchClass, voicing.chord, pref);
    const romanDegree = getRomanDegreeLabel(pitchClass, referenceRootPc, referenceKey ? undefined : voicing.chord);

    return {
      stringIndex,
      openStringName,
      fret,
      midi,
      pitchClass,
      noteName,
      romanDegree,
      isRoot: pitchClass === referenceRootPc
    };
  });
}

export function getPianoNoteDetails(
  voicing: PianoVoicing,
  referenceKey?: string
): PianoNoteDetail[] {
  const { rootPc: chordRootPc } = parseChordIntervals(voicing.chord);
  const referenceRootPc = referenceKey
    ? parseRootToken(referenceKey).rootPc
    : chordRootPc;
  const pref = getChordAccidentalPreference(voicing.chord, referenceKey);

  const uniquePcs = Array.from(new Set(voicing.midiNotes.map(m => ((m % 12) + 12) % 12)));
  return uniquePcs.map((pc, idx) => ({
    midi: voicing.midiNotes[idx] ?? 60 + pc,
    pitchClass: pc,
    noteName: getPitchClassNoteName(pc, voicing.chord, pref),
    romanDegree: getRomanDegreeLabel(pc, referenceRootPc, referenceKey ? undefined : voicing.chord),
    isRoot: pc === referenceRootPc,
    isBass: pc === voicing.bassPitchClass
  }));
}

