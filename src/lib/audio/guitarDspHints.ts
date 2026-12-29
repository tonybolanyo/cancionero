/**
 * Pure, dependency-free helper module for building, sanitizing, and formatting
 * compact local DSP/ONNX acoustic hints (`dspHints`) sent alongside guitar audio
 * to `/api/transcribe-guitar-tab`.
 *
 * Shared between the browser client (`GuitarTabTranscriberModal` / `serverAudioClient`),
 * the Express server (`server.ts`), and unit tests so client and server enforce the
 * exact same bounds and validation rules.
 */

export type GuitarDspHintEngine = 'basic_pitch_onnx' | 'swiftf0_onnx' | 'local_dsp';
export type GuitarDspHintLink = 'h' | 'p' | '/' | '\\' | 'b';
export type GuitarDspHintOrnament = '~' | 'b';

export interface GuitarTabDspHintNote {
  stringIndex: number;
  fret: number;
  linkToNext?: GuitarDspHintLink;
  ornament?: GuitarDspHintOrnament;
}

export interface GuitarTabDspHintStep {
  timeSec: number;
  durationSec: number;
  midiNotes: number[];
  stringNotes?: GuitarTabDspHintNote[];
  chordSymbol?: string;
}

export interface GuitarTabDspHints {
  engine: GuitarDspHintEngine;
  mode: 'solo' | 'arpeggio';
  tempo?: number;
  timeSignature?: string;
  detectedKey?: string;
  chordsUsed?: string[];
  steps: GuitarTabDspHintStep[];
}

export const MAX_GUITAR_DSP_HINT_BYTES = 24_000;
export const MAX_GUITAR_DSP_HINT_STEPS = 96;
export const MAX_GUITAR_DSP_HINT_CHORDS = 24;

