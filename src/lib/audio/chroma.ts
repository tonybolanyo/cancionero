/**
 * Unified Chromagram (Pitch Class Profile) Module for Web Audio.
 * Reusable for Musical Key, Scale, and Chord progression estimation.
 * Supports dual-band extraction:
 *   - Bass band (40–180 Hz) for lowest bass pitch detection (slash chords / inversions)
 *   - Mid band (180–1200 Hz) for harmonic triad / chord-quality detection
 */

export const PITCH_CLASSES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B'
] as const;

export type PitchClass = typeof PITCH_CLASSES[number];

export interface BassPitchEstimate {
  /** Pitch class index 0..11 (C..B), or -1 if no clear pitched bass detected */
  pitchClass: number;
  /** Pitch class name (e.g. 'G', 'F#'), or null if none */
  pitchName: PitchClass | null;
  /** Confidence score 0..1 reflecting spectral tonality & peak prominence in 40–180 Hz */
  confidence: number;
  /** RMS/amplitude ratio of bass band relative to mid band */
  energyRatio: number;
  /** Estimated lowest prominent bass frequency in Hz */
  lowestFrequencyHz?: number;
  /** Estimated MIDI note number of the lowest bass pitch */
  estimatedMidiNote?: number;
  /** Frequency region where the lowest note was detected */
  band?: 'bass' | 'low-mid';
}

/**
 * Enhanced bass pitch estimate with temporal characteristics.
 * Used for Mejora C: Bass validation (distinguish passing notes from actual chord roots).
 */
export interface EnhancedBassPitchEstimate extends BassPitchEstimate {
  /** Estimated duration of this bass note in milliseconds (0–5000) */
  estimatedDurationMs?: number;
  /** True if this is a held tone (>300ms stable pitch) */
  isHeldTone?: boolean;
  /** True if this is a transient/passing note (<100ms) */
  isTransient?: boolean;
  /** MIDI note number for interval calculation (21–108) */
  estimatedMidiNote?: number;
  /** Rhythmic alignment hint for bass validation */
  rhythmicAlignment?: 'onBeat' | 'offBeat' | 'unknown';
}

export interface DualBandFrameChroma {
  /** Combined/full-band 12-bin chromagram (normalized 0..1) */
  chroma: number[];
  /** Low-frequency 12-bin chromagram (40–180 Hz, normalized 0..1) */
  bassChroma: number[];
  /** Mid-frequency 12-bin chromagram (180–1200 Hz, normalized 0..1) */
  midChroma: number[];
  /** Lowest prominent bass pitch estimate from 40–180 Hz (or low-mid fallback up to 370 Hz) */
  bassEstimate: BassPitchEstimate;
  /** Lowest prominent sounding MIDI pitch in this frame */
  lowestMidi?: number;
  /** Power-weighted spectral pitch centroid in MIDI note numbers */
  centroidMidi?: number;
  /** Weighted pitch spread in semitones */
  spectralSpreadSemitones?: number;
}

export interface TripleBandFrameChroma extends DualBandFrameChroma {
  /** High-frequency 12-bin chromagram (600–2000 Hz, normalized 0..1) for guitar harmonics */
  highChroma?: number[];
}

export interface WindowedChroma {
  startTime: number;
  endTime: number;
  chroma: number[];
  bassChroma?: number[];
  midChroma?: number[];
  highChroma?: number[];
  bassEstimate?: BassPitchEstimate;
  /** Lowest prominent sounding MIDI pitch in this window */
  lowestMidi?: number;
  /** Power-weighted spectral pitch centroid in MIDI note numbers */
  centroidMidi?: number;
  /** Weighted pitch spread in semitones */
  spectralSpreadSemitones?: number;
  /** Root-mean-square acoustic energy of this audio window (0..1) */
  rmsEnergy?: number;
}

export interface ChromaOptions {
  windowDurationSec?: number; // 1.0 - 2.0s
  hopDurationSec?: number;    // default: windowDurationSec * 0.5 (50% overlap)
  minFrequency?: number;      // default: 65 Hz (approx C2)
  maxFrequency?: number;      // default: 1100 Hz (approx C6)
  dualBand?: boolean;         // default: true (compute 40-180Hz bass + 180-1200Hz mid)
  tripleBand?: boolean;       // NEW: default true (compute 600-2000Hz high for guitar harmonics)
  bassMinFrequency?: number;  // default: 40 Hz
  bassMaxFrequency?: number;  // default: 180 Hz
  midMinFrequency?: number;   // default: 180 Hz
  midMaxFrequency?: number;   // default: 1200 Hz
  highMinFrequency?: number;  // NEW: default: 600 Hz (guitar harmonics)
  highMaxFrequency?: number;  // NEW: default: 2000 Hz (guitar harmonics)
  referenceA4Hz?: number;     // default: 440 Hz (tuning calibration)
  // NEW: Mejora E - Percussive noise reduction
  suppressOnsets?: boolean;   // default: false (disable by default for backward compatibility)
  onsetSilenceWindowMs?: number; // default: 50ms (window to attenuate around percussion onsets)
}

