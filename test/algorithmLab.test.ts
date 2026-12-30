import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LAB_MODULES,
  GUITAR_ENGINE_COMPARISON_MATRIX,
  synthesizeDemoAudioPcm,
  computeWaveformSummary,
  summarizeChordEngineRun,
  compareChordEngineRuns,
  summarizeGuitarTranscriptionRun,
  buildLabReportMarkdown
} from '../src/lib/audio/algorithmLab';

test('synthesizeDemoAudioPcm generates finite non-silent audio for all 3 presets', () => {
  const kinds = ['progression', 'arpeggio', 'solo'] as const;
  for (const kind of kinds) {
    const spec = synthesizeDemoAudioPcm(kind, 22050);
    assert.ok(spec.samples.length > 0, `${kind} should produce samples`);
    assert.equal(spec.samples.length, Math.floor(spec.durationSec * 22050));

    let maxAbs = 0;
    for (let i = 0; i < spec.samples.length; i++) {
      const s = spec.samples[i];
      assert.ok(Number.isFinite(s), `${kind} sample ${i} must be finite`);
      const a = Math.abs(s);
      if (a > maxAbs) maxAbs = a;
    }
    assert.ok(maxAbs > 0.5 && maxAbs <= 1.0, `${kind} peak should be normalized, got ${maxAbs}`);
  }

  const prog = synthesizeDemoAudioPcm('progression');
  assert.equal(prog.expectedChords?.length, 4);
  assert.deepEqual(
    prog.expectedChords?.map((c) => c.chord),
    ['Am', 'F', 'C', 'G']
  );

  const arp = synthesizeDemoAudioPcm('arpeggio');
  assert.equal(arp.expectedChords?.length, 2);

  const solo = synthesizeDemoAudioPcm('solo');
  assert.equal(solo.durationSec, 6);
});

test('computeWaveformSummary returns accurate dynamic range and bucket bounds', () => {
  const spec = synthesizeDemoAudioPcm('progression', 22050);
  const summary = computeWaveformSummary(spec.samples, spec.sampleRate, 120);

  assert.equal(summary.buckets.length, 120);
  assert.ok(summary.rms > 0.05);
  assert.ok(summary.peak > summary.rms);
  assert.ok(summary.peakDbFs <= 0 && summary.peakDbFs > -6);
  assert.ok(summary.crestFactorDb > 0);

  for (const b of summary.buckets) {
    assert.ok(b.min <= b.max);
    assert.ok(b.min >= -1.01 && b.max <= 1.01);
  }
});

test('summarizeChordEngineRun and compareChordEngineRuns compute MIR metrics', () => {
  const ref = [
    { startTime: 0, endTime: 3, chord: 'Am', confidence: 0.9 },
    { startTime: 3, endTime: 6, chord: 'F', confidence: 0.85 },
    { startTime: 6, endTime: 9, chord: 'C', confidence: 0.9 },
    { startTime: 9, endTime: 12, chord: 'G', confidence: 0.8 }
  ];
  const pred = [
    { startTime: 0, endTime: 3, chord: 'Am', confidence: 0.8 },
    { startTime: 3, endTime: 6, chord: 'F/C', confidence: 0.6 },
    { startTime: 6, endTime: 9, chord: 'C', confidence: 0.9 },
    { startTime: 9, endTime: 12, chord: 'Em', confidence: 0.5 }
  ];

  const runSummary = summarizeChordEngineRun('test', 'Test Engine', 'Unit', pred, 42.7);
  assert.equal(runSummary.segmentCount, 4);
  assert.equal(runSummary.avgDurationSec, 3);
  assert.equal(runSummary.slashCount, 1);
  assert.equal(runSummary.uniqueChords.length, 4);
  assert.equal(runSummary.elapsedMs, 43);

  const metrics = compareChordEngineRuns(ref, pred);
  assert.ok(metrics.rootAccuracy >= 0.7 && metrics.rootAccuracy <= 0.8);
  assert.ok(metrics.wcsr > 0.4 && metrics.wcsr < 1.0);
  assert.ok(metrics.slashFalsePositiveRate > 0);
});

