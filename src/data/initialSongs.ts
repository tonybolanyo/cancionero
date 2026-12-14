import { Song } from '../types/song';
import { markdownToSong, isValidPlayableAudioUrl } from '../utils/markdownParser';
import { compareYearMonth } from '../utils/releaseDate';
import bundledSongsJson from '../../catalog.json';

/**
 * Load canonical initial catalog synchronously from bundled catalog.json
 * (regenerated from songs/*.md via `npm run generate-catalog` during build).
 * Avoids bundling both catalog.json and 47 duplicate raw .md files in browser chunks.
 */
export function loadSongsFromMarkdownFiles(): Song[] {
  const loadedSongsMap = new Map<string, Song>();

  if (Array.isArray(bundledSongsJson)) {
    for (const item of bundledSongsJson as Song[]) {
      if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
      const normalizedLyrics = typeof item.lyrics === 'string' ? item.lyrics : '';
      const normalizedSong: Song = {
        ...item,
        lyrics: normalizedLyrics,
        audioUrl:
          item.audioUrl && !isValidPlayableAudioUrl(item.audioUrl)
            ? undefined
            : item.audioUrl
      };
      loadedSongsMap.set(normalizedSong.id, normalizedSong);
    }
  }

  const loadedSongs = Array.from(loadedSongsMap.values());

  // Consistent ordering: published first, then drafts, then private; then sorted by recency/year
  return loadedSongs.sort((a, b) => {
    const statusOrder: Record<string, number> = { published: 1, draft: 2, private: 3 };
    const orderDiff = (statusOrder[a.status] || 99) - (statusOrder[b.status] || 99);
    if (orderDiff !== 0) return orderDiff;
    const bTs = Date.parse(b.updatedAt || new Date(0).toISOString());
    const aTs = Date.parse(a.updatedAt || new Date(0).toISOString());
    if (bTs !== aTs) return bTs - aTs;
    return compareYearMonth(b, a);
  });
}

export const INITIAL_SONGS: Song[] = loadSongsFromMarkdownFiles();
