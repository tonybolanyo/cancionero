import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBarBeatLabels,
  hitTestTimelineTarget,
  mergeChordWithNeighbor,
  moveChordBoundary,
  moveSectionBoundary,
  renameChordSegment,
  renameSectionSegment,
  snapTimeToGrid,
  splitChordSegment
} from '../src/lib/audio/timelineEditor';
import type { ChordSegment } from '../src/lib/audio/chords';
import type { MusicalSection } from '../src/lib/audio/structure';

describe('timelineEditor (Paso 15)', () => {
  const sampleChords: ChordSegment[] = [
    { startTime: 0, endTime: 2, chord: 'Am', confidence: 0.9 },
    { startTime: 2, endTime: 4, chord: 'F', confidence: 0.48 },
    { startTime: 4, endTime: 6, chord: 'C', confidence: 0.85 },
    { startTime: 6, endTime: 8, chord: 'G', confidence: 0.88 }
  ];

  const sampleSections: MusicalSection[] = [
    { id: 's1', type: 'Intro', label: 'Intro', startTime: 0, endTime: 4, isVocal: false },
    { id: 's2', type: 'Estrofa', label: 'Estrofa 1', startTime: 4, endTime: 8, isVocal: true }
  ];

  it('snaps magnetically with priority downbeat > beat > onset', () => {
    const grid = {
      enabled: true,
      downbeats: [2.0],
      beats: [2.04, 2.5],
      onsets: [2.02],
      thresholdSec: 0.14
    };

    const downbeatHit = snapTimeToGrid(2.06, grid);
    assert.equal(downbeatHit.snapped, true);
    assert.equal(downbeatHit.source, 'downbeat');
    assert.equal(downbeatHit.time, 2);

    const beatHit = snapTimeToGrid(2.55, grid);
    assert.equal(beatHit.snapped, true);
    assert.equal(beatHit.source, 'beat');
    assert.equal(beatHit.time, 2.5);

    const disabled = snapTimeToGrid(2.06, { ...grid, enabled: false });
    assert.equal(disabled.snapped, false);
    assert.equal(disabled.time, 2.06);
  });

  it('moves chord boundary with clamping, magnetic snap, and locked flags', () => {
    const moved = moveChordBoundary(sampleChords, 0, 2.46, {
      enabled: true,
      beats: [1.5, 2.0, 2.5, 3.0],
      downbeats: [0, 2.0, 4.0],
      thresholdSec: 0.12
    });

    assert.equal(moved[0].endTime, 2.5);
    assert.equal(moved[1].startTime, 2.5);
    assert.equal(moved[0].locked, true);
    assert.equal(moved[0].editedByUser, true);
    assert.equal(moved[1].locked, true);
    assert.equal(moved[2].startTime, 4);

    // Clamping preserves minimum duration on both sides
    const clampedHigh = moveChordBoundary(sampleChords, 0, 9.5, { enabled: false, minDurationSec: 0.25 });
    assert.equal(clampedHigh[0].endTime, 3.75);
    assert.equal(clampedHigh[1].startTime, 3.75);
  });

  it('splits a chord segment cleanly at playhead or midpoint and locks both halves', () => {
    const splitAtTime = splitChordSegment(sampleChords, 1, 2.98, {
      enabled: true,
      beats: [2.5, 3.0, 3.5]
    });

    assert.equal(splitAtTime.length, 5);
    assert.equal(splitAtTime[1].startTime, 2);
    assert.equal(splitAtTime[1].endTime, 3);
    assert.equal(splitAtTime[2].startTime, 3);
    assert.equal(splitAtTime[2].endTime, 4);
    assert.equal(splitAtTime[1].locked, true);
    assert.equal(splitAtTime[2].locked, true);

    // Out-of-bounds split time falls back safely to midpoint
    const splitMid = splitChordSegment(sampleChords, 0, 99, { enabled: false });
    assert.equal(splitMid[0].endTime, 1);
    assert.equal(splitMid[1].startTime, 1);
  });

  it('merges a chord with its previous or next neighbor preserving the active label', () => {
    const mergedPrev = mergeChordWithNeighbor(sampleChords, 1, 'prev');
    assert.equal(mergedPrev.length, 3);
    assert.equal(mergedPrev[0].chord, 'F');
    assert.equal(mergedPrev[0].startTime, 0);
    assert.equal(mergedPrev[0].endTime, 4);
    assert.equal(mergedPrev[0].locked, true);

    const mergedNext = mergeChordWithNeighbor(sampleChords, 1, 'next');
    assert.equal(mergedNext.length, 3);
    assert.equal(mergedNext[1].chord, 'F');
    assert.equal(mergedNext[1].startTime, 2);
    assert.equal(mergedNext[1].endTime, 6);
    assert.equal(mergedNext[1].locked, true);
  });

  it('renames chords and moves/renames sections immutably with locked: true', () => {
    const renamedChords = renameChordSegment(sampleChords, 1, 'Fmaj7');
    assert.equal(renamedChords[1].chord, 'Fmaj7');
    assert.equal(renamedChords[1].locked, true);
    assert.equal(renamedChords[1].editedByUser, true);
    assert.equal(sampleChords[1].chord, 'F');

    const movedSec = moveSectionBoundary(sampleSections, 0, 4.95, {
      enabled: true,
      downbeats: [0, 2.5, 5.0, 7.5]
    });
    assert.equal(movedSec[0].endTime, 5);
    assert.equal(movedSec[1].startTime, 5);
    assert.equal(movedSec[0].locked, true);
    assert.equal(movedSec[1].locked, true);

    const renamedSec = renameSectionSegment(movedSec, 1, 'Coro A', 'Estribillo');
    assert.equal(renamedSec[1].label, 'Coro A');
    assert.equal(renamedSec[1].type, 'Estribillo');
    assert.equal(renamedSec[1].locked, true);
  });

  it('builds Bar:Beat ruler labels and accurately hit-tests section/chord boundaries vs bodies', () => {
    const marks = buildBarBeatLabels([0, 2], [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], '4/4');
    assert.deepEqual(
      marks.map((m) => m.label),
      ['1', '1.2', '1.3', '1.4', '2', '2.2', '2.3', '2.4']
    );
    assert.equal(marks[0].isDownbeat, true);
    assert.equal(marks[1].isDownbeat, false);

    // width = 800, totalDuration = 8 -> 100 px per second
    const hitSecBoundary = hitTestTimelineTarget({
      x: 401,
      y: 22,
      width: 800,
      hasSections: true,
      hasChords: true,
      sections: sampleSections,
      chords: sampleChords,
      totalDuration: 8
    });
    assert.deepEqual(hitSecBoundary, { kind: 'section-boundary', boundaryIndex: 0 });

    const hitChordBoundary = hitTestTimelineTarget({
      x: 202,
      y: 44,
      width: 800,
      hasSections: true,
      hasChords: true,
      sections: sampleSections,
      chords: sampleChords,
      totalDuration: 8
    });
    assert.deepEqual(hitChordBoundary, { kind: 'chord-boundary', boundaryIndex: 0 });

    const hitChordBody = hitTestTimelineTarget({
      x: 300,
      y: 44,
      width: 800,
      hasSections: true,
      hasChords: true,
      sections: sampleSections,
      chords: sampleChords,
      totalDuration: 8
    });
    assert.deepEqual(hitChordBody, { kind: 'chord-body', index: 1 });
  });
});
