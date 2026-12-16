import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAutoBarlinesToColumns,
  computeTabVectorLayout,
  parseAsciiTabLines,
  parseBeatsPerMeasureFromTimeSig,
  parseCompactTabLine,
  parseLyricsDocumentBlocks,
  serializeTabBlockToAscii,
  serializeTabBlockToCompact,
  splitLineInlineTabs,
  stripAllTabsFromLyrics,
  transposeTabBlock,
  transposeTabsInLyrics
} from '../src/lib/music/tabNotation';
import { renderTabSvgMarkup } from '../src/lib/music/tabSvg';
import { transposeLyrics } from '../src/utils/markdownParser';
import { analyzePoeticMetrics } from '../src/lib/lyrics/poeticAnalysis';
import { parseEditorVerseLines, placeChordInLyricLine } from '../src/lib/lyrics/tapToSync';
import { copyLyricsToLrcFormat, stripChordsFromText } from '../src/lib/lyrics/parseLrc';
import { extractUniqueChordsFromLyrics } from '../src/lib/music/chordDiagrams';
import { extractSectionProgressions } from '../src/lib/music/midiExporter';
import { chordProToSong, songToChordPro } from '../src/lib/music/chordPro';
import { buildSongbookPdfDocument, generateSongbookHtml } from '../src/utils/songbookPdf';
import { Song } from '../src/types/song';

