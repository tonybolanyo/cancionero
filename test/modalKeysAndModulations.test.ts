import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectLocalKeysTimeline,
  detectModeAndKeyFromChroma,
  resolveLocalKeyAtTime
} from '../src/lib/audio/keyDetection';
import { getKeyPriorLogProb, recognizeChordsWithViterbi } from '../src/lib/audio/chords';
import type { WindowedChroma } from '../src/lib/audio/chroma';

function rotateChroma(profile: number[], rootOffset: number): number[] {
  const out = new Array<number>(12);
  for (let i = 0; i < 12; i++) {
    out[(i + rootOffset) % 12] = profile[i];
  }
  return out;
}

describe('modalKeysAndModulations (Paso 10)', () => {
  it('detects harmonic_minor, dorian, mixolydian, and phrygian modal profiles', () => {
    // D Dorian: strong D, F, A, G, C, B (raised 6th)
    const dDorian = rotateChroma([1.0, 0.05, 0.55, 0.85, 0.05, 0.72, 0.05, 0.82, 0.05, 0.78, 0.52, 0.05], 2);
    const estDorian = detectModeAndKeyFromChroma(dDorian);
    assert.equal(estDorian.root, 'D');
    assert.equal(estDorian.mode, 'dorian');

    // G Mixolydian: strong G, B, D, C, F (b7)
    const gMixo = rotateChroma([1.0, 0.05, 0.5, 0.05, 0.75, 0.65, 0.05, 0.82, 0.05, 0.55, 0.78, 0.05], 7);
    const estMixo = detectModeAndKeyFromChroma(gMixo);
    assert.equal(estMixo.root, 'G');
    assert.equal(estMixo.mode, 'mixolydian');

    // A Harmonic minor: strong A, C, E, F, G# (leading tone 11)
    const aHarm = rotateChroma([1.0, 0.05, 0.5, 0.82, 0.05, 0.55, 0.05, 0.85, 0.65, 0.05, 0.05, 0.76], 9);
    const estHarm = detectModeAndKeyFromChroma(aHarm);
    assert.equal(estHarm.root, 'A');
    assert.equal(estHarm.mode, 'harmonic_minor');

    // E Phrygian: strong E, F (b2), G, A, B, C, D
    const ePhryg = rotateChroma([1.0, 0.78, 0.05, 0.76, 0.62, 0.62, 0.05, 0.8, 0.65, 0.05, 0.55, 0.05], 4);
    const estPhryg = detectModeAndKeyFromChroma(ePhryg);
    assert.equal(estPhryg.root, 'E');
    assert.equal(estPhryg.mode, 'phrygian');
  });

  it('tracks +1 semitone final-chorus modulation and absorbs short key glitches via hysteresis', () => {
    const cMajProfile = [1.0, 0.05, 0.5, 0.05, 0.75, 0.65, 0.05, 0.85, 0.05, 0.58, 0.05, 0.45];
    const cSharpMajProfile = rotateChroma(cMajProfile, 1);
    const fSharpGlitch = rotateChroma(cMajProfile, 6);

    const windows: WindowedChroma[] = [];
    for (let t = 0; t < 70; t += 2) {
      let chroma = cMajProfile;
      if (t >= 20 && t < 24) {
        chroma = fSharpGlitch; // 4s transient outlier (< 9s hysteresis)
      } else if (t >= 38) {
        chroma = cSharpMajProfile; // 32s modulation up +1 semitone
      }
      windows.push({
        startTime: t,
        endTime: t + 2,
        chroma,
        rmsEnergy: 0.2
      });
    }

    const timeline = detectLocalKeysTimeline(windows, {
      windowDurationSec: 16,
      hopDurationSec: 8,
      minSegmentDurationSec: 9
    });

    assert.equal(timeline.length, 2, `expected 2 stable key segments (C -> C#), got ${JSON.stringify(timeline)}`);
    assert.equal(timeline[0].key, 'C');
    assert.equal(timeline[1].key, 'C#');
    assert.equal(resolveLocalKeyAtTime(timeline, 10)?.key, 'C');
    assert.equal(resolveLocalKeyAtTime(timeline, 60)?.key, 'C#');
  });

  it('never penalizes major E dominant in Andalusian cadence (Am - G - F - E) under harmonic_minor or phrygian', () => {
    const eHarmPrior = getKeyPriorLogProb('E', { key: 'A', scale: 'minor', mode: 'harmonic_minor', confidence: 0.9 });
    const ePhrygPrior = getKeyPriorLogProb('E', { key: 'E', scale: 'minor', mode: 'phrygian', confidence: 0.9 });
    const gDorianPrior = getKeyPriorLogProb('G', { key: 'D', scale: 'minor', mode: 'dorian', confidence: 0.9 });
    const fMixoPrior = getKeyPriorLogProb('F', { key: 'G', scale: 'major', mode: 'mixolydian', confidence: 0.9 });

    assert.ok(eHarmPrior > 0.5, `expected positive prior for E in A harmonic_minor, got ${eHarmPrior}`);
    assert.ok(ePhrygPrior > 0.5, `expected positive prior for E in E phrygian, got ${ePhrygPrior}`);
    assert.ok(gDorianPrior > 0.5, `expected positive prior for G (IV) in D dorian, got ${gDorianPrior}`);
    assert.ok(fMixoPrior > 0.5, `expected positive prior for F (bVII) in G mixolydian, got ${fMixoPrior}`);
  });

  it('feeds time-varying localKeys into recognizeChordsWithViterbi per frame', () => {
    const beatSec = 0.5;
    const cMaj = [1, 0, 0, 0, 0.9, 0, 0, 0.85, 0, 0, 0, 0];
    const cSharpMaj = [0, 1, 0, 0, 0, 0.9, 0, 0, 0.85, 0, 0, 0];

    const windows: WindowedChroma[] = [];
    for (let i = 0; i < 16; i++) {
      const vec = i < 8 ? cMaj : cSharpMaj;
      windows.push({
        startTime: i * beatSec,
        endTime: (i + 1) * beatSec,
        chroma: vec,
        midChroma: vec
      });
    }

    const decoded = recognizeChordsWithViterbi(windows, {
      keyContext: { key: 'C', scale: 'major', confidence: 0.9 },
      localKeys: [
        { startTime: 0, endTime: 4, key: 'C', scale: 'major', mode: 'major', confidence: 0.9 },
        { startTime: 4, endTime: 8, key: 'C#', scale: 'major', mode: 'major', confidence: 0.9 }
      ],
      detectedTempo: 120,
      beats: windows.map(w => w.startTime)
    });

    assert.deepEqual(
      decoded.map(d => d.chord),
      ['C', 'C#']
    );
  });
});
