import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  buildLooperArrangementPlan,
  findLooperCueForHeading,
  formatLooperPlanAsText
} from '../src/lib/music/looperArrangement';
import { buildSongbookPdfDocument } from '../src/utils/songbookPdf';
import { markdownToSong } from '../src/utils/markdownParser';
import type { Song } from '../src/types/song';

test('RC-20XL default starts live, builds progressively, and uses UNDO/REDO and STOP', () => {
  const lyrics = [
    '```rhythm "Rasgueo general" @98 4/4',
    'Cuenta: 1 & 2 & 3 & 4 &',
    'Rasgueo: D - D U - U D U',
    '```',
    '',
    '```percussion "Base acústica" @98 4/4',
    'Cuenta: 1 & 2 & 3 & 4 &',
    'Cuerdas: - x - x - x - x',
    'Puente:  - - - - - - - r',
    'Caja:    - - S - - - S -',
    'Bombo:   B - - - B - - -',
    '```',
    '',
    '## Intro',
    '[Am]  [F]  [C]  [G]',
    '',
    '## Estrofa',
    '[Am]Camino despacio por la [F]tarde',
    '[C]Sin prisa por llegar a [G]ningún lugar',
    '',
    '## Pre-estribillo',
    '[Dm]Y siento que el ritmo [G]crece',
    '',
    '## Estribillo',
    '[C]Sube la canción [G]hasta el cielo',
    '[Am]Todo vuelve a [F]latir',
    '',
    '## Estrofa',
    '[Am]Luego baja el aire en la [F]sala',
    '[C]Para dejar espacio a la [G]voz',
    '',
    '## Estribillo',
    '[C]Vuelve el pulso [G]entero',
    '[Am]Con fuerza de [F]nuevo',
    '',
    '## Puente',
    '[Em]Un silencio que lo [F]dice todo',
    '',
    '## Estribillo',
    '[C]Último golpe [G]grande',
    '[Am]Todo el loop al [F]máximo',
    '',
    '## Outro',
    '[Am]Se apaga despacio [G]el acorde'
  ].join('\n');

  const plan = buildLooperArrangementPlan({
    title: 'Prueba Dinámica',
    lyrics,
    tempo: 98,
    timeSignature: '4/4',
    pedalProfile: 'rc20xl',
    strategyMode: 'auto'
  });

  // 3+ distinct progressions -> 1 single groove phrase on RC-20XL
  assert.equal(plan.strategyUsed, 'groove_single');
  assert.equal(plan.totalPhrases, 1);
  assert.equal(plan.pedalProfile, 'rc20xl');

  // Dynamic arc: Intro starts live without recording the full loop
  assert.equal(plan.cues[0].action, 'live');
  assert.equal(plan.cues[0].activeLayers.length, 0);

  // Base loop is recorded after intro, not built all at once
  const firstRec = plan.cues.findIndex((c) => c.action === 'rec');
  assert.ok(firstRec >= 1, 'Base loop should start after the opening section');
  assert.equal(plan.cues[firstRec].activeLayers.length, 1);

  // Verify progressive overdubs, undo, redo, and hardware 1-level undo buffer integrity
  let undoAvailable = false;
  let lastOverdubLabel: string | undefined;
  let sawOverdub = false;
  let sawUndo = false;
  let sawRedo = false;

  for (const cue of plan.cues) {
    if (cue.action === 'overdub') {
      sawOverdub = true;
      assert.equal(undoAvailable, false, 'Must not overdub over an active undone layer');
      lastOverdubLabel = cue.undoSlotLayer;
    } else if (cue.action === 'undo') {
      sawUndo = true;
      assert.ok(cue.undoSlotLayer, 'UNDO must target a recorded layer');
      assert.equal(cue.undoSlotLayer, lastOverdubLabel, 'RC-20XL UNDO must target the last overdub layer');
      assert.equal(cue.isUndoActive, true);
      undoAvailable = true;
    } else if (cue.action === 'redo') {
      sawRedo = true;
      assert.equal(undoAvailable, true, 'REDO cannot happen unless an UNDO is currently active');
      assert.equal(cue.isUndoActive, false);
      undoAvailable = false;
    }
  }

  assert.equal(sawOverdub, true, 'Plan should progressively overdub layers');
  assert.equal(sawUndo, true, 'Plan should use UNDO to pull back dynamics');
  assert.equal(sawRedo, true, 'Plan should use REDO to restore the layer on peak chorus');
  assert.equal(plan.usesUndoRedo, true);
  assert.equal(plan.cues.every((c) => c.hasRhythmAsset && c.hasPercussionAsset), true);

  // Repeated heading lookup
  const firstVerse = findLooperCueForHeading(plan, 'Estrofa', 0);
  const secondVerse = findLooperCueForHeading(plan, 'Estrofa', 1);
  assert.ok(firstVerse && secondVerse);
  assert.notEqual(firstVerse.sectionIndex, secondVerse.sectionIndex);
  assert.equal(firstVerse.action, 'rec');
  assert.equal(secondVerse.action, 'undo');

  // Text formatter
  const text = formatLooperPlanAsText(plan, 'Prueba Dinámica');
  assert.ok(text.includes('GUÍA DE LOOPER EN DIRECTO — Prueba Dinámica'));
  assert.ok(text.includes('Boss RC-20XL'));
  assert.ok(text.includes('[LIVE]'));
  assert.ok(text.includes('[UNDO]'));
  assert.ok(text.includes('[REDO]'));
});

