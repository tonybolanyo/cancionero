import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACOUSTIC_PAD_LESSONS,
  buildDemoRc20xlPracticeGroove,
  buildLooperSongWalkthrough,
  buildStarterStrumBlock,
  LOOPER_COMMON_MISTAKES,
  LOOPER_TUTORIAL_LESSONS
} from '../src/lib/music/looperTutorial';
import type { SavedAudioAnalysis } from '../src/types/song';

test('tutorial exposes 5 structured lessons, 4 acoustic pads, and troubleshooting guide', () => {
  assert.equal(LOOPER_TUTORIAL_LESSONS.length, 5);
  assert.deepEqual(
    LOOPER_TUTORIAL_LESSONS.map((l) => l.number),
    [1, 2, 3, 4, 5]
  );
  assert.equal(ACOUSTIC_PAD_LESSONS.length, 4);
  assert.deepEqual(
    ACOUSTIC_PAD_LESSONS.map((p) => p.id),
    ['BO', 'CA', 'CU', 'PU']
  );
  for (const pad of ACOUSTIC_PAD_LESSONS) {
    assert.equal(pad.practiceBlock.kind, 'percussion');
    assert.equal(pad.practiceBlock.lanes?.length, 1);
  }
  assert.ok(LOOPER_COMMON_MISTAKES.length >= 4);
});

test('starter strum and demo groove respect song meter and tempo', () => {
  const waltz = buildStarterStrumBlock('3/4', 112);
  assert.equal(waltz.kind, 'rhythm');
  assert.equal(waltz.tempo, 112);
  assert.equal(waltz.timeSignature, '3/4');
  assert.equal(waltz.stepsPerBar, 6);

  const groove = buildDemoRc20xlPracticeGroove('4/4', 98);
  assert.equal(groove.kind, 'percussion');
  assert.equal(groove.tempo, 98);
  assert.equal(groove.lanes?.length, 4);
});

test('buildLooperSongWalkthrough uses real song rhythm, percussion, chords, and audioAnalysis', () => {
  const lyrics = [
    '```rhythm "General" @100 4/4',
    'Cuenta: 1 & 2 & 3 & 4 &',
    'Rasgueo: D - D U - U D U',
    '```',
    '',
    '```percussion "Base Acústica" @100 4/4',
    'Cuenta: 1 & 2 & 3 & 4 &',
    'Cuerdas: - x - x - x - x',
    'Puente:  - - - - - - - r',
    'Caja:    - - S - - - S -',
    'Bombo:   B - - - B - - -',
    '```',
    '',
    '## Intro',
    '[Am]  [F]  [C]  [G]',
    '## Estrofa',
    '[Am]Una historia [F]nueva [C]comienza [G]hoy',
    '## Estribillo',
    '[Dm]Sube fuerte el [G]pulso en el [C]pecho',
    '## Estrofa',
    '[Am]Baja el aire [F]para [C]respirar [G]mejor',
    '## Puente',
    '[Em]Silencio antes del [F]final',
    '## Estribillo',
    '[Dm]Todo suena a [G]banda [C]entera',
    '## Outro',
    '[Am]Cierra en [G]calma'
  ].join('\n');

  const analysis: SavedAudioAnalysis = {
    analyzedAt: '2027-01-01T00:00:00.000Z',
    source: 'hybrid_ai_dsp',
    tempo: 100,
    timeSignature: '4/4',
    key: 'Am',
    beats: [0, 0.6, 1.2, 1.8],
    downbeats: [0, 2.4]
  };

  const wt = buildLooperSongWalkthrough({
    title: 'Tema de Estudio',
    lyrics,
    tempo: 100,
    timeSignature: '4/4',
    key: 'Am',
    audioAnalysis: analysis,
    pedalProfile: 'rc20xl'
  });

  assert.equal(wt.steps.length, 6);
  assert.equal(wt.hasAudioAnalysis, true);
  assert.equal(wt.hasBeatsData, true);
  assert.equal(wt.rhythmBlockSource, 'song');
  assert.equal(wt.percussionBlockSource, 'song');
  assert.ok(wt.distinctProgressions.length >= 3);
  assert.equal(wt.plan.totalPhrases, 1);
  assert.ok(wt.checklist.some((c) => c.id === 'undo-redo-drill'));
  assert.ok(wt.checklist.some((c) => c.id === 'full-run'));
});

test('buildLooperSongWalkthrough falls back cleanly to suggested patterns when song lacks rhythm/analysis', () => {
  const lyrics = [
    '## Estrofa',
    '[G]Paso a paso [D]voy',
    '## Estribillo',
    '[G]Cantando esta [D]canción'
  ].join('\n');

  const wt = buildLooperSongWalkthrough({
    title: 'Tema Mínimo',
    lyrics,
    tempo: 88,
    timeSignature: '4/4',
    pedalProfile: 'rc20xl'
  });

  assert.equal(wt.hasAudioAnalysis, false);
  assert.equal(wt.rhythmBlockSource, 'suggested');
  assert.equal(wt.percussionBlockSource, 'suggested');
  assert.equal(wt.practiceRhythmBlock.kind, 'rhythm');
  assert.equal(wt.practicePercussionBlock.kind, 'percussion');
  assert.equal(wt.steps.length, 6);
  assert.equal(wt.plan.strategyUsed, 'harmonic_minimal');
  assert.equal(wt.plan.totalPhrases, 1);
});
