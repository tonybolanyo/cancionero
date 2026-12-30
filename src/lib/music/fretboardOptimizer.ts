/**
 * Guitar Fretboard Position Optimizer & Interactive Relocator
 *
 * Uses dynamic programming (Viterbi shortest path) to assign optimal string/fret
 * positions for transcribed solos and arpeggios while keeping exact MIDI pitches,
 * durations, ornaments, and same-string articulation links (`h`, `p`, `/`, `\`).
 *
 * Optimization prioritizes the two criteria requested by guitarists:
 *  1. Minimal hand displacement along the neck (staying inside a compact 4–5 fret box).
 *  2. Minimal string / position jumps (smooth adjacent-string voice-leading).
 *
 * Also exposes movable CAGED shape boxes anchored to the detected key root (when known)
 * or ergonomic fret zones, plus exact alternative positions for every single note.
 */

import {
  type ParsedTabBlock,
  type TabColumn,
  type TabNoteEvent,
  serializeTabBlockToAscii,
  serializeTabBlockToCompact
} from './tabNotation';
import type { GuitarTabTranscriptionResult } from './guitarTabTranscriber';

const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

const FLAT_TO_SHARP: Record<string, string> = {
  DB: 'C#',
  EB: 'D#',
  FB: 'E',
  GB: 'F#',
  AB: 'G#',
  BB: 'A#',
  CB: 'B'
};

export type FingeringOptimizationProfile =
  | 'balanced'
  | 'min_hand_shift'
  | 'min_string_change';

export interface NotePositionOption {
  /** 0 = highest string ('e' on standard guitar), 5 = lowest string ('E'). */
  stringIndex: number;
  /** Human-readable 1-based guitar string number (1 = high e, 6 = low E). */
  stringNumber: number;
  stringName: string;
  fret: number;
  /** True when another note in the same simultaneous column already occupies this string. */
  conflictsWithChord?: boolean;
}

export interface TabPlayabilityMetrics {
  totalNotes: number;
  /** Transitions where the fretted hand anchor moves >= 2 frets. */
  handShiftCount: number;
  /** Cumulative fret displacement of the hand anchor across consecutive playable columns. */
  totalHandDisplacement: number;
  /** Cumulative string movement (|ΔstringIndex|) between consecutive notes/columns. */
  totalStringJump: number;
  /** Number of consecutive transitions that change string (centroid or nearest string). */
  stringChangeCount: number;
  /** Lowest fretted note (> 0), or 0 if only open strings. */
  minFret: number;
  /** Highest fret used. */
  maxFret: number;
  /** Maximum fret stretch inside any single simultaneous chord column. */
  maxPolyphonicSpan: number;
  /** Number of simultaneous columns with duplicate strings or stretch > 5 frets. */
  impossibleChords: number;
  /** Weighted ergonomic cost (lower = easier to play). */
  difficultyScore: number;
}

export interface CagedPositionOption {
  id: string;
  label: string;
  shortLabel: string;
  shapeName?: 'C' | 'A' | 'G' | 'E' | 'D';
  fretMin: number;
  fretMax: number;
  description: string;
  /** Percentage (0..100) of passage notes playable directly inside this fret box. */
  coveragePct: number;
  metrics: TabPlayabilityMetrics;
  columns: TabColumn[];
}

export interface FingeringOptimizeOptions {
  profile?: FingeringOptimizationProfile;
  /** Soft preferred fret window `[minFret, maxFret]` (e.g. a movable CAGED box). */
  preferredFretRange?: [number, number];
  /** Maximum playable fret allowed when searching alternatives. Default 20. */
  maxFret?: number;
  /** Whether to treat fret 0 (open strings) as anchor-free comfortable notes. Default true. */
  allowOpenStrings?: boolean;
}

export interface FingeringOptimizeResult {
  columns: TabColumn[];
  before: TabPlayabilityMetrics;
  after: TabPlayabilityMetrics;
  relocatedNotes: number;
  profile: FingeringOptimizationProfile;
  preferredFretRange?: [number, number];
}

