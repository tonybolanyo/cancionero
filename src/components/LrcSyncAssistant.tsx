import React, { useState, useEffect, useRef, useCallback, useId, useMemo } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Undo2,
  Check,
  Save,
  Download,
  Copy,
  Clock,
  Sparkles,
  Volume2,
  HelpCircle,
  Music,
  X
} from 'lucide-react';
import { SyncedLyricLine, LrcMetadata, formatLrcTimestamp, downloadFile } from '../types/lyrics';
import { serializeToLrc, createLrcBlob, stripChordsFromText } from '../lib/lyrics/parseLrc';
import { createVttBlob } from '../lib/lyrics/toVtt';
import type { ChordSegment } from '../lib/audio/chords';
import { extractChordsFromLine, getSuggestedChordsForTime } from '../lib/lyrics/tapToSync';
import { AccessibleModal } from './modals/AccessibleModal';

export interface AssignedVerseChordEntry {
  index: number;
  text: string;
  chords: string[];
  timestamp: number | null;
}

export interface LrcSyncAssistantProps {
  isOpen: boolean;
  onClose: () => void;
  rawLyrics: string;
  existingLines?: SyncedLyricLine[];
  currentTime: number;
  duration?: number;
  isPlaying: boolean;
  onSeek: (seconds: number) => void;
  onTogglePlay: () => void;
  songTitle: string;
  songArtist?: string;
  metadata?: LrcMetadata;
  detectedChords?: ChordSegment[];
  keySignature?: string;
  onSaveSyncedLyrics: (
    lines: SyncedLyricLine[],
    rawLrc: string,
    assignedChords?: AssignedVerseChordEntry[]
  ) => void;
}

interface StampingLine {
  id: string;
  text: string;
  timestamp: number | null;
  chords: string[];
}

interface UndoSnapshot {
  index: number;
  previousLine: StampingLine;
}

function prepareLinesFromText(lyricsText: string): StampingLine[] {
  if (!lyricsText) return [];
  const rawLines = lyricsText.split(/\r?\n/);
  const result: StampingLine[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i].trim();
    if (!rawLine || rawLine.startsWith('#')) {
      continue;
    }

    const lineChords = extractChordsFromLine(rawLine);
    const withoutChords = stripChordsFromText(rawLine, { cleanMarkdownHeaders: true }).trim();
    const cleanText = withoutChords
      .replace(/^\[\d{1,2}:[0-5]?\d(?:\.\d{1,3})?\]\s*/, '')
      .trim();
    if (!cleanText) continue;

    result.push({
      id: `stamp-line-${result.length}-${Date.now()}`,
      text: cleanText,
      timestamp: null,
      chords: lineChords
    });
  }

  return result;
}

