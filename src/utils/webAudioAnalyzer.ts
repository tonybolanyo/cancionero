/**
 * Web Audio API Client-Side Musical Analyzer
 * Detects Tempo (BPM), Key (Tonalidad), and Scale (Escala) directly in the browser
 * using Essentia.js WASM (HPCP + KeyExtractor) and unified Chromagram DSP.
 * Completely client-side: 0 API keys required, works offline and on GitHub Pages!
 */

import { analyzeTempo, arbitrateTempoBpm } from '../lib/audio/tempo';
import { CURRENT_ANALYSIS_SCHEMA_VERSION, DEFAULT_PIPELINE_TAG } from '../lib/audio/analysisMerge';
import { decodeAudioArrayBufferWithFallback } from '../lib/audio/aiffDecoder';
import {
  ChordSegment,
  detectChordsFromChromagram,
  defaultChordRecognizer,
  getCleanChordSequence
} from '../lib/audio/chords';
import {
  computeBeatSynchronousChromagrams,
  computeWindowedChromagrams,
  WindowedChroma
} from '../lib/audio/chroma';
import { extractMonoChannelData } from '../lib/audio/bufferUtils';
import { detectLeadingSilenceSeconds } from '../lib/audio/takeSync';
import { MusicalSection } from '../lib/audio/structure';
import { analyzeStructureWithWorker } from '../lib/audio/structureWorkerClient';
import {
  detectSuggestedCapoFret,
  estimateDetuningCents,
  inferGuitarTuning
} from '../lib/audio/tuning';
import { suggestOptimalCapo } from '../lib/music/chordDiagrams';
import { analyzeBeatsAndOnsets } from '../lib/audio/onsets';
import { estimateMeter, getMeterDescription } from '../lib/audio/meter';
import {
  averageWindowedChroma,
  detectKey,
  detectKeyFromChroma,
  detectKeyFromWindowedChroma,
  getDiatonicChords
} from '../lib/audio/keyDetection';
import { analyzeKeyWithEssentia, KeyAnalysis } from '../lib/audio/keyAnalysis';
import type { ExtractedRhythmAnalysis } from '../lib/audio/rhythmPatternExtractor';

export { detectKey, detectKeyFromChroma, detectKeyFromWindowedChroma, getDiatonicChords };

export interface DetectedChord {
  timestamp: string;
  seconds?: number;
  startTime?: number;
  endTime?: number;
  chord: string;
  section?: string;
  confidence?: number;
  strength?: number;
  lowestMidi?: number;
  centroidMidi?: number;
  suggestedBaseFret?: number;
  inversion?: 'root' | '1st' | '2nd' | '3rd' | 'slash';
  candidates?: Array<{ chord: string; score: number }>;
}

export interface AudioAnalysisResult {
  tempo: number;
  tempoConfidence?: number;
  tempoOffset?: number;
  leadingSilenceSec?: number;
  rawTempo?: number;
  alternativeTempos?: number[];
  beats?: number[];
  downbeats?: number[];
  schemaVersion?: number;
  pipelineTag?: string;
  key: string;
  scale: string;
  keyConfidence?: number;
  chroma?: number[];
  timeSignature: string;
  tuning?: string;
  detuningCents?: number;
  referenceA4Hz?: number;
  suggestedCapoFret?: number;
  suggestedCapoKey?: string;
  durationSeconds: number;
  chordProgression: string;
  chords: DetectedChord[];
  sections?: MusicalSection[];
  musicalNotes?: string;
  suggestedLyricsChords?: string;
  alignmentStats?: {
    alignedCount: number;
    meanShiftSec: number;
    maxShiftSec: number;
    downbeatSnapRatio: number;
    dspAgreementRatio: number;
    usedDtw: boolean;
  };
  rhythmAnalysis?: ExtractedRhythmAnalysis;
  source: 'gemini_ai' | 'client_dsp' | 'hybrid_ai_dsp';
}

/**
 * Detects BPM (Tempo) using energy envelope autocorrelation
 */
