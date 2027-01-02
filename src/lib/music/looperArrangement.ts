/**
 * Progressive Looper Live Arrangement Planner
 *
 * Generates practical, low-bank live looping scripts tailored for single-track
 * pedals (default: Boss RC-20XL with 1 active phrase, single-level UNDO/REDO,
 * STOP silence breaks, and minimal phrase switching) as well as multi-track
 * loopers (e.g. Boss RC-50).
 *
 * Musical design principles:
 *  1. Minimize total phrases/banks (group sections sharing the same harmony or
 *     use a single groove/percussive loop when the song has 3+ distinct chord progressions).
 *  2. Progressive dynamic arc: NEVER build the full loop during the intro.
 *     Introduce layers organically as the song evolves.
 *  3. Authentic Boss RC-20XL hardware rules:
 *     - Strictly 1-level UNDO/REDO buffer (only peels back/restores the LAST overdub).
 *     - Never records a new overdub while an undoable layer is waiting to be redone.
 *     - Uses explicit SILENCIO (STOP) breaks for contrast before choruses, bridges, or endings.
 *
 * Pure zero-DOM module safe for browser, Stage Mode, PDF generator, and Node tests.
 */

import { parseLyricsDocumentBlocks } from './tabNotation';
import { extractSectionProgressions } from './midiExporter';
import type { ParsedRhythmBlock } from './rhythmNotation';
import type { SavedAudioAnalysis } from '../../types/song';

export type LooperPedalProfile = 'rc20xl' | 'multitrack';

export type LooperStrategyMode = 'auto' | 'groove_single' | 'harmonic_minimal';

export type LooperStructureSourcePref = 'auto' | 'analysis' | 'lyrics';

export type LooperActionType =
  | 'live'
  | 'rec'
  | 'overdub'
  | 'undo'
  | 'redo'
  | 'silence'
  | 'switch'
  | 'play';

export interface LooperLayerDef {
  id: string;
  label: string;
  shortLabel: string;
  source: 'percussion' | 'strum' | 'tab' | 'bass' | 'harmony';
  detail: string;
}

export interface LooperPhraseBank {
  id: string;
  /** e.g. 'Frase 1' (RC-20XL) or 'Pista A' (multitrack) */
  label: string;
  shortCode: string;
  role: 'groove' | 'harmonic';
  chordProgression?: string;
  sections: string[];
  summary: string;
  layers: LooperLayerDef[];
}

export interface LooperSectionCue {
  id: string;
  sectionIndex: number;
  sectionTitle: string;
  sectionKind: SectionKind;
  phraseId: string;
  phraseShortCode: string;
  action: LooperActionType;
  actionLabel: string;
  shortBadge: string;
  pedalInstruction: string;
  layerAddedOrRemoved?: string;
  /** Layers currently audible in the loop during this section */
  activeLayers: string[];
  /** Layer currently sitting in the 1-level UNDO/REDO slot (RC-20XL) */
  undoSlotLayer?: string;
  /** True when the last layer is currently undone and ready for REDO */
  isUndoActive: boolean;
  /** What the musician plays / sings live on top of the loop */
  livePlayInstruction: string;
  /** Estimated energy 1 (intimate) to 5 (peak) */
  energy: 1 | 2 | 3 | 4 | 5;
  /** Optional chord summary for this section */
  chordSummary?: string;
  /** Optional audio time range (seconds) when derived from audioAnalysis.sections */
  startTime?: number;
  endTime?: number;
  /** Optional hint about detected tab / rhythm / percussion assets */
  hasRhythmAsset: boolean;
  hasPercussionAsset: boolean;
  hasTabAsset: boolean;
}

export interface LooperArrangementPlan {
  pedalProfile: LooperPedalProfile;
  pedalName: string;
  strategyUsed: 'groove_single' | 'harmonic_minimal';
  strategyReason: string;
  structureSource: 'lyrics' | 'analysis';
  analyzedAt?: string;
  lyricsSectionCount: number;
  analysisSectionCount: number;
  tempo?: number;
  timeSignature?: string;
  totalPhrases: number;
  totalLayers: number;
  usesUndoRedo: boolean;
  usesSilence: boolean;
  undoRuleSummary: string;
  phrases: LooperPhraseBank[];
  cues: LooperSectionCue[];
  warnings: string[];
}

export interface BuildLooperPlanInput {
  title?: string;
  lyrics: string;
  tempo?: number;
  timeSignature?: string;
  audioAnalysis?: SavedAudioAnalysis | null;
  pedalProfile?: LooperPedalProfile;
  strategyMode?: LooperStrategyMode;
  structureSourcePreference?: LooperStructureSourcePref;
}

type SectionKind =
  | 'intro'
  | 'verse'
  | 'prechorus'
  | 'chorus'
  | 'bridge'
  | 'solo'
  | 'interlude'
  | 'outro'
  | 'other';

interface ParsedSongSection {
  index: number;
  title: string;
  kind: SectionKind;
  chords: string[];
  normalizedProgression: string;
  rhythmBlocks: ParsedRhythmBlock[];
  percussionBlocks: ParsedRhythmBlock[];
  tabTitles: string[];
  hasLyrics: boolean;
  startTime?: number;
  endTime?: number;
}

const ACTION_META: Record<
  LooperActionType,
  { label: string; shortBadge: string }
