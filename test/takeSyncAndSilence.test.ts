import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectLeadingSilenceSeconds,
  resolveTakeSyncContext,
  shiftSyncedLinesByOffset,
  upsertTakeSyncEntry
} from '../src/lib/audio/takeSync';
import { markdownToSong, songToMarkdown } from '../src/utils/markdownParser';
import { sanitizeRemoteSong } from '../src/utils/catalogValidation';
import type { Song } from '../src/types/song';

function createBufferWithLeadingSilence(
  sampleRate: number,
  silenceSec: number,
  signalSec: number,
  amplitude = 0.25,
  clickAtSec?: number
): Float32Array {
  const totalSamples = Math.floor(sampleRate * (silenceSec + signalSec));
  const data = new Float32Array(totalSamples);

  if (clickAtSec !== undefined) {
    // 1ms isolated click should be ignored by minActiveWindows
    const clickStart = Math.floor(sampleRate * clickAtSec);
    for (let i = 0; i < Math.floor(sampleRate * 0.002) && clickStart + i < totalSamples; i++) {
      data[clickStart + i] = 0.8;
    }
  }

  const signalStart = Math.floor(sampleRate * silenceSec);
  for (let i = signalStart; i < totalSamples; i++) {
    data[i] = amplitude * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
  }
  return data;
}

test('detectLeadingSilenceSeconds detects leading silence past -45 dB with 20 ms margin and ignores short clicks', () => {
  const sr = 22050;
  const pcm = createBufferWithLeadingSilence(sr, 1.5, 1.0, 0.2, 0.35);
  const silence = detectLeadingSilenceSeconds(pcm, sr);
  // 1.5s - 0.02s margin = ~1.48s (allow 10ms window quantization)
  assert.ok(silence >= 1.46 && silence <= 1.5, `expected ~1.48s, got ${silence}`);
});

test('detectLeadingSilenceSeconds returns 0 for completely silent or immediate-start buffers', () => {
  const sr = 16000;
  assert.equal(detectLeadingSilenceSeconds(new Float32Array(sr), sr), 0);
  const immediate = createBufferWithLeadingSilence(sr, 0, 1.0, 0.3);
  assert.equal(detectLeadingSilenceSeconds(immediate, sr), 0);
});

test('resolveTakeSyncContext isolates take analysis/LRC and computes deltaOffsetMs from leadingSilenceSec', () => {
  const baseSong: Pick<Song, 'audioTakes' | 'primaryAudioTakeId' | 'audioAnalysis' | 'lrc' | 'takeSyncMap'> = {
    primaryAudioTakeId: 'take-1',
    audioTakes: [
      { id: 'take-1', label: 'Principal', createdAt: '2026-01-01T00:00:00Z', leadingSilenceSec: 0.4 },
      { id: 'take-2', label: 'Banda', createdAt: '2026-01-02T00:00:00Z', leadingSilenceSec: 2.1 },
      { id: 'take-3', label: 'Directo', createdAt: '2026-01-03T00:00:00Z' }
    ],
    lrc: '[00:05.00] Verso principal',
    audioAnalysis: {
      analyzedAt: '2026-01-01T00:00:00Z',
      tempo: 100,
      key: 'Am',
      leadingSilenceSec: 0.4,
      sourceTakeId: 'take-1'
    },
    takeSyncMap: {
      'take-3': {
        lrc: '[00:08.00] Verso en directo',
        audioAnalysis: { analyzedAt: '2026-01-03T00:00:00Z', tempo: 112, key: 'Bm', sourceTakeId: 'take-3' }
      }
    }
  };

  const t1 = resolveTakeSyncContext(baseSong, 'take-1');
  assert.equal(t1.isPrimaryTake, true);
  assert.equal(t1.deltaOffsetMs, 0);
  assert.equal(t1.effectiveAnalysis?.tempo, 100);
  assert.equal(t1.effectiveLrc, '[00:05.00] Verso principal');

  const t2 = resolveTakeSyncContext(baseSong, 'take-2');
  assert.equal(t2.isPrimaryTake, false);
  assert.equal(t2.hasTakeSpecificLrc, false);
  assert.equal(t2.deltaOffsetMs, 1700);
  assert.equal(t2.effectiveLrc, '[00:05.00] Verso principal');

  const t3 = resolveTakeSyncContext(baseSong, 'take-3');
  assert.equal(t3.isPrimaryTake, false);
  assert.equal(t3.hasTakeSpecificLrc, true);
  assert.equal(t3.hasTakeSpecificAnalysis, true);
  assert.equal(t3.deltaOffsetMs, 0);
  assert.equal(t3.effectiveAnalysis?.tempo, 112);
  assert.equal(t3.effectiveLrc, '[00:08.00] Verso en directo');
});

test('upsertTakeSyncEntry preserves sibling takes and merges fields immutably', () => {
  const initial = { 'take-1': { lrc: '[00:01.00] Uno', leadingSilenceSec: 0.2 } };
  const updated = upsertTakeSyncEntry(initial, 'take-2', { offsetMs: 1200 });
  assert.deepEqual(updated, {
    'take-1': { lrc: '[00:01.00] Uno', leadingSilenceSec: 0.2 },
    'take-2': { offsetMs: 1200 }
  });
  assert.equal(initial['take-2' as keyof typeof initial], undefined);
});

test('shiftSyncedLinesByOffset shifts timestamps safely and ignores tiny offsets', () => {
  const lines = [
    { id: '1', time: 1.0, text: 'Primera' },
    { id: '2', time: 5.5, text: 'Segunda' }
  ];
  assert.equal(shiftSyncedLinesByOffset(lines, 10), lines);
  assert.deepEqual(
    shiftSyncedLinesByOffset(lines, 1500).map(l => l.time),
    [2.5, 7.0]
  );
  assert.deepEqual(
    shiftSyncedLinesByOffset(lines, -2000).map(l => l.time),
    [0, 3.5]
  );
});

test('takeSyncMap and sourceTakeId round-trip cleanly through markdown and catalog sanitizer', () => {
  const song: Song = {
    id: 'test-multitake',
    title: 'Test Multitake',
    status: 'draft',
    year: 2026,
    genre: 'Acústica',
    key: 'G',
    lyrics: '[G] Hola mundo',
    primaryAudioTakeId: 'take-a',
    audioTakes: [
      { id: 'take-a', label: 'Demo A', leadingSilenceSec: 0.5, createdAt: '2026-01-01T00:00:00Z' },
      { id: 'take-b', label: 'Demo B', leadingSilenceSec: 1.8, createdAt: '2026-01-02T00:00:00Z' }
    ],
    takeSyncMap: {
      'take-a': { leadingSilenceSec: 0.5, offsetMs: 0 },
      'take-b': { lrc: '[00:03.20] Hola B', offsetMs: 1300 }
    },
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z'
  };

  const md = songToMarkdown(song);
  const parsed = markdownToSong(md, song.id);
  assert.deepEqual(parsed.takeSyncMap, song.takeSyncMap);
  assert.equal(parsed.audioTakes?.[1]?.leadingSilenceSec, 1.8);

  const sanitized = sanitizeRemoteSong(parsed as unknown as Record<string, unknown>);
  assert.ok(sanitized);
  assert.deepEqual(sanitized?.takeSyncMap, song.takeSyncMap);
});
