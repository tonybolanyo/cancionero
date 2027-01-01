/**
 * Local Client-Side DSP Rhythm & Acoustic Percussion Looper Extractor
 *
 * Extracts repeating measure-level strumming patterns AND Ed Sheeran-style
 * acoustic guitar body/bridge/string percussion looper matrices directly from
 * a decoded AudioBuffer + beat/downbeat grid + detected sections.
 *
 * Zero server / API dependency: works 100% offline in the browser, Node tests,
 * and complements optional Gemini AI enrichment.
 */

import {
  buildBeatRulerLabels,
  buildDefaultLooperLayers,
  derivePercussionFromStrumPattern,
  getDefaultStepsPerBar,
  parseTimeSignatureParts,
  PERCUSSION_LANE_META,
  type ParsedRhythmBlock,
  type PercussionHitSymbol,
  type PercussionLane,
  type StrumGridStep,
  type StrumSymbol
} from '../music/rhythmNotation';
import type { MusicalSection } from './structure';

export interface SectionRhythmVariation {
  sectionId: string;
  sectionLabel: string;
  sectionType: MusicalSection['type'];
  startTime: number;
  endTime: number;
  /** 0..1 rhythmic difference from the main song pattern (or preceding section) */
  differenceScore: number;
  measureCount: number;
  strumPattern: ParsedRhythmBlock;
  percussionPattern: ParsedRhythmBlock;
}

export interface ExtractedRhythmAnalysis {
  analyzedAt: string;
  source: 'client_dsp' | 'gemini_ai' | 'hybrid_ai_dsp';
  tempo: number;
  timeSignature: string;
  stepsPerBar: number;
  subdivisionLabel: string;
  styleTag: string;
  totalMeasuresAnalyzed: number;
  mainStrumPattern: ParsedRhythmBlock;
  mainPercussionPattern: ParsedRhythmBlock;
  sectionVariations: SectionRhythmVariation[];
}

export interface RhythmExtractionOptions {
  beats?: number[];
  downbeats?: number[];
  tempo?: number;
  timeSignature?: string;
  sections?: MusicalSection[];
  /** Threshold (0..1) above which a section groove is saved as a variation. Default 0.24 */
  variationThreshold?: number;
  /** Force 16th-note resolution in 4/4 instead of auto-detecting 8th vs 16th */
  forceSixteenth?: boolean;
}

interface BandEnergies {
  low: number[];
  mid: number[];
  high: number[];
  hopSec: number;
}

/**
 * Computes three frequency-band onset/flux envelopes directly from mono PCM:
 *  - low (< ~180 Hz): kick / thumb thump / heavy bass downbeat
 *  - mid (~180..2200 Hz): snare / body slap / chord strum mass
 *  - high (> ~2200 Hz): hi-hat / muted string chuck / upstroke brightness
 */
function computeThreeBandFlux(channelData: Float32Array, sampleRate: number): BandEnergies {
  // Decimate lightly if very high sample rate to keep analysis fast (<100ms for a 3-min song)
  const hopSec = 0.01; // 10ms resolution (plenty for 16th notes even at 200 BPM -> 75ms/step)
  const hopSamples = Math.max(64, Math.floor(sampleRate * hopSec));
  const numFrames = Math.floor(channelData.length / hopSamples);

  const low = new Array<number>(numFrames).fill(0);
  const mid = new Array<number>(numFrames).fill(0);
  const high = new Array<number>(numFrames).fill(0);

  if (numFrames < 4) {
    return { low, mid, high, hopSec };
  }

  // Two cascaded one-pole filters split low / mid / high cleanly with zero allocations
  const alphaLow = Math.min(0.95, (2 * Math.PI * 180) / sampleRate);
  const alphaHigh = Math.min(0.95, (2 * Math.PI * 2100) / sampleRate);

  let lp1 = 0;
  let lp2 = 0;
  let hpLp = 0;

  let prevLowE = 0;
  let prevMidE = 0;
  let prevHighE = 0;

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSamples;
    const end = Math.min(channelData.length, start + hopSamples);
    let sumL = 0;
    let sumM = 0;
    let sumH = 0;

    for (let i = start; i < end; i++) {
      const x = channelData[i];
      lp1 += alphaLow * (x - lp1);
      lp2 += alphaLow * (lp1 - lp2);
      const lSample = lp2;

      hpLp += alphaHigh * (x - hpLp);
      const hSample = x - hpLp;
      const mSample = hpLp - lp2;

      sumL += lSample * lSample;
      sumM += mSample * mSample;
      sumH += hSample * hSample;
    }

    const inv = 1 / Math.max(1, end - start);
    const eLow = Math.sqrt(sumL * inv);
    const eMid = Math.sqrt(sumM * inv);
    const eHigh = Math.sqrt(sumH * inv);

    // Half-wave rectified spectral-band flux emphasizes percussive & strum attacks
    low[f] = Math.max(0, eLow - prevLowE * 0.82);
    mid[f] = Math.max(0, eMid - prevMidE * 0.82);
    high[f] = Math.max(0, eHigh - prevHighE * 0.8);

    prevLowE = eLow;
    prevMidE = eMid;
    prevHighE = eHigh;
  }

  return { low, mid, high, hopSec };
}

