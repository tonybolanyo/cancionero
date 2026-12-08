import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatDurationSeconds,
  parseDurationToSeconds,
  resolveSongListMetadata
} from '../src/utils/songListMetadata';
import { filterSongsList } from '../src/hooks/useSongCatalog';
import { Song } from '../src/types/song';
import { Album } from '../src/types/album';

const readSrc = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

const SAMPLE_ALBUMS: Album[] = [
  {
    id: 'es-por-los-jajas',
    title: 'Es por los jajas',
    artist: 'Tony Bolaño',
    tracks: [
      {
        id: 't-1',
        songId: 'fulgencio-sabe-lo-que-has-hecho',
        title: 'Fulgencio (sabe lo que has hecho)',
        order: 1,
        duration: ''
      },
      {
        id: 't-8',
        songId: 'un-ganglio-en-galia',
        title: 'Un ganglio en Galia',
        order: 8
      }
    ]
  },
  {
    id: 'cartas-sin-sello',
    title: 'Cartas sin sello',
    artist: 'Tony Bolaño',
    tracks: [
      {
        id: 't-c1',
        songId: 'me-quedo',
        title: 'Me quedo',
        order: 1,
        duration: '3:10'
      },
      {
        id: 't-c12',
        songId: 'algo-quiere-salir',
        title: 'Algo quiere salir',
        order: 12,
        duration: ''
      }
    ]
  },
  {
    id: 'sesiones-acusticas-ineditas',
    title: 'Sesiones Acústicas & Inéditas',
    artist: 'Tony Bolaño',
    tracks: [
      {
        id: 't-s1',
        songId: 'algo-quiere-salir',
        title: 'Algo quiere salir',
        order: 1,
        duration: '3:12'
      }
    ]
  }
];

const baseSong = (overrides: Partial<Song>): Song => ({
  id: 'song-id',
  title: 'Canción de prueba',
  status: 'published',
  year: 2025,
  genre: 'Cantautor',
  key: 'G',
  lyrics: 'Verso de prueba',
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
  ...overrides
});

describe('Song list metadata resolution (album, track position & duration)', () => {
  it('formats and parses duration strings accurately', () => {
    assert.equal(formatDurationSeconds(170), '2:50');
    assert.equal(formatDurationSeconds(169.96), '2:50');
    assert.equal(formatDurationSeconds(3661), '1:01:01');
    assert.equal(formatDurationSeconds(0), undefined);
    assert.equal(formatDurationSeconds(undefined), undefined);

    assert.equal(parseDurationToSeconds('3:10'), 190);
    assert.equal(parseDurationToSeconds('1:01:01'), 3661);
    assert.equal(parseDurationToSeconds(''), undefined);
    assert.equal(parseDurationToSeconds('invalid'), undefined);
  });

  it('resolves track position from album tracklist and duration from audioAnalysis when song lacks them', () => {
    const song = baseSong({
      id: 'un-ganglio-en-galia',
      title: 'Un ganglio en Galia',
      albumId: 'es-por-los-jajas',
      albumTitle: 'Es por los jajas',
      audioAnalysis: {
        analyzedAt: '2026-12-08T14:50:48.946Z',
        durationSeconds: 169.96
      }
    });

    const meta = resolveSongListMetadata(song, SAMPLE_ALBUMS);
    assert.equal(meta.albumId, 'es-por-los-jajas');
    assert.equal(meta.albumTitle, 'Es por los jajas');
    assert.equal(meta.trackNumber, 8);
    assert.equal(meta.duration, '2:50');
    assert.equal(meta.durationSeconds, 170);
  });

  it('prioritizes song.albumId when a song appears in multiple albums and falls back to track duration', () => {
    const song = baseSong({
      id: 'algo-quiere-salir',
      title: 'Algo quiere salir',
      albumId: 'cartas-sin-sello',
      albumTitle: 'Cartas sin sello',
      trackNumber: 12
    });

    const meta = resolveSongListMetadata(song, SAMPLE_ALBUMS);
    assert.equal(meta.albumId, 'cartas-sin-sello');
    assert.equal(meta.albumTitle, 'Cartas sin sello');
    assert.equal(meta.trackNumber, 12);
    assert.equal(meta.duration, '3:12');
    assert.equal(meta.durationSeconds, 192);
  });

  it('resolves album membership by track songId even if song.albumId is omitted', () => {
    const song = baseSong({
      id: 'me-quedo',
      title: 'Me quedo'
    });

    const meta = resolveSongListMetadata(song, SAMPLE_ALBUMS);
    assert.equal(meta.albumId, 'cartas-sin-sello');
    assert.equal(meta.albumTitle, 'Cartas sin sello');
    assert.equal(meta.trackNumber, 1);
    assert.equal(meta.duration, '3:10');
    assert.equal(meta.durationSeconds, 190);
  });

  it('resolves duration from primary audioTake when song.duration and audioAnalysis are absent', () => {
    const song = baseSong({
      id: 'demo-song',
      primaryAudioTakeId: 'take-2',
      audioTakes: [
        { id: 'take-1', label: 'Voz', durationSeconds: 95, createdAt: '2025-01-01T00:00:00Z' },
        { id: 'take-2', label: 'Principal', durationSeconds: 205, createdAt: '2025-01-02T00:00:00Z' }
      ]
    });

    const meta = resolveSongListMetadata(song, SAMPLE_ALBUMS);
    assert.equal(meta.albumTitle, undefined);
    assert.equal(meta.trackNumber, undefined);
    assert.equal(meta.duration, '3:25');
    assert.equal(meta.durationSeconds, 205);
  });

  it('supports searching songs by album title in filterSongsList', () => {
    const songs: Song[] = [
      baseSong({ id: 'me-quedo', title: 'Me quedo' }),
      baseSong({ id: 'sin-album', title: 'Suelta', genre: 'Folk' })
    ];

    const matches = filterSongsList(songs, true, {
      searchQuery: 'cartas sin sello',
      statusFilter: 'all',
      platformFilter: 'all',
      keyFilter: 'all',
      tagFilter: 'all',
      albums: SAMPLE_ALBUMS
    });

    assert.deepEqual(matches.map((s) => s.id), ['me-quedo']);
  });

  it('wires album, track position, and duration across CatalogPage and all three song list views', () => {
    const catalogSrc = readSrc('src/pages/CatalogPage.tsx');
    assert.ok(catalogSrc.includes('albums={albums}'));
    assert.ok(catalogSrc.includes('onSelectAlbum={onSelectAlbum}'));

    for (const relPath of [
      'src/components/SongCard.tsx',
      'src/components/SongExpandedRow.tsx',
      'src/components/SongCompactView.tsx'
    ]) {
      const src = readSrc(relPath);
      assert.ok(src.includes('resolveSongListMetadata'), `${relPath} should use resolveSongListMetadata`);
      assert.ok(src.includes('albumTitle'), `${relPath} should display albumTitle`);
      assert.ok(src.includes('trackNumber'), `${relPath} should display trackNumber`);
      assert.ok(src.includes('duration'), `${relPath} should display duration`);
    }
  });
});
