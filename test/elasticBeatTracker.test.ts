import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOnsetStrengthEnvelope,
  refineBeatsForRubato,
  trackBeatsWithEllisDp
} from '../src/lib/audio/elasticBeatTracker';
import { computeLocalTempoCurve, computeSectionTempoCurve } from '../src/lib/audio/tempo';

function synthesizeClickTrack(beatTimes: number[], sampleRate = 8000, durationSec?: number): Float32Array {
  const totalSec = durationSec ?? (beatTimes[beatTimes.length - 1] ?? 1) + 1.0;
  const len = Math.ceil(totalSec * sampleRate);
  const data = new Float32Array(len);

  for (const bt of beatTimes) {
    const start = Math.round(bt * sampleRate);
    const burstLen = Math.round(0.055 * sampleRate);
    for (let i = 0; i < burstLen && start + i < len; i++) {
      const env = Math.exp(-i / (0.015 * sampleRate));
      // Low kick (110 Hz) + bright acoustic strum transient (440 Hz)
      data[start + i] += env * (0.6 * Math.sin((2 * Math.PI * 110 * i) / sampleRate) + 0.35 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
    }
  }
  return data;
}

describe('elasticBeatTracker (Paso 16)', () => {
  it('computes normalized dual-band onset strength envelope with sharp peaks at attacks', () => {
    const clicks = [0.5, 1.0, 1.5, 2.0, 2.5];
    const audio = synthesizeClickTrack(clicks, 8000, 3.2);
    const env = computeOnsetStrengthEnvelope(audio, 8000, 0.01);

    assert.ok(env.envelope.length > 250);
    assert.equal(env.hopSec, 0.01);

    for (const c of clicks) {
      const center = Math.round(c / env.hopSec);
      const localMax = Math.max(...env.envelope.slice(Math.max(0, center - 3), center + 4));
      assert.ok(localMax >= 0.45, `expected strong onset peak near ${c}s, got ${localMax}`);
    }
  });

  it('tracks accelerando (+18% tempo shift) smoothly using Ellis DP in rubato mode', () => {
    // 100 BPM -> 118 BPM gradual accelerando across 24 beats
    const trueBeats: number[] = [];
    let t = 0.4;
    for (let i = 0; i < 24; i++) {
      trueBeats.push(Number(t.toFixed(3)));
      const localBpm = 100 + (i / 23) * 18;
      t += 60 / localBpm;
    }

    const audio = synthesizeClickTrack(trueBeats, 8000, t + 0.6);
    const env = computeOnsetStrengthEnvelope(audio, 8000, 0.01);
    const tracked = trackBeatsWithEllisDp(env.envelope, {
      hopSec: env.hopSec,
      targetBpm: 108,
      elasticity: 'rubato'
    });

    assert.ok(tracked.length >= 20, `expected >= 20 tracked beats, got ${tracked.length}`);

    // Average tracking error against the nearest true beat must stay below 45 ms even at the end
    const errors = tracked.map((bt) =>
      Math.min(...trueBeats.map((tb) => Math.abs(bt - tb)))
    );
    const meanErr = errors.reduce((a, b) => a + b, 0) / errors.length;
    assert.ok(meanErr < 0.045, `expected mean error < 45ms during accelerando, got ${meanErr.toFixed(4)}s`);

    const curve = computeLocalTempoCurve(tracked, { windowBeats: 6 });
    assert.equal(curve.isRubato, true);
    assert.ok(curve.driftBpm > 6, `expected positive accelerando drift > +6 BPM, got ${curve.driftBpm}`);
  });

  it('tracks ritardando (-16% tempo shift) and flags isRubato in refineBeatsForRubato', () => {
    const trueBeats: number[] = [];
    let t = 0.35;
    for (let i = 0; i < 22; i++) {
      trueBeats.push(Number(t.toFixed(3)));
      const localBpm = 122 - (i / 21) * 20;
      t += 60 / localBpm;
    }

    const audio = synthesizeClickTrack(trueBeats, 8000, t + 0.7);
    const refined = refineBeatsForRubato(audio, 8000, {
      targetBpm: 112,
      elasticity: 'balanced'
    });

    assert.ok(refined.beats.length >= 18);
    assert.equal(refined.elasticityUsed, 'balanced');
    assert.equal(refined.tempoCurve.isRubato, true);
    assert.ok(refined.tempoCurve.driftBpm < -6, `expected negative ritardando drift < -6 BPM, got ${refined.tempoCurve.driftBpm}`);
  });

  it('keeps steady metronome beats stable (isRubato: false) and maps per-section BPM', () => {
    const beats: number[] = [];
    for (let i = 0; i < 16; i++) beats.push(i * 0.5); // steady 120 BPM
    const curve = computeLocalTempoCurve(beats);
    assert.equal(curve.globalBpm, 120);
    assert.equal(curve.isRubato, false);
    assert.equal(curve.driftBpm, 0);

    // Variable sections: Verse 100 BPM (0..6s), Chorus 115 BPM (6..12s)
    const secBeats: number[] = [];
    let t = 0;
    while (t < 6.0) {
      secBeats.push(Number(t.toFixed(3)));
      t += 60 / 100;
    }
    while (t < 12.2) {
      secBeats.push(Number(t.toFixed(3)));
      t += 60 / 115;
    }
    const perSection = computeSectionTempoCurve(secBeats, [
      { label: 'Estrofa', startTime: 0, endTime: 6.0 },
      { label: 'Estribillo', startTime: 6.0, endTime: 12.2 }
    ]);
    assert.equal(perSection.points.length, 2);
    assert.equal(perSection.points[0].label, 'Estrofa');
    assert.ok(Math.abs(perSection.points[0].bpm - 100) <= 1.5);
    assert.ok(Math.abs(perSection.points[1].bpm - 115) <= 1.5);
    assert.equal(perSection.isRubato, true);
  });

  it('falls back gracefully to initialBeats on silence or very short clips', () => {
    const silent = new Float32Array(8000 * 3);
    const fallback = [0.5, 1.0, 1.5, 2.0, 2.5];
    const res = refineBeatsForRubato(silent, 8000, {
      targetBpm: 120,
      initialBeats: fallback
    });
    assert.deepEqual(res.beats, fallback);
    assert.equal(res.tempo, 120);
  });
});
