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

/**
 * Builds AlbumTrack entries for songs being added to an album, skipping duplicates
 * and resolving streaming/uploaded audio durations.
 */
export function buildAlbumTracksFromSongs(
  existingTracks: AlbumTrack[],
  songsToAdd: Song[],
  album: Album,
  options: ResolveAlbumDurationOptions = {}
): AlbumTrack[] {
  const normalizedExisting = Array.isArray(existingTracks) ? [...existingTracks] : [];
  const existingSongIds = new Set(
    normalizedExisting.map((t) => t.songId).filter((id): id is string => Boolean(id))
  );

  const appended: AlbumTrack[] = [];
  const baseTs = Date.now();

  songsToAdd.forEach((song, idx) => {
    if (!song || !song.id || existingSongIds.has(song.id)) return;
    existingSongIds.add(song.id);

    const draftOrder = normalizedExisting.length + appended.length + 1;
    const resolved = resolveTrackDuration(
      {
        id: `tmp-${song.id}`,
        songId: song.id,
        title: song.title,
        order: draftOrder,
        duration: song.duration
      },
      song,
      album,
      options
    );
    const audioSec = resolveUploadedAudioDurationSeconds(
      song,
      undefined,
      options.probedAudioDurations
    );

    appended.push({
      id: `track-${baseTs + idx}-${song.id}`,
      songId: song.id,
      title: song.title,
      order: draftOrder,
      duration: song.duration?.trim() || resolved.duration || undefined,
      spotifyDuration:
        resolved.source === 'spotify' ? resolved.duration : song.spotifyDuration,
      soundcloudDuration:
        resolved.source === 'soundcloud' ? resolved.duration : song.soundcloudDuration,
      audioDuration: audioSec ? formatDurationSeconds(audioSec) : undefined
    });
  });

  return [...normalizedExisting, ...appended].map((t, idx) => ({
    ...t,
    order: idx + 1
  }));
}

function repositionTrackAtOrder(
  tracks: AlbumTrack[],
  songId: string,
  requestedOrder?: number
): AlbumTrack[] {
  if (
    typeof requestedOrder !== 'number' ||
    !Number.isFinite(requestedOrder) ||
    requestedOrder < 1 ||
    tracks.length === 0
  ) {
    return tracks.map((t, idx) => ({ ...t, order: idx + 1 }));
  }

  const currentIdx = tracks.findIndex((t) => t.songId === songId);
  if (currentIdx === -1) {
    return tracks.map((t, idx) => ({ ...t, order: idx + 1 }));
  }

  const targetIdx = Math.min(Math.max(0, Math.trunc(requestedOrder) - 1), tracks.length - 1);
  if (currentIdx === targetIdx) {
    return tracks.map((t, idx) => ({ ...t, order: idx + 1 }));
  }

  const reordered = [...tracks];
  const [moved] = reordered.splice(currentIdx, 1);
  reordered.splice(targetIdx, 0, moved);
  return reordered.map((t, idx) => ({ ...t, order: idx + 1 }));
}

export interface AssignSongsToAlbumParams {
  albums: Album[];
  songs: Song[];
  targetAlbumId: string;
  songsToAssign: Song[];
  trackNumber?: number;
  options?: ResolveAlbumDurationOptions;
}

export interface AssignSongsToAlbumResult {
  albums: Album[];
  songs: Song[];
  targetAlbum?: Album;
  changedAlbums: Album[];
  changedSongs: Song[];
  addedCount: number;
  movedCount: number;
}

/**
 * Assigns one or more songs to a target album (in batch or from a single song),
 * unlinking them from any previous album tracklist and keeping Song metadata in sync.
 */
