import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const testStorageMap = new Map<string, string>();
if (typeof globalThis.localStorage === 'undefined') {
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => testStorageMap.get(key) ?? null,
      setItem: (key: string, value: string) => {
        testStorageMap.set(key, String(value));
      },
      removeItem: (key: string) => {
        testStorageMap.delete(key);
      },
      clear: () => {
        testStorageMap.clear();
      },
      key: (index: number) => Array.from(testStorageMap.keys())[index] ?? null,
      get length() {
        return testStorageMap.size;
      }
    },
    writable: true,
    configurable: true
  });
}

import {
  resolveTrackDuration,
  resolveAlbumDuration,
  formatAlbumTotalDurationLabel,
  syncAlbumsWithSavedSong
} from '../src/utils/albumDuration';
import {
  fetchSpotifyTrackDetails,
  formatDurationMs
} from '../src/lib/server/spotifyAlbum';
import {
  normalizeSoundCloudResourceUrl,
  parseIso8601DurationToMs,
  parseSoundCloudHtml
} from '../src/lib/server/soundcloudMetadata';
import {
  clearStreamingDurationCacheForTesting,
  resolveStreamingDurationsBatch
} from '../src/lib/server/streamingDurations';
import { StorageService } from '../src/services/storageService';
import { Song } from '../src/types/song';
import { Album } from '../src/types/album';

