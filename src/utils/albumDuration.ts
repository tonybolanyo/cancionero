import { Album, AlbumTrack } from '../types/album';
import { Song } from '../types/song';
import { formatDurationSeconds, parseDurationToSeconds } from './songListMetadata';

export type TrackDurationSource = 'spotify' | 'soundcloud' | 'audio' | 'manual' | 'none';

export interface StreamingTrackEntry {
  title?: string;
  duration?: string;
  durationMs?: number;
  spotifyTrackUrl?: string;
  url?: string;
}

export interface StreamingSpotifyAlbumEntry {
  id: string;
  title?: string;
  spotifyUrl?: string;
  tracks: StreamingTrackEntry[];
}

export interface StreamingSpotifyTrackEntry {
  id: string;
  title?: string;
  duration?: string;
  durationMs?: number;
  spotifyUrl?: string;
}

export interface StreamingSoundCloudEntry {
  kind: 'track' | 'playlist';
  url: string;
  title?: string;
  totalDurationMs?: number;
  totalDuration?: string;
  tracks: StreamingTrackEntry[];
}

export interface StreamingDurationLookup {
  spotifyAlbums?: Record<string, StreamingSpotifyAlbumEntry>;
  spotifyTracks?: Record<string, StreamingSpotifyTrackEntry>;
  soundcloud?: Record<string, StreamingSoundCloudEntry>;
}

export interface ResolveAlbumDurationOptions {
  streamingLookup?: StreamingDurationLookup;
  probedAudioDurations?: Record<string, number>;
}

export interface ResolvedTrackDuration {
  durationSeconds?: number;
  duration?: string;
  source: TrackDurationSource;
}

export interface AlbumDurationSummary {
  totalDurationSeconds: number;
  totalDurationLabel: string | null;
  totalDurationClock: string | null;
  resolvedTracksCount: number;
  totalTracksCount: number;
  hasSpotifyDurations: boolean;
  hasSoundcloudDurations: boolean;
  hasAudioFallbackDurations: boolean;
  trackDurations: ResolvedTrackDuration[];
}

export function normalizeTitleForDurationMatch(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function extractSpotifyAlbumIdFromUrl(input?: string): string | null {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?album\/([a-zA-Z0-9]{10,40})/i);
  if (urlMatch) return urlMatch[1];
  const uriMatch = trimmed.match(/^spotify:album:([a-zA-Z0-9]{10,40})$/);
  return uriMatch ? uriMatch[1] : null;
}

export function extractSpotifyTrackIdFromUrl(input?: string): string | null {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([a-zA-Z0-9]{10,40})/i);
  if (urlMatch) return urlMatch[1];
  const uriMatch = trimmed.match(/^spotify:track:([a-zA-Z0-9]{10,40})$/);
  return uriMatch ? uriMatch[1] : null;
}

const SOUNDCLOUD_HOSTS = new Set(['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com']);
const SOUNDCLOUD_NON_RESOURCE_SEGMENTS = new Set([
  '',
  'search',
  'discover',
  'stream',
  'charts',
  'upload',
  'you',
  'settings',
  'pages',
  'terms-of-use',
  'privacy',
  'pro',
  'creators',
  'stations',
  'tags'
]);

export function normalizeSoundCloudLookupUrl(rawUrl?: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!SOUNDCLOUD_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 2) return null;
    if (SOUNDCLOUD_NON_RESOURCE_SEGMENTS.has(segments[0].toLowerCase())) return null;
    if (segments.length === 2 && SOUNDCLOUD_NON_RESOURCE_SEGMENTS.has(segments[1].toLowerCase())) return null;
    return `https://soundcloud.com/${segments.join('/')}`;
  } catch {
    return null;
  }
}

export function formatAlbumTotalDurationLabel(totalSeconds: number): string | null {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return null;
  const rounded = Math.round(totalSeconds);
  if (rounded <= 0) return null;

  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;

  if (hours > 0) {
    if (mins > 0 && secs > 0) return `${hours} h ${mins} min ${secs} s`;
    if (mins > 0) return `${hours} h ${mins} min`;
    if (secs > 0) return `${hours} h ${secs} s`;
    return `${hours} h`;
  }

  return secs > 0 ? `${mins} min ${secs} s` : `${mins} min`;
}

