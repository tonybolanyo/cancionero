import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidBassPitch,
  resolveSlashChord,
  smoothChordsWithViterbi
} from '../src/lib/audio/chords';
import {
  BassPitchEstimate,
  WindowedChroma,
  estimateBassNoteDuration
} from '../src/lib/audio/chroma';
import {
  detectSuggestedCapoFret,
  inferGuitarTuning
} from '../src/lib/audio/tuning';
import { suggestOptimalCapo } from '../src/lib/music/chordDiagrams';

function makeBass(
  pitchClass: number,
  pitchName: string,
  confidence: number,
  overrides?: Partial<BassPitchEstimate> & {
    estimatedDurationMs?: number;
    isTransient?: boolean;
    isHeldTone?: boolean;
  }
): BassPitchEstimate {
  return {
    pitchClass,
    pitchName,
    confidence,
    energyRatio: 0.28,
    band: 'bass',
    ...overrides
  } as BassPitchEstimate;
}

test('estimateBassNoteDuration counts backward and forward frames and wraps B<->C', () => {
  const frames: WindowedChroma[] = [
    { startTime: 0, endTime: 0.2, chroma: new Array(12).fill(0), bassEstimate: makeBass(11, 'B', 0.8) },
    { startTime: 0.2, endTime: 0.4, chroma: new Array(12).fill(0), bassEstimate: makeBass(0, 'C', 0.85) },
    { startTime: 0.4, endTime: 0.6, chroma: new Array(12).fill(0), bassEstimate: makeBass(0, 'C', 0.85) },
    { startTime: 0.6, endTime: 0.8, chroma: new Array(12).fill(0), bassEstimate: makeBass(0, 'C', 0.85) }
  ];

  const est = estimateBassNoteDuration(frames, 2, 200);
  assert.ok(est);
  assert.equal(est.estimatedDurationMs, 800);
  assert.equal(est.isHeldTone, true);
  assert.equal(est.isTransient, false);
});

test('resolveSlashChord rejects chromatic and minor-2nd clashes unless sustained sub-bass >= 0.90', () => {
  const cKey = { key: 'C', scale: 'major' as const, confidence: 0.9 };

  // Spurious C/C# clash with high (0.80) confidence -> rejected
  assert.equal(
    resolveSlashChord('C', makeBass(1, 'C#', 0.8, { estimatedDurationMs: 600 }), cKey, { beatSec: 0.5 }),
    'C'
  );

  // Spurious F/C# clash from low-mid even with 0.95 confidence -> rejected
  assert.equal(
    resolveSlashChord(
      'F',
      makeBass(1, 'C#', 0.95, { band: 'low-mid', estimatedDurationMs: 800 }),
      cKey,
      { beatSec: 0.5 }
    ),
    'F'
  );

  // Spurious D/A# clash below 0.90 confidence -> rejected
  assert.equal(
    resolveSlashChord(
      'D',
      makeBass(10, 'A#', 0.72, { estimatedDurationMs: 600 }),
      { key: 'D', scale: 'major', confidence: 0.9 },
      { beatSec: 0.5 }
    ),
    'D'
  );

  // Spurious F/A# short duration (< 1 beat) even at 0.92 confidence -> rejected
  assert.equal(
    resolveSlashChord(
      'F',
      makeBass(10, 'A#', 0.92, { estimatedDurationMs: 250 }),
      cKey,
      { beatSec: 0.5 }
    ),
    'F'
  );
});

test('resolveSlashChord preserves proper inversions and diatonic walking bass', () => {
  const gKey = { key: 'G', scale: 'major' as const, confidence: 0.9 };
  const cKey = { key: 'C', scale: 'major' as const, confidence: 0.9 };

  // Proper 1st inversion D/F#
  assert.equal(
    resolveSlashChord('D', makeBass(6, 'F#', 0.52, { estimatedDurationMs: 500 }), gKey),
    'D/F#'
  );

  // Proper 2nd inversion C/G
  assert.equal(
    resolveSlashChord('C', makeBass(7, 'G', 0.5, { estimatedDurationMs: 500 }), cKey),
    'C/G'
  );

  // Diatonic descending walking bass Am -> Am/G -> F (A=9, G=7, F=5)
  assert.equal(
    resolveSlashChord(
      'Am',
      makeBass(7, 'G', 0.5, { estimatedDurationMs: 500 }),
      cKey,
      { prevBassPc: 9, nextBassPc: 5, beatSec: 0.5 }
    ),
    'Am/G'
  );
});