export const LrcSyncAssistant: React.FC<LrcSyncAssistantProps> = ({
  isOpen,
  onClose,
  rawLyrics,
  existingLines,
  currentTime,
  duration,
  isPlaying,
  onSeek,
  onTogglePlay,
  songTitle,
  songArtist = 'Tony',
  metadata,
  detectedChords,
  keySignature = 'Am',
  onSaveSyncedLyrics
}) => {
  const [lines, setLines] = useState<StampingLine[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);
  const [includeSuggestedChordOnStamp, setIncludeSuggestedChordOnStamp] = useState<boolean>(false);
  const [stampFlash, setStampFlash] = useState<boolean>(false);
  const [copiedLrc, setCopiedLrc] = useState<boolean>(false);
  const [savedSuccess, setSavedSuccess] = useState<boolean>(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState<boolean>(false);

  const titleId = useId();
  const listContainerRef = useRef<HTMLDivElement>(null);
  const stampButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (isOpen) {
      const prepared = prepareLinesFromText(rawLyrics);
      if (existingLines && existingLines.length > 0) {
        setLines(
          existingLines.map((l, idx) => ({
            id: l.id || `line-${idx}`,
            text: l.text,
            timestamp: l.time,
            chords: prepared[idx]?.chords || []
          }))
        );
        const firstUnstamped = existingLines.findIndex((l) => l.time === undefined || l.time === null);
        setCurrentIndex(firstUnstamped >= 0 ? firstUnstamped : 0);
      } else {
        setLines(prepared);
        setCurrentIndex(0);
      }
      setUndoStack([]);
      setIncludeSuggestedChordOnStamp(Boolean(detectedChords && detectedChords.length > 0));
      setSavedSuccess(false);
    }
  }, [isOpen, rawLyrics, existingLines, detectedChords]);

  const lastAssignedChord = useMemo(() => {
    for (let i = Math.min(currentIndex, lines.length - 1); i >= 0; i--) {
      const lineChords = lines[i]?.chords;
      if (lineChords && lineChords.length > 0) {
        return lineChords[lineChords.length - 1];
      }
    }
    return null;
  }, [lines, currentIndex]);

  const suggestedChords = useMemo(
    () =>
      getSuggestedChordsForTime({
        timeSeconds: currentTime,
        detectedChords,
        keySignature,
        lastChord: lastAssignedChord,
        maxOptions: 6
      }),
    [currentTime, detectedChords, keySignature, lastAssignedChord]
  );

  const triggerFlash = useCallback(() => {
    setStampFlash(true);
    window.setTimeout(() => setStampFlash(false), 200);
  }, []);

  const handleStampCurrent = useCallback(
    (withSuggestedChord: boolean = includeSuggestedChordOnStamp) => {
      if (currentIndex >= lines.length) return;

      const currentLine = lines[currentIndex];
      const stampedTime = Math.max(0, Math.round(currentTime * 100) / 100);
      const topChord = suggestedChords[0]?.chord;

      setUndoStack((prev) => [
        ...prev.slice(-49),
        {
          index: currentIndex,
          previousLine: {
            ...currentLine,
            chords: [...currentLine.chords]
          }
        }
      ]);

      setLines((prev) => {
        const updated = [...prev];
        const target = updated[currentIndex];
        if (!target) return prev;
        const nextChords =
          withSuggestedChord && topChord && target.chords[target.chords.length - 1] !== topChord
            ? [...target.chords, topChord]
            : target.chords;

        updated[currentIndex] = {
          ...target,
          timestamp: stampedTime,
          chords: nextChords
        };
        return updated;
      });

      triggerFlash();
      setCurrentIndex((prev) => Math.min(prev + 1, lines.length));
    },
    [currentIndex, currentTime, includeSuggestedChordOnStamp, lines, suggestedChords, triggerFlash]
  );

  const handleAssignChordToCurrent = useCallback(
    (chordName: string, stampIfUnstamped: boolean = true) => {
      const targetIndex = currentIndex < lines.length ? currentIndex : Math.max(0, lines.length - 1);
      const targetLine = lines[targetIndex];
      if (!targetLine || !chordName.trim()) return;

      const cleanChord = chordName.trim();
      const stampedTime =
        stampIfUnstamped && targetLine.timestamp === null
          ? Math.max(0, Math.round(currentTime * 100) / 100)
          : targetLine.timestamp;

      setUndoStack((prev) => [
        ...prev.slice(-49),
        {
          index: targetIndex,
          previousLine: {
            ...targetLine,
            chords: [...targetLine.chords]
          }
        }
      ]);

      setLines((prev) => {
        const updated = [...prev];
        const cur = updated[targetIndex];
        if (!cur) return prev;
        const nextChords =
          cur.chords[cur.chords.length - 1] === cleanChord ? cur.chords : [...cur.chords, cleanChord];
        updated[targetIndex] = {
          ...cur,
          timestamp: stampedTime,
          chords: nextChords
        };
        return updated;
      });

      triggerFlash();
    },
    [currentIndex, currentTime, lines, triggerFlash]
  );

  const handleRemoveLastChordOnLine = (idx: number) => {
    const targetLine = lines[idx];
    if (!targetLine || targetLine.chords.length === 0) return;

    setUndoStack((prev) => [
      ...prev.slice(-49),
      {
        index: idx,
        previousLine: {
          ...targetLine,
          chords: [...targetLine.chords]
        }
      }
    ]);

    setLines((prev) => {
      const updated = [...prev];
      const cur = updated[idx];
      if (!cur) return prev;
      updated[idx] = {
        ...cur,
        chords: cur.chords.slice(0, -1)
      };
      return updated;
    });
  };

  const handleUndo = useCallback(() => {
    if (undoStack.length > 0) {
      const lastAction = undoStack[undoStack.length - 1];
      setUndoStack((prev) => prev.slice(0, -1));
      setLines((prev) => {
        const updated = [...prev];
        if (updated[lastAction.index]) {
          updated[lastAction.index] = lastAction.previousLine;
        }
        return updated;
      });
      setCurrentIndex(lastAction.index);

      const previousStamp = lines[lastAction.index - 1]?.timestamp;
      if (previousStamp !== undefined && previousStamp !== null) {
        onSeek(Math.max(0, previousStamp - 0.2));
      }
      return;
    }

    if (currentIndex <= 0 && (!lines[0] || lines[0].timestamp === null)) return;

    const targetIdx = currentIndex > 0 ? currentIndex - 1 : 0;
    setLines((prev) => {
      const updated = [...prev];
      updated[targetIdx] = {
        ...updated[targetIdx],
        timestamp: null
      };
      return updated;
    });
    setCurrentIndex(targetIdx);

    const previousStamp = lines[targetIdx - 1]?.timestamp;
    if (previousStamp !== undefined && previousStamp !== null) {
      onSeek(Math.max(0, previousStamp - 0.2));
    }
  }, [currentIndex, lines, onSeek, undoStack]);

  const handleReset = () => {
    setLines((prev) => prev.map((l) => ({ ...l, timestamp: null })));
    setUndoStack([]);
    setCurrentIndex(0);
    onSeek(0);
  };

  const handleNudgeTimestamp = (index: number, deltaSeconds: number) => {
    setLines((prev) => {
      const updated = [...prev];
      const cur = updated[index]?.timestamp;
      if (cur !== null && cur !== undefined) {
        updated[index] = {
          ...updated[index],
          timestamp: Math.max(0, Math.round((cur + deltaSeconds) * 100) / 100)
        };
      }
      return updated;
    });
  };

  const handleSelectLineToStamp = (idx: number) => {
    setCurrentIndex(idx);
    const stamped = lines[idx]?.timestamp;
    if (stamped !== null && stamped !== undefined) {
      onSeek(stamped);
    }
  };

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space' || e.key === 'Enter') {
        e.preventDefault();
        handleStampCurrent(includeSuggestedChordOnStamp);
      } else if (e.key.toLowerCase() === 'a' || e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleStampCurrent(true);
      } else if (/^[1-6]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const opt = suggestedChords[idx];
        if (opt) {
          e.preventDefault();
          handleAssignChordToCurrent(opt.chord, true);
        }
      } else if (e.code === 'Backspace') {
        e.preventDefault();
        handleUndo();
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        onTogglePlay();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isOpen,
    handleStampCurrent,
    includeSuggestedChordOnStamp,
    suggestedChords,
    handleAssignChordToCurrent,
    handleUndo,
    onTogglePlay
  ]);

  useEffect(() => {
    if (!listContainerRef.current) return;
    const activeEl = listContainerRef.current.querySelector(
      `[data-stamp-index="${currentIndex}"]`
    ) as HTMLElement | null;
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [currentIndex]);

  const getStampedSyncedLines = (): SyncedLyricLine[] => {
    return lines
      .filter((l) => l.timestamp !== null)
      .map((l, idx) => ({
        id: `lrc-${idx}-${Math.round((l.timestamp || 0) * 100)}`,
        time: l.timestamp || 0,
        text: l.text
      }))
      .sort((a, b) => a.time - b.time);
  };

  const handleApplyToSong = () => {
    const stamped = getStampedSyncedLines();
    const lrcText = serializeToLrc(stamped, {
      title: metadata?.title || songTitle,
      artist: metadata?.artist || songArtist,
      by: 'Cancionero Tap-to-Sync Assistant'
    });

    const assignedChords: AssignedVerseChordEntry[] = lines
      .map((l, index) => ({
        index,
        text: l.text,
        chords: l.chords,
        timestamp: l.timestamp
      }))
      .filter((item) => item.chords.length > 0);

    onSaveSyncedLyrics(stamped, lrcText, assignedChords);
    setSavedSuccess(true);
    window.setTimeout(() => {
      setSavedSuccess(false);
      onClose();
    }, 900);
  };

  const handleExportLrc = () => {
    const stamped = getStampedSyncedLines();
    const blob = createLrcBlob(stamped, {
      title: metadata?.title || songTitle,
      artist: metadata?.artist || songArtist,
      by: 'Cancionero'
    });
    downloadFile(blob, `${songTitle.toLowerCase().replace(/\s+/g, '-')}-sincronizada.lrc`);
  };

  const handleExportVtt = () => {
    const stamped = getStampedSyncedLines();
    const blob = createVttBlob(stamped, {
      title: metadata?.title || songTitle,
      artist: metadata?.artist || songArtist
    });
    downloadFile(blob, `${songTitle.toLowerCase().replace(/\s+/g, '-')}-subtitulos.vtt`);
  };

  const handleCopyLrcText = () => {
    const stamped = getStampedSyncedLines();
    const text = serializeToLrc(stamped, {
      title: metadata?.title || songTitle,
      artist: metadata?.artist || songArtist
    });
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedLrc(true);
    window.setTimeout(() => setCopiedLrc(false), 2000);
  };

  if (!isOpen) return null;

  const stampedCount = lines.filter((l) => l.timestamp !== null).length;
  const assignedChordsCount = lines.reduce((acc, line) => acc + line.chords.length, 0);
  const totalCount = lines.length;
  const isFinished = totalCount > 0 && stampedCount === totalCount;
  const currentLine = currentIndex < lines.length ? lines[currentIndex] : null;
  const nextLine = currentIndex + 1 < lines.length ? lines[currentIndex + 1] : null;
  const canUndo = undoStack.length > 0 || currentIndex > 0 || Boolean(lines[0]?.timestamp !== null);

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      titleId={titleId}
      zIndexClass="z-60"
      initialFocusRef={stampButtonRef}
      backdropClassName="fixed inset-0 z-60 flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-black/80 backdrop-blur-sm overflow-hidden animate-fadeIn"
      panelClassName="relative w-full max-w-4xl xl:max-w-5xl 2xl:max-w-6xl max-h-[94vh] flex flex-col rounded-2xl bg-[var(--bg-modal)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden text-[var(--text-primary)]"
    >
      <div className="flex items-center justify-between p-4 sm:px-6 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[var(--accent-subtle)] border border-[var(--accent-border)] flex items-center justify-center text-[var(--accent-primary)] shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id={titleId} className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                Asistente de Sincronización y Acordes (Tap-to-Sync)
              </h3>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold tabular-nums bg-[var(--accent-subtle)] text-[var(--accent-primary)] border border-[var(--accent-border)] whitespace-nowrap">
                {stampedCount} / {totalCount} versos
              </span>
              {assignedChordsCount > 0 && (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold tabular-nums bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] whitespace-nowrap">
                  {assignedChordsCount} acordes
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Pulsa{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-modal)] border border-[var(--border-subtle)] font-mono text-[10px] font-bold text-[var(--text-primary)]">
                Espacio
              </kbd>{' '}
              para tiempo,{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-modal)] border border-[var(--border-subtle)] font-mono text-[10px] font-bold text-[var(--text-primary)]">
                A
              </kbd>{' '}
              para tiempo + acorde, o{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-modal)] border border-[var(--border-subtle)] font-mono text-[10px] font-bold text-[var(--text-primary)]">
                1–6
              </kbd>{' '}
              para asignar acorde al verso activo.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowShortcutsHelp(!showShortcutsHelp)}
            className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
            title="Atajos de teclado"
            aria-label="Mostrar atajos de teclado"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
            title="Cerrar asistente"
            aria-label="Cerrar asistente"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {showShortcutsHelp && (
        <div className="p-3 bg-[var(--accent-subtle)]/40 border-b border-[var(--accent-border)] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1 font-mono">
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-modal)] border border-[var(--border-subtle)] text-[10px] font-bold">
                Espacio
              </kbd>
              <span>/</span>
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-modal)] border border-[var(--border-subtle)] text-[10px] font-bold">
                Enter
              </kbd>
              <span>: Estampar y avanzar</span>
            </span>
            <span className="inline-flex items-center gap-1 font-mono">
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-modal)] border border-[var(--border-subtle)] text-[10px] font-bold">
                A
              </kbd>
              <span>: Estampar + acorde sugerido</span>
            </span>
            <span className="inline-flex items-center gap-1 font-mono">
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-modal)] border border-[var(--border-subtle)] text-[10px] font-bold">
                1–6
              </kbd>
              <span>: Asignar acorde al verso activo</span>
            </span>
            <span className="inline-flex items-center gap-1 font-mono">
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-modal)] border border-[var(--border-subtle)] text-[10px] font-bold">
                Backspace
              </kbd>
              <span>: Deshacer</span>
            </span>
            <span className="inline-flex items-center gap-1 font-mono">
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-modal)] border border-[var(--border-subtle)] text-[10px] font-bold">
                P
              </kbd>
              <span>: Pausar / Continuar</span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowShortcutsHelp(false)}
            className="text-[11px] text-[var(--text-muted)] hover:underline cursor-pointer"
          >
            Ocultar
          </button>
        </div>
      )}

      <div className="p-4 sm:p-6 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex flex-col items-center justify-center text-center relative">
        <div className="flex flex-wrap items-center justify-center gap-4 mb-3">
          <button
            type="button"
            onClick={onTogglePlay}
            className="w-11 h-11 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] flex items-center justify-center shadow-md cursor-pointer transition-transform active:scale-95"
            title={isPlaying ? 'Pausar audio (Tecla P)' : 'Iniciar audio (Tecla P)'}
          >
            {isPlaying ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 ml-0.5 fill-current" />
            )}
          </button>

          <div className="flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-bold text-[var(--text-primary)] tabular-nums">
              {formatLrcTimestamp(currentTime)}
            </span>
            {duration ? (
              <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums">
                / {formatLrcTimestamp(duration)}
              </span>
            ) : null}
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border ${
              isPlaying
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
            }`}
          >
            <span>{isPlaying ? 'Reproduciendo' : 'En pausa'}</span>
          </span>
        </div>

        <div className="w-full max-w-2xl xl:max-w-4xl py-2 px-4 min-h-[96px] flex flex-col items-center justify-center">
          {isFinished && !currentLine ? (
            <div className="text-center space-y-1.5 animate-fadeIn">
              <div className="w-10 h-10 mx-auto rounded-xl bg-emerald-500/20 text-emerald-500 flex items-center justify-center">
                <Check className="w-5 h-5" />
              </div>
              <h4 className="text-base font-bold text-[var(--text-primary)]">
                Todos los versos han sido sincronizados
              </h4>
              <p className="text-xs text-[var(--text-muted)]">
                Puedes seguir afinando marcas +/-100ms, asignar acordes o aplicar los cambios a la canción.
              </p>
            </div>
          ) : currentLine ? (
            <div className="space-y-1.5 w-full">
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="text-[11px] font-mono uppercase tracking-widest text-[var(--accent-primary)] font-semibold">
                  Verso actual ({currentIndex + 1} de {totalCount})
                </span>
                {currentLine.chords.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[11px] font-mono font-bold text-[var(--accent-primary)]">
                    <Music className="w-3 h-3" />
                    <span>{currentLine.chords.map((c) => `[${c}]`).join(' ')}</span>
                  </span>
                )}
              </div>
              <p
                className={`font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)] transition-transform duration-150 ${
                  stampFlash ? 'scale-105 text-[var(--accent-primary)]' : ''
                }`}
              >
                {currentLine.text}
              </p>
              {nextLine && (
                <p className="text-xs sm:text-sm font-serif text-[var(--text-muted)] italic truncate">
                  Siguiente: {nextLine.text}
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">No hay líneas disponibles para sincronizar.</p>
          )}
        </div>

        {/* Suggested / Detected Chords Quick Tap Strip */}
        <div className="w-full max-w-3xl mt-2 mb-3 p-2.5 rounded-xl bg-[var(--bg-modal)] border border-[var(--border-subtle)] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
              <Music className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Acordes en este instante ({keySignature}) — pulsa 1–6 o haz clic:</span>
            </span>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeSuggestedChordOnStamp}
                onChange={(e) => setIncludeSuggestedChordOnStamp(e.target.checked)}
                className="accent-[var(--accent-primary)] cursor-pointer"
              />
              <span>Incluir acorde sugerido al marcar con Espacio</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {suggestedChords.map((opt, idx) => (
              <button
                key={`${opt.chord}-${opt.source}`}
                type="button"
                onClick={() => handleAssignChordToCurrent(opt.chord, true)}
                disabled={totalCount === 0}
                title={`${opt.chord}${opt.reason ? ` (${opt.reason})` : ''} — Atajo: tecla ${idx + 1}`}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-mono transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40 ${
                  opt.isCurrentAtPlayhead
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-bold shadow-xs'
                    : opt.source === 'detected'
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] border-[var(--accent-border)] font-semibold hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)]'
                    : 'bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)]'
                }`}
              >
                <span className="text-[10px] opacity-75">{idx + 1}</span>
                <span className="font-bold">[{opt.chord}]</span>
                {opt.isCurrentAtPlayhead && (
                  <span className="text-[9px] uppercase tracking-wider opacity-90">En maqueta</span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full max-w-2xl justify-center">
          <button
            type="button"
            onClick={handleUndo}
            disabled={!canUndo}
            className="px-3.5 py-3 rounded-xl bg-[var(--bg-modal)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)] text-[var(--text-secondary)] transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed flex items-center gap-1.5 text-xs font-semibold shadow-xs whitespace-nowrap"
            title="Deshacer última acción y retroceder (Tecla Backspace)"
          >
            <Undo2 className="w-4 h-4" />
            <span>Deshacer</span>
          </button>

          <button
            ref={stampButtonRef}
            type="button"
            onClick={() => handleStampCurrent(includeSuggestedChordOnStamp)}
            disabled={currentIndex >= lines.length}
            className={`flex-1 min-w-[200px] py-3.5 px-5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 shadow-lg transition-all active:scale-95 cursor-pointer select-none whitespace-nowrap ${
              stampFlash
                ? 'bg-emerald-500 text-white ring-4 ring-emerald-500/30'
                : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)]'
            } disabled:opacity-40 disabled:cursor-not-allowed`}
            title="Estampar tiempo actual en este verso y pasar al siguiente (Barra Espaciadora)"
          >
            <Clock className="w-4 h-4 shrink-0" />
            <span>Marcar Verso [Espacio]</span>
          </button>

          <button
            type="button"
            onClick={() => handleStampCurrent(true)}
            disabled={currentIndex >= lines.length || suggestedChords.length === 0}
            className="px-3.5 py-3 rounded-xl bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 text-xs font-bold whitespace-nowrap"
            title={`Marcar tiempo e insertar [${suggestedChords[0]?.chord || ''}] (Tecla A)`}
          >
            <Music className="w-4 h-4 shrink-0" />
            <span>+ [{suggestedChords[0]?.chord || 'Acorde'}] [A]</span>
          </button>

          <button
            type="button"
            onClick={handleReset}
            className="px-3 py-3 rounded-xl bg-[var(--bg-modal)] border border-[var(--border-subtle)] hover:text-red-500 text-[var(--text-muted)] transition-colors cursor-pointer text-xs font-semibold shadow-xs"
            title="Reiniciar todas las marcas de tiempo a cero"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={listContainerRef}
        className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-1.5 divide-y divide-[var(--border-subtle)]/40"
        style={{ minHeight: '200px', maxHeight: '380px' }}
      >
        {lines.map((line, idx) => {
          const isCurrent = idx === currentIndex;
          const isStamped = line.timestamp !== null;

          return (
            <div
              key={line.id}
              data-stamp-index={idx}
              className={`pt-2 first:pt-0 flex items-center justify-between gap-3 p-2.5 rounded-xl transition-colors ${
                isCurrent
                  ? 'bg-[var(--accent-subtle)] border border-[var(--accent-border)]'
                  : isStamped
                  ? 'hover:bg-[var(--bg-surface-subtle)]'
                  : 'opacity-70 hover:opacity-95'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <span className="text-[11px] font-mono text-[var(--text-muted)] w-6 text-right shrink-0 tabular-nums">
                  {idx + 1}.
                </span>

                <button
                  type="button"
                  onClick={() => handleSelectLineToStamp(idx)}
                  className={`px-2 py-0.5 rounded font-mono text-xs tabular-nums font-semibold shrink-0 cursor-pointer transition-colors ${
                    isStamped
                      ? 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--accent-primary)] hover:bg-[var(--accent-subtle)]'
                      : isCurrent
                      ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                      : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)]'
                  }`}
                  title={isStamped ? `Escuchar desde ${formatLrcTimestamp(line.timestamp!)}` : 'Seleccionar para marcar'}
                >
                  {isStamped ? formatLrcTimestamp(line.timestamp!) : '--:--.--'}
                </button>

                {line.chords.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveLastChordOnLine(idx)}
                    className="px-1.5 py-0.5 rounded bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[10px] font-mono font-bold text-[var(--accent-primary)] shrink-0 cursor-pointer hover:opacity-80"
                    title="Clic para quitar el último acorde asignado a este verso"
                  >
                    {line.chords.map((c) => `[${c}]`).join(' ')}
                  </button>
                )}

                <span
                  onClick={() => handleSelectLineToStamp(idx)}
                  className={`font-serif text-xs sm:text-sm truncate cursor-pointer ${
                    isCurrent ? 'font-bold text-[var(--text-primary)]' : 'text-[var(--text-primary)]'
                  }`}
                >
                  {line.text}
                </span>
              </div>

              {isStamped && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleNudgeTimestamp(idx, -0.1)}
                    className="px-1.5 py-0.5 rounded bg-[var(--bg-modal)] hover:bg-[var(--accent-subtle)] border border-[var(--border-subtle)] text-[10px] font-mono text-[var(--text-secondary)] hover:text-[var(--accent-primary)] cursor-pointer tabular-nums"
                    title="Adelantar 100ms (-0.1s)"
                  >
                    -100ms
                  </button>
                  <button
                    type="button"
                    onClick={() => handleNudgeTimestamp(idx, 0.1)}
                    className="px-1.5 py-0.5 rounded bg-[var(--bg-modal)] hover:bg-[var(--accent-subtle)] border border-[var(--border-subtle)] text-[10px] font-mono text-[var(--text-secondary)] hover:text-[var(--accent-primary)] cursor-pointer tabular-nums"
                    title="Retrasar 100ms (+0.1s)"
                  >
                    +100ms
                  </button>
                  <button
                    type="button"
                    onClick={() => line.timestamp !== null && onSeek(line.timestamp)}
                    className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--accent-primary)] cursor-pointer"
                    title="Reproducir desde aquí"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="p-4 sm:px-6 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportLrc}
            disabled={stampedCount === 0}
            className="px-3 py-1.5 rounded-lg bg-[var(--bg-modal)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)] text-[var(--text-secondary)] transition-colors cursor-pointer disabled:opacity-40 flex items-center gap-1.5 font-medium whitespace-nowrap"
            title="Descargar archivo LRC local"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar .LRC</span>
          </button>

          <button
            type="button"
            onClick={handleExportVtt}
            disabled={stampedCount === 0}
            className="px-3 py-1.5 rounded-lg bg-[var(--bg-modal)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)] text-[var(--text-secondary)] transition-colors cursor-pointer disabled:opacity-40 flex items-center gap-1.5 font-medium whitespace-nowrap"
            title="Descargar archivo WebVTT"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar .VTT</span>
          </button>

          <button
            type="button"
            onClick={handleCopyLrcText}
            disabled={stampedCount === 0}
            className="p-1.5 rounded-lg bg-[var(--bg-modal)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)] text-[var(--text-secondary)] transition-colors cursor-pointer disabled:opacity-40"
            title="Copiar texto LRC al portapapeles"
          >
            {copiedLrc ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Cancelar
          </button>

          <button
            type="button"
            onClick={handleApplyToSong}
            disabled={stampedCount === 0 && assignedChordsCount === 0}
            className={`px-4 py-2 rounded-xl font-semibold text-xs transition-all flex items-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap ${
              savedSuccess
                ? 'bg-emerald-600 text-white'
                : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] disabled:opacity-40 disabled:cursor-not-allowed'
            }`}
          >
            {savedSuccess ? (
              <>
                <Check className="w-4 h-4" />
                <span>Guardado</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>
                  Aplicar ({stampedCount} tiempos
                  {assignedChordsCount > 0 ? ` · ${assignedChordsCount} acordes` : ''})
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </AccessibleModal>
  );
};

