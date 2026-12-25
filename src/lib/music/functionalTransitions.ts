/**
 * Pure, dependency-free functional harmony transition scoring engine.
 * Shared by both the composer UI (`harmonyEngine.ts` -> `suggestNextChords`)
 * and the Viterbi chord decoder (`chords.ts`) so both obey the same
 * directed, key- and mode-conditioned harmonic syntax.
 */

export type FunctionalMode =
  | 'major'
  | 'minor'
  | 'harmonic_minor'
  | 'melodic_minor'
  | 'dorian'
  | 'mixolydian'
  | 'phrygian';

export interface FunctionalKeyContext {
  key: string;
  scale?: 'major' | 'minor';
  mode?: FunctionalMode;
  confidence?: number;
}

interface ParsedFunctionalChord {
  rootPc: number;
  suffix: string;
  isValid: boolean;
  isMinor: boolean;
  isMajor: boolean;
  isDom7: boolean;
  isDim: boolean;
  isSus: boolean;
}

const NOTE_TO_PC: Record<string, number> = {
  C: 0,
  'B#': 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  Fb: 4,
  F: 5,
  'E#': 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
  Cb: 11
};

const DIATONIC_SCALE_PCS: Record<FunctionalMode, ReadonlyArray<number>> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  melodic_minor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10]
};

export interface FunctionalRuleEntry {
  toDegree: number;
  toQuality: 'major' | 'minor' | 'dom7' | 'dim' | 'any';
  weight: number;
  reason: string;
}