describe('Hybrid tablature notation parser & engine', () => {
  it('parses compact syntax with techniques, chords, and barlines', () => {
    const tab = parseCompactTabLine('{tab "Intro": A:0 D:2 G:2h4p2 | (A:0+B:1+e:0) e:3/5~}');
    assert.ok(tab);
    assert.equal(tab.instrument, 'guitar');
    assert.equal(tab.title, 'Intro');
    assert.equal(tab.stringNames.length, 6);

    const barCols = tab.columns.filter((c) => c.isBarline);
    assert.equal(barCols.length, 1);

    // Chained G:2h4p2 => 3 columns with linkToNext 'h', 'p'
    const g2 = tab.columns.find((c) => c.notes.some((n) => n.stringIndex === 2 && n.fret === 2));
    assert.equal(g2?.notes[0].linkToNext, 'h');

    // Simultaneous chord pinch (A:0+B:1+e:0)
    const pinchCol = tab.columns.find((c) => c.notes.length === 3);
    assert.ok(pinchCol);
    assert.deepEqual(
      pinchCol.notes.map((n) => [n.stringIndex, n.fret]),
      [
        [0, 0],
        [1, 1],
        [4, 0]
      ]
    );

    // Vibrato ornament on final note
    const lastCol = tab.columns[tab.columns.length - 1];
    assert.equal(lastCol.notes[0].ornament, '~');
  });

  it('parses classic ASCII tablature blocks for guitar, bass, and ukulele', () => {
    const bassAscii = [
      'G|---------2---|',
      'D|-----0-2-----|',
      'A|-0-2---------|',
      'E|-------------|'
    ];
    const bassTab = parseAsciiTabLines(bassAscii, { instrument: 'bass', title: 'Walking' });
    assert.ok(bassTab);
    assert.equal(bassTab.instrument, 'bass');
    assert.deepEqual(bassTab.stringNames, ['G', 'D', 'A', 'E']);
    assert.equal(bassTab.columns.filter((c) => !c.isBarline).length, 5);

    const ukeAscii = [
      'A|---2h3p2---0-|',
      'E|-0-------3---|',
      'C|-------------|',
      'G|-------------|'
    ];
    const ukeTab = parseAsciiTabLines(ukeAscii, { instrument: 'ukulele' });
    assert.ok(ukeTab);
    assert.equal(ukeTab.instrument, 'ukulele');
    assert.deepEqual(ukeTab.stringNames, ['A', 'E', 'C', 'G']);
  });

  it('transposes tabs safely with string relocation and octave fallback without touching chords', () => {
    const lyrics = [
      '## Intro',
      '[Am] Dulce sombra [G] en el patio',
      '{tab "Riff": e:0-2-3 B:1-0}',
      '[tab: G:0-2] y vuelve a empezar'
    ].join('\n');

    const up2 = transposeLyrics(lyrics, 2);
    assert.ok(up2.includes('[Bm] Dulce sombra [A] en el patio'));
    assert.ok(up2.includes('{tab "Riff": e:2-4-5 B:3-2}'));
    assert.ok(up2.includes('[tab: G:2-4]'));

    // Transposing down -3 semitones on open strings triggers relocation/octave adjustment cleanly
    const parsed = parseCompactTabLine('{tab: E:0-2}');
    assert.ok(parsed);
    const down3 = transposeTabBlock(parsed, -3);
    assert.ok(down3.transpositionMeta);
    assert.ok(down3.transpositionMeta.octavesShifted >= 1);
    for (const col of down3.columns) {
      for (const n of col.notes) {
        if (typeof n.fret === 'number') {
          assert.ok(n.fret >= 0 && n.fret <= 24);
        }
      }
    }

    // Roundtrip serialization preserves valid parseable syntax
    const serializedCompact = serializeTabBlockToCompact(parsed);
    const serializedAscii = serializeTabBlockToAscii(parsed, true);
    assert.ok(serializedCompact.startsWith('{tab:'));
    assert.ok(serializedAscii.startsWith('```tab'));
  });

  it('computes multi-system SVG layout breaking at barlines and renders SVG markup', () => {
    const longTab = parseCompactTabLine(
      '{tab "Arpegio": A:0 D:2 G:2 B:1 | A:0 D:2 G:2 B:1 | A:3 D:2 G:0 B:1 | E:3 B:0 G:0 D:0}'
    );
    assert.ok(longTab);
    const layout = computeTabVectorLayout(longTab, { maxWidth: 220 });
    assert.ok(layout.systems.length >= 2);

    const svg = renderTabSvgMarkup(longTab, { maxWidth: 420 });
    assert.ok(svg.includes('<svg'));
    assert.ok(svg.includes('Arpegio'));
    assert.ok(svg.includes('Guitarra'));
  });

  it('parses and serializes per-note durations, rests, and explicit tempo/timeSignature headers losslessly', () => {
    const line = '{tab "Frase" @118 3/4: e:0@1-2@0.25 r@0.75 (A:0+e:0)@2 | B:1@1.5 r}';
    const parsed = parseCompactTabLine(line);
    assert.ok(parsed);
    assert.equal(parsed.title, 'Frase');
    assert.equal(parsed.tempo, 118);
    assert.equal(parsed.timeSignature, '3/4');
    assert.equal(parsed.explicitRhythmMeta, true);

    const playable = parsed.columns.filter((c) => !c.isBarline);
    assert.equal(playable.length, 6);
    assert.equal(playable[0].durationBeats, 1);
    assert.equal(playable[1].durationBeats, 0.25);
    assert.equal(playable[2].isRest, true);
    assert.equal(playable[2].durationBeats, 0.75);
    assert.equal(playable[3].notes.length, 2);
    assert.equal(playable[3].durationBeats, 2);
    assert.equal(playable[4].durationBeats, 1.5);
    assert.equal(playable[5].isRest, true);
    assert.equal(playable[5].durationBeats, 0.5);

    const roundtrip = serializeTabBlockToCompact(parsed);
    assert.ok(roundtrip.includes('@118 3/4:'));
    assert.ok(roundtrip.includes('e:0@1-2@0.25'));
    assert.ok(roundtrip.includes('r@0.75'));
    assert.ok(roundtrip.includes('(e:0+A:0)@2'));

    // Transposition preserves durations, rests, tempo, and timeSignature
    const transposed = transposeTabBlock(parsed, 2);
    const transposedCompact = serializeTabBlockToCompact(transposed);
    assert.ok(transposedCompact.includes('@118 3/4:'));
    assert.ok(transposedCompact.includes('r@0.75'));
    assert.ok(transposedCompact.includes('@2'));

    // Auto-barlines respects quarter-note beats per measure (4/4 = 4, 6/8 = 3)
    assert.equal(parseBeatsPerMeasureFromTimeSig('6/8'), 3);
    const barred = applyAutoBarlinesToColumns(
      [
        { notes: [{ stringIndex: 0, fret: 0 }], durationBeats: 1 },
        { notes: [{ stringIndex: 0, fret: 2 }], durationBeats: 1 },
        { notes: [{ stringIndex: 0, fret: 3 }], durationBeats: 1 },
        { notes: [{ stringIndex: 0, fret: 5 }], durationBeats: 1 }
      ],
      '6/8'
    );
    assert.equal(barred.filter((c) => c.isBarline).length, 1);
    assert.equal(barred[3].isBarline, true);

    // SVG layout exposes rest & rhythm stem positions
    const layout = computeTabVectorLayout(parsed, { maxWidth: 600, rhythmTrackHeight: 15 });
    assert.ok(layout.systems[0].rests.length >= 2);
    assert.equal(layout.systems[0].rhythms.length, 6);
  });
});

