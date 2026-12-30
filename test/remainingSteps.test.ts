import test from 'node:test';
import assert from 'node:assert/strict';
import { songToMarkdown, markdownToSong } from '../src/utils/markdownParser';
import {
  formatLyricLineWithBarlines,
  findActiveAudioChord,
  findActiveAudioSection,
  parseMeterBeatsPerBar
} from '../src/lib/lyrics/lyricBarlines';
import {
  forceAlignReferenceLyrics,
  normalizeAlignmentToken,
  phoneticSkeleton,
  tokenSimilarity
} from '../src/lib/lyrics/forcedAlignment';
import {
  extractStereoMidSidePseudoStems,
  computeVocalActivityFromStem,
  routeAnalysisByStems,
  applyVocalActivityToSections
} from '../src/lib/audio/stemRouter';
import {
  decodeNeuralProbsToBeatChords,
  probeWebGpuChordSupport,
  resolveChordEngineMode
} from '../src/lib/audio/neuralChordAdapter';
import {
  normalizeChordSymbol,
  evaluateChordAlignment,
  evaluateBeatTracking,
  evaluateLrcAlignment,
  evaluateSongBenchmark,
  extractCalibrationSamples
} from '../src/lib/audio/benchmarkMetrics';
import type { SavedMusicalSection, Song } from '../src/types/song';

test('Paso 17: capoFret round-trips in markdown frontmatter and barlines format chord lines', () => {
  const song: Song = {
    id: 'prueba-capo',
    title: 'Prueba Capo',
    status: 'draft',
    year: 2026,
    genre: 'Acústica',
    key: 'F#m',
    capoFret: 2,
    timeSignature: '4/4',
    lyrics: '[Estrofa]\n[Am] [G] [F] [E]',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };

  const md = songToMarkdown(song);
  assert.match(md, /^capoFret: 2$/m);

  const parsed = markdownToSong(md, 'prueba-capo');
  assert.equal(parsed.capoFret, 2);

  // Clamp out-of-range capoFret cleanly
  const clamped = markdownToSong(md.replace('capoFret: 2', 'capoFret: 14'), 'prueba-capo');
  assert.equal(clamped.capoFret, 9);

  // Barline formatting & meter parsing
  assert.equal(parseMeterBeatsPerBar('3/4'), 3);
  assert.equal(parseMeterBeatsPerBar('6/8'), 6);
  const formatted = formatLyricLineWithBarlines('[Am] [G]', { meter: '4/4' });
  assert.equal(formatted, '| [Am]·· [G]·· |');

  // Active chord/section lookup without LRC
  const chords = [
    { startTime: 0, endTime: 4, chord: 'Am' },
    { startTime: 4, endTime: 8, chord: 'G' }
  ];
  const sections: SavedMusicalSection[] = [
    { id: 's1', type: 'Estrofa', label: 'Estrofa 1', startTime: 0, endTime: 8, confidence: 0.9, avgRms: 0.2 }
  ];
  assert.equal(findActiveAudioChord(chords, 5.2)?.chord, 'G');
  assert.equal(findActiveAudioSection(sections, 5.2)?.label, 'Estrofa 1');
});

test('Paso 18: forced alignment transfers word timestamps without altering author lyrics or chords', () => {
  assert.equal(normalizeAlignmentToken('¡Corazón,'), 'corazon');
  assert.equal(phoneticSkeleton('corazon'), phoneticSkeleton('korason'));
  assert.ok(tokenSimilarity('lluvia', 'yuvia') >= 0.9);

  const authorLyrics = [
    '[Estrofa]',
    '[Am]Hola, corazón de [G]lluvia',
    'Volverás [F]cuando salga el [C]sol'
  ].join('\n');

  const asrSegments = [
    { start: 1.2, end: 3.6, text: 'ola korason de yuvia' },
    { start: 9.0, end: 12.2, text: 'bolberas kuando salga el sol' }
  ];

  const aligned = forceAlignReferenceLyrics(authorLyrics, asrSegments, {
    minInstrumentalGapSec: 3.5,
    preserveChords: true
  });

  assert.equal(aligned.lines.length, 2);
  // Original casing, punctuation, accents, and [Chords] remain untouched
  assert.equal(aligned.lines[0].text, '[Am]Hola, corazón de [G]lluvia');
  assert.equal(aligned.lines[1].text, 'Volverás [F]cuando salga el [C]sol');
  assert.ok(aligned.matchRate >= 0.85, `Expected high phonetic matchRate, got ${aligned.matchRate}`);
  assert.ok(aligned.lines[0].time >= 1.0 && aligned.lines[0].time <= 1.5);
  assert.ok(aligned.lines[1].time >= 8.8 && aligned.lines[1].time <= 9.5);
  assert.ok(aligned.enhancedLrc.includes('<'));
  assert.equal(aligned.instrumentalGaps.length, 1);
  assert.ok(aligned.instrumentalGaps[0].durationSec >= 5.0);
});

