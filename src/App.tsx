import { useEffect, useCallback, useState } from 'react';
import { Song, SavedAudioAnalysis } from './types/song';
import { ChordSegment } from './lib/audio/chords';
import { Album, AlbumCoverCommitPayload } from './types/album';
import { StorageService } from './services/storageService';
import { PushResult } from './services/githubSyncService';
import { SONGWRITING_TEMPLATES } from './utils/songwriterHelper';
import { buildUniqueSlugForSong, findDuplicateSongByTitle } from './utils/songSlug';
import { fetchSetupPublicStatus, hasLocalStaticConfiguredUser } from './services/setupService';

// Contexts
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { NavigationProvider, useAppNavigation } from './context/NavigationContext';
import { LocaleProvider } from './context/LocaleContext';

// Hooks
import { useSongsManager } from './hooks/useSongsManager';
import { useAlbumsManager } from './hooks/useAlbumsManager';
import { useSongCatalog } from './hooks/useSongCatalog';
import { useAppModals } from './hooks/useAppModals';
import {
  KeyboardShortcutsProvider,
  useKeyboardShortcuts,
  GLOBAL_SHORTCUTS,
  SHORTCUT_PRIORITY
} from './hooks/useKeyboardShortcuts';

// Architectural Components
import { AppLayout } from './components/layout/AppLayout';
import { AppRouter } from './components/routing/AppRouter';
import { AppModals } from './components/modals/AppModals';
import { ErrorBoundary } from './components/ErrorBoundary';

