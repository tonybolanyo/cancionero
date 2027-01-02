import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense, lazy } from 'react';
import {
  Edit3,
  Download,
  Copy,
  Check,
  Printer,
  History,
  FileDown,
  Disc,
  Sparkles,
  Youtube,
  Sliders,
  Maximize2,
  ExternalLink,
  Heart,
  Share2,
  Flag,
  FlaskConical,
  ChevronDown,
  MoreHorizontal,
  FileCode,
  Trash2,
  ArrowRight
} from 'lucide-react';
import { Song } from '../types/song';
import { Album } from '../types/album';
import { GoogleDriveService } from '../services/googleDriveService';
import { IndexedDbStore } from '../services/indexedDbStore';
import {
  songToMarkdown,
  transposeLyrics,
  transposeChord,
  getSongAudioTakes,
  AccidentalPreference
} from '../utils/markdownParser';
import { formatYearMonth } from '../utils/releaseDate';
import { isSafeExternalUrl } from '../utils/authConfig';
import { exportSongToPdf } from '../utils/pdfGenerator';
import { SyncedLyricLine, LrcMetadata } from '../types/lyrics';
import { parseLrc, isLrcContent, stripChordsFromText } from '../lib/lyrics/parseLrc';
import { SAMPLE_LRC_TEXT } from '../data/sampleLrc';
import { StorageService } from '../services/storageService';
import { useAuth } from '../context/AuthContext';
import { useAppNavigation } from '../context/NavigationContext';
import { PageBackNav } from '../components/routing/PageBackNav';
import { calculateSongCompleteness } from '../utils/songwriterHelper';
import { PitchShiftPlayer, AudioEqMode } from '../lib/audio/pitchShiftPlayer';
import { decodeAudioArrayBufferWithFallback } from '../lib/audio/aiffDecoder';
import { resolveTakeSyncContext, upsertTakeSyncEntry } from '../lib/audio/takeSync';
import { useAvailableAudioTakes } from '../hooks/useAvailableAudioTakes';
import {
  InstrumentType,
  SavedChordVoicingOverride,
  extractUniqueChordsFromLyrics,
  chordShapeWithCapo,
  resolveSongChordVoicings
} from '../lib/music/chordDiagrams';
import { chordToFunctionalSymbol } from '../lib/music/harmonyEngine';
import { playChordPreview, playChordProgression, ProgressionPlaybackHandle } from '../lib/audio/chordSynth';
import {
  extractSectionProgressions,
  buildTimedChordEventsFromSong,
  exportChordsToMidiBytes,
  downloadMidiFile
} from '../lib/music/midiExporter';
import { downloadChordProFile } from '../lib/music/chordPro';
import { SongChordsBar, HarmonicNotationView } from '../components/ChordDiagramCard';
import { SongDetailAudioPlayer } from '../components/songDetail/SongDetailAudioPlayer';
import { SongDetailToolbar, SongDetailTab } from '../components/songDetail/SongDetailToolbar';
import { SongDetailLyricsRenderer } from '../components/songDetail/SongDetailLyricsRenderer';
import { LooperPlanPanel } from '../components/LooperPlanPanel';
import {
  buildLooperArrangementPlan,
  type LooperPedalProfile,
  type LooperStrategyMode,
  type LooperStructureSourcePref
} from '../lib/music/looperArrangement';
import {
  useKeyboardShortcuts,
  SHORTCUT_PRIORITY,
  isEditableTarget,
  hasActiveModalDialog
} from '../hooks/useKeyboardShortcuts';
import { useVisitorPreferences, VisitorPreferencesService } from '../services/visitorPreferences';
import { ShareQrModal } from '../components/modals/ShareQrModal';
import { downloadSubtitleFile } from '../lib/lyrics/subtitleExport';
import { resolveSongDurationSeconds, resolveSongDurationLabel } from '../utils/songDuration';
import { GitHubSyncService } from '../services/githubSyncService';
import { loadSongAudioAnalysis } from '../services/songAnalysisService';
import type { SavedAudioAnalysis } from '../types/song';

import { retryDynamicImport } from '../utils/lazyWithRetry';

const SongVideoVisualizerModal = lazy(() =>
  retryDynamicImport(() => import('../components/SongVideoVisualizerModal').then((m) => ({ default: m.SongVideoVisualizerModal })))
);
const SyncedLyrics = lazy(() =>
  retryDynamicImport(() => import('../components/SyncedLyrics').then((m) => ({ default: m.SyncedLyrics })))
);
const ChromaticTunerModal = lazy(() =>
  retryDynamicImport(() => import('../components/ChromaticTunerModal').then((m) => ({ default: m.ChromaticTunerModal })))
);
const StageModeOverlay = lazy(() =>
  retryDynamicImport(() => import('../components/StageModeOverlay').then((m) => ({ default: m.StageModeOverlay })))
);

interface SongDetailPageProps {
  song: Song;
  songs?: Song[];
  albums?: Album[];
  onEdit: (song: Song, tab?: 'lyrics' | 'audio' | 'lrc' | 'metadata') => void;
  onDownloadMd: (song: Song) => void;
  isAuthor: boolean;
  onSaveSong?: (song: Song) => void;
  onDeleteSong?: (song: Song) => void;
  onViewHistory?: (song: Song) => void;
  onRenameFile?: (song: Song) => void;
  onAssignToAlbum?: (song: Song) => void;
}

