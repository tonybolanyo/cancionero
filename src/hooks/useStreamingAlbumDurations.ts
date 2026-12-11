import { useEffect, useState } from 'react';
import { Album } from '../types/album';
import { Song } from '../types/song';
import {
  StreamingDurationLookup,
  extractSpotifyAlbumIdFromUrl,
  extractSpotifyTrackIdFromUrl,
  normalizeSoundCloudLookupUrl,
  normalizeTitleForDurationMatch
} from '../utils/albumDuration';
import { resolveAppUrl } from '../utils/appUrl';
import { isValidPlayableAudioUrl } from '../utils/markdownParser';
import { getAudioDurationSeconds } from '../lib/audio/duration';
import { IndexedDbStore } from '../services/indexedDbStore';

const STORAGE_CACHE_KEY = 'cancionero_streaming_durations_v1';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

interface PersistedStreamingCache {
  updatedAt: number;
  data: StreamingDurationLookup;
}

let memoryLookup: StreamingDurationLookup = {
  spotifyAlbums: {},
  spotifyTracks: {},
  soundcloud: {}
};
let memoryProbedAudio: Record<string, number> = {};
let cacheHydrated = false;

const attemptedStreamingKeys = new Set<string>();
const inFlightStreamingKeys = new Set<string>();
const attemptedAudioProbeSongIds = new Set<string>();
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((cb) => cb());
}