function durationSecondsFromStreamingEntry(entry?: {
  durationMs?: number;
  duration?: string;
}): number | undefined {
  if (!entry) return undefined;
  if (typeof entry.durationMs === 'number' && Number.isFinite(entry.durationMs) && entry.durationMs > 0) {
    const rounded = Math.round(entry.durationMs / 1000);
    if (rounded > 0) return rounded;
  }
  return parseDurationToSeconds(entry.duration);
}

function findMatchingStreamingTrack(
  entries: StreamingTrackEntry[],
  trackTitle: string,
  songTitle?: string,
  songTrackUrl?: string
): StreamingTrackEntry | undefined {
  if (!Array.isArray(entries) || entries.length === 0) return undefined;

  if (songTrackUrl) {
    const targetTrackId = extractSpotifyTrackIdFromUrl(songTrackUrl);
    if (targetTrackId) {
      const byTrackId = entries.find(
        (e) => extractSpotifyTrackIdFromUrl(e.spotifyTrackUrl || e.url) === targetTrackId
      );
      if (byTrackId) return byTrackId;
    }
    const normalizedScUrl = normalizeSoundCloudLookupUrl(songTrackUrl);
    if (normalizedScUrl) {
      const byScUrl = entries.find(
        (e) => normalizeSoundCloudLookupUrl(e.url) === normalizedScUrl
      );
      if (byScUrl) return byScUrl;
    }
  }

  const candidateTitles = [trackTitle, songTitle]
    .map((t) => (t ? normalizeTitleForDurationMatch(t) : ''))
    .filter(Boolean);

  for (const norm of candidateTitles) {
    const exact = entries.find(
      (e) => e.title && normalizeTitleForDurationMatch(e.title) === norm
    );
    if (exact) return exact;
  }

  return undefined;
}

export function resolveUploadedAudioDurationSeconds(
  song?: Song,
  track?: AlbumTrack,
  probedAudioDurations?: Record<string, number>
): number | undefined {
  if (song) {
    if (Array.isArray(song.audioTakes) && song.audioTakes.length > 0) {
      const primaryTake = song.primaryAudioTakeId
        ? song.audioTakes.find((t) => t.id === song.primaryAudioTakeId)
        : undefined;
      if (
        primaryTake &&
        typeof primaryTake.durationSeconds === 'number' &&
        Number.isFinite(primaryTake.durationSeconds) &&
        primaryTake.durationSeconds > 0
      ) {
        return Math.round(primaryTake.durationSeconds);
      }
    }

    if (
      typeof song.audioAnalysis?.durationSeconds === 'number' &&
      Number.isFinite(song.audioAnalysis.durationSeconds) &&
      song.audioAnalysis.durationSeconds > 0
    ) {
      return Math.round(song.audioAnalysis.durationSeconds);
    }

    if (Array.isArray(song.audioTakes) && song.audioTakes.length > 0) {
      const anyTakeWithDuration = song.audioTakes.find(
        (t) => typeof t.durationSeconds === 'number' && Number.isFinite(t.durationSeconds) && t.durationSeconds > 0
      );
      if (anyTakeWithDuration?.durationSeconds) {
        return Math.round(anyTakeWithDuration.durationSeconds);
      }
    }

    const probed = probedAudioDurations?.[song.id];
    if (typeof probed === 'number' && Number.isFinite(probed) && probed > 0) {
      return Math.round(probed);
    }
  }

  const storedAudioSec = parseDurationToSeconds(track?.audioDuration);
  if (storedAudioSec) return storedAudioSec;

  return undefined;
}

/**
 * Resolves a single track's duration following strict priority order:
 * 1. Spotify (track URL -> album track match -> persisted spotifyDuration)
 * 2. SoundCloud (track URL -> playlist track match -> persisted soundcloudDuration)
 * 3. Uploaded audio files (primary audioTake -> audioAnalysis -> any audioTake -> probed audio -> track.audioDuration)
 * 4. Stored/manual song or track duration
 */
