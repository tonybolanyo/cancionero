import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BTC_CQT_FMIN_HZ,
  BTC_CQT_BINS_PER_OCTAVE,
  BTC_CQT_N_BINS,
  BTC_CONTEXT_FRAMES,
  BTC_SAMPLE_RATE,
  BTC_VOCAB_SIZE,
  buildBtc170Vocabulary,
  computeLogCqtSpectrogram,
  formatBtcChordLabel,
  planNeuralChordWindows,
  runNeuralChordOnnxInference,
  softmaxLogits
} from '../src/lib/audio/neuralChordEngine';
import {
  decodeNeuralProbsWithFunctionalViterbi,
  type NeuralChordFrameProb
} from '../src/lib/audio/neuralChordAdapter';
import type { SavedChordSegment } from '../src/types/song';

test('buildBtc170Vocabulary generates canonical 170-class chord labels', () => {
  const vocab = buildBtc170Vocabulary();
  assert.equal(vocab.length, BTC_VOCAB_SIZE);
  assert.equal(vocab[168], 'X');
  assert.equal(vocab[169], 'N');

  assert.ok(vocab.includes('C'));
  assert.ok(vocab.includes('Am'));
  assert.ok(vocab.includes('G7'));
  assert.ok(vocab.includes('Fmaj7'));
  assert.ok(vocab.includes('Dm7'));
  assert.ok(vocab.includes('Bm7b5'));
  assert.ok(vocab.includes('Csus2'));
  assert.ok(vocab.includes('Csus4'));
  assert.ok(vocab.includes('Cdim7'));

  assert.equal(formatBtcChordLabel('A:min'), 'Am');
  assert.equal(formatBtcChordLabel('B:hdim7'), 'Bm7b5');
  assert.equal(formatBtcChordLabel('C:maj'), 'C');
  assert.equal(formatBtcChordLabel('N.C.'), 'N');
  assert.equal(formatBtcChordLabel('X'), 'X');
});

test('computeLogCqtSpectrogram outputs normalized finite frames peaking at A3 (220 Hz)', () => {
  const durationSec = 1.0;
  const sampleCount = Math.floor(BTC_SAMPLE_RATE * durationSec);
  const samples = new Float32Array(sampleCount);
  const freqHz = 220;
  for (let i = 0; i < sampleCount; i++) {
    samples[i] = Math.sin((2 * Math.PI * freqHz * i) / BTC_SAMPLE_RATE);
  }

  const cqt = computeLogCqtSpectrogram(samples, BTC_SAMPLE_RATE);
  assert.equal(cqt.nBins, BTC_CQT_N_BINS);
  assert.ok(cqt.nFrames >= 10);
  assert.equal(cqt.data.length, cqt.nFrames * BTC_CQT_N_BINS);

  for (let i = 0; i < cqt.data.length; i++) {
    assert.ok(Number.isFinite(cqt.data[i]), `Non-finite CQT value at index ${i}`);
  }

  // Inspect middle frame for peak bin accuracy near 220 Hz
  const midFrame = Math.floor(cqt.nFrames / 2);
  const rowBase = midFrame * BTC_CQT_N_BINS;
  let peakBin = 0;
  let peakVal = -Infinity;
  for (let b = 0; b < BTC_CQT_N_BINS; b++) {
    if (cqt.data[rowBase + b] > peakVal) {
      peakVal = cqt.data[rowBase + b];
      peakBin = b;
    }
  }
  const expectedBin = Math.round(BTC_CQT_BINS_PER_OCTAVE * Math.log2(freqHz / BTC_CQT_FMIN_HZ));
  assert.ok(
    Math.abs(peakBin - expectedBin) <= 1,
    `Expected peak near bin ${expectedBin} (~220 Hz), got ${peakBin}`
  );
});

test('softmaxLogits handles large values stably and sums to 1', () => {
  const probs = softmaxLogits([1000, 1001, 999]);
  assert.equal(probs.length, 3);
  const sum = probs[0] + probs[1] + probs[2];
  assert.ok(Math.abs(sum - 1) < 1e-5);
  assert.ok(probs[1] > probs[0] && probs[0] > probs[2]);
});

