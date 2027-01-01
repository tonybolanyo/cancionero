/**
 * Rhythm & Percussive Acoustic Guitar Looper Notation Engine
 *
 * Implements widely accepted plain-text / Markdown conventions:
 *  1. Strumming Pattern Grid (` ```rhythm [title] [@bpm] [timeSig] `):
 *     - Universal guitar symbols: D (down), U (up), x (muted chuck/slap),
 *       T (thumb/bass thump), - (rest/ghost motion), > (accent), | (barline)
 *     - Standard count ruler: "1 & 2 & 3 & 4 &" or "1 e & a 2 e & a ..."
 *
 *  2. Acoustic Percussive Looper Matrix (` ```percussion [title] [@bpm] [timeSig] `):
 *     - Inspired by standard multi-lane drum/fingerstyle ASCII tabs
 *       (Ed Sheeran / Andy McKee / Guitar Pro percussive convention):
 *       CU (Cuerdas / Chasquido): x = chick suave, X = chasquido fuerte / slap cuerdas
 *       PU (Puente / Aro):        r = toque de nudillo/uña en puente o aro, t = tap suave
 *       CA (Caja / Tapa):         S = palma abierta en tapa (caja/snare), k = toque suave madera
 *       BO (Bombo / Grave):       B = palma/pulgar en curva inferior (bombo/kick), b = fantasma
 *
 *  3. Compact single-line form:
 *     `{rhythm "Principal" @96 4/4: D - D U - U D U}`
 *     `{percussion "Base Looper" @96 4/4: BO:B---B--- | CA:--S---S- | CU:-x-x-x-x}`
 *
 * Pure module (zero DOM / Node dependencies) safe for browser, server, workers, and tests.
 */

export type RhythmBlockKind = 'rhythm' | 'percussion';

export type StrumSymbol = 'D' | 'U' | 'x' | 'X' | 'T' | '-';

export type PercussionLaneId = 'CU' | 'PU' | 'CA' | 'BO';

export type PercussionHitSymbol = 'x' | 'X' | 'r' | 't' | 'S' | 'k' | 'B' | 'b' | '-';

export interface StrumGridStep {
  label: string;
  symbol: StrumSymbol;
  accent?: boolean;
  /** True when the step begins a new bar inside a multi-bar pattern */
  barStart?: boolean;
}

export interface PercussionLane {
  id: PercussionLaneId;
  label: string;
  guitarZone: string;
  technique: string;
  hits: PercussionHitSymbol[];
  looperLayer: 1 | 2;
}

export interface LooperLayerGuide {
  layer: 1 | 2;
  name: string;
  instructions: string;
}

export interface ParsedRhythmBlock {
  id: string;
  kind: RhythmBlockKind;
  title?: string;
  tempo?: number;
  timeSignature: string;
  subdivisionsPerBeat: number;
  stepsPerBar: number;
  barCount: number;
  explicitRhythmMeta?: boolean;
  /** Optional style/feel tag (e.g. "Pop sincopado", "Vals acústico", "Boom-chick") */
  styleTag?: string;
  /** Optional section label when representing a variation */
  sectionLabel?: string;
  /** True if this block represents a section variation rather than the main song groove */
  isVariation?: boolean;
  /** Beat count labels aligned column-by-column with steps/hits */
  countLabels: string[];
  /** Present when kind === 'rhythm' */
  strumSteps?: StrumGridStep[];
  /** Present when kind === 'percussion' */
  lanes?: PercussionLane[];
  /** Optional overdub guide for looper recording */
  looperLayers?: LooperLayerGuide[];
  /** Optional short human-readable tip or note */
  notes?: string;
  sourceFormat: 'fence' | 'compact';
  rawSource: string;
}

export interface SymbolLegendEntry {
  symbol: string;
  name: string;
  detail: string;
}

export const STRUM_SYMBOL_LEGEND: SymbolLegendEntry[] = [
  { symbol: 'D', name: 'Rasgueo abajo', detail: 'Púa o dedos hacia las cuerdas agudas' },
  { symbol: 'U', name: 'Rasgueo arriba', detail: 'Subida ligera por las primeras cuerdas' },
  { symbol: 'x', name: 'Chasquido / muteo', detail: 'Cuerdas apagadas con palma o mano izquierda (chuck)' },
  { symbol: 'X', name: 'Slap fuerte', detail: 'Golpe seco y acentuado sobre las cuerdas' },
  { symbol: 'T', name: 'Pulgar / bajo', detail: 'Golpe o pulsación grave marcada (thump)' },
  { symbol: '>', name: 'Acento', detail: 'Ataque más fuerte sobre ese pulso o contratiempo' },
  { symbol: '-', name: 'Aire / silencio', detail: 'La mano mantiene el vaivén sin tocar las cuerdas' }
];

export interface PercussionLaneMeta {
  id: PercussionLaneId;
  shortLabel: string;
  label: string;
  guitarZone: string;
  technique: string;
  defaultSymbol: PercussionHitSymbol;
  looperLayer: 1 | 2;
  aliases: string[];
}

export const PERCUSSION_LANE_ORDER: PercussionLaneId[] = ['CU', 'PU', 'CA', 'BO'];

