import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Album } from '../src/types/album';
import { IndexedDbStore } from '../src/services/indexedDbStore';
import { StorageService } from '../src/services/storageService';
import { GitHubSyncService } from '../src/services/githubSyncService';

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

  function createObjectStoreWrapper(
    storeMap: Map<string, any>,
    keyPath: string,
    txState: { pending: number; tx: any; completionScheduled: boolean }
  ) {
    const maybeScheduleComplete = () => {
      if (txState.pending === 0 && !txState.completionScheduled) {
        txState.completionScheduled = true;
        setTimeout(() => {
          txState.tx.oncomplete?.({ target: txState.tx });
        }, 0);
      }
    };

    const schedule = <T>(fn: () => T) => {
      txState.pending++;
      const req: any = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
        readyState: 'pending'
      };
      queueMicrotask(() => {
        try {
          req.result = fn();
          req.readyState = 'done';
          req.onsuccess?.({ target: req });
        } catch (err) {
          req.error = err;
          req.readyState = 'done';
          req.onerror?.({ target: req });
        } finally {
          txState.pending--;
          maybeScheduleComplete();
        }
      });
      return req as IDBRequest<T>;
    };

    return {
      get: (key: string) => schedule(() => {
        const val = storeMap.get(key);
        return val === undefined ? undefined : structuredClone(val);
      }),
      getAll: () => schedule(() => Array.from(storeMap.values()).map(v => structuredClone(v))),
      put: (value: any) => schedule(() => {
        const k = value[keyPath];
        storeMap.set(k, structuredClone(value));
        return k;
      }),
      delete: (key: string) => schedule(() => {
        storeMap.delete(key);
      }),
      clear: () => schedule(() => {
        storeMap.clear();
      })
    };
  }

  const keyPathByStore: Record<string, string> = {
    songs: 'id',
    albums: 'id',
    kv: 'key'
  };

  return {
    open: (name: string) => {
      const dbStores = getOrCreateDb(name);
      const req: any = {
        result: null,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null
      };

      const dbObj: any = {
        name,
        onversionchange: null,
        objectStoreNames: {
          contains: (storeName: string) => dbStores.has(storeName)
        },
        createObjectStore: (storeName: string, opts?: { keyPath?: string }) => {
          if (opts?.keyPath) keyPathByStore[storeName] = opts.keyPath;
          if (!dbStores.has(storeName)) dbStores.set(storeName, new Map());
          return {};
        },
        transaction: (storeNames: string | string[]) => {
          const names = Array.isArray(storeNames) ? storeNames : [storeNames];
          const txState: { pending: number; tx: any; completionScheduled: boolean } = {
            pending: 0,
            tx: null,
            completionScheduled: false
          };
          const tx: any = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore: (storeName: string) => {
              if (!names.includes(storeName)) {
                throw new Error(`Store "${storeName}" not in transaction`);
              }
              let storeMap = dbStores.get(storeName);
              if (!storeMap) {
                storeMap = new Map();
                dbStores.set(storeName, storeMap);
              }
              return createObjectStoreWrapper(
                storeMap,
                keyPathByStore[storeName] || 'id',
                txState
              );
            }
          };
          txState.tx = tx;
          return tx;
        },
        close: () => {}
      };

      queueMicrotask(() => {
        req.result = dbObj;
        if (!dbStores.has('songs') || !dbStores.has('albums') || !dbStores.has('kv')) {
          req.onupgradeneeded?.({ target: req });
        }
        req.onsuccess?.({ target: req });
      });

      return req;
    }
  } as unknown as IDBFactory;
}

const lsMap = new Map<string, string>();
const mockLocalStorage = {
  getItem: (key: string) => lsMap.get(key) ?? null,
  setItem: (key: string, value: string) => { lsMap.set(key, String(value)); },
  removeItem: (key: string) => { lsMap.delete(key); },
  clear: () => { lsMap.clear(); },
  key: (index: number) => Array.from(lsMap.keys())[index] ?? null,
  get length() { return lsMap.size; }
};

const prevLocalStorage = globalThis.localStorage;
const prevIndexedDB = (globalThis as any).indexedDB;
const prevFetch = global.fetch;

