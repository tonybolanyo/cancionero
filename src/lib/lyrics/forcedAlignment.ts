import { EnhancedLrcToken, SyncedLyricLine, formatLrcTimestamp } from '../../types/lyrics';
import { TranscriptionSegment } from '../../types/transcription';

export interface TimedWordToken {
  word: string;
  start: number;
  end: number;
}

export interface InstrumentalGap {
  afterLineIndex: number;
  startTime: number;
  endTime: number;
  durationSec: number;
}

export interface ForcedAlignmentOptions {
  /** Minimum similarity [0..1] to accept a word match anchor in DP. Default 0.55. */
  minMatchScore?: number;
  /** Preserve inline [Chord] annotations in output `text` (never sent to phonetic match). Default true. */
  preserveChords?: boolean;
  /** Minimum silence/gap between consecutive sung lines to report as an instrumental break. Default 3.5s. */
  minInstrumentalGapSec?: number;
  /** Fallback audio duration (seconds) used when interpolating trailing unmatched words. */
  durationSeconds?: number;
  /** Optional explicit word-level timestamps from ASR (used preferentially over segment-level interpolation). */
  wordTokens?: TimedWordToken[];
}

export interface ForcedAlignmentResult {
  lines: SyncedLyricLine[];
  /** Enhanced LRC string with line `[mm:ss.xx]` and word `<mm:ss.xx>` markers. */
  enhancedLrc: string;
  /** Classic line-level LRC string (`[mm:ss.xx]` only). */
  classicLrc: string;
  /** Ratio [0..1] of author words anchored directly to an ASR token. */
  matchRate: number;
  /** Count of anchored author words. */
  matchedWords: number;
  /** Total singable author words across aligned lines. */
  totalWords: number;
  /** Detected instrumental pauses longer than `minInstrumentalGapSec`. */
  instrumentalGaps: InstrumentalGap[];
}

interface RefWord {
  lineIdx: number;
  wordInLineIdx: number;
  raw: string;
  norm: string;
  phonetic: string;
}

interface RefLine {
  originalText: string;
  matchableText: string;
  words: RefWord[];
}