export const PERCUSSION_LANE_META: Record<PercussionLaneId, PercussionLaneMeta> = {
  CU: {
    id: 'CU',
    shortLabel: 'CU',
    label: 'Cuerdas',
    guitarZone: 'Cuerdas muteadas (sobre la boca)',
    technique: 'Chasquido / barrido con mano derecha tapando cuerdas con la izquierda (efecto hi-hat)',
    defaultSymbol: 'x',
    looperLayer: 2,
    aliases: ['cu', 'cuerdas', 'ch', 'chasquido', 'hh', 'hi-hat', 'hihat', 'str', 'strings', 'chuck', 'mute']
  },
  PU: {
    id: 'PU',
    shortLabel: 'PU',
    label: 'Puente',
    guitarZone: 'Puente / aro lateral',
    technique: 'Toque seco con nudillos o yema/uña en el puente o costado (efecto rimshot / shaker madera)',
    defaultSymbol: 'r',
    looperLayer: 2,
    aliases: ['pu', 'puente', 'aro', 'rim', 'side', 'br', 'bridge', 'wood', 'madera', 'click', 'knock']
  },
  CA: {
    id: 'CA',
    shortLabel: 'CA',
    label: 'Caja',
    guitarZone: 'Tapa armónica (encima o junto al puente)',
    technique: 'Golpe de dedos o palma plana firme en la tapa buscando un chasquido agudo (efecto caja/snare)',
    defaultSymbol: 'S',
    looperLayer: 1,
    aliases: ['ca', 'caja', 'tapa', 'snare', 'sn', 'slap', 'body', 'top']
  },
  BO: {
    id: 'BO',
    shortLabel: 'BO',
    label: 'Bombo',
    guitarZone: 'Curva inferior de la tapa (lower bout)',
    technique: 'Golpe grave y cálido con la base de la palma o pulgar cerca del borde inferior (efecto bombo/kick)',
    defaultSymbol: 'B',
    looperLayer: 1,
    aliases: ['bo', 'bombo', 'kick', 'kk', 'bd', 'grave', 'thump', 'palm', 'bass']
  }
};

export const PERCUSSION_SYMBOL_LEGEND: SymbolLegendEntry[] = [
  { symbol: 'B', name: 'Bombo fuerte', detail: 'Base de la palma en la curva inferior de la caja' },
  { symbol: 'b', name: 'Bombo suave', detail: 'Golpe grave fantasma / rebote antes del acento' },
  { symbol: 'S', name: 'Caja (snare)', detail: 'Palmada/dedos firmes en tapa o cuerdas para el backbeat' },
  { symbol: 'k', name: 'Tap madera', detail: 'Toque suave de dedos en la tapa armónica' },
  { symbol: 'r', name: 'Rim / Puente', detail: 'Nudillo o uña en el puente o aro superior (click agudo)' },
  { symbol: 't', name: 'Tap suave', detail: 'Roce ligero de uña o dedo sobre el aro' },
  { symbol: 'X', name: 'Slap cuerdas', detail: 'Chasquido fuerte cruzando cuerdas muteadas' },
  { symbol: 'x', name: 'Chasquido (HH)', detail: 'Barrido corto sobre cuerdas apagadas (efecto hi-hat)' },
  { symbol: '-', name: 'Silencio', detail: 'Espacio vacío en la rejilla del compás' }
];

// ============================================================================
// REGEXES & QUICK DETECTORS
// ============================================================================

const RHYTHM_FENCE_START_REGEX =
  /^```(?:rhythm|ritmo|strum|strumming)(?:\s+"([^"]+)")?(?:\s+@(\d{2,3}))?(?:\s+(\d{1,2}\/\d{1,2}))?\s*$/i;

const PERCUSSION_FENCE_START_REGEX =
  /^```(?:percussion|percusion|percusión|looper|bodyperc)(?:\s+"([^"]+)")?(?:\s+@(\d{2,3}))?(?:\s+(\d{1,2}\/\d{1,2}))?\s*$/i;

const COMPACT_RHYTHM_LINE_REGEX =
  /^\{(?:rhythm|ritmo|strum)(?:\s+"([^"]+)")?(?:\s+@(\d{2,3}))?(?:\s+(\d{1,2}\/\d{1,2}))?\s*:\s*([^}]+)\}$/i;

const COMPACT_PERCUSSION_LINE_REGEX =
  /^\{(?:percussion|percusion|percusión|looper)(?:\s+"([^"]+)")?(?:\s+@(\d{2,3}))?(?:\s+(\d{1,2}\/\d{1,2}))?\s*:\s*([^}]+)\}$/i;

export function isFencedRhythmStartLine(line: string): boolean {
  return RHYTHM_FENCE_START_REGEX.test(line.trim());
}

export function isFencedPercussionStartLine(line: string): boolean {
  return PERCUSSION_FENCE_START_REGEX.test(line.trim());
}

export function isFencedRhythmOrPercussionStartLine(line: string): boolean {
  const trimmed = line.trim();
  return RHYTHM_FENCE_START_REGEX.test(trimmed) || PERCUSSION_FENCE_START_REGEX.test(trimmed);
}

export function isCompactRhythmOrPercussionLine(line: string): boolean {
  const trimmed = line.trim();
  return COMPACT_RHYTHM_LINE_REGEX.test(trimmed) || COMPACT_PERCUSSION_LINE_REGEX.test(trimmed);
}

export function isAnyRhythmOrPercussionStartLine(line: string): boolean {
  return isFencedRhythmOrPercussionStartLine(line) || isCompactRhythmOrPercussionLine(line);
}

/**
 * Strips all fenced ` ```rhythm ` / ` ```percussion ` blocks and compact `{rhythm: ...}` / `{percussion: ...}` lines.
 */
