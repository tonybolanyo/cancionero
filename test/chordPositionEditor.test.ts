import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  countTotalEditableChords,
  deleteChordAt,
  moveChordBySyllables,
  moveChordToAdjacentLine,
  moveChordToSyllable,
  parseEditableLyricLines,
  renameChordAt
} from '../src/lib/lyrics/chordPositionEditor';
import { recognizeChordsWithViterbi, buildOvertoneTemplateVector } from '../src/lib/audio/chords';
import { insertChordsIntoSyllables } from '../src/lib/lyrics/lyricsChordIntegration';
import type { WindowedChroma } from '../src/lib/audio/chroma';

describe('chordPositionEditor & slow-ballad regressions', () => {
  it('parses mid-word chords, Spanish quotes, leading/trailing chords, headers, and cues losslessly', () => {
    const lyrics = [
      '## Intro',
      '[G]  [D]  [Em]  [Dsus2]',
      '',
      '[G] Hoy traes la voz [D/F#] envuelta en tercio[Em7]pelo,',
      '[Dsus2] un “perdón” de bol[C]sillo,',
      '[G/B] por si acaso el viento [Am]gira. [Dsus4] [D]',
      '> Dinámica: pp'
    ].join('\n');

    const parsed = parseEditableLyricLines(lyrics);
    assert.equal(parsed[0].kind, 'header');
    assert.equal(parsed[1].kind, 'chord-only');
    assert.equal(parsed[1].chords.length, 4);
    assert.equal(parsed[2].kind, 'blank');
    assert.equal(parsed[3].kind, 'lyric');
    assert.equal(parsed[3].chords.length, 3);
    assert.deepEqual(
      parsed[3].chords.map((c) => c.chord),
      ['G', 'D/F#', 'Em7']
    );
    // [Dsus4] and [D] at the end of line 5 are preserved as trailing chords
    assert.equal(parsed[5].chords.length, 4);
    assert.equal(parsed[5].chords[2].isTrailing, true);
    assert.equal(parsed[5].chords[2].chord, 'Dsus4');
    assert.equal(parsed[5].chords[3].isTrailing, true);
    assert.equal(parsed[5].chords[3].chord, 'D');
    assert.equal(parsed[6].kind, 'cue');
    assert.equal(countTotalEditableChords(parsed), 13);
  });

  it('moves chords left/right by syllable and drops onto any target syllable cleanly', () => {
    const line = '[G] Hoy traes la voz en tercio[Em7]pelo,';
    // Move Em7 one syllable left: pe -> cio
    const left = moveChordBySyllables(line, 0, 1, -1);
    assert.equal(left.lyrics, '[G] Hoy traes la voz en ter[Em7]ciopelo,');
    assert.deepEqual(left.selection, { lineIndex: 0, occurrenceIndex: 1 });

    // Drop Em7 straight to word start "ter" (index 6: Hoy(0) tra(1) es(2) la(3) voz(4) en(5) ter(6))
    const jumped = moveChordToSyllable(left.lyrics, 0, 1, 6);
    assert.equal(jumped.lyrics, '[G] Hoy traes la voz en [Em7]terciopelo,');

    // Move right from ter -> cio
    const right = moveChordBySyllables(jumped.lyrics, 0, 1, 1);
    assert.equal(right.lyrics, '[G] Hoy traes la voz en ter[Em7]ciopelo,');
  });

  it('moves trailing chords onto the last syllable, deletes unwanted extras, and renames chords', () => {
    const line = '[G/B] por si acaso el viento [Am]gira. [Dsus4] [D]';
    const deleted = deleteChordAt(line, 0, 2); // Remove extra Dsus4
    assert.equal(deleted.lyrics, '[G/B] por si acaso el viento [Am]gira. [D]');

    // Pull remaining trailing [D] left onto "ra"
    const pulled = moveChordBySyllables(deleted.lyrics, 0, 2, -1);
    assert.equal(pulled.lyrics, '[G/B] por si acaso el viento [Am]gi[D]ra.');

    // Rename [D] to [D7]
    const renamed = renameChordAt(pulled.lyrics, 0, 2, 'D7');
    assert.equal(renamed.lyrics, '[G/B] por si acaso el viento [Am]gi[D7]ra.');
  });

  it('moves chords up/down across adjacent lyric lines preserving punctuation', () => {
    const lyrics = [
      'Hoy traes la voz en terciopelo,',
      '[Dsus2] un “perdón” de bolsillo,'
    ].join('\n');

    const movedUp = moveChordToAdjacentLine(lyrics, 1, 0, -1);
    assert.equal(movedUp.selection?.lineIndex, 0);
    assert.ok(movedUp.lyrics.split('\n')[0].includes('[Dsus2]lo,'));
    assert.equal(movedUp.lyrics.split('\n')[1], 'un “perdón” de bolsillo,');

    const movedBackDown = moveChordToAdjacentLine(movedUp.lyrics, 0, 0, 1);
    assert.equal(movedBackDown.selection?.lineIndex, 1);
    assert.equal(movedBackDown.lyrics.split('\n')[0], 'Hoy traes la voz en terciopelo,');
    assert.ok(movedBackDown.lyrics.split('\n')[1].startsWith('[Dsus2] un “perdón”'));
  });

  it('avoids spurious sus/add9 chatter on slow 63 BPM ballad with faint open-string resonance', () => {
    const beatSec = 60 / 63; // ~0.952s
    const gBase = Array.from(buildOvertoneTemplateVector(7, [0, 4, 7]).vector); // G
    const dBase = Array.from(buildOvertoneTemplateVector(2, [0, 4, 7]).vector); // D
    // Slight ringing G open string during D (mimics false Dsus4 blip)
    const dWithRing = dBase.map((v, i) => (i === 7 ? Math.max(v, 0.28) : v));
    // Slight ringing E open string during D (mimics false Dsus2/Dadd9 blip)
    const dWithE = dBase.map((v, i) => (i === 4 ? Math.max(v, 0.26) : v));

    const windows: WindowedChroma[] = [];
    const makeW = (idx: number, vec: number[], bassPc: number): WindowedChroma => ({
      startTime: idx * beatSec,
      endTime: (idx + 1) * beatSec,
      chroma: vec,
      midChroma: vec,
      bassEstimate: {
        pitchClass: bassPc,
        pitchName: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][bassPc],
        confidence: 0.85,
        energyRatio: 0.45,
        band: 'bass'
      }
    });

    for (let i = 0; i < 4; i++) windows.push(makeW(i, gBase, 7));
    windows.push(makeW(4, dBase, 2));
    windows.push(makeW(5, dWithRing, 2));
    windows.push(makeW(6, dWithE, 2));
    windows.push(makeW(7, dBase, 2));

    const res = recognizeChordsWithViterbi(windows, {
      keyContext: { key: 'G', scale: 'major', confidence: 0.9 },
      detectedTempo: 63,
      meter: '4/4'
    });

    assert.deepEqual(res.map((r) => r.chord), ['G', 'D']);
  });

  it('skips slow-tempo decaying chord bleed (0.45s at 63 BPM) so outgoing chord does not steal syllable 0', () => {
    const lrc = '[00:18.04]Hoy traes la voz envuelta en terciopelo,\n[00:23.62]un “perdón” de bolsillo,';
    const plain = 'Hoy traes la voz envuelta en terciopelo,\nun “perdón” de bolsillo,';
    const chords = [
      { startTime: 18.0, endTime: 24.08, chord: 'G' },     // bleeds 0.46s into line 2
      { startTime: 24.08, endTime: 26.8, chord: 'C' }      // real chord for line 2
    ];

    const out = insertChordsIntoSyllables(plain, chords, {
      lrcText: lrc,
      tempo: 63,
      audioDuration: 28
    });
    const outLines = out.split('\n');
    // Must skip the 0.46s decaying [G] bleed and place [C] directly on the accented syllable (dón) or start
    assert.ok(!outLines[1].includes('[G]'), `Outgoing [G] tail bleed should not appear on line 2: ${outLines[1]}`);
    assert.ok(outLines[1].includes('[C]'), `Expected [C] on line 2: ${outLines[1]}`);
    assert.ok(outLines[1].includes('[C]dón') || outLines[1].startsWith('[C] un'), `Expected [C] on stressed word or start, got: ${outLines[1]}`);
  });
});