function normalizeArrayInPlace(arr: number[]): number {
  let maxVal = 0;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] > maxVal) maxVal = arr[i];
  }
  if (maxVal > 1e-6) {
    for (let i = 0; i < arr.length; i++) {
      arr[i] = arr[i] / maxVal;
    }
  }
  return maxVal;
}

interface MeasureRange {
  startTime: number;
  endTime: number;
}

function resolveMeasureRanges(
  durationSec: number,
  options: RhythmExtractionOptions
): MeasureRange[] {
  const timeSignature = options.timeSignature || '4/4';
  const { num, den } = parseTimeSignatureParts(timeSignature);
  const beatsPerBar = den === 8 && num % 3 === 0 ? num / 3 : num * (4 / den);
  const tempo = options.tempo && options.tempo >= 30 && options.tempo <= 260 ? options.tempo : 96;
  const fallbackBarSec = beatsPerBar * (60 / tempo);

  const downbeats = (options.downbeats || []).filter(
    (t) => Number.isFinite(t) && t >= 0 && t < durationSec
  );

  const ranges: MeasureRange[] = [];
  if (downbeats.length >= 2) {
    for (let i = 0; i < downbeats.length - 1; i++) {
      const startTime = downbeats[i];
      const endTime = downbeats[i + 1];
      const len = endTime - startTime;
      if (len >= 0.4 && len <= 12) {
        ranges.push({ startTime, endTime });
      }
    }
  }

  if (ranges.length === 0 && options.beats && options.beats.length >= num + 1) {
    const step = Math.max(1, num);
    for (let i = 0; i + step < options.beats.length; i += step) {
      const startTime = options.beats[i];
      const endTime = options.beats[i + step];
      const len = endTime - startTime;
      if (len >= 0.4 && len <= 12) {
        ranges.push({ startTime, endTime });
      }
    }
  }

  if (ranges.length === 0 && fallbackBarSec > 0.4) {
    for (let t = 0; t + fallbackBarSec <= durationSec + 0.05; t += fallbackBarSec) {
      ranges.push({ startTime: t, endTime: Math.min(durationSec, t + fallbackBarSec) });
    }
  }

  return ranges;
}

interface MeasureProfile {
  low: number[];
  mid: number[];
  high: number[];
  energy: number;
  count: number;
}

function aggregateMeasureProfiles(
  bands: BandEnergies,
  measures: MeasureRange[],
  stepsPerBar: number
): MeasureProfile {
  const lowAcc = new Array<number>(stepsPerBar).fill(0);
  const midAcc = new Array<number>(stepsPerBar).fill(0);
  const highAcc = new Array<number>(stepsPerBar).fill(0);
  let totalEnergy = 0;
  let validMeasures = 0;

  for (const m of measures) {
    const mLen = m.endTime - m.startTime;
    if (mLen <= 0.25) continue;

    let measureEnergy = 0;
    const mLow = new Array<number>(stepsPerBar).fill(0);
    const mMid = new Array<number>(stepsPerBar).fill(0);
    const mHigh = new Array<number>(stepsPerBar).fill(0);

    for (let s = 0; s < stepsPerBar; s++) {
      const slotStart = m.startTime + (s / stepsPerBar) * mLen;
      const slotEnd = m.startTime + ((s + 1) / stepsPerBar) * mLen;
      const fStart = Math.max(0, Math.floor(slotStart / bands.hopSec));
      const fEnd = Math.min(bands.low.length, Math.max(fStart + 1, Math.ceil(slotEnd / bands.hopSec)));

      let peakL = 0;
      let peakM = 0;
      let peakH = 0;
      for (let f = fStart; f < fEnd; f++) {
        if (bands.low[f] > peakL) peakL = bands.low[f];
        if (bands.mid[f] > peakM) peakM = bands.mid[f];
        if (bands.high[f] > peakH) peakH = bands.high[f];
      }
      mLow[s] = peakL;
      mMid[s] = peakM;
      mHigh[s] = peakH;
      measureEnergy += peakL + peakM + peakH;
    }

    // Ignore completely silent lead-in/tail bars
    if (measureEnergy < 1e-4) continue;

    normalizeArrayInPlace(mLow);
    normalizeArrayInPlace(mMid);
    normalizeArrayInPlace(mHigh);

    for (let s = 0; s < stepsPerBar; s++) {
      lowAcc[s] += mLow[s];
      midAcc[s] += mMid[s];
      highAcc[s] += mHigh[s];
    }
    totalEnergy += measureEnergy;
    validMeasures++;
  }

  if (validMeasures === 0) {
    return { low: lowAcc, mid: midAcc, high: highAcc, energy: 0, count: 0 };
  }

  for (let s = 0; s < stepsPerBar; s++) {
    lowAcc[s] /= validMeasures;
    midAcc[s] /= validMeasures;
    highAcc[s] /= validMeasures;
  }

  // Re-normalize relative to bar peak so thresholds stay invariant to song mastering loudness
  normalizeArrayInPlace(lowAcc);
  normalizeArrayInPlace(midAcc);
  normalizeArrayInPlace(highAcc);

  return {
    low: lowAcc,
    mid: midAcc,
    high: highAcc,
    energy: totalEnergy / validMeasures,
    count: validMeasures
  };
}