function detectBPM(audioBuffer: AudioBuffer): { bpm: number; confidence: number } {
  const sampleRate = audioBuffer.sampleRate;
  const channelData = audioBuffer.getChannelData(0);

  // Downsample to ~2205 Hz for fast tempo analysis
  const downsampleRatio = Math.max(1, Math.floor(sampleRate / 2205));
  const downsampledLength = Math.floor(channelData.length / downsampleRatio);
  const downsampledRate = sampleRate / downsampleRatio;
  const downsampled = new Float32Array(downsampledLength);

  for (let i = 0; i < downsampledLength; i++) {
    downsampled[i] = channelData[i * downsampleRatio];
  }

  // Calculate local energy envelope in 20ms frames
  const frameSize = Math.floor(downsampledRate * 0.02);
  const numFrames = Math.floor(downsampledLength / frameSize);
  const energy = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    let sum = 0;
    const start = f * frameSize;
    for (let i = 0; i < frameSize; i++) {
      const val = downsampled[start + i];
      sum += val * val;
    }
    energy[f] = Math.sqrt(sum / frameSize);
  }

  // First-order difference of energy (onsets)
  const onsets = new Float32Array(numFrames);
  for (let i = 1; i < numFrames; i++) {
    const diff = energy[i] - energy[i - 1];
    onsets[i] = diff > 0 ? diff : 0;
  }

  // Autocorrelation over BPM range 60 to 180
  const minBpm = 60;
  const maxBpm = 180;
  const framesPerSec = downsampledRate / frameSize;

  const minLag = Math.floor((60 / maxBpm) * framesPerSec);
  const maxLag = Math.ceil((60 / minBpm) * framesPerSec);

  let bestLag = minLag;
  let maxCorr = -Infinity;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    const count = numFrames - lag;
    if (count <= 0) break;

    for (let i = 0; i < count; i++) {
      corr += onsets[i] * onsets[i + lag];
    }
    corr /= count;

    if (corr > maxCorr) {
      maxCorr = corr;
      bestLag = lag;
    }
  }

  let rawBpm = Math.round((60 * framesPerSec) / bestLag);

  // Sanity normalize into typical songwriting range (70 - 150 BPM)
  if (rawBpm < 65) rawBpm *= 2;
  if (rawBpm > 170) rawBpm = Math.round(rawBpm / 2);

  return {
    bpm: Math.min(220, Math.max(50, rawBpm)),
    confidence: Math.min(0.95, Math.max(0.6, maxCorr > 0 ? 0.85 : 0.7))
  };
}

function formatEssentiaKey(rawKey: string, scale: 'major' | 'minor'): string {
  const trimmed = (rawKey || 'A').trim();
  if (scale === 'minor') {
    return trimmed.endsWith('m') ? trimmed : `${trimmed}m`;
  }
  return trimmed.replace(/m$/, '');
}

/**
 * Runs the unified client-side DSP analysis pipeline on a decoded AudioBuffer.
 */
