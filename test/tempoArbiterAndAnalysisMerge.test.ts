import test from 'node:test';
import assert from 'node:assert/strict';
import { arbitrateTempoBpm } from '../src/lib/audio/tempo';
import {
  CURRENT_ANALYSIS_SCHEMA_VERSION,
  DEFAULT_PIPELINE_TAG,
  buildVersionedAudioAnalysis,
  mergeLockedChords,
  mergeLockedSections
} from '../src/lib/audio/analysisMerge';
import type { SavedAudioAnalysis, SavedChordSegment, SavedMusicalSection } from '../src/types/song';

function regularTimes(stepSec: number, count: number, offsetSec = 0): number[] {
  return Array.from({ length: count }, (_, i) => Number((offsetSec + i * stepSec).toFixed(4)));
}

test('arbitrateTempoBpm resolves half-time 62 BPM up to ~124 BPM when onsets match 124 BPM', () => {
  const step124 = 60 / 124; // ~0.4839s
  const result = arbitrateTempoBpm({
    primaryBpm: 62,
    onsets: regularTimes(step124, 32),
    beats: regularTimes(step124, 16)
  });

  assert.equal(result.bpm, 124);
  assert.equal(result.selectedFrom, 'double');
  assert.ok(result.alternativeTempos.includes(62), `expected 62 in ${JSON.stringify(result.alternativeTempos)}`);
  assert.ok(!result.alternativeTempos.includes(result.bpm));
  assert.ok(result.confidence >= 0.55 && result.confidence <= 0.98);
});

test('arbitrateTempoBpm resolves double-time 168 BPM down to ~84 BPM when onsets match 84 BPM', () => {
  const step84 = 60 / 84; // ~0.7143s
  const result = arbitrateTempoBpm({
    primaryBpm: 168,
    onsets: regularTimes(step84, 24),
    beats: regularTimes(step84, 12),
    harmonicChangeTimes: regularTimes(step84 * 2, 6)
  });

  assert.equal(result.bpm, 84);
  assert.equal(result.selectedFrom, 'half');
  assert.ok(result.alternativeTempos.includes(168), `expected 168 in ${JSON.stringify(result.alternativeTempos)}`);
  assert.ok(!result.alternativeTempos.includes(result.bpm));
});

test('arbitrateTempoBpm grants consensus bonus and high confidence when primary and secondary agree', () => {
  const step110 = 60 / 110;
  const result = arbitrateTempoBpm({
    primaryBpm: 110,
    secondaryBpm: 111,
    onsets: regularTimes(step110, 28),
    beats: regularTimes(step110, 14)
  });

  assert.ok(Math.abs(result.bpm - 110) <= 2, `expected ~110, got ${result.bpm}`);
  assert.equal(result.selectedFrom, 'consensus');
  assert.ok(result.confidence >= 0.8, `expected high consensus confidence, got ${result.confidence}`);
  assert.ok(result.alternativeTempos.length >= 1);
  assert.ok(result.alternativeTempos.some(t => Math.abs(t - result.bpm / 2) <= 2));
});

test('arbitrateTempoBpm handles missing secondary and onset arrays gracefully via tactus prior', () => {
  const result = arbitrateTempoBpm({
    primaryBpm: 60
  });

  assert.equal(result.bpm, 120);
  assert.equal(result.selectedFrom, 'double');
  assert.ok(result.alternativeTempos.includes(60));
});