export function stripRhythmBlocks(lyrics: string): string {
  if (!lyrics) return '';
  const lines = lyrics.split('\n');
  const out: string[] = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (inFence) {
      if (trimmed.startsWith('```')) {
        inFence = false;
      }
      continue;
    }
    if (isFencedRhythmOrPercussionStartLine(trimmed)) {
      inFence = true;
      continue;
    }
    if (isCompactRhythmOrPercussionLine(trimmed)) {
      continue;
    }
    out.push(lines[i]);
  }
  return out.join('\n');
}

// ============================================================================
// METER & COUNT RULER HELPERS
// ============================================================================

export function parseTimeSignatureParts(timeSignature?: string): { num: number; den: number } {
  const clean = (timeSignature || '4/4').trim();
  const match = clean.match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  if (!match) return { num: 4, den: 4 };
  const num = Math.max(1, Math.min(16, parseInt(match[1], 10) || 4));
  const den = Math.max(1, Math.min(16, parseInt(match[2], 10) || 4));
  return { num, den };
}

export function buildBeatRulerLabels(
  timeSignature: string,
  stepsPerBar: number,
  barCount: number = 1
): string[] {
  const { num, den } = parseTimeSignatureParts(timeSignature);
  const safeBars = Math.max(1, barCount);
  const labels: string[] = [];

  for (let b = 0; b < safeBars; b++) {
    if (den === 8 && num % 3 === 0) {
      // Compound meter (e.g. 6/8, 9/8, 12/8)
      const groups = num / 3;
      const subsPerGroup = Math.max(1, Math.round(stepsPerBar / groups));
      if (subsPerGroup === 3) {
        for (let g = 1; g <= groups; g++) {
          labels.push(String(g), '&', 'a');
        }
        continue;
      }
      if (subsPerGroup === 6) {
        for (let g = 1; g <= groups; g++) {
          labels.push(String(g), '·', '&', '·', 'a', '·');
        }
        continue;
      }
      for (let s = 0; s < stepsPerBar; s++) {
        labels.push(s < num ? String(s + 1) : '·');
      }
      continue;
    }

    const subsPerBeat = stepsPerBar / num;
    if (Math.abs(subsPerBeat - 4) < 0.01) {
      for (let beat = 1; beat <= num; beat++) {
        labels.push(String(beat), 'e', '&', 'a');
      }
    } else if (Math.abs(subsPerBeat - 2) < 0.01) {
      for (let beat = 1; beat <= num; beat++) {
        labels.push(String(beat), '&');
      }
    } else if (Math.abs(subsPerBeat - 3) < 0.01) {
      for (let beat = 1; beat <= num; beat++) {
        labels.push(String(beat), 't', 'a');
      }
    } else if (Math.abs(subsPerBeat - 1) < 0.01) {
      for (let beat = 1; beat <= num; beat++) {
        labels.push(String(beat));
      }
    } else {
      for (let s = 0; s < stepsPerBar; s++) {
        const beatPos = (s * num) / stepsPerBar;
        labels.push(Math.abs(beatPos - Math.round(beatPos)) < 0.01 ? String(Math.round(beatPos) + 1) : '&');
      }
    }
  }

  return labels;
}

export function getDefaultStepsPerBar(timeSignature: string, sixteenFeel: boolean = false): number {
  const { num, den } = parseTimeSignatureParts(timeSignature);
  if (den === 8) {
    if (num === 6) return sixteenFeel ? 12 : 6;
    return num;
  }
  if (den === 4) {
    return num * (sixteenFeel ? 4 : 2);
  }
  return num * 2;
}

function getBeatStepDurationFromSubdivision(timeSignature: string, stepsPerBar: number): number {
  const { num, den } = parseTimeSignatureParts(timeSignature);
  const beatsPerBar = den === 8 && num % 3 === 0 ? num / 3 : num * (4 / den);
  return beatsPerBar / Math.max(1, stepsPerBar);
}

export function getStepDurationBeats(block: Pick<ParsedRhythmBlock, 'timeSignature' | 'stepsPerBar'>): number {
  return getBeatStepDurationFromSubdivision(block.timeSignature, block.stepsPerBar);
}

// ============================================================================
// NORMALIZERS & TOKENS
// ============================================================================

function normalizeStrumSymbol(raw: string): StrumSymbol {
  const ch = raw.trim();
  if (ch === 'D' || ch === 'd' || ch === '↓' || ch === 'v') return 'D';
  if (ch === 'U' || ch === 'u' || ch === '↑' || ch === '^') return 'U';
  if (ch === 'X') return 'X';
  if (ch === 'x' || ch === '×') return 'x';
  if (ch === 'T' || ch === 't' || ch === 'B') return 'T';
  return '-';
}

function normalizePercussionSymbol(raw: string, laneId: PercussionLaneId): PercussionHitSymbol {
  const ch = raw.trim();
  if (!ch || ch === '-' || ch === '.' || ch === '·' || ch === '_') return '-';
  if (ch === 'B' || ch === 'b' || ch === 'S' || ch === 'k' || ch === 'r' || ch === 't' || ch === 'X' || ch === 'x') {
    return ch;
  }
  if (ch === 'K') return 'B';
  if (ch === 's') return 'k';
  if (ch === 'R') return 'r';
  if (ch === 'o' || ch === 'O' || ch === '1' || ch === '●' || ch === '*') {
    return PERCUSSION_LANE_META[laneId].defaultSymbol;
  }
  return PERCUSSION_LANE_META[laneId].defaultSymbol;
}

