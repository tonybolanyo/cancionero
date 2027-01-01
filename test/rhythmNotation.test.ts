import assert from 'node:assert/strict';
import test from 'node:test';
import {
  derivePercussionFromStrumPattern,
  isCompactRhythmOrPercussionLine,
  isFencedRhythmOrPercussionStartLine,
  parseCompactRhythmLine,
  parsePercussionFence,
  parseRhythmFence,
  serializePercussionBlockToMarkdown,
  serializeRhythmBlockToMarkdown,
  stripRhythmBlocks
} from '../src/lib/music/rhythmNotation';
import { parseLyricsDocumentBlocks } from '../src/lib/music/tabNotation';
import {
  buildRhythmPatternsFromAiResponse,
  extractRhythmFromMonoPcm
} from '../src/lib/audio/rhythmPatternExtractor';
import { insertRhythmAndVariationsIntoLyrics } from '../src/utils/rhythmInsertion';

test('rhythm fence round-trip preserves meter, tempo, accents, and strum steps', () => {
  const md = [
    '```rhythm "Patrón general" @96 4/4',
    'Estilo: Pop acústico',
    'Cuenta: 1 & 2 & 3 & 4 &',
    'Acento: > . . . > . . .',
    'Rasgueo: D - D U - U D U',
    'Notas: Mantén el vaivén en los silencios',
    '```'
  ].join('\n');

  assert.equal(isFencedRhythmOrPercussionStartLine(md.split('\n')[0]), true);

  const lines = md.split('\n');
  const parsed = parseRhythmFence(lines[0], lines.slice(1, -1));
  assert.ok(parsed, 'Should parse rhythm fence');
  assert.equal(parsed.kind, 'rhythm');
  assert.equal(parsed.title, 'Patrón general');
  assert.equal(parsed.tempo, 96);
  assert.equal(parsed.timeSignature, '4/4');
  assert.equal(parsed.strumSteps?.length, 8);
  assert.equal(parsed.strumSteps?.[0].symbol, 'D');
  assert.equal(parsed.strumSteps?.[0].accent, true);
  assert.equal(parsed.strumSteps?.[1].symbol, '-');
  assert.equal(parsed.strumSteps?.[4].accent, true);

  const serialized = serializeRhythmBlockToMarkdown(parsed);
  const serLines = serialized.split('\n');
  const reparsed = parseRhythmFence(serLines[0], serLines.slice(1, -1));
  assert.ok(reparsed);
  assert.deepEqual(
    reparsed.strumSteps?.map((s) => ({ symbol: s.symbol, accent: Boolean(s.accent) })),
    parsed.strumSteps?.map((s) => ({ symbol: s.symbol, accent: Boolean(s.accent) }))
  );
});

test('derivePercussionFromStrumPattern and percussion fence round-trip produce 4 acoustic lanes', () => {
  const strumMd = [
    '```rhythm "Principal" @100 4/4',
    'Cuenta: 1 & 2 & 3 & 4 &',
    'Acento: > . > . > . > .',
    'Rasgueo: T - x U B - x U'.replace('B', 'D'),
    '```'
  ].join('\n');

  const strumLines = strumMd.split('\n');
  const strum = parseRhythmFence(strumLines[0], strumLines.slice(1, -1));
  assert.ok(strum);

  const perc = derivePercussionFromStrumPattern(strum.strumSteps || [], {
    tempo: strum.tempo,
    timeSignature: strum.timeSignature,
    stepsPerBar: strum.stepsPerBar
  });
  assert.equal(perc.kind, 'percussion');
  assert.equal(perc.lanes?.length, 4);
  assert.deepEqual(
    perc.lanes?.map((l) => l.id),
    ['CU', 'PU', 'CA', 'BO']
  );
  assert.ok((perc.looperLayers?.length ?? 0) >= 2, 'Should include looper overdub layer guide');

  const serialized = serializePercussionBlockToMarkdown(perc);
  const serPercLines = serialized.split('\n');
  const reparsed = parsePercussionFence(serPercLines[0], serPercLines.slice(1, -1));
  assert.ok(reparsed, 'Should reparse serialized percussion fence');
  assert.equal(reparsed.lanes?.length, 4);
  assert.deepEqual(
    reparsed.lanes?.map((l) => l.hits),
    perc.lanes?.map((l) => l.hits)
  );
});