export function resolveTrackDuration(
  track: AlbumTrack,
  song: Song | undefined,
  album: Album,
  options: ResolveAlbumDurationOptions = {}
): ResolvedTrackDuration {
  const { streamingLookup, probedAudioDurations } = options;

  // 1. SPOTIFY PRIORITY
  const songSpotifyTrackId = extractSpotifyTrackIdFromUrl(song?.spotifyUrl);
  if (songSpotifyTrackId && streamingLookup?.spotifyTracks?.[songSpotifyTrackId]) {
    const spTrack = streamingLookup.spotifyTracks[songSpotifyTrackId];
    const sec = durationSecondsFromStreamingEntry(spTrack);
    if (sec) {
      return {
        durationSeconds: sec,
        duration: formatDurationSeconds(sec),
        source: 'spotify'
      };
    }
  }

  const candidateSpotifyAlbumIds = [
    extractSpotifyAlbumIdFromUrl(song?.spotifyUrl),
    extractSpotifyAlbumIdFromUrl(album.spotifyUrl)
  ].filter((id): id is string => Boolean(id));

  for (const spAlbumId of candidateSpotifyAlbumIds) {
    const spAlbum = streamingLookup?.spotifyAlbums?.[spAlbumId];
    if (spAlbum?.tracks?.length) {
      const matched = findMatchingStreamingTrack(
        spAlbum.tracks,
        track.title,
        song?.title,
        song?.spotifyUrl
      );
      const sec = durationSecondsFromStreamingEntry(matched);
      if (sec) {
        return {
          durationSeconds: sec,
          duration: formatDurationSeconds(sec),
          source: 'spotify'
        };
      }
    }
  }

  const explicitSpotifySec =
    parseDurationToSeconds(track.spotifyDuration) ??
    parseDurationToSeconds(song?.spotifyDuration);
  if (explicitSpotifySec) {
    return {
      durationSeconds: explicitSpotifySec,
      duration: formatDurationSeconds(explicitSpotifySec),
      source: 'spotify'
    };
  }

  // 2. SOUNDCLOUD PRIORITY
  const songScUrl = normalizeSoundCloudLookupUrl(song?.soundcloudUrl);
  if (songScUrl && streamingLookup?.soundcloud?.[songScUrl]) {
    const scEntry = streamingLookup.soundcloud[songScUrl];
    if (scEntry.kind === 'track') {
      const sec = durationSecondsFromStreamingEntry({
        durationMs: scEntry.totalDurationMs,
        duration: scEntry.totalDuration
      });
      if (sec) {
        return {
          durationSeconds: sec,
          duration: formatDurationSeconds(sec),
          source: 'soundcloud'
        };
      }
    } else if (scEntry.tracks?.length) {
      const matched = findMatchingStreamingTrack(
        scEntry.tracks,
        track.title,
        song?.title,
        song?.soundcloudUrl
      );
      const sec = durationSecondsFromStreamingEntry(matched);
      if (sec) {
        return {
          durationSeconds: sec,
          duration: formatDurationSeconds(sec),
          source: 'soundcloud'
        };
      }
    }
  }

  const albumScUrl = normalizeSoundCloudLookupUrl(album.soundcloudUrl);
  if (albumScUrl && streamingLookup?.soundcloud?.[albumScUrl]) {
    const scAlbumEntry = streamingLookup.soundcloud[albumScUrl];
    if (scAlbumEntry.kind === 'playlist' && scAlbumEntry.tracks?.length) {
      const matched = findMatchingStreamingTrack(
        scAlbumEntry.tracks,
        track.title,
        song?.title,
        song?.soundcloudUrl
      );
      const sec = durationSecondsFromStreamingEntry(matched);
      if (sec) {
        return {
          durationSeconds: sec,
          duration: formatDurationSeconds(sec),
          source: 'soundcloud'
        };
      }
    } else if (scAlbumEntry.kind === 'track' && (album.tracks?.length || 0) === 1) {
      const sec = durationSecondsFromStreamingEntry({
        durationMs: scAlbumEntry.totalDurationMs,
        duration: scAlbumEntry.totalDuration
      });
      if (sec) {
        return {
          durationSeconds: sec,
          duration: formatDurationSeconds(sec),
          source: 'soundcloud'
        };
      }
    }
  }

  const explicitSoundcloudSec =
    parseDurationToSeconds(track.soundcloudDuration) ??
    parseDurationToSeconds(song?.soundcloudDuration);
  if (explicitSoundcloudSec) {
    return {
      durationSeconds: explicitSoundcloudSec,
      duration: formatDurationSeconds(explicitSoundcloudSec),
      source: 'soundcloud'
    };
  }

  // 3. UPLOADED AUDIO FILES FALLBACK
  const uploadedAudioSec = resolveUploadedAudioDurationSeconds(song, track, probedAudioDurations);
  if (uploadedAudioSec) {
    return {
      durationSeconds: uploadedAudioSec,
      duration: formatDurationSeconds(uploadedAudioSec),
      source: 'audio'
    };
  }

  // 4. STORED / MANUAL SONG OR TRACK DURATION FALLBACK
  const songManualSec = parseDurationToSeconds(song?.duration);
  if (songManualSec) {
    return {
      durationSeconds: songManualSec,
      duration: formatDurationSeconds(songManualSec),
      source: 'manual'
    };
  }

  const trackManualSec = parseDurationToSeconds(track.duration);
  if (trackManualSec) {
    return {
      durationSeconds: trackManualSec,
      duration: formatDurationSeconds(trackManualSec),
      source: 'manual'
    };
  }

  return {
    source: 'none'
  };
}

