import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { Song, SavedSetlist } from '../src/types/song';
import { Album } from '../src/types/album';
import { IndexedDbStore, KV_KEYS } from '../src/services/indexedDbStore';
import {
  StorageService,
  STORAGE_KEY_SETLISTS
} from '../src/services/storageService';
import { GitHubSyncService } from '../src/services/githubSyncService';
import { setRuntimeAuthorSession } from '../src/utils/authConfig';
import { generateGitRepositoryZip } from '../src/utils/markdownParser';
import { exportDatabaseFromIndexedDB } from '../src/utils/databaseExportService';
import { validateSafeGitHubRepoPath } from '../src/lib/server/authSession';
import {
  fetchSpotifyAlbumDetails,
  extractSpotifyAlbumId,
  formatDurationMs,
  clearSpotifyTokenCacheForTesting
} from '../src/lib/server/spotifyAlbum';

// Minimal in-memory IndexedDB mock
function createInMemoryIndexedDB() {
  const databases = new Map<string, Map<string, Map<string, any>>>();

  function getOrCreateDb(name: string): Map<string, Map<string, any>> {
    let stores = databases.get(name);
    if (!stores) {
      stores = new Map();
      databases.set(name, stores);
    }
    return stores;
  }

  function makeRequest<T>(executor: () => T): IDBRequest<T> {
    const req: any = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
      readyState: 'pending'
    };
    queueMicrotask(() => {
      try {
        req.result = executor();
        req.readyState = 'done';
        req.onsuccess?.({ target: req });
      } catch (err) {
        req.error = err;
        req.readyState = 'done';
        req.onerror?.({ target: req });
      }
    });
    return req;
  }

  return {
    open(name: string) {
      const openReq: any = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null
      };

      queueMicrotask(() => {
        const stores = getOrCreateDb(name);
        const db: any = {
          name,
          objectStoreNames: {
            contains(storeName: string) {
              return stores.has(storeName);
            }
          },
          createObjectStore(storeName: string) {
            if (!stores.has(storeName)) {
              stores.set(storeName, new Map());
            }
            return {
              createIndex() {}
            };
          },
          transaction(storeNames: string | string[]) {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            const tx: any = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              error: null,
              objectStore(storeName: string) {
                if (!names.includes(storeName)) {
                  throw new Error(`Store ${storeName} not in transaction`);
                }
                if (!stores.has(storeName)) {
                  stores.set(storeName, new Map());
                }
                const store = stores.get(storeName)!;
                return {
                  get(key: any) {
                    return makeRequest(() => store.get(key));
                  },
                  getAll() {
                    return makeRequest(() => Array.from(store.values()));
                  },
                  put(value: any) {
                    return makeRequest(() => {
                      const k = value?.id ?? value?.key;
                      store.set(k, structuredClone(value));
                      return k;
                    });
                  },
                  delete(key: any) {
                    return makeRequest(() => {
                      store.delete(key);
                      return undefined;
                    });
                  },
                  clear() {
                    return makeRequest(() => {
                      store.clear();
                      return undefined;
                    });
                  }
                };
              }
            };
            queueMicrotask(() => {
              queueMicrotask(() => {
                tx.oncomplete?.({ target: tx });
              });
            });
            return tx;
          },
          close() {}
        };

        openReq.result = db;
        openReq.onupgradeneeded?.({ target: openReq });
        openReq.onsuccess?.({ target: openReq });
      });

      return openReq;
    },
    deleteDatabase(name: string) {
      databases.delete(name);
      return makeRequest(() => undefined);
    }
  };
}

function makeLocalStorageMock(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    }
  };
}

function makeSong(overrides: Partial<Song> = {}): Song {
  const now = new Date().toISOString();
  return {
    id: overrides.id || 'cancion-func01',
    title: overrides.title || 'Canción FUNC-01',
    status: overrides.status || 'draft',
    year: overrides.year ?? 2025,
    genre: overrides.genre || 'Canción de Autor',
    key: overrides.key || 'Am',
    lyrics: overrides.lyrics || '[Am] Primer verso',
    createdAt: overrides.createdAt || now,
    updatedAt: overrides.updatedAt || now,
    ...overrides
  };
}

