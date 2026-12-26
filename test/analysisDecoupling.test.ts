import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractSongAnalysisPayload,
  formatSongAnalysisJson,
  markdownToSong,
  songToMarkdown
} from '../src/utils/markdownParser';
import type { Song } from '../src/types/song';

const sampleSong: Song = {
  id: 'paso-12-sample',
  title: 'Paso 12 Sample',
  status: 'published',
  year: 2026,
  genre: 'Acústica',
  key: 'Am',
  tempo: 96,
  lyrics: '[Am]Primera línea\n[G]Segunda línea',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  audioAnalysis: {
    analyzedAt: '2026-01-02T00:00:00.000Z',
    source: 'local',
    key: 'Am',
    tempo: 96,
    referenceA4Hz: 438.5,
    durationSeconds: 182.4,
    chords: [
      { startTime: 0, endTime: 2.5, chord: 'Am', confidence: 0.91 },
      { startTime: 2.5, endTime: 5.0, chord: 'G', confidence: 0.88 }
    ],
    beats: [0, 0.625, 1.25, 1.875]
  },
  takeSyncMap: {
    'take-1': { lrc: '[00:00.00] Primera línea', offsetMs: 120 }
  }
};

test('songToMarkdown with detachAnalysis strips giant inline blobs and preserves lightweight summary fields', () => {
  const detachedMd = songToMarkdown(sampleSong, { detachAnalysis: true });
  assert.ok(!detachedMd.includes('audioAnalysis:'), 'detached markdown must not contain inline audioAnalysis');
  assert.ok(!detachedMd.includes('takeSyncMap:'), 'detached markdown must not contain inline takeSyncMap');
  assert.ok(detachedMd.includes('hasAudioAnalysis: true'));
  assert.ok(detachedMd.includes('referenceA4Hz: 438.5'));
  assert.ok(detachedMd.includes('analysisUpdatedAt: "2026-01-02T00:00:00.000Z"'));
  assert.ok(detachedMd.includes('analysisSource: "local"'));

  const reparsed = markdownToSong(detachedMd, sampleSong.id);
  assert.equal(reparsed.hasAudioAnalysis, true);
  assert.equal(reparsed.referenceA4Hz, 438.5);
  assert.equal(reparsed.analysisUpdatedAt, '2026-01-02T00:00:00.000Z');
  assert.equal(reparsed.analysisSource, 'local');
  assert.equal(reparsed.audioAnalysis, undefined);
  assert.equal(reparsed.lyrics, sampleSong.lyrics);
});

test('default songToMarkdown stays backward-compatible with inline audioAnalysis and takeSyncMap', () => {
  const inlineMd = songToMarkdown(sampleSong);
  assert.ok(inlineMd.includes('audioAnalysis:'));
  assert.ok(inlineMd.includes('takeSyncMap:'));
  const reparsed = markdownToSong(inlineMd, sampleSong.id);
  assert.equal(reparsed.audioAnalysis?.referenceA4Hz, 438.5);
  assert.equal(reparsed.takeSyncMap?.['take-1']?.offsetMs, 120);
});

test('formatSongAnalysisJson produces pretty-printed JSON with clean per-line Git diffs', () => {
  const jsonA = formatSongAnalysisJson(sampleSong);
  assert.ok(jsonA);
  const linesA = jsonA.trim().split('\n');
  assert.ok(linesA.length > 15, `expected multi-line indented JSON, got ${linesA.length} lines`);

  const modified: Song = {
    ...sampleSong,
    audioAnalysis: {
      ...sampleSong.audioAnalysis!,
      chords: [
        sampleSong.audioAnalysis!.chords![0],
        { startTime: 2.5, endTime: 5.0, chord: 'F', confidence: 0.89 }
      ]
    }
  };
  const jsonB = formatSongAnalysisJson(modified)!;
  const linesB = jsonB.trim().split('\n');
  assert.equal(linesA.length, linesB.length);

  let changedLines = 0;
  for (let i = 0; i < linesA.length; i++) {
    if (linesA[i] !== linesB[i]) changedLines++;
  }
  assert.ok(changedLines <= 3, `expected <= 3 changed lines when editing one chord, got ${changedLines}`);

  const payload = extractSongAnalysisPayload(sampleSong);
  assert.ok(payload);
  assert.equal(payload.takeSyncMap?.['take-1']?.offsetMs, 120);
  assert.equal(extractSongAnalysisPayload({ id: 'empty', title: 'Empty', status: 'draft', year: 2026, genre: 'Folk', key: 'C', lyrics: '', createdAt: '', updatedAt: '' }), null);
});

test('repository songs/*.md are decoupled into analysis/<id>.json and public/ never leaks catalog.json or takeSyncMap', () => {
  const root = process.cwd();
  const songsDir = path.join(root, 'songs');
  const analysisDir = path.join(root, 'analysis');
  const publicAnalysisDir = path.join(root, 'public', 'analysis');

  assert.equal(fs.existsSync(path.join(root, 'public', 'catalog.json')), false);
  assert.ok(fs.existsSync(path.join(root, 'public', 'catalog.public.json')));

  const analysisFiles = fs.readdirSync(analysisDir).filter(f => f.endsWith('.json'));
  assert.ok(analysisFiles.length >= 90, `expected decoupled repo analysis files, got ${analysisFiles.length}`);

  // Confirm songs/*.md no longer carry giant single-line inline audioAnalysis blobs
  const mdFiles = fs.readdirSync(songsDir).filter(f => f.endsWith('.md'));
  for (const file of mdFiles) {
    const raw = fs.readFileSync(path.join(songsDir, file), 'utf-8');
    const fm = raw.match(/^---\n([\s\S]*?)\n---/);
    if (!fm) continue;
    assert.ok(!/^audioAnalysis:/m.test(fm[1]), `${file} still has inline audioAnalysis`);
    assert.ok(!/^takeSyncMap:/m.test(fm[1]), `${file} still has inline takeSyncMap`);
  }

  // Confirm public/analysis/*.json omits private takeSyncMap
  const pubFiles = fs.readdirSync(publicAnalysisDir).filter(f => f.endsWith('.json'));
  assert.ok(pubFiles.length > 0);
  for (const f of pubFiles.slice(0, 10)) {
    const parsed = JSON.parse(fs.readFileSync(path.join(publicAnalysisDir, f), 'utf-8'));
    assert.equal('takeSyncMap' in parsed, false, `public/analysis/${f} must not leak takeSyncMap`);
  }
});
