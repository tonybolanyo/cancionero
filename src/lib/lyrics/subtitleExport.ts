import type { SyncedLyricLine } from '../../types/lyrics';
import { stripChordsFromText } from './parseLrc';

export type SubtitleFormat = 'srt' | 'vtt';

function formatSubtitleTimestamp(seconds: number, decimalSep: ',' | '.'): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const hours = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}${decimalSep}${String(ms).padStart(3, '0')}`;
}

function normalizeSubtitleLines(
  lines: SyncedLyricLine[],
  totalDurationSeconds?: number
): Array<{ start: number; end: number; text: string }> {
  const valid = lines
    .filter((l) => l && Number.isFinite(l.time) && typeof l.text === 'string')
    .map((l) => ({
      time: Math.max(0, l.time),
      text: stripChordsFromText(l.text).trim()
    }))
    .filter((l) => l.text.length > 0)
    .sort((a, b) => a.time - b.time);

  return valid.map((item, idx) => {
    const next = valid[idx + 1];
    let end: number;
    if (next && next.time > item.time + 0.35) {
      end = Math.min(next.time - 0.05, item.time + 8);
    } else if (next) {
      end = Math.max(item.time + 0.5, next.time);
    } else if (Number.isFinite(totalDurationSeconds) && (totalDurationSeconds as number) > item.time + 0.5) {
      end = Math.min(totalDurationSeconds as number, item.time + 6);
    } else {
      end = item.time + 4;
    }
    return { start: item.time, end, text: item.text };
  });
}

export function syncedLyricsToSrt(
  lines: SyncedLyricLine[],
  options: { totalDurationSeconds?: number } = {}
): string {
  const cues = normalizeSubtitleLines(lines, options.totalDurationSeconds);
  return cues
    .map((cue, idx) => {
      const startStr = formatSubtitleTimestamp(cue.start, ',');
      const endStr = formatSubtitleTimestamp(cue.end, ',');
      return `${idx + 1}\n${startStr} --> ${endStr}\n${cue.text}`;
    })
    .join('\n\n')
    .concat(cues.length > 0 ? '\n' : '');
}

export function syncedLyricsToVtt(
  lines: SyncedLyricLine[],
  options: { totalDurationSeconds?: number; title?: string } = {}
): string {
  const cues = normalizeSubtitleLines(lines, options.totalDurationSeconds);
  const header = options.title ? `WEBVTT - ${options.title.replace(/\r?\n/g, ' ')}\n\n` : 'WEBVTT\n\n';
  if (cues.length === 0) return header;
  const body = cues
    .map((cue, idx) => {
      const startStr = formatSubtitleTimestamp(cue.start, '.');
      const endStr = formatSubtitleTimestamp(cue.end, '.');
      return `${idx + 1}\n${startStr} --> ${endStr}\n${cue.text}`;
    })
    .join('\n\n');
  return `${header}${body}\n`;
}

export function downloadSubtitleFile(
  lines: SyncedLyricLine[],
  format: SubtitleFormat,
  filenameBase: string,
  options: { totalDurationSeconds?: number; title?: string } = {}
): void {
  const safeBase = filenameBase.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'cancion';
  const content =
    format === 'srt'
      ? syncedLyricsToSrt(lines, options)
      : syncedLyricsToVtt(lines, options);
  const mime = format === 'srt' ? 'application/x-subrip;charset=utf-8' : 'text/vtt;charset=utf-8';
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeBase}.${format}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
