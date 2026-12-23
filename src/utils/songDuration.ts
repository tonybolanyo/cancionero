import type { Song } from '../types/song';

export function formatSongDurationSeconds(totalSeconds: number): string | undefined {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 15 || totalSeconds > 7200) {
    return undefined;
  }
  const rounded = Math.round(totalSeconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function parseDurationToSeconds(durationStr?: string): number | null {
  if (!durationStr) return null;
  const parts = durationStr.trim().split(':').map(Number);
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    const secs = parts[0] * 60 + parts[1];
    return secs >= 15 ? secs : null;
  }
  return null;
}

function extractMaxLrcSeconds(lrcText?: string): number {
  if (!lrcText || !lrcText.trim()) return 0;
  const regex = /\[(\d{1,2}):([0-5]?\d)(?:\.(\d{1,3}))?\]/g;
  let maxSec = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(lrcText)) !== null) {
    const mins = Number(match[1]) || 0;
    const secs = Number(match[2]) || 0;
    const frac = match[3] ? Number(`0.${match[3]}`) : 0;
    const total = mins * 60 + secs + frac;
    if (total > maxSec) maxSec = total;
  }
  return maxSec;
}

/**
 * Resolves the best available track duration in seconds from explicit metadata,
 * streaming duration, saved audio analysis, or the last LRC timestamp.
 */
export function resolveSongDurationSeconds(song?: Song | null): number | null {
  if (!song) return null;

  const direct =
    parseDurationToSeconds(song.duration) ??
    parseDurationToSeconds(song.spotifyDuration) ??
    parseDurationToSeconds(song.soundcloudDuration);
  if (direct !== null) return direct;

  const analysis = song.audioAnalysis;
  if (analysis) {
    if (Number.isFinite(analysis.durationSeconds) && (analysis.durationSeconds as number) >= 15) {
      return Math.round(analysis.durationSeconds as number);
    }
    let maxEnd = 0;
    analysis.chords?.forEach((c) => {
      if (Number.isFinite(c?.endTime) && c.endTime > maxEnd) maxEnd = c.endTime;
    });
    analysis.sections?.forEach((s) => {
      if (Number.isFinite(s?.endTime) && s.endTime > maxEnd) maxEnd = s.endTime;
    });
    if (maxEnd >= 15) return Math.round(maxEnd);
  }

  const maxLrc = extractMaxLrcSeconds(song.lrc);
  if (maxLrc >= 15) return Math.round(maxLrc + 6);

  return null;
}

export function resolveSongDurationLabel(song?: Song | null): string | undefined {
  const secs = resolveSongDurationSeconds(song);
  return secs !== null ? formatSongDurationSeconds(secs) : undefined;
}
