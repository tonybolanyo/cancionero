import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  useKeyboardShortcuts,
  SHORTCUT_PRIORITY,
  isEditableTarget
} from '../hooks/useKeyboardShortcuts';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  ScrollText,
  Pause,
  Guitar,
  SunMedium,
  SlidersHorizontal,
  Contrast,
  Timer,
  Footprints
} from 'lucide-react';
import { Song } from '../types/song';
import { resolveSongDurationSeconds } from '../utils/songDuration';
import {
  AccidentalPreference,
  transposeChord,
  transposeLyrics
} from '../utils/markdownParser';
import {
  areSegmentsChordOrCueOnly,
  formatChordSegmentLyricText,
  hasChordBrackets,
  hasInlinePerformanceCues,
  parseLyricLineWithCues,
  parsePerformanceCueLine
} from '../lib/lyrics/performanceCues';
import { computeBarlineChordSlots } from '../lib/lyrics/lyricBarlines';
import {
  InstrumentType,
  chordShapeWithCapo,
  extractUniqueChordsFromLyrics,
  resolveSongChordVoicings
} from '../lib/music/chordDiagrams';
import {
  hasInlineTabTokens,
  parseLyricsDocumentBlocks,
  splitLineInlineTabs,
  transposeTabBlock
} from '../lib/music/tabNotation';
import { TabDiagramBlock } from './TabDiagramBlock';
import { RhythmPatternBlock } from './RhythmPatternBlock';
import {
  buildLooperArrangementPlan,
  findLooperCueForHeading,
  type LooperPedalProfile
} from '../lib/music/looperArrangement';
import { LooperCueInlineBadge, LooperStageSummaryStrip } from './LooperPlanPanel';
import { chordToFunctionalSymbol } from '../lib/music/harmonyEngine';
import { playChordPreview } from '../lib/audio/chordSynth';
import { ChordDiagramCard, HarmonicNotationView } from './ChordDiagramCard';
import { MetronomeWidget } from './MetronomeWidget';
import { useDialogFocusManagement } from './modals/AccessibleModal';

export interface StageSetlistItem {
  song: Song;
  cue?: string;
  semitones?: number;
  capoFret?: number;
}

interface StageModeOverlayProps {
  items: StageSetlistItem[];
  initialIndex?: number;
  initialSemitones?: number;
  initialCapoFret?: number;
  initialInstrument?: InstrumentType;
  initialNotationView?: HarmonicNotationView;
  accidentalPreference?: AccidentalPreference;
  initialShowLooper?: boolean;
  initialLooperProfile?: LooperPedalProfile;
  onCapoChange?: (capoFret: number, song: Song) => void;
  onSemitonesChange?: (semitones: number, song: Song) => void;
  onClose: () => void;
}

const CAPO_FRETS = [0, 1, 2, 3, 4, 5, 6, 7] as const;

function parseDurationSeconds(song: Song): number {
  return resolveSongDurationSeconds(song) ?? 210;
}