> = {
  live: { label: 'En directo', shortBadge: 'LIVE' },
  rec: { label: 'Grabar base', shortBadge: 'REC' },
  overdub: { label: 'Añadir capa', shortBadge: '+CAPA' },
  undo: { label: 'Quitar capa (UNDO)', shortBadge: 'UNDO' },
  redo: { label: 'Recuperar (REDO)', shortBadge: 'REDO' },
  silence: { label: 'Silencio (STOP)', shortBadge: 'STOP' },
  switch: { label: 'Cambiar frase', shortBadge: 'FRASE' },
  play: { label: 'Mantener loop', shortBadge: 'PLAY' }
};

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifySectionKind(title: string): SectionKind {
  const n = normalizeText(title);
  if (!n) return 'other';
  if (/^(intro|introduccion|apertura|inicio)\b/.test(n)) return 'intro';
  if (/^(pre\s*estribillo|pre\s*coro|pre\s*chorus|subida|build)\b/.test(n)) return 'prechorus';
  if (/^(estribillo|coro|chorus|refrain)\b/.test(n)) return 'chorus';
  if (/^(puente|bridge|parte\s*c|corte|break|paron)\b/.test(n)) return 'bridge';
  if (/^(solo|punteo|instrumental)\b/.test(n)) return 'solo';
  if (/^(interludio|interlude|riff|transicion)\b/.test(n)) return 'interlude';
  if (/^(outro|final|coda|ending|despedida|cola)\b/.test(n)) return 'outro';
  if (/^(estrofa|verso|verse|copla)\b/.test(n)) return 'verse';
  return 'other';
}

function dedupeConsecutiveChords(chords: string[]): string[] {
  const out: string[] = [];
  for (const c of chords) {
    const clean = c.trim();
    if (!clean) continue;
    if (out.length === 0 || out[out.length - 1] !== clean) {
      out.push(clean);
    }
  }
  return out;
}

/**
 * Normalizes a chord sequence into its shortest repeating cycle key so
 * `Am - F - C - G - Am - F - C - G` matches `Am - F - C - G`.
 */
function canonicalProgressionKey(chords: string[]): string {
  const deduped = dedupeConsecutiveChords(chords);
  if (deduped.length === 0) return '';
  if (deduped.length > 8) {
    return deduped.slice(0, 8).join('-');
  }
  // Check shortest exact period (2..4 chords)
  for (let p = 1; p <= Math.floor(deduped.length / 2); p++) {
    if (deduped.length % p !== 0) continue;
    let periodic = true;
    for (let i = p; i < deduped.length; i++) {
      if (deduped[i] !== deduped[i % p]) {
        periodic = false;
        break;
      }
    }
    if (periodic) {
      return deduped.slice(0, p).join('-');
    }
  }
  return deduped.join('-');
}

