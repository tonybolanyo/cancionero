import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Song } from '../src/types/song';
import { Album } from '../src/types/album';
import {
  buildAlbumTracksFromSongs,
  assignSongsToAlbum,
  unlinkSongFromAlbum,
  syncAlbumsWithSavedSong
} from '../src/utils/albumDuration';

function makeSong(overrides: Partial<Song> & { id: string; title: string }): Song {
  return {
    status: 'published',
    year: 2025,
    genre: 'Canción de Autor',
    key: 'Am',
    tempo: 90,
    tags: [],
    lyrics: 'Verso de prueba',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    ...overrides
  };
}

describe('Batch album addition & from-song album assignment', () => {
  describe('buildAlbumTracksFromSongs', () => {
    it('appends multiple songs sequentially, skips duplicates, and resolves durations', () => {
      const s1 = makeSong({ id: 'uno', title: 'Uno', duration: '03:10' });
      const s2 = makeSong({ id: 'dos', title: 'Dos', spotifyDuration: '04:05' });
      const s3 = makeSong({ id: 'tres', title: 'Tres', soundcloudDuration: '02:55' });

      const targetAlbum: Album = {
        id: 'disco-1',
        title: 'Disco Uno',
        tracks: [{ id: 'tr-1', songId: 'uno', title: 'Uno', order: 1, duration: '03:10' }]
      };

      const nextTracks = buildAlbumTracksFromSongs(
        targetAlbum.tracks || [],
        [s1, s2, s3],
        targetAlbum
      );

      assert.equal(nextTracks.length, 3);
      assert.deepEqual(
        nextTracks.map((t) => ({ songId: t.songId, order: t.order })),
        [
          { songId: 'uno', order: 1 },
          { songId: 'dos', order: 2 },
          { songId: 'tres', order: 3 }
        ]
      );
      assert.equal(nextTracks[1].duration, '4:05');
      assert.equal(nextTracks[1].spotifyDuration, '4:05');
      assert.equal(nextTracks[2].duration, '2:55');
      assert.equal(nextTracks[2].soundcloudDuration, '2:55');
    });
  });

  describe('assignSongsToAlbum', () => {
    it('assigns a batch of songs to a target album and moves tracks cleanly out of source albums', () => {
      const s1 = makeSong({
        id: 's1',
        title: 'Canción 1',
        albumId: 'alb-a',
        albumTitle: 'Álbum A',
        trackNumber: 1,
        duration: '03:00'
      });
      const s2 = makeSong({
        id: 's2',
        title: 'Canción 2',
        albumId: 'alb-a',
        albumTitle: 'Álbum A',
        trackNumber: 2,
        duration: '03:30'
      });
      const s3 = makeSong({
        id: 's3',
        title: 'Canción 3',
        duration: '04:00'
      });

      const albA: Album = {
        id: 'alb-a',
        title: 'Álbum A',
        tracks: [
          { id: 't1', songId: 's1', title: 'Canción 1', order: 1, duration: '03:00' },
          { id: 't2', songId: 's2', title: 'Canción 2', order: 2, duration: '03:30' }
        ]
      };
      const albB: Album = {
        id: 'alb-b',
        title: 'Álbum B',
        tracks: []
      };

      const result = assignSongsToAlbum({
        albums: [albA, albB],
        songs: [s1, s2, s3],
        targetAlbumId: 'alb-b',
        songsToAssign: [s1, s3]
      });

      assert.equal(result.addedCount, 2);
      assert.equal(result.movedCount, 1);

      const updatedA = result.albums.find((a) => a.id === 'alb-a')!;
      const updatedB = result.albums.find((a) => a.id === 'alb-b')!;

      // s1 removed from A, s2 re-indexed to track 1
      assert.equal(updatedA.tracks?.length, 1);
      assert.equal(updatedA.tracks?.[0].songId, 's2');
      assert.equal(updatedA.tracks?.[0].order, 1);

      // B has s1 (#1) and s3 (#2)
      assert.deepEqual(
        updatedB.tracks?.map((t) => ({ songId: t.songId, order: t.order })),
        [
          { songId: 's1', order: 1 },
          { songId: 's3', order: 2 }
        ]
      );

      const song1After = result.songs.find((s) => s.id === 's1')!;
      const song2After = result.songs.find((s) => s.id === 's2')!;
      const song3After = result.songs.find((s) => s.id === 's3')!;

      assert.equal(song1After.albumId, 'alb-b');
      assert.equal(song1After.albumTitle, 'Álbum B');
      assert.equal(song1After.trackNumber, 1);
      assert.equal(song2After.trackNumber, 1);
      assert.equal(song3After.albumId, 'alb-b');
      assert.equal(song3After.trackNumber, 2);
    });

    it('repositions a single song at a custom trackNumber and updates shifted songs', () => {
      const s1 = makeSong({ id: 's1', title: 'Primera', albumId: 'alb-1', albumTitle: 'Disco', trackNumber: 1 });
      const s2 = makeSong({ id: 's2', title: 'Segunda', albumId: 'alb-1', albumTitle: 'Disco', trackNumber: 2 });
      const s3 = makeSong({ id: 's3', title: 'Nueva' });

      const album: Album = {
        id: 'alb-1',
        title: 'Disco',
        tracks: [
          { id: 't1', songId: 's1', title: 'Primera', order: 1 },
          { id: 't2', songId: 's2', title: 'Segunda', order: 2 }
        ]
      };

      const res = assignSongsToAlbum({
        albums: [album],
        songs: [s1, s2, s3],
        targetAlbumId: 'alb-1',
        songsToAssign: [s3],
        trackNumber: 1
      });

      assert.deepEqual(
        res.targetAlbum?.tracks?.map((t) => ({ songId: t.songId, order: t.order })),
        [
          { songId: 's3', order: 1 },
          { songId: 's1', order: 2 },
          { songId: 's2', order: 3 }
        ]
      );
      assert.equal(res.songs.find((s) => s.id === 's3')?.trackNumber, 1);
      assert.equal(res.songs.find((s) => s.id === 's1')?.trackNumber, 2);
      assert.equal(res.songs.find((s) => s.id === 's2')?.trackNumber, 3);
    });
  });

  describe('unlinkSongFromAlbum & syncAlbumsWithSavedSong', () => {
    it('unlinks a song from its album, clears song album fields, and re-indexes remaining tracks', () => {
      const s1 = makeSong({ id: 's1', title: 'Uno', albumId: 'alb-1', albumTitle: 'Disco', trackNumber: 1 });
      const s2 = makeSong({ id: 's2', title: 'Dos', albumId: 'alb-1', albumTitle: 'Disco', trackNumber: 2 });

      const album: Album = {
        id: 'alb-1',
        title: 'Disco',
        tracks: [
          { id: 't1', songId: 's1', title: 'Uno', order: 1 },
          { id: 't2', songId: 's2', title: 'Dos', order: 2 }
        ]
      };

      const res = unlinkSongFromAlbum([album], [s1, s2], 's1', 'alb-1');

      assert.equal(res.albums[0].tracks?.length, 1);
      assert.equal(res.albums[0].tracks?.[0].songId, 's2');
      assert.equal(res.albums[0].tracks?.[0].order, 1);

      const s1After = res.songs.find((s) => s.id === 's1')!;
      const s2After = res.songs.find((s) => s.id === 's2')!;
      assert.equal(s1After.albumId, undefined);
      assert.equal(s1After.albumTitle, undefined);
      assert.equal(s1After.trackNumber, undefined);
      assert.equal(s2After.trackNumber, 1);
    });

    it('repositions track when syncAlbumsWithSavedSong receives an updated trackNumber', () => {
      const prevSong = makeSong({
        id: 's2',
        title: 'Dos',
        albumId: 'alb-1',
        albumTitle: 'Disco',
        trackNumber: 2
      });
      const savedSong = makeSong({
        id: 's2',
        title: 'Dos',
        albumId: 'alb-1',
        albumTitle: 'Disco',
        trackNumber: 1
      });

      const album: Album = {
        id: 'alb-1',
        title: 'Disco',
        tracks: [
          { id: 't1', songId: 's1', title: 'Uno', order: 1 },
          { id: 't2', songId: 's2', title: 'Dos', order: 2 }
        ]
      };

      const syncRes = syncAlbumsWithSavedSong([album], savedSong, prevSong);
      assert.equal(syncRes.changed, true);
      assert.deepEqual(
        syncRes.albums[0].tracks?.map((t) => ({ songId: t.songId, order: t.order })),
        [
          { songId: 's2', order: 1 },
          { songId: 's1', order: 2 }
        ]
      );
    });
  });

  describe('UI wiring for batch addition, 1-by-1 compatibility, and from-song assignment', () => {
    const readSrc = (relPath: string) =>
      fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

    it('preserves 1-by-1 controls and adds batch song selector to AlbumEditorPage and AlbumDetailPage', () => {
      const albumEditor = readSrc('src/pages/AlbumEditorPage.tsx');
      assert.ok(albumEditor.includes('Añadir del catálogo'), '1-by-1 catalog selector should remain');
      assert.ok(albumEditor.includes('Añadir varias en lote'), 'Batch add trigger must be present');
      assert.ok(albumEditor.includes('BatchAddSongsToAlbumModal'), 'Batch modal must be wired');

      const albumDetail = readSrc('src/pages/AlbumDetailPage.tsx');
      assert.ok(albumDetail.includes('Añadir en lote'), 'Album detail header should allow batch addition');
      assert.ok(albumDetail.includes('BatchAddSongsToAlbumModal'));
    });

    it('exposes direct album assignment from SongDetailPage and catalog views (card, expanded, compact)', () => {
      const songDetail = readSrc('src/pages/SongDetailPage.tsx');
      assert.ok(songDetail.includes('onAssignToAlbum'));
      assert.ok(songDetail.includes('Añadir a un disco'));
      assert.ok(songDetail.includes('Cambiar disco'));

      for (const componentPath of [
        'src/components/SongCard.tsx',
        'src/components/SongExpandedRow.tsx',
        'src/components/SongCompactView.tsx'
      ]) {
        const src = readSrc(componentPath);
        assert.ok(src.includes('onAssignToAlbum'), `${componentPath} should accept onAssignToAlbum`);
        assert.ok(src.includes('selectionMode'), `${componentPath} should support batch selectionMode`);
      }

      const catalog = readSrc('src/pages/CatalogPage.tsx');
      assert.ok(catalog.includes('Selección en lote'));
      assert.ok(catalog.includes('Agregar a un disco...'));
      assert.ok(catalog.includes('onBatchAssignToAlbum'));

      const appModals = readSrc('src/components/modals/AppModals.tsx');
      assert.ok(appModals.includes('AssignSongsToAlbumModal'));
      const appRouter = readSrc('src/components/routing/AppRouter.tsx');
      assert.ok(appRouter.includes('onBatchAddSongsToAlbum'));
      assert.ok(appRouter.includes('onAssignSongToAlbum'));
      assert.ok(appRouter.includes('onBatchAssignToAlbum'));
    });
  });
});