function makeSong(overrides: Partial<Song>): Song {
  return {
    id: overrides.id || 'song-test',
    title: overrides.title || 'Canción Test',
    status: 'published',
    year: 2026,
    genre: 'Canción de Autor',
    key: 'Am',
    lyrics: '## Estrofa 1\n[Am]Prueba',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

test('resolveTrackDuration enforces strict priority: Spotify > SoundCloud > Uploaded audio > Manual', () => {
  const album: Album = {
    id: 'album-prio',
    title: 'Álbum Prioridad',
    spotifyUrl: 'https://open.spotify.com/album/2OxjqlugoDnXgt3EbAdmRk',
    soundcloudUrl: 'https://soundcloud.com/tony-bolano/sets/album-prio',
    tracks: [
      {
        id: 't1',
        songId: 's1',
        title: 'Tema Completo',
        order: 1,
        duration: '2:00',
        audioDuration: '2:30',
        soundcloudDuration: '3:00',
        spotifyDuration: '3:30'
      }
    ]
  };

  const song = makeSong({
    id: 's1',
    title: 'Tema Completo',
    spotifyUrl: 'https://open.spotify.com/track/1234567890abcd',
    soundcloudUrl: 'https://soundcloud.com/tony-bolano/tema-completo',
    audioTakes: [{ id: 'take1', label: 'Master', category: 'Master', durationSeconds: 170 }],
    audioAnalysis: { durationSeconds: 165, analyzedAt: '2026-01-01T00:00:00.000Z' },
    duration: '2:10'
  });

  // 1. Live Spotify wins over SoundCloud, audio, and manual
  const liveSpotify = resolveTrackDuration(album.tracks[0], song, album, {
    streamingLookup: {
      spotifyTracks: {
        '1234567890abcd': {
          id: '1234567890abcd',
          title: 'Tema Completo',
          durationMs: 225_000,
          duration: '3:45',
          spotifyUrl: song.spotifyUrl
        }
      },
      soundcloud: {
        'https://soundcloud.com/tony-bolano/tema-completo': {
          kind: 'track',
          url: 'https://soundcloud.com/tony-bolano/tema-completo',
          totalDurationMs: 185_000,
          totalDuration: '3:05',
          tracks: []
        }
      }
    }
  });
  assert.equal(liveSpotify.source, 'spotify');
  assert.equal(liveSpotify.durationSeconds, 225);
  assert.equal(liveSpotify.duration, '3:45');

  // 2. Without Spotify, SoundCloud wins over uploaded audio & manual
  const withoutSpotifyAlbum: Album = {
    ...album,
    spotifyUrl: undefined,
    tracks: [{ ...album.tracks[0], spotifyDuration: undefined }]
  };
  const liveSoundcloud = resolveTrackDuration(
    withoutSpotifyAlbum.tracks[0],
    { ...song, spotifyUrl: undefined },
    withoutSpotifyAlbum,
    {
      streamingLookup: {
        soundcloud: {
          'https://soundcloud.com/tony-bolano/tema-completo': {
            kind: 'track',
            url: 'https://soundcloud.com/tony-bolano/tema-completo',
            totalDurationMs: 192_000,
            totalDuration: '3:12',
            tracks: []
          }
        }
      }
    }
  );
  assert.equal(liveSoundcloud.source, 'soundcloud');
  assert.equal(liveSoundcloud.durationSeconds, 192);
  assert.equal(liveSoundcloud.duration, '3:12');

  // 3. Without Spotify & SoundCloud, uploaded audio wins over manual song/track durations
  const audioFallbackAlbum: Album = {
    id: 'album-audio',
    title: 'Solo Audio',
    tracks: [{ id: 't1', songId: 's1', title: 'Tema Completo', order: 1, duration: '2:00' }]
  };
  const uploadedAudioOnly = resolveTrackDuration(
    audioFallbackAlbum.tracks[0],
    {
      ...song,
      spotifyUrl: undefined,
      soundcloudUrl: undefined,
      primaryAudioTakeId: 'take1'
    },
    audioFallbackAlbum
  );
  assert.equal(uploadedAudioOnly.source, 'audio');
  assert.equal(uploadedAudioOnly.durationSeconds, 170);
  assert.equal(uploadedAudioOnly.duration, '2:50');

  // 4. Without takes, audioAnalysis fallback is used, then probedAudioDurations, then manual
  const analysisFallback = resolveTrackDuration(
    audioFallbackAlbum.tracks[0],
    {
      ...song,
      spotifyUrl: undefined,
      soundcloudUrl: undefined,
      audioTakes: undefined
    },
    audioFallbackAlbum
  );
  assert.equal(analysisFallback.source, 'audio');
  assert.equal(analysisFallback.durationSeconds, 165);

  const probedFallback = resolveTrackDuration(
    audioFallbackAlbum.tracks[0],
    {
      ...song,
      spotifyUrl: undefined,
      soundcloudUrl: undefined,
      audioTakes: undefined,
      audioAnalysis: undefined
    },
    audioFallbackAlbum,
    { probedAudioDurations: { s1: 155 } }
  );
  assert.equal(probedFallback.source, 'audio');
  assert.equal(probedFallback.durationSeconds, 155);

  const manualFallback = resolveTrackDuration(
    audioFallbackAlbum.tracks[0],
    {
      ...song,
      spotifyUrl: undefined,
      soundcloudUrl: undefined,
      audioTakes: undefined,
      audioAnalysis: undefined
    },
    audioFallbackAlbum
  );
  assert.equal(manualFallback.source, 'manual');
  assert.equal(manualFallback.durationSeconds, 130);
});

test('resolveAlbumDuration sums tracks across mixed Spotify, SoundCloud, and uploaded audio fallbacks and formats >= 1h', () => {
  const songs: Song[] = [
    makeSong({ id: 't1', title: 'Pista Spotify', spotifyUrl: 'https://open.spotify.com/track/aaaaaaaaaa11' }),
    makeSong({ id: 't2', title: 'Pista SoundCloud', soundcloudUrl: 'https://soundcloud.com/tony/pista-sc' }),
    makeSong({
      id: 't3',
      title: 'Pista Audio Subido',
      spotifyUrl: 'https://open.spotify.com/track/unreachable99',
      audioAnalysis: { durationSeconds: 205, analyzedAt: '2026-01-01T00:00:00.000Z' }
    })
  ];

  const album: Album = {
    id: 'mix-album',
    title: 'Álbum Mixto',
    soundcloudUrl: 'https://soundcloud.com', // generic homepage URL -> ignored
    tracks: [
      { id: 'tr1', songId: 't1', title: 'Pista Spotify', order: 1 },
      { id: 'tr2', songId: 't2', title: 'Pista SoundCloud', order: 2 },
      { id: 'tr3', songId: 't3', title: 'Pista Audio Subido', order: 3 }
    ]
  };

  const summary = resolveAlbumDuration(album, songs, {
    streamingLookup: {
      spotifyTracks: {
        aaaaaaaaaa11: {
          id: 'aaaaaaaaaa11',
          title: 'Pista Spotify',
          durationMs: 180_000,
          duration: '3:00'
        }
      },
      soundcloud: {
        'https://soundcloud.com/tony/pista-sc': {
          kind: 'track',
          url: 'https://soundcloud.com/tony/pista-sc',
          totalDurationMs: 240_000,
          totalDuration: '4:00',
          tracks: []
        }
      }
    }
  });

  // 180 + 240 + 205 = 625s = 10 min 25 s
  assert.equal(summary.totalDurationSeconds, 625);
  assert.equal(summary.totalDurationLabel, '10 min 25 s');
  assert.equal(summary.totalDurationClock, '10:25');
  assert.equal(summary.resolvedTracksCount, 3);
  assert.equal(summary.hasSpotifyDurations, true);
  assert.equal(summary.hasSoundcloudDurations, true);
  assert.equal(summary.hasAudioFallbackDurations, true);

  assert.equal(formatAlbumTotalDurationLabel(540), '9 min');
  assert.equal(formatAlbumTotalDurationLabel(3675), '1 h 1 min 15 s');
  assert.equal(formatAlbumTotalDurationLabel(3600), '1 h');
  assert.equal(formatDurationMs(3_675_000), '1:01:15');
});

test('server SoundCloud & Spotify parsers validate URLs safely against SSRF and extract track/playlist durations', async () => {
  assert.equal(normalizeSoundCloudResourceUrl('https://soundcloud.com'), null);
  assert.equal(normalizeSoundCloudResourceUrl('https://soundcloud.com/search?q=tony'), null);
  assert.equal(normalizeSoundCloudResourceUrl('https://soundcloud.com/tony-bolano'), null);
  assert.equal(normalizeSoundCloudResourceUrl('http://127.0.0.1/tony/track'), null);
  assert.equal(normalizeSoundCloudResourceUrl('https://user:pass@soundcloud.com/tony/track'), null);
  assert.equal(
    normalizeSoundCloudResourceUrl('https://www.soundcloud.com/tony/sets/en-directo?utm_source=x'),
    'https://soundcloud.com/tony/sets/en-directo'
  );
  assert.equal(parseIso8601DurationToMs('PT3M45S'), 225_000);
  assert.equal(parseIso8601DurationToMs('PT1H02M05S'), 3_725_000);

  const scPlaylistHtml = `
    <html><head></head><body>
    <script>window.__sc_hydration = [{"hydratable":"playlist","data":{"title":"Directo Acústico","duration":410000,"tracks":[{"title":"Intro","duration":125000,"permalink_url":"https://soundcloud.com/tony/intro"},{"title":"Cierre","full_duration":285000,"permalink_url":"https://soundcloud.com/tony/cierre"}]}}];</script>
    </body></html>
  `;
  const parsedPlaylist = parseSoundCloudHtml(scPlaylistHtml, 'https://soundcloud.com/tony/sets/directo');
  assert.equal(parsedPlaylist?.kind, 'playlist');
  assert.equal(parsedPlaylist?.totalDuration, '6:50');
  assert.equal(parsedPlaylist?.tracks.length, 2);
  assert.equal(parsedPlaylist?.tracks[0].duration, '2:05');
  assert.equal(parsedPlaylist?.tracks[1].duration, '4:45');

  const scMetaFallbackHtml = `
    <html><head>
      <meta property="og:title" content="Canción Demo" />
      <meta itemprop="duration" content="PT4M12S" />
    </head></html>
  `;
  const parsedMeta = parseSoundCloudHtml(scMetaFallbackHtml, 'https://soundcloud.com/tony/cancion-demo');
  assert.equal(parsedMeta?.kind, 'track');
  assert.equal(parsedMeta?.totalDuration, '4:12');

  const spEmbedHtml = `
    <html><body>
      <script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
        props: {
          pageProps: {
            state: {
              data: {
                entity: {
                  name: 'Cinco años y un faro',
                  duration: 194000,
                  artists: [{ name: 'Tony Bolaño' }]
                }
              }
            }
          }
        }
      })}</script>
    </body></html>
  `;
  const trackRes = await fetchSpotifyTrackDetails('5AbCdEfGhIjKlMnOpQrS', {
    fetchImpl: (async () =>
      new Response(spEmbedHtml, {
        status: 200,
        headers: { 'Content-Type': 'text/html' }
      })) as typeof fetch
  });
  assert.equal(trackRes.success, true);
  if (trackRes.success) {
    assert.equal(trackRes.track.duration, '3:14');
    assert.equal(trackRes.track.durationMs, 194_000);
  }

  // Batch resolver caches results and survives network failure on SoundCloud
  clearStreamingDurationCacheForTesting();
  let scCalls = 0;
  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('open.spotify.com/embed/track/')) {
      return new Response(spEmbedHtml, { status: 200 });
    }
    if (url.includes('soundcloud.com/tony/ok')) {
      scCalls += 1;
      return new Response(scMetaFallbackHtml, { status: 200 });
    }
    return new Response('Upstream unavailable', { status: 502 });
  }) as typeof fetch;

  const batch1 = await resolveStreamingDurationsBatch(
    {
      spotifyUrls: ['https://open.spotify.com/track/5AbCdEfGhIjKlMnOpQrS', 'https://evil.example/track/abc123456789'],
      soundcloudUrls: ['https://soundcloud.com/tony/ok', 'https://soundcloud.com', 'https://soundcloud.com/tony/fail']
    },
    { fetchImpl: mockFetch }
  );
  assert.equal(batch1.spotifyTracks['5AbCdEfGhIjKlMnOpQrS']?.duration, '3:14');
  assert.equal(batch1.soundcloud['https://soundcloud.com/tony/ok']?.totalDuration, '4:12');
  assert.equal(batch1.soundcloud['https://soundcloud.com/tony/fail'], undefined);
  assert.equal(scCalls, 1);

  const batch2 = await resolveStreamingDurationsBatch(
    { soundcloudUrls: ['https://soundcloud.com/tony/ok'] },
    { fetchImpl: mockFetch }
  );
  assert.equal(batch2.soundcloud['https://soundcloud.com/tony/ok']?.totalDuration, '4:12');
  assert.equal(scCalls, 1, 'Expected second lookup to use server duration cache');
});

