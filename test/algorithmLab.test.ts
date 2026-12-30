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
  buildLabReportMarkdown,
  deriveCleanSongTitleFromFilename,
  formatChordProgressionSummary,
  buildSavedAudioAnalysisFromLab,
  buildSongPatchFromLab,
  buildNewSongDataFromLab
} from '../src/lib/audio/algorithmLab';
import type { Song } from '../src/types/song';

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

test('workshop helpers derive titles, format chord progressions, and build saved analysis', () => {
  assert.equal(deriveCleanSongTitleFromFilename('mi_balada_acustica.wav'), 'Mi balada acustica');
  assert.equal(deriveCleanSongTitleFromFilename(''), 'Nueva Composición');
  assert.equal(
    formatChordProgressionSummary([
      { startTime: 0, endTime: 2, chord: 'Am' },
      { startTime: 2, endTime: 4, chord: 'Am' },
      { startTime: 4, endTime: 6, chord: 'F' },
      { startTime: 6, endTime: 8, chord: 'C' }
    ]),
    'Am - F - C'
  );

  const chordRun = summarizeChordEngineRun(
    'btc170_onnx',
    'BTC-170 ONNX',
    'Transformer',
    [
      { startTime: 0, endTime: 3, chord: 'Am', confidence: 0.91 },
      { startTime: 3, endTime: 6, chord: 'G', confidence: 0.82 }
    ],
    200
  );
  const analysis = buildSavedAudioAnalysisFromLab({
    tempoBpm: 91.7,
    key: 'Am',
    scale: 'Menor',
    timeSignature: '4/4',
    detuningCents: -3.4,
    referenceA4Hz: 439.1,
    durationSec: 12.34,
    beats: [0.2, 0.85],
    chosenChordRun: chordRun,
    nowIso: '2026-12-30T12:00:00.000Z'
  });

  assert.equal(analysis.tempo, 92);
  assert.equal(analysis.key, 'A');
  assert.equal(analysis.scale, 'Menor');
  assert.equal(analysis.chordProgression, 'Am - G');
  assert.equal(analysis.pipelineTag, 'algorithm-lab:btc170_onnx');
  assert.equal(analysis.chords?.length, 2);
});

test('buildSongPatchFromLab preserves untouched fields and applies selected updates', () => {
  const existing: Song = {
    id: 'cancion-prueba',
    title: 'Canción de prueba',
    status: 'draft',
    year: 2026,
    genre: 'Autor',
    key: 'C',
    tempo: 80,
    timeSignature: '4/4',
    lyrics: '## Estrofa 1\n[C] Hola mundo',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };

  const guitarRun = summarizeGuitarTranscriptionRun(
    'swiftf0_onnx',
    'SwiftF0 ONNX',
    {
      engine: 'swiftf0_onnx',
      mode: 'solo',
      events: [{ timeSec: 0, durationSec: 0.5, midiNotes: [64] }],
      asciiSnippet: 'e|--0--2--|',
      notesSummary: '1 nota',
      chordsUsed: ['Em'],
      warnings: []
    },
    55
  );

  const chordRun = summarizeChordEngineRun(
    'hpcp_viterbi',
    'HPCP + Viterbi',
    'Viterbi',
    [{ startTime: 0, endTime: 4, chord: 'G', confidence: 0.88 }],
    30
  );

  const patched = buildSongPatchFromLab(
    existing,
    {
      tempoBpm: 104,
      key: 'G',
      timeSignature: '3/4',
      referenceA4Hz: 440,
      chosenChordRun: chordRun,
      chosenGuitarRun: guitarRun,
      nowIso: '2026-12-30T12:00:00.000Z'
    },
    { applyMetadata: true, applyChordsAnalysis: true, appendGuitarTab: true }
  );

  assert.equal(patched.title, 'Canción de prueba');
  assert.equal(patched.tempo, 104);
  assert.equal(patched.key, 'G');
  assert.equal(patched.timeSignature, '3/4');
  assert.equal(patched.hasAudioAnalysis, true);
  assert.equal(patched.audioAnalysis?.chordProgression, 'G');
  assert.match(patched.lyrics, /Hola mundo/);
  assert.match(patched.lyrics, /Tablatura \(SwiftF0 ONNX\)/);
  assert.match(patched.lyrics, /e\|--0--2--\|/);

  const noMetaPatch = buildSongPatchFromLab(
    existing,
    { tempoBpm: 120, key: 'D', chosenChordRun: chordRun },
    { applyMetadata: false, applyChordsAnalysis: false, appendGuitarTab: false }
  );
  assert.equal(noMetaPatch.tempo, 80);
  assert.equal(noMetaPatch.key, 'C');
  assert.equal(noMetaPatch.lyrics, existing.lyrics);
});

test('buildNewSongDataFromLab generates draft song payload with chords and optional tab', () => {
  const chordRun = summarizeChordEngineRun(
    'hpcp_viterbi',
    'HPCP + Viterbi',
    'Viterbi',
    [
      { startTime: 0, endTime: 3, chord: 'Em', confidence: 0.9 },
      { startTime: 3, endTime: 6, chord: 'D', confidence: 0.85 }
    ],
    22
  );
  const guitarRun = summarizeGuitarTranscriptionRun(
    'basic_pitch_onnx',
    'Basic Pitch ONNX',
    {
      engine: 'basic_pitch_onnx',
      mode: 'arpeggio',
      events: [{ timeSec: 0, durationSec: 0.5, midiNotes: [52, 59] }],
      asciiSnippet: 'B|--0--|\nG|--0--|',
      notesSummary: '2 notas',
      chordsUsed: ['Em'],
      warnings: []
    },
    90
  );

  const created = buildNewSongDataFromLab(
    'Demo nocturna',
    {
      tempoBpm: 88,
      key: 'Em',
      timeSignature: '6/8',
      beats: [0.35, 1.0],
      chosenChordRun: chordRun,
      chosenGuitarRun: guitarRun
    },
    { appendGuitarTab: true }
  );

  assert.equal(created.title, 'Demo nocturna');
  assert.equal(created.tempo, 88);
  assert.equal(created.key, 'Em');
  assert.equal(created.timeSignature, '6/8');
  assert.equal(created.tempoOffset, 0.35);
  assert.equal(created.chordProgression, 'Em - D');
  assert.match(created.suggestedLyricsChords || '', /\[Em\]  \[D\]/);
  assert.match(created.suggestedLyricsChords || '', /Tablatura \(Basic Pitch ONNX\)/);
});

