import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeCagedPositionOptions,
  computeTabPlayabilityMetrics,
  formatMidiNoteName,
  getNotePositionAlternatives,
  optimizeTabFingering,
  relocateSingleNotePosition
} from '../src/lib/music/fretboardOptimizer';
import type { TabColumn } from '../src/lib/music/tabNotation';

// Standard guitar tuning: stringIndex 0 = high e (E4=64), 5 = low E (E2=40)
const STD_OPEN_MIDI = [64, 59, 55, 50, 45, 40];
const STD_NAMES = ['e', 'B', 'G', 'D', 'A', 'E'];

function getColumnMidis(col: TabColumn): number[] {
  return col.notes
    .filter((n) => typeof n.fret === 'number')
    .map((n) => STD_OPEN_MIDI[n.stringIndex] + (n.fret as number))
    .sort((a, b) => a - b);
}

test('getNotePositionAlternatives finds every playable string/fret location for A4', () => {
  assert.equal(formatMidiNoteName(69), 'A4');
  const alts = getNotePositionAlternatives(69, STD_OPEN_MIDI, STD_NAMES, 20, true);
  assert.deepEqual(
    alts.map((a) => `${a.stringName}:${a.fret}`),
    ['e:5', 'B:10', 'G:14', 'D:19']
  );
});

test('optimizeTabFingering min_hand_shift collapses wide single-string leaps into a compact box', () => {
  // A minor pentatonic played awkwardly all on the high e string (frets 0 -> 3 -> 5 -> 8 -> 10 -> 12 -> 5)
  const awkwardCols: TabColumn[] = [
    { notes: [{ stringIndex: 0, fret: 0 }], durationBeats: 0.5 }, // E4 (64)
    { notes: [{ stringIndex: 0, fret: 3 }], durationBeats: 0.5 }, // G4 (67)
    { notes: [{ stringIndex: 0, fret: 5 }], durationBeats: 0.5 }, // A4 (69)
    { notes: [{ stringIndex: 0, fret: 8 }], durationBeats: 0.5 }, // C5 (72)
    { notes: [{ stringIndex: 0, fret: 10 }], durationBeats: 0.5 }, // D5 (74)
    { notes: [{ stringIndex: 0, fret: 12 }], durationBeats: 0.5 }, // E5 (76)
    { notes: [{ stringIndex: 0, fret: 5 }], durationBeats: 0.5 } // A4 (69)
  ];

  // Try a higher pentatonic lick all on the D string (frets 2, 5, 7, 10, 12, 14, 7)
  const dStringCols: TabColumn[] = [
    { notes: [{ stringIndex: 3, fret: 2 }], durationBeats: 0.5 }, // E3 (52)
    { notes: [{ stringIndex: 3, fret: 5 }], durationBeats: 0.5 }, // G3 (55)
    { notes: [{ stringIndex: 3, fret: 7 }], durationBeats: 0.5 }, // A3 (57)
    { notes: [{ stringIndex: 3, fret: 10 }], durationBeats: 0.5 }, // C4 (60)
    { notes: [{ stringIndex: 3, fret: 12 }], durationBeats: 0.5 }, // D4 (62)
    { notes: [{ stringIndex: 3, fret: 14 }], durationBeats: 0.5 }, // E4 (64)
    { notes: [{ stringIndex: 3, fret: 7 }], durationBeats: 0.5 } // A3 (57)
  ];

  const res = optimizeTabFingering(dStringCols, STD_OPEN_MIDI, { profile: 'min_hand_shift' });
  assert.ok(
    res.after.totalHandDisplacement < res.before.totalHandDisplacement,
    `Expected displacement to drop: ${res.before.totalHandDisplacement} -> ${res.after.totalHandDisplacement}`
  );
  assert.ok(res.after.handShiftCount <= res.before.handShiftCount);

  // Every exact MIDI pitch must be preserved
  for (let i = 0; i < dStringCols.length; i++) {
    assert.deepEqual(getColumnMidis(res.columns[i]), getColumnMidis(dStringCols[i]));
  }

  // Also sanity-check awkwardCols stays valid and preserves pitches
  const res2 = optimizeTabFingering(awkwardCols, STD_OPEN_MIDI, { profile: 'balanced' });
  for (let i = 0; i < awkwardCols.length; i++) {
    assert.deepEqual(getColumnMidis(res2.columns[i]), getColumnMidis(awkwardCols[i]));
  }
});

