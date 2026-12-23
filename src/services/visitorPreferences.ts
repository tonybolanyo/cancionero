import { useCallback, useEffect, useState } from 'react';
import type { AccidentalPreference } from '../utils/markdownParser';
import type { InstrumentType } from '../lib/music/chordDiagrams';

export interface VisitorSongPreference {
  semitones?: number;
  capoFret?: number;
  accidentalPreference?: AccidentalPreference;
  instrument?: InstrumentType;
}

interface VisitorPreferencesState {
  favorites: string[];
  songPrefs: Record<string, VisitorSongPreference>;
}

const STORAGE_KEY = 'cancionero_visitor_prefs_v1';
const CHANGE_EVENT = 'cancionero:visitor-prefs-change';

const EMPTY_STATE: VisitorPreferencesState = {
  favorites: [],
  songPrefs: {}
};

function readState(): VisitorPreferencesState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return EMPTY_STATE;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw);
    const favorites: string[] = Array.isArray(parsed?.favorites)
      ? Array.from(
          new Set<string>(
            parsed.favorites.filter(
              (id: unknown): id is string => typeof id === 'string' && Boolean(id.trim())
            )
          )
        )
      : [];
    const songPrefs: Record<string, VisitorSongPreference> = {};
    if (parsed?.songPrefs && typeof parsed.songPrefs === 'object') {
      for (const [songId, val] of Object.entries(parsed.songPrefs)) {
        if (!songId || !val || typeof val !== 'object') continue;
        const v = val as Record<string, unknown>;
        const pref: VisitorSongPreference = {};
        if (typeof v.semitones === 'number' && Number.isFinite(v.semitones)) {
          pref.semitones = Math.max(-11, Math.min(11, Math.round(v.semitones)));
        }
        if (typeof v.capoFret === 'number' && Number.isFinite(v.capoFret)) {
          pref.capoFret = Math.max(0, Math.min(7, Math.round(v.capoFret)));
        }
        if (v.accidentalPreference === 'sharps' || v.accidentalPreference === 'flats') {
          pref.accidentalPreference = v.accidentalPreference;
        }
        if (v.instrument === 'guitar' || v.instrument === 'ukulele' || v.instrument === 'piano') {
          pref.instrument = v.instrument;
        }
        if (Object.keys(pref).length > 0) {
          songPrefs[songId] = pref;
        }
      }
    }
    return { favorites, songPrefs };
  } catch {
    return EMPTY_STATE;
  }
}

function writeState(state: VisitorPreferencesState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  } catch {
    // ignore storage quota errors for optional visitor preferences
  }
}

export const VisitorPreferencesService = {
  getFavorites(): string[] {
    return readState().favorites;
  },

  isFavorite(songId: string): boolean {
    if (!songId) return false;
    return readState().favorites.includes(songId);
  },

  toggleFavorite(songId: string): boolean {
    if (!songId) return false;
    const state = readState();
    const exists = state.favorites.includes(songId);
    const favorites = exists
      ? state.favorites.filter((id) => id !== songId)
      : [...state.favorites, songId];
    writeState({ ...state, favorites });
    return !exists;
  },

  getSongPreference(songId: string): VisitorSongPreference {
    if (!songId) return {};
    return readState().songPrefs[songId] || {};
  },

  updateSongPreference(songId: string, patch: VisitorSongPreference): void {
    if (!songId) return;
    const state = readState();
    const current = state.songPrefs[songId] || {};
    const merged: VisitorSongPreference = { ...current, ...patch };

    // Remove default-only entries to keep localStorage tiny
    if (merged.semitones === 0) delete merged.semitones;
    if (merged.capoFret === 0) delete merged.capoFret;

    const nextPrefs = { ...state.songPrefs };
    if (Object.keys(merged).length === 0) {
      delete nextPrefs[songId];
    } else {
      nextPrefs[songId] = merged;
    }
    writeState({ ...state, songPrefs: nextPrefs });
  }
};

export function useVisitorPreferences() {
  const [state, setState] = useState<VisitorPreferencesState>(() => readState());

  useEffect(() => {
    const sync = () => setState(readState());
    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) sync();
    };
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const toggleFavorite = useCallback((songId: string) => {
    return VisitorPreferencesService.toggleFavorite(songId);
  }, []);

  const isFavorite = useCallback(
    (songId: string) => state.favorites.includes(songId),
    [state.favorites]
  );

  const getSongPreference = useCallback(
    (songId: string) => state.songPrefs[songId] || {},
    [state.songPrefs]
  );

  const updateSongPreference = useCallback(
    (songId: string, patch: VisitorSongPreference) => {
      VisitorPreferencesService.updateSongPreference(songId, patch);
    },
    []
  );

  return {
    favorites: state.favorites,
    favoriteCount: state.favorites.length,
    isFavorite,
    toggleFavorite,
    getSongPreference,
    updateSongPreference
  };
}
