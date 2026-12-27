/**
 * Precision timecode (MM:SS:mmm) formatting/parsing and waveform viewport helpers
 * for millisecond-accurate audio fragment selection.
 */

export const MIN_FRAGMENT_DURATION_SEC = 0.05;

/**
 * Rounds a number of seconds to exact millisecond precision.
 */
export function roundToMs(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds * 1000) / 1000;
}

/**
 * Formats seconds into `MM:SS:mmm` (zero-padded minutes, seconds, milliseconds).
 * Handles millisecond rounding carry cleanly (e.g. 59.9996 -> "01:00:000").
 */
export function formatTimecodeMs(seconds: number): string {
  const safeSec = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMs = Math.round(safeSec * 1000);
  const mins = Math.floor(totalMs / 60000);
  const remAfterMins = totalMs - mins * 60000;
  const secs = Math.floor(remAfterMins / 1000);
  const ms = remAfterMins - secs * 1000;

  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(ms).padStart(3, '0')}`;
}

/**
 * Formats a short ruler tick label adapted to the zoom precision.
 */
export function formatRulerTime(seconds: number, showMs: boolean, showTenths: boolean): string {
  const safeSec = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMs = Math.round(safeSec * 1000);
  const mins = Math.floor(totalMs / 60000);
  const remAfterMins = totalMs - mins * 60000;
  const secs = Math.floor(remAfterMins / 1000);
  const ms = remAfterMins - secs * 1000;

  if (showMs) {
    return `${mins}:${String(secs).padStart(2, '0')}:${String(ms).padStart(3, '0')}`;
  }
  if (showTenths) {
    const tenths = Math.floor(ms / 100);
    return `${mins}:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Parses a timecode string into seconds (millisecond precision).
 * Primary supported format: `MM:SS:mmm` (e.g. "01:23:450" or "1:5:50").
 * Also accepts `MM:SS.mmm`, `MM:SS`, `HH:MM:SS:mmm`, `HH:MM:SS.mmm`, `HH:MM:SS`, or plain numeric seconds.
 * Returns `null` if the string cannot be parsed into a valid non-negative timestamp.
 */
export function parseTimecodeMs(raw: string): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Format: MM:SS:mmm or HH:MM:SS:mmm
  const colonParts = trimmed.split(':');
  if (colonParts.length === 3) {
    const [p0, p1, p2] = colonParts;
    if (!/^\d+$/.test(p0) || !/^\d{1,2}$/.test(p1)) return null;

    // Distinguish MM:SS:mmm from HH:MM:SS when p2 has 3 digits or user explicitly enters ms
    // If p2 has decimal point (HH:MM:SS.mmm), handle as hours:minutes:seconds
    if (/^\d{1,2}\.\d+$/.test(p2)) {
      const hours = parseInt(p0, 10);
      const mins = parseInt(p1, 10);
      const secs = parseFloat(p2);
      if (mins >= 60 || secs >= 60) return null;
      return roundToMs(hours * 3600 + mins * 60 + secs);
    }

    if (!/^\d{1,3}$/.test(p2)) return null;
    const mins = parseInt(p0, 10);
    const secs = parseInt(p1, 10);
    if (secs >= 60) return null;
    const ms = parseInt(p2, 10);
    return roundToMs(mins * 60 + secs + ms / 1000);
  }

  // Format: HH:MM:SS:mmm
  if (colonParts.length === 4) {
    const [p0, p1, p2, p3] = colonParts;
    if (!/^\d+$/.test(p0) || !/^\d{1,2}$/.test(p1) || !/^\d{1,2}$/.test(p2) || !/^\d{1,3}$/.test(p3)) {
      return null;
    }
    const hours = parseInt(p0, 10);
    const mins = parseInt(p1, 10);
    const secs = parseInt(p2, 10);
    const ms = parseInt(p3, 10);
    if (mins >= 60 || secs >= 60) return null;
    return roundToMs(hours * 3600 + mins * 60 + secs + ms / 1000);
  }

  // Format: MM:SS or MM:SS.mmm
  if (colonParts.length === 2) {
    const [p0, p1] = colonParts;
    if (!/^\d+$/.test(p0)) return null;
    if (!/^\d{1,2}(?:\.\d{1,3})?$/.test(p1)) return null;
    const mins = parseInt(p0, 10);
    const secs = parseFloat(p1);
    if (secs >= 60) return null;
    return roundToMs(mins * 60 + secs);
  }

  // Fallback: plain seconds (e.g. "12", "12.345", "12,345")
  const normalizedNum = trimmed.replace(',', '.');
  if (/^\d+(?:\.\d{1,3})?$/.test(normalizedNum)) {
    const secs = parseFloat(normalizedNum);
    return Number.isFinite(secs) && secs >= 0 ? roundToMs(secs) : null;
  }

  return null;
}

export interface FragmentRange {
  startSec: number;
  endSec: number;
}

/**
 * Clamps a fragment range safely inside [0, totalDuration] with millisecond precision
 * and ensures a minimum duration (defaults to 50ms when totalDuration allows).
 */
