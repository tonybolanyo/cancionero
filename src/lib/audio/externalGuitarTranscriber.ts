/**
 * Optional external microservice connector for dedicated polyphonic guitar
 * transcription backends (e.g. FretNet string-and-fret models or YourMT3+).
 *
 * The backend URL and optional bearer token live strictly on the server
 * (`GUITAR_TRANSCRIBER_URL` / `GUITAR_TRANSCRIBER_TOKEN`).
 */

import { resolveAppUrl } from '../../utils/appUrl';

export type ExternalGuitarModelKind = 'fretnet' | 'yourmt3' | 'generic';

export interface ExternalGuitarTranscriberStatus {
  configured: boolean;
  available: boolean;
  model: ExternalGuitarModelKind;
  supportsFretboard: boolean;
  reason?: string;
}

export interface ExternalGuitarNormalizedNote {
  stringIndex?: number;
  fret?: number;
  midi?: number;
  linkToNext?: 'h' | 'p' | '/' | '\\' | 'b';
  ornament?: '~' | 'b';
}

export interface ExternalGuitarNormalizedStep {
  timeSec: number;
  durationSec: number;
  chordSymbol?: string;
  notes: ExternalGuitarNormalizedNote[];
}

export interface ExternalGuitarNormalizedPayload {
  model: ExternalGuitarModelKind;
  mode: 'solo' | 'arpeggio';
  title?: string;
  detectedKey?: string;
  tempo?: number;
  timeSignature?: string;
  chordsUsed?: string[];
  hasExplicitFretboard: boolean;
  notesSummary?: string;
  steps: ExternalGuitarNormalizedStep[];
}