test('compact rhythm and percussion lines parse cleanly and stripRhythmBlocks removes them', () => {
  const compactRhythm = '{rhythm "Intro" @92 4/4: D - D U - U D U}';
  const compactPerc = '{percussion "Looper" @92 4/4: BO:B---B--- | CA:--S---S- | CU:-x-x-x-x}';

  assert.equal(isCompactRhythmOrPercussionLine(compactRhythm), true);
  assert.equal(isCompactRhythmOrPercussionLine(compactPerc), true);

  const pR = parseCompactRhythmLine(compactRhythm);
  const pP = parseCompactRhythmLine(compactPerc);
  assert.ok(pR && pR.kind === 'rhythm');
  assert.ok(pP && pP.kind === 'percussion');

  const combined = `${compactRhythm}\n## Estrofa\n[Am]Hola mundo\n${compactPerc}`;
  const stripped = stripRhythmBlocks(combined);
  assert.ok(!stripped.includes('{rhythm'));
  assert.ok(!stripped.includes('{percussion'));
  assert.ok(stripped.includes('[Am]Hola mundo'));
});

test('parseLyricsDocumentBlocks emits type rhythm for fenced rhythm and percussion blocks', () => {
  const lyrics = [
    '```rhythm "General" @96 4/4',
    'Cuenta: 1 & 2 & 3 & 4 &',
    'Rasgueo: D - D U - U D U',
    '```',
    '',
    '## Estrofa',
    '[Am]Verso con acorde [G]siguiente',
    '',
    '```percussion "Base Looper" @96 4/4',
    'Cuenta: 1 & 2 & 3 & 4 &',
    'Cuerdas: - x - x - x - x',
    'Caja:    - - S - - - S -',
    'Bombo:   B - - - B - - -',
    '```'
  ].join('\n');

  const blocks = parseLyricsDocumentBlocks(lyrics);
  const rhythmBlocks = blocks.filter((b) => b.type === 'rhythm');
  assert.equal(rhythmBlocks.length, 2);
  if (rhythmBlocks[0].type === 'rhythm') {
    assert.equal(rhythmBlocks[0].rhythm.kind, 'rhythm');
  }
  if (rhythmBlocks[1].type === 'rhythm') {
    assert.equal(rhythmBlocks[1].rhythm.kind, 'percussion');
  }
});

test('extractRhythmFromMonoPcm detects main groove and a distinct section variation', () => {
  const sr = 22050;
  const bpm = 120; // 0.5s/beat, 2.0s/bar
  const beatDur = 60 / bpm;
  const barDur = beatDur * 4;
  const totalBars = 8; // 4 bars verse (sparse kick/snare) + 4 bars chorus (dense 8th groove)
  const totalSamples = Math.floor(totalBars * barDur * sr);
  const pcm = new Float32Array(totalSamples);

  const addBurst = (timeSec: number, freqHz: number, amp: number, durSec: number) => {
    const start = Math.floor(timeSec * sr);
    const len = Math.floor(durSec * sr);
    for (let i = 0; i < len && start + i < totalSamples; i++) {
      const env = Math.exp(-i / (len * 0.25));
      pcm[start + i] += amp * env * Math.sin((2 * Math.PI * freqHz * i) / sr);
    }
  };

  // Bars 0..3: simple kick on 1 and 3 (low freq 85Hz)
  for (let b = 0; b < 4; b++) {
    const t0 = b * barDur;
    addBurst(t0 + 0 * beatDur, 85, 0.9, 0.12);
    addBurst(t0 + 2 * beatDur, 85, 0.9, 0.12);
  }
  // Bars 4..7: full boom-slap-chuck with snare/mid (700Hz) on 2,4 and high chuck (3800Hz) on every offbeat
  for (let b = 4; b < 8; b++) {
    const t0 = b * barDur;
    for (let s = 0; s < 8; s++) {
      const ts = t0 + s * (beatDur / 2);
      if (s === 0 || s === 4) addBurst(ts, 85, 0.95, 0.12);
      if (s === 2 || s === 6) addBurst(ts, 700, 0.9, 0.08);
      if (s % 2 === 1) addBurst(ts, 3800, 0.75, 0.045);
    }
  }

  const beats: number[] = [];
  const downbeats: number[] = [];
  for (let b = 0; b <= totalBars; b++) {
    downbeats.push(Number((b * barDur).toFixed(3)));
  }
  for (let beat = 0; beat <= totalBars * 4; beat++) {
    beats.push(Number((beat * beatDur).toFixed(3)));
  }

  const result = extractRhythmFromMonoPcm(pcm, sr, {
    beats,
    downbeats,
    tempo: bpm,
    timeSignature: '4/4',
    variationThreshold: 0.2,
    sections: [
      { id: 's1', type: 'verse', label: 'Estrofa', startTime: 0, endTime: 4 * barDur, confidence: 0.9 },
      { id: 's2', type: 'chorus', label: 'Estribillo', startTime: 4 * barDur, endTime: 8 * barDur, confidence: 0.9 }
    ]
  });

  assert.equal(result.timeSignature, '4/4');
  assert.equal(result.mainStrumPattern.kind, 'rhythm');
  assert.equal(result.mainPercussionPattern.kind, 'percussion');
  assert.ok(result.totalMeasuresAnalyzed >= 6);
  assert.ok(result.sectionVariations.length >= 1, 'Should detect the distinct chorus rhythmic variation');
});