test('real albums.json + catalog.json albums compute durations from Spotify/uploaded audio analyses without regressions', () => {
  const albumsPath = path.resolve(process.cwd(), 'albums.json');
  const catalogPath = path.resolve(process.cwd(), 'catalog.json');
  const albums = JSON.parse(fs.readFileSync(albumsPath, 'utf-8')) as Album[];
  const songs = JSON.parse(fs.readFileSync(catalogPath, 'utf-8')) as Song[];

  for (const id of ['cartas-sin-sello', 'es-por-los-jajas', 'subterraneo', 'el-lugar-al-que-volver']) {
    const album = albums.find((a) => a.id === id);
    assert.ok(album, `Missing album ${id} in albums.json`);
    const summary = resolveAlbumDuration(album, songs);
    assert.ok(
      summary.totalDurationSeconds > 0 && summary.totalDurationLabel,
      `Expected album ${id} to resolve a positive duration`
    );
  }
});

test('syncAlbumsWithSavedSong, StorageService.deleteSong, and StorageService.renameSongFile keep album durations updated', async () => {
  await StorageService.resetForTesting(true);

  const s1 = makeSong({
    id: 'tema-uno',
    title: 'Tema Uno',
    albumId: 'disco-a',
    albumTitle: 'Disco A',
    duration: '3:00'
  });
  const s2 = makeSong({
    id: 'tema-dos',
    title: 'Tema Dos',
    albumId: 'disco-a',
    albumTitle: 'Disco A',
    audioTakes: [{ id: 'tk2', label: 'Audio', category: 'Demo', durationSeconds: 150 }]
  });
  const s3 = makeSong({
    id: 'tema-tres',
    title: 'Tema Tres',
    duration: '4:00'
  });

  const discoA: Album = {
    id: 'disco-a',
    title: 'Disco A',
    tracks: [
      { id: 'tr-1', songId: 'tema-uno', title: 'Tema Uno', order: 1, duration: '3:00' },
      { id: 'tr-2', songId: 'tema-dos', title: 'Tema Dos', order: 2 }
    ]
  };
  const discoB: Album = {
    id: 'disco-b',
    title: 'Disco B',
    tracks: []
  };

  // Initial total of Disco A = 180 + 150 = 330s (5 min 30 s)
  let summaryA = resolveAlbumDuration(discoA, [s1, s2, s3]);
  assert.equal(summaryA.totalDurationSeconds, 330);

  // 1. Edit song duration + delete uploaded audio -> updates album tracklist & total
  const s2Edited = { ...s2, audioTakes: [], duration: '2:00' };
  const sync1 = syncAlbumsWithSavedSong([discoA, discoB], s2Edited, s2);
  assert.equal(sync1.changed, true);
  summaryA = resolveAlbumDuration(sync1.albums[0], [s1, s2Edited, s3]);
  assert.equal(summaryA.totalDurationSeconds, 300);

  // 2. Add song s3 to Disco A -> increases total duration to 300 + 240 = 540s
  const s3Added: Song = { ...s3, albumId: 'disco-a', albumTitle: 'Disco A' };
  const sync2 = syncAlbumsWithSavedSong(sync1.albums, s3Added, s3);
  assert.equal(sync2.albums[0].tracks.length, 3);
  summaryA = resolveAlbumDuration(sync2.albums[0], [s1, s2Edited, s3Added]);
  assert.equal(summaryA.totalDurationSeconds, 540);
  assert.equal(summaryA.totalDurationLabel, '9 min');

  // 3. Move s1 from Disco A to Disco B -> removes from Disco A and adds to Disco B
  const s1Moved: Song = { ...s1, albumId: 'disco-b', albumTitle: 'Disco B' };
  const sync3 = syncAlbumsWithSavedSong(sync2.albums, s1Moved, s1);
  assert.equal(sync3.albums[0].tracks.length, 2);
  assert.equal(sync3.albums[1].tracks.length, 1);
  assert.equal(resolveAlbumDuration(sync3.albums[0], [s1Moved, s2Edited, s3Added]).totalDurationSeconds, 360);
  assert.equal(resolveAlbumDuration(sync3.albums[1], [s1Moved, s2Edited, s3Added]).totalDurationSeconds, 180);

  // 4. Rename & delete in StorageService keep album tracks and durations accurate
  StorageService.saveSongs([s1Moved, s2Edited, s3Added]);
  StorageService.saveAlbums(sync3.albums);

  const renameRes = StorageService.renameSongFile('tema-tres', 'tema-tres-v2', false);
  assert.equal(renameRes.success, true);
  const albumAfterRename = StorageService.getAlbums().find((a) => a.id === 'disco-a')!;
  assert.ok(albumAfterRename.tracks.some((t) => t.songId === 'tema-tres-v2'));
  assert.equal(
    resolveAlbumDuration(albumAfterRename, StorageService.getSongs()).totalDurationSeconds,
    360
  );

  StorageService.deleteSong('tema-tres-v2', false);
  const albumAfterDelete = StorageService.getAlbums().find((a) => a.id === 'disco-a')!;
  assert.equal(albumAfterDelete.tracks.length, 1);
  assert.equal(
    resolveAlbumDuration(albumAfterDelete, StorageService.getSongs()).totalDurationSeconds,
    120
  );
});