function resolvePercussionLaneId(rawLabel: string): PercussionLaneId | null {
  const norm = rawLabel
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]/g, '');
  if (!norm) return null;
  for (const id of PERCUSSION_LANE_ORDER) {
    if (PERCUSSION_LANE_META[id].aliases.includes(norm)) {
      return id;
    }
  }
  return null;
}

function tokenizePatternRow(rawRow: string): { tokens: string[]; barBoundaries: number[] } {
  const cleaned = rawRow.replace(/^\s*\|\s*/, '').replace(/\s*\|\s*$/, '');
  const barSegments = cleaned.split('|');
  const tokens: string[] = [];
  const barBoundaries: number[] = [];

  barSegments.forEach((seg, segIdx) => {
    const segTrimmed = seg.trim();
    if (!segTrimmed) return;
    if (segIdx > 0 && tokens.length > 0) {
      barBoundaries.push(tokens.length);
    }

    // If whitespace separates tokens, split on whitespace; otherwise split char-by-char
    if (/\s/.test(segTrimmed)) {
      const parts = segTrimmed.split(/\s+/).filter(Boolean);
      parts.forEach((p) => tokens.push(p));
    } else {
      for (const ch of segTrimmed) {
        if (ch !== ' ') tokens.push(ch);
      }
    }
  });

  return { tokens, barBoundaries };
}

function inferHeaderMeta(
  headerLine: string,
  regex: RegExp,
  fallbackTimeSig: string = '4/4'
): {
  title?: string;
  tempo?: number;
  timeSignature: string;
  explicitRhythmMeta: boolean;
} {
  const match = headerLine.trim().match(regex);
  if (!match) {
    return { timeSignature: fallbackTimeSig, explicitRhythmMeta: false };
  }
  const title = match[1]?.trim() || undefined;
  const tempoNum = match[2] ? parseInt(match[2], 10) : undefined;
  const tempo = tempoNum && tempoNum >= 30 && tempoNum <= 260 ? tempoNum : undefined;
  const timeSignature = match[3]?.trim() || fallbackTimeSig;
  return {
    title,
    tempo,
    timeSignature,
    explicitRhythmMeta: Boolean(tempo || match[3])
  };
}

// ============================================================================
// DERIVE ED SHEERAN-STYLE ACOUSTIC PERCUSSION FROM STRUM PATTERN
// ============================================================================

export function buildDefaultLooperLayers(): LooperLayerGuide[] {
  return [
    {
      layer: 1,
      name: 'Capa 1 · Pulso grave y caja',
      instructions: 'Graba primero Bombo (BO, curva inferior) y Caja (CA, tapa armónica) para fijar el pulso del loop.'
    },
    {
      layer: 2,
      name: 'Capa 2 · Brillo y chasquido',
      instructions: 'Haz overdub encima con Cuerdas muteadas (CU, efecto hi-hat) y toques en el Puente/Aro (PU).'
    }
  ];
}

/**
 * Generates an acoustic guitar percussive looper transcription (`kind: 'percussion'`)
 * mirroring the groove, accents, and feel of any strumming pattern.
 */
