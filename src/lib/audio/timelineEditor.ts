import type { ChordSegment } from './chords';
import type { MusicalSection, MusicalSectionType } from './structure';
import { getMeterBeatCount, type TimeSignature } from './meter';

export interface TimelineSnapOptions {
  enabled?: boolean;
  beats?: number[];
  downbeats?: number[];
  onsets?: number[];
  thresholdSec?: number;
}

export interface SnapResult {
  time: number;
  snapped: boolean;
  source?: 'downbeat' | 'beat' | 'onset';
}

export interface MusicalRulerMark {
  time: number;
  bar: number;
  beat: number;
  label: string;
  isDownbeat: boolean;
}

export type TimelineHitTarget =
  | { kind: 'chord-boundary'; boundaryIndex: number }
  | { kind: 'chord-body'; index: number }
  | { kind: 'section-boundary'; boundaryIndex: number }
  | { kind: 'section-body'; index: number }
  | { kind: 'none' };

const DEFAULT_SNAP_THRESHOLD_SEC = 0.14;
const DEFAULT_MIN_CHORD_DURATION_SEC = 0.2;
const DEFAULT_MIN_SECTION_DURATION_SEC = 1.0;

function roundSec(value: number): number {
  return Number(value.toFixed(3));
}

function findNearestWithin(
  target: number,
  candidates: number[] | undefined,
  maxDist: number
): { time: number; dist: number } | null {
  if (!candidates || candidates.length === 0) return null;
  let bestTime: number | null = null;
  let bestDist = maxDist;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (!Number.isFinite(c)) continue;
    const d = Math.abs(c - target);
    if (d <= bestDist) {
      bestDist = d;
      bestTime = c;
    }
  }
  return bestTime === null ? null : { time: bestTime, dist: bestDist };
}

/**
 * Magnetically snaps a timestamp to the nearest musical grid point with priority:
 * downbeats > beats > onsets.
 */
export function snapTimeToGrid(time: number, options?: TimelineSnapOptions): SnapResult {
  const safeTime = Math.max(0, time);
  if (!options?.enabled) {
    return { time: roundSec(safeTime), snapped: false };
  }

  const threshold = Math.max(0.02, options.thresholdSec ?? DEFAULT_SNAP_THRESHOLD_SEC);

  const downbeatHit = findNearestWithin(safeTime, options.downbeats, threshold);
  if (downbeatHit) {
    return { time: roundSec(downbeatHit.time), snapped: true, source: 'downbeat' };
  }

  const beatHit = findNearestWithin(safeTime, options.beats, threshold);
  if (beatHit) {
    return { time: roundSec(beatHit.time), snapped: true, source: 'beat' };
  }

  const onsetHit = findNearestWithin(safeTime, options.onsets, threshold * 0.75);
  if (onsetHit) {
    return { time: roundSec(onsetHit.time), snapped: true, source: 'onset' };
  }

  return { time: roundSec(safeTime), snapped: false };
}

/**
 * Computes Bar:Beat musical ruler labels (e.g. "1", "1.2", "1.3", "1.4", "2")
 * aligned with detected downbeats and beats.
 */
export function buildBarBeatLabels(
  downbeats: number[] | undefined,
  beats: number[] | undefined,
  meter: TimeSignature
): MusicalRulerMark[] {
  const k = Math.max(1, getMeterBeatCount(meter));
  const sortedBeats = (beats ?? [])
    .filter((t) => Number.isFinite(t) && t >= 0)
    .slice()
    .sort((a, b) => a - b);

  const effectiveDownbeats =
    downbeats && downbeats.length > 0
      ? downbeats
          .filter((t) => Number.isFinite(t) && t >= 0)
          .slice()
          .sort((a, b) => a - b)
      : sortedBeats.filter((_, idx) => idx % k === 0);

  if (effectiveDownbeats.length === 0) return [];

  const marks: MusicalRulerMark[] = [];

  for (let bIdx = 0; bIdx < effectiveDownbeats.length; bIdx++) {
    const dbTime = effectiveDownbeats[bIdx];
    const nextDbTime =
      bIdx + 1 < effectiveDownbeats.length ? effectiveDownbeats[bIdx + 1] : Infinity;
    const barNumber = bIdx + 1;

    marks.push({
      time: roundSec(dbTime),
      bar: barNumber,
      beat: 1,
      label: `${barNumber}`,
      isDownbeat: true
    });

    if (sortedBeats.length > 0) {
      let beatInBar = 2;
      for (let i = 0; i < sortedBeats.length; i++) {
        const bt = sortedBeats[i];
        if (bt <= dbTime + 0.05) continue;
        if (bt >= nextDbTime - 0.05) break;
        marks.push({
          time: roundSec(bt),
          bar: barNumber,
          beat: beatInBar,
          label: `${barNumber}.${beatInBar}`,
          isDownbeat: false
        });
        beatInBar++;
      }
    }
  }

  return marks;
}

