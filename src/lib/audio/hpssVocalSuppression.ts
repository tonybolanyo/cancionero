/**
 * Paso 8 DSP Preprocessing:
 * 1. Lightweight 2D Harmonic-Percussive Source Separation (HPSS) via median filters
 *    with a soft Wiener harmonic mask M_H = H^p / (H^p + P^p + eps).
 * 2. Adaptive Mid/Side stereo vocal suppression above 220 Hz while preserving
 *    mono low-end (< 220 Hz) for bass fundamentals and slash-chord detection.
 * 3. Dynamic attenuation of the vocal presence band (800–2400 Hz) during frames
 *    with strong formant/vibrato modulation relative to the guitar/piano body (140–750 Hz).
 */

export interface HpssOptions {
  /** Odd median kernel length along the time axis for harmonic continuity (default: 11 frames). */
  timeKernelSize?: number;
  /** Odd median kernel length along the frequency axis for percussive spikes (default: 11 bins). */
  freqKernelSize?: number;
  /** Wiener mask exponent (default: 2 => H^2 / (H^2 + P^2)). */
  wienerPower?: number;
  /** Minimum mask floor to prevent total muting of quiet sustained harmonics (default: 0.05). */
  maskFloor?: number;
  /** Upper bin index (exclusive) to process. Bins >= maxBin are copied unchanged (or zeroed if desired). */
  maxBin?: number;
}

export interface HpssResult {
  /** Filtered harmonic magnitude spectrogram (same shape as input). */
  harmonicMagnitudes: Float32Array[];
  /** Average harmonic energy ratio retained (0..1). */
  harmonicEnergyRatio: number;
  /** Number of frames processed. */
  frameCount: number;
}

export interface VocalAttenuationOptions {
  sampleRate: number;
  /** FFT size used to produce the magnitude spectrum (default: 4096). */
  fftSize: number;
  /** Strongest allowed gain reduction inside 800–2400 Hz during singing phrases (default: 0.42). */
  minGain?: number;
}

export interface VocalAttenuationResult {
  /** Number of frames where vocal-band attenuation was actively applied. */
  attenuatedFrames: number;
  /** Average gain applied across the vocal band (0.42..1.0). */
  averageVocalGain: number;
}

export interface AccompanimentSignalResult {
  /** Original mono sum (L + R) / 2 (ideal for bass & beat/onset extraction). */
  mono: Float32Array;
  /** Harmonic-biased accompaniment signal with Mid/Side vocal suppression above 220 Hz when stereo. */
  harmonic: Float32Array;
  /** True when adaptive Mid/Side suppression was actually applied. */
  sideSuppressionApplied: boolean;
  /** Measured energy ratio rms(HighSide) / rms(HighMid) above 220 Hz. */
  sideEnergyRatio: number;
  /** Adaptive Side mix weight applied above 220 Hz (0 when skipped, up to 0.65). */
  sideMixWeight: number;
}

export interface MidSideOptions {
  /** Crossover frequency separating mono low-end from Mid/Side vocal attenuation (default: 220 Hz). */
  crossoverHz?: number;
  /** Minimum Side/Mid RMS energy ratio required to engage suppression (default: 0.12). */
  minSideRatio?: number;
  /** Maximum blend weight toward Side above crossover (default: 0.65 => 0.65*Side + 0.35*Mid). */
  maxSideWeight?: number;
}

function toOddKernel(size: number, fallback: number): number {
  const n = Number.isFinite(size) ? Math.floor(size) : fallback;
  const clamped = Math.max(3, Math.min(31, n));
  return clamped % 2 === 0 ? clamped + 1 : clamped;
}

/**
 * Computes the median of buf[0..len-1] in-place using insertion sort.
 * Very fast for small odd kernels (3..17) with zero heap allocations.
 */
function medianInPlace(buf: Float32Array, len: number): number {
  for (let i = 1; i < len; i++) {
    const key = buf[i];
    let j = i - 1;
    while (j >= 0 && buf[j] > key) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = key;
  }
  return buf[len >> 1];
}

/**
 * Applies lightweight 2D Harmonic-Percussive Source Separation (HPSS) over an STFT magnitude
 * spectrogram using separable 1D median filters and a soft Wiener harmonic mask.
 */