const SECTION_HEADER_RE = /^(?:#{1,4}\s+.+|\[\s*(?:intro|verso|estrofa|coro|estribillo|puente|bridge|pre-?coro|pre-?estribillo|outro|final|solo|instrumental|interludio|coda|tag|refrain|verse|chorus)[^\]]*\]\s*)$/i;
const CHORD_BRACKET_RE = /\[([A-G][#b]?[^\]]*)\]/g;
const CUE_PAREN_RE = /^\([^)]{2,48}\)$/;

/**
 * Strips accents/diacritics, lowercases, and removes punctuation for alignment matching.
 */
export function normalizeAlignmentToken(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Lightweight Spanish/English phonetic reduction so minor ASR spelling differences
 * (e.g. "voz"/"bos", "lluvia"/"yuvia", "hacia"/"asia", "corazón"/"corason") still anchor accurately.
 */
export function phoneticSkeleton(normalized: string): string {
  if (!normalized) return '';
  let s = normalized;
  s = s.replace(/h/g, '');
  s = s.replace(/ll/g, 'y');
  s = s.replace(/qu/g, 'k');
  s = s.replace(/c([ei])/g, 's$1');
  s = s.replace(/c/g, 'k');
  s = s.replace(/g([ei])/g, 'j$1');
  s = s.replace(/z/g, 's');
  s = s.replace(/v/g, 'b');
  s = s.replace(/w/g, 'u');
  // Collapse repeated adjacent letters
  s = s.replace(/(.)\1+/g, '$1');
  return s;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

/**
 * Computes phonetic + edit-distance similarity in [0..1] between two normalized tokens.
 */
export function tokenSimilarity(
  normA: string,
  normB: string,
  phonA?: string,
  phonB?: string
): number {
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  const pa = phonA ?? phoneticSkeleton(normA);
  const pb = phonB ?? phoneticSkeleton(normB);
  if (pa && pb && pa === pb) return 0.94;

  const maxLen = Math.max(normA.length, normB.length);
  const rawSim = 1 - levenshteinDistance(normA, normB) / maxLen;
  const maxPhonLen = Math.max(pa.length, pb.length, 1);
  const phonSim = pa && pb ? 1 - levenshteinDistance(pa, pb) / maxPhonLen : 0;
  return Math.max(rawSim, phonSim * 0.96);
}

/**
 * Parses author lyrics into singable lines without mutating the original text.
 * Skips blank lines, section headers, and chord-only lines.
 */
function extractReferenceLines(
  rawLyrics: string,
  preserveChords: boolean
): RefLine[] {
  const rawLines = rawLyrics.replace(/\r\n?/g, '\n').split('\n');
  const lines: RefLine[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (SECTION_HEADER_RE.test(trimmed)) continue;
    if (CUE_PAREN_RE.test(trimmed)) continue;
    // Strip chords solely for checking if the line has singable lyrics and for phonetic matching
    const withoutChords = trimmed.replace(CHORD_BRACKET_RE, ' ').replace(/\s+/g, ' ').trim();
    if (!withoutChords) continue;
    // Skip pure tab/separator lines
    if (/^[|\-=~_\s·]+$/.test(withoutChords)) continue;
    if (/^[eBGDAE]\|/.test(trimmed)) continue;

    const lineIdx = lines.length;
    const rawWords = withoutChords.split(/\s+/).filter(Boolean);
    const words: RefWord[] = [];
    for (let w = 0; w < rawWords.length; w++) {
      const norm = normalizeAlignmentToken(rawWords[w]);
      if (!norm) continue;
      words.push({
        lineIdx,
        wordInLineIdx: words.length,
        raw: rawWords[w],
        norm,
        phonetic: phoneticSkeleton(norm)
      });
    }
    if (words.length === 0) continue;

    lines.push({
      originalText: preserveChords ? trimmed : withoutChords,
      matchableText: withoutChords,
      words
    });
  }

  return lines;
}

/**
 * Expands segment-level ASR output into word-level timed tokens distributed proportionally
 * by character weight (plus a small pause factor for trailing punctuation).
 */
export function expandSegmentsToWordTokens(segments: TranscriptionSegment[]): TimedWordToken[] {
  const tokens: TimedWordToken[] = [];
  const sorted = [...segments]
    .filter((s) => s && typeof s.text === 'string' && s.text.trim().length > 0)
    .sort((a, b) => a.start - b.start);

  for (let i = 0; i < sorted.length; i++) {
    const seg = sorted[i];
    const start = Number.isFinite(seg.start) ? Math.max(0, seg.start) : 0;
    const nextStart = sorted[i + 1]?.start;
    const rawEnd = Number.isFinite(seg.end) && seg.end > start ? seg.end : start + 2.5;
    const end =
      typeof nextStart === 'number' && nextStart > start
        ? Math.min(rawEnd, Math.max(start + 0.15, nextStart))
        : Math.max(start + 0.15, rawEnd);

    const words = seg.text
      .replace(CHORD_BRACKET_RE, ' ')
      .trim()
      .split(/\s+/)
      .filter((w) => normalizeAlignmentToken(w).length > 0);
    if (words.length === 0) continue;

    const weights = words.map((w) => {
      const base = Math.max(1, normalizeAlignmentToken(w).length);
      const pause = /[,.;:!?]$/.test(w) ? 1.5 : 0;
      return base + pause;
    });
    const totalWeight = weights.reduce((acc, v) => acc + v, 0);
    const span = Math.max(0.05, end - start);

    let cursor = start;
    for (let w = 0; w < words.length; w++) {
      const dur = (weights[w] / totalWeight) * span;
      const wStart = cursor;
      const wEnd = w === words.length - 1 ? end : Math.min(end, cursor + dur);
      tokens.push({
        word: words[w],
        start: wStart,
        end: Math.max(wStart + 0.02, wEnd)
      });
      cursor = wEnd;
    }
  }

  return tokens;
}

/**
 * Formats an Enhanced LRC line string with `<mm:ss.xx>` word timestamps while preserving
 * the exact original wording (and optional `[Chord]` annotations).
 */
function buildEnhancedLineText(lineText: string, tokens: EnhancedLrcToken[]): string {
  if (tokens.length === 0) return lineText;
  const parts: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const stamp = formatLrcTimestamp(t.time);
    parts.push(`<${stamp}>${t.text}`);
  }
  return parts.join(' ');
}

/**
 * Force-aligns existing author lyrics onto ASR word/segment timestamps using monotonic
 * Needleman-Wunsch dynamic programming with Spanish/English phonetic matching.
 *
 * Original author casing, punctuation, and optional `[Chord]` markers are NEVER modified.
 */
export function forceAlignReferenceLyrics(
  referenceLyrics: string,
  asrSegments: TranscriptionSegment[],
  options: ForcedAlignmentOptions = {}
): ForcedAlignmentResult {
  const minMatchScore = options.minMatchScore ?? 0.55;
  const preserveChords = options.preserveChords ?? true;
  const minGapSec = options.minInstrumentalGapSec ?? 3.5;

  const refLines = extractReferenceLines(referenceLyrics, preserveChords);
  const allRefWords: RefWord[] = [];
  for (const line of refLines) {
    for (const w of line.words) {
      allRefWords.push(w);
    }
  }

  const rawAsrTokens =
    Array.isArray(options.wordTokens) && options.wordTokens.length > 0
      ? options.wordTokens
          .filter((t) => t && t.word && Number.isFinite(t.start))
          .sort((a, b) => a.start - b.start)
      : expandSegmentsToWordTokens(asrSegments);

  const asrNorms = rawAsrTokens.map((t) => {
    const norm = normalizeAlignmentToken(t.word);
    return { norm, phonetic: phoneticSkeleton(norm) };
  });

  const N = allRefWords.length;
  const M = rawAsrTokens.length;

  if (N === 0) {
    return {
      lines: [],
      enhancedLrc: '',
      classicLrc: '',
      matchRate: 0,
      matchedWords: 0,
      totalWords: 0,
      instrumentalGaps: []
    };
  }

  // Fallback when no ASR words exist: space lines evenly across duration
  if (M === 0) {
    const fallbackDuration = options.durationSeconds && options.durationSeconds > 5
      ? options.durationSeconds
      : Math.max(20, refLines.length * 4);
    const step = fallbackDuration / Math.max(1, refLines.length);
    const fallbackLines: SyncedLyricLine[] = refLines.map((rl, idx) => {
      const t = Number((idx * step).toFixed(2));
      return {
        id: `aligned-${idx}-${Math.round(t * 100)}`,
        time: t,
        rawTime: formatLrcTimestamp(t),
        text: rl.originalText
      };
    });
    const classicLrc = fallbackLines
      .map((l) => `[${formatLrcTimestamp(l.time)}] ${l.text}`)
      .join('\n');
    return {
      lines: fallbackLines,
      enhancedLrc: classicLrc,
      classicLrc,
      matchRate: 0,
      matchedWords: 0,
      totalWords: N,
      instrumentalGaps: []
    };
  }

  // Needleman-Wunsch DP with linear gap penalty (supports long sequences cleanly with flat typed arrays)
  const gapRef = -0.32;
  const gapAsr = -0.25;
  const stride = M + 1;
  const dp = new Float32Array((N + 1) * stride);
  const bt = new Uint8Array((N + 1) * stride); // 1 = diag, 2 = up (skip ref), 3 = left (skip asr)

  for (let i = 1; i <= N; i++) {
    dp[i * stride] = dp[(i - 1) * stride] + gapRef;
    bt[i * stride] = 2;
  }
  for (let j = 1; j <= M; j++) {
    dp[j] = dp[j - 1] + gapAsr;
    bt[j] = 3;
  }

  for (let i = 1; i <= N; i++) {
    const rw = allRefWords[i - 1];
    const rowOff = i * stride;
    const prevOff = (i - 1) * stride;
    for (let j = 1; j <= M; j++) {
      const aw = asrNorms[j - 1];
      const sim = tokenSimilarity(rw.norm, aw.norm, rw.phonetic, aw.phonetic);
      const matchReward = sim >= minMatchScore ? sim * 1.45 - 0.15 : -0.65;

      const diag = dp[prevOff + (j - 1)] + matchReward;
      const up = dp[prevOff + j] + gapRef;
      const left = dp[rowOff + (j - 1)] + gapAsr;

      if (diag >= up && diag >= left) {
        dp[rowOff + j] = diag;
        bt[rowOff + j] = 1;
      } else if (up >= left) {
        dp[rowOff + j] = up;
        bt[rowOff + j] = 2;
      } else {
        dp[rowOff + j] = left;
        bt[rowOff + j] = 3;
      }
    }
  }

  // Backtrack matched anchor pairs
  const anchoredTimes = new Array<number | null>(N).fill(null);
  const anchoredEnds = new Array<number | null>(N).fill(null);
  let matchedWords = 0;

  let i = N;
  let j = M;
  while (i > 0 && j > 0) {
    const dir = bt[i * stride + j];
    if (dir === 1) {
      const rw = allRefWords[i - 1];
      const aw = asrNorms[j - 1];
      const sim = tokenSimilarity(rw.norm, aw.norm, rw.phonetic, aw.phonetic);
      if (sim >= minMatchScore) {
        anchoredTimes[i - 1] = Math.max(0, rawAsrTokens[j - 1].start);
        anchoredEnds[i - 1] = Math.max(rawAsrTokens[j - 1].start + 0.05, rawAsrTokens[j - 1].end);
        matchedWords++;
      }
      i--;
      j--;
    } else if (dir === 2) {
      i--;
    } else {
      j--;
    }
  }

  // Linearly interpolate unmatched author words between nearest anchors
  const firstAnchorIdx = anchoredTimes.findIndex((t) => t !== null);
  const lastAnchorIdx = (() => {
    for (let k = N - 1; k >= 0; k--) {
      if (anchoredTimes[k] !== null) return k;
    }
    return -1;
  })();

  const wordTimes = new Array<number>(N).fill(0);
  const wordEndTimes = new Array<number>(N).fill(0);

  if (firstAnchorIdx === -1) {
    // No reliable phonetic anchors — spread evenly over ASR span
    const spanStart = rawAsrTokens[0].start;
    const spanEnd = Math.max(spanStart + 1, options.durationSeconds ?? rawAsrTokens[M - 1].end);
    const step = (spanEnd - spanStart) / Math.max(1, N);
    for (let k = 0; k < N; k++) {
      wordTimes[k] = spanStart + k * step;
      wordEndTimes[k] = wordTimes[k] + step * 0.9;
    }
  } else {
    // Copy exact anchors
    for (let k = 0; k < N; k++) {
      if (anchoredTimes[k] !== null) {
        wordTimes[k] = anchoredTimes[k]!;
        wordEndTimes[k] = anchoredEnds[k] ?? wordTimes[k] + 0.25;
      }
    }

    // Extrapolate leading unmatched words before first anchor
    const avgWordStep =
      lastAnchorIdx > firstAnchorIdx
        ? Math.max(
            0.16,
            Math.min(0.65, (wordTimes[lastAnchorIdx] - wordTimes[firstAnchorIdx]) / Math.max(1, lastAnchorIdx - firstAnchorIdx))
          )
        : 0.35;

    for (let k = firstAnchorIdx - 1; k >= 0; k--) {
      wordTimes[k] = Math.max(0, wordTimes[k + 1] - avgWordStep);
      wordEndTimes[k] = Math.max(wordTimes[k] + 0.08, wordTimes[k + 1]);
    }

    // Interpolate interior gaps
    let prevAnchor = firstAnchorIdx;
    for (let k = firstAnchorIdx + 1; k <= lastAnchorIdx; k++) {
      if (anchoredTimes[k] !== null) {
        const gapCount = k - prevAnchor;
        if (gapCount > 1) {
          const t0 = wordTimes[prevAnchor];
          const t1 = wordTimes[k];
          const dt = Math.max(0.05, t1 - t0) / gapCount;
          for (let g = 1; g < gapCount; g++) {
            wordTimes[prevAnchor + g] = t0 + dt * g;
            wordEndTimes[prevAnchor + g] = wordTimes[prevAnchor + g] + dt * 0.9;
          }
        }
        prevAnchor = k;
      }
    }

    // Extrapolate trailing unmatched words after last anchor
    const maxEnd = options.durationSeconds ?? rawAsrTokens[M - 1].end;
    const tailCount = N - 1 - lastAnchorIdx;
    const tailStep =
      tailCount > 0 && maxEnd > wordTimes[lastAnchorIdx]
        ? Math.max(0.16, Math.min(0.65, (maxEnd - wordTimes[lastAnchorIdx]) / (tailCount + 1)))
        : avgWordStep;

    for (let k = lastAnchorIdx + 1; k < N; k++) {
      wordTimes[k] = wordTimes[k - 1] + tailStep;
      wordEndTimes[k] = wordTimes[k] + tailStep * 0.85;
    }
  }

  // Enforce strict monotonicity and assemble SyncedLyricLine + EnhancedLrcToken arrays
  const lines: SyncedLyricLine[] = [];
  const instrumentalGaps: InstrumentalGap[] = [];
  let cursorWordIdx = 0;
  let prevLineEnd = 0;

  for (let lIdx = 0; lIdx < refLines.length; lIdx++) {
    const rl = refLines[lIdx];
    const wordCount = rl.words.length;
    const tokens: EnhancedLrcToken[] = [];

    for (let w = 0; w < wordCount; w++) {
      const idx = cursorWordIdx + w;
      const t = Number(Math.max(0, wordTimes[idx]).toFixed(2));
      const clampedT =
        tokens.length > 0 && t < tokens[tokens.length - 1].time
          ? tokens[tokens.length - 1].time
          : t;
      tokens.push({
        time: clampedT,
        rawTime: formatLrcTimestamp(clampedT),
        text: rl.words[w].raw
      });
    }

    const lineStart = tokens[0]?.time ?? 0;
    const lineEnd = Math.max(lineStart + 0.2, wordEndTimes[cursorWordIdx + wordCount - 1] ?? lineStart + 0.5);

    if (lIdx > 0 && lineStart - prevLineEnd >= minGapSec) {
      instrumentalGaps.push({
        afterLineIndex: lIdx - 1,
        startTime: Number(prevLineEnd.toFixed(2)),
        endTime: Number(lineStart.toFixed(2)),
        durationSec: Number((lineStart - prevLineEnd).toFixed(2))
      });
    }

    const enhancedText = buildEnhancedLineText(rl.originalText, tokens);
    lines.push({
      id: `aligned-${lIdx}-${Math.round(lineStart * 100)}`,
      time: lineStart,
      rawTime: formatLrcTimestamp(lineStart),
      text: rl.originalText,
      tokens,
      enhancedText
    });

    prevLineEnd = lineEnd;
    cursorWordIdx += wordCount;
  }

  const classicLrc = lines
    .map((line) => `[${formatLrcTimestamp(line.time)}] ${line.text}`)
    .join('\n');

  const enhancedLrc = lines
    .map((line) => `[${formatLrcTimestamp(line.time)}] ${line.enhancedText || line.text}`)
    .join('\n');

  return {
    lines,
    enhancedLrc,
    classicLrc,
    matchRate: N > 0 ? Number((matchedWords / N).toFixed(4)) : 0,
    matchedWords,
    totalWords: N,
    instrumentalGaps
  };
}