const ALLOWED_ENGINES = new Set<string>(['basic_pitch_onnx', 'swiftf0_onnx', 'local_dsp']);
const ALLOWED_LINKS = new Set<string>(['h', 'p', '/', '\\', 'b']);
const ALLOWED_ORNAMENTS = new Set<string>(['~', 'b']);
const SAFE_CHORD_REGEX = /^[A-G][#b]?[a-zA-Z0-9/+()b#-]{0,10}$/;
const SAFE_KEY_REGEX = /^[A-G][#b]?m?$/;
const SAFE_TIMESIG_REGEX = /^\d{1,2}\/\d{1,2}$/;

const STRING_LABELS = ['e', 'B', 'G', 'D', 'A', 'E'] as const;

export interface GuitarTabResultLikeForHints {
  mode: 'solo' | 'arpeggio';
  engine: string;
  tempo?: number;
  timeSignature?: string;
  detectedKey?: string;
  chordsUsed?: string[];
  events: Array<{
    timeSec: number;
    durationSec: number;
    midiNotes: number[];
    stringNotes?: Array<{
      stringIndex: number;
      fret: number | string;
      linkToNext?: string;
      ornament?: string;
    }>;
    chordSymbol?: string;
    isRest?: boolean;
  }>;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Extracts a compact, bounded `GuitarTabDspHints` summary from a local
 * DSP / Basic Pitch / SwiftF0 transcription result.
 */
export function buildGuitarTabDspHintsFromResult(
  result: GuitarTabResultLikeForHints,
  options?: { maxSteps?: number }
): GuitarTabDspHints | null {
  if (!result || !Array.isArray(result.events)) return null;
  const maxSteps = Math.max(1, Math.min(MAX_GUITAR_DSP_HINT_STEPS, options?.maxSteps ?? MAX_GUITAR_DSP_HINT_STEPS));
  const engine: GuitarDspHintEngine = ALLOWED_ENGINES.has(result.engine)
    ? (result.engine as GuitarDspHintEngine)
    : 'local_dsp';

  const steps: GuitarTabDspHintStep[] = [];
  for (const ev of result.events) {
    if (steps.length >= maxSteps) break;
    if (!ev || ev.isRest) continue;
    if (!Array.isArray(ev.midiNotes) || ev.midiNotes.length === 0) continue;

    const midiNotes = ev.midiNotes
      .filter((m) => Number.isFinite(m))
      .map((m) => Math.max(28, Math.min(96, Math.round(m))))
      .slice(0, 6);
    if (midiNotes.length === 0) continue;

    const timeSec = Number.isFinite(ev.timeSec) ? Math.max(0, Math.min(600, round3(ev.timeSec))) : 0;
    const durationSec = Number.isFinite(ev.durationSec)
      ? Math.max(0.02, Math.min(30, round3(ev.durationSec)))
      : 0.25;

    const stringNotes: GuitarTabDspHintNote[] = [];
    if (Array.isArray(ev.stringNotes)) {
      for (const sn of ev.stringNotes.slice(0, 6)) {
        if (
          typeof sn?.stringIndex === 'number' &&
          Number.isInteger(sn.stringIndex) &&
          sn.stringIndex >= 0 &&
          sn.stringIndex <= 5 &&
          typeof sn?.fret === 'number' &&
          Number.isFinite(sn.fret) &&
          sn.fret >= 0 &&
          sn.fret <= 24
        ) {
          const note: GuitarTabDspHintNote = {
            stringIndex: sn.stringIndex,
            fret: Math.round(sn.fret)
          };
          if (sn.linkToNext && ALLOWED_LINKS.has(sn.linkToNext)) {
            note.linkToNext = sn.linkToNext as GuitarDspHintLink;
          }
          if (sn.ornament && ALLOWED_ORNAMENTS.has(sn.ornament)) {
            note.ornament = sn.ornament as GuitarDspHintOrnament;
          }
          stringNotes.push(note);
        }
      }
    }

    const step: GuitarTabDspHintStep = {
      timeSec,
      durationSec,
      midiNotes
    };
    if (stringNotes.length > 0) step.stringNotes = stringNotes;
    if (typeof ev.chordSymbol === 'string' && SAFE_CHORD_REGEX.test(ev.chordSymbol.trim())) {
      step.chordSymbol = ev.chordSymbol.trim();
    }
    steps.push(step);
  }

  if (steps.length === 0) return null;

  const hints: GuitarTabDspHints = {
    engine,
    mode: result.mode === 'arpeggio' ? 'arpeggio' : 'solo',
    steps
  };

  if (typeof result.tempo === 'number' && Number.isFinite(result.tempo)) {
    hints.tempo = Math.max(30, Math.min(260, Math.round(result.tempo)));
  }
  if (typeof result.timeSignature === 'string' && SAFE_TIMESIG_REGEX.test(result.timeSignature.trim())) {
    hints.timeSignature = result.timeSignature.trim();
  }
  if (typeof result.detectedKey === 'string' && SAFE_KEY_REGEX.test(result.detectedKey.trim())) {
    hints.detectedKey = result.detectedKey.trim();
  }
  if (Array.isArray(result.chordsUsed)) {
    const cleanChords = result.chordsUsed
      .filter((c): c is string => typeof c === 'string')
      .map((c) => c.trim())
      .filter((c) => SAFE_CHORD_REGEX.test(c))
      .slice(0, MAX_GUITAR_DSP_HINT_CHORDS);
    if (cleanChords.length > 0) hints.chordsUsed = cleanChords;
  }

  return hints;
}

/**
 * Strictly validates and sanitizes an untrusted `dspHints` JSON payload on the server.
 * Returns `null` if missing, malformed, oversized, or containing no valid steps.
 */
export function sanitizeGuitarTabDspHints(raw: unknown): GuitarTabDspHints | null {
  if (raw === null || raw === undefined || raw === '') return null;

  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > MAX_GUITAR_DSP_HINT_BYTES) return null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  } else {
    try {
      if (JSON.stringify(raw).length > MAX_GUITAR_DSP_HINT_BYTES) return null;
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;

  const engine: GuitarDspHintEngine =
    typeof obj.engine === 'string' && ALLOWED_ENGINES.has(obj.engine)
      ? (obj.engine as GuitarDspHintEngine)
      : 'local_dsp';
  const mode: 'solo' | 'arpeggio' = obj.mode === 'arpeggio' ? 'arpeggio' : 'solo';

  if (!Array.isArray(obj.steps) || obj.steps.length === 0) return null;

  const steps: GuitarTabDspHintStep[] = [];
  for (const item of obj.steps.slice(0, MAX_GUITAR_DSP_HINT_STEPS)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;

    const rawTime = Number(rec.timeSec);
    const rawDur = Number(rec.durationSec);
    if (!Number.isFinite(rawTime) || rawTime < 0 || rawTime > 600) continue;
    const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.min(30, round3(rawDur)) : 0.25;

    if (!Array.isArray(rec.midiNotes)) continue;
    const midiNotes = rec.midiNotes
      .map((m) => Number(m))
      .filter((m) => Number.isFinite(m) && m >= 28 && m <= 96)
      .map((m) => Math.round(m))
      .slice(0, 6);
    if (midiNotes.length === 0) continue;

    const stringNotes: GuitarTabDspHintNote[] = [];
    if (Array.isArray(rec.stringNotes)) {
      for (const sn of rec.stringNotes.slice(0, 6)) {
        if (!sn || typeof sn !== 'object' || Array.isArray(sn)) continue;
        const sRec = sn as Record<string, unknown>;
        const sIdx = Number(sRec.stringIndex);
        const fret = Number(sRec.fret);
        if (
          !Number.isInteger(sIdx) ||
          sIdx < 0 ||
          sIdx > 5 ||
          !Number.isFinite(fret) ||
          fret < 0 ||
          fret > 24
        ) {
          continue;
        }
        const cleanNote: GuitarTabDspHintNote = {
          stringIndex: sIdx,
          fret: Math.round(fret)
        };
        if (typeof sRec.linkToNext === 'string' && ALLOWED_LINKS.has(sRec.linkToNext)) {
          cleanNote.linkToNext = sRec.linkToNext as GuitarDspHintLink;
        }
        if (typeof sRec.ornament === 'string' && ALLOWED_ORNAMENTS.has(sRec.ornament)) {
          cleanNote.ornament = sRec.ornament as GuitarDspHintOrnament;
        }
        stringNotes.push(cleanNote);
      }
    }

    const step: GuitarTabDspHintStep = {
      timeSec: round3(rawTime),
      durationSec,
      midiNotes
    };
    if (stringNotes.length > 0) step.stringNotes = stringNotes;
    if (typeof rec.chordSymbol === 'string' && SAFE_CHORD_REGEX.test(rec.chordSymbol.trim())) {
      step.chordSymbol = rec.chordSymbol.trim();
    }
    steps.push(step);
  }

  if (steps.length === 0) return null;

  const clean: GuitarTabDspHints = { engine, mode, steps };
  if (typeof obj.tempo === 'number' && Number.isFinite(obj.tempo)) {
    clean.tempo = Math.max(30, Math.min(260, Math.round(obj.tempo)));
  }
  if (typeof obj.timeSignature === 'string' && SAFE_TIMESIG_REGEX.test(obj.timeSignature.trim())) {
    clean.timeSignature = obj.timeSignature.trim();
  }
  if (typeof obj.detectedKey === 'string' && SAFE_KEY_REGEX.test(obj.detectedKey.trim())) {
    clean.detectedKey = obj.detectedKey.trim();
  }
  if (Array.isArray(obj.chordsUsed)) {
    const chords = obj.chordsUsed
      .filter((c): c is string => typeof c === 'string')
      .map((c) => c.trim())
      .filter((c) => SAFE_CHORD_REGEX.test(c))
      .slice(0, MAX_GUITAR_DSP_HINT_CHORDS);
    if (chords.length > 0) clean.chordsUsed = chords;
  }

  return clean;
}

/**
 * Formats sanitized local DSP/ONNX hints into a concise prompt block for Gemini.
 * Instructs the model to verify each anchor against the audio rather than copying blindly.
 */
export function formatGuitarTabDspHintsForPrompt(hints: GuitarTabDspHints): string {
  const engineLabel =
    hints.engine === 'swiftf0_onnx'
      ? 'SwiftF0 ONNX (contorno f0 continuo con técnicas expresivas)'
      : hints.engine === 'basic_pitch_onnx'
      ? 'Basic Pitch ONNX (detección neuronal polifónica)'
      : 'DSP Local (estimación espectral de notas)';

  const lines: string[] = [
    '',
    `Pistas acústicas previas detectadas localmente por ${engineLabel} (${hints.steps.length} eventos):`,
    'Úsalas como referencia temporal y de altura para refinar la tablatura contra el audio real: corrige falsos positivos/octavas de mezcla, elige posiciones más cómodas en el mástil y ajusta las duraciones rítmicas.'
  ];

  if (hints.detectedKey) {
    lines.push(`- Tonalidad local estimada: ${hints.detectedKey}`);
  }
  if (hints.chordsUsed && hints.chordsUsed.length > 0) {
    lines.push(`- Acordes detectados localmente: ${hints.chordsUsed.join(', ')}`);
  }

  lines.push('- Eventos detectados (tiempo, duración, MIDI, sugerencia cuerda:traste):');
  for (const step of hints.steps) {
    const midiStr = step.midiNotes.join(',');
    const sugParts = (step.stringNotes ?? []).map((n) => {
      const label = STRING_LABELS[n.stringIndex] ?? `c${n.stringIndex}`;
      const tech = `${n.ornament ?? ''}${n.linkToNext ?? ''}`;
      return `${label}:${n.fret}${tech}`;
    });
    const sugStr = sugParts.length > 0 ? ` sug(${sugParts.join('+')})` : '';
    const chordStr = step.chordSymbol ? ` [${step.chordSymbol}]` : '';
    lines.push(`  · t=${step.timeSec.toFixed(2)}s d=${step.durationSec.toFixed(2)}s MIDI[${midiStr}]${sugStr}${chordStr}`);
  }

  lines.push('');
  return lines.join('\n');
}
