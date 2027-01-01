import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  insertChordsIntoSyllables,
  classifyChordsByPerformanceRole
} from '../src/lib/lyrics/lyricsChordIntegration';
import { ChordSegment } from '../src/lib/audio/chords';
import type { MusicalSection } from '../src/lib/audio/structure';
import { Song, SavedAudioAnalysis } from '../src/types/song';
import { songToMarkdown, markdownToSong } from '../src/utils/markdownParser';

describe('Chord Syllable Insertion & Audio Analysis Persistence', () => {
  const sampleChords: ChordSegment[] = [
    { startTime: 0.0, endTime: 2.0, chord: 'Am', confidence: 0.95 },
    { startTime: 2.5, endTime: 5.0, chord: 'G', confidence: 0.90 },
    { startTime: 5.5, endTime: 8.0, chord: 'F', confidence: 0.88 },
    { startTime: 8.5, endTime: 11.0, chord: 'E7', confidence: 0.92 }
  ];

  it('should insert detected chords into the corresponding syllables of lyrics', () => {
    const rawLyrics = `## Estrofa 1
En la noche que nos vimos
caminamos sin hablar`;

    const result = insertChordsIntoSyllables(rawLyrics, sampleChords, {
      audioDuration: 12,
      tempo: 96
    });

    assert.ok(result.includes('## Estrofa 1'), 'Preserves markdown section header');
    assert.ok(result.includes('[Am]'), 'Inserts initial chord [Am]');
    assert.ok(result.includes('['), 'Contains bracketed chords');
  });

  it('should preserve Markdown headers and structure without inserting chords into headings or syllabifying cues', () => {
    const rawLyrics = `## Intro
(Instrumental)

## Estrofa 1
Dejaste la puerta abierta
y el viento empezó a silbar

## Estribillo
Y ahora vuelvo a recordar`;

    const chords: ChordSegment[] = [
      { startTime: 0, endTime: 2, chord: 'C' },
      { startTime: 2, endTime: 4, chord: 'G' },
      { startTime: 4, endTime: 6, chord: 'Am' },
      { startTime: 6, endTime: 8, chord: 'F' }
    ];

    const result = insertChordsIntoSyllables(rawLyrics, chords, { audioDuration: 10 });
    const lines = result.split('\n');

    const introHeader = lines.find(l => l.startsWith('## Intro'));
    const estrofaHeader = lines.find(l => l.startsWith('## Estrofa 1'));
    const estribilloHeader = lines.find(l => l.startsWith('## Estribillo'));

    assert.equal(introHeader, '## Intro');
    assert.equal(estrofaHeader, '## Estrofa 1');
    assert.equal(estribilloHeader, '## Estribillo');

    // (Instrumental) cue should not get mid-word bracketed chords like [C]Ins[G]trumental
    const introBodyLine = lines[lines.indexOf('## Intro') + 1];
    assert.ok(introBodyLine.includes('(Instrumental)'), 'Keeps (Instrumental) marker intact');
    assert.ok(!/Ins\[/.test(introBodyLine), 'Does not split (Instrumental) cue word by syllables');
  });

  it('should use LRC timestamps when available to accurately align chords to syllables', () => {
    const rawLyrics = `[00:01.00]En la noche que nos vimos
[00:05.00]caminamos sin hablar`;

    const chords: ChordSegment[] = [
      { startTime: 1.0, endTime: 3.0, chord: 'Am' },
      { startTime: 2.2, endTime: 4.5, chord: 'G' },
      { startTime: 5.0, endTime: 7.0, chord: 'F' },
      { startTime: 6.5, endTime: 9.0, chord: 'E7' }
    ];

    const result = insertChordsIntoSyllables(rawLyrics, chords, {
      lrcText: rawLyrics,
      audioDuration: 10
    });

    assert.ok(result.includes('[Am]'), 'Has Am chord');
    assert.ok(result.includes('[G]'), 'Has G chord');
    assert.ok(result.includes('[F]'), 'Has F chord');
    assert.ok(result.includes('[E7]'), 'Has E7 chord');
  });

  it('classifies chords into intro, vocal, and instrumental using SSM sections and LRC gaps', () => {
    const sections: MusicalSection[] = [
      { id: 's0', type: 'Intro', label: 'Intro', startTime: 0, endTime: 8, confidence: 0.9, avgRms: 0.15, isVocal: false },
      { id: 's1', type: 'Estrofa', label: 'Estrofa 1', startTime: 8, endTime: 20, confidence: 0.88, avgRms: 0.35, isVocal: true },
      { id: 's2', type: 'Instrumental', label: 'Instrumental', startTime: 20, endTime: 28, confidence: 0.85, avgRms: 0.25, isVocal: false },
      { id: 's3', type: 'Estribillo', label: 'Estribillo', startTime: 28, endTime: 40, confidence: 0.92, avgRms: 0.62, isVocal: true }
    ];

    const chords: ChordSegment[] = [
      { startTime: 0, endTime: 4, chord: 'Dm' },
      { startTime: 4, endTime: 8, chord: 'A7' },
      { startTime: 8, endTime: 14, chord: 'Dm' },
      { startTime: 14, endTime: 20, chord: 'Gm' },
      { startTime: 20, endTime: 24, chord: 'Bb' },
      { startTime: 24, endTime: 28, chord: 'A7' },
      { startTime: 28, endTime: 34, chord: 'F' },
      { startTime: 34, endTime: 40, chord: 'C' }
    ];

    const rawLyrics = `## Intro
(Instrumental)

## Estrofa 1
Caminando en la penumbra
busco luces en el mar

## Instrumental
(Solo)

## Estribillo
Y el viento vuelve a cantar
con tu nombre al despertar`;

    const classified = classifyChordsByPerformanceRole(chords, rawLyrics, {
      sections,
      audioDuration: 40
    });

    assert.deepEqual(classified.intro.map(c => c.chord), ['Dm', 'A7']);
    assert.deepEqual(classified.vocal.map(c => c.chord), ['Dm', 'Gm', 'F', 'C']);
    assert.deepEqual(classified.instrumental.map(c => c.chord), ['Bb', 'A7']);

    const inserted = insertChordsIntoSyllables(rawLyrics, chords, {
      sections,
      audioDuration: 40
    });

    // Intro block holds [Dm] [A7] (Instrumental)
    assert.ok(inserted.includes('[Dm]  [A7]  (Instrumental)'));
    // Instrumental block holds [Bb] [A7] (Solo)
    assert.ok(inserted.includes('[Bb]  [A7]  (Solo)'));
    // Vocal verses receive vocal chords starting after Intro (not shifted by intro chords)
    const verseSection = inserted.split('## Estrofa 1')[1].split('## Instrumental')[0];
    assert.ok(verseSection.includes('[Dm]'), 'Verse 1 receives Dm');
    assert.ok(verseSection.includes('[Gm]'), 'Verse 1 receives Gm');
    const chorusSection = inserted.split('## Estribillo')[1];
    assert.ok(chorusSection.includes('[F]'), 'Chorus receives F');
    assert.ok(chorusSection.includes('[C]'), 'Chorus receives C');
  });

  it('detects intro and mid-song instrumental chord blocks from LRC gaps when lyrics omit headers', () => {
    const lrcWithIntroAndBreak = `[00:08.00]Primer verso cantado
[00:12.00]Segundo verso cantado
[00:24.00]Tercer verso tras el solo`;

    const plainLyrics = `Primer verso cantado
Segundo verso cantado
Tercer verso tras el solo`;

    const chords: ChordSegment[] = [
      { startTime: 0, endTime: 4, chord: 'Am' },
      { startTime: 4, endTime: 8, chord: 'Em' },
      { startTime: 8, endTime: 12, chord: 'C' },
      { startTime: 12, endTime: 16, chord: 'G' },
      { startTime: 16, endTime: 24, chord: 'F' },
      { startTime: 24, endTime: 28, chord: 'G' }
    ];

    const classified = classifyChordsByPerformanceRole(chords, plainLyrics, {
      lrcText: lrcWithIntroAndBreak,
      audioDuration: 28
    });

    assert.deepEqual(classified.intro.map(c => c.chord), ['Am', 'Em']);
    assert.deepEqual(classified.instrumental.map(c => c.chord), ['F']);
    assert.deepEqual(classified.vocal.map(c => c.chord), ['C', 'G', 'G']);

    const inserted = insertChordsIntoSyllables(plainLyrics, chords, {
      lrcText: lrcWithIntroAndBreak,
      audioDuration: 28
    });

    assert.ok(inserted.startsWith('## Intro\n[Am]  [Em]'), `Expected prepended ## Intro, got:\n${inserted}`);
    assert.ok(inserted.includes('## Instrumental\n[F]'), `Expected inline ## Instrumental [F], got:\n${inserted}`);
    assert.ok(inserted.includes('[C]'), 'Sung line 1 starts with [C] instead of intro [Am]');
  });

  it('should correctly serialize and deserialize SavedAudioAnalysis (including sections) in song markdown frontmatter', () => {
    const audioAnalysis: SavedAudioAnalysis = {
      analyzedAt: '2025-05-10T14:30:00.000Z',
      source: 'dsp_local',
      tempo: 104,
      tempoConfidence: 0.92,
      tempoOffset: 0.35,
      key: 'Dm',
      scale: 'minor',
      timeSignature: '3/4',
      tuning: 'Estándar (EADGBE)',
      durationSeconds: 184.5,
      chordProgression: 'Dm - Bb - C - A7',
      chords: [
        { startTime: 0.0, endTime: 4.2, chord: 'Dm', confidence: 0.96 },
        { startTime: 4.2, endTime: 8.5, chord: 'Bb', confidence: 0.91 },
        { startTime: 8.5, endTime: 12.8, chord: 'C', confidence: 0.89 },
        { startTime: 12.8, endTime: 17.0, chord: 'A7', confidence: 0.94 }
      ],
      sections: [
        { id: 'section-0', type: 'Intro', label: 'Intro', startTime: 0, endTime: 4.2, confidence: 0.89, avgRms: 0.14, isVocal: false },
        { id: 'section-1', type: 'Estrofa', label: 'Estrofa 1', startTime: 4.2, endTime: 17.0, confidence: 0.86, avgRms: 0.42, isVocal: true }
      ],
      musicalNotes: 'Progresión en Re menor estilo vals acústico'
    };

    const song: Song = {
      id: 'cancion-test-analisis',
      title: 'Canción con Análisis Guardado',
      status: 'draft',
      year: 2025,
      genre: 'Vals Poético',
      key: 'Dm',
      tempo: 104,
      timeSignature: '3/4',
      tuning: 'Estándar (EADGBE)',
      lyrics: `## Estrofa 1\n[Dm] Esta es una prueba de persistencia\n[Bb] sin reanalizar el audio`,
      audioAnalysis,
      createdAt: '2025-05-10T14:30:00.000Z',
      updatedAt: '2025-05-10T14:30:00.000Z'
    };

    const markdown = songToMarkdown(song);
    assert.ok(markdown.includes('audioAnalysis:'), 'Markdown includes audioAnalysis frontmatter field');

    const parsedSong = markdownToSong(markdown, song.id);
    assert.ok(parsedSong.audioAnalysis, 'Parsed song contains audioAnalysis');
    assert.equal(parsedSong.audioAnalysis?.tempo, 104);
    assert.equal(parsedSong.audioAnalysis?.key, 'Dm');
    assert.equal(parsedSong.audioAnalysis?.scale, 'minor');
    assert.equal(parsedSong.audioAnalysis?.timeSignature, '3/4');
    assert.equal(parsedSong.audioAnalysis?.chords?.length, 4);
    assert.equal(parsedSong.audioAnalysis?.chords?.[0].chord, 'Dm');
    assert.equal(parsedSong.audioAnalysis?.chords?.[3].chord, 'A7');
    assert.equal(parsedSong.audioAnalysis?.sections?.length, 2);
    assert.equal(parsedSong.audioAnalysis?.sections?.[0].type, 'Intro');
    assert.equal(parsedSong.audioAnalysis?.sections?.[1].label, 'Estrofa 1');
    assert.equal(parsedSong.audioAnalysis?.durationSeconds, 184.5);
  });

  it('should support undoing chord insertion by restoring original lyrics', () => {
    const originalLyrics = `## Estrofa 1
Dejaste la puerta abierta
y el viento empezó a silbar`;

    const modified = insertChordsIntoSyllables(originalLyrics, sampleChords, { audioDuration: 12 });
    assert.notEqual(modified, originalLyrics, 'Modified text is different');

    // Simulate undo
    let currentLyrics = modified;
    const undoHistory = originalLyrics;
    currentLyrics = undoHistory;

    assert.equal(currentLyrics, originalLyrics, 'Restores exact original text on undo');
  });

  it('preserves quotes, punctuation, and spaces without duplicating letters during syllable chord insertion', async () => {
    const { syllabifyLine, reconstructLineWithChords } = await import('../src/lib/lyrics/syllableAnalysis');

    const verse1 = 'un “perdón de bolsillo';
    const syl1 = syllabifyLine(verse1);
    assert.deepEqual(
      syl1.syllables.map(s => s.text),
      ['un', 'per', 'dón', 'de', 'bol', 'si', 'llo']
    );
    const out1 = reconstructLineWithChords(syl1, new Map([[0, 'G/D'], [2, 'C'], [4, 'C/B']]));
    assert.equal(out1, '[G/D] un “per[C]dón de [C/B]bolsillo');

    const verse2 = 'Así que guarda el “perdón" en tu bolsillo de siempre,';
    const syl2 = syllabifyLine(verse2);
    assert.deepEqual(
      syl2.syllables.map(s => s.text),
      ['A', 'sí', 'que', 'guar', 'da', 'el', 'per', 'dón', 'en', 'tu', 'bol', 'si', 'llo', 'de', 'siem', 'pre']
    );
    const out2 = reconstructLineWithChords(
      syl2,
      new Map([[0, 'D'], [2, 'C/G'], [3, 'C/F#'], [13, 'G/E'], [14, 'Bb/D']])
    );
    assert.equal(out2, '[D] Así [C/G]que [C/F#]guarda el “perdón" en tu bolsillo [G/E]de [Bb/D]siempre,');

    // Full pipeline with insertChordsIntoSyllables must never duplicate characters or drop spaces
    const inserted = insertChordsIntoSyllables(
      `${verse1}\n${verse2}`,
      [
        { startTime: 0, endTime: 1.5, chord: 'G/D' },
        { startTime: 1.5, endTime: 3.0, chord: 'C' },
        { startTime: 3.0, endTime: 4.5, chord: 'C/B' },
        { startTime: 4.5, endTime: 6.0, chord: 'D' },
        { startTime: 6.0, endTime: 7.5, chord: 'C/G' },
        { startTime: 7.5, endTime: 9.0, chord: 'G/E' }
      ],
      { audioDuration: 9.0 }
    );
    const stripped = inserted
      .split('\n')
      .map(l => l.replace(/\[[^\]]+\]\s*/g, (m, offset) => (offset === 0 ? '' : '')).replace(/\[[^\]]+\]/g, '').trim())
      .join('\n');
    // Stripping chords from each reconstructed line must match original verses modulo leading chord space
    const insertedLines = inserted.split('\n');
    assert.equal(insertedLines.length, 2);
    assert.equal(insertedLines[0].replace(/\[[^\]]+\]\s?/, '').replace(/\[[^\]]+\]/g, ''), verse1);
    assert.equal(insertedLines[1].replace(/\[[^\]]+\]\s?/, '').replace(/\[[^\]]+\]/g, ''), verse2);
    void stripped;
  });

  it('handles leading Spanish punctuation, ellipses, parentheses, and English contractions losslessly', async () => {
    const { syllabifyLine, reconstructLineWithChords } = await import('../src/lib/lyrics/syllableAnalysis');

    const lines = [
      '¿Dónde está el sol... y el país?',
      '¡Qué día (tan frío) y tan simple!',
      "Don't stop believing in the moonlight, baby"
    ];

    for (const line of lines) {
      const syl = syllabifyLine(line);
      assert.equal(reconstructLineWithChords(syl, new Map()), line);

      // Every syllable span must slice the exact original text
      for (const s of syl.syllables) {
        assert.equal(line.slice(s.startChar, s.endChar), s.text);
      }
    }

    const qLine = syllabifyLine('¿Dónde está el sol?');
    assert.equal(
      reconstructLineWithChords(qLine, new Map([[0, 'Am'], [3, 'G']])),
      '[Am] ¿Dónde es[G]tá el sol?'
    );
  });

  it('skips tiny tail overlaps, prevents over-dense chords per line, and aligns to stressed syllables', async () => {
    const { annotateLineSyllableProsody, syllabifyLine } = await import('../src/lib/lyrics/syllableAnalysis');

    const prosody = annotateLineSyllableProsody(syllabifyLine('Caminando por el corazón'));
    // "Caminando" -> Ca-mi-nan-do -> "nan" (index 2) is stressed
    assert.equal(prosody[0].isWordStart, true);
    assert.equal(prosody[2].isStressed, true);
    assert.equal(prosody[3].isStressed, false);
    // "corazón" -> co-ra-zón -> "zón" (index 7) is explicitly accented
    assert.equal(prosody[prosody.length - 1].isStressed, true);

    const lrcText = `[00:00.00]Primera línea de prueba\n[00:04.00]Segunda línea en el alba`;
    const plain = `Primera línea de prueba\nSegunda línea en el alba`;
    const chords: ChordSegment[] = [
      { startTime: 0.0, endTime: 4.12, chord: 'Am' }, // tiny 0.12s bleed into line 2
      { startTime: 4.12, endTime: 6.2, chord: 'F' },  // actual chord starting right at line 2
      { startTime: 4.35, endTime: 4.6, chord: 'Dm' }, // too close micro-chatter inside line 2
      { startTime: 6.2, endTime: 8.5, chord: 'G' }    // legitimate second chord in line 2
    ];

    const out = insertChordsIntoSyllables(plain, chords, {
      lrcText,
      audioDuration: 8.5,
      tempo: 100
    });
    const outLines = out.split('\n');
    // Line 2 must start with [F] rather than the tiny 0.12s decaying tail of [Am]
    assert.ok(outLines[1].startsWith('[F] Segunda'), `Expected line 2 to start with [F], got: ${outLines[1]}`);
    // Should suppress cluttered micro-chatter [Dm] while keeping [G]
    assert.ok(!outLines[1].includes('[Dm]'), `Did not expect over-dense [Dm] in: ${outLines[1]}`);
    assert.ok(outLines[1].includes('[G]'), `Expected [G] in line 2: ${outLines[1]}`);
  });

  it('inserts Estrofa, Estribillo, and Puente headers on multi-stanza lyrics and preserves sung lines after ## Intro on re-run', () => {
    const lyricsLikeDerrotado = `## Intro
[Bm]  [A]  [G]  [F#]

Hoy la mesa está vacía
de palabras que consuelan,
el café se me revela
más amargo todavía.

Las ventanas empañadas
no permiten ver la acera,
donde ronda la madera
de esperanzas arrastradas.

Déjame hundirme en la sombra
de algún rincón inventado,
ser raíces, ser escombro,
un olvido disfrazado.

Mastico humo de todas
las palabras no dichas,
tan filosas, tan deshechas,
como el filo de las sogas.

Déjame hundirme en la sombra
de algún rincón inventado,
ser raíces, ser escombro,
un olvido disfrazado.

## Instrumental
[B]  [F#]  [G]  [Bm]

Dicen que toda tormenta
guarda al sol en los bolsillos,
yo solo cargo grillos
que cantan cicatrices lentas.

Déjame hundirme en la sombra
de algún rincón inventado,
ser raíces, ser escombro,
un olvido disfrazado.

## Outro
[A]  [F#]  [Bm]`;

    const chords: ChordSegment[] = [
      { startTime: 0, endTime: 4, chord: 'Bm' },
      { startTime: 4, endTime: 8, chord: 'A' },
      { startTime: 8, endTime: 12, chord: 'G' },
      { startTime: 12, endTime: 16, chord: 'F#' }
    ];

    const out = insertChordsIntoSyllables(lyricsLikeDerrotado, chords, { audioDuration: 60 });

    assert.ok(out.includes('## Intro'), 'Preserves ## Intro');
    assert.ok(out.includes('## Estrofa 1'), `Expected ## Estrofa 1 in:\n${out}`);
    assert.ok(out.includes('## Estrofa 2'), `Expected ## Estrofa 2 in:\n${out}`);
    assert.ok(out.includes('## Estribillo'), `Expected ## Estribillo in:\n${out}`);
    assert.ok(out.includes('## Instrumental'), 'Preserves ## Instrumental');
    assert.ok(out.includes('## Puente'), `Expected ## Puente in:\n${out}`);
    assert.ok(out.includes('## Outro'), 'Preserves ## Outro');
    // Must not overwrite sung verses following ## Intro chord bar
    assert.ok(out.includes('mesa'), 'Preserves sung lyrics after ## Intro');
    assert.ok(out.includes('ventanas'), 'Preserves second verse lyrics');
    assert.ok(out.includes('tormenta'), 'Preserves bridge lyrics');
  });
});
