import type { SetlistSongOverride } from '../types/song';

export interface ShareableSetlistPayload {
  name: string;
  songIds: string[];
  cues?: Record<string, string>;
  overrides?: Record<string, SetlistSongOverride>;
}

function utf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUtf8(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encodes a setlist (name, song order, stage cues, and per-song key/capo overrides)
 * into a compact URL-safe token requiring zero backend storage.
 */
export function encodeShareableSetlist(payload: ShareableSetlistPayload): string {
  const cleanCues: Record<string, string> = {};
  if (payload.cues) {
    for (const [id, cue] of Object.entries(payload.cues)) {
      if (payload.songIds.includes(id) && typeof cue === 'string' && cue.trim()) {
        cleanCues[id] = cue.trim().slice(0, 120);
      }
    }
  }
  const cleanOverrides: Record<string, SetlistSongOverride> = {};
  if (payload.overrides) {
    for (const [id, ov] of Object.entries(payload.overrides)) {
      if (!payload.songIds.includes(id) || !ov) continue;
      const entry: SetlistSongOverride = {};
      if (typeof ov.semitones === 'number' && ov.semitones !== 0) {
        entry.semitones = Math.max(-11, Math.min(11, Math.round(ov.semitones)));
      }
      if (typeof ov.capoFret === 'number' && ov.capoFret > 0) {
        entry.capoFret = Math.max(0, Math.min(7, Math.round(ov.capoFret)));
      }
      if (entry.semitones !== undefined || entry.capoFret !== undefined) {
        cleanOverrides[id] = entry;
      }
    }
  }
  const compact: Record<string, unknown> = {
    n: (payload.name || 'Repertorio compartido').trim().slice(0, 80),
    s: payload.songIds
  };
  if (Object.keys(cleanCues).length > 0) compact.c = cleanCues;
  if (Object.keys(cleanOverrides).length > 0) compact.o = cleanOverrides;

  return utf8ToBase64Url(JSON.stringify(compact));
}

export function decodeShareableSetlist(encoded: string): ShareableSetlistPayload | null {
  if (!encoded || encoded.length > 16000) return null;
  try {
    const parsed = JSON.parse(base64UrlToUtf8(encoded));
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.s)) return null;
    const songIds = parsed.s.filter(
      (id: unknown): id is string => typeof id === 'string' && id.trim().length > 0
    );
    if (songIds.length === 0) return null;
    const name =
      typeof parsed.n === 'string' && parsed.n.trim()
        ? parsed.n.trim().slice(0, 80)
        : 'Repertorio compartido';
    const cues: Record<string, string> = {};
    if (parsed.c && typeof parsed.c === 'object') {
      for (const [id, cue] of Object.entries(parsed.c)) {
        if (typeof cue === 'string' && cue.trim()) cues[id] = cue.trim().slice(0, 120);
      }
    }
    const overrides: Record<string, SetlistSongOverride> = {};
    if (parsed.o && typeof parsed.o === 'object') {
      for (const [id, ov] of Object.entries(parsed.o)) {
        if (!ov || typeof ov !== 'object') continue;
        const raw = ov as Record<string, unknown>;
        const entry: SetlistSongOverride = {};
        if (typeof raw.semitones === 'number' && Number.isFinite(raw.semitones)) {
          entry.semitones = Math.max(-11, Math.min(11, Math.round(raw.semitones)));
        }
        if (typeof raw.capoFret === 'number' && Number.isFinite(raw.capoFret)) {
          entry.capoFret = Math.max(0, Math.min(7, Math.round(raw.capoFret)));
        }
        if (entry.semitones !== undefined || entry.capoFret !== undefined) {
          overrides[id] = entry;
        }
      }
    }
    return { name, songIds, cues, overrides };
  } catch {
    return null;
  }
}

export function buildShareableSetlistUrl(payload: ShareableSetlistPayload): string {
  const token = encodeShareableSetlist(payload);
  if (typeof window === 'undefined') {
    return `?setlist=${token}`;
  }
  const url = new URL(window.location.href);
  url.searchParams.set('setlist', token);
  return url.toString();
}
