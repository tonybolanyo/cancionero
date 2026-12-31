import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const storageMap = new Map<string, string>();
if (typeof globalThis.localStorage === 'undefined') {
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => { storageMap.set(key, String(value)); },
      removeItem: (key: string) => { storageMap.delete(key); },
      clear: () => { storageMap.clear(); },
      key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
      get length() { return storageMap.size; }
    },
    writable: true,
    configurable: true
  });
}

import { computePendingPushQueue } from '../src/utils/offlineQueue';
import { StorageService } from '../src/services/storageService';
import {
  getSongAudioTakes,
  syncSongPrimaryAudioFields,
  songToMarkdown,
  markdownToSong
} from '../src/utils/markdownParser';
import { parsePathToRoute, routeToPath } from '../src/context/NavigationContext';
import { Song } from '../src/types/song';

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

const existsRepoFile = (relPath: string) =>
  fs.existsSync(path.resolve(process.cwd(), relPath));

describe('FUNC-03: PWA Offline Readiness & Pending GitHub Push Queue', () => {
  beforeEach(async () => {
    localStorage.clear();
    await StorageService.resetForTesting(true);
  });

  it('computePendingPushQueue summarizes uncommitted files and unpushed commits accurately', () => {
    const clean = computePendingPushQueue(
      { modified: [], created: [], deleted: [], isClean: true },
      0
    );
    assert.deepEqual(clean, {
      uncommittedFilesCount: 0,
      unpushedCommitsCount: 0,
      totalPendingCount: 0,
      hasPendingPush: false
    });

    const dirty = computePendingPushQueue(
      {
        modified: ['agua-que-no-se-puede-evitar'],
        created: ['nueva-idea'],
        deleted: [],
        isClean: false
      },
      2
    );
    assert.deepEqual(dirty, {
      uncommittedFilesCount: 2,
      unpushedCommitsCount: 2,
      totalPendingCount: 4,
      hasPendingPush: true
    });
  });

  it('StorageService.getUnpushedCommitsCount ignores seeded initial commits before first push', () => {
    // Seeded initial commits should not report false pending pushes
    assert.equal(StorageService.getUnpushedCommitsCount(), 0);

    const baseCommits = StorageService.getCommits();
    StorageService.saveCommits([
      {
        hash: 'abc1234',
        message: 'feat: nuevo tema offline',
        author: 'Tony',
        timestamp: new Date().toISOString(),
        filesChanged: ['songs/tema-ensayo-offline.md'],
        snapshot: {}
      },
      ...baseCommits
    ]);
    assert.equal(StorageService.getUnpushedCommitsCount(), 1);
  });

  it('configures VitePWA with Cache-First dictionaries/WASM, Network-First catalog/API, and PWA icons', () => {
    const viteSrc = readRepoFile('vite.config.ts');
    assert.ok(viteSrc.includes('VitePWA('));
    assert.ok(viteSrc.includes("handler: 'CacheFirst'"));
    assert.ok(viteSrc.includes("handler: 'NetworkFirst'"));
    assert.ok(viteSrc.includes('essentia-wasm'));
    assert.ok(viteSrc.includes('catalog\\.public|albums|setlists'));
    assert.ok(!viteSrc.includes('catalog\\.public|catalog|albums|setlists'));
    assert.ok(!viteSrc.includes("urlPattern: /\\/api\\/.*/i"));

    assert.ok(existsRepoFile('public/icon.svg'));
    assert.ok(existsRepoFile('public/pwa-192x192.png'));
    assert.ok(existsRepoFile('public/pwa-512x512.png'));
    assert.ok(existsRepoFile('public/pwa-maskable-512x512.png'));
    assert.ok(existsRepoFile('public/apple-touch-icon.png'));
  });

  it('defaults base path to / outside GitHub Actions and disables dev/iframe Service Worker registration', () => {
    const viteSrc = readRepoFile('vite.config.ts');
    const serverSrc = readRepoFile('server.ts');
    const swSrc = readRepoFile('src/pwa/registerSw.ts');

    assert.ok(viteSrc.includes("process.env.GITHUB_ACTIONS === 'true' || process.env.WORKERS_CI === '1'"));
    assert.ok(viteSrc.includes("'/cancionero/'"));
    assert.ok(serverSrc.includes("process.env.GITHUB_ACTIONS === 'true' ? '/cancionero/' : '/'"));
    assert.ok(viteSrc.includes('enabled: false'));
    assert.ok(swSrc.includes('import.meta.env.DEV'));
    assert.ok(swSrc.includes('window.self !== window.top'));
  });
});