interface ProfileWeights {
  handShift: number;
  handShiftEvent: number;
  stringJump: number;
  stringChange: number;
  highFretBias: number;
  openStringBonus: number;
  outsideBoxPenalty: number;
  brokenLinkPenalty: number;
  chordSpanPenalty: number;
}

const PROFILE_WEIGHTS: Record<FingeringOptimizationProfile, ProfileWeights> = {
  balanced: {
    handShift: 1.5,
    handShiftEvent: 2.2,
    stringJump: 1.15,
    stringChange: 0.75,
    highFretBias: 0.08,
    openStringBonus: -0.9,
    outsideBoxPenalty: 4.0,
    brokenLinkPenalty: 14.0,
    chordSpanPenalty: 3.5
  },
  min_hand_shift: {
    handShift: 3.1,
    handShiftEvent: 4.2,
    stringJump: 0.65,
    stringChange: 0.35,
    highFretBias: 0.06,
    openStringBonus: -0.4,
    outsideBoxPenalty: 5.5,
    brokenLinkPenalty: 11.0,
    chordSpanPenalty: 4.0
  },
  min_string_change: {
    handShift: 0.85,
    handShiftEvent: 1.2,
    stringJump: 2.6,
    stringChange: 2.4,
    highFretBias: 0.08,
    openStringBonus: -0.5,
    outsideBoxPenalty: 3.0,
    brokenLinkPenalty: 18.0,
    chordSpanPenalty: 3.0
  }
};

export function formatMidiNoteName(midi: number): string {
  const safe = Math.round(midi);
  const pc = ((safe % 12) + 12) % 12;
  const octave = Math.floor(safe / 12) - 1;
  return `${NOTE_NAMES_SHARP[pc]}${octave}`;
}

