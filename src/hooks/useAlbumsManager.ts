import { useState, useCallback, useEffect, useRef } from 'react';
import { Album, AlbumCoverCommitPayload } from '../types/album';
import { Song } from '../types/song';
import { StorageService } from '../services/storageService';
import { AtomicCommitFile, GitHubSyncService } from '../services/githubSyncService';
import { isServerCookieAuthActive } from '../utils/authConfig';
import { ToastData } from '../components/GitNotificationToast';
import { collectCoverRepoPaths, registerSessionCoverPreviews } from '../utils/albumCover';
import { persistCoverFilesLocallyOnServer } from '../utils/coverImageProcessor';

const ALBUMS_VISIBILITY_SYNC_COOLDOWN_MS = 5000;

export interface UseAlbumsManagerOptions {
  isAuthor: boolean;
  isVerifyingSession?: boolean;
  token?: string | null;
  userLogin?: string;
  onOpenAuthModal?: () => void;
  onShowToast?: (toast: ToastData) => void;
  onGitStatusChanged?: () => void;
}

export function useAlbumsManager({
  isAuthor,
  isVerifyingSession = false,
  token,
  userLogin,
  onOpenAuthModal,
  onShowToast,
  onGitStatusChanged
}: UseAlbumsManagerOptions) {
  const [albums, setAlbums] = useState<Album[]>(() => StorageService.getAlbums());
  const lastVisibilitySyncAtRef = useRef<number>(0);

  useEffect(() => {
    let isMounted = true;

    const hydrateLocal = async () => {
      try {
        await StorageService.init();
        if (!isMounted) return;
        setAlbums(StorageService.getAlbums());
      } catch (err) {
        console.warn('Failed to hydrate local albums:', err);
      }
    };

    const syncRemoteAlbums = async () => {
      try {
        await StorageService.init();
        if (!isMounted) return;

        const remoteRes = await GitHubSyncService.syncAlbumsFromRemote(
          token,
          GitHubSyncService.getRemoteConfig(userLogin)
        );
        if (isMounted && remoteRes.success && remoteRes.hasChanges) {
          setAlbums(remoteRes.albums);
        }
      } catch (err) {
        console.warn('Failed to sync remote albums:', err);
      }
    };

    void hydrateLocal().then(() => {
      if (isMounted && !isVerifyingSession) {
        return syncRemoteAlbums();
      }
      return undefined;
    });

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || isVerifyingSession) return;
      const now = Date.now();
      if (now - lastVisibilitySyncAtRef.current < ALBUMS_VISIBILITY_SYNC_COOLDOWN_MS) {
        return;
      }
      lastVisibilitySyncAtRef.current = now;
      void syncRemoteAlbums();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      isMounted = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [token, userLogin, isAuthor, isVerifyingSession]);

  const handleAlbumsUpdated = useCallback((updatedAlbums: Album[]) => {
    setAlbums(updatedAlbums);
  }, []);

  const handleSaveAlbum = useCallback(async (
    album: Album,
    songs?: Song[],
    onUpdateSongs?: (newSongs: Song[]) => void,
    coverCommit?: AlbumCoverCommitPayload
  ) => {
    if (!isAuthor) {
      onOpenAuthModal?.();
      return;
    }

    if (coverCommit?.files && coverCommit.files.length > 0) {
      registerSessionCoverPreviews(coverCommit.files);
      await persistCoverFilesLocallyOnServer(
        album.id,
        coverCommit.files,
        coverCommit.deletePaths || [],
        token
      );
    } else if (coverCommit?.deletePaths && coverCommit.deletePaths.length > 0) {
      await persistCoverFilesLocallyOnServer(
        album.id,
        [],
        coverCommit.deletePaths,
        token
      );
    }

    const updated = StorageService.upsertAlbum(album);
    setAlbums(updated);

    // Sync album title/id on matching songs and unlink songs removed from tracklist
    let updatedSongsList = songs;
    const changedSongPaths: string[] = [];
    if (songs && onUpdateSongs) {
      let songsChanged = false;
      const currentSongs = [...songs];
      const trackBySongId = new Map<string, number>();
      (album.tracks || []).forEach((track, idx) => {
        if (track.songId) {
          trackBySongId.set(track.songId, track.order || idx + 1);
        }
      });

      currentSongs.forEach((candidate, songIndex) => {
        const assignedOrder = trackBySongId.get(candidate.id);
        if (assignedOrder !== undefined) {
          if (
            candidate.albumId !== album.id ||
            candidate.albumTitle !== album.title ||
            candidate.trackNumber !== assignedOrder
          ) {
            currentSongs[songIndex] = {
              ...candidate,
              albumId: album.id,
              albumTitle: album.title,
              trackNumber: assignedOrder
            };
            StorageService.upsertSong(currentSongs[songIndex]);
            changedSongPaths.push(`songs/${currentSongs[songIndex].id}.md`);
            songsChanged = true;
          }
        } else if (candidate.albumId === album.id) {
          currentSongs[songIndex] = {
            ...candidate,
            albumId: undefined,
            albumTitle: undefined,
            trackNumber: undefined
          };
          StorageService.upsertSong(currentSongs[songIndex]);
          changedSongPaths.push(`songs/${currentSongs[songIndex].id}.md`);
          songsChanged = true;
        }
      });

      if (songsChanged) {
        updatedSongsList = currentSongs;
        onUpdateSongs(currentSongs);
      }
    }

    // Ensure IndexedDB transactions commit to disk before returning/navigating
    await StorageService.flush();

    const extraCoverFiles: AtomicCommitFile[] = (coverCommit?.files || []).map(file => ({
      path: file.repoPath,
      content: file.base64Content,
      encoding: 'base64'
    }));
    const deletedCoverPaths = coverCommit?.deletePaths || [];

    onShowToast?.({
      id: `toast-${Date.now()}`,
      type: 'success',
      title: 'Álbum Guardado',
      message:
        extraCoverFiles.length > 0
          ? `El álbum "${album.title}" y ${extraCoverFiles.length} variantes de portada han sido guardados.`
          : `El álbum "${album.title}" ha sido guardado en la discografía.`
    });

    if (GitHubSyncService.isAutoCommitEnabled() && (token || isServerCookieAuthActive())) {
      const remoteConfig = GitHubSyncService.getRemoteConfig(userLogin);
      const pushPromise = changedSongPaths.length > 0 && updatedSongsList
        ? GitHubSyncService.pushFullCatalog(
            updatedSongsList,
            `feat(album): guardar álbum "${album.title}"`,
            token,
            remoteConfig,
            {
              albums: updated,
              changedFiles: changedSongPaths,
              extraFiles: extraCoverFiles,
              deletedPaths: deletedCoverPaths
            }
          )
        : GitHubSyncService.pushMetadataFiles(
            `feat(album): actualizar álbum "${album.title}"`,
            token,
            remoteConfig,
            {
              albums: updated,
              extraFiles: extraCoverFiles,
              deletedPaths: deletedCoverPaths
            }
          );

      void pushPromise.then(pushRes => {
        if (pushRes.success) {
          onGitStatusChanged?.();
          onShowToast?.({
            id: `toast-album-push-${Date.now()}`,
            type: 'success',
            title: 'Álbum Sincronizado en GitHub',
            message: pushRes.message,
            commitHash: pushRes.commitSha,
            commitUrl: pushRes.commitUrl,
            targetRepo: pushRes.targetRepo
          });
        } else if (pushRes.requiresPermissions) {
          onShowToast?.({
            id: `toast-album-push-perm-${Date.now()}`,
            type: 'warning',
            title: 'Permisos de GitHub Requeridos',
            message: pushRes.message,
            requiresPermissions: true,
            targetRepo: pushRes.targetRepo,
            actionLabel: 'Revisar Token en GitHub',
            onAction: () => onOpenAuthModal?.()
          });
        } else {
          onShowToast?.({
            id: `toast-album-push-err-${Date.now()}`,
            type: 'error',
            title: 'Error al Sincronizar Álbum en GitHub',
            message: pushRes.message,
            targetRepo: pushRes.targetRepo
          });
        }
      }).catch(err => {
        console.warn('Auto-push album failed:', err);
        onShowToast?.({
          id: `toast-album-push-err-${Date.now()}`,
          type: 'error',
          title: 'Error de Red al Sincronizar Álbum',
          message: err?.message || 'No se pudo completar el push del álbum a GitHub.'
        });
      });
    }
  }, [isAuthor, token, userLogin, onOpenAuthModal, onShowToast, onGitStatusChanged]);

  const [pendingDeleteAlbum, setPendingDeleteAlbum] = useState<{
    album: Album;
    onNavigateAfterDelete?: () => void;
  } | null>(null);

  const handleDeleteAlbum = useCallback((
    album: Album,
    onNavigateAfterDelete?: () => void
  ) => {
    if (!isAuthor) {
      onOpenAuthModal?.();
      return;
    }
    setPendingDeleteAlbum({ album, onNavigateAfterDelete });
  }, [isAuthor, onOpenAuthModal]);

  const cancelDeleteAlbum = useCallback(() => {
    setPendingDeleteAlbum(null);
  }, []);

  const confirmDeleteAlbum = useCallback(() => {
    if (!pendingDeleteAlbum) return;
    const { album, onNavigateAfterDelete } = pendingDeleteAlbum;
    setPendingDeleteAlbum(null);

    const coverPathsToDelete = collectCoverRepoPaths(album.coverSrcSet);
    if (coverPathsToDelete.length > 0) {
      void persistCoverFilesLocallyOnServer(album.id, [], coverPathsToDelete, token);
    }

    const updated = StorageService.deleteAlbum(album.id);
    void StorageService.flush();
    setAlbums(updated);
    onNavigateAfterDelete?.();

    onShowToast?.({
      id: `toast-${Date.now()}`,
      type: 'info',
      title: 'Álbum Eliminado',
      message: `El álbum "${album.title}" ha sido eliminado de la discografía.`
    });

    if (GitHubSyncService.isAutoCommitEnabled() && (token || isServerCookieAuthActive())) {
      const remoteConfig = GitHubSyncService.getRemoteConfig(userLogin);
      void GitHubSyncService.pushMetadataFiles(
        `delete(album): eliminar álbum "${album.title}"`,
        token,
        remoteConfig,
        {
          albums: updated,
          deletedPaths: coverPathsToDelete
        }
      ).then(pushRes => {
        if (pushRes.success) {
          onGitStatusChanged?.();
        } else {
          onShowToast?.({
            id: `toast-album-del-err-${Date.now()}`,
            type: pushRes.requiresPermissions ? 'warning' : 'error',
            title: 'Error al Sincronizar Eliminación',
            message: pushRes.message,
            targetRepo: pushRes.targetRepo
          });
        }
      }).catch(err => {
        console.warn('Auto-push delete album failed:', err);
      });
    }
  }, [pendingDeleteAlbum, token, userLogin, onShowToast, onGitStatusChanged]);

  return {
    albums,
    setAlbums,
    handleAlbumsUpdated,
    handleSaveAlbum,
    handleDeleteAlbum,
    pendingDeleteAlbum,
    confirmDeleteAlbum,
    cancelDeleteAlbum
  };
}