const ALLOWED_LINKS = new Set<string>(['h', 'p', '/', '\\', 'b']);
const ALLOWED_ORNAMENTS = new Set<string>(['~', 'b']);
const SAFE_CHORD_REGEX = /^[A-G][#b]?[a-zA-Z0-9/+()b#-]{0,10}$/;
const SAFE_KEY_REGEX = /^[A-G][#b]?m?$/;
const SAFE_TIMESIG_REGEX = /^\d{1,2}\/\d{1,2}$/;

const BLOCKED_METADATA_HOSTS = new Set<string>([
  '169.254.169.254',
  '0.0.0.0',
  '::',
  '[::]',
  'metadata.google.internal',
  'metadata.internal',
  'metadata'
]);

/**
 * Validates an external microservice base URL (server-side env config).
 * Allows only `http:` / `https:` without embedded credentials and blocks
 * cloud instance metadata and link-local addresses.
 */
export function validateExternalTranscriberUrl(raw?: string | null): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (BLOCKED_METADATA_HOSTS.has(host)) return null;
    if (
      host.startsWith('169.254.') ||
      host.startsWith('fe80:') ||
      host.startsWith('::ffff:169.254.') ||
      host.startsWith('::ffff:a9fe:')
    ) {
      return null;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function normalizeExternalModelKind(raw?: string | null): ExternalGuitarModelKind {
  const lower = String(raw || '').trim().toLowerCase();
  if (lower.includes('fretnet')) return 'fretnet';
  if (lower.includes('yourmt3') || lower.includes('mt3')) return 'yourmt3';
  return 'generic';
}

/**
 * Checks whether the optional FretNet / YourMT3+ backend is configured on the server.
 */
export async function probeExternalGuitarTranscriberAvailability(
  signal?: AbortSignal
): Promise<ExternalGuitarTranscriberStatus> {
  try {
    const response = await fetch(resolveAppUrl('api/transcribe-guitar-tab/external/status'), {
      method: 'GET',
      credentials: 'include',
      signal
    });
    if (!response.ok) {
      return {
        configured: false,
        available: false,
        model: 'fretnet',
        supportsFretboard: false,
        reason: `Servicio externo no disponible (${response.status}).`
      };
    }
    const payload = await response.json();
    const model = normalizeExternalModelKind(payload?.model);
    return {
      configured: Boolean(payload?.configured),
      available: Boolean(payload?.available),
      model,
      supportsFretboard:
        typeof payload?.supportsFretboard === 'boolean'
          ? payload.supportsFretboard
          : model === 'fretnet'
    };
  } catch (err) {
    return {
      configured: false,
      available: false,
      model: 'fretnet',
      supportsFretboard: false,
      reason: err instanceof Error ? err.message : 'Error consultando disponibilidad externa.'
    };
  }
}

function sanitizeTechnique(raw: unknown): {
  linkToNext?: 'h' | 'p' | '/' | '\\' | 'b';
  ornament?: '~' | 'b';
} {
  const value = String(raw || '').trim().toLowerCase();
  if (!value) return {};
  if (value === 'hammer' || value === 'hammer-on' || value === 'h') return { linkToNext: 'h' };
  if (value === 'pull' || value === 'pull-off' || value === 'p') return { linkToNext: 'p' };
  if (value === 'slide-up' || value === '/') return { linkToNext: '/' };
  if (value === 'slide-down' || value === '\\') return { linkToNext: '\\' };
  if (value === 'bend' || value === 'b') return { linkToNext: 'b', ornament: 'b' };
  if (value === 'vibrato' || value === '~') return { ornament: '~' };
  return {};
}

function parseSingleNoteObject(raw: unknown): {
  timeSec: number;
  durationSec: number;
  note: ExternalGuitarNormalizedNote;
  chordSymbol?: string;
} | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const rawTime = Number(obj.timeSec ?? obj.onset ?? obj.startTime ?? obj.start ?? 0);
  const rawDur = Number(obj.durationSec ?? obj.duration ?? (obj.endTime !== undefined ? Number(obj.endTime) - rawTime : 0.25));
  if (!Number.isFinite(rawTime) || rawTime < 0 || rawTime > 600) return null;
  const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.min(30, rawDur) : 0.25;

  const note: ExternalGuitarNormalizedNote = {};

  // FretNet / string+fret coordinates (0=high e .. 5=low E)
  const rawStr = obj.stringIndex ?? obj.string;
  const rawFret = obj.fret;
  if (rawStr !== undefined && rawFret !== undefined) {
    const sIdx = Number(rawStr);
    const fret = Number(rawFret);
    if (Number.isInteger(sIdx) && sIdx >= 0 && sIdx <= 5 && Number.isFinite(fret) && fret >= 0 && fret <= 24) {
      note.stringIndex = sIdx;
      note.fret = Math.round(fret);
    }
  }

  // MIDI pitch (YourMT3+ / symbolic transcriptions)
  const rawMidi = obj.midi ?? obj.pitch ?? obj.midiNote;
  if (rawMidi !== undefined) {
    const midi = Number(rawMidi);
    if (Number.isFinite(midi) && midi >= 28 && midi <= 96) {
      note.midi = Math.round(midi);
    }
  }

  if (note.stringIndex === undefined && note.midi === undefined) return null;

  const tech = sanitizeTechnique(obj.technique);
  const rawLink = typeof obj.linkToNext === 'string' && ALLOWED_LINKS.has(obj.linkToNext)
    ? (obj.linkToNext as 'h' | 'p' | '/' | '\\' | 'b')
    : tech.linkToNext;
  const rawOrn = typeof obj.ornament === 'string' && ALLOWED_ORNAMENTS.has(obj.ornament)
    ? (obj.ornament as '~' | 'b')
    : tech.ornament;

  if (rawLink) note.linkToNext = rawLink;
  if (rawOrn) note.ornament = rawOrn;

  const chordSymbol =
    typeof obj.chordSymbol === 'string' && SAFE_CHORD_REGEX.test(obj.chordSymbol.trim())
      ? obj.chordSymbol.trim()
      : undefined;

  return {
    timeSec: Math.round(rawTime * 1000) / 1000,
    durationSec: Math.round(durationSec * 1000) / 1000,
    note,
    chordSymbol
  };
}

/**
 * Normalizes JSON responses from FretNet, YourMT3+, or compatible guitar transcription
 * microservices into a unified, validated step timeline.
 */
export function normalizeExternalGuitarResponse(
  raw: unknown,
  defaults?: {
    model?: ExternalGuitarModelKind;
    mode?: 'solo' | 'arpeggio';
    tempo?: number;
    timeSignature?: string;
    clusterWindowSec?: number;
  }
): ExternalGuitarNormalizedPayload {
  const clusterWindowSec = defaults?.clusterWindowSec ?? 0.045;
  const fallbackModel = defaults?.model ?? 'generic';

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      model: fallbackModel,
      mode: defaults?.mode ?? 'solo',
      hasExplicitFretboard: false,
      steps: []
    };
  }

  const root = raw as Record<string, unknown>;
  const nested =
    root.transcription && typeof root.transcription === 'object' && !Array.isArray(root.transcription)
      ? (root.transcription as Record<string, unknown>)
      : root;

  const model = normalizeExternalModelKind(
    String(nested.model ?? root.model ?? fallbackModel)
  );
  const mode: 'solo' | 'arpeggio' =
    nested.mode === 'arpeggio'
      ? 'arpeggio'
      : nested.mode === 'solo'
      ? 'solo'
      : defaults?.mode ?? 'solo';

  const steps: ExternalGuitarNormalizedStep[] = [];
  let hasExplicitFretboard = false;

  // Format A: pre-grouped `steps[]` (FretNet custom / Cancionero compatible)
  if (Array.isArray(nested.steps) && nested.steps.length > 0) {
    let runningTime = 0;
    const tempo = Number.isFinite(Number(nested.tempo ?? defaults?.tempo))
      ? Math.max(30, Math.min(260, Math.round(Number(nested.tempo ?? defaults?.tempo))))
      : 96;
    const secPerBeat = 60 / tempo;

    for (const rawStep of nested.steps.slice(0, 240)) {
      if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) continue;
      const st = rawStep as Record<string, unknown>;
      const tSec = Number.isFinite(Number(st.timeSec ?? st.onset))
        ? Math.max(0, Math.min(600, Number(st.timeSec ?? st.onset)))
        : runningTime;
      const durSec = Number.isFinite(Number(st.durationSec))
        ? Math.max(0.02, Math.min(30, Number(st.durationSec)))
        : Number.isFinite(Number(st.durationBeats))
        ? Math.max(0.05, Math.min(16, Number(st.durationBeats))) * secPerBeat
        : 0.25;
      const stepNotes: ExternalGuitarNormalizedNote[] = [];
      if (Array.isArray(st.notes)) {
        for (const n of st.notes.slice(0, 6)) {
          const parsed = parseSingleNoteObject({ ...(n as object), timeSec: tSec, durationSec: durSec });
          if (!parsed) continue;
          if (parsed.note.stringIndex !== undefined && parsed.note.fret !== undefined) {
            hasExplicitFretboard = true;
          }
          stepNotes.push(parsed.note);
        }
      }
      if (stepNotes.length === 0) continue;
      const chordSymbol =
        typeof st.chordSymbol === 'string' && SAFE_CHORD_REGEX.test(st.chordSymbol.trim())
          ? st.chordSymbol.trim()
          : undefined;
      steps.push({
        timeSec: Math.round(tSec * 1000) / 1000,
        durationSec: Math.round(durSec * 1000) / 1000,
        ...(chordSymbol ? { chordSymbol } : {}),
        notes: stepNotes
      });
      runningTime = tSec + durSec;
    }
  } else if (Array.isArray(nested.notes) && nested.notes.length > 0) {
    // Format B: flat `notes[]` (typical FretNet & YourMT3+ output) — cluster simultaneous attacks
    const parsedNotes: Array<{
      timeSec: number;
      durationSec: number;
      note: ExternalGuitarNormalizedNote;
      chordSymbol?: string;
    }> = [];

    for (const rawNote of nested.notes.slice(0, 600)) {
      const obj = rawNote as Record<string, unknown>;
      // Skip explicit non-guitar instruments if a multi-track MT3 response labels them
      if (typeof obj?.instrument === 'string') {
        const inst = obj.instrument.toLowerCase();
        if (inst && !inst.includes('guitar') && !inst.includes('string') && !inst.includes('nylon') && !inst.includes('acoustic') && !inst.includes('electric')) {
          continue;
        }
      }
      const parsed = parseSingleNoteObject(rawNote);
      if (!parsed) continue;
      if (parsed.note.stringIndex !== undefined && parsed.note.fret !== undefined) {
        hasExplicitFretboard = true;
      }
      parsedNotes.push(parsed);
    }

    parsedNotes.sort((a, b) => a.timeSec - b.timeSec);
    for (const item of parsedNotes) {
      const prev = steps[steps.length - 1];
      if (prev && Math.abs(item.timeSec - prev.timeSec) <= clusterWindowSec && prev.notes.length < 6) {
        prev.notes.push(item.note);
        prev.durationSec = Math.max(prev.durationSec, item.durationSec);
        if (!prev.chordSymbol && item.chordSymbol) prev.chordSymbol = item.chordSymbol;
      } else {
        steps.push({
          timeSec: item.timeSec,
          durationSec: item.durationSec,
          ...(item.chordSymbol ? { chordSymbol: item.chordSymbol } : {}),
          notes: [item.note]
        });
      }
    }
  }

  const cleanTempo = Number.isFinite(Number(nested.tempo ?? defaults?.tempo))
    ? Math.max(30, Math.min(260, Math.round(Number(nested.tempo ?? defaults?.tempo))))
    : undefined;
  const rawTs = typeof nested.timeSignature === 'string' ? nested.timeSignature.trim() : defaults?.timeSignature;
  const cleanTs = rawTs && SAFE_TIMESIG_REGEX.test(rawTs) ? rawTs : undefined;
  const rawKey = typeof nested.detectedKey === 'string' ? nested.detectedKey.trim() : undefined;
  const cleanKey = rawKey && SAFE_KEY_REGEX.test(rawKey) ? rawKey : undefined;
  const chordsUsed = Array.isArray(nested.chordsUsed)
    ? nested.chordsUsed
        .filter((c): c is string => typeof c === 'string')
        .map((c) => c.trim())
        .filter((c) => SAFE_CHORD_REGEX.test(c))
        .slice(0, 24)
    : undefined;

  return {
    model,
    mode,
    ...(typeof nested.title === 'string' && nested.title.trim() ? { title: nested.title.trim().slice(0, 60) } : {}),
    ...(cleanKey ? { detectedKey: cleanKey } : {}),
    ...(cleanTempo ? { tempo: cleanTempo } : {}),
    ...(cleanTs ? { timeSignature: cleanTs } : {}),
    ...(chordsUsed && chordsUsed.length > 0 ? { chordsUsed } : {}),
    hasExplicitFretboard,
    ...(typeof nested.notesSummary === 'string' && nested.notesSummary.trim()
      ? { notesSummary: nested.notesSummary.trim().slice(0, 240) }
      : {}),
    steps
  };
}
