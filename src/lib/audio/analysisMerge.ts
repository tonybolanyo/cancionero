import type {
  SavedAudioAnalysis,
  SavedChordSegment,
  SavedMusicalSection
} from '../../types/song';

export const CURRENT_ANALYSIS_SCHEMA_VERSION = 2;
export const DEFAULT_PIPELINE_TAG = 'dsp-v2-slash-tuning-tempo-arbiter';

function roundTimeArray(values?: number[]): number[] | undefined {
  if (!Array.isArray(values) || values.length === 0) return undefined;
  return values
    .filter(v => Number.isFinite(v) && v >= 0)
    .map(v => Number(v.toFixed(3)));
}

/**
 * Merges newly detected chord segments with previously locked (`locked: true`) human edits.
 * Every locked segment is preserved intact at its exact [startTime, endTime] window, while
 * overlapping unlocked segments from the new analysis are trimmed, split, or discarded.
 */
export function mergeLockedChords(
  nextChords: SavedChordSegment[] | undefined,
  prevChords: SavedChordSegment[] | undefined
): SavedChordSegment[] | undefined {
  const lockedPrev = (prevChords || [])
    .filter(c => c.locked === true && c.endTime > c.startTime)
    .map(c => ({ ...c }))
    .sort((a, b) => a.startTime - b.startTime);

  if (lockedPrev.length === 0) {
    return nextChords ? nextChords.map(c => ({ ...c })) : undefined;
  }

  const minRemainderSec = 0.05;
  const merged: SavedChordSegment[] = [...lockedPrev];

  for (const raw of nextChords || []) {
    let pieces: SavedChordSegment[] = [{ ...raw }];
    for (const locked of lockedPrev) {
      const nextPieces: SavedChordSegment[] = [];
      for (const p of pieces) {
        if (p.endTime <= locked.startTime || p.startTime >= locked.endTime) {
          nextPieces.push(p);
          continue;
        }
        // Keep left non-overlapping remainder
        if (locked.startTime - p.startTime >= minRemainderSec) {
          nextPieces.push({
            ...p,
            endTime: Number(locked.startTime.toFixed(3))
          });
        }
        // Keep right non-overlapping remainder
        if (p.endTime - locked.endTime >= minRemainderSec) {
          nextPieces.push({
            ...p,
            startTime: Number(locked.endTime.toFixed(3))
          });
        }
      }
      pieces = nextPieces;
      if (pieces.length === 0) break;
    }
    merged.push(...pieces);
  }

  merged.sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);
  return merged;
}

/**
 * Merges newly detected musical sections with previously locked (`locked: true`) sections.
 * Locked sections remain intact and overlapping unlocked sections are trimmed or dropped.
 */
export function mergeLockedSections(
  nextSections: SavedMusicalSection[] | undefined,
  prevSections: SavedMusicalSection[] | undefined
): SavedMusicalSection[] | undefined {
  const lockedPrev = (prevSections || [])
    .filter(s => s.locked === true && s.endTime > s.startTime)
    .map(s => ({ ...s }))
    .sort((a, b) => a.startTime - b.startTime);

  if (lockedPrev.length === 0) {
    return nextSections ? nextSections.map(s => ({ ...s })) : undefined;
  }

  const minRemainderSec = 0.25;
  const merged: SavedMusicalSection[] = [...lockedPrev];

  for (const raw of nextSections || []) {
    let pieces: SavedMusicalSection[] = [{ ...raw }];
    for (const locked of lockedPrev) {
      const nextPieces: SavedMusicalSection[] = [];
      for (const p of pieces) {
        if (p.endTime <= locked.startTime || p.startTime >= locked.endTime) {
          nextPieces.push(p);
          continue;
        }
        if (locked.startTime - p.startTime >= minRemainderSec) {
          nextPieces.push({
            ...p,
            endTime: Number(locked.startTime.toFixed(3))
          });
        }
        if (p.endTime - locked.endTime >= minRemainderSec) {
          nextPieces.push({
            ...p,
            startTime: Number(locked.endTime.toFixed(3))
          });
        }
      }
      pieces = nextPieces;
      if (pieces.length === 0) break;
    }
    merged.push(...pieces);
  }

  merged.sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);
  return merged;
}

/**
 * Builds a schema-versioned SavedAudioAnalysis object preserving any locked chords/sections
 * from a previous analysis and compactly rounding persisted beat/downbeat grids.
 */
export function buildVersionedAudioAnalysis(
  next: SavedAudioAnalysis,
  previous?: SavedAudioAnalysis
): SavedAudioAnalysis {
  const mergedChords = mergeLockedChords(next.chords, previous?.chords);
  const mergedSections = mergeLockedSections(next.sections, previous?.sections);

  const beats = roundTimeArray(next.beats ?? previous?.beats);
  const downbeats = roundTimeArray(next.downbeats ?? previous?.downbeats);
  const beatSaliences = roundTimeArray(next.beatSaliences ?? previous?.beatSaliences);
  const alternativeTempos =
    next.alternativeTempos && next.alternativeTempos.length > 0
      ? next.alternativeTempos
      : previous?.alternativeTempos;

  return {
    ...next,
    schemaVersion: next.schemaVersion ?? CURRENT_ANALYSIS_SCHEMA_VERSION,
    pipelineTag: next.pipelineTag ?? DEFAULT_PIPELINE_TAG,
    ...(alternativeTempos && alternativeTempos.length > 0 ? { alternativeTempos } : {}),
    ...(beats ? { beats } : {}),
    ...(downbeats ? { downbeats } : {}),
    ...(beatSaliences ? { beatSaliences } : {}),
    ...(next.leadingSilenceSec !== undefined
      ? { leadingSilenceSec: Number(next.leadingSilenceSec.toFixed(3)) }
      : previous?.leadingSilenceSec !== undefined
      ? { leadingSilenceSec: previous.leadingSilenceSec }
      : {}),
    ...(next.rhythmAnalysis ?? previous?.rhythmAnalysis
      ? { rhythmAnalysis: next.rhythmAnalysis ?? previous?.rhythmAnalysis }
      : {}),
    chords: mergedChords && mergedChords.length > 0 ? mergedChords : undefined,
    sections: mergedSections && mergedSections.length > 0 ? mergedSections : undefined
  };
}
