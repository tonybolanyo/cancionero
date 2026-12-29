import type { SavedMusicalSection } from '../../types/song';
import { resolveAppUrl } from '../../utils/appUrl';

export type StemName = 'vocals' | 'bass' | 'drums' | 'other' | 'guitar' | 'piano';

export interface StemBuffers {
  vocals?: Float32Array;
  bass?: Float32Array;
  drums?: Float32Array;
  other?: Float32Array;
  guitar?: Float32Array;
  piano?: Float32Array;
}

export interface StemSeparationAvailability {
  configured: boolean;
  available: boolean;
  stems: StemName[];
  reason?: string;
}

export interface SectionVocalActivity {
  sectionId: string;
  rms: number;
  isVocal: boolean;
  vocalConfidence: number;
}

export interface StemRoutingResult {
  mode: 'full_stems' | 'pseudo_mid_side' | 'mix_fallback';
  /** Signal routed for bass pitch / lowestMidi / inversion estimation. */
  bassSignal?: Float32Array;
  /** Signal routed for clean harmonic HPCP & chord recognition (prefers guitar+piano+other). */
  harmonySignal?: Float32Array;
  /** Dedicated guitar stem signal when available (falls back to other or mix). */
  guitarSignal?: Float32Array;
  /** Dedicated piano/keys stem signal when available (falls back to other or mix). */
  pianoSignal?: Float32Array;
  /** Signal routed for percussive onset / beat tracking. */
  rhythmSignal?: Float32Array;
  /** Signal routed for RMS VAD vocal presence detection. */
  vocalSignal?: Float32Array;
  availableStems: StemName[];
  notes: string[];
}

const ALL_STEM_ORDER: readonly StemName[] = [
  'vocals',
  'bass',
  'drums',
  'other',
  'guitar',
  'piano'
] as const;

/**
 * Checks whether an optional external stem backend (e.g. Demucs via STEM_SEPARATOR_URL)
 * is configured on the server.
 */
export async function probeStemSeparatorAvailability(
  signal?: AbortSignal
): Promise<StemSeparationAvailability> {
  try {
    const response = await fetch(resolveAppUrl('api/separate-stems/status'), {
      method: 'GET',
      credentials: 'include',
      signal
    });
    if (!response.ok) {
      return {
        configured: false,
        available: false,
        stems: [],
        reason: `Servicio de estado de stems no disponible (${response.status}).`
      };
    }
    const payload = await response.json();
    return {
      configured: Boolean(payload?.configured),
      available: Boolean(payload?.available),
      stems: Array.isArray(payload?.stems) ? payload.stems : ['vocals', 'bass', 'drums', 'other']
    };
  } catch (err) {
    return {
      configured: false,
      available: false,
      stems: [],
      reason: err instanceof Error ? err.message : 'Error consultando disponibilidad de stems.'
    };
  }
}

/**
 * Sums the available harmonic stems (`guitar`, `piano`, `other`) into a single
 * clean mono signal (free of vocals, drums, and bass) for chord/key recognition.
 * Returns the original array directly when only one harmonic stem is present.
 */
export function mixHarmonicStems(stems: StemBuffers): Float32Array | undefined {
  const candidates: Float32Array[] = [];
  if (stems.guitar && stems.guitar.length > 0) candidates.push(stems.guitar);
  if (stems.piano && stems.piano.length > 0) candidates.push(stems.piano);
  if (stems.other && stems.other.length > 0) candidates.push(stems.other);

  if (candidates.length === 0) return undefined;
  if (candidates.length === 1) return candidates[0];

  const maxLen = candidates.reduce((m, arr) => Math.max(m, arr.length), 0);
  const out = new Float32Array(maxLen);
  const scale = 1 / Math.sqrt(candidates.length);
  for (let i = 0; i < maxLen; i++) {
    let sum = 0;
    for (let k = 0; k < candidates.length; k++) {
      const arr = candidates[k];
      if (i < arr.length) sum += arr[i];
    }
    const v = sum * scale;
    out[i] = v > 1 ? 1 : v < -1 ? -1 : v;
  }
  return out;
}

/**
 * Computes per-section RMS vocal activity detection from an isolated (or center-enhanced)
 * vocal signal to accurately populate `isVocal` on `SavedMusicalSection`.
 */
export function computeVocalActivityFromStem(
  vocalSignal: Float32Array,
  sampleRate: number,
  sections: SavedMusicalSection[]
): SectionVocalActivity[] {
  if (
    !vocalSignal ||
    vocalSignal.length === 0 ||
    !Number.isFinite(sampleRate) ||
    sampleRate <= 0 ||
    sections.length === 0
  ) {
    return [];
  }

  const rawRms: number[] = [];
  for (const sec of sections) {
    const startIdx = Math.max(0, Math.min(vocalSignal.length, Math.floor(sec.startTime * sampleRate)));
    const endIdx = Math.max(startIdx, Math.min(vocalSignal.length, Math.ceil(sec.endTime * sampleRate)));
    const count = endIdx - startIdx;
    if (count === 0) {
      rawRms.push(0);
      continue;
    }
    let sumSq = 0;
    for (let i = startIdx; i < endIdx; i++) {
      const s = vocalSignal[i];
      sumSq += s * s;
    }
    rawRms.push(Math.sqrt(sumSq / count));
  }

  const peakRms = Math.max(1e-6, ...rawRms);
  const absoluteFloor = 0.008;
  const relativeThreshold = Math.max(absoluteFloor, peakRms * 0.28);

  return sections.map((sec, idx) => {
    const rms = rawRms[idx];
    const ratio = rms / peakRms;
    const isVocal = rms >= relativeThreshold;
    const vocalConfidence = Number(Math.max(0, Math.min(1, ratio)).toFixed(3));
    return {
      sectionId: sec.id,
      rms: Number(rms.toFixed(5)),
      isVocal,
      vocalConfidence
    };
  });
}