export function clampFragmentRange(
  startSec: number,
  endSec: number,
  totalDuration: number,
  minDurationSec: number = MIN_FRAGMENT_DURATION_SEC
): FragmentRange {
  const safeDuration = Number.isFinite(totalDuration) && totalDuration > 0 ? roundToMs(totalDuration) : 0;
  if (safeDuration <= 0) {
    return { startSec: 0, endSec: 0 };
  }

  const effectiveMin = Math.min(safeDuration, Math.max(0.001, minDurationSec));
  let start = Number.isFinite(startSec) ? roundToMs(Math.max(0, Math.min(safeDuration, startSec))) : 0;
  let end = Number.isFinite(endSec) ? roundToMs(Math.max(0, Math.min(safeDuration, endSec))) : safeDuration;

  if (end - start < effectiveMin) {
    if (start + effectiveMin <= safeDuration) {
      end = roundToMs(start + effectiveMin);
    } else {
      end = safeDuration;
      start = roundToMs(Math.max(0, end - effectiveMin));
    }
  }

  return { startSec: start, endSec: end };
}

export interface WaveformMinMaxPeak {
  min: number;
  max: number;
}

/**
 * Computes stereo-merged min/max waveform peaks strictly for the visible time window
 * `[viewStartSec, viewEndSec]`, allowing crisp rendering even at extreme zoom levels.
 */
export function computeWaveformWindowPeaks(
  audioBuffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>,
  viewStartSec: number,
  viewEndSec: number,
  numColumns: number
): WaveformMinMaxPeak[] {
  const count = Math.max(1, Math.floor(numColumns));
  const srcRate = audioBuffer.sampleRate || 44100;
  const totalLen = audioBuffer.length;
  if (totalLen <= 0 || srcRate <= 0) {
    return Array.from({ length: count }, () => ({ min: 0, max: 0 }));
  }

  const totalDur = totalLen / srcRate;
  const startSec = Math.max(0, Math.min(totalDur, viewStartSec));
  const endSec = Math.max(startSec + 0.001, Math.min(totalDur, viewEndSec));
  const startSample = Math.max(0, Math.floor(startSec * srcRate));
  const endSample = Math.min(totalLen, Math.max(startSample + 1, Math.ceil(endSec * srcRate)));
  const span = endSample - startSample;

  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

  const peaks: WaveformMinMaxPeak[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const segStart = startSample + Math.floor((i * span) / count);
    const segEnd = Math.min(endSample, Math.max(segStart + 1, startSample + Math.floor(((i + 1) * span) / count)));
    const segLen = segEnd - segStart;

    // Adapt stride so wide overviews remain fast while zoomed views inspect every sample
    const stride = segLen > 2048 ? Math.floor(segLen / 512) : 1;

    let minVal = 1;
    let maxVal = -1;
    for (let s = segStart; s < segEnd; s += stride) {
      const sample = ch1 ? (ch0[s] + ch1[s]) * 0.5 : ch0[s];
      if (sample < minVal) minVal = sample;
      if (sample > maxVal) maxVal = sample;
    }

    if (minVal > maxVal) {
      minVal = 0;
      maxVal = 0;
    }
    peaks[i] = { min: minVal, max: maxVal };
  }

  return peaks;
}

export interface ZoomWindow {
  viewStartSec: number;
  viewEndSec: number;
  visibleDurationSec: number;
}

/**
 * Computes the clamped visible time range for a given zoom factor and anchor center.
 */
export function getZoomWindow(
  totalDurationSec: number,
  zoomFactor: number,
  centerSec: number
): ZoomWindow {
  const total = Math.max(0, Number.isFinite(totalDurationSec) ? totalDurationSec : 0);
  if (total <= 0) {
    return { viewStartSec: 0, viewEndSec: 0, visibleDurationSec: 0 };
  }
  const safeZoom = Math.max(1, Number.isFinite(zoomFactor) ? zoomFactor : 1);
  const visible = Math.min(total, Math.max(Math.min(total, 0.05), total / safeZoom));

  let start = centerSec - visible / 2;
  let end = start + visible;
  if (start < 0) {
    start = 0;
    end = visible;
  } else if (end > total) {
    end = total;
    start = Math.max(0, total - visible);
  }

  return {
    viewStartSec: roundToMs(start),
    viewEndSec: roundToMs(end),
    visibleDurationSec: roundToMs(end - start)
  };
}

/**
 * Picks clean ruler tick intervals for the current visible duration so labels stay readable.
 */
export function chooseRulerTickStep(visibleDurationSec: number): {
  majorStepSec: number;
  minorDivisions: number;
  showMs: boolean;
  showTenths: boolean;
} {
  const safe = Math.max(0.01, visibleDurationSec);
  const candidates = [
    0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300
  ];
  const targetTicks = 7;
  const roughStep = safe / targetTicks;
  const majorStepSec = candidates.find((c) => c >= roughStep) ?? 300;
  const showMs = majorStepSec < 0.1;
  const showTenths = !showMs && majorStepSec < 1;
  const minorDivisions = majorStepSec >= 10 ? 5 : majorStepSec >= 1 ? 4 : 5;
  return { majorStepSec, minorDivisions, showMs, showTenths };
}

/**
 * Computes the next discrete zoom multiplier inside [1, maxZoom] centered on a ratio [0..1].
 */
export function computeMaxZoomForDuration(totalDurationSec: number): number {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0) return 1;
  // Allow zooming down to ~100ms visible window, capped reasonably at 2048x
  return Math.max(1, Math.min(2048, Math.ceil(totalDurationSec / 0.1)));
}

export function stepZoomFactor(currentZoom: number, direction: 'in' | 'out', maxZoom: number): number {
  const safeMax = Math.max(1, maxZoom);
  const next = direction === 'in' ? currentZoom * 2 : currentZoom / 2;
  return Math.max(1, Math.min(safeMax, Number(next.toFixed(2))));
}