export const SongDetailPage: React.FC<SongDetailPageProps> = ({
  song,
  songs = [],
  albums = [],
  onEdit,
  onDownloadMd,
  isAuthor,
  onSaveSong,
  onDeleteSong,
  onViewHistory,
  onRenameFile,
  onAssignToAlbum
}) => {
  const { navigate, goBack, previousRoute, canGoBack } = useAppNavigation();
  const { isGoogleDriveConnected, driveTokenStatus, loginWithGoogle } = useAuth();
  const { register, unregister } = useKeyboardShortcuts();
  const { isFavorite, toggleFavorite } = useVisitorPreferences();
  const [isShareModalOpen, setIsShareModalOpen] = useState<boolean>(false);
  const [lazyAudioAnalysis, setLazyAudioAnalysis] = useState<SavedAudioAnalysis | null>(null);
  const hydratedSongIdRef = useRef<string | null>(null);

  const [semitones, setSemitones] = useState<number>(0);
  const [accidentalPreference, setAccidentalPreference] = useState<AccidentalPreference>('sharps');
  const [showChords, setShowChords] = useState<boolean>(true);
  const [chordPosition, setChordPosition] = useState<'above' | 'inline'>(() => {
    try {
      const saved = localStorage.getItem('cancionero_chord_position');
      if (saved === 'above' || saved === 'inline') return saved;
    } catch {
      // ignore
    }
    return 'above';
  });
  const [fontSize, setFontSize] = useState<'sm' | 'base' | 'lg'>(() => {
    try {
      const saved = localStorage.getItem('cancionero_font_size');
      if (saved === 'sm' || saved === 'base' || saved === 'lg') return saved;
    } catch {
      // ignore
    }
    return 'base';
  });
  const [copied, setCopied] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<SongDetailTab>('lyrics');
  const [syncedLines, setSyncedLines] = useState<SyncedLyricLine[]>([]);
  const [lrcMetadata, setLrcMetadata] = useState<LrcMetadata>({});
  const [, setCustomLrcText] = useState<string>('');

  const [isAutoScrolling, setIsAutoScrolling] = useState<boolean>(false);
  const [scrollSpeed, setScrollSpeed] = useState<number>(1);
  const [, setIsExportingPdf] = useState<boolean>(false);
  const [isVisualizerOpen, setIsVisualizerOpen] = useState<boolean>(false);
  const [isStageModeOpen, setIsStageModeOpen] = useState<boolean>(false);
  const [isTunerOpen, setIsTunerOpen] = useState<boolean>(false);
  const [openHeaderMenu, setOpenHeaderMenu] = useState<'export' | 'more' | null>(null);
  const headerMenusRef = useRef<HTMLDivElement | null>(null);
  const scrollIntervalRef = useRef<number | null>(null);

  const [instrument, setInstrument] = useState<InstrumentType>('guitar');
  const [capoFret, setCapoFret] = useState<number>(0);
  const [notationView, setNotationView] = useState<HarmonicNotationView>('chords');
  const [activeChordDiagram, setActiveChordDiagram] = useState<string | null>(null);
  const [looperPedalProfile, setLooperPedalProfile] = useState<LooperPedalProfile>(() => {
    try {
      const saved = localStorage.getItem('cancionero_looper_profile');
      if (saved === 'rc20xl' || saved === 'multitrack') return saved;
    } catch {
      // ignore
    }
    return 'rc20xl';
  });
  const [looperStrategyMode, setLooperStrategyMode] = useState<LooperStrategyMode>('auto');
  const [looperStructurePref, setLooperStructurePref] = useState<LooperStructureSourcePref>('auto');
  const [isRefreshingLooper, setIsRefreshingLooper] = useState(false);
  const [showLooperCues, setShowLooperCues] = useState<boolean>(() => {
    try {
      return localStorage.getItem('cancionero_show_looper_cues') === '1';
    } catch {
      return false;
    }
  });
  const [playingProgressionId, setPlayingProgressionId] = useState<string | null>(null);
  const [activeProgressionStep, setActiveProgressionStep] = useState<{ id: string; index: number } | null>(null);
  const progressionHandleRef = useRef<ProgressionPlaybackHandle | null>(null);

  const completeness = React.useMemo(() => calculateSongCompleteness(song), [song]);

  const nextIncompleteAction = React.useMemo((): {
    label: string;
    tab: 'lyrics' | 'audio' | 'lrc' | 'metadata';
    title: string;
  } | null => {
    const firstMissing = completeness.steps.find((step) => !step.isComplete && step.id !== 'status');
    if (!firstMissing) return null;
    switch (firstMissing.id) {
      case 'title':
      case 'musical':
        return {
          label: 'Completar datos',
          tab: 'metadata',
          title: 'Abrir la pestaña Datos y enlaces para completar título, tono o tempo'
        };
      case 'lyrics':
        return {
          label: 'Añadir letra',
          tab: 'lyrics',
          title: 'Abrir el editor en Letra y acordes'
        };
      case 'chords':
        return {
          label: 'Añadir acordes',
          tab: 'lyrics',
          title: 'Abrir el editor en Letra y acordes'
        };
      case 'audio':
        return {
          label: 'Añadir audio',
          tab: 'audio',
          title: 'Abrir el editor en la pestaña Audio y análisis'
        };
      case 'lrc':
        return {
          label: 'Sincronizar LRC',
          tab: 'lrc',
          title: 'Abrir el editor en la pestaña Sincronización LRC'
        };
      default:
        return null;
    }
  }, [completeness.steps]);

  useEffect(() => {
    if (!openHeaderMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (headerMenusRef.current && !headerMenusRef.current.contains(e.target as Node)) {
        setOpenHeaderMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenHeaderMenu(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openHeaderMenu]);

  useEffect(() => {
    if (isAutoScrolling) {
      const targetSec = Math.max(30, resolveSongDurationSeconds(song) ?? 210);
      const intervalMs = 50;
      scrollIntervalRef.current = window.setInterval(() => {
        const docScrollable = Math.max(300, document.documentElement.scrollHeight - window.innerHeight);
        const pxPerSec = (docScrollable / targetSec) * scrollSpeed;
        const step = Math.max(0.4, (pxPerSec * intervalMs) / 1000);
        window.scrollBy({ top: step });
        if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
          setIsAutoScrolling(false);
        }
      }, intervalMs);
    } else if (scrollIntervalRef.current) {
      clearInterval(scrollIntervalRef.current);
      scrollIntervalRef.current = null;
    }
    return () => {
      if (scrollIntervalRef.current) {
        clearInterval(scrollIntervalRef.current);
      }
    };
  }, [isAutoScrolling, scrollSpeed, song]);

  const audioRef = useRef<HTMLAudioElement>(null);
  const dspPlayerRef = useRef<PitchShiftPlayer | null>(null);
  const [useDspPlayer, setUseDspPlayer] = useState<boolean>(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [eqMode, setEqMode] = useState<AudioEqMode>('normal');
  const [loopStart, setLoopStart] = useState<number | null>(null);
  const [loopEnd, setLoopEnd] = useState<number | null>(null);
  const [progressiveLoop, setProgressiveLoop] = useState<boolean>(false);
  const [syncAudioPitch, setSyncAudioPitch] = useState<boolean>(true);
  const progressiveLoopRef = useRef<boolean>(false);
  const loopBoundsRef = useRef<{ start: number | null; end: number | null }>({ start: null, end: null });
  const playbackRateRef = useRef<number>(1.0);
  const prevDspTimeRef = useRef<number>(0);
  const lastLoopWrapRef = useRef<number>(0);

  useEffect(() => {
    progressiveLoopRef.current = progressiveLoop;
  }, [progressiveLoop]);

  useEffect(() => {
    loopBoundsRef.current = { start: loopStart, end: loopEnd };
  }, [loopStart, loopEnd]);

  useEffect(() => {
    playbackRateRef.current = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    setProgressiveLoop(false);
    setLoopStart(null);
    setLoopEnd(null);
    dspPlayerRef.current?.clearLoop();
  }, [song.id]);

  const rawAudioTakes = useMemo(() => getSongAudioTakes(song), [song]);
  const { visibleTakes: audioTakes, isCheckingLocalTakes } = useAvailableAudioTakes(rawAudioTakes);
  const [selectedTakeId, setSelectedTakeId] = useState<string | null>(
    () => song.primaryAudioTakeId || getSongAudioTakes(song)[0]?.id || null
  );
  const activeTake = useMemo(
    () => audioTakes.find((t) => t.id === selectedTakeId) || audioTakes[0] || null,
    [audioTakes, selectedTakeId]
  );

  const [resolvedAudioUrl, setResolvedAudioUrl] = useState<string>('');
  const [isLoadingDriveAudio, setIsLoadingDriveAudio] = useState<boolean>(false);
  const [driveAudioError, setDriveAudioError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedTakeId(song.primaryAudioTakeId || getSongAudioTakes(song)[0]?.id || null);
  }, [song.id, song.primaryAudioTakeId]);

  useEffect(() => {
    if (isCheckingLocalTakes) return;
    if (selectedTakeId && !audioTakes.some((t) => t.id === selectedTakeId)) {
      setSelectedTakeId(audioTakes[0]?.id || null);
    }
  }, [audioTakes, isCheckingLocalTakes, selectedTakeId]);

  const handleSelectTake = useCallback((takeId: string) => {
    dspPlayerRef.current?.pause();
    if (audioRef.current) {
      audioRef.current.pause();
    }
    setIsPlayingAudio(false);
    setCurrentTime(0);
    setSelectedTakeId(takeId);
  }, []);

  useEffect(() => {
    return () => {
      dspPlayerRef.current?.dispose();
      dspPlayerRef.current = null;
      progressionHandleRef.current?.stop();
      progressionHandleRef.current = null;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let objectUrlToRevoke: string | null = null;

    const resolveAudio = async () => {
      if (isCheckingLocalTakes) {
        return;
      }

      if (!activeTake && audioTakes.length === 0 && rawAudioTakes.length > 0) {
        setResolvedAudioUrl('');
        setDriveAudioError(null);
        return;
      }

      const takeAudioUrl = activeTake?.audioUrl ?? (!rawAudioTakes.length ? song.audioUrl : undefined);
      const fileId =
        activeTake?.driveFileId ||
        (!rawAudioTakes.length ? song.driveFileId : undefined) ||
        (takeAudioUrl?.startsWith('gdrive://') ? takeAudioUrl.replace('gdrive://', '') : null);
      const localBlobKey = activeTake?.localBlobKey;
      const isPrivate = activeTake?.isPrivateDemo ?? (!rawAudioTakes.length ? song.isPrivateDemo : false);

      if ((fileId || isPrivate || localBlobKey) && !isAuthor) {
        setResolvedAudioUrl('');
        return;
      }

      setDriveAudioError(null);

      // 1. Offline-first check: IndexedDB local blob when offline or no Drive ID yet
      if (localBlobKey && isAuthor && (!fileId || (typeof navigator !== 'undefined' && !navigator.onLine) || !isGoogleDriveConnected)) {
        try {
          const stored = await IndexedDbStore.getAudioBlob(localBlobKey);
          if (active && stored?.blob) {
            const url = URL.createObjectURL(stored.blob);
            objectUrlToRevoke = url;
            setResolvedAudioUrl(url);
            return;
          }
        } catch (err) {
          console.warn('Error leyendo toma desde IndexedDB:', err);
        }
      }

      // 2. Google Drive fetch when connected & online
      if (fileId && isAuthor) {
        setIsLoadingDriveAudio(true);
        try {
          const url = await GoogleDriveService.createAudioObjectUrl(fileId);
          if (active) {
            objectUrlToRevoke = url;
            setResolvedAudioUrl(url);
          }
          return;
        } catch (err: any) {
          // Fallback to IndexedDB blob if available
          if (localBlobKey) {
            try {
              const stored = await IndexedDbStore.getAudioBlob(localBlobKey);
              if (active && stored?.blob) {
                const url = URL.createObjectURL(stored.blob);
                objectUrlToRevoke = url;
                setResolvedAudioUrl(url);
                return;
              }
            } catch {
              // continue to error message
            }
          }
          if (active) {
            setResolvedAudioUrl('');
            setDriveAudioError(err?.message || 'Inicia sesión con Google Drive para escuchar esta maqueta.');
          }
        } finally {
          if (active) setIsLoadingDriveAudio(false);
        }
        return;
      }

      // 3. Direct URL fallback
      if (takeAudioUrl && !takeAudioUrl.startsWith('gdrive://') && !takeAudioUrl.startsWith('blob:')) {
        setResolvedAudioUrl(takeAudioUrl);
      } else {
        setResolvedAudioUrl('');
      }
    };

    void resolveAudio();

    return () => {
      active = false;
      if (objectUrlToRevoke) {
        URL.revokeObjectURL(objectUrlToRevoke);
      }
    };
  }, [
    activeTake,
    audioTakes.length,
    rawAudioTakes.length,
    isCheckingLocalTakes,
    song.driveFileId,
    song.audioUrl,
    song.isPrivateDemo,
    isAuthor,
    isGoogleDriveConnected,
    driveTokenStatus
  ]);

  useEffect(() => {
    hydratedSongIdRef.current = null;
    const savedPref = VisitorPreferencesService.getSongPreference(song.id);
    let urlSemitones: number | null = null;
    let urlCapo: number | null = null;
    let urlInst: InstrumentType | null = null;
    let openStageFromUrl = false;
    if (typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        const kRaw = params.get('k');
        if (kRaw !== null && /^-?\d{1,2}$/.test(kRaw.trim())) {
          urlSemitones = Math.max(-11, Math.min(11, parseInt(kRaw.trim(), 10)));
        }
        const capoRaw = params.get('capo');
        if (capoRaw !== null && /^\d{1,2}$/.test(capoRaw.trim())) {
          urlCapo = Math.max(0, Math.min(7, parseInt(capoRaw.trim(), 10)));
        }
        const instRaw = params.get('inst');
        if (instRaw === 'guitar' || instRaw === 'ukulele' || instRaw === 'piano') {
          urlInst = instRaw;
        }
        if (params.get('stage') === '1') {
          openStageFromUrl = true;
        }
      } catch {
        // ignore invalid URL search params
      }
    }

    const defaultTakeIdForCapo = song.primaryAudioTakeId || getSongAudioTakes(song)[0]?.id || null;
    const takeCapo = defaultTakeIdForCapo ? song.takeSyncMap?.[defaultTakeIdForCapo]?.capoFret : undefined;
    setSemitones(urlSemitones ?? savedPref.semitones ?? 0);
    setCapoFret(urlCapo ?? savedPref.capoFret ?? takeCapo ?? song.capoFret ?? 0);
    setInstrument(urlInst ?? savedPref.instrument ?? 'guitar');
    setAccidentalPreference(savedPref.accidentalPreference ?? 'sharps');
    if (openStageFromUrl) {
      setIsStageModeOpen(true);
    }

    setActiveChordDiagram(null);
    setIsAutoScrolling(false);
    setIsPlayingAudio(false);
    setIsExportingPdf(false);
    setCurrentTime(0);
    setLoopStart(null);
    setLoopEnd(null);
    setPlaybackRate(1.0);
    setEqMode('normal');
    dspPlayerRef.current?.pause();
    dspPlayerRef.current?.clearLoop();
    progressionHandleRef.current?.stop();
    progressionHandleRef.current = null;
    setPlayingProgressionId(null);
    setActiveProgressionStep(null);

    const initialTakeId = song.primaryAudioTakeId || getSongAudioTakes(song)[0]?.id || null;
    const initialTakeSync = resolveTakeSyncContext(song, initialTakeId);
    const sourceText =
      initialTakeSync.effectiveLrc ||
      (isLrcContent(song.lyrics) ? song.lyrics : (song.id === 'si-me-pierdo' ? SAMPLE_LRC_TEXT : ''));
    if (sourceText) {
      const parsed = parseLrc(sourceText);
      setSyncedLines(parsed.lines);
      setLrcMetadata(parsed.metadata);
      setCustomLrcText(sourceText);
    } else {
      setSyncedLines([]);
      setLrcMetadata({});
      setCustomLrcText('');
    }
    hydratedSongIdRef.current = song.id;
  }, [song.id, song.lrc, song.lyrics]);

  useEffect(() => {
    if (!isAuthor && activeTab === 'markdown') {
      setActiveTab('lyrics');
    }
  }, [isAuthor, activeTab]);

  const isFirstPrefPersistRef = useRef<string | null>(null);
  useEffect(() => {
    if (hydratedSongIdRef.current !== song.id) return;
    // Skip the first render right after switching songs (before hydrated state values flush)
    if (isFirstPrefPersistRef.current !== song.id) {
      isFirstPrefPersistRef.current = song.id;
      return;
    }
    VisitorPreferencesService.updateSongPreference(song.id, {
      semitones,
      capoFret,
      accidentalPreference,
      instrument
    });
  }, [song.id, semitones, capoFret, accidentalPreference, instrument]);

  useEffect(() => {
    let active = true;
    setLazyAudioAnalysis(null);
    if (song.audioAnalysis || !song.hasAudioAnalysis) {
      return;
    }
    void loadSongAudioAnalysis(song.id).then((loaded) => {
      if (active && loaded) {
        setLazyAudioAnalysis(loaded);
      }
    });
    return () => {
      active = false;
    };
  }, [song.id, song.audioAnalysis, song.hasAudioAnalysis]);

  const takeSyncContext = useMemo(
    () => resolveTakeSyncContext(song, activeTake?.id || selectedTakeId, lazyAudioAnalysis ?? undefined),
    [song, activeTake?.id, selectedTakeId, lazyAudioAnalysis]
  );

  const effectiveAudioAnalysis = takeSyncContext.effectiveAnalysis;

  useEffect(() => {
    if (hydratedSongIdRef.current !== song.id) return;
    const sourceText =
      takeSyncContext.effectiveLrc ||
      (isLrcContent(song.lyrics) ? song.lyrics : (song.id === 'si-me-pierdo' ? SAMPLE_LRC_TEXT : ''));
    if (sourceText) {
      const parsed = parseLrc(sourceText);
      setSyncedLines(parsed.lines);
      setLrcMetadata(parsed.metadata);
      setCustomLrcText(sourceText);
    } else {
      setSyncedLines([]);
      setLrcMetadata({});
      setCustomLrcText('');
    }
  }, [activeTake?.id, takeSyncContext.effectiveLrc, song.id, song.lyrics]);

  useEffect(() => {
    let cancelled = false;
    setUseDspPlayer(false);

    if (!resolvedAudioUrl || !isAuthor) {
      dspPlayerRef.current?.pause();
      return;
    }

    const loadDspBuffer = async () => {
      try {
        const res = await fetch(resolvedAudioUrl);
        if (!res.ok) return;
        const arrBuf = await res.arrayBuffer();
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const tempCtx = new AudioCtx();
        const decoded = await decodeAudioArrayBufferWithFallback(tempCtx, arrBuf);
        void tempCtx.close().catch(() => {});
        if (cancelled) return;

        if (!dspPlayerRef.current) {
          dspPlayerRef.current = new PitchShiftPlayer({
            preserveTempo: true,
            semitones: syncAudioPitch ? semitones : 0,
            playbackRate,
            eqMode,
            onTimeUpdate: (t) => {
              const prev = prevDspTimeRef.current;
              prevDspTimeRef.current = t;
              const { start, end } = loopBoundsRef.current;
              if (
                progressiveLoopRef.current &&
                start !== null &&
                end !== null &&
                end > start + 0.5 &&
                prev >= end - 0.35 &&
                t <= start + 0.45
              ) {
                const now = Date.now();
                if (now - lastLoopWrapRef.current > 800) {
                  lastLoopWrapRef.current = now;
                  const steps = [0.75, 0.85, 1.0];
                  const cur = playbackRateRef.current;
                  const next = steps.find((s) => s > cur + 0.01) ?? 1.0;
                  if (next !== cur) {
                    setPlaybackRate(next);
                    dspPlayerRef.current?.setPlaybackRate(next);
                  }
                }
              }
              setCurrentTime(t);
            },
            onEnded: () => setIsPlayingAudio(false),
            onStateChange: (playing) => setIsPlayingAudio(playing)
          });
        }
        dspPlayerRef.current.setBuffer(decoded);
        setDuration(decoded.duration);
        setUseDspPlayer(true);
      } catch {
        if (!cancelled) setUseDspPlayer(false);
      }
    };

    void loadDspBuffer();
    return () => {
      cancelled = true;
    };
  }, [resolvedAudioUrl, isAuthor]);

  useEffect(() => {
    if (useDspPlayer && dspPlayerRef.current) {
      dspPlayerRef.current.setPitch(syncAudioPitch ? semitones : 0);
    }
  }, [semitones, syncAudioPitch, useDspPlayer]);

  const linkedAlbum = React.useMemo(() => {
    if (song.albumId) {
      return albums.find((a) => a.id === song.albumId);
    }
    return albums.find(
      (a) =>
        a.tracks?.some((t) => t.songId === song.id) ||
        (song.notes && song.notes.toLowerCase().includes(a.title.toLowerCase())) ||
        (song.tags && song.tags.some((tag) => tag.toLowerCase() === a.id.toLowerCase()))
    );
  }, [albums, song.albumId, song.id, song.notes, song.tags]);

  const trackInAlbum = linkedAlbum?.tracks?.find((t) => t.songId === song.id);

  const handleChordPositionChange = (pos: 'above' | 'inline') => {
    setChordPosition(pos);
    try {
      localStorage.setItem('cancionero_chord_position', pos);
    } catch (err) {
      console.warn('Error al guardar la posición de acordes:', err);
    }
  };

  const handleFontSizeChange = (size: 'sm' | 'base' | 'lg') => {
    setFontSize(size);
    try {
      localStorage.setItem('cancionero_font_size', size);
    } catch (err) {
      console.warn('Error al guardar el tamaño de fuente:', err);
    }
  };

  const togglePlayAudio = useCallback(() => {
    if (useDspPlayer && dspPlayerRef.current) {
      if (dspPlayerRef.current.isPlaying) {
        dspPlayerRef.current.pause();
      } else {
        dspPlayerRef.current.play();
      }
      return;
    }
    if (!audioRef.current) return;
    if (isPlayingAudio) {
      audioRef.current.pause();
      setIsPlayingAudio(false);
    } else {
      audioRef.current
        .play()
        .then(() => {
          setIsPlayingAudio(true);
        })
        .catch((err) => {
          console.warn('Could not play audio', err);
        });
    }
  }, [useDspPlayer, isPlayingAudio]);

  const handleEscapeGoBack = useCallback(() => {
    if (isStageModeOpen || isTunerOpen || isVisualizerOpen || hasActiveModalDialog()) {
      return false;
    }
    goBack({ name: 'catalog' });
    return true;
  }, [isStageModeOpen, isTunerOpen, isVisualizerOpen, goBack]);

  useEffect(() => {
    register('song-detail-go-back', {
      key: 'Escape',
      priority: SHORTCUT_PRIORITY.NAVIGATION,
      description: 'Volver al catálogo',
      when: () => !isStageModeOpen && !isTunerOpen && !isVisualizerOpen && !hasActiveModalDialog(),
      callback: handleEscapeGoBack
    });
    return () => unregister('song-detail-go-back');
  }, [register, unregister, isStageModeOpen, isTunerOpen, isVisualizerOpen, handleEscapeGoBack]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (isStageModeOpen || isTunerOpen || isVisualizerOpen || hasActiveModalDialog()) return;
      if (isEditableTarget(e.target)) {
        return;
      }
      if (e.key === ' ' && (resolvedAudioUrl || song.audioUrl)) {
        e.preventDefault();
        togglePlayAudio();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [song.audioUrl, resolvedAudioUrl, togglePlayAudio, isStageModeOpen, isTunerOpen, isVisualizerOpen]);

  const handleTimeUpdate = () => {
    if (useDspPlayer) return;
    if (audioRef.current) {
      const t = audioRef.current.currentTime;
      if (loopStart !== null && loopEnd !== null && loopEnd > loopStart && t >= loopEnd) {
        audioRef.current.currentTime = loopStart;
        setCurrentTime(loopStart);
        if (progressiveLoop) {
          const now = Date.now();
          if (now - lastLoopWrapRef.current > 800) {
            lastLoopWrapRef.current = now;
            const steps = [0.75, 0.85, 1.0];
            const next = steps.find((s) => s > playbackRate + 0.01) ?? 1.0;
            if (next !== playbackRate) {
              handleSpeedChange(next);
            }
          }
        }
      } else {
        setCurrentTime(t);
      }
    }
  };

  const handleLoadedMetadata = () => {
    if (audioRef.current && !useDspPlayer) {
      setDuration(audioRef.current.duration);
    }
  };

  const seekAudio = (time: number) => {
    setCurrentTime(time);
    if (useDspPlayer && dspPlayerRef.current) {
      dspPlayerRef.current.seek(time);
    } else if (audioRef.current) {
      audioRef.current.currentTime = time;
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    seekAudio(parseFloat(e.target.value));
  };

  const handleSpeedChange = (rate: number) => {
    setPlaybackRate(rate);
    if (useDspPlayer && dspPlayerRef.current) {
      dspPlayerRef.current.setPlaybackRate(rate);
    } else if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
  };

  const handleEqModeChange = (mode: AudioEqMode) => {
    setEqMode(mode);
    if (useDspPlayer && dspPlayerRef.current) {
      dspPlayerRef.current.setEqMode(mode);
    }
  };

  const handleSetLoopA = () => {
    const a = currentTime;
    const b = loopEnd !== null && loopEnd > a + 0.25 ? loopEnd : null;
    setLoopStart(a);
    setLoopEnd(b);
    dspPlayerRef.current?.setLoop(a, b);
  };

  const handleSetLoopB = () => {
    const a = loopStart ?? Math.max(0, currentTime - 4);
    const b = Math.max(a + 0.5, currentTime);
    setLoopStart(a);
    setLoopEnd(b);
    dspPlayerRef.current?.setLoop(a, b);
  };

  const handleClearLoop = () => {
    setLoopStart(null);
    setLoopEnd(null);
    setProgressiveLoop(false);
    dspPlayerRef.current?.clearLoop();
  };

  const handleToggleProgressiveLoop = () => {
    setProgressiveLoop((prev) => {
      const next = !prev;
      if (next && playbackRate >= 0.99) {
        handleSpeedChange(0.75);
      }
      return next;
    });
  };

  const handleSelectPracticeSection = (startTime: number, endTime: number) => {
    const a = Math.max(0, startTime);
    const b = Math.max(a + 0.5, endTime);
    setLoopStart(a);
    setLoopEnd(b);
    dspPlayerRef.current?.setLoop(a, b);
    seekAudio(a);
  };

  const practiceSections = useMemo(() => {
    const sections = effectiveAudioAnalysis?.sections;
    if (!Array.isArray(sections) || sections.length === 0) return [];
    return sections
      .filter((s) => Number.isFinite(s.startTime) && Number.isFinite(s.endTime) && s.endTime > s.startTime + 1)
      .slice(0, 12)
      .map((s) => ({
        id: s.id,
        label: s.label || s.type,
        startTime: s.startTime,
        endTime: s.endTime
      }));
  }, [effectiveAudioAnalysis]);

  const handleSaveSyncedLyrics = (newLines: SyncedLyricLine[], rawLrc: string) => {
    if (!isAuthor) return;
    setSyncedLines(newLines);
    setCustomLrcText(rawLrc);

    const targetTakeId = activeTake?.id || selectedTakeId || song.primaryAudioTakeId;
    const primaryId = song.primaryAudioTakeId || audioTakes[0]?.id;
    const isPrimary = !targetTakeId || !primaryId || targetTakeId === primaryId;
    const nextTakeSyncMap = targetTakeId
      ? upsertTakeSyncEntry(song.takeSyncMap, targetTakeId, { lrc: rawLrc, offsetMs: 0 })
      : song.takeSyncMap;

    const updatedSong: Song = {
      ...song,
      lrc: isPrimary ? rawLrc : song.lrc,
      ...(nextTakeSyncMap ? { takeSyncMap: nextTakeSyncMap } : {}),
      updatedAt: new Date().toISOString()
    };
    StorageService.upsertSong(updatedSong);
    if (onSaveSong) {
      onSaveSong(updatedSong);
    }
  };

  const handleTranspose = (delta: number) => {
    setSemitones((prev) => {
      const next = prev + delta;
      return next > 11 ? next - 12 : next < -11 ? next + 12 : next;
    });
  };

  const handleCopyLyrics = () => {
    const transposed = transposeLyrics(song.lyrics, semitones, accidentalPreference);
    const textToCopy = showChords ? transposed : stripChordsFromText(transposed);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(textToCopy).catch(() => {});
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleExportPdf = async () => {
    try {
      setIsExportingPdf(true);
      await exportSongToPdf(song, {
        semitones,
        showChords,
        chordPosition,
        accidentalPreference,
        includeLooperSheet: showLooperCues || activeTab === 'looper',
        looperPedalProfile,
        looperStrategyMode
      });
    } catch (err) {
      console.error('Error generando PDF de la canción:', err);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const currentKey = transposeChord(song.key || 'Am', semitones, accidentalPreference);
  const transposedLyrics = transposeLyrics(song.lyrics, semitones, accidentalPreference, song.tuning);
  const uniqueSongChords = useMemo(
    () => extractUniqueChordsFromLyrics(transposedLyrics),
    [transposedLyrics]
  );
  const sectionProgressions = useMemo(
    () => extractSectionProgressions(transposedLyrics),
    [transposedLyrics]
  );
  const looperPlan = useMemo(
    () =>
      buildLooperArrangementPlan({
        title: song.title,
        lyrics: transposedLyrics,
        tempo: song.tempo,
        timeSignature: song.timeSignature,
        audioAnalysis: effectiveAudioAnalysis,
        pedalProfile: looperPedalProfile,
        strategyMode: looperStrategyMode,
        structureSourcePreference: looperStructurePref
      }),
    [
      song.title,
      transposedLyrics,
      song.tempo,
      song.timeSignature,
      effectiveAudioAnalysis,
      looperPedalProfile,
      looperStrategyMode,
      looperStructurePref
    ]
  );

  const handleRefreshLooperAnalysis = useCallback(async () => {
    setIsRefreshingLooper(true);
    try {
      const fresh = await loadSongAudioAnalysis(song.id, { forceRefresh: true });
      if (fresh) {
        setLazyAudioAnalysis(fresh);
      }
    } finally {
      setIsRefreshingLooper(false);
    }
  }, [song.id]);

  const handleLooperProfileChange = (next: LooperPedalProfile) => {
    setLooperPedalProfile(next);
    try {
      localStorage.setItem('cancionero_looper_profile', next);
    } catch {
      // ignore
    }
  };

  const handleToggleLooperCues = () => {
    setShowLooperCues((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('cancionero_show_looper_cues', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const resolvedSongVoicings = useMemo(
    () =>
      resolveSongChordVoicings(uniqueSongChords, {
        instrument,
        tuning: song.tuning,
        capoFret,
        semitones,
        accidentalPreference,
        referenceKey: currentKey,
        audioAnalysisChords: effectiveAudioAnalysis?.chords,
        savedVoicings: song.chordVoicings
      }),
    [
      uniqueSongChords,
      instrument,
      song.tuning,
      capoFret,
      semitones,
      accidentalPreference,
      currentKey,
      effectiveAudioAnalysis?.chords,
      song.chordVoicings
    ]
  );

  const handleSaveChordVoicing = useCallback(
    (soundingChord: string, override: SavedChordVoicingOverride) => {
      if (!isAuthor) return;
      const updatedSong: Song = {
        ...song,
        chordVoicings: {
          ...(song.chordVoicings ?? {}),
          [soundingChord]: override
        },
        updatedAt: new Date().toISOString()
      };
      StorageService.upsertSong(updatedSong);
      onSaveSong?.(updatedSong);
    },
    [isAuthor, song, onSaveSong]
  );

  const handleSaveDefaultCapo = useCallback(
    (nextCapo: number) => {
      if (!isAuthor) return;
      const clamped = Math.max(0, Math.min(9, Math.trunc(nextCapo)));
      const updatedSong: Song = {
        ...song,
        capoFret: clamped > 0 ? clamped : undefined,
        updatedAt: new Date().toISOString()
      };
      StorageService.upsertSong(updatedSong);
      onSaveSong?.(updatedSong);
    },
    [isAuthor, song, onSaveSong]
  );

  const stopProgressionPlayback = () => {
    progressionHandleRef.current?.stop();
    progressionHandleRef.current = null;
    setPlayingProgressionId(null);
    setActiveProgressionStep(null);
  };

  const handleToggleProgression = (progId: string, chords: string[]) => {
    if (playingProgressionId === progId) {
      stopProgressionPlayback();
      return;
    }
    stopProgressionPlayback();
    if (chords.length === 0) return;

    setPlayingProgressionId(progId);
    progressionHandleRef.current = playChordProgression(chords, {
      tempo: song.tempo || 96,
      timeSignature: song.timeSignature || '4/4',
      instrument,
      tuning: song.tuning,
      voicingMap: resolvedSongVoicings.bySoundingChord,
      onChordChange: (idx) => setActiveProgressionStep({ id: progId, index: idx }),
      onEnded: () => {
        setPlayingProgressionId(null);
        setActiveProgressionStep(null);
        progressionHandleRef.current = null;
      }
    });
  };

  const handleExportChordPro = () => {
    downloadChordProFile(song, {
      semitones,
      accidentalPreference,
      capoFret
    });
  };

  const handleExportMidi = () => {
    const events = buildTimedChordEventsFromSong(
      {
        lyrics: transposedLyrics,
        tempo: song.tempo,
        timeSignature: song.timeSignature
      },
      {
        tempoOverride: song.tempo,
        timeSignatureOverride: song.timeSignature
      }
    );
    if (events.length === 0) return;
    const midiBytes = exportChordsToMidiBytes(events, {
      title: song.title || 'Cancion',
      tempo: song.tempo || 96,
      timeSignature: song.timeSignature || '4/4',
      instrument,
      tuning: song.tuning
    });
    downloadMidiFile(midiBytes, `${song.id || 'cancion'}_progresion.mid`);
  };

  const formatDisplayedChord = (soundingChord: string): string => {
    if (notationView !== 'chords') {
      return chordToFunctionalSymbol(soundingChord, currentKey, notationView);
    }
    if (capoFret > 0 && instrument !== 'piano') {
      return chordShapeWithCapo(soundingChord, capoFret, accidentalPreference);
    }
    return soundingChord;
  };

  const handleInlineChordClick = (soundingChord: string) => {
    setActiveChordDiagram(soundingChord);
    playChordPreview(
      soundingChord,
      instrument,
      song.tuning,
      0,
      resolvedSongVoicings.bySoundingChord[soundingChord]
    );
  };

  const stageItems = useMemo(() => {
    if (songs.length === 0) return [{ song }];
    return songs.map((s) => ({ song: s }));
  }, [songs, song]);

  const stageInitialIndex = useMemo(() => {
    const idx = stageItems.findIndex((item) => item.song.id === song.id);
    return idx >= 0 ? idx : 0;
  }, [stageItems, song.id]);

  const resolvedDurationLabel = useMemo(() => resolveSongDurationLabel(song), [song]);
  const songIsFavorite = isFavorite(song.id);

  const shareableSongUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    try {
      const url = new URL(window.location.href);
      if (semitones !== 0) url.searchParams.set('k', String(semitones));
      else url.searchParams.delete('k');
      if (capoFret > 0) url.searchParams.set('capo', String(capoFret));
      else url.searchParams.delete('capo');
      if (instrument !== 'guitar') url.searchParams.set('inst', instrument);
      else url.searchParams.delete('inst');
      url.searchParams.delete('stage');
      return url.toString();
    } catch {
      return window.location.href;
    }
  }, [semitones, capoFret, instrument, song.id]);

  const issueReportUrl = useMemo(() => {
    const cfg = GitHubSyncService.getRemoteConfig();
    const issueTitle = `[Corrección] ${song.title} (${song.id})`;
    const issueBody = [
      `Canción: ${song.title} (id: \`${song.id}\`)`,
      `Tonalidad mostrada: ${currentKey}${capoFret > 0 ? ` · Cejilla traste ${capoFret}` : ''}`,
      '',
      'Describe el acorde, verso o dato a corregir:'
    ].join('\n');
    const url = `https://github.com/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/issues/new?title=${encodeURIComponent(issueTitle)}&body=${encodeURIComponent(issueBody)}`;
    return isSafeExternalUrl(url) ? url : null;
  }, [song.id, song.title, currentKey, capoFret]);

  return (
    <div className="max-w-[1440px] 3xl:max-w-[2000px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 animate-fade-in">
      {/* Top Breadcrumb Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6 pb-4 border-b border-[var(--border-subtle)]">
        <PageBackNav
          fallback={
            canGoBack && previousRoute?.name === 'album-detail' && linkedAlbum && previousRoute.albumId === linkedAlbum.id
              ? { name: 'album-detail', albumId: linkedAlbum.id }
              : { name: 'catalog' }
          }
          backLabel={
            previousRoute?.name === 'album-detail' && linkedAlbum && previousRoute.albumId === linkedAlbum.id
              ? `Volver a ${linkedAlbum.title}`
              : 'Volver atrás'
          }
        />

        <div ref={headerMenusRef} className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => toggleFavorite(song.id)}
            aria-pressed={songIsFavorite}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
              songIsFavorite
                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/40 font-semibold'
                : 'text-[var(--text-primary)] bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-rose-400/50'
            }`}
            title={songIsFavorite ? 'Quitar de tus canciones favoritas' : 'Guardar en tus canciones favoritas (local)'}
          >
            <Heart className={`w-3.5 h-3.5 ${songIsFavorite ? 'fill-current text-rose-500' : 'text-rose-500'}`} />
            <span>Favorita</span>
          </button>

          <button
            type="button"
            onClick={() => setIsShareModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            title="Compartir enlace exacto (con tono y cejilla) y código QR para atril"
          >
            <Share2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span className="hidden sm:inline">Compartir / QR</span>
          </button>

          <button
            type="button"
            onClick={() => setIsTunerOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            title="Abrir afinador cromático por micrófono"
          >
            <Sliders className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span className="hidden sm:inline">Afinador</span>
          </button>

          <button
            type="button"
            onClick={() => setIsStageModeOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            title="Modo Escenario a pantalla completa con WakeLock y soporte para pedal"
          >
            <Maximize2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>Escenario</span>
          </button>

          {/* Export dropdown menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenHeaderMenu((prev) => (prev === 'export' ? null : 'export'))}
              aria-haspopup="menu"
              aria-expanded={openHeaderMenu === 'export'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                openHeaderMenu === 'export'
                  ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] border-[var(--accent-border)]'
                  : 'text-[var(--text-primary)] bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--accent-border)]'
              }`}
              title="Descargar o imprimir esta canción en distintos formatos"
            >
              <Download className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Exportar</span>
              <ChevronDown className={`w-3 h-3 transition-transform ${openHeaderMenu === 'export' ? 'rotate-180' : ''}`} />
            </button>

            {openHeaderMenu === 'export' && (
              <div
                role="menu"
                aria-label="Exportar e imprimir canción"
                className="absolute right-0 mt-1.5 w-60 rounded-xl bg-[var(--bg-modal)] border border-[var(--border-subtle)] shadow-[var(--shadow-xl)] py-1.5 z-40 text-xs"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenHeaderMenu(null);
                    void handleExportPdf();
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <FileDown className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    <span>PDF para atril</span>
                  </span>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">.pdf</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenHeaderMenu(null);
                    window.print();
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Printer className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    <span>Imprimir ficha</span>
                  </span>
                </button>
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenHeaderMenu(null);
                    onDownloadMd(song);
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <span>Archivo Markdown</span>
                  <span className="font-mono text-[10px] opacity-70">.md</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenHeaderMenu(null);
                    handleExportChordPro();
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  title="Compatible con OnSong / SongBook"
                >
                  <span>ChordPro</span>
                  <span className="font-mono text-[10px] opacity-70">.cho</span>
                </button>
                {uniqueSongChords.length > 0 && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenHeaderMenu(null);
                      handleExportMidi();
                    }}
                    className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <span>Progresión de acordes</span>
                    <span className="font-mono text-[10px] opacity-70">.mid</span>
                  </button>
                )}
                {syncedLines.length > 0 && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenHeaderMenu(null);
                        downloadSubtitleFile(syncedLines, 'srt', song.id || song.title, {
                          totalDurationSeconds: resolveSongDurationSeconds(song) ?? undefined,
                          title: song.title
                        });
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <span>Subtítulos SubRip</span>
                      <span className="font-mono text-[10px] opacity-70">.srt</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenHeaderMenu(null);
                        downloadSubtitleFile(syncedLines, 'vtt', song.id || song.title, {
                          totalDurationSeconds: resolveSongDurationSeconds(song) ?? undefined,
                          title: song.title
                        });
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <span>Subtítulos WebVTT</span>
                      <span className="font-mono text-[10px] opacity-70">.vtt</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {isAuthor && (
            <>
              <button
                type="button"
                onClick={() => onEdit(song)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors whitespace-nowrap cursor-pointer shadow-xs"
                title="Abrir el editor completo de la canción (letra, acordes, audio, LRC y datos)"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Editar canción</span>
              </button>

              {/* Secondary Author Actions Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setOpenHeaderMenu((prev) => (prev === 'more' ? null : 'more'))}
                  aria-haspopup="menu"
                  aria-expanded={openHeaderMenu === 'more'}
                  aria-label="Más acciones de autor"
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                    openHeaderMenu === 'more'
                      ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] border-[var(--accent-border)]'
                      : 'text-[var(--text-secondary)] bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]'
                  }`}
                  title="Más acciones de autor (vídeo, álbum, historial, archivo y eliminar)"
                >
                  <MoreHorizontal className="w-4 h-4" />
                  <span className="hidden md:inline">Más</span>
                </button>

                {openHeaderMenu === 'more' && (
                  <div
                    role="menu"
                    aria-label="Acciones de autor"
                    className="absolute right-0 mt-1.5 w-64 rounded-xl bg-[var(--bg-modal)] border border-[var(--border-subtle)] shadow-[var(--shadow-xl)] py-1.5 z-40 text-xs"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenHeaderMenu(null);
                        setIsVisualizerOpen(true);
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <Youtube className="w-3.5 h-3.5 text-red-500 shrink-0" />
                      <span>Crear vídeo YouTube</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenHeaderMenu(null);
                        navigate({ name: 'algorithm-lab', songId: song.id, mode: 'song' });
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      title="Inspeccionar el análisis DSP / MIR paso a paso en el laboratorio"
                    >
                      <FlaskConical className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                      <span>Laboratorio DSP / MIR</span>
                    </button>
                    {(onAssignToAlbum || onViewHistory || onRenameFile) && (
                      <div className="my-1 border-t border-[var(--border-subtle)]" />
                    )}
                    {onAssignToAlbum && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenHeaderMenu(null);
                          onAssignToAlbum(song);
                        }}
                        className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      >
                        <Disc className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                        <span>{linkedAlbum ? 'Cambiar de álbum' : 'Añadir a un álbum'}</span>
                      </button>
                    )}
                    {onViewHistory && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenHeaderMenu(null);
                          onViewHistory(song);
                        }}
                        className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5 shrink-0" />
                        <span>Historial de versiones Git</span>
                      </button>
                    )}
                    {onRenameFile && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenHeaderMenu(null);
                          onRenameFile(song);
                        }}
                        className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      >
                        <FileCode className="w-3.5 h-3.5 shrink-0" />
                        <span>Renombrar archivo (.md)</span>
                      </button>
                    )}
                    {onDeleteSong && (
                      <>
                        <div className="my-1 border-t border-[var(--border-subtle)]" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenHeaderMenu(null);
                            onDeleteSong(song);
                          }}
                          className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Eliminar canción</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Author Completeness & Next-Step Bar */}
      {isAuthor && (
        <div className="mb-6 p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-xs flex flex-wrap items-center justify-between gap-4 animate-fadeIn">
          <div className="flex items-center gap-3">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold shrink-0 ${
                completeness.percent >= 80
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
              }`}
            >
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[var(--text-primary)]">
                  Estado de la ficha · {completeness.statusLabel} ({completeness.percent}%)
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                    song.status === 'published'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {song.status === 'published' ? 'Publicada' : song.status === 'draft' ? 'Borrador' : 'Inédita'}
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">{completeness.nextSuggestion}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!linkedAlbum && onAssignToAlbum && (
              <button
                type="button"
                onClick={() => onAssignToAlbum(song)}
                className="px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-primary)] bg-[var(--accent-subtle)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] border border-[var(--accent-border)] rounded-lg transition-colors cursor-pointer shadow-xs flex items-center gap-1.5"
                title="Vincular esta canción a un álbum existente o crear uno nuevo"
              >
                <Disc className="w-3.5 h-3.5" />
                <span>Añadir a un disco</span>
              </button>
            )}
            {nextIncompleteAction && (
              <button
                type="button"
                onClick={() => onEdit(song, nextIncompleteAction.tab)}
                className="px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)] border border-[var(--border-subtle)] rounded-lg transition-colors cursor-pointer flex items-center gap-1.5"
                title={nextIncompleteAction.title}
              >
                <span>{nextIncompleteAction.label}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            {song.status !== 'published' && onSaveSong && (
              <button
                type="button"
                onClick={() => {
                  const updated = { ...song, status: 'published' as const, updatedAt: new Date().toISOString() };
                  StorageService.upsertSong(updated);
                  onSaveSong(updated);
                }}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors cursor-pointer shadow-xs flex items-center gap-1.5"
                title="Cambiar estado a Publicada y hacerla visible en el catálogo público"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Publicar canción</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Album Linkage Banner */}
      {linkedAlbum && (
        <div className="mb-6 p-3.5 rounded-xl bg-[var(--accent-subtle)]/50 border border-[var(--accent-border)] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <Disc className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <span className="text-[var(--text-secondary)] truncate">
              Perteneciente al álbum <strong className="text-[var(--text-primary)]">{linkedAlbum.title}</strong>
              {trackInAlbum?.order && <span className="font-mono ml-1 font-semibold">· Pista #{trackInAlbum.order}</span>}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isAuthor && onAssignToAlbum && (
              <button
                type="button"
                onClick={() => onAssignToAlbum(song)}
                className="px-2.5 py-1 font-medium text-[var(--text-secondary)] hover:text-[var(--accent-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded transition-colors cursor-pointer"
              >
                Cambiar disco
              </button>
            )}
            <button
              onClick={() => navigate({ name: 'album-detail', albumId: linkedAlbum.id })}
              className="px-2.5 py-1 font-semibold text-[var(--accent-primary)] hover:text-[var(--accent-hover)] hover:bg-[var(--accent-subtle)] rounded transition-colors cursor-pointer"
            >
              Ver Álbum completo →
            </button>
          </div>
        </div>
      )}

      {/* Main Song Header & Meta */}
      <div className="mb-8">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)] font-medium mb-1.5">
          <span className="text-[var(--accent-primary)] font-semibold">
            {song.status === 'published' ? 'Publicada' : song.status === 'draft' ? 'Borrador' : 'Inédita'}
          </span>
          <span aria-hidden="true">·</span>
          <span>{formatYearMonth(song.year, song.month, 'long')}</span>
          <span aria-hidden="true">·</span>
          <span>{song.genre}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-[var(--text-primary)]">
            Tono: {currentKey} {semitones !== 0 && `(${semitones > 0 ? `+${semitones}` : semitones})`}
          </span>
          {song.tempo && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{song.tempo} BPM</span>
            </>
          )}
          {resolvedDurationLabel && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{resolvedDurationLabel}</span>
            </>
          )}
        </div>

        <h1 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-bold text-[var(--text-primary)] tracking-tight mb-3">
          {song.title}
        </h1>

        {song.tags && song.tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 mb-4">
            {song.tags.map((tag) => (
              <span
                key={tag}
                className="text-[11px] font-mono text-[var(--accent-primary)] bg-[var(--accent-subtle)] border border-[var(--accent-border)] px-2 py-0.5 rounded"
              >
                #{tag}
              </span>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          {song.spotifyUrl && isSafeExternalUrl(song.spotifyUrl) && (
            <a
              href={song.spotifyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1DB954]/10 hover:bg-[#1DB954]/20 text-[#1DB954] border border-[#1DB954]/30 text-xs font-medium transition-colors"
            >
              <span>Spotify</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
          {song.appleMusicUrl && isSafeExternalUrl(song.appleMusicUrl) && (
            <a
              href={song.appleMusicUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FA243C]/10 hover:bg-[#FA243C]/20 text-[#FA243C] border border-[#FA243C]/30 text-xs font-medium transition-colors"
            >
              <span>Apple Music</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
          {song.youtubeUrl && isSafeExternalUrl(song.youtubeUrl) && (
            <a
              href={song.youtubeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF0000]/10 hover:bg-[#FF0000]/20 text-[#FF0000] border border-[#FF0000]/30 text-xs font-medium transition-colors"
            >
              <span>YouTube</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
          {song.soundcloudUrl && isSafeExternalUrl(song.soundcloudUrl) && (
            <a
              href={song.soundcloudUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF5500]/10 hover:bg-[#FF5500]/20 text-[#FF5500] border border-[#FF5500]/30 text-xs font-medium transition-colors"
            >
              <span>SoundCloud</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </div>

      {/* Audio Player & Drive Protection */}
      <SongDetailAudioPlayer
        song={song}
        isAuthor={isAuthor}
        resolvedAudioUrl={resolvedAudioUrl}
        audioTakes={audioTakes}
        selectedTakeId={activeTake?.id || selectedTakeId}
        onSelectTake={handleSelectTake}
        useDspPlayer={useDspPlayer}
        semitones={semitones}
        syncAudioPitch={syncAudioPitch}
        onToggleSyncAudioPitch={() => setSyncAudioPitch((v) => !v)}
        onEditSong={onEdit}
        audioRef={audioRef}
        isPlayingAudio={isPlayingAudio}
        onTogglePlayAudio={togglePlayAudio}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
        onAudioEnded={() => setIsPlayingAudio(false)}
        onAudioError={(msg) => {
          setIsPlayingAudio(false);
          setDriveAudioError(msg);
        }}
        currentTime={currentTime}
        duration={duration}
        onSeek={handleSeek}
        playbackRate={playbackRate}
        onSpeedChange={handleSpeedChange}
        loopStart={loopStart}
        loopEnd={loopEnd}
        onSetLoopA={handleSetLoopA}
        onSetLoopB={handleSetLoopB}
        onClearLoop={handleClearLoop}
        progressiveLoop={progressiveLoop}
        onToggleProgressiveLoop={handleToggleProgressiveLoop}
        practiceSections={practiceSections}
        onSelectPracticeSection={handleSelectPracticeSection}
        eqMode={eqMode}
        onEqModeChange={handleEqModeChange}
        isLoadingDriveAudio={isLoadingDriveAudio}
        driveAudioError={driveAudioError}
        driveTokenStatus={driveTokenStatus}
        onLoginWithGoogle={loginWithGoogle}
      />

      {/* Content Toolbar */}
      <SongDetailToolbar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        currentKey={currentKey}
        semitones={semitones}
        onTranspose={handleTranspose}
        onResetTranspose={() => setSemitones(0)}
        accidentalPreference={accidentalPreference}
        onToggleAccidentalPreference={() =>
          setAccidentalPreference((prev) => (prev === 'sharps' ? 'flats' : 'sharps'))
        }
        showChords={showChords}
        onToggleShowChords={() => setShowChords((prev) => !prev)}
        chordPosition={chordPosition}
        onChordPositionChange={handleChordPositionChange}
        fontSize={fontSize}
        onFontSizeChange={handleFontSizeChange}
        tempo={song.tempo}
        timeSignature={song.timeSignature}
        isAutoScrolling={isAutoScrolling}
        onToggleAutoScroll={() => setIsAutoScrolling((prev) => !prev)}
        scrollSpeed={scrollSpeed}
        onScrollSpeedChange={setScrollSpeed}
        sectionProgressions={sectionProgressions}
        playingProgressionId={playingProgressionId}
        onToggleProgression={handleToggleProgression}
        copied={copied}
        onCopyLyrics={handleCopyLyrics}
        isAuthor={isAuthor}
      />

      {/* Dynamic SVG Chord Diagrams, Capo Calculator & Roman/Nashville View */}
      {activeTab === 'lyrics' && showChords && uniqueSongChords.length > 0 && (
        <SongChordsBar
          chords={uniqueSongChords}
          soundingKey={currentKey}
          tuning={song.tuning}
          capoFret={capoFret}
          onCapoChange={setCapoFret}
          instrument={instrument}
          onInstrumentChange={setInstrument}
          notationView={notationView}
          onNotationViewChange={setNotationView}
          accidentalPreference={accidentalPreference}
          semitones={semitones}
          audioAnalysisChords={effectiveAudioAnalysis?.chords}
          savedVoicings={song.chordVoicings}
          onSaveVoicing={isAuthor ? handleSaveChordVoicing : undefined}
          activeChord={activeChordDiagram}
          onChordSelect={setActiveChordDiagram}
        />
      )}

      {/* Main Tab Views */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-6 sm:p-10 shadow-sm min-h-[450px]">
        {activeTab === 'lyrics' && (
          <SongDetailLyricsRenderer
            transposedLyrics={transposedLyrics}
            showChords={showChords}
            chordPosition={chordPosition}
            fontSize={fontSize}
            tempo={song.tempo}
            timeSignature={song.timeSignature}
            tuning={song.tuning}
            capoFret={capoFret}
            defaultCapoFret={song.capoFret ?? 0}
            onSaveDefaultCapo={isAuthor ? handleSaveDefaultCapo : undefined}
            audioAnalysisChords={effectiveAudioAnalysis?.chords}
            audioAnalysisSections={effectiveAudioAnalysis?.sections}
            currentTime={currentTime}
            isPlayingAudio={isPlayingAudio}
            hasActiveLrc={syncedLines.length > 0}
            sectionProgressions={sectionProgressions}
            playingProgressionId={playingProgressionId}
            activeProgressionStep={activeProgressionStep}
            onToggleProgression={handleToggleProgression}
            onInlineChordClick={handleInlineChordClick}
            formatDisplayedChord={formatDisplayedChord}
            looperPlan={looperPlan}
            showLooperCues={showLooperCues}
          />
        )}

        {activeTab === 'synced_lyrics' && (
          <Suspense fallback={<div className="py-12 text-center text-xs text-[var(--text-muted)]">Cargando letras sincronizadas...</div>}>
            <SyncedLyrics
              lines={syncedLines}
              currentTime={currentTime}
              duration={duration}
              isPlaying={isPlayingAudio}
              onSeek={seekAudio}
              onTogglePlay={togglePlayAudio}
              metadata={lrcMetadata}
              songTitle={song.title}
              showChords={showChords}
              fontSize={fontSize}
              rawLyrics={song.lyrics}
              offsetMs={takeSyncContext.deltaOffsetMs}
              onSaveToSong={isAuthor ? handleSaveSyncedLyrics : undefined}
            />
          </Suspense>
        )}

        {activeTab === 'looper' && (
          <LooperPlanPanel
            plan={looperPlan}
            songId={song.id}
            songTitle={song.title}
            songKey={currentKey}
            lyrics={transposedLyrics}
            audioAnalysis={effectiveAudioAnalysis}
            pedalProfile={looperPedalProfile}
            onPedalProfileChange={handleLooperProfileChange}
            strategyMode={looperStrategyMode}
            onStrategyModeChange={setLooperStrategyMode}
            structureSourcePreference={looperStructurePref}
            onStructureSourcePreferenceChange={setLooperStructurePref}
            onRefreshAnalysis={handleRefreshLooperAnalysis}
            isRefreshingAnalysis={isRefreshingLooper}
            showInlineCues={showLooperCues}
            onToggleInlineCues={handleToggleLooperCues}
            onOpenStageMode={() => setIsStageModeOpen(true)}
            onOpenAudioAnalyzer={() =>
              navigate(isAuthor ? { name: 'song-edit', songId: song.id, initialTab: 'audio' } : { name: 'audio-analyzer' })
            }
          />
        )}

        {activeTab === 'notes' && (
          <div className="max-w-2xl space-y-6">
            <h3 className="font-serif text-xl font-bold text-[var(--text-primary)]">
              Notas de Composición & Arreglos
            </h3>
            {song.notes ? (
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed whitespace-pre-line bg-[var(--bg-surface-subtle)] p-5 rounded-xl border border-[var(--border-subtle)]">
                {song.notes}
              </p>
            ) : (
              <p className="text-xs text-[var(--text-muted)] italic">
                No hay notas añadidas para esta composición.
              </p>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-[var(--border-subtle)] text-xs">
              <div>
                <span className="text-[var(--text-muted)] block mb-1">Afinación</span>
                <span className="font-medium text-[var(--text-primary)]">
                  {song.tuning || 'Estándar (EADGBE)'}
                </span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block mb-1">Compás</span>
                <span className="font-medium text-[var(--text-primary)]">
                  {song.timeSignature || '4/4'}
                </span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block mb-1">Tono Principal</span>
                <span className="font-medium font-mono text-[var(--text-primary)]">
                  {song.key || 'Am'}
                </span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block mb-1">Tempo</span>
                <span className="font-medium font-mono text-[var(--text-primary)]">
                  {song.tempo ? `${song.tempo} BPM` : 'No especificado'}
                </span>
              </div>
            </div>

            {issueReportUrl && (
              <div className="pt-4 border-t border-[var(--border-subtle)]">
                <a
                  href={issueReportUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors"
                >
                  <Flag className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>¿Detectaste un error en un acorde o verso? Sugerir corrección</span>
                  <ExternalLink className="w-3 h-3 opacity-70" />
                </a>
              </div>
            )}
          </div>
        )}

        {activeTab === 'markdown' && isAuthor && (
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-mono text-[var(--text-muted)]">songs/{song.id}.md</span>
              <button
                onClick={() => {
                  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                    void navigator.clipboard.writeText(songToMarkdown(song)).catch(() => {});
                  }
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-[var(--text-secondary)] bg-[var(--bg-surface-subtle)] rounded hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copiado' : 'Copiar Markdown'}</span>
              </button>
            </div>
            <pre className="p-4 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] font-mono text-xs text-[var(--text-primary)] overflow-x-auto leading-relaxed">
              {songToMarkdown(song)}
            </pre>
          </div>
        )}
      </div>

      {isVisualizerOpen && (
        <Suspense fallback={null}>
          <SongVideoVisualizerModal
            song={song}
            albums={albums}
            allSongs={songs}
            onClose={() => setIsVisualizerOpen(false)}
          />
        </Suspense>
      )}

      {isTunerOpen && (
        <Suspense fallback={null}>
          <ChromaticTunerModal
            initialTuning={song.tuning}
            initialA4Hz={effectiveAudioAnalysis?.referenceA4Hz || song.referenceA4Hz || 440}
            onClose={() => setIsTunerOpen(false)}
          />
        </Suspense>
      )}

      {isStageModeOpen && (
        <Suspense fallback={null}>
          <StageModeOverlay
            items={stageItems}
            initialIndex={stageInitialIndex}
            initialSemitones={semitones}
            initialCapoFret={capoFret}
            initialInstrument={instrument}
            initialNotationView={notationView}
            accidentalPreference={accidentalPreference}
            initialShowLooper={showLooperCues || activeTab === 'looper'}
            initialLooperProfile={looperPedalProfile}
            onCapoChange={(nextCapo, activeSong) => {
              if (activeSong.id === song.id) {
                setCapoFret(nextCapo);
              }
            }}
            onSemitonesChange={(nextSemitones, activeSong) => {
              if (activeSong.id === song.id) {
                setSemitones(nextSemitones);
              }
            }}
            onClose={() => setIsStageModeOpen(false)}
          />
        </Suspense>
      )}

      <ShareQrModal
        isOpen={isShareModalOpen}
        title={song.title}
        subtitle={`Tono: ${currentKey}${capoFret > 0 ? ` · Cejilla traste ${capoFret}` : ''}${instrument !== 'guitar' ? ` · ${instrument === 'ukulele' ? 'Ukelele' : 'Piano'}` : ''}`}
        url={shareableSongUrl}
        onClose={() => setIsShareModalOpen(false)}
      />
    </div>
  );
};
