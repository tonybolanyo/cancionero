import { useState, useEffect, useCallback, useRef } from 'react';
import { Song } from '../types/song';
import { Album } from '../types/album';
import { StorageService } from '../services/storageService';
import { GitHubSyncService, PushResult } from '../services/githubSyncService';
import { songToMarkdown } from '../utils/markdownParser';
import { ToastData } from '../components/GitNotificationToast';
import { computePendingPushQueue, PendingPushQueueSummary } from '../utils/offlineQueue';
import { getSongMdFilename } from '../utils/songSlug';

const VISIBILITY_SYNC_COOLDOWN_MS = 5000;

export interface UseSongsManagerOptions {
  token: string | null;
  userLogin?: string;
  isAuthor: boolean;
  isVerifyingSession?: boolean;
  onOpenAuthModal?: () => void;
}

export function useSongsManager({
  token,
  userLogin,
  isAuthor,
  isVerifyingSession = false,
  onOpenAuthModal
}: UseSongsManagerOptions) {
  const [songs, setSongs] = useState<Song[]>(() => StorageService.getSongs());
  const [isStorageReady, setIsStorageReady] = useState<boolean>(() => StorageService.isReady());
  const [hasUncommittedChanges, setHasUncommittedChanges] = useState<boolean>(false);
  const [pendingPushQueue, setPendingPushQueue] = useState<PendingPushQueueSummary>(() => ({
    uncommittedFilesCount: 0,
    unpushedCommitsCount: 0,
    totalPendingCount: 0,
    hasPendingPush: false
  }));
  const [gitToast, setGitToast] = useState<ToastData | null>(null);
  const syncInFlightRef = useRef<boolean>(false);
  const lastVisibilitySyncAtRef = useRef<number>(0);

  const checkGitStatus = useCallback(() => {
    const status = StorageService.getGitStatus();
    const unpushedCount = StorageService.getUnpushedCommitsCount();
    const queue = computePendingPushQueue(status, unpushedCount);
    setHasUncommittedChanges(!status.isClean);
    setPendingPushQueue(queue);
  }, []);

  useEffect(() => {
    checkGitStatus();
  }, [checkGitStatus]);

  // Hydrate IndexedDB storage at boot and synchronize catalog from remote
  useEffect(() => {
    let isMounted = true;

    const syncCatalog = async (reason: 'boot' | 'visibility' = 'boot') => {
      if (syncInFlightRef.current || GitHubSyncService.isSyncInProgress()) {
        return;
      }

      if (reason === 'visibility') {
        const now = Date.now();
        if (now - lastVisibilitySyncAtRef.current < VISIBILITY_SYNC_COOLDOWN_MS) {
          return;
        }
        lastVisibilitySyncAtRef.current = now;
      }

      syncInFlightRef.current = true;
      try {
        await StorageService.init();
        if (!isMounted) return;

        const result = await GitHubSyncService.syncCatalogFromRemote(
          token,
          GitHubSyncService.getRemoteConfig(userLogin)
        );

        if (!isMounted || !result.success || !result.songs) {
          return;
        }

        if (!result.notModified) {
          setSongs(result.songs);
        }
        checkGitStatus();

        if (
          isAuthor &&
          !result.notModified &&
          result.preservedLocalIds &&
          result.preservedLocalIds.length > 0
        ) {
          setGitToast({
            id: `toast-conflict-${Date.now()}`,
            type: 'info',
            title: 'Cambios Locales Protegidos',
            message: `Se conservaron ${result.preservedLocalIds.length} canción(es) con ediciones locales más recientes frente al remoto.`
          });
        }
      } catch (err) {
        console.warn('Auto sync catalog error:', err);
      } finally {
        syncInFlightRef.current = false;
      }
    };

    const initAndSync = async () => {
      try {
        await StorageService.init();
        if (!isMounted) return;
        setIsStorageReady(true);
        setSongs(StorageService.getSongs());
        checkGitStatus();
      } catch (err) {
        console.warn('Storage init error:', err);
      }
      if (!isVerifyingSession) {
        await syncCatalog('boot');
      }
    };

    void initAndSync();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !isVerifyingSession) {
        void syncCatalog('visibility');
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      isMounted = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [token, userLogin, isAuthor, isVerifyingSession, checkGitStatus]);

  const handleSongsUpdated = useCallback((updatedSongs: Song[]) => {
    setSongs(updatedSongs);
    checkGitStatus();
  }, [checkGitStatus]);

  const handleSaveSong = useCallback((
    song: Song,
    pushResult?: PushResult,
    albums?: Album[],
    onUpdateAlbums?: (newAlbums: Album[]) => void
  ) => {
    if (!isAuthor) {
      onOpenAuthModal?.();
      return;
    }
    const updated = StorageService.upsertSong(song);
    setSongs(updated);
    checkGitStatus();

    // If song was linked to an album, ensure album tracklist is synced
    if (song.albumId && albums && onUpdateAlbums) {
      const targetAlbum = albums.find(a => a.id === song.albumId);
      if (targetAlbum) {
        const hasTrack = targetAlbum.tracks.some(t => t.songId === song.id);
        if (!hasTrack) {
          const updatedTracks = [
            ...targetAlbum.tracks,
            {
              id: `track-${Date.now()}`,
              songId: song.id,
              title: song.title,
              order: targetAlbum.tracks.length + 1,
              duration: song.duration
            }
          ];
          const updatedAlbum: Album = { ...targetAlbum, tracks: updatedTracks };
          const newAlbums = StorageService.upsertAlbum(updatedAlbum);
          onUpdateAlbums(newAlbums);
        }
      }
    }
    void StorageService.flush();

    if (pushResult) {
      if (pushResult.success) {
        setGitToast({
          id: `toast-${Date.now()}`,
          type: 'success',
          title: 'Git Push Exitoso a GitHub 🚀',
          message: pushResult.message,
          commitHash: pushResult.commitSha,
          commitUrl: pushResult.commitUrl,
          targetRepo: pushResult.targetRepo
        });
      } else if (pushResult.requiresPermissions) {
        setGitToast({
          id: `toast-${Date.now()}`,
          type: 'warning',
          title: 'Permisos de GitHub Requeridos',
          message: pushResult.message,
          requiresPermissions: true,
          targetRepo: pushResult.targetRepo,
          actionLabel: 'Revisar Token en GitHub',
          onAction: () => onOpenAuthModal?.()
        });
      } else {
        setGitToast({
          id: `toast-${Date.now()}`,
          type: 'error',
          title: 'Error de Git Push a GitHub',
          message: pushResult.message,
          targetRepo: pushResult.targetRepo
        });
      }
    }
  }, [isAuthor, onOpenAuthModal, checkGitStatus]);

  const handleDownloadMd = useCallback((song: Song) => {
    const markdown = songToMarkdown(song);
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = getSongMdFilename(song);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const handleImportSongs = useCallback((importedSongs: Song[]) => {
    if (!isAuthor) {
      onOpenAuthModal?.();
      return;
    }
    setSongs(prev => {
      const mergedMap = new Map<string, Song>(prev.map(s => [s.id, s]));
      importedSongs.forEach(song => {
        if (song && song.id) {
          mergedMap.set(song.id, song);
        }
      });
      return Array.from(mergedMap.values());
    });
    checkGitStatus();
  }, [isAuthor, onOpenAuthModal, checkGitStatus]);

  const handleSongRestored = useCallback((restoredSong: Song) => {
    const updated = StorageService.getSongs();
    setSongs(updated);
    checkGitStatus();
    return restoredSong;
  }, [checkGitStatus]);

  return {
    songs,
    setSongs,
    isStorageReady,
    hasUncommittedChanges,
    pendingPushQueue,
    checkGitStatus,
    gitToast,
    setGitToast,
    handleSongsUpdated,
    handleSaveSong,
    handleDownloadMd,
    handleImportSongs,
    handleSongRestored
  };
}