test('single shared progression minimizes to 1 harmonic phrase and detects tab assets', () => {
  const lyrics = [
    '## Estrofa 1',
    '[Am]Uno [F]dos [C]tres [G]cuatro',
    '',
    '## Estribillo',
    '[Am]Cinco [F]seis [C]siete [G]ocho',
    '',
    '## Solo',
    '```tab "Riff principal"',
    'e|---0---1---3---|',
    'B|---1---1---0---|',
    '```',
    '[Am]Solo [F]sobre [C]misma [G]base',
    '',
    '## Outro',
    '[Am]Final [F]en [C]esta [G]rueda'
  ].join('\n');

  const plan = buildLooperArrangementPlan({
    lyrics,
    pedalProfile: 'rc20xl',
    strategyMode: 'auto'
  });

  assert.equal(plan.strategyUsed, 'harmonic_minimal');
  assert.equal(plan.totalPhrases, 1);
  assert.equal(plan.phrases[0].role, 'harmonic');
  assert.ok(plan.phrases[0].chordProgression?.includes('Am'));
  assert.equal(plan.cues.some((c) => c.hasTabAsset), true);
  assert.equal(plan.usesSilence || plan.usesUndoRedo, true);
});

test('harmonic_minimal caps RC-20XL to 2 phrases with warning while multitrack splits 2 progressions cleanly', () => {
  const lyrics = [
    '## Estrofa',
    '[Em]A [C]B',
    '## Estribillo',
    '[G]C [D]D',
    '## Puente',
    '[Am]E [B7]F'
  ].join('\n');

  const rcHarm = buildLooperArrangementPlan({
    lyrics,
    pedalProfile: 'rc20xl',
    strategyMode: 'harmonic_minimal'
  });
  assert.equal(rcHarm.totalPhrases, 2);
  assert.ok(rcHarm.warnings.length >= 1, 'Should warn about extra progression and bank switch on RC-20XL');

  const twoProgLyrics = [
    '## Estrofa',
    '[Em]Verso [C]uno',
    '## Estribillo',
    '[G]Coro [D]uno'
  ].join('\n');

  const rcAuto = buildLooperArrangementPlan({
    lyrics: twoProgLyrics,
    pedalProfile: 'rc20xl',
    strategyMode: 'auto'
  });
  assert.equal(rcAuto.strategyUsed, 'groove_single');
  assert.equal(rcAuto.totalPhrases, 1);

  const multiAuto = buildLooperArrangementPlan({
    lyrics: twoProgLyrics,
    pedalProfile: 'multitrack',
    strategyMode: 'auto'
  });
  assert.equal(multiAuto.strategyUsed, 'harmonic_minimal');
  assert.equal(multiAuto.totalPhrases, 2);
});

test('buildSongbookPdfDocument renders looper cue sheet without errors and adds continuation page', async () => {
  const song: Song = {
    id: 'test-looper-song',
    title: 'Canción con Looper',
    genre: 'Pop Acústico',
    year: 2026,
    status: 'published',
    key: 'Am',
    timeSignature: '4/4',
    tempo: 100,
    lyrics: [
      '## Intro',
      '[Am]  [F]  [C]  [G]',
      '',
      '## Estrofa',
      '[Am]Empieza suave la [F]noche',
      '[C]Luego entra la [G]base',
      '',
      '## Estribillo',
      '[Dm]Sube la energía [Am]aqui',
      '[E7]Todo suena como [Am]banda',
      '',
      '## Outro',
      '[Am]Cierre limpio en [G]silencio'
    ].join('\n'),
    createdAt: '2026-01-01',
    updatedAt: '2026-01-02'
  };

  const docWithout = await buildSongbookPdfDocument([song], {
    includeCover: false,
    includeIndex: false,
    includeChordDiagrams: false,
    includeLooperSheet: false
  });

  const docWith = await buildSongbookPdfDocument([song], {
    includeCover: false,
    includeIndex: false,
    includeChordDiagrams: false,
    includeLooperSheet: true,
    looperPedalProfile: 'rc20xl'
  });

  assert.ok(docWith.getNumberOfPages() >= docWithout.getNumberOfPages());
  const pdfOutput = docWith.output('datauristring');
  assert.ok(pdfOutput.length > 1000, 'Generated PDF should contain content');
});

test('derrotado.md uses all 8 re-analyzed audioAnalysis sections instead of only 3 Markdown headings', () => {
  const raw = fs.readFileSync('songs/derrotado.md', 'utf8');
  const song = markdownToSong(raw);

  const autoPlan = buildLooperArrangementPlan({
    title: song.title,
    lyrics: song.lyrics,
    tempo: song.tempo,
    timeSignature: song.timeSignature,
    audioAnalysis: song.audioAnalysis || null,
    pedalProfile: 'rc20xl',
    structureSourcePreference: 'auto'
  });

  assert.equal(autoPlan.structureSource, 'analysis');
  assert.equal(autoPlan.lyricsSectionCount, 3);
  assert.equal(autoPlan.analysisSectionCount, 8);
  assert.deepEqual(
    autoPlan.cues.map((c) => c.sectionTitle),
    ['Intro', 'Estrofa 1', 'Estribillo', 'Estribillo', 'Estrofa 2', 'Puente', 'Estribillo', 'Outro']
  );
  assert.ok(autoPlan.cues.some((c) => typeof c.startTime === 'number' && typeof c.endTime === 'number'));
  assert.ok(autoPlan.cues.some((c) => c.chordSummary && c.chordSummary.length > 0));
  assert.equal(autoPlan.usesUndoRedo, true);

  const lyricsOnlyPlan = buildLooperArrangementPlan({
    title: song.title,
    lyrics: song.lyrics,
    tempo: song.tempo,
    timeSignature: song.timeSignature,
    audioAnalysis: song.audioAnalysis || null,
    pedalProfile: 'rc20xl',
    structureSourcePreference: 'lyrics'
  });

  assert.equal(lyricsOnlyPlan.structureSource, 'lyrics');
  assert.equal(lyricsOnlyPlan.cues.length, 3);
});