export function applyHpssToSpectrogram(
  magnitudes: Float32Array[],
  options: HpssOptions = {}
): HpssResult {
  const frameCount = magnitudes.length;
  if (frameCount === 0) {
    return { harmonicMagnitudes: [], harmonicEnergyRatio: 1, frameCount: 0 };
  }

  const numBins = magnitudes[0].length;
  const maxBin = Math.min(numBins, Math.max(1, options.maxBin ?? numBins));

  // Need at least 3 frames and 3 bins to perform meaningful median separation
  if (frameCount < 3 || maxBin < 3) {
    return {
      harmonicMagnitudes: magnitudes.map(f => new Float32Array(f)),
      harmonicEnergyRatio: 1,
      frameCount
    };
  }

  const timeKernel = toOddKernel(options.timeKernelSize ?? 11, 11);
  const freqKernel = toOddKernel(options.freqKernelSize ?? 11, 11);
  const halfT = timeKernel >> 1;
  const halfF = freqKernel >> 1;
  const wienerPower = options.wienerPower ?? 2;
  const maskFloor = Math.max(0, Math.min(0.5, options.maskFloor ?? 0.05));
  const eps = 1e-12;

  const harmonicMagnitudes: Float32Array[] = new Array(frameCount);
  for (let t = 0; t < frameCount; t++) {
    harmonicMagnitudes[t] = new Float32Array(numBins);
  }

  const timeScratch = new Float32Array(timeKernel);
  const freqScratch = new Float32Array(freqKernel);
  // Reusable single-frame vertical median vector avoids allocating an entire P matrix
  const percFrame = new Float32Array(maxBin);

  let origEnergySum = 0;
  let harmEnergySum = 0;

  for (let t = 0; t < frameCount; t++) {
    const src = magnitudes[t];
    const dst = harmonicMagnitudes[t];

    // 1. Vertical median along frequency -> percussive estimate P[t][k]
    for (let k = 0; k < maxBin; k++) {
      const fStart = Math.max(0, k - halfF);
      const fEnd = Math.min(maxBin - 1, k + halfF);
      let count = 0;
      for (let f = fStart; f <= fEnd; f++) {
        freqScratch[count++] = src[f];
      }
      percFrame[k] = medianInPlace(freqScratch, count);
    }

    // 2. Horizontal median along time -> harmonic estimate H[t][k] & soft Wiener mask
    const tStart = Math.max(0, t - halfT);
    const tEnd = Math.min(frameCount - 1, t + halfT);
    for (let k = 0; k < maxBin; k++) {
      const val = src[k];
      if (val <= 1e-8) {
        dst[k] = 0;
        continue;
      }

      let count = 0;
      for (let tt = tStart; tt <= tEnd; tt++) {
        timeScratch[count++] = magnitudes[tt][k];
      }
      const harm = medianInPlace(timeScratch, count);
      const perc = percFrame[k];

      const hPow = wienerPower === 2 ? harm * harm : Math.pow(harm, wienerPower);
      const pPow = wienerPower === 2 ? perc * perc : Math.pow(perc, wienerPower);
      const rawMask = hPow / (hPow + pPow + eps);
      const mask = rawMask < maskFloor ? maskFloor : rawMask;

      const filtered = val * mask;
      dst[k] = filtered;
      origEnergySum += val * val;
      harmEnergySum += filtered * filtered;
    }

    // Preserve any un-processed upper bins verbatim
    for (let k = maxBin; k < numBins; k++) {
      dst[k] = src[k];
    }
  }

  return {
    harmonicMagnitudes,
    harmonicEnergyRatio:
      origEnergySum > eps ? Number((harmEnergySum / origEnergySum).toFixed(4)) : 1,
    frameCount
  };
}

/**
 * Smoothly attenuates the vocal presence band (800–2400 Hz) IN-PLACE on frames where
 * vocal energy dominates the instrument core body (140–750 Hz) and exhibits elevated
 * formant/vibrato spectral modulation between consecutive frames.
 */
