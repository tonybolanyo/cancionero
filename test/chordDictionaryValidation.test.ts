import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getGuitarVoicing,
  getPianoVoicing,
  getUkuleleVoicing,
  parseChordIntervals,
  getFrettedStringDetails,
  getPianoNoteDetails,
  GUITAR_TUNINGS
} from '../src/lib/music/chordDiagrams';
import {
  resolveDictionaryChordKey,
  ChordEntry
} from '../src/services/chordDictionaryService';

const STANDARD_OPEN_MIDI = GUITAR_TUNINGS[0].openMidi; // [40, 45, 50, 55, 59, 64]

describe('Chord dictionary integrity & well-formed voicings', () => {
  const dataPath = path.join(process.cwd(), 'data', 'chord-dictionary.json');
  const publicPath = path.join(process.cwd(), 'public', 'data', 'chord-dictionary.json');
  const rawData = fs.readFileSync(dataPath, 'utf8');
  const rawPublic = fs.readFileSync(publicPath, 'utf8');
  const dict = JSON.parse(rawData) as {
    chords: Record<string, ChordEntry>;
    metadata: Record<string, unknown>;
  };

  it('keeps data/chord-dictionary.json and public/data/chord-dictionary.json in sync', () => {
    assert.equal(rawData, rawPublic);
    assert.ok(Object.keys(dict.chords).length >= 400);
  });

  it('has canonical Position 1 voicings for common open and barre chords', () => {
    assert.deepEqual(dict.chords['C'].positions[0].frets, [-1, 3, 2, 0, 1, 0]);
    assert.deepEqual(dict.chords['Am'].positions[0].frets, [-1, 0, 2, 2, 1, 0]);
    assert.deepEqual(dict.chords['G'].positions[0].frets, [3, 2, 0, 0, 0, 3]);
    assert.deepEqual(dict.chords['D'].positions[0].frets, [-1, -1, 0, 2, 3, 2]);
    assert.deepEqual(dict.chords['E'].positions[0].frets, [0, 2, 2, 1, 0, 0]);
    assert.deepEqual(dict.chords['Em'].positions[0].frets, [0, 2, 2, 0, 0, 0]);
    assert.deepEqual(dict.chords['F'].positions[0].frets, [1, 3, 3, 2, 1, 1]);
    assert.equal(dict.chords['F'].positions[0].barre, 1);
    assert.deepEqual(dict.chords['Dm'].positions[0].frets, [-1, -1, 0, 2, 3, 1]);
    assert.deepEqual(dict.chords['A'].positions[0].frets, [-1, 0, 2, 2, 2, 0]);
  });

  it('validates every chord and every position in chord-dictionary.json for geometry, playability, and harmony', () => {
    for (const [chordName, entry] of Object.entries(dict.chords)) {
      assert.ok(entry.positions.length >= 1, `${chordName} must have at least 1 position`);
      const parsed = parseChordIntervals(chordName);
      const allowedPcs = new Set(parsed.intervals.map(iv => (parsed.rootPc + iv) % 12));

      entry.positions.forEach((pos, idx) => {
        assert.equal(pos.frets.length, 6, `${chordName}[${idx}] must have 6 strings`);
        assert.ok(pos.baseFret >= 1, `${chordName}[${idx}] baseFret must be >= 1, got ${pos.baseFret}`);

        const positives = pos.frets.filter(f => f > 0);
        if (positives.length > 0) {
          const minF = Math.min(...positives);
          const maxF = Math.max(...positives);
          assert.ok(maxF - minF <= 3, `${chordName}[${idx}] fret span > 3: ${JSON.stringify(pos.frets)}`);
          for (const f of positives) {
            const rel = f - pos.baseFret + 1;
            assert.ok(
              rel >= 1 && rel <= 4,
              `${chordName}[${idx}] fret ${f} outside 4-fret diagram at baseFret ${pos.baseFret}`
            );
          }
        }

        if (pos.barre !== null) {
          assert.ok(pos.barre >= pos.baseFret, `${chordName}[${idx}] barre < baseFret`);
          const firstIdx = pos.frets.indexOf(pos.barre);
          const lastIdx = pos.frets.lastIndexOf(pos.barre);
          assert.ok(firstIdx >= 0 && lastIdx > firstIdx, `${chordName}[${idx}] invalid barre span`);
          assert.equal(
            pos.frets.slice(0, firstIdx).some(f => f > 0),
            false,
            `${chordName}[${idx}] inverted barre with lower string fretted`
          );
          assert.equal(
            pos.frets.slice(firstIdx).some(f => f === 0),
            false,
            `${chordName}[${idx}] open string inside/above barre`
          );
          assert.equal(
            pos.frets.slice(firstIdx, lastIdx + 1).some(f => f === -1),
            false,
            `${chordName}[${idx}] muted string inside barre`
          );
        }

        const soundedMidi = pos.frets
          .map((f, s) => (f >= 0 ? STANDARD_OPEN_MIDI[s] + f : -1))
          .filter(m => m >= 0);

        assert.ok(soundedMidi.length >= 2, `${chordName}[${idx}] too few sounded strings`);
        for (const m of soundedMidi) {
          assert.ok(
            allowedPcs.has(m % 12),
            `${chordName}[${idx}] sounds non-chord pitch class ${m % 12} (${JSON.stringify(pos.frets)})`
          );
        }
        assert.ok(
          soundedMidi.some(m => m % 12 === parsed.rootPc),
          `${chordName}[${idx}] missing root pitch class`
        );
        if (idx === 0) {
          assert.equal(
            soundedMidi[0] % 12,
            parsed.rootPc,
            `${chordName}[0] lowest sounded note should be root`
          );
        }
      });
    }
  });

  it('resolves enharmonic flat chords and common suffix aliases against the dictionary', () => {
    assert.equal(resolveDictionaryChordKey(dict.chords, 'Bb'), 'A#');
    assert.equal(resolveDictionaryChordKey(dict.chords, 'Ebm7'), 'D#m7');
    assert.equal(resolveDictionaryChordKey(dict.chords, 'Abmaj7'), 'G#maj7');
    assert.equal(resolveDictionaryChordKey(dict.chords, 'CM7'), 'Cmaj7');
    assert.equal(resolveDictionaryChordKey(dict.chords, 'Cminor'), 'Cm');
    assert.equal(resolveDictionaryChordKey(dict.chords, 'Bm7b5'), 'Bm7b5');
    assert.equal(resolveDictionaryChordKey(dict.chords, 'Bø7'), 'Bm7b5');
    assert.equal(resolveDictionaryChordKey(dict.chords, 'C°'), 'Cdim');
    assert.equal(resolveDictionaryChordKey(dict.chords, 'CmMaj7'), 'Cminmaj7');
  });
});