/**
 * Pure geometry hit-test against the section and chord lanes rendered by `renderBeatTimelineCanvas`.
 * Keeps exact vertical lane offsets synchronized with `beatTimelineRenderer.ts`.
 */
export function hitTestTimelineTarget(params: {
  x: number;
  y: number;
  width: number;
  hasSections: boolean;
  hasChords: boolean;
  sections?: MusicalSection[] | null;
  chords?: ChordSegment[] | null;
  totalDuration: number;
  edgeTolerancePx?: number;
}): TimelineHitTarget {
  const {
    x,
    y,
    width,
    hasSections,
    hasChords,
    sections,
    chords,
    totalDuration,
    edgeTolerancePx = 7
  } = params;

  if (width <= 0 || totalDuration <= 0) return { kind: 'none' };

  // 1. Check Section lane (secY = 14, secH = 18)
  if (hasSections && sections && sections.length > 0 && y >= 12 && y <= 34) {
    for (let i = 0; i < sections.length - 1; i++) {
      const dividerX = (sections[i].endTime / totalDuration) * width;
      if (Math.abs(x - dividerX) <= edgeTolerancePx) {
        return { kind: 'section-boundary', boundaryIndex: i };
      }
    }
    const time = (x / width) * totalDuration;
    const secIdx = sections.findIndex((s) => time >= s.startTime && time < s.endTime);
    if (secIdx >= 0) {
      return { kind: 'section-body', index: secIdx };
    }
  }

  // 2. Check Chord lane (chordsY = hasSections ? 34 : 15, chordsH = 22)
  const chordsY = hasSections ? 34 : 15;
  const chordsH = 22;
  if (hasChords && chords && chords.length > 0 && y >= chordsY - 2 && y <= chordsY + chordsH + 2) {
    for (let i = 0; i < chords.length - 1; i++) {
      const dividerX = (chords[i].endTime / totalDuration) * width;
      if (Math.abs(x - dividerX) <= edgeTolerancePx) {
        return { kind: 'chord-boundary', boundaryIndex: i };
      }
    }
    const time = (x / width) * totalDuration;
    const chordIdx = chords.findIndex((c) => time >= c.startTime && time < c.endTime);
    if (chordIdx >= 0) {
      return { kind: 'chord-body', index: chordIdx };
    }
  }

  return { kind: 'none' };
}

/**
 * Moves the divider between `chords[boundaryIndex]` and `chords[boundaryIndex + 1]`.
 * Clamps safely to preserve minimum duration on both neighbors and marks both locked/edited.
 */
export function moveChordBoundary(
  chords: ChordSegment[],
  boundaryIndex: number,
  targetTime: number,
  options?: TimelineSnapOptions & { minDurationSec?: number; lock?: boolean }
): ChordSegment[] {
  if (boundaryIndex < 0 || boundaryIndex >= chords.length - 1) return chords;

  const left = chords[boundaryIndex];
  const right = chords[boundaryIndex + 1];
  const minDur = Math.max(0.08, options?.minDurationSec ?? DEFAULT_MIN_CHORD_DURATION_SEC);

  const minAllowed = left.startTime + minDur;
  const maxAllowed = right.endTime - minDur;
  if (minAllowed > maxAllowed) return chords;

  const snapped = snapTimeToGrid(targetTime, options).time;
  const clamped = roundSec(Math.max(minAllowed, Math.min(maxAllowed, snapped)));
  const lockFlag = options?.lock ?? true;

  return chords.map((seg, idx) => {
    if (idx === boundaryIndex) {
      return {
        ...seg,
        endTime: clamped,
        ...(lockFlag ? { locked: true, editedByUser: true } : {})
      };
    }
    if (idx === boundaryIndex + 1) {
      return {
        ...seg,
        startTime: clamped,
        ...(lockFlag ? { locked: true, editedByUser: true } : {})
      };
    }
    return seg;
  });
}

/**
 * Splits a chord segment into two contiguous locked segments at `splitTime` (or midpoint if out of bounds).
 */