test('all album pages and editors wire live album duration calculation & song synchronization', () => {
  const albumCardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AlbumCard.tsx'), 'utf-8');
  const albumsPageSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/AlbumsPage.tsx'), 'utf-8');
  const catalogPageSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/CatalogPage.tsx'), 'utf-8');
  const albumDetailSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/AlbumDetailPage.tsx'), 'utf-8');
  const albumEditorSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/AlbumEditorPage.tsx'), 'utf-8');
  const songEditorSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/SongEditorPage.tsx'), 'utf-8');
  const songsManagerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/hooks/useSongsManager.ts'), 'utf-8');

  assert.ok(albumCardSrc.includes('resolveAlbumDuration'));
  assert.ok(albumsPageSrc.includes('useStreamingAlbumDurations'));
  assert.ok(catalogPageSrc.includes('useStreamingAlbumDurations'));
  assert.ok(albumDetailSrc.includes('useStreamingAlbumDurations'));
  assert.ok(albumDetailSrc.includes('resolveTrackDuration'));
  assert.ok(albumEditorSrc.includes('useStreamingAlbumDurations'));
  assert.ok(albumEditorSrc.includes('resolveAlbumDuration'));
  assert.ok(songEditorSrc.includes('getAudioDurationSeconds'));
  assert.ok(songEditorSrc.includes('syncAlbumsWithSavedSong'));
  assert.ok(songsManagerSrc.includes('syncAlbumsWithSavedSong'));
});
