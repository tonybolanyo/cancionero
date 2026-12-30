import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Cloud,
  Cpu,
  FileAudio,
  Guitar,
  Music,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  UploadCloud,
  Wand2,
  X
} from 'lucide-react';
import { AccessibleModal } from '../modals/AccessibleModal';
import { TabDiagramBlock } from '../TabDiagramBlock';
import { FretboardPositionEditor } from '../audio/FretboardPositionEditor';
import type { AudioTake } from '../../types/song';
import {
  ParsedTabBlock,
  TabColumn,
  serializeTabBlockToAscii,
  serializeTabBlockToCompact
} from '../../lib/music/tabNotation';
import {
  GuitarTabAudioSourceKind,
  GuitarTabTranscriptionMode,
  GuitarTabTranscriptionResult,
  RhythmQuantizeGrid,
  estimateBpmFromAudioSamples,
  normalizeExternalGuitarTabResponse,
  normalizeGeminiGuitarTabResponse,
  transcribeAudioBufferToGuitarTab,
  transcribeAudioBufferWithBasicPitch,
  transcribeAudioBufferWithSwiftF0
} from '../../lib/music/guitarTabTranscriber';
import { isBasicPitchModelCached } from '../../lib/audio/basicPitch';
import { isSwiftF0ModelCached } from '../../lib/audio/swiftF0';
import {
  type ExternalGuitarTranscriberStatus,
  probeExternalGuitarTranscriberAvailability
} from '../../lib/audio/externalGuitarTranscriber';
import { buildGuitarTabDspHintsFromResult } from '../../lib/audio/guitarDspHints';
import { loadCalibrationProfile } from '../../lib/audio/calibrationConfig';
import { loadLocalStemBlob, type StoredStemEntry } from '../../lib/audio/stemStorage';
import {
  decodeAudioFileToBuffer,
  extractAudioFragmentSamples,
  sliceAudioBufferToWavFile
} from '../../lib/audio/wavEncoder';
import {
  AUDIO_FILE_INPUT_ACCEPT,
  SUPPORTED_AUDIO_SHORT_LABEL,
  isSupportedAudioFile
} from '../../lib/audio/audioFormats';
import {
  requestExternalGuitarTabTranscription,
  requestServerGuitarTabTranscription
} from '../../lib/audio/serverAudioClient';
import { useAuth } from '../../context/AuthContext';
import { TabOutputFormat } from './TabBuilderModal';
import { TabRhythmControls, TIME_SIGNATURE_OPTIONS } from './TabRhythmControls';
import { TabInsertionLocationPicker } from './TabInsertionLocationPicker';
import { TabInsertionTarget } from '../../utils/tabInsertion';
import {
  MIN_FRAGMENT_DURATION_SEC,
  clampFragmentRange,
  formatTimecodeMs,
  roundToMs
} from '../../lib/audio/timecode';
import { PreviewPlayMode, WaveformFragmentSelector } from './WaveformFragmentSelector';

export interface GuitarTabTranscriberModalProps {
  isOpen: boolean;
  onClose: () => void;
  tuning: string;
  tempo: number;
  timeSignature?: string;
  keySignature?: string;
  lyrics?: string;
  cursorOffset?: number;
  songAudioFile?: File | null;
  songAudioUrl?: string;
  songAudioLabel?: string;
  availableTakes?: AudioTake[];
  activeTakeId?: string | null;
  onSelectTake?: (takeId: string) => void;
  initialLoopStart?: number | null;
  initialLoopEnd?: number | null;
  hasServerApiKey?: boolean | null;
  backendConsent?: boolean;
  onBackendConsentChange?: (val: boolean) => void;
  onInsertTab: (snippet: string, target?: TabInsertionTarget) => void;
  onOpenInBuilder?: (tab: ParsedTabBlock) => void;
}

// Timecode formatting now uses formatTimecodeMs (MM:SS:mmm) from ../../lib/audio/timecode