function makeAlbum(overrides: Partial<Album> = {}): Album {
  const now = new Date().toISOString();
  return {
    id: overrides.id || 'album-func01',
    title: overrides.title || 'Disco FUNC-01',
    artist: overrides.artist || 'Tony Guerrero',
    year: overrides.year ?? 2025,
    notes: overrides.notes || 'Descripción de prueba',
    coverImage: overrides.coverImage,
    spotifyUrl: overrides.spotifyUrl,
    tracks: overrides.tracks || [],
    createdAt: overrides.createdAt || now,
    updatedAt: overrides.updatedAt || now,
    ...overrides
  };
}

function makeSetlist(overrides: Partial<SavedSetlist> = {}): SavedSetlist {
  return {
    id: overrides.id || 'setlist-func01',
    name: overrides.name || 'Concierto Acústico',
    songIds: overrides.songIds || ['cancion-func01'],
    cues: overrides.cues || { 'cancion-func01': 'Cejilla traste 2' },
    updatedAt: overrides.updatedAt || new Date().toISOString()
  };
}

const originalFetch = global.fetch;
const originalWindow = (globalThis as any).window;
const originalIndexedDb = (globalThis as any).indexedDB;
const originalLocalStorage = (globalThis as any).localStorage;

describe('FUNC-01: Albums & Setlists Persistence, Git Sync & Full Backups', () => {
  beforeEach(async () => {
    (globalThis as any).localStorage = makeLocalStorageMock();
    (globalThis as any).indexedDB = createInMemoryIndexedDB();
    (globalThis as any).window = { btoa: globalThis.btoa, atob: globalThis.atob };
    setRuntimeAuthorSession(true, 'ghp_test');
    IndexedDbStore.close();
    await StorageService.resetForTesting(true);
    GitHubSyncService.resetSyncStateForTesting();
  });

  afterEach(async () => {
    setRuntimeAuthorSession(false);
    IndexedDbStore.close();
    await StorageService.resetForTesting(false);
    global.fetch = originalFetch;
    (globalThis as any).window = originalWindow;
    (globalThis as any).indexedDB = originalIndexedDb;
    (globalThis as any).localStorage = originalLocalStorage;
    GitHubSyncService.resetSyncStateForTesting();
  });

  it('migrates legacy setlists from localStorage to IndexedDB and supports CRUD + reconciliation', async () => {
    const legacySetlist = makeSetlist({ id: 'setlist-legacy', name: 'Gira Invierno' });
    localStorage.setItem(STORAGE_KEY_SETLISTS, JSON.stringify([legacySetlist]));

    await StorageService.init();

    // Legacy key removed after migration
    assert.equal(localStorage.getItem(STORAGE_KEY_SETLISTS), null);

    const hydrated = StorageService.getSetlists();
    assert.equal(hydrated.length, 1);
    assert.equal(hydrated[0].id, 'setlist-legacy');
    assert.equal(hydrated[0].cues['cancion-func01'], 'Cejilla traste 2');

    // Upsert & delete
    const secondSetlist = makeSetlist({ id: 'setlist-2', name: 'Teatro Principal' });
    StorageService.upsertSetlist(secondSetlist);
    await StorageService.flush();

    const storedInIdb = await IndexedDbStore.getKV<SavedSetlist[]>(KV_KEYS.SETLISTS);
    assert.equal(storedInIdb?.length, 2);

    // Reconcile remote updates without dropping local-only entries
    const newerRemoteSetlist = makeSetlist({
      id: 'setlist-legacy',
      name: 'Gira Invierno (Actualizada)',
      updatedAt: '2029-01-01T00:00:00.000Z'
    });
    const remoteOnlySetlist = makeSetlist({ id: 'setlist-remote', name: 'Festival Verano' });
    const reconciled = StorageService.reconcileSetlists(StorageService.getSetlists(), [
      newerRemoteSetlist,
      remoteOnlySetlist
    ]);
    assert.equal(reconciled.hasChanges, true);
    assert.equal(reconciled.setlists.length, 3);
    assert.equal(
      reconciled.setlists.find(s => s.id === 'setlist-legacy')?.name,
      'Gira Invierno (Actualizada)'
    );

    StorageService.deleteSetlist('setlist-2');
    assert.equal(StorageService.getSetlists().some(s => s.id === 'setlist-2'), false);
  });

  it('includes albums.json and setlists.json in Git repo ZIP, DB export ZIP, backups, and full JSON export/import', async () => {
    await StorageService.init();

    const album = makeAlbum({ id: 'album-zip', title: 'Disco Exportado' });
    const setlist = makeSetlist({ id: 'setlist-zip', name: 'Repertorio Exportado' });
    const song = makeSong({ id: 'tema-zip', title: 'Tema Exportado', albumId: album.id });

    StorageService.upsertSong(song);
    StorageService.upsertAlbum(album);
    StorageService.upsertSetlist(setlist);
    await StorageService.flush();

    // 1. generateGitRepositoryZip includes albums.json & setlists.json
    const gitZipBlob = await generateGitRepositoryZip(StorageService.getSongs(), {
      albums: StorageService.getAlbums(),
      setlists: StorageService.getSetlists()
    });
    const gitZip = await JSZip.loadAsync(await gitZipBlob.arrayBuffer());
    assert.ok(gitZip.file('catalog.json'));
    assert.ok(gitZip.file('albums.json'));
    assert.ok(gitZip.file('setlists.json'));
    const zipAlbums = JSON.parse(await gitZip.file('albums.json')!.async('string'));
    const zipSetlists = JSON.parse(await gitZip.file('setlists.json')!.async('string'));
    assert.ok(zipAlbums.some((a: Album) => a.id === 'album-zip'));
    assert.ok(zipSetlists.some((s: SavedSetlist) => s.id === 'setlist-zip'));

    // 2. exportDatabaseFromIndexedDB includes setlists.json and albums.json
    const dbResult = await exportDatabaseFromIndexedDB();
    const dbZip = await JSZip.loadAsync(await dbResult.blob.arrayBuffer());
    assert.ok(dbZip.file('albums.json'));
    assert.ok(dbZip.file('setlists.json'));
    const metadata = JSON.parse(await dbZip.file('db-metadata.json')!.async('string'));
    assert.equal(metadata.totalSetlists, 1);

    // 3. Backup point captures & restores songs, albums, and setlists
    const backup = StorageService.createBackupPoint('Checkpoint completo', 'manual');
    assert.ok(backup.albumsJson);
    assert.ok(backup.setlistsJson);

    StorageService.deleteAlbum('album-zip');
    StorageService.deleteSetlist('setlist-zip');
    assert.equal(StorageService.getSetlists().length, 0);

    const restored = StorageService.restoreBackupPoint(backup.id);
    assert.equal(restored.success, true);
    assert.ok(restored.albums?.some(a => a.id === 'album-zip'));
    assert.ok(restored.setlists?.some(s => s.id === 'setlist-zip'));
    assert.ok(StorageService.getAlbums().some(a => a.id === 'album-zip'));
    assert.ok(StorageService.getSetlists().some(s => s.id === 'setlist-zip'));

    // 4. exportFullBackupJson -> delete -> importFromJson restores everything
    const exportedJson = StorageService.exportFullBackupJson();
    StorageService.deleteAlbum('album-zip');
    StorageService.deleteSetlist('setlist-zip');
    const importRes = StorageService.importFromJson(exportedJson);
    assert.equal(importRes.success, true);
    assert.ok((importRes.albumsCount || 0) >= 1);
    assert.equal(importRes.setlistsCount, 1);
    assert.ok(StorageService.getAlbums().some(a => a.id === 'album-zip'));
    assert.ok(StorageService.getSetlists().some(s => s.id === 'setlist-zip'));
  });

  it('commits setlists.json in pushFullCatalog & pushMetadataFiles, syncs from remote, and allows setlists.json in authSession', async () => {
    assert.equal(validateSafeGitHubRepoPath('setlists.json'), true);
    assert.equal(validateSafeGitHubRepoPath('albums.json'), true);

    await StorageService.init();
    const song = makeSong({ id: 'tema-sync', title: 'Tema Sync' });
    const album = makeAlbum({ id: 'album-sync', title: 'Álbum Sync' });
    const setlist = makeSetlist({ id: 'setlist-sync', name: 'Setlist Sync' });

    StorageService.upsertSong(song);
    StorageService.upsertAlbum(album);
    StorageService.upsertSetlist(setlist);

    const committedTrees: string[][] = [];
    let commitCount = 0;

    global.fetch = (async (input: string | URL | Request, init?: any) => {
      const url = String(input);
      const method = init?.method || 'GET';
      const body = init?.body ? JSON.parse(init.body) : undefined;

      if (url.includes('/contents/albums.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            content: Buffer.from(
              JSON.stringify([makeAlbum({ id: 'album-remoto', title: 'Álbum Remoto' })]),
              'utf8'
            ).toString('base64')
          })
        } as Response;
      }
      if (url.includes('/contents/setlists.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            content: Buffer.from(
              JSON.stringify([makeSetlist({ id: 'setlist-remoto', name: 'Setlist Remoto' })]),
              'utf8'
            ).toString('base64')
          })
        } as Response;
      }
      if (url.endsWith('/git/ref/heads/main') && method === 'GET') {
        return { ok: true, status: 200, json: async () => ({ object: { sha: 'head-1' } }) } as Response;
      }
      if (url.endsWith('/git/commits/head-1')) {
        return { ok: true, status: 200, json: async () => ({ sha: 'head-1', tree: { sha: 'tree-base-1' } }) } as Response;
      }
      if (url.endsWith('/git/blobs')) {
        return { ok: true, status: 201, json: async () => ({ sha: `blob-${Math.random()}` }) } as Response;
      }
      if (url.endsWith('/git/trees')) {
        committedTrees.push((body.tree as Array<{ path: string }>).map(t => t.path));
        return { ok: true, status: 201, json: async () => ({ sha: 'tree-new-1' }) } as Response;
      }
      if (url.endsWith('/git/commits') && method === 'POST') {
        commitCount += 1;
        return { ok: true, status: 201, json: async () => ({ sha: `commit-sha-${commitCount}` }) } as Response;
      }
      if (url.endsWith('/git/refs/heads/main') && method === 'PATCH') {
        return { ok: true, status: 200, json: async () => ({ object: { sha: 'commit-sha-1' } }) } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }) as typeof fetch;

    const fullPushRes = await GitHubSyncService.pushFullCatalog(
      StorageService.getSongs(),
      'feat(spotify): atomic album + songs + setlists commit',
      'ghp_test',
      { owner: 'tonygb', repo: 'cancionero', branch: 'main' }
    );
    assert.equal(fullPushRes.success, true);
    assert.equal(commitCount, 1);
    assert.ok(committedTrees[0].includes('catalog.json'));
    assert.ok(committedTrees[0].includes('albums.json'));
    assert.ok(committedTrees[0].includes('setlists.json'));

    const metaPushRes = await GitHubSyncService.pushMetadataFiles(
      'feat(setlists): update setlists',
      'ghp_test',
      { owner: 'tonygb', repo: 'cancionero', branch: 'main' },
      { setlists: StorageService.getSetlists() }
    );
    assert.equal(metaPushRes.success, true);
    assert.deepEqual(committedTrees[1], ['setlists.json']);

    const albumsSync = await GitHubSyncService.syncAlbumsFromRemote('ghp_test', {
      owner: 'tonygb',
      repo: 'cancionero',
      branch: 'main'
    });
    assert.equal(albumsSync.hasChanges, true);
    assert.ok(albumsSync.albums.some(a => a.id === 'album-remoto'));

    const setlistsSync = await GitHubSyncService.syncSetlistsFromRemote('ghp_test', {
      owner: 'tonygb',
      repo: 'cancionero',
      branch: 'main'
    });
    assert.equal(setlistsSync.hasChanges, true);
    assert.ok(setlistsSync.setlists.some(s => s.id === 'setlist-remoto'));
  });
});