function parseSongSectionsForLooper(lyrics: string): {
  sections: ParsedSongSection[];
  globalRhythm: ParsedRhythmBlock[];
  globalPercussion: ParsedRhythmBlock[];
  globalTabTitles: string[];
} {
  const blocks = parseLyricsDocumentBlocks(lyrics || '');
  const progs = extractSectionProgressions(lyrics || '');
  const progByTitle = new Map<string, string[]>();
  for (const p of progs) {
    const key = normalizeText(p.title);
    if (key && !progByTitle.has(key)) {
      progByTitle.set(key, p.chords);
    }
  }

  const sections: ParsedSongSection[] = [];
  const globalRhythm: ParsedRhythmBlock[] = [];
  const globalPercussion: ParsedRhythmBlock[] = [];
  const globalTabTitles: string[] = [];

  let current: ParsedSongSection | null = null;
  let pendingRhythm: ParsedRhythmBlock[] = [];
  let pendingPerc: ParsedRhythmBlock[] = [];

  const flushPendingIntoCurrent = () => {
    if (!current) return;
    if (pendingRhythm.length > 0) {
      current.rhythmBlocks.push(...pendingRhythm);
      pendingRhythm = [];
    }
    if (pendingPerc.length > 0) {
      current.percussionBlocks.push(...pendingPerc);
      pendingPerc = [];
    }
  };

  for (const b of blocks) {
    if (b.type === 'heading') {
      if (current) sections.push(current);
      const rawTitle = b.title.trim();
      const chords = dedupeConsecutiveChords(progByTitle.get(normalizeText(rawTitle)) || []);
      current = {
        index: sections.length,
        title: rawTitle,
        kind: classifySectionKind(rawTitle),
        chords,
        normalizedProgression: canonicalProgressionKey(chords),
        rhythmBlocks: [],
        percussionBlocks: [],
        tabTitles: [],
        hasLyrics: false
      };
      flushPendingIntoCurrent();
      continue;
    }

    if (b.type === 'rhythm') {
      if (b.rhythm.kind === 'percussion') {
        globalPercussion.push(b.rhythm);
        if (current) {
          current.percussionBlocks.push(b.rhythm);
        } else {
          pendingPerc.push(b.rhythm);
        }
      } else {
        globalRhythm.push(b.rhythm);
        if (current) {
          current.rhythmBlocks.push(b.rhythm);
        } else {
          pendingRhythm.push(b.rhythm);
        }
      }
      continue;
    }

    if (b.type === 'tab') {
      const label = b.tab.title?.trim() || (b.tab.instrument === 'bass' ? 'Línea de bajo' : 'Arpegio / punteo');
      globalTabTitles.push(label);
      if (current) {
        current.tabTitles.push(label);
      }
      continue;
    }

    if (b.type === 'line' && b.rawLine.trim()) {
      const stripped = b.rawLine.replace(/\[[^\]]+\]/g, '').trim();
      if (current && stripped.length > 0) {
        current.hasLyrics = true;
      }
      // Inline chord fallback if heading didn't match progression map
      if (current && current.chords.length === 0) {
        const inlineMatches = b.rawLine.match(/\[([A-G][#b]?[^\]]*)\]/g);
        if (inlineMatches) {
          const found = inlineMatches.map((m) => m.slice(1, -1).trim()).filter(Boolean);
          current.chords = dedupeConsecutiveChords(found);
          current.normalizedProgression = canonicalProgressionKey(current.chords);
        }
      }
    }
  }

  if (current) sections.push(current);

  // Fallback for songs without markdown headings
  if (sections.length === 0 && (lyrics || '').trim().length > 0) {
    const fallbackChords = dedupeConsecutiveChords(progs.flatMap((p) => p.chords));
    sections.push({
      index: 0,
      title: 'Sección principal',
      kind: 'verse',
      chords: fallbackChords,
      normalizedProgression: canonicalProgressionKey(fallbackChords),
      rhythmBlocks: [...globalRhythm],
      percussionBlocks: [...globalPercussion],
      tabTitles: [...globalTabTitles],
      hasLyrics: true
    });
  }

  // Ensure every section has a sequential index
  sections.forEach((s, idx) => {
    s.index = idx;
  });

  return { sections, globalRhythm, globalPercussion, globalTabTitles };
}

function formatChordSummary(chords: string[]): string | undefined {
  const unique = dedupeConsecutiveChords(chords);
  if (unique.length === 0) return undefined;
  return unique.slice(0, 6).join(' - ') + (unique.length > 6 ? '…' : '');
}

/**
 * Selects the minimum sensible percussion/groove layers using the song's real assets.
 */
function buildGrooveLayerPalette(
  hasPercussion: boolean,
  hasRhythm: boolean,
  hasTab: boolean,
  strategy: 'groove_single' | 'harmonic_minimal'
): {
  base: LooperLayerDef;
  mid: LooperLayerDef;
  top: LooperLayerDef;
} {
  if (strategy === 'groove_single') {
    const base: LooperLayerDef = hasPercussion
      ? {
          id: 'bo-ca',
          label: 'Bombo y Caja en cuerpo (BO+CA)',
          shortLabel: 'BO+CA',
          source: 'percussion',
          detail: 'Golpe grave en curva inferior (BO) + palma seca en tapa armónica (CA).'
        }
      : {
          id: 'bo-ca',
          label: 'Pulso grave y tapa (bombo/caja)',
          shortLabel: 'Bombo+Caja',
          source: 'percussion',
          detail: 'Marca el tiempo 1-3 con pulgar/palma grave y el 2-4 en la tapa de la acústica.'
        };

    const mid: LooperLayerDef = hasPercussion
      ? {
          id: 'cu-pu',
          label: 'Chasquido de cuerdas y puente (CU+PU)',
          shortLabel: 'CU+PU',
          source: 'percussion',
          detail: 'Barrido en cuerdas muteadas (efecto hi-hat) + toque seco de nudillo en puente.'
        }
      : hasRhythm
      ? {
          id: 'chuck',
          label: 'Chasquido rítmico apagado (chuck)',
          shortLabel: 'Chuck',
          source: 'strum',
          detail: 'Sigue los contratiempos del patrón de rasgueo tapando cuerdas con la mano izquierda.'
        }
      : {
          id: 'chuck',
          label: 'Hi-hat acústico (cuerdas muteadas)',
          shortLabel: 'Chasquido',
          source: 'percussion',
          detail: 'Corcheas suaves sobre cuerdas apagadas para dar empuje y sensación de banda.'
        };

    const top: LooperLayerDef = hasTab
      ? {
          id: 'ghost-perc',
          label: 'Acento de aro / ghost notes',
          shortLabel: 'Aro/Acento',
          source: 'percussion',
          detail: 'Toques agudos sincopados en el puente/aro para levantar el clímax sin pisar los acordes.'
        }
      : {
          id: 'ghost-perc',
          label: 'Palma / contratiempo extra',
          shortLabel: 'Empuje',
          source: 'percussion',
          detail: 'Refuerzo percusivo agudo (cuerdas o aro) listo para quitar/poner con UNDO/REDO.'
        };

    return { base, mid, top };
  }

  // Harmonic minimal strategy (1–2 phrases with chords baked in)
  const base: LooperLayerDef = hasPercussion
    ? {
        id: 'perc-base',
        label: 'Base acústica (BO+CA)',
        shortLabel: 'BO+CA',
        source: 'percussion',
        detail: '1 vuelta de bombo/caja en el cuerpo de la guitarra (o acordes suaves si prefieres).'
      }
    : {
        id: 'harm-base',
        label: 'Acordes base (rasgueo suave)',
        shortLabel: 'Acordes',
        source: 'harmony',
        detail: 'Graba la progresión limpia y constante con el patrón rítmico de la canción.'
      };

  const mid: LooperLayerDef = hasPercussion
    ? {
        id: 'harm-rhythm',
        label: hasRhythm ? 'Acordes con patrón de rasgueo' : 'Armonía / acordes guía',
        shortLabel: 'Acordes',
        source: hasRhythm ? 'strum' : 'harmony',
        detail: 'Suma los acordes encima de la base percusiva manteniendo la dinámica controlada.'
      }
    : {
        id: 'perc-mid',
        label: 'Chasquido / percusión muteada',
        shortLabel: 'Chasquido',
        source: 'percussion',
        detail: 'Añade golpes de cuerpo o cuerdas muteadas para multiplicar la presencia.'
      };

  const top: LooperLayerDef = hasTab
    ? {
        id: 'riff-top',
        label: 'Arpegio / riff de apoyo (capa UNDO)',
        shortLabel: 'Riff/Arp.',
        source: 'tab',
        detail: 'Motivo melódico agudo o arpegio encima; queda en el buffer de UNDO/REDO.'
      }
    : {
        id: 'top-accent',
        label: 'Rasgueo abierto / agudos (capa UNDO)',
        shortLabel: 'Brillo',
        source: 'strum',
        detail: 'Doble de guitarra más brillante o chasquido marcado en la parte alta; ideal para UNDO/REDO.'
      };

  return { base, mid, top };
}

function buildSectionsFromAudioAnalysis(
  audioAnalysis: SavedAudioAnalysis,
  lyricsSections: ParsedSongSection[]
): ParsedSongSection[] {
  const rawSections = (audioAnalysis.sections || [])
    .filter((s) => s && (s.label || s.type))
    .slice()
    .sort((a, b) => (a.startTime ?? 0) - (b.startTime ?? 0));

  if (rawSections.length === 0) return [];

  const analysisChords = Array.isArray(audioAnalysis.chords) ? audioAnalysis.chords : [];
  const lyricsByNorm = new Map<string, ParsedSongSection>();
  for (const ls of lyricsSections) {
    const k = normalizeText(ls.title);
    if (k && !lyricsByNorm.has(k)) {
      lyricsByNorm.set(k, ls);
    }
  }

  return rawSections.map((sec, idx) => {
    const title = (sec.label || sec.type || `Sección ${idx + 1}`).trim();
    const startTime = typeof sec.startTime === 'number' ? sec.startTime : undefined;
    const endTime = typeof sec.endTime === 'number' ? sec.endTime : undefined;

    let chords: string[] = [];
    if (typeof startTime === 'number' && typeof endTime === 'number' && analysisChords.length > 0) {
      const segs = analysisChords.filter((c) => {
        if (!c?.chord) return false;
        const mid = (c.startTime + c.endTime) / 2;
        return (mid >= startTime && mid < endTime) || (c.startTime < endTime && c.endTime > startTime && c.endTime - c.startTime >= 0.4);
      });
      chords = dedupeConsecutiveChords(segs.map((c) => c.chord));
    }

    const matchingLyricSec = lyricsByNorm.get(normalizeText(title));
    if (chords.length === 0 && matchingLyricSec?.chords.length) {
      chords = [...matchingLyricSec.chords];
    }

    return {
      index: idx,
      title,
      kind: classifySectionKind(title) !== 'other' ? classifySectionKind(title) : classifySectionKind(sec.type || ''),
      chords,
      normalizedProgression: canonicalProgressionKey(chords),
      rhythmBlocks: matchingLyricSec ? [...matchingLyricSec.rhythmBlocks] : [],
      percussionBlocks: matchingLyricSec ? [...matchingLyricSec.percussionBlocks] : [],
      tabTitles: matchingLyricSec ? [...matchingLyricSec.tabTitles] : [],
      hasLyrics: matchingLyricSec ? matchingLyricSec.hasLyrics : true,
      startTime,
      endTime
    };
  });
}

/**
 * Computes the optimal minimal-bank progressive looper plan for any song.
 */
export function buildLooperArrangementPlan(input: BuildLooperPlanInput): LooperArrangementPlan {
  const pedalProfile: LooperPedalProfile = input.pedalProfile || 'rc20xl';
  const strategyMode: LooperStrategyMode = input.strategyMode || 'auto';
  const structureSourcePref: LooperStructureSourcePref = input.structureSourcePreference || 'auto';
  const isSingleTrack = pedalProfile === 'rc20xl';
  const audioAnalysis = input.audioAnalysis || null;

  const {
    sections: lyricsSections,
    globalRhythm,
    globalPercussion,
    globalTabTitles
  } = parseSongSectionsForLooper(input.lyrics);

  const analysisSections = audioAnalysis?.sections?.length
    ? buildSectionsFromAudioAnalysis(audioAnalysis, lyricsSections)
    : [];

  const lyricsSectionCount = lyricsSections.length;
  const analysisSectionCount = analysisSections.length;

  let sections: ParsedSongSection[];
  let structureSource: 'lyrics' | 'analysis';

  if (structureSourcePref === 'analysis' && analysisSectionCount > 0) {
    sections = analysisSections;
    structureSource = 'analysis';
  } else if (structureSourcePref === 'lyrics') {
    sections = lyricsSections;
    structureSource = 'lyrics';
  } else if (
    analysisSectionCount > 0 &&
    (analysisSectionCount > lyricsSectionCount || (lyricsSectionCount <= 1 && analysisSectionCount >= 2))
  ) {
    sections = analysisSections;
    structureSource = 'analysis';
  } else {
    sections = lyricsSections;
    structureSource = 'lyrics';
  }

  const hasPercussion =
    globalPercussion.length > 0 || Boolean(audioAnalysis?.rhythmAnalysis?.mainPercussionPattern);
  const hasRhythm =
    globalRhythm.length > 0 || Boolean(audioAnalysis?.rhythmAnalysis?.mainStrumPattern);
  const hasTab = globalTabTitles.length > 0;

  // Inspect unique harmonic progressions across song sections
  const progressionGroups = new Map<string, string[]>();
  for (const s of sections) {
    if (!s.normalizedProgression) continue;
    const list = progressionGroups.get(s.normalizedProgression) || [];
    list.push(s.title);
    progressionGroups.set(s.normalizedProgression, list);
  }

  const distinctHarmonicCount = progressionGroups.size;

  // Decide strategy: minimize banks for RC-20XL!
  let strategyUsed: 'groove_single' | 'harmonic_minimal';
  let strategyReason: string;

  if (strategyMode === 'groove_single') {
    strategyUsed = 'groove_single';
    strategyReason =
      'Usas 1 sola frase percusiva durante toda la canción y tocas los acordes libremente en directo.';
  } else if (strategyMode === 'harmonic_minimal') {
    strategyUsed = 'harmonic_minimal';
    strategyReason =
      distinctHarmonicCount <= 1
        ? 'Toda la canción comparte la misma progresión: cabe en 1 única frase armónica.'
        : `Agrupa las secciones que comparten acordes en solo ${Math.min(distinctHarmonicCount, isSingleTrack ? 2 : 3)} frase${Math.min(distinctHarmonicCount, isSingleTrack ? 2 : 3) === 1 ? '' : 's'}.`;
  } else {
    // Auto mode: optimize for minimum banks on single-track pedal
    if (distinctHarmonicCount === 0 || distinctHarmonicCount >= 3) {
      strategyUsed = 'groove_single';
      strategyReason =
        distinctHarmonicCount >= 3
          ? `La canción tiene ${distinctHarmonicCount} progresiones distintas: en ${isSingleTrack ? 'Boss RC-20XL' : 'un looper'} es mucho más fluido usar 1 sola base rítmica/percusiva y cambiar acordes en directo.`
          : 'Sin acordes repetitivos suficientes: 1 sola base percusiva permite acompañar todo el tema con dinamismo.';
    } else if (distinctHarmonicCount === 1) {
      strategyUsed = 'harmonic_minimal';
      strategyReason =
        'Toda la canción gira sobre 1 única progresión armónica: puedes usar 1 sola frase con base + armonía y jugar con UNDO/REDO.';
    } else {
      // 2 distinct progressions
      strategyUsed = isSingleTrack ? 'groove_single' : 'harmonic_minimal';
      strategyReason = isSingleTrack
        ? 'Solo 2 progresiones distintas: el modo por defecto usa 1 pista rítmica (cero cambios de banco en directo). Puedes cambiar a «Frases armónicas» si prefieres grabar 2 bancos.'
        : '2 progresiones distintas: ideal para asignar Pista A y Pista B en un looper multipista.';
    }
  }

  const palette = buildGrooveLayerPalette(hasPercussion, hasRhythm, hasTab, strategyUsed);
  const warnings: string[] = [];

  // Build Phrase Banks
  const phrases: LooperPhraseBank[] = [];
  const sectionPhraseMap = new Map<number, LooperPhraseBank>();

  if (strategyUsed === 'groove_single') {
    const bank: LooperPhraseBank = {
      id: 'phrase-1',
      label: isSingleTrack ? 'Frase 1 (única)' : 'Pista A (Base)',
      shortCode: isSingleTrack ? 'F1' : 'A',
      role: 'groove',
      sections: sections.map((s) => s.title),
      summary: hasPercussion
        ? 'Loop rítmico acústico (1 compás) basado en el patrón percusivo de la canción.'
        : 'Loop rítmico acústico (1 compás) construido poco a poco con golpes en cuerpo y cuerdas.',
      layers: [palette.base, palette.mid, palette.top]
    };
    phrases.push(bank);
    sections.forEach((s) => sectionPhraseMap.set(s.index, bank));
  } else {
    const sortedEntries = Array.from(progressionGroups.entries()).slice(0, isSingleTrack ? 2 : 3);
    if (sortedEntries.length === 0) {
      const bank: LooperPhraseBank = {
        id: 'phrase-1',
        label: isSingleTrack ? 'Frase 1' : 'Pista A',
        shortCode: isSingleTrack ? 'F1' : 'A',
        role: 'harmonic',
        sections: sections.map((s) => s.title),
        summary: 'Progresión única de la canción.',
        layers: [palette.base, palette.mid, palette.top]
      };
      phrases.push(bank);
      sections.forEach((s) => sectionPhraseMap.set(s.index, bank));
    } else {
      sortedEntries.forEach(([key, secTitles], idx) => {
        const displayProg = key.split('-').join(' - ');
        const code = isSingleTrack ? `F${idx + 1}` : ['A', 'B', 'C'][idx] || `P${idx + 1}`;
        const bank: LooperPhraseBank = {
          id: `phrase-${idx + 1}`,
          label: isSingleTrack ? `Frase ${idx + 1}` : `Pista ${code}`,
          shortCode: code,
          role: 'harmonic',
          chordProgression: displayProg,
          sections: secTitles,
          summary: `Progresión compartida: ${displayProg}`,
          layers: [palette.base, palette.mid, palette.top]
        };
        phrases.push(bank);
      });

      sections.forEach((s) => {
        const idx = sortedEntries.findIndex(([k]) => k === s.normalizedProgression);
        const target = idx >= 0 ? phrases[idx] : phrases[0];
        sectionPhraseMap.set(s.index, target);
      });

      if (distinctHarmonicCount > phrases.length) {
        warnings.push(
          `Hay ${distinctHarmonicCount - phrases.length} progresión adicional fuera de las ${phrases.length} frases principales: tócala con STOP (silencio) y directo o cambia a «1 pista rítmica».`
        );
      }
      if (isSingleTrack && phrases.length > 1) {
        warnings.push(
          'En Boss RC-20XL el cambio entre Frase 1 y Frase 2 requiere pisar el selector de frase (o Stop + cambio). Practica la pausa rítmica antes del salto.'
        );
      }
    }
  }

  // Track RC-20XL single-track state strictly as we walk through sections chronologically!
  const cues: LooperSectionCue[] = [];
  let currentPhraseId = phrases[0]?.id || 'phrase-1';
  const phraseState = new Map<
    string,
    {
      recorded: boolean;
      layers: LooperLayerDef[];
      undoLayer: LooperLayerDef | null;
      undoActive: boolean;
      stopped: boolean;
    }
  >();

  for (const p of phrases) {
    phraseState.set(p.id, {
      recorded: false,
      layers: [],
      undoLayer: null,
      undoActive: false,
      stopped: false
    });
  }

  // Pre-compute indices for dynamic arc
  const chorusIndices = sections.filter((s) => s.kind === 'chorus').map((s) => s.index);
  const firstChorusIdx = chorusIndices[0] ?? -1;
  const lastChorusIdx = chorusIndices[chorusIndices.length - 1] ?? -1;
  const totalSections = sections.length;

  let usesUndoRedo = false;
  let usesSilence = false;

  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    const targetPhrase = sectionPhraseMap.get(sec.index) || phrases[0];
    const st = phraseState.get(targetPhrase.id)!;
    const isSwitchingPhrase = targetPhrase.id !== currentPhraseId && i > 0;
    const isLastSection = i === totalSections - 1;
    const isBeforeFinalChorus = lastChorusIdx > i && i === lastChorusIdx - 1;

    let action: LooperActionType = 'play';
    let pedalInstruction = '';
    let layerAddedOrRemoved: string | undefined;
    let livePlayInstruction = '';
    let energy: 1 | 2 | 3 | 4 | 5 = 3;

    const tabHint =
      sec.tabTitles.length > 0
        ? ` y ejecuta «${sec.tabTitles[0]}»`
        : hasTab && (sec.kind === 'solo' || sec.kind === 'interlude' || sec.kind === 'intro')
        ? ' y mete el arpegio/punteo'
        : '';

    const liveChordHint =
      strategyUsed === 'groove_single'
        ? sec.chords.length > 0
          ? `acordes (${formatChordSummary(sec.chords)})`
          : 'acordes y voz'
        : 'voz, adornos y dinámica';

    // Handle phrase switch if harmonic mode uses ≥ 2 phrases
    if (isSwitchingPhrase) {
      currentPhraseId = targetPhrase.id;
      if (!st.recorded) {
        action = 'rec';
        st.recorded = true;
        st.stopped = false;
        st.layers = [palette.base];
        st.undoLayer = null;
        st.undoActive = false;
        layerAddedOrRemoved = palette.base.label;
        pedalInstruction = isSingleTrack
          ? `Cambia a ${targetPhrase.label}, pisa REC en el tiempo 1 y graba una vuelta de ${palette.base.shortLabel}.`
          : `Activa ${targetPhrase.label} y graba ${palette.base.shortLabel}.`;
        livePlayInstruction = `Lanza la nueva sección con ${liveChordHint}${tabHint}.`;
        energy = sec.kind === 'chorus' ? 4 : 3;
      } else {
        action = 'switch';
        st.stopped = false;
        pedalInstruction = isSingleTrack
          ? `Cambia a ${targetPhrase.label} (${targetPhrase.chordProgression || 'loop'}) en el tiempo 1.`
          : `Dispara ${targetPhrase.label} y silencia la pista anterior.`;
        livePlayInstruction = `Canta/toca encima con ${liveChordHint}${tabHint}.`;
        energy = sec.kind === 'chorus' ? 5 : 3;
      }
    } else if (i === 0 && (sec.kind === 'intro' || (sec.kind === 'verse' && totalSections >= 3))) {
      // RULE 2: Do NOT build the full loop at the beginning! Start intimate & live.
      action = 'live';
      energy = 1;
      pedalInstruction = isSingleTrack
        ? 'Mantén el looper vacío/en silencio. Deja respirar el arranque en directo sin pisar nada.'
        : 'Empieza solo en directo (sin disparar pistas).';
      livePlayInstruction = `Toca ${liveChordHint}${tabHint} de forma íntima para crear expectativa.`;
    } else if (!st.recorded) {
      // First time recording the base layer — progressive entrance!
      if (sec.kind === 'intro' || sec.kind === 'other' && i === 0) {
        action = 'live';
        energy = 1;
        pedalInstruction = 'Arranca en directo sin grabar aún el loop.';
        livePlayInstruction = `Presenta el tema con ${liveChordHint}${tabHint}.`;
      } else {
        action = 'rec';
        st.recorded = true;
        st.stopped = false;
        st.layers = [palette.base];
        st.undoLayer = null;
        st.undoActive = false;
        layerAddedOrRemoved = palette.base.label;
        energy = sec.kind === 'chorus' ? 4 : 2;
        pedalInstruction = isSingleTrack
          ? `Al entrar aquí, pisa pedal izq. (REC) en el tiempo 1 para grabar 1 vuelta de «${palette.base.label}» y cierra con PLAY.`
          : `Graba «${palette.base.label}» en ${targetPhrase.label} (1 vuelta limpia).`;
        livePlayInstruction =
          strategyUsed === 'groove_single'
            ? `Cierra el loop y entra directo con ${liveChordHint}${tabHint}.`
            : `Voz desnuda o rasgueo suave sobre la primera base${tabHint}.`;
      }
    } else if (sec.kind === 'outro' && isLastSection) {
      // Dynamic ending: STOP silence break or peel back layer cleanly
      if (st.undoLayer && !st.undoActive && i > 1) {
        action = 'undo';
        st.undoActive = true;
        usesUndoRedo = true;
        layerAddedOrRemoved = `-${st.undoLayer.shortLabel}`;
        energy = 2;
        pedalInstruction = isSingleTrack
          ? `Mantén pulsado pedal derecho (UNDO) para vaciar «${st.undoLayer.shortLabel}» y dejar el final desnudo; pisa STOP al terminar el acorde final.`
          : `Silencia la capa «${st.undoLayer.shortLabel}» y haz fade/parada al acorde final.`;
        livePlayInstruction = `Baja la intensidad de ${liveChordHint} hasta cerrar en silencio.`;
      } else {
        action = 'silence';
        st.stopped = true;
        usesSilence = true;
        energy = 1;
        pedalInstruction = isSingleTrack
          ? 'Pisa STOP justo en el último tiempo fuerte para cortar el loop en seco.'
          : 'Para todas las pistas en el remate final.';
        livePlayInstruction = 'Acorde final abierto en directo y voz a capella si encaja.';
      }
    } else if (sec.kind === 'bridge' || (isBeforeFinalChorus && sec.kind !== 'chorus')) {
      // Dramatic contrast before final chorus: STOP silence if already dense, or UNDO
      if (st.undoLayer && !st.undoActive) {
        action = 'undo';
        st.undoActive = true;
        usesUndoRedo = true;
        layerAddedOrRemoved = `-${st.undoLayer.shortLabel}`;
        energy = 2;
        pedalInstruction = isSingleTrack
          ? `Mantén pulsado pedal derecho (UNDO) para quitar «${st.undoLayer.shortLabel}» y bajar la tensión sin perder el pulso.`
          : `Mutea «${st.undoLayer.shortLabel}» para crear un puente íntimo.`;
        livePlayInstruction = `Canta más cerca/suave con ${liveChordHint}${tabHint}.`;
      } else {
        action = 'silence';
        st.stopped = true;
        usesSilence = true;
        energy = 2;
        pedalInstruction = isSingleTrack
          ? 'Pisa STOP para un parón en seco (silencio dramático) antes de relanzar el clímax.'
          : 'Silencia el looper (parón dramático) para romper la monotonía.';
        livePlayInstruction = `Solo guitarra y voz${tabHint}; prepara la vuelta en el tiempo 1.`;
      }
    } else if (sec.kind === 'verse' && st.recorded && !st.stopped) {
      // Subsequent verse: peel back last overdub with UNDO if we have one active!
      if (st.undoLayer && !st.undoActive && i > firstChorusIdx && firstChorusIdx >= 0) {
        action = 'undo';
        st.undoActive = true;
        usesUndoRedo = true;
        layerAddedOrRemoved = `-${st.undoLayer.shortLabel}`;
        energy = 2;
        pedalInstruction = isSingleTrack
          ? `Mantén pulsado pedal derecho (UNDO) para retirar «${st.undoLayer.shortLabel}» y dar aire a la voz.`
          : `Baja/silencia «${st.undoLayer.shortLabel}» durante la estrofa.`;
        livePlayInstruction = `Recupera espacio narrativo con ${liveChordHint}${tabHint}.`;
      } else if (st.layers.length < 2 && i >= 1) {
        // Still building up organically during verse 2 if intro/v1 only recorded base
        action = 'overdub';
        st.layers.push(palette.mid);
        st.undoLayer = palette.mid;
        st.undoActive = false;
        layerAddedOrRemoved = `+${palette.mid.shortLabel}`;
        energy = 3;
        pedalInstruction = isSingleTrack
          ? `Pisa OVERDUB y añade «${palette.mid.label}» durante 1 vuelta.`
          : `Graba «${palette.mid.label}» en una nueva pista paralela.`;
        livePlayInstruction = `Vuelve a ${liveChordHint} con más empuje${tabHint}.`;
      } else {
        action = 'play';
        energy = 3;
        pedalInstruction = isSingleTrack
          ? 'Deja correr el loop sin añadir capas todavía (prepara el contraste del estribillo).'
          : 'Mantén el groove actual estable.';
        livePlayInstruction = `Juega con la dinámica de mano derecha sobre ${liveChordHint}${tabHint}.`;
      }
    } else if (st.stopped) {
      // Coming back out of a SILENCIO / STOP break!
      if (st.undoActive) {
        // Restore first with PLAY, note REDO
        action = 'play';
        st.stopped = false;
        energy = sec.kind === 'chorus' ? 5 : 4;
        pedalInstruction = isSingleTrack
          ? 'Pisa PLAY en el tiempo 1 para que todo vuelva a entrar de golpe tras el silencio.'
          : 'Relanza todas las pistas a la vez en el tiempo 1.';
        livePlayInstruction = `Explosión dinámica con ${liveChordHint}${tabHint}.`;
      } else {
        action = 'play';
        st.stopped = false;
        energy = sec.kind === 'chorus' ? 5 : 4;
        pedalInstruction = isSingleTrack
          ? 'Pisa PLAY en el tiempo 1: el contraste del silencio hará sonar el loop el doble de grande.'
          : 'Reincorpora el loop en el tiempo 1.';
        livePlayInstruction = `Vuelve con toda la energía en ${liveChordHint}${tabHint}.`;
      }
    } else if (st.undoActive && (sec.kind === 'chorus' || sec.kind === 'solo')) {
      // REDO brings the peeled-back layer right back in for the peak!
      const restored = st.undoLayer!;
      st.undoActive = false;
      usesUndoRedo = true;
      action = 'redo';
      layerAddedOrRemoved = `+${restored.shortLabel}`;
      energy = 5;
      pedalInstruction = isSingleTrack
        ? `Mantén pulsado pedal derecho (REDO) justo al entrar: vuelve «${restored.shortLabel}» al instante sin regrabar.`
        : `Reactiva la pista «${restored.shortLabel}» en el tiempo 1.`;
      livePlayInstruction =
        sec.kind === 'solo'
          ? `Toca el solo/punteo${tabHint} sobre el loop completo.`
          : `Estribillo a plena potencia con ${liveChordHint}${tabHint}.`;
    } else if (sec.kind === 'prechorus' || sec.kind === 'chorus' || sec.kind === 'solo') {
      // Progressive overdub: add ONE new layer max when undo buffer isn't holding a deferred layer
      if (st.layers.length === 1 && !st.undoActive) {
        action = 'overdub';
        st.layers.push(palette.mid);
        st.undoLayer = palette.mid;
        st.undoActive = false;
        layerAddedOrRemoved = `+${palette.mid.shortLabel}`;
        energy = sec.kind === 'chorus' ? 4 : 3;
        pedalInstruction = isSingleTrack
          ? `Pisa OVERDUB y suma «${palette.mid.label}» (1 vuelta). Quedará lista en el botón UNDO.`
          : `Añade «${palette.mid.label}» en una pista independiente.`;
        livePlayInstruction =
          sec.kind === 'solo'
            ? `Suelta el punteo/solo${tabHint} mientras el loop sostiene el pulso.`
            : `Empuja la subida/estribillo con ${liveChordHint}${tabHint}.`;
      } else if (st.layers.length === 2 && !st.undoActive && (sec.kind === 'chorus' || sec.kind === 'solo')) {
        action = 'overdub';
        st.layers.push(palette.top);
        st.undoLayer = palette.top;
        st.undoActive = false;
        layerAddedOrRemoved = `+${palette.top.shortLabel}`;
        energy = 5;
        pedalInstruction = isSingleTrack
          ? `Pisa OVERDUB y suma «${palette.top.label}» para el clímax (reemplaza el buffer de UNDO).`
          : `Suma la 3.ª capa «${palette.top.label}» para el pico de energía.`;
        livePlayInstruction =
          sec.kind === 'solo'
            ? `Improvisa/toca el solo${tabHint} encima del loop al máximo.`
            : `Canta con fuerza sobre ${liveChordHint}${tabHint}.`;
      } else {
        action = 'play';
        energy = sec.kind === 'chorus' || sec.kind === 'solo' ? 5 : 4;
        pedalInstruction = 'Deja el loop rodando completo y concéntrate en la interpretación.';
        livePlayInstruction =
          sec.kind === 'solo'
            ? `Ejecuta el solo${tabHint} con total libertad.`
            : `Abre el rasgueo/voz sobre ${liveChordHint}${tabHint}.`;
      }
    } else {
      // Interlude / other
      if (st.layers.length === 1 && !st.undoActive && i >= 2) {
        action = 'overdub';
        st.layers.push(palette.mid);
        st.undoLayer = palette.mid;
        st.undoActive = false;
        layerAddedOrRemoved = `+${palette.mid.shortLabel}`;
        energy = 3;
        pedalInstruction = isSingleTrack
          ? `Pisa OVERDUB y añade «${palette.mid.label}» en el interludio.`
          : `Suma «${palette.mid.label}» para dar movimiento al interludio.`;
        livePlayInstruction = `Adorna con ${liveChordHint}${tabHint}.`;
      } else {
        action = 'play';
        energy = 3;
        pedalInstruction = 'Mantén el loop sonando firme.';
        livePlayInstruction = `Conecta la sección con ${liveChordHint}${tabHint}.`;
      }
    }

    const activeLayerNames = st.stopped
      ? []
      : st.undoActive && st.undoLayer
      ? st.layers.filter((l) => l.id !== st.undoLayer!.id).map((l) => l.shortLabel)
      : st.layers.map((l) => l.shortLabel);

    const meta = ACTION_META[action];
    cues.push({
      id: `looper-cue-${sec.index}`,
      sectionIndex: sec.index,
      sectionTitle: sec.title,
      sectionKind: sec.kind,
      phraseId: targetPhrase.id,
      phraseShortCode: targetPhrase.shortCode,
      action,
      actionLabel: meta.label,
      shortBadge: meta.shortBadge,
      pedalInstruction,
      layerAddedOrRemoved,
      activeLayers: activeLayerNames,
      undoSlotLayer: st.undoLayer?.shortLabel,
      isUndoActive: st.undoActive,
      livePlayInstruction,
      energy,
      chordSummary: formatChordSummary(sec.chords),
      startTime: sec.startTime,
      endTime: sec.endTime,
      hasRhythmAsset: sec.rhythmBlocks.length > 0 || hasRhythm,
      hasPercussionAsset: sec.percussionBlocks.length > 0 || hasPercussion,
      hasTabAsset: sec.tabTitles.length > 0
    });
  }

  // Unique total layers introduced across the performance
  const uniqueLayerCount = new Set(cues.flatMap((c) => c.activeLayers)).size;
  const lastUndoSlot = [...cues].reverse().find((c) => c.undoSlotLayer)?.undoSlotLayer;

  const undoRuleSummary = isSingleTrack
    ? lastUndoSlot
      ? `Buffer UNDO/REDO de 1 nivel (Boss RC-20XL): deja «${lastUndoSlot}» como última capa para quitarla/recuperarla con una sola pulsación larga.`
      : 'Buffer UNDO/REDO de 1 nivel (Boss RC-20XL): la última capa grabada siempre podrá quitarse y recuperarse sin parar el loop.'
    : 'En multipista puedes activar o silenciar cada pista de forma independiente sin depender de un único UNDO.';

  return {
    pedalProfile,
    pedalName: isSingleTrack ? 'Boss RC-20XL (1 pista)' : 'Looper multipista (ej. RC-50)',
    strategyUsed,
    strategyReason,
    structureSource,
    analyzedAt: audioAnalysis?.analyzedAt,
    lyricsSectionCount,
    analysisSectionCount,
    tempo: input.tempo ?? audioAnalysis?.tempo,
    timeSignature: input.timeSignature ?? audioAnalysis?.timeSignature,
    totalPhrases: phrases.length,
    totalLayers: Math.max(uniqueLayerCount, phrases[0]?.layers.length ?? 0),
    usesUndoRedo,
    usesSilence,
    undoRuleSummary,
    phrases,
    cues,
    warnings
  };
}

/**
 * Matches a section heading from the song lyrics to its computed LooperSectionCue.
 */
export function findLooperCueForHeading(
  plan: LooperArrangementPlan | null | undefined,
  headingTitle: string,
  occurrenceIndex?: number
): LooperSectionCue | undefined {
  if (!plan || plan.cues.length === 0) return undefined;
  const norm = normalizeText(headingTitle);
  const matches = plan.cues.filter((c) => normalizeText(c.sectionTitle) === norm);
  if (matches.length === 0) return undefined;
  if (typeof occurrenceIndex === 'number' && matches[occurrenceIndex]) {
    return matches[occurrenceIndex];
  }
  return matches[0];
}

/**
 * Formats a clean plain-text / Markdown rehearsal sheet for copying or notes.
 */
export function formatLooperPlanAsText(plan: LooperArrangementPlan, songTitle?: string): string {
  const header: string[] = [];
  header.push(`GUÍA DE LOOPER EN DIRECTO${songTitle ? ` — ${songTitle}` : ''}`);
  header.push(
    `Pedal: ${plan.pedalName} · Frases/bancos: ${plan.totalPhrases}` +
      (plan.tempo ? ` · ${plan.tempo} BPM` : '') +
      (plan.timeSignature ? ` · ${plan.timeSignature}` : '')
  );
  header.push(`Estrategia: ${plan.strategyReason}`);
  header.push(plan.undoRuleSummary);
  header.push('');

  for (const cue of plan.cues) {
    const layersText = cue.activeLayers.length > 0 ? cue.activeLayers.join(' + ') : 'Sin loop';
    header.push(
      `[${cue.shortBadge}${plan.totalPhrases > 1 ? ` ${cue.phraseShortCode}` : ''}] ${cue.sectionTitle.toUpperCase()}${cue.layerAddedOrRemoved ? ` (${cue.layerAddedOrRemoved})` : ''}`
    );
    header.push(`  Pedal: ${cue.pedalInstruction}`);
    header.push(`  En loop: ${layersText} · En directo: ${cue.livePlayInstruction}`);
  }

  return header.join('\n');
}
