import React, { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense } from 'react';
import { resolveAppUrl } from '../utils/appUrl';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Cloud,
  FileAudio,
  FileCode,
  FileText,
  FolderGit2,
  Sparkles,
  FlaskConical
} from 'lucide-react';
import { AudioTake, AudioTakeCategory, Song, SongStatus, SavedAudioAnalysis, TakeSyncEntry } from '../types/song';
import { Album } from '../types/album';
import {
  songToMarkdown,
  markdownToSong,
  transposeChord,
  transposeLyrics,
  respellChord,
  respellLyrics,
  isValidPlayableAudioUrl,
  getSongAudioTakes,
  syncSongPrimaryAudioFields,
  AccidentalPreference
} from '../utils/markdownParser';
import { normalizeMonth } from '../utils/releaseDate';
import { applyTabInsertion, TabInsertionTarget } from '../utils/tabInsertion';
import { GitHubSyncService, PushResult } from '../services/githubSyncService';
import { StorageService } from '../services/storageService';
import { isRuntimeAuthorVerified, isServerCookieAuthActive } from '../utils/authConfig';
import { useAuth } from '../context/AuthContext';
import { AuthorAccessGuard } from '../components/AuthorAccessGuard';
import { GoogleDriveService } from '../services/googleDriveService';
import { IndexedDbStore } from '../services/indexedDbStore';
import { ChordSegment } from '../lib/audio/chords';
import { upsertTakeSyncEntry } from '../lib/audio/takeSync';
import { useAvailableAudioTakes } from '../hooks/useAvailableAudioTakes';
import type { MusicalSection } from '../lib/audio/structure';
import { insertChordsIntoSyllables } from '../lib/lyrics/lyricsChordIntegration';
import {
  serializeToLrc,
  stripChordsFromText,
  copyLyricsToLrcFormat,
  copyLrcToLyricsFormat
} from '../lib/lyrics/parseLrc';
import {
  LyricsTranscriptionService,
  isTranscriptionCancelledError
} from '../services/lyricsTranscriptionService';
import { LyricsGenerationService } from '../services/lyricsGenerationService';
import {
  LyricsTranscriptionResult,
  TranscriptionProgressInfo,
  WhisperModelProfileId
} from '../types/transcription';
import {
  applyTapChordAssignmentsToLyrics,
  buildLrcFromVerseTimestamps,
  EditorVerseLine,
  getSuggestedChordsForTime,
  parseEditorVerseLines,
  placeChordInLyricLine,
  updateLyricLineAtRawIndex
} from '../lib/lyrics/tapToSync';
import { useAppNavigation } from '../context/NavigationContext';
import {
  extractMp3Metadata,
  ExtractedMp3Metadata,
  Mp3FieldKey
} from '../lib/audio/mp3Metadata';
import {
  AUDIO_FILE_INPUT_ACCEPT,
  SUPPORTED_AUDIO_SHORT_LABEL,
  getAudioExtensionFromMimeOrUrl,
  isSupportedAudioFile,
  resolveAudioMimeType
} from '../lib/audio/audioFormats';
import { createPlayableAudioObjectUrl } from '../lib/audio/aiffDecoder';
import {
  calculateSongCompleteness,
  SONGWRITING_TEMPLATES,
  insertSectionHeaderAtCursor
} from '../utils/songwriterHelper';
import { insertCueAtCursor } from '../lib/lyrics/performanceCues';
import { exportSongToPdf } from '../utils/pdfGenerator';
import {
  MusicalMode,
  buildHarmonicPalette,
  suggestNextChords,
  findLastChordBeforeCursor,
  HarmonicChordEntry
} from '../lib/music/harmonyEngine';
import { ConfirmDialog, useConfirmDialog } from '../components/modals/ConfirmDialog';
import { DuplicateTitleModal } from '../components/modals/DuplicateTitleModal';
import {
  buildUniqueSlugForSong,
  findDuplicateSongByTitle,
  slugifySongTitle
} from '../utils/songSlug';
import {
  playChordProgression,
  ProgressionPlaybackHandle
} from '../lib/audio/chordSynth';
import {
  extractSectionProgressions,
  buildTimedChordEventsFromSong,
  exportChordsToMidiBytes,
  downloadMidiFile
} from '../lib/music/midiExporter';
import { analyzePoeticMetrics } from '../lib/lyrics/poeticAnalysis';
import { chordProToSong, downloadChordProFile } from '../lib/music/chordPro';
import { TapTempoTracker } from '../lib/audio/metronome';
import {
  useKeyboardShortcuts,
  SHORTCUT_PRIORITY,
  hasActiveModalDialog
} from '../hooks/useKeyboardShortcuts';
import {
  SongExportActions,
  EditorShortcutsDialog,
  EditorWorkbenchTab
} from '../components/editor/SongExportActions';
import { UniversalImportModal } from '../components/editor/UniversalImportModal';
import type { UniversalImportResult } from '../lib/lyrics/universalImporter';
import { LyricsChordEditor } from '../components/editor/LyricsChordEditor';
import { SongAudioToolsPanel } from '../components/editor/SongAudioToolsPanel';
import { QuickAudioRecorderMeta } from '../components/editor/QuickAudioRecorder';
import { SongMetadataForm } from '../components/editor/SongMetadataForm';
import { getAudioDurationSeconds } from '../lib/audio/duration';
import { recordProbedSongAudioDuration } from '../hooks/useStreamingAlbumDurations';
import { syncAlbumsWithSavedSong } from '../utils/albumDuration';
import type { ExtractedRhythmAnalysis } from '../lib/audio/rhythmPatternExtractor';
import {
  insertRhythmAndVariationsIntoLyrics,
  type RhythmInsertionOptions
} from '../utils/rhythmInsertion';

import { retryDynamicImport } from '../utils/lazyWithRetry';

const LrcSyncAssistant = lazy(() =>
  retryDynamicImport(() => import('../components/LrcSyncAssistant').then((m) => ({ default: m.LrcSyncAssistant })))
);
const Mp3MetadataComparisonModal = lazy(() =>
  retryDynamicImport(() => import('../components/Mp3MetadataComparisonModal').then((m) => ({ default: m.Mp3MetadataComparisonModal })))
);
const ChromaticTunerModal = lazy(() =>
  retryDynamicImport(() => import('../components/ChromaticTunerModal').then((m) => ({ default: m.ChromaticTunerModal })))
);
const LyricsGeneratorModal = lazy(() =>
  retryDynamicImport(() => import('../components/editor/LyricsGeneratorModal').then((m) => ({ default: m.LyricsGeneratorModal })))
);

interface SongEditorPageProps {
  song: Song | null;
  existingSongs?: Song[];
  albums?: Album[];
  initialAlbumId?: string;
  initialTab?: EditorWorkbenchTab;
  initialAudioFile?: File;
  onSave: (song: Song, pushResult?: PushResult) => void;
  onDelete?: (song: Song) => void;
}

export interface SongFormSignatureInput {
  editorMode: 'studio' | 'markdown';
  rawMarkdown: string;
  title: string;
  status: SongStatus;
  selectedAlbumId: string;
  trackNumber: number | '';
  year: number;
  month: number | undefined;
  genre: string;
  key: string;
  tempo: string;
  timeSignature: string;
  tuning: string;
  duration: string;
  spotifyUrl: string;
  appleMusicUrl: string;
  youtubeUrl: string;
  soundcloudUrl: string;
  audioUrl: string;
  driveFileId: string;
  driveFileName: string;
  isPrivateDemo: boolean;
  primaryAudioTakeId: string | undefined;
  audioTakesCount: number;
  notes: string;
  tags: string[];
  lyrics: string;
  lrc: string;
  savedAudioAnalysisAt: string;
}

function buildSongEditorSignature(input: SongFormSignatureInput): string {
  if (input.editorMode === 'markdown') {
    return JSON.stringify({
      mode: 'markdown',
      rawMarkdown: input.rawMarkdown,
      selectedAlbumId: input.selectedAlbumId,
      trackNumber: input.trackNumber,
      primaryAudioTakeId: input.primaryAudioTakeId || '',
      audioTakesCount: input.audioTakesCount
    });
  }
  const normalizedAudioUrl = input.audioUrl.startsWith('blob:') ? '' : input.audioUrl;
  return JSON.stringify({
    mode: 'studio',
    title: input.title,
    status: input.status,
    selectedAlbumId: input.selectedAlbumId,
    trackNumber: input.trackNumber,
    year: input.year,
    month: input.month ?? null,
    genre: input.genre,
    key: input.key,
    tempo: input.tempo,
    timeSignature: input.timeSignature,
    tuning: input.tuning,
    duration: input.duration,
    spotifyUrl: input.spotifyUrl,
    appleMusicUrl: input.appleMusicUrl,
    youtubeUrl: input.youtubeUrl,
    soundcloudUrl: input.soundcloudUrl,
    audioUrl: normalizedAudioUrl,
    driveFileId: input.driveFileId,
    driveFileName: input.driveFileName,
    isPrivateDemo: input.isPrivateDemo,
    primaryAudioTakeId: input.primaryAudioTakeId || '',
    audioTakesCount: input.audioTakesCount,
    notes: input.notes,
    tags: input.tags,
    lyrics: input.lyrics,
    lrc: input.lrc,
    savedAudioAnalysisAt: input.savedAudioAnalysisAt
  });
}