/**
 * Applies stem-based RMS VAD flags onto a section array without mutating inputs.
 */
export function applyVocalActivityToSections(
  sections: SavedMusicalSection[],
  activity: SectionVocalActivity[]
): SavedMusicalSection[] {
  if (activity.length === 0) return sections;
  const map = new Map(activity.map((a) => [a.sectionId, a]));
  return sections.map((sec) => {
    const hit = map.get(sec.id);
    if (!hit) return sec;
    return {
      ...sec,
      isVocal: hit.isVocal
    };
  });
}

/**
 * Lightweight browser-native Mid/Side + 1st-order low-pass pseudo-separation fallback
 * when no external Demucs stems are provided.
 *
 * - `bass`: mono signal low-passed near `cutoffHz` (default 180 Hz)
 * - `other`: stereo side difference enhanced to attenuate center-panned lead vocals
 * - `vocals`: stereo center approximation minus heavy sub-bass
 */
export function extractStereoMidSidePseudoStems(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  options?: { bassCutoffHz?: number }
): Required<Pick<StemBuffers, 'bass' | 'other' | 'vocals'>> {
  const n = Math.min(left.length, right.length);
  const bass = new Float32Array(n);
  const other = new Float32Array(n);
  const vocals = new Float32Array(n);
  if (n === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return { bass, other, vocals };
  }

  const cutoffHz = options?.bassCutoffHz ?? 180;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / sampleRate;
  const alpha = dt / (rc + dt);

  let lp = 0;
  for (let i = 0; i < n; i++) {
    const mid = 0.5 * (left[i] + right[i]);
    const side = 0.5 * (left[i] - right[i]);
    lp += alpha * (mid - lp);
    bass[i] = lp;
    // Side carries wide panned instruments; blend a mild attenuated mid tail so mono harmony survives
    other[i] = side * 0.9 + (mid - lp) * 0.25;
    // Vocal proxy favors mid above sub-bass minus side bleed
    vocals[i] = mid - lp - Math.abs(side) * 0.15;
  }

  return { bass, other, vocals };
}

/**
 * Routes each downstream MIR analysis task to the cleanest available stem:
 * - `bass`                  -> bass pitch / lowestMidi / inversion filter
 * - `guitar+piano+other`    -> clean harmonic HPCP & chord recognition (BTC-170 / Viterbi)
 * - `guitar`                -> solo/arpeggio tab transcription (falls back to `other` or mix)
 * - `piano`                 -> dedicated keyboard reference signal
 * - `drums`                 -> onset strength & beat tracking
 * - `vocals`                -> RMS VAD section `isVocal` detection
 */
export function routeAnalysisByStems(
  stems: StemBuffers,
  options?: { mixFallback?: Float32Array; isPseudoSeparation?: boolean }
): StemRoutingResult {
  const availableStems: StemName[] = ALL_STEM_ORDER.filter(
    (name) => Boolean(stems[name] && stems[name]!.length > 0)
  );
  const mix = options?.mixFallback;
  const notes: string[] = [];

  if (availableStems.length === 0) {
    return {
      mode: 'mix_fallback',
      bassSignal: mix,
      harmonySignal: mix,
      guitarSignal: mix,
      pianoSignal: mix,
      rhythmSignal: mix,
      vocalSignal: mix,
      availableStems: [],
      notes: ['Sin stems separados: todos los módulos usan la mezcla completa.']
    };
  }

  const mode: StemRoutingResult['mode'] = options?.isPseudoSeparation
    ? 'pseudo_mid_side'
    : 'full_stems';

  const mixedHarmony = mixHarmonicStems(stems);
  const bassSignal = stems.bass ?? mix;
  const harmonySignal = mixedHarmony ?? mix;
  const guitarSignal = stems.guitar ?? stems.other ?? mix;
  const pianoSignal = stems.piano ?? stems.other ?? mix;
  const rhythmSignal = stems.drums ?? mix;
  const vocalSignal = stems.vocals ?? mix;

  if (stems.bass) notes.push('Bajo (lowestMidi/inversiones) enrutado al stem `bass`.');
  if (stems.guitar || stems.piano) {
    const harmonicParts = [
      stems.guitar ? 'guitar' : null,
      stems.piano ? 'piano' : null,
      stems.other ? 'other' : null
    ]
      .filter(Boolean)
      .join(' + ');
    notes.push(`Armonía/acordes (HPCP y BTC-170) enrutados a ${harmonicParts}.`);
  } else if (stems.other) {
    notes.push('HPCP/acordes enrutados al stem `other` (sin voz ni batería).');
  }
  if (stems.guitar) notes.push('Transcripción de solos/arpegios lista con stem `guitar` aislado.');
  if (stems.piano) notes.push('Stem `piano` disponible como referencia armónica adicional.');
  if (stems.drums) notes.push('Onsets/beats enrutados al stem `drums`.');
  if (stems.vocals) notes.push('VAD de secciones (`isVocal`) enrutado al stem `vocals`.');

  return {
    mode,
    bassSignal,
    harmonySignal,
    guitarSignal,
    pianoSignal,
    rhythmSignal,
    vocalSignal,
    availableStems,
    notes
  };
}
