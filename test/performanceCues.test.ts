import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  areSegmentsChordOrCueOnly,
  formatChordSegmentLyricText,
  parsePerformanceCueLine,
  parseLyricLineWithCues,
  tokenizeLineWithChordsAndCues,
  stripInlinePerformanceCues,
  insertCueAtCursor
} from '../src/lib/lyrics/performanceCues';
import { SongDetailLyricsRenderer } from '../src/components/songDetail/SongDetailLyricsRenderer';
import {
  transposeLyrics,
  respellLyrics
} from '../src/utils/markdownParser';
import {
  stripChordsFromText,
  copyLyricsToLrcFormat
} from '../src/lib/lyrics/parseLrc';
import {
  parseEditorVerseLines,
  placeChordInLyricLine
} from '../src/lib/lyrics/tapToSync';
import { analyzePoeticMetrics } from '../src/lib/lyrics/poeticAnalysis';
import { extractUniqueChordsFromLyrics } from '../src/lib/music/chordDiagrams';
import {
  extractSectionProgressions,
  buildTimedChordEventsFromSong
} from '../src/lib/music/midiExporter';
import { calculateSongCompleteness } from '../src/utils/songwriterHelper';
import { songToChordPro, chordProToSong } from '../src/lib/music/chordPro';
import {
  generateSongbookHtml,
  buildSongbookPdfDocument
} from '../src/utils/songbookPdf';
import { Song } from '../src/types/song';

describe('Performance cues syntax & parsing', () => {
  it('parses blockquote and ChordPro block/comment cue lines accurately', () => {
    assert.deepEqual(parsePerformanceCueLine('> Dinámica: pp · arpegio suave'), {
      text: 'Dinámica: pp · arpegio suave',
      variant: 'note',
      rawFormat: 'blockquote'
    });

    assert.deepEqual(parsePerformanceCueLine('> ! Corte seco antes del estribillo'), {
      text: 'Corte seco antes del estribillo',
      variant: 'box',
      rawFormat: 'blockquote'
    });

    assert.deepEqual(parsePerformanceCueLine('> [!] Todos entran a tiempo'), {
      text: 'Todos entran a tiempo',
      variant: 'box',
      rawFormat: 'blockquote'
    });

    assert.deepEqual(parsePerformanceCueLine('{c: Solo guitarra}'), {
      text: 'Solo guitarra',
      variant: 'note',
      rawFormat: 'chordpro'
    });

    assert.deepEqual(parsePerformanceCueLine('{ci: Susurrado}'), {
      text: 'Susurrado',
      variant: 'note',
      rawFormat: 'chordpro'
    });

    assert.deepEqual(parsePerformanceCueLine('{cb: Parada general}'), {
      text: 'Parada general',
      variant: 'box',
      rawFormat: 'chordpro'
    });

    assert.equal(parsePerformanceCueLine('>'), null);
    assert.equal(parsePerformanceCueLine('> !'), null);
    assert.equal(parsePerformanceCueLine('{c: }'), null);
    assert.equal(parsePerformanceCueLine('## Estrofa 1'), null);
  });

  it('parses inline [*cue] tags alongside [Chord] tokens and preserves cues when includeChords is false', () => {
    const line = '[Am][*sincopado]Camina [*hablado]despacio hacia el [F]mar';

    const withChords = parseLyricLineWithCues(line, { includeChords: true });
    assert.equal(withChords[0]?.chord, 'Am');
    assert.equal(withChords[0]?.cue, 'sincopado');
    assert.equal(withChords[0]?.text, 'Camina ');
    assert.equal(withChords[1]?.chord, null);
    assert.equal(withChords[1]?.cue, 'hablado');
    assert.equal(withChords[1]?.text, 'despacio ');

    const withoutChords = parseLyricLineWithCues(line, { includeChords: false });
    const cueValues = withoutChords.map((s) => s.cue).filter(Boolean);
    assert.deepEqual(cueValues, ['sincopado', 'hablado']);
    assert.ok(withoutChords.every((s) => s.chord === null));
    assert.equal(withoutChords.map((s) => s.text).join(''), 'Camina despacio hacia el mar');
  });

  it('tokenizes cue-first + chord lines and inline cues cleanly', () => {
    const tokensWithChords = tokenizeLineWithChordsAndCues('[*hablado][Am]Esto es una prueba [*corte]', {
      includeChords: true
    });
    assert.deepEqual(tokensWithChords, [
      { type: 'cue', value: 'hablado' },
      { type: 'chord', value: 'Am' },
      { type: 'text', value: 'Esto es una prueba ' },
      { type: 'cue', value: 'corte' }
    ]);

    const tokensWithoutChords = tokenizeLineWithChordsAndCues('[*hablado][Am]Esto es una prueba', {
      includeChords: false
    });
    assert.deepEqual(tokensWithoutChords, [
      { type: 'cue', value: 'hablado' },
      { type: 'text', value: 'Esto es una prueba' }
    ]);
  });

  it('inserts inline, block, and box cues cleanly at cursor or selection', () => {
    const inlineAtWord = insertCueAtCursor('Camina lento', 'sincopado', 'inline', 7, 7);
    assert.equal(inlineAtWord.text, 'Camina [*sincopado] lento');

    const inlineWrapSelection = insertCueAtCursor('Camina lento ahora', 'hablado', 'inline', 7, 12);
    assert.equal(inlineWrapSelection.text, 'Camina [*hablado] lento ahora');

    const blockMidLine = insertCueAtCursor('## Estrofa 1\n[Am]Verso uno', 'Dinámica: pp', 'block', 12, 12);
    assert.equal(blockMidLine.text, '## Estrofa 1\n> Dinámica: pp\n[Am]Verso uno');

    const boxOnEmptyLine = insertCueAtCursor('## Estrofa 1\n\n[Am]Verso uno', 'Corte seco', 'box', 13, 13);
    assert.equal(boxOnEmptyLine.text, '## Estrofa 1\n> ! Corte seco\n[Am]Verso uno');
  });
});