export async function analyzeAudioBufferWithWebAudio(
  audioBuffer: AudioBuffer,
  options?: { tuningHint?: string }
): Promise<AudioAnalysisResult> {
  let bpm: number;
  let confidence: number;
  let tempoOffset = 0;
  let rawTempo: number | undefined;

  try {
    const tempoRes = await analyzeTempo(audioBuffer, { minTempo: 60, maxTempo: 180 });
    bpm = tempoRes.bpm;
    tempoOffset = tempoRes.offset;
    rawTempo = tempoRes.tempo;
    confidence = 0.95;
  } catch {
    // Fallback to internal autocorrelation if beat detector encounters difficulties
    const dspBpm = detectBPM(audioBuffer);
    bpm = dspBpm.bpm;
    confidence = dspBpm.confidence;
  }

  const duration = Math.round(audioBuffer.duration);
  const channelData = extractMonoChannelData(audioBuffer);
  const leadingSilenceSec = detectLeadingSilenceSeconds(channelData, audioBuffer.sampleRate);
  if (tempoOffset < leadingSilenceSec) {
    tempoOffset = leadingSilenceSec;
  }

  // Estimate beat & onset grid early so tempo arbitration, Essentia chord alignment, and meter share the same grid
  let detectedBeats: number[] = [];
  let detectedOnsets: number[] = [];
  let beatTempo: number | undefined;
  try {
    const beatRes = await analyzeBeatsAndOnsets(audioBuffer, { minBpm: 60, maxBpm: 180 });
    detectedBeats = beatRes.beats;
    detectedOnsets = beatRes.onsets;
    if (beatRes.tempo > 0) beatTempo = beatRes.tempo;
  } catch {
    const interval = 60 / Math.max(40, bpm);
    const startT = Math.max(0, tempoOffset);
    for (let t = startT; t < audioBuffer.duration; t += interval) {
      detectedBeats.push(t);
    }
  }

  // Reconcile primary (tempo.ts) and secondary (onsets.ts) BPM across {0.5x, 1x, 2x} octave candidates
  const tempoArbitration = arbitrateTempoBpm({
    primaryBpm: bpm,
    secondaryBpm: beatTempo,
    onsets: detectedOnsets,
    beats: detectedBeats,
    minBpm: 55,
    maxBpm: 175
  });
  bpm = tempoArbitration.bpm;
  confidence = Math.max(confidence * 0.7 + tempoArbitration.confidence * 0.3, tempoArbitration.confidence);
  const alternativeTempos = tempoArbitration.alternativeTempos;

  // Initial meter / downbeat estimation before chord decoding so Viterbi aligns to musical bars
  let preMeter: ReturnType<typeof estimateMeter> | null = null;
  if (detectedBeats.length >= 4) {
    try {
      preMeter = estimateMeter({
        beats: detectedBeats,
        onsets: detectedOnsets,
        channelData,
        sampleRate: audioBuffer.sampleRate,
        bpm
      });
    } catch {
      preMeter = null;
    }
  }

  // Unified Key + HPCP Chromagram + Chord Detection via Essentia.js WASM (with chromagram fallback)
  let essentiaResult: KeyAnalysis | null = null;
  try {
    essentiaResult = await analyzeKeyWithEssentia(audioBuffer, detectedBeats, {
      tempo: bpm,
      downbeats: preMeter?.downbeats,
      meter: preMeter?.meter
    });
  } catch (essentiaErr) {
    console.warn('Essentia key/HPCP analysis unavailable, using Goertzel chromagram fallback:', essentiaErr);
  }

  let detuningCents = essentiaResult?.detuningCents;
  let calibratedA4 = essentiaResult?.referenceA4Hz;

  if (detuningCents === undefined || calibratedA4 === undefined) {
    const detuning = estimateDetuningCents(channelData, audioBuffer.sampleRate);
    detuningCents = detuning.cents;
    calibratedA4 = detuning.confidence >= 0.35 ? detuning.referenceA4Hz : 440;
  }

  // Compute triple-band windowed chromagrams (needed for SSM structure & chord fallback)
  const windowedChroma: WindowedChroma[] = computeWindowedChromagrams(channelData, audioBuffer.sampleRate, {
    windowDurationSec: 1.5,
    hopDurationSec: 0.75,
    dualBand: true,
    tripleBand: true,
    referenceA4Hz: calibratedA4,
    suppressOnsets: true,
    onsetSilenceWindowMs: 80
  });

  let key: string;
  let scale: string;
  let harmonicChords: string[];
  let keyConfidence: number;
  let chroma: number[];
  let usedEssentiaKey = false;

  if (essentiaResult && essentiaResult.key) {
    key = formatEssentiaKey(essentiaResult.key, essentiaResult.scale);
    scale = essentiaResult.scale === 'minor' ? 'Menor' : 'Mayor';
    harmonicChords = getDiatonicChords(key, scale);
    keyConfidence = essentiaResult.confidence ?? 0.75;
    chroma = Array.isArray(essentiaResult.chroma) && essentiaResult.chroma.length === 12
      ? essentiaResult.chroma
      : averageWindowedChroma(windowedChroma);
    usedEssentiaKey = essentiaResult.algorithm.toLowerCase().includes('essentia');
  } else {
    const chromaKey = detectKeyFromWindowedChroma(windowedChroma);
    key = chromaKey.key;
    scale = chromaKey.scale;
    harmonicChords = chromaKey.harmonicChords;
    keyConfidence = 0.75;
    chroma = averageWindowedChroma(windowedChroma);
  }

  // Reuse Essentia TonalExtractor+Viterbi chords when available, otherwise decode from beat-sync/windowed chroma
  const chordInputWindows =
    essentiaResult?.chords && essentiaResult.chords.length > 0
      ? null
      : detectedBeats.length >= 4
        ? computeBeatSynchronousChromagrams(channelData, audioBuffer.sampleRate, detectedBeats, {
            downbeats: preMeter?.downbeats,
            referenceA4Hz: calibratedA4,
            suppressOnsets: true,
            onsetSilenceWindowMs: 70
          })
        : windowedChroma;

  const dspSegments: ChordSegment[] =
    essentiaResult?.chords && essentiaResult.chords.length > 0
      ? essentiaResult.chords
      : detectChordsFromChromagram(
          chordInputWindows || windowedChroma,
          defaultChordRecognizer,
          detectedBeats,
          {
            keyContext: {
              key,
              scale: scale === 'Menor' ? 'minor' : 'major',
              confidence: keyConfidence
            },
            detectedTempo: bpm,
            downbeats: preMeter?.downbeats,
            meter: preMeter?.meter
          }
        );

  // Detect real musical structure (Intro / Estrofa / Estribillo / Puente / Instrumental / Outro)
  // using a Self-Similarity Matrix (Chroma + RMS) inside a Web Worker
  let detectedSections: MusicalSection[] = [];
  try {
    const structureRes = await analyzeStructureWithWorker({
      windowedChroma,
      options: {
        beats: detectedBeats,
        chords: dspSegments,
        duration: audioBuffer.duration
      }
    });
    detectedSections = structureRes.sections;
  } catch (structErr) {
    console.warn('SSM structure analysis warning:', structErr);
  }

  const formatTimestamp = (sec: number) => {
    const whole = Math.max(0, Math.floor(sec));
    const mins = Math.floor(whole / 60);
    const remSec = whole % 60;
    return `${mins}:${remSec < 10 ? '0' : ''}${remSec}`;
  };

  const assignedSectionIds = new Set<string>();
  const findSectionStartForTime = (t: number): string | undefined => {
    const match = detectedSections.find(s => t >= s.startTime - 0.05 && t < s.endTime);
    if (match && !assignedSectionIds.has(match.id)) {
      assignedSectionIds.add(match.id);
      return match.label;
    }
    return undefined;
  };

  const chordTimeline: DetectedChord[] = [];
  if (dspSegments.length > 0) {
    dspSegments.forEach((seg) => {
      const sec = Number(seg.startTime.toFixed(1));
      const section = findSectionStartForTime(seg.startTime);
      chordTimeline.push({
        timestamp: formatTimestamp(seg.startTime),
        seconds: sec,
        chord: seg.chord,
        section,
        ...(seg.confidence !== undefined ? { confidence: seg.confidence } : {}),
        ...(seg.lowestMidi !== undefined ? { lowestMidi: seg.lowestMidi } : {}),
        ...(seg.centroidMidi !== undefined ? { centroidMidi: seg.centroidMidi } : {}),
        ...(seg.suggestedBaseFret !== undefined ? { suggestedBaseFret: seg.suggestedBaseFret } : {}),
        ...(seg.inversion !== undefined ? { inversion: seg.inversion } : {})
      });
    });
  } else {
    const fallbackProg = harmonicChords.slice(0, 4);
    const intervalSec = Math.max(4, Math.round(duration / 8));
    for (let i = 0; i < Math.min(8, Math.floor(duration / intervalSec)); i++) {
      const sec = i * intervalSec;
      const chord = fallbackProg[i % fallbackProg.length];
      const section = findSectionStartForTime(sec);
      chordTimeline.push({ timestamp: formatTimestamp(sec), seconds: sec, chord, section });
    }
  }

  const cleanSeq = getCleanChordSequence(chordTimeline.map(c => c.chord));
  const mainProg = (cleanSeq.length > 0 ? cleanSeq : harmonicChords).slice(0, 8);
  const progressionStr = mainProg.slice(0, 6).join(' - ');

  // Build suggested lyrics skeleton directly from real detected SSM sections
  const suggestedLyricsBlocks: string[] = [];
  if (detectedSections.length > 0) {
    for (const sec of detectedSections) {
      const secChords = getCleanChordSequence(
        dspSegments.filter(c => c.endTime > sec.startTime && c.startTime < sec.endTime)
      );
      const chordLine = (secChords.length > 0 ? secChords : mainProg.slice(0, 4))
        .slice(0, 4)
        .map(c => `[${c}]`)
        .join('  ');

      if (sec.type === 'Intro' || sec.type === 'Instrumental' || sec.type === 'Outro') {
        suggestedLyricsBlocks.push(`## ${sec.label}\n${chordLine} (${sec.type === 'Intro' ? 'Introducción instrumental' : sec.type === 'Outro' ? 'Cierre instrumental' : 'Parte instrumental'})`);
      } else {
        const c0 = secChords[0] || mainProg[0] || 'Am';
        const c1 = secChords[1] || mainProg[1] || c0;
        const line1 = sec.type === 'Estribillo'
          ? `[${c0}] El estribillo asciende aquí`
          : sec.type === 'Puente'
          ? `[${c0}] Puente de transición armónica`
          : `[${c0}] Primer verso de la maqueta...`;
        const line2 = `[${c1}] Continuación melódica`;
        suggestedLyricsBlocks.push(`## ${sec.label}\n${line1}\n${line2}`);
      }
    }
  } else {
    suggestedLyricsBlocks.push(
      `## Estrofa\n[${mainProg[0] || 'Am'}] Primer verso de la maqueta...\n[${mainProg[1] || 'C'}] Segundo verso con melodía\n\n## Estribillo\n[${mainProg[2] || 'G'}] El estribillo asciende aquí\n[${mainProg[3] || 'F'}] Resolviendo en cadencia`
    );
  }

  // Estimate musical meter (supports 2/4, 3/4, 4/4, 5/4, 7/4, 5/8, 6/8, 7/8, 9/8, 12/8)
  let detectedTimeSignature = '4/4';
  let meterGrouping: string | undefined;
  try {
    if (detectedBeats.length >= 4) {
      const meterRes = estimateMeter({
        beats: detectedBeats,
        onsets: detectedOnsets,
        channelData,
        sampleRate: audioBuffer.sampleRate,
        bpm,
        chords: dspSegments
      });
      detectedTimeSignature = meterRes.meter;
      meterGrouping = meterRes.grouping;
    }
  } catch (meterErr) {
    console.warn('DSP meter estimation warning:', meterErr);
  }

  // Infer alternate tuning (Drop D, Eb, or author tuningHint) from low bass pitch distribution
  const lowestMidis = [
    ...dspSegments.map(s => s.lowestMidi).filter((m): m is number => typeof m === 'number'),
    ...windowedChroma.map(w => w.lowestMidi).filter((m): m is number => typeof m === 'number')
  ];
  const bassFrequenciesHz = windowedChroma
    .map(w => w.bassEstimate?.lowestFrequencyHz)
    .filter((f): f is number => typeof f === 'number' && f > 0);
  const tuningInference = inferGuitarTuning({
    lowestMidis,
    bassFrequenciesHz,
    referenceA4Hz: calibratedA4,
    tuningHint: options?.tuningHint
  });

  // Suggest optimal capo fret (1..5) when p5 lowest MIDI >= F2 (41) and open-chord ratio > 75%
  const capoSuggestion = detectSuggestedCapoFret({
    chords: chordTimeline.map(c => c.chord),
    key,
    lowestMidis,
    suggestCapoFn: suggestOptimalCapo
  });

  const structureSummary = detectedSections.length > 0
    ? ` Estructura detectada (SSM): ${detectedSections.map(s => s.label).join(' → ')}.`
    : '';

  const tuningNote = Math.abs(detuningCents) >= 6
    ? ` Desviación de afinación: ${detuningCents > 0 ? '+' : ''}${detuningCents} cents (A4≈${calibratedA4} Hz).`
    : '';
  const inferredTuningNote = tuningInference.inferred
    ? ` Afinación inferida: ${tuningInference.tuning}.`
    : '';
  const capoNote = capoSuggestion
    ? ` Cejilla sugerida: traste ${capoSuggestion.suggestedCapoFret} (tocar en ${capoSuggestion.playedKey}, ${Math.round(capoSuggestion.openChordRatio * 100)}% acordes abiertos).`
    : '';

  const meterNote = `${detectedTimeSignature}${meterGrouping && !['2', '3', '4'].includes(meterGrouping) ? ` (${meterGrouping})` : ''} — ${getMeterDescription(detectedTimeSignature)}`;
  const dspEngineLabel = usedEssentiaKey
    ? 'Essentia HPCP + Viterbi + doble banda'
    : 'Cromagrama + Viterbi + doble banda';

  const tempoAltNote = alternativeTempos.length > 0
    ? ` (alternativas: ${alternativeTempos.slice(0, 2).join('/')} BPM)`
    : '';

  return {
    schemaVersion: CURRENT_ANALYSIS_SCHEMA_VERSION,
    pipelineTag: DEFAULT_PIPELINE_TAG,
    tempo: bpm,
    tempoConfidence: Number(confidence.toFixed(2)),
    tempoOffset,
    ...(leadingSilenceSec > 0 ? { leadingSilenceSec } : {}),
    rawTempo,
    alternativeTempos: alternativeTempos.length > 0 ? alternativeTempos : undefined,
    beats: detectedBeats.length > 0 ? detectedBeats.map(b => Number(b.toFixed(3))) : undefined,
    downbeats: preMeter?.downbeats && preMeter.downbeats.length > 0
      ? preMeter.downbeats.map(d => Number(d.toFixed(3)))
      : undefined,
    key,
    scale,
    keyConfidence,
    chroma,
    timeSignature: detectedTimeSignature,
    tuning: tuningInference.tuning,
    detuningCents,
    referenceA4Hz: calibratedA4,
    ...(capoSuggestion
      ? {
          suggestedCapoFret: capoSuggestion.suggestedCapoFret,
          suggestedCapoKey: capoSuggestion.playedKey
        }
      : {}),
    durationSeconds: duration,
    chordProgression: progressionStr,
    chords: chordTimeline,
    sections: detectedSections.length > 0 ? detectedSections : undefined,
    musicalNotes: `Análisis de audio procesado por DSP local (${dspEngineLabel}). Tonalidad detectada ${key} (${scale}), compás ${meterNote}, pulso rítmico estimado en ${bpm} BPM${tempoAltNote} (offset 1er beat: ${tempoOffset.toFixed(3)}s${leadingSilenceSec >= 0.15 ? `, silencio inicial: ${leadingSilenceSec.toFixed(2)}s` : ''}). Progresión tonal detectada: ${progressionStr}.${inferredTuningNote}${tuningNote}${capoNote}${structureSummary}`,
    suggestedLyricsChords: suggestedLyricsBlocks.join('\n\n'),
    source: 'client_dsp'
  };
}

/**
 * Full client-side audio analysis using Web Audio API
 */
export async function analyzeAudioWithWebAudio(
  file: File,
  options?: { tuningHint?: string }
): Promise<AudioAnalysisResult> {
  const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioContextClass) {
    throw new Error('Tu navegador no soporta la API Web Audio para análisis local.');
  }

  const audioContext = new AudioContextClass();

  try {
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await decodeAudioArrayBufferWithFallback(audioContext, arrayBuffer);
    return await analyzeAudioBufferWithWebAudio(audioBuffer, options);
  } finally {
    if (audioContext.state !== 'closed') {
      await audioContext.close();
    }
  }
}