/**
 * Computes full album duration as the sum of all tracks, honoring priority:
 * Spotify -> SoundCloud -> Uploaded audio files -> Manual/saved track duration.
 */
export function resolveAlbumDuration(
  album: Album,
  songs: Song[],
  options: ResolveAlbumDurationOptions = {}
): AlbumDurationSummary {
  const byId = new Map<string, Song>();
  const byNormalizedTitle = new Map<string, Song>();
  for (const s of songs) {
    byId.set(s.id, s);
    const norm = normalizeTitleForDurationMatch(s.title);
    if (norm && !byNormalizedTitle.has(norm)) {
      byNormalizedTitle.set(norm, s);
    }
  }

  const rawTracks = Array.isArray(album.tracks) ? [...album.tracks] : [];
  const sortedTracks = rawTracks
    .map((track, idx) => ({ track, idx }))
    .sort((a, b) => {
      const orderA = typeof a.track.order === 'number' && a.track.order > 0 ? a.track.order : a.idx + 1;
      const orderB = typeof b.track.order === 'number' && b.track.order > 0 ? b.track.order : b.idx + 1;
      if (orderA !== orderB) return orderA - orderB;
      return a.idx - b.idx;
    });

  let totalDurationSeconds = 0;
  let resolvedTracksCount = 0;
  let hasSpotifyDurations = false;
  let hasSoundcloudDurations = false;
  let hasAudioFallbackDurations = false;
  const trackDurations: ResolvedTrackDuration[] = [];

  for (const { track } of sortedTracks) {
    let song = track.songId ? byId.get(track.songId) : undefined;
    if (!song && track.title) {
      song = byNormalizedTitle.get(normalizeTitleForDurationMatch(track.title));
    }

    const resolved = resolveTrackDuration(track, song, album, options);
    trackDurations.push(resolved);

    if (resolved.durationSeconds && resolved.durationSeconds > 0) {
      totalDurationSeconds += resolved.durationSeconds;
      resolvedTracksCount += 1;
      if (resolved.source === 'spotify') hasSpotifyDurations = true;
      else if (resolved.source === 'soundcloud') hasSoundcloudDurations = true;
      else if (resolved.source === 'audio') hasAudioFallbackDurations = true;
    }
  }

  return {
    totalDurationSeconds,
    totalDurationLabel: formatAlbumTotalDurationLabel(totalDurationSeconds),
    totalDurationClock: formatDurationSeconds(totalDurationSeconds) || null,
    resolvedTracksCount,
    totalTracksCount: sortedTracks.length,
    hasSpotifyDurations,
    hasSoundcloudDurations,
    hasAudioFallbackDurations,
    trackDurations
  };
}

export interface SyncAlbumsWithSavedSongResult {
  albums: Album[];
  changedAlbums: Album[];
  changed: boolean;
}