const DEFAULT_A4_HZ = 440.0;
const MIN_MIDI = 27; // ~38.89 Hz (covers 40 Hz bass fundamental)
const MAX_MIDI = 87; // ~1244.5 Hz (covers 1200 Hz upper mid)

function midiToFreq(midi: number, referenceA4Hz: number = DEFAULT_A4_HZ): number {
  return referenceA4Hz * Math.pow(2, (midi - 69) / 12);
}

/**
 * Computes per-MIDI-note normalized spectral power using Goertzel's algorithm
 * with a Hann window and Nyquist-safe subsampling.
 * Normalizing by (0.5 * M)^2 keeps power values directly comparable across
 * bands even when different subsampling steps are used.
 */
function computeMidiBandPowers(
  frameData: Float32Array,
  sampleRate: number,
  minFreq: number,
  maxFreq: number,
  targetEffectiveSamples: number = 2048,
  referenceA4Hz: number = DEFAULT_A4_HZ
): { midiNotes: number[]; powers: Float64Array; maxPower: number } {
  const N = frameData.length;
  if (N === 0 || sampleRate <= 0) {
    return { midiNotes: [], powers: new Float64Array(0), maxPower: 0 };
  }

  // Ensure effective sample rate stays safely above Nyquist (>= 2.5 * maxFreq)
  const maxSafeStep = Math.max(1, Math.floor(sampleRate / Math.max(1, 2.5 * maxFreq)));
  const desiredStep = Math.max(1, Math.floor(N / targetEffectiveSamples));
  const step = Math.min(maxSafeStep, desiredStep);

  const effectiveSampleRate = sampleRate / step;
  const M = Math.floor((N + step - 1) / step);
  if (M < 4) {
    return { midiNotes: [], powers: new Float64Array(0), maxPower: 0 };
  }

  // Pre-window subsampled signal once per band call
  const windowed = new Float64Array(M);
  const twoPiOverMMinus1 = (2 * Math.PI) / Math.max(1, M - 1);
  for (let m = 0, n = 0; m < M; m++, n += step) {
    const hann = 0.5 * (1 - Math.cos(twoPiOverMMinus1 * m));
    windowed[m] = frameData[n] * hann;
  }

  // Normalization factor: coherent gain of Hann window is 0.5 * M
  const normDenom = Math.pow(0.5 * M, 2) || 1;

  const midiNotes: number[] = [];
  for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
    const f = midiToFreq(midi, referenceA4Hz);
    if (f >= minFreq && f <= maxFreq && f < effectiveSampleRate * 0.48) {
      midiNotes.push(midi);
    }
  }

  const powers = new Float64Array(midiNotes.length);
  let maxPower = 0;

  for (let idx = 0; idx < midiNotes.length; idx++) {
    const f = midiToFreq(midiNotes[idx], referenceA4Hz);
    const omega = (2 * Math.PI * f) / effectiveSampleRate;
    const coeff = 2 * Math.cos(omega);

    let s1 = 0;
    let s2 = 0;
    for (let m = 0; m < M; m++) {
      const s0 = windowed[m] + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }

    const rawPower = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    const normPower = Math.max(0, rawPower / normDenom);
    powers[idx] = normPower;
    if (normPower > maxPower) {
      maxPower = normPower;
    }
  }

  return { midiNotes, powers, maxPower };
}

function normalizeChromaVector(raw: Float64Array): number[] {
  let max = 0;
  for (let i = 0; i < 12; i++) {
    if (raw[i] > max) max = raw[i];
  }
  const result = new Array<number>(12);
  for (let i = 0; i < 12; i++) {
    result[i] = max > 0 ? Number((raw[i] / max).toFixed(4)) : 0;
  }
  return result;
}

/**
 * Computes a 12-bin normalized Pitch Class Profile for an audio frame.
 */
export function computeFrameChroma(
  frameData: Float32Array,
  sampleRate: number,
  minFreq: number = 65,
  maxFreq: number = 1100,
  referenceA4Hz: number = DEFAULT_A4_HZ
): number[] {
  if (frameData.length === 0) return new Array(12).fill(0);

  const { midiNotes, powers } = computeMidiBandPowers(frameData, sampleRate, minFreq, maxFreq, 2048, referenceA4Hz);
  const chroma = new Float64Array(12);

  for (let i = 0; i < midiNotes.length; i++) {
    const pc = ((midiNotes[i] % 12) + 12) % 12;
    chroma[pc] += powers[i];
  }

  return normalizeChromaVector(chroma);
}

