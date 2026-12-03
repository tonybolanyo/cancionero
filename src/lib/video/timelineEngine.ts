import { Song } from '../../types/song';
import { SyncedLyricLine } from '../../types/lyrics';
import { CHORD_BRACKET_REGEX, cleanRawText, parseLrc } from '../lyrics/parseLrc';
import { SAMPLE_LRC_TEXT } from '../../data/sampleLrc';
import { parseSongDurationSeconds } from './presets';
import {
  ChordFrameState,
  ChordTimelineEvent,
  LyricFrameState,
  SectionFrameState
} from './types';

/**
 * Derives synchronized lyrics lines and optionally applies a fine offset in milliseconds.
 */
export function deriveTimelineLyrics(
  song: Pick<Song, 'id' | 'title' | 'lyrics' | 'lrc' | 'duration'>,
  lrcOffsetMs = 0
): SyncedLyricLine[] {
  const offsetSec = lrcOffsetMs / 1000;
  const rawLrc = song.lrc || (song.id === 'si-me-pierdo' ? SAMPLE_LRC_TEXT : '');

  if (rawLrc && rawLrc.trim()) {
    const parsed = parseLrc(rawLrc);
    if (parsed.lines && parsed.lines.length > 0) {
      return parsed.lines.map((line) => ({
        ...line,
        time: Math.max(0, Math.round((line.time + offsetSec) * 100) / 100)
      }));
    }
  }

  const cleanLyrics = cleanRawText(song.lyrics);
  const rawLines = cleanLyrics.split('\n');
  const validLines: string[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const textOnly = trimmed.replace(CHORD_BRACKET_REGEX, '').trim();
    if (textOnly) {
      validLines.push(trimmed);
    }
  }

  if (validLines.length === 0) {
    return [
      { id: '1', time: 0, text: song.title },
      { id: '2', time: 4, text: 'Cancionero de versos perdidos' },
      { id: '3', time: 8, text: 'Música y poesía de autor' }
    ];
  }

  const songEstSeconds = parseSongDurationSeconds(song.duration) || Math.max(120, validLines.length * 5);
  const step = Math.max(1.5, songEstSeconds - 6) / Math.max(1, validLines.length);

  return validLines.map((text, idx) => ({
    id: `derived-line-${idx}`,
    time: Math.max(0, Math.round((4 + idx * step + offsetSec) * 100) / 100),
    text
  }));
}

/**
 * Computes active, previous, next lyric lines and continuous 0..1 karaoke lineProgress.
 */
export function computeLyricFrameState(
  syncedLyrics: SyncedLyricLine[],
  currentTime: number,
  duration: number
): LyricFrameState {
  if (syncedLyrics.length === 0) {
    return { active: null, next: null, prev: null, activeIndex: -1, lineProgress: 0 };
  }

  let activeIdx = -1;
  for (let i = 0; i < syncedLyrics.length; i++) {
    if (syncedLyrics[i].time <= currentTime) {
      activeIdx = i;
    } else {
      break;
    }
  }

  if (activeIdx < 0) {
    return {
      active: null,
      prev: null,
      next: syncedLyrics[0] || null,
      activeIndex: -1,
      lineProgress: 0
    };
  }

  const active = syncedLyrics[activeIdx];
  const next = activeIdx + 1 < syncedLyrics.length ? syncedLyrics[activeIdx + 1] : null;
  const prev = activeIdx > 0 ? syncedLyrics[activeIdx - 1] : null;

  const endTime = next
    ? Math.min(next.time, active.time + 9)
    : Math.min(duration || active.time + 5, active.time + 6);
  const span = Math.max(0.6, endTime - active.time);
  const lineProgress = Math.max(0, Math.min(1, (currentTime - active.time) / span));

  return {
    active,
    prev,
    next,
    activeIndex: activeIdx,
    lineProgress
  };
}

/**
 * Builds a unified chronological chord timeline for play-along display.
 * Priority 1: Persistent audioAnalysis.chords
 * Priority 2: Inline [Chord] annotations extracted from lyrics / LRC
 */
