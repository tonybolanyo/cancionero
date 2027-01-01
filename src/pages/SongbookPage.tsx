import React, { useEffect, useMemo, useState } from 'react';
import {
  Printer,
  FileDown,
  Music,
  Settings2,
  ArrowUp,
  ArrowDown,
  Play,
  BookmarkPlus,
  Trash2,
  Clock,
  ListMusic,
  Share2,
  Archive,
  ClipboardList,
  Headphones
} from 'lucide-react';
import { Song, SavedSetlist, SetlistSongOverride } from '../types/song';
import { AccidentalPreference } from '../utils/markdownParser';
import {
  SongbookColumnLayout,
  exportSongbookToAtrilPrint,
  exportSongbookToPdfFile
} from '../utils/songbookPdf';
import { siteMetadata } from '../utils/siteConfig';
import { PageBackNav } from '../components/routing/PageBackNav';
import { useAuth } from '../context/AuthContext';
import { useLocale } from '../context/LocaleContext';
import { StorageService } from '../services/storageService';
import { GitHubSyncService } from '../services/githubSyncService';
import { isRuntimeAuthorVerified, isServerCookieAuthActive } from '../utils/authConfig';
import { StageModeOverlay } from '../components/StageModeOverlay';
import { ShareQrModal } from '../components/modals/ShareQrModal';
import { ListeningQueueModal } from '../components/modals/ListeningQueueModal';
import { formatYearMonth } from '../utils/releaseDate';
import { resolveSongDurationSeconds } from '../utils/songDuration';
import { buildShareableSetlistUrl, decodeShareableSetlist } from '../utils/shareSetlistUrl';
import { exportSetlistZipBundle, printQuickSetlistSheet } from '../utils/setlistExport';

interface SongbookPageProps {
  songs: Song[];
  isAuthor?: boolean;
}

function parseDurationSeconds(song: Song): number {
  return resolveSongDurationSeconds(song) ?? 210; // 3:30 fallback
}