/**
 * Computes a dual-band Pitch Class Profile separating:
 *  - Bass band (40–180 Hz): detects the lowest prominent bass fundamental for slash chords (C/G, D/F#, Am/G)
 *  - Mid band (180–1200 Hz): isolates the upper harmonic triad without low-end mud
 */
export function computeDualBandFrameChroma(
  frameData: Float32Array,
  sampleRate: number,
  options: {
    bassMinFrequency?: number;
    bassMaxFrequency?: number;
    midMinFrequency?: number;
    midMaxFrequency?: number;
    referenceA4Hz?: number;
  } = {}
): DualBandFrameChroma {
  const bassMin = options.bassMinFrequency ?? 40;
  const bassMax = options.bassMaxFrequency ?? 180;
  const midMin = options.midMinFrequency ?? 180;
  const midMax = options.midMaxFrequency ?? 1200;
  const refA4 = options.referenceA4Hz ?? DEFAULT_A4_HZ;

  if (frameData.length === 0 || sampleRate <= 0) {
    return {
      chroma: new Array(12).fill(0),
      bassChroma: new Array(12).fill(0),
      midChroma: new Array(12).fill(0),
      bassEstimate: {
        pitchClass: -1,
        pitchName: null,
        confidence: 0,
        energyRatio: 0
      }
    };
  }

  const bassRes = computeMidiBandPowers(frameData, sampleRate, bassMin, bassMax, 1024, refA4);
  const midRes = computeMidiBandPowers(frameData, sampleRate, midMin, midMax, 2400, refA4);

  const bassRaw = new Float64Array(12);
  const midRaw = new Float64Array(12);
  const combinedRaw = new Float64Array(12);

  let totalBassPower = 0;
  for (let i = 0; i < bassRes.midiNotes.length; i++) {
    const pc = ((bassRes.midiNotes[i] % 12) + 12) % 12;
    const p = bassRes.powers[i];
    bassRaw[pc] += p;
    combinedRaw[pc] += p;
    totalBassPower += p;
  }

  let totalMidPower = 0;
  for (let i = 0; i < midRes.midiNotes.length; i++) {
    const pc = ((midRes.midiNotes[i] % 12) + 12) % 12;
    const p = midRes.powers[i];
    midRaw[pc] += p;
    combinedRaw[pc] += p;
    totalMidPower += p;
  }

  const bassChroma = normalizeChromaVector(bassRaw);
  const midChroma = normalizeChromaVector(midRaw);
  const chroma = normalizeChromaVector(combinedRaw);

  // Compute amplitude ratio between bass (40–180 Hz) and mid (180–1200 Hz)
  const bassAmp = Math.sqrt(bassRes.maxPower);
  const midAmp = Math.sqrt(midRes.maxPower);
  const energyRatio = midAmp > 1e-9
    ? Number(Math.min(1, bassAmp / (bassAmp + midAmp)).toFixed(3))
    : (bassAmp > 1e-7 ? 1 : 0);

  // Detect lowest prominent bass note in 40–180 Hz
  let bassEstimate: BassPitchEstimate = {
    pitchClass: -1,
    pitchName: null,
    confidence: 0,
    energyRatio
  };

  if (bassRes.maxPower > 1e-10 && bassAmp >= 0.08 * midAmp) {
    const numBassBins = bassRes.midiNotes.length;
    const meanBassPower = totalBassPower / Math.max(1, numBassBins);
    const peakToMean = bassRes.maxPower / Math.max(1e-12, meanBassPower);

    // Tonality check: broadband percussive thuds have flat energy across semitones (peakToMean < 2.5)
    const tonality = Math.max(0, Math.min(1, (peakToMean - 2.0) / 7.5));

    // Scan from lowest MIDI upward to locate the lowest prominent local peak (>= 42% of max bass peak)
    const lowestPeakThreshold = bassRes.maxPower * 0.42;
    let chosenIdx = -1;

    for (let i = 0; i < numBassBins; i++) {
      const p = bassRes.powers[i];
      if (p < lowestPeakThreshold) continue;
      const left = i > 0 ? bassRes.powers[i - 1] : 0;
      const right = i < numBassBins - 1 ? bassRes.powers[i + 1] : 0;
      if (p >= left && p >= right) {
        chosenIdx = i;
        break;
      }
    }

    // Fallback to global bass max if no strict local peak was found
    if (chosenIdx === -1) {
      let bestP = -1;
      for (let i = 0; i < numBassBins; i++) {
        if (bassRes.powers[i] > bestP) {
          bestP = bassRes.powers[i];
          chosenIdx = i;
        }
      }
    }

    if (chosenIdx >= 0) {
      const chosenMidi = bassRes.midiNotes[chosenIdx];
      const chosenPc = ((chosenMidi % 12) + 12) % 12;
      const chosenPower = bassRes.powers[chosenIdx];
      const relStrength = Math.min(1, chosenPower / (bassRes.maxPower + 1e-12));
      const confidence = Number(Math.max(0, Math.min(1, 0.6 * tonality + 0.4 * relStrength)).toFixed(3));

      bassEstimate = {
        pitchClass: chosenPc,
        pitchName: PITCH_CLASSES[chosenPc],
        confidence,
        energyRatio,
        lowestFrequencyHz: Number(midiToFreq(chosenMidi, refA4).toFixed(2)),
        estimatedMidiNote: chosenMidi,
        band: 'bass'
      };
    }
  }

  // Acoustic / upper-neck fallback (180–370 Hz): catches guitar/piano inversions whose
  // lowest sounding note sits between F#3 (185 Hz) and F#4 (370 Hz) with minimal sub-180 Hz energy.
  if (bassEstimate.pitchClass < 0 && midRes.maxPower > 1e-10) {
    const numMidBins = midRes.midiNotes.length;
    const meanMidPower = totalMidPower / Math.max(1, numMidBins);
    const midPeakToMean = midRes.maxPower / Math.max(1e-12, meanMidPower);
    const midTonality = Math.max(0, Math.min(1, (midPeakToMean - 2.0) / 7.5));

    const lowMidIndices: number[] = [];
    let lowMidMaxPower = 0;
    for (let i = 0; i < numMidBins; i++) {
      const freq = midiToFreq(midRes.midiNotes[i], refA4);
      if (freq <= 370) {
        lowMidIndices.push(i);
        if (midRes.powers[i] > lowMidMaxPower) {
          lowMidMaxPower = midRes.powers[i];
        }
      }
    }

    if (lowMidIndices.length > 0 && midTonality >= 0.15 && lowMidMaxPower >= midRes.maxPower * 0.25) {
      const lowMidThreshold = Math.max(lowMidMaxPower * 0.38, midRes.maxPower * 0.20);
      let chosenLowMidIdx = -1;

      for (const idx of lowMidIndices) {
        const p = midRes.powers[idx];
        if (p < lowMidThreshold) continue;
        const left = idx > 0 ? midRes.powers[idx - 1] : 0;
        const right = idx < numMidBins - 1 ? midRes.powers[idx + 1] : 0;
        if (p >= left && p >= right) {
          chosenLowMidIdx = idx;
          break;
        }
      }

      if (chosenLowMidIdx >= 0) {
        const chosenMidi = midRes.midiNotes[chosenLowMidIdx];
        const chosenPc = ((chosenMidi % 12) + 12) % 12;
        const chosenPower = midRes.powers[chosenLowMidIdx];
        const relToMid = Math.min(1, chosenPower / (midRes.maxPower + 1e-12));
        const confidence = Number(Math.max(0, Math.min(1, 0.55 * midTonality + 0.45 * relToMid)).toFixed(3));

        bassEstimate = {
          pitchClass: chosenPc,
          pitchName: PITCH_CLASSES[chosenPc],
          confidence,
          energyRatio,
          lowestFrequencyHz: Number(midiToFreq(chosenMidi, refA4).toFixed(2)),
          estimatedMidiNote: chosenMidi,
          band: 'low-mid'
        };
      }
    }
  }

  // Compute lowest prominent MIDI pitch and power-weighted spectral centroid across 40–1200 Hz
  const globalMaxPower = Math.max(bassRes.maxPower, midRes.maxPower);
  let lowestMidi: number | undefined = bassEstimate.estimatedMidiNote;
  let centroidMidi: number | undefined;
  let spectralSpreadSemitones: number | undefined;

  if (globalMaxPower > 1e-10) {
    const binPowerByMidi = new Map<number, number>();
    for (let i = 0; i < bassRes.midiNotes.length; i++) {
      const m = bassRes.midiNotes[i];
      binPowerByMidi.set(m, Math.max(binPowerByMidi.get(m) ?? 0, bassRes.powers[i]));
    }
    for (let i = 0; i < midRes.midiNotes.length; i++) {
      const m = midRes.midiNotes[i];
      binPowerByMidi.set(m, Math.max(binPowerByMidi.get(m) ?? 0, midRes.powers[i]));
    }

    const sortedBins = Array.from(binPowerByMidi.entries()).sort((a, b) => a[0] - b[0]);
    const centroidThreshold = globalMaxPower * 0.10;
    const lowestThreshold = globalMaxPower * 0.22;

    let weightedSum = 0;
    let totalWeight = 0;
    for (let i = 0; i < sortedBins.length; i++) {
      const [m, p] = sortedBins[i];
      if (lowestMidi === undefined && p >= lowestThreshold) {
        const left = i > 0 ? sortedBins[i - 1][1] : 0;
        const right = i < sortedBins.length - 1 ? sortedBins[i + 1][1] : 0;
        if (p >= left && p >= right) {
          lowestMidi = m;
        }
      }
      if (p >= centroidThreshold) {
        weightedSum += m * p;
        totalWeight += p;
      }
    }

    if (totalWeight > 0) {
      const meanMidi = weightedSum / totalWeight;
      centroidMidi = Number(meanMidi.toFixed(2));
      let variance = 0;
      for (const [m, p] of sortedBins) {
        if (p >= centroidThreshold) {
          variance += p * Math.pow(m - meanMidi, 2);
        }
      }
      spectralSpreadSemitones = Number(Math.sqrt(variance / totalWeight).toFixed(2));
    }
  }

  return {
    chroma,
    bassChroma,
    midChroma,
    bassEstimate,
    lowestMidi,
    centroidMidi,
    spectralSpreadSemitones
  };
}