export function deriveChordTimeline(
  song: Pick<Song, 'lyrics' | 'lrc' | 'duration' | 'audioAnalysis'>,
  syncedLyrics: SyncedLyricLine[],
  durationSeconds: number,
  lrcOffsetMs = 0
): ChordTimelineEvent[] {
  const offsetSec = lrcOffsetMs / 1000;
  const analysisChords = song.audioAnalysis?.chords;

  if (Array.isArray(analysisChords) && analysisChords.length > 0) {
    const events: ChordTimelineEvent[] = [];
    for (const seg of analysisChords) {
      const chord = (seg.chord || '').trim();
      if (!chord || chord === 'N' || chord === 'N.C.') continue;
      const start = Math.max(0, seg.startTime + offsetSec);
      const end = Math.max(start + 0.25, seg.endTime + offsetSec);
      const prev = events[events.length - 1];
      if (prev && prev.chord === chord && Math.abs(prev.endTime - start) < 0.25) {
        prev.endTime = end;
      } else {
        events.push({ startTime: start, endTime: end, chord, source: 'analysis' });
      }
    }
    if (events.length > 0) return events;
  }

  // Fallback: extract chords per lyric line from syncedLyrics or raw lyrics
  const rawLines = cleanRawText(song.lyrics)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  const events: ChordTimelineEvent[] = [];
  const totalDur = Math.max(durationSeconds || 180, 10);

  // Build aligned line-by-line pairs
  const lineCount = Math.max(syncedLyrics.length, rawLines.length);
  if (lineCount === 0) return [];

  for (let i = 0; i < syncedLyrics.length; i++) {
    const syncLine = syncedLyrics[i];
    const nextSyncTime = i + 1 < syncedLyrics.length ? syncedLyrics[i + 1].time : totalDur;
    const intervalEnd = Math.max(syncLine.time + 0.8, Math.min(nextSyncTime, syncLine.time + 10));

    // Check chords inside synced line first, otherwise map corresponding raw lyrics line
    const sourceText = CHORD_BRACKET_REGEX.test(syncLine.text)
      ? syncLine.text
      : rawLines[Math.min(i, rawLines.length - 1)] || '';
    CHORD_BRACKET_REGEX.lastIndex = 0;

    const matches = sourceText.match(CHORD_BRACKET_REGEX);
    if (!matches || matches.length === 0) continue;

    const cleanedChords = matches
      .map((m) => m.replace(/[\[\]]/g, '').trim())
      .filter((c) => c && c.toUpperCase() !== 'N.C.');

    if (cleanedChords.length === 0) continue;

    const step = (intervalEnd - syncLine.time) / cleanedChords.length;
    cleanedChords.forEach((chord, cIdx) => {
      const startTime = syncLine.time + cIdx * step;
      const endTime = syncLine.time + (cIdx + 1) * step;
      const prev = events[events.length - 1];
      if (prev && prev.chord === chord && Math.abs(prev.endTime - startTime) < 0.25) {
        prev.endTime = endTime;
      } else {
        events.push({ startTime, endTime, chord, source: 'lyrics' });
      }
    });
  }

  return events;
}

export function computeChordFrameState(
  timeline: ChordTimelineEvent[],
  currentTime: number
): ChordFrameState {
  if (timeline.length === 0) {
    return { current: null, next: null, progressToNext: 0, timeRemainingSec: 0 };
  }

  let idx = -1;
  for (let i = 0; i < timeline.length; i++) {
    if (timeline[i].startTime <= currentTime) {
      idx = i;
    } else {
      break;
    }
  }

  if (idx < 0) {
    const first = timeline[0];
    return {
      current: null,
      next: first,
      progressToNext: 0,
      timeRemainingSec: Math.max(0, first.startTime - currentTime)
    };
  }

  const current = timeline[idx];
  const next = idx + 1 < timeline.length ? timeline[idx + 1] : null;
  const effectiveEnd = next ? Math.min(current.endTime, next.startTime) : current.endTime;
  const span = Math.max(0.25, effectiveEnd - current.startTime);
  const progressToNext = Math.max(0, Math.min(1, (currentTime - current.startTime) / span));
  const timeRemainingSec = Math.max(0, effectiveEnd - currentTime);

  return {
    current,
    next,
    progressToNext,
    timeRemainingSec
  };
}

export function getSectionAtTime(
  song: Pick<Song, 'audioAnalysis'>,
  currentTime: number
): SectionFrameState | null {
  const sections = song.audioAnalysis?.sections;
  if (!Array.isArray(sections) || sections.length === 0) return null;

  const matched = sections.find((s) => currentTime >= s.startTime && currentTime <= s.endTime);
  if (matched) {
    return {
      label: matched.label || matched.type,
      type: matched.type
    };
  }
  return null;
}