describe('Per-string sounding notes & Roman numeral scale degrees (Nashville-style)', () => {
  it('computes accurate sounding notes and Roman degrees for C, Am, Cm, G7, and Bm7b5', () => {
    const cDetails = getFrettedStringDetails(getGuitarVoicing('C'));
    assert.deepEqual(cDetails.map(d => d.noteName), ['×', 'C', 'E', 'G', 'C', 'E']);
    assert.deepEqual(cDetails.map(d => d.romanDegree), ['×', 'I', 'III', 'V', 'I', 'III']);
    assert.deepEqual(cDetails.map(d => d.isRoot), [false, true, false, false, true, false]);

    const amDetails = getFrettedStringDetails(getGuitarVoicing('Am'));
    assert.deepEqual(amDetails.map(d => d.noteName), ['×', 'A', 'E', 'A', 'C', 'E']);
    assert.deepEqual(amDetails.map(d => d.romanDegree), ['×', 'I', 'V', 'I', 'bIII', 'V']);

    const cmDetails = getFrettedStringDetails(getGuitarVoicing('Cm'));
    assert.deepEqual(cmDetails.map(d => d.noteName), ['×', 'C', 'G', 'C', 'Eb', 'G']);
    assert.deepEqual(cmDetails.map(d => d.romanDegree), ['×', 'I', 'V', 'I', 'bIII', 'V']);

    const g7Details = getFrettedStringDetails(getGuitarVoicing('G7'));
    assert.deepEqual(g7Details.map(d => d.noteName), ['G', 'B', 'D', 'G', 'B', 'F']);
    assert.deepEqual(g7Details.map(d => d.romanDegree), ['I', 'III', 'V', 'I', 'III', 'bVII']);

    const bm7b5Details = getFrettedStringDetails(getGuitarVoicing('Bm7b5'));
    assert.deepEqual(bm7b5Details.map(d => d.noteName), ['×', 'B', 'F', 'A', 'D', '×']);
    assert.deepEqual(bm7b5Details.map(d => d.romanDegree), ['×', 'I', 'bV', 'bVII', 'bIII', '×']);
  });

  it('computes Roman degrees relative to a reference scale when provided', () => {
    // G7 in the key of C major -> G=V, B=VII, D=II, F=IV
    const g7InC = getFrettedStringDetails(getGuitarVoicing('G7'), undefined, 'C');
    assert.deepEqual(g7InC.map(d => d.noteName), ['G', 'B', 'D', 'G', 'B', 'F']);
    assert.deepEqual(g7InC.map(d => d.romanDegree), ['V', 'VII', 'II', 'V', 'VII', 'IV']);
  });

  it('computes sounding notes and Roman degrees for ukulele, alternative guitar tunings, and piano', () => {
    const ukeC = getFrettedStringDetails(getUkuleleVoicing('C'));
    assert.deepEqual(ukeC.map(d => d.noteName), ['G', 'C', 'E', 'C']);
    assert.deepEqual(ukeC.map(d => d.romanDegree), ['V', 'I', 'III', 'I']);

    const dropDD = getFrettedStringDetails(getGuitarVoicing('D', 'Drop D (DADGBE)'), 'Drop D (DADGBE)');
    assert.equal(dropDD[0].noteName, 'D');
    assert.equal(dropDD[0].romanDegree, 'I');

    const pianoAm = getPianoNoteDetails(getPianoVoicing('Am'));
    assert.deepEqual(pianoAm.map(d => d.noteName), ['A', 'C', 'E']);
    assert.deepEqual(pianoAm.map(d => d.romanDegree), ['I', 'bIII', 'V']);
  });

  it('parses slash-extension chords like C6/9 and Cm6/9 without misreading 9 as a bass note', () => {
    const c69 = parseChordIntervals('C6/9');
    assert.equal(c69.rootPc, 0);
    assert.equal(c69.hasExplicitBass, false);
    assert.deepEqual(c69.intervals, [0, 4, 7, 9, 14]);

    const cm69 = parseChordIntervals('Cm6/9');
    assert.equal(cm69.rootPc, 0);
    assert.deepEqual(cm69.intervals, [0, 3, 7, 9, 14]);
  });
});