function parseRootPc(note: string): number {
  const cleaned = note.trim();
  if (NOTE_TO_PC[cleaned] !== undefined) return NOTE_TO_PC[cleaned];
  const m = cleaned.match(/^([A-Ga-g][#b]?)/);
  if (!m) return -1;
  const norm = m[1].charAt(0).toUpperCase() + m[1].slice(1);
  return NOTE_TO_PC[norm] ?? -1;
}

function parseFunctionalChord(symbol: string): ParsedFunctionalChord {
  const trimmed = (symbol || '').trim();
  if (!trimmed || trimmed === 'N.C.' || trimmed === 'N' || trimmed === 'NC') {
    return {
      rootPc: -1,
      suffix: '',
      isValid: false,
      isMinor: false,
      isMajor: false,
      isDom7: false,
      isDim: false,
      isSus: false
    };
  }
  const base = trimmed.split('/')[0].trim();
  const match = base.match(/^([A-Ga-g][#b]?)(.*)$/);
  if (!match) {
    return {
      rootPc: -1,
      suffix: '',
      isValid: false,
      isMinor: false,
      isMajor: false,
      isDom7: false,
      isDim: false,
      isSus: false
    };
  }
  const rootPc = parseRootPc(match[1]);
  const suffix = match[2].trim();
  if (rootPc < 0) {
    return {
      rootPc: -1,
      suffix,
      isValid: false,
      isMinor: false,
      isMajor: false,
      isDom7: false,
      isDim: false,
      isSus: false
    };
  }

  const isDim =
    suffix.includes('dim') ||
    suffix.includes('°') ||
    suffix.includes('m7b5') ||
    suffix.includes('ø');
  const isSus = suffix.includes('sus');
  const isDom7 = suffix === '7' || suffix === '9' || suffix === '13';
  const isMinor =
    !isDim &&
    !isSus &&
    (suffix === 'm' ||
      suffix === 'min' ||
      suffix === 'm7' ||
      suffix === 'min7' ||
      suffix === 'm6' ||
      suffix === 'm9' ||
      suffix === 'min9' ||
      suffix === 'madd9' ||
      suffix === 'madd2' ||
      suffix === 'mMaj7' ||
      (suffix.startsWith('m') && !suffix.startsWith('maj')));
  const isMajor =
    !isMinor &&
    !isDim &&
    !isSus &&
    (suffix === '' ||
      suffix === 'maj' ||
      suffix === 'maj7' ||
      suffix === 'M7' ||
      suffix === 'add9' ||
      suffix === 'add2' ||
      suffix === '6' ||
      isDom7);

  return {
    rootPc,
    suffix,
    isValid: true,
    isMinor,
    isMajor,
    isDom7,
    isDim,
    isSus
  };
}

function resolveKeyAndMode(ctx: FunctionalKeyContext): {
  tonicPc: number;
  mode: FunctionalMode;
  confidence: number;
} | null {
  if (!ctx || !ctx.key) return null;
  const raw = ctx.key.trim();
  const isMinorSuffix = raw.endsWith('m') && !raw.endsWith('dim') && !raw.endsWith('maj7');
  const rootPart = isMinorSuffix ? raw.slice(0, -1) : raw;
  const tonicPc = parseRootPc(rootPart);
  if (tonicPc < 0) return null;

  const mode: FunctionalMode =
    ctx.mode ?? (ctx.scale === 'minor' || isMinorSuffix ? 'minor' : 'major');
  const confidence = Math.max(0, Math.min(1, ctx.confidence ?? 0.75));
  return { tonicPc, mode, confidence };
}

function matchesQuality(
  chord: ParsedFunctionalChord,
  quality: FunctionalRuleEntry['toQuality']
): boolean {
  switch (quality) {
    case 'any':
      return true;
    case 'major':
      return chord.isMajor || chord.isSus;
    case 'minor':
      return chord.isMinor || chord.isSus;
    case 'dom7':
      return chord.isDom7 || chord.isMajor;
    case 'dim':
      return chord.isDim;
    default:
      return true;
  }
}

function isDegreeInScale(degree: number, mode: FunctionalMode): boolean {
  const pcs = DIATONIC_SCALE_PCS[mode] || DIATONIC_SCALE_PCS.major;
  return pcs.includes(degree);
}

/**
 * Returns directed functional transition targets for a given degree (0..11) and mode.
 * Directly mirrors and formalizes the progressions in `harmonyEngine.ts`'s `suggestNextChords`.
 */
export function getFunctionalRulesForDegree(
  fromDegree: number,
  mode: FunctionalMode
): FunctionalRuleEntry[] {
  const deg = ((fromDegree % 12) + 12) % 12;

  if (mode === 'mixolydian') {
    switch (deg) {
      case 0: // I
        return [
          { toDegree: 10, toQuality: 'major', weight: 0.72, reason: 'Giro mixolidio I → bVII' },
          { toDegree: 5, toQuality: 'major', weight: 0.62, reason: 'Subdominante I → IV' },
          { toDegree: 7, toQuality: 'minor', weight: 0.48, reason: 'Dominante modal I → v' },
          { toDegree: 9, toQuality: 'minor', weight: 0.44, reason: 'Relativo I → vi' }
        ];
      case 10: // bVII
        return [
          { toDegree: 0, toQuality: 'major', weight: 0.86, reason: 'Cadencia mixolidia bVII → I' },
          { toDegree: 5, toQuality: 'major', weight: 0.64, reason: 'Progresión bVII → IV' },
          { toDegree: 2, toQuality: 'minor', weight: 0.38, reason: 'Hacia ii' }
        ];
      case 5: // IV
        return [
          { toDegree: 0, toQuality: 'major', weight: 0.74, reason: 'Cadencia plagal IV → I' },
          { toDegree: 10, toQuality: 'major', weight: 0.62, reason: 'Hacia bVII' },
          { toDegree: 7, toQuality: 'minor', weight: 0.56, reason: 'Hacia v' }
        ];
      case 7: // v / V
        return [
          { toDegree: 0, toQuality: 'major', weight: 0.78, reason: 'Resolución v/V → I' },
          { toDegree: 5, toQuality: 'major', weight: 0.50, reason: 'Retorno v → IV' },
          { toDegree: 10, toQuality: 'major', weight: 0.44, reason: 'Hacia bVII' }
        ];
      case 2: // ii
        return [
          { toDegree: 5, toQuality: 'major', weight: 0.58, reason: 'Predominante ii → IV' },
          { toDegree: 7, toQuality: 'any', weight: 0.68, reason: 'Cadencia ii → v/V' },
          { toDegree: 0, toQuality: 'major', weight: 0.42, reason: 'Regreso a I' }
        ];
      case 9: // vi
        return [
          { toDegree: 5, toQuality: 'major', weight: 0.68, reason: 'Progresión vi → IV' },
          { toDegree: 10, toQuality: 'major', weight: 0.52, reason: 'Hacia bVII' },
          { toDegree: 2, toQuality: 'minor', weight: 0.52, reason: 'Círculo vi → ii' }
        ];
      default:
        return [];
    }
  }

  if (mode === 'dorian') {
    switch (deg) {
      case 0: // i
        return [
          { toDegree: 5, toQuality: 'major', weight: 0.68, reason: 'Color dórico i → IV' },
          { toDegree: 10, toQuality: 'major', weight: 0.56, reason: 'Movimiento modal i → bVII' },
          { toDegree: 2, toQuality: 'minor', weight: 0.48, reason: 'Hacia ii' },
          { toDegree: 3, toQuality: 'major', weight: 0.42, reason: 'Hacia bIII' }
        ];
      case 5: // IV (signature Dorian major)
        return [
          { toDegree: 0, toQuality: 'minor', weight: 0.80, reason: 'Cadencia dórica IV → i' },
          { toDegree: 10, toQuality: 'major', weight: 0.58, reason: 'Hacia bVII' },
          { toDegree: 7, toQuality: 'any', weight: 0.56, reason: 'Hacia v/V7' }
        ];
      case 10: // bVII
        return [
          { toDegree: 0, toQuality: 'minor', weight: 0.74, reason: 'Resolución modal bVII → i' },
          { toDegree: 5, toQuality: 'major', weight: 0.60, reason: 'Hacia IV dórico' },
          { toDegree: 3, toQuality: 'major', weight: 0.56, reason: 'Hacia bIII' }
        ];
      case 2: // ii
        return [
          { toDegree: 5, toQuality: 'major', weight: 0.66, reason: 'Hacia IV' },
          { toDegree: 7, toQuality: 'any', weight: 0.66, reason: 'Hacia v/V7' },
          { toDegree: 0, toQuality: 'minor', weight: 0.48, reason: 'Retorno a i' }
        ];
      case 7: // v / V
        return [
          { toDegree: 0, toQuality: 'minor', weight: 0.78, reason: 'Resolución v/V → i' },
          { toDegree: 5, toQuality: 'major', weight: 0.50, reason: 'Retorno a IV' }
        ];
      case 3: // bIII
        return [
          { toDegree: 5, toQuality: 'major', weight: 0.56, reason: 'Hacia IV' },
          { toDegree: 10, toQuality: 'major', weight: 0.52, reason: 'Hacia bVII' },
          { toDegree: 0, toQuality: 'minor', weight: 0.40, reason: 'Hacia i' }
        ];
      default:
        return [];
    }
  }

  if (mode === 'phrygian') {
    switch (deg) {
      case 0: // i or Spanish Phrygian major I
        return [
          { toDegree: 1, toQuality: 'major', weight: 0.76, reason: 'Giro frigio I/i → bII' },
          { toDegree: 10, toQuality: 'any', weight: 0.68, reason: 'Cadencia andaluza i → bVII' },
          { toDegree: 8, toQuality: 'major', weight: 0.56, reason: 'Hacia bVI' },
          { toDegree: 5, toQuality: 'minor', weight: 0.46, reason: 'Subdominante iv' }
        ];
      case 1: // bII (Neapolitan / Andalusian tension)
        return [
          { toDegree: 0, toQuality: 'any', weight: 0.88, reason: 'Cadencia frigia bII → I/i' },
          { toDegree: 3, toQuality: 'major', weight: 0.52, reason: 'Ascenso bII → bIII' },
          { toDegree: 10, toQuality: 'any', weight: 0.46, reason: 'Hacia bVII' }
        ];
      case 10: // bVII / bvii
        return [
          { toDegree: 8, toQuality: 'major', weight: 0.72, reason: 'Descenso andaluz bVII → bVI' },
          { toDegree: 0, toQuality: 'any', weight: 0.66, reason: 'Resolución modal bVII → i/I' },
          { toDegree: 3, toQuality: 'major', weight: 0.56, reason: 'Hacia bIII' }
        ];
      case 8: // bVI
        return [
          { toDegree: 7, toQuality: 'dom7', weight: 0.84, reason: 'Cadencia andaluza bVI → V7' },
          { toDegree: 10, toQuality: 'any', weight: 0.62, reason: 'Ascenso bVI → bVII' },
          { toDegree: 1, toQuality: 'major', weight: 0.54, reason: 'Hacia bII' }
        ];
      case 7: // V / V7
        return [
          { toDegree: 0, toQuality: 'any', weight: 0.90, reason: 'Resolución dominante V → i/I' },
          { toDegree: 8, toQuality: 'major', weight: 0.56, reason: 'Cadencia rota V → bVI' }
        ];
      case 3: // bIII
        return [
          { toDegree: 1, toQuality: 'major', weight: 0.60, reason: 'Descenso bIII → bII' },
          { toDegree: 5, toQuality: 'minor', weight: 0.52, reason: 'Hacia iv' }
        ];
      case 5: // iv
        return [
          { toDegree: 3, toQuality: 'major', weight: 0.56, reason: 'Hacia bIII' },
          { toDegree: 7, toQuality: 'dom7', weight: 0.70, reason: 'Hacia V7' },
          { toDegree: 0, toQuality: 'any', weight: 0.52, reason: 'Plagal iv → i' }
        ];
      default:
        return [];
    }
  }

  if (mode === 'minor' || mode === 'harmonic_minor' || mode === 'melodic_minor') {
    const domBonus = mode === 'harmonic_minor' ? 0.08 : 0;
    switch (deg) {
      case 0: // i
        return [
          { toDegree: 8, toQuality: 'major', weight: 0.48, reason: 'Progresión andaluza / folk i → bVI' },
          { toDegree: 5, toQuality: 'minor', weight: 0.46, reason: 'Subdominante i → iv' },
          { toDegree: 10, toQuality: 'major', weight: 0.46, reason: 'Descenso modal i → bVII' },
          { toDegree: 7, toQuality: 'dom7', weight: 0.36, reason: 'Tensión armónica i → V7' },
          { toDegree: 3, toQuality: 'major', weight: 0.38, reason: 'Hacia relativo bIII' }
        ];
      case 2: // ii° / iiø7
        return [
          { toDegree: 7, toQuality: 'dom7', weight: 0.78 + domBonus, reason: 'Cadencia ii° → V7' },
          { toDegree: 5, toQuality: 'minor', weight: 0.44, reason: 'Hacia iv' }
        ];
      case 3: // bIII
        return [
          { toDegree: 8, toQuality: 'major', weight: 0.62, reason: 'Círculo bIII → bVI' },
          { toDegree: 5, toQuality: 'minor', weight: 0.54, reason: 'Hacia iv' },
          { toDegree: 10, toQuality: 'major', weight: 0.52, reason: 'Hacia bVII' },
          { toDegree: 7, toQuality: 'dom7', weight: 0.46, reason: 'Hacia V7' }
        ];
      case 5: // iv
        return [
          { toDegree: 7, toQuality: 'dom7', weight: 0.78 + domBonus, reason: 'Cadencia clásica iv → V7' },
          { toDegree: 0, toQuality: 'minor', weight: 0.56, reason: 'Cadencia plagal iv → i' },
          { toDegree: 10, toQuality: 'major', weight: 0.48, reason: 'Hacia bVII' },
          { toDegree: 3, toQuality: 'major', weight: 0.44, reason: 'Hacia relativo mayor bIII' }
        ];
      case 7: // V / v
        return [
          { toDegree: 0, toQuality: 'minor', weight: 0.90 + domBonus, reason: 'Resolución a tónica V → i' },
          { toDegree: 8, toQuality: 'major', weight: 0.54, reason: 'Cadencia rota V → bVI' },
          { toDegree: 5, toQuality: 'minor', weight: 0.38, reason: 'Retorno suave V → iv' },
          { toDegree: 0, toQuality: 'major', weight: 0.42, reason: 'Picardia V → I' }
        ];
      case 8: // bVI
        return [
          { toDegree: 10, toQuality: 'major', weight: 0.74, reason: 'Ascenso bVI → bVII' },
          { toDegree: 7, toQuality: 'dom7', weight: 0.78 + domBonus, reason: 'Cadencia andaluza bVI → V7' },
          { toDegree: 3, toQuality: 'major', weight: 0.52, reason: 'Hacia relativo bIII' },
          { toDegree: 5, toQuality: 'minor', weight: 0.50, reason: 'Predominante bVI → iv' }
        ];
      case 10: // bVII
        return [
          { toDegree: 0, toQuality: 'minor', weight: 0.76, reason: 'Resolución modal bVII → i' },
          { toDegree: 3, toQuality: 'major', weight: 0.64, reason: 'Dominante del relativo bVII → bIII' },
          { toDegree: 8, toQuality: 'major', weight: 0.58, reason: 'Descenso bVII → bVI' },
          { toDegree: 7, toQuality: 'dom7', weight: 0.48, reason: 'Tensión final bVII → V7' }
        ];
      case 11: // vii°7
        return [
          { toDegree: 0, toQuality: 'minor', weight: 0.80 + domBonus, reason: 'Resolución sensible vii°7 → i' }
        ];
      default:
        return [];
    }
  }

  // Major (Ionian)
  switch (deg) {
    case 0: // I
      return [
        { toDegree: 5, toQuality: 'major', weight: 0.44, reason: 'Hacia subdominante I → IV' },
        { toDegree: 9, toQuality: 'minor', weight: 0.42, reason: 'Relativo menor I → vi' },
        { toDegree: 7, toQuality: 'dom7', weight: 0.36, reason: 'Hacia dominante I → V' },
        { toDegree: 2, toQuality: 'minor', weight: 0.32, reason: 'Preparación jazz/pop I → ii' }
      ];
    case 2: // ii
      return [
        { toDegree: 7, toQuality: 'dom7', weight: 0.80, reason: 'Cadencia ii → V/V7' },
        { toDegree: 5, toQuality: 'major', weight: 0.42, reason: 'Hacia subdominante IV' },
        { toDegree: 0, toQuality: 'major', weight: 0.36, reason: 'Retorno directo ii → I' }
      ];
    case 4: // iii
      return [
        { toDegree: 9, toQuality: 'minor', weight: 0.56, reason: 'Círculo de quintas iii → vi' },
        { toDegree: 5, toQuality: 'major', weight: 0.48, reason: 'Movimiento suave iii → IV' }
      ];
    case 5: // IV
      return [
        { toDegree: 7, toQuality: 'dom7', weight: 0.74, reason: 'Cadencia auténtica IV → V' },
        { toDegree: 0, toQuality: 'major', weight: 0.58, reason: 'Cadencia plagal IV → I' },
        { toDegree: 5, toQuality: 'minor', weight: 0.44, reason: 'Nostalgia IV → iv' },
        { toDegree: 2, toQuality: 'minor', weight: 0.40, reason: 'Prolongación IV → ii' }
      ];
    case 7: // V / V7
      return [
        { toDegree: 0, toQuality: 'major', weight: 0.90, reason: 'Resolución auténtica V → I' },
        { toDegree: 9, toQuality: 'minor', weight: 0.52, reason: 'Cadencia rota V → vi' },
        { toDegree: 5, toQuality: 'major', weight: 0.38, reason: 'V → IV (rock/folk)' },
        { toDegree: 10, toQuality: 'major', weight: 0.28, reason: 'Giro modal V → bVII' }
      ];
    case 9: // vi
      return [
        { toDegree: 5, toQuality: 'major', weight: 0.70, reason: 'Progresión pop vi → IV' },
        { toDegree: 2, toQuality: 'minor', weight: 0.58, reason: 'Círculo de quintas vi → ii' },
        { toDegree: 7, toQuality: 'dom7', weight: 0.52, reason: 'Hacia dominante vi → V' },
        { toDegree: 0, toQuality: 'major', weight: 0.40, reason: 'Retorno vi → I' }
      ];
    case 10: // borrowed bVII
      return [
        { toDegree: 0, toQuality: 'major', weight: 0.66, reason: 'Cadencia mixolidia bVII → I' },
        { toDegree: 5, toQuality: 'major', weight: 0.48, reason: 'Progresión bVII → IV' }
      ];
    case 11: // vii°
      return [
        { toDegree: 0, toQuality: 'major', weight: 0.76, reason: 'Resolución sensible vii° → I' },
        { toDegree: 9, toQuality: 'minor', weight: 0.40, reason: 'Hacia vi' }
      ];
    default:
      return [];
  }
}

/**
 * Computes an ASYMMETRIC directed transition affinity score from `fromChord` to `toChord`
 * conditioned on the active `(key, mode)`.
 *
 * Unlike symmetric pitch-class overlap, this favors real musical resolutions:
 *   - `V/V7 → I` scores significantly higher than `I → V`
 *   - `ii/IV → V`, `vi → IV`, `bVI → bVII → i`, `bVI → V7 → i`
 *   - Secondary dominant resolutions down a P5 (`E7 → Am`, `A7 → Dm`, `D7 → G`)
 *   - Gentle penalty for rare non-functional jumps to non-diatonic chords.
 */
export function scoreFunctionalChordTransition(
  fromChord: string,
  toChord: string,
  keyContext?: FunctionalKeyContext | null
): number {
  const from = parseFunctionalChord(fromChord);
  const to = parseFunctionalChord(toChord);
  if (!from.isValid || !to.isValid) return 0;

  // Same-root quality refinement / resolution (e.g. G -> G7, Dsus4 -> D, IV -> iv)
  if (from.rootPc === to.rootPc) {
    if (from.isSus && (to.isMajor || to.isMinor)) return 0.36;
    if (from.isMajor && to.isMinor) {
      // Classic IV -> iv nostalgic modal borrow in major
      const rk = keyContext ? resolveKeyAndMode(keyContext) : null;
      if (rk && rk.mode === 'major' && (from.rootPc - rk.tonicPc + 12) % 12 === 5) {
        return 0.44 * (0.45 + 0.55 * rk.confidence);
      }
      return 0.16;
    }
    if ((from.isMajor || from.isMinor) && to.isDom7) return 0.28;
    return 0.20;
  }

  const interval = (to.rootPc - from.rootPc + 12) % 12;

  // Without a detected key context, still reward universal dominant-7th down-5th resolutions
  if (!keyContext) {
    if (from.isDom7 && interval === 5) return 0.65;
    if (interval === 5) return 0.24; // falling fifth (slightly favored over rising fifth)
    if (interval === 7) return 0.12;
    return 0;
  }

  const rk = resolveKeyAndMode(keyContext);
  if (!rk) return 0;

  const strength = 0.45 + 0.55 * rk.confidence;
  const fromDeg = (from.rootPc - rk.tonicPc + 12) % 12;
  const toDeg = (to.rootPc - rk.tonicPc + 12) % 12;
  const toInScale = isDegreeInScale(toDeg, rk.mode);

  // 1. Secondary dominant / authentic dominant-7th resolution down a 5th (+5 semitones)
  if (from.isDom7 && interval === 5) {
    if (fromDeg === 7 && toDeg === 0) {
      return 0.96 * strength; // V7 -> I / i
    }
    return (toInScale ? 0.84 : 0.58) * strength; // e.g. A7 -> Dm, E7 -> Am, D7 -> G
  }

  // 2. Key- and mode-conditioned directed functional rules
  const rules = getFunctionalRulesForDegree(fromDeg, rk.mode);
  let bestRuleScore = -Infinity;
  for (const rule of rules) {
    if (rule.toDegree !== toDeg) continue;
    if (!matchesQuality(to, rule.toQuality)) continue;
    let w = rule.weight;
    // Extra precision bonus for explicit V7 -> I / i
    if (fromDeg === 7 && toDeg === 0 && from.isDom7) w = Math.max(w, 0.96);
    // Slight preference for diatonic V -> I in harmonic minor / phrygian over minor v
    if (
      (rk.mode === 'harmonic_minor' || rk.mode === 'phrygian') &&
      fromDeg === 7 &&
      toDeg === 0 &&
      (from.isMajor || from.isDom7)
    ) {
      w = Math.max(w, 0.92);
    }
    if (w > bestRuleScore) bestRuleScore = w;
  }

  if (bestRuleScore > -Infinity) {
    return bestRuleScore * strength;
  }

  // 3. Soft directional circle-of-fifths fallback when chords stay diatonic
  const fromInScale = isDegreeInScale(fromDeg, rk.mode);
  if (fromInScale && toInScale) {
    if (interval === 5) return 0.24 * strength;
    if (interval === 7) return 0.12 * strength;
    return 0;
  }

  // 4. Gentle penalty for rare non-functional jumps into non-diatonic chromatic chords
  if (!toInScale) {
    const isStepwiseChromatic = interval === 1 || interval === 11;
    const isTritoneJump = interval === 6;
    if (isTritoneJump) return -0.38 * strength;
    if (isStepwiseChromatic && !from.isDom7) return -0.28 * strength;
    return -0.18 * strength;
  }

  return 0;
}