function hydrateCacheOnce() {
  if (cacheHydrated || typeof localStorage === 'undefined') return;
  cacheHydrated = true;
  try {
    const raw = localStorage.getItem(STORAGE_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as PersistedStreamingCache;
    if (!parsed || typeof parsed !== 'object' || !parsed.data) return;
    if (Date.now() - (parsed.updatedAt || 0) > CACHE_TTL_MS) {
      localStorage.removeItem(STORAGE_CACHE_KEY);
      return;
    }
    memoryLookup = {
      spotifyAlbums: parsed.data.spotifyAlbums || {},
      spotifyTracks: parsed.data.spotifyTracks || {},
      soundcloud: parsed.data.soundcloud || {}
    };
  } catch {
    // ignore storage errors
  }
}

function persistCache() {
  if (typeof localStorage === 'undefined') return;
  try {
    const payload: PersistedStreamingCache = {
      updatedAt: Date.now(),
      data: memoryLookup
    };
    localStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

export function getCachedStreamingDurationState(): {
  streamingLookup: StreamingDurationLookup;
  probedAudioDurations: Record<string, number>;
} {
  hydrateCacheOnce();
  return {
    streamingLookup: memoryLookup,
    probedAudioDurations: memoryProbedAudio
  };
}

export function recordProbedSongAudioDuration(songId: string, durationSeconds: number): void {
  if (!songId || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return;
  const rounded = Math.round(durationSeconds);
  if (memoryProbedAudio[songId] === rounded) return;
  memoryProbedAudio = {
    ...memoryProbedAudio,
    [songId]: rounded
  };
  notifyListeners();
}

function probePlayableAudioUrlDuration(url: string): Promise<number | null> {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const audioEl = document.createElement('audio');
    audioEl.preload = 'metadata';

    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      audioEl.removeEventListener('loadedmetadata', onLoaded);
      audioEl.removeEventListener('error', onError);
      audioEl.removeAttribute('src');
      audioEl.load();
      resolve(value);
    };

    const onLoaded = () => {
      const d = audioEl.duration;
      finish(Number.isFinite(d) && d > 0 ? Math.round(d) : null);
    };
    const onError = () => finish(null);
    const timeoutId = setTimeout(() => finish(null), 5000);

    audioEl.addEventListener('loadedmetadata', onLoaded);
    audioEl.addEventListener('error', onError);
    audioEl.src = url;
  });
}

/**
 * React hook that reactively resolves missing Spotify, SoundCloud, and uploaded-audio
 * durations for the given albums & songs, updating all subscribed album views in place.
 */
export function useStreamingAlbumDurations(albums: Album[], songs: Song[]) {
  const [, setVersion] = useState(0);

  useEffect(() => {
    hydrateCacheOnce();
    const onUpdate = () => setVersion((v) => v + 1);
    listeners.add(onUpdate);
    return () => {
      listeners.delete(onUpdate);
    };
  }, []);

  useEffect(() => {
    if (!albums || albums.length === 0) return;
    hydrateCacheOnce();

    const byId = new Map<string, Song>();
    const byNormTitle = new Map<string, Song>();
    for (const s of songs) {
      byId.set(s.id, s);
      const norm = normalizeTitleForDurationMatch(s.title);
      if (norm && !byNormTitle.has(norm)) byNormTitle.set(norm, s);
    }

    const spotifyUrlsToFetch: string[] = [];
    const soundcloudUrlsToFetch: string[] = [];
    const seenBatchKeys = new Set<string>();
    const songsNeedingAudioProbe: Song[] = [];

    const maybeQueueSpotify = (rawUrl?: string) => {
      if (!rawUrl) return;
      const albumId = extractSpotifyAlbumIdFromUrl(rawUrl);
      if (albumId) {
        const key = `sp:album:${albumId}`;
        if (
          !memoryLookup.spotifyAlbums?.[albumId] &&
          !attemptedStreamingKeys.has(key) &&
          !inFlightStreamingKeys.has(key) &&
          !seenBatchKeys.has(key)
        ) {
          seenBatchKeys.add(key);
          spotifyUrlsToFetch.push(rawUrl);
        }
        return;
      }
      const trackId = extractSpotifyTrackIdFromUrl(rawUrl);
      if (trackId) {
        const key = `sp:track:${trackId}`;
        if (
          !memoryLookup.spotifyTracks?.[trackId] &&
          !attemptedStreamingKeys.has(key) &&
          !inFlightStreamingKeys.has(key) &&
          !seenBatchKeys.has(key)
        ) {
          seenBatchKeys.add(key);
          spotifyUrlsToFetch.push(rawUrl);
        }
      }
    };

    const maybeQueueSoundcloud = (rawUrl?: string) => {
      const normalized = normalizeSoundCloudLookupUrl(rawUrl);
      if (!normalized) return;
      const key = `sc:${normalized}`;
      if (
        !memoryLookup.soundcloud?.[normalized] &&
        !attemptedStreamingKeys.has(key) &&
        !inFlightStreamingKeys.has(key) &&
        !seenBatchKeys.has(key)
      ) {
        seenBatchKeys.add(key);
        soundcloudUrlsToFetch.push(normalized);
      }
    };

    for (const album of albums) {
      maybeQueueSpotify(album.spotifyUrl);
      maybeQueueSoundcloud(album.soundcloudUrl);

      for (const track of album.tracks || []) {
        const song =
          (track.songId ? byId.get(track.songId) : undefined) ||
          (track.title ? byNormTitle.get(normalizeTitleForDurationMatch(track.title)) : undefined);
        if (!song) continue;

        maybeQueueSpotify(song.spotifyUrl);
        maybeQueueSoundcloud(song.soundcloudUrl);

        // Queue fallback audio probe if song lacks durationSeconds on analysis/takes
        // but has a local IndexedDB audio blob or playable audioUrl
        const hasTakeDuration = Boolean(
          song.audioTakes?.some((t) => typeof t.durationSeconds === 'number' && t.durationSeconds > 0)
        );
        const hasAnalysisDuration = Boolean(
          typeof song.audioAnalysis?.durationSeconds === 'number' && song.audioAnalysis.durationSeconds > 0
        );
        if (
          !hasTakeDuration &&
          !hasAnalysisDuration &&
          !memoryProbedAudio[song.id] &&
          !attemptedAudioProbeSongIds.has(song.id)
        ) {
          const hasLocalBlob = Boolean(song.audioTakes?.some((t) => Boolean(t.localBlobKey)));
          const hasPlayableUrl = Boolean(
            isValidPlayableAudioUrl(song.audioUrl) ||
            song.audioTakes?.some((t) => isValidPlayableAudioUrl(t.audioUrl))
          );
          if (hasLocalBlob || hasPlayableUrl) {
            songsNeedingAudioProbe.push(song);
          }
        }
      }
    }

    let cancelled = false;

    // 1. Fetch streaming metadata batch (Spotify & SoundCloud)
    if (spotifyUrlsToFetch.length > 0 || soundcloudUrlsToFetch.length > 0) {
      const batchKeys = Array.from(seenBatchKeys);
      batchKeys.forEach((k) => inFlightStreamingKeys.add(k));

      void (async () => {
        try {
          const res = await fetch(resolveAppUrl('api/streaming/durations'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json'
            },
            body: JSON.stringify({
              spotifyUrls: spotifyUrlsToFetch,
              soundcloudUrls: soundcloudUrlsToFetch
            })
          });

          if (!res.ok) return;
          const payload = await res.json();
          if (!payload?.success || cancelled) return;

          const nextAlbums = { ...(memoryLookup.spotifyAlbums || {}), ...(payload.spotifyAlbums || {}) };
          const nextTracks = { ...(memoryLookup.spotifyTracks || {}), ...(payload.spotifyTracks || {}) };
          const nextSc = { ...(memoryLookup.soundcloud || {}), ...(payload.soundcloud || {}) };

          memoryLookup = {
            spotifyAlbums: nextAlbums,
            spotifyTracks: nextTracks,
            soundcloud: nextSc
          };
          persistCache();
          notifyListeners();
        } catch {
          // Best-effort: fallback to uploaded audio files seamlessly
        } finally {
          batchKeys.forEach((k) => {
            inFlightStreamingKeys.delete(k);
            attemptedStreamingKeys.add(k);
          });
        }
      })();
    }

    // 2. Probe local/direct uploaded audio files lacking cached durationSeconds
    if (songsNeedingAudioProbe.length > 0) {
      void (async () => {
        let updatedAny = false;
        const nextProbed = { ...memoryProbedAudio };

        for (const song of songsNeedingAudioProbe.slice(0, 12)) {
          if (cancelled) break;
          attemptedAudioProbeSongIds.add(song.id);

          try {
            const primaryTake = song.primaryAudioTakeId
              ? song.audioTakes?.find((t) => t.id === song.primaryAudioTakeId)
              : song.audioTakes?.[0];
            const blobKey =
              primaryTake?.localBlobKey ||
              song.audioTakes?.find((t) => Boolean(t.localBlobKey))?.localBlobKey;

            if (blobKey && IndexedDbStore.isAvailable()) {
              const stored = await IndexedDbStore.getAudioBlob(blobKey);
              if (stored?.blob) {
                const sec = await getAudioDurationSeconds(stored.blob);
                if (sec > 0) {
                  nextProbed[song.id] = sec;
                  updatedAny = true;
                  continue;
                }
              }
            }

            const candidateUrl =
              (isValidPlayableAudioUrl(primaryTake?.audioUrl) ? primaryTake?.audioUrl : undefined) ||
              (isValidPlayableAudioUrl(song.audioUrl) ? song.audioUrl : undefined) ||
              song.audioTakes?.find((t) => isValidPlayableAudioUrl(t.audioUrl))?.audioUrl;

            if (candidateUrl) {
              const sec = await probePlayableAudioUrlDuration(candidateUrl);
              if (sec && sec > 0) {
                nextProbed[song.id] = sec;
                updatedAny = true;
              }
            }
          } catch {
            // Ignore probe failures for individual audio files
          }
        }

        if (updatedAny && !cancelled) {
          memoryProbedAudio = nextProbed;
          notifyListeners();
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [albums, songs]);

  return getCachedStreamingDurationState();
}