export function derivePercussionFromStrumPattern(
  strumSteps: StrumGridStep[],
  options: {
    id?: string;
    title?: string;
    tempo?: number;
    timeSignature?: string;
    stepsPerBar?: number;
    styleTag?: string;
    sectionLabel?: string;
    isVariation?: boolean;
    notes?: string;
  } = {}
): ParsedRhythmBlock {
  const timeSignature = options.timeSignature || '4/4';
  const { num, den } = parseTimeSignatureParts(timeSignature);
  const totalSteps = Math.max(1, strumSteps.length);
  const stepsPerBar = options.stepsPerBar || totalSteps;
  const barCount = Math.max(1, Math.round(totalSteps / stepsPerBar));
  const countLabels = buildBeatRulerLabels(timeSignature, stepsPerBar, barCount);

  const cuHits: PercussionHitSymbol[] = [];
  const puHits: PercussionHitSymbol[] = [];
  const caHits: PercussionHitSymbol[] = [];
  const boHits: PercussionHitSymbol[] = [];

  for (let i = 0; i < totalSteps; i++) {
    const step = strumSteps[i];
    const posInBar = i % stepsPerBar;
    const isBeatOne = posInBar === 0;
    const halfBar = Math.round(stepsPerBar / 2);
    const isBackbeat =
      den === 4 && num === 4
        ? posInBar === Math.round(stepsPerBar * 0.25) || posInBar === Math.round(stepsPerBar * 0.75)
        : den === 4 && num === 3
        ? posInBar === Math.round(stepsPerBar / 3) || posInBar === Math.round((stepsPerBar * 2) / 3)
        : den === 8 && num === 6
        ? posInBar === halfBar
        : posInBar === halfBar;
    const isMidDownbeat =
      den === 4 && num === 4 && posInBar === halfBar;
    const isSubdivision = stepsPerBar >= 12 ? posInBar % 2 === 1 : posInBar % 2 === 1;

    let cu: PercussionHitSymbol = '-';
    let pu: PercussionHitSymbol = '-';
    let ca: PercussionHitSymbol = '-';
    let bo: PercussionHitSymbol = '-';

    if (step.symbol === 'T') {
      bo = 'B';
      if (isBackbeat) ca = 'k';
    } else if (step.symbol === 'X') {
      ca = 'S';
      cu = 'X';
      pu = 'r';
    } else if (step.symbol === 'x') {
      if (isBackbeat) {
        ca = 'S';
        cu = 'X';
        pu = 'r';
      } else {
        cu = 'x';
        if (step.accent) pu = 't';
      }
    } else if (step.symbol === 'D') {
      if (isBeatOne) {
        bo = 'B';
        cu = step.accent ? 'x' : '-';
      } else if (isBackbeat) {
        ca = step.accent ? 'S' : 'k';
        cu = 'x';
        if (step.accent) pu = 'r';
      } else if (isMidDownbeat) {
        bo = step.accent ? 'B' : 'b';
        cu = 'x';
      } else if (step.accent) {
        bo = 'b';
        pu = 't';
      } else {
        cu = 'x';
      }
    } else if (step.symbol === 'U') {
      cu = 'x';
      if (step.accent && !isBeatOne) {
        pu = 'r';
      } else if (isSubdivision && step.accent) {
        pu = 't';
      }
    } else {
      // Rest slot: subtle pocket kick only on strong beat 1 if completely empty
      if (isBeatOne) bo = 'b';
    }

    cuHits.push(cu);
    puHits.push(pu);
    caHits.push(ca);
    boHits.push(bo);
  }

  // Ensure every generated looper groove has at least a clear kick and backbeat pulse
  if (!boHits.some((h) => h === 'B')) {
    boHits[0] = 'B';
  }
  if (!caHits.some((h) => h === 'S') && totalSteps >= 4) {
    const backIdx =
      den === 4 && num === 4
        ? Math.round(stepsPerBar * 0.25)
        : Math.round(stepsPerBar / 2);
    if (backIdx < totalSteps) {
      caHits[backIdx] = 'S';
      cuHits[backIdx] = cuHits[backIdx] === '-' ? 'X' : cuHits[backIdx];
    }
    if (den === 4 && num === 4) {
      const backIdx2 = Math.round(stepsPerBar * 0.75);
      if (backIdx2 < totalSteps) {
        caHits[backIdx2] = 'S';
        puHits[backIdx2] = puHits[backIdx2] === '-' ? 'r' : puHits[backIdx2];
      }
    }
  }

  const lanes: PercussionLane[] = [
    {
      id: 'CU',
      label: PERCUSSION_LANE_META.CU.label,
      guitarZone: PERCUSSION_LANE_META.CU.guitarZone,
      technique: PERCUSSION_LANE_META.CU.technique,
      hits: cuHits,
      looperLayer: 2
    },
    {
      id: 'PU',
      label: PERCUSSION_LANE_META.PU.label,
      guitarZone: PERCUSSION_LANE_META.PU.guitarZone,
      technique: PERCUSSION_LANE_META.PU.technique,
      hits: puHits,
      looperLayer: 2
    },
    {
      id: 'CA',
      label: PERCUSSION_LANE_META.CA.label,
      guitarZone: PERCUSSION_LANE_META.CA.guitarZone,
      technique: PERCUSSION_LANE_META.CA.technique,
      hits: caHits,
      looperLayer: 1
    },
    {
      id: 'BO',
      label: PERCUSSION_LANE_META.BO.label,
      guitarZone: PERCUSSION_LANE_META.BO.guitarZone,
      technique: PERCUSSION_LANE_META.BO.technique,
      hits: boHits,
      looperLayer: 1
    }
  ];

  const baseTitle = options.title || 'Base Looper (acústica)';
  return {
    id: options.id || `perc-${Math.random().toString(36).slice(2, 8)}`,
    kind: 'percussion',
    title: baseTitle,
    tempo: options.tempo,
    timeSignature,
    subdivisionsPerBeat: Math.max(1, Math.round(stepsPerBar / Math.max(1, den === 8 && num % 3 === 0 ? num / 3 : num))),
    stepsPerBar,
    barCount,
    explicitRhythmMeta: Boolean(options.tempo || options.timeSignature),
    styleTag: options.styleTag,
    sectionLabel: options.sectionLabel,
    isVariation: options.isVariation,
    countLabels,
    lanes,
    looperLayers: buildDefaultLooperLayers(),
    notes: options.notes,
    sourceFormat: 'fence',
    rawSource: ''
  };
}

// ============================================================================
// PARSERS
// ============================================================================