test('mergeLockedChords preserves locked edits, splits partial overlaps, and drops wholly covered segments', () => {
  const prevChords: SavedChordSegment[] = [
    { chord: 'C', startTime: 0, endTime: 4, confidence: 0.7 },
    { chord: 'D/F#', startTime: 4, endTime: 8, confidence: 1, locked: true, editedByUser: true }
  ];

  const nextChords: SavedChordSegment[] = [
    { chord: 'C', startTime: 0, endTime: 2, confidence: 0.85 },
    { chord: 'G', startTime: 2, endTime: 10, confidence: 0.8 }, // overlaps locked [4, 8] on both sides -> split
    { chord: 'Em', startTime: 5, endTime: 7, confidence: 0.6 }, // wholly inside locked -> dropped
    { chord: 'Am', startTime: 10, endTime: 12, confidence: 0.9 }
  ];

  const merged = mergeLockedChords(nextChords, prevChords);
  assert.ok(merged);
  assert.deepEqual(
    merged.map(c => ({ chord: c.chord, startTime: c.startTime, endTime: c.endTime, locked: Boolean(c.locked) })),
    [
      { chord: 'C', startTime: 0, endTime: 2, locked: false },
      { chord: 'G', startTime: 2, endTime: 4, locked: false },
      { chord: 'D/F#', startTime: 4, endTime: 8, locked: true },
      { chord: 'G', startTime: 8, endTime: 10, locked: false },
      { chord: 'Am', startTime: 10, endTime: 12, locked: false }
    ]
  );
  assert.equal(merged[2].editedByUser, true);
});

test('mergeLockedSections preserves locked sections and trims overlapping unlocked sections', () => {
  const prevSections: SavedMusicalSection[] = [
    { label: 'Estribillo', startTime: 10, endTime: 20, locked: true, editedByUser: true }
  ];
  const nextSections: SavedMusicalSection[] = [
    { label: 'Verso 1', startTime: 0, endTime: 12 },
    { label: 'Puente', startTime: 13, endTime: 18 }, // wholly covered -> dropped
    { label: 'Verso 2', startTime: 18, endTime: 30 }
  ];

  const merged = mergeLockedSections(nextSections, prevSections);
  assert.ok(merged);
  assert.deepEqual(
    merged.map(s => ({ label: s.label, startTime: s.startTime, endTime: s.endTime, locked: Boolean(s.locked) })),
    [
      { label: 'Verso 1', startTime: 0, endTime: 10, locked: false },
      { label: 'Estribillo', startTime: 10, endTime: 20, locked: true },
      { label: 'Verso 2', startTime: 20, endTime: 30, locked: false }
    ]
  );
});

test('buildVersionedAudioAnalysis sets schema metadata, rounds beat arrays, preserves locked edits, and carries forward omitted grids', () => {
  const previous: SavedAudioAnalysis = {
    bpm: 62,
    key: 'G major',
    beats: [0.123456, 0.623456, 1.123456],
    downbeats: [0.123456],
    alternativeTempos: [124],
    leadingSilenceSec: 0.412,
    chords: [
      { chord: 'G/B', startTime: 2, endTime: 4, confidence: 1, locked: true, editedByUser: true }
    ]
  };

  const next: SavedAudioAnalysis = {
    bpm: 124,
    key: 'G major',
    beatSaliences: [0.98765, 0.43219],
    chords: [
      { chord: 'G', startTime: 0, endTime: 4, confidence: 0.78 },
      { chord: 'C', startTime: 4, endTime: 8, confidence: 0.88 }
    ]
  };

  const result = buildVersionedAudioAnalysis(next, previous);

  assert.equal(result.schemaVersion, CURRENT_ANALYSIS_SCHEMA_VERSION);
  assert.equal(result.pipelineTag, DEFAULT_PIPELINE_TAG);
  assert.deepEqual(result.beats, [0.123, 0.623, 1.123]);
  assert.deepEqual(result.downbeats, [0.123]);
  assert.deepEqual(result.beatSaliences, [0.988, 0.432]);
  assert.deepEqual(result.alternativeTempos, [124]);
  assert.equal(result.leadingSilenceSec, 0.412);
  assert.deepEqual(
    result.chords?.map(c => ({ chord: c.chord, startTime: c.startTime, endTime: c.endTime, locked: Boolean(c.locked) })),
    [
      { chord: 'G', startTime: 0, endTime: 2, locked: false },
      { chord: 'G/B', startTime: 2, endTime: 4, locked: true },
      { chord: 'C', startTime: 4, endTime: 8, locked: false }
    ]
  );
});