/**
 * Computes triple-band chromagram (bass, mid, high) for a frame.
 * Extends dual-band with high-frequency (600–2000 Hz) for guitar harmonics.
 */
export function computeTripleBandFrameChroma(
  frameData: Float32Array,
  sampleRate: number,
  options: {
    bassMinFrequency?: number;
    bassMaxFrequency?: number;
    midMinFrequency?: number;
    midMaxFrequency?: number;
    highMinFrequency?: number;
    highMaxFrequency?: number;
    referenceA4Hz?: number;
  } = {}
): TripleBandFrameChroma {
  const highMin = options.highMinFrequency ?? 600;
  const highMax = options.highMaxFrequency ?? 2000;

  // First, get dual-band chroma
  const dual = computeDualBandFrameChroma(frameData, sampleRate, {
    bassMinFrequency: options.bassMinFrequency,
    bassMaxFrequency: options.bassMaxFrequency,
    midMinFrequency: options.midMinFrequency,
    midMaxFrequency: options.midMaxFrequency,
    referenceA4Hz: options.referenceA4Hz
  });

  if (frameData.length === 0 || sampleRate <= 0) {
    return {
      ...dual,
      highChroma: new Array(12).fill(0)
    };
  }

  // Compute high-frequency band (600–2000 Hz) for guitar harmonics
  const highRes = computeMidiBandPowers(frameData, sampleRate, highMin, highMax, 2048, options.referenceA4Hz ?? DEFAULT_A4_HZ);
  const highRaw = new Float64Array(12);
  let totalHighPower = 0;

  for (let i = 0; i < highRes.midiNotes.length; i++) {
    const pc = ((highRes.midiNotes[i] % 12) + 12) % 12;
    const p = highRes.powers[i];
    highRaw[pc] += p;
    totalHighPower += p;
  }

  let frameMeanSq = 0;
  for (let i = 0; i < frameData.length; i++) {
    frameMeanSq += frameData[i] * frameData[i];
  }
  frameMeanSq /= Math.max(1, frameData.length);

  const meanHighPower = totalHighPower / Math.max(1, highRes.midiNotes.length);
  const highPeakToMean = highRes.maxPower / Math.max(1e-12, meanHighPower);
  const hasRealHighContent =
    highRes.maxPower > 1e-8 &&
    highRes.maxPower >= frameMeanSq * 0.002 &&
    highPeakToMean >= 2.2;

  const highChroma = hasRealHighContent
    ? normalizeChromaVector(highRaw)
    : new Array(12).fill(0);

  return {
    chroma: dual.chroma,
    bassChroma: dual.bassChroma,
    midChroma: dual.midChroma,
    highChroma,
    bassEstimate: dual.bassEstimate,
    lowestMidi: dual.lowestMidi,
    centroidMidi: dual.centroidMidi,
    spectralSpreadSemitones: dual.spectralSpreadSemitones
  };
}