/**
 * Decides whether 4/4 uses an 8th-note grid (8 steps) or 16th-note grid (16 steps)
 * by measuring how much onset energy falls on off-eighth ("e" / "a") positions.
 */
function shouldUseSixteenthGrid(
  bands: BandEnergies,
  measures: MeasureRange[],
  timeSignature: string,
  forceSixteenth?: boolean
): boolean {
  if (forceSixteenth) return true;
  const { num, den } = parseTimeSignatureParts(timeSignature);
  if (den !== 4 || num !== 4) return false;
  if (measures.length < 2) return false;

  const profile16 = aggregateMeasureProfiles(bands, measures.slice(0, Math.min(32, measures.length)), 16);
  if (profile16.count === 0) return false;

  let oddEnergy = 0;
  let evenEnergy = 0;
  for (let s = 0; s < 16; s++) {
    const val = profile16.mid[s] * 0.5 + profile16.high[s] * 0.5;
    if (s % 2 === 1) oddEnergy += val;
    else evenEnergy += val;
  }
  // If off-eighth syncopation/hi-hat activity is strong (>52% of main eighth energy), upgrade to 16ths
  return oddEnergy > evenEnergy * 0.58;
}

function classifyStyleTag(
  strumSteps: StrumGridStep[],
  timeSignature: string,
  tempo: number
): string {
  const { num, den } = parseTimeSignatureParts(timeSignature);
  const steps = strumSteps.length;
  const hits = strumSteps.filter((s) => s.symbol !== '-').length;
  const mutes = strumSteps.filter((s) => s.symbol === 'x' || s.symbol === 'X').length;
  const density = hits / Math.max(1, steps);

  if (den === 4 && num === 3) {
    return tempo < 95 ? 'Vals acústico lento' : 'Vals / 3/4 marcado';
  }
  if (den === 8 && num === 6) {
    return tempo < 85 ? 'Balada en 6/8' : '6/8 fluido / folk';
  }
  if (mutes >= 2 && steps >= 12) {
    return 'Groove percusivo (semicorcheas)';
  }
  if (mutes >= 2) {
    return 'Pop-rock con chasquido';
  }
  if (density >= 0.78 && steps >= 12) {
    return 'Rasgueo continuo (16avos)';
  }
  if (density <= 0.45) {
    return tempo < 88 ? 'Balada abierta / pulsos largos' : 'Groove minimalista';
  }
  return 'Rasgueo pop / acústico estándar';
}