test('summarizeGuitarTranscriptionRun counts polyphony and expressive articulations', () => {
  const summary = summarizeGuitarTranscriptionRun(
    'swiftf0_onnx',
    'SwiftF0 ONNX',
    {
      engine: 'swiftf0_onnx',
      mode: 'solo',
      events: [
        {
          timeSec: 0,
          durationSec: 0.5,
          midiNotes: [64],
          stringNotes: [{ linkToNext: 'b', ornament: '' }]
        },
        {
          timeSec: 0.5,
          durationSec: 0.5,
          midiNotes: [67, 71],
          stringNotes: [{ ornament: '~' }, { linkToNext: '/' }]
        },
        {
          timeSec: 1.0,
          durationSec: 0.4,
          midiNotes: [69],
          stringNotes: [{ linkToNext: 'h' }]
        },
        {
          timeSec: 1.4,
          durationSec: 0.3,
          midiNotes: [],
          isRest: true
        }
      ],
      asciiSnippet: 'e|--5b7--|',
      notesSummary: '4 notas',
      chordsUsed: ['Em'],
      warnings: []
    },
    125.2
  );

  assert.equal(summary.stepCount, 3);
  assert.equal(summary.totalNotes, 4);
  assert.equal(summary.maxPolyphony, 2);
  assert.equal(summary.bendCount, 1);
  assert.equal(summary.vibratoCount, 1);
  assert.equal(summary.slideCount, 1);
  assert.equal(summary.legatoCount, 1);
  assert.equal(summary.elapsedMs, 125);
});

test('buildLabReportMarkdown includes metadata, tables, and references', () => {
  assert.equal(LAB_MODULES.length, 7);
  assert.ok(GUITAR_ENGINE_COMPARISON_MATRIX.length >= 6);

  const md = buildLabReportMarkdown({
    generatedAtIso: '2026-12-30T12:00:00.000Z',
    audioName: 'Progresión acústica Am → F → C → G (12 s)',
    sampleRate: 22050,
    durationSec: 12,
    fragmentStartSec: 0,
    fragmentEndSec: 6,
    detuningCents: -4.2,
    referenceA4Hz: 438.9,
    tempoBpm: 80,
    beatCount: 16,
    onsetCount: 20,
    meter: '4/4',
    elasticity: 'balanced',
    detectedKey: 'C',
    detectedMode: 'major',
    chordRuns: [
      summarizeChordEngineRun(
        'hpcp_viterbi',
        'HPCP + Viterbi Métrico',
        'Goertzel + Viterbi',
        [{ startTime: 0, endTime: 3, chord: 'Am', confidence: 0.85 }],
        18
      )
    ],
    chordReferenceLabel: 'Referencia sintética esperada',
    chordComparisons: [
      {
        runLabel: 'HPCP + Viterbi Métrico',
        metrics: {
          rootAccuracy: 1,
          wcsr: 0.92,
          slashFalsePositiveRate: 0,
          evaluatedDurationSec: 12,
          predictedSlashCount: 0,
          falsePositiveSlashCount: 0
        }
      }
    ],
    neuralDecoderParams: {
      switchPenalty: 0.38,
      transitionWeight: 0.55,
      minChordProbability: 0.12
    },
    guitarRuns: [],
    externalStatus: {
      configured: false,
      available: false,
      model: 'fretnet'
    }
  });

  assert.match(md, /# Informe del Laboratorio DSP \/ MIR/);
  assert.match(md, /HPCP \+ Viterbi Métrico/);
  assert.match(md, /WCSR/);
  assert.match(md, /switchPenalty=0\.38/);
  assert.match(md, /Ellis, D\. P\. W\. \(2007\)/);
});