/**
 * Keeps all albums referencing `savedSong` synchronized whenever a song is saved,
 * its duration/streaming links/uploaded audio takes change, or its album link changes.
 */
export function syncAlbumsWithSavedSong(
  albums: Album[],
  savedSong: Song,
  previousSong?: Song
): SyncAlbumsWithSavedSongResult {
  if (!Array.isArray(albums) || albums.length === 0) {
    return { albums: albums || [], changedAlbums: [], changed: false };
  }

  const audioSec = resolveUploadedAudioDurationSeconds(savedSong);
  const audioDurationStr = audioSec ? formatDurationSeconds(audioSec) : undefined;
  const spotifyUrlChanged =
    (previousSong?.spotifyUrl || '').trim() !== (savedSong.spotifyUrl || '').trim();
  const soundcloudUrlChanged =
    (previousSong?.soundcloudUrl || '').trim() !== (savedSong.soundcloudUrl || '').trim();
  const previousDuration = previousSong?.duration?.trim();
  const nextManualDuration = savedSong.duration?.trim() || undefined;
  const now = new Date().toISOString();

  const changedAlbums: Album[] = [];

  const nextAlbums = albums.map((album) => {
    const existingTracks = Array.isArray(album.tracks) ? album.tracks : [];
    const isTargetAlbum = Boolean(savedSong.albumId && album.id === savedSong.albumId);
    const wasPreviousAlbum = Boolean(
      previousSong?.albumId &&
        previousSong.albumId === album.id &&
        previousSong.albumId !== savedSong.albumId
    );

    let albumChanged = false;
    let updatedTracks: AlbumTrack[] = existingTracks;

    if (wasPreviousAlbum) {
      const filtered = existingTracks
        .filter((t) => t.songId !== savedSong.id)
        .map((t, idx) => ({ ...t, order: idx + 1 }));
      if (filtered.length !== existingTracks.length) {
        updatedTracks = filtered;
        albumChanged = true;
      }
    } else {
      let foundInAlbum = false;
      updatedTracks = existingTracks.map((track) => {
        if (track.songId !== savedSong.id) return track;
        foundInAlbum = true;

        const nextSpotifyDuration = spotifyUrlChanged
          ? savedSong.spotifyDuration
          : (savedSong.spotifyDuration ?? track.spotifyDuration);
        const nextSoundcloudDuration = soundcloudUrlChanged
          ? savedSong.soundcloudDuration
          : (savedSong.soundcloudDuration ?? track.soundcloudDuration);
        const nextAudioDuration = audioDurationStr;
        const nextDuration =
          nextManualDuration !== undefined
            ? nextManualDuration
            : previousDuration && track.duration === previousDuration
              ? undefined
              : track.duration;

        if (
          track.title !== savedSong.title ||
          track.spotifyDuration !== nextSpotifyDuration ||
          track.soundcloudDuration !== nextSoundcloudDuration ||
          track.audioDuration !== nextAudioDuration ||
          track.duration !== nextDuration
        ) {
          albumChanged = true;
          return {
            ...track,
            title: savedSong.title,
            duration: nextDuration,
            spotifyDuration: nextSpotifyDuration,
            soundcloudDuration: nextSoundcloudDuration,
            audioDuration: nextAudioDuration
          };
        }
        return track;
      });

      if (isTargetAlbum && !foundInAlbum) {
        albumChanged = true;
        updatedTracks = [
          ...updatedTracks,
          {
            id: `track-${Date.now()}-${savedSong.id}`,
            songId: savedSong.id,
            title: savedSong.title,
            order: updatedTracks.length + 1,
            duration: nextManualDuration || audioDurationStr,
            spotifyDuration: savedSong.spotifyDuration,
            soundcloudDuration: savedSong.soundcloudDuration,
            audioDuration: audioDurationStr
          }
        ];
      }
    }

    if (!albumChanged) return album;

    const updatedAlbum: Album = {
      ...album,
      tracks: updatedTracks,
      updatedAt: now
    };
    changedAlbums.push(updatedAlbum);
    return updatedAlbum;
  });

  return {
    albums: nextAlbums,
    changedAlbums,
    changed: changedAlbums.length > 0
  };
}