export const StageModeOverlay: React.FC<StageModeOverlayProps> = ({
  items,
  initialIndex = 0,
  initialSemitones = 0,
  initialCapoFret = 0,
  initialInstrument = 'guitar',
  initialNotationView = 'chords',
  accidentalPreference = 'sharps',
  initialShowLooper,
  initialLooperProfile,
  onCapoChange,
  onSemitonesChange,
  onClose
}) => {
  const clampCapo = (fret: number) => Math.max(0, Math.min(7, Math.round(fret) || 0));

  const [currentIndex, setCurrentIndex] = useState<number>(
    Math.max(0, Math.min(initialIndex, Math.max(0, items.length - 1)))
  );
  // Keep per-song transposition & capo overrides so switching songs in a setlist never forgets them
  const [overridesBySongId, setOverridesBySongId] = useState<
    Record<string, { semitones: number; capoFret: number }>
  >(() => {
    const seed: Record<string, { semitones: number; capoFret: number }> = {};
    items.forEach((item, idx) => {
      const s = idx === initialIndex ? initialSemitones : (item.semitones ?? 0);
      const c =
        idx === initialIndex
          ? clampCapo(initialCapoFret)
          : clampCapo(item.capoFret ?? item.song.capoFret ?? 0);
      if (s !== 0 || c !== 0) {
        seed[item.song.id] = { semitones: s, capoFret: c };
      }
    });
    return seed;
  });
  const [highContrast, setHighContrast] = useState<boolean>(() => {
    try {
      return localStorage.getItem('cancionero_stage_high_contrast') === '1';
    } catch {
      return false;
    }
  });
  const [countInRemaining, setCountInRemaining] = useState<number | null>(null);
  const [instrument] = useState<InstrumentType>(initialInstrument);
  const [notationView] = useState<HarmonicNotationView>(initialNotationView);
  const [showDiagrams, setShowDiagrams] = useState<boolean>(true);
  const [showBarlines, setShowBarlines] = useState<boolean>(false);
  const [showLooperCues, setShowLooperCues] = useState<boolean>(() => {
    if (typeof initialShowLooper === 'boolean') return initialShowLooper;
    try {
      return localStorage.getItem('cancionero_stage_show_looper') === '1';
    } catch {
      return false;
    }
  });
  const [looperProfile, setLooperProfile] = useState<LooperPedalProfile>(() => {
    if (initialLooperProfile) return initialLooperProfile;
    try {
      const saved = localStorage.getItem('cancionero_looper_profile');
      if (saved === 'rc20xl' || saved === 'multitrack') return saved;
    } catch {
      // ignore
    }
    return 'rc20xl';
  });
  const [isAutoScrolling, setIsAutoScrolling] = useState<boolean>(false);
  const [scrollSpeedMultiplier, setScrollSpeedMultiplier] = useState<number>(1.0);
  const [fontScale, setFontScale] = useState<'md' | 'lg' | 'xl'>('lg');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [wakeLockActive, setWakeLockActive] = useState<boolean>(false);
  const [swipeFeedback, setSwipeFeedback] = useState<string | null>(null);
  const [showMobileStageTools, setShowMobileStageTools] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const prevIndexRef = useRef<number>(currentIndex);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const swipeTimerRef = useRef<number | null>(null);
  const countInTimerRef = useRef<number | null>(null);
  const { register, unregister } = useKeyboardShortcuts();

  const activeItem = items[currentIndex];
  const song = activeItem?.song;
  const activeOverride = song ? overridesBySongId[song.id] : undefined;
  const semitones = activeOverride?.semitones ?? (currentIndex === initialIndex ? initialSemitones : (activeItem?.semitones ?? 0));
  const capoFret = activeOverride?.capoFret ?? (currentIndex === initialIndex ? clampCapo(initialCapoFret) : clampCapo(activeItem?.capoFret ?? 0));

  useDialogFocusManagement({
    isOpen: Boolean(song),
    panelRef: containerRef,
    closeOnEscape: false,
    lockBodyScroll: true
  });

  // Scroll back to top and cancel any pending count-in when changing song
  useEffect(() => {
    if (prevIndexRef.current !== currentIndex) {
      prevIndexRef.current = currentIndex;
      if (countInTimerRef.current) {
        window.clearInterval(countInTimerRef.current);
        countInTimerRef.current = null;
      }
      setCountInRemaining(null);
    }
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTo({ top: 0 });
    }
  }, [currentIndex]);

  useEffect(() => {
    return () => {
      if (swipeTimerRef.current) {
        window.clearTimeout(swipeTimerRef.current);
      }
      if (countInTimerRef.current) {
        window.clearInterval(countInTimerRef.current);
      }
    };
  }, []);

  // Screen WakeLock API to prevent tablet/phone sleep on stage
  useEffect(() => {
    let wakeLock: any = null;
    let active = true;

    const requestLock = async () => {
      try {
        const nav = navigator as unknown as { wakeLock?: { request: (type: 'screen') => Promise<any> } };
        if (nav.wakeLock) {
          wakeLock = await nav.wakeLock.request('screen');
          if (active) setWakeLockActive(true);
        }
      } catch {
        if (active) setWakeLockActive(false);
      }
    };

    void requestLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void requestLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wakeLock?.release) {
        void wakeLock.release().catch(() => {});
      }
    };
  }, []);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && containerRef.current) {
        await containerRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore fullscreen denial inside iframe
    }
  };

  // Smart auto-scroll paced by song duration & tempo
  useEffect(() => {
    if (!isAutoScrolling || !scrollBodyRef.current || !song) return;

    const el = scrollBodyRef.current;
    const durationSec = parseDurationSeconds(song);
    const intervalMs = 50;

    const id = window.setInterval(() => {
      const scrollableDistance = Math.max(200, el.scrollHeight - el.clientHeight);
      const pxPerSec = (scrollableDistance / durationSec) * scrollSpeedMultiplier;
      const stepPx = Math.max(0.45, (pxPerSec * intervalMs) / 1000);
      el.scrollTop += stepPx;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) {
        setIsAutoScrolling(false);
      }
    }, intervalMs);

    return () => window.clearInterval(id);
  }, [isAutoScrolling, scrollSpeedMultiplier, song]);

  // Register Escape at overlay priority (below active modals, above back navigation)
  useEffect(() => {
    register('stage-mode-escape', {
      key: 'Escape',
      priority: SHORTCUT_PRIORITY.OVERLAY,
      description: 'Cerrar modo escenario',
      callback: () => {
        onClose();
        return true;
      },
    });
    return () => unregister('stage-mode-escape');
  }, [register, unregister, onClose]);

  // Keyboard & Bluetooth pedal support (ArrowRight/PageDown, ArrowLeft/PageUp, Space)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isEditableTarget(e.target)) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        setCurrentIndex(prev => Math.min(items.length - 1, prev + 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        setCurrentIndex(prev => Math.max(0, prev - 1));
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsAutoScrolling(prev => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items.length]);

  const soundingKey = useMemo(
    () => (song ? transposeChord(song.key || 'Am', semitones, accidentalPreference) : 'Am'),
    [song, semitones, accidentalPreference]
  );

  const transposedLyrics = useMemo(
    () => (song ? transposeLyrics(song.lyrics, semitones, accidentalPreference, song.tuning) : ''),
    [song, semitones, accidentalPreference]
  );

  const uniqueChords = useMemo(
    () => extractUniqueChordsFromLyrics(transposedLyrics),
    [transposedLyrics]
  );

  const resolvedStageVoicings = useMemo(
    () =>
      song
        ? resolveSongChordVoicings(uniqueChords, {
            instrument,
            tuning: song.tuning,
            capoFret,
            semitones,
            accidentalPreference,
            referenceKey: soundingKey,
            audioAnalysisChords: song.audioAnalysis?.chords,
            savedVoicings: song.chordVoicings
          })
        : { bySoundingChord: {}, entries: {} },
    [song, uniqueChords, instrument, capoFret, semitones, accidentalPreference, soundingKey]
  );

  const stageLooperPlan = useMemo(
    () =>
      song
        ? buildLooperArrangementPlan({
            title: song.title,
            lyrics: transposedLyrics,
            tempo: song.tempo,
            timeSignature: song.timeSignature,
            audioAnalysis: song.audioAnalysis || null,
            pedalProfile: looperProfile,
            strategyMode: 'auto'
          })
        : null,
    [song, transposedLyrics, looperProfile]
  );

  if (!song) return null;

  const updateSemitones = (nextRaw: number) => {
    const wrapped = nextRaw > 11 ? nextRaw - 12 : nextRaw < -11 ? nextRaw + 12 : nextRaw;
    setOverridesBySongId((prev) => ({
      ...prev,
      [song.id]: { semitones: wrapped, capoFret }
    }));
    onSemitonesChange?.(wrapped, song);
  };

  const updateCapoFret = (nextRaw: number) => {
    const clamped = clampCapo(nextRaw);
    setOverridesBySongId((prev) => ({
      ...prev,
      [song.id]: { semitones, capoFret: clamped }
    }));
    onCapoChange?.(clamped, song);
  };

  const toggleHighContrast = () => {
    setHighContrast((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('cancionero_stage_high_contrast', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const startCountInAutoScroll = () => {
    if (isAutoScrolling) {
      setIsAutoScrolling(false);
      return;
    }
    if (countInTimerRef.current) {
      window.clearInterval(countInTimerRef.current);
      countInTimerRef.current = null;
      setCountInRemaining(null);
      return;
    }
    let remaining = 3;
    setCountInRemaining(remaining);
    countInTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        if (countInTimerRef.current) {
          window.clearInterval(countInTimerRef.current);
          countInTimerRef.current = null;
        }
        setCountInRemaining(null);
        setIsAutoScrolling(true);
      } else {
        setCountInRemaining(remaining);
      }
    }, 800);
  };

  const showSwipeNotice = (label: string) => {
    setSwipeFeedback(label);
    if (swipeTimerRef.current) {
      window.clearTimeout(swipeTimerRef.current);
    }
    swipeTimerRef.current = window.setTimeout(() => {
      setSwipeFeedback(null);
    }, 1500);
  };

  const goToPreviousSong = () => {
    if (currentIndex <= 0) return;
    const prevIdx = currentIndex - 1;
    setCurrentIndex(prevIdx);
    showSwipeNotice(`Anterior: ${items[prevIdx]?.song.title || ''}`);
  };

  const goToNextSong = () => {
    if (currentIndex >= items.length - 1) return;
    const nextIdx = currentIndex + 1;
    setCurrentIndex(nextIdx);
    showSwipeNotice(`Siguiente: ${items[nextIdx]?.song.title || ''}`);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (items.length <= 1 || e.touches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now()
    };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || items.length <= 1 || e.changedTouches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.changedTouches[0];
    const dx = touch.clientX - touchStartRef.current.x;
    const dy = touch.clientY - touchStartRef.current.y;
    const elapsed = Date.now() - touchStartRef.current.time;
    touchStartRef.current = null;

    const isHorizontalSwipe =
      elapsed < 650 &&
      Math.abs(dx) >= 80 &&
      Math.abs(dx) > Math.abs(dy) * 2.0 &&
      Math.abs(dy) < 60;

    if (!isHorizontalSwipe) return;

    if (dx < 0 && currentIndex < items.length - 1) {
      goToNextSong();
    } else if (dx > 0 && currentIndex > 0) {
      goToPreviousSong();
    }
  };

  const formatChordForStage = (sounding: string): string => {
    if (notationView !== 'chords') {
      return chordToFunctionalSymbol(sounding, soundingKey, notationView);
    }
    if (capoFret > 0 && instrument !== 'piano') {
      return chordShapeWithCapo(sounding, capoFret, accidentalPreference);
    }
    return sounding;
  };

  const lyricSizeClass =
    fontScale === 'xl'
      ? 'text-xl sm:text-2xl leading-relaxed'
      : fontScale === 'lg'
      ? 'text-lg sm:text-xl leading-relaxed'
      : 'text-base sm:text-lg leading-normal';

  const chordSizeClass =
    fontScale === 'xl' ? 'text-base sm:text-lg' : fontScale === 'lg' ? 'text-sm sm:text-base' : 'text-xs sm:text-sm';

  const nextItem = items[currentIndex + 1];
  const nextItemPreviewMeta = nextItem
    ? (() => {
        const nextOv = overridesBySongId[nextItem.song.id];
        const nextSt = nextOv?.semitones ?? nextItem.semitones ?? 0;
        const nextCapo = nextOv?.capoFret ?? nextItem.capoFret ?? 0;
        const nextKey = transposeChord(nextItem.song.key || '', nextSt, accidentalPreference);
        const parts = [
          nextKey ? `Tono ${nextKey}` : '',
          nextCapo > 0 ? `Capo ${nextCapo}` : '',
          nextItem.cue || ''
        ].filter(Boolean);
        return parts.join(' · ');
      })()
    : '';

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      data-theme={highContrast ? 'dark' : undefined}
      style={
        highContrast
          ? ({
              '--bg-canvas': '#000000',
              '--bg-surface': '#09090b',
              '--bg-surface-subtle': '#111114',
              '--text-primary': '#ffffff',
              '--text-secondary': '#e4e4e7',
              '--text-muted': '#a1a1aa',
              '--border-subtle': '#27272a',
              '--accent-primary': '#fbbf24',
              '--accent-subtle': 'rgba(251, 191, 36, 0.14)',
              '--accent-border': 'rgba(251, 191, 36, 0.45)'
            } as React.CSSProperties)
          : undefined
      }
      className="fixed inset-0 z-50 bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col focus:outline-none"
      role="dialog"
      aria-modal="true"
      aria-label={`Modo Escenario: ${song.title}`}
    >
      {/* Top Stage Header — Compact on mobile with collapsible secondary tools */}
      <header className="px-3 sm:px-6 py-2 sm:py-3 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] flex flex-col gap-2 shrink-0">
        <div className="flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            {items.length > 1 && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={goToPreviousSong}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  title="Canción anterior (← / PageUp / Deslizar derecha)"
                  aria-label="Canción anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-mono tabular-nums text-xs px-1.5 sm:px-2 text-[var(--text-muted)]">
                  {currentIndex + 1}/{items.length}
                </span>
                <button
                  type="button"
                  disabled={currentIndex >= items.length - 1}
                  onClick={goToNextSong}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  title="Siguiente canción (→ / PageDown / Deslizar izquierda)"
                  aria-label="Siguiente canción"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            <div className="min-w-0">
              <h1 className="font-serif font-bold text-base sm:text-xl truncate">
                {song.title}
              </h1>
              <div className="text-[11px] sm:text-xs font-mono text-[var(--text-muted)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>
                  Tono: {soundingKey}
                  {semitones !== 0 && ` (${semitones > 0 ? `+${semitones}` : semitones} st)`}
                </span>
                {capoFret > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[var(--accent-primary)] font-semibold">
                      Cejilla {capoFret} · Postura {chordShapeWithCapo(soundingKey, capoFret, accidentalPreference)} (suena {soundingKey})
                    </span>
                  </>
                )}
                {song.tuning && (
                  <span className="hidden sm:inline">· {song.tuning}</span>
                )}
                {song.tempo && (
                  <span className="hidden sm:inline tabular-nums">· {song.tempo} BPM</span>
                )}
                {wakeLockActive && (
                  <span className="hidden md:inline-flex items-center gap-1 text-emerald-500">
                    <span aria-hidden="true">·</span>
                    <SunMedium className="w-3 h-3" />
                    Pantalla activa
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Always-visible essential live actions on mobile + toggle for extra stage controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 text-xs shrink-0">
            <button
              type="button"
              onClick={() => setIsAutoScrolling(s => !s)}
              className={`min-h-[44px] px-3 rounded-lg border whitespace-nowrap inline-flex items-center gap-1.5 font-semibold cursor-pointer ${
                isAutoScrolling
                  ? 'bg-emerald-600 border-emerald-700 text-white'
                  : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-primary)]'
              }`}
              title="Autodesplazamiento inteligente (Espacio)"
              aria-label={isAutoScrolling ? 'Pausar desplazamiento automático' : 'Activar desplazamiento automático'}
            >
              {isAutoScrolling ? <Pause className="w-3.5 h-3.5" /> : <ScrollText className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isAutoScrolling ? 'Pausar Scroll' : 'Auto-Scroll'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowMobileStageTools(v => !v)}
              aria-expanded={showMobileStageTools}
              aria-label="Herramientas de tono, cejilla y fuente"
              title="Ajustes de atril (tono, cejilla, metrónomo, fuente)"
              className={`md:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                showMobileStageTools
                  ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                  : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 sm:px-3.5 rounded-lg bg-[var(--text-primary)] text-[var(--bg-canvas)] font-semibold whitespace-nowrap cursor-pointer"
              title="Salir de Modo Escenario (Esc)"
            >
              <X className="w-4 h-4" />
              <span className="hidden sm:inline">Salir</span>
            </button>
          </div>
        </div>

        {/* Stage Secondary Controls (always visible on md+, collapsible drawer on mobile) */}
        <div
          className={`${
            showMobileStageTools ? 'flex' : 'hidden'
          } md:flex flex-wrap items-center gap-2 text-xs pt-2 md:pt-0 border-t md:border-t-0 border-[var(--border-subtle)]`}
        >
          {/* Transposition Quick Control */}
          <div
            className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]"
            role="group"
            aria-label="Transposición en semitonos"
          >
            <button
              type="button"
              onClick={() => updateSemitones(semitones - 1)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center font-mono text-sm font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] rounded-l-lg cursor-pointer"
              title="Bajar 1 semitono"
              aria-label="Bajar 1 semitono"
            >
              -
            </button>
            <button
              type="button"
              onClick={() => updateSemitones(0)}
              disabled={semitones === 0}
              className="min-h-[44px] px-2.5 font-mono tabular-nums text-xs font-semibold text-[var(--text-primary)] disabled:opacity-80 cursor-pointer disabled:cursor-default whitespace-nowrap"
              title={semitones === 0 ? 'Tono original (0 st)' : 'Restablecer transposición (0 st)'}
              aria-label={`Transposición actual ${semitones} semitonos`}
            >
              {semitones === 0 ? '0 st' : semitones > 0 ? `+${semitones} st` : `${semitones} st`}
            </button>
            <button
              type="button"
              onClick={() => updateSemitones(semitones + 1)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center font-mono text-sm font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] rounded-r-lg cursor-pointer"
              title="Subir 1 semitono"
              aria-label="Subir 1 semitono"
            >
              +
            </button>
          </div>

          {/* Capo (0-7) Quick Selector */}
          <div
            className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]"
            role="group"
            aria-label="Selector rápido de cejilla (Capo 0 a 7)"
          >
            <button
              type="button"
              disabled={capoFret <= 0}
              onClick={() => updateCapoFret(capoFret - 1)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center font-mono text-sm font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] rounded-l-lg disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              title="Bajar traste de cejilla"
              aria-label="Bajar cejilla"
            >
              -
            </button>
            <select
              value={capoFret}
              onChange={(e) => updateCapoFret(Number(e.target.value))}
              aria-label="Cejilla (Capo)"
              className="min-h-[44px] px-2 bg-transparent text-xs font-mono font-semibold text-[var(--text-primary)] focus:outline-none cursor-pointer"
            >
              {CAPO_FRETS.map((fret) => (
                <option key={fret} value={fret} className="bg-[var(--bg-surface)] text-[var(--text-primary)]">
                  {fret === 0 ? 'Capo 0' : `Capo ${fret}`}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={capoFret >= 7}
              onClick={() => updateCapoFret(capoFret + 1)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center font-mono text-sm font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] rounded-r-lg disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              title="Subir traste de cejilla"
              aria-label="Subir cejilla"
            >
              +
            </button>
          </div>

          <MetronomeWidget
            bpm={song.tempo || 96}
            timeSignature={song.timeSignature || '4/4'}
            compact
          />

          <button
            type="button"
            onClick={() => setShowDiagrams(v => !v)}
            className={`min-h-[44px] px-3 rounded-lg border whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
              showDiagrams
                ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-semibold'
                : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            <Guitar className="w-3.5 h-3.5" />
            <span>Diagramas</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBarlines(v => !v)}
            aria-pressed={showBarlines}
            className={`min-h-[44px] px-3 rounded-lg border whitespace-nowrap font-mono cursor-pointer ${
              showBarlines
                ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-semibold'
                : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
            title="Mostrar barras de compás y duración en líneas de acordes"
          >
            {showBarlines ? '| Compases |' : 'Compases'}
          </button>

          <button
            type="button"
            onClick={() =>
              setShowLooperCues((prev) => {
                const next = !prev;
                try {
                  localStorage.setItem('cancionero_stage_show_looper', next ? '1' : '0');
                } catch {
                  // ignore
                }
                return next;
              })
            }
            aria-pressed={showLooperCues}
            className={`min-h-[44px] px-3 rounded-lg border whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
              showLooperCues
                ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-semibold'
                : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
            title="Mostrar avisos de pedal looper (Boss RC-20XL / multipista) antes de cada sección"
          >
            <Footprints className="w-3.5 h-3.5" />
            <span>Looper</span>
          </button>

          <div className="flex items-center bg-[var(--bg-surface-subtle)] p-0.5 rounded-lg border border-[var(--border-subtle)]">
            {(['md', 'lg', 'xl'] as const).map(sz => (
              <button
                key={sz}
                type="button"
                onClick={() => setFontScale(sz)}
                className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded text-xs font-mono cursor-pointer ${
                  fontScale === sz
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-bold'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {sz === 'md' ? 'A' : sz === 'lg' ? 'A+' : 'A++'}
              </button>
            ))}
          </div>

          {isAutoScrolling && (
            <select
              value={scrollSpeedMultiplier}
              onChange={(e) => setScrollSpeedMultiplier(Number(e.target.value))}
              className="min-h-[44px] px-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-xs font-mono cursor-pointer"
              aria-label="Velocidad de scroll"
            >
              <option value={0.7}>0.7x</option>
              <option value={1}>1.0x</option>
              <option value={1.3}>1.3x</option>
              <option value={1.6}>1.6x</option>
            </select>
          )}

          <button
            type="button"
            onClick={startCountInAutoScroll}
            className={`min-h-[44px] px-3 rounded-lg border whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
              countInRemaining !== null
                ? 'bg-amber-500 border-amber-600 text-black font-bold'
                : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
            title="Iniciar desplazamiento automático con cuenta atrás (3-2-1)"
            aria-label="Cuenta atrás para desplazamiento automático"
          >
            <Timer className="w-3.5 h-3.5" />
            <span>{countInRemaining !== null ? `${countInRemaining}...` : '3-2-1'}</span>
          </button>

          <button
            type="button"
            onClick={toggleHighContrast}
            aria-pressed={highContrast}
            className={`min-h-[44px] px-3 rounded-lg border whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
              highContrast
                ? 'bg-amber-400 border-amber-300 text-black font-bold'
                : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
            title="Modo de alto contraste negro puro para escenarios oscuros"
            aria-label="Alternar alto contraste de escenario"
          >
            <Contrast className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Contraste</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            title={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
            aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Stage Cue / Transition Notice */}
      {activeItem?.cue && (
        <div className="px-6 py-2 bg-[var(--accent-subtle)] border-b border-[var(--accent-border)] text-xs font-medium text-[var(--accent-primary)] flex items-center justify-between">
          <span>Aviso de escenario: {activeItem.cue}</span>
          {items[currentIndex + 1] && (
            <span className="font-mono text-[var(--text-secondary)]">
              Siguiente: {items[currentIndex + 1].song.title}
            </span>
          )}
        </div>
      )}

      {/* Optional Compact Chord Strip */}
      {showDiagrams && uniqueChords.length > 0 && (
        <div className="px-4 sm:px-6 py-2.5 bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)] flex items-center gap-2 overflow-x-auto shrink-0">
          {uniqueChords.map(sounding => {
            const entry = resolvedStageVoicings.entries[sounding];
            const shape =
              entry?.shapeChord ??
              (capoFret > 0 && instrument !== 'piano'
                ? chordShapeWithCapo(sounding, capoFret, accidentalPreference)
                : sounding);
            return (
              <ChordDiagramCard
                key={sounding}
                chord={shape}
                soundingChord={sounding}
                instrument={instrument}
                tuning={song.tuning}
                voicingOverride={entry?.voicing}
                positionLabel={entry?.positionLabel}
                compact
              />
            );
          })}
        </div>
      )}

      {/* Optional Compact Stage Looper Strip */}
      {showLooperCues && stageLooperPlan && (
        <LooperStageSummaryStrip
          plan={stageLooperPlan}
          pedalProfile={looperProfile}
          onPedalProfileChange={(next) => {
            setLooperProfile(next);
            try {
              localStorage.setItem('cancionero_looper_profile', next);
            } catch {
              // ignore
            }
          }}
        />
      )}

      {/* Swipe Song Feedback Banner */}
      {swipeFeedback && (
        <div
          role="status"
          aria-live="polite"
          className="px-6 py-1.5 bg-[var(--accent-subtle)] border-b border-[var(--accent-border)] text-xs font-mono text-center text-[var(--accent-primary)] font-semibold shrink-0"
        >
          {swipeFeedback}
        </div>
      )}

      {/* Large Atril Lyrics Body (supports horizontal swipe left/right on touch devices) */}
      <div
        ref={scrollBodyRef}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="flex-1 overflow-y-auto touch-pan-y px-6 sm:px-12 py-8"
      >
        <div className="max-w-4xl mx-auto space-y-2 pb-28">
          {(() => {
            const seenHeadingCounts = new Map<string, number>();
            return parseLyricsDocumentBlocks(transposedLyrics, song.tuning).map((block, idx) => {
            if (block.type === 'heading') {
              const normKey = block.title.toLowerCase();
              const occIdx = seenHeadingCounts.get(normKey) || 0;
              seenHeadingCounts.set(normKey, occIdx + 1);
              const looperCue =
                showLooperCues && stageLooperPlan
                  ? findLooperCueForHeading(stageLooperPlan, block.title, occIdx)
                  : undefined;
              return (
                <div key={idx} className="pt-6 pb-1">
                  <h3 className="text-xs sm:text-sm font-mono uppercase tracking-widest text-[var(--accent-primary)] font-bold border-b border-[var(--border-subtle)] pb-1">
                    {block.title}
                  </h3>
                  {looperCue && stageLooperPlan && (
                    <LooperCueInlineBadge
                      cue={looperCue}
                      totalPhrases={stageLooperPlan.totalPhrases}
                      variant="stage"
                    />
                  )}
                </div>
              );
            }
            if (block.type === 'empty') return <div key={idx} className="h-4" />;

            if (block.type === 'tab') {
              const displayedTab =
                capoFret > 0 && block.tab.instrument !== 'bass'
                  ? transposeTabBlock(block.tab, -capoFret)
                  : block.tab;
              return (
                <TabDiagramBlock
                  key={block.tab.id || idx}
                  tab={displayedTab}
                  tempo={song.tempo || 96}
                  timeSignature={song.timeSignature || '4/4'}
                  maxWidth={760}
                />
              );
            }

            if (block.type === 'rhythm') {
              return (
                <RhythmPatternBlock
                  key={block.rhythm.id || idx}
                  pattern={block.rhythm}
                  tempo={song.tempo || 96}
                  timeSignature={song.timeSignature || '4/4'}
                />
              );
            }

            const line = block.rawLine;

            const cueLine = parsePerformanceCueLine(line);
            if (cueLine) {
              return (
                <div
                  key={idx}
                  className={`my-2 px-3.5 py-2 rounded-lg border font-sans text-sm sm:text-base inline-flex flex-wrap items-baseline gap-2 max-w-full ${
                    cueLine.variant === 'box'
                      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] italic'
                  }`}
                >
                  {cueLine.variant === 'box' && (
                    <span className="font-mono text-xs uppercase tracking-wider font-bold text-[var(--accent-primary)] not-italic shrink-0">
                      Indicación
                    </span>
                  )}
                  <span className={cueLine.variant === 'box' ? 'italic' : ''}>{cueLine.text}</span>
                </div>
              );
            }

            if (hasInlineTabTokens(line)) {
              const frags = splitLineInlineTabs(line, {
                idPrefix: `stage-line-${idx}`,
                songTuning: song.tuning
              });
              return (
                <div key={idx} className="flex flex-wrap items-end gap-2 my-1.5">
                  {frags.map((frag, fIdx) => {
                    if (frag.type === 'tab' && frag.tab) {
                      const displayedTab =
                        capoFret > 0 && frag.tab.instrument !== 'bass'
                          ? transposeTabBlock(frag.tab, -capoFret)
                          : frag.tab;
                      return (
                        <TabDiagramBlock
                          key={`stab-${fIdx}`}
                          tab={displayedTab}
                          tempo={song.tempo || 96}
                          timeSignature={song.timeSignature || '4/4'}
                          compact
                        />
                      );
                    }
                    const segText = frag.rawText || '';
                    if (!segText) return null;
                    if (hasChordBrackets(segText) || hasInlinePerformanceCues(segText)) {
                      const segments = parseLyricLineWithCues(segText, { includeChords: true });
                      const chordOnlyFrag = areSegmentsChordOrCueOnly(segments);
                      if (chordOnlyFrag) {
                        return (
                          <span key={`stxt-${fIdx}`} className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                            {segments.map((seg, sIdx) => {
                              if (!seg.chord && !seg.cue) return null;
                              return (
                                <span key={sIdx} className="inline-flex items-center gap-1.5 select-none">
                                  {seg.chord && (
                                    <span className={`font-mono font-bold text-[var(--accent-primary)] ${chordSizeClass}`}>
                                      {formatChordForStage(seg.chord)}
                                    </span>
                                  )}
                                  {seg.cue && (
                                    <span className="px-1.5 py-0.5 rounded bg-[var(--state-warning-bg)] border border-[var(--state-warning-border)] text-[var(--state-warning-text)] font-sans italic font-medium text-xs leading-tight whitespace-nowrap">
                                      {seg.cue}
                                    </span>
                                  )}
                                </span>
                              );
                            })}
                          </span>
                        );
                      }
                      return (
                        <span key={`stxt-${fIdx}`} className="inline-flex flex-wrap items-end">
                          {segments.map((seg, sIdx) => (
                            <span key={sIdx} className="inline-flex flex-col mr-1.5">
                              {seg.chord || seg.cue ? (
                                <span className="inline-flex items-center gap-1.5 select-none">
                                  {seg.chord && (
                                    <span className={`font-mono font-bold text-[var(--accent-primary)] ${chordSizeClass}`}>
                                      {formatChordForStage(seg.chord)}
                                    </span>
                                  )}
                                  {seg.cue && (
                                    <span className="px-1.5 py-0.5 rounded bg-[var(--state-warning-bg)] border border-[var(--state-warning-border)] text-[var(--state-warning-text)] font-sans italic font-medium text-xs leading-tight whitespace-nowrap">
                                      {seg.cue}
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className={`font-mono font-bold select-none ${chordSizeClass}`}>{'\u00A0'}</span>
                              )}
                              <span className={`font-serif text-[var(--text-primary)] ${lyricSizeClass}`}>
                                {formatChordSegmentLyricText(seg.text)}
                              </span>
                            </span>
                          ))}
                        </span>
                      );
                    }
                    return (
                      <span key={`stxt-${fIdx}`} className={`font-serif text-[var(--text-primary)] ${lyricSizeClass}`}>
                        {segText}
                      </span>
                    );
                  })}
                </div>
              );
            }

            if (hasChordBrackets(line) || hasInlinePerformanceCues(line)) {
              const segments = parseLyricLineWithCues(line, { includeChords: true });
              const chordOnlyLine = areSegmentsChordOrCueOnly(segments);
              if (chordOnlyLine) {
                const chordList = segments.filter((s) => s.chord).map((s) => s.chord!);
                const barSlots =
                  showBarlines && chordList.length > 0
                    ? computeBarlineChordSlots(chordList, {
                        meter: song.timeSignature,
                        tempo: song.tempo
                      })
                    : null;
                let slotPointer = 0;
                return (
                  <div key={idx} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 my-1.5">
                    {segments.map((seg, sIdx) => {
                      if (!seg.chord && !seg.cue) return null;
                      const displayChord = seg.chord ? formatChordForStage(seg.chord) : '';
                      const slot = seg.chord && barSlots ? barSlots[slotPointer++] : null;
                      return (
                        <span key={sIdx} className="inline-flex items-center gap-1.5 select-none">
                          {slot?.startsBar && (
                            <span className={`font-mono text-[var(--text-muted)] ${chordSizeClass}`} aria-hidden="true">
                              |
                            </span>
                          )}
                          {seg.chord && (
                            <button
                              type="button"
                              onClick={() =>
                                seg.chord &&
                                playChordPreview(
                                  seg.chord,
                                  instrument,
                                  song.tuning,
                                  0,
                                  resolvedStageVoicings.bySoundingChord[seg.chord]
                                )
                              }
                              className={`inline-flex items-center text-left font-mono font-bold text-[var(--accent-primary)] select-none ${chordSizeClass} cursor-pointer hover:underline`}
                              title={
                                capoFret > 0 && displayChord !== seg.chord
                                  ? `Postura: ${displayChord} · Suena: ${seg.chord}`
                                  : seg.chord
                              }
                            >
                              {displayChord}
                            </button>
                          )}
                          {slot && (
                            <span className={`font-mono text-[var(--text-muted)] tracking-tight ${chordSizeClass}`} aria-hidden="true">
                              {'·'.repeat(Math.max(1, Math.min(4, slot.beats)))}
                            </span>
                          )}
                          {slot?.endsBar && (
                            <span className={`font-mono text-[var(--text-muted)] ${chordSizeClass}`} aria-hidden="true">
                              |
                            </span>
                          )}
                          {seg.cue && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--state-warning-bg)] border border-[var(--state-warning-border)] text-[var(--state-warning-text)] font-sans italic font-medium text-xs leading-tight whitespace-nowrap">
                              {seg.cue}
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                );
              }
              return (
                <div key={idx} className="flex flex-wrap items-end my-1.5">
                  {segments.map((seg, sIdx) => {
                    const displayChord = seg.chord ? formatChordForStage(seg.chord) : '';
                    return (
                      <span key={sIdx} className="inline-flex flex-col mr-1.5">
                        {seg.chord || seg.cue ? (
                          <span className="inline-flex items-center gap-1.5 select-none">
                            {seg.chord && (
                              <button
                                type="button"
                                onClick={() =>
                                  seg.chord &&
                                  playChordPreview(
                                    seg.chord,
                                    instrument,
                                    song.tuning,
                                    0,
                                    resolvedStageVoicings.bySoundingChord[seg.chord]
                                  )
                                }
                                className={`text-left font-mono font-bold text-[var(--accent-primary)] select-none ${chordSizeClass} cursor-pointer hover:underline`}
                              >
                                {displayChord}
                              </button>
                            )}
                            {seg.cue && (
                              <span className="px-1.5 py-0.5 rounded bg-[var(--state-warning-bg)] border border-[var(--state-warning-border)] text-[var(--state-warning-text)] font-sans italic font-medium text-xs leading-tight whitespace-nowrap">
                                {seg.cue}
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className={`font-mono font-bold select-none ${chordSizeClass}`}>{'\u00A0'}</span>
                        )}
                        <span className={`font-serif text-[var(--text-primary)] ${lyricSizeClass}`}>
                          {formatChordSegmentLyricText(seg.text)}
                        </span>
                      </span>
                    );
                  })}
                </div>
              );
            }

            return (
              <p key={idx} className={`font-serif text-[var(--text-secondary)] ${lyricSizeClass}`}>
                {line}
              </p>
            );
          });
          })()}

          {items.length > 1 && (
            <div className="mt-12 pt-6 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-muted)]">
              <div className="flex items-center gap-2">
                {currentIndex > 0 && (
                  <button
                    type="button"
                    onClick={goToPreviousSong}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] font-semibold cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Anterior: {items[currentIndex - 1].song.title}</span>
                  </button>
                )}
              </div>

              {nextItem && (
                <button
                  type="button"
                  onClick={goToNextSong}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold cursor-pointer ml-auto"
                >
                  <span>
                    Siguiente: {nextItem.song.title}
                    {nextItemPreviewMeta ? ` · ${nextItemPreviewMeta}` : ''}
                  </span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