test('isValidBassPitch rejects transient short bass estimates', () => {
  // C major mask: C(0), E(4), G(7)
  const cMask = (1 << 0) | (1 << 4) | (1 << 7);
  assert.equal(
    isValidBassPitch(makeBass(7, 'G', 0.85, { isTransient: true, estimatedDurationMs: 120 }), 0, cMask),
    false
  );
  assert.equal(
    isValidBassPitch(makeBass(7, 'G', 0.85, { isTransient: false, estimatedDurationMs: 500 }), 0, cMask),
    true
  );
});

test('smoothChordsWithViterbi eliminates spurious slash artifacts while keeping real inversions', () => {
  const frames = [
    // D with F# sustained bass -> D/F#
    { startTime: 0.0, endTime: 0.6, chord: 'D', confidence: 0.9, bassEstimate: makeBass(6, 'F#', 0.72) },
    { startTime: 0.6, endTime: 1.2, chord: 'D', confidence: 0.9, bassEstimate: makeBass(6, 'F#', 0.72) },
    { startTime: 1.2, endTime: 1.8, chord: 'D', confidence: 0.9, bassEstimate: makeBass(6, 'F#', 0.72) },
    // G with isolated spurious C# bass spike -> must remain G
    { startTime: 1.8, endTime: 2.4, chord: 'G', confidence: 0.9, bassEstimate: makeBass(1, 'C#', 0.78) },
    { startTime: 2.4, endTime: 3.0, chord: 'G', confidence: 0.9, bassEstimate: makeBass(7, 'G', 0.8) },
    { startTime: 3.0, endTime: 3.6, chord: 'G', confidence: 0.9, bassEstimate: makeBass(7, 'G', 0.8) }
  ];

  const segments = smoothChordsWithViterbi(frames, {
    keyContext: { key: 'G', scale: 'major', confidence: 0.9 },
    detectedTempo: 100,
    hopDurationSec: 0.6,
    enableSlashChords: true
  });

  assert.ok(segments.some(s => s.chord === 'D/F#'), `Expected D/F# in ${JSON.stringify(segments)}`);
  assert.ok(
    segments.every(s => !s.chord.includes('/C#')),
    `Did not expect /C# clash in ${JSON.stringify(segments)}`
  );
});

test('inferGuitarTuning detects Drop D, Eb, standard, and honors author tuning hint', () => {
  assert.equal(
    inferGuitarTuning({ lowestMidis: [38, 38, 45, 50, 43, 45, 50] }).tuning,
    'Drop D (DADGBE)'
  );
  assert.equal(
    inferGuitarTuning({ lowestMidis: [39, 39, 44, 46, 51, 39, 44] }).tuning,
    'Medio tono abajo (Eb)'
  );
  assert.equal(
    inferGuitarTuning({ lowestMidis: [40, 45, 43, 48, 50, 40] }).tuning,
    'Estándar (EADGBE)'
  );
  assert.equal(
    inferGuitarTuning({ lowestMidis: [40, 45, 43], tuningHint: 'DADGAD' }).tuning,
    'DADGAD'
  );
});

test('detectSuggestedCapoFret suggests capo for high-register barre chords and skips open E2', () => {
  // Bb, F, Gm, Eb with capo 3 => G, D, Em, C (100% open chords)
  const capoRes = detectSuggestedCapoFret({
    chords: ['Bb', 'F', 'Gm', 'Eb'],
    key: 'Bb',
    lowestMidis: [43, 43, 46, 48, 50, 43, 46], // p5 = 43 (G2 >= F2)
    suggestCapoFn: suggestOptimalCapo
  });
  assert.ok(capoRes, 'Expected a capo suggestion');
  assert.equal(capoRes.suggestedCapoFret, 3);
  assert.ok(capoRes.openChordRatio > 0.75);

  // If lowest MIDI drops to open E2 (40), do NOT suggest a capo
  const noCapoRes = detectSuggestedCapoFret({
    chords: ['Bb', 'F', 'Gm', 'Eb'],
    key: 'Bb',
    lowestMidis: [40, 43, 46, 48, 50],
    suggestCapoFn: suggestOptimalCapo
  });
  assert.equal(noCapoRes, null);
});
