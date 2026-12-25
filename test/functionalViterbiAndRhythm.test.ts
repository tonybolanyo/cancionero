import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDirectedTransitionMatrix,
  buildOvertoneTemplateVector,
  estimateHarmonicRhythmFromChroma,
  parseChordSymbol,
  recognizeChordsWithViterbi
} from '../src/lib/audio/chords';
import { scoreFunctionalChordTransition } from '../src/lib/music/functionalTransitions';
import { suggestNextChords } from '../src/lib/music/harmonyEngine';
import type { WindowedChroma } from '../src/lib/audio/chroma';

function makeWindow(
  startTime: number,
  endTime: number,
  rootIndex: number,
  intervals: number[],
  bassPc: number = rootIndex
): WindowedChroma {
  const { vector } = buildOvertoneTemplateVector(rootIndex, intervals);
  const chroma = Array.from(vector);
  return {
    startTime,
    endTime,
    chroma,
    midChroma: chroma,
    bassEstimate: {
      pitchClass: bassPc,
      pitchName: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][bassPc],
      confidence: 0.9,
      energyRatio: 0.45,
      band: 'bass',
      estimatedMidiNote: 40 + bassPc
    }
  };
}

describe('functionalViterbiAndRhythm (Paso 11)', () => {
  it('scores directed functional transitions asymmetrically (V7→I > I→V7, secondary dominants, Andalusian cadences)', () => {
    const cMajor = { key: 'C', scale: 'major' as const, mode: 'major' as const, confidence: 0.9 };
    const v7ToI = scoreFunctionalChordTransition('G7', 'C', cMajor);
    const iToV7 = scoreFunctionalChordTransition('C', 'G7', cMajor);
    const iiToV = scoreFunctionalChordTransition('Dm', 'G', cMajor);
    const viToIV = scoreFunctionalChordTransition('Am', 'F', cMajor);
    const secDomA7Dm = scoreFunctionalChordTransition('A7', 'Dm', cMajor);
    const tritoneJump = scoreFunctionalChordTransition('C', 'F#', cMajor);

    assert.ok(v7ToI > iToV7 + 0.35, `Expected G7→C (${v7ToI}) to strongly exceed C→G7 (${iToV7})`);
    assert.ok(iiToV > 0.55, `Expected Dm→G to receive strong predominant→dominant bonus, got ${iiToV}`);
    assert.ok(viToIV > 0.5, `Expected Am→F to receive strong pop progression bonus, got ${viToIV}`);
    assert.ok(secDomA7Dm > 0.65, `Expected secondary dominant A7→Dm bonus, got ${secDomA7Dm}`);
    assert.ok(tritoneJump < -0.2, `Expected non-functional tritone jump C→F# penalty, got ${tritoneJump}`);

    // Minor / Harmonic minor / Andalusian cadence (Am - G - F - E7 -> Am)
    const aHarmMinor = { key: 'A', scale: 'minor' as const, mode: 'harmonic_minor' as const, confidence: 0.9 };
    const e7ToAm = scoreFunctionalChordTransition('E7', 'Am', aHarmMinor);
    const amToE7 = scoreFunctionalChordTransition('Am', 'E7', aHarmMinor);
    const fToE7 = scoreFunctionalChordTransition('F', 'E7', aHarmMinor);
    const fToG = scoreFunctionalChordTransition('F', 'G', aHarmMinor);

    assert.ok(e7ToAm > amToE7 + 0.35, `Expected E7→Am (${e7ToAm}) > Am→E7 (${amToE7})`);
    assert.ok(fToE7 > 0.6, `Expected Andalusian bVI→V7 bonus F→E7, got ${fToE7}`);
    assert.ok(fToG > 0.55, `Expected minor bVI→bVII bonus F→G, got ${fToG}`);

    // Verify matrix itself is asymmetric
    const labels = ['C', 'G7', 'Dm', 'Am', 'F'];
    const meta = labels.map(c => {
      const p = parseChordSymbol(c);
      return { chord: c, rootIndex: p.rootIndex, pitchMask: p.pitchMask };
    });
    const mat = buildDirectedTransitionMatrix(meta, cMajor, 1.0);
    const g7ToCMat = mat[1 * labels.length + 0];
    const cToG7Mat = mat[0 * labels.length + 1];
    assert.ok(
      g7ToCMat > cToG7Mat + 0.3,
      `Expected asymmetric transition matrix G7→C (${g7ToCMat}) > C→G7 (${cToG7Mat})`
    );
  });

  it('keeps harmonyEngine.suggestNextChords aligned with shared modal rules', () => {
    const dorianSugs = suggestNextChords('Dm', 'D', 'dorian');
    assert.ok(dorianSugs.some(s => s.chord === 'G'), 'Expected Dorian i (Dm) to suggest major IV (G)');

    const mixoSugs = suggestNextChords('F', 'G', 'mixolydian');
    assert.ok(mixoSugs.some(s => s.chord === 'G'), 'Expected Mixolydian bVII (F) to resolve to I (G)');

    const phrygSugs = suggestNextChords('F', 'E', 'phrygian');
    assert.ok(
      phrygSugs.some(s => s.chord === 'Em' || s.chord === 'E'),
      `Expected Phrygian bII (F) to resolve to Em/E, got ${JSON.stringify(phrygSugs.map(s => s.chord))}`
    );

    const majorV7 = suggestNextChords('G7', 'C', 'major');
    assert.equal(majorV7[0].chord, 'C');
  });

  it('distinguishes slow-ballad vs fast-pop harmonic rhythm and relaxes penalty on section boundaries', () => {
    // Slow ballad: 90 BPM (beat=0.667s, bar=2.667s), 1 chord every 2 bars (5.33s)
    const slowWindows: WindowedChroma[] = [];
    const slowChords = [
      { r: 0, iv: [0, 4, 7] }, // C
      { r: 9, iv: [0, 3, 7] }, // Am
      { r: 5, iv: [0, 4, 7] }, // F
      { r: 7, iv: [0, 4, 7] }  // G
    ];
    const slowHop = 0.667;
    for (let c = 0; c < slowChords.length; c++) {
      for (let k = 0; k < 8; k++) {
        const idx = c * 8 + k;
        slowWindows.push(makeWindow(idx * slowHop, (idx + 1) * slowHop, slowChords[c].r, slowChords[c].iv));
      }
    }
    const slowProfile = estimateHarmonicRhythmFromChroma(slowWindows, {
      detectedTempo: 90,
      meter: '4/4',
      sections: [{ startTime: 0, endTime: 10.67, label: 'Verse' }, { startTime: 10.67, endTime: 22, label: 'Chorus' }]
    });
    assert.equal(slowProfile.regime, 'slow');
    assert.ok(slowProfile.penaltyScale > 1.15, `Expected slow penaltyScale > 1.15, got ${slowProfile.penaltyScale}`);
    // Section boundary frame (idx 16 ~ 10.67s) should have lower penalty multiplier than steady interior (idx 18)
    assert.ok(
      slowProfile.framePenaltyMultipliers[16] < slowProfile.framePenaltyMultipliers[18],
      'Expected section boundary to relax transition penalty relative to steady interior frame'
    );

    // Fast pop: 120 BPM (beat=0.5s, bar=2.0s), 2 chords per bar (1.0s each)
    const fastWindows: WindowedChroma[] = [];
    const fastSeq = [
      { r: 0, iv: [0, 4, 7] },
      { r: 7, iv: [0, 4, 7] },
      { r: 9, iv: [0, 3, 7] },
      { r: 5, iv: [0, 4, 7] },
      { r: 0, iv: [0, 4, 7] },
      { r: 7, iv: [0, 4, 7] },
      { r: 9, iv: [0, 3, 7] },
      { r: 5, iv: [0, 4, 7] }
    ];
    for (let c = 0; c < fastSeq.length; c++) {
      for (let k = 0; k < 2; k++) {
        const idx = c * 2 + k;
        fastWindows.push(makeWindow(idx * 0.5, (idx + 1) * 0.5, fastSeq[c].r, fastSeq[c].iv));
      }
    }
    const fastProfile = estimateHarmonicRhythmFromChroma(fastWindows, {
      detectedTempo: 120,
      meter: '4/4'
    });
    assert.equal(fastProfile.regime, 'fast');
    assert.ok(fastProfile.penaltyScale < 0.92, `Expected fast penaltyScale < 0.92, got ${fastProfile.penaltyScale}`);
  });

  it('decodes slow ballad without over-segmenting and tracks fast pop + secondary dominant A7→Dm', () => {
    // 1. Slow ballad: held C for 8 beats with a 1-beat noisy F glitch in the middle -> stays C
    const ballad: WindowedChroma[] = [];
    for (let i = 0; i < 16; i++) {
      const isSecondHalf = i >= 8;
      const isTransientGlitch = i === 3;
      if (isTransientGlitch) {
        const w = makeWindow(i * 0.65, (i + 1) * 0.65, 5, [0, 4, 7], 0);
        w.chroma = w.chroma.map((v, idx) => (idx === 0 || idx === 4 || idx === 7 ? Math.max(v, 0.55) : v * 0.6));
        w.midChroma = w.chroma;
        ballad.push(w);
      } else {
        ballad.push(
          makeWindow(i * 0.65, (i + 1) * 0.65, isSecondHalf ? 7 : 0, [0, 4, 7], isSecondHalf ? 7 : 0)
        );
      }
    }
    const balladRes = recognizeChordsWithViterbi(ballad, {
      keyContext: { key: 'C', scale: 'major', confidence: 0.9 },
      detectedTempo: 92,
      meter: '4/4'
    });
    assert.deepEqual(
      balladRes.map(s => s.chord),
      ['C', 'G'],
      `Expected slow ballad to absorb transient glitch into ['C', 'G'], got ${JSON.stringify(balladRes.map(s => s.chord))}`
    );

    // 2. Fast pop with secondary dominant resolution: C - A7 - Dm - G7 - C (2 beats each at 120 BPM)
    const prog = [
      { r: 0, iv: [0, 4, 7], b: 0 },     // C
      { r: 9, iv: [0, 4, 7, 10], b: 9 }, // A7 (V7/ii)
      { r: 2, iv: [0, 3, 7], b: 2 },     // Dm (ii)
      { r: 7, iv: [0, 4, 7, 10], b: 7 }, // G7 (V7)
      { r: 0, iv: [0, 4, 7], b: 0 }      // C (I)
    ];
    const popWindows: WindowedChroma[] = [];
    const beats: number[] = [];
    const downbeats: number[] = [];
    let t = 0;
    for (let p = 0; p < prog.length; p++) {
      for (let k = 0; k < 2; k++) {
        beats.push(t);
        if (beats.length % 2 === 1) downbeats.push(t);
        popWindows.push(makeWindow(t, t + 0.5, prog[p].r, prog[p].iv, prog[p].b));
        t += 0.5;
      }
    }
    const popRes = recognizeChordsWithViterbi(popWindows, {
      keyContext: { key: 'C', scale: 'major', confidence: 0.9 },
      detectedTempo: 120,
      beats,
      downbeats,
      meter: '4/4',
      minDurationSec: 0.8
    });
    const seq = popRes.map(s => s.chord);
    assert.ok(seq.includes('A7') || seq.includes('A'), `Expected secondary dominant A7/A in ${JSON.stringify(seq)}`);
    assert.ok(seq.includes('Dm'), `Expected resolved target Dm in ${JSON.stringify(seq)}`);
    assert.equal(seq[0], 'C');
    assert.equal(seq[seq.length - 1], 'C');
  });
});