function profileToStrumPattern(
  profile: MeasureProfile,
  timeSignature: string,
  stepsPerBar: number,
  options: {
    id: string;
    title: string;
    tempo: number;
    sectionLabel?: string;
    isVariation?: boolean;
  }
): ParsedRhythmBlock {
  const countLabels = buildBeatRulerLabels(timeSignature, stepsPerBar, 1);
  const { num, den } = parseTimeSignatureParts(timeSignature);
  const isSixteen = stepsPerBar >= 12 && den === 4;
  const strumSteps: StrumGridStep[] = [];

  for (let s = 0; s < stepsPerBar; s++) {
    const low = profile.low[s] || 0;
    const mid = profile.mid[s] || 0;
    const high = profile.high[s] || 0;
    const combined = low * 0.34 + mid * 0.38 + high * 0.28;

    const isBeatStart = isSixteen ? s % 4 === 0 : den === 8 && num % 3 === 0 ? s % 3 === 0 : s % 2 === 0;
    const isUpPosition = isSixteen ? s % 2 === 1 : s % 2 === 1;
    const isBackbeat =
      den === 4 && num === 4
        ? s === Math.round(stepsPerBar * 0.25) || s === Math.round(stepsPerBar * 0.75)
        : den === 4 && num === 3
        ? s === Math.round(stepsPerBar / 3) || s === Math.round((stepsPerBar * 2) / 3)
        : s === Math.round(stepsPerBar / 2);

    let symbol: StrumSymbol = '-';
    let accent = false;

    const hitThreshold = isBeatStart ? 0.32 : isUpPosition ? 0.44 : 0.4;
    if (combined >= hitThreshold || (s === 0 && combined >= 0.2)) {
      const sharpChuck = high > 0.62 && high > low * 1.18 && (isBackbeat || mid > 0.45);
      if (isBackbeat && sharpChuck && high > 0.7) {
        symbol = 'x';
        accent = true;
      } else if (isBeatStart && low > 0.72 && high < 0.48 && s === 0) {
        symbol = 'D';
        accent = true;
      } else if (sharpChuck && !isBeatStart) {
        symbol = 'x';
        accent = high > 0.8;
      } else if (isUpPosition && !isBackbeat) {
        symbol = 'U';
        accent = combined > 0.78;
      } else {
        symbol = 'D';
        accent = isBeatStart && (combined > 0.72 || s === 0);
      }
    }

    strumSteps.push({
      label: countLabels[s] || String(s + 1),
      symbol,
      accent
    });
  }

  // Ensure beat 1 is never completely silent in the main summary unless track is empty
  if (strumSteps.every((st) => st.symbol === '-')) {
    strumSteps[0] = { ...strumSteps[0], symbol: 'D', accent: true };
    if (stepsPerBar >= 4) {
      strumSteps[Math.round(stepsPerBar / 2)] = {
        ...strumSteps[Math.round(stepsPerBar / 2)],
        symbol: 'D',
        accent: false
      };
    }
  }

  const styleTag = classifyStyleTag(strumSteps, timeSignature, options.tempo);
  const beats = den === 8 && num % 3 === 0 ? num / 3 : num;
  return {
    id: options.id,
    kind: 'rhythm',
    title: options.title,
    tempo: Math.round(options.tempo),
    timeSignature,
    subdivisionsPerBeat: Math.max(1, Math.round(stepsPerBar / Math.max(1, beats))),
    stepsPerBar,
    barCount: 1,
    explicitRhythmMeta: true,
    styleTag,
    sectionLabel: options.sectionLabel,
    isVariation: options.isVariation,
    countLabels,
    strumSteps,
    sourceFormat: 'fence',
    rawSource: ''
  };
}

/**
 * Builds an acoustic guitar percussion looper matrix directly from the extracted
 * 3-band spectral profile (more faithful than deriving solely from D/U symbols!).
 */