export function splitChordSegment(
  chords: ChordSegment[],
  index: number,
  splitTime?: number,
  options?: TimelineSnapOptions & { minDurationSec?: number; secondChord?: string }
): ChordSegment[] {
  if (index < 0 || index >= chords.length) return chords;

  const seg = chords[index];
  const minDur = Math.max(0.08, options?.minDurationSec ?? DEFAULT_MIN_CHORD_DURATION_SEC);
  if (seg.endTime - seg.startTime < minDur * 2) return chords;

  const rawSplit =
    typeof splitTime === 'number' &&
    splitTime >= seg.startTime + minDur &&
    splitTime <= seg.endTime - minDur
      ? splitTime
      : (seg.startTime + seg.endTime) / 2;

  const snapped = snapTimeToGrid(rawSplit, options).time;
  const clamped = roundSec(
    Math.max(seg.startTime + minDur, Math.min(seg.endTime - minDur, snapped))
  );

  const firstHalf: ChordSegment = {
    ...seg,
    endTime: clamped,
    locked: true,
    editedByUser: true
  };
  const secondHalf: ChordSegment = {
    ...seg,
    chord: options?.secondChord?.trim() || seg.chord,
    startTime: clamped,
    locked: true,
    editedByUser: true
  };

  return [...chords.slice(0, index), firstHalf, secondHalf, ...chords.slice(index + 1)];
}

/**
 * Merges `chords[index]` with its previous or next neighbor, preserving the chosen chord label.
 */
export function mergeChordWithNeighbor(
  chords: ChordSegment[],
  index: number,
  direction: 'prev' | 'next'
): ChordSegment[] {
  if (index < 0 || index >= chords.length) return chords;
  const neighborIdx = direction === 'prev' ? index - 1 : index + 1;
  if (neighborIdx < 0 || neighborIdx >= chords.length) return chords;

  const leftIdx = Math.min(index, neighborIdx);
  const rightIdx = Math.max(index, neighborIdx);
  const anchor = chords[index];
  const left = chords[leftIdx];
  const right = chords[rightIdx];

  const merged: ChordSegment = {
    ...anchor,
    startTime: left.startTime,
    endTime: right.endTime,
    locked: true,
    editedByUser: true
  };

  return [...chords.slice(0, leftIdx), merged, ...chords.slice(rightIdx + 1)];
}

/**
 * Renames a chord segment immutably and marks it locked/user-edited.
 */
export function renameChordSegment(
  chords: ChordSegment[],
  index: number,
  nextChord: string,
  options?: { lock?: boolean }
): ChordSegment[] {
  const cleaned = nextChord.trim();
  if (index < 0 || index >= chords.length || !cleaned) return chords;
  const lockFlag = options?.lock ?? true;

  return chords.map((seg, idx) =>
    idx === index
      ? {
          ...seg,
          chord: cleaned,
          locked: lockFlag,
          editedByUser: true
        }
      : seg
  );
}

/**
 * Moves the boundary between `sections[boundaryIndex]` and `sections[boundaryIndex + 1]`.
 */
export function moveSectionBoundary(
  sections: MusicalSection[],
  boundaryIndex: number,
  targetTime: number,
  options?: TimelineSnapOptions & { minDurationSec?: number }
): MusicalSection[] {
  if (boundaryIndex < 0 || boundaryIndex >= sections.length - 1) return sections;

  const left = sections[boundaryIndex];
  const right = sections[boundaryIndex + 1];
  const minDur = Math.max(0.5, options?.minDurationSec ?? DEFAULT_MIN_SECTION_DURATION_SEC);

  const minAllowed = left.startTime + minDur;
  const maxAllowed = right.endTime - minDur;
  if (minAllowed > maxAllowed) return sections;

  const snapped = snapTimeToGrid(targetTime, options).time;
  const clamped = roundSec(Math.max(minAllowed, Math.min(maxAllowed, snapped)));

  return sections.map((sec, idx) => {
    if (idx === boundaryIndex) {
      return { ...sec, endTime: clamped, locked: true };
    }
    if (idx === boundaryIndex + 1) {
      return { ...sec, startTime: clamped, locked: true };
    }
    return sec;
  });
}

/**
 * Renames a section label (and optionally updates its type) and marks it locked.
 */
export function renameSectionSegment(
  sections: MusicalSection[],
  index: number,
  label: string,
  type?: MusicalSectionType
): MusicalSection[] {
  const cleaned = label.trim();
  if (index < 0 || index >= sections.length || !cleaned) return sections;

  return sections.map((sec, idx) =>
    idx === index
      ? {
          ...sec,
          label: cleaned,
          ...(type ? { type } : {}),
          locked: true
        }
      : sec
  );
}