function formatTotalDuration(totalSeconds: number): string {
  const mins = Math.round(totalSeconds / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h} h ${m} min`;
  }
  return `~${mins} min`;
}

export const SongbookPage: React.FC<SongbookPageProps> = ({
  songs,
  isAuthor: isAuthorProp
}) => {
  const { token, user, isAuthor: isAuthContextAuthor } = useAuth();
  const { t } = useLocale();
  const isAuthor = isAuthorProp ?? isAuthContextAuthor;

  const alphabeticalSongs = useMemo(
    () => [...songs].sort((a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' })),
    [songs]
  );

  // Ordered selection state (preserves setlist sequence)
  const [orderedIds, setOrderedIds] = useState<string[]>(() => {
    const sorted = [...songs].sort((a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }));
    const publicSongs = sorted.filter(s => s.status !== 'draft').map(s => s.id);
    return publicSongs.length > 0 ? publicSongs : sorted.map(s => s.id);
  });

  // Per-song stage cues (e.g. "Subir cejilla traste 2", "Cambiar a Drop D")
  const [cuesBySongId, setCuesBySongId] = useState<Record<string, string>>({});
  // Per-song transposition & capo overrides preserved inside setlists and Stage Mode
  const [overridesBySongId, setOverridesBySongId] = useState<Record<string, SetlistSongOverride>>({});

  // Saved named setlists persisted in IndexedDB & synced with GitHub setlists.json
  const [savedSetlists, setSavedSetlists] = useState<SavedSetlist[]>(() =>
    StorageService.getSetlists()
  );
  const [setlistNameInput, setSetlistNameInput] = useState<string>('');
  const [activeSetlistId, setActiveSetlistId] = useState<string | null>(null);

  // Stage Mode overlay & Share QR modal states
  const [isStageModeOpen, setIsStageModeOpen] = useState<boolean>(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState<boolean>(false);
  const [isListeningQueueOpen, setIsListeningQueueOpen] = useState<boolean>(false);

  // Options state
  const [showChords, setShowChords] = useState<boolean>(true);
  const [chordPosition, setChordPosition] = useState<'above' | 'inline'>('above');
  const [accidentalPreference, setAccidentalPreference] = useState<AccidentalPreference>('sharps');
  const [includeCover, setIncludeCover] = useState<boolean>(true);
  const [includeIndex, setIncludeIndex] = useState<boolean>(true);
  const [includeNotes, setIncludeNotes] = useState<boolean>(true);
  const [includeLooperSheet, setIncludeLooperSheet] = useState<boolean>(false);
  const [columnLayout, setColumnLayout] = useState<SongbookColumnLayout>('auto');

  // Loading/feedback states
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [isExportingZip, setIsExportingZip] = useState<boolean>(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  // Hydrate shared setlist from ?setlist=... URL parameter once songs are available
  useEffect(() => {
    if (typeof window === 'undefined' || songs.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const encoded = params.get('setlist');
    if (!encoded) return;
    const decoded = decodeShareableSetlist(encoded);
    if (!decoded) return;
    const validIds = decoded.songIds.filter((id) => songs.some((s) => s.id === id));
    if (validIds.length === 0) return;
    setOrderedIds(validIds);
    setCuesBySongId(decoded.cues || {});
    setOverridesBySongId(decoded.overrides || {});
    setSetlistNameInput(decoded.name);
    setActiveSetlistId(null);
    setFeedbackMessage(`Repertorio compartido "${decoded.name}" cargado (${validIds.length} temas).`);
    setTimeout(() => setFeedbackMessage(null), 3500);
  }, [songs]);

  useEffect(() => {
    let isMounted = true;
    const hydrateAndSyncSetlists = async () => {
      try {
        await StorageService.init();
        if (!isMounted) return;
        setSavedSetlists(StorageService.getSetlists());

        const remoteRes = await GitHubSyncService.syncSetlistsFromRemote(
          token,
          GitHubSyncService.getRemoteConfig(user?.login)
        );
        if (isMounted && remoteRes.success && remoteRes.hasChanges) {
          setSavedSetlists(remoteRes.setlists);
        }
      } catch (err) {
        console.warn('Failed to hydrate/sync setlists:', err);
      }
    };
    void hydrateAndSyncSetlists();

    return () => {
      isMounted = false;
    };
  }, [token, user?.login]);

  const songById = useMemo(() => {
    const map = new Map<string, Song>();
    songs.forEach(s => map.set(s.id, s));
    return map;
  }, [songs]);

  const orderedSelectedSongs = useMemo(() => {
    return orderedIds
      .map(id => songById.get(id))
      .filter((s): s is Song => Boolean(s));
  }, [orderedIds, songById]);

  const totalDurationLabel = useMemo(() => {
    const totalSec = orderedSelectedSongs.reduce(
      (sum, s) => sum + parseDurationSeconds(s),
      0
    );
    return formatTotalDuration(totalSec);
  }, [orderedSelectedSongs]);

  const handleSelectAll = () => {
    setOrderedIds(alphabeticalSongs.map(s => s.id));
  };

  const handleDeselectAll = () => {
    setOrderedIds([]);
  };

  const handleToggleSong = (id: string) => {
    setOrderedIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  };

  const handleMoveSong = (index: number, direction: -1 | 1) => {
    setOrderedIds(prev => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleCueChange = (songId: string, cue: string) => {
    setCuesBySongId(prev => ({
      ...prev,
      [songId]: cue
    }));
  };

  const handleSaveSetlist = () => {
    if (orderedSelectedSongs.length === 0) return;
    const trimmedName = setlistNameInput.trim() || `Repertorio ${savedSetlists.length + 1}`;
    const newEntry: SavedSetlist = {
      id: activeSetlistId || `setlist-${Date.now()}`,
      name: trimmedName,
      songIds: orderedSelectedSongs.map(s => s.id),
      cues: cuesBySongId,
      overrides: overridesBySongId,
      updatedAt: new Date().toISOString()
    };

    const updatedList = StorageService.upsertSetlist(newEntry);
    setSavedSetlists(updatedList);
    setActiveSetlistId(newEntry.id);
    setSetlistNameInput(trimmedName);
    setFeedbackMessage(`Repertorio "${trimmedName}" guardado.`);
    setTimeout(() => setFeedbackMessage(null), 2600);

    if (isAuthor && GitHubSyncService.isAutoCommitEnabled() && (token || (isServerCookieAuthActive() && isRuntimeAuthorVerified()))) {
      void GitHubSyncService.pushMetadataFiles(
        `feat(setlists): guardar repertorio "${trimmedName}"`,
        token,
        GitHubSyncService.getRemoteConfig(user?.login),
        { setlists: updatedList }
      ).then(res => {
        if (res.success) {
          setFeedbackMessage(`Repertorio "${trimmedName}" guardado y sincronizado en GitHub.`);
          setTimeout(() => setFeedbackMessage(null), 2800);
        }
      }).catch(() => {});
    }
  };

  const handleLoadSetlist = (setlist: SavedSetlist) => {
    const validIds = setlist.songIds.filter(id => songById.has(id));
    setOrderedIds(validIds);
    setCuesBySongId(setlist.cues || {});
    setOverridesBySongId(setlist.overrides || {});
    setActiveSetlistId(setlist.id);
    setSetlistNameInput(setlist.name);
    setFeedbackMessage(`Repertorio "${setlist.name}" cargado (${validIds.length} temas).`);
    setTimeout(() => setFeedbackMessage(null), 2400);
  };

  const handleDeleteSetlist = (id: string) => {
    const target = savedSetlists.find(s => s.id === id);
    const updatedList = StorageService.deleteSetlist(id);
    setSavedSetlists(updatedList);
    if (activeSetlistId === id) {
      setActiveSetlistId(null);
    }
    if (isAuthor && GitHubSyncService.isAutoCommitEnabled() && (token || (isServerCookieAuthActive() && isRuntimeAuthorVerified()))) {
      void GitHubSyncService.pushMetadataFiles(
        `delete(setlists): eliminar repertorio "${target?.name || id}"`,
        token,
        GitHubSyncService.getRemoteConfig(user?.login),
        { setlists: updatedList }
      ).catch(() => {});
    }
  };

  const handlePrint = () => {
    if (orderedSelectedSongs.length === 0) return;
    setIsPrinting(true);
    setFeedbackMessage('Preparando edición atril...');

    setTimeout(() => {
      exportSongbookToAtrilPrint(orderedSelectedSongs, {
        title: siteMetadata.name,
        subtitle: siteMetadata.subtitle,
        author: 'Tony',
        includeCover,
        includeIndex,
        includeNotes,
        includeLooperSheet,
        looperPedalProfile: 'rc20xl',
        showChords,
        chordPosition,
        accidentalPreference,
        columnLayout,
        fontSize: 'base'
      });
      setIsPrinting(false);
      setFeedbackMessage(null);
    }, 150);
  };

  const handleExportPdf = async () => {
    if (orderedSelectedSongs.length === 0) return;
    setIsExportingPdf(true);
    setFeedbackMessage('Generando archivo PDF...');

    try {
      await exportSongbookToPdfFile(orderedSelectedSongs, {
        title: siteMetadata.name,
        subtitle: siteMetadata.subtitle,
        author: 'Tony',
        includeCover,
        includeIndex,
        includeNotes,
        includeLooperSheet,
        looperPedalProfile: 'rc20xl',
        showChords,
        chordPosition,
        accidentalPreference,
        columnLayout,
        fontSize: 'base'
      });
      setFeedbackMessage('PDF generado con éxito');
      setTimeout(() => setFeedbackMessage(null), 3000);
    } catch (err) {
      console.error('Error exportando PDF:', err);
      setFeedbackMessage('Error al generar PDF. Prueba con la opción Imprimir.');
      setTimeout(() => setFeedbackMessage(null), 4000);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleExportZip = async () => {
    if (orderedSelectedSongs.length === 0) return;
    setIsExportingZip(true);
    setFeedbackMessage('Generando paquete ZIP (PDF + ChordPro + Letras + CSV)...');
    try {
      await exportSetlistZipBundle(orderedSelectedSongs, {
        setlistName: setlistNameInput.trim() || siteMetadata.name,
        cuesBySongId,
        overridesBySongId,
        accidentalPreference,
        songbookOptions: {
          title: setlistNameInput.trim() || siteMetadata.name,
          subtitle: siteMetadata.subtitle,
          author: 'Tony',
          includeCover,
          includeIndex,
          includeNotes,
          includeLooperSheet,
          looperPedalProfile: 'rc20xl',
          showChords,
          chordPosition,
          accidentalPreference,
          columnLayout,
          fontSize: 'base'
        }
      });
      setFeedbackMessage('Paquete ZIP descargado con éxito.');
      setTimeout(() => setFeedbackMessage(null), 3000);
    } catch (err) {
      console.error('Error exportando ZIP:', err);
      setFeedbackMessage('No se pudo generar el archivo ZIP del repertorio.');
      setTimeout(() => setFeedbackMessage(null), 4000);
    } finally {
      setIsExportingZip(false);
    }
  };

  const handlePrintQuickSheet = () => {
    if (orderedSelectedSongs.length === 0) return;
    printQuickSetlistSheet(orderedSelectedSongs, {
      setlistName: setlistNameInput.trim() || 'Repertorio de Escenario',
      cuesBySongId,
      overridesBySongId,
      accidentalPreference
    });
  };

  return (
    <div className="max-w-[1200px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 animate-fade-in">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6 pb-4 border-b border-[var(--border-subtle)]">
        <PageBackNav />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsShareModalOpen(true)}
            disabled={orderedSelectedSongs.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] rounded-lg transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
            title="Compartir repertorio mediante enlace comprimido y código QR"
          >
            <Share2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>{t('songbook.shareQr')}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsStageModeOpen(true)}
            disabled={orderedSelectedSongs.length === 0}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg transition-colors cursor-pointer shadow-sm disabled:opacity-40 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{t('songbook.startLive')}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsListeningQueueOpen(true)}
            disabled={orderedSelectedSongs.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] rounded-lg transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
            title="Escuchar las canciones seleccionadas en cola continua con letras sincronizadas"
          >
            <Headphones className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>{t('songbook.listeningMode')}</span>
          </button>

          <button
            type="button"
            onClick={handlePrintQuickSheet}
            disabled={orderedSelectedSongs.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] rounded-lg transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
            title="Imprimir hoja rápida de concierto en 1 página A4 (orden, tono, cejilla, BPM y acumulado)"
          >
            <ClipboardList className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>{t('songbook.quickSheet')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportZip()}
            disabled={orderedSelectedSongs.length === 0 || isExportingZip}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] rounded-lg transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
            title="Descargar paquete ZIP con PDF de atril, archivos .cho (ChordPro), letras planas, CSV y JSON"
          >
            <Archive className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>{isExportingZip ? t('songbook.packingZip') : t('songbook.exportZip')}</span>
          </button>

          <button
            onClick={handleExportPdf}
            disabled={orderedSelectedSongs.length === 0 || isExportingPdf}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-medium)] rounded-lg transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
          >
            <FileDown className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>Descargar PDF</span>
          </button>

          <button
            onClick={handlePrint}
            disabled={orderedSelectedSongs.length === 0 || isPrinting}
            className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors cursor-pointer shadow-sm disabled:opacity-40 whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span>Imprimir / PDF Atril</span>
          </button>
        </div>
      </div>

      <div className="mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="text-xs font-mono uppercase tracking-widest text-[var(--accent-primary)] font-semibold mb-1">
            {t('songbook.heading')}
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
            Cancionero y Setlists de Concierto
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Ordena tu repertorio, añade avisos de cambio entre temas, lánzalo en Modo Escenario o exporta el libreto A4/PDF.
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-3.5 py-2 rounded-xl shrink-0">
          <span>
            <strong className="text-[var(--text-primary)]">{orderedSelectedSongs.length}</strong> temas
          </span>
          <span className="text-[var(--text-muted)]">·</span>
          <span className="inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <strong className="text-[var(--text-primary)]">{totalDurationLabel}</strong>
          </span>
        </div>
      </div>

      {feedbackMessage && (
        <div className="mb-6 p-3.5 rounded-xl bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-xs font-medium text-[var(--accent-primary)]">
          {feedbackMessage}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-8">
        {/* Left: Song Catalog Checkboxes + Ordered Setlist Builder */}
        <div className="space-y-6">
          {/* Active Setlist Order & Cues */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-5 sm:p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm font-serif font-bold text-[var(--text-primary)] flex items-center gap-2">
                <ListMusic className="w-4 h-4 text-[var(--accent-primary)]" />
                <span>Orden del Setlist y Avisos de Escenario</span>
              </h2>
              <span className="text-xs font-mono text-[var(--text-muted)]">
                {orderedSelectedSongs.length} temas · {totalDurationLabel}
              </span>
            </div>

            {orderedSelectedSongs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-4 text-center">
                Marca canciones del catálogo inferior para construir tu repertorio de directo o libreto.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] max-h-[380px] overflow-y-auto pr-1">
                {orderedSelectedSongs.map((song, idx) => (
                  <div
                    key={song.id}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span className="w-6 text-right font-mono text-xs font-bold text-[var(--accent-primary)] shrink-0">
                        {idx + 1}.
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                          {song.title}
                        </div>
                        <div className="text-[11px] font-mono text-[var(--text-muted)] flex flex-wrap items-center gap-1.5">
                          {song.key && <span>{song.key}</span>}
                          {song.tuning && (
                            <>
                              <span>·</span>
                              <span>{song.tuning}</span>
                            </>
                          )}
                          {song.duration && (
                            <>
                              <span>·</span>
                              <span>{song.duration}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 sm:w-auto w-full">
                      <input
                        type="text"
                        value={cuesBySongId[song.id] || ''}
                        onChange={(e) => handleCueChange(song.id, e.target.value)}
                        placeholder="Aviso (ej. Cejilla traste 2, Drop D)..."
                        className="flex-1 sm:w-52 px-2.5 py-1 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                      />

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleMoveSong(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                          title="Subir en el setlist"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveSong(idx, 1)}
                          disabled={idx >= orderedSelectedSongs.length - 1}
                          className="p-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                          title="Bajar en el setlist"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Catalog Selection List */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-5 sm:p-6 shadow-sm">
            <div className="flex items-center justify-between gap-4 mb-4 pb-3 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm font-serif font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Music className="w-4 h-4 text-[var(--accent-primary)]" />
                <span>Selección desde el Catálogo</span>
                <span className="text-xs font-mono font-normal text-[var(--text-muted)]">
                  ({orderedSelectedSongs.length} de {songs.length})
                </span>
              </h2>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleSelectAll}
                  className="text-xs text-[var(--accent-primary)] hover:underline cursor-pointer"
                >
                  Todas
                </button>
                <span className="text-[var(--text-muted)]">·</span>
                <button
                  onClick={handleDeselectAll}
                  className="text-xs text-[var(--text-secondary)] hover:underline cursor-pointer"
                >
                  Ninguna
                </button>
              </div>
            </div>

            <div className="divide-y divide-[var(--border-subtle)] max-h-[380px] overflow-y-auto pr-2">
              {alphabeticalSongs.map(song => {
                const isSelected = orderedIds.includes(song.id);
                return (
                  <label
                    key={song.id}
                    className="py-2.5 px-2 hover:bg-[var(--bg-surface-subtle)] rounded-lg flex items-center justify-between gap-3 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSong(song.id)}
                        className="rounded text-[var(--accent-primary)] accent-[var(--accent-primary)]"
                      />
                      <div className="truncate">
                        <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {song.title}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-2">
                          {song.key && <span className="font-mono">[{song.key}]</span>}
                          {song.duration && <span className="font-mono">{song.duration}</span>}
                          {(song.year || song.month) && <span>{formatYearMonth(song.year, song.month, 'short')}</span>}
                          {song.status !== 'published' && (
                            <span className="text-amber-500 font-mono">
                              ({song.status === 'draft' ? 'Borrador' : 'Inédita'})
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Saved Setlists + Layout & Formatting Options */}
        <div className="space-y-6">
          {/* Save / Load Setlists */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-5 shadow-sm space-y-3.5">
            <h3 className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] font-semibold flex items-center gap-2">
              <BookmarkPlus className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>{t('songbook.savedSetlists')}</span>
            </h3>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={setlistNameInput}
                onChange={(e) => setSetlistNameInput(e.target.value)}
                placeholder="Nombre del bolo (ej. Sala Galileo)..."
                className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
              <button
                type="button"
                onClick={handleSaveSetlist}
                disabled={orderedSelectedSongs.length === 0}
                className="px-3 py-1.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] text-xs font-semibold cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                Guardar
              </button>
            </div>

            {savedSetlists.length > 0 && (
              <div className="divide-y divide-[var(--border-subtle)] max-h-44 overflow-y-auto pt-1">
                {savedSetlists.map(sl => (
                  <div
                    key={sl.id}
                    className={`py-2 flex items-center justify-between gap-2 text-xs ${
                      activeSetlistId === sl.id ? 'text-[var(--accent-primary)] font-semibold' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleLoadSetlist(sl)}
                      className="text-left flex-1 truncate hover:underline cursor-pointer"
                    >
                      {sl.name} <span className="font-mono text-[10px] text-[var(--text-muted)]">({sl.songIds.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSetlist(sl.id)}
                      className="p-1 text-[var(--text-muted)] hover:text-red-500 cursor-pointer"
                      title="Eliminar repertorio"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Formatting Options */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-5 shadow-sm space-y-4">
            <h3 className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] font-semibold flex items-center gap-2">
              <Settings2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Opciones del Libreto</span>
            </h3>

            <div className="space-y-3 text-xs">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[var(--text-secondary)]">Incluir Portada de Cancionero</span>
                <input
                  type="checkbox"
                  checked={includeCover}
                  onChange={(e) => setIncludeCover(e.target.checked)}
                  className="accent-[var(--accent-primary)]"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[var(--text-secondary)]">Incluir Índice de Contenidos</span>
                <input
                  type="checkbox"
                  checked={includeIndex}
                  onChange={(e) => setIncludeIndex(e.target.checked)}
                  className="accent-[var(--accent-primary)]"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[var(--text-secondary)]">Mostrar Acordes en Letras</span>
                <input
                  type="checkbox"
                  checked={showChords}
                  onChange={(e) => setShowChords(e.target.checked)}
                  className="accent-[var(--accent-primary)]"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[var(--text-secondary)]">Incluir Notas de Composición</span>
                <input
                  type="checkbox"
                  checked={includeNotes}
                  onChange={(e) => setIncludeNotes(e.target.checked)}
                  className="accent-[var(--accent-primary)]"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[var(--text-secondary)]">Guía de Looper (RC-20XL)</span>
                <input
                  type="checkbox"
                  checked={includeLooperSheet}
                  onChange={(e) => setIncludeLooperSheet(e.target.checked)}
                  className="accent-[var(--accent-primary)]"
                />
              </label>
            </div>

            <div className="pt-3 border-t border-[var(--border-subtle)] text-xs">
              <span className="block text-[var(--text-muted)] mb-1.5">Disposición en atril:</span>
              <div className="grid grid-cols-3 gap-1.5">
                {([
                  { value: 'auto', label: 'Auto (2 col.)' },
                  { value: 2, label: '2 columnas' },
                  { value: 1, label: '1 columna' }
                ] as const).map((opt) => (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => setColumnLayout(opt.value)}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border text-center transition-colors cursor-pointer ${
                      columnLayout === opt.value
                        ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                        : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-[var(--text-muted)] mt-1.5">
                En modo automático usa 2 columnas si los versos caben para minimizar hojas impresas.
              </p>
            </div>

            {showChords && (
              <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3 text-xs">
                <div>
                  <span className="block text-[var(--text-muted)] mb-1">Posición de acordes:</span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setChordPosition('above')}
                      className={`py-1.5 px-2 rounded-lg text-xs font-medium border text-center transition-colors cursor-pointer ${
                        chordPosition === 'above'
                          ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                          : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      Sobre la letra
                    </button>
                    <button
                      type="button"
                      onClick={() => setChordPosition('inline')}
                      className={`py-1.5 px-2 rounded-lg text-xs font-medium border text-center transition-colors cursor-pointer ${
                        chordPosition === 'inline'
                          ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                          : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      En línea [Am]
                    </button>
                  </div>
                </div>

                <div>
                  <span className="block text-[var(--text-muted)] mb-1">Alteraciones:</span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setAccidentalPreference('sharps')}
                      className={`py-1.5 px-2 rounded-lg text-xs font-mono border text-center transition-colors cursor-pointer ${
                        accidentalPreference === 'sharps'
                          ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                          : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      Sostenidos (#)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAccidentalPreference('flats')}
                      className={`py-1.5 px-2 rounded-lg text-xs font-mono border text-center transition-colors cursor-pointer ${
                        accidentalPreference === 'flats'
                          ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                          : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      Bemoles (b)
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {isStageModeOpen && orderedSelectedSongs.length > 0 && (
        <StageModeOverlay
          items={orderedSelectedSongs.map(song => ({
            song,
            cue: cuesBySongId[song.id]?.trim() || undefined,
            semitones: overridesBySongId[song.id]?.semitones,
            capoFret: overridesBySongId[song.id]?.capoFret
          }))}
          accidentalPreference={accidentalPreference}
          onSemitonesChange={(semitones, activeSong) => {
            setOverridesBySongId((prev) => ({
              ...prev,
              [activeSong.id]: { ...prev[activeSong.id], semitones }
            }));
          }}
          onCapoChange={(capoFret, activeSong) => {
            setOverridesBySongId((prev) => ({
              ...prev,
              [activeSong.id]: { ...prev[activeSong.id], capoFret }
            }));
          }}
          onClose={() => setIsStageModeOpen(false)}
        />
      )}

      <ShareQrModal
        isOpen={isShareModalOpen}
        title={setlistNameInput.trim() || `Repertorio (${orderedSelectedSongs.length} temas)`}
        subtitle={`${orderedSelectedSongs.length} canciones · ${totalDurationLabel} · Incluye orden, avisos y tono/cejilla`}
        url={buildShareableSetlistUrl({
          name: setlistNameInput.trim() || `Repertorio (${orderedSelectedSongs.length} temas)`,
          songIds: orderedSelectedSongs.map((s) => s.id),
          cues: cuesBySongId,
          overrides: overridesBySongId
        })}
        onClose={() => setIsShareModalOpen(false)}
      />

      <ListeningQueueModal
        isOpen={isListeningQueueOpen}
        title={setlistNameInput.trim() || `Repertorio (${orderedSelectedSongs.length} temas)`}
        subtitle={`${orderedSelectedSongs.length} canciones · ${totalDurationLabel}`}
        items={orderedSelectedSongs.map((song, idx) => ({
          song,
          audioUrl: song.audioUrl,
          trackNumber: idx + 1
        }))}
        onClose={() => setIsListeningQueueOpen(false)}
      />
    </div>
  );
};
