import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStemChunkPlan,
  buildStemStorageKey,
  createTriangularWindow,
  encodeAudioToWavBlob,
  resampleLinear,
  unpackOnnxStemOutput,
  validateStemModelUrl
} from '../src/lib/audio/stemStorage';

test('stem storage keys sanitize scope names deterministically', () => {
  const key = buildStemStorageKey('take:1/demo song.mp3', 'vocals');
  assert.match(key, /^stem__[a-zA-Z0-9_-]+__vocals$/);
  assert.equal(key, buildStemStorageKey('take:1/demo song.mp3', 'vocals'));
});

test('validateStemModelUrl accepts http(s) and rejects unsafe protocols', () => {
  assert.equal(validateStemModelUrl('https://huggingface.co/repo/model.onnx').valid, true);
  assert.equal(validateStemModelUrl('http://localhost:8000/model.onnx').valid, true);
  assert.equal(validateStemModelUrl('javascript:alert(1)').valid, false);
  assert.equal(validateStemModelUrl('file:///etc/passwd').valid, false);
  assert.equal(validateStemModelUrl('').valid, false);
});

test('encodeAudioToWavBlob writes valid 16-bit PCM RIFF WAV header and payload', async () => {
  const sr = 16000;
  const n = 160;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.5;
    right[i] = -left[i];
  }

  const stereoWav = encodeAudioToWavBlob(left, right, sr);
  assert.equal(stereoWav.type, 'audio/wav');
  assert.equal(stereoWav.size, 44 + n * 2 * 2);
  const view = new DataView(await stereoWav.arrayBuffer());
  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11));
  assert.equal(riff, 'RIFF');
  assert.equal(wave, 'WAVE');
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(24, true), sr);
  assert.equal(view.getUint16(34, true), 16);

  const monoWav = encodeAudioToWavBlob(left, null, sr);
  assert.equal(monoWav.size, 44 + n * 2);
});

test('resampleLinear resamples lengths accurately and preserves identity rate', () => {
  const src = new Float32Array([0, 0.5, 1.0, 0.5, 0, -0.5, -1.0, -0.5]);
  const same = resampleLinear(src, 44100, 44100);
  assert.equal(same.length, src.length);
  assert.equal(same[2], src[2]);

  const up = resampleLinear(src, 22050, 44100);
  assert.equal(up.length, 16);
  const down = resampleLinear(up, 44100, 22050);
  assert.equal(down.length, 8);
});

test('buildStemChunkPlan and createTriangularWindow cover all samples smoothly', () => {
  const shortPlan = buildStemChunkPlan(500, 1000, 200);
  assert.equal(shortPlan.length, 1);
  assert.equal(shortPlan[0].validLength, 500);

  const longPlan = buildStemChunkPlan(2500, 1000, 250);
  assert.ok(longPlan.length >= 3);
  assert.equal(longPlan[0].startSample, 0);
  const last = longPlan[longPlan.length - 1];
  assert.equal(last.startSample + last.validLength, 2500);

  const win = createTriangularWindow(9);
  assert.ok(Math.abs(win[4] - 1) < 1e-6);
  assert.ok(Math.abs(win[0] - win[8]) < 1e-6);
  assert.ok(win[0] > 0);
});

test('unpackOnnxStemOutput handles 4D stacked, 3D mono, and named outputs', () => {
  const samples = 4;

  // Case 1: [1, 4, 2, samples] Demucs standard order: drums, bass, other, vocals
  const data4d = new Float32Array(1 * 4 * 2 * samples);
  for (let s = 0; s < 4; s++) {
    for (let ch = 0; ch < 2; ch++) {
      for (let i = 0; i < samples; i++) {
        data4d[s * 2 * samples + ch * samples + i] = (s + 1) * 0.1 + ch * 0.01;
      }
    }
  }
  const res4d = unpackOnnxStemOutput({ out: { data: data4d, dims: [1, 4, 2, samples] } }, samples);
  assert.ok(Math.abs(res4d.drums.left[0] - 0.1) < 1e-5);
  assert.ok(Math.abs(res4d.drums.right[0] - 0.11) < 1e-5);
  assert.ok(Math.abs(res4d.bass.left[0] - 0.2) < 1e-5);
  assert.ok(Math.abs(res4d.other.left[0] - 0.3) < 1e-5);
  assert.ok(Math.abs(res4d.vocals.left[0] - 0.4) < 1e-5);

  // Case 2: [1, 4, samples] mono per stem
  const dataMono = new Float32Array([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4]);
  const resMono = unpackOnnxStemOutput({ out: { data: dataMono, dims: [1, 4, samples] } }, samples);
  assert.equal(resMono.drums.left[0], 1);
  assert.equal(resMono.vocals.right[3], 4);

  // Case 3: 4 separate named outputs
  const named = unpackOnnxStemOutput(
    {
      drums: { data: new Float32Array(samples).fill(0.5), dims: [1, samples] },
      bass: { data: new Float32Array(samples).fill(0.6), dims: [1, samples] },
      other: { data: new Float32Array(samples).fill(0.7), dims: [1, samples] },
      vocals: { data: new Float32Array(samples).fill(0.8), dims: [1, samples] }
    },
    samples
  );
  assert.ok(Math.abs(named.bass.left[0] - 0.6) < 1e-5);
  assert.ok(Math.abs(named.vocals.right[0] - 0.8) < 1e-5);
});
