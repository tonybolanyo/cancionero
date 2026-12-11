import { Album } from '../types/album';
import { Song } from '../types/song';
import { compareYearMonth, getYearMonthTimestamp, normalizeMonth } from './releaseDate';

function parseTimestamp(raw?: string): number {
  if (!raw) return 0;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Selects the most recently added published song in the catalog (`createdAt` descending).
 * Falls back to `updatedAt`, `year`, and optional `month` when `createdAt` is missing or tied.
 * Returns null when there are no published songs.
 */
export function getLatestPublishedSong(songs: Song[]): Song | null {
  const published = (songs || []).filter(s => s.status === 'published');
  if (published.length === 0) return null;

  return [...published].sort((a, b) => {
    const aCreated = parseTimestamp(a.createdAt) || getYearMonthTimestamp(a.year, a.month);
    const bCreated = parseTimestamp(b.createdAt) || getYearMonthTimestamp(b.year, b.month);
    if (bCreated !== aCreated) return bCreated - aCreated;

    const updatedDiff = parseTimestamp(b.updatedAt) - parseTimestamp(a.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;

    const dateDiff = compareYearMonth(b, a);
    if (dateDiff !== 0) return dateDiff;

    return (a.title || '').localeCompare(b.title || '', 'es', { sensitivity: 'base' });
  })[0] ?? null;
}

/**
 * Sorts albums from most recently published backwards:
 * 1. Publication year + optional month descending (falling back to createdAt/updatedAt year if year is omitted)
 * 2. createdAt descending (to order multiple albums published in the same year/month)
 * 3. updatedAt descending
 * 4. title ascending
 */
export function sortAlbumsByPublishedDesc(albums: Album[]): Album[] {
  const getPublishedYearMonth = (album: Album): { year: number; month?: number } => {
    if (typeof album.year === 'number' && Number.isFinite(album.year)) {
      return { year: album.year, month: normalizeMonth(album.month) };
    }
    const ts = parseTimestamp(album.createdAt) || parseTimestamp(album.updatedAt);
    if (ts > 0) {
      const d = new Date(ts);
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
    }
    return { year: 0, month: normalizeMonth(album.month) };
  };

  return [...(albums || [])].sort((a, b) => {
    const dateDiff = compareYearMonth(getPublishedYearMonth(b), getPublishedYearMonth(a));
    if (dateDiff !== 0) return dateDiff;

    const createdDiff = parseTimestamp(b.createdAt) - parseTimestamp(a.createdAt);
    if (createdDiff !== 0) return createdDiff;

    const updatedDiff = parseTimestamp(b.updatedAt) - parseTimestamp(a.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;

    return (a.title || '').localeCompare(b.title || '', 'es', { sensitivity: 'base' });
  });
}
