import { resolveAppUrl } from '../utils/appUrl';

export const OFFLINE_PACK_CACHE_NAME = 'cancionero-offline-pack-v1';
const META_STORAGE_KEY = 'cancionero_offline_pack_meta_v1';

// Lightweight text, catalog & chord/scale dictionary resources only (no WASM or heavy audio files)
export const OFFLINE_PACK_RELATIVE_PATHS = [
  'catalog.public.json',
  'albums.json',
  'setlists.json',
  'data/chord-dictionary.json',
  'data/scale-dictionary.json'
] as const;

export interface OfflinePackStatus {
  supported: boolean;
  isDownloaded: boolean;
  cachedCount: number;
  expectedCount: number;
  cachedBytes: number;
  quotaUsedBytes?: number;
  quotaTotalBytes?: number;
  lastUpdatedAt?: string;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isCacheApiAvailable(): boolean {
  return typeof window !== 'undefined' && 'caches' in window && typeof window.caches?.open === 'function';
}

function readMeta(): { lastUpdatedAt?: string } {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed?.lastUpdatedAt === 'string' ? { lastUpdatedAt: parsed.lastUpdatedAt } : {};
  } catch {
    return {};
  }
}

export async function getOfflinePackStatus(): Promise<OfflinePackStatus> {
  const expectedCount = OFFLINE_PACK_RELATIVE_PATHS.length;
  if (!isCacheApiAvailable()) {
    return {
      supported: false,
      isDownloaded: false,
      cachedCount: 0,
      expectedCount,
      cachedBytes: 0
    };
  }

  let cachedCount = 0;
  let cachedBytes = 0;

  try {
    const exists = await window.caches.has(OFFLINE_PACK_CACHE_NAME);
    if (exists) {
      const cache = await window.caches.open(OFFLINE_PACK_CACHE_NAME);
      const keys = await cache.keys();
      cachedCount = keys.length;
      for (const req of keys) {
        const res = await cache.match(req);
        if (!res) continue;
        const cl = Number(res.headers.get('content-length') || '0');
        if (Number.isFinite(cl) && cl > 0) {
          cachedBytes += cl;
        } else {
          try {
            const buf = await res.clone().arrayBuffer();
            cachedBytes += buf.byteLength;
          } catch {
            // ignore opaque/unreadable entry
          }
        }
      }
    }
  } catch {
    // ignore storage read error
  }

  let quotaUsedBytes: number | undefined;
  let quotaTotalBytes: number | undefined;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') quotaUsedBytes = est.usage;
      if (typeof est.quota === 'number') quotaTotalBytes = est.quota;
    }
  } catch {
    // ignore estimate denial
  }

  const meta = readMeta();
  return {
    supported: true,
    isDownloaded: cachedCount > 0,
    cachedCount,
    expectedCount,
    cachedBytes,
    quotaUsedBytes,
    quotaTotalBytes,
    lastUpdatedAt: meta.lastUpdatedAt
  };
}

export async function downloadOfflinePack(
  onProgress?: (completed: number, total: number, currentLabel: string) => void
): Promise<OfflinePackStatus> {
  if (!isCacheApiAvailable()) {
    return getOfflinePackStatus();
  }

  const cache = await window.caches.open(OFFLINE_PACK_CACHE_NAME);
  const total = OFFLINE_PACK_RELATIVE_PATHS.length;
  let completed = 0;

  for (const relPath of OFFLINE_PACK_RELATIVE_PATHS) {
    onProgress?.(completed, total, relPath);
    const url = resolveAppUrl(relPath);
    try {
      const res = await fetch(url, { cache: 'reload' });
      const contentType = res.headers?.get?.('content-type') || '';
      if (res.ok && !contentType.includes('text/html')) {
        await cache.put(url, res.clone());
      }
    } catch {
      // Continue caching the remaining offline assets
    }
    completed++;
    onProgress?.(completed, total, relPath);
  }

  try {
    window.localStorage.setItem(
      META_STORAGE_KEY,
      JSON.stringify({ lastUpdatedAt: new Date().toISOString() })
    );
  } catch {
    // ignore quota error on tiny timestamp
  }

  return getOfflinePackStatus();
}

export async function clearOfflinePack(): Promise<OfflinePackStatus> {
  if (isCacheApiAvailable()) {
    try {
      await window.caches.delete(OFFLINE_PACK_CACHE_NAME);
    } catch {
      // ignore delete error
    }
  }
  try {
    window.localStorage.removeItem(META_STORAGE_KEY);
  } catch {
    // ignore storage error
  }
  return getOfflinePackStatus();
}