describe('Album reload persistence & CORS-safe remote sync', () => {
  beforeEach(async () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockLocalStorage,
      writable: true,
      configurable: true
    });
    Object.defineProperty(globalThis, 'indexedDB', {
      value: createInMemoryIndexedDB(),
      writable: true,
      configurable: true
    });
    lsMap.clear();
    IndexedDbStore.close();
    GitHubSyncService.resetSyncStateForTesting();
    await StorageService.resetForTesting(true);
  });

  after(async () => {
    IndexedDbStore.close();
    GitHubSyncService.resetSyncStateForTesting();
    await StorageService.resetForTesting(false);
    global.fetch = prevFetch;
    if (prevIndexedDB === undefined) {
      delete (globalThis as any).indexedDB;
    } else {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: prevIndexedDB,
        writable: true,
        configurable: true
      });
    }
    if (prevLocalStorage === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        value: prevLocalStorage,
        writable: true,
        configurable: true
      });
    }
  });

  it('reconciles stale IndexedDB albums with bundled albums.json on startup reload without losing newer local edits', async () => {
    // Seed IndexedDB as if the mobile browser had visited earlier when only 1 old album existed
    const oldCachedAlbum: Album = {
      id: 'cartas-sin-sello',
      title: 'Cartas sin sello',
      artist: 'Tony Bolaño',
      year: 2024,
      tracks: [],
      updatedAt: '2024-06-01T00:00:00.000Z'
    };
    const newerLocalAlbum: Album = {
      id: 'el-lugar-al-que-volver',
      title: 'El lugar al que volver (Edición Local)',
      artist: 'Tony Bolaño',
      year: 2026,
      tracks: [],
      updatedAt: '2099-01-01T00:00:00.000Z'
    };

    // Case 1: Stale IndexedDB missing "el-lugar-al-que-volver"
    await IndexedDbStore.replaceAllAlbums([oldCachedAlbum]);
    await StorageService.init();

    const loaded = StorageService.getAlbums();
    assert.ok(loaded.some(a => a.id === 'el-lugar-al-que-volver'), 'Missing bundled album must be hydrated on startup');

    // Case 2: IndexedDB already has a newer local edit -> must preserve it on reload
    IndexedDbStore.close();
    await StorageService.resetForTesting(true);
    await IndexedDbStore.replaceAllAlbums([newerLocalAlbum]);
    await StorageService.init();

    const preserved = StorageService.getAlbumById('el-lugar-al-que-volver');
    assert.equal(preserved?.title, 'El lugar al que volver (Edición Local)');
  });

  it('never sends forbidden CORS preflight headers to api.github.com or raw.githubusercontent.com when syncing albums', async () => {
    const capturedRequests: Array<{ url: string; headers: Record<string, string> }> = [];

    const remoteAlbum: Album = {
      id: 'album-movil-remoto',
      title: 'Álbum Móvil Remoto',
      tracks: [],
      updatedAt: '2026-12-01T10:00:00.000Z'
    };

    global.fetch = (async (input: string | URL | Request, init?: any) => {
      const url = String(input);
      const rawHeaders = (init?.headers || {}) as Record<string, string>;
      capturedRequests.push({ url, headers: rawHeaders });

      if (url.includes('raw.githubusercontent.com') && url.includes('albums.json')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/plain; charset=utf-8' }),
          json: async () => [remoteAlbum]
        } as unknown as Response;
      }

      if (url.includes('raw.githubusercontent.com') && url.includes('catalog.json')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/plain; charset=utf-8' }),
          json: async () => []
        } as unknown as Response;
      }

      return {
        ok: false,
        status: 500,
        headers: new Headers()
      } as unknown as Response;
    }) as typeof fetch;

    const albumRes = await GitHubSyncService.syncAlbumsFromRemote('ghp_token_test', {
      owner: 'tonygb',
      repo: 'cancionero',
      branch: 'main'
    });

    assert.equal(albumRes.success, true);
    assert.equal(albumRes.source, 'remote');
    assert.ok(albumRes.albums.some(a => a.id === 'album-movil-remoto'));

    // Also test catalog sync with existing ETag to ensure raw CDN avoids If-None-Match too
    GitHubSyncService.saveCatalogETag('"etag-old"');
    await GitHubSyncService.syncCatalogFromRemote(null, {
      owner: 'tonygb',
      repo: 'cancionero',
      branch: 'main'
    });

    for (const req of capturedRequests) {
      if (req.url.includes('api.github.com') || req.url.includes('raw.githubusercontent.com')) {
        const lowerKeys = Object.keys(req.headers).map(k => k.toLowerCase());
        assert.equal(lowerKeys.includes('cache-control'), false, `Must not send Cache-Control to ${req.url}`);
        assert.equal(lowerKeys.includes('pragma'), false, `Must not send Pragma to ${req.url}`);
        assert.equal(lowerKeys.includes('expires'), false, `Must not send Expires to ${req.url}`);
      }
      if (req.url.includes('raw.githubusercontent.com')) {
        const lowerKeys = Object.keys(req.headers).map(k => k.toLowerCase());
        assert.equal(lowerKeys.includes('if-none-match'), false, `Must not send If-None-Match to raw.githubusercontent.com`);
      }
    }
  });

  it('skips HTML 404 SPA fallbacks when fetching static albums.json', async () => {
    const apiAlbum: Album = {
      id: 'album-desde-api-publica',
      title: 'Desde API Pública',
      tracks: [],
      updatedAt: '2026-12-01T11:00:00.000Z'
    };

    global.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('raw.githubusercontent.com')) {
        throw new Error('CDN unreachable');
      }
      if (!url.includes('api.github.com')) {
        // Simulated GitHub Pages 200 HTML fallback for missing static file
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON');
          }
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          content: Buffer.from(JSON.stringify([apiAlbum]), 'utf8').toString('base64')
        })
      } as unknown as Response;
    }) as typeof fetch;

    const res = await GitHubSyncService.syncAlbumsFromRemote(null, {
      owner: 'tonygb',
      repo: 'cancionero',
      branch: 'main'
    });

    assert.equal(res.success, true);
    assert.equal(res.source, 'remote');
    assert.ok(res.albums.some(a => a.id === 'album-desde-api-publica'));
  });
});