export const GuitarTabTranscriberModal: React.FC<GuitarTabTranscriberModalProps> = ({
  isOpen,
  onClose,
  tuning,
  tempo,
  timeSignature = '4/4',
  keySignature,
  lyrics = '',
  cursorOffset,
  songAudioFile = null,
  songAudioUrl = '',
  songAudioLabel,
  availableTakes = [],
  activeTakeId = null,
  onSelectTake,
  initialLoopStart = null,
  initialLoopEnd = null,
  hasServerApiKey = null,
  backendConsent: externalConsent,
  onBackendConsentChange,
  onInsertTab,
  onOpenInBuilder
}) => {
  const { token } = useAuth();
  const titleId = useId();
  const stemInputRef = useRef<HTMLInputElement | null>(null);
  const previewCtxRef = useRef<AudioContext | null>(null);
  const previewSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const previewRafRef = useRef<number | null>(null);
  const previewPlayMetaRef = useRef<{
    ctxStartTime: number;
    bufferOffsetSec: number;
    bufferEndSec: number;
  } | null>(null);

  const hasSongAudio = Boolean(songAudioFile || songAudioUrl || availableTakes.length > 0);
  const hasCursorContext = typeof cursorOffset === 'number';

  const [audioOrigin, setAudioOrigin] = useState<'song' | 'upload'>(hasSongAudio ? 'song' : 'upload');
  const [uploadedStemFile, setUploadedStemFile] = useState<File | null>(null);
  const [isolatedGuitarStem, setIsolatedGuitarStem] = useState<StoredStemEntry | null>(null);
  const [useIsolatedGuitarStem, setUseIsolatedGuitarStem] = useState<boolean>(false);
  const [decodedBuffer, setDecodedBuffer] = useState<AudioBuffer | null>(null);
  const [decodingError, setDecodingError] = useState<string | null>(null);
  const [isDecoding, setIsDecoding] = useState<boolean>(false);

  const [useFragmentRange, setUseFragmentRange] = useState<boolean>(true);
  const [startSec, setStartSec] = useState<number>(
    initialLoopStart !== null ? roundToMs(initialLoopStart) : 0
  );
  const [endSec, setEndSec] = useState<number>(
    initialLoopEnd !== null ? roundToMs(initialLoopEnd) : 0
  );
  const [cursorSec, setCursorSec] = useState<number>(
    initialLoopStart !== null ? roundToMs(initialLoopStart) : 0
  );

  const [mode, setMode] = useState<GuitarTabTranscriptionMode>('solo');
  const [sourceKind, setSourceKind] = useState<GuitarTabAudioSourceKind>(
    hasSongAudio ? 'fragment' : 'stem'
  );
  const [engine, setEngine] = useState<'local_dsp' | 'basic_pitch_onnx' | 'swiftf0_onnx' | 'backend_gemini' | 'external_fretnet'>('local_dsp');
  const [basicPitchCached, setBasicPitchCached] = useState<boolean>(false);
  const [swiftF0Cached, setSwiftF0Cached] = useState<boolean>(false);
  const [externalStatus, setExternalStatus] = useState<ExternalGuitarTranscriberStatus | null>(null);
  const [transcribeStatus, setTranscribeStatus] = useState<string>('');
  const [localConsent, setLocalConsent] = useState<boolean>(true);
  const [sendDspHintsToGemini, setSendDspHintsToGemini] = useState<boolean>(true);
  const effectiveConsent = externalConsent !== undefined ? externalConsent : localConsent;

  const [customTitle, setCustomTitle] = useState<string>('Solo');
  const [outputFormat, setOutputFormat] = useState<TabOutputFormat>('compact-block');
  const [includeArpeggioChords, setIncludeArpeggioChords] = useState<boolean>(true);

  const [fragmentTempo, setFragmentTempo] = useState<number>(tempo || 96);
  const [fragmentTimeSig, setFragmentTimeSig] = useState<string>(timeSignature || '4/4');
  const [rhythmQuantize, setRhythmQuantize] = useState<RhythmQuantizeGrid>('free');
  const [explicitRhythmMeta, setExplicitRhythmMeta] = useState<boolean>(false);
  const [editableColumns, setEditableColumns] = useState<TabColumn[]>([]);
  const [originalEditableColumns, setOriginalEditableColumns] = useState<TabColumn[]>([]);
  const [showPositionOptimizer, setShowPositionOptimizer] = useState<boolean>(false);
  const [insertionTarget, setInsertionTarget] = useState<TabInsertionTarget>({
    kind: hasCursorContext ? 'cursor' : 'song_end'
  });

  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<GuitarTabTranscriptionResult | null>(null);
  const [playMode, setPlayMode] = useState<PreviewPlayMode>('none');

  // Sync defaults when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setTranscribeStatus('');
    void isBasicPitchModelCached().then(setBasicPitchCached).catch(() => {});
    void isSwiftF0ModelCached().then(setSwiftF0Cached).catch(() => {});
    void probeExternalGuitarTranscriberAvailability().then(setExternalStatus).catch(() => {});
    setFragmentTempo(tempo || 96);
    setFragmentTimeSig(timeSignature || '4/4');
    setInsertionTarget((prev) => {
      if (prev.kind === 'cursor' && !hasCursorContext) {
        return { kind: 'song_end' };
      }
      return prev;
    });
    if (!uploadedStemFile && !hasSongAudio) {
      setAudioOrigin('upload');
    } else if (!uploadedStemFile && hasSongAudio) {
      setAudioOrigin('song');
    }
    if (
      typeof initialLoopStart === 'number' &&
      typeof initialLoopEnd === 'number' &&
      initialLoopEnd > initialLoopStart
    ) {
      setUseFragmentRange(true);
      const s = roundToMs(initialLoopStart);
      const e = roundToMs(initialLoopEnd);
      setStartSec(s);
      setEndSec(e);
      setCursorSec(s);
    }
  }, [isOpen, hasSongAudio, hasCursorContext, tempo, timeSignature, initialLoopStart, initialLoopEnd, uploadedStemFile]);

  // Keep default title aligned with Solo vs Arpeggio unless user picked a custom role
  useEffect(() => {
    if (mode === 'arpeggio' && (customTitle === 'Solo' || customTitle === 'Punteo')) {
      setCustomTitle('Arpegio');
    } else if (mode === 'solo' && customTitle === 'Arpegio') {
      setCustomTitle('Solo');
    }
  }, [mode]);

  const stopPreviewPlayback = () => {
    if (previewRafRef.current !== null) {
      cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
    }
    previewPlayMetaRef.current = null;
    try {
      if (previewSourceRef.current) {
        previewSourceRef.current.onended = null;
        previewSourceRef.current.stop();
      }
    } catch {
      // ignore
    }
    previewSourceRef.current = null;
    if (previewCtxRef.current) {
      void previewCtxRef.current.close().catch(() => {});
      previewCtxRef.current = null;
    }
    setPlayMode('none');
  };

  useEffect(() => {
    if (!isOpen) {
      stopPreviewPlayback();
    }
    return () => stopPreviewPlayback();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const scope = activeTakeId || songAudioFile?.name || 'default';
    void loadLocalStemBlob(scope, 'guitar').then((entry) => {
      if (cancelled) return;
      setIsolatedGuitarStem(entry);
      if (!entry) setUseIsolatedGuitarStem(false);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTakeId, songAudioFile?.name]);

  // Decode selected source file, isolated guitar stem, or URL into AudioBuffer
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const loadAudio = async () => {
      setDecodingError(null);
      if (audioOrigin === 'song' && useIsolatedGuitarStem && isolatedGuitarStem?.blob) {
        setIsDecoding(true);
        try {
          const buf = await decodeAudioFileToBuffer(isolatedGuitarStem.blob);
          if (cancelled) return;
          setDecodedBuffer(buf);
          const hasAb =
            initialLoopStart !== null &&
            initialLoopEnd !== null &&
            initialLoopEnd > initialLoopStart;
          const nextRange = hasAb
            ? clampFragmentRange(initialLoopStart!, initialLoopEnd!, buf.duration, MIN_FRAGMENT_DURATION_SEC)
            : { startSec: 0, endSec: roundToMs(buf.duration) };
          setStartSec(nextRange.startSec);
          setEndSec(nextRange.endSec);
          setCursorSec(nextRange.startSec);
          setUseFragmentRange(true);
        } catch (err: any) {
          if (!cancelled) {
            setDecodingError(err?.message || 'No se pudo decodificar el stem de guitarra aislado.');
          }
        } finally {
          if (!cancelled) setIsDecoding(false);
        }
        return;
      }

      const targetFile = audioOrigin === 'upload' ? uploadedStemFile : songAudioFile;

      if (targetFile) {
        setIsDecoding(true);
        try {
          const buf = await decodeAudioFileToBuffer(targetFile);
          if (cancelled) return;
          setDecodedBuffer(buf);
          const hasAb =
            audioOrigin === 'song' &&
            initialLoopStart !== null &&
            initialLoopEnd !== null &&
            initialLoopEnd > initialLoopStart;
          const nextRange = hasAb
            ? clampFragmentRange(initialLoopStart!, initialLoopEnd!, buf.duration, MIN_FRAGMENT_DURATION_SEC)
            : { startSec: 0, endSec: roundToMs(buf.duration) };
          setStartSec(nextRange.startSec);
          setEndSec(nextRange.endSec);
          setCursorSec(nextRange.startSec);
          setUseFragmentRange(true);
        } catch (err: any) {
          if (!cancelled) {
            setDecodedBuffer(null);
            setDecodingError(err?.message || 'No se pudo decodificar el archivo de audio.');
          }
        } finally {
          if (!cancelled) setIsDecoding(false);
        }
        return;
      }

      if (audioOrigin === 'song' && songAudioUrl) {
        setIsDecoding(true);
        try {
          const res = await fetch(songAudioUrl);
          if (!res.ok) throw new Error('No se pudo descargar la pista de audio de la canción.');
          const blob = await res.blob();
          const buf = await decodeAudioFileToBuffer(blob);
          if (cancelled) return;
          setDecodedBuffer(buf);
          const hasAb =
            initialLoopStart !== null &&
            initialLoopEnd !== null &&
            initialLoopEnd > initialLoopStart;
          const nextRange = hasAb
            ? clampFragmentRange(initialLoopStart!, initialLoopEnd!, buf.duration, MIN_FRAGMENT_DURATION_SEC)
            : { startSec: 0, endSec: roundToMs(buf.duration) };
          setStartSec(nextRange.startSec);
          setEndSec(nextRange.endSec);
          setCursorSec(nextRange.startSec);
          setUseFragmentRange(true);
        } catch (err: any) {
          if (!cancelled) {
            setDecodedBuffer(null);
            setDecodingError(err?.message || 'Audio remoto no disponible para lectura directa; sube el clip o stem.');
          }
        } finally {
          if (!cancelled) setIsDecoding(false);
        }
        return;
      }

      setDecodedBuffer(null);
    };

    void loadAudio();
    return () => {
      cancelled = true;
    };
  }, [isOpen, audioOrigin, uploadedStemFile, songAudioFile, songAudioUrl, useIsolatedGuitarStem, isolatedGuitarStem]);

  const totalDuration = decodedBuffer ? roundToMs(decodedBuffer.duration) : 0;
  const clampedRange = useMemo(
    () =>
      decodedBuffer
        ? clampFragmentRange(startSec, endSec > 0 ? endSec : totalDuration, totalDuration, MIN_FRAGMENT_DURATION_SEC)
        : { startSec: 0, endSec: 0 },
    [decodedBuffer, startSec, endSec, totalDuration]
  );
  const effectiveStart = useFragmentRange ? clampedRange.startSec : 0;
  const effectiveEnd = useFragmentRange ? clampedRange.endSec : totalDuration;

  const startPlaybackRange = (mode: Exclude<PreviewPlayMode, 'none'>, offsetSec: number, endLimitSec: number) => {
    if (!decodedBuffer) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      stopPreviewPlayback();
      const ctx = new AudioCtx();
      previewCtxRef.current = ctx;
      const src = ctx.createBufferSource();
      src.buffer = decodedBuffer;
      src.connect(ctx.destination);

      const safeOffset = Math.max(0, Math.min(Math.max(0, decodedBuffer.duration - 0.05), offsetSec));
      const safeEnd = Math.max(safeOffset + 0.05, Math.min(decodedBuffer.duration, endLimitSec));
      const dur = safeEnd - safeOffset;

      previewPlayMetaRef.current = {
        ctxStartTime: ctx.currentTime,
        bufferOffsetSec: safeOffset,
        bufferEndSec: safeEnd
      };
      setCursorSec(roundToMs(safeOffset));

      src.onended = () => {
        if (previewRafRef.current !== null) {
          cancelAnimationFrame(previewRafRef.current);
          previewRafRef.current = null;
        }
        previewPlayMetaRef.current = null;
        setPlayMode('none');
      };

      previewSourceRef.current = src;
      src.start(0, safeOffset, dur);
      setPlayMode(mode);

      const tick = () => {
        const meta = previewPlayMetaRef.current;
        const activeCtx = previewCtxRef.current;
        if (!meta || !activeCtx) return;
        const pos = Math.min(
          meta.bufferEndSec,
          meta.bufferOffsetSec + Math.max(0, activeCtx.currentTime - meta.ctxStartTime)
        );
        setCursorSec(roundToMs(pos));
        if (pos < meta.bufferEndSec) {
          previewRafRef.current = requestAnimationFrame(tick);
        }
      };
      previewRafRef.current = requestAnimationFrame(tick);
    } catch {
      setPlayMode('none');
    }
  };

  const handlePlayFragment = () => {
    if (playMode === 'fragment') {
      stopPreviewPlayback();
      return;
    }
    startPlaybackRange('fragment', effectiveStart, effectiveEnd);
  };

  const handlePlayFromCursor = () => {
    if (playMode === 'cursor') {
      stopPreviewPlayback();
      return;
    }
    const startAt = cursorSec >= totalDuration - 0.05 ? 0 : cursorSec;
    startPlaybackRange('cursor', startAt, totalDuration);
  };

  const handleRangeChange = (nextStart: number, nextEnd: number) => {
    setStartSec(nextStart);
    setEndSec(nextEnd);
    setUseFragmentRange(true);
    if (playMode === 'fragment') {
      stopPreviewPlayback();
    }
  };

  const handleCursorChange = (nextCursor: number) => {
    setCursorSec(nextCursor);
    if (playMode !== 'none') {
      stopPreviewPlayback();
    }
  };

  const handleDetectFragmentTempo = () => {
    if (!decodedBuffer) return;
    const { samples, sampleRate } = extractAudioFragmentSamples(decodedBuffer, {
      startSec: effectiveStart,
      endSec: effectiveEnd,
      targetSampleRate: 22050
    });
    const estimated = estimateBpmFromAudioSamples(samples, sampleRate);
    if (estimated) {
      setFragmentTempo(estimated);
      if (estimated !== tempo) setExplicitRhythmMeta(true);
    }
  };

  const applyTranscriptionResult = (res: GuitarTabTranscriptionResult) => {
    const clonedCols = res.tabBlock.columns.map((c) => ({
      ...c,
      notes: c.notes.map((n) => ({ ...n }))
    }));
    setResult(res);
    setEditableColumns(clonedCols);
    setOriginalEditableColumns(
      clonedCols.map((c) => ({ ...c, notes: c.notes.map((n) => ({ ...n })) }))
    );
    setFragmentTempo(res.tempo);
    setFragmentTimeSig(res.timeSignature || fragmentTimeSig);
  };

  const handleRunTranscription = async () => {
    if (!decodedBuffer) {
      setErrorMsg('Carga primero un archivo o pista de audio válida.');
      return;
    }

    setErrorMsg(null);
    setTranscribeStatus('');
    setIsTranscribing(true);

    try {
      const safeTitle = customTitle.trim() || (mode === 'arpeggio' ? 'Arpegio' : 'Solo');

      if (engine === 'local_dsp') {
        const localRes = transcribeAudioBufferToGuitarTab(decodedBuffer, {
          mode,
          sourceKind,
          tuning,
          tempo: fragmentTempo,
          timeSignature: fragmentTimeSig,
          rhythmQuantize,
          explicitRhythmMeta,
          keyHint: keySignature,
          title: safeTitle,
          startSec: effectiveStart,
          endSec: effectiveEnd
        });
        applyTranscriptionResult(localRes);
        return;
      }

      if (engine === 'basic_pitch_onnx') {
        try {
          const bpCal = loadCalibrationProfile().basicPitch;
          const bpRes = await transcribeAudioBufferWithBasicPitch(decodedBuffer, {
            mode,
            sourceKind,
            tuning,
            tempo: fragmentTempo,
            timeSignature: fragmentTimeSig,
            rhythmQuantize,
            explicitRhythmMeta,
            keyHint: keySignature,
            title: safeTitle,
            startSec: effectiveStart,
            endSec: effectiveEnd,
            onsetThreshold:
              mode === 'arpeggio' ? bpCal.arpeggioOnsetThreshold : bpCal.soloOnsetThreshold,
            frameThreshold:
              mode === 'arpeggio' ? bpCal.arpeggioFrameThreshold : bpCal.soloFrameThreshold,
            minNoteLengthSec: bpCal.minNoteLengthSec,
            onProgress: (evt) => setTranscribeStatus(evt.message)
          });
          setBasicPitchCached(true);
          applyTranscriptionResult(bpRes);
          return;
        } catch (bpErr: any) {
          const fallbackRes = transcribeAudioBufferToGuitarTab(decodedBuffer, {
            mode,
            sourceKind,
            tuning,
            tempo: fragmentTempo,
            timeSignature: fragmentTimeSig,
            rhythmQuantize,
            explicitRhythmMeta,
            keyHint: keySignature,
            title: safeTitle,
            startSec: effectiveStart,
            endSec: effectiveEnd
          });
          fallbackRes.warnings.unshift(
            `Basic Pitch ONNX no disponible (${bpErr?.message || 'error'}). Resultado generado con DSP Local.`
          );
          applyTranscriptionResult(fallbackRes);
          return;
        }
      }

      if (engine === 'swiftf0_onnx') {
        try {
          const sfCal = loadCalibrationProfile().swiftF0;
          const sfRes = await transcribeAudioBufferWithSwiftF0(decodedBuffer, {
            mode: 'solo',
            sourceKind,
            tuning,
            tempo: fragmentTempo,
            timeSignature: fragmentTimeSig,
            rhythmQuantize,
            explicitRhythmMeta,
            keyHint: keySignature,
            title: safeTitle,
            startSec: effectiveStart,
            endSec: effectiveEnd,
            minConfidence: sfCal.minConfidence,
            minNoteDurationSec: sfCal.minNoteDurationSec,
            onProgress: (evt) => setTranscribeStatus(evt.message)
          });
          setSwiftF0Cached(true);
          applyTranscriptionResult(sfRes);
          return;
        } catch (sfErr: any) {
          const fallbackRes = transcribeAudioBufferToGuitarTab(decodedBuffer, {
            mode: 'solo',
            sourceKind,
            tuning,
            tempo: fragmentTempo,
            timeSignature: fragmentTimeSig,
            rhythmQuantize,
            explicitRhythmMeta,
            keyHint: keySignature,
            title: safeTitle,
            startSec: effectiveStart,
            endSec: effectiveEnd
          });
          fallbackRes.warnings.unshift(
            `SwiftF0 ONNX no disponible (${sfErr?.message || 'error'}). Resultado generado con DSP Local.`
          );
          applyTranscriptionResult(fallbackRes);
          return;
        }
      }

      if (engine === 'external_fretnet') {
        if (!effectiveConsent) {
          setErrorMsg('Autoriza el procesamiento en el servidor o usa un motor local (DSP / Basic Pitch / SwiftF0).');
          return;
        }
        const slicedExt = sliceAudioBufferToWavFile(decodedBuffer, {
          startSec: effectiveStart,
          endSec: effectiveEnd,
          targetSampleRate: 22050,
          guitarBandFilter: sourceKind === 'fragment',
          filename: `${safeTitle.toLowerCase().replace(/\s+/g, '-')}.wav`
        });
        setTranscribeStatus(
          `Enviando audio al servicio externo (${externalStatus?.model === 'yourmt3' ? 'YourMT3+' : 'FretNet'})…`
        );
        const extRes = await requestExternalGuitarTabTranscription({
          file: slicedExt.file,
          mimeType: 'audio/wav',
          mode,
          sourceKind,
          tuning,
          tempo: fragmentTempo,
          timeSignature: fragmentTimeSig,
          keyHint: keySignature,
          titleHint: safeTitle,
          startSec: slicedExt.startSec,
          endSec: slicedExt.endSec,
          token
        });
        if (!extRes.ok || !extRes.data?.success) {
          const fallbackMsg =
            extRes.data?.error ||
            (extRes.status === 501
              ? 'Backend externo FretNet/YourMT3+ no configurado en el servidor.'
              : 'No se pudo completar la transcripción externa.');
          const fallbackRes = transcribeAudioBufferToGuitarTab(decodedBuffer, {
            mode,
            sourceKind,
            tuning,
            tempo: fragmentTempo,
            timeSignature: fragmentTimeSig,
            rhythmQuantize,
            explicitRhythmMeta,
            keyHint: keySignature,
            title: safeTitle,
            startSec: effectiveStart,
            endSec: effectiveEnd
          });
          fallbackRes.warnings.unshift(`${fallbackMsg} Resultado generado automáticamente con DSP Local.`);
          applyTranscriptionResult(fallbackRes);
          return;
        }
        const normalized = normalizeExternalGuitarTabResponse(extRes.data, {
          model: externalStatus?.model,
          mode,
          sourceKind,
          tuning,
          tempo: fragmentTempo,
          timeSignature: fragmentTimeSig,
          rhythmQuantize,
          explicitRhythmMeta,
          keyHint: keySignature,
          titleHint: safeTitle
        });
        applyTranscriptionResult(normalized);
        return;
      }

      if (!effectiveConsent) {
        setErrorMsg('Autoriza el procesamiento en el servidor o usa un motor local (DSP / Basic Pitch / SwiftF0).');
        return;
      }

      const sliced = sliceAudioBufferToWavFile(decodedBuffer, {
        startSec: effectiveStart,
        endSec: effectiveEnd,
        targetSampleRate: 22050,
        guitarBandFilter: sourceKind === 'fragment',
        filename: `${safeTitle.toLowerCase().replace(/\s+/g, '-')}.wav`
      });

      let dspHints = null;
      if (sendDspHintsToGemini) {
        if (
          result &&
          (result.engine === 'swiftf0_onnx' ||
            result.engine === 'basic_pitch_onnx' ||
            result.engine === 'local_dsp') &&
          (mode === 'auto' || result.mode === mode)
        ) {
          dspHints = buildGuitarTabDspHintsFromResult(result);
          setTranscribeStatus(`Enviando audio y pistas previas (${result.engine}) a Gemini…`);
        } else {
          setTranscribeStatus('Preparando pistas acústicas previas (DSP local)…');
          try {
            const preRes = transcribeAudioBufferToGuitarTab(decodedBuffer, {
              mode,
              sourceKind,
              tuning,
              tempo: fragmentTempo,
              timeSignature: fragmentTimeSig,
              rhythmQuantize,
              explicitRhythmMeta,
              keyHint: keySignature,
              title: safeTitle,
              startSec: effectiveStart,
              endSec: effectiveEnd
            });
            dspHints = buildGuitarTabDspHintsFromResult(preRes);
          } catch {
            dspHints = null;
          }
          setTranscribeStatus(
            dspHints
              ? `Enviando audio y ${dspHints.steps.length} pistas previas a Gemini…`
              : 'Enviando audio a Gemini…'
          );
        }
      } else {
        setTranscribeStatus('Enviando audio a Gemini…');
      }

      const response = await requestServerGuitarTabTranscription({
        file: sliced.file,
        mimeType: 'audio/wav',
        mode,
        sourceKind,
        tuning,
        tempo: fragmentTempo,
        timeSignature: fragmentTimeSig,
        keyHint: keySignature,
        titleHint: safeTitle,
        startSec: sliced.startSec,
        endSec: sliced.endSec,
        dspHints,
        token
      });

      if (!response.ok || !response.data?.success) {
        const serverErr =
          response.data?.error ||
          (response.status === 401
            ? 'Sesión de autor requerida para transcripción en la nube.'
            : 'No se pudo completar con Gemini AI.');
        if (response.data?.creditsDepleted || response.status === 503) {
          const fallbackRes = transcribeAudioBufferToGuitarTab(decodedBuffer, {
            mode,
            sourceKind,
            tuning,
            tempo: fragmentTempo,
            timeSignature: fragmentTimeSig,
            rhythmQuantize,
            explicitRhythmMeta,
            keyHint: keySignature,
            title: safeTitle,
            startSec: effectiveStart,
            endSec: effectiveEnd
          });
          fallbackRes.warnings.unshift(`${serverErr} Resultado generado automáticamente con DSP Local.`);
          applyTranscriptionResult(fallbackRes);
          return;
        }
        setErrorMsg(serverErr);
        return;
      }

      const normalized = normalizeGeminiGuitarTabResponse(response.data.transcription, {
        requestedMode: mode,
        sourceKind,
        tuning,
        tempoHint: fragmentTempo,
        timeSignatureHint: fragmentTimeSig,
        rhythmQuantize,
        explicitRhythmMeta,
        keyHint: keySignature,
        titleHint: safeTitle
      });
      applyTranscriptionResult(normalized);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error al transcribir el fragmento de guitarra.');
    } finally {
      setIsTranscribing(false);
    }
  };

  const editedTabBlock: ParsedTabBlock | null = useMemo(() => {
    if (!result) return null;
    return {
      ...result.tabBlock,
      title: customTitle.trim() || result.tabBlock.title,
      tempo: fragmentTempo,
      timeSignature: fragmentTimeSig,
      explicitRhythmMeta,
      columns: editableColumns.length > 0 ? editableColumns : result.tabBlock.columns
    };
  }, [result, customTitle, fragmentTempo, fragmentTimeSig, explicitRhythmMeta, editableColumns]);

  const finalSnippet = useMemo(() => {
    if (!result || !editedTabBlock) return '';
    const tabCode =
      outputFormat === 'ascii-block'
        ? serializeTabBlockToAscii(editedTabBlock, true)
        : serializeTabBlockToCompact(editedTabBlock, {
            asInline: outputFormat === 'inline'
          });

    const hasInlineColumnChords = editedTabBlock.columns.some((c) => Boolean(c.chord));
    if (
      result.mode === 'arpeggio' &&
      includeArpeggioChords &&
      result.chordsUsed.length > 0 &&
      outputFormat !== 'inline' &&
      !hasInlineColumnChords
    ) {
      const chordLine = result.chordsUsed.map((c) => `[${c}]`).join(' ');
      return `${chordLine}\n${tabCode}`;
    }
    return tabCode;
  }, [result, editedTabBlock, outputFormat, includeArpeggioChords]);

  const handleConfirmInsert = () => {
    if (!finalSnippet) return;
    onInsertTab(finalSnippet, insertionTarget);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      titleId={titleId}
      zIndexClass="z-50"
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/70 backdrop-blur-sm animate-fadeIn"
      panelClassName="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl overflow-hidden text-[var(--text-primary)]"
    >
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Guitar className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <div className="min-w-0">
            <h3 id={titleId} className="text-sm font-bold text-[var(--text-primary)] truncate">
              Transcribir Solo o Arpegio desde Audio
            </h3>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              Extrae tablatura de guitarra desde un stem aislado o fragmento de la maqueta ({tuning})
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer shrink-0"
          aria-label="Cerrar transcriptor de guitarra"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
        {/* Source Selection Row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Audio Source */}
          <div className="p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                <FileAudio className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>1. Archivo o pista de audio</span>
              </span>
              {totalDuration > 0 && (
                <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
                  {formatTimecodeMs(totalDuration)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5 p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
              <button
                type="button"
                disabled={!hasSongAudio}
                onClick={() => setAudioOrigin('song')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  audioOrigin === 'song'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Audio de canción
              </button>
              <button
                type="button"
                onClick={() => setAudioOrigin('upload')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  audioOrigin === 'upload'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Subir stem / clip
              </button>
            </div>

            {audioOrigin === 'song' ? (
              <div className="space-y-1.5">
                {availableTakes.length > 1 && onSelectTake ? (
                  <div className="flex items-center gap-2">
                    <select
                      value={activeTakeId || availableTakes[0]?.id || ''}
                      onChange={(e) => onSelectTake(e.target.value)}
                      aria-label="Seleccionar toma existente de la canción"
                      className="flex-1 min-w-0 px-2.5 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] cursor-pointer focus:outline-none focus:border-[var(--accent-primary)]"
                    >
                      {availableTakes.map((take) => (
                        <option key={take.id} value={take.id}>
                          {take.label}
                          {take.category ? ` (${take.category})` : ''}
                          {!take.driveFileId && take.localBlobKey ? ' · Local' : take.driveFileId ? ' · Drive' : ''}
                        </option>
                      ))}
                    </select>
                    {isDecoding && (
                      <span className="text-[11px] text-[var(--accent-primary)] shrink-0">Decodificando...</span>
                    )}
                  </div>
                ) : (
                  <div className="p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11px] text-[var(--text-primary)]">
                      {songAudioLabel || songAudioFile?.name || 'Maqueta activa de la canción'}
                    </span>
                    {isDecoding && (
                      <span className="text-[11px] text-[var(--accent-primary)] shrink-0">Decodificando...</span>
                    )}
                  </div>
                )}
                {isolatedGuitarStem && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !useIsolatedGuitarStem;
                      setUseIsolatedGuitarStem(next);
                      setSourceKind(next ? 'stem' : 'fragment');
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      useIsolatedGuitarStem
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-emerald-500/40'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <Guitar className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {useIsolatedGuitarStem
                          ? 'Usando stem de guitarra aislado (HTDemucs 6s)'
                          : 'Usar stem de guitarra aislado disponible'}
                      </span>
                    </span>
                    <span className="text-[10px] font-mono shrink-0">
                      {useIsolatedGuitarStem ? 'Activo' : 'Activar'}
                    </span>
                  </button>
                )}
              </div>
            ) : (
              <div>
                <input
                  ref={stemInputRef}
                  type="file"
                  accept={AUDIO_FILE_INPUT_ACCEPT}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      if (!isSupportedAudioFile(f)) {
                        setDecodingError(`Formato no soportado. Usa ${SUPPORTED_AUDIO_SHORT_LABEL}.`);
                      } else {
                        setDecodingError(null);
                        setUploadedStemFile(f);
                      }
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => stemInputRef.current?.click()}
                  className="w-full p-2.5 rounded-lg border border-dashed border-[var(--border-strong)] hover:border-[var(--accent-primary)] bg-[var(--bg-surface)] text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <UploadCloud className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                  <span className="truncate font-medium">
                    {uploadedStemFile ? uploadedStemFile.name : 'Elegir stem o clip (.wav, .flac, .aiff, .m4a, .mp3...)'}
                  </span>
                </button>
              </div>
            )}

            {decodedBuffer && (
              <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                <span>Audio listo para seleccionar fragmento</span>
                <span className="font-mono tabular-nums text-[var(--text-primary)]">
                  {formatTimecodeMs(effectiveStart)} – {formatTimecodeMs(effectiveEnd)}
                </span>
              </div>
            )}

            {decodingError && (
              <div className="p-2 rounded bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-[11px]">
                {decodingError}
              </div>
            )}
          </div>

          {/* Mode, Source Kind & Engine */}
          <div className="p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
            <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>2. Tipo de fraseo y motor</span>
            </span>

            {/* Solo vs Arpeggio vs Auto */}
            <div className="space-y-1">
              <span className="text-[11px] text-[var(--text-muted)]">Estilo a transcribir:</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'solo', label: 'Solo melódico', desc: 'Notas, ligados y slides' },
                    { id: 'arpeggio', label: 'Arpegio', desc: 'Cuerdas + cifrado [Acorde]' },
                    { id: 'auto', label: 'Automático', desc: 'Detecta solo o arpegio' }
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMode(item.id)}
                    className={`p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                      mode === item.id
                        ? 'bg-[var(--bg-surface)] border-[var(--accent-primary)] text-[var(--text-primary)] shadow-2xs'
                        : 'bg-[var(--bg-surface)]/50 border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="text-xs font-bold leading-tight">{item.label}</div>
                    <div className="text-[10px] text-[var(--text-muted)] mt-0.5 leading-tight">{item.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Stem vs Full mix fragment */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setSourceKind('stem')}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                  sourceKind === 'stem'
                    ? 'bg-[var(--bg-surface)] border-[var(--accent-primary)] text-[var(--text-primary)] font-bold'
                    : 'bg-[var(--bg-surface)]/40 border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                Stem / Guitarra aislada
              </button>
              <button
                type="button"
                onClick={() => setSourceKind('fragment')}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                  sourceKind === 'fragment'
                    ? 'bg-[var(--bg-surface)] border-[var(--accent-primary)] text-[var(--text-primary)] font-bold'
                    : 'bg-[var(--bg-surface)]/40 border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
                title="Aplica filtro pasa-banda centrado en frecuencias de guitarra para limpiar batería y subgraves"
              >
                Fragmento de mezcla
              </button>
            </div>

            {/* Engine Selection */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-1.5">
              <button
                type="button"
                onClick={() => setEngine('local_dsp')}
                className={`p-2 rounded-lg border text-left cursor-pointer transition-colors ${
                  engine === 'local_dsp'
                    ? 'bg-[var(--bg-surface)] border-emerald-500/60 text-[var(--text-primary)] font-bold'
                    : 'bg-[var(--bg-surface)]/40 border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                <div className="flex items-center gap-1 text-[11px]">
                  <Cpu className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span className="truncate">DSP Local</span>
                </div>
                <div className="text-[10px] text-[var(--text-muted)] font-normal mt-0.5 leading-tight">
                  Instantáneo · Offline
                </div>
              </button>

              <button
                type="button"
                onClick={() => setEngine('basic_pitch_onnx')}
                className={`p-2 rounded-lg border text-left cursor-pointer transition-colors ${
                  engine === 'basic_pitch_onnx'
                    ? 'bg-[var(--bg-surface)] border-sky-500/60 text-[var(--text-primary)] font-bold'
                    : 'bg-[var(--bg-surface)]/40 border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
                title="Red neuronal polifónica Spotify Basic Pitch (~230 KB, WASM local, sin API)"
              >
                <div className="flex items-center gap-1 text-[11px]">
                  <Sparkles className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span className="truncate">Basic Pitch</span>
                </div>
                <div className="text-[10px] text-[var(--text-muted)] font-normal mt-0.5 leading-tight">
                  {basicPitchCached ? 'En caché · 6 voces' : '~230 KB · Arpegios'}
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setEngine('swiftf0_onnx');
                  setMode('solo');
                }}
                className={`p-2 rounded-lg border text-left cursor-pointer transition-colors ${
                  engine === 'swiftf0_onnx'
                    ? 'bg-[var(--bg-surface)] border-violet-500/60 text-[var(--text-primary)] font-bold'
                    : 'bg-[var(--bg-surface)]/40 border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
                title="Curva continua f0(t) SwiftF0 (~400 KB, WASM local) para bends, slides, ligados y vibrato en solos"
              >
                <div className="flex items-center gap-1 text-[11px]">
                  <Activity className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                  <span className="truncate">SwiftF0</span>
                </div>
                <div className="text-[10px] text-[var(--text-muted)] font-normal mt-0.5 leading-tight">
                  {swiftF0Cached ? 'En caché · Solos' : '~400 KB · Bends/Vib.'}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setEngine('backend_gemini')}
                className={`p-2 rounded-lg border text-left cursor-pointer transition-colors ${
                  engine === 'backend_gemini'
                    ? 'bg-[var(--bg-surface)] border-[var(--accent-primary)] text-[var(--text-primary)] font-bold'
                    : 'bg-[var(--bg-surface)]/40 border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                <div className="flex items-center gap-1 text-[11px]">
                  <Cloud className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                  <span className="truncate">Gemini AI</span>
                </div>
                <div className="text-[10px] text-[var(--text-muted)] font-normal mt-0.5 leading-tight">
                  {hasServerApiKey === false ? 'Sin clave servidor' : 'Nube · Fraseo'}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setEngine('external_fretnet')}
                className={`p-2 rounded-lg border text-left cursor-pointer transition-colors ${
                  engine === 'external_fretnet'
                    ? 'bg-[var(--bg-surface)] border-amber-500/60 text-[var(--text-primary)] font-bold'
                    : 'bg-[var(--bg-surface)]/40 border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
                title="Conector opcional a un microservicio externo FretNet o YourMT3+ configurado con GUITAR_TRANSCRIBER_URL"
              >
                <div className="flex items-center gap-1 text-[11px]">
                  <Guitar className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span className="truncate">
                    {externalStatus?.model === 'yourmt3' ? 'YourMT3+' : 'FretNet'}
                  </span>
                </div>
                <div className="text-[10px] text-[var(--text-muted)] font-normal mt-0.5 leading-tight">
                  {externalStatus?.configured ? 'Remoto listo' : 'Opcional · URL'}
                </div>
              </button>
            </div>

            {engine === 'backend_gemini' && (
              <label className="flex items-start gap-2 px-2.5 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendDspHintsToGemini}
                  onChange={(e) => setSendDspHintsToGemini(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  Enviar pistas previas locales (<span className="font-mono">dspHints</span>) para que Gemini refine digitación, ritmo y técnicas
                  {result &&
                  (result.engine === 'swiftf0_onnx' || result.engine === 'basic_pitch_onnx')
                    ? ` (reutilizará ${result.engine === 'swiftf0_onnx' ? 'SwiftF0' : 'Basic Pitch'}).`
                    : ' (preanálisis rápido DSP local).'}
                </span>
              </label>
            )}

            {/* Tempo, Compás & Quantize before transcription */}
            <div className="grid grid-cols-3 gap-1.5 items-center pt-1 border-t border-[var(--border-subtle)]">
              <label className="flex items-center justify-between gap-1 px-2 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px]">
                <span className="text-[var(--text-muted)]">BPM</span>
                <input
                  type="number"
                  min={40}
                  max={240}
                  value={fragmentTempo}
                  onChange={(e) => {
                    const v = Math.max(40, Math.min(240, parseInt(e.target.value, 10) || 96));
                    setFragmentTempo(v);
                    if (v !== tempo) setExplicitRhythmMeta(true);
                  }}
                  className="w-12 text-right font-mono font-bold bg-transparent focus:outline-none tabular-nums"
                />
              </label>

              <select
                value={fragmentTimeSig}
                onChange={(e) => {
                  setFragmentTimeSig(e.target.value);
                  if (e.target.value !== timeSignature) setExplicitRhythmMeta(true);
                }}
                aria-label="Compás rítmico"
                className="px-2 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-mono cursor-pointer"
              >
                {TIME_SIGNATURE_OPTIONS.map((ts) => (
                  <option key={ts} value={ts}>
                    Compás {ts}
                  </option>
                ))}
              </select>

              <select
                value={rhythmQuantize}
                onChange={(e) => setRhythmQuantize(e.target.value as RhythmQuantizeGrid)}
                aria-label="Cuantización rítmica"
                className="px-2 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] cursor-pointer"
              >
                <option value="free">Ritmo libre</option>
                <option value="eighth">Cuant. 1/8</option>
                <option value="sixteenth">Cuant. 1/16</option>
                <option value="triplet">Tresillos</option>
              </select>
            </div>

            {engine === 'backend_gemini' && (
              <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={effectiveConsent}
                  onChange={(e) => {
                    setLocalConsent(e.target.checked);
                    onBackendConsentChange?.(e.target.checked);
                  }}
                  className="accent-[var(--accent-primary)]"
                />
                <span>Autorizo enviar este fragmento de audio al servidor para análisis con Gemini</span>
              </label>
            )}

            <button
              type="button"
              disabled={!decodedBuffer || isDecoding || isTranscribing || (engine === 'backend_gemini' && !effectiveConsent)}
              onClick={() => void handleRunTranscription()}
              className="w-full py-2 px-4 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
            >
              {isTranscribing ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-[var(--accent-text)] border-t-transparent rounded-full animate-spin" />
                  <span>{transcribeStatus || 'Transcribiendo notas y trastes…'}</span>
                </>
              ) : (
                <>
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Transcribir {mode === 'arpeggio' ? 'Arpegio' : mode === 'solo' ? 'Solo' : 'Audio'}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Full-Width Precision Fragment Selection Panel (MM:SS:mmm + Waveform) */}
        {decodedBuffer && (
          <div className="p-3.5 sm:p-4 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Scissors className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                <span className="text-xs font-bold text-[var(--text-primary)]">
                  Selección de fragmento a transcribir
                </span>
              </div>

              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useFragmentRange}
                  onChange={(e) => setUseFragmentRange(e.target.checked)}
                  className="accent-[var(--accent-primary)]"
                />
                <span>Aplicar recorte seleccionado</span>
              </label>
            </div>

            {useFragmentRange ? (
              <WaveformFragmentSelector
                audioBuffer={decodedBuffer}
                startSec={clampedRange.startSec}
                endSec={clampedRange.endSec}
                cursorSec={cursorSec}
                playMode={playMode}
                onChangeRange={handleRangeChange}
                onChangeCursor={handleCursorChange}
                onPlayFragment={handlePlayFragment}
                onPlayFromCursor={handlePlayFromCursor}
                onStopPlayback={stopPreviewPlayback}
                initialLoopStart={initialLoopStart}
                initialLoopEnd={initialLoopEnd}
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 py-1 text-xs text-[var(--text-muted)]">
                <span>
                  Se transcribirá la pista completa ({formatTimecodeMs(0)} – {formatTimecodeMs(totalDuration)}).
                </span>
                <button
                  type="button"
                  onClick={() => setUseFragmentRange(true)}
                  className="px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[11px] font-semibold text-[var(--accent-primary)] cursor-pointer"
                >
                  Abrir forma de onda
                </button>
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Result Preview */}
        {result && editedTabBlock && (
          <div className="space-y-3 pt-1">
            {result.warnings.length > 0 && (
              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] space-y-0.5">
                {result.warnings.map((w, idx) => (
                  <p key={idx}>{w}</p>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] text-[11px] font-bold">
                  <Sparkles className="w-3 h-3" />
                  <span>{result.mode === 'arpeggio' ? 'Arpegio detectado' : 'Solo detectado'}</span>
                </span>

                <input
                  type="text"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="Título del bloque"
                  aria-label="Título de la tablatura"
                  className="w-36 px-2.5 py-1 text-xs rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                />

                <select
                  value={outputFormat}
                  onChange={(e) => setOutputFormat(e.target.value as TabOutputFormat)}
                  aria-label="Formato Markdown de salida"
                  className="px-2.5 py-1 text-xs rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] cursor-pointer"
                >
                  <option value="compact-block">Bloque {'{tab: ...}'}</option>
                  <option value="inline">En línea {'[tab: ...]'}</option>
                  <option value="ascii-block">Bloque ASCII ```tab</option>
                </select>
              </div>

              {result.chordsUsed.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] font-mono">
                    <Music className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    <span>Acordes:</span>
                    <strong className="text-[var(--text-primary)]">
                      {result.chordsUsed.map((c) => `[${c}]`).join(' ')}
                    </strong>
                  </span>
                  {result.mode === 'arpeggio' && outputFormat !== 'inline' && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeArpeggioChords}
                        onChange={(e) => setIncludeArpeggioChords(e.target.checked)}
                        className="accent-[var(--accent-primary)]"
                      />
                      <span>Incluir cifrado encima</span>
                    </label>
                  )}
                </div>
              )}
            </div>

            {editedTabBlock.columns.length > 0 ? (
              <>
                <TabDiagramBlock
                  tab={editedTabBlock}
                  tempo={fragmentTempo}
                  timeSignature={fragmentTimeSig}
                />

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setShowPositionOptimizer((v) => !v)}
                    className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      showPositionOptimizer
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>
                      {showPositionOptimizer
                        ? 'Ocultar optimizador de cuerda y posición (CAGED)'
                        : 'Optimizar cuerda y posición (CAGED)'}
                    </span>
                  </button>
                  {showPositionOptimizer && (
                    <FretboardPositionEditor
                      columns={editableColumns}
                      originalColumns={originalEditableColumns}
                      openMidi={editedTabBlock.openMidi}
                      stringNames={editedTabBlock.stringNames}
                      keyHint={result.detectedKey || keySignature}
                      onChangeColumns={setEditableColumns}
                    />
                  )}
                </div>

                <TabRhythmControls
                  columns={editableColumns}
                  onChangeColumns={setEditableColumns}
                  stringNames={editedTabBlock.stringNames}
                  tempo={fragmentTempo}
                  onTempoChange={(nextBpm) => {
                    setFragmentTempo(nextBpm);
                    if (nextBpm !== tempo) setExplicitRhythmMeta(true);
                  }}
                  timeSignature={fragmentTimeSig}
                  onTimeSignatureChange={(nextTs) => {
                    setFragmentTimeSig(nextTs);
                    if (nextTs !== timeSignature) setExplicitRhythmMeta(true);
                  }}
                  explicitRhythmMeta={explicitRhythmMeta}
                  onExplicitRhythmMetaChange={setExplicitRhythmMeta}
                  quantizeGrid={rhythmQuantize}
                  onQuantizeGridChange={setRhythmQuantize}
                  onDetectTempoFromAudio={handleDetectFragmentTempo}
                  canDetectTempoFromAudio={Boolean(decodedBuffer)}
                  hasFragmentAudio={Boolean(decodedBuffer)}
                  onStartFragmentAudio={() => {
                    if (playMode !== 'fragment') handlePlayFragment();
                  }}
                  onStopFragmentAudio={stopPreviewPlayback}
                />
              </>
            ) : (
              <div className="p-6 text-center rounded-xl border border-dashed border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
                No se pudieron extraer notas claras. Prueba ajustando el rango o cambiando entre Stem / Mezcla.
              </div>
            )}

            {finalSnippet && (
              <>
                <TabInsertionLocationPicker
                  lyrics={lyrics}
                  cursorOffset={cursorOffset}
                  title={customTitle}
                  onTitleChange={setCustomTitle}
                  target={insertionTarget}
                  onTargetChange={setInsertionTarget}
                  snippetPreview={finalSnippet}
                  hasCursorContext={hasCursorContext}
                />

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>{result.notesSummary}</span>
                    <span className="font-mono">
                      {fragmentTempo} BPM · {fragmentTimeSig} ·{' '}
                      {result.engine === 'gemini_ai'
                        ? 'Gemini AI'
                        : result.engine === 'basic_pitch_onnx'
                        ? 'Basic Pitch ONNX'
                        : result.engine === 'swiftf0_onnx'
                        ? 'SwiftF0 ONNX'
                        : result.engine === 'external_fretnet'
                        ? externalStatus?.model === 'yourmt3'
                          ? 'YourMT3+'
                          : 'FretNet'
                        : 'DSP Local'}
                    </span>
                  </div>
                  <pre className="p-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--text-primary)] overflow-x-auto whitespace-pre-wrap">
                    {finalSnippet}
                  </pre>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--text-muted)]">
          Puedes ajustar cualquier traste después en el Constructor visual o editando el código {'{tab: ...}'}.
        </span>

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Cerrar
          </button>

          {result && editedTabBlock && editedTabBlock.columns.length > 0 && onOpenInBuilder && (
            <button
              type="button"
              onClick={() => {
                onOpenInBuilder(editedTabBlock);
                onClose();
              }}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[var(--bg-surface)] border border-[var(--accent-border)] text-[var(--accent-primary)] hover:bg-[var(--accent-subtle)] cursor-pointer"
            >
              Editar en Constructor
            </button>
          )}

          <button
            type="button"
            disabled={!finalSnippet}
            onClick={handleConfirmInsert}
            className="px-4 py-1.5 rounded-lg text-xs font-bold bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] cursor-pointer disabled:opacity-40"
          >
            Insertar en letra
          </button>
        </div>
      </div>
    </AccessibleModal>
  );
};
