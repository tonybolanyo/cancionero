import { Song } from '../types/song';
import { Album, AlbumTrack } from '../types/album';

export interface ResolvedSongListMeta {
  album?: Album;
  albumId?: string;
  albumTitle?: string;
  trackNumber?: number;
  duration?: string;
  durationSeconds?: number;
}

/**
 * Formats a duration in seconds as `m:ss` (or `h:mm:ss` for >= 1 hour).
 */
export function formatDurationSeconds(seconds?: number): string | undefined {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return undefined;
  }
  const totalSeconds = Math.round(seconds);
  if (totalSeconds <= 0) return undefined;

  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Parses a duration string like `3:45` or `1:02:30` into total seconds.
 */
export function parseDurationToSeconds(durationStr?: string): number | undefined {
  if (!durationStr || typeof durationStr !== 'string') return undefined;
  const trimmed = durationStr.trim();
  if (!trimmed) return undefined;

  const parts = trimmed.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return undefined;

  if (parts.length === 2) {
    const [mins, secs] = parts;
    const total = mins * 60 + secs;
    return total > 0 ? total : undefined;
  }
  if (parts.length === 3) {
    const [hours, mins, secs] = parts;
    const total = hours * 3600 + mins * 60 + secs;
    return total > 0 ? total : undefined;
  }
  return undefined;
}

/**
 * Resolves album membership, track position inside the album, and song duration
 * by combining Song frontmatter with Album tracklists and saved audio metadata.
 */
export function resolveSongListMetadata(
  song: Song,
  albums: Album[] = []
): ResolvedSongListMeta {
  let linkedAlbum: Album | undefined;
  if (song.albumId) {
    linkedAlbum = albums.find((a) => a.id === song.albumId);
  }
  if (!linkedAlbum && albums.length > 0) {
    linkedAlbum = albums.find((a) => a.tracks?.some((t) => t.songId === song.id));
  }

  const trackInAlbum: AlbumTrack | undefined = linkedAlbum?.tracks?.find(
    (t) => t.songId === song.id
  );

  const albumId = linkedAlbum?.id || song.albumId || undefined;
  const albumTitle =
    linkedAlbum?.title?.trim() || song.albumTitle?.trim() || undefined;

  const rawTrackOrder =
    typeof trackInAlbum?.order === 'number' &&
    Number.isFinite(trackInAlbum.order) &&
    trackInAlbum.order > 0
      ? Math.trunc(trackInAlbum.order)
      : typeof song.trackNumber === 'number' &&
        Number.isFinite(song.trackNumber) &&
        song.trackNumber > 0
      ? Math.trunc(song.trackNumber)
      : undefined;

  let duration: string | undefined;
  let durationSeconds: number | undefined;

  const songDurationStr = song.duration?.trim();
  const trackDurationStr = trackInAlbum?.duration?.trim();
  const fallbackTrackDurationStr = albums
    .flatMap((a) => a.tracks || [])
    .find((t) => t.songId === song.id && t.duration && t.duration.trim().length > 0)
    ?.duration?.trim();

  if (songDurationStr) {
    duration = songDurationStr;
    durationSeconds = parseDurationToSeconds(songDurationStr);
  } else if (trackDurationStr) {
    duration = trackDurationStr;
    durationSeconds = parseDurationToSeconds(trackDurationStr);
  } else if (fallbackTrackDurationStr) {
    duration = fallbackTrackDurationStr;
    durationSeconds = parseDurationToSeconds(fallbackTrackDurationStr);
  } else if (
    typeof song.audioAnalysis?.durationSeconds === 'number' &&
    Number.isFinite(song.audioAnalysis.durationSeconds) &&
    song.audioAnalysis.durationSeconds > 0
  ) {
    durationSeconds = Math.round(song.audioAnalysis.durationSeconds);
    duration = formatDurationSeconds(song.audioAnalysis.durationSeconds);
  } else if (Array.isArray(song.audioTakes) && song.audioTakes.length > 0) {
    const primaryTake = song.primaryAudioTakeId
      ? song.audioTakes.find((t) => t.id === song.primaryAudioTakeId)
      : undefined;
    const takeWithDuration =
      primaryTake &&
      typeof primaryTake.durationSeconds === 'number' &&
      primaryTake.durationSeconds > 0
        ? primaryTake
        : song.audioTakes.find(
            (t) => typeof t.durationSeconds === 'number' && t.durationSeconds > 0
          );

    if (takeWithDuration?.durationSeconds) {
      durationSeconds = Math.round(takeWithDuration.durationSeconds);
      duration = formatDurationSeconds(takeWithDuration.durationSeconds);
    }
  }

  return {
    album: linkedAlbum,
    albumId,
    albumTitle,
    trackNumber: rawTrackOrder,
    duration,
    durationSeconds
  };
}