/**
 * Converts frequency in Hz to MIDI note number.
 * MIDI note 69 = A4 = 440 Hz (standard tuning)
 */
export function frequencyToMidi(hz: number, referenceA4Hz: number = 440): number {
  if (hz <= 0) return -1;
  return Math.round(69 + 12 * Math.log2(hz / referenceA4Hz));
}

/**
 * Converts MIDI note number to frequency in Hz.
 */
export function midiToFrequency(midi: number, referenceA4Hz: number = 440): number {
  return referenceA4Hz * Math.pow(2, (midi - 69) / 12);
}

/**
 * Estimates the duration of a bass note by looking for sustained pitch.
 * Used for Mejora C: distinguishing passing notes from actual chord bass.
 */
export function estimateBassNoteDuration(
  windowedChroma: WindowedChroma[],
  frameIndex: number,
  hopDurationMs: number = 750
): EnhancedBassPitchEstimate | null {
  if (frameIndex < 0 || frameIndex >= windowedChroma.length) return null;

  const current = windowedChroma[frameIndex];
  if (!current.bassEstimate || current.bassEstimate.pitchClass < 0) {
    return null;
  }

  const currentPitch = current.bassEstimate.pitchClass;
  let durationFrames = 1;
  const circularDist = (a: number, b: number) => {
    const diff = Math.abs(a - b) % 12;
    return Math.min(diff, 12 - diff);
  };

  // Look forward for sustained pitch
  for (let i = frameIndex + 1; i < windowedChroma.length && i < frameIndex + 15; i++) {
    const next = windowedChroma[i].bassEstimate;
    if (!next || next.pitchClass < 0) break;
    // Allow ±1 semitone circular variance (handles B<->C wrap-around) for vibrato/tolerance
    if (circularDist(next.pitchClass, currentPitch) > 1) break;
    if (next.confidence < 0.4) break;
    durationFrames++;
  }

  // Look backward for sustained pitch
  for (let i = frameIndex - 1; i >= Math.max(0, frameIndex - 15); i--) {
    const prev = windowedChroma[i].bassEstimate;
    if (!prev || prev.pitchClass < 0) break;
    if (circularDist(prev.pitchClass, currentPitch) > 1) break;
    if (prev.confidence < 0.4) break;
    durationFrames++;
  }

  const estimatedDurationMs = durationFrames * hopDurationMs;
  const isHeldTone = estimatedDurationMs >= 250 && durationFrames >= 2;
  const isTransient = estimatedDurationMs < 200 || (hopDurationMs < 350 && durationFrames < 2);

  return {
    ...current.bassEstimate,
    estimatedDurationMs,
    isHeldTone,
    isTransient,
    estimatedMidiNote: frequencyToMidi(
      current.bassEstimate.lowestFrequencyHz || 100,
      440
    ),
    rhythmicAlignment: undefined // Will be computed during beat alignment
  } as EnhancedBassPitchEstimate;
}

