import {
  ParsedTabBlock,
  TabColumn,
  TabLinkTechnique,
  TabNoteEvent,
  TabOrnament,
  TabTuningProfile,
  parseCompactTabLine,
  resolveTabProfile,
  serializeTabBlockToAscii,
  serializeTabBlockToCompact
} from './tabNotation';
import { getChordVoicing, FrettedVoicing } from './chordDiagrams';
import { PITCH_CLASSES, computeFrameChroma, detectOnsets } from '../audio/chroma';
import { applyGuitarFocusBandFilter, extractAudioFragmentSamples } from '../audio/wavEncoder';

export type GuitarTabTranscriptionMode = 'solo' | 'arpeggio' | 'auto';
export type GuitarTabAudioSourceKind = 'stem' | 'fragment';

export interface TranscribedTabEvent {
  timeSec: number;
  durationSec: number;
  midiNotes: number[];
  stringNotes: TabNoteEvent[];
  chordSymbol?: string;
}

export interface GuitarTabTranscriptionResult {
  mode: 'solo' | 'arpeggio';
  engine: 'local_dsp' | 'gemini_ai';
  sourceKind: GuitarTabAudioSourceKind;
  title: string;
  detectedKey?: string;
  tempo: number;
  timeSignature: string;
  tuning: string;
  tabBlock: ParsedTabBlock;
  compactSnippet: string;
  asciiSnippet: string;
  inlineSnippet: string;
  chordsUsed: string[];
  chordAnnotatedSnippet: string;
  events: TranscribedTabEvent[];
  notesSummary: string;
  warnings: string[];
}

export interface LocalGuitarTabTranscribeOptions {
  mode?: GuitarTabTranscriptionMode;
  sourceKind?: GuitarTabAudioSourceKind;
  tuning?: string;
  tempo?: number;
  timeSignature?: string;
  keyHint?: string;
  title?: string;
  startSec?: number;
  endSec?: number;
  maxNotes?: number;
}

interface ChordTemplateSpec {
  suffix: string;
  intervals: number[];
}