describe('FUNC-01: Spotify Album Metadata Lookup (Client Credentials, Embed & oEmbed)', () => {
  beforeEach(() => {
    clearSpotifyTokenCacheForTesting();
  });

  it('validates album IDs and formats durations properly', () => {
    assert.equal(extractSpotifyAlbumId('https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy?si=123'), '4aawyAB9vmqN3uQ7FjRGTy');
    assert.equal(extractSpotifyAlbumId('spotify:album:4aawyAB9vmqN3uQ7FjRGTy'), '4aawyAB9vmqN3uQ7FjRGTy');
    assert.equal(extractSpotifyAlbumId('../etc/passwd'), null);
    assert.equal(formatDurationMs(215000), '3:35');
    assert.equal(formatDurationMs(61000), '1:01');
  });

  it('rejects malformed album IDs with HTTP 400 and fallbackToManual', async () => {
    const res = await fetchSpotifyAlbumDetails('../bad/id');
    assert.equal(res.success, false);
    if (!res.success) {
      assert.equal(res.statusCode, 400);
      assert.equal(res.fallbackToManual, true);
    }
  });

  it('fetches complete album metadata & tracklist via Spotify Client Credentials Flow', async () => {
    const mockedFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === 'https://accounts.spotify.com/api/token') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: 'sp_access_123', expires_in: 3600 })
        } as Response;
      }
      if (url.startsWith('https://api.spotify.com/v1/albums/4aawyAB9vmqN3uQ7FjRGTy')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            name: 'Cartas Sin Sello',
            release_date: '2024-11-15',
            artists: [{ name: 'Tony Bolaño' }],
            images: [{ url: 'https://i.scdn.co/image/cover123' }],
            external_urls: { spotify: 'https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy' },
            tracks: {
              items: [
                {
                  track_number: 1,
                  name: 'Me Quedo',
                  duration_ms: 210000,
                  artists: [{ name: 'Tony Bolaño' }],
                  external_urls: { spotify: 'https://open.spotify.com/track/trk1' }
                },
                {
                  track_number: 2,
                  name: 'Cinco Años y un Faro',
                  duration_ms: 185000,
                  artists: [{ name: 'Tony Bolaño' }],
                  external_urls: { spotify: 'https://open.spotify.com/track/trk2' }
                }
              ],
              next: null
            }
          })
        } as Response;
      }
      return { ok: false, status: 404 } as Response;
    }) as typeof fetch;

    const result = await fetchSpotifyAlbumDetails('4aawyAB9vmqN3uQ7FjRGTy', {
      clientId: 'client_123',
      clientSecret: 'secret_123',
      fetchImpl: mockedFetch
    });

    assert.equal(result.success, true);
    if (result.success) {
      assert.equal(result.source, 'spotify_api');
      assert.equal(result.album.title, 'Cartas Sin Sello');
      assert.equal(result.album.artist, 'Tony Bolaño');
      assert.equal(result.album.year, 2024);
      assert.equal(result.album.month, 11);
      assert.equal(result.album.coverImage, 'https://i.scdn.co/image/cover123');
      assert.equal(result.album.tracks.length, 2);
      assert.equal(result.album.tracks[0].duration, '3:30');
    }
  });

  it('falls back to Spotify Embed __NEXT_DATA__ and then oEmbed when API credentials are not set', async () => {
    const embedHtml = `
      <html><body>
        <script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
          props: {
            pageProps: {
              state: {
                data: {
                  entity: {
                    name: 'Ruido Blanco',
                    subtitle: 'Tony',
                    releaseDate: { isoString: '2023-05-01T00:00:00Z' },
                    coverArt: { sources: [{ url: 'https://i.scdn.co/image/embed-cover' }] },
                    trackList: [
                      { title: 'Mapa de Papel', subtitle: 'Tony', duration: 195000, uri: 'spotify:track:111111111111' }
                    ]
                  }
                }
              }
            }
          }
        })}</script>
      </body></html>
    `;

    const embedFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith('https://open.spotify.com/embed/album/')) {
        return { ok: true, status: 200, text: async () => embedHtml } as Response;
      }
      return { ok: false, status: 404 } as Response;
    }) as typeof fetch;

    const embedResult = await fetchSpotifyAlbumDetails('4aawyAB9vmqN3uQ7FjRGTy', {
      clientId: '',
      clientSecret: '',
      fetchImpl: embedFetch
    });
    assert.equal(embedResult.success, true);
    if (embedResult.success) {
      assert.equal(embedResult.source, 'spotify_embed');
      assert.equal(embedResult.album.title, 'Ruido Blanco');
      assert.equal(embedResult.album.year, 2023);
      assert.equal(embedResult.album.month, 5);
      assert.equal(embedResult.album.tracks.length, 1);
      assert.equal(embedResult.album.tracks[0].title, 'Mapa de Papel');
    }

    const oembedFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith('https://open.spotify.com/oembed')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            title: 'Solo Escucha',
            thumbnail_url: 'https://i.scdn.co/image/oembed-cover'
          })
        } as Response;
      }
      return { ok: false, status: 404 } as Response;
    }) as typeof fetch;

    const oembedResult = await fetchSpotifyAlbumDetails('4aawyAB9vmqN3uQ7FjRGTy', {
      clientId: '',
      clientSecret: '',
      fetchImpl: oembedFetch
    });
    assert.equal(oembedResult.success, true);
    if (oembedResult.success) {
      assert.equal(oembedResult.source, 'spotify_oembed');
      assert.equal(oembedResult.partial, true);
      assert.equal(oembedResult.album.title, 'Solo Escucha');
      assert.equal(oembedResult.album.coverImage, 'https://i.scdn.co/image/oembed-cover');
    }
  });
});
