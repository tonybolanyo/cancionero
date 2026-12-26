import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isEnhancedLrcContent,
  parseEnhancedLrcTokens,
  parseLrc,
  serializeToLrc,
  stripLrcTimestamps
} from '../src/lib/lyrics/parseLrc';
import {
  buildEnhancedLrcTokensForLine,
  formatEnhancedLrcLine,
  generateEnhancedLrcWithWordTiming
} from '../src/lib/lyrics/lrcSyncGenerator';
import { insertChordsIntoSyllables } from '../src/lib/lyrics/lyricsChordIntegration';
import {
  buildChordLyricLinks,
  propagateChordEditFromAudio,
  propagateChordEditFromLyric
} from '../src/lib/lyrics/chordSyncLinks';
import { shiftSyncedLinesByOffset } from '../src/lib/audio/takeSync';

describe('enhancedLrcAndAnacrusis (Paso 14)', () => {
  it('parses Enhanced LRC (<mm:ss.xx>) tokens while keeping line.text clean and applying [offset:]', () => {
    const raw = `[ti:Prueba]
[offset:500]
[00:16.00] <00:16.00>No <00:16.40>soy <00:16.75>el <00:17.10>mismo
[00:20.00] Línea clásica sin marcas`;

    assert.equal(isEnhancedLrcContent(raw), true);
    assert.equal(isEnhancedLrcContent('[00:16.00] Solo línea'), false);

    const parsed = parseLrc(raw);
    assert.equal(parsed.hasTimestamps, true);
    assert.equal(parsed.hasEnhancedTimestamps, true);
    assert.equal(parsed.lines.length, 2);

    // Line text stays clean without raw <mm:ss.xx> tags
    assert.equal(parsed.lines[0].text, 'No soy el mismo');
    assert.equal(parsed.lines[0].time, 16.5);
    assert.equal(parsed.lines[0].tokens?.length, 4);
    assert.equal(parsed.lines[0].tokens?.[0].text, 'No');
    assert.equal(parsed.lines[0].tokens?.[0].time, 16.5);
    assert.equal(parsed.lines[0].tokens?.[3].text, 'mismo');
    assert.equal(parsed.lines[0].tokens?.[3].time, 17.6);
    assert.equal(parsed.lines[1].tokens, undefined);

    // Classic serialization omits <...>, enhanced serialization preserves <...>
    const classic = serializeToLrc(parsed.lines, parsed.metadata);
    assert.equal(isEnhancedLrcContent(classic), false);
    assert.ok(classic.includes('No soy el mismo'));

    const enhanced = serializeToLrc(parsed.lines, parsed.metadata, { enhanced: true });
    assert.equal(isEnhancedLrcContent(enhanced), true);
    assert.ok(enhanced.includes('<00:16.50>No'));
    assert.ok(enhanced.includes('<00:17.60>mismo'));
    assert.equal(stripLrcTimestamps(enhanced), 'No soy el mismo\nLínea clásica sin marcas');
  });

  it('clamps negative Enhanced LRC token times and shifts tokens with shiftSyncedLinesByOffset', () => {
    const res = parseEnhancedLrcTokens('<-00:01.00>Hola <00:02.00>mundo', 0);
    assert.equal(res.hadNegative, true);
    assert.equal(res.tokens[0].time, 0);
    assert.equal(res.tokens[1].time, 2);

    const shifted = shiftSyncedLinesByOffset(
      [{ id: 'l1', time: 10.0, text: 'Hola mundo', tokens: res.tokens }],
      1500
    );
    assert.equal(shifted[0].time, 11.5);
    assert.equal(shifted[0].tokens?.[0].time, 1.5);
    assert.equal(shifted[0].tokens?.[1].time, 3.5);
  });

  it('generates valid Enhanced LRC lines at word and syllable granularity', () => {
    const words = buildEnhancedLrcTokensForLine('Canto bajo la luna', 10, 14, 'phonetic', 'word');
    assert.equal(words.length, 4);
    assert.ok(words[0].time < words[1].time && words[1].time < words[2].time && words[2].time < words[3].time);

    const lineStr = formatEnhancedLrcLine(10, words);
    assert.ok(lineStr.startsWith('[00:10.00] <00:10.00>Canto'));

    const fullEnhanced = generateEnhancedLrcWithWordTiming(
      [{ text: 'Canto bajo la luna', startTime: 10, endTime: 14 }],
      { title: 'Nocturno' },
      { timingStrategy: 'phonetic', granularity: 'word' }
    );
    const reparsed = parseLrc(fullEnhanced);
    assert.equal(reparsed.hasEnhancedTimestamps, true);
    assert.equal(reparsed.lines[0].tokens?.length, 4);
    assert.equal(reparsed.lines[0].text, 'Canto bajo la luna');
  });

  it('anchors first chord onto stressed downbeat syllable when line starts in anacrusis (pickup)', () => {
    const lyrics = 'Y es que no soy el mismo';
    const lrc = '[00:15.50] Y es que no soy el mismo';
    const chords = [
      { startTime: 16.05, endTime: 18.0, chord: 'Am', confidence: 0.9 },
      { startTime: 18.0, endTime: 20.0, chord: 'G', confidence: 0.9 }
    ];

    const result = insertChordsIntoSyllables(lyrics, chords, {
      lrcText: lrc,
      downbeats: [14.0, 16.05, 18.0],
      beats: [15.5, 16.05, 16.55, 17.05, 17.55, 18.0],
      tempo: 115
    });

    // Must NOT force [Am] onto pickup syllable 0 ("Y"); should land inside pickup resolution ("no")
    assert.ok(!result.startsWith('[Am]Y'), `expected anacrusis skip past pickup "Y", got: ${result}`);
    assert.ok(result.includes('[Am]no') || result.includes('[Am]soy'), `expected [Am] on stressed word after pickup, got: ${result}`);
    assert.ok(result.includes('[G]'), `expected second chord [G], got: ${result}`);
  });

  it('uses real Enhanced LRC word timestamps when positioning intra-line chords', () => {
    const lyrics = 'Sigo buscando luz hoy';
    const lrc = '[00:10.00] <00:10.00>Sigo <00:11.00>buscando <00:12.60>luz <00:13.20>hoy';
    const chords = [
      { startTime: 10.0, endTime: 12.6, chord: 'Em', confidence: 0.92 },
      { startTime: 12.6, endTime: 14.0, chord: 'C', confidence: 0.92 }
    ];

    const result = insertChordsIntoSyllables(lyrics, chords, { lrcText: lrc });
    assert.ok(result.includes('[Em]'), `expected [Em], got: ${result}`);
    assert.ok(result.includes('[C]luz'), `expected [C] aligned directly to "luz" (<00:12.60>), got: ${result}`);
  });

  it('links lyrics <-> audio bidirectionally and propagates edits with locked: true', () => {
    const lyrics = '## Estrofa 1\n[Am]Hola mundo [G]bonito\n[F]Sigue cantan[C]do';
    const chords = [
      { startTime: 0, endTime: 2, chord: 'Am', confidence: 0.8 },
      { startTime: 2, endTime: 4, chord: 'G', confidence: 0.8 },
      { startTime: 4, endTime: 6, chord: 'F', confidence: 0.8 },
      { startTime: 6, endTime: 8, chord: 'C', confidence: 0.8 }
    ];

    const links = buildChordLyricLinks(lyrics, chords);
    assert.equal(links.length, 4);
    assert.equal(links[0].chord, 'Am');
    assert.equal(links[1].lineIndex, 1);
    assert.equal(links[1].occurrenceIndex, 1);
    assert.equal(links[1].chordIndex, 1);

    // Edit from lyrics editor -> propagates to audio chords[1] with locked: true
    const fromLyric = propagateChordEditFromLyric({
      lyrics,
      chords,
      lineIndex: 1,
      occurrenceIndex: 1,
      newChord: 'G7',
      links
    });
    assert.ok(fromLyric.lyrics.includes('[G7]bonito'));
    assert.equal(fromLyric.chords[1].chord, 'G7');
    assert.equal(fromLyric.chords[1].locked, true);
    assert.equal(fromLyric.chords[1].editedByUser, true);
    assert.equal(fromLyric.updatedChordIndex, 1);

    // Edit from audio timeline -> propagates to lyrics chord token verbatim
    const fromAudio = propagateChordEditFromAudio({
      lyrics: fromLyric.lyrics,
      chords: fromLyric.chords,
      chordIndex: 2,
      newChord: 'Fmaj7',
      links: fromLyric.links
    });
    assert.ok(fromAudio.lyrics.includes('[Fmaj7]Sigue cantan[C]do'));
    assert.ok(fromAudio.lyrics.includes('## Estrofa 1'));
    assert.equal(fromAudio.chords[2].chord, 'Fmaj7');
    assert.equal(fromAudio.chords[2].locked, true);
    assert.equal(fromAudio.chords[2].editedByUser, true);
  });
});
