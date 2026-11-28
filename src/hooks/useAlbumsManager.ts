import { useState, useCallback, useEffect } from 'react';
import { Album } from '../types/album';
import { Song } from '../types/song';
import { StorageService } from '../services/storageService';
import { GitHubSyncService } from '../services/githubSyncService';
import { isServerCookieAuthActive } from '../utils/authConfig';
import { ToastData } from '../components/GitNotificationToast';

export interface UseAlbumsManagerOptions {
  isAuthor: boolean;
  token?: string | null;
  userLogin?: string;
  onOpenAuthModal?: () => void;
  onShowToast?: (toast: ToastData) => void;
}

export function useAlbumsManager({
  isAuthor,
  token,
  userLogin,
  onOpenAuthModal,
  onShowToast
}: UseAlbumsManagerOptions) {
  const [albums, setAlbums] = useState<Album[]>(() => StorageService.getAlbums());

  useEffect(() => {
    let isMounted = true;
    const initAndSyncAlbums = async () => {
      try {
        await StorageService.init();
        if (!isMounted) return;
        setAlbums(StorageService.getAlbums());

        const remoteRes = await GitHubSyncService.syncAlbumsFromRemote(
          token,
          GitHubSyncService.getRemoteConfig(userLogin)
        );
        if (isMounted && remoteRes.success && remoteRes.hasChanges) {
          setAlbums(remoteRes.albums);
        }
      } catch (err) {
        console.warn('Failed to hydrate/sync albums:', err);
      }
    };
    void initAndSyncAlbums();

    return () => {
      isMounted = false;
    };
  }, [token, userLogin]);

  const handleAlbumsUpdated = useCallback((updatedAlbums: Album[]) => {
    setAlbums(updatedAlbums);
  }, []);

  const handleSaveAlbum = useCallback((
    album: Album,
    songs?: Song[],
    onUpdateSongs?: (newSongs: Song[]) => void
  ) => {
    if (!isAuthor) {
      onOpenAuthModal?.();
      return;
    }
    const updated = StorageService.upsertAlbum(album);
    setAlbums(updated);

    // Sync album title/id on matching songs
    let updatedSongsList = songs;
    const changedSongPaths: string[] = [];
    if (album.tracks && album.tracks.length > 0 && songs && onUpdateSongs) {
      let songsChanged = false;
      const currentSongs = [...songs];
      album.tracks.forEach(track => {
        if (track.songId) {
          const songIndex = currentSongs.findIndex(s => s.id === track.songId);
          if (songIndex >= 0) {
            currentSongs[songIndex] = {
              ...currentSongs[songIndex],
              albumId: album.id,
              albumTitle: album.title,
              trackNumber: track.order
            };
            StorageService.upsertSong(currentSongs[songIndex]);
            changedSongPaths.push(`songs/${currentSongs[songIndex].id}.md`);
            songsChanged = true;
          }
        }
      });
      if (songsChanged) {
        updatedSongsList = currentSongs;
        onUpdateSongs(currentSongs);
      }
    }

    onShowToast?.({
      id: `toast-${Date.now()}`,
      type: 'success',
      title: 'Álbum Guardado',
      message: `El álbum "${album.title}" ha sido guardado en la discografía.`
    });

    if (GitHubSyncService.isAutoCommitEnabled() && (token || isServerCookieAuthActive())) {
      const remoteConfig = GitHubSyncService.getRemoteConfig(userLogin);
      const pushPromise = changedSongPaths.length > 0 && updatedSongsList
        ? GitHubSyncService.pushFullCatalog(
            updatedSongsList,
            `feat(album): guardar álbum "${album.title}"`,
            token,
            remoteConfig,
            { albums: updated, changedFiles: changedSongPaths }
          )
        : GitHubSyncService.pushMetadataFiles(
            `feat(album): actualizar álbum "${album.title}"`,
            token,
            remoteConfig,
            { albums: updated }
          );

      void pushPromise.then(pushRes => {
        if (pushRes.success) {
          onShowToast?.({
            id: `toast-album-push-${Date.now()}`,
            type: 'success',
            title: 'Álbum Sincronizado en GitHub',
            message: pushRes.message,
            commitHash: pushRes.commitSha,
            commitUrl: pushRes.commitUrl,
            targetRepo: pushRes.targetRepo
          });
        }
      }).catch(err => {
        console.warn('Auto-push album failed:', err);
      });
    }
  }, [isAuthor, token, userLogin, onOpenAuthModal, onShowToast]);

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

    const updated = StorageService.deleteAlbum(album.id);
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
        { albums: updated }
      ).catch(err => {
        console.warn('Auto-push delete album failed:', err);
      });
    }
  }, [pendingDeleteAlbum, token, userLogin, onShowToast]);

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