describe('Performance cues isolation across musical, lyric, LRC, and poetic engines', () => {
  it('leaves [*cue] and > block cues untouched during chord transposition and respelling', () => {
    const lyrics = [
      '## Estrofa 1',
      '> Dinámica: pp · Guitarra con arpegio en [Am] libre',
      '[F#m]Luz de [*hablado]otoño [*cresc.]sobre el [C#7]mar'
    ].join('\n');

    const transposed = transposeLyrics(lyrics, 2);
    assert.ok(transposed.includes('[*hablado]'));
    assert.ok(transposed.includes('[*cresc.]'));
    assert.ok(transposed.includes('[G#m]Luz de'));
    assert.ok(transposed.includes('[D#7]mar'));

    const respelled = respellLyrics(lyrics, 'flats');
    assert.ok(respelled.includes('[Gbm]Luz de [*hablado]otoño [*cresc.]sobre el [Db7]mar'));
  });

  it('never treats [*cue] or > cue lines as chord diagrams or MIDI chord progressions', () => {
    const lyrics = [
      '## Estrofa 1',
      '> [En vivo] Entrada solo con guitarra',
      '> ! Corte en el [Cmaj9] silencioso',
      '[Am][*sincopado]Primer verso [*hablado]vivo',
      '[F]Segundo verso [*corte][G]final'
    ].join('\n');

    const uniqueChords = extractUniqueChordsFromLyrics(lyrics);
    assert.deepEqual(uniqueChords, ['Am', 'F', 'G']);

    const progressions = extractSectionProgressions(lyrics);
    assert.equal(progressions.length, 1);
    assert.deepEqual(progressions[0].chords, ['Am', 'F', 'G']);
    assert.equal(progressions[0].lineCount, 2);

    const song: Song = {
      id: 'midi-cue-test',
      title: 'Midi Cue Test',
      genre: 'Folk',
      year: 2026,
      status: 'draft',
      tempo: 120,
      lyrics,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01'
    };
    const midiEvents = buildTimedChordEventsFromSong(song);
    assert.deepEqual(
      midiEvents.map((e) => e.chord),
      ['Am', 'F', 'G']
    );
  });

  it('preserves cues when stripping chords for plain reading, while excluding cues from sung LRC and poetic metrics', () => {
    const lyrics = [
      '## Estrofa 1',
      '> Dinámica: pp · suave',
      '[Am][*hablado]Canta la [C]tarde [*cresc.]dorada',
      '[G]Sobre las olas del [F]mar'
    ].join('\n');

    const plainWithCues = stripChordsFromText(lyrics);
    assert.ok(plainWithCues.includes('> Dinámica: pp · suave'));
    assert.ok(plainWithCues.includes('[*hablado]Canta la tarde [*cresc.]dorada'));
    assert.ok(!plainWithCues.includes('[Am]'));

    const lrcText = copyLyricsToLrcFormat(lyrics);
    assert.ok(!lrcText.includes('Dinámica'));
    assert.ok(!lrcText.includes('[*hablado]'));
    assert.ok(!lrcText.includes('[*cresc.]'));
    assert.ok(lrcText.includes('Canta la tarde dorada'));

    assert.equal(stripInlinePerformanceCues('[*hablado]Hola [*corte]mundo'), 'Hola mundo');

    const metrics = analyzePoeticMetrics(lyrics);
    assert.equal(metrics.totalVerses, 2);
    assert.equal(metrics.lines.length, 4);
    assert.equal(metrics.lines[1].isEmpty, true);
    assert.equal(metrics.stanzas.length, 1);
  });

  it('skips cue lines in Tap-to-Sync and completeness counting and protects [*cue] tags during chord placement', () => {
    const lyrics = [
      '## Estrofa 1',
      '> Arpegio íntimo',
      '[Am] [*hablado] En la noche clara',
      '[F] Brilla una estrella'
    ].join('\n');

    const verses = parseEditorVerseLines(lyrics);
    assert.equal(verses.length, 2);
    assert.equal(verses[0].cleanText, 'En la noche clara');
    assert.deepEqual(verses[0].chords, ['Am']);

    const placed = placeChordInLyricLine('[Am] [*hablado] En la noche clara', 'G', { position: 'end' });
    assert.ok(placed.includes('[*hablado]'), `Expected [*hablado] intact, got: ${placed}`);
    assert.ok(placed.includes('[Am]'));
    assert.ok(placed.includes('[G]'));
    assert.ok(!/\[\*[^\]]*\[/.test(placed), `Cue token corrupted in: ${placed}`);

    const cueOnlyLyrics = [
      '## Estrofa 1',
      '> Nota 1',
      '> Nota 2',
      '> ! Nota 3',
      '[Am] Un solo verso',
      'Segundo verso'
    ].join('\n');
    const completeness = calculateSongCompleteness({
      title: 'Tema de Prueba',
      lyrics: cueOnlyLyrics,
      key: 'Am',
      tempo: 90
    });
    const lyricsStep = completeness.steps.find((s) => s.id === 'lyrics');
    assert.equal(lyricsStep?.isComplete, false);
  });
});

describe('ChordPro roundtrip and Print/PDF rendering with performance cues', () => {
  it('roundtrips block, box, and inline performance cues cleanly in ChordPro', () => {
    const song: Song = {
      id: 'cue-chordpro',
      title: 'Canción con Matices',
      genre: 'Cantautor',
      year: 2026,
      status: 'published',
      key: 'Am',
      tempo: 92,
      lyrics: [
        '## Estrofa 1',
        '> Dinámica: pp · arpegio',
        '[Am][*hablado]Dime si [C]vuelves [*sincopado]hoy',
        '',
        '## Estribillo',
        '> ! Corte seco de batería antes del compás 1',
        '[F]Sube la [*f]voz sin [G]miedo'
      ].join('\n'),
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01'
    };

    const chordPro = songToChordPro(song, { artist: 'Tony' });
    assert.ok(chordPro.includes('{ci: Dinámica: pp · arpegio}'));
    assert.ok(chordPro.includes('{cb: Corte seco de batería antes del compás 1}'));
    assert.ok(chordPro.includes('[*hablado]'));
    assert.ok(chordPro.includes('[*sincopado]'));
    assert.ok(chordPro.includes('[*f]'));

    const parsedBack = chordProToSong(chordPro);
    assert.ok(parsedBack.lyrics.includes('> Dinámica: pp · arpegio'));
    assert.ok(parsedBack.lyrics.includes('> ! Corte seco de batería antes del compás 1'));
    assert.ok(parsedBack.lyrics.includes('[*hablado]'));
    assert.ok(parsedBack.lyrics.includes('[*f]'));

    // Top-level short {c: Intro} remains a section header, while inside {sov} becomes a cue line
    const importedMixed = chordProToSong([
      '{title: Mixta}',
      '{c: Intro}',
      '[Am] [F]',
      '{sov: Estrofa 1}',
      '{c: Solo guitarra y voz}',
      '[Am]Verso uno',
      '{eov}'
    ].join('\n'));
    assert.ok(importedMixed.lyrics.includes('## Intro'));
    assert.ok(importedMixed.lyrics.includes('> Solo guitarra y voz'));
  });

  it('renders performance cues in HTML Atril Print and jsPDF Songbook with and without chords', async () => {
    const cueSong: Song = {
      id: 'cancion-atril',
      title: 'Guía de Ensayo',
      genre: 'Folk',
      year: 2026,
      status: 'published',
      key: 'Dm',
      timeSignature: '4/4',
      tempo: 84,
      lyrics: [
        '## Estrofa 1',
        '> Dinámica: pp · arpegio libre',
        '> ! Parada seca antes de entrar todos',
        '[Dm][*hablado]Camino por la [*sincopado]orilla del [Bb]mar',
        '[C]Cuando la [*cresc.]noche empieza a [Dm]caer'
      ].join('\n'),
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01'
    };

    const htmlAboveWithChords = generateSongbookHtml([cueSong], {
      includeCover: false,
      includeIndex: false,
      showChords: true,
      chordPosition: 'above'
    });
    assert.ok(htmlAboveWithChords.includes('musician-cue-line'));
    assert.ok(htmlAboveWithChords.includes('musician-cue-line is-box'));
    assert.ok(htmlAboveWithChords.includes('musician-cue-above'));
    assert.ok(htmlAboveWithChords.includes('hablado'));
    assert.ok(htmlAboveWithChords.includes('sincopado'));
    assert.ok(htmlAboveWithChords.includes('Dinámica: pp · arpegio libre'));

    const htmlNoChords = generateSongbookHtml([cueSong], {
      includeCover: false,
      includeIndex: false,
      showChords: false,
      chordPosition: 'above'
    });
    assert.ok(!htmlNoChords.includes('class="musician-chord-text"'));
    assert.ok(htmlNoChords.includes('class="musician-cue-above"'));
    assert.ok(htmlNoChords.includes('hablado'));
    assert.ok(htmlNoChords.includes('Dinámica: pp · arpegio libre'));

    const htmlInline = generateSongbookHtml([cueSong], {
      includeCover: false,
      includeIndex: false,
      showChords: false,
      chordPosition: 'inline'
    });
    assert.ok(htmlInline.includes('musician-cue-inline'));

    const pdfWithCues = await buildSongbookPdfDocument([cueSong], {
      includeCover: false,
      includeIndex: false,
      showChords: false,
      chordPosition: 'above'
    });
    const pdfBytes = new Uint8Array(pdfWithCues.output('arraybuffer'));
    assert.equal(new TextDecoder('ascii').decode(pdfBytes.slice(0, 5)), '%PDF-');
  });

  it('aligns chord-only lines with trailing chords and inline cues without phantom lyric spacers', () => {
    const chordOnlyLine = '[Am]  [F]  [C]  [G] [*rit.] [Am]';
    const chordOnlySegments = parseLyricLineWithCues(chordOnlyLine, { includeChords: true });
    assert.equal(areSegmentsChordOrCueOnly(chordOnlySegments), true);

    const mixedLine = '[Am]  [F]Camino lento [G]';
    const mixedSegments = parseLyricLineWithCues(mixedLine, { includeChords: true });
    assert.equal(areSegmentsChordOrCueOnly(mixedSegments), false);
    assert.equal(formatChordSegmentLyricText(mixedSegments[0].text), '\u00A0\u00A0');
    assert.equal(formatChordSegmentLyricText(mixedSegments[mixedSegments.length - 1].text), '\u00A0');

    const renderedHtml = renderToStaticMarkup(
      React.createElement(SongDetailLyricsRenderer, {
        transposedLyrics: `## Coda\n${chordOnlyLine}\n${mixedLine}`,
        showChords: true,
        chordPosition: 'above',
        fontSize: 'base',
        sectionProgressions: [],
        playingProgressionId: null,
        activeProgressionStep: null,
        onToggleProgression: () => {},
        onInlineChordClick: () => {},
        formatDisplayedChord: (c) => c
      })
    );

    // Every chord-only token in the Coda line renders aligned without a flex-col lyric spacer underneath
    assert.ok(renderedHtml.includes('rit.'));
    assert.ok(renderedHtml.includes('min-h-5'));
    // The mixed line must not leave collapsible regular spaces in the whitespace-only Am gap
    assert.ok(renderedHtml.includes('\u00A0\u00A0'));

    const songHtml = generateSongbookHtml(
      [
        {
          id: 'coda-chord-only',
          title: 'Coda Test',
          genre: 'Folk',
          year: 2026,
          status: 'published',
          key: 'Am',
          lyrics: `## Coda\n${chordOnlyLine}`,
          createdAt: '2026-01-01',
          updatedAt: '2026-01-01'
        }
      ],
      { includeCover: false, includeIndex: false, showChords: true, chordPosition: 'above' }
    );
    assert.ok(songHtml.includes('musician-line-above is-chord-only'));
    assert.ok(songHtml.includes('musician-chord-segment is-chord-only'));
  });
});