const GUITAR_CHORD_TEMPLATES: ChordTemplateSpec[] = [
  { suffix: '', intervals: [0, 4, 7] },
  { suffix: 'm', intervals: [0, 3, 7] },
  { suffix: '7', intervals: [0, 4, 7, 10] },
  { suffix: 'm7', intervals: [0, 3, 7, 10] },
  { suffix: 'maj7', intervals: [0, 4, 7, 11] },
  { suffix: 'sus2', intervals: [0, 2, 7] },
  { suffix: 'sus4', intervals: [0, 5, 7] },
  { suffix: 'add9', intervals: [0, 4, 7, 2] },
  { suffix: 'dim', intervals: [0, 3, 6] }
];

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function hzToMidiFloat(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

function parseBeatsPerMeasure(timeSignature?: string): number {
  const clean = (timeSignature || '4/4').trim();
  const match = clean.match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  if (!match) return 4;
  const num = parseInt(match[1], 10);
  const den = parseInt(match[2], 10);
  if (den === 8 && num % 3 === 0) {
    return Math.max(2, num / 3); // 6/8 -> 2 dotted beats, 9/8 -> 3, 12/8 -> 4
  }
  return Math.max(2, Math.min(12, num || 4));
}

/**
 * Computes Goertzel power across all guitar MIDI pitches [minMidi..maxMidi].
 */
function computeGuitarMidiSpectrum(
  samples: Float32Array,
  sampleRate: number,
  minMidi: number,
  maxMidi: number
): { midi: number[]; power: Float64Array; maxPower: number } {
  const n = samples.length;
  if (n < 64 || sampleRate <= 0) {
    return { midi: [], power: new Float64Array(0), maxPower: 0 };
  }

  // Cap effective window to ~3072 samples at >= 11025 Hz for speed + frequency precision
  const maxFreq = midiToHz(maxMidi) * 1.15;
  const maxSafeStep = Math.max(1, Math.floor(sampleRate / Math.max(1, 2.4 * maxFreq)));
  const desiredStep = Math.max(1, Math.floor(n / 3072));
  const step = Math.min(maxSafeStep, desiredStep);
  const effectiveRate = sampleRate / step;
  const mLen = Math.floor((n + step - 1) / step);
  if (mLen < 16) {
    return { midi: [], power: new Float64Array(0), maxPower: 0 };
  }

  const windowed = new Float64Array(mLen);
  const twoPiDenom = (2 * Math.PI) / Math.max(1, mLen - 1);
  for (let m = 0, idx = 0; m < mLen; m++, idx += step) {
    const hann = 0.5 * (1 - Math.cos(twoPiDenom * m));
    windowed[m] = samples[idx] * hann;
  }

  const norm = Math.pow(0.5 * mLen, 2) || 1;
  const midi: number[] = [];
  const rawPowers: number[] = [];
  let maxPower = 0;

  for (let note = minMidi; note <= maxMidi; note++) {
    const freq = midiToHz(note);
    if (freq >= effectiveRate * 0.46) continue;
    const omega = (2 * Math.PI * freq) / effectiveRate;
    const coeff = 2 * Math.cos(omega);
    let s1 = 0;
    let s2 = 0;
    for (let m = 0; m < mLen; m++) {
      const s0 = windowed[m] + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    const p = Math.max(0, (s1 * s1 + s2 * s2 - coeff * s1 * s2) / norm);
    midi.push(note);
    rawPowers.push(p);
    if (p > maxPower) maxPower = p;
  }

  return { midi, power: Float64Array.from(rawPowers), maxPower };
}

/**
 * YIN-style Cumulative Mean Normalized Difference pitch estimator for monophonic guitar fundamentals.
 * Eliminates octave-up errors common in pure FFT/Goertzel peak pickers on plucked strings.
 */
function estimateYinPitchMidi(
  samples: Float32Array,
  sampleRate: number,
  minHz: number,
  maxHz: number
): { midi: number; confidence: number } | null {
  if (samples.length < 256 || sampleRate <= 0) return null;

  // Use at most 2048 samples from the steady sustain body
  const frameLen = Math.min(samples.length, 2048);
  const halfLen = Math.floor(frameLen / 2);
  const minLag = Math.max(2, Math.floor(sampleRate / Math.max(80, maxHz)));
  const maxLag = Math.min(halfLen - 1, Math.ceil(sampleRate / Math.max(55, minHz)));
  if (maxLag <= minLag + 2) return null;

  // Check RMS energy to reject silence
  let sumSq = 0;
  for (let i = 0; i < frameLen; i++) sumSq += samples[i] * samples[i];
  const rms = Math.sqrt(sumSq / frameLen);
  if (rms < 0.005) return null;

  const diff = new Float64Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    for (let j = 0; j < halfLen; j++) {
      const d = samples[j] - samples[j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float64Array(maxLag + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  // Search for first dip below threshold (0.22) -> local minimum
  const threshold = 0.24;
  let bestTau = -1;
  for (let tau = minLag; tau <= maxLag - 1; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= maxLag && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  // Fallback to global minimum if slightly noisy
  if (bestTau === -1) {
    let minVal = Infinity;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        bestTau = tau;
      }
    }
    if (minVal > 0.45) return null;
  }

  // Parabolic interpolation around bestTau
  let refinedTau = bestTau;
  if (bestTau > minLag && bestTau < maxLag) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-9) {
      refinedTau = bestTau + (s2 - s0) / denom;
    }
  }

  const freq = sampleRate / Math.max(1, refinedTau);
  const midi = Math.round(hzToMidiFloat(freq));
  const confidence = Math.max(0, Math.min(1, 1 - cmndf[bestTau]));
  return { midi, confidence };
}

/**
 * Refined onset detector combining broadband energy bursts & spectral high-frequency attack spikes
 * so fast legato/picked guitar notes (down to ~65ms apart) are separated cleanly.
 */
function detectPluckedGuitarOnsets(samples: Float32Array, sampleRate: number): number[] {
  if (samples.length < 512 || sampleRate <= 0) return [];

  const hopSamples = Math.max(64, Math.floor(sampleRate * 0.012)); // 12ms frames
  const frameCount = Math.floor(samples.length / hopSamples);
  if (frameCount < 3) return [0];

  const rmsEnv = new Float64Array(frameCount);
  const fluxEnv = new Float64Array(frameCount);

  let maxRms = 0;
  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSamples;
    const end = Math.min(samples.length, start + hopSamples * 2);
    let sumSq = 0;
    let hfEnergy = 0;
    for (let i = start; i < end; i++) {
      const s = samples[i];
      sumSq += s * s;
      if (i > start) {
        const diff = s - samples[i - 1];
        hfEnergy += diff * diff;
      }
    }
    const len = Math.max(1, end - start);
    const rms = Math.sqrt(sumSq / len);
    rmsEnv[f] = rms;
    fluxEnv[f] = Math.sqrt(hfEnergy / len);
    if (rms > maxRms) maxRms = rms;
  }

  if (maxRms < 0.008) return [];

  // Combine global librosa-like onset function (first-order positive energy derivative + HF flux)
  const odf = new Float64Array(frameCount);
  let meanOdf = 0;
  for (let f = 1; f < frameCount; f++) {
    const dRms = Math.max(0, rmsEnv[f] - rmsEnv[f - 1] * 0.92);
    const dFlux = Math.max(0, fluxEnv[f] - fluxEnv[f - 1] * 0.85);
    odf[f] = dRms + 0.65 * dFlux;
    meanOdf += odf[f];
  }
  meanOdf /= Math.max(1, frameCount);

  // Merge chroma's detectOnsets as backup for softer fingerpicked plucks
  const coarseOnsets = detectOnsets(samples, sampleRate, {
    hopSizeSamples: Math.floor(sampleRate * 0.018),
    energyThreshold: 1.32
  });

  const minGapSec = 0.065;
  const pickedTimes: number[] = [];

  // Check if sample starts right on a note attack
  if (rmsEnv[0] > maxRms * 0.22 || rmsEnv[1] > maxRms * 0.25) {
    pickedTimes.push(0);
  }

  for (let f = 1; f < frameCount - 1; f++) {
    const val = odf[f];
    if (val <= odf[f - 1] || val < odf[f + 1]) continue;
    if (val < Math.max(meanOdf * 1.45, maxRms * 0.06)) continue;
    if (rmsEnv[f] < maxRms * 0.12 && rmsEnv[f + 1] < maxRms * 0.12) continue;

    const t = (f * hopSamples) / sampleRate;
    if (pickedTimes.length === 0 || t - pickedTimes[pickedTimes.length - 1] >= minGapSec) {
      pickedTimes.push(Number(t.toFixed(3)));
    }
  }

  // Merge coarse onsets if any distinct gap > 0.12s was missed
  for (const ct of coarseOnsets) {
    if (!pickedTimes.some((pt) => Math.abs(pt - ct) < 0.09)) {
      const idx = Math.min(frameCount - 1, Math.floor((ct * sampleRate) / hopSamples));
      if (rmsEnv[idx] >= maxRms * 0.15) {
        pickedTimes.push(Number(ct.toFixed(3)));
      }
    }
  }

  pickedTimes.sort((a, b) => a - b);

  // Deduplicate ultra-close entries
  const clean: number[] = [];
  for (const t of pickedTimes) {
    if (clean.length === 0 || t - clean[clean.length - 1] >= minGapSec) {
      clean.push(t);
    }
  }

  if (clean.length === 0) {
    clean.push(0);
  }
  return clean;
}

/**
 * Detects the best-matching guitar chord symbol for a multi-note window using pitch-class chroma.
 */
function matchGuitarChordFromChroma(
  samples: Float32Array,
  sampleRate: number,
  keyHint?: string
): { chord: string; confidence: number } | null {
  if (samples.length < 256) return null;
  const chroma = computeFrameChroma(samples, sampleRate, 70, 1400);
  const chromaNorm = Math.sqrt(chroma.reduce((acc, v) => acc + v * v, 0));
  if (chromaNorm < 1e-6) return null;

  let keyRootPc = -1;
  if (keyHint) {
    const m = keyHint.trim().match(/^([A-Ga-g][#b]?)/);
    if (m) {
      const idx = PITCH_CLASSES.findIndex((p) => p.toUpperCase() === m[1].toUpperCase());
      if (idx >= 0) keyRootPc = idx;
    }
  }

  let bestChord = '';
  let bestScore = -1;

  for (let root = 0; root < 12; root++) {
    for (const tpl of GUITAR_CHORD_TEMPLATES) {
      const vec = new Float64Array(12);
      for (const interval of tpl.intervals) {
        vec[(root + interval) % 12] = 1;
      }
      // Slight root emphasis
      vec[root] = 1.25;

      let dot = 0;
      let tNormSq = 0;
      for (let i = 0; i < 12; i++) {
        dot += chroma[i] * vec[i];
        tNormSq += vec[i] * vec[i];
      }
      let score = dot / (chromaNorm * Math.sqrt(tNormSq));
      // Mild simplicity prior favoring triads over extended chords when tied
      if (tpl.suffix === '' || tpl.suffix === 'm') score += 0.03;
      if (keyRootPc >= 0 && root === keyRootPc) score += 0.02;

      if (score > bestScore) {
        bestScore = score;
        bestChord = `${PITCH_CLASSES[root]}${tpl.suffix}`;
      }
    }
  }

  if (!bestChord || bestScore < 0.45) return null;
  return { chord: bestChord, confidence: Number(bestScore.toFixed(3)) };
}

/**
 * Extracts dominant pitch(es) inside an onset segment [startTime, endTime].
 */
function analyzeSegmentPitches(
  segment: Float32Array,
  sampleRate: number,
  profile: TabTuningProfile,
  mode: 'solo' | 'arpeggio'
): number[] {
  const minMidi = Math.min(...profile.openMidi);
  const maxMidi = Math.max(...profile.openMidi) + 20;

  // Skip initial 10ms pick transient if segment is long enough
  const skipSamples = segment.length > Math.floor(sampleRate * 0.05) ? Math.floor(sampleRate * 0.01) : 0;
  const body = segment.subarray(skipSamples);
  if (body.length < 128) return [];

  const spectrum = computeGuitarMidiSpectrum(body, sampleRate, minMidi, maxMidi);
  if (spectrum.midi.length === 0 || spectrum.maxPower <= 1e-9) return [];

  const yin = estimateYinPitchMidi(
    body,
    sampleRate,
    midiToHz(minMidi) * 0.9,
    midiToHz(maxMidi) * 1.05
  );

  // Harmonic-weighted spectral score to reward true fundamentals over isolated upper harmonics
  const powerMap = new Map<number, number>();
  for (let i = 0; i < spectrum.midi.length; i++) {
    powerMap.set(spectrum.midi[i], spectrum.power[i]);
  }

  const scored = spectrum.midi.map((m, idx) => {
    const p0 = spectrum.power[idx];
    const pOct = powerMap.get(m + 12) || 0;
    const pFifth = powerMap.get(m + 19) || 0;
    const pSubOct = powerMap.get(m - 12) || 0;

    // Penalize pure 2nd harmonic if sub-octave fundamental is actually strong
    const subPenalty = pSubOct > p0 * 0.55 ? 0.45 : 1.0;
    let total = (p0 + 0.35 * pOct + 0.15 * pFifth) * subPenalty;

    if (yin && yin.confidence >= 0.65) {
      if (m === yin.midi) {
        total *= 1.65;
      } else if (Math.abs(m - yin.midi) === 1) {
        total *= 1.15;
      }
    }

    return { midi: m, rawPower: p0, score: total };
  });

  scored.sort((a, b) => b.score - a.score);
  if (scored.length === 0) return [];

  const primary = scored[0];

  if (mode === 'solo') {
    // Prefer YIN if high confidence & within playable guitar range with spectral support
    let chosenPrimary = primary.midi;
    if (yin && yin.confidence >= 0.78 && yin.midi >= minMidi && yin.midi <= maxMidi) {
      const yinSupport = powerMap.get(yin.midi) || 0;
      if (yinSupport >= spectrum.maxPower * 0.18) {
        chosenPrimary = yin.midi;
      }
    }

    // Check if there is a genuine simultaneous double-stop (non-octave harmony note >= 62% strength)
    const secondary = scored.find(
      (cand) =>
        Math.abs(cand.midi - chosenPrimary) >= 3 &&
        Math.abs(cand.midi - chosenPrimary) !== 12 &&
        Math.abs(cand.midi - chosenPrimary) !== 19 &&
        cand.rawPower >= primary.rawPower * 0.65 &&
        cand.score >= primary.score * 0.62
    );

    return secondary ? [chosenPrimary, secondary.midi].sort((a, b) => a - b) : [chosenPrimary];
  }

  // Arpeggio mode: keep fundamental + up to 2 simultaneous plucked voices (e.g. bass + treble pinch)
  // while filtering harmonics (m+12, m+19, m+24)
  const chosen: number[] = [];
  const topScore = primary.score;
  const minAcceptedScore = topScore * 0.52;

  for (const cand of scored) {
    if (cand.score < minAcceptedScore) break;
    const isHarmonicOfExisting = chosen.some((existing) => {
      const diff = cand.midi - existing;
      return diff === 12 || diff === 19 || diff === 24;
    });
    if (isHarmonicOfExisting) continue;
    // Ignore adjacent semitones within +/-1 of a stronger peak (spectral leakage)
    if (chosen.some((existing) => Math.abs(cand.midi - existing) <= 1)) continue;
    chosen.push(cand.midi);
    if (chosen.length >= 2) break;
  }

  if (chosen.length === 0 && yin && yin.midi >= minMidi && yin.midi <= maxMidi) {
    chosen.push(yin.midi);
  }

  return chosen.sort((a, b) => a - b);
}

interface FretCandidate {
  stringIndex: number;
  fret: number;
}

function getGuitarCandidatesForMidi(
  midi: number,
  profile: TabTuningProfile,
  maxFret: number = 21
): FretCandidate[] {
  const candidates: FretCandidate[] = [];
  for (let s = 0; s < profile.openMidi.length; s++) {
    const fret = midi - profile.openMidi[s];
    if (fret >= 0 && fret <= maxFret) {
      candidates.push({ stringIndex: s, fret });
    }
  }
  return candidates;
}

/**
 * Dynamic-programming Viterbi solver mapping a solo MIDI note sequence onto natural guitar positions.
 */
function solveGuitarFingeringSequence(
  noteGroups: Array<{
    midiNotes: number[];
    timeSec: number;
    durationSec: number;
    chordHint?: string;
  }>,
  profile: TabTuningProfile,
  mode: 'solo' | 'arpeggio',
  tuningLabel: string
): TabNoteEvent[][] {
  if (noteGroups.length === 0) return [];

  // Pre-compute chord voicing maps (tab stringIndex -> chord fret) for arpeggio grip biasing
  const chordGripCache = new Map<string, Map<number, number>>();
  const getChordGripMap = (chordName?: string): Map<number, number> | null => {
    if (!chordName) return null;
    if (chordGripCache.has(chordName)) return chordGripCache.get(chordName)!;
    try {
      const voicing = getChordVoicing(chordName, 'guitar', tuningLabel) as FrettedVoicing;
      const map = new Map<number, number>();
      if (Array.isArray(voicing?.frets) && voicing.frets.length === 6) {
        for (let lowIdx = 0; lowIdx < 6; lowIdx++) {
          const fretVal = voicing.frets[lowIdx];
          if (fretVal >= 0) {
            const tabStrIdx = 5 - lowIdx; // chordDiagrams: 0=E(low)..5=e(high) -> tab: 0=e..5=E
            map.set(tabStrIdx, fretVal);
          }
        }
      }
      chordGripCache.set(chordName, map);
      return map;
    } catch {
      return null;
    }
  };

  // For single notes use full Viterbi; for simultaneous notes assign distinct strings minimizing hand span
  interface StepCandidateSet {
    notes: TabNoteEvent[];
    anchorFret: number;
    baseCost: number;
  }

  const allStepOptions: StepCandidateSet[][] = noteGroups.map((group) => {
    const gripMap = mode === 'arpeggio' ? getChordGripMap(group.chordHint) : null;

    if (group.midiNotes.length === 1) {
      const m = group.midiNotes[0];
      const rawCands = getGuitarCandidatesForMidi(m, profile, mode === 'arpeggio' ? 15 : 22);
      // Fallback clamp if note slightly outside tuning range
      const cands =
        rawCands.length > 0
          ? rawCands
          : [
              {
                stringIndex: m < profile.openMidi[profile.openMidi.length - 1] ? profile.openMidi.length - 1 : 0,
                fret: Math.max(
                  0,
                  Math.min(
                    22,
                    m -
                      profile.openMidi[
                        m < profile.openMidi[profile.openMidi.length - 1] ? profile.openMidi.length - 1 : 0
                      ]
                  )
                )
              }
            ];

      return cands.map((c) => {
        let baseCost = 0;
        if (mode === 'arpeggio') {
          // Strongly favor open position & exact chord grip positions!
          if (c.fret === 0) baseCost -= 1.5;
          if (c.fret > 7) baseCost += (c.fret - 7) * 0.9;
          if (gripMap && gripMap.get(c.stringIndex) === c.fret) {
            baseCost -= 5.0; // Huge reward for matching chord diagram shape
          }
        } else {
          // Solo: comfortable mid-neck frets [3..15] have slight ergonomic preference over extreme 19+
          if (c.fret > 15) baseCost += (c.fret - 15) * 0.45;
          if (c.fret === 0) baseCost += 0.25;
        }
        return {
          notes: [{ stringIndex: c.stringIndex, fret: c.fret }],
          anchorFret: c.fret,
          baseCost
        };
      });
    }

    // Simultaneous 2-note combo
    const sortedMidi = [...group.midiNotes].sort((a, b) => a - b); // lowest to highest
    const lowCands = getGuitarCandidatesForMidi(sortedMidi[0], profile, 17);
    const highCands = getGuitarCandidatesForMidi(sortedMidi[sortedMidi.length - 1], profile, 19);
    const combos: StepCandidateSet[] = [];

    for (const lc of lowCands) {
      for (const hc of highCands) {
        if (lc.stringIndex === hc.stringIndex) continue;
        // Prefer lower pitch on higher stringIndex (thicker string)
        if (lc.stringIndex < hc.stringIndex) continue;
        const fretSpan = lc.fret > 0 && hc.fret > 0 ? Math.abs(lc.fret - hc.fret) : 0;
        if (fretSpan > 5) continue;

        let cost = fretSpan * 0.7;
        if (gripMap) {
          if (gripMap.get(lc.stringIndex) === lc.fret) cost -= 4.0;
          if (gripMap.get(hc.stringIndex) === hc.fret) cost -= 4.0;
        }

        const notes: TabNoteEvent[] = [
          { stringIndex: hc.stringIndex, fret: hc.fret },
          { stringIndex: lc.stringIndex, fret: lc.fret }
        ].sort((a, b) => a.stringIndex - b.stringIndex);

        const nonZeroFrets = notes.map((n) => n.fret as number).filter((f) => f > 0);
        const anchor = nonZeroFrets.length > 0 ? nonZeroFrets.reduce((a, b) => a + b, 0) / nonZeroFrets.length : 0;
        combos.push({ notes, anchorFret: anchor, baseCost: cost });
      }
    }

    if (combos.length === 0) {
      // Safe fallback placing lowest on bass, highest on treble
      const sLow = profile.openMidi.length - 1;
      const sHigh = 0;
      const fLow = Math.max(0, Math.min(20, sortedMidi[0] - profile.openMidi[sLow]));
      const fHigh = Math.max(0, Math.min(20, sortedMidi[sortedMidi.length - 1] - profile.openMidi[sHigh]));
      combos.push({
        notes: [
          { stringIndex: sHigh, fret: fHigh },
          { stringIndex: sLow, fret: fLow }
        ],
        anchorFret: fHigh,
        baseCost: 5
      });
    }

    return combos;
  });

  // Viterbi forward pass
  const nSteps = allStepOptions.length;
  const dpCost: number[][] = allStepOptions.map((opts) => opts.map(() => Infinity));
  const dpPrev: number[][] = allStepOptions.map((opts) => opts.map(() => -1));

  for (let k = 0; k < allStepOptions[0].length; k++) {
    dpCost[0][k] = allStepOptions[0][k].baseCost;
  }

  for (let i = 1; i < nSteps; i++) {
    const dt = noteGroups[i].timeSec - noteGroups[i - 1].timeSec;
    const prevOpts = allStepOptions[i - 1];
    const currOpts = allStepOptions[i];

    for (let cIdx = 0; cIdx < currOpts.length; cIdx++) {
      const curr = currOpts[cIdx];
      let bestCost = Infinity;
      let bestPrev = 0;

      for (let pIdx = 0; pIdx < prevOpts.length; pIdx++) {
        const prev = prevOpts[pIdx];
        let transCost = 0;

        const fretJump =
          curr.anchorFret > 0 && prev.anchorFret > 0
            ? Math.abs(curr.anchorFret - prev.anchorFret)
            : Math.abs(curr.anchorFret - prev.anchorFret) * 0.35;

        transCost += fretJump * (dt < 0.2 ? 1.4 : 0.9);
        if (fretJump > 4) transCost += (fretJump - 4) * 1.8;

        // Solo bonus for smooth consecutive notes on same string within a single position or small slide
        if (
          mode === 'solo' &&
          curr.notes.length === 1 &&
          prev.notes.length === 1 &&
          curr.notes[0].stringIndex === prev.notes[0].stringIndex &&
          typeof curr.notes[0].fret === 'number' &&
          typeof prev.notes[0].fret === 'number'
        ) {
          const diff = Math.abs(curr.notes[0].fret - prev.notes[0].fret);
          if (diff > 0 && diff <= 5 && dt < 0.25) {
            transCost -= 1.2; // Encourages natural h/p/slide lines on one string
          } else if (diff === 0) {
            transCost -= 0.4;
          }
        }

        // Arpeggio bonus for distinct strings across adjacent plucked notes (rolling across strings!)
        if (
          mode === 'arpeggio' &&
          curr.notes.length === 1 &&
          prev.notes.length === 1 &&
          curr.notes[0].stringIndex !== prev.notes[0].stringIndex
        ) {
          transCost -= 0.8;
        }

        const total = dpCost[i - 1][pIdx] + transCost + curr.baseCost;
        if (total < bestCost) {
          bestCost = total;
          bestPrev = pIdx;
        }
      }

      dpCost[i][cIdx] = bestCost;
      dpPrev[i][cIdx] = bestPrev;
    }
  }

  // Backtrack best path
  let lastBestIdx = 0;
  let minLast = Infinity;
  for (let k = 0; k < dpCost[nSteps - 1].length; k++) {
    if (dpCost[nSteps - 1][k] < minLast) {
      minLast = dpCost[nSteps - 1][k];
      lastBestIdx = k;
    }
  }

  const chosen: TabNoteEvent[][] = new Array(nSteps);
  let curIdx = lastBestIdx;
  for (let i = nSteps - 1; i >= 0; i--) {
    chosen[i] = allStepOptions[i][curIdx].notes.map((n) => ({ ...n }));
    curIdx = dpPrev[i][curIdx];
  }

  // Infer solo legato techniques (hammer-on, pull-off, slide, vibrato)
  if (mode === 'solo') {
    for (let i = 0; i < chosen.length - 1; i++) {
      const curGroup = chosen[i];
      const nextGroup = chosen[i + 1];
      if (curGroup.length !== 1 || nextGroup.length !== 1) continue;

      const cur = curGroup[0];
      const next = nextGroup[0];
      const dt = noteGroups[i + 1].timeSec - noteGroups[i].timeSec;

      if (
        cur.stringIndex === next.stringIndex &&
        typeof cur.fret === 'number' &&
        typeof next.fret === 'number' &&
        cur.fret !== next.fret &&
        dt <= 0.19
      ) {
        const fretDelta = next.fret - cur.fret;
        if (fretDelta > 0 && fretDelta <= 3) {
          cur.linkToNext = 'h';
        } else if (fretDelta < 0 && fretDelta >= -3) {
          cur.linkToNext = 'p';
        } else if (fretDelta >= 4 && fretDelta <= 7) {
          cur.linkToNext = '/';
        } else if (fretDelta <= -4 && fretDelta >= -7) {
          cur.linkToNext = '\\';
        }
      }

      if (noteGroups[i].durationSec >= 0.55 && cur.fret !== 0 && typeof cur.fret === 'number') {
        cur.ornament = '~';
      }
    }

    const lastIdx = chosen.length - 1;
    if (
      lastIdx >= 0 &&
      chosen[lastIdx].length === 1 &&
      noteGroups[lastIdx].durationSec >= 0.45 &&
      typeof chosen[lastIdx][0].fret === 'number' &&
      (chosen[lastIdx][0].fret as number) > 0
    ) {
      chosen[lastIdx][0].ornament = '~';
    }
  }

  return chosen;
}

/**
 * Classifies whether a guitar audio slice is primarily a melodic solo or a polyphonic arpeggio.
 */
function classifySoloVsArpeggio(
  samples: Float32Array,
  sampleRate: number,
  onsetTimes: number[],
  profile: TabTuningProfile
): 'solo' | 'arpeggio' {
  if (onsetTimes.length < 2) return 'solo';

  const minMidi = Math.min(...profile.openMidi);
  const maxMidi = Math.max(...profile.openMidi) + 18;
  let polyphonicSegments = 0;
  let wideIntervalSegments = 0;
  const checkCount = Math.min(onsetTimes.length, 16);

  for (let i = 0; i < checkCount; i++) {
    const startIdx = Math.floor(onsetTimes[i] * sampleRate);
    const nextSec = i + 1 < onsetTimes.length ? onsetTimes[i + 1] : Math.min(samples.length / sampleRate, onsetTimes[i] + 0.35);
    const endIdx = Math.min(samples.length, Math.max(startIdx + 512, Math.floor(nextSec * sampleRate)));
    const seg = samples.subarray(startIdx, endIdx);
    const spec = computeGuitarMidiSpectrum(seg, sampleRate, minMidi, maxMidi);
    if (spec.maxPower <= 0) continue;

    // Count strong non-octave spectral peaks
    const strongMidis: number[] = [];
    for (let k = 0; k < spec.midi.length; k++) {
      if (spec.power[k] >= spec.maxPower * 0.42) {
        const m = spec.midi[k];
        if (!strongMidis.some((e) => Math.abs(e - m) <= 1 || Math.abs(e - m) === 12)) {
          strongMidis.push(m);
        }
      }
    }
    if (strongMidis.length >= 2) polyphonicSegments++;
    if (strongMidis.length >= 3) wideIntervalSegments++;
  }

  const polyRatio = polyphonicSegments / Math.max(1, checkCount);
  return polyRatio >= 0.48 || wideIntervalSegments >= 2 ? 'arpeggio' : 'solo';
}

/**
 * Builds final ParsedTabBlock + snippets from events & measure cadence.
 */
export function buildGuitarTabTranscriptionResult(params: {
  mode: 'solo' | 'arpeggio';
  engine: 'local_dsp' | 'gemini_ai';
  sourceKind: GuitarTabAudioSourceKind;
  title?: string;
  detectedKey?: string;
  tempo: number;
  timeSignature: string;
  tuning: string;
  events: TranscribedTabEvent[];
  chordsUsed?: string[];
  notesSummary?: string;
  warnings?: string[];
}): GuitarTabTranscriptionResult {
  const profile = resolveTabProfile('guitar', params.tuning);
  const safeTempo = Number.isFinite(params.tempo) && params.tempo >= 40 && params.tempo <= 240 ? Math.round(params.tempo) : 96;
  const beatsPerMeasure = parseBeatsPerMeasure(params.timeSignature);
  const secPerBeat = 60 / safeTempo;
  const secPerMeasure = secPerBeat * beatsPerMeasure;

  const columns: TabColumn[] = [];
  let currentMeasureIdx = 0;

  params.events.forEach((ev, idx) => {
    if (ev.stringNotes.length === 0) return;

    const evMeasureIdx = Math.max(0, Math.floor((ev.timeSec + 0.04) / secPerMeasure));
    if (idx > 0 && evMeasureIdx > currentMeasureIdx && columns.length > 0 && !columns[columns.length - 1].isBarline) {
      columns.push({ isBarline: true, notes: [], durationBeats: 0 });
      currentMeasureIdx = evMeasureIdx;
    }

    const durationBeats = Math.max(0.25, Math.min(2.0, Number(((ev.durationSec || secPerBeat * 0.5) / secPerBeat).toFixed(2))));
    columns.push({
      notes: ev.stringNotes.map((n) => ({
        stringIndex: Math.max(0, Math.min(profile.stringNames.length - 1, n.stringIndex)),
        fret: n.fret === 'x' ? 'x' : Math.max(0, Math.min(24, Math.round(n.fret))),
        linkToNext: n.linkToNext,
        ornament: n.ornament
      })),
      durationBeats
    });
  });

  // Fallback barlines every 8 steps if events lacked timestamps across measures
  const hasBarlines = columns.some((c) => c.isBarline);
  if (!hasBarlines && columns.length > 8) {
    const withBars: TabColumn[] = [];
    let count = 0;
    for (const col of columns) {
      withBars.push(col);
      count++;
      if (count % 8 === 0 && count < columns.length) {
        withBars.push({ isBarline: true, notes: [], durationBeats: 0 });
      }
    }
    columns.splice(0, columns.length, ...withBars);
  }

  const finalTitle =
    params.title?.trim() || (params.mode === 'arpeggio' ? 'Arpegio' : 'Solo');

  const tabBlock: ParsedTabBlock = {
    id: `tab-transcribed-${Date.now()}`,
    instrument: 'guitar',
    title: finalTitle,
    stringNames: profile.stringNames,
    openMidi: profile.openMidi,
    columns,
    sourceFormat: 'compact',
    rawSource: ''
  };

  const compactSnippet = serializeTabBlockToCompact(tabBlock, { asInline: false });
  tabBlock.rawSource = compactSnippet;
  const asciiSnippet = serializeTabBlockToAscii(tabBlock, true);
  const inlineSnippet = serializeTabBlockToCompact(tabBlock, { asInline: true });

  const chordsUsed = Array.from(
    new Set(
      (params.chordsUsed && params.chordsUsed.length > 0
        ? params.chordsUsed
        : params.events.map((e) => e.chordSymbol).filter((c): c is string => Boolean(c)))
        .map((c) => c.trim())
        .filter(Boolean)
    )
  );

  const chordLine = chordsUsed.length > 0 ? chordsUsed.map((c) => `[${c}]`).join(' ') : '';
  const chordAnnotatedSnippet = chordLine ? `${chordLine}\n${compactSnippet}` : compactSnippet;

  return {
    mode: params.mode,
    engine: params.engine,
    sourceKind: params.sourceKind,
    title: finalTitle,
    detectedKey: params.detectedKey,
    tempo: safeTempo,
    timeSignature: params.timeSignature || '4/4',
    tuning: profile.label,
    tabBlock,
    compactSnippet,
    asciiSnippet,
    inlineSnippet,
    chordsUsed,
    chordAnnotatedSnippet,
    events: params.events,
    notesSummary:
      params.notesSummary ||
      `${columns.filter((c) => !c.isBarline).length} notas/pasos transcritos en modo ${params.mode === 'arpeggio' ? 'arpegio' : 'solo'}.`,
    warnings: params.warnings || []
  };
}

/**
 * Core pure-PCM DSP transcriber (browser + Node test compatible).
 * Transcribes raw mono Float32Array samples into Guitar Solo or Arpeggio tablature.
 */
export function transcribeAudioSamplesToGuitarTab(
  samples: Float32Array,
  sampleRate: number,
  options: LocalGuitarTabTranscribeOptions = {}
): GuitarTabTranscriptionResult {
  const sourceKind: GuitarTabAudioSourceKind = options.sourceKind || 'stem';
  const tuning = options.tuning || 'Estándar (EADGBE)';
  const profile = resolveTabProfile('guitar', tuning);
  const tempo = options.tempo && Number.isFinite(options.tempo) && options.tempo > 0 ? options.tempo : 96;
  const timeSignature = options.timeSignature || '4/4';
  const maxNotes = options.maxNotes ?? 48;

  const conditioned =
    sourceKind === 'fragment' ? applyGuitarFocusBandFilter(samples, sampleRate) : samples;

  const onsetTimes = detectPluckedGuitarOnsets(conditioned, sampleRate);
  const totalSec = samples.length / Math.max(1, sampleRate);
  const warnings: string[] = [];

  if (onsetTimes.length === 0) {
    warnings.push('No se detectaron ataques claros de guitarra en el fragmento seleccionado.');
  }

  const resolvedMode: 'solo' | 'arpeggio' =
    options.mode === 'solo' || options.mode === 'arpeggio'
      ? options.mode
      : classifySoloVsArpeggio(conditioned, sampleRate, onsetTimes, profile);

  // Measure-window chord detection for arpeggio mode
  const beatsPerBar = parseBeatsPerMeasure(timeSignature);
  const barSec = (60 / tempo) * beatsPerBar;
  const chordByBarIdx = new Map<number, string>();
  const detectedChordsOrdered: string[] = [];

  if (resolvedMode === 'arpeggio') {
    const windowSec = Math.max(0.75, Math.min(4.0, barSec));
    for (let t = 0; t < totalSec - 0.15; t += windowSec) {
      const sIdx = Math.floor(t * sampleRate);
      const eIdx = Math.min(conditioned.length, Math.floor((t + windowSec) * sampleRate));
      const slice = conditioned.subarray(sIdx, eIdx);
      const match = matchGuitarChordFromChroma(slice, sampleRate, options.keyHint);
      if (match) {
        const barIdx = Math.floor(t / windowSec);
        chordByBarIdx.set(barIdx, match.chord);
        if (detectedChordsOrdered[detectedChordsOrdered.length - 1] !== match.chord) {
          detectedChordsOrdered.push(match.chord);
        }
      }
    }
  }

  const limitedOnsets = onsetTimes.slice(0, maxNotes);
  const rawGroups: Array<{
    timeSec: number;
    durationSec: number;
    midiNotes: number[];
    chordHint?: string;
  }> = [];

  const arpeggioWindowSec = Math.max(0.75, Math.min(4.0, barSec));

  for (let i = 0; i < limitedOnsets.length; i++) {
    const startSec = limitedOnsets[i];
    const nextSec = i + 1 < limitedOnsets.length ? limitedOnsets[i + 1] : totalSec;
    const durationSec = Math.max(0.08, Math.min(1.8, nextSec - startSec));

    const startSample = Math.max(0, Math.floor(startSec * sampleRate));
    // Limit pitch analysis window to at most 0.42s so subsequent notes don't bleed in
    const analysisEndSec = Math.min(nextSec, startSec + 0.42);
    const endSample = Math.min(conditioned.length, Math.max(startSample + 256, Math.floor(analysisEndSec * sampleRate)));
    const seg = conditioned.subarray(startSample, endSample);

    const midiNotes = analyzeSegmentPitches(seg, sampleRate, profile, resolvedMode);
    if (midiNotes.length === 0) continue;

    const barIdx = Math.floor((startSec + 0.03) / arpeggioWindowSec);
    const chordHint = resolvedMode === 'arpeggio' ? chordByBarIdx.get(barIdx) : undefined;

    rawGroups.push({
      timeSec: startSec,
      durationSec,
      midiNotes,
      chordHint
    });
  }

  if (onsetTimes.length > maxNotes) {
    warnings.push(`Fragmento recortado a los primeros ${maxNotes} ataques para mantener una tablatura legible.`);
  }

  const solvedNotes = solveGuitarFingeringSequence(rawGroups, profile, resolvedMode, tuning);
  const events: TranscribedTabEvent[] = rawGroups.map((grp, idx) => ({
    timeSec: grp.timeSec,
    durationSec: grp.durationSec,
    midiNotes: grp.midiNotes,
    stringNotes: solvedNotes[idx] || [],
    chordSymbol: grp.chordHint
  }));

  return buildGuitarTabTranscriptionResult({
    mode: resolvedMode,
    engine: 'local_dsp',
    sourceKind,
    title: options.title,
    detectedKey: options.keyHint,
    tempo,
    timeSignature,
    tuning,
    events,
    chordsUsed: detectedChordsOrdered,
    warnings
  });
}

/**
 * Browser convenience wrapper taking an AudioBuffer + optional fragment range [startSec, endSec].
 */
export function transcribeAudioBufferToGuitarTab(
  audioBuffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>,
  options: LocalGuitarTabTranscribeOptions = {}
): GuitarTabTranscriptionResult {
  const { samples, sampleRate } = extractAudioFragmentSamples(audioBuffer, {
    startSec: options.startSec,
    endSec: options.endSec,
    targetSampleRate: 22050
  });
  return transcribeAudioSamplesToGuitarTab(samples, sampleRate, options);
}

export interface GeminiGuitarTabStepPayload {
  notes?: Array<{
    string?: string | number;
    stringIndex?: number;
    fret?: number | 'x' | string;
    linkToNext?: string;
    ornament?: string;
  }>;
  timeSec?: number;
  durationBeats?: number;
  chordSymbol?: string;
  measureBreakBefore?: boolean;
}

export interface GeminiGuitarTabRawResponse {
  mode?: string;
  title?: string;
  detectedKey?: string;
  tempo?: number;
  timeSignature?: string;
  chordsUsed?: string[];
  steps?: GeminiGuitarTabStepPayload[];
  compactTab?: string;
  notesSummary?: string;
}

function mapGeminiStringToIndex(rawStr: string | number | undefined, fallbackIdx?: number): number | null {
  if (typeof fallbackIdx === 'number' && Number.isFinite(fallbackIdx)) {
    if (fallbackIdx >= 0 && fallbackIdx <= 5) return Math.round(fallbackIdx);
    if (fallbackIdx >= 1 && fallbackIdx <= 6) return Math.round(fallbackIdx) - 1;
  }
  if (typeof rawStr === 'number' && Number.isFinite(rawStr)) {
    if (rawStr >= 1 && rawStr <= 6) return Math.round(rawStr) - 1;
    if (rawStr >= 0 && rawStr <= 5) return Math.round(rawStr);
  }
  const s = String(rawStr || '').trim();
  if (!s) return null;
  if (s === 'e' || s === '1' || s === 'e1') return 0;
  if (s.toUpperCase() === 'B' || s === '2') return 1;
  if (s.toUpperCase() === 'G' || s === '3') return 2;
  if (s.toUpperCase() === 'D' || s === '4') return 3;
  if (s.toUpperCase() === 'A' || s === '5') return 4;
  if (s === 'E' || s === '6' || s === 'E6') return 5;
  return null;
}

/**
 * Validates and normalizes a structured JSON response from Gemini AI into a playable `GuitarTabTranscriptionResult`.
 */
export function normalizeGeminiGuitarTabResponse(
  raw: GeminiGuitarTabRawResponse,
  options: {
    requestedMode: GuitarTabTranscriptionMode;
    sourceKind: GuitarTabAudioSourceKind;
    tuning: string;
    tempoHint: number;
    timeSignatureHint: string;
    keyHint?: string;
    titleHint?: string;
  }
): GuitarTabTranscriptionResult {
  const mode: 'solo' | 'arpeggio' =
    raw.mode === 'arpeggio'
      ? 'arpeggio'
      : raw.mode === 'solo'
      ? 'solo'
      : options.requestedMode === 'arpeggio'
      ? 'arpeggio'
      : 'solo';

  const tempo =
    typeof raw.tempo === 'number' && Number.isFinite(raw.tempo) && raw.tempo >= 40 && raw.tempo <= 240
      ? Math.round(raw.tempo)
      : options.tempoHint || 96;
  const timeSignature = (raw.timeSignature || options.timeSignatureHint || '4/4').trim();
  const profile = resolveTabProfile('guitar', options.tuning);
  const secPerBeat = 60 / tempo;

  const events: TranscribedTabEvent[] = [];
  let runningTimeSec = 0;

  if (Array.isArray(raw.steps) && raw.steps.length > 0) {
    for (const step of raw.steps) {
      const notesList: TabNoteEvent[] = [];
      const midiNotes: number[] = [];

      if (Array.isArray(step.notes)) {
        for (const n of step.notes) {
          const sIdx = mapGeminiStringToIndex(n.string, n.stringIndex);
          if (sIdx === null) continue;
          const rawFret = n.fret;
          const fret: number | 'x' =
            String(rawFret).toLowerCase() === 'x'
              ? 'x'
              : Math.max(0, Math.min(24, Math.round(Number(rawFret) || 0)));

          const linkRaw = n.linkToNext;
          const linkToNext: TabLinkTechnique | undefined =
            linkRaw === 'h' || linkRaw === 'p' || linkRaw === '/' || linkRaw === '\\' || linkRaw === 'b'
              ? linkRaw
              : undefined;

          const ornRaw = n.ornament;
          const ornament: TabOrnament | undefined = ornRaw === '~' || ornRaw === 'b' ? ornRaw : undefined;

          notesList.push({ stringIndex: sIdx, fret, linkToNext, ornament });
          if (typeof fret === 'number') {
            midiNotes.push(profile.openMidi[sIdx] + fret);
          }
        }
      }

      if (notesList.length === 0) continue;
      // Deduplicate by stringIndex
      const uniqueByString = new Map<number, TabNoteEvent>();
      for (const note of notesList) uniqueByString.set(note.stringIndex, note);

      const durBeats =
        typeof step.durationBeats === 'number' && step.durationBeats > 0
          ? Math.min(4, Math.max(0.25, step.durationBeats))
          : 0.5;
      const tSec =
        typeof step.timeSec === 'number' && Number.isFinite(step.timeSec) && step.timeSec >= 0
          ? step.timeSec
          : runningTimeSec;

      events.push({
        timeSec: tSec,
        durationSec: durBeats * secPerBeat,
        midiNotes,
        stringNotes: Array.from(uniqueByString.values()).sort((a, b) => a.stringIndex - b.stringIndex),
        chordSymbol: step.chordSymbol?.trim() || undefined
      });
      runningTimeSec = tSec + durBeats * secPerBeat;
    }
  }

  // Fallback: if Gemini returned compactTab without valid steps, parse via parseCompactTabLine
  if (events.length === 0 && typeof raw.compactTab === 'string' && raw.compactTab.trim()) {
    const normalizedCompact = raw.compactTab.trim().startsWith('{')
      ? raw.compactTab.trim()
      : `{tab "${options.titleHint || raw.title || (mode === 'arpeggio' ? 'Arpegio' : 'Solo')}": ${raw.compactTab.trim()}}`;
    const parsed = parseCompactTabLine(normalizedCompact, { songTuning: options.tuning });
    if (parsed) {
      let t = 0;
      for (const col of parsed.columns) {
        if (col.isBarline || col.notes.length === 0) continue;
        events.push({
          timeSec: t,
          durationSec: (col.durationBeats || 0.5) * secPerBeat,
          midiNotes: col.notes
            .filter((n) => typeof n.fret === 'number')
            .map((n) => profile.openMidi[n.stringIndex] + (n.fret as number)),
          stringNotes: col.notes
        });
        t += (col.durationBeats || 0.5) * secPerBeat;
      }
    }
  }

  return buildGuitarTabTranscriptionResult({
    mode,
    engine: 'gemini_ai',
    sourceKind: options.sourceKind,
    title: options.titleHint || raw.title,
    detectedKey: raw.detectedKey || options.keyHint,
    tempo,
    timeSignature,
    tuning: options.tuning,
    events,
    chordsUsed: Array.isArray(raw.chordsUsed) ? raw.chordsUsed : undefined,
    notesSummary: raw.notesSummary
  });
}
