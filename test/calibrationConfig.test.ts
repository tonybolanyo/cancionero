import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CALIBRATION_PROFILE,
  buildBlankGoldenSetTemplate,
  buildCalibrationCodeSnippet,
  buildGoldenSetEntryFromAnalysis,
  evaluateGoldenSetEntries,
  normalizeUploadedBenchmarkEntry,
  runBtc170GridSearch,
  sanitizeCalibrationProfile
} from '../src/lib/audio/calibrationConfig';
import type { ChordSegment } from '../src/lib/audio/chords';

describe('calibrationConfig: profile sanitization & snippets', () => {
  it('clamps out-of-range numeric values and preserves valid overrides', () => {
    const clean = sanitizeCalibrationProfile({
      btc170: {
        switchPenalty: 9.5,
        transitionWeight: -2,
        minChordProbability: 0.16,
        beamWidth: 25.4
      },
      basicPitch: {
        arpeggioOnsetThreshold: 0.36,
        arpeggioFrameThreshold: 0.01,
        soloOnsetThreshold: 0.52,
        soloFrameThreshold: 0.34,
        minNoteLengthSec: 0.065
      },
      swiftF0: {
        minConfidence: 0.74,
        minNoteDurationSec: 0.99
      },
      note: 'Prueba\u0000 baladas'
    });

    assert.equal(clean.btc170.switchPenalty, 2);
    assert.equal(clean.btc170.transitionWeight, 0);
    assert.equal(clean.btc170.minChordProbability, 0.16);
    assert.equal(clean.btc170.beamWidth, 16);
    assert.equal(clean.basicPitch.arpeggioOnsetThreshold, 0.36);
    assert.equal(clean.basicPitch.arpeggioFrameThreshold, 0.08);
    assert.equal(clean.basicPitch.soloOnsetThreshold, 0.52);
    assert.equal(clean.basicPitch.minNoteLengthSec, 0.065);
    assert.equal(clean.swiftF0.minConfidence, 0.74);
    assert.equal(clean.swiftF0.minNoteDurationSec, 0.25);
    assert.equal(clean.note, 'Prueba baladas');
  });

  it('builds a copyable summary snippet containing tuned constants and CLI commands', () => {
    const snippet = buildCalibrationCodeSnippet(DEFAULT_CALIBRATION_PROFILE);
    assert.ok(snippet.includes('switchPenalty = 0.38'));
    assert.ok(snippet.includes('transitionWeight = 0.55'));
    assert.ok(snippet.includes('minConfidence = 0.68'));
    assert.ok(snippet.includes('scripts/benchmark-analysis.mjs --dir ./benchmark/golden'));
  });
});

describe('calibrationConfig: golden-set conversion & benchmark evaluation', () => {
  it('uses locked chords as referenceChords and top candidate as baseline prediction', () => {
    const chords: ChordSegment[] = [
      {
        startTime: 0,
        endTime: 4,
        chord: 'Am7',
        confidence: 0.9,
        locked: true,
        candidates: [{ chord: 'Am', confidence: 0.6 }]
      },
      {
        startTime: 4,
        endTime: 8,
        chord: 'Fmaj7',
        confidence: 0.8,
        locked: false
      }
    ];

    const entry = buildGoldenSetEntryFromAnalysis({
      id: 'Mi Canción.mp3',
      chords,
      beats: [0, 1, 2, 3],
      bpm: 80
    });

    assert.equal(entry.id, 'mi-canci-n');
    assert.equal(entry.referenceChords?.length, 1);
    assert.equal(entry.referenceChords?.[0].chord, 'Am7');
    assert.equal(entry.predictedChords?.[0].chord, 'Am');
    assert.equal(entry.referenceBpm, 80);
  });

  it('normalizes uploaded golden JSON entries and aggregates macro metrics', () => {
    const tpl = buildBlankGoldenSetTemplate();
    const normalized = normalizeUploadedBenchmarkEntry(tpl, 'fallback');
    assert.ok(normalized);

    const invalid = normalizeUploadedBenchmarkEntry({ foo: 'bar' }, 'bad');
    assert.equal(invalid, null);

    const summary = evaluateGoldenSetEntries([normalized]);
    assert.equal(summary.chordCount, 1);
    assert.equal(summary.beatCount, 1);
    assert.equal(summary.avgRootAccuracy, 1);
    assert.ok((summary.avgWcsr ?? 0) >= 0.5);
    assert.equal(summary.avgBeatF1, 1);
  });
});

describe('calibrationConfig: in-browser BTC-170 grid search', () => {
  it('ranks parameter combinations deterministically against reference chords', () => {
    const vocabulary = ['N', 'C', 'Am', 'F', 'G'];
    const frames = [
      { time: 0.25, probs: [0.05, 0.8, 0.05, 0.05, 0.05] },
      { time: 0.75, probs: [0.05, 0.82, 0.04, 0.05, 0.04] },
      { time: 1.25, probs: [0.05, 0.05, 0.8, 0.05, 0.05] },
      { time: 1.75, probs: [0.05, 0.04, 0.83, 0.04, 0.04] }
    ];
    const beats = [0, 1, 2];
    const referenceChords = [
      { startTime: 0, endTime: 1, chord: 'C' },
      { startTime: 1, endTime: 2, chord: 'Am' }
    ];

    const ranked = runBtc170GridSearch({
      frames,
      beats,
      vocabulary,
      referenceChords,
      durationSeconds: 2,
      switchPenalties: [0.25, 0.55],
      transitionWeights: [0.35, 0.55],
      minChordProbabilities: [0.12]
    });

    assert.equal(ranked.length, 4);
    assert.equal(ranked[0].rootAccuracy, 1);
    assert.equal(ranked[0].wcsr, 1);
    assert.ok(ranked[0].score >= ranked[ranked.length - 1].score);
  });
});