test('insertRhythmAndVariationsIntoLyrics places main at start, variation before matching section, and is idempotent', () => {
  const aiRhythm = buildRhythmPatternsFromAiResponse(
    {
      styleTag: 'Pop acústico',
      timeSignature: '4/4',
      strumPattern: 'D - D U - U D U',
      accents: '> . . . > . . .',
      percussion: {
        cuerdas: '- x - x - x - x',
        puente: '- - - - - - - r',
        caja: '- - S - - - S -',
        bombo: 'B - - - B - - -',
        notes: 'Graba primero BO y CA en la capa 1'
      },
      sectionVariations: [
        {
          sectionLabel: 'Chorus', // English synonym should match ## Estribillo!
          styleTag: 'Estribillo intenso',
          strumPattern: 'D U x U D U x U',
          accents: '> . > . > . > .'
        }
      ]
    },
    102,
    '4/4'
  );
  assert.ok(aiRhythm);

  const lyrics = [
    '## Estrofa',
    '[Am]Primera línea',
    '',
    '## Estribillo',
    '[C]Aquí sube el ritmo'
  ].join('\n');

  const first = insertRhythmAndVariationsIntoLyrics(lyrics, {
    mainStrum: aiRhythm.mainStrumPattern,
    mainPercussion: aiRhythm.mainPercussionPattern,
    variations: aiRhythm.sectionVariations
  });

  assert.ok(first.nextLyrics.trimStart().startsWith('```rhythm'), 'Main rhythm should be placed at the very start');
  assert.equal(first.insertedTopCount, 2);
  assert.equal(first.insertedVariationsCount, 1);

  const estribilloIdx = first.nextLyrics.indexOf('## Estribillo');
  const firstChorusVarIdx = first.nextLyrics.indexOf('Chorus');
  assert.ok(estribilloIdx > 0 && firstChorusVarIdx > 0 && firstChorusVarIdx < estribilloIdx, 'Variation must appear immediately BEFORE ## Estribillo');

  // Re-inserting should be idempotent (no duplicate rhythm fences)
  const second = insertRhythmAndVariationsIntoLyrics(first.nextLyrics, {
    mainStrum: aiRhythm.mainStrumPattern,
    mainPercussion: aiRhythm.mainPercussionPattern,
    variations: aiRhythm.sectionVariations
  });
  const countRhythmFences = (text: string) => (text.match(/^```rhythm/gm) || []).length;
  const countPercFences = (text: string) => (text.match(/^```percussion/gm) || []).length;
  assert.equal(countRhythmFences(second.nextLyrics), countRhythmFences(first.nextLyrics));
  assert.equal(countPercFences(second.nextLyrics), countPercFences(first.nextLyrics));
});
