import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTabInsertion,
  parseSongInsertionStructure,
  previewTabInsertion
} from '../src/utils/tabInsertion';

describe('Song Tab Insertion Structure & Placement', () => {
  const sampleLyrics = [
    '## Estrofa 1',
    '[Am] Caminando hacia el alba',
    '[G] con la brisa de abril',
    '',
    '## Estribillo',
    '[C] Todo vuelve a empezar',
    '[F] cuando suena la canción',
    '',
    '```tab "Riff"',
    'e|-0-2-3-|',
    'B|-------|',
    'G|-------|',
    'D|-------|',
    'A|-------|',
    'E|-------|',
    '```'
  ].join('\n');

  const snippet = '{tab "Intro" @96 4/4: A:0@1 D:2 G:2}';

  it('parses song sections and lines while keeping fenced tab blocks atomic', () => {
    const structure = parseSongInsertionStructure(sampleLyrics);
    assert.equal(structure.sections.length, 2);
    assert.equal(structure.sections[0].title, 'Estrofa 1');
    assert.equal(structure.sections[1].title, 'Estribillo');
    // Lines inside fenced ```tab``` are NOT exposed as verse targets
    assert.equal(structure.lines.filter((l) => l.rawText.startsWith('B|')).length, 0);
    assert.equal(structure.lines[0].cleanPreview, 'Caminando hacia el alba');
  });

  it('inserts fragments at song start, section start/end, specific verse, inline, and new section', () => {
    const atStart = applyTabInsertion(sampleLyrics, snippet, { kind: 'song_start' }).nextLyrics;
    assert.ok(atStart.startsWith(snippet));

    const atSecStart = applyTabInsertion(sampleLyrics, snippet, {
      kind: 'section_start',
      sectionIndex: 1
    }).nextLyrics;
    assert.ok(atSecStart.includes(`## Estribillo\n${snippet}\n[C] Todo vuelve a empezar`));

    const atSecEnd = applyTabInsertion(sampleLyrics, snippet, {
      kind: 'section_end',
      sectionIndex: 0
    }).nextLyrics;
    assert.ok(atSecEnd.includes(`[G] con la brisa de abril\n${snippet}`));

    const structure = parseSongInsertionStructure(sampleLyrics);
    const firstVerseLine = structure.lines[0].lineIndex;

    const afterLine = applyTabInsertion(sampleLyrics, snippet, {
      kind: 'after_line',
      lineIndex: firstVerseLine
    }).nextLyrics;
    assert.ok(afterLine.includes(`[Am] Caminando hacia el alba\n${snippet}\n[G]`));

    const inlineLine = applyTabInsertion(sampleLyrics, snippet, {
      kind: 'inline_line',
      lineIndex: firstVerseLine
    }).nextLyrics;
    assert.ok(
      inlineLine.includes('[Am] Caminando hacia el alba [tab "Intro" @96 4/4: A:0@1 D:2 G:2]')
    );

    const newSecTop = applyTabInsertion(sampleLyrics, snippet, {
      kind: 'new_section',
      newSectionTitle: 'Intro',
      newSectionAtTop: true
    }).nextLyrics;
    assert.ok(newSecTop.startsWith(`## Intro\n${snippet}`));

    const newSecEnd = applyTabInsertion(sampleLyrics, snippet, {
      kind: 'new_section',
      newSectionTitle: 'Final',
      newSectionAtTop: false
    }).nextLyrics;
    assert.ok(newSecEnd.trimEnd().endsWith(`## Final\n${snippet}`));

    const preview = previewTabInsertion(sampleLyrics, snippet, {
      kind: 'section_start',
      sectionIndex: 1
    });
    assert.ok(preview.beforeLines.some((l) => l.includes('Estribillo')));
    assert.equal(preview.insertedLines[0], snippet);
  });
});
