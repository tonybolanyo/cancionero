import type { SavedAudioAnalysis, Song, TakeSyncEntry } from '../../types/song';
import type { SyncedLyricLine } from '../../types/lyrics';

export interface LeadingSilenceOptions {
  /** RMS threshold in dBFS above which real musical audio is considered active (default: -45 dB). */
  thresholdDb?: number;
  /** Analysis window duration in milliseconds (default: 10 ms). */
  windowMs?: number;
  /** Number of consecutive active windows required to ignore single pops/clicks (default: 3 = 30 ms). */
  minActiveWindows?: number;
  /** Safety pre-roll margin subtracted before the first attack in milliseconds (default: 20 ms). */
  attackMarginMs?: number;
}

/**
 * Detects leading silence at the beginning of a decoded PCM signal or AudioBuffer
 * by locating the first continuous block whose RMS exceeds `thresholdDb` (default -45 dB),
 * subtracting a short attack margin (default 20 ms) so transients are never clipped.
 */
export function detectLeadingSilenceSeconds(
  input: AudioBuffer | Float32Array,
  sampleRateOverride?: number,
  options?: LeadingSilenceOptions
): number {
  const isFloatArray = input instanceof Float32Array;
  const channelData = isFloatArray ? input : input.getChannelData(0);
  const sampleRate = isFloatArray ? (sampleRateOverride ?? 44100) : input.sampleRate;

  if (!channelData || channelData.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return 0;
  }

  const thresholdDb = options?.thresholdDb ?? -45;
  const windowMs = Math.max(2, options?.windowMs ?? 10);
  const minActiveWindows = Math.max(1, options?.minActiveWindows ?? 3);
  const attackMarginSec = Math.max(0, options?.attackMarginMs ?? 20) / 1000;

  const thresholdRms = Math.pow(10, thresholdDb / 20);
  const windowSamples = Math.max(1, Math.floor((sampleRate * windowMs) / 1000));
  const totalWindows = Math.floor(channelData.length / windowSamples);
  if (totalWindows === 0) return 0;

  let consecutiveActive = 0;
  let firstActiveWindow = -1;

  for (let w = 0; w < totalWindows; w++) {
    const start = w * windowSamples;
    let sumSq = 0;
    for (let i = 0; i < windowSamples; i++) {
      const s = channelData[start + i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / windowSamples);

    if (rms > thresholdRms) {
      consecutiveActive++;
      if (consecutiveActive >= minActiveWindows) {
        firstActiveWindow = w - minActiveWindows + 1;
        break;
      }
    } else {
      consecutiveActive = 0;
    }
  }

  if (firstActiveWindow <= 0) return 0;
  const rawSeconds = (firstActiveWindow * windowSamples) / sampleRate;
  const adjusted = Math.max(0, rawSeconds - attackMarginSec);
  return Number(adjusted.toFixed(3));
}

export interface ResolvedTakeSyncContext {
  takeId?: string;
  isPrimaryTake: boolean;
  effectiveAnalysis?: SavedAudioAnalysis;
  effectiveLrc?: string;
  /** Offset in ms to shift LRC timestamps when playing this take relative to the reference take. */
  deltaOffsetMs: number;
  hasTakeSpecificAnalysis: boolean;
  hasTakeSpecificLrc: boolean;
}

/**
 * Resolves the active analysis, LRC text, and automatic leading-silence offset adjustment
 * for a given `takeId`, falling back gracefully to `song.audioAnalysis` / `song.lrc` for legacy data.
 */
export function resolveTakeSyncContext(
  song: Pick<Song, 'audioTakes' | 'primaryAudioTakeId' | 'audioAnalysis' | 'lrc' | 'takeSyncMap'>,
  takeId?: string | null,
  fallbackAnalysis?: SavedAudioAnalysis
): ResolvedTakeSyncContext {
  const takes = song.audioTakes || [];
  const primaryId = song.primaryAudioTakeId || takes[0]?.id;
  const activeId = takeId || primaryId || undefined;
  const isPrimaryTake = !activeId || !primaryId || activeId === primaryId;

  const entry: TakeSyncEntry | undefined = activeId ? song.takeSyncMap?.[activeId] : undefined;
  const primaryEntry: TakeSyncEntry | undefined = primaryId ? song.takeSyncMap?.[primaryId] : undefined;

  const baseSongAnalysis = song.audioAnalysis ?? fallbackAnalysis;
  const hasTakeSpecificAnalysis = Boolean(entry?.audioAnalysis);
  const effectiveAnalysis = entry?.audioAnalysis ?? baseSongAnalysis;

  const hasTakeSpecificLrc = Boolean(entry?.lrc && entry.lrc.trim().length > 0);
  const effectiveLrc = hasTakeSpecificLrc ? entry!.lrc : song.lrc;

  const activeTakeObj = activeId ? takes.find((t) => t.id === activeId) : undefined;
  const primaryTakeObj = primaryId ? takes.find((t) => t.id === primaryId) : undefined;

  let deltaOffsetMs = 0;
  if (typeof entry?.offsetMs === 'number' && Number.isFinite(entry.offsetMs)) {
    deltaOffsetMs = Math.round(entry.offsetMs);
  } else if (!isPrimaryTake && !hasTakeSpecificLrc) {
    const activeSilence =
      entry?.leadingSilenceSec ??
      entry?.audioAnalysis?.leadingSilenceSec ??
      activeTakeObj?.leadingSilenceSec;
    const primarySilence =
      primaryEntry?.leadingSilenceSec ??
      primaryEntry?.audioAnalysis?.leadingSilenceSec ??
      baseSongAnalysis?.leadingSilenceSec ??
      primaryTakeObj?.leadingSilenceSec;

    if (
      typeof activeSilence === 'number' &&
      Number.isFinite(activeSilence) &&
      typeof primarySilence === 'number' &&
      Number.isFinite(primarySilence)
    ) {
      deltaOffsetMs = Math.round((activeSilence - primarySilence) * 1000);
    }
  }

  return {
    takeId: activeId,
    isPrimaryTake,
    effectiveAnalysis,
    effectiveLrc,
    deltaOffsetMs,
    hasTakeSpecificAnalysis,
    hasTakeSpecificLrc
  };
}

/**
 * Immutably merges a patch into `takeSyncMap[takeId]` without dropping sibling take data.
 */
export function upsertTakeSyncEntry(
  prevMap: Record<string, TakeSyncEntry> | undefined,
  takeId: string,
  patch: Partial<TakeSyncEntry>
): Record<string, TakeSyncEntry> {
  const safeId = takeId.trim();
  if (!safeId) return { ...(prevMap || {}) };
  const existing = prevMap?.[safeId] || {};
  const next: TakeSyncEntry = {
    ...existing,
    ...patch
  };
  return {
    ...(prevMap || {}),
    [safeId]: next
  };
}

/**
 * Shifts parsed LRC lyric lines by `deltaOffsetMs` (clamped at 0s).
 * Returns original array reference if offset is negligible (< 15 ms).
 */
export function shiftSyncedLinesByOffset(
  lines: SyncedLyricLine[],
  deltaOffsetMs: number
): SyncedLyricLine[] {
  if (!lines.length || !Number.isFinite(deltaOffsetMs) || Math.abs(deltaOffsetMs) < 15) {
    return lines;
  }
  const deltaSec = deltaOffsetMs / 1000;
  return lines.map((line) => ({
    ...line,
    time: Number(Math.max(0, line.time + deltaSec).toFixed(2)),
    ...(line.tokens && line.tokens.length > 0
      ? {
          tokens: line.tokens.map((tok) => ({
            ...tok,
            time: Number(Math.max(0, tok.time + deltaSec).toFixed(2))
          }))
        }
      : {})
  }));
}
