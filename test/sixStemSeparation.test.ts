import test from 'node:test';
import assert from 'node:assert/strict';

import {
  mixHarmonicStems,
  routeAnalysisByStems
} from '../src/lib/audio/stemRouter';
import {
  DEMUCS_6S_OUTPUT_ORDER,
  HTDEMUCS_6S_MODEL_URLS,
  STEM_NAMES,
  unpackOnnxStemOutput,
  validateStemModelUrl
} from '../src/lib/audio/stemStorage';

test('unpackOnnxStemOutput unpacks htdemucs_6s [1, 6, 2, samples] tensor in canonical order', () => {
  const samples = 8;
  const data = new Float32Array(6 * 2 * samples);
  // Fill each stem/channel with a unique recognizable value
  for (let s = 0; s < 6; s++) {
    for (let i = 0; i < samples; i++) {
      data[s * 2 * samples + i] = (s + 1) * 0.1; // left
      data[s * 2 * samples + samples + i] = -(s + 1) * 0.1; // right
    }
  }

  const unpacked = unpackOnnxStemOutput(
    { stems: { data, dims: [1, 6, 2, samples] } },
    samples
  );

  assert.deepEqual(Object.keys(unpacked), [...DEMUCS_6S_OUTPUT_ORDER]);
  for (let s = 0; s < 6; s++) {
    const stem = DEMUCS_6S_OUTPUT_ORDER[s];
    const entry = unpacked[stem];
    assert.ok(entry, `Missing stem ${stem}`);
    assert.ok(Math.abs(entry.left[0] - (s + 1) * 0.1) < 1e-5);
    assert.ok(Math.abs(entry.right[0] + (s + 1) * 0.1) < 1e-5);
  }
});

test('unpackOnnxStemOutput supports 6 named outputs and preserves 4-stem compatibility', () => {
  const samples = 4;
  const named6: Record<string, { data: Float32Array; dims: number[] }> = {};
  for (let s = 0; s < DEMUCS_6S_OUTPUT_ORDER.length; s++) {
    const name = DEMUCS_6S_OUTPUT_ORDER[s];
    named6[name] = {
      data: new Float32Array(samples).fill(0.05 * (s + 1)),
      dims: [1, 1, samples]
    };
  }
  const res6 = unpackOnnxStemOutput(named6, samples);
  assert.ok(res6.guitar && res6.piano);
  assert.ok(Math.abs(res6.guitar.left[0] - 0.25) < 1e-5);
  assert.ok(Math.abs(res6.piano.left[0] - 0.30) < 1e-5);

  const data4 = new Float32Array(4 * 2 * samples).fill(0.2);
  const res4 = unpackOnnxStemOutput(
    { out: { data: data4, dims: [1, 4, 2, samples] } },
    samples
  );
  assert.equal(Object.keys(res4).length, 4);
  assert.equal(res4.guitar, undefined);
  assert.equal(res4.piano, undefined);
});

test('unpackOnnxStemOutput handles [6, 2, samples] and mono [1, 6, samples]', () => {
  const samples = 6;
  const data3d = new Float32Array(6 * 2 * samples);
  for (let s = 0; s < 6; s++) {
    data3d[s * 2 * samples] = (s + 1) * 0.11;
    data3d[s * 2 * samples + samples] = (s + 1) * 0.12;
  }
  const res3d = unpackOnnxStemOutput({ out: { data: data3d, dims: [6, 2, samples] } }, samples);
  assert.ok(Math.abs(res3d.guitar!.left[0] - 0.55) < 1e-5);
  assert.ok(Math.abs(res3d.piano!.right[0] - 0.72) < 1e-5);

  const dataMono = new Float32Array(6 * samples);
  for (let s = 0; s < 6; s++) {
    dataMono[s * samples] = (s + 1) * 0.09;
  }
  const resMono = unpackOnnxStemOutput({ out: { data: dataMono, dims: [1, 6, samples] } }, samples);
  assert.ok(Math.abs(resMono.guitar!.left[0] - 0.45) < 1e-5);
  assert.ok(Math.abs(resMono.piano!.right[0] - 0.54) < 1e-5);
});

test('mixHarmonicStems and routeAnalysisByStems prioritize guitar and piano cleanly', () => {
  assert.equal(mixHarmonicStems({}), undefined);

  const guitar = new Float32Array([0.6, -0.6]);
  const piano = new Float32Array([0.4, 0.2]);
  const other = new Float32Array([0.2, 0.1]);
  const bass = new Float32Array([0.5, 0.5]);
  const drums = new Float32Array([0.8, 0.0]);
  const vocals = new Float32Array([0.3, -0.3]);

  assert.equal(mixHarmonicStems({ guitar }), guitar);

  const mixed = mixHarmonicStems({ guitar, piano, other });
  assert.ok(mixed);
  assert.equal(mixed.length, 2);
  const expected0 = (0.6 + 0.4 + 0.2) / Math.sqrt(3);
  assert.ok(Math.abs(mixed[0] - expected0) < 1e-5);

  const routed = routeAnalysisByStems({ vocals, bass, drums, other, guitar, piano });
  assert.equal(routed.mode, 'full_stems');
  assert.equal(routed.availableStems.length, STEM_NAMES.length);
  assert.equal(routed.guitarSignal, guitar);
  assert.equal(routed.pianoSignal, piano);
  assert.equal(routed.bassSignal, bass);
  assert.equal(routed.rhythmSignal, drums);
  assert.equal(routed.vocalSignal, vocals);
  assert.ok(routed.harmonySignal && routed.harmonySignal !== other);
  assert.ok(routed.notes.some((n) => n.includes('guitar') && n.includes('piano')));
});

test('HTDEMUCS_6S_MODEL_URLS pass URL validation', () => {
  assert.ok(HTDEMUCS_6S_MODEL_URLS.length >= 2);
  for (const url of HTDEMUCS_6S_MODEL_URLS) {
    const check = validateStemModelUrl(url);
    assert.equal(check.valid, true, `Invalid preset URL: ${url}`);
    assert.ok(url.endsWith('.onnx'));
  }
});