export const SongEditorPage: React.FC<SongEditorPageProps> = ({
  song,
  existingSongs = [],
  albums = [],
  initialAlbumId,
  initialTab,
  initialAudioFile,
  onSave
}) => {
  const { navigate, goBack, goToCatalog, previousRoute, canGoBack, registerNavigationGuard } = useAppNavigation();
  const { register, unregister } = useKeyboardShortcuts();
  const {
    token,
    isAuthenticated,
    user,
    isAuthor,
    isGoogleDriveConnected,
    driveTokenStatus
  } = useAuth();
  const { requestConfirm, confirmDialogProps } = useConfirmDialog();

  // Editor mode & active workbench tab
  const [editorMode, setEditorMode] = useState<'studio' | 'markdown'>('studio');
  const [activeTab, setActiveTab] = useState<EditorWorkbenchTab>(initialTab || 'lyrics.md');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab, song?.id]);

  // Menu bar state
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const menuBarRef = useRef<HTMLDivElement | null>(null);

  // Form fields
  const [id, setId] = useState('');
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState<SongStatus>('draft');
  const [selectedAlbumId, setSelectedAlbumId] = useState<string>(initialAlbumId || '');
  const [trackNumber, setTrackNumber] = useState<number | ''>('');
  const [year, setYear] = useState<number>(new Date().getFullYear());
  const [month, setMonth] = useState<number | undefined>(() => normalizeMonth(song?.month));
  const [genre, setGenre] = useState('');
  const [key, setKey] = useState('Am');
  const [tempo, setTempo] = useState<string>('96');
  const [timeSignature, setTimeSignature] = useState('4/4');
  const [tuning, setTuning] = useState('Estándar (EADGBE)');
  const [duration, setDuration] = useState('');
  const [spotifyUrl, setSpotifyUrl] = useState('');
  const [appleMusicUrl, setAppleMusicUrl] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [soundcloudUrl, setSoundcloudUrl] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [lyrics, setLyrics] = useState('');
  const [lrc, setLrc] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState<string>('');
  const [customChordInput, setCustomChordInput] = useState<string>('');

  // Audio & Google Drive States (Multi-take aware)
  const [audioTakes, setAudioTakes] = useState<AudioTake[]>(() => getSongAudioTakes(song));
  const [primaryAudioTakeId, setPrimaryAudioTakeId] = useState<string | undefined>(
    () => song?.primaryAudioTakeId || getSongAudioTakes(song)[0]?.id
  );
  const [activeTakeId, setActiveTakeId] = useState<string | null>(
    () => song?.primaryAudioTakeId || getSongAudioTakes(song)[0]?.id || null
  );
  const [driveFileId, setDriveFileId] = useState<string>(song?.driveFileId || '');
  const [driveFileName, setDriveFileName] = useState<string>(song?.driveFileName || '');
  const [isPrivateDemo, setIsPrivateDemo] = useState<boolean>(song?.isPrivateDemo ?? true);
  const [activeAudioFile, setActiveAudioFile] = useState<File | null>(initialAudioFile || null);
  const [uploadingTakeId, setUploadingTakeId] = useState<string | null>(null);
  const [inMemoryTakeIds, setInMemoryTakeIds] = useState<Set<string>>(() => new Set());
  const [driveFeedback, setDriveFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const takeMediaCacheRef = useRef<Map<string, { file?: File; objectUrl?: string }>>(new Map());
  const { visibleTakes: visibleAudioTakes, isCheckingLocalTakes } = useAvailableAudioTakes(
    audioTakes,
    inMemoryTakeIds
  );

  // Audio Playback
  const [isPlayingLocalAudio, setIsPlayingLocalAudio] = useState<boolean>(false);
  const [audioCurrentTime, setAudioCurrentTime] = useState<number>(0);
  const [audioDuration, setAudioDuration] = useState<number>(0);
  const localAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);

  // Audio Analysis & Transcription States
  const [detectedChords, setDetectedChords] = useState<ChordSegment[]>([]);
  const [savedAudioAnalysis, setSavedAudioAnalysis] = useState<SavedAudioAnalysis | null>(song?.audioAnalysis || null);
  const [takeSyncMap, setTakeSyncMap] = useState<Record<string, TakeSyncEntry>>(song?.takeSyncMap || {});
  const [lyricsUndoHistory, setLyricsUndoHistory] = useState<string | null>(null);
  const [audioAnalysisNotice, setAudioAnalysisNotice] = useState<string | null>(null);
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [transcriptionEngine, setTranscriptionEngine] = useState<'backend_gemini' | 'local_whisper'>('local_whisper');
  const [whisperProfile, setWhisperProfile] = useState<WhisperModelProfileId>('base');
  const [transcriptionLanguage, setTranscriptionLanguage] = useState<'spanish' | 'english' | 'auto'>('spanish');
  const [hasServerApiKey, setHasServerApiKey] = useState<boolean | null>(null);
  const [backendConsent, setBackendConsent] = useState<boolean>(true);
  const [transcriptionProgress, setTranscriptionProgress] = useState<string | null>(null);
  const [transcriptionProgressInfo, setTranscriptionProgressInfo] = useState<TranscriptionProgressInfo | null>(null);
  const [transcriptionError, setTranscriptionError] = useState<string | null>(null);
  const [lastTranscriptionResult, setLastTranscriptionResult] = useState<LyricsTranscriptionResult | null>(null);
  const [audioStudioMode, setAudioStudioMode] = useState<'analyzer' | 'transcription'>('analyzer');
  const transcriptionAbortRef = useRef<AbortController | null>(null);

  // Split view live music stand preview, Tap-to-Sync & feedback
  const [showStandPreview, setShowStandPreview] = useState<boolean>(true);
  const [isTapSyncMode, setIsTapSyncMode] = useState<boolean>(false);
  const [tapSyncAutoChord, setTapSyncAutoChord] = useState<boolean>(true);
  const [activeTapVerseIndex, setActiveTapVerseIndex] = useState<number>(0);
  const [tapSyncUndoStack, setTapSyncUndoStack] = useState<
    Array<{ lyrics: string; lrc: string; verseIndex: number }>
  >([]);
  const tapSyncPanelRef = useRef<HTMLDivElement | null>(null);
  const [accidentalPreference, setAccidentalPreference] = useState<AccidentalPreference>('sharps');
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);

  // Modals
  const [isSyncAssistantOpen, setIsSyncAssistantOpen] = useState<boolean>(false);
  const [isShortcutsModalOpen, setIsShortcutsModalOpen] = useState<boolean>(false);
  const [isUniversalImportOpen, setIsUniversalImportOpen] = useState<boolean>(false);
  const [isLyricsGeneratorOpen, setIsLyricsGeneratorOpen] = useState<boolean>(false);
  const [pendingMp3Metadata, setPendingMp3Metadata] = useState<ExtractedMp3Metadata | null>(null);
  const [isMp3MetadataModalOpen, setIsMp3MetadataModalOpen] = useState<boolean>(false);
  const [mp3MetadataFileName, setMp3MetadataFileName] = useState<string>('');

  // Raw Markdown & Validation
  const [rawMarkdown, setRawMarkdown] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pendingDuplicateSave, setPendingDuplicateSave] = useState<{
    attemptedTitle: string;
    conflictingSong: Song;
    draftSong: Song;
  } | null>(null);
  const draftStorageKeyRef = useRef<string>(`draft-${Date.now()}`);

  // Git Push State
  const [pushToGitHub] = useState<boolean>(() => GitHubSyncService.isAutoCommitEnabled());
  const [commitMessage, setCommitMessage] = useState('');
  const [isPushing, setIsPushing] = useState(false);

  // Cursor tracking
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [cursorOffset, setCursorOffset] = useState<number>(0);
  const lyricsTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Harmonic Theory, Tuner, Tap Tempo, Poetic & Progression Preview states
  const [musicalMode, setMusicalMode] = useState<MusicalMode | 'auto'>('auto');
  const [chordPaletteTab, setChordPaletteTab] = useState<HarmonicChordEntry['category']>('diatonic');
  const [isTunerOpen, setIsTunerOpen] = useState<boolean>(false);
  const [tapCount, setTapCount] = useState<number>(0);
  const tapTrackerRef = useRef<TapTempoTracker>(new TapTempoTracker());
  const [showPoeticAnalysis, setShowPoeticAnalysis] = useState<boolean>(false);
  const [playingProgressionId, setPlayingProgressionId] = useState<string | null>(null);
  const [activeProgressionStep, setActiveProgressionStep] = useState<{ id: string; index: number } | null>(null);
  const progressionHandleRef = useRef<ProgressionPlaybackHandle | null>(null);
  const chordProInputRef = useRef<HTMLInputElement | null>(null);
  const feedbackTimeoutRef = useRef<number | null>(null);
  const processedInitialAudioRef = useRef<File | null>(null);
  const dirtyBypassRef = useRef<boolean>(false);
  const [baselineSignature, setBaselineSignature] = useState<string>('');

  // Initialize fields on load or change
  useEffect(() => {
    dirtyBypassRef.current = false;
    if (song) {
      const resolvedAlbumId = song.albumId || initialAlbumId || '';
      const resolvedTrackNumber = song.trackNumber ?? '';
      const resolvedMonth = normalizeMonth(song.month);
      const resolvedGenre = song.genre || 'Canción de Autor';
      const resolvedKey = song.key || 'Am';
      const resolvedTempo = song.tempo ? song.tempo.toString() : '96';
      const resolvedTimeSig = song.timeSignature || '4/4';
      const resolvedTuning = song.tuning || 'Estándar (EADGBE)';
      const resolvedDuration = song.duration || '';
      const resolvedSpotify = song.spotifyUrl || '';
      const resolvedApple = song.appleMusicUrl || '';
      const resolvedYoutube = song.youtubeUrl || '';
      const resolvedSoundcloud = song.soundcloudUrl || '';
      const initialTakes = getSongAudioTakes(song);
      const initialPrimaryId = song.primaryAudioTakeId || initialTakes[0]?.id;
      const resolvedAudioUrl = song.audioUrl || '';
      const resolvedDriveFileId = song.driveFileId || '';
      const resolvedDriveFileName = song.driveFileName || '';
      const resolvedPrivateDemo = song.isPrivateDemo ?? true;
      const resolvedNotes = song.notes || '';
      const resolvedLrc = song.lrc || '';
      const resolvedTags = song.tags || [];
      const resolvedMd = songToMarkdown(song);

      setId(song.id);
      setTitle(song.title);
      setStatus(song.status);
      setSelectedAlbumId(resolvedAlbumId);
      setTrackNumber(resolvedTrackNumber);
      setYear(song.year);
      setMonth(resolvedMonth);
      setGenre(resolvedGenre);
      setKey(resolvedKey);
      setTempo(resolvedTempo);
      setTimeSignature(resolvedTimeSig);
      setTuning(resolvedTuning);
      setDuration(resolvedDuration);
      setSpotifyUrl(resolvedSpotify);
      setAppleMusicUrl(resolvedApple);
      setYoutubeUrl(resolvedYoutube);
      setSoundcloudUrl(resolvedSoundcloud);
      setAudioTakes(initialTakes);
      setPrimaryAudioTakeId(initialPrimaryId);
      setActiveTakeId(initialPrimaryId || null);
      setAudioUrl(resolvedAudioUrl);
      setDriveFileId(resolvedDriveFileId);
      setDriveFileName(resolvedDriveFileName);
      setIsPrivateDemo(resolvedPrivateDemo);
      setNotes(resolvedNotes);
      setLyrics(song.lyrics);
      setLrc(resolvedLrc);
      setTags(resolvedTags);
      setRawMarkdown(resolvedMd);
      setCommitMessage(`feat: actualizar canción "${song.title}"`);
      setSavedAudioAnalysis(song.audioAnalysis || null);
      setTakeSyncMap(song.takeSyncMap || {});
      setLyricsUndoHistory(null);
      if (song.audioAnalysis?.chords && song.audioAnalysis.chords.length > 0) {
        setDetectedChords(song.audioAnalysis.chords);
      }

      setBaselineSignature(
        buildSongEditorSignature({
          editorMode: 'studio',
          rawMarkdown: resolvedMd,
          title: song.title,
          status: song.status,
          selectedAlbumId: resolvedAlbumId,
          trackNumber: resolvedTrackNumber,
          year: song.year,
          month: resolvedMonth,
          genre: resolvedGenre,
          key: resolvedKey,
          tempo: resolvedTempo,
          timeSignature: resolvedTimeSig,
          tuning: resolvedTuning,
          duration: resolvedDuration,
          spotifyUrl: resolvedSpotify,
          appleMusicUrl: resolvedApple,
          youtubeUrl: resolvedYoutube,
          soundcloudUrl: resolvedSoundcloud,
          audioUrl: resolvedAudioUrl,
          driveFileId: resolvedDriveFileId,
          driveFileName: resolvedDriveFileName,
          isPrivateDemo: resolvedPrivateDemo,
          primaryAudioTakeId: initialPrimaryId,
          audioTakesCount: initialTakes.length,
          notes: resolvedNotes,
          tags: resolvedTags,
          lyrics: song.lyrics,
          lrc: resolvedLrc,
          savedAudioAnalysisAt: song.audioAnalysis?.analyzedAt || ''
        })
      );
    } else {
      draftStorageKeyRef.current = `draft-${Date.now()}`;
      const defaultYear = new Date().getFullYear();
      const defaultAlbumId = initialAlbumId || '';
      const defaultLyrics =
        `## Intro\n[Am]  [G]  [F]  [E7]\n\n## Estrofa 1\n[Am] Escribe aquí el primer verso de la canción...\n[G] Segundo verso con acordes anotados\n\n## Estribillo\n[C] Y aquí el estribillo que eleva la voz...\n[G] Con notas claras y verdades pequeñas.`;
      const defaultTags = ['acústico', 'maqueta'];

      setId('');
      setTitle('');
      setStatus('draft');
      setSelectedAlbumId(defaultAlbumId);
      setTrackNumber('');
      setYear(defaultYear);
      setMonth(undefined);
      setGenre('Canción de Autor');
      setKey('Am');
      setTempo('96');
      setTimeSignature('4/4');
      setTuning('Estándar (EADGBE)');
      setDuration('');
      setSpotifyUrl('');
      setAppleMusicUrl('');
      setYoutubeUrl('');
      setSoundcloudUrl('');
      setAudioTakes([]);
      setPrimaryAudioTakeId(undefined);
      setActiveTakeId(null);
      setAudioUrl('');
      setDriveFileId('');
      setDriveFileName('');
      setIsPrivateDemo(true);
      setNotes('');
      setLyrics(defaultLyrics);
      setLrc('');
      setTags(defaultTags);
      setCommitMessage('feat: nueva composición en el cancionero');
      setSavedAudioAnalysis(null);
      setTakeSyncMap({});
      setLyricsUndoHistory(null);
      setDetectedChords([]);

      setBaselineSignature(
        buildSongEditorSignature({
          editorMode: 'studio',
          rawMarkdown: '',
          title: '',
          status: 'draft',
          selectedAlbumId: defaultAlbumId,
          trackNumber: '',
          year: defaultYear,
          month: undefined,
          genre: 'Canción de Autor',
          key: 'Am',
          tempo: '96',
          timeSignature: '4/4',
          tuning: 'Estándar (EADGBE)',
          duration: '',
          spotifyUrl: '',
          appleMusicUrl: '',
          youtubeUrl: '',
          soundcloudUrl: '',
          audioUrl: '',
          driveFileId: '',
          driveFileName: '',
          isPrivateDemo: true,
          primaryAudioTakeId: undefined,
          audioTakesCount: 0,
          notes: '',
          tags: defaultTags,
          lyrics: defaultLyrics,
          lrc: '',
          savedAudioAnalysisAt: ''
        })
      );
    }
  }, [song, initialAlbumId]);

  // Check backend server configuration for available transcription engines
  useEffect(() => {
    let cancelled = false;
    fetch(resolveAppUrl('api/health'))
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        const hasKey = Boolean(data?.hasGeminiKey);
        setHasServerApiKey(hasKey);
        setTranscriptionEngine(hasKey ? 'backend_gemini' : 'local_whisper');
      })
      .catch(() => {
        if (cancelled) return;
        setHasServerApiKey(false);
        setTranscriptionEngine('local_whisper');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Switch active take automatically if the selected local-only take is absent on this device
  useEffect(() => {
    if (isCheckingLocalTakes) return;
    if (activeTakeId && !visibleAudioTakes.some((t) => t.id === activeTakeId)) {
      const nextTake = visibleAudioTakes[0] || null;
      setActiveTakeId(nextTake?.id || null);
      if (!nextTake) {
        setActiveAudioFile(null);
        setAudioUrl('');
        setDriveFileId('');
        setDriveFileName('');
      }
    }
  }, [activeTakeId, isCheckingLocalTakes, visibleAudioTakes]);

  // Resolve active take playback source (Memory cache -> IndexedDB -> Drive -> Direct URL)
  useEffect(() => {
    let cancelled = false;
    if (!activeTakeId || isCheckingLocalTakes) {
      return;
    }

    const activeTake = audioTakes.find((t) => t.id === activeTakeId);
    if (!activeTake) {
      return;
    }

    setDriveFileId(activeTake.driveFileId || '');
    setDriveFileName(activeTake.driveFileName || '');
    setIsPrivateDemo(activeTake.isPrivateDemo ?? true);

    const cached = takeMediaCacheRef.current.get(activeTake.id);
    if (cached?.objectUrl) {
      setAudioUrl(cached.objectUrl);
      if (cached.file) setActiveAudioFile(cached.file);
      return;
    }

    const resolveTakeSource = async () => {
      // 1. Offline IndexedDB blob
      if (activeTake.localBlobKey) {
        try {
          const stored = await IndexedDbStore.getAudioBlob(activeTake.localBlobKey);
          if (!cancelled && stored?.blob) {
            const file = new File([stored.blob], stored.fileName || `${activeTake.label}.webm`, {
              type: stored.mimeType || stored.blob.type || 'audio/webm'
            });
            const url = URL.createObjectURL(stored.blob);
            takeMediaCacheRef.current.set(activeTake.id, { file, objectUrl: url });
            setActiveAudioFile(file);
            setAudioUrl(url);
            return;
          }
        } catch (err) {
          console.warn('Error leyendo toma desde IndexedDB:', err);
        }
      }

      // 2. Google Drive fallback (when connected & online)
      if (activeTake.driveFileId && isGoogleDriveConnected && (typeof navigator === 'undefined' || navigator.onLine)) {
        try {
          const blob = await GoogleDriveService.fetchAudioBlob(activeTake.driveFileId);
          if (!cancelled) {
            const resolvedMime = blob.type || activeTake.mimeType || 'audio/mpeg';
            const fallbackExt = getAudioExtensionFromMimeOrUrl(resolvedMime, activeTake.driveFileName, 'mp3');
            const file = new File([blob], activeTake.driveFileName || `${activeTake.label}.${fallbackExt}`, {
              type: resolvedMime
            });
            const playable = await createPlayableAudioObjectUrl(file).catch(() => ({
              url: URL.createObjectURL(blob),
              convertedFromAiff: false
            }));
            if (cancelled) {
              URL.revokeObjectURL(playable.url);
              return;
            }
            takeMediaCacheRef.current.set(activeTake.id, { file, objectUrl: playable.url });
            setActiveAudioFile(file);
            setAudioUrl(playable.url);
            return;
          }
        } catch (err) {
          console.warn('No se pudo descargar la toma desde Drive:', err);
        }
      }

      // 3. Direct URL fallback
      if (!cancelled) {
        setActiveAudioFile(null);
        setAudioUrl(
          activeTake.audioUrl && isValidPlayableAudioUrl(activeTake.audioUrl) ? activeTake.audioUrl : ''
        );
      }
    };

    void resolveTakeSource();
    return () => {
      cancelled = true;
    };
  }, [activeTakeId, audioTakes, isCheckingLocalTakes, isGoogleDriveConnected]);

  // Upload a specific take to Google Drive
  const uploadTakeToDrive = useCallback(
    async (takeId: string, fileOverride?: File, takeLabelOverride?: string) => {
      if (!isGoogleDriveConnected) {
        setDriveFeedback({
          type: 'error',
          message: 'Conecta tu cuenta de Google Drive en "Autor" para subir la toma.'
        });
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setDriveFeedback({
          type: 'info',
          message: 'Estás sin conexión: la toma queda guardada localmente en IndexedDB y podrás subirla a Drive al volver a tener red.'
        });
        return;
      }

      const targetTake = audioTakes.find((t) => t.id === takeId);
      let fileToUpload = fileOverride || takeMediaCacheRef.current.get(takeId)?.file;

      if (!fileToUpload && targetTake?.localBlobKey) {
        const stored = await IndexedDbStore.getAudioBlob(targetTake.localBlobKey);
        if (stored?.blob) {
          fileToUpload = new File([stored.blob], stored.fileName || `${targetTake.label}.webm`, {
            type: stored.mimeType || stored.blob.type || 'audio/webm'
          });
        }
      }

      if (!fileToUpload) {
        setDriveFeedback({
          type: 'error',
          message: 'No se encontró el archivo local de esta toma para subirlo a Drive.'
        });
        return;
      }

      setUploadingTakeId(takeId);
      setDriveFeedback({
        type: 'info',
        message: `Guardando "${fileToUpload.name}" en tu Google Drive seguro...`
      });

      try {
        const songId = song?.id || id || slugifySongTitle(title) || draftStorageKeyRef.current;
        const cleanTitle = (title || fileToUpload.name.replace(/\.[^/.]+$/, '')).trim();
        const takeLabel = takeLabelOverride || targetTake?.label || 'Maqueta';
        const driveName = `Maqueta_${cleanTitle}_${takeLabel}_${fileToUpload.name}`;
        const uploaded = await GoogleDriveService.uploadAudioFile(fileToUpload, driveName, {
          songId,
          title: cleanTitle,
          takeLabel
        });

        setAudioTakes((prev) => {
          const next = prev.map((t) =>
            t.id === takeId
              ? {
                  ...t,
                  driveFileId: uploaded.id,
                  driveFileName: uploaded.name,
                  isPrivateDemo: true
                }
              : t
          );
          const synced = syncSongPrimaryAudioFields(next, primaryAudioTakeId);
          setDriveFileId(synced.driveFileId || uploaded.id);
          setDriveFileName(synced.driveFileName || uploaded.name);
          return next;
        });

        setDriveFeedback({
          type: 'success',
          message: `Toma "${takeLabel}" almacenada en Google Drive (${uploaded.name}).`
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Comprueba tu conexión.';
        setDriveFeedback({
          type: 'error',
          message: `Error al subir a Google Drive: ${message}`
        });
      } finally {
        setUploadingTakeId(null);
      }
    },
    [audioTakes, id, isGoogleDriveConnected, primaryAudioTakeId, song?.id, title]
  );

  const attachAudioFileAsTake = useCallback(
    async (
      file: File,
      options?: {
        label?: string;
        category?: AudioTakeCategory | string;
        durationSeconds?: number;
        skipMp3Inspection?: boolean;
      }
    ) => {
      if (!isSupportedAudioFile(file)) {
        setDriveFeedback({
          type: 'error',
          message: `Formato de audio no soportado. Formatos aceptados: ${SUPPORTED_AUDIO_SHORT_LABEL}.`
        });
        return;
      }

      const songId = song?.id || id || slugifySongTitle(title) || draftStorageKeyRef.current;
      const takeId = `take-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const localBlobKey = `take_${songId}_${takeId}`;
      const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]+/g, ' ').trim();
      const takeLabel = options?.label?.trim() || cleanName || `Toma ${audioTakes.length + 1}`;
      const takeCategory = options?.category || (audioTakes.length === 0 ? 'Demo' : 'Otra');
      const resolvedMime = resolveAudioMimeType(file);

      const playable = await createPlayableAudioObjectUrl(file).catch(() => ({
        url: URL.createObjectURL(file),
        convertedFromAiff: false
      }));
      const localUrl = playable.url;
      takeMediaCacheRef.current.set(takeId, { file, objectUrl: localUrl });

      try {
        await IndexedDbStore.putAudioBlob(localBlobKey, file, {
          mimeType: resolvedMime,
          fileName: file.name
        });
      } catch (dbErr) {
        console.warn('No se pudo persistir el audio en IndexedDB:', dbErr);
      }

      const newTake: AudioTake = {
        id: takeId,
        label: takeLabel,
        category: takeCategory,
        localBlobKey,
        isPrivateDemo: true,
        mimeType: resolvedMime || undefined,
        durationSeconds: options?.durationSeconds,
        createdAt: new Date().toISOString()
      };

      const nextPrimaryId = primaryAudioTakeId || takeId;
      setInMemoryTakeIds((prev) => {
        const next = new Set(prev);
        next.add(takeId);
        return next;
      });
      setAudioTakes((prev) => [...prev, newTake]);
      setPrimaryAudioTakeId(nextPrimaryId);
      setActiveTakeId(takeId);
      setActiveAudioFile(file);
      setAudioUrl(localUrl);
      setIsPlayingLocalAudio(false);
      setAudioCurrentTime(0);

      if (options?.durationSeconds && options.durationSeconds > 0) {
        recordProbedSongAudioDuration(songId, options.durationSeconds);
      } else {
        void getAudioDurationSeconds(file)
          .then((sec) => {
            if (sec > 0) {
              setAudioTakes((prev) =>
                prev.map((t) =>
                  t.id === takeId && (!t.durationSeconds || t.durationSeconds <= 0)
                    ? { ...t, durationSeconds: sec }
                    : t
                )
              );
              recordProbedSongAudioDuration(songId, sec);
            }
          })
          .catch(() => {
            // Playback element metadata can still fill duration later
          });
      }

      if (!options?.skipMp3Inspection) {
        try {
          const extracted = await extractMp3Metadata(file);
          if (extracted.hasAnyMetadata && extracted.detectedFieldsCount > 0) {
            setPendingMp3Metadata(extracted);
            setMp3MetadataFileName(file.name);
            setIsMp3MetadataModalOpen(true);
          } else if (!title.trim() && cleanName) {
            setTitle(cleanName);
          }
        } catch (metaErr) {
          console.warn('Error al leer metadatos MP3:', metaErr);
          if (!title.trim() && cleanName) {
            setTitle(cleanName);
          }
        }
      }

      if (isGoogleDriveConnected && (typeof navigator === 'undefined' || navigator.onLine)) {
        void uploadTakeToDrive(takeId, file, takeLabel);
      } else if (driveTokenStatus === 'expired') {
        setDriveFeedback({
          type: 'error',
          message: 'Toma guardada offline en navegador. Tu acceso a Google Drive ha caducado; renuévalo para respaldarla en la nube.'
        });
      } else {
        setDriveFeedback({
          type: 'info',
          message: `Toma "${takeLabel}" guardada localmente (IndexedDB) y lista para reproducir y analizar.`
        });
      }
    },
    [
      audioTakes.length,
      driveTokenStatus,
      id,
      isGoogleDriveConnected,
      primaryAudioTakeId,
      song?.id,
      title,
      uploadTakeToDrive
    ]
  );

  // Audio Upload Handler
  const handleAudioFileChosen = useCallback(
    async (file: File) => {
      await attachAudioFileAsTake(file);
    },
    [attachAudioFileAsTake]
  );

  // Quick Microphone Recorded Take Handler
  const handleRecordedTake = useCallback(
    (file: File, meta: QuickAudioRecorderMeta) => {
      void attachAudioFileAsTake(file, {
        label: meta.label,
        category: meta.category,
        durationSeconds: meta.durationSeconds,
        skipMp3Inspection: true
      });
    },
    [attachAudioFileAsTake]
  );

  const handleSelectTake = useCallback((takeId: string) => {
    if (localAudioRef.current) {
      localAudioRef.current.pause();
    }
    setIsPlayingLocalAudio(false);
    setAudioCurrentTime(0);
    setActiveTakeId(takeId);
  }, []);

  const handleSetPrimaryTake = useCallback((takeId: string) => {
    setPrimaryAudioTakeId(takeId);
    const chosen = audioTakes.find((t) => t.id === takeId);
    if (chosen) {
      setDriveFileId(chosen.driveFileId || '');
      setDriveFileName(chosen.driveFileName || '');
      setIsPrivateDemo(chosen.isPrivateDemo ?? true);
    }
  }, [audioTakes]);

  const handleUpdateTakeMeta = useCallback(
    (takeId: string, patch: { label?: string; category?: AudioTakeCategory | string }) => {
      setAudioTakes((prev) =>
        prev.map((t) => (t.id === takeId ? { ...t, ...patch } : t))
      );
    },
    []
  );

  const handleDeleteTake = useCallback(
    (takeId: string) => {
      const target = audioTakes.find((t) => t.id === takeId);
      if (!target) return;

      requestConfirm({
        title: 'Eliminar toma de audio',
        message: `¿Seguro que quieres quitar "${target.label}" de esta canción?`,
        confirmLabel: 'Eliminar toma',
        cancelLabel: 'Cancelar',
        variant: 'danger',
        onConfirm: () => {
          const cached = takeMediaCacheRef.current.get(takeId);
          if (cached?.objectUrl) {
            URL.revokeObjectURL(cached.objectUrl);
          }
          takeMediaCacheRef.current.delete(takeId);

          if (target.localBlobKey) {
            void IndexedDbStore.deleteAudioBlob(target.localBlobKey).catch(() => {});
          }

          const remaining = audioTakes.filter((t) => t.id !== takeId);
          const nextPrimary =
            primaryAudioTakeId === takeId ? remaining[0]?.id : primaryAudioTakeId;
          const nextPrimaryTake = nextPrimary
            ? remaining.find((t) => t.id === nextPrimary)
            : undefined;
          setAudioTakes(remaining);
          setPrimaryAudioTakeId(nextPrimary);
          setSavedAudioAnalysis((prev) => {
            if (!prev) return prev;
            if (remaining.length === 0) {
              return { ...prev, durationSeconds: undefined };
            }
            if (primaryAudioTakeId === takeId) {
              return { ...prev, durationSeconds: nextPrimaryTake?.durationSeconds };
            }
            return prev;
          });

          if (activeTakeId === takeId) {
            if (localAudioRef.current) {
              localAudioRef.current.pause();
            }
            setIsPlayingLocalAudio(false);
            setAudioCurrentTime(0);
            const nextActive = remaining[0]?.id || null;
            setActiveTakeId(nextActive);
            if (!nextActive) {
              setActiveAudioFile(null);
              setAudioUrl('');
              setDriveFileId('');
              setDriveFileName('');
            }
          }
        }
      });
    },
    [activeTakeId, audioTakes, primaryAudioTakeId, requestConfirm]
  );

  // Handle initialAudioFile if passed
  useEffect(() => {
    if (initialAudioFile && processedInitialAudioRef.current !== initialAudioFile) {
      processedInitialAudioRef.current = initialAudioFile;
      void handleAudioFileChosen(initialAudioFile);
      setActiveTab('audio-studio.dsp');
    }
  }, [initialAudioFile, handleAudioFileChosen]);

  // Close menus on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuBarRef.current && !menuBarRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Stop progression preview playback, abort pending transcription, revoke cached object URLs on unmount
  useEffect(() => {
    const cache = takeMediaCacheRef.current;
    return () => {
      cache.forEach((entry) => {
        if (entry.objectUrl) {
          try {
            URL.revokeObjectURL(entry.objectUrl);
          } catch {
            // ignore
          }
        }
      });
      cache.clear();
      progressionHandleRef.current?.stop();
      progressionHandleRef.current = null;
      if (feedbackTimeoutRef.current !== null) {
        window.clearTimeout(feedbackTimeoutRef.current);
        feedbackTimeoutRef.current = null;
      }
      if (transcriptionAbortRef.current) {
        transcriptionAbortRef.current.abort();
        transcriptionAbortRef.current = null;
      }
      if (!LyricsTranscriptionService.hasPendingRequests()) {
        LyricsTranscriptionService.dispose();
      }
      if (!LyricsGenerationService.hasPendingRequests()) {
        LyricsGenerationService.dispose();
      }
    };
  }, []);

  // Toast feedback helper
  const showFeedback = useCallback((msg: string) => {
    setFeedbackToast(msg);
    if (feedbackTimeoutRef.current !== null) {
      window.clearTimeout(feedbackTimeoutRef.current);
    }
    feedbackTimeoutRef.current = window.setTimeout(() => {
      setFeedbackToast(null);
      feedbackTimeoutRef.current = null;
    }, 3500);
  }, []);

  const handleToggleStandPreview = useCallback(() => {
    const next = !showStandPreview;
    setShowStandPreview(next);
    showFeedback(next ? 'Vista de atril activada' : 'Vista de atril oculta');
  }, [showStandPreview, showFeedback]);

  const liveFileSlug = useMemo(() => {
    if (song?.id) return song.id;
    if (!title.trim()) return 'nueva-cancion';
    return buildUniqueSlugForSong(title, existingSongs);
  }, [song?.id, title, existingSongs]);

  const liveDuplicateSong = useMemo(() => {
    if (song || !title.trim()) return undefined;
    return findDuplicateSongByTitle(title, existingSongs);
  }, [song, title, existingSongs]);

  const finalizeSaveSong = useCallback(
    async (songToSave: Song, options?: { skipNavigate?: boolean }): Promise<boolean> => {
      // 1. Persist song (and album link if any) locally FIRST so updatedAt, snapshot,
      //    and albums.json exactly match what gets pushed to GitHub.
      let persistedSong = songToSave;
      let latestSongs = existingSongs;
      let latestAlbums = albums;
      const previousSongSnapshot = song || existingSongs.find((s) => s.id === songToSave.id);

      if (isAuthor) {
        try {
          latestSongs = StorageService.upsertSong(songToSave, { preserveUpdatedAt: true });
          persistedSong = latestSongs.find((s) => s.id === songToSave.id) || songToSave;

          const currentAlbums = StorageService.getAlbums();
          const albumSync = syncAlbumsWithSavedSong(
            currentAlbums,
            persistedSong,
            previousSongSnapshot
          );
          if (albumSync.changed) {
            for (const changedAlbum of albumSync.changedAlbums) {
              latestAlbums = StorageService.upsertAlbum(changedAlbum);
            }
          } else {
            latestAlbums = currentAlbums;
          }

          await StorageService.flush();
        } catch (storageErr) {
          console.warn('Local persistence warning before push:', storageErr);
        }
      }

      let pushResult: PushResult | undefined = undefined;
      const canPush =
        pushToGitHub &&
        GitHubSyncService.isAutoCommitEnabled() &&
        (isAuthenticated || Boolean(token?.trim()) || (isServerCookieAuthActive() && isRuntimeAuthorVerified()));

      if (canPush) {
        setIsPushing(true);
        try {
          const config = GitHubSyncService.getRemoteConfig(user?.login);
          const defaultCommitMsg = song
            ? `feat: actualizar ${persistedSong.title}`
            : `feat: añadir ${persistedSong.title}`;
          pushResult = await GitHubSyncService.pushSongFile(
            persistedSong,
            commitMessage || defaultCommitMsg,
            token,
            config,
            {
              songs: latestSongs,
              albums: latestAlbums
            }
          );
          await StorageService.flush();
        } catch (err) {
          console.warn('Push warning:', err);
        } finally {
          setIsPushing(false);
        }
      }

      onSave(persistedSong, pushResult);
      dirtyBypassRef.current = true;
      if (!options?.skipNavigate) {
        if (
          canGoBack &&
          previousRoute?.name === 'song-detail' &&
          previousRoute.songId === persistedSong.id
        ) {
          goBack({ name: 'song-detail', songId: persistedSong.id });
        } else {
          navigate({ name: 'song-detail', songId: persistedSong.id }, { replace: true });
        }
      }
      return true;
    },
    [pushToGitHub, isAuthor, isAuthenticated, token, user, song, existingSongs, albums, commitMessage, onSave, navigate, goBack, canGoBack, previousRoute]
  );

  const currentSignature = useMemo(
    () =>
      buildSongEditorSignature({
        editorMode,
        rawMarkdown,
        title,
        status,
        selectedAlbumId,
        trackNumber,
        year,
        month,
        genre,
        key,
        tempo,
        timeSignature,
        tuning,
        duration,
        spotifyUrl,
        appleMusicUrl,
        youtubeUrl,
        soundcloudUrl,
        audioUrl,
        driveFileId,
        driveFileName,
        isPrivateDemo,
        primaryAudioTakeId,
        audioTakesCount: audioTakes.length,
        notes,
        tags,
        lyrics,
        lrc,
        savedAudioAnalysisAt: savedAudioAnalysis?.analyzedAt || ''
      }),
    [
      editorMode,
      rawMarkdown,
      title,
      status,
      selectedAlbumId,
      trackNumber,
      year,
      month,
      genre,
      key,
      tempo,
      timeSignature,
      tuning,
      duration,
      spotifyUrl,
      appleMusicUrl,
      youtubeUrl,
      soundcloudUrl,
      audioUrl,
      driveFileId,
      driveFileName,
      isPrivateDemo,
      primaryAudioTakeId,
      audioTakes.length,
      notes,
      tags,
      lyrics,
      lrc,
      savedAudioAnalysis?.analyzedAt
    ]
  );

  const isDirty = Boolean(baselineSignature && currentSignature !== baselineSignature);

  const saveDraftRef = useRef<() => Promise<boolean>>(async () => false);

  useEffect(() => {
    if (!isAuthor) return;
    return registerNavigationGuard(
      'song-editor',
      () => !dirtyBypassRef.current && isDirty,
      {
        onSaveAndContinue: () => saveDraftRef.current()
      }
    );
  }, [isAuthor, isDirty, registerNavigationGuard]);

  const editorSyncStatusText = useMemo(() => {
    if (!song) return 'Nuevo borrador local';
    if (isAuthenticated || token) return 'Guardado localmente';
    return 'Guardado en navegador';
  }, [song, isAuthenticated, token]);

  // Save / Submit
  const saveSongDraft = useCallback(
    async (options?: { skipNavigate?: boolean; overrideStatus?: SongStatus }): Promise<boolean> => {
      if (isPushing || !isAuthor) return false;
      setValidationError(null);

      let songToSave: Song;

      if (editorMode === 'markdown') {
        try {
          const parsed = markdownToSong(rawMarkdown, id || undefined);
          if (!parsed.title.trim() || parsed.title.trim() === 'Sin título') {
            setValidationError('La canción debe tener un título válido en el frontmatter.');
            return false;
          }
          const syncedAudio = syncSongPrimaryAudioFields(audioTakes, primaryAudioTakeId);
          const resolvedId = song?.id || buildUniqueSlugForSong(parsed.title, existingSongs);
          const previousSpotifyUrl = (song?.spotifyUrl || '').trim();
          const nextSpotifyUrl = (parsed.spotifyUrl || '').trim();
          const previousSoundcloudUrl = (song?.soundcloudUrl || '').trim();
          const nextSoundcloudUrl = (parsed.soundcloudUrl || '').trim();
          songToSave = {
            ...parsed,
            id: resolvedId,
            status: options?.overrideStatus ?? parsed.status,
            albumId: selectedAlbumId || undefined,
            trackNumber: typeof trackNumber === 'number' ? trackNumber : undefined,
            spotifyDuration:
              parsed.spotifyDuration ??
              (previousSpotifyUrl === nextSpotifyUrl ? song?.spotifyDuration : undefined),
            soundcloudDuration:
              parsed.soundcloudDuration ??
              (previousSoundcloudUrl === nextSoundcloudUrl ? song?.soundcloudDuration : undefined),
            audioUrl: syncedAudio.audioUrl || parsed.audioUrl || undefined,
            driveFileId: syncedAudio.driveFileId || driveFileId || parsed.driveFileId || undefined,
            driveFileName: syncedAudio.driveFileName || driveFileName || parsed.driveFileName || undefined,
            isPrivateDemo: syncedAudio.isPrivateDemo ?? isPrivateDemo ?? parsed.isPrivateDemo ?? true,
            audioTakes: syncedAudio.audioTakes || parsed.audioTakes,
            primaryAudioTakeId: syncedAudio.primaryAudioTakeId || parsed.primaryAudioTakeId,
            audioAnalysis: parsed.audioAnalysis || savedAudioAnalysis || undefined,
            takeSyncMap:
              parsed.takeSyncMap ||
              (Object.keys(takeSyncMap).length > 0 ? takeSyncMap : undefined),
            chordVoicings: parsed.chordVoicings || song?.chordVoicings || undefined,
            updatedAt: new Date().toISOString()
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Error desconocido';
          setValidationError(`Error en formato Markdown: ${message}`);
          return false;
        }
      } else {
        if (!title.trim()) {
          setValidationError('Por favor ingresa un título para la canción.');
          setActiveTab('metadata.json');
          return false;
        }

        const songId = song?.id || buildUniqueSlugForSong(title.trim(), existingSongs);
        const chosenAlbum = albums.find((a) => a.id === selectedAlbumId);
        const syncedAudio = syncSongPrimaryAudioFields(audioTakes, primaryAudioTakeId);
        const rawFallbackAudioUrl = audioUrl.trim();
        const safeFallbackAudioUrl =
          rawFallbackAudioUrl && !rawFallbackAudioUrl.startsWith('blob:') ? rawFallbackAudioUrl : undefined;

        songToSave = {
          id: songId,
          title: title.trim(),
          status: options?.overrideStatus ?? status,
          albumId: selectedAlbumId || undefined,
          albumTitle: chosenAlbum?.title || undefined,
          trackNumber: typeof trackNumber === 'number' && !isNaN(trackNumber) ? trackNumber : undefined,
          year: year || new Date().getFullYear(),
          month: normalizeMonth(month),
          genre: genre.trim() || 'Canción de Autor',
          key: key.trim() || 'Am',
          tempo: tempo ? parseInt(tempo, 10) : undefined,
          timeSignature: timeSignature.trim() || '4/4',
          tuning: tuning.trim() || 'Estándar (EADGBE)',
          duration: duration.trim() || undefined,
          spotifyDuration:
            (song?.spotifyUrl || '').trim() === spotifyUrl.trim()
              ? song?.spotifyDuration
              : undefined,
          soundcloudDuration:
            (song?.soundcloudUrl || '').trim() === soundcloudUrl.trim()
              ? song?.soundcloudDuration
              : undefined,
          spotifyUrl: spotifyUrl.trim() || undefined,
          appleMusicUrl: appleMusicUrl.trim() || undefined,
          youtubeUrl: youtubeUrl.trim() || undefined,
          soundcloudUrl: soundcloudUrl.trim() || undefined,
          audioUrl: syncedAudio.audioUrl || safeFallbackAudioUrl,
          driveFileId: syncedAudio.driveFileId || driveFileId.trim() || undefined,
          driveFileName: syncedAudio.driveFileName || driveFileName.trim() || undefined,
          isPrivateDemo: syncedAudio.isPrivateDemo ?? isPrivateDemo,
          audioTakes: syncedAudio.audioTakes,
          primaryAudioTakeId: syncedAudio.primaryAudioTakeId,
          notes: notes.trim() || undefined,
          tags: tags.length > 0 ? tags : undefined,
          lyrics: lyrics.trim(),
          lrc: lrc.trim() || undefined,
          audioAnalysis: savedAudioAnalysis || undefined,
          takeSyncMap: Object.keys(takeSyncMap).length > 0 ? takeSyncMap : undefined,
          chordVoicings: song?.chordVoicings || undefined,
          createdAt: song?.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
      }

      if (!song) {
        const duplicateSong = findDuplicateSongByTitle(songToSave.title, existingSongs);
        if (duplicateSong) {
          setPendingDuplicateSave({
            attemptedTitle: songToSave.title,
            conflictingSong: duplicateSong,
            draftSong: songToSave
          });
          return false;
        }
      }

      return await finalizeSaveSong(songToSave, options);
    },
    [
      isPushing,
      isAuthor,
      editorMode,
      rawMarkdown,
      id,
      existingSongs,
      selectedAlbumId,
      trackNumber,
      audioTakes,
      primaryAudioTakeId,
      driveFileId,
      driveFileName,
      isPrivateDemo,
      savedAudioAnalysis,
      title,
      song,
      albums,
      status,
      year,
      month,
      genre,
      key,
      tempo,
      timeSignature,
      tuning,
      duration,
      spotifyUrl,
      appleMusicUrl,
      youtubeUrl,
      soundcloudUrl,
      audioUrl,
      notes,
      tags,
      lyrics,
      lrc,
      finalizeSaveSong
    ]
  );

  saveDraftRef.current = () => saveSongDraft({ skipNavigate: true });

  const handleSubmit = useCallback(
    async (e?: React.FormEvent, overrideStatus?: SongStatus) => {
      if (e) e.preventDefault();
      if (overrideStatus) {
        setStatus(overrideStatus);
      }
      await saveSongDraft(overrideStatus ? { overrideStatus } : undefined);
    },
    [saveSongDraft]
  );

  const handleKeepDuplicateWithDiscriminator = useCallback(
    async (resolvedTitle: string, resolvedSlug: string) => {
      if (!pendingDuplicateSave) return;
      const resolvedSong: Song = {
        ...pendingDuplicateSave.draftSong,
        id: resolvedSlug,
        title: resolvedTitle,
        updatedAt: new Date().toISOString()
      };
      setTitle(resolvedTitle);
      setId(resolvedSlug);
      if (editorMode === 'markdown') {
        setRawMarkdown(songToMarkdown(resolvedSong));
      }
      setPendingDuplicateSave(null);
      await finalizeSaveSong(resolvedSong);
    },
    [pendingDuplicateSave, editorMode, finalizeSaveSong]
  );

  const handleDiscardDuplicateCreation = useCallback(() => {
    if (!song) {
      audioTakes.forEach((take) => {
        if (take.localBlobKey) {
          void IndexedDbStore.deleteAudioBlob(take.localBlobKey).catch(() => {});
        }
      });
    }
    setPendingDuplicateSave(null);
    goBack({ name: 'catalog' });
  }, [song, audioTakes, goBack]);

  // Register Escape priorities for editor modal & dropdown overlay
  useEffect(() => {
    if (!isAuthor) return;

    register('song-editor-shortcuts-escape', {
      key: 'Escape',
      priority: SHORTCUT_PRIORITY.MODAL,
      allowInEditable: true,
      description: 'Cerrar ayuda de atajos del editor',
      when: () => isShortcutsModalOpen,
      callback: () => {
        setIsShortcutsModalOpen(false);
        return true;
      }
    });

    register('song-editor-menu-escape', {
      key: 'Escape',
      priority: SHORTCUT_PRIORITY.OVERLAY,
      allowInEditable: true,
      description: 'Cerrar menú del editor',
      when: () =>
        openMenu !== null &&
        !hasActiveModalDialog() &&
        !isSyncAssistantOpen &&
        !isMp3MetadataModalOpen &&
        !isTunerOpen,
      callback: () => {
        setOpenMenu(null);
        return true;
      }
    });

    return () => {
      unregister('song-editor-shortcuts-escape');
      unregister('song-editor-menu-escape');
    };
  }, [
    isAuthor,
    register,
    unregister,
    isShortcutsModalOpen,
    openMenu,
    isSyncAssistantOpen,
    isMp3MetadataModalOpen,
    isTunerOpen
  ]);

  // Editor Keyboard Shortcuts (Ctrl+S, Ctrl+B) with explicit dependency array
  useEffect(() => {
    if (!isAuthor) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (e.shiftKey) {
          void handleSubmit(undefined, 'published');
        } else {
          void handleSubmit();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        handleToggleStandPreview();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAuthor, handleSubmit, handleToggleStandPreview]);

  // Dynamic Harmonic Palette & Contextual Next-Chord Suggestions
  const harmonicPalette = useMemo(
    () => buildHarmonicPalette(key, musicalMode === 'auto' ? undefined : musicalMode),
    [key, musicalMode]
  );

  const activeCategoryChords = useMemo<HarmonicChordEntry[]>(() => {
    switch (chordPaletteTab) {
      case 'seventh':
        return harmonicPalette.diatonicSevenths;
      case 'secondary_dominant':
        return harmonicPalette.secondaryDominants;
      case 'modal_interchange':
        return harmonicPalette.modalInterchange;
      case 'diatonic':
      default:
        return harmonicPalette.diatonicTriads;
    }
  }, [harmonicPalette, chordPaletteTab]);

  const lastChordBeforeCursor = useMemo(
    () => findLastChordBeforeCursor(lyrics, cursorOffset || lyrics.length),
    [lyrics, cursorOffset]
  );

  const contextualNextChords = useMemo(
    () => suggestNextChords(lastChordBeforeCursor, key, musicalMode === 'auto' ? undefined : musicalMode),
    [lastChordBeforeCursor, key, musicalMode]
  );

  const tapSyncVerses = useMemo<EditorVerseLine[]>(
    () => parseEditorVerseLines(lyrics, lrc),
    [lyrics, lrc]
  );

  useEffect(() => {
    setActiveTapVerseIndex((prev) => {
      if (tapSyncVerses.length === 0) return 0;
      return Math.max(0, Math.min(prev, tapSyncVerses.length - 1));
    });
  }, [tapSyncVerses.length]);

  const activeTapVerse = tapSyncVerses[activeTapVerseIndex] || null;

  const suggestedChordsAtPlayhead = useMemo(
    () =>
      getSuggestedChordsForTime({
        timeSeconds: audioCurrentTime,
        detectedChords: savedAudioAnalysis?.chords || detectedChords,
        keySignature: key,
        musicalMode: musicalMode === 'auto' ? undefined : musicalMode,
        lastChord: activeTapVerse?.chords[activeTapVerse.chords.length - 1] || lastChordBeforeCursor,
        maxOptions: 6
      }),
    [
      audioCurrentTime,
      savedAudioAnalysis?.chords,
      detectedChords,
      key,
      musicalMode,
      activeTapVerse,
      lastChordBeforeCursor
    ]
  );

  const completeness = useMemo(
    () =>
      calculateSongCompleteness({
        title,
        lyrics,
        key,
        tempo,
        audioUrl,
        driveFileId,
        spotifyUrl,
        youtubeUrl,
        soundcloudUrl,
        lrc,
        status
      }),
    [title, lyrics, key, tempo, audioUrl, driveFileId, spotifyUrl, youtubeUrl, soundcloudUrl, lrc, status]
  );

  const updateCursorPosition = () => {
    const textarea = lyricsTextareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    setCursorOffset(start);
    const linesBefore = textarea.value.substring(0, start).split('\n');
    setCursorPos({ line: linesBefore.length, col: linesBefore[linesBefore.length - 1].length + 1 });
  };

  const handleTapTempo = () => {
    const res = tapTrackerRef.current.tap();
    setTapCount(res.tapCount);
    if (res.bpm !== null) {
      setTempo(String(res.bpm));
      showFeedback(`Tempo marcado: ${res.bpm} BPM`);
    }
  };

  const handleInsertChordAtCursor = (chordName: string) => {
    const textarea = lyricsTextareaRef.current;
    const chordTag = `[${chordName}]`;

    if (!textarea) {
      setLyrics((prev) => prev + ` ${chordTag}`);
      showFeedback(`Acorde ${chordTag} añadido`);
      return;
    }

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const current = lyrics;
    let nextText = '';
    let newCursorPos = start + chordTag.length;

    if (start === end) {
      nextText = current.substring(0, start) + chordTag + current.substring(end);
    } else {
      const selected = current.substring(start, end);
      nextText = current.substring(0, start) + chordTag + selected + current.substring(end);
      newCursorPos = start + chordTag.length + selected.length;
    }

    const prevScrollTop = textarea.scrollTop;
    setLyrics(nextText);
    showFeedback(`Acorde ${chordTag} insertado`);

    setTimeout(() => {
      textarea.scrollTop = prevScrollTop;
      textarea.setSelectionRange(newCursorPos, newCursorPos);
      textarea.focus();
      updateCursorPosition();
    }, 0);
  };

  const handleAddCustomChord = () => {
    const clean = customChordInput.trim();
    if (clean) {
      handleInsertChordAtCursor(clean);
      setCustomChordInput('');
    }
  };

  const handleInsertSection = (sectionName: string) => {
    const textarea = lyricsTextareaRef.current;

    if (!textarea) {
      const trimmed = lyrics.trimEnd();
      const block = trimmed ? `\n\n## ${sectionName}\n` : `## ${sectionName}\n`;
      setLyrics(trimmed + block);
      showFeedback(`Sección ${sectionName} añadida`);
      return;
    }

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const prevScrollTop = textarea.scrollTop;
    const { text: nextText, cursorOffset: nextCursorPos } = insertSectionHeaderAtCursor(
      lyrics,
      sectionName,
      start,
      end
    );

    setLyrics(nextText);
    showFeedback(`Sección ${sectionName} insertada`);

    setTimeout(() => {
      textarea.scrollTop = prevScrollTop;
      textarea.setSelectionRange(nextCursorPos, nextCursorPos);
      textarea.focus();
      updateCursorPosition();
    }, 0);
  };

  const handleInsertCue = (cueText: string, mode: 'inline' | 'block' | 'box') => {
    const textarea = lyricsTextareaRef.current;

    if (!textarea) {
      const result = insertCueAtCursor(lyrics, cueText, mode, lyrics.length, lyrics.length);
      setLyrics(result.text);
      showFeedback(mode === 'inline' ? `Nota [*${cueText}] añadida` : `Indicación "${cueText}" añadida`);
      return;
    }

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const prevScrollTop = textarea.scrollTop;
    const { text: nextText, cursorOffset: nextCursorPos } = insertCueAtCursor(
      lyrics,
      cueText,
      mode,
      start,
      end
    );

    setLyrics(nextText);
    showFeedback(mode === 'inline' ? `Nota [*${cueText}] insertada` : `Indicación "${cueText}" insertada`);

    setTimeout(() => {
      textarea.scrollTop = prevScrollTop;
      textarea.setSelectionRange(nextCursorPos, nextCursorPos);
      textarea.focus();
      updateCursorPosition();
    }, 0);
  };

  const handleInsertTab = (snippet: string, target?: TabInsertionTarget) => {
    const cleanSnippet = snippet.trim();
    if (!cleanSnippet) return;

    const textarea = lyricsTextareaRef.current;
    const effectiveTarget: TabInsertionTarget = target || {
      kind: textarea ? 'cursor' : 'song_end'
    };

    if (effectiveTarget.kind !== 'cursor' || !textarea) {
      const activeCursor = textarea ? textarea.selectionStart : cursorOffset;
      setLyrics((prev) => applyTabInsertion(prev, cleanSnippet, effectiveTarget, activeCursor).nextLyrics);
      showFeedback('Punteo / tablatura insertado en la ubicación elegida');
      return;
    }

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const prevScrollTop = textarea.scrollTop;
    const baseLyrics =
      start !== end ? lyrics.slice(0, start) + lyrics.slice(end) : lyrics;
    const { nextLyrics, cursorPosition } = applyTabInsertion(
      baseLyrics,
      cleanSnippet,
      { kind: 'cursor' },
      start
    );

    setLyrics(nextLyrics);
    showFeedback('Punteo / tablatura insertado en la letra');

    setTimeout(() => {
      textarea.scrollTop = prevScrollTop;
      textarea.setSelectionRange(cursorPosition, cursorPosition);
      textarea.focus();
      updateCursorPosition();
    }, 0);
  };

  const handleApplyTemplate = (templateKey: string) => {
    const tpl = SONGWRITING_TEMPLATES.find((t) => t.id === templateKey);
    if (!tpl) return;
    const applyTemplate = () => {
      if (lyrics.trim()) {
        setLyricsUndoHistory(lyrics);
      }
      setLyrics(tpl.lyrics);
      if (tpl.key) setKey(tpl.key);
      if (tpl.tempo) setTempo(tpl.tempo.toString());
      if (tpl.timeSignature) setTimeSignature(tpl.timeSignature);
      showFeedback(`Plantilla "${tpl.title}" aplicada`);
    };

    if (lyrics.trim()) {
      requestConfirm({
        title: 'Aplicar plantilla',
        message: `¿Reemplazar la letra actual por la plantilla "${tpl.title}"?`,
        confirmLabel: 'Reemplazar letra',
        cancelLabel: 'Cancelar',
        variant: 'warning',
        onConfirm: applyTemplate
      });
      return;
    }

    applyTemplate();
  };

  const handleApplyGeneratedLyrics = (
    generatedLyrics: string,
    mode: 'replace' | 'append',
    options?: { suggestedTitle?: string; engineLabel?: string }
  ) => {
    if (lyrics.trim()) {
      setLyricsUndoHistory(lyrics);
    }
    if (mode === 'append' && lyrics.trim()) {
      setLyrics(`${lyrics.trimEnd()}\n\n${generatedLyrics.trim()}`);
    } else {
      setLyrics(generatedLyrics.trim());
    }
    if (options?.suggestedTitle && !title.trim()) {
      setTitle(options.suggestedTitle);
    }
    setActiveTab('lyrics.md');
    showFeedback(
      `${mode === 'append' ? 'Letra añadida' : 'Letra generada'} con ${options?.engineLabel || 'motor local'}`
    );
  };

  const handleTransposeLyrics = (delta: number) => {
    const nextKey = transposeChord(key || 'Am', delta, accidentalPreference);
    setKey(nextKey);
    setLyrics(transposeLyrics(lyrics, delta, accidentalPreference, tuning));
    showFeedback(`Tono transmutado a ${nextKey} (${delta > 0 ? `+${delta}` : delta} semitono)`);
  };

  const handleToggleAccidentals = () => {
    const nextPref: AccidentalPreference = accidentalPreference === 'sharps' ? 'flats' : 'sharps';
    setAccidentalPreference(nextPref);
    setLyrics(respellLyrics(lyrics, nextPref));
    setKey(respellChord(key || 'Am', nextPref));
    showFeedback(`Notación cambiada a ${nextPref === 'sharps' ? 'Sostenidos (#)' : 'Bemoles (b)'}`);
  };

  const handleStripChords = () => {
    if (!lyrics.trim()) return;
    setLyricsUndoHistory(lyrics);
    setLyrics(stripChordsFromText(lyrics));
    showFeedback('Acordes entre corchetes eliminados');
  };

  const handleExportCurrentPdf = () => {
    const songSnapshot: Song = {
      id: liveFileSlug,
      title: title || 'Sin título',
      status,
      albumId: selectedAlbumId || undefined,
      genre: genre || 'Canción de Autor',
      key,
      tempo: tempo ? parseInt(tempo, 10) : undefined,
      timeSignature,
      tuning,
      lyrics,
      notes: notes || undefined,
      year,
      month: normalizeMonth(month),
      createdAt: song?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    void exportSongToPdf(songSnapshot, {
      showChords: true,
      chordPosition: 'above',
      accidentalPreference
    });
    showFeedback('Generando PDF de atril para imprimir...');
  };

  const poeticAnalysis = useMemo(
    () => (showPoeticAnalysis ? analyzePoeticMetrics(lyrics) : null),
    [lyrics, showPoeticAnalysis]
  );

  const sectionProgressions = useMemo(() => extractSectionProgressions(lyrics), [lyrics]);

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

    const parsedTempo = parseInt(tempo, 10);
    setPlayingProgressionId(progId);
    progressionHandleRef.current = playChordProgression(chords, {
      tempo: Number.isFinite(parsedTempo) && parsedTempo > 0 ? parsedTempo : 96,
      timeSignature: timeSignature || '4/4',
      instrument: 'guitar',
      tuning,
      onChordChange: (idx) => setActiveProgressionStep({ id: progId, index: idx }),
      onEnded: () => {
        setPlayingProgressionId(null);
        setActiveProgressionStep(null);
        progressionHandleRef.current = null;
      }
    });
  };

  const handleExportCurrentMidi = () => {
    const parsedTempo = parseInt(tempo, 10);
    const effectiveTempo = Number.isFinite(parsedTempo) && parsedTempo > 0 ? parsedTempo : 96;
    const events = buildTimedChordEventsFromSong(
      { lyrics, tempo: effectiveTempo, timeSignature },
      { tempoOverride: effectiveTempo, timeSignatureOverride: timeSignature }
    );
    if (events.length === 0) {
      showFeedback('Añade al menos un acorde [Am] para exportar a MIDI');
      return;
    }
    const midiBytes = exportChordsToMidiBytes(events, {
      title: title || 'Composicion',
      tempo: effectiveTempo,
      timeSignature: timeSignature || '4/4',
      instrument: 'guitar',
      tuning
    });
    downloadMidiFile(midiBytes, `${liveFileSlug || 'cancion'}_progresion.mid`);
    showFeedback('Archivo MIDI (.mid) descargado');
  };

  const handleExportCurrentChordPro = () => {
    const songSnapshot: Song = {
      id: liveFileSlug,
      title: title || 'Sin título',
      status,
      albumId: selectedAlbumId || undefined,
      genre: genre || 'Canción de Autor',
      key,
      tempo: tempo ? parseInt(tempo, 10) : undefined,
      timeSignature,
      tuning,
      lyrics,
      notes: notes || undefined,
      year,
      month: normalizeMonth(month),
      createdAt: song?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    downloadChordProFile(songSnapshot, { accidentalPreference });
    showFeedback('Archivo ChordPro (.cho) descargado');
  };

  const handleImportChordProFile = async (file: File) => {
    try {
      const content = await file.text();
      const fallbackTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
      const parsed = chordProToSong(content, fallbackTitle);

      if (lyrics.trim() && !lyrics.includes('Escribe aquí el primer verso')) {
        setLyricsUndoHistory(lyrics);
      }

      setTitle(parsed.title || fallbackTitle);
      setLyrics(parsed.lyrics);
      if (parsed.key) setKey(parsed.key);
      if (parsed.tempo) setTempo(String(parsed.tempo));
      if (parsed.timeSignature) setTimeSignature(parsed.timeSignature);
      if (parsed.tuning) setTuning(parsed.tuning);
      if (parsed.genre) setGenre(parsed.genre);
      if (parsed.year) setYear(parsed.year);
      if (parsed.month !== undefined) setMonth(parsed.month);
      if (parsed.notes) {
        setNotes((prev) => (prev ? `${prev}\n${parsed.notes}` : parsed.notes || ''));
      }
      setEditorMode('studio');
      setActiveTab('lyrics.md');
      showFeedback(`ChordPro "${parsed.title}" importado al editor`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'formato inválido';
      showFeedback(`No se pudo importar el archivo ChordPro: ${message}`);
    }
  };

  const handleApplyMp3Fields = (selectedFields: Partial<Record<Mp3FieldKey, string | number>>) => {
    const updatedNames: string[] = [];

    if (selectedFields.title !== undefined) {
      setTitle(String(selectedFields.title));
      updatedNames.push('Título');
    }
    if (selectedFields.lyrics !== undefined) {
      setLyricsUndoHistory(lyrics);
      setLyrics(String(selectedFields.lyrics));
      updatedNames.push('Letra');
    }
    if (selectedFields.lrc !== undefined) {
      setLrc(String(selectedFields.lrc));
      updatedNames.push('Letra sincronizada');
    }
    if (selectedFields.key !== undefined) {
      setKey(String(selectedFields.key));
      updatedNames.push('Tono');
    }
    if (selectedFields.tempo !== undefined) {
      setTempo(String(selectedFields.tempo));
      updatedNames.push('Tempo');
    }
    if (selectedFields.year !== undefined) {
      setYear(Number(selectedFields.year));
      updatedNames.push('Año');
    }
    if (selectedFields.month !== undefined) {
      setMonth(normalizeMonth(selectedFields.month));
      updatedNames.push('Mes');
    }
    if (selectedFields.genre !== undefined) {
      setGenre(String(selectedFields.genre));
      updatedNames.push('Género');
    }
    if (selectedFields.notes !== undefined) {
      setNotes(String(selectedFields.notes));
      updatedNames.push('Notas');
    }
    if (selectedFields.timeSignature !== undefined) {
      setTimeSignature(String(selectedFields.timeSignature));
      updatedNames.push('Compás');
    }
    if (selectedFields.tuning !== undefined) {
      setTuning(String(selectedFields.tuning));
      updatedNames.push('Afinación');
    }
    if (selectedFields.albumTitle !== undefined) {
      const albumStr = String(selectedFields.albumTitle);
      const matched = albums.find((a) => a.title.toLowerCase() === albumStr.toLowerCase());
      if (matched) {
        setSelectedAlbumId(matched.id);
        updatedNames.push('Álbum');
      } else {
        setNotes((prev) => (prev ? `${prev}\nÁlbum original: ${albumStr}` : `Álbum original: ${albumStr}`));
        updatedNames.push('Álbum (en notas)');
      }
    }

    if (updatedNames.length > 0) {
      const msg = `¡Metadatos del MP3 actualizados! Se han sobreescrito ${updatedNames.length} campos: ${updatedNames.join(', ')}`;
      setAudioAnalysisNotice(msg);
      showFeedback(msg);
      setTimeout(() => setAudioAnalysisNotice(null), 6000);
    }
  };

  const handleApplyAudioDetection = (data: {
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
  }) => {
    if (data.tempo) setTempo(data.tempo.toString());
    if (data.key) setKey(data.key);
    if (data.timeSignature) setTimeSignature(data.timeSignature);
    if (data.tuning) setTuning(data.tuning);
    if (data.audioUrl) setAudioUrl(data.audioUrl);
    if (data.chords && data.chords.length > 0) {
      setDetectedChords(data.chords);
    }
    if (data.audioAnalysis) {
      const targetTakeId = data.audioAnalysis.sourceTakeId || activeTakeId || primaryAudioTakeId || audioTakes[0]?.id;
      const effectivePrimaryId = primaryAudioTakeId || audioTakes[0]?.id;
      const isPrimary = !targetTakeId || !effectivePrimaryId || targetTakeId === effectivePrimaryId;

      if (isPrimary) {
        setSavedAudioAnalysis(data.audioAnalysis);
      }
      if (targetTakeId) {
        setTakeSyncMap((prev) =>
          upsertTakeSyncEntry(prev, targetTakeId, {
            audioAnalysis: data.audioAnalysis,
            ...(data.audioAnalysis?.leadingSilenceSec !== undefined
              ? { leadingSilenceSec: data.audioAnalysis.leadingSilenceSec }
              : {})
          })
        );
        if (data.audioAnalysis.leadingSilenceSec !== undefined) {
          setAudioTakes((prev) =>
            prev.map((t) =>
              t.id === targetTakeId
                ? { ...t, leadingSilenceSec: data.audioAnalysis!.leadingSilenceSec }
                : t
            )
          );
        }
      }
    }
    if (data.chordProgression && !notes) {
      setNotes(`Progresión armónica detectada: ${data.chordProgression}`);
    }
    if (data.suggestedLyricsChords && (!lyrics || lyrics.includes('Escribe aquí el primer verso'))) {
      setLyricsUndoHistory(lyrics);
      setLyrics(data.suggestedLyricsChords);
    }

    setAudioAnalysisNotice(
      `¡Detección acústica aplicada! Tono: ${data.key} · Tempo: ${data.tempo} BPM · Compás: ${data.timeSignature}`
    );
    showFeedback(`Tono ${data.key} y ${data.tempo} BPM aplicados a la canción`);
    setTimeout(() => setAudioAnalysisNotice(null), 5000);
  };

  const handleInsertDetectedChords = (
    chordsOverride?: ChordSegment[],
    sectionsOverride?: MusicalSection[]
  ) => {
    const list = chordsOverride || savedAudioAnalysis?.chords || detectedChords;
    if (!list || list.length === 0) {
      showFeedback('No hay acordes detectados disponibles');
      return;
    }

    setLyricsUndoHistory(lyrics);

    const updated = insertChordsIntoSyllables(lyrics, list, {
      lrcText: lrc || undefined,
      audioDuration: audioDuration || savedAudioAnalysis?.durationSeconds,
      tempo: tempo ? parseInt(tempo, 10) : savedAudioAnalysis?.tempo || 96,
      tempoOffset: savedAudioAnalysis?.tempoOffset,
      timeSignature: timeSignature || savedAudioAnalysis?.timeSignature,
      beats: savedAudioAnalysis?.beats,
      downbeats: savedAudioAnalysis?.downbeats,
      sections: sectionsOverride || savedAudioAnalysis?.sections
    });

    setLyrics(updated);
    showFeedback(`¡${list.length} acordes insertados en introducción, partes cantadas e instrumentales!`);
  };

  const handleInsertRhythmPatterns = (
    rhythm: ExtractedRhythmAnalysis,
    options: RhythmInsertionOptions
  ) => {
    setLyricsUndoHistory(lyrics);
    const res = insertRhythmAndVariationsIntoLyrics(
      lyrics,
      {
        mainStrum: rhythm.mainStrumPattern,
        mainPercussion: rhythm.mainPercussionPattern,
        variations: rhythm.sectionVariations
      },
      options
    );
    setLyrics(res.nextLyrics);
    const parts: string[] = [];
    if (res.insertedTopCount > 0) parts.push('patrón general al inicio');
    if (res.insertedVariationsCount > 0) {
      parts.push(
        `${res.insertedVariationsCount} variación${res.insertedVariationsCount === 1 ? '' : 'es'} antes de su sección`
      );
    }
    showFeedback(
      parts.length > 0
        ? `Insertado: ${parts.join(' + ')}`
        : 'No había bloques seleccionados para insertar'
    );
  };

  const handleUndoChordInsertion = () => {
    if (lyricsUndoHistory !== null) {
      setLyrics(lyricsUndoHistory);
      setLyricsUndoHistory(null);
      showFeedback('Último cambio de acordes o letra deshecho');
    }
  };

  const handleCancelTranscription = useCallback(() => {
    transcriptionAbortRef.current?.abort();
    transcriptionAbortRef.current = null;
    LyricsTranscriptionService.cancelTranscription('Transcripción cancelada por el usuario.');
    setIsTranscribing(false);
    setTranscriptionProgress(null);
    setTranscriptionProgressInfo(null);
    setTranscriptionError(null);
    showFeedback('Transcripción cancelada');
  }, [showFeedback]);

  const handleRunTranscription = async () => {
    if (!activeAudioFile) {
      setTranscriptionError('Selecciona o arrastra primero un archivo de audio para transcribir.');
      return;
    }

    transcriptionAbortRef.current?.abort();
    const controller = new AbortController();
    transcriptionAbortRef.current = controller;

    setIsTranscribing(true);
    setTranscriptionError(null);
    setTranscriptionProgressInfo(null);

    try {
      let result: LyricsTranscriptionResult;

      if (transcriptionEngine === 'backend_gemini') {
        if (!backendConsent) {
          throw new Error('Debes autorizar el procesamiento de audio para transcribir con Gemini AI.');
        }
        const initialMsg = 'Analizando voz cantada con Gemini AI en el servidor...';
        setTranscriptionProgress(initialMsg);
        setTranscriptionProgressInfo({
          phase: 'processing-audio',
          message: initialMsg
        });
        result = await LyricsTranscriptionService.transcribeWithBackendFromFile(
          activeAudioFile,
          backendConsent,
          undefined,
          controller.signal
        );
      } else {
        const initialMsg = 'Iniciando modelo Whisper local en el navegador...';
        setTranscriptionProgress(initialMsg);
        setTranscriptionProgressInfo({
          phase: 'loading-model',
          message: initialMsg
        });
        const lang = transcriptionLanguage === 'auto' ? undefined : transcriptionLanguage;
        result = await LyricsTranscriptionService.transcribeLocalFromFile(
          activeAudioFile,
          {
            allowWasmFallback: true,
            language: lang,
            profile: whisperProfile,
            signal: controller.signal
          },
          (message, statusMsg, details) => {
            setTranscriptionProgress(`[${statusMsg}] ${message}`);
            setTranscriptionProgressInfo(
              details ?? {
                phase: 'loading-model',
                message
              }
            );
          }
        );
      }

      if (controller.signal.aborted) return;

      setLastTranscriptionResult(result);
      const engineLabel = result.engine === 'local_whisper' ? 'Whisper Local' : 'Gemini AI';
      showFeedback(`Transcripción (${engineLabel}) completada: ${result.lines.length} versos detectados`);
    } catch (err) {
      if (controller.signal.aborted || isTranscriptionCancelledError(err)) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Error al procesar la transcripción de voz.';
      setTranscriptionError(message);
    } finally {
      if (transcriptionAbortRef.current === controller) {
        transcriptionAbortRef.current = null;
      }
      setIsTranscribing(false);
      setTranscriptionProgress(null);
      setTranscriptionProgressInfo(null);
    }
  };

  const handleApplyTranscribedLyrics = (replace: boolean) => {
    if (!lastTranscriptionResult?.text) return;
    const transcribed = lastTranscriptionResult.text;

    if (lyrics.trim()) {
      setLyricsUndoHistory(lyrics);
    }

    if (replace) {
      setLyrics(transcribed);
    } else {
      setLyrics((prev) => (prev.trim() ? `${prev.trim()}\n\n${transcribed}` : transcribed));
    }

    if (lastTranscriptionResult.lines.length > 0 && !lrc) {
      const generatedLrc = serializeToLrc(lastTranscriptionResult.lines, {
        title: title || 'Sin título',
        artist: user?.name || user?.login || 'Autor'
      });
      setLrc(generatedLrc);
    }

    showFeedback('Letra transcrita importada al editor');
    setActiveTab('lyrics.md');
  };

  const handleCopyLyricsToLrc = () => {
    if (!lyrics.trim()) {
      showFeedback('La letra está vacía');
      return;
    }
    const convertedLrc = copyLyricsToLrcFormat(lyrics, {
      existingLrc: lrc,
      title: title || 'Sin título',
      artist: user?.name || 'Autor'
    });
    setLrc(convertedLrc);
    showFeedback('Letra transferida a LRC limpiando todos los acordes');
  };

  const handleCopyLrcToLyrics = () => {
    if (!lrc.trim()) {
      showFeedback('El contenido LRC está vacío');
      return;
    }
    const cleanLyrics = copyLrcToLyricsFormat(lrc);
    if (!cleanLyrics.trim()) {
      showFeedback('No se encontraron líneas líricas en LRC');
      return;
    }
    const applyCleanLyrics = () => {
      if (lyrics.trim()) {
        setLyricsUndoHistory(lyrics);
      }
      setLyrics(cleanLyrics);
      showFeedback('Letra importada desde LRC sin marcas de tiempo');
    };

    if (lyrics.trim()) {
      requestConfirm({
        title: 'Reemplazar letra desde LRC',
        message: '¿Deseas reemplazar la letra actual por la letra limpia de LRC (sin marcas de tiempo)?',
        confirmLabel: 'Reemplazar letra',
        cancelLabel: 'Cancelar',
        variant: 'warning',
        onConfirm: applyCleanLyrics
      });
      return;
    }

    applyCleanLyrics();
  };

  const toggleLocalAudio = useCallback(() => {
    if (!localAudioRef.current) return;
    if (isPlayingLocalAudio) {
      localAudioRef.current.pause();
      setIsPlayingLocalAudio(false);
    } else {
      void localAudioRef.current.play();
      setIsPlayingLocalAudio(true);
    }
  }, [isPlayingLocalAudio]);

  const handleSeekAudio = useCallback((time: number) => {
    setAudioCurrentTime(time);
    if (localAudioRef.current) {
      localAudioRef.current.currentTime = time;
    }
  }, []);

  const handleToggleTapSyncMode = useCallback(() => {
    setIsTapSyncMode((prev) => {
      const next = !prev;
      if (next) {
        setShowStandPreview(true);
        const firstUnstamped = tapSyncVerses.findIndex((v) => v.timestamp === null);
        if (firstUnstamped >= 0) {
          setActiveTapVerseIndex(firstUnstamped);
        }
        window.setTimeout(() => {
          tapSyncPanelRef.current?.focus();
        }, 0);
        showFeedback('Modo Tap-to-Sync activado: pulsa Espacio para marcar tiempo o 1–6 para acordes');
      } else {
        showFeedback('Modo Tap-to-Sync desactivado');
      }
      return next;
    });
  }, [showFeedback, tapSyncVerses]);

  const handleTapSyncStampLine = useCallback(
    (withSuggestedChord: boolean = false) => {
      const targetVerse = tapSyncVerses[activeTapVerseIndex];
      if (!targetVerse) return;

      const stampedTime = Math.max(0, Math.round(audioCurrentTime * 100) / 100);
      const topChord = suggestedChordsAtPlayhead[0]?.chord;

      setTapSyncUndoStack((prev) => [
        ...prev.slice(-49),
        { lyrics, lrc, verseIndex: activeTapVerseIndex }
      ]);
      setLyricsUndoHistory(lyrics);

      const updatedVerses = tapSyncVerses.map((v, idx) =>
        idx === activeTapVerseIndex ? { ...v, timestamp: stampedTime } : v
      );
      const nextLrc = buildLrcFromVerseTimestamps(updatedVerses, lrc, {
        title: title || 'Sin título',
        artist: user?.name || user?.login || 'Autor'
      });
      setLrc(nextLrc);

      if (withSuggestedChord && topChord) {
        const nextLine = placeChordInLyricLine(targetVerse.rawText, topChord);
        setLyrics((prev) => updateLyricLineAtRawIndex(prev, targetVerse.rawLineIndex, nextLine));
      }

      const nextIndex = Math.min(activeTapVerseIndex + 1, Math.max(0, tapSyncVerses.length - 1));
      setActiveTapVerseIndex(nextIndex);
      showFeedback(
        withSuggestedChord && topChord
          ? `Verso ${activeTapVerseIndex + 1}: [${topChord}] y marca LRC guardadas`
          : `Marca LRC asignada al verso ${activeTapVerseIndex + 1}`
      );
    },
    [
      activeTapVerseIndex,
      audioCurrentTime,
      lrc,
      lyrics,
      showFeedback,
      suggestedChordsAtPlayhead,
      tapSyncVerses,
      title,
      user?.login,
      user?.name
    ]
  );

  const handleTapSyncPlaceChord = useCallback(
    (chordName: string, advance: boolean = false) => {
      const targetVerse = tapSyncVerses[activeTapVerseIndex];
      const cleanChord = chordName.trim();
      if (!targetVerse || !cleanChord) return;

      setTapSyncUndoStack((prev) => [
        ...prev.slice(-49),
        { lyrics, lrc, verseIndex: activeTapVerseIndex }
      ]);
      setLyricsUndoHistory(lyrics);

      const nextLine = placeChordInLyricLine(targetVerse.rawText, cleanChord);
      setLyrics((prev) => updateLyricLineAtRawIndex(prev, targetVerse.rawLineIndex, nextLine));

      if (targetVerse.timestamp === null) {
        const stampedTime = Math.max(0, Math.round(audioCurrentTime * 100) / 100);
        const updatedVerses = tapSyncVerses.map((v, idx) =>
          idx === activeTapVerseIndex ? { ...v, timestamp: stampedTime } : v
        );
        const nextLrc = buildLrcFromVerseTimestamps(updatedVerses, lrc, {
          title: title || 'Sin título',
          artist: user?.name || user?.login || 'Autor'
        });
        setLrc(nextLrc);
      }

      if (advance) {
        setActiveTapVerseIndex((prev) => Math.min(prev + 1, Math.max(0, tapSyncVerses.length - 1)));
      }

      showFeedback(`[${cleanChord}] colocado en verso ${activeTapVerseIndex + 1}`);
    },
    [
      activeTapVerseIndex,
      audioCurrentTime,
      lrc,
      lyrics,
      showFeedback,
      tapSyncVerses,
      title,
      user?.login,
      user?.name
    ]
  );

  const handleTapSyncUndo = useCallback(() => {
    if (tapSyncUndoStack.length === 0) return;
    const last = tapSyncUndoStack[tapSyncUndoStack.length - 1];
    setTapSyncUndoStack((prev) => prev.slice(0, -1));
    setLyrics(last.lyrics);
    setLrc(last.lrc);
    setActiveTapVerseIndex(last.verseIndex);
    showFeedback(`Deshecho cambio en verso ${last.verseIndex + 1}`);
  }, [showFeedback, tapSyncUndoStack]);

  // Tap-to-Sync keyboard shortcuts while editor Tap-to-Sync console is active
  useEffect(() => {
    if (
      !isAuthor ||
      !isTapSyncMode ||
      editorMode !== 'studio' ||
      activeTab !== 'lyrics.md' ||
      isSyncAssistantOpen ||
      isShortcutsModalOpen ||
      isMp3MetadataModalOpen ||
      isTunerOpen
    ) {
      return;
    }

    const handleTapSyncKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || hasActiveModalDialog()) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const isEditable =
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        e.preventDefault();
        if (isEditable && target) {
          target.blur();
          tapSyncPanelRef.current?.focus();
        } else {
          setIsTapSyncMode(false);
        }
        return;
      }

      if (isEditable) return;

      if (e.code === 'Space' || e.key === 'Enter') {
        e.preventDefault();
        handleTapSyncStampLine(tapSyncAutoChord);
      } else if (e.key.toLowerCase() === 'a' || e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleTapSyncStampLine(true);
      } else if (/^[1-6]$/.test(e.key)) {
        const option = suggestedChordsAtPlayhead[Number(e.key) - 1];
        if (option) {
          e.preventDefault();
          handleTapSyncPlaceChord(option.chord, false);
        }
      } else if (e.code === 'Backspace') {
        e.preventDefault();
        handleTapSyncUndo();
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        toggleLocalAudio();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveTapVerseIndex((prev) => Math.max(0, prev - 1));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveTapVerseIndex((prev) => Math.min(Math.max(0, tapSyncVerses.length - 1), prev + 1));
      }
    };

    window.addEventListener('keydown', handleTapSyncKeyDown);
    return () => window.removeEventListener('keydown', handleTapSyncKeyDown);
  }, [
    isAuthor,
    isTapSyncMode,
    editorMode,
    activeTab,
    isSyncAssistantOpen,
    isShortcutsModalOpen,
    isMp3MetadataModalOpen,
    isTunerOpen,
    tapSyncAutoChord,
    suggestedChordsAtPlayhead,
    tapSyncVerses.length,
    handleTapSyncStampLine,
    handleTapSyncPlaceChord,
    handleTapSyncUndo,
    toggleLocalAudio
  ]);

  const handleOpenMp3Comparison = async () => {
    if (!pendingMp3Metadata && activeAudioFile) {
      try {
        const ext = await extractMp3Metadata(activeAudioFile);
        setPendingMp3Metadata(ext);
        setMp3MetadataFileName(activeAudioFile.name);
      } catch (err) {
        console.warn(err);
      }
    }
    setIsMp3MetadataModalOpen(true);
  };

  const handleToggleMarkdownMode = () => {
    if (editorMode === 'studio') {
      const syncedAudio = syncSongPrimaryAudioFields(audioTakes, primaryAudioTakeId);
      setRawMarkdown(
        songToMarkdown({
          id: liveFileSlug,
          title: title || 'Sin título',
          status,
          albumId: selectedAlbumId || undefined,
          year: year || new Date().getFullYear(),
          month: normalizeMonth(month),
          genre,
          key,
          tempo: tempo ? parseInt(tempo, 10) : undefined,
          timeSignature,
          tuning,
          lyrics,
          lrc,
          notes,
          tags,
          audioUrl: syncedAudio.audioUrl || (audioUrl && !audioUrl.startsWith('blob:') ? audioUrl : undefined),
          driveFileId: syncedAudio.driveFileId || driveFileId || undefined,
          driveFileName: syncedAudio.driveFileName || driveFileName || undefined,
          isPrivateDemo: syncedAudio.isPrivateDemo ?? isPrivateDemo,
          audioTakes: syncedAudio.audioTakes,
          primaryAudioTakeId: syncedAudio.primaryAudioTakeId,
          takeSyncMap: Object.keys(takeSyncMap).length > 0 ? takeSyncMap : undefined,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        })
      );
      setEditorMode('markdown');
    } else {
      try {
        const parsed = markdownToSong(rawMarkdown, id);
        setTitle(parsed.title);
        setLyrics(parsed.lyrics);
        setStatus(parsed.status);
        setYear(parsed.year);
        setMonth(normalizeMonth(parsed.month));
        if (parsed.key) setKey(parsed.key);
        if (parsed.tempo) setTempo(parsed.tempo.toString());
        if (parsed.genre) setGenre(parsed.genre);
        if (parsed.timeSignature) setTimeSignature(parsed.timeSignature);
        if (parsed.tuning) setTuning(parsed.tuning);
        if (parsed.duration !== undefined) setDuration(parsed.duration);
        if (parsed.notes !== undefined) setNotes(parsed.notes);
        if (parsed.tags !== undefined) setTags(parsed.tags);
        if (parsed.lrc !== undefined) setLrc(parsed.lrc);
        if (parsed.spotifyUrl !== undefined) setSpotifyUrl(parsed.spotifyUrl);
        if (parsed.appleMusicUrl !== undefined) setAppleMusicUrl(parsed.appleMusicUrl);
        if (parsed.youtubeUrl !== undefined) setYoutubeUrl(parsed.youtubeUrl);
        if (parsed.soundcloudUrl !== undefined) setSoundcloudUrl(parsed.soundcloudUrl);
        if (parsed.audioTakes && parsed.audioTakes.length > 0) {
          setAudioTakes(parsed.audioTakes);
          setPrimaryAudioTakeId(parsed.primaryAudioTakeId || parsed.audioTakes[0]?.id);
        }
        if (parsed.takeSyncMap) {
          setTakeSyncMap(parsed.takeSyncMap);
        }
      } catch {
        // Keep current form fields if markdown parsing fails
      }
      setEditorMode('studio');
    }
  };

  const linesCount = useMemo(() => lyrics.split('\n').length, [lyrics]);
  const wordsCount = useMemo(() => {
    const clean = stripChordsFromText(lyrics).trim();
    if (!clean) return 0;
    return clean.split(/\s+/).length;
  }, [lyrics]);

  const detectedChordsCount = savedAudioAnalysis?.chords?.length || detectedChords.length;
  const hasDetectedChords = Boolean(savedAudioAnalysis?.chords?.length || detectedChords.length > 0);

  if (!isAuthor) {
    return (
      <AuthorAccessGuard
        title="Editor de Canciones Reservado al Autor"
        description="La creación, edición y eliminación de temas, maquetas de audio y acordes está reservada exclusivamente para el autor propietario."
      />
    );
  }

  return (
    <div className="max-w-[1920px] 3xl:max-w-[2560px] 4xl:max-w-[3200px] w-full mx-auto px-2 sm:px-4 lg:px-6 py-4 animate-fade-in text-[var(--text-primary)]">
      {/* DESKTOP APPLICATION WINDOW FRAME */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-md overflow-hidden flex flex-col">
        {/* ROW 1 & ROW 2: MENU BAR & ACTION RIBBON */}
        <SongExportActions
          menuBarRef={menuBarRef}
          openMenu={openMenu}
          onSetOpenMenu={setOpenMenu}
          onNavigateBack={() => {
            if (canGoBack) {
              goBack(song ? { name: 'song-detail', songId: song.id } : { name: 'catalog' });
            } else if (song) {
              navigate({ name: 'song-detail', songId: song.id }, { replace: true });
            } else {
              goToCatalog();
            }
          }}
          onNavigateToCatalog={goToCatalog}
          backLabel={
            canGoBack
              ? previousRoute?.name === 'song-detail'
                ? 'Volver a la canción'
                : 'Volver atrás'
              : song
                ? 'Ver canción'
                : 'Volver al catálogo'
          }
          fileSlug={liveFileSlug}
          title={title}
          onTitleChange={setTitle}
          completenessPercent={completeness.percent}
          status={status}
          onStatusChange={setStatus}
          keySignature={key}
          onKeyChange={setKey}
          tempo={tempo}
          onTempoChange={setTempo}
          timeSignature={timeSignature}
          onTimeSignatureChange={setTimeSignature}
          accidentalPreference={accidentalPreference}
          onTransposeLyrics={handleTransposeLyrics}
          onToggleAccidentals={handleToggleAccidentals}
          onTapTempo={handleTapTempo}
          tapCount={tapCount}
          onOpenTuner={() => setIsTunerOpen(true)}
          audioUrl={audioUrl}
          isPlayingLocalAudio={isPlayingLocalAudio}
          onToggleLocalAudio={toggleLocalAudio}
          audioCurrentTime={audioCurrentTime}
          onRequestAudioUpload={() => audioFileInputRef.current?.click()}
          onRequestChordProImport={() => chordProInputRef.current?.click()}
          onRequestUniversalImport={() => setIsUniversalImportOpen(true)}
          showStandPreview={showStandPreview}
          onToggleStandPreview={() => setShowStandPreview((prev) => !prev)}
          onExportPdf={handleExportCurrentPdf}
          onExportChordPro={handleExportCurrentChordPro}
          onExportMidi={handleExportCurrentMidi}
          onSubmit={() => void handleSubmit()}
          onSaveAndPublish={() => void handleSubmit(undefined, 'published')}
          isPushing={isPushing}
          isDirty={isDirty}
          syncStatusText={editorSyncStatusText}
          onInsertSection={handleInsertSection}
          hasDetectedChords={hasDetectedChords}
          detectedChordsCount={detectedChordsCount}
          onInsertDetectedChords={() => handleInsertDetectedChords()}
          canUndoChordInsertion={lyricsUndoHistory !== null}
          onUndoChordInsertion={handleUndoChordInsertion}
          onStripChords={handleStripChords}
          onCopyLyricsToLrc={handleCopyLyricsToLrc}
          onOpenAudioStudio={() => setActiveTab('audio-studio.dsp')}
          onSelectTranscriptionEngine={(engine) => {
            setTranscriptionEngine(engine);
            setActiveTab('audio-studio.dsp');
          }}
          onOpenSyncAssistant={() => setIsSyncAssistantOpen(true)}
          onOpenShortcutsModal={() => setIsShortcutsModalOpen(true)}
        />

        {/* ROW 3: WORKBENCH TABS */}
        <div className="bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)] px-2 pt-1 flex items-center justify-between text-xs overflow-x-auto">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('lyrics.md')}
              title="Editar letra, acordes, secciones y tablaturas (lyrics.md)"
              className={`flex items-center gap-2 px-3 py-1.5 rounded-t-md text-xs transition-colors cursor-pointer border-t-2 whitespace-nowrap ${
                activeTab === 'lyrics.md'
                  ? 'bg-[var(--bg-surface)] border-t-[var(--accent-primary)] text-[var(--text-primary)] font-semibold shadow-xs'
                  : 'border-t-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]/60'
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Letra y acordes</span>
              {lyrics.trim().length > 20 && <span className="text-[10px] font-mono opacity-60">({linesCount})</span>}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('audio-studio.dsp')}
              title="Gestionar tomas de audio, grabar maquetas, detectar acordes/tempo y transcribir voz"
              className={`flex items-center gap-2 px-3 py-1.5 rounded-t-md text-xs transition-colors cursor-pointer border-t-2 whitespace-nowrap ${
                activeTab === 'audio-studio.dsp'
                  ? 'bg-[var(--bg-surface)] border-t-[var(--accent-primary)] text-[var(--text-primary)] font-semibold shadow-xs'
                  : 'border-t-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]/60'
              }`}
            >
              <FileAudio className="w-3.5 h-3.5 text-blue-500" />
              <span>Audio y análisis</span>
              {(audioUrl || driveFileId) && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('sync.lrc')}
              title="Sincronizar la letra con el audio para modo karaoke, subtítulos y vídeo"
              className={`flex items-center gap-2 px-3 py-1.5 rounded-t-md text-xs transition-colors cursor-pointer border-t-2 whitespace-nowrap ${
                activeTab === 'sync.lrc'
                  ? 'bg-[var(--bg-surface)] border-t-[var(--accent-primary)] text-[var(--text-primary)] font-semibold shadow-xs'
                  : 'border-t-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]/60'
              }`}
            >
              <Clock className="w-3.5 h-3.5 text-purple-500" />
              <span>Sincronización LRC</span>
              {lrc.trim().length > 10 && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('metadata.json')}
              title="Editar álbum, género, afinación, fecha, enlaces de streaming, etiquetas y notas"
              className={`flex items-center gap-2 px-3 py-1.5 rounded-t-md text-xs transition-colors cursor-pointer border-t-2 whitespace-nowrap ${
                activeTab === 'metadata.json'
                  ? 'bg-[var(--bg-surface)] border-t-[var(--accent-primary)] text-[var(--text-primary)] font-semibold shadow-xs'
                  : 'border-t-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]/60'
              }`}
            >
              <FileCode className="w-3.5 h-3.5 text-amber-500" />
              <span>Datos y enlaces</span>
              {selectedAlbumId && <span className="text-[10px] font-mono opacity-60">Álbum</span>}
            </button>
          </div>

          <div className="flex items-center gap-2 pb-1 pr-1">
            <button
              type="button"
              onClick={() =>
                song?.id
                  ? navigate({ name: 'algorithm-lab', songId: song.id, mode: 'song' })
                  : navigate({ name: 'algorithm-lab', mode: 'new' })
              }
              className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:text-[var(--accent-primary)] text-[var(--text-secondary)] cursor-pointer whitespace-nowrap"
              title="Abrir el Laboratorio interactivo DSP / MIR para comparar algoritmos paso a paso"
            >
              <FlaskConical className="w-3 h-3 text-[var(--accent-primary)]" />
              <span>Lab DSP</span>
            </button>
            <button
              type="button"
              onClick={handleToggleMarkdownMode}
              className="text-[11px] px-2 py-0.5 rounded border border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer whitespace-nowrap"
              title={
                editorMode === 'studio'
                  ? 'Ver y editar el archivo Markdown crudo con frontmatter YAML'
                  : 'Aplicar cambios y volver al editor visual'
              }
            >
              {editorMode === 'studio' ? 'Ver Markdown' : 'Volver al editor'}
            </button>
          </div>
        </div>

        {/* Duplicate Title Inline Warning */}
        {!song && liveDuplicateSong && !validationError && (
          <div className="p-2.5 px-3 bg-[var(--state-warning-bg)] border-b border-[var(--state-warning-border)] text-[var(--state-warning-text)] text-xs flex items-center justify-between gap-3 animate-fadeIn">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">
                Ya existe una canción con el título &ldquo;{liveDuplicateSong.title}&rdquo; (<code>songs/{liveDuplicateSong.id}.md</code>). Al guardar podrás mantenerla con un discriminador o descartarla.
              </span>
            </div>
          </div>
        )}

        {/* Validation Error Banner */}
        {validationError && (
          <div className="p-3 bg-rose-500/10 border-b border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center justify-between gap-3 animate-fadeIn">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{validationError}</span>
            </div>
            <button type="button" onClick={() => setValidationError(null)} className="hover:underline cursor-pointer">
              Entendido
            </button>
          </div>
        )}

        {/* Audio Analysis Notice */}
        {audioAnalysisNotice && (
          <div className="p-3 bg-emerald-500/10 border-b border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center justify-between gap-3 animate-fadeIn">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{audioAnalysisNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setAudioAnalysisNotice(null)}
              className="opacity-70 hover:opacity-100 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Hidden Audio File Input */}
        <input
          ref={audioFileInputRef}
          type="file"
          accept={AUDIO_FILE_INPUT_ACCEPT}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleAudioFileChosen(file);
            e.target.value = '';
          }}
          className="hidden"
        />

        {/* Hidden ChordPro File Input */}
        <input
          ref={chordProInputRef}
          type="file"
          accept=".cho,.chopro,.crd,.txt"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void handleImportChordProFile(file);
              e.target.value = '';
            }
          }}
          className="hidden"
        />

        {/* Global Hidden Audio Element */}
        {isValidPlayableAudioUrl(audioUrl) && (
          <audio
            ref={localAudioRef}
            src={audioUrl}
            onTimeUpdate={() => {
              if (localAudioRef.current) setAudioCurrentTime(localAudioRef.current.currentTime);
            }}
            onLoadedMetadata={() => {
              if (localAudioRef.current) {
                const d = localAudioRef.current.duration;
                setAudioDuration(d);
                if (Number.isFinite(d) && d > 0) {
                  const rounded = Math.round(d);
                  if (activeTakeId) {
                    setAudioTakes((prev) =>
                      prev.map((t) =>
                        t.id === activeTakeId && (!t.durationSeconds || t.durationSeconds <= 0)
                          ? { ...t, durationSeconds: rounded }
                          : t
                      )
                    );
                  }
                  const targetSongId = song?.id || id;
                  if (targetSongId) {
                    recordProbedSongAudioDuration(targetSongId, rounded);
                  }
                }
              }
            }}
            onEnded={() => setIsPlayingLocalAudio(false)}
            onError={(e) => {
              console.warn('Error en el reproductor de audio local:', e);
              setIsPlayingLocalAudio(false);
            }}
          />
        )}

        {/* TAB CONTENT PANELS */}
        {editorMode === 'studio' ? (
          <div className="flex-1 flex flex-col min-h-[580px] bg-[var(--bg-canvas)]">
            {activeTab === 'lyrics.md' && (
              <LyricsChordEditor
                keySignature={key}
                tempo={tempo}
                tuning={tuning}
                musicalMode={musicalMode}
                onMusicalModeChange={setMusicalMode}
                chordPaletteTab={chordPaletteTab}
                onChordPaletteTabChange={setChordPaletteTab}
                activeCategoryChords={activeCategoryChords}
                onInsertChordAtCursor={handleInsertChordAtCursor}
                customChordInput={customChordInput}
                onCustomChordInputChange={setCustomChordInput}
                onAddCustomChord={handleAddCustomChord}
                onInsertSection={handleInsertSection}
                onInsertCue={handleInsertCue}
                onInsertTab={handleInsertTab}
                cursorOffset={cursorOffset}
                onApplyTemplate={handleApplyTemplate}
                onOpenLyricsGenerator={() => setIsLyricsGeneratorOpen(true)}
                hasDetectedChords={hasDetectedChords}
                detectedChordsCount={detectedChordsCount}
                onInsertDetectedChords={() => handleInsertDetectedChords()}
                canUndoChordInsertion={lyricsUndoHistory !== null}
                onUndoChordInsertion={handleUndoChordInsertion}
                onStripChords={handleStripChords}
                lastChordBeforeCursor={lastChordBeforeCursor}
                contextualNextChords={contextualNextChords}
                showStandPreview={showStandPreview}
                onShowStandPreviewChange={setShowStandPreview}
                savedAudioAnalysis={savedAudioAnalysis}
                showPoeticAnalysis={showPoeticAnalysis}
                onTogglePoeticAnalysis={setShowPoeticAnalysis}
                poeticAnalysis={poeticAnalysis}
                linesCount={linesCount}
                lyricsTextareaRef={lyricsTextareaRef}
                lyrics={lyrics}
                onLyricsChange={setLyrics}
                onUpdateCursorPosition={updateCursorPosition}
                sectionProgressions={sectionProgressions}
                playingProgressionId={playingProgressionId}
                activeProgressionStep={activeProgressionStep}
                onToggleProgression={handleToggleProgression}
                onExportCurrentMidi={handleExportCurrentMidi}
                isTapSyncMode={isTapSyncMode}
                onToggleTapSyncMode={handleToggleTapSyncMode}
                tapSyncAutoChord={tapSyncAutoChord}
                onTapSyncAutoChordChange={setTapSyncAutoChord}
                tapSyncVerses={tapSyncVerses}
                activeTapVerseIndex={activeTapVerseIndex}
                onSelectTapVerse={setActiveTapVerseIndex}
                onTapSyncStampLine={handleTapSyncStampLine}
                onTapSyncPlaceChord={handleTapSyncPlaceChord}
                onTapSyncUndo={handleTapSyncUndo}
                canTapSyncUndo={tapSyncUndoStack.length > 0}
                suggestedChordsAtPlayhead={suggestedChordsAtPlayhead}
                audioUrl={audioUrl}
                isPlayingLocalAudio={isPlayingLocalAudio}
                audioCurrentTime={audioCurrentTime}
                audioDuration={audioDuration}
                onToggleLocalAudio={toggleLocalAudio}
                onSeekAudio={handleSeekAudio}
                onRequestAudioUpload={() => audioFileInputRef.current?.click()}
                tapSyncPanelRef={tapSyncPanelRef}
                activeAudioFile={activeAudioFile}
                timeSignature={timeSignature}
                hasServerApiKey={hasServerApiKey}
                backendConsent={backendConsent}
                onBackendConsentChange={setBackendConsent}
              />
            )}

            {(activeTab === 'audio-studio.dsp' || activeTab === 'sync.lrc') && (
              <SongAudioToolsPanel
                mode={activeTab}
                audioUrl={audioUrl}
                activeAudioFile={activeAudioFile}
                driveFileId={driveFileId}
                driveFileName={driveFileName}
                isPlayingLocalAudio={isPlayingLocalAudio}
                audioCurrentTime={audioCurrentTime}
                audioDuration={audioDuration}
                onToggleLocalAudio={toggleLocalAudio}
                onSeekAudio={handleSeekAudio}
                onRequestAudioUpload={() => audioFileInputRef.current?.click()}
                onAudioFileChosen={(file) => void handleAudioFileChosen(file)}
                pendingMp3Metadata={pendingMp3Metadata}
                onOpenMp3Comparison={handleOpenMp3Comparison}
                audioStudioMode={audioStudioMode}
                onAudioStudioModeChange={setAudioStudioMode}
                onApplyAudioDetection={handleApplyAudioDetection}
                onInsertDetectedChords={handleInsertDetectedChords}
                onInsertRhythmPatterns={handleInsertRhythmPatterns}
                canUndoChordInsertion={lyricsUndoHistory !== null}
                onUndoChordInsertion={handleUndoChordInsertion}
                savedAudioAnalysis={savedAudioAnalysis}
                keySignature={key}
                tempo={tempo}
                tuning={tuning}
                timeSignature={timeSignature}
                lyrics={lyrics}
                onInsertTab={handleInsertTab}
                transcriptionEngine={transcriptionEngine}
                onTranscriptionEngineChange={setTranscriptionEngine}
                whisperProfile={whisperProfile}
                onWhisperProfileChange={setWhisperProfile}
                transcriptionLanguage={transcriptionLanguage}
                onTranscriptionLanguageChange={setTranscriptionLanguage}
                hasServerApiKey={hasServerApiKey}
                backendConsent={backendConsent}
                onBackendConsentChange={setBackendConsent}
                transcriptionProgress={transcriptionProgress}
                transcriptionProgressInfo={transcriptionProgressInfo}
                transcriptionError={transcriptionError}
                lastTranscriptionResult={lastTranscriptionResult}
                isTranscribing={isTranscribing}
                onRunTranscription={() => void handleRunTranscription()}
                onCancelTranscription={handleCancelTranscription}
                onApplyTranscribedLyrics={handleApplyTranscribedLyrics}
                lrc={lrc}
                onLrcChange={setLrc}
                onCopyLyricsToLrc={handleCopyLyricsToLrc}
                onCopyLrcToLyrics={handleCopyLrcToLyrics}
                onOpenSyncAssistant={() => setIsSyncAssistantOpen(true)}
                audioTakes={visibleAudioTakes}
                activeTakeId={activeTakeId}
                primaryAudioTakeId={primaryAudioTakeId}
                onSelectTake={handleSelectTake}
                onSetPrimaryTake={handleSetPrimaryTake}
                onUpdateTakeMeta={handleUpdateTakeMeta}
                onDeleteTake={handleDeleteTake}
                onUploadTakeToDrive={(takeId) => void uploadTakeToDrive(takeId)}
                onRecordedTake={handleRecordedTake}
                isGoogleDriveConnected={isGoogleDriveConnected}
                uploadingTakeId={uploadingTakeId}
                driveFeedback={driveFeedback}
              />
            )}

            {activeTab === 'metadata.json' && (
              <SongMetadataForm
                selectedAlbumId={selectedAlbumId}
                onSelectedAlbumIdChange={setSelectedAlbumId}
                albums={albums}
                trackNumber={trackNumber}
                onTrackNumberChange={setTrackNumber}
                year={year}
                onYearChange={setYear}
                month={month}
                onMonthChange={setMonth}
                genre={genre}
                onGenreChange={setGenre}
                tuning={tuning}
                onTuningChange={setTuning}
                duration={duration}
                onDurationChange={setDuration}
                spotifyUrl={spotifyUrl}
                onSpotifyUrlChange={setSpotifyUrl}
                youtubeUrl={youtubeUrl}
                onYoutubeUrlChange={setYoutubeUrl}
                soundcloudUrl={soundcloudUrl}
                onSoundcloudUrlChange={setSoundcloudUrl}
                appleMusicUrl={appleMusicUrl}
                onAppleMusicUrlChange={setAppleMusicUrl}
                tags={tags}
                onTagsChange={setTags}
                tagInput={tagInput}
                onTagInputChange={setTagInput}
                notes={notes}
                onNotesChange={setNotes}
              />
            )}
          </div>
        ) : (
          /* RAW MARKDOWN VIEW */
          <div className="flex-1 flex flex-col p-4 space-y-3 bg-[var(--bg-surface)] min-h-[580px]">
            <textarea
              rows={24}
              value={rawMarkdown}
              onChange={(e) => setRawMarkdown(e.target.value)}
              className="flex-1 w-full p-4 font-mono text-xs sm:text-sm rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-[var(--text-primary)] leading-relaxed resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={handleToggleMarkdownMode}
                className="px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                title="Aplicar cambios del Markdown y volver al editor visual"
              >
                Volver al editor
              </button>
              <button
                type="button"
                onClick={() => void handleSubmit()}
                className="px-4 py-1.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] rounded-md hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
              >
                Guardar Markdown
              </button>
            </div>
          </div>
        )}

        {/* ROW 4: DESKTOP APPLICATION STATUS BAR */}
        <div className="bg-[var(--bg-surface-subtle)] border-t border-[var(--border-subtle)] px-3 py-1 flex flex-wrap items-center justify-between text-[11px] font-mono text-[var(--text-muted)] select-none">
          <div className="flex items-center gap-3">
            <span>
              Ln <strong className="text-[var(--text-primary)]">{cursorPos.line}</strong>, Col{' '}
              <strong className="text-[var(--text-primary)]">{cursorPos.col}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>{linesCount} versos</span>
            <span aria-hidden="true">·</span>
            <span>{wordsCount} palabras</span>
            <span aria-hidden="true">·</span>
            <span>UTF-8</span>
          </div>

          <div className="flex items-center gap-3 hidden md:flex">
            <span>
              Tono: <strong className="text-[var(--accent-primary)]">{key}</strong> (
              {accidentalPreference === 'sharps' ? '#' : 'b'})
            </span>
            <span aria-hidden="true">·</span>
            <span>{tempo || '--'} BPM</span>
            <span aria-hidden="true">·</span>
            <span>{timeSignature}</span>
          </div>

          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <span>Completitud:</span>
              <strong className="text-[var(--text-primary)] tabular-nums">{completeness.percent}%</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span
              className="flex items-center gap-1"
              title={
                isAuthenticated || token
                  ? `Conectado a GitHub como @${user?.login || 'autor'}`
                  : 'Guardado solo localmente'
              }
            >
              <FolderGit2 className="w-3 h-3 text-[var(--accent-primary)]" />
              <span>{isAuthenticated || token ? `@${user?.login || 'autor'}` : 'Local'}</span>
            </span>
            {driveFileId && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400"
                  title="Maqueta guardada en Google Drive"
                >
                  <Cloud className="w-3 h-3" />
                  <span>Drive</span>
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Quick floating feedback notification */}
      {feedbackToast && (
        <div className="fixed bottom-10 right-6 z-50 p-2.5 px-4 rounded-lg bg-[var(--text-primary)] text-[var(--bg-canvas)] shadow-xl text-xs font-semibold flex items-center gap-2 animate-fadeIn">
          <Sparkles className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
          <span>{feedbackToast}</span>
        </div>
      )}

      {/* Lazy-Loaded Studio Modals */}
      <Suspense fallback={null}>
        {isSyncAssistantOpen && (
          <LrcSyncAssistant
            isOpen={isSyncAssistantOpen}
            onClose={() => setIsSyncAssistantOpen(false)}
            rawLyrics={lyrics}
            currentTime={audioCurrentTime}
            duration={audioDuration}
            isPlaying={isPlayingLocalAudio}
            onSeek={handleSeekAudio}
            onTogglePlay={toggleLocalAudio}
            songTitle={title || 'Sin título'}
            detectedChords={savedAudioAnalysis?.chords || detectedChords}
            keySignature={key}
            onSaveSyncedLyrics={(lines, rawLrc, assignedChords) => {
              if (rawLrc) {
                const targetTakeId = activeTakeId || primaryAudioTakeId || audioTakes[0]?.id;
                const effectivePrimaryId = primaryAudioTakeId || audioTakes[0]?.id;
                const isPrimary = !targetTakeId || !effectivePrimaryId || targetTakeId === effectivePrimaryId;
                if (isPrimary) {
                  setLrc(rawLrc);
                }
                if (targetTakeId) {
                  setTakeSyncMap((prev) =>
                    upsertTakeSyncEntry(prev, targetTakeId, { lrc: rawLrc, offsetMs: 0 })
                  );
                }
              }
              if (assignedChords && assignedChords.length > 0) {
                setLyricsUndoHistory(lyrics);
                setLyrics((prev) =>
                  applyTapChordAssignmentsToLyrics(
                    prev,
                    assignedChords.map((c) => ({ verseIndex: c.index, chords: c.chords }))
                  )
                );
                showFeedback(
                  `Sincronización guardada (${lines.length} versos · ${assignedChords.length} líneas con acordes)`
                );
              } else {
                showFeedback(`Letra sincronizada guardada (${lines.length} versos marcados)`);
              }
              setIsSyncAssistantOpen(false);
            }}
          />
        )}

        {pendingMp3Metadata && isMp3MetadataModalOpen && (
          <Mp3MetadataComparisonModal
            isOpen={isMp3MetadataModalOpen}
            onClose={() => setIsMp3MetadataModalOpen(false)}
            metadata={pendingMp3Metadata}
            fileName={mp3MetadataFileName || activeAudioFile?.name || driveFileName}
            currentSongData={{
              title,
              lyrics,
              lrc,
              key,
              tempo,
              year,
              month,
              genre,
              notes,
              timeSignature,
              tuning,
              albumTitle: albums?.find((a) => a.id === selectedAlbumId)?.title
            }}
            onApplyFields={handleApplyMp3Fields}
          />
        )}

        {isTunerOpen && (
          <ChromaticTunerModal
            initialTuning={tuning}
            initialA4Hz={savedAudioAnalysis?.referenceA4Hz || 440}
            onClose={() => setIsTunerOpen(false)}
          />
        )}

        {isLyricsGeneratorOpen && (
          <LyricsGeneratorModal
            isOpen={isLyricsGeneratorOpen}
            onClose={() => setIsLyricsGeneratorOpen(false)}
            songTitle={title}
            songGenre={genre}
            keySignature={key}
            tempo={tempo}
            hasExistingLyrics={Boolean(lyrics.trim())}
            onApply={handleApplyGeneratedLyrics}
          />
        )}
      </Suspense>

      {isShortcutsModalOpen && <EditorShortcutsDialog onClose={() => setIsShortcutsModalOpen(false)} />}

      <UniversalImportModal
        isOpen={isUniversalImportOpen}
        onClose={() => setIsUniversalImportOpen(false)}
        onApply={(result: UniversalImportResult, applyMetadata: boolean) => {
          setLyricsUndoHistory(lyrics);
          setLyrics(result.lyrics);
          if (applyMetadata) {
            if (result.metadata.title) setTitle(result.metadata.title);
            if (result.metadata.key) setKey(result.metadata.key);
            if (result.metadata.tempo) setTempo(String(result.metadata.tempo));
            if (result.metadata.timeSignature) setTimeSignature(result.metadata.timeSignature);
            if (result.metadata.tuning) setTuning(result.metadata.tuning);
          }
          setActiveTab('lyrics.md');
        }}
      />

      <ConfirmDialog {...confirmDialogProps} />

      <DuplicateTitleModal
        isOpen={Boolean(pendingDuplicateSave)}
        attemptedTitle={pendingDuplicateSave?.attemptedTitle || ''}
        conflictingSong={pendingDuplicateSave?.conflictingSong || null}
        existingSongs={existingSongs}
        isProcessing={isPushing}
        editReturnLabel="Cambiar título"
        onKeepWithDiscriminator={(resolvedTitle, resolvedSlug) => {
          void handleKeepDuplicateWithDiscriminator(resolvedTitle, resolvedSlug);
        }}
        onDiscard={handleDiscardDuplicateCreation}
        onBackToEdit={() => setPendingDuplicateSave(null)}
      />
    </div>
  );
};