export function assignSongsToAlbum({
  albums,
  songs,
  targetAlbumId,
  songsToAssign,
  trackNumber,
  options = {}
}: AssignSongsToAlbumParams): AssignSongsToAlbumResult {
  const targetAlbumInitial = albums.find((a) => a.id === targetAlbumId);
  if (!targetAlbumInitial || songsToAssign.length === 0) {
    return {
      albums,
      songs,
      targetAlbum: targetAlbumInitial,
      changedAlbums: [],
      changedSongs: [],
      addedCount: 0,
      movedCount: 0
    };
  }

  const assignIds = new Set(songsToAssign.map((s) => s.id));
  const existingInTargetIds = new Set(
    (targetAlbumInitial.tracks || []).map((t) => t.songId).filter((id): id is string => Boolean(id))
  );
  const now = new Date().toISOString();

  let addedCount = 0;
  let movedCount = 0;

  songsToAssign.forEach((s) => {
    if (!existingInTargetIds.has(s.id)) {
      addedCount += 1;
      const wasInAnotherAlbum =
        Boolean(s.albumId && s.albumId !== targetAlbumId) ||
        albums.some((a) => a.id !== targetAlbumId && a.tracks?.some((t) => t.songId === s.id));
      if (wasInAnotherAlbum) {
        movedCount += 1;
      }
    }
  });

  // 1. Build updated tracklist for target album
  let nextTargetTracks = buildAlbumTracksFromSongs(
    targetAlbumInitial.tracks || [],
    songsToAssign,
    targetAlbumInitial,
    options
  );

  // When assigning a single song with a specific track number, place it there
  if (songsToAssign.length === 1 && typeof trackNumber === 'number' && Number.isFinite(trackNumber)) {
    nextTargetTracks = repositionTrackAtOrder(nextTargetTracks, songsToAssign[0].id, trackNumber);
  }

  const trackOrderBySongId = new Map<string, number>();
  nextTargetTracks.forEach((t, idx) => {
    if (t.songId) {
      trackOrderBySongId.set(t.songId, t.order || idx + 1);
    }
  });

  const changedAlbums: Album[] = [];
  const nextAlbums = albums.map((alb) => {
    if (alb.id === targetAlbumId) {
      const prevJson = JSON.stringify(alb.tracks || []);
      const nextJson = JSON.stringify(nextTargetTracks);
      if (prevJson === nextJson) {
        return alb;
      }
      const updatedTarget: Album = {
        ...alb,
        tracks: nextTargetTracks,
        updatedAt: now
      };
      changedAlbums.push(updatedTarget);
      return updatedTarget;
    }

    // Remove assigned songs from any other album tracklist
    const prevTracks = alb.tracks || [];
    const filteredTracks = prevTracks
      .filter((t) => !t.songId || !assignIds.has(t.songId))
      .map((t, idx) => ({ ...t, order: idx + 1 }));

    if (filteredTracks.length !== prevTracks.length) {
      const updatedOther: Album = {
        ...alb,
        tracks: filteredTracks,
        updatedAt: now
      };
      changedAlbums.push(updatedOther);
      return updatedOther;
    }
    return alb;
  });

  const updatedTargetAlbum = nextAlbums.find((a) => a.id === targetAlbumId);

  // 2. Sync Song objects (for assigned songs AND any songs whose trackNumber shifted in target/other albums)
  const otherAlbumTrackOrders = new Map<string, { albumId: string; albumTitle: string; order: number }>();
  changedAlbums.forEach((changedAlb) => {
    if (changedAlb.id === targetAlbumId) return;
    (changedAlb.tracks || []).forEach((t, idx) => {
      if (t.songId) {
        otherAlbumTrackOrders.set(t.songId, {
          albumId: changedAlb.id,
          albumTitle: changedAlb.title,
          order: t.order || idx + 1
        });
      }
    });
  });

  const changedSongs: Song[] = [];
  const nextSongs = songs.map((candidate) => {
    const targetOrder = trackOrderBySongId.get(candidate.id);
    if (targetOrder !== undefined && updatedTargetAlbum) {
      if (
        candidate.albumId !== updatedTargetAlbum.id ||
        candidate.albumTitle !== updatedTargetAlbum.title ||
        candidate.trackNumber !== targetOrder
      ) {
        const updatedSong: Song = {
          ...candidate,
          albumId: updatedTargetAlbum.id,
          albumTitle: updatedTargetAlbum.title,
          trackNumber: targetOrder,
          updatedAt: now
        };
        changedSongs.push(updatedSong);
        return updatedSong;
      }
      return candidate;
    }

    const otherOrder = otherAlbumTrackOrders.get(candidate.id);
    if (otherOrder && candidate.trackNumber !== otherOrder.order) {
      const updatedSong: Song = {
        ...candidate,
        albumId: otherOrder.albumId,
        albumTitle: otherOrder.albumTitle,
        trackNumber: otherOrder.order,
        updatedAt: now
      };
      changedSongs.push(updatedSong);
      return updatedSong;
    }

    return candidate;
  });

  return {
    albums: nextAlbums,
    songs: nextSongs,
    targetAlbum: updatedTargetAlbum,
    changedAlbums,
    changedSongs,
    addedCount,
    movedCount
  };
}

