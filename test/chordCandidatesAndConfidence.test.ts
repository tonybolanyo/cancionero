import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getChordConfidenceTier,
  recognizeChordsWithViterbi,
  smoothChordsWithViterbi,
  type RawChordFrame
} from '../src/lib/audio/chords';
import type { WindowedChroma } from '../src/lib/audio/chroma';

function makeMajorChroma(rootPc: number, noise = 0.05): number[] {
  const vec = new Array(12).fill(noise);
  vec[rootPc % 12] = 1.0;
  vec[(rootPc + 4) % 12] = 0.85;
  vec[(rootPc + 7) % 12] = 0.8;
  return vec;
}

test('getChordConfidenceTier classifies low, medium, high, and unknown values accurately', () => {
  assert.equal(getChordConfidenceTier(0.32), 'low');
  assert.equal(getChordConfidenceTier(0.54), 'low');
  assert.equal(getChordConfidenceTier(0.55), 'medium');
  assert.equal(getChordConfidenceTier(0.74), 'medium');
  assert.equal(getChordConfidenceTier(0.75), 'high');
  assert.equal(getChordConfidenceTier(0.95), 'high');
  assert.equal(getChordConfidenceTier(undefined), 'unknown');
  assert.equal(getChordConfidenceTier(Number.NaN), 'unknown');
});

test('recognizeChordsWithViterbi attaches unique sorted Top-3 candidates including the decoded chord', () => {
  const frames: WindowedChroma[] = [
    ...Array.from({ length: 6 }, (_, i) => ({
      startTime: i * 0.5,
      endTime: (i + 1) * 0.5,
      chroma: makeMajorChroma(0), // C
      midChroma: makeMajorChroma(0)
    })),
    ...Array.from({ length: 6 }, (_, i) => ({
      startTime: 3 + i * 0.5,
      endTime: 3 + (i + 1) * 0.5,
      chroma: makeMajorChroma(7), // G
      midChroma: makeMajorChroma(7)
    }))
  ];

  const segments = recognizeChordsWithViterbi(frames, {
    keyContext: { key: 'C', scale: 'major', confidence: 0.9 },
    enableSlashChords: false,
    minDurationSec: 0.5
  });

  assert.ok(segments.length >= 2);
  for (const seg of segments) {
    assert.ok(Array.isArray(seg.candidates), 'expected candidates array on segment');
    const cands = seg.candidates!;
    assert.ok(cands.length >= 2 && cands.length <= 3, `expected 2..3 candidates, got ${cands.length}`);
    const unique = new Set(cands.map(c => c.chord));
    assert.equal(unique.size, cands.length, 'candidates must be unique');
    for (const c of cands) {
      assert.ok(c.score > 0 && c.score <= 1, `candidate score out of range: ${c.score}`);
    }
    assert.ok(
      cands.some(c => c.chord === seg.chord || seg.chord.startsWith(`${c.chord}/`)),
      `expected decoded chord ${seg.chord} in ${JSON.stringify(cands)}`
    );
  }
});

test('smoothChordsWithViterbi attaches Top-3 candidates to smoothed Essentia chord segments', () => {
  const rawFrames: RawChordFrame[] = [
    ...Array.from({ length: 4 }, (_, i) => ({
      startTime: i * 0.6,
      endTime: (i + 1) * 0.6,
      chord: 'D',
      confidence: 0.85,
      midChroma: makeMajorChroma(2)
    })),
    ...Array.from({ length: 4 }, (_, i) => ({
      startTime: 2.4 + i * 0.6,
      endTime: 2.4 + (i + 1) * 0.6,
      chord: 'A',
      confidence: 0.48,
      midChroma: makeMajorChroma(9)
    }))
  ];

  const segments = smoothChordsWithViterbi(rawFrames, {
    keyContext: { key: 'D', scale: 'major', confidence: 0.8 },
    enableSlashChords: false,
    minDurationSec: 0.6
  });

  assert.ok(segments.length >= 2);
  for (const seg of segments) {
    assert.ok(seg.candidates && seg.candidates.length >= 2 && seg.candidates.length <= 3);
    assert.ok(seg.candidates.every(c => c.score > 0 && c.score <= 1));
    assert.ok(seg.candidates[0].score >= seg.candidates[1].score);
  }
});
