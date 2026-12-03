import { Album } from '../types/album';
import bundledAlbumsJson from '../../albums.json';
import { sortAlbumsByPublishedDesc } from '../utils/catalogSorting';

/**
 * Dynamically load every album from the canonical root albums.json file.
 * Guarantees all committed albums (e.g. "El lugar al que volver", "Cartas sin sello", etc.)
 * are bundled synchronously across Vite dev, production build, SSR, and tests.
 */
export function loadAlbumsFromBundledJson(): Album[] {
  if (!Array.isArray(bundledAlbumsJson)) {
    return [];
  }

  const seenIds = new Set<string>();
  const albums: Album[] = [];

  for (const raw of bundledAlbumsJson as Album[]) {
    if (!raw || typeof raw !== 'object' || !raw.id || !raw.title) continue;
    if (seenIds.has(raw.id)) continue;
    seenIds.add(raw.id);

    albums.push({
      ...raw,
      tracks: Array.isArray(raw.tracks) ? raw.tracks : []
    });
  }

  return sortAlbumsByPublishedDesc(albums);
}

export const INITIAL_ALBUMS: Album[] = loadAlbumsFromBundledJson();