/**
 * Detects onset (attack) times in audio by looking for sudden energy increases.
 * Used for Mejora E: percussive noise reduction.
 */
export function detectOnsets(
  channelData: Float32Array,
  sampleRate: number,
  options: {
    hopSizeSamples?: number;
    energyThreshold?: number;
  } = {}
): number[] {
  const hopSize = options.hopSizeSamples ?? Math.floor(sampleRate * 0.0232); // ~512 at 44.1kHz
  const threshold = options.energyThreshold ?? 1.5; // 1.5x mean energy

  const onsets: number[] = [];
  const energies: number[] = [];

  // Compute energy envelope (RMS per hop)
  for (let i = 0; i < channelData.length; i += hopSize) {
    const end = Math.min(i + hopSize, channelData.length);
    let sumSq = 0;
    for (let j = i; j < end; j++) {
      sumSq += channelData[j] * channelData[j];
    }
    const rms = Math.sqrt(sumSq / (end - i));
    energies.push(rms);
  }

  if (energies.length < 2) return onsets;

  // Compute mean energy
  const meanEnergy = energies.reduce((a, b) => a + b, 0) / energies.length;

  // Detect onsets: energy spike > threshold × mean
  for (let i = 1; i < energies.length; i++) {
    const prevEnergy = energies[i - 1];
    const currEnergy = energies[i];

    if (currEnergy > prevEnergy * threshold && currEnergy > meanEnergy * 0.5) {
      const onsetSample = i * hopSize;
      onsets.push(onsetSample / sampleRate);
    }
  }

  return onsets;
}

/**
 * Attenuates audio samples near percussion onsets.
 * Used for Mejora E: reduces impact of drums/percussion on chromagram.
 */
export function applyOnsetMask(
  frameData: Float32Array,
  onsets: number[],
  windowStart: number,
  windowEnd: number,
  silenceWindowMs: number = 50
): Float32Array {
  if (onsets.length === 0) return frameData;

  const result = new Float32Array(frameData);
  const windowDurationSec = windowEnd - windowStart;
  const sampleRate = frameData.length / windowDurationSec;

  for (const onsetTime of onsets) {
    // Skip onsets outside this window
    if (onsetTime < windowStart || onsetTime > windowEnd) continue;

    const onsetSample = Math.floor((onsetTime - windowStart) * sampleRate);
    const silenceSamples = Math.floor(silenceWindowMs * sampleRate / 1000);

    // Attenuate samples around onset (reduce percussion transient)
    // Use smooth fade to avoid discontinuities
    const fadeStart = Math.max(0, onsetSample - 10);
    const fadeEnd = Math.min(result.length, onsetSample + silenceSamples);

    for (let i = fadeStart; i < fadeEnd; i++) {
      // Smooth attenuation: 70% at onset, tapering to 100% away from it
      const distFromOnset = Math.abs(i - onsetSample);
      const attenuationFactor = Math.max(0.3, 1.0 - 0.7 * Math.exp(-distFromOnset / 5));
      result[i] *= attenuationFactor;
    }
  }

  return result;
}

/**
 * Computes root-mean-square (RMS) acoustic energy for a signal slice.
 */
export function computeRmsEnergy(frameData: Float32Array): number {
  if (!frameData || frameData.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < frameData.length; i++) {
    const s = frameData[i];
    sumSq += s * s;
  }
  return Number(Math.sqrt(sumSq / frameData.length).toFixed(6));
}

