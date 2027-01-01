import React, { useState, useRef, useEffect, useMemo } from 'react';
import { AudioAnalysisResult } from '../utils/webAudioAnalyzer';
import { AudioAnalysisService } from '../services/audioAnalysisService';
import { SavedAudioAnalysis } from '../types/song';
import {
  TempoAnalysis,
  analyzeTempo,
  arbitrateTempoBpm,
  computeLocalTempoCurve,
  computeSectionTempoCurve,
  decodeAudioBuffer,
  type TempoCurveAnalysis
} from '../lib/audio/tempo';
import type { BeatElasticityPreset } from '../lib/audio/elasticBeatTracker';
import { buildVersionedAudioAnalysis } from '../lib/audio/analysisMerge';
import { detectLeadingSilenceSeconds } from '../lib/audio/takeSync';
import { BeatAnalysis, analyzeBeatsAndOnsets } from '../lib/audio/onsets';
import { extractMonoChannelData } from '../lib/audio/bufferUtils';
import { computeBeatSynchronousChromagrams, computeWindowedChromagrams } from '../lib/audio/chroma';
import type { HybridDspAnchorContext } from '../lib/audio/hybridAlignment';
import {
  applyVocalActivityToSections,
  computeVocalActivityFromStem,
  routeAnalysisByStems,
  type StemBuffers
} from '../lib/audio/stemRouter';
import { createAudioBufferFromMono } from '../lib/audio/stemStorage';
import { useKeyAnalysis } from './useKeyAnalysis';
import { ChordSegment, exportChordsToJSON, exportChordsToCSV, downloadChordExport } from '../lib/audio/chords';
import {
  isNeuralChordModelCached,
  runNeuralChordOnnxInference
} from '../lib/audio/neuralChordEngine';
import {
  decodeNeuralProbsWithFunctionalViterbi,
  type NeuralChordFrameProb
} from '../lib/audio/neuralChordAdapter';
import {
  loadCalibrationProfile,
  type Btc170CalibrationParams
} from '../lib/audio/calibrationConfig';
import type { FunctionalKeyContext } from '../lib/music/functionalTransitions';
import { PitchShiftPlayer, AudioEqMode } from '../lib/audio/pitchShiftPlayer';
import { AccidentalPreference, respellChord, isValidPlayableAudioUrl } from '../utils/markdownParser';
import {
  MAX_AUDIO_FILE_BYTES,
  SUPPORTED_AUDIO_SHORT_LABEL,
  isSupportedAudioFile
} from '../lib/audio/audioFormats';
import { createPlayableAudioObjectUrl } from '../lib/audio/aiffDecoder';
import {
  MeterAnalysis,
  estimateMeter,
  recalculateDownbeats,
  TimeSignature,
  computeMedianBeatInterval
} from '../lib/audio/meter';
import type { MusicalSection, MusicalSectionType, StructureAnalysisResult } from '../lib/audio/structure';
import {
  mergeChordWithNeighbor,
  moveChordBoundary,
  moveSectionBoundary,
  renameChordSegment,
  renameSectionSegment,
  splitChordSegment
} from '../lib/audio/timelineEditor';
import { analyzeStructureWithWorker } from '../lib/audio/structureWorkerClient';
import {
  buildTimedChordEventsFromSegments,
  exportChordsToMidiBytes,
  downloadMidiFile
} from '../lib/music/midiExporter';
import {
  extractRhythmFromAudioBuffer,
  type ExtractedRhythmAnalysis
} from '../lib/audio/rhythmPatternExtractor';

export const CHROMATIC_NOTES_SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const CHROMATIC_NOTES_FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export type AnalyzerTab = 'chords' | 'rhythm' | 'advanced' | 'calibration';