function profileToPercussionPattern(
  profile: MeasureProfile,
  strumBlock: ParsedRhythmBlock,
  options: {
    id: string;
    title: string;
    sectionLabel?: string;
    isVariation?: boolean;
  }
): ParsedRhythmBlock {
  const { timeSignature, stepsPerBar, tempo = 96, countLabels, styleTag } = strumBlock;
  const { num, den } = parseTimeSignatureParts(timeSignature);

  // Start from the structural strum-derived scaffold so groove always stays musical
  const baseDerived = derivePercussionFromStrumPattern(strumBlock.strumSteps || [], {
    id: options.id,
    title: options.title,
    tempo,
    timeSignature,
    stepsPerBar,
    styleTag,
    sectionLabel: options.sectionLabel,
    isVariation: options.isVariation
  });

  if (profile.count === 0) return baseDerived;

  const cuHits: PercussionHitSymbol[] = new Array<PercussionHitSymbol>(stepsPerBar).fill('-');
  const puHits: PercussionHitSymbol[] = new Array<PercussionHitSymbol>(stepsPerBar).fill('-');
  const caHits: PercussionHitSymbol[] = new Array<PercussionHitSymbol>(stepsPerBar).fill('-');
  const boHits: PercussionHitSymbol[] = new Array<PercussionHitSymbol>(stepsPerBar).fill('-');

  for (let s = 0; s < stepsPerBar; s++) {
    const low = profile.low[s] || 0;
    const mid = profile.mid[s] || 0;
    const high = profile.high[s] || 0;

    const isBackbeat =
      den === 4 && num === 4
        ? s === Math.round(stepsPerBar * 0.25) || s === Math.round(stepsPerBar * 0.75)
        : den === 4 && num === 3
        ? s === Math.round(stepsPerBar / 3) || s === Math.round((stepsPerBar * 2) / 3)
        : s === Math.round(stepsPerBar / 2);

    // Bombo (lower bout): low band energy + beat 1 anchor
    if (s === 0 && low >= 0.28) {
      boHits[s] = 'B';
    } else if (low >= 0.66 && !isBackbeat) {
      boHits[s] = 'B';
    } else if (low >= 0.5 && s > 0 && !isBackbeat && s % 2 === 0) {
      boHits[s] = 'b';
    }

    // Caja (body slap): strong mid/high transient on backbeats or prominent mid spikes
    if (isBackbeat && (mid >= 0.36 || high >= 0.42)) {
      caHits[s] = 'S';
    } else if (!isBackbeat && mid >= 0.82 && low < 0.7) {
      caHits[s] = 'k';
    }

    // Puente / Aro (rim click): crisp upper-mid attack on offbeats or accent doubles
    if (isBackbeat && high >= 0.58) {
      puHits[s] = 'r';
    } else if (!isBackbeat && high >= 0.78 && low < 0.65) {
      puHits[s] = 'r';
    } else if (stepsPerBar >= 12 && s % 4 === 2 && high >= 0.55 && caHits[s] === '-') {
      puHits[s] = 't';
    }

    // Cuerdas / Chasquido (hi-hat / muted chuck)
    if (caHits[s] === 'S' && high >= 0.45) {
      cuHits[s] = 'X';
    } else if (high >= 0.46) {
      cuHits[s] = 'x';
    }
  }

  // Keep beat 1 kick and at least one backbeat snare clear for looper usability
  if (!boHits.some((h) => h === 'B')) boHits[0] = 'B';
  if (!caHits.some((h) => h === 'S') && stepsPerBar >= 4) {
    const fallbackBack =
      den === 4 && num === 4
        ? Math.round(stepsPerBar * 0.25)
        : Math.round(stepsPerBar / 2);
    caHits[fallbackBack] = 'S';
    cuHits[fallbackBack] = cuHits[fallbackBack] === '-' ? 'X' : cuHits[fallbackBack];
    if (den === 4 && num === 4) {
      const b2 = Math.round(stepsPerBar * 0.75);
      caHits[b2] = 'S';
      puHits[b2] = puHits[b2] === '-' ? 'r' : puHits[b2];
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

  const beats = den === 8 && num % 3 === 0 ? num / 3 : num;
  return {
    id: options.id,
    kind: 'percussion',
    title: options.title,
    tempo: Math.round(tempo),
    timeSignature,
    subdivisionsPerBeat: Math.max(1, Math.round(stepsPerBar / Math.max(1, beats))),
    stepsPerBar,
    barCount: 1,
    explicitRhythmMeta: true,
    styleTag,
    sectionLabel: options.sectionLabel,
    isVariation: options.isVariation,
    countLabels,
    lanes,
    looperLayers: buildDefaultLooperLayers(),
    sourceFormat: 'fence',
    rawSource: ''
  };
}

/**
 * Computes normalized rhythmic distance (0 = identical, 1 = completely different)
 * between two strumming patterns of equal length.
 */
export function computeStrumPatternDifference(a: ParsedRhythmBlock, b: ParsedRhythmBlock): number {
  const sa = a.strumSteps || [];
  const sb = b.strumSteps || [];
  if (sa.length === 0 || sb.length === 0 || sa.length !== sb.length) return 1;

  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    const x = sa[i];
    const y = sb[i];
    if (x.symbol === y.symbol) {
      if (Boolean(x.accent) !== Boolean(y.accent)) diff += 0.28;
    } else if (x.symbol === '-' || y.symbol === '-') {
      diff += 1.0;
    } else {
      // Both hit, different articulation (e.g. D vs x, or D vs U)
      diff += 0.6;
    }
  }
  return Math.min(1, diff / sa.length);
}

/**
 * Computes normalized percussion difference across lanes (0 = identical, 1 = totally different).
 */
export function computePercussionPatternDifference(a: ParsedRhythmBlock, b: ParsedRhythmBlock): number {
  const la = a.lanes || [];
  const lb = b.lanes || [];
  if (la.length === 0 || lb.length === 0) return 0;

  let totalDiff = 0;
  let totalSlots = 0;
  for (const laneA of la) {
    const laneB = lb.find((l) => l.id === laneA.id);
    if (!laneB || laneA.hits.length !== laneB.hits.length) continue;
    for (let i = 0; i < laneA.hits.length; i++) {
      totalSlots++;
      if (laneA.hits[i] !== laneB.hits[i]) {
        totalDiff += laneA.hits[i] === '-' || laneB.hits[i] === '-' ? 1 : 0.45;
      }
    }
  }
  return totalSlots === 0 ? 0 : Math.min(1, totalDiff / totalSlots);
}

/**
 * Pure entry point that accepts mono PCM samples + sampleRate (safe for Web Workers & Node unit tests).
 */
export function extractRhythmFromMonoPcm(
  channelData: Float32Array,
  sampleRate: number,
  options: RhythmExtractionOptions = {}
): ExtractedRhythmAnalysis {
  const timeSignature = options.timeSignature || '4/4';
  const tempo = options.tempo && options.tempo >= 30 && options.tempo <= 260 ? Math.round(options.tempo) : 96;
  const durationSec = channelData.length / Math.max(1, sampleRate);
  const bands = computeThreeBandFlux(channelData, sampleRate);
  const measures = resolveMeasureRanges(durationSec, { ...options, tempo, timeSignature });

  const useSixteenth = shouldUseSixteenthGrid(bands, measures, timeSignature, options.forceSixteenth);
  const stepsPerBar = getDefaultStepsPerBar(timeSignature, useSixteenth);
  const { den, num } = parseTimeSignatureParts(timeSignature);
  const subdivisionLabel =
    den === 8 && num % 3 === 0
      ? stepsPerBar > num
        ? 'Semicorcheas (compuesto)'
        : 'Corcheas (compuesto)'
      : useSixteenth
      ? 'Semicorcheas (16 pasos)'
      : 'Corcheas (8 pasos)';

  const mainProfile = aggregateMeasureProfiles(bands, measures, stepsPerBar);
  const mainStrumPattern = profileToStrumPattern(mainProfile, timeSignature, stepsPerBar, {
    id: 'rhythm-main',
    title: 'Patrón principal',
    tempo
  });
  const mainPercussionPattern = profileToPercussionPattern(mainProfile, mainStrumPattern, {
    id: 'perc-main',
    title: 'Base Looper principal (guitarra acústica)'
  });

  const variationThreshold = options.variationThreshold ?? 0.24;
  const sectionVariations: SectionRhythmVariation[] = [];
  const sortedSections = [...(options.sections || [])].sort((a, b) => a.startTime - b.startTime);

  let previousEffectiveStrum = mainStrumPattern;
  let previousEffectivePerc = mainPercussionPattern;

  for (const sec of sortedSections) {
    const secMeasures = measures.filter((m) => {
      const mid = (m.startTime + m.endTime) * 0.5;
      return mid >= sec.startTime && mid <= sec.endTime;
    });
    if (secMeasures.length < 2) continue;

    const secProfile = aggregateMeasureProfiles(bands, secMeasures, stepsPerBar);
    if (secProfile.count < 2) continue;

    const secStrum = profileToStrumPattern(secProfile, timeSignature, stepsPerBar, {
      id: `rhythm-sec-${sec.id}`,
      title: `Patrón · ${sec.label}`,
      tempo,
      sectionLabel: sec.label,
      isVariation: true
    });
    const secPerc = profileToPercussionPattern(secProfile, secStrum, {
      id: `perc-sec-${sec.id}`,
      title: `Base Looper · ${sec.label}`,
      sectionLabel: sec.label,
      isVariation: true
    });

    const diffStrum = computeStrumPatternDifference(previousEffectiveStrum, secStrum);
    const diffPerc = computePercussionPatternDifference(previousEffectivePerc, secPerc);
    const combinedDiff = Number((diffStrum * 0.65 + diffPerc * 0.35).toFixed(2));

    if (combinedDiff >= variationThreshold) {
      sectionVariations.push({
        sectionId: sec.id,
        sectionLabel: sec.label,
        sectionType: sec.type,
        startTime: sec.startTime,
        endTime: sec.endTime,
        differenceScore: combinedDiff,
        measureCount: secProfile.count,
        strumPattern: secStrum,
        percussionPattern: secPerc
      });
      previousEffectiveStrum = secStrum;
      previousEffectivePerc = secPerc;
    }
  }

  return {
    analyzedAt: new Date().toISOString(),
    source: 'client_dsp',
    tempo,
    timeSignature,
    stepsPerBar,
    subdivisionLabel,
    styleTag: mainStrumPattern.styleTag || 'Rasgueo acústico',
    totalMeasuresAnalyzed: mainProfile.count,
    mainStrumPattern,
    mainPercussionPattern,
    sectionVariations
  };
}

/**
 * Convenience wrapper for browser AudioBuffers.
 */
export function extractRhythmFromAudioBuffer(
  audioBuffer: AudioBuffer,
  options: RhythmExtractionOptions = {}
): ExtractedRhythmAnalysis {
  const numChannels = audioBuffer.numberOfChannels;
  const len = audioBuffer.length;
  let mono: Float32Array;
  if (numChannels <= 1) {
    mono = audioBuffer.getChannelData(0);
  } else {
    mono = new Float32Array(len);
    const scale = 1 / numChannels;
    for (let ch = 0; ch < numChannels; ch++) {
      const data = audioBuffer.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        mono[i] += data[i] * scale;
      }
    }
  }
  return extractRhythmFromMonoPcm(mono, audioBuffer.sampleRate, options);
}

