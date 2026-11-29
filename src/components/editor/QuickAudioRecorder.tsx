import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  X
} from 'lucide-react';
import { AudioTakeCategory } from '../../types/song';

export const QUICK_TAKE_CATEGORIES: AudioTakeCategory[] = [
  'Acústica',
  'Voz y guitarra',
  'Demo',
  'Banda',
  'Directo',
  'Ensayo'
];

export interface QuickAudioRecorderMeta {
  label: string;
  category: AudioTakeCategory;
  durationSeconds?: number;
}

export interface QuickAudioRecorderProps {
  onRecordedTake: (file: File, meta: QuickAudioRecorderMeta) => void;
  onCancel?: () => void;
  defaultLabel?: string;
  defaultCategory?: AudioTakeCategory;
}

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg'
];

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const mime of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // ignore invalid mime checks
    }
  }
  return '';
}

function getExtensionFromMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('mp4') || lower.includes('aac')) return 'm4a';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('wav')) return 'wav';
  return 'webm';
}

function formatSeconds(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${mins.toString().padStart(2, '0')}:${rem.toString().padStart(2, '0')}`;
}

export const QuickAudioRecorder: React.FC<QuickAudioRecorderProps> = ({
  onRecordedTake,
  onCancel,
  defaultLabel = 'Nota de voz',
  defaultCategory = 'Voz y guitarra'
}) => {
  const isSupported =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  const [recordState, setRecordState] = useState<'idle' | 'recording' | 'paused' | 'preview'>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [recordedMime, setRecordedMime] = useState<string>('audio/webm');
  const [recordedDuration, setRecordedDuration] = useState<number>(0);

  const [label, setLabel] = useState<string>(defaultLabel);
  const [category, setCategory] = useState<AudioTakeCategory>(defaultCategory);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerIntervalRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastMeterUpdateRef = useRef<number>(0);
  const activeStartMsRef = useRef<number>(0);
  const accumulatedMsRef = useRef<number>(0);
  const isDiscardingRef = useRef<boolean>(false);

  const cleanupMediaResources = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      isDiscardingRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      cleanupMediaResources();
    };
  }, [cleanupMediaResources]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const startMeterLoop = useCallback(() => {
    if (!analyserRef.current) return;
    const analyser = analyserRef.current;
    const data = new Uint8Array(analyser.fftSize);

    const tick = (now: number) => {
      if (!analyserRef.current) return;
      if (now - lastMeterUpdateRef.current >= 65) {
        lastMeterUpdateRef.current = now;
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const centered = (data[i] - 128) / 128;
          sumSq += centered * centered;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const normalized = Math.min(1, rms * 3.2);
        setAudioLevel(normalized);
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, []);

  const startTimerLoop = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
    }
    timerIntervalRef.current = window.setInterval(() => {
      const elapsedMs = accumulatedMsRef.current + (Date.now() - activeStartMsRef.current);
      setElapsedSeconds(elapsedMs / 1000);
    }, 200);
  }, []);

  const resetPreview = useCallback(() => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl('');
    setRecordedBlob(null);
    setRecordedDuration(0);
    setElapsedSeconds(0);
    accumulatedMsRef.current = 0;
  }, [previewUrl]);

  const handleStartRecording = async () => {
    if (!isSupported) {
      setErrorMsg('Tu navegador no admite grabación de micrófono mediante MediaRecorder.');
      return;
    }

    setErrorMsg(null);
    resetPreview();
    isDiscardingRef.current = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      streamRef.current = stream;

      const selectedMime = pickSupportedMimeType();
      const recorder = selectedMime
        ? new MediaRecorder(stream, { mimeType: selectedMime })
        : new MediaRecorder(stream);

      recorderRef.current = recorder;
      chunksRef.current = [];

      // Setup lightweight RMS meter
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          source.connect(analyser);
          audioCtxRef.current = ctx;
          analyserRef.current = analyser;
          startMeterLoop();
        }
      } catch {
        // level meter is optional
      }

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        setErrorMsg('Se interrumpió la grabación de audio en el navegador.');
        cleanupMediaResources();
        setRecordState('idle');
      };

      recorder.onstop = () => {
        const totalMs = accumulatedMsRef.current + (activeStartMsRef.current ? Date.now() - activeStartMsRef.current : 0);
        cleanupMediaResources();

        if (isDiscardingRef.current) {
          chunksRef.current = [];
          setRecordState('idle');
          return;
        }

        const mime = recorder.mimeType || selectedMime || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        chunksRef.current = [];

        if (blob.size === 0) {
          setErrorMsg('No se capturó audio en la grabación. Verifica que tu micrófono tenga señal.');
          setRecordState('idle');
          return;
        }

        const url = URL.createObjectURL(blob);
        setRecordedBlob(blob);
        setRecordedMime(mime);
        setRecordedDuration(Math.max(0.5, Math.round((totalMs / 1000) * 10) / 10));
        setPreviewUrl(url);
        setRecordState('preview');
      };

      accumulatedMsRef.current = 0;
      activeStartMsRef.current = Date.now();
      recorder.start(250);
      startTimerLoop();
      setRecordState('recording');
    } catch (err) {
      cleanupMediaResources();
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setErrorMsg('Permiso de micrófono denegado. Habilita el acceso al micrófono en tu navegador e inténtalo de nuevo.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setErrorMsg('No se encontró ningún micrófono conectado en este dispositivo.');
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        setErrorMsg('El micrófono está siendo utilizado por otra aplicación.');
      } else {
        setErrorMsg(
          err instanceof Error
            ? `No se pudo iniciar la grabación: ${err.message}`
            : 'No se pudo acceder al micrófono.'
        );
      }
      setRecordState('idle');
    }
  };

  const handlePauseResume = () => {
    const recorder = recorderRef.current;
    if (!recorder) return;

    if (recorder.state === 'recording' && typeof recorder.pause === 'function') {
      recorder.pause();
      accumulatedMsRef.current += Date.now() - activeStartMsRef.current;
      activeStartMsRef.current = 0;
      if (timerIntervalRef.current !== null) {
        window.clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }
      setRecordState('paused');
    } else if (recorder.state === 'paused' && typeof recorder.resume === 'function') {
      recorder.resume();
      activeStartMsRef.current = Date.now();
      startTimerLoop();
      setRecordState('recording');
    }
  };

  const handleStopRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    if (recordState === 'paused') {
      activeStartMsRef.current = 0;
    }
    recorder.stop();
  };

  const handleDiscard = () => {
    isDiscardingRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      cleanupMediaResources();
      resetPreview();
      setRecordState('idle');
    }
  };

  const handleAttachRecordedTake = () => {
    if (!recordedBlob) return;
    const cleanLabel = label.trim() || defaultLabel || 'Nota de voz';
    const ext = getExtensionFromMime(recordedMime);
    const slug = cleanLabel
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'toma';
    const file = new File([recordedBlob], `${slug}-${Date.now()}.${ext}`, {
      type: recordedMime || 'audio/webm'
    });
    onRecordedTake(file, {
      label: cleanLabel,
      category,
      durationSeconds: recordedDuration
    });
    resetPreview();
    setRecordState('idle');
  };

  return (
    <div className="p-4 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--accent-border)] space-y-3.5 animate-fadeIn">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div
            className={`w-7 h-7 rounded-full flex items-center justify-center ${
              recordState === 'recording'
                ? 'bg-rose-500/20 text-rose-500 animate-pulse'
                : 'bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
            }`}
          >
            <Mic className="w-3.5 h-3.5" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-[var(--text-primary)]">
              Grabadora Rápida de Ideas (100% local en navegador)
            </h4>
            <p className="text-[11px] text-[var(--text-muted)]">
              Captura guitarra, voz o ensayo directo en la canción sin salir del editor.
            </p>
          </div>
        </div>

        {onCancel && (
          <button
            type="button"
            onClick={() => {
              handleDiscard();
              onCancel();
            }}
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
            title="Cerrar grabadora"
            aria-label="Cerrar grabadora"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {!isSupported && (
        <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>Este navegador no soporta captura con MediaRecorder. Puedes subir un archivo de audio existente.</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Label & Category Fields */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
            Nombre de la toma
          </label>
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Ej. Voz y guitarra acústica"
            className="w-full px-2.5 py-1.5 text-xs rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-[var(--text-primary)]"
          />
        </div>

        <div className="space-y-1">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">
            Etiqueta / Tipo de toma
          </span>
          <div className="flex flex-wrap gap-1">
            {QUICK_TAKE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2 py-1 rounded text-[10px] font-medium transition-colors cursor-pointer border ${
                  category === cat
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-semibold'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-medium)]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Recorder Controls / Live Meter */}
      {recordState === 'idle' && (
        <div className="flex items-center justify-between gap-3 pt-1">
          <button
            type="button"
            disabled={!isSupported}
            onClick={() => void handleStartRecording()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors cursor-pointer shadow-xs disabled:opacity-50"
          >
            <Mic className="w-3.5 h-3.5" />
            <span>Comenzar grabación</span>
          </button>
          <span className="text-[11px] font-mono text-[var(--text-muted)]">
            Se guarda localmente (IndexedDB) y en Drive si está conectado.
          </span>
        </div>
      )}

      {(recordState === 'recording' || recordState === 'paused') && (
        <div className="p-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  recordState === 'recording' ? 'bg-rose-500 animate-ping' : 'bg-amber-500'
                }`}
              />
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                {recordState === 'recording' ? 'Grabando...' : 'En pausa'}
              </span>
            </div>
            <span className="font-mono text-sm font-bold tabular-nums text-[var(--text-primary)]">
              {formatSeconds(elapsedSeconds)}
            </span>
          </div>

          <div
            aria-label="Nivel de entrada del micrófono"
            className="w-full h-2 rounded-full bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] overflow-hidden"
          >
            <div
              className="h-full bg-gradient-to-r from-emerald-500 via-amber-500 to-rose-500 transition-all duration-75"
              style={{ width: `${Math.round((recordState === 'paused' ? 0 : audioLevel) * 100)}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePauseResume}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--border-medium)] text-xs font-medium cursor-pointer"
            >
              {recordState === 'paused' ? (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Reanudar</span>
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pausar</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleStopRecording}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--accent-primary)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] text-xs font-semibold cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Detener y previsualizar</span>
            </button>

            <button
              type="button"
              onClick={handleDiscard}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer ml-auto"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Descartar</span>
            </button>
          </div>
        </div>
      )}

      {recordState === 'preview' && previewUrl && (
        <div className="p-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--text-primary)]">
              Vista previa de la toma ({formatSeconds(recordedDuration)})
            </span>
            <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-[var(--accent-subtle)] text-[var(--accent-primary)]">
              {category}
            </span>
          </div>

          <audio controls src={previewUrl} className="w-full h-9" />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleAttachRecordedTake}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer shadow-xs"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Guardar toma en canción</span>
            </button>

            <button
              type="button"
              onClick={() => void handleStartRecording()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--border-medium)] text-xs font-medium cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Grabar de nuevo</span>
            </button>

            <button
              type="button"
              onClick={handleDiscard}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer ml-auto"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Descartar</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default QuickAudioRecorder;
