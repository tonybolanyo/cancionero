import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HpcpFrame,
  computeHpcpClarityWeight,
  foldHpcpTo12Bins,
  poolHpcpFramesToBeatWindows,
  poolHpcpFramesWithStats
} from '../src/lib/audio/hpcpPooling';
import type { WindowedChroma } from '../src/lib/audio/chroma';
import { recognizeChordsWithViterbi } from '../src/lib/audio/chords';

describe('hpcpPooling (Paso 7: continuous HPCP -> Viterbi)', () => {
  it('folds 12-bin HPCP and rotates A=0 (Essentia) to C=0 (PITCH_CLASSES)', () => {
    // Essentia layout: A=0, A#=1, B=2, C=3, C#=4, D=5, D#=6, E=7, F=8, F#=9, G=10, G#=11
    const essentiaCMajor = [0, 0, 0, 1.0, 0, 0, 0, 0.9, 0, 0, 0.85, 0];
    const aligned = foldHpcpTo12Bins(essentiaCMajor, { rotateFromA: true, normalize: true });

    assert.equal(aligned.length, 12);
    assert.equal(aligned[0], 1.0); // C
    assert.equal(aligned[4], 0.9); // E
    assert.equal(aligned[7], 0.85); // G
    assert.equal(aligned[9], 0); // A

    // Check A minor: A=0, C=3, E=7
    const essentiaAMinor = [1.0, 0, 0, 0.95, 0, 0, 0, 0.88, 0, 0, 0, 0];
    const alignedAm = foldHpcpTo12Bins(essentiaAMinor, { rotateFromA: true, normalize: true });
    assert.equal(alignedAm[9], 1.0); // A
    assert.equal(alignedAm[0], 0.95); // C
    assert.equal(alignedAm[4], 0.88); // E
  });

  it('folds 36-bin HPCP to 12 bins preserving slightly detuned sub-bins without smearing neighbors', () => {
    const hpcp36 = new Array<number>(36).fill(0);
    // In 36-bin Essentia HPCP (A=0), C is centered at bin 9, E at bin 21, G at bin 30
    // Place C slightly sharp (+1/3 semitone) at bin 10 and E exact at bin 21
    hpcp36[9] = 0.8;
    hpcp36[10] = 1.0;
    hpcp36[21] = 0.9;
    hpcp36[30] = 0.85;

    const folded = foldHpcpTo12Bins(hpcp36, { rotateFromA: true, normalize: true });
    assert.ok(folded[0] >= 0.95, `expected strong C bin, got ${folded[0]}`);
    assert.ok(folded[4] >= 0.9, `expected strong E bin, got ${folded[4]}`);
    assert.ok(folded[7] >= 0.85, `expected strong G bin, got ${folded[7]}`);
    // Adjacent semitone C# (bin 1) must remain near zero
    assert.equal(folded[1], 0);
  });

  it('assigns higher clarity weight to harmonic triads than flat percussive noise or silence', () => {
    const silenceWeight = computeHpcpClarityWeight([1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0], 0.001);
    assert.equal(silenceWeight, 0);

    const triad = [1, 0, 0, 0, 0.95, 0, 0, 0.9, 0, 0, 0, 0];
    const noise = new Array<number>(12).fill(0.95);

    const triadWeight = computeHpcpClarityWeight(triad, 0.1);
    const noiseWeight = computeHpcpClarityWeight(noise, 0.1);

    assert.ok(triadWeight > 0.35, `expected strong triad weight, got ${triadWeight}`);
    assert.equal(noiseWeight, 0, `expected flat broadband noise suppressed, got ${noiseWeight}`);
  });

  it('skips initial percussive attack frames, weights harmonic frames, and preserves bass/voicing hints', () => {
    const windows: WindowedChroma[] = [
      {
        startTime: 0.0,
        endTime: 0.6,
        chroma: new Array<number>(12).fill(0.1),
        midChroma: new Array<number>(12).fill(0.1),
        highChroma: [0.9, 0, 0, 0, 0.8, 0, 0, 0.85, 0, 0, 0, 0],
        bassEstimate: {
          pitchClass: 4, // E bass (C/E inversion test)
          pitchName: 'E',
          confidence: 0.85,
          energyRatio: 0.45,
          band: 'bass'
        },
        lowestMidi: 40,
        centroidMidi: 64
      }
    ];

    const cTriad = [1, 0, 0, 0, 0.95, 0, 0, 0.9, 0, 0, 0, 0];
    const junkAttack = [0.2, 1, 0.2, 0.9, 0, 0.8, 0.1, 0, 0, 0, 0, 0]; // hits right at t=0.01

    const frames: HpcpFrame[] = [
      { startTime: 0.0, endTime: 0.03, hpcp: junkAttack, rms: 0.25 }, // trimmed attack (mid=0.015 < 0.04)
      { startTime: 0.08, endTime: 0.25, hpcp: cTriad, rms: 0.12 },
      { startTime: 0.25, endTime: 0.45, hpcp: cTriad, rms: 0.14 },
      { startTime: 0.45, endTime: 0.59, hpcp: new Array<number>(12).fill(0.95), rms: 0.3 } // flat drum hit
    ];

    const result = poolHpcpFramesWithStats(windows, frames, { hpcpWeight: 0.9 });
    assert.equal(result.coveredWindows, 1);
    assert.equal(result.coverageRatio, 1);

    const w = result.windows[0];
    assert.ok(w.midChroma && w.midChroma[0] > 0.9, `expected C dominant, got ${w.midChroma?.[0]}`);
    assert.ok(w.midChroma && w.midChroma[4] > 0.8, `expected E strong, got ${w.midChroma?.[4]}`);
    assert.ok(w.midChroma && w.midChroma[7] > 0.8, `expected G strong, got ${w.midChroma?.[7]}`);
    // Junk attack note C# (bin 1) should be completely absent from pooled HPCP (only tiny midChroma bleed)
    assert.ok(w.midChroma && w.midChroma[1] < 0.05, `expected attack C# trimmed, got ${w.midChroma?.[1]}`);

    // Bass & voicing metadata must be preserved untouched
    assert.equal(w.bassEstimate?.pitchName, 'E');
    assert.equal(w.lowestMidi, 40);
    assert.equal(w.centroidMidi, 64);
    assert.deepEqual(w.highChroma, windows[0].highChroma);
  });

  it('decodes pooled continuous HPCP windows via recognizeChordsWithViterbi and preserves Top-3 candidates', () => {
    const beatSec = 0.5;
    const numBeats = 16; // 4 beats C, 4 beats G, 4 beats Am, 4 beats F
    const windows: WindowedChroma[] = [];
    const frames: HpcpFrame[] = [];

    const cMaj = [1, 0, 0, 0, 0.92, 0, 0, 0.9, 0, 0, 0, 0];
    const gMaj = [0, 0, 0.9, 0, 0, 0, 0, 1, 0, 0, 0, 0.92];
    const aMin = [0.92, 0, 0, 0, 0.9, 0, 0, 0, 0, 1, 0, 0];
    const fMaj = [0.92, 0, 0, 0, 0, 1, 0, 0, 0, 0.9, 0, 0];

    const chordAtBeat = (b: number) => (b < 4 ? cMaj : b < 8 ? gMaj : b < 12 ? aMin : fMaj);

    for (let b = 0; b < numBeats; b++) {
      const startTime = b * beatSec;
      const endTime = (b + 1) * beatSec;
      windows.push({
        startTime,
        endTime,
        chroma: new Array<number>(12).fill(0),
        midChroma: new Array<number>(12).fill(0)
      });

      const vec = chordAtBeat(b);
      for (let sub = 0; sub < 5; sub++) {
        frames.push({
          startTime: startTime + sub * 0.1,
          endTime: startTime + (sub + 1) * 0.1,
          hpcp: vec,
          rms: 0.12
        });
      }
    }

    const pooled = poolHpcpFramesToBeatWindows(windows, frames);
    const decoded = recognizeChordsWithViterbi(pooled, {
      keyContext: { key: 'C', scale: 'major', confidence: 0.92 },
      detectedTempo: 120,
      beats: Array.from({ length: numBeats }, (_, i) => i * beatSec),
      enableSlashChords: true
    });

    assert.equal(decoded.length, 4);
    assert.deepEqual(
      decoded.map(d => d.chord),
      ['C', 'G', 'Am', 'F']
    );

    for (const seg of decoded) {
      assert.ok(Array.isArray(seg.candidates), `expected candidates on ${seg.chord}`);
      assert.ok(seg.candidates!.length >= 2 && seg.candidates!.length <= 3);
      assert.equal(seg.candidates![0].chord, seg.chord);
    }
  });
});
