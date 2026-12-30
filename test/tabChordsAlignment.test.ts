import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  computeTabVectorLayout,
  parseAsciiTabLines,
  parseCompactTabBody,
  serializeTabBlockToAscii,
  serializeTabBlockToCompact,
  type ParsedTabBlock,
  type TabColumn
} from '../src/lib/music/tabNotation';
import { alignChordsToTabColumns } from '../src/lib/music/guitarTabTranscriber';

test('parseAsciiTabLines parses aligned chord header line including slash chords and extensions', () => {
  const lines = [
    '     E7    Emaj7   F#7/B  B/D#',
    'e |-----------------------------|',
    'B |-----------------------------|',
    'G |-----------------------------|',
    'D |--------2-------4------------|',
    'A |-----------------------6-----|',
    'E |--0--------------------------|'
  ];

  const parsed = parseAsciiTabLines(lines, { title: 'Test' });
  assert.ok(parsed, 'Expected ASCII tab with chord header to parse');

  const chords = parsed.columns
    .filter((c) => c.chord)
    .map((c) => ({
      chord: c.chord,
      notes: c.notes.map((n) => `${parsed.stringNames[n.stringIndex]}:${n.fret}`).join(',')
    }));

  assert.deepEqual(chords, [
    { chord: 'E7', notes: 'E:0' },
    { chord: 'Emaj7', notes: 'D:2' },
    { chord: 'F#7/B', notes: 'D:4' },
    { chord: 'B/D#', notes: 'A:6' }
  ]);
});

test('serializeTabBlockToAscii round-trips per-column chords through parseAsciiTabLines', () => {
  const baseBlock: ParsedTabBlock = {
    id: 'roundtrip-ascii',
    instrument: 'guitar',
    title: 'Intro',
    tempo: 120,
    timeSignature: '4/4',
    stringNames: ['e', 'B', 'G', 'D', 'A', 'E'],
    openMidi: [64, 59, 55, 50, 45, 40],
    columns: [
      { chord: 'Am', notes: [{ stringIndex: 4, fret: 0 }], durationBeats: 1 },
      { notes: [{ stringIndex: 2, fret: 2 }], durationBeats: 1 },
      { isBarline: true, notes: [], durationBeats: 0 },
      { chord: 'F#m7b5', notes: [{ stringIndex: 5, fret: 2 }], durationBeats: 1 },
      { chord: 'B/D#', notes: [{ stringIndex: 4, fret: 6 }], durationBeats: 1 }
    ],
    sourceFormat: 'ascii',
    rawSource: ''
  };

  const ascii = serializeTabBlockToAscii(baseBlock, false);
  const reparsed = parseAsciiTabLines(ascii.split('\n'), { title: 'Intro' });
  assert.ok(reparsed);
  assert.deepEqual(
    reparsed.columns.filter((c) => c.chord).map((c) => c.chord),
    ['Am', 'F#m7b5', 'B/D#']
  );
});

test('serializeTabBlockToCompact round-trips [Chord] tokens and omits nested brackets inline', () => {
  const block: ParsedTabBlock = {
    id: 'roundtrip-compact',
    instrument: 'guitar',
    title: 'Riff',
    stringNames: ['e', 'B', 'G', 'D', 'A', 'E'],
    openMidi: [64, 59, 55, 50, 45, 40],
    columns: [
      { chord: 'E7', notes: [{ stringIndex: 5, fret: 0 }], durationBeats: 0.5 },
      { notes: [{ stringIndex: 5, fret: 2 }], durationBeats: 0.5 },
      { chord: 'B/D#', notes: [{ stringIndex: 4, fret: 6 }], durationBeats: 0.5 }
    ],
    sourceFormat: 'compact',
    rawSource: ''
  };

  const compact = serializeTabBlockToCompact(block, { asInline: false });
  assert.ok(compact.includes('[E7]'));
  assert.ok(compact.includes('[B/D#]'));

  const inline = serializeTabBlockToCompact(block, { asInline: true });
  assert.ok(!inline.includes('[E7]'));
  assert.ok(!inline.includes('[B/D#]'));

  const match = compact.match(/\{tab[^:]*:\s*([\s\S]*)\}$/);
  assert.ok(match, 'Expected compact tab body');
  const reparsed = parseCompactTabBody(match[1]);
  assert.ok(reparsed);
  assert.deepEqual(
    reparsed.columns.filter((c) => c.chord).map((c) => c.chord),
    ['E7', 'B/D#']
  );
});

