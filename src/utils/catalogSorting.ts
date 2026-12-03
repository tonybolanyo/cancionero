import { Album } from '../types/album';
import { Song } from '../types/song';

function parseTimestamp(raw?: string): number {
  if (!raw) return 0;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Selects the most recently added published song in the catalog (`createdAt` descending).
 * Falls back to `updatedAt` and `year` when `createdAt` is missing or tied.
 * Returns null when there are no published songs.
 */
export function getLatestPublishedSong(songs: Song[]): Song | null {
  const published = (songs || []).filter(s => s.status === 'published');
  if (published.length === 0) return null;

  return [...published].sort((a, b) => {
    const aCreated = parseTimestamp(a.createdAt) || (a.year ? Date.UTC(a.year, 0, 1) : 0);
    const bCreated = parseTimestamp(b.createdAt) || (b.year ? Date.UTC(b.year, 0, 1) : 0);
    if (bCreated !== aCreated) return bCreated - aCreated;

    const updatedDiff = parseTimestamp(b.updatedAt) - parseTimestamp(a.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;

    const yearDiff = (b.year || 0) - (a.year || 0);
    if (yearDiff !== 0) return yearDiff;

    return (a.title || '').localeCompare(b.title || '', 'es', { sensitivity: 'base' });
  })[0] ?? null;
}

/**
 * Sorts albums from most recently published backwards:
 * 1. Publication year descending (falling back to createdAt/updatedAt year if year is omitted)
 * 2. createdAt descending (to order multiple albums published in the same year)
 * 3. updatedAt descending
 * 4. title ascending
 */
export function sortAlbumsByPublishedDesc(albums: Album[]): Album[] {
  const getPublishedYear = (album: Album): number => {
    if (typeof album.year === 'number' && Number.isFinite(album.year)) {
      return album.year;
    }
    const ts = parseTimestamp(album.createdAt) || parseTimestamp(album.updatedAt);
    return ts > 0 ? new Date(ts).getUTCFullYear() : 0;
  };

  return [...(albums || [])].sort((a, b) => {
    const yearDiff = getPublishedYear(b) - getPublishedYear(a);
    if (yearDiff !== 0) return yearDiff;

    const createdDiff = parseTimestamp(b.createdAt) - parseTimestamp(a.createdAt);
    if (createdDiff !== 0) return createdDiff;

    const updatedDiff = parseTimestamp(b.updatedAt) - parseTimestamp(a.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;

    return (a.title || '').localeCompare(b.title || '', 'es', { sensitivity: 'base' });
  });
}