export function formatAnalyzerClock(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export interface UseAudioAnalyzerWorkflowParams {
  onApplyDetection: (data: {
    tempo: number;
    key: string;
    timeSignature: string;
    tuning?: string;
    audioUrl?: string;
    chordProgression?: string;
    suggestedLyricsChords?: string;
    tempoOffset?: number;
    chords?: ChordSegment[];
    audioAnalysis?: SavedAudioAnalysis;
  }) => void;
  savedAudioAnalysis?: SavedAudioAnalysis;
  currentKey?: string;
  currentTempo?: string;
  currentTuning?: string;
  currentAudioUrl?: string;
  onAudioFileSelected?: (file: File) => void;
  externalAudioFile?: File | null;
  activeTakeId?: string;
  lyrics?: string;
  lrc?: string;
  embedded?: boolean;
}

export function useAudioAnalyzerWorkflow({
  onApplyDetection,
  savedAudioAnalysis,
  currentKey,
  currentTempo,
  currentTuning,
  currentAudioUrl,
  onAudioFileSelected,
  externalAudioFile,
  activeTakeId,
  lyrics,
  lrc,
  embedded = false
}: UseAudioAnalyzerWorkflowParams) {
  const [file, setFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState<string>(currentAudioUrl || '');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [progressMessage, setProgressMessage] = useState<string>('');
  const [analysisResult, setAnalysisResult] = useState<AudioAnalysisResult | null>(null);
  const [applied, setApplied] = useState<boolean>(false);
  const [appliedTempo, setAppliedTempo] = useState<boolean>(false);
  const [appliedKey, setAppliedKey] = useState<boolean>(false);
  const [appliedMeter, setAppliedMeter] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AnalyzerTab>('chords');
  const [showExportMenu, setShowExportMenu] = useState<boolean>(false);
  const [showChromaChart, setShowChromaChart] = useState<boolean>(false);
  const [isTimelineVisible, setIsTimelineVisible] = useState<boolean>(true);
  const [followActiveChord, setFollowActiveChord] = useState<boolean>(true);
  const [activeKpiEditor, setActiveKpiEditor] = useState<'key' | 'meter' | null>(null);
  const [manualKeyOverride, setManualKeyOverride] = useState<string | null>(null);
  const [beatElasticity, setBeatElasticity] = useState<BeatElasticityPreset>(
    savedAudioAnalysis?.beatElasticity ?? 'balanced'
  );
  const [chordOverrides, setChordOverrides] = useState<
    Record<string, { chord?: string; locked?: boolean; editedByUser?: boolean }>
  >({});
  const [editedChords, setEditedChords] = useState<ChordSegment[] | null>(null);
  const [editedSections, setEditedSections] = useState<MusicalSection[] | null>(null);
  const [timelineUndoStack, setTimelineUndoStack] = useState<
    Array<{ chords: ChordSegment[] | null; sections: MusicalSection[] | null }>
  >([]);

  const exportMenuRef = useRef<HTMLDivElement>(null);
  const timelineContainerRef = useRef<HTMLDivElement>(null);
  const chordButtonRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playerRef = useRef<PitchShiftPlayer | null>(null);
  const ownedObjectUrlRef = useRef<string | null>(null);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const lastHarmonyStemRef = useRef<{
    mono: Float32Array;
    sampleRate: number;
    label: string;
  } | null>(null);
  const lastNeuralResultRef = useRef<{
    frames: NeuralChordFrameProb[];
    vocabulary: string[];
    durationSeconds: number;
    device: 'webgpu' | 'wasm';
    stemLabel?: string;
  } | null>(null);

  const revokeOwnedObjectUrl = () => {
    if (ownedObjectUrlRef.current && ownedObjectUrlRef.current.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(ownedObjectUrlRef.current);
      } catch {
        // ignore
      }
      ownedObjectUrlRef.current = null;
    }
  };

  // Tempo & Beats states
  const [tempoAnalysis, setTempoAnalysis] = useState<TempoAnalysis | null>(null);
  const [isCalculatingTempo, setIsCalculatingTempo] = useState<boolean>(false);
  const [tempoError, setTempoError] = useState<string | null>(null);
  const [minTempo, setMinTempo] = useState<number>(60);
  const [maxTempo, setMaxTempo] = useState<number>(180);
  const [decodedAudioBuffer, setDecodedAudioBuffer] = useState<AudioBuffer | null>(null);
  const [beatAnalysis, setBeatAnalysis] = useState<BeatAnalysis | null>(null);
  const [isAnalyzingBeats, setIsAnalyzingBeats] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [leadingSilenceSec, setLeadingSilenceSec] = useState<number | undefined>(
    savedAudioAnalysis?.leadingSilenceSec
  );

  const {
    keyAnalysis,
    isAnalyzingKey,
    keyError,
    analyzeKey,
    resetKeyAnalysis
  } = useKeyAnalysis();

  const [pitchShiftSemitones, setPitchShiftSemitones] = useState<number>(0);
  const [preserveTempo, setPreserveTempo] = useState<boolean>(true);
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [eqMode, setEqMode] = useState<AudioEqMode>('normal');
  const [loopStart, setLoopStart] = useState<number | null>(null);
  const [loopEnd, setLoopEnd] = useState<number | null>(null);
  const [isTunerOpen, setIsTunerOpen] = useState<boolean>(false);
  const [accidentalPreference, setAccidentalPreference] = useState<AccidentalPreference>('sharps');

  const [meterAnalysis, setMeterAnalysis] = useState<MeterAnalysis | null>(null);
  const [structureAnalysis, setStructureAnalysis] = useState<StructureAnalysisResult | null>(null);
  const [isAnalyzingStructure, setIsAnalyzingStructure] = useState<boolean>(false);
  const [rhythmAnalysis, setRhythmAnalysis] = useState<ExtractedRhythmAnalysis | null>(
    savedAudioAnalysis?.rhythmAnalysis ?? null
  );
  const [isExtractingRhythm, setIsExtractingRhythm] = useState<boolean>(false);
  const [rhythmForceSixteenth, setRhythmForceSixteenth] = useState<boolean>(false);

  // Neural Chord Recognition (ChordMini / BTC-170 ONNX) states
  const [isAnalyzingNeuralChords, setIsAnalyzingNeuralChords] = useState<boolean>(false);
  const [neuralChordStatus, setNeuralChordStatus] = useState<string>('');
  const [neuralChordError, setNeuralChordError] = useState<string | null>(null);
  const [neuralChordCached, setNeuralChordCached] = useState<boolean>(false);
  const [hasCachedNeuralFrames, setHasCachedNeuralFrames] = useState<boolean>(false);
  const [lastHarmonyStemLabel, setLastHarmonyStemLabel] = useState<string | null>(null);

  useEffect(() => {
    lastHarmonyStemRef.current = null;
    lastNeuralResultRef.current = null;
    setLastHarmonyStemLabel(null);
    setHasCachedNeuralFrames(false);
  }, [decodedAudioBuffer]);

  useEffect(() => {
    let active = true;
    void isNeuralChordModelCached().then((cached) => {
      if (active) setNeuralChordCached(cached);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      analysisAbortRef.current?.abort();
      revokeOwnedObjectUrl();
      playerRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    if (showExportMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showExportMenu]);

  useEffect(() => {
    const el = timelineContainerRef.current;
    if (!el || !file) {
      setIsTimelineVisible(false);
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      setIsTimelineVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setIsTimelineVisible(entry.isIntersecting),
      { threshold: 0.15 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [file]);

  useEffect(() => {
    if (decodedAudioBuffer) {
      if (!playerRef.current) {
        playerRef.current = new PitchShiftPlayer({
          semitones: pitchShiftSemitones,
          preserveTempo,
          playbackRate,
          eqMode,
          onTimeUpdate: (t) => setCurrentTime(t),
          onEnded: () => setIsPlaying(false),
          onStateChange: (playing) => setIsPlaying(playing)
        });
      }
      playerRef.current.setBuffer(decodedAudioBuffer);
    }
  }, [decodedAudioBuffer]);

  useEffect(() => {
    if (decodedAudioBuffer && beatAnalysis && beatAnalysis.beats.length > 0) {
      if (meterAnalysis?.confidence !== 1.0) {
        try {
          const refined = estimateMeter({
            beats: beatAnalysis.beats,
            onsets: beatAnalysis.onsets,
            audioBuffer: decodedAudioBuffer,
            bpm: beatAnalysis.tempo,
            chords: keyAnalysis?.chords
          });
          setMeterAnalysis(refined);
        } catch (err) {
          console.warn('Refined meter error:', err);
        }
      }
    }

    if (decodedAudioBuffer && keyAnalysis?.chords && keyAnalysis.chords.length > 0) {
      const controller = new AbortController();
      analysisAbortRef.current?.abort();
      analysisAbortRef.current = controller;
      setIsAnalyzingStructure(true);
      analyzeStructureWithWorker({
        audioBuffer: decodedAudioBuffer,
        signal: controller.signal,
        options: {
          beats: beatAnalysis?.beats,
          downbeats: meterAnalysis?.downbeats,
          chords: keyAnalysis.chords,
          duration: decodedAudioBuffer.duration,
          lyrics: lyrics || undefined,
          lrc: lrc || undefined
        }
      })
        .then((structRes) => {
          if (!controller.signal.aborted) setStructureAnalysis(structRes);
        })
        .catch((err) => {
          if (!controller.signal.aborted) {
            console.warn('Refined structure analysis warning:', err);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsAnalyzingStructure(false);
        });
      return () => {
        controller.abort();
      };
    }
  }, [keyAnalysis?.chords]);

  const handleManualMeterChange = (newMeter: TimeSignature) => {
    if (!beatAnalysis || beatAnalysis.beats.length === 0) {
      setMeterAnalysis({
        meter: newMeter,
        confidence: 1.0,
        downbeats: [],
        barCount: 0,
        phase: 0,
        candidates: meterAnalysis?.candidates
      });
      return;
    }
    const beatIOI = computeMedianBeatInterval(beatAnalysis.beats, beatAnalysis.tempo);
    let gridMode: 'beat' | 'subdivision2x' | 'subdivision3x' = 'beat';
    if (meterAnalysis?.meter === newMeter && meterAnalysis.gridMode) {
      gridMode = meterAnalysis.gridMode;
    } else if ((newMeter === '5/8' || newMeter === '7/8') && beatIOI >= 0.36) {
      gridMode = 'subdivision2x';
    }

    const newDownbeats = recalculateDownbeats(
      beatAnalysis.beats,
      newMeter,
      meterAnalysis?.phase ?? 0,
      { gridMode }
    );
    setMeterAnalysis({
      meter: newMeter,
      confidence: 1.0,
      downbeats: newDownbeats,
      barCount: newDownbeats.length,
      phase: meterAnalysis?.phase ?? 0,
      grouping: meterAnalysis?.meter === newMeter ? meterAnalysis.grouping : undefined,
      gridMode,
      candidates: meterAnalysis?.candidates
    });
  };

  const handlePitchShiftChange = (semitones: number) => {
    const clamped = Math.max(-12, Math.min(12, semitones));
    setPitchShiftSemitones(clamped);
    playerRef.current?.setPitch(clamped);
  };

  const handleTogglePreserveTempo = () => {
    setPreserveTempo((prev) => {
      const next = !prev;
      playerRef.current?.setPreserveTempo(next);
      return next;
    });
  };

  const handleToggleAccidentalPreference = () => {
    setAccidentalPreference((prev) => (prev === 'sharps' ? 'flats' : 'sharps'));
  };

  const handlePlaybackRateChange = (rate: number) => {
    setPlaybackRate(rate);
    playerRef.current?.setPlaybackRate(rate);
    if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
  };

  const handleEqModeChange = (mode: AudioEqMode) => {
    setEqMode(mode);
    playerRef.current?.setEqMode(mode);
  };

  const handleSetLoopA = () => {
    const t = Number(currentTime.toFixed(2));
    setLoopStart(t);
    const nextEnd = loopEnd !== null && loopEnd > t + 0.2 ? loopEnd : null;
    setLoopEnd(nextEnd);
    playerRef.current?.setLoop(t, nextEnd);
  };

  const handleSetLoopB = () => {
    const t = Number(currentTime.toFixed(2));
    const start = loopStart ?? 0;
    const end = t > start + 0.2 ? t : Math.min(duration || 60, start + 4);
    setLoopStart(start);
    setLoopEnd(end);
    playerRef.current?.setLoop(start, end);
  };

  const handleClearLoop = () => {
    setLoopStart(null);
    setLoopEnd(null);
    playerRef.current?.clearLoop();
  };

  const handleCalculateTempo = async (
    overrideFile?: File,
    customMin?: number,
    customMax?: number,
    customElasticity?: BeatElasticityPreset
  ) => {
    const targetFile = overrideFile || file;
    if (!targetFile) return;

    const activeElasticity = customElasticity ?? beatElasticity;
    if (customElasticity) {
      setBeatElasticity(customElasticity);
    }

    setIsCalculatingTempo(true);
    setIsAnalyzingBeats(true);
    setTempoError(null);

    let ctx: AudioContext | null = null;
    try {
      const { audioBuffer, audioContext } = await decodeAudioBuffer(targetFile);
      ctx = audioContext;
      setDecodedAudioBuffer(audioBuffer);
      setDuration(audioBuffer.duration);
      const detectedLeadingSilence = detectLeadingSilenceSeconds(audioBuffer);
      setLeadingSilenceSec(detectedLeadingSilence);

      const minT = customMin ?? minTempo;
      const maxT = customMax ?? maxTempo;

      const rawRes = await analyzeTempo(audioBuffer, { minTempo: minT, maxTempo: maxT });
      const res: TempoAnalysis =
        rawRes.offset < detectedLeadingSilence
          ? { ...rawRes, offset: detectedLeadingSilence }
          : rawRes;
      setTempoAnalysis(res);
      setAnalysisResult((prev) =>
        prev
          ? {
              ...prev,
              tempo: res.bpm,
              tempoOffset: res.offset,
              leadingSilenceSec: detectedLeadingSilence > 0 ? detectedLeadingSilence : undefined,
              rawTempo: res.tempo
            }
          : null
      );

      let detectedBeats: number[] | undefined;
      let detectedDownbeats: number[] | undefined;
      let detectedMeter: string | undefined;
      let resolvedTempo: number | undefined = res.bpm;
      try {
        const beats = await analyzeBeatsAndOnsets(audioBuffer, {
          minBpm: minT,
          maxBpm: maxT,
          targetBpm: res.bpm,
          elasticity: activeElasticity
        });
        setBeatAnalysis(beats);
        detectedBeats = beats.beats;
        if (beats.tempo > 0) {
          const arb = arbitrateTempoBpm({
            primaryBpm: res.bpm,
            secondaryBpm: beats.tempo,
            onsets: beats.onsets,
            beats: beats.beats,
            minBpm: minT,
            maxBpm: maxT
          });
          resolvedTempo = arb.bpm;
        }

        try {
          const estimatedMeter = estimateMeter({
            beats: beats.beats,
            onsets: beats.onsets,
            audioBuffer,
            bpm: resolvedTempo ?? beats.tempo
          });
          setMeterAnalysis(estimatedMeter);
          detectedDownbeats = estimatedMeter.downbeats;
          detectedMeter = estimatedMeter.meter;
        } catch (meterErr) {
          console.warn('Meter estimation warning:', meterErr);
        }
      } catch (beatErr) {
        console.warn('Onsets / Beat grid analysis warning:', beatErr);
      }

      void analyzeKey(audioBuffer, detectedBeats, {
        tempo: resolvedTempo,
        downbeats: detectedDownbeats,
        meter: detectedMeter
      });

      setIsAnalyzingStructure(true);
      void analyzeStructureWithWorker({
        audioBuffer,
        options: {
          beats: detectedBeats,
          downbeats: detectedDownbeats,
          duration: audioBuffer.duration,
          lyrics: lyrics || undefined,
          lrc: lrc || undefined
        }
      })
        .then((structRes) => setStructureAnalysis(structRes))
        .catch((structErr) => console.warn('Structure analysis warning:', structErr))
        .finally(() => setIsAnalyzingStructure(false));
    } catch (err: unknown) {
      setTempoError(err instanceof Error ? err.message : 'Error al calcular tempo y offset del primer beat.');
    } finally {
      if (ctx && ctx.state !== 'closed') {
        try {
          await ctx.close();
        } catch {
          // ignore close error
        }
      }
      setIsCalculatingTempo(false);
      setIsAnalyzingBeats(false);
    }
  };

  /**
   * Routes locally imported or ONNX-separated stems into the specialized DSP analyzers:
   * - `drums`  -> beat tracking / onsets / meter
   * - `other`  -> clean harmonic HPCP / key / chords
   * - `vocals` -> RMS VAD section `isVocal` detection
   */
  const handleAnalyzeWithStems = async (stems: StemBuffers, sampleRate: number) => {
    const mixMono = decodedAudioBuffer ? extractMonoChannelData(decodedAudioBuffer) : undefined;
    const routing = routeAnalysisByStems(stems, { mixFallback: mixMono });

    let nextBeats = beatAnalysis?.beats;
    let nextDownbeats = meterAnalysis?.downbeats;
    let nextMeter = meterAnalysis?.meter;
    let resolvedTempo = tempoAnalysis?.bpm;

    if (routing.rhythmSignal && routing.rhythmSignal.length > 0) {
      setIsAnalyzingBeats(true);
      try {
        const rhythmBuf = stems.drums
          ? createAudioBufferFromMono(stems.drums, sampleRate)
          : decodedAudioBuffer;
        if (rhythmBuf) {
          const beats = await analyzeBeatsAndOnsets(rhythmBuf, {
            minBpm: minTempo,
            maxBpm: maxTempo,
            targetBpm: tempoAnalysis?.bpm,
            elasticity: beatElasticity
          });
          setBeatAnalysis(beats);
          nextBeats = beats.beats;
          if (beats.tempo > 0) resolvedTempo = beats.tempo;
          try {
            const estimatedMeter = estimateMeter({
              beats: beats.beats,
              onsets: beats.onsets,
              audioBuffer: rhythmBuf,
              bpm: resolvedTempo ?? beats.tempo
            });
            setMeterAnalysis(estimatedMeter);
            nextDownbeats = estimatedMeter.downbeats;
            nextMeter = estimatedMeter.meter;
          } catch {
            // keep previous meter estimate
          }
        }
      } finally {
        setIsAnalyzingBeats(false);
      }
    }

    const harmonySource = routing.harmonySignal ?? stems.other;
    const hasIsolatedHarmony = Boolean(stems.guitar || stems.piano || stems.other);
    if (hasIsolatedHarmony && harmonySource && harmonySource.length > 0) {
      const label = [
        stems.guitar ? 'guitarra' : null,
        stems.piano ? 'piano' : null,
        stems.other ? 'other' : null
      ]
        .filter(Boolean)
        .join(' + ');
      lastHarmonyStemRef.current = {
        mono: harmonySource,
        sampleRate,
        label
      };
      setLastHarmonyStemLabel(label);
    } else {
      lastHarmonyStemRef.current = null;
      setLastHarmonyStemLabel(null);
    }

    const harmonyBuf =
      hasIsolatedHarmony && harmonySource && harmonySource.length > 0
        ? createAudioBufferFromMono(harmonySource, sampleRate)
        : decodedAudioBuffer;
    if (harmonyBuf) {
      await analyzeKey(harmonyBuf, nextBeats, {
        tempo: resolvedTempo,
        downbeats: nextDownbeats,
        meter: nextMeter
      });
    }

    if (stems.vocals && stems.vocals.length > 0 && structureAnalysis?.sections?.length) {
      const vad = computeVocalActivityFromStem(
        stems.vocals,
        sampleRate,
        structureAnalysis.sections
      );
      if (vad.length > 0) {
        const updatedSections = applyVocalActivityToSections(
          structureAnalysis.sections,
          vad
        );
        setStructureAnalysis((prev) =>
          prev ? { ...prev, sections: updatedSections } : prev
        );
      }
    }
  };

  const chordOverrideKey = (seg: { startTime: number; endTime: number }) =>
    `${Math.round(seg.startTime * 100)}-${Math.round(seg.endTime * 100)}`;

  const effectiveChords = useMemo<ChordSegment[]>(() => {
    let base: ChordSegment[] = [];
    const mapResultChords = (list: NonNullable<AudioAnalysisResult['chords']>): ChordSegment[] =>
      list.map((c, idx, arr) => {
        const start = typeof c.startTime === 'number'
          ? c.startTime
          : typeof c.seconds === 'number'
            ? c.seconds
            : idx * 3.0;
        const nextStart =
          typeof arr[idx + 1]?.startTime === 'number'
            ? arr[idx + 1]!.startTime
            : arr[idx + 1]?.seconds;
        const end =
          typeof c.endTime === 'number'
            ? c.endTime
            : typeof nextStart === 'number'
              ? nextStart
              : start + 3.0;
        return {
          startTime: start,
          endTime: end,
          chord: c.chord,
          confidence: c.confidence ?? 0.9,
          ...(c.strength !== undefined ? { strength: c.strength } : {}),
          ...(c.section !== undefined ? { section: c.section } : {}),
          ...(c.lowestMidi !== undefined ? { lowestMidi: c.lowestMidi } : {}),
          ...(c.centroidMidi !== undefined ? { centroidMidi: c.centroidMidi } : {}),
          ...(c.suggestedBaseFret !== undefined ? { suggestedBaseFret: c.suggestedBaseFret } : {}),
          ...(c.inversion !== undefined ? { inversion: c.inversion } : {}),
          ...(c.candidates !== undefined ? { candidates: c.candidates } : {})
        };
      });

    if (editedChords !== null) {
      return editedChords;
    }

    if (
      analysisResult?.source === 'hybrid_ai_dsp' &&
      analysisResult.chords &&
      analysisResult.chords.length > 0
    ) {
      base = mapResultChords(analysisResult.chords);
    } else if (keyAnalysis?.chords && keyAnalysis.chords.length > 0) {
      base = keyAnalysis.chords;
    } else if (analysisResult?.chords && analysisResult.chords.length > 0) {
      base = mapResultChords(analysisResult.chords);
    } else if (savedAudioAnalysis?.chords && savedAudioAnalysis.chords.length > 0) {
      base = savedAudioAnalysis.chords;
    }

    if (base.length === 0) return [];
    const overrideKeys = Object.keys(chordOverrides);
    if (overrideKeys.length === 0) return base;

    return base.map((seg) => {
      const ov = chordOverrides[chordOverrideKey(seg)];
      if (!ov) return seg;
      return {
        ...seg,
        ...(ov.chord !== undefined ? { chord: ov.chord } : {}),
        ...(ov.locked !== undefined ? { locked: ov.locked } : {}),
        ...(ov.editedByUser !== undefined ? { editedByUser: ov.editedByUser } : {})
      };
    });
  }, [
    editedChords,
    keyAnalysis?.chords,
    analysisResult?.source,
    analysisResult?.chords,
    savedAudioAnalysis?.chords,
    chordOverrides
  ]);

  const effectiveSections = useMemo<MusicalSection[]>(() => {
    if (editedSections !== null) {
      return editedSections;
    }
    if (structureAnalysis?.sections && structureAnalysis.sections.length > 0) {
      return structureAnalysis.sections;
    }
    if (analysisResult?.sections && analysisResult.sections.length > 0) {
      return analysisResult.sections;
    }
    if (savedAudioAnalysis?.sections && savedAudioAnalysis.sections.length > 0) {
      return savedAudioAnalysis.sections;
    }
    return [];
  }, [editedSections, structureAnalysis?.sections, analysisResult?.sections, savedAudioAnalysis?.sections]);

  const handleExtractRhythm = (options?: { forceSixteenth?: boolean }) => {
    if (!decodedAudioBuffer) return;
    const useSixteenth = options?.forceSixteenth ?? rhythmForceSixteenth;
    if (options?.forceSixteenth !== undefined) {
      setRhythmForceSixteenth(options.forceSixteenth);
    }
    setIsExtractingRhythm(true);
    try {
      const extracted = extractRhythmFromAudioBuffer(decodedAudioBuffer, {
        beats: beatAnalysis?.beats,
        downbeats: meterAnalysis?.downbeats,
        tempo: tempoAnalysis?.bpm ?? beatAnalysis?.tempo ?? analysisResult?.tempo ?? savedAudioAnalysis?.tempo,
        timeSignature: meterAnalysis?.meter ?? analysisResult?.timeSignature ?? savedAudioAnalysis?.timeSignature ?? '4/4',
        sections: effectiveSections.length > 0 ? effectiveSections : undefined,
        forceSixteenth: useSixteenth
      });
      setRhythmAnalysis(extracted);
    } catch (err) {
      console.warn('Error extracting rhythm pattern:', err);
    } finally {
      setIsExtractingRhythm(false);
    }
  };

  useEffect(() => {
    if (!decodedAudioBuffer || !beatAnalysis || beatAnalysis.beats.length < 2) return;
    // Do not overwrite an AI-generated rhythm pattern automatically unless the user asks to recalculate
    if (analysisResult?.rhythmAnalysis) return;
    const timer = window.setTimeout(() => {
      try {
        const extracted = extractRhythmFromAudioBuffer(decodedAudioBuffer, {
          beats: beatAnalysis.beats,
          downbeats: meterAnalysis?.downbeats,
          tempo: tempoAnalysis?.bpm ?? beatAnalysis.tempo ?? analysisResult?.tempo ?? savedAudioAnalysis?.tempo,
          timeSignature: meterAnalysis?.meter ?? analysisResult?.timeSignature ?? savedAudioAnalysis?.timeSignature ?? '4/4',
          sections: effectiveSections.length > 0 ? effectiveSections : undefined,
          forceSixteenth: rhythmForceSixteenth
        });
        setRhythmAnalysis(extracted);
      } catch (err) {
        console.warn('Auto rhythm extraction warning:', err);
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [
    decodedAudioBuffer,
    beatAnalysis,
    meterAnalysis?.meter,
    meterAnalysis?.downbeats,
    tempoAnalysis?.bpm,
    effectiveSections,
    rhythmForceSixteenth,
    analysisResult?.rhythmAnalysis
  ]);

  useEffect(() => {
    if (!file && savedAudioAnalysis?.rhythmAnalysis) {
      setRhythmAnalysis(savedAudioAnalysis.rhythmAnalysis);
    }
  }, [file, savedAudioAnalysis?.rhythmAnalysis]);

  const effectiveTempoCurve = useMemo<TempoCurveAnalysis | null>(() => {
    const activeBeats = beatAnalysis?.beats ?? savedAudioAnalysis?.beats ?? [];
    if (activeBeats.length >= 4 && effectiveSections.length > 0) {
      const bySection = computeSectionTempoCurve(activeBeats, effectiveSections);
      if (bySection.points.length >= 2) {
        return bySection;
      }
    }
    if (beatAnalysis?.tempoCurve && beatAnalysis.tempoCurve.points.length > 0) {
      return beatAnalysis.tempoCurve;
    }
    if (activeBeats.length >= 4) {
      const rolling = computeLocalTempoCurve(activeBeats);
      return rolling.points.length > 0 ? rolling : null;
    }
    if (savedAudioAnalysis?.tempoCurve && savedAudioAnalysis.tempoCurve.length >= 2) {
      const bpms = savedAudioAnalysis.tempoCurve.map((p) => p.bpm);
      const minBpm = Math.min(...bpms);
      const maxBpm = Math.max(...bpms);
      const meanBpm = bpms.reduce((acc, b) => acc + b, 0) / bpms.length;
      const stdBpm = Number(
        Math.sqrt(bpms.reduce((acc, b) => acc + (b - meanBpm) ** 2, 0) / bpms.length).toFixed(2)
      );
      const driftBpm = savedAudioAnalysis.tempoDriftBpm ?? Number((bpms[bpms.length - 1] - bpms[0]).toFixed(1));
      return {
        points: savedAudioAnalysis.tempoCurve,
        globalBpm: savedAudioAnalysis.tempo ?? Math.round(meanBpm),
        minBpm,
        maxBpm,
        driftBpm,
        stdBpm,
        isRubato: savedAudioAnalysis.isRubato ?? (maxBpm - minBpm >= 6 || Math.abs(driftBpm) >= 4.5)
      };
    }
    return null;
  }, [
    beatAnalysis?.beats,
    beatAnalysis?.tempoCurve,
    effectiveSections,
    savedAudioAnalysis?.beats,
    savedAudioAnalysis?.tempoCurve,
    savedAudioAnalysis?.tempoDriftBpm,
    savedAudioAnalysis?.isRubato,
    savedAudioAnalysis?.tempo
  ]);

  const pushTimelineUndo = () => {
    setTimelineUndoStack((prev) => [
      ...prev.slice(-19),
      {
        chords: effectiveChords.length > 0 ? effectiveChords.map((c) => ({ ...c })) : null,
        sections: effectiveSections.length > 0 ? effectiveSections.map((s) => ({ ...s })) : null
      }
    ]);
  };

  const handleAnalyzeChordsWithNeuralOnnx = async () => {
    if (!decodedAudioBuffer || isAnalyzingNeuralChords) return;
    setIsAnalyzingNeuralChords(true);
    setNeuralChordError(null);
    setNeuralChordStatus('Preparando inferencia neuronal BTC-170…');

    try {
      const stemHarmony = lastHarmonyStemRef.current;
      const mono = stemHarmony ? stemHarmony.mono : extractMonoChannelData(decodedAudioBuffer);
      const sampleRate = stemHarmony ? stemHarmony.sampleRate : decodedAudioBuffer.sampleRate;
      const res = await runNeuralChordOnnxInference(mono, sampleRate, {
        onProgress: (evt) => setNeuralChordStatus(evt.message)
      });

      const keyContext: FunctionalKeyContext | null = keyAnalysis
        ? {
            key: keyAnalysis.key,
            scale: keyAnalysis.scale,
            ...(keyAnalysis.mode ? { mode: keyAnalysis.mode } : {}),
            confidence: keyAnalysis.confidence
          }
        : null;

      const lockedChords = effectiveChords
        .filter((c) => c.locked === true)
        .map((c) => ({ ...c }));

      const btcCalibration = loadCalibrationProfile().btc170;

      lastNeuralResultRef.current = {
        frames: res.frames,
        vocabulary: res.vocabulary,
        durationSeconds: decodedAudioBuffer.duration,
        device: res.device,
        ...(lastHarmonyStemRef.current ? { stemLabel: lastHarmonyStemRef.current.label } : {})
      };
      setHasCachedNeuralFrames(true);

      const decoded = decodeNeuralProbsWithFunctionalViterbi(
        res.frames,
        beatAnalysis?.beats ?? [],
        res.vocabulary,
        {
          durationSeconds: decodedAudioBuffer.duration,
          keyContext,
          lockedChords,
          switchPenalty: btcCalibration.switchPenalty,
          transitionWeight: btcCalibration.transitionWeight,
          minChordProbability: btcCalibration.minChordProbability,
          beamWidth: btcCalibration.beamWidth
        }
      );

      if (decoded.length === 0) {
        setNeuralChordError(
          'El modelo BTC-170 no detectó acordes con confianza suficiente en este audio.'
        );
        return;
      }

      const mappedChords: ChordSegment[] = decoded.map((seg) => ({
        startTime: seg.startTime,
        endTime: seg.endTime,
        chord: seg.chord,
        confidence: seg.confidence ?? 0.75,
        ...(seg.strength !== undefined ? { strength: seg.strength } : {}),
        ...(seg.section !== undefined ? { section: seg.section } : {}),
        ...(seg.lowestMidi !== undefined ? { lowestMidi: seg.lowestMidi } : {}),
        ...(seg.centroidMidi !== undefined ? { centroidMidi: seg.centroidMidi } : {}),
        ...(seg.suggestedBaseFret !== undefined ? { suggestedBaseFret: seg.suggestedBaseFret } : {}),
        ...(seg.inversion !== undefined ? { inversion: seg.inversion } : {}),
        ...(seg.locked !== undefined ? { locked: seg.locked } : {}),
        ...(seg.editedByUser !== undefined ? { editedByUser: seg.editedByUser } : {}),
        ...(seg.candidates !== undefined ? { candidates: seg.candidates } : {})
      }));

      pushTimelineUndo();
      setEditedChords(mappedChords);
      setNeuralChordCached(true);
      const stemHint = lastHarmonyStemRef.current ? ` · ${lastHarmonyStemRef.current.label}` : '';
      setNeuralChordStatus(
        `${mappedChords.length} acordes (${res.device === 'webgpu' ? 'WebGPU' : 'WASM'}${stemHint})`
      );
    } catch (err) {
      setNeuralChordError(
        err instanceof Error
          ? err.message
          : 'No se pudo ejecutar el reconocimiento neuronal de acordes BTC-170.'
      );
      setNeuralChordStatus('');
    } finally {
      setIsAnalyzingNeuralChords(false);
    }
  };

  const handleUpdateChordSegment = (
    index: number,
    newChord: string,
    options?: { lock?: boolean }
  ) => {
    const seg = effectiveChords[index];
    if (!seg || !newChord.trim()) return;
    if (editedChords !== null) {
      pushTimelineUndo();
      setEditedChords(renameChordSegment(effectiveChords, index, newChord, options));
      return;
    }
    const key = chordOverrideKey(seg);
    setChordOverrides((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        chord: newChord.trim(),
        locked: options?.lock ?? true,
        editedByUser: true
      }
    }));
  };

  const handleToggleChordLock = (index: number) => {
    const seg = effectiveChords[index];
    if (!seg) return;
    const nextLocked = !(seg.locked === true);
    if (editedChords !== null) {
      pushTimelineUndo();
      setEditedChords(
        effectiveChords.map((item, idx) =>
          idx === index ? { ...item, locked: nextLocked } : item
        )
      );
      return;
    }
    const key = chordOverrideKey(seg);
    setChordOverrides((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        locked: nextLocked
      }
    }));
  };

  const handleMoveChordBoundary = (
    boundaryIndex: number,
    targetTime: number,
    options?: { snapEnabled?: boolean; commit?: boolean }
  ) => {
    if (effectiveChords.length < 2) return;
    if (options?.commit) {
      pushTimelineUndo();
    }
    const next = moveChordBoundary(effectiveChords, boundaryIndex, targetTime, {
      enabled: options?.snapEnabled ?? true,
      beats: beatAnalysis?.beats,
      downbeats: meterAnalysis?.downbeats,
      onsets: beatAnalysis?.onsets
    });
    setEditedChords(next);
  };

  const handleSplitChord = (
    index: number,
    splitTime?: number,
    options?: { snapEnabled?: boolean }
  ) => {
    if (effectiveChords.length === 0) return;
    pushTimelineUndo();
    const next = splitChordSegment(effectiveChords, index, splitTime, {
      enabled: options?.snapEnabled ?? true,
      beats: beatAnalysis?.beats,
      downbeats: meterAnalysis?.downbeats,
      onsets: beatAnalysis?.onsets
    });
    setEditedChords(next);
  };

  const handleMergeChord = (index: number, direction: 'prev' | 'next') => {
    if (effectiveChords.length < 2) return;
    pushTimelineUndo();
    setEditedChords(mergeChordWithNeighbor(effectiveChords, index, direction));
  };

  const handleMoveSectionBoundary = (
    boundaryIndex: number,
    targetTime: number,
    options?: { snapEnabled?: boolean; commit?: boolean }
  ) => {
    if (effectiveSections.length < 2) return;
    if (options?.commit) {
      pushTimelineUndo();
    }
    const next = moveSectionBoundary(effectiveSections, boundaryIndex, targetTime, {
      enabled: options?.snapEnabled ?? true,
      beats: beatAnalysis?.beats,
      downbeats: meterAnalysis?.downbeats,
      onsets: beatAnalysis?.onsets
    });
    setEditedSections(next);
  };

  const handleRenameSection = (index: number, label: string, type?: MusicalSectionType) => {
    if (effectiveSections.length === 0) return;
    pushTimelineUndo();
    setEditedSections(renameSectionSegment(effectiveSections, index, label, type));
  };

  const handleUndoTimelineEdit = () => {
    setTimelineUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setEditedChords(last.chords);
      setEditedSections(last.sections);
      return prev.slice(0, -1);
    });
  };

  const groupedChordSections = useMemo(() => {
    if (effectiveChords.length === 0) return [];
    if (effectiveSections.length === 0) {
      return [
        {
          id: 'all-chords',
          label: null as string | null,
          startTime: effectiveChords[0].startTime,
          endTime: effectiveChords[effectiveChords.length - 1].endTime,
          items: effectiveChords.map((chord, idx) => ({ chord, globalIdx: idx }))
        }
      ];
    }

    const groups = effectiveSections.map((sec) => ({
      id: sec.id,
      label: sec.label as string | null,
      startTime: sec.startTime,
      endTime: sec.endTime,
      items: [] as Array<{ chord: ChordSegment; globalIdx: number }>
    }));

    const leadingItems: Array<{ chord: ChordSegment; globalIdx: number }> = [];

    effectiveChords.forEach((chord, idx) => {
      const mid = (chord.startTime + chord.endTime) / 2;
      if (mid < effectiveSections[0].startTime) {
        leadingItems.push({ chord, globalIdx: idx });
        return;
      }
      let targetIdx = effectiveSections.findIndex(
        (sec, sIdx) =>
          mid >= sec.startTime &&
          (sIdx === effectiveSections.length - 1 ? true : mid < sec.endTime)
      );
      if (targetIdx === -1) targetIdx = groups.length - 1;
      groups[targetIdx].items.push({ chord, globalIdx: idx });
    });

    const nonEmpty = groups.filter((g) => g.items.length > 0);
    if (leadingItems.length > 0) {
      return [
        {
          id: 'leading-chords',
          label: 'Inicio' as string | null,
          startTime: leadingItems[0].chord.startTime,
          endTime: effectiveSections[0].startTime,
          items: leadingItems
        },
        ...nonEmpty
      ];
    }
    return nonEmpty;
  }, [effectiveChords, effectiveSections]);

  const handleExportChordsJSON = () => {
    if (effectiveChords.length === 0) return;
    const baseName = file?.name ? file.name.replace(/\.[^/.]+$/, '') : 'chords';
    const jsonStr = exportChordsToJSON(effectiveChords, baseName);
    downloadChordExport(jsonStr, `${baseName}_acordes.json`, 'application/json');
    setShowExportMenu(false);
  };

  const handleExportChordsCSV = () => {
    if (effectiveChords.length === 0) return;
    const baseName = file?.name ? file.name.replace(/\.[^/.]+$/, '') : 'chords';
    const csvStr = exportChordsToCSV(effectiveChords);
    downloadChordExport(csvStr, `${baseName}_acordes.csv`, 'text/csv');
    setShowExportMenu(false);
  };

  const handleExportChordsMIDI = (overrideChords?: ChordSegment[], overrideSections?: MusicalSection[]) => {
    const sourceChords = overrideChords || effectiveChords;
    if (!sourceChords || sourceChords.length === 0) return;

    const respelledChords: ChordSegment[] = sourceChords.map((seg) => ({
      ...seg,
      chord: respellChord(seg.chord, accidentalPreference)
    }));
    const sectionsList = overrideSections || effectiveSections;
    const events = buildTimedChordEventsFromSegments(respelledChords, sectionsList);
    if (events.length === 0) return;

    const baseName = file?.name ? file.name.replace(/\.[^/.]+$/, '') : 'acordes-detectados';
    const bpm =
      tempoAnalysis?.bpm ||
      analysisResult?.tempo ||
      savedAudioAnalysis?.tempo ||
      (currentTempo ? parseInt(currentTempo, 10) : 96) ||
      96;
    const meter =
      meterAnalysis?.meter ||
      analysisResult?.timeSignature ||
      savedAudioAnalysis?.timeSignature ||
      '4/4';

    const midiBytes = exportChordsToMidiBytes(events, {
      title: baseName,
      tempo: bpm,
      timeSignature: meter,
      instrument: 'guitar',
      tuning: analysisResult?.tuning || savedAudioAnalysis?.tuning
    });
    downloadMidiFile(midiBytes, `${baseName}_acordes.mid`);
    setShowExportMenu(false);
  };

  const handleSeek = (targetTime: number) => {
    if (playerRef.current && decodedAudioBuffer) {
      playerRef.current.seek(targetTime);
    } else if (audioRef.current) {
      audioRef.current.currentTime = targetTime;
    }
    setCurrentTime(targetTime);
  };

  const handleFileSelected = (selectedFile: File, notifyParent: boolean = true) => {
    setError(null);
    setApplied(false);
    setAppliedTempo(false);
    setAppliedKey(false);
    setAppliedMeter(false);
    setAnalysisResult(null);
    setTempoAnalysis(null);
    setTempoError(null);
    setDecodedAudioBuffer(null);
    setBeatAnalysis(null);
    setMeterAnalysis(null);
    setStructureAnalysis(null);
    setRhythmAnalysis(null);
    setIsExtractingRhythm(false);
    setIsAnalyzingStructure(false);
    setManualKeyOverride(null);
    setChordOverrides({});
    setEditedChords(null);
    setEditedSections(null);
    setTimelineUndoStack([]);
    setActiveKpiEditor(null);
    resetKeyAnalysis();
    setCurrentTime(0);
    setLeadingSilenceSec(undefined);
    setLoopStart(null);
    setLoopEnd(null);
    if (playerRef.current) {
      playerRef.current.clearLoop();
      playerRef.current.pause();
      playerRef.current.seek(0);
    }

    if (!isSupportedAudioFile(selectedFile)) {
      setError(`Por favor selecciona un archivo de audio (${SUPPORTED_AUDIO_SHORT_LABEL})`);
      return;
    }

    if (selectedFile.size === 0) {
      setError('El archivo de audio seleccionado está vacío (0 bytes).');
      return;
    }

    if (selectedFile.size > MAX_AUDIO_FILE_BYTES) {
      setError(
        `El archivo de audio supera el límite seguro de ${Math.round(MAX_AUDIO_FILE_BYTES / (1024 * 1024))} MB en navegador. Comprime o recorta la maqueta antes de analizarla.`
      );
      return;
    }

    analysisAbortRef.current?.abort();
    revokeOwnedObjectUrl();
    setFile(selectedFile);
    const immediateUrl = URL.createObjectURL(selectedFile);
    ownedObjectUrlRef.current = immediateUrl;
    setAudioUrl(immediateUrl);

    void createPlayableAudioObjectUrl(selectedFile)
      .then(({ url, convertedFromAiff }) => {
        if (convertedFromAiff && ownedObjectUrlRef.current === immediateUrl) {
          try {
            URL.revokeObjectURL(immediateUrl);
          } catch {
            // ignore
          }
          ownedObjectUrlRef.current = url;
          setAudioUrl(url);
        } else if (url !== immediateUrl) {
          URL.revokeObjectURL(url);
        }
      })
      .catch(() => {});

    if (notifyParent && onAudioFileSelected) {
      onAudioFileSelected(selectedFile);
    }

    void handleCalculateTempo(selectedFile);
  };

  const handleCancelAnalysis = () => {
    analysisAbortRef.current?.abort();
    analysisAbortRef.current = null;
    setIsAnalyzing(false);
    setIsCalculatingTempo(false);
    setIsAnalyzingBeats(false);
    setIsAnalyzingStructure(false);
    setProgressMessage('');
  };

  const handleClearFile = () => {
    analysisAbortRef.current?.abort();
    revokeOwnedObjectUrl();
    setFile(null);
    setAudioUrl('');
    setAnalysisResult(null);
    setTempoAnalysis(null);
    setBeatAnalysis(null);
    setMeterAnalysis(null);
    setStructureAnalysis(null);
    setRhythmAnalysis(null);
    setIsExtractingRhythm(false);
    setManualKeyOverride(null);
    setChordOverrides({});
    setEditedChords(null);
    setEditedSections(null);
    setTimelineUndoStack([]);
    setActiveKpiEditor(null);
    setLeadingSilenceSec(undefined);
    resetKeyAnalysis();
    if (audioRef.current) audioRef.current.pause();
  };

  useEffect(() => {
    if (externalAudioFile && externalAudioFile !== file) {
      handleFileSelected(externalAudioFile, false);
    } else if (!externalAudioFile && embedded && file) {
      setFile(null);
      setAudioUrl(currentAudioUrl || '');
    }
  }, [externalAudioFile]);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileSelected(e.dataTransfer.files[0]);
    }
  };

  const handleRunAnalysis = async () => {
    if (!file) return;

    setIsAnalyzing(true);
    setError(null);
    setApplied(false);
    setProgressMessage('Preparando archivo...');

    try {
      let dspAnchor: HybridDspAnchorContext | undefined;
      if (decodedAudioBuffer) {
        const channelData = extractMonoChannelData(decodedAudioBuffer);
        const refA4 = keyAnalysis?.referenceA4Hz ?? analysisResult?.referenceA4Hz ?? savedAudioAnalysis?.referenceA4Hz ?? 440;
        const beats = beatAnalysis?.beats && beatAnalysis.beats.length >= 2 ? beatAnalysis.beats : undefined;
        const downbeats = meterAnalysis?.downbeats && meterAnalysis.downbeats.length > 0 ? meterAnalysis.downbeats : undefined;
        const beatWindows = beats && beats.length >= 4
          ? computeBeatSynchronousChromagrams(channelData, decodedAudioBuffer.sampleRate, beats, {
              downbeats,
              referenceA4Hz: refA4,
              suppressOnsets: true,
              onsetSilenceWindowMs: 70
            })
          : computeWindowedChromagrams(channelData, decodedAudioBuffer.sampleRate, {
              windowDurationSec: 1.5,
              hopDurationSec: 0.75,
              dualBand: true,
              tripleBand: true,
              referenceA4Hz: refA4,
              suppressOnsets: true,
              onsetSilenceWindowMs: 80
            });

        dspAnchor = {
          tempo: tempoAnalysis?.bpm ?? beatAnalysis?.tempo ?? savedAudioAnalysis?.tempo,
          timeSignature: meterAnalysis?.meter ?? savedAudioAnalysis?.timeSignature,
          key: keyAnalysis
            ? (keyAnalysis.scale === 'minor'
                ? (keyAnalysis.key.endsWith('m') ? keyAnalysis.key : `${keyAnalysis.key}m`)
                : keyAnalysis.key.replace(/m$/, ''))
            : savedAudioAnalysis?.key,
          scale: keyAnalysis ? (keyAnalysis.scale === 'minor' ? 'Menor' : 'Mayor') : savedAudioAnalysis?.scale,
          durationSeconds: decodedAudioBuffer.duration,
          tempoOffset: tempoAnalysis?.offset ?? savedAudioAnalysis?.tempoOffset,
          leadingSilenceSec: leadingSilenceSec ?? savedAudioAnalysis?.leadingSilenceSec,
          tuning: currentTuning || savedAudioAnalysis?.tuning,
          detuningCents: keyAnalysis?.detuningCents ?? savedAudioAnalysis?.detuningCents,
          referenceA4Hz: refA4,
          suggestedCapoFret: savedAudioAnalysis?.suggestedCapoFret,
          suggestedCapoKey: savedAudioAnalysis?.suggestedCapoKey,
          beats,
          downbeats,
          beatWindows: beatWindows.map((w) => ({
            startTime: w.startTime,
            endTime: w.endTime,
            chroma: w.chroma,
            bassChroma: w.bassChroma,
            lowestMidi: w.lowestMidi,
            centroidMidi: w.centroidMidi
          })),
          dspChords: keyAnalysis?.chords ?? savedAudioAnalysis?.chords,
          sections: structureAnalysis?.sections ?? savedAudioAnalysis?.sections,
          chroma: keyAnalysis?.chroma
        };
      }

      const result = await AudioAnalysisService.analyzeAudio(
        file,
        (_stage, msg) => {
          setProgressMessage(msg);
        },
        {
          useServerAi: true,
          tuningHint: currentTuning || savedAudioAnalysis?.tuning,
          dspAnchor
        }
      );

      setAnalysisResult(result);
      if (result.rhythmAnalysis) {
        setRhythmAnalysis(result.rhythmAnalysis);
      }
      if (result.sections && result.sections.length > 0 && !structureAnalysis) {
        setStructureAnalysis({
          sections: result.sections,
          noveltyCurve: [],
          boundaries: result.sections.map((s) => s.startTime),
          algorithm: 'Self-Similarity Matrix (SSM) + Checkerboard Novelty'
        });
      }
      if (result.tempoOffset !== undefined) {
        setTempoAnalysis({
          bpm: result.tempo,
          offset: result.tempoOffset,
          tempo: result.rawTempo ?? result.tempo
        });
      } else if (!tempoAnalysis) {
        void handleCalculateTempo(file);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al analizar el archivo de audio.');
    } finally {
      setIsAnalyzing(false);
      setProgressMessage('');
    }
  };

  const getEffectiveKey = () => {
    if (manualKeyOverride) {
      return respellChord(manualKeyOverride, accidentalPreference);
    }
    let raw = analysisResult?.key || savedAudioAnalysis?.key || currentKey || 'Am';
    if (keyAnalysis) {
      raw = keyAnalysis.scale === 'minor'
        ? (keyAnalysis.key.endsWith('m') ? keyAnalysis.key : `${keyAnalysis.key}m`)
        : keyAnalysis.key.replace(/m$/, '');
    }
    return respellChord(raw, accidentalPreference);
  };

  const getChordProgressionSummary = (): string | undefined => {
    if (effectiveChords.length > 0) {
      const seq: string[] = [];
      for (const s of effectiveChords) {
        const chordName = respellChord(s.chord, accidentalPreference);
        if (seq.length === 0 || seq[seq.length - 1] !== chordName) {
          seq.push(chordName);
        }
      }
      return seq.slice(0, 8).join(' - ');
    }
    return analysisResult?.chordProgression || savedAudioAnalysis?.chordProgression;
  };

  const handleApplyOnlyTempo = () => {
    const bpm = tempoAnalysis?.bpm ?? analysisResult?.tempo ?? savedAudioAnalysis?.tempo;
    if (!bpm) return;
    onApplyDetection({
      tempo: bpm,
      key: getEffectiveKey(),
      timeSignature: meterAnalysis?.meter || analysisResult?.timeSignature || savedAudioAnalysis?.timeSignature || '4/4',
      tuning: analysisResult?.tuning || savedAudioAnalysis?.tuning || 'Estándar (EADGBE)',
      audioUrl: audioUrl || undefined,
      chordProgression: getChordProgressionSummary(),
      suggestedLyricsChords: analysisResult?.suggestedLyricsChords,
      tempoOffset: tempoAnalysis?.offset ?? analysisResult?.tempoOffset
    });
    setAppliedTempo(true);
    setTimeout(() => setAppliedTempo(false), 2500);
  };

  const handleApplyOnlyMeter = () => {
    const meter = meterAnalysis?.meter ?? analysisResult?.timeSignature ?? savedAudioAnalysis?.timeSignature;
    if (!meter) return;
    onApplyDetection({
      tempo: tempoAnalysis?.bpm || analysisResult?.tempo || savedAudioAnalysis?.tempo || 120,
      key: getEffectiveKey(),
      timeSignature: meter,
      tuning: analysisResult?.tuning || savedAudioAnalysis?.tuning || 'Estándar (EADGBE)',
      audioUrl: audioUrl || undefined,
      chordProgression: getChordProgressionSummary(),
      suggestedLyricsChords: analysisResult?.suggestedLyricsChords,
      tempoOffset: tempoAnalysis?.offset ?? analysisResult?.tempoOffset,
      chords: effectiveChords.length > 0 ? effectiveChords : undefined
    });
    setAppliedMeter(true);
    setTimeout(() => setAppliedMeter(false), 2500);
  };

  const handleApplyOnlyKey = () => {
    if (!keyAnalysis && !analysisResult?.key && !savedAudioAnalysis?.key) return;
    const key = getEffectiveKey();
    onApplyDetection({
      tempo: tempoAnalysis?.bpm || analysisResult?.tempo || savedAudioAnalysis?.tempo || 120,
      key,
      timeSignature: meterAnalysis?.meter || analysisResult?.timeSignature || savedAudioAnalysis?.timeSignature || '4/4',
      tuning: analysisResult?.tuning || savedAudioAnalysis?.tuning || 'Estándar (EADGBE)',
      audioUrl: audioUrl || undefined,
      chordProgression: getChordProgressionSummary(),
      suggestedLyricsChords: analysisResult?.suggestedLyricsChords,
      tempoOffset: tempoAnalysis?.offset ?? analysisResult?.tempoOffset,
      chords: effectiveChords.length > 0 ? effectiveChords : undefined
    });
    setAppliedKey(true);
    setTimeout(() => setAppliedKey(false), 2500);
  };

  const handleApplyAll = () => {
    if (!analysisResult && !tempoAnalysis && !keyAnalysis && !meterAnalysis && !savedAudioAnalysis) return;

    const basePrimaryTempo: number =
      tempoAnalysis?.bpm || analysisResult?.tempo || savedAudioAnalysis?.tempo || 120;
    const tempoArb =
      tempoAnalysis?.bpm && beatAnalysis?.tempo
        ? arbitrateTempoBpm({
            primaryBpm: tempoAnalysis.bpm,
            secondaryBpm: beatAnalysis.tempo,
            onsets: beatAnalysis.onsets,
            beats: beatAnalysis.beats,
            minBpm: 55,
            maxBpm: 175
          })
        : null;
    const resolvedTempo: number = tempoArb ? tempoArb.bpm : basePrimaryTempo;
    const resolvedAlternativeTempos =
      tempoArb?.alternativeTempos ??
      analysisResult?.alternativeTempos ??
      savedAudioAnalysis?.alternativeTempos;
    const resolvedKey: string = getEffectiveKey();
    const resolvedTimeSignature: string = meterAnalysis?.meter || analysisResult?.timeSignature || savedAudioAnalysis?.timeSignature || '4/4';

    const rawNextAnalysis: SavedAudioAnalysis = {
      analyzedAt: new Date().toISOString(),
      source: analysisResult?.source || (keyAnalysis ? 'essentia_wasm' : savedAudioAnalysis?.source || 'client_dsp'),
      ...(analysisResult?.pipelineTag ? { pipelineTag: analysisResult.pipelineTag } : {}),
      tempo: resolvedTempo,
      tempoConfidence: tempoArb?.confidence ?? (tempoAnalysis ? 0.95 : analysisResult?.tempoConfidence ?? savedAudioAnalysis?.tempoConfidence),
      tempoOffset: tempoAnalysis?.offset ?? analysisResult?.tempoOffset ?? savedAudioAnalysis?.tempoOffset,
      leadingSilenceSec:
        leadingSilenceSec ??
        analysisResult?.leadingSilenceSec ??
        savedAudioAnalysis?.leadingSilenceSec,
      sourceTakeId: activeTakeId || savedAudioAnalysis?.sourceTakeId,
      rawTempo: tempoAnalysis?.tempo ?? analysisResult?.rawTempo ?? savedAudioAnalysis?.rawTempo,
      alternativeTempos: resolvedAlternativeTempos,
      beats: beatAnalysis?.beats ?? analysisResult?.beats ?? savedAudioAnalysis?.beats,
      downbeats: meterAnalysis?.downbeats ?? analysisResult?.downbeats ?? savedAudioAnalysis?.downbeats,
      tempoCurve:
        effectiveTempoCurve && effectiveTempoCurve.points.length > 0
          ? effectiveTempoCurve.points
          : savedAudioAnalysis?.tempoCurve,
      tempoDriftBpm: effectiveTempoCurve?.driftBpm ?? savedAudioAnalysis?.tempoDriftBpm,
      isRubato: effectiveTempoCurve?.isRubato ?? savedAudioAnalysis?.isRubato,
      beatElasticity,
      key: resolvedKey,
      scale: manualKeyOverride
        ? (manualKeyOverride.endsWith('m') ? 'Menor' : 'Mayor')
        : keyAnalysis?.scale === 'minor'
        ? 'Menor'
        : keyAnalysis?.scale === 'major'
        ? 'Mayor'
        : (analysisResult?.scale || savedAudioAnalysis?.scale),
      timeSignature: resolvedTimeSignature,
      tuning: analysisResult?.tuning || savedAudioAnalysis?.tuning || 'Estándar (EADGBE)',
      detuningCents: keyAnalysis?.detuningCents ?? analysisResult?.detuningCents ?? savedAudioAnalysis?.detuningCents,
      referenceA4Hz: keyAnalysis?.referenceA4Hz ?? analysisResult?.referenceA4Hz ?? savedAudioAnalysis?.referenceA4Hz,
      suggestedCapoFret: analysisResult?.suggestedCapoFret ?? savedAudioAnalysis?.suggestedCapoFret,
      suggestedCapoKey: analysisResult?.suggestedCapoKey ?? savedAudioAnalysis?.suggestedCapoKey,
      durationSeconds: duration || analysisResult?.durationSeconds || savedAudioAnalysis?.durationSeconds,
      chordProgression: getChordProgressionSummary(),
      chords: effectiveChords.length > 0 ? effectiveChords : undefined,
      sections: effectiveSections.length > 0 ? effectiveSections : undefined,
      ...(rhythmAnalysis || analysisResult?.rhythmAnalysis || savedAudioAnalysis?.rhythmAnalysis
        ? {
            rhythmAnalysis:
              rhythmAnalysis ?? analysisResult?.rhythmAnalysis ?? savedAudioAnalysis?.rhythmAnalysis
          }
        : {}),
      musicalNotes: analysisResult?.musicalNotes || savedAudioAnalysis?.musicalNotes || (keyAnalysis ? `Tonalidad ${resolvedKey} analizada con Essentia WASM.` : undefined)
    };

    const completeAudioAnalysis = buildVersionedAudioAnalysis(rawNextAnalysis, savedAudioAnalysis);

    onApplyDetection({
      tempo: resolvedTempo,
      key: resolvedKey,
      timeSignature: resolvedTimeSignature,
      tuning: completeAudioAnalysis.tuning,
      audioUrl: audioUrl || undefined,
      chordProgression: completeAudioAnalysis.chordProgression,
      suggestedLyricsChords: analysisResult?.suggestedLyricsChords,
      tempoOffset: completeAudioAnalysis.tempoOffset,
      chords: completeAudioAnalysis.chords && completeAudioAnalysis.chords.length > 0
        ? completeAudioAnalysis.chords.map((c) => ({
            startTime: c.startTime,
            endTime: c.endTime,
            chord: c.chord,
            confidence: c.confidence ?? 0.75,
            strength: c.strength,
            section: c.section,
            lowestMidi: c.lowestMidi,
            centroidMidi: c.centroidMidi,
            suggestedBaseFret: c.suggestedBaseFret,
            inversion: c.inversion,
            locked: c.locked,
            editedByUser: c.editedByUser,
            candidates: c.candidates
          }))
        : undefined,
      audioAnalysis: completeAudioAnalysis
    });

    setApplied(true);
    setTimeout(() => setApplied(false), 3000);
  };

  const togglePlayback = () => {
    if (playerRef.current && decodedAudioBuffer) {
      if (isPlaying) playerRef.current.pause();
      else playerRef.current.play();
      return;
    }

    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().then(() => setIsPlaying(true)).catch((err) => {
        console.warn('Playback error', err);
      });
    }
  };

  const displayTempo = tempoAnalysis?.bpm ?? analysisResult?.tempo ?? savedAudioAnalysis?.tempo ?? null;
  const displayOffset = tempoAnalysis?.offset ?? analysisResult?.tempoOffset ?? savedAudioAnalysis?.tempoOffset;
  const displayMeter = meterAnalysis?.meter ?? (analysisResult?.timeSignature as TimeSignature | undefined) ?? (savedAudioAnalysis?.timeSignature as TimeSignature | undefined) ?? null;
  const displayKey = (manualKeyOverride || keyAnalysis || analysisResult?.key || savedAudioAnalysis?.key) ? getEffectiveKey() : null;
  const displayScale = manualKeyOverride
    ? (manualKeyOverride.endsWith('m') ? 'Menor Natural' : 'Mayor Natural')
    : keyAnalysis
    ? (keyAnalysis.scale === 'minor' ? 'Menor Natural' : 'Mayor Natural')
    : (analysisResult?.scale || savedAudioAnalysis?.scale || null);
  const progressionSummary = getChordProgressionSummary();

  const isAnyLocalAnalyzing =
    isCalculatingTempo ||
    isAnalyzingBeats ||
    isAnalyzingKey ||
    isAnalyzingStructure ||
    isAnalyzingNeuralChords;
  const hasAnyAnalysisData = Boolean(
    tempoAnalysis ||
    meterAnalysis ||
    keyAnalysis ||
    analysisResult ||
    manualKeyOverride ||
    (!file && savedAudioAnalysis)
  );

  const activeChordIndex = effectiveChords.findIndex((c) => currentTime >= c.startTime && currentTime < c.endTime);
  const activeChordNow = activeChordIndex >= 0 ? effectiveChords[activeChordIndex] : undefined;
  const nextChordNow = (() => {
    if (effectiveChords.length === 0) return undefined;
    if (activeChordIndex >= 0) {
      const currentName = respellChord(effectiveChords[activeChordIndex].chord, accidentalPreference);
      for (let i = activeChordIndex + 1; i < effectiveChords.length; i++) {
        if (respellChord(effectiveChords[i].chord, accidentalPreference) !== currentName) {
          return effectiveChords[i];
        }
      }
      return undefined;
    }
    return effectiveChords.find((c) => c.startTime > currentTime);
  })();
  const activeSectionNow = effectiveSections.find((s) => currentTime >= s.startTime && currentTime < s.endTime);
  const hasPlayableAudio = Boolean(file || isValidPlayableAudioUrl(audioUrl));
  const showMobileMiniPlayer = hasPlayableAudio && !isTunerOpen && (!file || !isTimelineVisible);

  useEffect(() => {
    if (!isPlaying || !followActiveChord || activeTab !== 'chords' || activeChordIndex < 0) return;
    const activeBtn = chordButtonRefs.current.get(activeChordIndex);
    if (activeBtn) {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeChordIndex, isPlaying, followActiveChord, activeTab]);

  return {
    file,
    audioUrl,
    isPlaying,
    setIsPlaying,
    isAnalyzing,
    progressMessage,
    analysisResult,
    applied,
    appliedTempo,
    appliedKey,
    appliedMeter,
    error,
    activeTab,
    setActiveTab,
    showExportMenu,
    setShowExportMenu,
    showChromaChart,
    setShowChromaChart,
    followActiveChord,
    setFollowActiveChord,
    activeKpiEditor,
    setActiveKpiEditor,
    manualKeyOverride,
    setManualKeyOverride,
    exportMenuRef,
    timelineContainerRef,
    chordButtonRefs,
    fileInputRef,
    audioRef,
    tempoAnalysis,
    isCalculatingTempo,
    tempoError,
    minTempo,
    setMinTempo,
    maxTempo,
    setMaxTempo,
    decodedAudioBuffer,
    beatAnalysis,
    isAnalyzingBeats,
    currentTime,
    setCurrentTime,
    duration,
    setDuration,
    keyAnalysis,
    isAnalyzingKey,
    keyError,
    analyzeKey,
    pitchShiftSemitones,
    preserveTempo,
    playbackRate,
    eqMode,
    loopStart,
    loopEnd,
    isTunerOpen,
    setIsTunerOpen,
    accidentalPreference,
    meterAnalysis,
    isAnalyzingStructure,
    rhythmAnalysis,
    isExtractingRhythm,
    rhythmForceSixteenth,
    handleExtractRhythm,
    effectiveChords,
    effectiveSections,
    groupedChordSections,
    displayTempo,
    displayOffset,
    displayMeter,
    displayKey,
    displayScale,
    progressionSummary,
    isAnyLocalAnalyzing,
    hasAnyAnalysisData,
    activeChordIndex,
    activeChordNow,
    nextChordNow,
    activeSectionNow,
    showMobileMiniPlayer,
    handleManualMeterChange,
    handlePitchShiftChange,
    handleTogglePreserveTempo,
    handleToggleAccidentalPreference,
    handlePlaybackRateChange,
    handleEqModeChange,
    handleSetLoopA,
    handleSetLoopB,
    handleClearLoop,
    handleCalculateTempo,
    handleExportChordsJSON,
    handleExportChordsCSV,
    handleExportChordsMIDI,
    handleSeek,
    handleFileSelected,
    handleClearFile,
    handleCancelAnalysis,
    handleDrop,
    handleRunAnalysis,
    handleApplyOnlyTempo,
    handleApplyOnlyMeter,
    handleApplyOnlyKey,
    handleApplyAll,
    handleUpdateChordSegment,
    handleToggleChordLock,
    handleMoveChordBoundary,
    handleSplitChord,
    handleMergeChord,
    handleMoveSectionBoundary,
    handleRenameSection,
    beatElasticity,
    setBeatElasticity,
    effectiveTempoCurve,
    handleUndoTimelineEdit,
    canUndoTimelineEdit: timelineUndoStack.length > 0,
    handleAnalyzeWithStems,
    isAnalyzingNeuralChords,
    neuralChordStatus,
    neuralChordError,
    neuralChordCached,
    canAnalyzeNeuralChords: Boolean(decodedAudioBuffer),
    handleAnalyzeChordsWithNeuralOnnx,
    hasCachedNeuralFrames,
    lastHarmonyStemLabel,
    getCachedNeuralResult: () => lastNeuralResultRef.current,
    handleRedecodeNeuralChords: (override?: Partial<Btc170CalibrationParams>): number => {
      const cached = lastNeuralResultRef.current;
      if (!cached) return 0;
      const btcCalibration = {
        ...loadCalibrationProfile().btc170,
        ...(override || {})
      };
      const keyContext: FunctionalKeyContext | null = keyAnalysis
        ? {
            key: keyAnalysis.key,
            scale: keyAnalysis.scale,
            ...(keyAnalysis.mode ? { mode: keyAnalysis.mode } : {}),
            confidence: keyAnalysis.confidence
          }
        : null;
      const lockedChords = effectiveChords
        .filter((c) => c.locked === true)
        .map((c) => ({ ...c }));
      const decoded = decodeNeuralProbsWithFunctionalViterbi(
        cached.frames,
        beatAnalysis?.beats ?? [],
        cached.vocabulary,
        {
          durationSeconds: cached.durationSeconds,
          keyContext,
          lockedChords,
          switchPenalty: btcCalibration.switchPenalty,
          transitionWeight: btcCalibration.transitionWeight,
          minChordProbability: btcCalibration.minChordProbability,
          beamWidth: btcCalibration.beamWidth
        }
      );
      if (decoded.length === 0) return 0;
      const mappedChords: ChordSegment[] = decoded.map((seg) => ({
        startTime: seg.startTime,
        endTime: seg.endTime,
        chord: seg.chord,
        confidence: seg.confidence ?? 0.75,
        ...(seg.strength !== undefined ? { strength: seg.strength } : {}),
        ...(seg.section !== undefined ? { section: seg.section } : {}),
        ...(seg.lowestMidi !== undefined ? { lowestMidi: seg.lowestMidi } : {}),
        ...(seg.centroidMidi !== undefined ? { centroidMidi: seg.centroidMidi } : {}),
        ...(seg.suggestedBaseFret !== undefined ? { suggestedBaseFret: seg.suggestedBaseFret } : {}),
        ...(seg.inversion !== undefined ? { inversion: seg.inversion } : {}),
        ...(seg.locked !== undefined ? { locked: seg.locked } : {}),
        ...(seg.editedByUser !== undefined ? { editedByUser: seg.editedByUser } : {}),
        ...(seg.candidates !== undefined ? { candidates: seg.candidates } : {})
      }));
      pushTimelineUndo();
      setEditedChords(mappedChords);
      const stemHint = cached.stemLabel ? ` · ${cached.stemLabel}` : '';
      setNeuralChordStatus(
        `${mappedChords.length} acordes recalibrados (${cached.device === 'webgpu' ? 'WebGPU' : 'WASM'}${stemHint})`
      );
      return mappedChords.length;
    },
    togglePlayback
  };
}