describe('FUNC-04: Multi-Take Audio & Local Blob Persistence Helpers', () => {
  it('getSongAudioTakes synthesizes a take from legacy fields and preserves multi-take arrays', () => {
    const legacySong: Partial<Song> = {
      id: 'legacy',
      driveFileId: 'drive-123',
      driveFileName: 'Maqueta_Voz_Guitarra.mp3',
      isPrivateDemo: true
    };
    const synthesized = getSongAudioTakes(legacySong);
    assert.equal(synthesized.length, 1);
    assert.equal(synthesized[0].driveFileId, 'drive-123');
    assert.equal(synthesized[0].label, 'Maqueta Voz Guitarra');

    const multiSong: Partial<Song> = {
      id: 'multi',
      primaryAudioTakeId: 'take-band',
      audioTakes: [
        {
          id: 'take-acoustic',
          label: 'Acústica local',
          category: 'Acústica',
          localBlobKey: 'take_multi_acoustic',
          createdAt: '2026-01-01T00:00:00Z'
        },
        {
          id: 'take-band',
          label: 'Ensayo banda',
          category: 'Ensayo',
          driveFileId: 'drive-band-99',
          createdAt: '2026-01-02T00:00:00Z'
        }
      ]
    };
    const list = getSongAudioTakes(multiSong);
    assert.equal(list.length, 2);
    const synced = syncSongPrimaryAudioFields(list, multiSong.primaryAudioTakeId);
    assert.equal(synced.primaryAudioTakeId, 'take-band');
    assert.equal(synced.driveFileId, 'drive-band-99');
  });

  it('songToMarkdown and markdownToSong round-trip multiple labeled AudioTakes while stripping blob: URLs', () => {
    const original: Song = {
      id: 'cancion-multipista',
      title: 'Canción Multipista',
      status: 'draft',
      year: 2026,
      genre: 'Cantautor',
      key: 'G',
      lyrics: '## Estrofa\n[G] Grabado en dos tomas',
      primaryAudioTakeId: 't2',
      audioTakes: [
        {
          id: 't1',
          label: 'Voz y guitarra',
          category: 'Voz y guitarra',
          localBlobKey: 'take_1',
          audioUrl: 'blob:https://tonygb.com/expired-blob',
          durationSeconds: 124.5,
          createdAt: '2026-05-01T10:00:00Z'
        },
        {
          id: 't2',
          label: 'Directo acústico',
          category: 'Directo',
          driveFileId: 'drv-directo-2',
          driveFileName: 'directo.mp3',
          createdAt: '2026-05-02T11:00:00Z'
        }
      ],
      createdAt: '2026-05-01T10:00:00Z',
      updatedAt: '2026-05-02T11:00:00Z'
    };

    const md = songToMarkdown(original);
    assert.equal(md.includes('blob:https://tonygb.com/expired-blob'), false);

    const parsed = markdownToSong(md, original.id);
    assert.equal(parsed.primaryAudioTakeId, 't2');
    assert.ok(Array.isArray(parsed.audioTakes));
    assert.equal(parsed.audioTakes?.length, 2);
    assert.equal(parsed.audioTakes?.[0].localBlobKey, 'take_1');
    assert.equal(parsed.audioTakes?.[0].audioUrl, undefined);
    assert.equal(parsed.audioTakes?.[1].driveFileId, 'drv-directo-2');
  });
});

describe('FUNC-05: Clean URLs, Pre-rendering Setup & Repository Consolidation', () => {
  it('parsePathToRoute and routeToPath handle base paths, trailing slashes, and legacy hashes', () => {
    assert.deepEqual(
      parsePathToRoute('/cancionero/cancion/el-anden-de-los-invisibles/', '/cancionero/'),
      { name: 'song-detail', songId: 'el-anden-de-los-invisibles' }
    );
    assert.deepEqual(
      parsePathToRoute('#/cancion/el-anden-de-los-invisibles', '/cancionero/'),
      { name: 'song-detail', songId: 'el-anden-de-los-invisibles' }
    );
    assert.equal(
      routeToPath({ name: 'song-detail', songId: 'el-anden-de-los-invisibles' }, '/cancionero/'),
      '/cancionero/cancion/el-anden-de-los-invisibles'
    );
    assert.equal(
      routeToPath({ name: 'chord-dictionary' }, '/cancionero/'),
      '/cancionero/diccionario-acordes'
    );
  });

  it('consolidates catalog source, removes duplicate lock/metadata files, and archives historical root docs', () => {
    const initialSongsSrc = readRepoFile('src/data/initialSongs.ts');
    assert.ok(initialSongsSrc.includes("from '../../catalog.json'"));
    assert.equal(existsRepoFile('src/data/bundledSongs.json'), false);
    assert.ok(readRepoFile('.gitignore').includes('bun.lock'));
    assert.equal(existsRepoFile('metadatos.json'), false);
    assert.ok(existsRepoFile('metadata.json'));
    assert.ok(existsRepoFile('package-lock.json'));
    assert.ok(existsRepoFile('public/404.html'));
    assert.ok(existsRepoFile('scripts/prerender-seo.mjs'));
    assert.ok(existsRepoFile('docs/archive/IMPLEMENTATION_SUMMARY.md'));
    assert.equal(existsRepoFile('IMPLEMENTATION_SUMMARY.md'), false);
    assert.ok(existsRepoFile('README.md'));
    assert.ok(existsRepoFile('CHANGELOG.md'));
  });
});