describe('Lyric analyzers, exports, and PDF protection with hybrid tabs', () => {
  const sampleLyrics = [
    '## Intro',
    '{tab "Intro": A:0 D:2 G:2h4p2 B:1}',
    '',
    '## Estrofa 1',
    '[Am] Caminando [tab: e:0-3] hacia el alba',
    '[G] con la brisa de abril',
    '',
    '```tab bass "Bajo"',
    'G|---------|',
    'D|---2-0---|',
    'A|-0-----2-|',
    'E|---------|',
    '```'
  ].join('\n');

  it('keeps tabs atomic in document blocks and cleanly strips them for poetic/LRC/chord analyzers', () => {
    const blocks = parseLyricsDocumentBlocks(sampleLyrics);
    assert.equal(blocks.filter((b) => b.type === 'tab').length, 2);

    const inlineLine = '[Am] Caminando [tab: e:0-3] hacia el alba';
    const frags = splitLineInlineTabs(inlineLine);
    assert.equal(frags.filter((f) => f.type === 'tab').length, 1);

    const stripped = stripAllTabsFromLyrics(sampleLyrics);
    assert.ok(!stripped.includes('{tab'));
    assert.ok(!stripped.includes('[tab:'));
    assert.ok(!stripped.includes('```tab'));
    assert.ok(stripped.includes('[Am] Caminando hacia el alba'));

    // Unique chord extraction must ignore [tab: ...] and ```tab```
    const chords = extractUniqueChordsFromLyrics(sampleLyrics);
    assert.deepEqual(chords, ['Am', 'G']);

    // MIDI progression extractor ignores tab lines
    const progressions = extractSectionProgressions(sampleLyrics);
    assert.equal(progressions.length, 1);
    assert.deepEqual(progressions[0].chords, ['Am', 'G']);

    // Tap-to-Sync only extracts sung verses
    const verses = parseEditorVerseLines(sampleLyrics);
    assert.equal(verses.length, 2);
    assert.equal(verses[0].cleanText, 'Caminando hacia el alba');

    // Placing chord on a line with inline [tab: ...] preserves the inline tab intact
    const placed = placeChordInLyricLine('Caminando [tab: e:0-3] hacia el alba', 'Am', { position: 'start' });
    assert.ok(placed.includes('[tab: e:0-3]'));

    // Strip chords preserves standalone tab blocks while cleaning [Am]
    const lyricsNoChords = stripChordsFromText(sampleLyrics);
    assert.ok(lyricsNoChords.includes('{tab "Intro": A:0 D:2 G:2h4p2 B:1}'));
    assert.ok(!lyricsNoChords.includes('[Am]'));

    // LRC export ignores tabs cleanly
    const lrcOut = copyLyricsToLrcFormat(sampleLyrics);
    assert.ok(lrcOut.includes('Caminando hacia el alba'));
    assert.ok(!lrcOut.includes('G|'));
    assert.ok(!lrcOut.includes('{tab'));

    // Poetic analysis ignores tab lines and inline tabs while preserving line indices
    const poetic = analyzePoeticMetrics(sampleLyrics);
    assert.equal(poetic.totalVerses, 2);
  });

  it('roundtrips ChordPro {start_of_tab}/{end_of_tab} and embeds vector tabs in HTML & PDF', async () => {
    const song: Song = {
      id: 'cancion-tab-test',
      title: 'Canción con Punteo',
      status: 'published',
      year: 2026,
      genre: 'Canción de Autor',
      key: 'Am',
      tempo: 96,
      timeSignature: '4/4',
      tuning: 'Estándar (EADGBE)',
      lyrics: sampleLyrics,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z'
    };

    const chordPro = songToChordPro(song);
    assert.ok(chordPro.includes('{start_of_tab: Intro}'));
    assert.ok(chordPro.includes('{end_of_tab}'));

    const backFromChordPro = chordProToSong(chordPro);
    assert.ok(backFromChordPro.lyrics.includes('```tab "Intro"'));

    const html = generateSongbookHtml([song], { showChords: true });
    assert.ok(html.includes('<svg'));
    assert.ok(html.includes('tab-block'));

    const pdf = await buildSongbookPdfDocument([song], { showChords: true });
    assert.ok(pdf.internal.pages.length - 1 >= 1);
  });
});