test('optimizeTabFingering min_string_change keeps linked hammer-on / slide notes on the same string', () => {
  const legatoCols: TabColumn[] = [
    { notes: [{ stringIndex: 2, fret: 5, linkToNext: 'h' }], durationBeats: 0.5 }, // C4 (60)
    { notes: [{ stringIndex: 1, fret: 3, linkToNext: '/' }], durationBeats: 0.5 }, // D4 (62)
    { notes: [{ stringIndex: 0, fret: 0 }], durationBeats: 1.0 } // E4 (64)
  ];

  const res = optimizeTabFingering(legatoCols, STD_OPEN_MIDI, { profile: 'min_string_change' });
  const s0 = res.columns[0].notes[0].stringIndex;
  const s1 = res.columns[1].notes[0].stringIndex;
  const s2 = res.columns[2].notes[0].stringIndex;
  assert.equal(s0, s1);
  assert.equal(s1, s2);
  for (let i = 0; i < legatoCols.length; i++) {
    assert.deepEqual(getColumnMidis(res.columns[i]), getColumnMidis(legatoCols[i]));
  }
});

test('optimizeTabFingering keeps simultaneous chord notes on distinct strings', () => {
  // Am chord voiced awkwardly: A3 (57), E4 (64), C5 (72)
  const chordCols: TabColumn[] = [
    {
      notes: [
        { stringIndex: 4, fret: 12 }, // A3 (57)
        { stringIndex: 2, fret: 9 }, // E4 (64)
        { stringIndex: 0, fret: 8 } // C5 (72)
      ],
      durationBeats: 2
    }
  ];

  const res = optimizeTabFingering(chordCols, STD_OPEN_MIDI, { profile: 'balanced' });
  const strings = res.columns[0].notes.map((n) => n.stringIndex);
  assert.equal(new Set(strings).size, strings.length, 'Simultaneous chord notes must use distinct strings');
  assert.deepEqual(getColumnMidis(res.columns[0]), getColumnMidis(chordCols[0]));
  assert.equal(computeTabPlayabilityMetrics(res.columns, STD_OPEN_MIDI).impossibleChords, 0);
});

test('computeCagedPositionOptions generates key-anchored CAGED shapes with valid coverage', () => {
  const arpeggioCols: TabColumn[] = [
    { notes: [{ stringIndex: 4, fret: 0 }], durationBeats: 0.5 }, // A2 (45)
    { notes: [{ stringIndex: 3, fret: 2 }], durationBeats: 0.5 }, // E3 (52)
    { notes: [{ stringIndex: 2, fret: 2 }], durationBeats: 0.5 }, // A3 (57)
    { notes: [{ stringIndex: 1, fret: 1 }], durationBeats: 0.5 }, // C4 (60)
    { notes: [{ stringIndex: 0, fret: 0 }], durationBeats: 0.5 } // E4 (64)
  ];

  const options = computeCagedPositionOptions(arpeggioCols, STD_OPEN_MIDI, 'Am', 'min_hand_shift');
  assert.ok(options.length >= 4);
  assert.ok(options.some((o) => o.shapeName === 'E' || o.shapeName === 'A' || o.shapeName === 'C'));
  for (const opt of options) {
    assert.ok(opt.coveragePct >= 0 && opt.coveragePct <= 100);
    for (let i = 0; i < arpeggioCols.length; i++) {
      assert.deepEqual(getColumnMidis(opt.columns[i]), getColumnMidis(arpeggioCols[i]));
    }
  }
});

test('relocateSingleNotePosition preserves pitch and prevents same-string chord collisions', () => {
  const cols: TabColumn[] = [
    {
      notes: [
        { stringIndex: 0, fret: 5 }, // A4 (69)
        { stringIndex: 1, fret: 5 } // E4 (64)
      ],
      durationBeats: 1
    }
  ];

  // Trying to move A4 onto string 1 (B) where E4 already sits must be rejected
  const blocked = relocateSingleNotePosition(cols, STD_OPEN_MIDI, 0, 0, 1, 10);
  assert.equal(blocked.changed, false);
  assert.ok(blocked.error);

  // Moving A4 to string 2 (G) fret 14 succeeds and preserves exact pitch
  const moved = relocateSingleNotePosition(cols, STD_OPEN_MIDI, 0, 0, 2, 14);
  assert.equal(moved.changed, true);
  assert.equal(moved.columns[0].notes[0].stringIndex, 2);
  assert.equal(moved.columns[0].notes[0].fret, 14);
  assert.deepEqual(getColumnMidis(moved.columns[0]), getColumnMidis(cols[0]));
});