/**
 * Slices an audio signal into windows of 1-2 seconds with overlap and computes
 * a temporal chromagram sequence (including dual-band bass/mid profiles and RMS energy by default).
 */
export function computeWindowedChromagrams(
  channelData: Float32Array,
  sampleRate: number,
  options: ChromaOptions = {}
): WindowedChroma[] {
  const windowDurationSec = options.windowDurationSec ?? 1.5; // 1.5 seconds window
  const hopDurationSec = options.hopDurationSec ?? (windowDurationSec * 0.5); // 50% overlap
  const useDualBand = options.dualBand ?? true;
  const useTripleBand = options.tripleBand ?? true;
  const suppressOnsets = options.suppressOnsets ?? false; // NEW: Mejora E
  const onsetSilenceWindowMs = options.onsetSilenceWindowMs ?? 50; // NEW: Mejora E

  const windowSamples = Math.floor(windowDurationSec * sampleRate);
  const hopSamples = Math.floor(hopDurationSec * sampleRate);

  // NEW: Detect onsets for percussive noise reduction (Mejora E)
  const onsets = suppressOnsets ? detectOnsets(channelData, sampleRate) : [];

  const computeWindow = (slice: Float32Array, startTime: number, endTime: number): WindowedChroma => {
    // NEW: Apply onset mask to reduce percussion impact (Mejora E)
    const processedSlice = suppressOnsets
      ? applyOnsetMask(slice, onsets, startTime, endTime, onsetSilenceWindowMs)
      : slice;

    const rmsEnergy = computeRmsEnergy(processedSlice);

    // Try triple-band first (if enabled)
    if (useTripleBand && useDualBand) {
      const triple = computeTripleBandFrameChroma(processedSlice, sampleRate, {
        bassMinFrequency: options.bassMinFrequency,
        bassMaxFrequency: options.bassMaxFrequency,
        midMinFrequency: options.midMinFrequency,
        midMaxFrequency: options.midMaxFrequency,
        highMinFrequency: options.highMinFrequency,
        highMaxFrequency: options.highMaxFrequency,
        referenceA4Hz: options.referenceA4Hz
      });
      return {
        startTime,
        endTime,
        chroma: triple.chroma,
        bassChroma: triple.bassChroma,
        midChroma: triple.midChroma,
        highChroma: triple.highChroma,
        bassEstimate: triple.bassEstimate,
        lowestMidi: triple.lowestMidi,
        centroidMidi: triple.centroidMidi,
        spectralSpreadSemitones: triple.spectralSpreadSemitones,
        rmsEnergy
      };
    }

    if (useDualBand) {
      const dual = computeDualBandFrameChroma(processedSlice, sampleRate, {
        bassMinFrequency: options.bassMinFrequency,
        bassMaxFrequency: options.bassMaxFrequency,
        midMinFrequency: options.midMinFrequency,
        midMaxFrequency: options.midMaxFrequency,
        referenceA4Hz: options.referenceA4Hz
      });
      return {
        startTime,
        endTime,
        chroma: dual.chroma,
        bassChroma: dual.bassChroma,
        midChroma: dual.midChroma,
        bassEstimate: dual.bassEstimate,
        lowestMidi: dual.lowestMidi,
        centroidMidi: dual.centroidMidi,
        spectralSpreadSemitones: dual.spectralSpreadSemitones,
        rmsEnergy
      };
    }

    const chroma = computeFrameChroma(
      processedSlice,
      sampleRate,
      options.minFrequency,
      options.maxFrequency,
      options.referenceA4Hz
    );
    return { startTime, endTime, chroma, rmsEnergy };
  };

  if (channelData.length < windowSamples || hopSamples <= 0) {
    // If audio is shorter than a single window, analyze the full segment
    return [
      computeWindow(channelData, 0, Number((channelData.length / sampleRate).toFixed(3)))
    ];
  }

  const results: WindowedChroma[] = [];
  const totalSamples = channelData.length;

  for (let start = 0; start <= totalSamples - (windowSamples / 2); start += hopSamples) {
    const end = Math.min(start + windowSamples, totalSamples);
    const slice = channelData.subarray(start, end);
    const startTime = Number((start / sampleRate).toFixed(3));
    const endTime = Number((end / sampleRate).toFixed(3));

    results.push(computeWindow(slice, startTime, endTime));
  }

  return results;
}

export interface BeatSyncOptions {
  /** Skip initial percussive attack transient of each beat (default: true) */
  skipTransientAttack?: boolean;
  /** Maximum transient skip in seconds (default: 0.045s) */
  transientSkipSec?: number;
  /** Optional downbeat timestamps (beat 1 of each measure) */
  downbeats?: number[];
  /** Reference A4 frequency in Hz (default: 440) */
  referenceA4Hz?: number;
  /** Suppress percussion onsets inside each beat (default: true) */
  suppressOnsets?: boolean;
  onsetSilenceWindowMs?: number;
}