export function parseRhythmFence(
  headerLine: string,
  bodyLines: string[],
  options: { id?: string; fallbackTempo?: number; fallbackTimeSignature?: string } = {}
): ParsedRhythmBlock | null {
  const meta = inferHeaderMeta(headerLine, RHYTHM_FENCE_START_REGEX, options.fallbackTimeSignature || '4/4');
  let countTokens: string[] = [];
  let accentTokens: string[] = [];
  let strumTokens: string[] = [];
  let barBoundaries: number[] = [];
  let notes: string | undefined;
  let styleTag: string | undefined;

  for (const raw of bodyLines) {
    const line = raw.trim();
    if (!line) continue;

    const kvMatch = line.match(/^([A-Za-zÁÉÍÓÚáéíóúñÑ0-9 _-]+)\s*:\s*(.+)$/);
    if (kvMatch) {
      const key = kvMatch[1]
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      const val = kvMatch[2].trim();

      if (key === 'cuenta' || key === 'count' || key === 'tiempo' || key === 'beat' || key === 'beats') {
        countTokens = tokenizePatternRow(val).tokens;
        continue;
      }
      if (key === 'acento' || key === 'accent' || key === 'accents') {
        accentTokens = tokenizePatternRow(val).tokens;
        continue;
      }
      if (key === 'rasgueo' || key === 'rasgeo' || key === 'strum' || key === 'patron' || key === 'pattern') {
        const parsed = tokenizePatternRow(val);
        strumTokens = parsed.tokens;
        barBoundaries = parsed.barBoundaries;
        continue;
      }
      if (key === 'estilo' || key === 'style' || key === 'feel') {
        styleTag = val;
        continue;
      }
      if (key === 'notas' || key === 'nota' || key === 'note' || key === 'notes') {
        notes = val;
        continue;
      }
    }

    // Fallback: unlabeled strum line like `| D - D U - U D U |`
    if (strumTokens.length === 0 && /^[DUxXTt\-\.\|·\s\^>↓↑×]+$/.test(line)) {
      const parsed = tokenizePatternRow(line);
      strumTokens = parsed.tokens;
      barBoundaries = parsed.barBoundaries;
    }
  }

  if (strumTokens.length === 0) return null;

  const barCount = Math.max(1, barBoundaries.length + 1);
  const stepsPerBar = Math.max(1, Math.round(strumTokens.length / barCount));
  const { num, den } = parseTimeSignatureParts(meta.timeSignature);
  const beats = den === 8 && num % 3 === 0 ? num / 3 : num;
  const countLabels =
    countTokens.length === strumTokens.length
      ? countTokens
      : buildBeatRulerLabels(meta.timeSignature, stepsPerBar, barCount);

  const barBoundarySet = new Set(barBoundaries);
  const strumSteps: StrumGridStep[] = strumTokens.map((tok, idx) => {
    const inlineAccent = tok.startsWith('>') || tok.startsWith('^');
    const cleanTok = inlineAccent ? tok.slice(1) : tok;
    const lineAccent = accentTokens[idx] === '>' || accentTokens[idx] === '^' || accentTokens[idx] === '!';
    return {
      label: countLabels[idx] || String(idx + 1),
      symbol: normalizeStrumSymbol(cleanTok),
      accent: inlineAccent || lineAccent,
      barStart: barBoundarySet.has(idx)
    };
  });

  const block: ParsedRhythmBlock = {
    id: options.id || `rhythm-${Math.random().toString(36).slice(2, 8)}`,
    kind: 'rhythm',
    title: meta.title,
    tempo: meta.tempo ?? options.fallbackTempo,
    timeSignature: meta.timeSignature,
    subdivisionsPerBeat: Math.max(1, Math.round(stepsPerBar / Math.max(1, beats))),
    stepsPerBar,
    barCount,
    explicitRhythmMeta: meta.explicitRhythmMeta,
    styleTag,
    countLabels,
    strumSteps,
    notes,
    sourceFormat: 'fence',
    rawSource: [headerLine, ...bodyLines, '```'].join('\n')
  };

  return block;
}

export function parsePercussionFence(
  headerLine: string,
  bodyLines: string[],
  options: { id?: string; fallbackTempo?: number; fallbackTimeSignature?: string } = {}
): ParsedRhythmBlock | null {
  const meta = inferHeaderMeta(headerLine, PERCUSSION_FENCE_START_REGEX, options.fallbackTimeSignature || '4/4');
  let countTokens: string[] = [];
  let barBoundaries: number[] = [];
  let styleTag: string | undefined;
  let notes: string | undefined;
  const looperLayers: LooperLayerGuide[] = [];
  const laneRows: Array<{ id: PercussionLaneId; tokens: string[] }> = [];

  for (const raw of bodyLines) {
    const line = raw.trim();
    if (!line) continue;

    const kvMatch = line.match(/^([A-Za-zÁÉÍÓÚáéíóúñÑ0-9 _-]+)\s*:\s*(.+)$/);
    if (!kvMatch) continue;

    const rawKey = kvMatch[1].trim();
    const normKey = rawKey
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const val = kvMatch[2].trim();

    if (normKey === 'cuenta' || normKey === 'count' || normKey === 'tiempo' || normKey === 'beat' || normKey === 'beats') {
      const parsed = tokenizePatternRow(val);
      countTokens = parsed.tokens;
      if (barBoundaries.length === 0) barBoundaries = parsed.barBoundaries;
      continue;
    }
    if (normKey === 'estilo' || normKey === 'style' || normKey === 'feel') {
      styleTag = val;
      continue;
    }
    if (normKey === 'notas' || normKey === 'nota' || normKey === 'note' || normKey === 'notes') {
      notes = val;
      continue;
    }
    if (normKey.startsWith('capa 1') || normKey === 'capa1' || normKey === 'layer1') {
      looperLayers.push({ layer: 1, name: rawKey, instructions: val });
      continue;
    }
    if (normKey.startsWith('capa 2') || normKey === 'capa2' || normKey === 'layer2') {
      looperLayers.push({ layer: 2, name: rawKey, instructions: val });
      continue;
    }

    const laneId = resolvePercussionLaneId(rawKey);
    if (laneId) {
      const parsed = tokenizePatternRow(val);
      if (parsed.tokens.length > 0) {
        if (barBoundaries.length === 0 && parsed.barBoundaries.length > 0) {
          barBoundaries = parsed.barBoundaries;
        }
        laneRows.push({ id: laneId, tokens: parsed.tokens });
      }
    }
  }

  if (laneRows.length === 0) return null;

  const totalSteps = Math.max(...laneRows.map((r) => r.tokens.length), countTokens.length);
  if (totalSteps <= 0) return null;

  const barCount = Math.max(1, barBoundaries.length + 1);
  const stepsPerBar = Math.max(1, Math.round(totalSteps / barCount));
  const { num, den } = parseTimeSignatureParts(meta.timeSignature);
  const beats = den === 8 && num % 3 === 0 ? num / 3 : num;
  const countLabels =
    countTokens.length === totalSteps
      ? countTokens
      : buildBeatRulerLabels(meta.timeSignature, stepsPerBar, barCount);

  // Preserve canonical acoustic-kit top-to-bottom order (CU → PU → CA → BO)
  const sortedLanes = laneRows
    .map((row) => {
      const metaLane = PERCUSSION_LANE_META[row.id];
      const padded = [...row.tokens];
      while (padded.length < totalSteps) padded.push('-');
      return {
        id: row.id,
        label: metaLane.label,
        guitarZone: metaLane.guitarZone,
        technique: metaLane.technique,
        hits: padded.slice(0, totalSteps).map((t) => normalizePercussionSymbol(t, row.id)),
        looperLayer: metaLane.looperLayer
      } satisfies PercussionLane;
    })
    .sort((a, b) => PERCUSSION_LANE_ORDER.indexOf(a.id) - PERCUSSION_LANE_ORDER.indexOf(b.id));

  return {
    id: options.id || `perc-${Math.random().toString(36).slice(2, 8)}`,
    kind: 'percussion',
    title: meta.title,
    tempo: meta.tempo ?? options.fallbackTempo,
    timeSignature: meta.timeSignature,
    subdivisionsPerBeat: Math.max(1, Math.round(stepsPerBar / Math.max(1, beats))),
    stepsPerBar,
    barCount,
    explicitRhythmMeta: meta.explicitRhythmMeta,
    styleTag,
    countLabels,
    lanes: sortedLanes,
    looperLayers: looperLayers.length > 0 ? looperLayers : buildDefaultLooperLayers(),
    notes,
    sourceFormat: 'fence',
    rawSource: [headerLine, ...bodyLines, '```'].join('\n')
  };
}

