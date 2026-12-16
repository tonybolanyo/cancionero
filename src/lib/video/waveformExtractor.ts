import { decodeAudioArrayBufferWithFallback } from '../audio/aiffDecoder';

const waveformCache = new Map<string, number[]>();

/**
 * Generates a deterministic pseudo-waveform when real audio bytes cannot be decoded
 * (e.g. synthetic acoustic mode or CORS-restricted external stream).
 */
export function buildFallbackWaveformPeaks(barCount = 220, seedText = 'cancionero'): number[] {
  let seed = 0;
  for (let i = 0; i < seedText.length; i++) {
    seed = (seed * 31 + seedText.charCodeAt(i)) >>> 0;
  }

  const peaks: number[] = [];
  for (let i = 0; i < barCount; i++) {
    const t = i / barCount;
    // Musical song arc: gentle intro, verse/chorus swells, outro fade
    const arc = Math.sin(t * Math.PI) * 0.65 + 0.35;
    const chorusPulse = Math.abs(Math.sin(t * Math.PI * 5 + (seed % 7))) * 0.32;
    const micro = Math.abs(Math.sin(i * 0.73 + seed * 0.01)) * 0.28;
    const val = Math.min(1, Math.max(0.1, arc * 0.55 + chorusPulse + micro));
    peaks.push(val);
  }
  return peaks;
}

/**
 * Fetches and decodes an audio URL into normalized waveform amplitude peaks (0.08..1).
 * Results are cached per audio URL so switching templates or aspect ratios is instant.
 */
export async function extractAudioWaveformPeaks(
  audioUrl: string,
  barCount = 240,
  seedTitle = 'cancionero'
): Promise<number[]> {
  if (!audioUrl) {
    return buildFallbackWaveformPeaks(barCount, seedTitle);
  }

  const cacheKey = `${audioUrl}::${barCount}`;
  const cached = waveformCache.get(cacheKey);
  if (cached) return cached;

  try {
    const response = await fetch(audioUrl);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const decodeCtx = new AudioCtx();

    try {
      const audioBuffer = await decodeAudioArrayBufferWithFallback(decodeCtx, arrayBuffer);
      const channelData = audioBuffer.getChannelData(0);
      const totalSamples = channelData.length;
      const samplesPerBar = Math.max(1, Math.floor(totalSamples / barCount));

      const rawPeaks: number[] = [];
      let maxPeak = 0.001;

      for (let i = 0; i < barCount; i++) {
        const start = i * samplesPerBar;
        const end = Math.min(totalSamples, start + samplesPerBar);
        const step = Math.max(1, Math.floor((end - start) / 64));
        let sumSq = 0;
        let count = 0;
        for (let s = start; s < end; s += step) {
          const sample = channelData[s];
          sumSq += sample * sample;
          count++;
        }
        const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
        rawPeaks.push(rms);
        if (rms > maxPeak) maxPeak = rms;
      }

      const normalized = rawPeaks.map((p) =>
        Math.min(1, Math.max(0.08, Math.pow(p / maxPeak, 0.78)))
      );
      waveformCache.set(cacheKey, normalized);
      return normalized;
    } finally {
      if (decodeCtx.state !== 'closed') {
        void decodeCtx.close().catch(() => {});
      }
    }
  } catch {
    const fallback = buildFallbackWaveformPeaks(barCount, seedTitle);
    waveformCache.set(cacheKey, fallback);
    return fallback;
  }
}