export interface UnlinkSongFromAlbumResult {
  albums: Album[];
  songs: Song[];
  changedAlbums: Album[];
  changedSongs: Song[];
}

/**
 * Unlinks a song from its current album (or a specific albumId) and re-indexes track orders.
 */
export function unlinkSongFromAlbum(
  albums: Album[],
  songs: Song[],
  songId: string,
  albumId?: string
): UnlinkSongFromAlbumResult {
  const now = new Date().toISOString();
  const changedAlbums: Album[] = [];
  const reindexedSongOrders = new Map<string, { albumId: string; albumTitle: string; order: number }>();

  const nextAlbums = albums.map((alb) => {
    if (albumId && alb.id !== albumId) return alb;
    const prevTracks = alb.tracks || [];
    if (!prevTracks.some((t) => t.songId === songId)) return alb;

    const filtered = prevTracks
      .filter((t) => t.songId !== songId)
      .map((t, idx) => ({ ...t, order: idx + 1 }));

    filtered.forEach((t, idx) => {
      if (t.songId) {
        reindexedSongOrders.set(t.songId, {
          albumId: alb.id,
          albumTitle: alb.title,
          order: t.order || idx + 1
        });
      }
    });

    const updatedAlb: Album = {
      ...alb,
      tracks: filtered,
      updatedAt: now
    };
    changedAlbums.push(updatedAlb);
    return updatedAlb;
  });

  const changedSongs: Song[] = [];
  const nextSongs = songs.map((candidate) => {
    if (candidate.id === songId) {
      if (!albumId || candidate.albumId === albumId || candidate.albumId !== undefined) {
        const updatedSong: Song = {
          ...candidate,
          albumId: undefined,
          albumTitle: undefined,
          trackNumber: undefined,
          updatedAt: now
        };
        changedSongs.push(updatedSong);
        return updatedSong;
      }
      return candidate;
    }

    const shifted = reindexedSongOrders.get(candidate.id);
    if (shifted && candidate.trackNumber !== shifted.order) {
      const updatedSong: Song = {
        ...candidate,
        trackNumber: shifted.order,
        updatedAt: now
      };
      changedSongs.push(updatedSong);
      return updatedSong;
    }

    return candidate;
  });

  return {
    albums: nextAlbums,
    songs: nextSongs,
    changedAlbums,
    changedSongs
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
    const hasSongInTracks = existingTracks.some((t) => t.songId === savedSong.id);
    const wasPreviousAlbum = Boolean(
      (previousSong?.albumId &&
        previousSong.albumId === album.id &&
        previousSong.albumId !== savedSong.albumId) ||
        (previousSong && hasSongInTracks && album.id !== savedSong.albumId)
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

      if (
        isTargetAlbum &&
        typeof savedSong.trackNumber === 'number' &&
        Number.isFinite(savedSong.trackNumber) &&
        savedSong.trackNumber >= 1 &&
        previousSong?.trackNumber !== savedSong.trackNumber
      ) {
        const repositioned = repositionTrackAtOrder(
          updatedTracks,
          savedSong.id,
          savedSong.trackNumber
        );
        if (JSON.stringify(repositioned) !== JSON.stringify(updatedTracks)) {
          updatedTracks = repositioned;
          albumChanged = true;
        }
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