export function parseCompactRhythmLine(
  line: string,
  options: { id?: string; fallbackTempo?: number; fallbackTimeSignature?: string } = {}
): ParsedRhythmBlock | null {
  const trimmed = line.trim();

  const rMatch = trimmed.match(COMPACT_RHYTHM_LINE_REGEX);
  if (rMatch) {
    const title = rMatch[1]?.trim() || undefined;
    const tempoNum = rMatch[2] ? parseInt(rMatch[2], 10) : undefined;
    const tempo = tempoNum && tempoNum >= 30 && tempoNum <= 260 ? tempoNum : options.fallbackTempo;
    const timeSignature = rMatch[3]?.trim() || options.fallbackTimeSignature || '4/4';
    const body = rMatch[4].trim();
    const parsed = tokenizePatternRow(body);
    if (parsed.tokens.length === 0) return null;

    const barCount = Math.max(1, parsed.barBoundaries.length + 1);
    const stepsPerBar = Math.max(1, Math.round(parsed.tokens.length / barCount));
    const countLabels = buildBeatRulerLabels(timeSignature, stepsPerBar, barCount);
    const barSet = new Set(parsed.barBoundaries);
    const strumSteps: StrumGridStep[] = parsed.tokens.map((tok, idx) => {
      const accent = tok.startsWith('>') || tok.startsWith('^');
      return {
        label: countLabels[idx] || String(idx + 1),
        symbol: normalizeStrumSymbol(accent ? tok.slice(1) : tok),
        accent,
        barStart: barSet.has(idx)
      };
    });

    const { num, den } = parseTimeSignatureParts(timeSignature);
    const beats = den === 8 && num % 3 === 0 ? num / 3 : num;
    return {
      id: options.id || `rhythm-${Math.random().toString(36).slice(2, 8)}`,
      kind: 'rhythm',
      title,
      tempo,
      timeSignature,
      subdivisionsPerBeat: Math.max(1, Math.round(stepsPerBar / Math.max(1, beats))),
      stepsPerBar,
      barCount,
      explicitRhythmMeta: Boolean(rMatch[2] || rMatch[3]),
      countLabels,
      strumSteps,
      sourceFormat: 'compact',
      rawSource: trimmed
    };
  }

  const pMatch = trimmed.match(COMPACT_PERCUSSION_LINE_REGEX);
  if (pMatch) {
    const title = pMatch[1]?.trim() || undefined;
    const tempoNum = pMatch[2] ? parseInt(pMatch[2], 10) : undefined;
    const tempo = tempoNum && tempoNum >= 30 && tempoNum <= 260 ? tempoNum : options.fallbackTempo;
    const timeSignature = pMatch[3]?.trim() || options.fallbackTimeSignature || '4/4';
    const body = pMatch[4].trim();
    const parts = body.split('|').map((s) => s.trim()).filter(Boolean);
    const parsed = parsePercussionFence(
      `\`\`\`percussion${title ? ` "${title}"` : ''}${tempo ? ` @${tempo}` : ''} ${timeSignature}`,
      parts,
      { id: options.id, fallbackTempo: tempo, fallbackTimeSignature: timeSignature }
    );
    if (parsed) {
      return { ...parsed, sourceFormat: 'compact', rawSource: trimmed };
    }
  }

  return null;
}

// ============================================================================
// SERIALIZERS (CLEAN, PORTABLE MARKDOWN / ASCII)
// ============================================================================

function formatHeaderMeta(block: ParsedRhythmBlock, fenceName: string): string {
  const titlePart = block.title ? ` "${block.title.replace(/"/g, "'")}"` : '';
  const tempoPart = block.tempo ? ` @${Math.round(block.tempo)}` : '';
  const sigPart = block.timeSignature ? ` ${block.timeSignature}` : '';
  return `\`\`\`${fenceName}${titlePart}${tempoPart}${sigPart}`;
}