test('computeTabVectorLayout reserves chordTrackHeight and places chord labels above top string', () => {
  const block: ParsedTabBlock = {
    id: 'layout-chords',
    instrument: 'guitar',
    stringNames: ['e', 'B', 'G', 'D', 'A', 'E'],
    openMidi: [64, 59, 55, 50, 45, 40],
    columns: [
      { chord: 'Emaj7', notes: [{ stringIndex: 5, fret: 0 }], durationBeats: 1 },
      { notes: [{ stringIndex: 4, fret: 2 }], durationBeats: 1 }
    ],
    sourceFormat: 'ascii',
    rawSource: ''
  };

  const layoutWithout = computeTabVectorLayout(block, { maxWidth: 600, chordTrackHeight: 0 });
  const layoutWith = computeTabVectorLayout(block, { maxWidth: 600, chordTrackHeight: 16 });

  assert.equal(layoutWithout.systems[0].chords.length, 0);
  assert.equal(layoutWith.systems[0].chords.length, 1);
  assert.equal(layoutWith.systems[0].chords[0].chord, 'Emaj7');
  assert.ok(layoutWith.systems[0].chordY < layoutWith.systems[0].topY);
  assert.ok(layoutWith.totalHeight > layoutWithout.totalHeight);
});

test('alignChordsToTabColumns stamps chord changes by time and deduplicates repeats', () => {
  const columns: TabColumn[] = [
    { notes: [{ stringIndex: 5, fret: 0 }], durationBeats: 1 }, // 0.0 - 0.5s @ 120 BPM
    { notes: [{ stringIndex: 4, fret: 2 }], durationBeats: 1 }, // 0.5 - 1.0s
    { isBarline: true, notes: [], durationBeats: 0 },
    { notes: [{ stringIndex: 4, fret: 3 }], durationBeats: 1 }, // 1.0 - 1.5s
    { notes: [{ stringIndex: 3, fret: 2 }], durationBeats: 1 }  // 1.5 - 2.0s
  ];

  const aligned = alignChordsToTabColumns(
    columns,
    [
      { startTime: 0, endTime: 1, chord: 'E' },
      { startTime: 1, endTime: 2, chord: 'A' }
    ],
    120,
    0
  );

  assert.equal(aligned[0].chord, 'E');
  assert.equal(aligned[1].chord, undefined);
  assert.equal(aligned[3].chord, 'A');
  assert.equal(aligned[4].chord, undefined);

  const offsetAligned = alignChordsToTabColumns(
    columns,
    [
      { startTime: 10, endTime: 11, chord: 'G' },
      { startTime: 11, endTime: 12, chord: 'D' }
    ],
    120,
    10
  );

  assert.equal(offsetAligned[0].chord, 'G');
  assert.equal(offsetAligned[3].chord, 'D');
});

test('secreto-al-oido.md Intro keeps chords aligned directly inside the single tab block', () => {
  const raw = fs.readFileSync('songs/secreto-al-oido.md', 'utf8');
  const introMatches = raw.match(/^## Intro$/gm) || [];
  assert.equal(introMatches.length, 1, 'Expected a single ## Intro section without duplicate chord-only block');

  const tabMatch = raw.match(/```tab[^\n]*\n([\s\S]*?)```/);
  assert.ok(tabMatch, 'Expected Intro fenced tab block');
  const lines = tabMatch[1].split('\n').filter((l) => l.length > 0);
  const parsed = parseAsciiTabLines(lines, {
    title: 'Intro',
    tempo: 158,
    timeSignature: '3/4',
    songTuning: 'Estándar (EADGBE)'
  });
  assert.ok(parsed);

  const placed: Array<{ bar: number; chord: string; notes: string }> = [];
  let bar = 1;
  for (const col of parsed.columns) {
    if (col.isBarline) {
      bar++;
      continue;
    }
    if (col.chord) {
      placed.push({
        bar,
        chord: col.chord,
        notes: col.notes.map((n) => `${parsed.stringNames[n.stringIndex]}:${n.fret}`).join(',')
      });
    }
  }

  assert.deepEqual(placed, [
    { bar: 1, chord: 'E7', notes: 'E:0' },
    { bar: 2, chord: 'Emaj7', notes: 'D:2' },
    { bar: 4, chord: 'F#7/B', notes: 'D:4' },
    { bar: 5, chord: 'B', notes: 'A:2' },
    { bar: 6, chord: 'E', notes: 'B:7' },
    { bar: 9, chord: 'Emaj7', notes: 'G:6,D:7' },
    { bar: 10, chord: 'B/D#', notes: 'B:7,D:7' },
    { bar: 12, chord: 'E', notes: 'E:0' }
  ]);
});
