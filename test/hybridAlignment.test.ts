import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  alignAiChordsToDspGrid,
  buildHybridAnchorPromptSummary,
  computeChromaNoveltyCurve,
  extractHybridDspPromptHints,
  formatSecondsToTimestamp,
  mergeHybridAnalysisResult,
  parseTimestampToSeconds,
  scoreChordAgainstChroma
} from '../src/lib/audio/hybridAlignment';

// Pitch classes: C=0, C#=1, D=2, D#=3, E=4, F=5, F#=6, G=7, G#=8, A=9, A#=10, B=11
function makeChroma(weights: Record<number, number>): number[] {
  const vec = new Array(12).fill(0.03);
  for (const [pc, val] of Object.entries(weights)) {
    vec[Number(pc)] = val;
  }
  return vec;
}

const CHROMA_AM = makeChroma({ 9: 1.0, 0: 0.86, 4: 0.78 });
const CHROMA_F = makeChroma({ 5: 1.0, 9: 0.86, 0: 0.78 });
const CHROMA_C = makeChroma({ 0: 1.0, 4: 0.86, 7: 0.78 });
const CHROMA_G = makeChroma({ 7: 1.0, 11: 0.86, 2: 0.78 });

describe('hybridAlignment (Paso 13)', () => {
  it('parses and formats timestamps accurately across mm:ss, fractional, and hh:mm:ss', () => {
    assert.equal(parseTimestampToSeconds('0:00'), 0);
    assert.equal(parseTimestampToSeconds('01:15'), 75);
    assert.equal(parseTimestampToSeconds('[02:05.50]'), 125.5);
    assert.equal(parseTimestampToSeconds('1:02:03'), 3723);
    assert.equal(parseTimestampToSeconds(42.3), 42.3);
    assert.equal(formatSecondsToTimestamp(0), '0:00');
    assert.equal(formatSecondsToTimestamp(75.9), '1:15');
  });

  it('computes harmonic novelty spikes on true chord transitions', () => {
    const windows = [
      { chroma: CHROMA_AM },
      { chroma: CHROMA_AM },
      { chroma: CHROMA_F },
      { chroma: CHROMA_F },
      { chroma: CHROMA_G }
    ];
    const novelty = computeChromaNoveltyCurve(windows);
    assert.equal(novelty.length, 5);
    assert.ok(novelty[2] > novelty[1], `expected spike at Am->F (${novelty[2]} vs ${novelty[1]})`);
    assert.ok(novelty[4] > novelty[3], `expected spike at F->G (${novelty[4]} vs ${novelty[3]})`);
  });

  it('snaps coarse drifted Gemini timestamps onto exact local downbeats matching HPCP chroma', () => {
    // 16 beats at 120 BPM (0.5s/beat), 4/4 bars starting at 0.0, 2.0, 4.0, 6.0
    const beats = Array.from({ length: 16 }, (_, i) => Number((i * 0.5).toFixed(3)));
    const downbeats = [0, 2, 4, 6];
    const beatWindows = beats.map((t, idx) => {
      const chroma = idx < 4 ? CHROMA_AM : idx < 8 ? CHROMA_F : idx < 12 ? CHROMA_C : CHROMA_G;
      return { startTime: t, endTime: t + 0.5, chroma };
    });

    // Simulate coarse Gemini timestamps shifted by -0.6s, +0.9s, -0.8s, +0.7s
    const aiChords = [
      { timestamp: '0:00', chord: 'Am7', section: 'Estrofa' },
      { timestamp: '0:02.9', chord: 'Fmaj7' },
      { timestamp: '0:03.2', chord: 'C' },
      { timestamp: '0:06.7', chord: 'G/B' }
    ];

    const res = alignAiChordsToDspGrid({
      aiChords,
      beats,
      downbeats,
      beatWindows,
      durationSeconds: 8.0
    });

    assert.equal(res.stats.usedDtw, true);
    assert.equal(res.chords.length, 4);
    assert.equal(res.chords[0].startTime, 0);
    assert.equal(res.chords[1].startTime, 2);
    assert.equal(res.chords[2].startTime, 4);
    assert.equal(res.chords[3].startTime, 6);
    assert.equal(res.chords[0].chord, 'Am7');
    assert.equal(res.chords[1].chord, 'Fmaj7');
    assert.equal(res.chords[3].chord, 'G/B');
    assert.ok(res.stats.downbeatSnapRatio >= 0.99, `expected 100% downbeat snap, got ${res.stats.downbeatSnapRatio}`);
    assert.ok(res.stats.meanShiftSec > 0.3, 'expected non-zero correction of drifted AI timestamps');
    assert.ok(res.chords.every((c) => (c.candidates?.length ?? 0) >= 1), 'expected Top-K candidates');
  });

  it('keeps alignment strictly monotonic and preserves all unique chords even when clustered', () => {
    const beats = Array.from({ length: 12 }, (_, i) => Number((i * 0.5).toFixed(3)));
    const beatWindows = beats.map((t, idx) => ({
      startTime: t,
      endTime: t + 0.5,
      chroma: idx < 4 ? CHROMA_AM : idx < 8 ? CHROMA_C : CHROMA_G
    }));

    const res = alignAiChordsToDspGrid({
      aiChords: [
        { timestamp: '0:02', chord: 'Am' },
        { timestamp: '0:02', chord: 'C' },
        { timestamp: '0:02', chord: 'G' }
      ],
      beats,
      beatWindows,
      durationSeconds: 6.0
    });

    assert.equal(res.chords.length, 3);
    assert.ok(res.chords[0].startTime < res.chords[1].startTime);
    assert.ok(res.chords[1].startTime < res.chords[2].startTime);
  });

  it('merges Gemini semantic data with local DSP rhythm, tuning, sections, and Top-3 candidates', () => {
    const beats = [0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5];
    const downbeats = [0, 2.0];
    const beatWindows = beats.map((t, i) => ({
      startTime: t,
      endTime: t + 0.5,
      chroma: i < 4 ? CHROMA_AM : CHROMA_F
    }));

    const dspChords = [
      { startTime: 0, endTime: 2, chord: 'Am', confidence: 0.82, lowestMidi: 45, inversion: 'root' as const },
      { startTime: 2, endTime: 4, chord: 'F', confidence: 0.79, lowestMidi: 41, inversion: 'root' as const }
    ];

    const aiResult = {
      tempo: 118,
      key: 'Am',
      scale: 'Menor natural',
      timeSignature: '4/4',
      tuning: 'Estándar (EADGBE)',
      durationSeconds: 4,
      chordProgression: 'Am7 - Fmaj7',
      chords: [
        { timestamp: '0:00', chord: 'Am7', section: 'Intro' },
        { timestamp: '0:02.6', chord: 'Fmaj7' }
      ],
      musicalNotes: 'Arpegio suave acústico.',
      suggestedLyricsChords: '[Am7] Verso... [Fmaj7] sigue',
      source: 'gemini_ai' as const
    };

    const { merged, stats } = mergeHybridAnalysisResult(aiResult, {
      tempo: 120,
      timeSignature: '4/4',
      referenceA4Hz: 441.5,
      detuningCents: 6,
      beats,
      downbeats,
      beatWindows,
      dspChords,
      durationSeconds: 4
    });

    assert.equal(merged.source, 'hybrid_ai_dsp');
    assert.equal(merged.pipelineTag, 'Hybrid Gemini+DSP DTW');
    assert.equal(merged.tempo, 120);
    assert.equal(merged.referenceA4Hz, 441.5);
    assert.equal(merged.suggestedLyricsChords, '[Am7] Verso... [Fmaj7] sigue');
    assert.equal(merged.chords[0].chord, 'Am7');
    assert.equal(merged.chords[0].lowestMidi, 45);
    assert.equal(merged.chords[1].startTime, 2);
    assert.equal(stats.dspAgreementRatio, 1);
    assert.ok(merged.musicalNotes?.includes('Fusión híbrida IA+DSP'));
  });

  it('gracefully falls back when no beat grid is provided and builds compact prompt hints', () => {
    const fallback = alignAiChordsToDspGrid({
      aiChords: [
        { timestamp: '0:00', chord: 'C' },
        { timestamp: '0:04', chord: 'G' }
      ],
      durationSeconds: 8
    });
    assert.equal(fallback.stats.usedDtw, false);
    assert.equal(fallback.chords.length, 2);
    assert.equal(fallback.chords[1].startTime, 4);

    assert.ok(scoreChordAgainstChroma('Am', CHROMA_AM) > scoreChordAgainstChroma('G', CHROMA_AM));

    const hints = extractHybridDspPromptHints({
      tempo: 96.4,
      timeSignature: '6/8',
      key: 'Em',
      scale: 'Menor',
      durationSeconds: 185.2,
      downbeats: [0, 2, 4, 6],
      sections: [
        { id: 's0', type: 'Intro', label: 'Intro', startTime: 0, endTime: 12, confidence: 0.9, avgRms: 0.4 }
      ]
    });
    assert.ok(hints);
    assert.equal(hints?.tempo, 96);
    assert.equal(hints?.barCount, 4);
    assert.equal(hints?.downbeatIntervalSec, 2);
    const promptBlock = buildHybridAnchorPromptSummary(hints);
    assert.ok(promptBlock.includes('96 BPM'));
    assert.ok(promptBlock.includes('6/8'));
    assert.ok(promptBlock.includes('Intro [0:00–0:12]'));
  });
});