function padCell(val: string, cellWidth: number): string {
  return val.padEnd(cellWidth, ' ');
}

function formatGridRow(
  tokens: string[],
  stepsPerBar: number,
  cellWidth: number
): string {
  const bars: string[] = [];
  for (let start = 0; start < tokens.length; start += stepsPerBar) {
    const slice = tokens.slice(start, start + stepsPerBar);
    bars.push(slice.map((t) => padCell(t, cellWidth)).join(' ').trimEnd());
  }
  return `| ${bars.join(' | ')} |`;
}

export function serializeRhythmBlockToMarkdown(block: ParsedRhythmBlock): string {
  if (block.kind === 'percussion') {
    return serializePercussionBlockToMarkdown(block);
  }

  const steps = block.strumSteps || [];
  if (steps.length === 0) return '';

  const stepsPerBar = Math.max(1, block.stepsPerBar || steps.length);
  const cellWidth = stepsPerBar >= 12 ? 1 : 2;
  const countRow =
    block.countLabels.length === steps.length
      ? block.countLabels
      : buildBeatRulerLabels(block.timeSignature, stepsPerBar, Math.max(1, Math.round(steps.length / stepsPerBar)));
  const hasAccents = steps.some((s) => s.accent);
  const accentRow = steps.map((s) => (s.accent ? '>' : '.'));
  const strumRow = steps.map((s) => s.symbol);

  const lines: string[] = [formatHeaderMeta(block, 'rhythm')];
  if (block.styleTag) {
    lines.push(`Estilo:  ${block.styleTag}`);
  }
  lines.push(`Cuenta:  ${formatGridRow(countRow, stepsPerBar, cellWidth)}`);
  if (hasAccents) {
    lines.push(`Acento:  ${formatGridRow(accentRow, stepsPerBar, cellWidth)}`);
  }
  lines.push(`Rasgueo: ${formatGridRow(strumRow, stepsPerBar, cellWidth)}`);
  if (block.notes) {
    lines.push(`Notas:   ${block.notes}`);
  }
  lines.push('```');
  return lines.join('\n');
}

export function serializePercussionBlockToMarkdown(block: ParsedRhythmBlock): string {
  const lanes = block.lanes || [];
  if (lanes.length === 0) return '';

  const totalSteps = lanes[0].hits.length;
  const stepsPerBar = Math.max(1, block.stepsPerBar || totalSteps);
  const cellWidth = stepsPerBar >= 12 ? 1 : 2;
  const countRow =
    block.countLabels.length === totalSteps
      ? block.countLabels
      : buildBeatRulerLabels(block.timeSignature, stepsPerBar, Math.max(1, Math.round(totalSteps / stepsPerBar)));

  const lines: string[] = [formatHeaderMeta(block, 'percussion')];
  if (block.styleTag) {
    lines.push(`Estilo:  ${block.styleTag}`);
  }
  lines.push(`Cuenta:  ${formatGridRow(countRow, stepsPerBar, cellWidth)}`);
  for (const lane of lanes) {
    const label = `${lane.label}:`.padEnd(8, ' ');
    lines.push(`${label} ${formatGridRow(lane.hits, stepsPerBar, cellWidth)}`);
  }
  if (block.looperLayers && block.looperLayers.length > 0) {
    for (const layer of block.looperLayers) {
      lines.push(`Capa ${layer.layer}:  ${layer.instructions}`);
    }
  }
  if (block.notes) {
    lines.push(`Notas:   ${block.notes}`);
  }
  lines.push('```');
  return lines.join('\n');
}

export function serializeRhythmBlockToCompact(block: ParsedRhythmBlock): string {
  const titlePart = block.title ? ` "${block.title.replace(/"/g, "'")}"` : '';
  const tempoPart = block.tempo ? ` @${Math.round(block.tempo)}` : '';
  const sigPart = block.timeSignature ? ` ${block.timeSignature}` : '';

  if (block.kind === 'rhythm') {
    const steps = block.strumSteps || [];
    const tokens = steps.map((s) => `${s.accent ? '>' : ''}${s.symbol}`);
    const stepsPerBar = Math.max(1, block.stepsPerBar || steps.length);
    const bars: string[] = [];
    for (let i = 0; i < tokens.length; i += stepsPerBar) {
      bars.push(tokens.slice(i, i + stepsPerBar).join(' '));
    }
    return `{rhythm${titlePart}${tempoPart}${sigPart}: ${bars.join(' | ')}}`;
  }

  const lanes = (block.lanes || []).map((l) => `${l.id}:${l.hits.join('')}`);
  return `{percussion${titlePart}${tempoPart}${sigPart}: ${lanes.join(' | ')}}`;
}

export function serializeRhythmAndPercussionBundle(
  strumBlock: ParsedRhythmBlock,
  percussionBlock?: ParsedRhythmBlock | null
): string {
  const parts = [serializeRhythmBlockToMarkdown(strumBlock)];
  if (percussionBlock) {
    parts.push(serializePercussionBlockToMarkdown(percussionBlock));
  }
  return parts.filter(Boolean).join('\n\n');
}

export function buildRhythmSignature(block: ParsedRhythmBlock): string {
  if (block.kind === 'rhythm') {
    return (block.strumSteps || []).map((s) => `${s.accent ? '>' : ''}${s.symbol}`).join('');
  }
  return (block.lanes || []).map((l) => `${l.id}:${l.hits.join('')}`).join('|');
}
