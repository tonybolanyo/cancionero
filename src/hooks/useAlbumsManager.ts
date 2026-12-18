import { useState, useCallback, useEffect, useRef } from 'react';
import { Album, AlbumCoverCommitPayload } from '../types/album';
import { Song } from '../types/song';
import { StorageService } from '../services/storageService';
import { AtomicCommitFile, GitHubSyncService } from '../services/githubSyncService';
import { isRuntimeAuthorVerified, isServerCookieAuthActive } from '../utils/authConfig';
import { ToastData } from '../components/GitNotificationToast';
import { collectCoverRepoPaths, registerSessionCoverPreviews, sanitizeAlbumSlug } from '../utils/albumCover';
import { persistCoverFilesLocallyOnServer } from '../utils/coverImageProcessor';
import { assignSongsToAlbum, unlinkSongFromAlbum } from '../utils/albumDuration';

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

  const pushAlbumAndSongsChanges = useCallback(async (
    commitMessage: string,
    updatedAlbumsList: Album[],
    updatedSongsList?: Song[],
    changedSongPaths: string[] = [],
    extraCoverFiles: AtomicCommitFile[] = [],
    deletedCoverPaths: string[] = []
  ) => {
    const canPushWithCookie = isServerCookieAuthActive() && isRuntimeAuthorVerified();
    if (!isAuthor || !GitHubSyncService.isAutoCommitEnabled() || (!token && !canPushWithCookie)) {
      return;
    }

    const remoteConfig = GitHubSyncService.getRemoteConfig(userLogin);
    const pushPromise = changedSongPaths.length > 0 && updatedSongsList
      ? GitHubSyncService.pushFullCatalog(
          updatedSongsList,
          commitMessage,
          token,
          remoteConfig,
          {
            albums: updatedAlbumsList,
            changedFiles: changedSongPaths,
            extraFiles: extraCoverFiles,
            deletedPaths: deletedCoverPaths
          }
        )
      : GitHubSyncService.pushMetadataFiles(
          commitMessage,
          token,
          remoteConfig,
          {
            albums: updatedAlbumsList,
            extraFiles: extraCoverFiles,
            deletedPaths: deletedCoverPaths
          }
        );

    try {
      const pushRes = await pushPromise;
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
    } catch (err: any) {
      console.warn('Auto-push album failed:', err);
      onShowToast?.({
        id: `toast-album-push-err-${Date.now()}`,
        type: 'error',
        title: 'Error de Red al Sincronizar Álbum',
        message: err?.message || 'No se pudo completar el push del álbum a GitHub.'
      });
    }
  }, [token, userLogin, onGitStatusChanged, onShowToast, onOpenAuthModal]);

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

    const assignedSongIds = new Set(
      (album.tracks || []).map(t => t.songId).filter((id): id is string => Boolean(id))
    );

    // If any songs added to this album were previously listed inside another album's tracklist,
    // remove them from that previous album so tracklists stay consistent.
    const existingAlbums = StorageService.getAlbums();
    const otherAlbumOrderUpdates = new Map<string, number>();
    if (assignedSongIds.size > 0) {
      for (const other of existingAlbums) {
        if (other.id === album.id) continue;
        const prevTracks = other.tracks || [];
        if (prevTracks.some(t => t.songId && assignedSongIds.has(t.songId))) {
          const cleaned = prevTracks
            .filter(t => !t.songId || !assignedSongIds.has(t.songId))
            .map((t, idx) => ({ ...t, order: idx + 1 }));
          cleaned.forEach((t, idx) => {
            if (t.songId) otherAlbumOrderUpdates.set(t.songId, idx + 1);
          });
          StorageService.upsertAlbum({
            ...other,
            tracks: cleaned,
            updatedAt: new Date().toISOString()
          });
        }
      }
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
        } else {
          const shiftedOrder = otherAlbumOrderUpdates.get(candidate.id);
          if (shiftedOrder !== undefined && candidate.trackNumber !== shiftedOrder) {
            currentSongs[songIndex] = {
              ...candidate,
              trackNumber: shiftedOrder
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

    // Ensure IndexedDB transactions commit to disk before returning/navigating
    await StorageService.flush();
    onGitStatusChanged?.();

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

    const commitMsg = changedSongPaths.length > 0
      ? `feat(album): guardar álbum "${album.title}"`
      : `feat(album): actualizar álbum "${album.title}"`;
    void pushAlbumAndSongsChanges(
      commitMsg,
      updated,
      updatedSongsList,
      changedSongPaths,
      extraCoverFiles,
      deletedCoverPaths
    );
  }, [isAuthor, token, onOpenAuthModal, onShowToast, onGitStatusChanged, pushAlbumAndSongsChanges]);

  const handleAssignSongsToAlbum = useCallback(async (
    target:
      | { kind: 'existing'; albumId: string }
      | { kind: 'new'; title: string; year?: number; artist?: string },
    targetSongs: Song[],
    options?: {
      trackNumber?: number;
      currentSongs?: Song[];
      onUpdateSongs?: (newSongs: Song[]) => void;
    }
  ): Promise<Album | null> => {
    if (!isAuthor) {
      onOpenAuthModal?.();
      return null;
    }
    if (targetSongs.length === 0) return null;

    const storedAlbums = StorageService.getAlbums();
    let workingAlbums = storedAlbums.length > 0 ? [...storedAlbums] : [...albums];
    const storedSongs = StorageService.getSongs();
    const workingSongs = storedSongs.length > 0 ? [...storedSongs] : [...(options?.currentSongs || [])];

    let targetAlbumId = '';
    let createdNewAlbum = false;

    if (target.kind === 'new') {
      const cleanTitle = target.title.trim();
      if (!cleanTitle) return null;
      const baseSlug = sanitizeAlbumSlug(cleanTitle) || `album-${Date.now()}`;
      let uniqueId = baseSlug;
      let suffix = 2;
      const existingIds = new Set(workingAlbums.map(a => a.id));
      while (existingIds.has(uniqueId)) {
        uniqueId = `${baseSlug}-${suffix++}`;
      }
      const now = new Date().toISOString();
      const newAlbum: Album = {
        id: uniqueId,
        title: cleanTitle,
        artist: target.artist?.trim() || 'Tony Bolaño',
        year: target.year,
        tracks: [],
        createdAt: now,
        updatedAt: now
      };
      workingAlbums = StorageService.upsertAlbum(newAlbum);
      targetAlbumId = newAlbum.id;
      createdNewAlbum = true;
    } else {
      targetAlbumId = target.albumId;
    }

    const result = assignSongsToAlbum({
      albums: workingAlbums,
      songs: workingSongs,
      targetAlbumId,
      songsToAssign: targetSongs,
      trackNumber: options?.trackNumber
    });

    if (!result.targetAlbum) return null;

    let latestAlbums = workingAlbums;
    for (const changedAlb of result.changedAlbums) {
      latestAlbums = StorageService.upsertAlbum(changedAlb);
    }

    let latestSongs = result.songs;
    const changedSongPaths: string[] = [];
    for (const changedSong of result.changedSongs) {
      latestSongs = StorageService.upsertSong(changedSong, { preserveUpdatedAt: true });
      changedSongPaths.push(`songs/${changedSong.id}.md`);
    }

    await StorageService.flush();
    setAlbums(latestAlbums);
    if (result.changedSongs.length > 0 || createdNewAlbum) {
      options?.onUpdateSongs?.(latestSongs);
    }
    onGitStatusChanged?.();

    const targetTitle = result.targetAlbum.title;
    const count = targetSongs.length;
    const toastMessage = createdNewAlbum
      ? `Álbum "${targetTitle}" creado con ${count} ${count === 1 ? 'canción' : 'canciones'}.`
      : count === 1
        ? `"${targetSongs[0].title}" asignada al álbum "${targetTitle}".`
        : `${result.addedCount > 0 ? result.addedCount : count} canciones agregadas al álbum "${targetTitle}".`;

    onShowToast?.({
      id: `toast-assign-album-${Date.now()}`,
      type: 'success',
      title: createdNewAlbum ? 'Álbum Creado' : 'Canciones Agregadas al Álbum',
      message: toastMessage
    });

    if (result.changedAlbums.length > 0 || result.changedSongs.length > 0) {
      const commitMsg =
        count === 1
          ? `feat(album): asignar "${targetSongs[0].title}" a "${targetTitle}"`
          : `feat(album): agregar ${count} canciones a "${targetTitle}"`;
      void pushAlbumAndSongsChanges(
        commitMsg,
        latestAlbums,
        latestSongs,
        changedSongPaths
      );
    }

    return result.targetAlbum;
  }, [isAuthor, albums, onOpenAuthModal, onGitStatusChanged, onShowToast, pushAlbumAndSongsChanges]);

  const handleUnlinkSongFromAlbum = useCallback(async (
    song: Song,
    albumId?: string,
    options?: {
      currentSongs?: Song[];
      onUpdateSongs?: (newSongs: Song[]) => void;
    }
  ): Promise<void> => {
    if (!isAuthor) {
      onOpenAuthModal?.();
      return;
    }

    const storedAlbums = StorageService.getAlbums();
    const workingAlbums = storedAlbums.length > 0 ? [...storedAlbums] : [...albums];
    const storedSongs = StorageService.getSongs();
    const workingSongs = storedSongs.length > 0 ? [...storedSongs] : [...(options?.currentSongs || [])];

    const result = unlinkSongFromAlbum(workingAlbums, workingSongs, song.id, albumId);

    let latestAlbums = workingAlbums;
    for (const changedAlb of result.changedAlbums) {
      latestAlbums = StorageService.upsertAlbum(changedAlb);
    }

    let latestSongs = result.songs;
    const changedSongPaths: string[] = [];
    for (const changedSong of result.changedSongs) {
      latestSongs = StorageService.upsertSong(changedSong, { preserveUpdatedAt: true });
      changedSongPaths.push(`songs/${changedSong.id}.md`);
    }

    await StorageService.flush();
    setAlbums(latestAlbums);
    if (result.changedSongs.length > 0) {
      options?.onUpdateSongs?.(latestSongs);
    }
    onGitStatusChanged?.();

    onShowToast?.({
      id: `toast-unlink-album-${Date.now()}`,
      type: 'info',
      title: 'Canción Desvinculada',
      message: `"${song.title}" ya no pertenece a ese álbum.`
    });

    if (result.changedAlbums.length > 0 || result.changedSongs.length > 0) {
      void pushAlbumAndSongsChanges(
        `feat(album): desvincular "${song.title}" del álbum`,
        latestAlbums,
        latestSongs,
        changedSongPaths
      );
    }
  }, [isAuthor, albums, onOpenAuthModal, onGitStatusChanged, onShowToast, pushAlbumAndSongsChanges]);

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

    const canPushWithCookie = isServerCookieAuthActive() && isRuntimeAuthorVerified();
    if (isAuthor && GitHubSyncService.isAutoCommitEnabled() && (token || canPushWithCookie)) {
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
    handleAssignSongsToAlbum,
    handleUnlinkSongFromAlbum,
    handleDeleteAlbum,
    pendingDeleteAlbum,
    confirmDeleteAlbum,
    cancelDeleteAlbum
  };
}