export function parseKeyRootPitchClass(keyHint?: string): number | null {
  if (!keyHint) return null;
  const m = keyHint.trim().match(/^([A-Ga-g])([#b]?)/);
  if (!m) return null;
  const raw = `${m[1].toUpperCase()}${m[2]}`;
  const normalized = FLAT_TO_SHARP[raw.toUpperCase()] ?? raw;
  const idx = NOTE_NAMES_SHARP.indexOf(normalized as (typeof NOTE_NAMES_SHARP)[number]);
  return idx >= 0 ? idx : null;
}

/**
 * Lists every valid `(stringIndex, fret)` location on the instrument where `midi` can be played.
 */
export function getNotePositionAlternatives(
  midi: number,
  openMidi: readonly number[],
  stringNames: readonly string[] = ['e', 'B', 'G', 'D', 'A', 'E'],
  maxFret: number = 20,
  allowOpenStrings: boolean = true
): NotePositionOption[] {
  const target = Math.round(midi);
  const minFretAllowed = allowOpenStrings ? 0 : 1;
  const options: NotePositionOption[] = [];

  for (let s = 0; s < openMidi.length; s++) {
    const fret = target - openMidi[s];
    if (fret >= minFretAllowed && fret <= maxFret) {
      options.push({
        stringIndex: s,
        stringNumber: s + 1,
        stringName: stringNames[s] ?? String(s + 1),
        fret
      });
    }
  }

  return options;
}

/**
 * Estimates the natural left-hand anchor fret for a single playable column.
 * Returns `null` if the column only uses open strings or muted hits.
 */
function estimateColumnAnchorFret(notes: readonly TabNoteEvent[]): number | null {
  const fretted = notes
    .map((n) => n.fret)
    .filter((f): f is number => typeof f === 'number' && f > 0);
  if (fretted.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < fretted.length; i++) sum += fretted[i];
  return sum / fretted.length;
}

function estimateColumnStringCentroid(notes: readonly TabNoteEvent[]): number | null {
  const valid = notes.filter((n) => typeof n.fret === 'number');
  if (valid.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < valid.length; i++) sum += valid[i].stringIndex;
  return sum / valid.length;
}

function getColumnFretSpan(notes: readonly TabNoteEvent[]): number {
  const fretted = notes
    .map((n) => n.fret)
    .filter((f): f is number => typeof f === 'number' && f > 0);
  if (fretted.length < 2) return 0;
  return Math.max(...fretted) - Math.min(...fretted);
}

/**
 * Computes guitarist-focused playability metrics for any sequence of `TabColumn`s.
 */
export function computeTabPlayabilityMetrics(
  columns: readonly TabColumn[],
  _openMidi: readonly number[] = []
): TabPlayabilityMetrics {
  let totalNotes = 0;
  let handShiftCount = 0;
  let totalHandDisplacement = 0;
  let totalStringJump = 0;
  let stringChangeCount = 0;
  let minFret = Infinity;
  let maxFret = 0;
  let maxPolyphonicSpan = 0;
  let impossibleChords = 0;

  let prevAnchor: number | null = null;
  let prevStringCentroid: number | null = null;

  for (const col of columns) {
    if (col.isBarline || col.isRest || col.notes.length === 0) continue;

    const pitchedNotes = col.notes.filter((n) => typeof n.fret === 'number');
    if (pitchedNotes.length === 0) continue;

    totalNotes += pitchedNotes.length;

    const seenStrings = new Set<number>();
    let hasDuplicateString = false;
    for (const n of pitchedNotes) {
      if (seenStrings.has(n.stringIndex)) hasDuplicateString = true;
      seenStrings.add(n.stringIndex);
      const f = n.fret as number;
      if (f > 0 && f < minFret) minFret = f;
      if (f > maxFret) maxFret = f;
    }

    const span = getColumnFretSpan(pitchedNotes);
    if (span > maxPolyphonicSpan) maxPolyphonicSpan = span;
    if (hasDuplicateString || span > 5) {
      impossibleChords += 1;
    }

    const anchor = estimateColumnAnchorFret(pitchedNotes);
    if (anchor !== null) {
      if (prevAnchor !== null) {
        const delta = Math.abs(anchor - prevAnchor);
        totalHandDisplacement += delta;
        if (delta >= 2.0) handShiftCount += 1;
      }
      prevAnchor = anchor;
    }

    const centroid = estimateColumnStringCentroid(pitchedNotes);
    if (centroid !== null) {
      if (prevStringCentroid !== null) {
        const sDelta = Math.abs(centroid - prevStringCentroid);
        totalStringJump += sDelta;
        if (sDelta >= 0.49) stringChangeCount += 1;
      }
      prevStringCentroid = centroid;
    }
  }

  const normalizedMinFret = minFret === Infinity ? 0 : minFret;
  const difficultyScore =
    totalHandDisplacement * 1.4 +
    handShiftCount * 2.5 +
    totalStringJump * 1.1 +
    stringChangeCount * 0.7 +
    impossibleChords * 18 +
    Math.max(0, maxPolyphonicSpan - 4) * 5;

  return {
    totalNotes,
    handShiftCount,
    totalHandDisplacement: Number(totalHandDisplacement.toFixed(1)),
    totalStringJump: Number(totalStringJump.toFixed(1)),
    stringChangeCount,
    minFret: normalizedMinFret,
    maxFret,
    maxPolyphonicSpan,
    impossibleChords,
    difficultyScore: Number(difficultyScore.toFixed(1))
  };
}

interface CandidateAssignment {
  notes: TabNoteEvent[];
  anchorFret: number | null;
  stringCentroid: number;
  emissionCost: number;
}

function buildColumnCandidates(
  col: TabColumn,
  openMidi: readonly number[],
  weights: ProfileWeights,
  preferredFretRange: [number, number] | undefined,
  maxFret: number,
  allowOpenStrings: boolean
): CandidateAssignment[] {
  const originalNotes = col.notes;
  const pitchedIndices: number[] = [];
  const perNoteOptions: Array<Array<{ stringIndex: number; fret: number; midi: number }>> = [];

  for (let i = 0; i < originalNotes.length; i++) {
    const n = originalNotes[i];
    if (typeof n.fret !== 'number') continue;
    const midi = (openMidi[n.stringIndex] ?? 0) + n.fret;
    let alts = getNotePositionAlternatives(midi, openMidi, [], maxFret, allowOpenStrings).map(
      (a) => ({ stringIndex: a.stringIndex, fret: a.fret, midi })
    );
    if (alts.length === 0) {
      // Fallback: allow open string or original placement if out of range
      alts = [{ stringIndex: n.stringIndex, fret: n.fret, midi }];
    }
    pitchedIndices.push(i);
    perNoteOptions.push(alts);
  }

  if (pitchedIndices.length === 0) {
    return [
      {
        notes: originalNotes.map((n) => ({ ...n })),
        anchorFret: null,
        stringCentroid: 0,
        emissionCost: 0
      }
    ];
  }

  const results: CandidateAssignment[] = [];
  const chosen: Array<{ stringIndex: number; fret: number; midi: number }> = [];
  const usedStrings = new Set<number>();

  const scoreSingleFret = (fret: number): number => {
    let cost = 0;
    if (fret === 0) {
      cost += weights.openStringBonus;
    } else {
      cost += fret * weights.highFretBias;
    }
    if (preferredFretRange) {
      const [lo, hi] = preferredFretRange;
      if (fret === 0) {
        // Open strings fit naturally in the open box [0..4] and incur only mild penalty elsewhere
        if (lo > 1) cost += weights.outsideBoxPenalty * 0.45;
      } else if (fret < lo) {
        cost += (lo - fret) * weights.outsideBoxPenalty;
      } else if (fret > hi) {
        cost += (fret - hi) * weights.outsideBoxPenalty;
      }
    }
    return cost;
  };

  // Deduplicate if the same pitch appears twice; sort highest-to-lowest pitch for pruning order
  const dfs = (depth: number, accCost: number) => {
    if (results.length >= 64) return;
    if (depth === pitchedIndices.length) {
      const fretted = chosen.filter((c) => c.fret > 0).map((c) => c.fret);
      const span = fretted.length >= 2 ? Math.max(...fretted) - Math.min(...fretted) : 0;
      if (span > 5 && results.length > 0) return;

      let shapePenalty = 0;
      if (span > 4) shapePenalty += (span - 4) * weights.chordSpanPenalty * 2;
      else if (span === 4) shapePenalty += weights.chordSpanPenalty * 0.45;

      // Prefer natural guitar order: lower pitch on thicker string (larger stringIndex)
      for (let a = 0; a < chosen.length; a++) {
        for (let b = a + 1; b < chosen.length; b++) {
          const na = chosen[a];
          const nb = chosen[b];
          if (na.midi < nb.midi && na.stringIndex < nb.stringIndex) shapePenalty += 6.0;
          if (na.midi > nb.midi && na.stringIndex > nb.stringIndex) shapePenalty += 6.0;
        }
      }

      const nextNotes = originalNotes.map((n) => ({ ...n }));
      let sSum = 0;
      for (let k = 0; k < pitchedIndices.length; k++) {
        const origIdx = pitchedIndices[k];
        nextNotes[origIdx] = {
          ...nextNotes[origIdx],
          stringIndex: chosen[k].stringIndex,
          fret: chosen[k].fret
        };
        sSum += chosen[k].stringIndex;
      }

      results.push({
        notes: nextNotes,
        anchorFret: estimateColumnAnchorFret(nextNotes),
        stringCentroid: sSum / chosen.length,
        emissionCost: accCost + shapePenalty
      });
      return;
    }

    const opts = perNoteOptions[depth];
    for (let i = 0; i < opts.length; i++) {
      const opt = opts[i];
      if (usedStrings.has(opt.stringIndex)) continue;

      // Quick prune for excessive fret span on partial chords
      if (opt.fret > 0) {
        let tooWide = false;
        for (let prev = 0; prev < chosen.length; prev++) {
          const pf = chosen[prev].fret;
          if (pf > 0 && Math.abs(opt.fret - pf) > 6) {
            tooWide = true;
            break;
          }
        }
        if (tooWide && results.length > 0) continue;
      }

      usedStrings.add(opt.stringIndex);
      chosen.push(opt);
      dfs(depth + 1, accCost + scoreSingleFret(opt.fret));
      chosen.pop();
      usedStrings.delete(opt.stringIndex);
    }
  };

  // Sort option order to favor preferred range / lower cost so the 64-cap keeps best shapes first
  for (const opts of perNoteOptions) {
    opts.sort((a, b) => scoreSingleFret(a.fret) - scoreSingleFret(b.fret));
  }

  dfs(0, 0);

  // Relax constraint if a polyphonic chord had no non-overlapping <=5 fret assignment
  if (results.length === 0) {
    return [
      {
        notes: originalNotes.map((n) => ({ ...n })),
        anchorFret: estimateColumnAnchorFret(originalNotes),
        stringCentroid: estimateColumnStringCentroid(originalNotes) ?? 0,
        emissionCost: 50
      }
    ];
  }

  results.sort((a, b) => a.emissionCost - b.emissionCost);
  return results.slice(0, 28);
}

/**
 * Globally optimizes string/fret assignments across all playable columns using
 * dynamic programming (Viterbi shortest path).
 */
export function optimizeTabFingering(
  columns: readonly TabColumn[],
  openMidi: readonly number[],
  options: FingeringOptimizeOptions = {}
): FingeringOptimizeResult {
  const profile: FingeringOptimizationProfile = options.profile ?? 'balanced';
  const weights = PROFILE_WEIGHTS[profile];
  const maxFret = options.maxFret ?? 20;
  const allowOpenStrings = options.allowOpenStrings ?? true;
  const before = computeTabPlayabilityMetrics(columns, openMidi);

  const playableIndices: number[] = [];
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    if (!col.isBarline && !col.isRest && col.notes.some((n) => typeof n.fret === 'number')) {
      playableIndices.push(i);
    }
  }

  if (playableIndices.length === 0) {
    return {
      columns: columns.map((c) => ({ ...c, notes: c.notes.map((n) => ({ ...n })) })),
      before,
      after: before,
      relocatedNotes: 0,
      profile,
      preferredFretRange: options.preferredFretRange
    };
  }

  const layers: CandidateAssignment[][] = playableIndices.map((idx) =>
    buildColumnCandidates(
      columns[idx],
      openMidi,
      weights,
      options.preferredFretRange,
      maxFret,
      allowOpenStrings
    )
  );

  const dpCosts: number[][] = [];
  const dpPrev: number[][] = [];

  // Base layer
  dpCosts.push(layers[0].map((cand) => cand.emissionCost));
  dpPrev.push(layers[0].map(() => -1));

  // Forward DP pass
  for (let l = 1; l < layers.length; l++) {
    const prevLayer = layers[l - 1];
    const currLayer = layers[l];
    const prevCol = columns[playableIndices[l - 1]];
    const hasLinkedOrnament = prevCol.notes.some((n) => Boolean(n.linkToNext));

    const currCosts = new Array<number>(currLayer.length).fill(Infinity);
    const currPrev = new Array<number>(currLayer.length).fill(0);

    for (let j = 0; j < currLayer.length; j++) {
      const curr = currLayer[j];
      for (let i = 0; i < prevLayer.length; i++) {
        const prev = prevLayer[i];
        let trans = 0;

        // 1. Hand displacement along the fretboard
        if (prev.anchorFret !== null && curr.anchorFret !== null) {
          const fretDelta = Math.abs(curr.anchorFret - prev.anchorFret);
          trans += fretDelta * weights.handShift;
          if (fretDelta >= 2.0) trans += weights.handShiftEvent;
          if (fretDelta > 4.0) trans += (fretDelta - 4.0) * weights.handShift * 0.6;
        } else if (prev.anchorFret !== null && curr.anchorFret === null) {
          // Slight continuity bonus for keeping hand near open position
          if (prev.anchorFret <= 4) trans += 0.1;
          else trans += 0.6;
        }

        // 2. String / position change cost
        const strDelta = Math.abs(curr.stringCentroid - prev.stringCentroid);
        trans += strDelta * weights.stringJump;
        if (strDelta >= 0.49) trans += weights.stringChange;

        // 3. Strongly preserve same-string hammer-ons, pull-offs, slides, and bends
        if (hasLinkedOrnament) {
          for (const pn of prev.notes) {
            if (!pn.linkToNext) continue;
            const stayedOnString = curr.notes.some((cn) => cn.stringIndex === pn.stringIndex);
            if (!stayedOnString) {
              trans += weights.brokenLinkPenalty;
            }
          }
        }

        const total = dpCosts[l - 1][i] + trans + curr.emissionCost;
        if (total < currCosts[j]) {
          currCosts[j] = total;
          currPrev[j] = i;
        }
      }
    }

    dpCosts.push(currCosts);
    dpPrev.push(currPrev);
  }

  // Backtrack optimal path
  const lastCosts = dpCosts[dpCosts.length - 1];
  let bestIdx = 0;
  for (let i = 1; i < lastCosts.length; i++) {
    if (lastCosts[i] < lastCosts[bestIdx]) bestIdx = i;
  }

  const chosenPath = new Array<number>(layers.length);
  for (let l = layers.length - 1; l >= 0; l--) {
    chosenPath[l] = bestIdx;
    bestIdx = dpPrev[l][bestIdx];
  }

  // Rebuild columns and count relocated notes
  const nextColumns: TabColumn[] = columns.map((col) => ({
    ...col,
    notes: col.notes.map((n) => ({ ...n }))
  }));
  let relocatedNotes = 0;

  for (let l = 0; l < playableIndices.length; l++) {
    const colIdx = playableIndices[l];
    const origNotes = columns[colIdx].notes;
    const optNotes = layers[l][chosenPath[l]].notes;
    for (let k = 0; k < optNotes.length; k++) {
      if (
        origNotes[k] &&
        (origNotes[k].stringIndex !== optNotes[k].stringIndex ||
          origNotes[k].fret !== optNotes[k].fret)
      ) {
        relocatedNotes += 1;
      }
    }
    nextColumns[colIdx] = {
      ...nextColumns[colIdx],
      notes: optNotes
    };
  }

  const after = computeTabPlayabilityMetrics(nextColumns, openMidi);
  return {
    columns: nextColumns,
    before,
    after,
    relocatedNotes,
    profile,
    preferredFretRange: options.preferredFretRange
  };
}

/**
 * Generates movable CAGED position boxes (when a key root is known) or ergonomic
 * neck zones, optimizes the passage for each box, and reports coverage + metrics.
 */
export function computeCagedPositionOptions(
  columns: readonly TabColumn[],
  openMidi: readonly number[],
  keyHint?: string,
  profile: FingeringOptimizationProfile = 'min_hand_shift',
  maxFret: number = 20
): CagedPositionOption[] {
  const passageMidis: number[] = [];
  for (const col of columns) {
    if (col.isBarline || col.isRest) continue;
    for (const n of col.notes) {
      if (typeof n.fret === 'number') {
        passageMidis.push((openMidi[n.stringIndex] ?? 0) + n.fret);
      }
    }
  }
  if (passageMidis.length === 0) return [];

  const evalCoverage = (fretMin: number, fretMax: number): number => {
    let inside = 0;
    for (const midi of passageMidis) {
      const hasHit = openMidi.some((open) => {
        const f = midi - open;
        return f >= fretMin && f <= fretMax;
      });
      if (hasHit) inside += 1;
    }
    return Math.round((inside / passageMidis.length) * 100);
  };

  interface RawBoxSpec {
    id: string;
    label: string;
    shortLabel: string;
    shapeName?: 'C' | 'A' | 'G' | 'E' | 'D';
    fretMin: number;
    fretMax: number;
    description: string;
  }

  const rawBoxes: RawBoxSpec[] = [
    {
      id: 'open_0_4',
      label: 'Abierta (tr. 0–4)',
      shortLabel: 'Abierta 0–4',
      fretMin: 0,
      fretMax: 4,
      description: 'Aprovecha cuerdas al aire y trastes bajos sin desplazar la mano.'
    }
  ];

  const rootPc = parseKeyRootPitchClass(keyHint);
  if (rootPc !== null && openMidi.length >= 6) {
    const lowE = openMidi[5]; // string 6
    const aStr = openMidi[4]; // string 5
    const dStr = openMidi[3]; // string 4
    const rootOn6 = ((rootPc - lowE) % 12 + 12) % 12;
    const rootOn5 = ((rootPc - aStr) % 12 + 12) % 12;
    const rootOn4 = ((rootPc - dStr) % 12 + 12) % 12;
    const rootLabel = NOTE_NAMES_SHARP[rootPc];

    const cagedDefs: Array<{
      shape: 'C' | 'A' | 'G' | 'E' | 'D';
      anchor: number;
      loOffset: number;
      hiOffset: number;
    }> = [
      { shape: 'E', anchor: rootOn6 === 0 ? 12 : rootOn6, loOffset: -1, hiOffset: 3 },
      { shape: 'G', anchor: rootOn6 === 0 ? 12 : rootOn6, loOffset: -3, hiOffset: 1 },
      { shape: 'A', anchor: rootOn5 === 0 ? 12 : rootOn5, loOffset: -1, hiOffset: 3 },
      { shape: 'C', anchor: rootOn5 === 0 ? 12 : rootOn5, loOffset: -3, hiOffset: 1 },
      { shape: 'D', anchor: rootOn4 === 0 ? 12 : rootOn4, loOffset: -1, hiOffset: 3 }
    ];

    for (const def of cagedDefs) {
      const fMin = Math.max(0, Math.min(maxFret - 4, def.anchor + def.loOffset));
      const fMax = Math.min(maxFret, fMin + (def.hiOffset - def.loOffset));
      // Also offer octave up if box sits very low and passage has higher notes
      const avgMidi = passageMidis.reduce((a, b) => a + b, 0) / passageMidis.length;
      const shiftOctave = avgMidi >= 67 && fMax < 8 ? 12 : 0;
      const finalMin = Math.min(maxFret - 4, fMin + shiftOctave);
      const finalMax = Math.min(maxFret, fMax + shiftOctave);
      rawBoxes.push({
        id: `caged_${def.shape}_${finalMin}_${finalMax}`,
        label: `CAGED ${def.shape} · ${rootLabel} (tr. ${finalMin}–${finalMax})`,
        shortLabel: `Forma ${def.shape} (${finalMin}–${finalMax})`,
        shapeName: def.shape,
        fretMin: finalMin,
        fretMax: finalMax,
        description: `Posición móvil forma ${def.shape} centrada en la tónica ${rootLabel}.`
      });
    }
  } else {
    const standardZones: Array<[number, number]> = [
      [2, 6],
      [5, 9],
      [7, 11],
      [9, 13],
      [12, 16]
    ];
    for (const [lo, hi] of standardZones) {
      rawBoxes.push({
        id: `zone_${lo}_${hi}`,
        label: `Posición ${lo} (tr. ${lo}–${hi})`,
        shortLabel: `Tr. ${lo}–${hi}`,
        fretMin: lo,
        fretMax: hi,
        description: `Mantiene la mano fija entre los trastes ${lo} y ${hi} subiendo y bajando cuerdas.`
      });
    }
  }

  // Deduplicate nearly identical fret boxes
  const seenRanges = new Set<string>();
  const uniqueBoxes: RawBoxSpec[] = [];
  for (const box of rawBoxes) {
    const key = `${box.fretMin}-${box.fretMax}`;
    if (seenRanges.has(key)) continue;
    seenRanges.add(key);
    uniqueBoxes.push(box);
  }

  const options: CagedPositionOption[] = uniqueBoxes.map((box) => {
    const coveragePct = evalCoverage(box.fretMin, box.fretMax);
    const opt = optimizeTabFingering(columns, openMidi, {
      profile,
      preferredFretRange: [box.fretMin, box.fretMax],
      maxFret,
      allowOpenStrings: box.fretMin === 0
    });
    return {
      ...box,
      coveragePct,
      metrics: opt.after,
      columns: opt.columns
    };
  });

  // Sort by highest coverage first, then lowest difficultyScore
  options.sort((a, b) => {
    if (Math.abs(b.coveragePct - a.coveragePct) >= 12) {
      return b.coveragePct - a.coveragePct;
    }
    return a.metrics.difficultyScore - b.metrics.difficultyScore;
  });

  return options;
}

/**
 * Moves a single note inside a `TabColumn` to another valid `(stringIndex, fret)`
 * position representing the exact same MIDI pitch. Prevents duplicate strings in a chord.
 */
export function relocateSingleNotePosition(
  columns: readonly TabColumn[],
  openMidi: readonly number[],
  columnIndex: number,
  noteIndex: number,
  targetStringIndex: number,
  targetFret?: number
): { columns: TabColumn[]; changed: boolean; error?: string } {
  const col = columns[columnIndex];
  const note = col?.notes[noteIndex];
  if (!col || !note || typeof note.fret !== 'number') {
    return { columns: columns.map((c) => ({ ...c, notes: c.notes.map((n) => ({ ...n })) })), changed: false };
  }

  const midi = (openMidi[note.stringIndex] ?? 0) + note.fret;
  const resolvedFret =
    typeof targetFret === 'number' ? targetFret : midi - (openMidi[targetStringIndex] ?? 0);

  if (resolvedFret < 0 || resolvedFret > 24) {
    return {
      columns: columns.map((c) => ({ ...c, notes: c.notes.map((n) => ({ ...n })) })),
      changed: false,
      error: 'Esa nota no cabe en la cuerda seleccionada.'
    };
  }

  const collides = col.notes.some(
    (other, idx) => idx !== noteIndex && typeof other.fret === 'number' && other.stringIndex === targetStringIndex
  );
  if (collides) {
    return {
      columns: columns.map((c) => ({ ...c, notes: c.notes.map((n) => ({ ...n })) })),
      changed: false,
      error: 'Ya hay otra nota simultánea en esa cuerda.'
    };
  }

  if (note.stringIndex === targetStringIndex && note.fret === resolvedFret) {
    return {
      columns: columns.map((c) => ({ ...c, notes: c.notes.map((n) => ({ ...n })) })),
      changed: false
    };
  }

  const nextColumns = columns.map((c, cIdx) => {
    if (cIdx !== columnIndex) return { ...c, notes: c.notes.map((n) => ({ ...n })) };
    return {
      ...c,
      notes: c.notes.map((n, nIdx) => {
        if (nIdx !== noteIndex) return { ...n };
        return {
          ...n,
          stringIndex: targetStringIndex,
          fret: resolvedFret
        };
      })
    };
  });

  // If the note moved to another string, clear same-string linkToNext if target isn't on same string
  const nextPlayable = nextColumns.slice(columnIndex + 1).find((c) => !c.isBarline && !c.isRest);
  const movedNote = nextColumns[columnIndex].notes[noteIndex];
  if (
    movedNote.linkToNext &&
    (!nextPlayable || !nextPlayable.notes.some((nn) => nn.stringIndex === targetStringIndex))
  ) {
    movedNote.linkToNext = undefined;
  }

  return { columns: nextColumns, changed: true };
}

/**
 * Rebuilds a `GuitarTabTranscriptionResult` from modified `TabColumn[]` so all
 * serialized views (ASCII, compact, inline, playback, and summary) stay synchronized.
 */
export function rebuildGuitarTabResultWithColumns(
  base: GuitarTabTranscriptionResult,
  nextColumns: TabColumn[]
): GuitarTabTranscriptionResult {
  const nextTabBlock: ParsedTabBlock = {
    ...base.tabBlock,
    columns: nextColumns.map((c) => ({ ...c, notes: c.notes.map((n) => ({ ...n })) }))
  };

  const compactSnippet = serializeTabBlockToCompact(nextTabBlock, { asInline: false });
  nextTabBlock.rawSource = compactSnippet;
  const asciiSnippet = serializeTabBlockToAscii(nextTabBlock, true);
  const inlineSnippet = serializeTabBlockToCompact(nextTabBlock, { asInline: true });
  const chordLine = base.chordsUsed.length > 0 ? base.chordsUsed.map((c) => `[${c}]`).join(' ') : '';
  const chordAnnotatedSnippet = chordLine ? `${chordLine}\n${compactSnippet}` : compactSnippet;

  const metrics = computeTabPlayabilityMetrics(nextColumns, nextTabBlock.openMidi);
  const noteLabel = `${metrics.totalNotes} nota${metrics.totalNotes === 1 ? '' : 's'} · tr. ${metrics.minFret}–${metrics.maxFret} · ${metrics.handShiftCount} camb. mano`;

  return {
    ...base,
    tabBlock: nextTabBlock,
    compactSnippet,
    asciiSnippet,
    inlineSnippet,
    chordAnnotatedSnippet,
    notesSummary: noteLabel
  };
}
