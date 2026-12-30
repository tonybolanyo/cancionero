import React, { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Upload,
  Play,
  Square,
  Download,
  Copy,
  Check,
  BookOpen,
  Settings,
  RefreshCw,
  AlertCircle,
  Loader2,
  Save,
  Plus,
  Music2,
  SlidersHorizontal
} from 'lucide-react';
import {
  LAB_MODULES,
  GUITAR_ENGINE_COMPARISON_MATRIX,
  synthesizeDemoAudioPcm,
  computeWaveformSummary,
  summarizeChordEngineRun,
  compareChordEngineRuns,
  summarizeGuitarTranscriptionRun,
  buildLabReportMarkdown,
  deriveCleanSongTitleFromFilename,
  buildSongPatchFromLab,
  buildNewSongDataFromLab,
  type DemoAudioKind,
  type ChordEngineRunSummary,
  type GuitarEngineRunSummary,
  type ReferenceChordSegment
} from '../lib/audio/algorithmLab';
import type { SavedAudioAnalysis, Song } from '../types/song';
import { getSongAudioTakes } from '../utils/markdownParser';
import { loadSongAudioAnalysis } from '../services/songAnalysisService';
import { IndexedDbStore } from '../services/indexedDbStore';
import { GoogleDriveService } from '../services/googleDriveService';
import { useAuth } from '../context/AuthContext';
import {
  WaveformSvg,
  BeatsTimelineSvg,
  ChromagramHeatmapSvg,
  ChordLanesCompareSvg,
  PitchContourSvg,
  type ChromaBandMode
} from '../components/lab/LabVisuals';
import { decodeAudioBuffer, analyzeTempo } from '../lib/audio/tempo';
import { estimateDetuningCents, type DetuningEstimate } from '../lib/audio/tuning';
import { analyzeBeatsAndOnsets, type BeatAnalysis } from '../lib/audio/onsets';
import { estimateMeter, type MeterAnalysis } from '../lib/audio/meter';
import {
  computeWindowedChromagrams,
  computeBeatSynchronousChromagrams,
  type WindowedChroma
} from '../lib/audio/chroma';
import {
  averageWindowedChroma,
  detectKeyFromChroma,
  detectModeAndKeyFromChroma,
  type ModalKeyEstimate
} from '../lib/audio/keyDetection';
import { analyzeKeyFromChromagram } from '../lib/audio/keyAnalysis';
import { recognizeChordsWithViterbi } from '../lib/audio/chords';
import {
  runNeuralChordOnnxInference,
  type NeuralChordInferenceResult
} from '../lib/audio/neuralChordEngine';
import { decodeNeuralProbsWithFunctionalViterbi } from '../lib/audio/neuralChordAdapter';
import {
  transcribeAudioBufferToGuitarTab,
  transcribeAudioBufferWithBasicPitch,
  transcribeSwiftF0ContourToGuitarTab,
  alignChordsToTabColumns,
  type GuitarTabTranscriptionResult
} from '../lib/music/guitarTabTranscriber';
import { runSwiftF0OnnxInference, type SwiftF0Contour } from '../lib/audio/swiftF0';
import { playTabSequence, type TabPlaybackHandle } from '../lib/audio/chordSynth';
import { FretboardPositionEditor } from '../components/audio/FretboardPositionEditor';
import { TabDiagramBlock } from '../components/TabDiagramBlock';
import { rebuildGuitarTabResultWithColumns } from '../lib/music/fretboardOptimizer';
import {
  serializeTabBlockToAscii,
  type ParsedTabBlock,
  type TabColumn
} from '../lib/music/tabNotation';
import { buildGuitarTabDspHintsFromResult } from '../lib/audio/guitarDspHints';
import {
  probeExternalGuitarTranscriberAvailability,
  type ExternalGuitarTranscriberStatus
} from '../lib/audio/externalGuitarTranscriber';
import type { BeatElasticityPreset } from '../lib/audio/elasticBeatTracker';

export interface AlgorithmLabPageProps {
  isAuthor?: boolean;
  songs?: Song[];
  initialSongId?: string;
  initialMode?: 'new' | 'song';
  onBack: () => void;
  onOpenDocs: () => void;
  onOpenSetupWizard?: () => void;
  onOpenAuthModal?: () => void;
  onCreateSongFromAudio?: (data: {
    title?: string;
    tempo: number;
    key: string;
    timeSignature: string;
    tuning?: string;
    audioUrl?: string;
    chordProgression?: string;
    suggestedLyricsChords?: string;
    tempoOffset?: number;
    chords?: SavedAudioAnalysis['chords'];
    audioAnalysis?: SavedAudioAnalysis;
  }) => void;
  onSaveSong?: (song: Song) => void;
}

interface LoadedAudioState {
  name: string;
  samples: Float32Array;
  sampleRate: number;
  durationSec: number;
  audioBuffer: AudioBuffer;
  expectedChords?: ReferenceChordSegment[];
  demoKind?: DemoAudioKind;
}

function createAudioBufferFromPcm(samples: Float32Array, sampleRate: number): AudioBuffer {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Tu navegador no soporta Web Audio API.');
  }
  const ctx = new AudioCtx({ sampleRate });
  const buffer = ctx.createBuffer(1, samples.length, sampleRate);
  buffer.getChannelData(0).set(samples);
  void ctx.close().catch(() => {});
  return buffer;
}

function triggerTextDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const AlgorithmLabPage: React.FC<AlgorithmLabPageProps> = ({
  isAuthor = false,
  songs = [],
  initialSongId,
  initialMode,
  onBack,
  onOpenDocs,
  onOpenSetupWizard,
  onOpenAuthModal,
  onCreateSongFromAudio,
  onSaveSong
}) => {
  const { isGoogleDriveConnected } = useAuth();
  const [workshopMode, setWorkshopMode] = useState<'lab' | 'new' | 'song'>(() => {
    if (!isAuthor) return 'lab';
    if (initialSongId) return 'song';
    if (initialMode === 'new') return 'new';
    return 'lab';
  });
  const [selectedSongId, setSelectedSongId] = useState<string>(initialSongId || '');
  const [loadedSavedAnalysis, setLoadedSavedAnalysis] = useState<SavedAudioAnalysis | null>(null);
  const [songAudioNotice, setSongAudioNotice] = useState<string | null>(null);
  const [newSongTitle, setNewSongTitle] = useState<string>('');
  const [selectedApplyChordId, setSelectedApplyChordId] = useState<string>('auto');
  const [selectedApplyGuitarId, setSelectedApplyGuitarId] = useState<string>('auto');
  const [applyMetadata, setApplyMetadata] = useState<boolean>(true);
  const [applyChordsAnalysis, setApplyChordsAnalysis] = useState<boolean>(true);
  const [appendGuitarTab, setAppendGuitarTab] = useState<boolean>(false);
  const [activeStep, setActiveStep] = useState(0);
  const [audioState, setAudioState] = useState<LoadedAudioState | null>(null);
  const [fragmentStartSec, setFragmentStartSec] = useState(0);
  const [fragmentEndSec, setFragmentEndSec] = useState(6);
  const [isPlaying, setIsPlaying] = useState(false);
  const playCtxRef = useRef<AudioContext | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [globalError, setGlobalError] = useState<string | null>(null);
  const [busyTask, setBusyTask] = useState<string | null>(null);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);

  // Step 01: Signal
  const [detuning, setDetuning] = useState<DetuningEstimate | null>(null);

  // Step 02: Rhythm
  const [elasticity, setElasticity] = useState<BeatElasticityPreset>('balanced');
  const [tempoBpm, setTempoBpm] = useState<number | null>(null);
  const [beatAnalysis, setBeatAnalysis] = useState<BeatAnalysis | null>(null);
  const [meterAnalysis, setMeterAnalysis] = useState<MeterAnalysis | null>(null);
  const [rhythmElapsedMs, setRhythmElapsedMs] = useState<number | null>(null);

  // Step 03: Chroma & Key
  const [chromaWindows, setChromaWindows] = useState<WindowedChroma[]>([]);
  const [avgChroma, setAvgChroma] = useState<number[]>([]);
  const [chromaBand, setChromaBand] = useState<ChromaBandMode>('chroma');
  const [keyEstimate, setKeyEstimate] = useState<{ key: string; scale: string; harmonicChords: string[] } | null>(null);
  const [modalEstimate, setModalEstimate] = useState<ModalKeyEstimate | null>(null);
  const [chromaElapsedMs, setChromaElapsedMs] = useState<number | null>(null);

  // Step 04: Chords comparison
  const [chordRuns, setChordRuns] = useState<Record<string, ChordEngineRunSummary>>({});
  const [neuralCache, setNeuralCache] = useState<NeuralChordInferenceResult | null>(null);
  const [switchPenalty, setSwitchPenalty] = useState(0.38);
  const [transitionWeight, setTransitionWeight] = useState(0.55);
  const [minChordProbability, setMinChordProbability] = useState(0.12);
  const [referenceRunId, setReferenceRunId] = useState<string>('auto');

  // Step 05: Guitar transcription comparison
  const [guitarMode, setGuitarMode] = useState<'solo' | 'arpeggio'>('arpeggio');
  const [onsetThreshold, setOnsetThreshold] = useState(0.42);
  const [frameThreshold, setFrameThreshold] = useState(0.25);
  const [minConfidence, setMinConfidence] = useState(0.45);
  const [guitarResults, setGuitarResults] = useState<Record<string, { raw: GuitarTabTranscriptionResult; summary: GuitarEngineRunSummary }>>({});
  const [swiftContour, setSwiftContour] = useState<SwiftF0Contour | null>(null);
  const [playingGuitarId, setPlayingGuitarId] = useState<string | null>(null);
  const [expandedFingeringId, setExpandedFingeringId] = useState<string | null>(null);
  const [showChordsOnTab, setShowChordsOnTab] = useState(true);
  const originalGuitarColumnsRef = useRef<Record<string, TabColumn[]>>({});
  const tabPlaybackHandleRef = useRef<TabPlaybackHandle | null>(null);
  const tabPlaybackIdRef = useRef<string | null>(null);

  // Step 06: Hybrid & External
  const [externalStatus, setExternalStatus] = useState<ExternalGuitarTranscriberStatus | null>(null);
  const [probingExternal, setProbingExternal] = useState(false);

  // Step 07: Export
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const stopTabPlayback = useCallback(() => {
    const handle = tabPlaybackHandleRef.current;
    tabPlaybackHandleRef.current = null;
    tabPlaybackIdRef.current = null;
    if (handle) {
      try {
        handle.stop();
      } catch {
        // ignore
      }
    }
    setPlayingGuitarId(null);
  }, []);

  const stopPlayback = useCallback(() => {
    if (playCtxRef.current) {
      try {
        void playCtxRef.current.close();
      } catch {
        // ignore
      }
      playCtxRef.current = null;
    }
    setIsPlaying(false);
    stopTabPlayback();
  }, [stopTabPlayback]);

  useEffect(() => {
    return () => stopPlayback();
  }, [stopPlayback]);

  const resetDerivedState = useCallback(() => {
    setDetuning(null);
    setTempoBpm(null);
    setBeatAnalysis(null);
    setMeterAnalysis(null);
    setRhythmElapsedMs(null);
    setChromaWindows([]);
    setAvgChroma([]);
    setKeyEstimate(null);
    setModalEstimate(null);
    setChromaElapsedMs(null);
    setChordRuns({});
    setNeuralCache(null);
    setGuitarResults({});
    originalGuitarColumnsRef.current = {};
    setExpandedFingeringId(null);
    setSwiftContour(null);
    setGlobalError(null);
    setProgressMsg(null);
  }, []);

  const loadSyntheticDemo = useCallback(
    (kind: DemoAudioKind) => {
      stopPlayback();
      resetDerivedState();
      try {
        const spec = synthesizeDemoAudioPcm(kind, 22050);
        const audioBuffer = createAudioBufferFromPcm(spec.samples, spec.sampleRate);
        setAudioState({
          name: spec.title,
          samples: spec.samples,
          sampleRate: spec.sampleRate,
          durationSec: spec.durationSec,
          audioBuffer,
          expectedChords: spec.expectedChords,
          demoKind: kind
        });
        setFragmentStartSec(spec.suggestedFragmentStartSec);
        setFragmentEndSec(spec.suggestedFragmentEndSec);
        setGuitarMode(kind === 'solo' ? 'solo' : 'arpeggio');
        const det = estimateDetuningCents(spec.samples, spec.sampleRate);
        setDetuning(det);
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : 'No se pudo generar el audio de demostración.');
      }
    },
    [resetDerivedState, stopPlayback]
  );

  const selectedSong = useMemo(
    () => (workshopMode === 'song' && selectedSongId ? songs.find((s) => s.id === selectedSongId) || null : null),
    [workshopMode, selectedSongId, songs]
  );

  // Keep workshop context synced when navigating into the lab from a song page
  useEffect(() => {
    if (!isAuthor) return;
    if (initialSongId) {
      setWorkshopMode('song');
      setSelectedSongId(initialSongId);
    } else if (initialMode === 'new') {
      setWorkshopMode('new');
    }
  }, [isAuthor, initialSongId, initialMode]);

  const decodeAndSetBlobAudio = useCallback(
    async (blob: Blob, displayName: string) => {
      const { audioBuffer, audioContext } = await decodeAudioBuffer(blob);
      const ch0 = audioBuffer.getChannelData(0);
      const copy = new Float32Array(ch0.length);
      copy.set(ch0);
      if (audioBuffer.numberOfChannels > 1) {
        const ch1 = audioBuffer.getChannelData(1);
        for (let i = 0; i < copy.length; i++) {
          copy[i] = (copy[i] + ch1[i]) * 0.5;
        }
      }
      void audioContext.close().catch(() => {});
      const end = Math.min(audioBuffer.duration, 10);
      setAudioState({
        name: displayName,
        samples: copy,
        sampleRate: audioBuffer.sampleRate,
        durationSec: audioBuffer.duration,
        audioBuffer
      });
      setFragmentStartSec(0);
      setFragmentEndSec(Number(end.toFixed(2)));
      setDetuning(estimateDetuningCents(copy, audioBuffer.sampleRate));
    },
    []
  );

  // Load saved analysis + attempt auto-loading audio take when selecting an existing song
  useEffect(() => {
    if (!selectedSong) {
      setLoadedSavedAnalysis(null);
      setSongAudioNotice(null);
      return;
    }

    let cancelled = false;
    setSongAudioNotice(null);
    setLoadedSavedAnalysis(selectedSong.audioAnalysis || null);

    if (!selectedSong.audioAnalysis) {
      void loadSongAudioAnalysis(selectedSong.id)
        .then((loaded) => {
          if (!cancelled && loaded) setLoadedSavedAnalysis(loaded);
        })
        .catch(() => {});
    }

    const tryLoadAttachedAudio = async () => {
      const takes = getSongAudioTakes(selectedSong);
      const primaryTake =
        takes.find((t) => t.id === selectedSong.primaryAudioTakeId) || takes[0];
      const localBlobKey = primaryTake?.localBlobKey;
      const driveFileId = primaryTake?.driveFileId || selectedSong.driveFileId;
      const directUrl = primaryTake?.audioUrl || selectedSong.audioUrl;
      const label = primaryTake?.label || selectedSong.title;

      if (localBlobKey) {
        try {
          const stored = await IndexedDbStore.getAudioBlob(localBlobKey);
          if (stored?.blob && !cancelled) {
            setBusyTask('song-audio');
            setProgressMsg(`Cargando audio local de «${selectedSong.title}»…`);
            await decodeAndSetBlobAudio(stored.blob, `${selectedSong.title} (${label})`);
            setSongAudioNotice(`Audio local cargado automáticamente: ${label}`);
            return;
          }
        } catch {
          // fallback to Drive / URL
        } finally {
          if (!cancelled) {
            setBusyTask(null);
            setProgressMsg(null);
          }
        }
      }

      if (driveFileId && isGoogleDriveConnected && (typeof navigator === 'undefined' || navigator.onLine)) {
        try {
          setBusyTask('song-audio');
          setProgressMsg(`Descargando audio de Drive para «${selectedSong.title}»…`);
          const blob = await GoogleDriveService.fetchAudioBlob(driveFileId);
          if (blob && !cancelled) {
            await decodeAndSetBlobAudio(blob, `${selectedSong.title} (${label})`);
            setSongAudioNotice(`Audio cargado desde Google Drive: ${label}`);
            return;
          }
        } catch {
          // fallback to URL or manual upload
        } finally {
          if (!cancelled) {
            setBusyTask(null);
            setProgressMsg(null);
          }
        }
      }

      if (directUrl && !cancelled) {
        try {
          setBusyTask('song-audio');
          setProgressMsg(`Intentando cargar audio enlazado de «${selectedSong.title}»…`);
          const resp = await fetch(directUrl);
          if (resp.ok) {
            const blob = await resp.blob();
            if (!cancelled) {
              await decodeAndSetBlobAudio(blob, `${selectedSong.title} (${label})`);
              setSongAudioNotice(`Audio enlazado cargado automáticamente: ${label}`);
              return;
            }
          }
        } catch {
          // CORS or unreachable URL
        } finally {
          if (!cancelled) {
            setBusyTask(null);
            setProgressMsg(null);
          }
        }
      }

      if (!cancelled) {
        setSongAudioNotice(
          'Esta canción no tiene un audio accesible en este dispositivo. Sube un archivo de audio con «Subir audio» para analizarla paso a paso.'
        );
      }
    };

    void tryLoadAttachedAudio();

    return () => {
      cancelled = true;
    };
  }, [selectedSong, isGoogleDriveConnected, decodeAndSetBlobAudio]);

  // Auto-load progression demo once so the course is immediately interactive
  useEffect(() => {
    if (!audioState && workshopMode === 'lab' && !initialSongId) {
      loadSyntheticDemo('progression');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopPlayback();
    resetDerivedState();
    setBusyTask('upload');
    setProgressMsg('Decodificando archivo de audio…');
    try {
      await decodeAndSetBlobAudio(file, file.name);
      setSongAudioNotice(null);
      if (workshopMode === 'new' && !newSongTitle.trim()) {
        setNewSongTitle(deriveCleanSongTitleFromFilename(file.name));
      }
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Error al decodificar el audio.');
    } finally {
      setBusyTask(null);
      setProgressMsg(null);
      e.target.value = '';
    }
  };

  const handleTogglePlayback = () => {
    if (isPlaying) {
      stopPlayback();
      return;
    }
    stopTabPlayback();
    if (!audioState) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const src = ctx.createBufferSource();
    const buf = ctx.createBuffer(1, audioState.samples.length, audioState.sampleRate);
    buf.getChannelData(0).set(audioState.samples);
    src.buffer = buf;
    src.connect(ctx.destination);
    const start = Math.max(0, Math.min(audioState.durationSec - 0.1, fragmentStartSec));
    const dur = Math.max(0.2, Math.min(audioState.durationSec - start, fragmentEndSec - start || audioState.durationSec));
    src.onended = () => {
      if (playCtxRef.current === ctx) {
        try {
          void ctx.close();
        } catch {
          // ignore
        }
        playCtxRef.current = null;
        setIsPlaying(false);
      }
    };
    playCtxRef.current = ctx;
    setIsPlaying(true);
    src.start(0, start, dur);
  };

  const handleToggleGuitarPlayback = useCallback(
    (id: string, raw: GuitarTabTranscriptionResult) => {
      if (playingGuitarId === id) {
        stopTabPlayback();
        return;
      }
      if (raw.tabBlock.columns.length === 0) return;
      stopPlayback();
      tabPlaybackIdRef.current = id;
      setPlayingGuitarId(id);
      const handle = playTabSequence(raw.tabBlock, {
        tempo: raw.tempo,
        timeSignature: raw.timeSignature,
        onEnded: () => {
          if (tabPlaybackIdRef.current === id) {
            tabPlaybackIdRef.current = null;
            tabPlaybackHandleRef.current = null;
            setPlayingGuitarId(null);
          }
        }
      });
      if (tabPlaybackIdRef.current === id) {
        tabPlaybackHandleRef.current = handle;
      }
    },
    [playingGuitarId, stopPlayback, stopTabPlayback]
  );

  const waveform = useMemo(() => {
    if (!audioState) return null;
    return computeWaveformSummary(audioState.samples, audioState.sampleRate, 160);
  }, [audioState]);

  const refA4 = detuning && detuning.confidence >= 0.35 ? detuning.referenceA4Hz : 440;

  // Step 02: Rhythm
  const runRhythmAnalysis = async () => {
    if (!audioState) return;
    setGlobalError(null);
    setBusyTask('rhythm');
    setProgressMsg('Estimando tempo, onsets y pulsos (Ellis DP)…');
    const t0 = performance.now();
    try {
      const tempo = await analyzeTempo(audioState.audioBuffer).catch(() => null);
      const targetBpm = tempo?.bpm;
      const beatsRes = await analyzeBeatsAndOnsets(audioState.audioBuffer, {
        targetBpm,
        elasticity
      });
      const finalBpm = beatsRes.tempo || tempo?.bpm || 100;
      const meterRes = estimateMeter({
        beats: beatsRes.beats,
        onsets: beatsRes.onsets,
        bpm: finalBpm,
        channelData: audioState.samples,
        sampleRate: audioState.sampleRate
      });
      setTempoBpm(finalBpm);
      setBeatAnalysis(beatsRes);
      setMeterAnalysis(meterRes);
      setRhythmElapsedMs(Math.round(performance.now() - t0));
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Fallo en el análisis rítmico.');
    } finally {
      setBusyTask(null);
      setProgressMsg(null);
    }
  };

  // Step 03: Chroma & Key
  const ensureChroma = useCallback((): {
    windows: WindowedChroma[];
    avg: number[];
    key: { key: string; scale: string; harmonicChords: string[] };
    modal: ModalKeyEstimate;
  } => {
    if (!audioState) throw new Error('Carga primero un archivo o audio de ejemplo.');
    const beats = beatAnalysis?.beats;
    const windows =
      beats && beats.length >= 4
        ? computeBeatSynchronousChromagrams(audioState.samples, audioState.sampleRate, beats, {
            downbeats: meterAnalysis?.downbeats,
            referenceA4Hz: refA4,
            suppressOnsets: true,
            onsetSilenceWindowMs: 70
          })
        : computeWindowedChromagrams(audioState.samples, audioState.sampleRate, {
            windowDurationSec: 1.5,
            hopDurationSec: 0.75,
            dualBand: true,
            tripleBand: true,
            referenceA4Hz: refA4,
            suppressOnsets: true,
            onsetSilenceWindowMs: 80
          });
    const avg = averageWindowedChroma(windows);
    const key = detectKeyFromChroma(avg);
    const modal = detectModeAndKeyFromChroma(avg);
    setChromaWindows(windows);
    setAvgChroma(avg);
    setKeyEstimate(key);
    setModalEstimate(modal);
    return { windows, avg, key, modal };
  }, [audioState, beatAnalysis?.beats, meterAnalysis?.downbeats, refA4]);

  const runChromaAnalysis = () => {
    if (!audioState) return;
    setGlobalError(null);
    const t0 = performance.now();
    try {
      ensureChroma();
      setChromaElapsedMs(Math.round(performance.now() - t0));
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Fallo al calcular el cromagrama.');
    }
  };

  // Step 04: Chord engines
  const runTemplateRaw = () => {
    if (!audioState) return;
    setGlobalError(null);
    const t0 = performance.now();
    try {
      const windows =
        chromaWindows.length > 0
          ? chromaWindows
          : computeWindowedChromagrams(audioState.samples, audioState.sampleRate, {
              windowDurationSec: 0.9,
              hopDurationSec: 0.45,
              dualBand: true,
              tripleBand: true,
              referenceA4Hz: refA4,
              suppressOnsets: true
            });
      if (chromaWindows.length === 0) ensureChroma();
      const rawSegs = recognizeChordsWithViterbi(windows, {
        switchPenalty: 0.04,
        enableSlashChords: false,
        minDurationSec: 0.25
      });
      const summary = summarizeChordEngineRun(
        'template_raw',
        'Template Raw (sin suavizado)',
        'Plantillas armónicas con switchPenalty = 0.04',
        rawSegs,
        performance.now() - t0
      );
      setChordRuns((prev) => ({ ...prev, template_raw: summary }));
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Error en Template Raw.');
    }
  };

  const runHpcpViterbi = () => {
    if (!audioState) return;
    setGlobalError(null);
    const t0 = performance.now();
    try {
      const { windows } = chromaWindows.length > 0 ? { windows: chromaWindows } : ensureChroma();
      const analysis = analyzeKeyFromChromagram(audioState.audioBuffer, {
        beats: beatAnalysis?.beats,
        windowedChroma: windows,
        channelData: audioState.samples,
        detuningCents: detuning?.cents ?? 0,
        referenceA4Hz: refA4,
        detectedTempo: tempoBpm ?? undefined,
        downbeats: meterAnalysis?.downbeats,
        meter: meterAnalysis?.meter
      });
      const summary = summarizeChordEngineRun(
        'hpcp_viterbi',
        'HPCP + Viterbi Métrico',
        analysis.algorithm,
        analysis.chords || [],
        performance.now() - t0
      );
      setChordRuns((prev) => ({ ...prev, hpcp_viterbi: summary }));
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Error en HPCP + Viterbi.');
    }
  };

  const decodeCachedNeural = useCallback(
    (
      result: NeuralChordInferenceResult,
      params: { switchPenalty: number; transitionWeight: number; minChordProbability: number },
      elapsedMs: number
    ) => {
      const beats = beatAnalysis?.beats && beatAnalysis.beats.length >= 2
        ? beatAnalysis.beats
        : Array.from(
            { length: Math.max(2, Math.floor((audioState?.durationSec || 4) / 0.5)) },
            (_, i) => i * 0.5
          );
      const scale: 'major' | 'minor' = keyEstimate?.scale === 'Menor' ? 'minor' : 'major';
      const rootKey = keyEstimate?.key?.replace(/m$/, '');
      const decoded = decodeNeuralProbsWithFunctionalViterbi(
        result.frames,
        beats,
        result.vocabulary,
        {
          minChordProbability: params.minChordProbability,
          switchPenalty: params.switchPenalty,
          transitionWeight: params.transitionWeight,
          keyContext: rootKey ? { key: rootKey, scale, confidence: 0.75 } : null
        }
      );
      const mapped = decoded.map((d) => ({
        startTime: d.startTime,
        endTime: d.endTime,
        chord: d.chord,
        confidence: d.confidence
      }));
      const summary = summarizeChordEngineRun(
        'btc170_onnx',
        `BTC-170 ONNX (${result.device.toUpperCase()})`,
        'Log-CQT 144 bins + Bi-Directional Transformer + Viterbi funcional',
        mapped,
        elapsedMs
      );
      setChordRuns((prev) => ({ ...prev, btc170_onnx: summary }));
    },
    [audioState?.durationSec, beatAnalysis?.beats, keyEstimate]
  );

  const runNeuralBtc170 = async () => {
    if (!audioState) return;
    setGlobalError(null);
    setBusyTask('btc170');
    setProgressMsg('Iniciando inferencia BTC-170 / ChordMini ONNX…');
    const t0 = performance.now();
    try {
      const result = await runNeuralChordOnnxInference(audioState.samples, audioState.sampleRate, {
        onProgress: (ev) => setProgressMsg(ev.message)
      });
      setNeuralCache(result);
      decodeCachedNeural(
        result,
        { switchPenalty, transitionWeight, minChordProbability },
        performance.now() - t0
      );
    } catch (err) {
      setGlobalError(
        err instanceof Error
          ? `BTC-170 ONNX no pudo completarse: ${err.message}`
          : 'BTC-170 ONNX requiere conexión la primera vez para descargar los pesos.'
      );
    } finally {
      setBusyTask(null);
      setProgressMsg(null);
    }
  };

  // Re-decode cached neural probabilities immediately when sliders move
  useEffect(() => {
    if (!neuralCache) return;
    decodeCachedNeural(neuralCache, { switchPenalty, transitionWeight, minChordProbability }, 0);
  }, [neuralCache, switchPenalty, transitionWeight, minChordProbability, decodeCachedNeural]);

  // Step 05: Guitar transcription engines
  const runGuitarLocalDsp = () => {
    if (!audioState) return;
    setGlobalError(null);
    const t0 = performance.now();
    try {
      const raw = transcribeAudioBufferToGuitarTab(audioState.audioBuffer, {
        mode: guitarMode,
        sourceKind: audioState.demoKind ? 'stem' : 'fragment',
        startSec: fragmentStartSec,
        endSec: fragmentEndSec,
        tempo: tempoBpm ?? undefined,
        timeSignature: meterAnalysis?.meter,
        keyHint: keyEstimate?.key,
        title: audioState.name
      });
      const summary = summarizeGuitarTranscriptionRun(
        'local_dsp',
        'DSP Local',
        raw,
        performance.now() - t0
      );
      originalGuitarColumnsRef.current.local_dsp = raw.tabBlock.columns.map((c) => ({
        ...c,
        notes: c.notes.map((n) => ({ ...n }))
      }));
      setGuitarResults((prev) => ({ ...prev, local_dsp: { raw, summary } }));
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Fallo en DSP Local de guitarra.');
    }
  };

  const runGuitarBasicPitch = async () => {
    if (!audioState) return;
    setGlobalError(null);
    setBusyTask('basic_pitch');
    setProgressMsg('Descargando / ejecutando Basic Pitch ONNX (~230 KB)…');
    const t0 = performance.now();
    try {
      const raw = await transcribeAudioBufferWithBasicPitch(audioState.audioBuffer, {
        mode: guitarMode,
        sourceKind: audioState.demoKind ? 'stem' : 'fragment',
        startSec: fragmentStartSec,
        endSec: fragmentEndSec,
        tempo: tempoBpm ?? undefined,
        timeSignature: meterAnalysis?.meter,
        keyHint: keyEstimate?.key,
        title: audioState.name,
        onsetThreshold,
        frameThreshold,
        onProgress: (ev) => setProgressMsg(ev.message)
      });
      const summary = summarizeGuitarTranscriptionRun(
        'basic_pitch_onnx',
        'Basic Pitch ONNX',
        raw,
        performance.now() - t0
      );
      originalGuitarColumnsRef.current.basic_pitch_onnx = raw.tabBlock.columns.map((c) => ({
        ...c,
        notes: c.notes.map((n) => ({ ...n }))
      }));
      setGuitarResults((prev) => ({ ...prev, basic_pitch_onnx: { raw, summary } }));
    } catch (err) {
      setGlobalError(
        err instanceof Error ? `Basic Pitch no pudo ejecutarse: ${err.message}` : 'Error en Basic Pitch ONNX.'
      );
    } finally {
      setBusyTask(null);
      setProgressMsg(null);
    }
  };

  const runGuitarSwiftF0 = async () => {
    if (!audioState) return;
    setGlobalError(null);
    setBusyTask('swiftf0');
    setProgressMsg('Descargando / ejecutando SwiftF0 ONNX (~400 KB)…');
    const t0 = performance.now();
    try {
      const startSample = Math.max(0, Math.floor(fragmentStartSec * audioState.sampleRate));
      const endSample = Math.min(
        audioState.samples.length,
        Math.floor(Math.max(fragmentStartSec + 0.3, fragmentEndSec) * audioState.sampleRate)
      );
      const slice = audioState.samples.subarray(startSample, endSample);
      const contour = await runSwiftF0OnnxInference(slice, audioState.sampleRate, {
        onProgress: (ev) => setProgressMsg(ev.message)
      });
      setSwiftContour(contour);
      const raw = transcribeSwiftF0ContourToGuitarTab(contour, {
        mode: guitarMode,
        sourceKind: audioState.demoKind ? 'stem' : 'fragment',
        tempo: tempoBpm ?? undefined,
        timeSignature: meterAnalysis?.meter,
        keyHint: keyEstimate?.key,
        title: audioState.name,
        minConfidence
      });
      const summary = summarizeGuitarTranscriptionRun(
        'swiftf0_onnx',
        'SwiftF0 ONNX',
        raw,
        performance.now() - t0
      );
      originalGuitarColumnsRef.current.swiftf0_onnx = raw.tabBlock.columns.map((c) => ({
        ...c,
        notes: c.notes.map((n) => ({ ...n }))
      }));
      setGuitarResults((prev) => ({ ...prev, swiftf0_onnx: { raw, summary } }));
    } catch (err) {
      setGlobalError(
        err instanceof Error ? `SwiftF0 no pudo ejecutarse: ${err.message}` : 'Error en SwiftF0 ONNX.'
      );
    } finally {
      setBusyTask(null);
      setProgressMsg(null);
    }
  };

  const handleProbeExternal = async () => {
    setProbingExternal(true);
    try {
      const status = await probeExternalGuitarTranscriberAvailability();
      setExternalStatus(status);
    } finally {
      setProbingExternal(false);
    }
  };

  // Derived comparison lists
  const chordRunsList = useMemo(() => Object.values(chordRuns), [chordRuns]);
  const guitarRunsList = useMemo(() => Object.values(guitarResults), [guitarResults]);

  const savedSongReferenceChords = useMemo<ReferenceChordSegment[]>(() => {
    const raw = loadedSavedAnalysis?.chords || [];
    return raw
      .filter((c) => c && c.endTime > c.startTime && c.chord)
      .map((c) => ({ startTime: c.startTime, endTime: c.endTime, chord: c.chord }));
  }, [loadedSavedAnalysis]);

  const effectiveChordRef = useMemo<{
    id: string;
    label: string;
    segments: ReferenceChordSegment[];
  } | null>(() => {
    if (referenceRunId === 'saved_song' && savedSongReferenceChords.length > 0) {
      return {
        id: 'saved_song',
        label: `Guardado en «${selectedSong?.title || 'canción'}»`,
        segments: savedSongReferenceChords
      };
    }
    if (referenceRunId === 'synthetic' && audioState?.expectedChords) {
      return { id: 'synthetic', label: 'Referencia sintética esperada', segments: audioState.expectedChords };
    }
    if (referenceRunId !== 'auto' && chordRuns[referenceRunId]) {
      return {
        id: referenceRunId,
        label: chordRuns[referenceRunId].label,
        segments: chordRuns[referenceRunId].segments
      };
    }
    if (audioState?.expectedChords) {
      return { id: 'synthetic', label: 'Referencia sintética esperada', segments: audioState.expectedChords };
    }
    if (selectedSong && savedSongReferenceChords.length > 0) {
      return {
        id: 'saved_song',
        label: `Guardado en «${selectedSong.title}»`,
        segments: savedSongReferenceChords
      };
    }
    if (chordRuns.btc170_onnx) {
      return { id: 'btc170_onnx', label: chordRuns.btc170_onnx.label, segments: chordRuns.btc170_onnx.segments };
    }
    if (chordRuns.hpcp_viterbi) {
      return { id: 'hpcp_viterbi', label: chordRuns.hpcp_viterbi.label, segments: chordRuns.hpcp_viterbi.segments };
    }
    return null;
  }, [referenceRunId, audioState?.expectedChords, chordRuns, savedSongReferenceChords, selectedSong]);

  const activeChordOverlay = useMemo<{
    label: string;
    segments: ReferenceChordSegment[];
  } | null>(() => {
    if (effectiveChordRef && effectiveChordRef.segments.length > 0) {
      return { label: effectiveChordRef.label, segments: effectiveChordRef.segments };
    }
    if (chordRunsList.length > 0 && chordRunsList[0].segments.length > 0) {
      return { label: chordRunsList[0].label, segments: chordRunsList[0].segments };
    }
    if (savedSongReferenceChords.length > 0) {
      return {
        label: `Guardado en «${selectedSong?.title || 'canción'}»`,
        segments: savedSongReferenceChords
      };
    }
    return null;
  }, [effectiveChordRef, chordRunsList, savedSongReferenceChords, selectedSong]);

  const chordComparisons = useMemo(() => {
    if (!effectiveChordRef) return [];
    return chordRunsList
      .filter((r) => r.id !== effectiveChordRef.id)
      .map((r) => ({
        runId: r.id,
        runLabel: r.label,
        metrics: compareChordEngineRuns(effectiveChordRef.segments, r.segments)
      }));
  }, [effectiveChordRef, chordRunsList]);

  const chosenChordRunForSave = useMemo<ChordEngineRunSummary | null>(() => {
    if (selectedApplyChordId !== 'auto' && chordRuns[selectedApplyChordId]) {
      return chordRuns[selectedApplyChordId];
    }
    return chordRuns.btc170_onnx || chordRuns.hpcp_viterbi || chordRuns.template_raw || null;
  }, [selectedApplyChordId, chordRuns]);

  const chosenGuitarRunForSave = useMemo<GuitarEngineRunSummary | null>(() => {
    if (selectedApplyGuitarId !== 'auto' && guitarResults[selectedApplyGuitarId]) {
      return guitarResults[selectedApplyGuitarId].summary;
    }
    return (
      guitarResults.swiftf0_onnx?.summary ||
      guitarResults.basic_pitch_onnx?.summary ||
      guitarResults.local_dsp?.summary ||
      null
    );
  }, [selectedApplyGuitarId, guitarResults]);

  const workshopBuildInput = useMemo(
    () => ({
      tempoBpm,
      key: keyEstimate?.key ?? null,
      scale: keyEstimate?.scale ?? null,
      timeSignature: meterAnalysis?.meter ?? null,
      detuningCents: detuning?.cents ?? null,
      referenceA4Hz: refA4,
      durationSec: audioState?.durationSec ?? null,
      beats: beatAnalysis?.beats,
      downbeats: meterAnalysis?.downbeats,
      beatElasticity: elasticity,
      chosenChordRun: chosenChordRunForSave,
      chosenGuitarRun: chosenGuitarRunForSave
    }),
    [
      tempoBpm,
      keyEstimate,
      meterAnalysis,
      detuning,
      refA4,
      audioState?.durationSec,
      beatAnalysis?.beats,
      elasticity,
      chosenChordRunForSave,
      chosenGuitarRunForSave
    ]
  );

  const canSaveWorkshop = Boolean(
    tempoBpm || keyEstimate || meterAnalysis || chosenChordRunForSave || chosenGuitarRunForSave
  );

  const handleApplyToWorkshop = () => {
    if (!isAuthor) {
      onOpenAuthModal?.();
      return;
    }
    if (workshopMode === 'new') {
      if (!onCreateSongFromAudio) return;
      const payload = buildNewSongDataFromLab(
        newSongTitle || deriveCleanSongTitleFromFilename(audioState?.name),
        workshopBuildInput,
        { appendGuitarTab: appendGuitarTab && Boolean(chosenGuitarRunForSave) }
      );
      onCreateSongFromAudio(payload);
      return;
    }
    if (workshopMode === 'song' && selectedSong && onSaveSong) {
      const patched = buildSongPatchFromLab(selectedSong, workshopBuildInput, {
        applyMetadata,
        applyChordsAnalysis,
        appendGuitarTab: appendGuitarTab && Boolean(chosenGuitarRunForSave)
      });
      onSaveSong(patched);
    }
  };

  const latestDspHints = useMemo(() => {
    const preferred =
      guitarResults.basic_pitch_onnx?.raw ||
      guitarResults.swiftf0_onnx?.raw ||
      guitarResults.local_dsp?.raw;
    if (!preferred) return null;
    return buildGuitarTabDspHintsFromResult(preferred);
  }, [guitarResults]);

  const dspHintsJson = useMemo(() => (latestDspHints ? JSON.stringify(latestDspHints, null, 2) : ''), [latestDspHints]);
  const dspHintsBytes = useMemo(() => (dspHintsJson ? new Blob([dspHintsJson]).size : 0), [dspHintsJson]);

  const reportPayload = useMemo(
    () => ({
      generatedAtIso: new Date().toISOString(),
      audioName: audioState?.name ?? 'Sin audio',
      sampleRate: audioState?.sampleRate ?? 22050,
      durationSec: audioState?.durationSec ?? 0,
      fragmentStartSec,
      fragmentEndSec,
      detuningCents: detuning?.cents,
      referenceA4Hz: refA4,
      tempoBpm: tempoBpm ?? undefined,
      beatCount: beatAnalysis?.beats.length,
      onsetCount: beatAnalysis?.onsets.length,
      meter: meterAnalysis?.meter,
      elasticity,
      detectedKey: keyEstimate?.key,
      detectedMode: modalEstimate?.mode,
      chordRuns: chordRunsList,
      chordReferenceLabel: effectiveChordRef?.label,
      chordComparisons: chordComparisons.map((c) => ({ runLabel: c.runLabel, metrics: c.metrics })),
      neuralDecoderParams: { switchPenalty, transitionWeight, minChordProbability },
      guitarRuns: guitarRunsList.map((g) => g.summary),
      guitarParams: { mode: guitarMode, onsetThreshold, frameThreshold, minConfidence },
      externalStatus: externalStatus
        ? {
            configured: externalStatus.configured,
            available: externalStatus.available,
            model: externalStatus.model
          }
        : undefined
    }),
    [
      audioState,
      fragmentStartSec,
      fragmentEndSec,
      detuning,
      refA4,
      tempoBpm,
      beatAnalysis,
      meterAnalysis,
      elasticity,
      keyEstimate,
      modalEstimate,
      chordRunsList,
      effectiveChordRef,
      chordComparisons,
      switchPenalty,
      transitionWeight,
      minChordProbability,
      guitarRunsList,
      guitarMode,
      onsetThreshold,
      frameThreshold,
      minConfidence,
      externalStatus
    ]
  );

  const handleCopyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(cmd);
      window.setTimeout(() => setCopiedCmd((prev) => (prev === cmd ? null : prev)), 1800);
    } catch {
      // ignore clipboard refusal
    }
  };

  const currentModule = LAB_MODULES[activeStep];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-8">
      {/* Header */}
      <header className="space-y-4 border-b border-black/10 dark:border-white/10 pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 min-h-[40px] text-sm font-medium opacity-75 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 rounded-md px-1"
          >
            <ArrowLeft className="w-4 h-4" />
            Volver al cancionero
          </button>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <button
              type="button"
              onClick={onOpenDocs}
              className="inline-flex items-center gap-1.5 min-h-[40px] opacity-75 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 rounded-md px-1"
            >
              <BookOpen className="w-4 h-4" />
              Teoría MIR / DSP
            </button>
            {onOpenSetupWizard && (
              <button
                type="button"
                onClick={onOpenSetupWizard}
                className="inline-flex items-center gap-1.5 min-h-[40px] opacity-75 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 rounded-md px-1"
              >
                <Settings className="w-4 h-4" />
                Asistente de setup
              </button>
            )}
          </div>
        </div>

        <div className="space-y-2 max-w-3xl">
          <p className="text-xs font-mono uppercase tracking-[0.14em] opacity-60">
            Curso interactivo · Ingeniería de audio y MIR
          </p>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">
            Laboratorio de Algoritmos DSP / MIR
          </h1>
          <p className="text-sm sm:text-base opacity-80 leading-relaxed">
            Ejecuta y compara en vivo los algoritmos reales del analizador —desde el preprocesado de la señal y el cromagrama multibanda hasta BTC-170 ONNX, Basic Pitch, SwiftF0 y el contrato híbrido para FretNet / YourMT3+— a partir de un único audio.
          </p>
        </div>

        {/* Author Workshop context selector */}
        {isAuthor && (
          <div className="rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.025] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono uppercase tracking-wider opacity-65 mr-1">
                Contexto de trabajo:
              </span>
              {(
                [
                  ['lab', 'Curso / Ejemplo'],
                  ['new', 'Nueva canción'],
                  ['song', 'Canción existente']
                ] as const
              ).map(([modeId, label]) => (
                <button
                  key={modeId}
                  type="button"
                  onClick={() => {
                    setWorkshopMode(modeId);
                    if (modeId === 'lab' && !audioState) {
                      loadSyntheticDemo('progression');
                    }
                  }}
                  className={`min-h-[36px] px-3 rounded-md text-xs font-medium border transition-colors ${
                    workshopMode === modeId
                      ? 'border-amber-700/60 dark:border-amber-400/60 bg-amber-600/10 text-amber-950 dark:text-amber-100'
                      : 'border-black/10 dark:border-white/10 opacity-75 hover:opacity-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {workshopMode === 'new' && (
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs space-y-1 flex-1 min-w-[220px]">
                  <span className="block opacity-75">Título de la nueva canción</span>
                  <input
                    type="text"
                    value={newSongTitle}
                    onChange={(e) => setNewSongTitle(e.target.value)}
                    placeholder="Ej. Maqueta acústica en Sol"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-black/15 dark:border-white/15 bg-transparent text-sm"
                  />
                </label>
                <p className="text-xs opacity-70 pb-2">
                  Sube un audio o usa un ejemplo, recorre los módulos y guarda al final (o en el Módulo 07) para crear el borrador en el editor.
                </p>
              </div>
            )}

            {workshopMode === 'song' && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-end gap-3">
                  <label className="text-xs space-y-1 flex-1 min-w-[240px]">
                    <span className="block opacity-75">Selecciona canción del taller</span>
                    <select
                      value={selectedSongId}
                      onChange={(e) => {
                        stopPlayback();
                        resetDerivedState();
                        setSelectedSongId(e.target.value);
                      }}
                      className="w-full min-h-[40px] px-3 rounded-lg border border-black/15 dark:border-white/15 bg-transparent text-sm"
                    >
                      <option value="">— Elegir canción —</option>
                      {songs.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title} ({s.key || '—'} · {s.tempo ? `${s.tempo} BPM` : 'sin BPM'})
                        </option>
                      ))}
                    </select>
                  </label>
                  {selectedSong && (
                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono opacity-75 pb-2">
                      <span className="inline-flex items-center gap-1">
                        <Music2 className="w-3.5 h-3.5" />
                        Actual: {selectedSong.key || '—'} · {selectedSong.tempo ? `${selectedSong.tempo} BPM` : '—'} · {selectedSong.timeSignature || '—'}
                      </span>
                      <span>
                        Acordes guardados: {savedSongReferenceChords.length}
                      </span>
                    </div>
                  )}
                </div>
                {songAudioNotice && (
                  <p className="text-xs opacity-75">{songAudioNotice}</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Shared audio source strip */}
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac,.aiff"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-[var(--accent-primary)] text-white text-sm font-medium hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
          >
            <Upload className="w-4 h-4" />
            Subir audio
          </button>

          <button
            type="button"
            onClick={handleTogglePlayback}
            disabled={!audioState}
            className="inline-flex items-center gap-2 min-h-[42px] px-3.5 rounded-lg border border-black/15 dark:border-white/15 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
          >
            {isPlaying ? <Square className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {isPlaying ? 'Detener' : 'Escuchar recorte'}
          </button>

          <span className="text-xs opacity-60 px-1">Audio de ejemplo:</span>
          {(['progression', 'arpeggio', 'solo'] as DemoAudioKind[]).map((kind) => {
            const label =
              kind === 'progression'
                ? 'Progresión Am–F–C–G'
                : kind === 'arpeggio'
                  ? 'Arpegio Am–C'
                  : 'Solo con bend/vibrato';
            const active = audioState?.demoKind === kind;
            return (
              <button
                key={kind}
                type="button"
                onClick={() => loadSyntheticDemo(kind)}
                className={`min-h-[40px] px-3 rounded-lg text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 ${
                  active
                    ? 'border-amber-700/60 dark:border-amber-400/60 bg-amber-600/10 text-amber-950 dark:text-amber-100'
                    : 'border-black/10 dark:border-white/10 opacity-75 hover:opacity-100'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {audioState && (
          <div className="text-xs font-mono opacity-65 pt-1">
            Fuente activa: <span className="font-semibold opacity-100">{audioState.name}</span> ·{' '}
            {audioState.sampleRate} Hz · {audioState.durationSec.toFixed(2)} s
          </div>
        )}
      </header>

      {/* Curriculum Step Navigation */}
      <nav
        aria-label="Módulos del curso"
        className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 border-b border-black/10 dark:border-white/10"
      >
        {LAB_MODULES.map((mod, idx) => {
          const isActive = idx === activeStep;
          return (
            <button
              key={mod.id}
              type="button"
              onClick={() => setActiveStep(idx)}
              className={`min-h-[52px] px-3 py-2 text-left border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-600 ${
                isActive
                  ? 'border-[var(--accent-primary)] opacity-100'
                  : 'border-transparent opacity-60 hover:opacity-95'
              }`}
            >
              <span className="block text-[11px] font-mono opacity-65">{mod.number}.</span>
              <span className="block text-sm font-medium truncate">{mod.shortTitle}</span>
            </button>
          );
        })}
      </nav>

      {/* Status / Error Banner */}
      {(globalError || progressMsg) && (
        <div
          role={globalError ? 'alert' : 'status'}
          className={`flex items-start gap-2.5 px-4 py-3 rounded-lg border text-sm ${
            globalError
              ? 'border-red-500/30 bg-red-500/10 text-red-900 dark:text-red-200'
              : 'border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.04]'
          }`}
        >
          {globalError ? (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin" />
          )}
          <span>{globalError || progressMsg}</span>
        </div>
      )}

      {/* Active Step Content: Theory + Live Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left column: Scientific explanation */}
        <aside className="lg:col-span-4 space-y-5 lg:sticky lg:top-20">
          <div className="space-y-2">
            <span className="text-xs font-mono opacity-60">Módulo {currentModule.number} / 07</span>
            <h2 className="text-xl font-semibold leading-snug">{currentModule.title}</h2>
            <p className="text-sm opacity-80 leading-relaxed">{currentModule.objective}</p>
          </div>

          <div className="space-y-3 text-sm leading-relaxed opacity-85">
            {currentModule.theory.map((para, i) => (
              <p key={i}>{para}</p>
            ))}
          </div>

          <div className="rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.025] dark:bg-white/[0.03] p-3.5 space-y-1.5">
            <p className="text-[11px] font-mono uppercase tracking-wider opacity-60">
              {currentModule.formulaLabel}
            </p>
            <p className="text-xs font-mono leading-relaxed break-words">{currentModule.formula}</p>
          </div>

          <div className="space-y-2 pt-1">
            <h3 className="text-xs font-mono uppercase tracking-wider opacity-60">
              Modos de fallo habituales
            </h3>
            <ul className="space-y-1.5 text-xs opacity-80 list-disc pl-4 leading-relaxed">
              {currentModule.failureModes.map((fm, i) => (
                <li key={i}>{fm}</li>
              ))}
            </ul>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-black/10 dark:border-white/10">
            <h3 className="text-[11px] font-mono uppercase tracking-wider opacity-55">
              Implementación en este repositorio
            </h3>
            <div className="flex flex-col gap-1">
              {currentModule.sourceFiles.map((path) => (
                <code key={path} className="text-[11px] font-mono opacity-75">
                  {path}
                </code>
              ))}
            </div>
          </div>
        </aside>

        {/* Right column: Interactive live lab */}
        <section className="lg:col-span-8 space-y-6">
          {/* STEP 01: SIGNAL */}
          {activeStep === 0 && waveform && audioState && (
            <div className="space-y-6">
              <div className="space-y-3">
                <h3 className="text-base font-semibold">Envolvente y recorte A–B</h3>
                <WaveformSvg
                  buckets={waveform.buckets}
                  durationSec={waveform.durationSec}
                  fragmentStartSec={fragmentStartSec}
                  fragmentEndSec={fragmentEndSec}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <label className="space-y-1.5 text-sm">
                    <div className="flex justify-between">
                      <span className="opacity-75">Inicio recorte A</span>
                      <span className="font-mono text-xs">{fragmentStartSec.toFixed(2)} s</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0.5, Number((audioState.durationSec - 0.5).toFixed(2)))}
                      step={0.1}
                      value={fragmentStartSec}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setFragmentStartSec(v);
                        if (v >= fragmentEndSec - 0.4) {
                          setFragmentEndSec(Math.min(audioState.durationSec, v + 0.5));
                        }
                      }}
                      className="w-full accent-amber-700"
                    />
                  </label>
                  <label className="space-y-1.5 text-sm">
                    <div className="flex justify-between">
                      <span className="opacity-75">Fin recorte B</span>
                      <span className="font-mono text-xs">{fragmentEndSec.toFixed(2)} s</span>
                    </div>
                    <input
                      type="range"
                      min={Math.min(audioState.durationSec, fragmentStartSec + 0.4)}
                      max={audioState.durationSec}
                      step={0.1}
                      value={fragmentEndSec}
                      onChange={(e) => setFragmentEndSec(Number(e.target.value))}
                      className="w-full accent-amber-700"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-black/10 dark:border-white/10 pt-5">
                <div>
                  <p className="text-xs opacity-60">Frecuencia Nyquist</p>
                  <p className="text-lg font-mono font-semibold">{Math.round(waveform.sampleRate / 2)} Hz</p>
                </div>
                <div>
                  <p className="text-xs opacity-60">Nivel RMS / Pico</p>
                  <p className="text-lg font-mono font-semibold">
                    {waveform.rmsDbFs.toFixed(1)} / {waveform.peakDbFs.toFixed(1)} dB
                  </p>
                </div>
                <div>
                  <p className="text-xs opacity-60">Factor de cresta</p>
                  <p className="text-lg font-mono font-semibold">{waveform.crestFactorDb.toFixed(1)} dB</p>
                </div>
                <div>
                  <p className="text-xs opacity-60">Afinación A4</p>
                  <p className="text-lg font-mono font-semibold">
                    {detuning ? `${refA4.toFixed(1)} Hz` : '440.0 Hz'}
                  </p>
                  {detuning && (
                    <p className="text-[11px] font-mono opacity-60">
                      {detuning.cents >= 0 ? '+' : ''}
                      {detuning.cents.toFixed(1)} cents (conf. {Math.round(detuning.confidence * 100)}%)
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* STEP 02: RHYTHM */}
          {activeStep === 1 && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end gap-4">
                <label className="space-y-1 text-sm">
                  <span className="block opacity-75">Elasticidad del seguidor Ellis (2007)</span>
                  <select
                    value={elasticity}
                    onChange={(e) => setElasticity(e.target.value as BeatElasticityPreset)}
                    className="min-h-[42px] px-3 rounded-lg border border-black/15 dark:border-white/15 bg-transparent text-sm"
                  >
                    <option value="balanced">Equilibrado (balanced)</option>
                    <option value="rubato">Expresivo / flexible (rubato)</option>
                    <option value="strict">Estricto / cuantizado (strict)</option>
                  </select>
                </label>

                <button
                  type="button"
                  onClick={runRhythmAnalysis}
                  disabled={!audioState || busyTask !== null}
                  className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-[var(--accent-primary)] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50"
                >
                  {busyTask === 'rhythm' && <Loader2 className="w-4 h-4 animate-spin" />}
                  Ejecutar ritmo y compás
                </button>
              </div>

              {beatAnalysis ? (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-black/10 dark:border-white/10 pt-4">
                    <div>
                      <p className="text-xs opacity-60">Tempo estimado</p>
                      <p className="text-xl font-mono font-semibold">{(tempoBpm ?? 0).toFixed(1)} BPM</p>
                    </div>
                    <div>
                      <p className="text-xs opacity-60">Compás</p>
                      <p className="text-xl font-mono font-semibold">{meterAnalysis?.meter ?? '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs opacity-60">Beats / Onsets</p>
                      <p className="text-xl font-mono font-semibold">
                        {beatAnalysis.beats.length} / {beatAnalysis.onsets.length}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs opacity-60">Tiempo de cómputo</p>
                      <p className="text-xl font-mono font-semibold">{rhythmElapsedMs ?? 0} ms</p>
                    </div>
                  </div>
                  <BeatsTimelineSvg
                    durationSec={audioState?.durationSec ?? 1}
                    onsets={beatAnalysis.onsets}
                    beats={beatAnalysis.beats}
                    downbeats={meterAnalysis?.downbeats ?? []}
                  />
                  <p className="text-xs opacity-70">
                    Motor empleado: <code className="font-mono">{beatAnalysis.trackedBy ?? 'ellis_dp'}</code>.
                    Esta rejilla de pulsos se reutilizará automáticamente en el cromagrama síncrono al pulso (Módulo 03) y en Viterbi (Módulo 04).
                  </p>
                </div>
              ) : (
                <p className="text-sm opacity-65 border border-dashed border-black/15 dark:border-white/15 rounded-lg p-6">
                  Pulsa «Ejecutar ritmo y compás» para correr el Web Worker de ataques, programación dinámica de Ellis y estimador de compás.
                </p>
              )}
            </div>
          )}

          {/* STEP 03: CHROMA & KEY */}
          {activeStep === 2 && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={runChromaAnalysis}
                  disabled={!audioState}
                  className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-[var(--accent-primary)] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50"
                >
                  Calcular cromagrama y tonalidad
                </button>
                {chromaWindows.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Banda del cromagrama">
                    {(
                      [
                        ['chroma', 'Total'],
                        ['bassChroma', 'Bajos (40–180 Hz)'],
                        ['midChroma', 'Medios (180–1200 Hz)'],
                        ['highChroma', 'Agudos']
                      ] as Array<[ChromaBandMode, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={chromaBand === id}
                        onClick={() => setChromaBand(id)}
                        className={`min-h-[38px] px-2.5 rounded-md text-xs border transition-colors ${
                          chromaBand === id
                            ? 'border-amber-700/60 dark:border-amber-400/60 bg-amber-600/10 font-medium'
                            : 'border-black/10 dark:border-white/10 opacity-70 hover:opacity-100'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {chromaWindows.length > 0 ? (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-black/10 dark:border-white/10 pt-4">
                    <div>
                      <p className="text-xs opacity-60">Tonalidad K-S</p>
                      <p className="text-xl font-mono font-semibold">
                        {keyEstimate?.key ?? '—'} {keyEstimate?.scale ?? ''}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs opacity-60">Modo detectado</p>
                      <p className="text-lg font-mono font-semibold">{modalEstimate?.mode ?? '—'}</p>
                      {modalEstimate && (
                        <p className="text-[11px] font-mono opacity-60">r = {modalEstimate.score.toFixed(3)}</p>
                      )}
                    </div>
                    <div>
                      <p className="text-xs opacity-60">Ventanas</p>
                      <p className="text-xl font-mono font-semibold">{chromaWindows.length}</p>
                    </div>
                    <div>
                      <p className="text-xs opacity-60">Tiempo de cómputo</p>
                      <p className="text-xl font-mono font-semibold">{chromaElapsedMs ?? 0} ms</p>
                    </div>
                  </div>
                  <ChromagramHeatmapSvg
                    windows={chromaWindows}
                    avgChroma={avgChroma}
                    band={chromaBand}
                  />
                  {modalEstimate && (
                    <p className="text-xs opacity-75">
                      Acordes diatónicos sugeridos:{' '}
                      <span className="font-mono font-medium">
                        {modalEstimate.harmonicChords.join(' · ')}
                      </span>
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-sm opacity-65 border border-dashed border-black/15 dark:border-white/15 rounded-lg p-6">
                  Calcula el cromagrama multibanda para inspeccionar cómo se reparte la energía armónica entre las 12 clases de altura y comprobar el ajuste Krumhansl-Schmuckler.
                </p>
              )}
            </div>
          )}

          {/* STEP 04: CHORDS COMPARISON */}
          {activeStep === 3 && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={runTemplateRaw}
                  disabled={!audioState}
                  className="min-h-[42px] px-3.5 rounded-lg border border-black/15 dark:border-white/15 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5"
                >
                  1. Template Raw
                </button>
                <button
                  type="button"
                  onClick={runHpcpViterbi}
                  disabled={!audioState}
                  className="min-h-[42px] px-3.5 rounded-lg border border-black/15 dark:border-white/15 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5"
                >
                  2. HPCP + Viterbi
                </button>
                <button
                  type="button"
                  onClick={runNeuralBtc170}
                  disabled={!audioState || busyTask !== null}
                  className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-[var(--accent-primary)] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50"
                >
                  {busyTask === 'btc170' && <Loader2 className="w-4 h-4 animate-spin" />}
                  3. BTC-170 ONNX
                </button>
              </div>

              {/* Interactive neural decoder hyperparameters */}
              <div className="rounded-lg border border-black/10 dark:border-white/10 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-mono uppercase tracking-wider opacity-70">
                    Hiperparámetros Viterbi neuronal (BTC-170)
                  </p>
                  <span className="text-[11px] opacity-60">
                    {neuralCache
                      ? 'En caché: mover los sliders re-decodifica al instante'
                      : 'Ejecuta BTC-170 para ver el efecto en vivo'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <label className="text-xs space-y-1">
                    <div className="flex justify-between">
                      <span>switchPenalty</span>
                      <span className="font-mono">{switchPenalty.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={1.2}
                      step={0.01}
                      value={switchPenalty}
                      onChange={(e) => setSwitchPenalty(Number(e.target.value))}
                      className="w-full accent-amber-700"
                    />
                  </label>
                  <label className="text-xs space-y-1">
                    <div className="flex justify-between">
                      <span>transitionWeight</span>
                      <span className="font-mono">{transitionWeight.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={transitionWeight}
                      onChange={(e) => setTransitionWeight(Number(e.target.value))}
                      className="w-full accent-amber-700"
                    />
                  </label>
                  <label className="text-xs space-y-1">
                    <div className="flex justify-between">
                      <span>minChordProbability</span>
                      <span className="font-mono">{minChordProbability.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.02}
                      max={0.45}
                      step={0.01}
                      value={minChordProbability}
                      onChange={(e) => setMinChordProbability(Number(e.target.value))}
                      className="w-full accent-amber-700"
                    />
                  </label>
                </div>
              </div>

              {(chordRunsList.length > 0 || audioState?.expectedChords || savedSongReferenceChords.length > 0) && (
                <div className="space-y-5">
                  <ChordLanesCompareSvg
                    durationSec={audioState?.durationSec ?? 1}
                    runs={[
                      ...(audioState?.expectedChords
                        ? [
                            {
                              id: 'synthetic',
                              label: 'Referencia esperada (audio sintético)',
                              segments: audioState.expectedChords
                            }
                          ]
                        : []),
                      ...(selectedSong && savedSongReferenceChords.length > 0
                        ? [
                            {
                              id: 'saved_song',
                              label: `Guardado en «${selectedSong.title}»`,
                              segments: savedSongReferenceChords
                            }
                          ]
                        : []),
                      ...chordRunsList.map((r) => ({ id: r.id, label: r.label, segments: r.segments }))
                    ]}
                  />

                  {chordRunsList.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-black/15 dark:border-white/15 text-left opacity-65">
                            <th className="py-2 pr-3 font-medium">Motor</th>
                            <th className="py-2 px-2 text-right font-medium">Seg.</th>
                            <th className="py-2 px-2 text-right font-medium">Dur. media</th>
                            <th className="py-2 px-2 text-right font-medium">Únicos</th>
                            <th className="py-2 px-2 text-right font-medium">Slash</th>
                            <th className="py-2 px-2 text-right font-medium">Conf.</th>
                            <th className="py-2 pl-2 text-right font-medium">ms</th>
                          </tr>
                        </thead>
                        <tbody className="font-mono">
                          {chordRunsList.map((r) => (
                            <tr key={r.id} className="border-b border-black/5 dark:border-white/5">
                              <td className="py-2 pr-3 font-sans font-medium">{r.label}</td>
                              <td className="py-2 px-2 text-right">{r.segmentCount}</td>
                              <td className="py-2 px-2 text-right">{r.avgDurationSec.toFixed(2)}s</td>
                              <td className="py-2 px-2 text-right">{r.uniqueChords.length}</td>
                              <td className="py-2 px-2 text-right">{r.slashCount}</td>
                              <td className="py-2 px-2 text-right">{Math.round(r.meanConfidence * 100)}%</td>
                              <td className="py-2 pl-2 text-right">{r.elapsedMs}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {chordComparisons.length > 0 && effectiveChordRef && (
                    <div className="space-y-2 pt-2 border-t border-black/10 dark:border-white/10">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium">Métricas de alineamiento MIR</span>
                        <label className="inline-flex items-center gap-2">
                          <span className="opacity-65">Referencia:</span>
                          <select
                            value={referenceRunId}
                            onChange={(e) => setReferenceRunId(e.target.value)}
                            className="min-h-[34px] px-2 rounded border border-black/15 dark:border-white/15 bg-transparent text-xs"
                          >
                            <option value="auto">Automática ({effectiveChordRef.label})</option>
                            {audioState?.expectedChords && (
                              <option value="synthetic">Referencia sintética esperada</option>
                            )}
                            {selectedSong && savedSongReferenceChords.length > 0 && (
                              <option value="saved_song">Guardado en «{selectedSong.title}»</option>
                            )}
                            {chordRunsList.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-black/15 dark:border-white/15 text-left opacity-65">
                              <th className="py-2 pr-3 font-medium">Motor evaluado</th>
                              <th className="py-2 px-2 text-right font-medium">Root Accuracy</th>
                              <th className="py-2 px-2 text-right font-medium">WCSR</th>
                              <th className="py-2 pl-2 text-right font-medium">Slash FP Rate</th>
                            </tr>
                          </thead>
                          <tbody className="font-mono">
                            {chordComparisons.map((c) => (
                              <tr key={c.runId} className="border-b border-black/5 dark:border-white/5">
                                <td className="py-2 pr-3 font-sans font-medium">{c.runLabel}</td>
                                <td className="py-2 px-2 text-right">{(c.metrics.rootAccuracy * 100).toFixed(1)}%</td>
                                <td className="py-2 px-2 text-right">{(c.metrics.wcsr * 100).toFixed(1)}%</td>
                                <td className="py-2 pl-2 text-right">
                                  {(c.metrics.slashFalsePositiveRate * 100).toFixed(1)}%
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* STEP 05: GUITAR TRANSCRIPTION */}
          {activeStep === 4 && (
            <div className="space-y-6">
              <div className="rounded-lg border border-black/10 dark:border-white/10 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="opacity-70">Modo:</span>
                    {(['arpeggio', 'solo'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setGuitarMode(m)}
                        className={`min-h-[36px] px-3 rounded-md border ${
                          guitarMode === m
                            ? 'border-amber-700/60 dark:border-amber-400/60 bg-amber-600/10 font-medium'
                            : 'border-black/10 dark:border-white/10 opacity-70'
                        }`}
                      >
                        {m === 'arpeggio' ? 'Arpegio / polifónico' : 'Solo / monofónico'}
                      </button>
                    ))}
                  </div>
                  <span className="text-xs font-mono opacity-65">
                    Fragmento A–B: {fragmentStartSec.toFixed(1)}s – {fragmentEndSec.toFixed(1)}s
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <label className="text-xs space-y-1">
                    <div className="flex justify-between">
                      <span>onsetThreshold (BP)</span>
                      <span className="font-mono">{onsetThreshold.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.15}
                      max={0.8}
                      step={0.01}
                      value={onsetThreshold}
                      onChange={(e) => setOnsetThreshold(Number(e.target.value))}
                      className="w-full accent-amber-700"
                    />
                  </label>
                  <label className="text-xs space-y-1">
                    <div className="flex justify-between">
                      <span>frameThreshold (BP)</span>
                      <span className="font-mono">{frameThreshold.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={0.65}
                      step={0.01}
                      value={frameThreshold}
                      onChange={(e) => setFrameThreshold(Number(e.target.value))}
                      className="w-full accent-amber-700"
                    />
                  </label>
                  <label className="text-xs space-y-1">
                    <div className="flex justify-between">
                      <span>minConfidence (SwiftF0)</span>
                      <span className="font-mono">{minConfidence.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={0.9}
                      step={0.01}
                      value={minConfidence}
                      onChange={(e) => setMinConfidence(Number(e.target.value))}
                      className="w-full accent-amber-700"
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={runGuitarLocalDsp}
                  disabled={!audioState}
                  className="min-h-[42px] px-3.5 rounded-lg border border-black/15 dark:border-white/15 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5"
                >
                  1. DSP Local
                </button>
                <button
                  type="button"
                  onClick={runGuitarBasicPitch}
                  disabled={!audioState || busyTask !== null}
                  className="inline-flex items-center gap-2 min-h-[42px] px-3.5 rounded-lg border border-black/15 dark:border-white/15 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
                >
                  {busyTask === 'basic_pitch' && <Loader2 className="w-4 h-4 animate-spin" />}
                  2. Basic Pitch ONNX
                </button>
                <button
                  type="button"
                  onClick={runGuitarSwiftF0}
                  disabled={!audioState || busyTask !== null}
                  className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-[var(--accent-primary)] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50"
                >
                  {busyTask === 'swiftf0' && <Loader2 className="w-4 h-4 animate-spin" />}
                  3. SwiftF0 ONNX
                </button>
              </div>

              {swiftContour && (
                <div className="space-y-2">
                  <p className="text-xs font-medium opacity-75">
                    Contorno continuo de altura detectado por SwiftF0
                  </p>
                  <PitchContourSvg contour={swiftContour} />
                </div>
              )}

              {guitarRunsList.length > 0 ? (
                <div className="space-y-6">
                  <div className="rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold">Escuchar y comparar</span>
                        <span className="text-[11px] opacity-60">
                          Síntesis Karplus-Strong de cada tablatura frente al fragmento original
                        </span>
                      </div>
                      {activeChordOverlay && (
                        <button
                          type="button"
                          onClick={() => setShowChordsOnTab((prev) => !prev)}
                          className={`inline-flex items-center gap-1.5 min-h-[28px] px-2.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                            showChordsOnTab
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                              : 'border-black/15 dark:border-white/15 opacity-75 hover:opacity-100'
                          }`}
                          title={`Fuente de acordes: ${activeChordOverlay.label}`}
                        >
                          <Music2 className="w-3 h-3" />
                          <span>
                            {showChordsOnTab
                              ? `Acordes sobre tab (${activeChordOverlay.label})`
                              : 'Mostrar acordes sobre tab'}
                          </span>
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleTogglePlayback}
                        disabled={!audioState}
                        className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border text-xs font-medium transition-colors ${
                          isPlaying
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                            : 'border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5'
                        }`}
                      >
                        {isPlaying ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        {isPlaying ? 'Detener original' : 'Audio original'}
                      </button>
                      {guitarRunsList.map(({ raw, summary }) => {
                        const isThisPlaying = playingGuitarId === summary.id;
                        const hasNotes = summary.totalNotes > 0;
                        return (
                          <button
                            key={summary.id}
                            type="button"
                            onClick={() => handleToggleGuitarPlayback(summary.id, raw)}
                            disabled={!hasNotes}
                            className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border text-xs font-medium transition-colors disabled:opacity-40 ${
                              isThisPlaying
                                ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                                : 'border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5'
                            }`}
                          >
                            {isThisPlaying ? (
                              <Square className="w-3.5 h-3.5" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                            {summary.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-black/15 dark:border-white/15 text-left opacity-65">
                          <th className="py-2 pr-3 font-medium">Motor</th>
                          <th className="py-2 px-2 text-right font-medium">Notas</th>
                          <th className="py-2 px-2 text-right font-medium">Polif. máx</th>
                          <th className="py-2 px-2 text-right font-medium">Bends</th>
                          <th className="py-2 px-2 text-right font-medium">Vibratos</th>
                          <th className="py-2 px-2 text-right font-medium">Slides</th>
                          <th className="py-2 px-2 text-right font-medium">Ligados</th>
                          <th className="py-2 pl-2 text-right font-medium">ms</th>
                        </tr>
                      </thead>
                      <tbody className="font-mono">
                        {guitarRunsList.map(({ summary }) => (
                          <tr key={summary.id} className="border-b border-black/5 dark:border-white/5">
                            <td className="py-2 pr-3 font-sans font-medium">{summary.label}</td>
                            <td className="py-2 px-2 text-right">{summary.totalNotes}</td>
                            <td className="py-2 px-2 text-right">{summary.maxPolyphony}</td>
                            <td className="py-2 px-2 text-right">{summary.bendCount}</td>
                            <td className="py-2 px-2 text-right">{summary.vibratoCount}</td>
                            <td className="py-2 px-2 text-right">{summary.slideCount}</td>
                            <td className="py-2 px-2 text-right">{summary.legatoCount}</td>
                            <td className="py-2 pl-2 text-right">{summary.elapsedMs}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="grid grid-cols-1 gap-4">
                    {guitarRunsList.map(({ raw, summary }) => {
                      const isThisPlaying = playingGuitarId === summary.id;
                      const isFingeringOpen = expandedFingeringId === summary.id;
                      const hasNotes = summary.totalNotes > 0;
                      const hasOwnChords = raw.tabBlock.columns.some((c) => Boolean(c.chord));
                      const displayTabBlock: ParsedTabBlock =
                        showChordsOnTab &&
                        !hasOwnChords &&
                        activeChordOverlay &&
                        activeChordOverlay.segments.length > 0 &&
                        hasNotes
                          ? {
                              ...raw.tabBlock,
                              columns: alignChordsToTabColumns(
                                raw.tabBlock.columns,
                                activeChordOverlay.segments,
                                raw.tabBlock.tempo || raw.tempo || tempoBpm || 96,
                                fragmentStartSec
                              )
                            }
                          : raw.tabBlock;
                      const displayAsciiSnippet = hasNotes
                        ? serializeTabBlockToAscii(displayTabBlock, true)
                        : summary.asciiSnippet;
                      return (
                        <div
                          key={summary.id}
                          className={`rounded-lg border p-3.5 space-y-2.5 transition-colors ${
                            isThisPlaying
                              ? 'border-[var(--accent-primary)]'
                              : 'border-black/10 dark:border-white/10'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold">{summary.label}</span>
                              <button
                                type="button"
                                onClick={() => handleToggleGuitarPlayback(summary.id, raw)}
                                disabled={!hasNotes}
                                className={`inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-md border text-[11px] font-medium transition-colors disabled:opacity-40 cursor-pointer ${
                                  isThisPlaying
                                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                                    : 'border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5'
                                }`}
                              >
                                {isThisPlaying ? (
                                  <Square className="w-3 h-3" />
                                ) : (
                                  <Play className="w-3 h-3" />
                                )}
                                {isThisPlaying ? 'Detener' : 'Escuchar'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedFingeringId((prev) =>
                                    prev === summary.id ? null : summary.id
                                  )
                                }
                                disabled={!hasNotes}
                                className={`inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-md border text-[11px] font-medium transition-colors disabled:opacity-40 cursor-pointer ${
                                  isFingeringOpen
                                    ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                                    : 'border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5'
                                }`}
                              >
                                <SlidersHorizontal className="w-3 h-3" />
                                <span>Digitación / CAGED</span>
                              </button>
                            </div>
                            <span className="font-mono opacity-60">{summary.notesSummary}</span>
                          </div>
                          {hasNotes && (
                            <TabDiagramBlock
                              tab={displayTabBlock}
                              tempo={displayTabBlock.tempo || raw.tempo}
                              timeSignature={displayTabBlock.timeSignature}
                              compact
                            />
                          )}
                          <pre className="text-[11px] leading-relaxed font-mono overflow-x-auto bg-black/[0.03] dark:bg-white/[0.04] rounded p-3">
                            {displayAsciiSnippet || '(sin notas detectadas en el fragmento)'}
                          </pre>
                          {isFingeringOpen && hasNotes && (
                            <FretboardPositionEditor
                              compact
                              columns={raw.tabBlock.columns}
                              originalColumns={originalGuitarColumnsRef.current[summary.id]}
                              openMidi={raw.tabBlock.openMidi}
                              stringNames={raw.tabBlock.stringNames}
                              keyHint={keyEstimate?.key || raw.detectedKey}
                              onChangeColumns={(nextColumns) => {
                                setGuitarResults((prev) => {
                                  const existing = prev[summary.id];
                                  if (!existing) return prev;
                                  const updatedRaw = rebuildGuitarTabResultWithColumns(
                                    existing.raw,
                                    nextColumns
                                  );
                                  const updatedSummary = summarizeGuitarTranscriptionRun(
                                    existing.summary.id,
                                    existing.summary.label,
                                    updatedRaw,
                                    existing.summary.elapsedMs
                                  );
                                  return {
                                    ...prev,
                                    [summary.id]: { raw: updatedRaw, summary: updatedSummary }
                                  };
                                });
                              }}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p className="text-sm opacity-65 border border-dashed border-black/15 dark:border-white/15 rounded-lg p-6">
                  Prueba el audio «Arpegio Am–C» con Basic Pitch frente a SwiftF0, o el «Solo con bend/vibrato» para observar cómo SwiftF0 traza la curva continua f₀(t) y etiqueta b y ~.
                </p>
              )}
            </div>
          )}

          {/* STEP 06: HYBRID & EXTERNAL */}
          {activeStep === 5 && (
            <div className="space-y-6">
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-black/15 dark:border-white/15 text-left opacity-65">
                      <th className="py-2 pr-3 font-medium">Motor</th>
                      <th className="py-2 px-2 font-medium">Ejecución</th>
                      <th className="py-2 px-2 font-medium">Tamaño</th>
                      <th className="py-2 px-2 font-medium">Polifonía</th>
                      <th className="py-2 px-2 font-medium">Articulaciones</th>
                      <th className="py-2 pl-2 font-medium">Diapasón</th>
                    </tr>
                  </thead>
                  <tbody>
                    {GUITAR_ENGINE_COMPARISON_MATRIX.map((row) => (
                      <tr key={row.engine} className="border-b border-black/5 dark:border-white/5 align-top">
                        <td className="py-2.5 pr-3 font-semibold">{row.engine}</td>
                        <td className="py-2.5 px-2 opacity-80">{row.runsWhere}</td>
                        <td className="py-2.5 px-2 font-mono opacity-80">{row.modelSize}</td>
                        <td className="py-2.5 px-2 opacity-80">{row.polyphony}</td>
                        <td className="py-2.5 px-2 opacity-80">{row.articulations}</td>
                        <td className="py-2.5 pl-2 opacity-80">{row.fretboardAssignment}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Live dspHints preview */}
              <div className="space-y-2 border-t border-black/10 dark:border-white/10 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Contrato JSON dspHints generado en vivo</h3>
                  {latestDspHints && (
                    <span className="text-xs font-mono opacity-65">
                      {latestDspHints.steps.length} pasos · {dspHintsBytes} / 24 000 bytes
                    </span>
                  )}
                </div>
                {dspHintsJson ? (
                  <pre className="text-[11px] font-mono max-h-72 overflow-auto rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.025] dark:bg-white/[0.03] p-3">
                    {dspHintsJson}
                  </pre>
                ) : (
                  <p className="text-xs opacity-70 border border-dashed border-black/15 dark:border-white/15 rounded-lg p-4">
                    Ejecuta cualquiera de los motores de guitarra en el Módulo 05 para inspeccionar el JSON saneado exacto que se enviaría a Gemini o se contrastaría frente a FretNet / YourMT3+.
                  </p>
                )}
              </div>

              {/* External probe */}
              <div className="rounded-lg border border-black/10 dark:border-white/10 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold">Estado del backend externo (FretNet / YourMT3+)</h3>
                    <p className="text-xs opacity-70">
                      Consulta <code className="font-mono">/api/transcribe-guitar-tab/external/status</code> en tu instancia.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleProbeExternal}
                    disabled={probingExternal}
                    className="inline-flex items-center gap-2 min-h-[40px] px-3.5 rounded-lg border border-black/15 dark:border-white/15 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${probingExternal ? 'animate-spin' : ''}`} />
                    Comprobar servicio
                  </button>
                </div>
                {externalStatus && (
                  <div className="text-xs font-mono opacity-80 space-y-1">
                    <p>
                      Configurado: {externalStatus.configured ? 'Sí' : 'No'} · Disponible:{' '}
                      {externalStatus.available ? 'Sí' : 'No'} · Modelo: {externalStatus.model} · Diapasón nativo:{' '}
                      {externalStatus.supportsFretboard ? 'Sí' : 'No'}
                    </p>
                    {externalStatus.reason && <p className="opacity-70">{externalStatus.reason}</p>}
                  </div>
                )}
                <p className="text-xs opacity-65">
                  Guías de despliegue en el repositorio: <code className="font-mono">docs/deployment/TRANSCRIPTION_SERVICES_GUIDE.md</code>,{' '}
                  <code className="font-mono">TRANSCRIPTION_FRETNET.md</code> y <code className="font-mono">TRANSCRIPTION_YOURMT3.md</code>.
                </p>
              </div>
            </div>
          )}

          {/* STEP 07: REPORT */}
          {activeStep === 6 && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-b border-black/10 dark:border-white/10 pb-5">
                <div>
                  <p className="text-xs opacity-60">Ritmo</p>
                  <p className="text-lg font-mono font-semibold">
                    {tempoBpm ? `${tempoBpm.toFixed(0)} BPM` : 'Pendiente'}
                  </p>
                </div>
                <div>
                  <p className="text-xs opacity-60">Tonalidad</p>
                  <p className="text-lg font-mono font-semibold">{keyEstimate?.key ?? 'Pendiente'}</p>
                </div>
                <div>
                  <p className="text-xs opacity-60">Motores acordes</p>
                  <p className="text-lg font-mono font-semibold">{chordRunsList.length} / 3</p>
                </div>
                <div>
                  <p className="text-xs opacity-60">Motores guitarra</p>
                  <p className="text-lg font-mono font-semibold">{guitarRunsList.length} / 3</p>
                </div>
              </div>

              {/* Workshop Apply / Create Panel */}
              {isAuthor && (workshopMode === 'new' || (workshopMode === 'song' && selectedSong)) && (
                <div className="rounded-lg border border-black/15 dark:border-white/15 bg-black/[0.02] dark:bg-white/[0.025] p-4 space-y-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold">
                      {workshopMode === 'new'
                        ? 'Crear nueva canción en el taller'
                        : `Aplicar resultados a «${selectedSong?.title}»`}
                    </h3>
                    <p className="text-xs opacity-70">
                      Elige qué motores de acordes y guitarra prefieres guardar en la canción tras compararlos en los módulos anteriores.
                    </p>
                  </div>

                  {workshopMode === 'new' && (
                    <label className="text-xs space-y-1 block">
                      <span className="block opacity-75">Título de la canción</span>
                      <input
                        type="text"
                        value={newSongTitle}
                        onChange={(e) => setNewSongTitle(e.target.value)}
                        placeholder={deriveCleanSongTitleFromFilename(audioState?.name)}
                        className="w-full max-w-md min-h-[40px] px-3 rounded-lg border border-black/15 dark:border-white/15 bg-transparent text-sm"
                      />
                    </label>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <label className="space-y-1">
                      <span className="block opacity-75">Motor de acordes a guardar</span>
                      <select
                        value={selectedApplyChordId}
                        onChange={(e) => setSelectedApplyChordId(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 rounded-md border border-black/15 dark:border-white/15 bg-transparent text-xs"
                      >
                        <option value="auto">
                          Automático ({chosenChordRunForSave?.label || 'ninguno ejecutado'})
                        </option>
                        {chordRunsList.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.label} ({r.segmentCount} seg.)
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="block opacity-75">Motor de tablatura (opcional)</span>
                      <select
                        value={selectedApplyGuitarId}
                        onChange={(e) => setSelectedApplyGuitarId(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 rounded-md border border-black/15 dark:border-white/15 bg-transparent text-xs"
                      >
                        <option value="auto">
                          Automático ({chosenGuitarRunForSave?.label || 'ninguno ejecutado'})
                        </option>
                        {guitarRunsList.map(({ summary }) => (
                          <option key={summary.id} value={summary.id}>
                            {summary.label} ({summary.totalNotes} notas)
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="space-y-2 text-xs">
                    {workshopMode === 'song' && (
                      <>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={applyMetadata}
                            onChange={(e) => setApplyMetadata(e.target.checked)}
                            className="accent-amber-700"
                          />
                          <span>
                            Actualizar tempo, tonalidad, compás y afinación A4
                            {selectedSong && (tempoBpm || keyEstimate || meterAnalysis) && (
                              <span className="font-mono opacity-65 ml-1">
                                ({selectedSong.key || '—'}→{keyEstimate?.key || selectedSong.key || '—'},{' '}
                                {selectedSong.tempo || '—'}→{tempoBpm ? Math.round(tempoBpm) : selectedSong.tempo || '—'} BPM)
                              </span>
                            )}
                          </span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={applyChordsAnalysis}
                            onChange={(e) => setApplyChordsAnalysis(e.target.checked)}
                            className="accent-amber-700"
                          />
                          <span>
                            Guardar análisis de audio y acordes del motor seleccionado en la canción
                          </span>
                        </label>
                      </>
                    )}
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={appendGuitarTab}
                        onChange={(e) => setAppendGuitarTab(e.target.checked)}
                        disabled={!chosenGuitarRunForSave}
                        className="accent-amber-700"
                      />
                      <span className={!chosenGuitarRunForSave ? 'opacity-50' : ''}>
                        Anexar la tablatura de guitarra transcrita
                        {!chosenGuitarRunForSave ? ' (ejecuta el Módulo 05)' : ''}
                      </span>
                    </label>
                  </div>

                  <button
                    type="button"
                    onClick={handleApplyToWorkshop}
                    disabled={!canSaveWorkshop}
                    className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-[var(--accent-primary)] text-white text-sm font-medium hover:opacity-90 disabled:opacity-45"
                  >
                    {workshopMode === 'new' ? <Plus className="w-4 h-4" /> : <Save className="w-4 h-4" />}
                    {workshopMode === 'new'
                      ? 'Crear canción en el taller'
                      : `Guardar en «${selectedSong?.title}» y abrir editor`}
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    triggerTextDownload(
                      buildLabReportMarkdown(reportPayload),
                      'informe-laboratorio-dsp-mir.md',
                      'text/markdown;charset=utf-8'
                    )
                  }
                  className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-[var(--accent-primary)] text-white text-sm font-medium hover:opacity-90"
                >
                  <Download className="w-4 h-4" />
                  Descargar informe (.md)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerTextDownload(
                      JSON.stringify(reportPayload, null, 2),
                      'informe-laboratorio-dsp-mir.json',
                      'application/json;charset=utf-8'
                    )
                  }
                  className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg border border-black/15 dark:border-white/15 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <Download className="w-4 h-4" />
                  Descargar datos (.json)
                </button>
              </div>

              <div className="space-y-3 pt-2">
                <h3 className="text-sm font-semibold">Reproducción en línea de comandos (corpus golden)</h3>
                {[
                  'node scripts/benchmark-analysis.mjs benchmark/golden',
                  'npx tsx scripts/grid-search-btc170.ts benchmark/golden'
                ].map((cmd) => (
                  <div
                    key={cmd}
                    className="flex items-center justify-between gap-3 rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.025] dark:bg-white/[0.03] px-3 py-2.5"
                  >
                    <code className="text-xs font-mono break-all">{cmd}</code>
                    <button
                      type="button"
                      onClick={() => handleCopyCommand(cmd)}
                      aria-label={`Copiar comando ${cmd}`}
                      className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded text-xs opacity-75 hover:opacity-100 shrink-0"
                    >
                      {copiedCmd === cmd ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                      {copiedCmd === cmd ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Step Footer Navigation */}
          <div className="flex items-center justify-between pt-6 border-t border-black/10 dark:border-white/10">
            <button
              type="button"
              onClick={() => setActiveStep((s) => Math.max(0, s - 1))}
              disabled={activeStep === 0}
              className="inline-flex items-center gap-2 min-h-[42px] px-3.5 rounded-lg border border-black/15 dark:border-white/15 text-sm font-medium disabled:opacity-35 hover:bg-black/5 dark:hover:bg-white/5"
            >
              <ArrowLeft className="w-4 h-4" />
              Módulo anterior
            </button>
            <button
              type="button"
              onClick={() => setActiveStep((s) => Math.min(LAB_MODULES.length - 1, s + 1))}
              disabled={activeStep === LAB_MODULES.length - 1}
              className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-[var(--accent-primary)] text-white text-sm font-medium disabled:opacity-35 hover:opacity-90"
            >
              Siguiente módulo
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};

export default AlgorithmLabPage;