export function applyVocalPresenceAttenuationInPlace(
  magnitudes: Float32Array[],
  options: VocalAttenuationOptions
): VocalAttenuationResult {
  const frameCount = magnitudes.length;
  if (frameCount < 2) {
    return { attenuatedFrames: 0, averageVocalGain: 1 };
  }

  const { sampleRate, fftSize, minGain = 0.42 } = options;
  const numBins = magnitudes[0].length;
  const hzPerBin = sampleRate / fftSize;

  const binOf = (hz: number) => Math.max(0, Math.min(numBins - 1, Math.round(hz / hzPerBin)));

  const bodyStart = binOf(140);
  const bodyEnd = binOf(750);
  const taperLowStart = binOf(680);
  const vocalStart = binOf(800);
  const vocalEnd = binOf(2400);
  const taperHighEnd = binOf(2600);

  if (vocalEnd <= vocalStart || bodyEnd <= bodyStart) {
    return { attenuatedFrames: 0, averageVocalGain: 1 };
  }

  let attenuatedFrames = 0;
  let gainSum = 0;
  let prevVocalSlice: Float32Array | null = null;
  const vocalLen = vocalEnd - vocalStart + 1;

  for (let t = 0; t < frameCount; t++) {
    const frame = magnitudes[t];

    let bodyEnergy = 0;
    for (let k = bodyStart; k <= bodyEnd; k++) {
      bodyEnergy += frame[k] * frame[k];
    }
    const bodyRms = Math.sqrt(bodyEnergy / Math.max(1, bodyEnd - bodyStart + 1));

    let vocalEnergy = 0;
    let flux = 0;
    let normSum = 0;
    for (let k = vocalStart; k <= vocalEnd; k++) {
      const v = frame[k];
      vocalEnergy += v * v;
      if (prevVocalSlice) {
        flux += Math.abs(v - prevVocalSlice[k - vocalStart]);
        normSum += v + prevVocalSlice[k - vocalStart];
      }
    }
    const vocalRms = Math.sqrt(vocalEnergy / Math.max(1, vocalLen));

    // Store current frame vocal slice BEFORE applying gain so flux measures raw modulation
    if (!prevVocalSlice) {
      prevVocalSlice = new Float32Array(vocalLen);
    }
    for (let k = vocalStart; k <= vocalEnd; k++) {
      prevVocalSlice[k - vocalStart] = frame[k];
    }

    // Normalized spectral modulation (0 = steady sustained chord, >0.25 = vibrato/formant sweep)
    const modulation = normSum > 1e-6 ? flux / normSum : 0;
    const dominance = vocalRms / Math.max(bodyRms, 1e-5);

    // Engage smooth attenuation only when vocal band is both relatively prominent and modulated
    let targetGain = 1.0;
    if (vocalRms > 1e-4 && dominance > 0.72 && modulation > 0.14) {
      const domFactor = Math.max(0, Math.min(1, (dominance - 0.72) / 1.1));
      const modFactor = Math.max(0, Math.min(1, (modulation - 0.14) / 0.36));
      const severity = Math.min(1, domFactor * 0.65 + modFactor * 0.65);
      targetGain = 1.0 - severity * (1.0 - minGain);
      if (targetGain < 0.96) {
        attenuatedFrames++;
      }
    }

    gainSum += targetGain;
    if (targetGain >= 0.995) continue;

    // Cosine-tapered attenuation across 680-800 Hz (fade in), 800-2400 Hz (full), 2400-2600 Hz (fade out)
    const attenuation = 1.0 - targetGain;
    for (let k = taperLowStart; k <= taperHighEnd; k++) {
      let envelope = 1.0;
      if (k < vocalStart) {
        const x = (k - taperLowStart) / Math.max(1, vocalStart - taperLowStart);
        envelope = 0.5 - 0.5 * Math.cos(Math.PI * x);
      } else if (k > vocalEnd) {
        const x = (taperHighEnd - k) / Math.max(1, taperHighEnd - vocalEnd);
        envelope = 0.5 - 0.5 * Math.cos(Math.PI * x);
      }
      frame[k] *= 1.0 - attenuation * envelope;
    }
  }

  return {
    attenuatedFrames,
    averageVocalGain: Number((gainSum / frameCount).toFixed(4))
  };
}

/**
 * Pure Mid/Side stereo vocal suppression helper operating on L and R Float32Array channels.
 * Keeps frequencies below crossoverHz (default 220 Hz) strictly mono to preserve bass,
 * and adaptively blends up to 0.65*Side + 0.35*Mid above crossoverHz only when stereo
 * lateral energy exceeds minSideRatio (default 0.12).
 */