/**
 * Computes beat-synchronous triple-band chromagrams aligned to the detected beat grid.
 * Instead of arbitrary fixed-clock windows that straddle bar/beat boundaries, each frame
 * covers exactly one musical beat [beat[i], beat[i+1]] (excluding the initial percussive
 * attack transient), yielding cleaner triads and naturally beat-quantized chord transitions.
 */
export function computeBeatSynchronousChromagrams(
  channelData: Float32Array,
  sampleRate: number,
  beats: number[],
  options: BeatSyncOptions = {}
): WindowedChroma[] {
  if (!channelData || channelData.length === 0 || sampleRate <= 0 || !beats || beats.length < 2) {
    return computeWindowedChromagrams(channelData, sampleRate, {
      windowDurationSec: 1.5,
      hopDurationSec: 0.75,
      dualBand: true,
      tripleBand: true,
      referenceA4Hz: options.referenceA4Hz,
      suppressOnsets: options.suppressOnsets ?? true,
      onsetSilenceWindowMs: options.onsetSilenceWindowMs ?? 70
    });
  }

  const totalDuration = channelData.length / sampleRate;
  const skipTransient = options.skipTransientAttack ?? true;
  const maxSkipSec = options.transientSkipSec ?? 0.045;
  const suppressOnsets = options.suppressOnsets ?? true;
  const onsetSilenceWindowMs = options.onsetSilenceWindowMs ?? 70;
  const refA4 = options.referenceA4Hz ?? DEFAULT_A4_HZ;

  const sortedBeats = beats
    .filter(b => Number.isFinite(b) && b >= 0 && b < totalDuration)
    .slice()
    .sort((a, b) => a - b);

  if (sortedBeats.length < 2) {
    return computeWindowedChromagrams(channelData, sampleRate, {
      windowDurationSec: 1.5,
      hopDurationSec: 0.75,
      dualBand: true,
      tripleBand: true,
      referenceA4Hz: refA4,
      suppressOnsets,
      onsetSilenceWindowMs
    });
  }

  // Build contiguous beat intervals covering [0, totalDuration]
  const intervals: Array<{ startTime: number; endTime: number }> = [];
  if (sortedBeats[0] >= 0.35) {
    intervals.push({ startTime: 0, endTime: sortedBeats[0] });
  }
  for (let i = 0; i < sortedBeats.length - 1; i++) {
    const startTime = i === 0 && sortedBeats[0] < 0.35 ? 0 : sortedBeats[i];
    const endTime = sortedBeats[i + 1];
    if (endTime - startTime >= 0.12) {
      intervals.push({ startTime, endTime });
    }
  }
  const lastBeat = sortedBeats[sortedBeats.length - 1];
  if (totalDuration - lastBeat >= 0.25) {
    intervals.push({ startTime: lastBeat, endTime: totalDuration });
  } else if (intervals.length > 0) {
    intervals[intervals.length - 1].endTime = totalDuration;
  }

  const onsets = suppressOnsets ? detectOnsets(channelData, sampleRate) : [];

  return intervals.map(({ startTime, endTime }) => {
    const dur = endTime - startTime;
    // Trim initial percussive attack transient on sufficiently long beats so kick/snare/strum
    // transients do not pollute the harmonic chroma vector.
    const attackTrim = skipTransient && dur >= 0.28 ? Math.min(maxSkipSec, dur * 0.14) : 0;
    const analysisStart = startTime + attackTrim;
    const startSample = Math.max(0, Math.floor(analysisStart * sampleRate));
    const endSample = Math.min(channelData.length, Math.floor(endTime * sampleRate));
    const slice =
      endSample > startSample + 64
        ? channelData.subarray(startSample, endSample)
        : channelData.subarray(
            Math.max(0, Math.floor(startTime * sampleRate)),
            Math.min(channelData.length, Math.floor(endTime * sampleRate))
          );

    const processedSlice = suppressOnsets
      ? applyOnsetMask(slice, onsets, analysisStart, endTime, onsetSilenceWindowMs)
      : slice;

    const rmsEnergy = computeRmsEnergy(processedSlice);
    const triple = computeTripleBandFrameChroma(processedSlice, sampleRate, {
      referenceA4Hz: refA4
    });

    return {
      startTime: Number(startTime.toFixed(3)),
      endTime: Number(endTime.toFixed(3)),
      chroma: triple.chroma,
      bassChroma: triple.bassChroma,
      midChroma: triple.midChroma,
      highChroma: triple.highChroma,
      bassEstimate: triple.bassEstimate,
      lowestMidi: triple.lowestMidi,
      centroidMidi: triple.centroidMidi,
      spectralSpreadSemitones: triple.spectralSpreadSemitones,
      rmsEnergy
    };
  });
}