test('runNeuralChordOnnxInference overlaps 108-frame windows and accepts logits or probabilities', async () => {
  const vocab = buildBtc170Vocabulary();
  const cIdx = vocab.indexOf('C');
  const g7Idx = vocab.indexOf('G7');

  // ~12s audio produces > 108 CQT frames so at least 2 overlapping windows are planned
  const samples = new Float32Array(Math.floor(BTC_SAMPLE_RATE * 12));
  for (let i = 0; i < samples.length; i++) {
    samples[i] = 0.4 * Math.sin((2 * Math.PI * 261.63 * i) / BTC_SAMPLE_RATE);
  }

  let calls = 0;
  const res = await runNeuralChordOnnxInference(samples, BTC_SAMPLE_RATE, {
    vocabulary: vocab,
    createSession: async () => ({
      inputNames: ['input'],
      outputNames: ['logits'],
      run: async () => {
        const callIndex = calls++;
        const out = new Float32Array(BTC_CONTEXT_FRAMES * BTC_VOCAB_SIZE);
        for (let t = 0; t < BTC_CONTEXT_FRAMES; t++) {
          const row = t * BTC_VOCAB_SIZE;
          if (callIndex === 0) {
            // Raw logits favoring C
            out.fill(-2, row, row + BTC_VOCAB_SIZE);
            out[row + cIdx] = 5;
          } else {
            // Already-normalized probability distribution favoring G7
            out[row + g7Idx] = 0.9;
            out[row + cIdx] = 0.1;
          }
        }
        return {
          logits: {
            dims: [1, BTC_CONTEXT_FRAMES, BTC_VOCAB_SIZE],
            data: out
          }
        };
      }
    })
  });

  const planned = planNeuralChordWindows(res.frames.length, BTC_CONTEXT_FRAMES);
  assert.ok(planned.length >= 2, 'Expected overlapping multi-window inference');
  assert.equal(calls, planned.length);
  assert.equal(res.vocabulary.length, BTC_VOCAB_SIZE);
  assert.ok(res.frames[0].probs[cIdx] > 0.8);
  const lastFrame = res.frames[res.frames.length - 1];
  assert.ok(lastFrame.probs[g7Idx] > 0.8);
});

test('decodeNeuralProbsWithFunctionalViterbi resolves ambiguous beat, attaches Top-K, merges adjacent, and preserves locked edits', () => {
  const vocab = buildBtc170Vocabulary();
  const cIdx = vocab.indexOf('C');
  const g7Idx = vocab.indexOf('G7');
  const fSharpDimIdx = vocab.indexOf('F#dim');
  const amIdx = vocab.indexOf('Am');

  const makeFrame = (time: number, entries: Array<[number, number]>): NeuralChordFrameProb => {
    const probs = new Float32Array(vocab.length);
    for (const [idx, p] of entries) probs[idx] = p;
    return { time, probs };
  };

  // Beats: [0..1]: G7, [1..2]: G7 (should merge), [2..3]: ambiguous F#dim (0.34) vs C (0.32), [3..4]: C
  const frames: NeuralChordFrameProb[] = [
    makeFrame(0.2, [[g7Idx, 0.86], [cIdx, 0.08], [amIdx, 0.06]]),
    makeFrame(0.6, [[g7Idx, 0.84], [cIdx, 0.10], [amIdx, 0.06]]),
    makeFrame(1.2, [[g7Idx, 0.82], [cIdx, 0.12], [amIdx, 0.06]]),
    makeFrame(1.6, [[g7Idx, 0.80], [cIdx, 0.14], [amIdx, 0.06]]),
    makeFrame(2.2, [[fSharpDimIdx, 0.34], [cIdx, 0.32], [amIdx, 0.20]]),
    makeFrame(2.6, [[fSharpDimIdx, 0.34], [cIdx, 0.32], [amIdx, 0.20]]),
    makeFrame(3.2, [[cIdx, 0.88], [amIdx, 0.08], [g7Idx, 0.04]]),
    makeFrame(3.6, [[cIdx, 0.90], [amIdx, 0.06], [g7Idx, 0.04]])
  ];

  const beats = [0, 1, 2, 3, 4];

  const decoded = decodeNeuralProbsWithFunctionalViterbi(frames, beats, vocab, {
    durationSeconds: 4,
    keyContext: { key: 'C', scale: 'major', mode: 'major', confidence: 0.95 },
    topK: 3
  });

  // Should resolve G7 -> C (merging [0..2] G7 and [2..4] C) rather than jumping through F#dim
  assert.equal(decoded.length, 2);
  assert.equal(decoded[0].chord, 'G7');
  assert.equal(decoded[0].startTime, 0);
  assert.equal(decoded[0].endTime, 2);
  assert.ok(decoded[0].candidates && decoded[0].candidates.length === 3);
  assert.equal(decoded[1].chord, 'C');
  assert.equal(decoded[1].startTime, 2);
  assert.equal(decoded[1].endTime, 4);

  // Now verify locked human edit is strictly preserved
  const lockedEdits: SavedChordSegment[] = [
    { startTime: 2, endTime: 3, chord: 'Am7', confidence: 1, locked: true, editedByUser: true }
  ];
  const withLocked = decodeNeuralProbsWithFunctionalViterbi(frames, beats, vocab, {
    durationSeconds: 4,
    keyContext: { key: 'C', scale: 'major', mode: 'major', confidence: 0.95 },
    lockedChords: lockedEdits
  });

  const preserved = withLocked.find((s) => s.locked === true);
  assert.ok(preserved, 'Locked segment must be preserved');
  assert.equal(preserved?.chord, 'Am7');
  assert.equal(preserved?.startTime, 2);
  assert.equal(preserved?.endTime, 3);
});