export function buildMidSideAccompaniment(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  options: MidSideOptions = {}
): AccompanimentSignalResult {
  const length = Math.min(left.length, right.length);
  const mono = new Float32Array(length);
  const side = new Float32Array(length);

  const crossoverHz = options.crossoverHz ?? 220;
  const minSideRatio = options.minSideRatio ?? 0.12;
  const maxSideWeight = options.maxSideWeight ?? 0.65;

  // 1-pole low-pass coefficient at crossoverHz (~220 Hz)
  const lpAlpha = Math.exp((-2 * Math.PI * crossoverHz) / Math.max(8000, sampleRate));
  const lpOneMinus = 1 - lpAlpha;

  const lowMid = new Float32Array(length);
  const highMid = new Float32Array(length);
  const highSide = new Float32Array(length);

  let lpM = 0;
  let lpS = 0;
  let highMidSumSq = 0;
  let highSideSumSq = 0;

  for (let i = 0; i < length; i++) {
    const l = left[i];
    const r = right[i];
    const m = (l + r) * 0.5;
    const s = (l - r) * 0.5;
    mono[i] = m;
    side[i] = s;

    lpM = lpOneMinus * m + lpAlpha * lpM;
    lpS = lpOneMinus * s + lpAlpha * lpS;

    const hm = m - lpM;
    const hs = s - lpS;
    lowMid[i] = lpM;
    highMid[i] = hm;
    highSide[i] = hs;

    highMidSumSq += hm * hm;
    highSideSumSq += hs * hs;
  }

  const highMidRms = length > 0 ? Math.sqrt(highMidSumSq / length) : 0;
  const highSideRms = length > 0 ? Math.sqrt(highSideSumSq / length) : 0;
  const sideEnergyRatio =
    highMidRms > 1e-6 ? highSideRms / highMidRms : 0;

  if (sideEnergyRatio <= minSideRatio) {
    return {
      mono,
      harmonic: new Float32Array(mono),
      sideSuppressionApplied: false,
      sideEnergyRatio: Number(sideEnergyRatio.toFixed(4)),
      sideMixWeight: 0
    };
  }

  // Smooth ramp from minSideRatio (0.12) up to ~0.45 where full maxSideWeight (0.65) engages
  const ramp = Math.max(0, Math.min(1, (sideEnergyRatio - minSideRatio) / 0.33));
  const sideMixWeight = Number((maxSideWeight * (0.45 + 0.55 * ramp)).toFixed(4));
  const midMixWeight = 1 - sideMixWeight;

  // Gain-match highSide RMS gently to highMid RMS so soft stereo guitars remain audible without clipping
  const sideGainMatch = Math.min(2.0, Math.max(0.5, highMidRms / Math.max(highSideRms, 1e-6)));

  const harmonic = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const sample = lowMid[i] + midMixWeight * highMid[i] + sideMixWeight * highSide[i] * sideGainMatch;
    harmonic[i] = sample > 1 ? 1 : sample < -1 ? -1 : sample;
  }

  return {
    mono,
    harmonic,
    sideSuppressionApplied: true,
    sideEnergyRatio: Number(sideEnergyRatio.toFixed(4)),
    sideMixWeight
  };
}

/**
 * Extracts both the full mono signal (for bass/beats) and a Mid/Side vocal-suppressed
 * accompaniment signal from an AudioBuffer when stereo lateral energy is significant.
 */
export function extractAccompanimentSignal(
  audioBuffer: AudioBuffer,
  options: MidSideOptions = {}
): AccompanimentSignalResult {
  const numChannels = audioBuffer.numberOfChannels;
  if (numChannels < 2) {
    const mono = new Float32Array(audioBuffer.length);
    mono.set(audioBuffer.getChannelData(0));
    return {
      mono,
      harmonic: new Float32Array(mono),
      sideSuppressionApplied: false,
      sideEnergyRatio: 0,
      sideMixWeight: 0
    };
  }

  return buildMidSideAccompaniment(
    audioBuffer.getChannelData(0),
    audioBuffer.getChannelData(1),
    audioBuffer.sampleRate,
    options
  );
}