function CancioneroApp() {
  const { isAuthor, token, user, isVerifyingSession } = useAuth();
  const { currentRoute, navigate } = useAppNavigation();
  const { toggleTheme } = useTheme();
  const { register, unregister } = useKeyboardShortcuts();

  // Modals management
  const modals = useAppModals();

  // Only reveal the footer setup link to unauthenticated visitors on true first-run (no user configured)
  const [isFirstRunUnconfigured, setIsFirstRunUnconfigured] = useState(false);
  useEffect(() => {
    let active = true;
    const probe = async () => {
      const status = await fetchSetupPublicStatus();
      if (!active) return;
      if (status) {
        setIsFirstRunUnconfigured(!status.hasConfiguredUser);
      } else {
        setIsFirstRunUnconfigured(!hasLocalStaticConfiguredUser());
      }
    };
    void probe();
    return () => {
      active = false;
    };
  }, []);

  // Songs data management
  const songsManager = useSongsManager({
    token,
    userLogin: user?.login,
    isAuthor,
    isVerifyingSession,
    onOpenAuthModal: modals.openAuthModal
  });

  // Albums data management
  const albumsManager = useAlbumsManager({
    isAuthor,
    isVerifyingSession,
    token,
    userLogin: user?.login,
    onOpenAuthModal: modals.openAuthModal,
    onShowToast: modals.setGitToast,
    onGitStatusChanged: songsManager.checkGitStatus
  });

  // Catalog search & filter state
  const catalog = useSongCatalog({
    songs: songsManager.songs,
    albums: albumsManager.albums,
    isAuthor,
    onNavigateToCatalog: (section) => {
      if (section) {
        if (currentRoute.name !== 'catalog' || currentRoute.section !== section) {
          navigate({ name: 'catalog', section });
        }
      } else if (currentRoute.name !== 'catalog' || currentRoute.section) {
        navigate({ name: 'catalog' });
      }
    },
    onOpenAuthModal: modals.openAuthModal
  });

  // Dynamic document title based on route
  useEffect(() => {
    if (currentRoute.name === 'song-detail') {
      const s = songsManager.songs.find(item => item.id === currentRoute.songId);
      if (s) {
        document.title = `${s.title} - Cancionero de versos perdidos`;
        return;
      }
    } else if (currentRoute.name === 'album-detail') {
      const a = albumsManager.albums.find(item => item.id === currentRoute.albumId);
      if (a) {
        document.title = `${a.title} - Álbum - Cancionero de versos perdidos`;
        return;
      }
    } else if (currentRoute.name === 'albums') {
      document.title = `Discografía & Álbumes - Cancionero de versos perdidos`;
      return;
    } else if (currentRoute.name === 'song-new') {
      document.title = `Nueva Canción - Cancionero de versos perdidos`;
      return;
    } else if (currentRoute.name === 'album-new') {
      document.title = `Nuevo Álbum - Cancionero de versos perdidos`;
      return;
    } else if (currentRoute.name === 'video-visualizer') {
      document.title = `Generador de Vídeo para YouTube - Cancionero de versos perdidos`;
      return;
    } else if (currentRoute.name === 'docs') {
      return;
    } else if (currentRoute.name === 'author-guide') {
      document.title = `Guía de Codificación del Autor - Cancionero de versos perdidos`;
      return;
    } else if (currentRoute.name === 'setup-wizard') {
      document.title = `Asistente de Configuración - Cancionero de versos perdidos`;
      return;
    }
    document.title = `Cancionero de versos perdidos`;
  }, [currentRoute, songsManager.songs, albumsManager.albums]);

  // Visualizer trigger
  const handleOpenVisualizer = useCallback((targetSong?: Song) => {
    if (!isAuthor) {
      modals.openAuthModal();
      return;
    }
    const songToView =
      targetSong ||
      (currentRoute.name === 'song-detail' ? songsManager.songs.find(item => item.id === currentRoute.songId) : null) ||
      songsManager.songs[0] ||
      null;

    if (songToView) {
      modals.openVisualizer(songToView);
    }
  }, [isAuthor, currentRoute, songsManager.songs, modals]);

  // Global Keyboard Shortcuts registration
  useEffect(() => {
    register('new-song', {
      ...GLOBAL_SHORTCUTS.newSong,
      callback: () => {
        if (isAuthor) modals.openQuickStart();
        else modals.openAuthModal();
      },
      description: GLOBAL_SHORTCUTS.newSong.description,
    });

    register('toggle-theme', {
      ...GLOBAL_SHORTCUTS.toggleTheme,
      callback: toggleTheme,
      description: GLOBAL_SHORTCUTS.toggleTheme.description,
    });

    register('git-sync', {
      ...GLOBAL_SHORTCUTS.toggleGitSync,
      callback: () => {
        if (isAuthor) navigate({ name: 'git-sync' });
        else modals.openAuthModal();
      },
      description: GLOBAL_SHORTCUTS.toggleGitSync.description,
    });

    register('show-shortcuts', {
      ...GLOBAL_SHORTCUTS.showKeyboardShortcuts,
      callback: modals.openKeyboardShortcuts,
      description: GLOBAL_SHORTCUTS.showKeyboardShortcuts.description,
    });

    register('close-modal', {
      ...GLOBAL_SHORTCUTS.closeModal,
      priority: SHORTCUT_PRIORITY.MODAL,
      when: () => modals.hasOpenModal,
      callback: modals.closeAllModals,
      description: GLOBAL_SHORTCUTS.closeModal.description,
    });

    return () => {
      unregister('new-song');
      unregister('toggle-theme');
      unregister('git-sync');
      unregister('show-shortcuts');
      unregister('close-modal');
    };
  }, [isAuthor, register, unregister, toggleTheme, navigate, modals]);

  // Sync active global modal marker for page-level Escape/Spacebar coordination
  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return;
    if (modals.hasOpenModal) {
      document.body.dataset.modalOpen = 'true';
    } else {
      delete document.body.dataset.modalOpen;
    }
    return () => {
      delete document.body.dataset.modalOpen;
    };
  }, [modals.hasOpenModal]);

  // Surface browser IndexedDB / localStorage quota warnings clearly
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const handleQuotaWarning = () => {
      modals.setGitToast({
        id: `toast-quota-${Date.now()}`,
        type: 'warning',
        title: 'Almacenamiento local casi lleno',
        message: 'El navegador informó límite de espacio al guardar datos locales. Exporta un respaldo JSON o libera maquetas de audio antiguas.'
      });
    };
    window.addEventListener('cancionero:storage-quota-exceeded', handleQuotaWarning);
    return () => window.removeEventListener('cancionero:storage-quota-exceeded', handleQuotaWarning);
  }, [modals]);

  // Quick Start Handlers
  const handleStartWithLyrics = useCallback(() => {
    if (!isAuthor) {
      modals.openAuthModal();
      return;
    }
    modals.setPendingAudioFile(null);
    modals.closeQuickStart();
    navigate({ name: 'song-new' });
  }, [isAuthor, modals, navigate]);

  const handleStartWithAudioFile = useCallback((file: File) => {
    if (!isAuthor) {
      modals.openAuthModal();
      return;
    }
    modals.setPendingAudioFile(file);
    modals.closeQuickStart();
    navigate({ name: 'song-new' });
  }, [isAuthor, modals, navigate]);

  const handleStartWithTemplate = useCallback((template: typeof SONGWRITING_TEMPLATES[0]) => {
    if (!isAuthor) {
      modals.openAuthModal();
      return;
    }
    modals.setPendingAudioFile(null);
    modals.closeQuickStart();

    const createAndOpenTemplateSong = (resolvedTitle: string, resolvedSlug: string) => {
      const now = new Date().toISOString();
      const newSong: Song = {
        id: resolvedSlug,
        title: resolvedTitle,
        status: 'draft',
        year: new Date().getFullYear(),
        genre: 'Canción de Autor',
        key: template.key,
        tempo: template.tempo,
        timeSignature: template.timeSignature,
        tuning: 'Estándar (EADGBE)',
        tags: ['acústico', 'composición'],
        lyrics: template.lyrics,
        notes: template.description,
        createdAt: now,
        updatedAt: now
      };
      const updated = StorageService.upsertSong(newSong);
      songsManager.setSongs(updated);
      songsManager.checkGitStatus();
      navigate({ name: 'song-edit', songId: newSong.id });
    };

    const duplicateSong = findDuplicateSongByTitle(template.title, songsManager.songs);
    if (duplicateSong) {
      modals.setPendingDuplicateCreation({
        attemptedTitle: template.title,
        conflictingSong: duplicateSong,
        onKeepWithDiscriminator: (resolvedTitle, resolvedSlug) => {
          modals.setPendingDuplicateCreation(null);
          createAndOpenTemplateSong(resolvedTitle, resolvedSlug);
        },
        onDiscard: () => {
          modals.setPendingDuplicateCreation(null);
        }
      });
      return;
    }

    createAndOpenTemplateSong(
      template.title,
      buildUniqueSlugForSong(template.title, songsManager.songs)
    );
  }, [isAuthor, modals, navigate, songsManager]);

  // Audio Analyzer creation handler
  const handleCreateSongFromAudio = useCallback((data: {
    title?: string;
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
    if (!isAuthor) {
      modals.openAuthModal();
      return;
    }

    const baseTitle = (data.title || '').trim() || 'Nueva Composición';
    const offsetNote = typeof data.tempoOffset === 'number' && data.tempoOffset > 0
      ? ` (offset 1er beat: ${data.tempoOffset.toFixed(3)}s)`
      : '';
    const initialNotes = data.chordProgression
      ? `Progresión armónica detectada: ${data.chordProgression}${offsetNote}`
      : (offsetNote ? `Offset primer beat: ${data.tempoOffset?.toFixed(3)}s` : undefined);

    const createAndOpenDetectedSong = (resolvedTitle: string, resolvedSlug: string) => {
      const now = new Date().toISOString();
      const detectedSong: Song = {
        id: resolvedSlug,
        title: resolvedTitle,
        status: 'draft',
        year: new Date().getFullYear(),
        genre: 'Canción de Autor',
        key: data.key || 'Am',
        tempo: data.tempo || 96,
        timeSignature: data.timeSignature || '4/4',
        tuning: data.tuning || 'Estándar (EADGBE)',
        audioUrl: data.audioUrl,
        notes: initialNotes,
        tags: ['acústico', 'maqueta'],
        lyrics: data.suggestedLyricsChords || `## Estrofa 1\n[${data.key || 'Am'}] Primer verso...\n[C] Segundo verso\n\n## Estribillo\n[G] Y el estribillo asciende...`,
        audioAnalysis: data.audioAnalysis,
        createdAt: now,
        updatedAt: now
      };

      const updated = StorageService.upsertSong(detectedSong);
      songsManager.setSongs(updated);
      songsManager.checkGitStatus();
      navigate({ name: 'song-edit', songId: detectedSong.id });
    };

    const duplicateSong = findDuplicateSongByTitle(baseTitle, songsManager.songs);
    if (duplicateSong) {
      modals.setPendingDuplicateCreation({
        attemptedTitle: baseTitle,
        conflictingSong: duplicateSong,
        onKeepWithDiscriminator: (resolvedTitle, resolvedSlug) => {
          modals.setPendingDuplicateCreation(null);
          createAndOpenDetectedSong(resolvedTitle, resolvedSlug);
        },
        onDiscard: () => {
          modals.setPendingDuplicateCreation(null);
        }
      });
      return;
    }

    createAndOpenDetectedSong(
      baseTitle,
      buildUniqueSlugForSong(baseTitle, songsManager.songs)
    );
  }, [isAuthor, modals, navigate, songsManager]);

  // Rename & Delete callbacks
  const handleRenameSuccess = useCallback((renamedSong: Song, updatedSongs: Song[]) => {
    songsManager.setSongs(updatedSongs);
    albumsManager.handleAlbumsUpdated(StorageService.getAlbums());
    songsManager.checkGitStatus();
    modals.closeRename();
    if (currentRoute.name === 'song-detail') {
      navigate({ name: 'song-detail', songId: renamedSong.id }, { replace: true });
    }
  }, [songsManager, albumsManager, modals, currentRoute, navigate]);

  const handleDeleteSuccess = useCallback((deletedSong: Song, updatedSongs: Song[], pushResult?: PushResult) => {
    songsManager.setSongs(updatedSongs);
    albumsManager.handleAlbumsUpdated(StorageService.getAlbums());
    songsManager.checkGitStatus();
    modals.closeDelete();
    if (currentRoute.name === 'song-detail' && currentRoute.songId === deletedSong.id) {
      navigate({ name: 'catalog' }, { replace: true });
    }
    if (pushResult) {
      if (pushResult.success) {
        modals.setGitToast({
          id: `toast-delete-${Date.now()}`,
          type: 'success',
          title: 'Canción eliminada en GitHub 🚀',
          message: pushResult.message,
          commitHash: pushResult.commitSha,
          commitUrl: pushResult.commitUrl,
          targetRepo: pushResult.targetRepo
        });
      } else if (pushResult.requiresPermissions) {
        modals.setGitToast({
          id: `toast-delete-${Date.now()}`,
          type: 'warning',
          title: 'Permisos de GitHub Requeridos',
          message: pushResult.message,
          requiresPermissions: true,
          targetRepo: pushResult.targetRepo,
          actionLabel: 'Revisar Token en GitHub',
          onAction: () => modals.openAuthModal()
        });
      } else {
        modals.setGitToast({
          id: `toast-delete-${Date.now()}`,
          type: 'error',
          title: 'Error al eliminar en GitHub',
          message: pushResult.message,
          targetRepo: pushResult.targetRepo
        });
      }
    }
  }, [songsManager, albumsManager, modals, currentRoute, navigate]);

  const handleSongRestored = useCallback((restoredSong: Song) => {
    const song = songsManager.handleSongRestored(restoredSong);
    modals.openHistory(song);
  }, [songsManager, modals]);

  const handleImportSongsWithAlbum = useCallback((importedSongs: Song[], importedAlbum?: Album) => {
    songsManager.handleImportSongs(importedSongs);
    if (importedAlbum) {
      albumsManager.handleAlbumsUpdated(StorageService.getAlbums());
    }
  }, [songsManager, albumsManager]);

  const handleOpenAssignToAlbum = useCallback((target: Song | Song[]) => {
    if (!isAuthor) {
      modals.openAuthModal();
      return;
    }
    modals.openAssignToAlbum(Array.isArray(target) ? target : [target]);
  }, [isAuthor, modals]);

  const handleBatchAddSongsToAlbum = useCallback(async (album: Album, selectedSongs: Song[]) => {
    await albumsManager.handleAssignSongsToAlbum(
      { kind: 'existing', albumId: album.id },
      selectedSongs,
      {
        currentSongs: songsManager.songs,
        onUpdateSongs: songsManager.setSongs
      }
    );
  }, [albumsManager, songsManager.songs, songsManager.setSongs]);

  // Active song for SEO meta tags
  const activeDetailSong =
    currentRoute.name === 'song-detail'
      ? songsManager.songs.find(s => s.id === currentRoute.songId) || null
      : null;

  return (
    <>
      <AppLayout
        activeSong={activeDetailSong}
        activeTab={catalog.activeNavTab}
        activeRouteName={currentRoute.name}
        isAlbumsActive={
          currentRoute.name === 'albums' ||
          currentRoute.name === 'album-detail' ||
          currentRoute.name === 'album-new' ||
          currentRoute.name === 'album-edit'
        }
        hasUncommittedChanges={songsManager.hasUncommittedChanges}
        pendingPushQueue={songsManager.pendingPushQueue}
        isAuthor={isAuthor}
        onOpenNewSong={() => {
          if (isAuthor) modals.openQuickStart();
          else modals.openAuthModal();
        }}
        onOpenNewAlbum={() => {
          if (isAuthor) navigate({ name: 'album-new' });
          else modals.openAuthModal();
        }}
        onOpenSpotifyImport={() => {
          if (isAuthor) navigate({ name: 'spotify-import' });
          else modals.openAuthModal();
        }}
        onOpenGitModal={() => {
          if (isAuthor) navigate({ name: 'git-sync' });
          else modals.openAuthModal();
        }}
        onSelectTab={catalog.handleNavSelect}
        onSelectAlbums={() => navigate({ name: 'albums' })}
        onOpenAbout={() => navigate({ name: 'about' })}
        onOpenAuthModal={modals.openAuthModal}
        onOpenAudioAnalyzer={isAuthor ? () => navigate({ name: 'audio-analyzer' }) : undefined}
        onOpenSongbook={() => navigate({ name: 'songbook' })}
        onOpenVideoVisualizer={isAuthor ? () => {
          if (currentRoute.name === 'song-detail' && currentRoute.songId) {
            navigate({ name: 'video-visualizer', songId: currentRoute.songId });
          } else {
            navigate({ name: 'video-visualizer' });
          }
        } : undefined}
        onOpenChordDictionary={() => navigate({ name: 'chord-dictionary' })}
        onOpenScaleDictionary={() => navigate({ name: 'scale-dictionary' })}
        onOpenAlgorithmLab={() => navigate({ name: 'algorithm-lab' })}
        onOpenLooperGuide={() => {
          if (currentRoute.name === 'song-detail' && currentRoute.songId) {
            navigate({ name: 'looper-guide', songId: currentRoute.songId });
          } else {
            navigate({ name: 'looper-guide' });
          }
        }}
        onOpenDocs={() => navigate({ name: 'docs' })}
        onOpenAuthorGuide={() => navigate({ name: 'author-guide' })}
        onOpenSetupWizard={() => navigate({ name: 'setup-wizard' })}
        showSetupLinkPublic={isFirstRunUnconfigured}
      >
        <AppRouter
          currentRoute={currentRoute}
          songs={songsManager.songs}
          albums={albumsManager.albums}
          isAuthor={isAuthor}
          isVerifyingSession={isVerifyingSession}
          catalog={catalog}
          pendingAudioFile={modals.pendingAudioFile}
          onSaveSong={(song, pushResult) =>
            songsManager.handleSaveSong(
              song,
              pushResult,
              albumsManager.albums,
              albumsManager.setAlbums
            )
          }
          onDownloadMd={songsManager.handleDownloadMd}
          onSaveAlbum={(album, coverCommit?: AlbumCoverCommitPayload) =>
            albumsManager.handleSaveAlbum(
              album,
              songsManager.songs,
              songsManager.setSongs,
              coverCommit
            )
          }
          onDeleteAlbum={(album) =>
            albumsManager.handleDeleteAlbum(album, () => navigate({ name: 'albums' }, { replace: true }))
          }
          onCreateSongFromAudio={handleCreateSongFromAudio}
          onImportSongs={handleImportSongsWithAlbum}
          onSongsUpdated={songsManager.handleSongsUpdated}
          onAlbumsUpdated={albumsManager.handleAlbumsUpdated}
          onOpenEditSong={(song, tab) => {
            if (!isAuthor) modals.openAuthModal();
            else navigate({ name: 'song-edit', songId: song.id, ...(tab ? { initialTab: tab } : {}) });
          }}
          onOpenHistory={(song) => {
            if (!isAuthor) modals.openAuthModal();
            else modals.openHistory(song);
          }}
          onOpenRename={(song) => {
            if (!isAuthor) modals.openAuthModal();
            else modals.openRename(song);
          }}
          onOpenDelete={(song) => {
            if (!isAuthor) modals.openAuthModal();
            else modals.openDelete(song);
          }}
          onOpenVisualizer={handleOpenVisualizer}
          onOpenNewSong={() => {
            if (isAuthor) modals.openQuickStart();
            else modals.openAuthModal();
          }}
          onOpenAuthModal={modals.openAuthModal}
          onBatchAddSongsToAlbum={handleBatchAddSongsToAlbum}
          onAssignSongToAlbum={handleOpenAssignToAlbum}
          onBatchAssignToAlbum={handleOpenAssignToAlbum}
        />
      </AppLayout>

      <AppModals
        isAuthModalOpen={modals.isAuthModalOpen}
        onCloseAuthModal={modals.closeAuthModal}
        onOpenSetupWizard={() => navigate({ name: 'setup-wizard' })}
        isHistoryModalOpen={modals.isHistoryModalOpen}
        historySong={modals.historySong}
        onCloseHistoryModal={modals.closeHistory}
        onSongRestored={handleSongRestored}
        isAuthor={isAuthor}
        isRenameModalOpen={modals.isRenameModalOpen}
        renamingSong={modals.renamingSong}
        onCloseRenameModal={modals.closeRename}
        onRenameSuccess={handleRenameSuccess}
        isDeleteModalOpen={modals.isDeleteModalOpen}
        deletingSong={modals.deletingSong}
        onCloseDeleteModal={modals.closeDelete}
        onDeleteSuccess={handleDeleteSuccess}
        isKeyboardShortcutsOpen={modals.isKeyboardShortcutsOpen}
        onCloseKeyboardShortcuts={modals.closeKeyboardShortcuts}
        isQuickStartOpen={modals.isQuickStartOpen}
        onCloseQuickStart={modals.closeQuickStart}
        onStartWithLyrics={handleStartWithLyrics}
        onStartWithAudioFile={handleStartWithAudioFile}
        onStartWithTemplate={handleStartWithTemplate}
        gitToast={modals.gitToast || songsManager.gitToast}
        onDismissGitToast={() => {
          modals.setGitToast(null);
          songsManager.setGitToast(null);
        }}
        isVisualizerModalOpen={modals.isVisualizerModalOpen}
        visualizerSong={modals.visualizerSong}
        songs={songsManager.songs}
        albums={albumsManager.albums}
        onSelectOtherSong={(newSong) => modals.setVisualizerSong(newSong)}
        onCloseVisualizer={modals.closeVisualizer}
        pendingDeleteAlbum={albumsManager.pendingDeleteAlbum?.album || null}
        onConfirmDeleteAlbum={albumsManager.confirmDeleteAlbum}
        onCancelDeleteAlbum={albumsManager.cancelDeleteAlbum}
        pendingDuplicateCreation={modals.pendingDuplicateCreation}
        assignAlbumSongs={modals.assignAlbumSongs}
        onCloseAssignToAlbum={modals.closeAssignToAlbum}
        onAssignSongsToAlbum={async (target, targetSongs, options) => {
          await albumsManager.handleAssignSongsToAlbum(target, targetSongs, {
            ...options,
            currentSongs: songsManager.songs,
            onUpdateSongs: songsManager.setSongs
          });
        }}
        onUnlinkSongFromAlbum={async (song, albumId) => {
          await albumsManager.handleUnlinkSongFromAlbum(song, albumId, {
            currentSongs: songsManager.songs,
            onUpdateSongs: songsManager.setSongs
          });
        }}
      />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary title="Error inesperado en Cancionero">
      <ThemeProvider>
        <LocaleProvider>
          <AuthProvider>
            <NavigationProvider>
              <KeyboardShortcutsProvider>
                <CancioneroApp />
              </KeyboardShortcutsProvider>
            </NavigationProvider>
          </AuthProvider>
        </LocaleProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