test('Paso 19: stem router routes 4 stems, computes vocal VAD, and supports Mid/Side pseudo-stems', () => {
  const sr = 8000;
  const len = sr * 4;
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  const vocals = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const bassTone = Math.sin(2 * Math.PI * 80 * t) * 0.4;
    const sideTone = Math.sin(2 * Math.PI * 880 * t) * 0.25;
    left[i] = bassTone + sideTone;
    right[i] = bassTone - sideTone;
    // Vocal only active during seconds 2..4
    if (t >= 2) vocals[i] = Math.sin(2 * Math.PI * 300 * t) * 0.3;
  }

  const pseudo = extractStereoMidSidePseudoStems(left, right, sr);
  assert.equal(pseudo.bass.length, len);
  assert.equal(pseudo.other.length, len);

  const routing = routeAnalysisByStems({
    bass: pseudo.bass,
    other: pseudo.other,
    vocals
  });
  assert.equal(routing.mode, 'full_stems');
  assert.equal(routing.bassSignal, pseudo.bass);
  assert.equal(routing.harmonySignal, pseudo.other);
  assert.equal(routing.vocalSignal, vocals);

  const sections: SavedMusicalSection[] = [
    { id: 'intro', type: 'Intro', label: 'Intro', startTime: 0, endTime: 2, confidence: 0.9, avgRms: 0.1 },
    { id: 'verse', type: 'Estrofa', label: 'Estrofa', startTime: 2, endTime: 4, confidence: 0.9, avgRms: 0.3 }
  ];
  const vad = computeVocalActivityFromStem(vocals, sr, sections);
  const updated = applyVocalActivityToSections(sections, vad);
  assert.equal(updated[0].isVocal, false);
  assert.equal(updated[1].isVocal, true);
});

test('Paso 20: neural chord adapter decodes frame probs, probes WebGPU safely, and preserves locked edits', async () => {
  const support = await probeWebGpuChordSupport();
  assert.equal(typeof support.supported, 'boolean');

  const fallback = resolveChordEngineMode('onnx_webgpu', { webGpuSupported: false, modelLoaded: false });
  assert.equal(fallback.activeMode, 'hpcp_viterbi');
  assert.ok(fallback.fallbackReason);

  const vocab = ['N', 'Am', 'G', 'F'];
  const frames = [
    { time: 0.2, probs: [0.05, 0.75, 0.15, 0.05] },
    { time: 0.7, probs: [0.05, 0.70, 0.20, 0.05] },
    { time: 1.2, probs: [0.05, 0.10, 0.80, 0.05] },
    { time: 1.7, probs: [0.05, 0.05, 0.10, 0.80] }
  ];
  const beats = [0, 0.5, 1.0, 1.5, 2.0];
  const locked = [{ startTime: 1.0, endTime: 1.5, chord: 'C', locked: true, editedByUser: true }];

  const decoded = decodeNeuralProbsToBeatChords(frames, beats, vocab, {
    durationSeconds: 2.0,
    topK: 3,
    lockedChords: locked
  });

  // Adjacent Am beats merge into [0, 1], locked C stays verbatim at [1, 1.5], F at [1.5, 2]
  assert.equal(decoded.length, 3);
  assert.equal(decoded[0].chord, 'Am');
  assert.equal(decoded[0].startTime, 0);
  assert.equal(decoded[0].endTime, 1);
  assert.ok((decoded[0].candidates?.length ?? 0) >= 2);
  assert.equal(decoded[1].chord, 'C');
  assert.equal(decoded[1].locked, true);
  assert.equal(decoded[2].chord, 'F');
});

test('Paso 21: MIR benchmark metrics compute WCSR, Root Acc, Slash FP, Beat F1, LRC MAE, and calibration samples', () => {
  const cSharp = normalizeChordSymbol('C#m7');
  const dFlat = normalizeChordSymbol('Dbm7');
  assert.equal(cSharp.rootPc, dFlat.rootPc);
  assert.equal(cSharp.quality, 'min7');

  const chordMetrics = evaluateChordAlignment(
    [
      { startTime: 0, endTime: 4, chord: 'Am' },
      { startTime: 4, endTime: 8, chord: 'G' }
    ],
    [
      { startTime: 0, endTime: 4, chord: 'Am7' }, // MIREX min->min7 match
      { startTime: 4, endTime: 8, chord: 'G/B' }  // right root, false-positive slash
    ]
  );
  assert.equal(chordMetrics.rootAccuracy, 1);
  assert.equal(chordMetrics.slashFalsePositiveRate, 1);
  assert.equal(chordMetrics.predictedSlashCount, 1);
  assert.equal(chordMetrics.falsePositiveSlashCount, 1);

  const beatMetrics = evaluateBeatTracking(
    [0.5, 1.0, 1.5, 2.0],
    [0.52, 0.99, 1.54, 2.5], // 3 within +/-70 ms, 1 miss
    { referenceBpm: 120, predictedBpm: 118 }
  );
  assert.equal(beatMetrics.fMeasure, 0.75);
  assert.equal(beatMetrics.bpmMae, 2);

  const lrcMetrics = evaluateLrcAlignment([1.0, 5.0], [1.1, 5.3]);
  assert.equal(lrcMetrics.maeMs, 200);
  assert.equal(lrcMetrics.pairedLines, 2);

  const summary = evaluateSongBenchmark({
    id: 'demo',
    referenceChords: [{ startTime: 0, endTime: 2, chord: 'C' }],
    predictedChords: [{ startTime: 0, endTime: 2, chord: 'C' }],
    referenceBeats: [0, 1],
    predictedBeats: [0.01, 1.02],
    referenceBpm: 60,
    predictedBpm: 60,
    referenceLrcTimes: [2],
    predictedLrcTimes: [2.05]
  });
  assert.equal(summary.chords?.wcsr, 1);
  assert.equal(summary.beats?.fMeasure, 1);
  assert.equal(summary.lrc?.maeMs, 50);

  const samples = extractCalibrationSamples(
    [
      {
        startTime: 0,
        endTime: 2,
        chord: 'Fmaj7',
        locked: true,
        candidates: [{ chord: 'Dm7', score: 0.7 }]
      },
      { startTime: 2, endTime: 4, chord: 'G' }
    ],
    [{ time: 0.5, chroma: [1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0] }]
  );
  assert.equal(samples.length, 1);
  assert.equal(samples[0].wasCorrected, true);
  assert.equal(samples[0].chromaMean?.length, 12);
});