/**
 * Converts an AI-provided rhythmic groove specification into a `ParsedRhythmBlock`
 * pair (strumming + Ed Sheeran acoustic percussion looper).
 */
export function buildRhythmPatternsFromAiResponse(
  aiRhythm: {
    styleTag?: string;
    timeSignature?: string;
    strumPattern?: string;
    accents?: string;
    percussion?: {
      cuerdas?: string;
      puente?: string;
      caja?: string;
      bombo?: string;
      notes?: string;
    };
    sectionVariations?: Array<{
      sectionLabel?: string;
      styleTag?: string;
      strumPattern?: string;
      accents?: string;
      percussion?: {
        cuerdas?: string;
        puente?: string;
        caja?: string;
        bombo?: string;
        notes?: string;
      };
    }>;
  },
  tempo: number,
  fallbackTimeSignature: string = '4/4'
): ExtractedRhythmAnalysis | null {
  if (!aiRhythm || typeof aiRhythm.strumPattern !== 'string' || !aiRhythm.strumPattern.trim()) {
    return null;
  }

  const timeSignature = aiRhythm.timeSignature?.trim() || fallbackTimeSignature;
  const parseStrumTokens = (rawStr: string, rawAcc?: string, id = 'rhythm-ai', title = 'Patrón principal', sectionLabel?: string): ParsedRhythmBlock | null => {
    const clean = rawStr.replace(/\|/g, ' ').trim();
    const tokens = /\s/.test(clean) ? clean.split(/\s+/).filter(Boolean) : clean.split('').filter(Boolean);
    if (tokens.length < 2 || tokens.length > 32) return null;

    const accClean = (rawAcc || '').replace(/\|/g, ' ').trim();
    const accTokens = accClean ? (/\s/.test(accClean) ? accClean.split(/\s+/) : accClean.split('')) : [];
    const countLabels = buildBeatRulerLabels(timeSignature, tokens.length, 1);

    const strumSteps: StrumGridStep[] = tokens.map((tok, idx) => {
      const hasInlineAcc = tok.startsWith('>') || tok.startsWith('^');
      const ch = hasInlineAcc ? tok.slice(1) : tok;
      const symbol: StrumSymbol =
        ch === 'D' || ch === 'd' ? 'D' :
        ch === 'U' || ch === 'u' ? 'U' :
        ch === 'X' ? 'X' :
        ch === 'x' ? 'x' :
        ch === 'T' || ch === 't' ? 'T' : '-';
      return {
        label: countLabels[idx] || String(idx + 1),
        symbol,
        accent: hasInlineAcc || accTokens[idx] === '>' || accTokens[idx] === '^'
      };
    });

    const { num, den } = parseTimeSignatureParts(timeSignature);
    const beats = den === 8 && num % 3 === 0 ? num / 3 : num;
    return {
      id,
      kind: 'rhythm',
      title,
      tempo: Math.round(tempo),
      timeSignature,
      subdivisionsPerBeat: Math.max(1, Math.round(strumSteps.length / Math.max(1, beats))),
      stepsPerBar: strumSteps.length,
      barCount: 1,
      explicitRhythmMeta: true,
      styleTag: aiRhythm.styleTag || classifyStyleTag(strumSteps, timeSignature, tempo),
      sectionLabel,
      isVariation: Boolean(sectionLabel),
      countLabels,
      strumSteps,
      sourceFormat: 'fence',
      rawSource: ''
    };
  };

  const buildPerc = (
    strum: ParsedRhythmBlock,
    rawPerc: { cuerdas?: string; puente?: string; caja?: string; bombo?: string; notes?: string } | undefined,
    id: string,
    title: string,
    sectionLabel?: string
  ): ParsedRhythmBlock => {
    const derived = derivePercussionFromStrumPattern(strum.strumSteps || [], {
      id,
      title,
      tempo: strum.tempo,
      timeSignature: strum.timeSignature,
      stepsPerBar: strum.stepsPerBar,
      styleTag: strum.styleTag,
      sectionLabel,
      isVariation: Boolean(sectionLabel),
      notes: rawPerc?.notes
    });

    if (!rawPerc) return derived;

    const mapRaw = (raw: string | undefined, laneId: 'CU' | 'PU' | 'CA' | 'BO'): PercussionHitSymbol[] | null => {
      if (!raw || typeof raw !== 'string') return null;
      const clean = raw.replace(/\|/g, ' ').trim();
      const tokens = /\s/.test(clean) ? clean.split(/\s+/).filter(Boolean) : clean.split('').filter(Boolean);
      if (tokens.length !== strum.stepsPerBar) return null;
      return tokens.map((t) => {
        if (t === '-' || t === '.' || t === '_') return '-';
        if (t === 'B' || t === 'b' || t === 'S' || t === 'k' || t === 'r' || t === 't' || t === 'X' || t === 'x') return t;
        return PERCUSSION_LANE_META[laneId].defaultSymbol;
      });
    };

    const nextLanes = (derived.lanes || []).map((lane) => {
      const override =
        lane.id === 'CU' ? mapRaw(rawPerc.cuerdas, 'CU') :
        lane.id === 'PU' ? mapRaw(rawPerc.puente, 'PU') :
        lane.id === 'CA' ? mapRaw(rawPerc.caja, 'CA') :
        mapRaw(rawPerc.bombo, 'BO');
      return override ? { ...lane, hits: override } : lane;
    });

    return {
      ...derived,
      lanes: nextLanes,
      notes: rawPerc.notes || derived.notes
    };
  };

  const mainStrum = parseStrumTokens(aiRhythm.strumPattern, aiRhythm.accents, 'rhythm-main', 'Patrón principal');
  if (!mainStrum) return null;
  const mainPerc = buildPerc(mainStrum, aiRhythm.percussion, 'perc-main', 'Base Looper principal (guitarra acústica)');

  const sectionVariations: SectionRhythmVariation[] = [];
  if (Array.isArray(aiRhythm.sectionVariations)) {
    aiRhythm.sectionVariations.forEach((v, idx) => {
      if (!v?.sectionLabel || !v?.strumPattern) return;
      const varStrum = parseStrumTokens(
        v.strumPattern,
        v.accents,
        `rhythm-ai-var-${idx}`,
        `Patrón · ${v.sectionLabel}`,
        v.sectionLabel
      );
      if (!varStrum) return;
      if (v.styleTag) varStrum.styleTag = v.styleTag;
      const varPerc = buildPerc(
        varStrum,
        v.percussion,
        `perc-ai-var-${idx}`,
        `Base Looper · ${v.sectionLabel}`,
        v.sectionLabel
      );
      const diff = computeStrumPatternDifference(mainStrum, varStrum);
      if (diff >= 0.12) {
        sectionVariations.push({
          sectionId: `ai-var-${idx}`,
          sectionLabel: v.sectionLabel,
          sectionType: 'Estribillo',
          startTime: 0,
          endTime: 0,
          differenceScore: Number(diff.toFixed(2)),
          measureCount: 0,
          strumPattern: varStrum,
          percussionPattern: varPerc
        });
      }
    });
  }

  return {
    analyzedAt: new Date().toISOString(),
    source: 'gemini_ai',
    tempo: Math.round(tempo),
    timeSignature,
    stepsPerBar: mainStrum.stepsPerBar,
    subdivisionLabel: mainStrum.stepsPerBar >= 12 ? 'Semicorcheas (16 pasos)' : 'Corcheas (8 pasos)',
    styleTag: mainStrum.styleTag || 'Rasgueo acústico',
    totalMeasuresAnalyzed: 0,
    mainStrumPattern: mainStrum,
    mainPercussionPattern: mainPerc,
    sectionVariations
  };
}
