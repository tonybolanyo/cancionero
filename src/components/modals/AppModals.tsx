import React, { Suspense, lazy } from 'react';
import { Song } from '../../types/song';
import { Album } from '../../types/album';
import { PushResult } from '../../services/githubSyncService';
import { SONGWRITING_TEMPLATES } from '../../utils/songwriterHelper';
import { ToastData, GitNotificationToast } from '../GitNotificationToast';
import { ConfirmDialog } from './ConfirmDialog';
import { DuplicateTitleModal } from './DuplicateTitleModal';
import type { AssignAlbumTarget } from './AssignSongsToAlbumModal';
import { ErrorBoundary } from '../ErrorBoundary';
import { retryDynamicImport } from '../../utils/lazyWithRetry';

// Lazy-loaded heavy modals so they stay out of the initial bundle
const GitHubAuthModal = lazy(() =>
  retryDynamicImport(() => import('../GitHubAuthModal').then((m) => ({ default: m.GitHubAuthModal })))
);
const RenameFileModal = lazy(() =>
  retryDynamicImport(() => import('../RenameFileModal').then((m) => ({ default: m.RenameFileModal })))
);
const DeleteSongModal = lazy(() =>
  retryDynamicImport(() => import('../DeleteSongModal').then((m) => ({ default: m.DeleteSongModal })))
);
const VersionHistory = lazy(() =>
  retryDynamicImport(() => import('../VersionHistory').then((m) => ({ default: m.VersionHistory })))
);
const KeyboardShortcutsModal = lazy(() =>
  retryDynamicImport(() => import('../KeyboardShortcutsModal').then((m) => ({ default: m.KeyboardShortcutsModal })))
);
const SongwritingQuickStartModal = lazy(() =>
  retryDynamicImport(() => import('../SongwritingQuickStartModal').then((m) => ({ default: m.SongwritingQuickStartModal })))
);
const SongVideoVisualizerModal = lazy(() =>
  retryDynamicImport(() => import('../SongVideoVisualizerModal').then((m) => ({ default: m.SongVideoVisualizerModal })))
);
const AssignSongsToAlbumModal = lazy(() =>
  retryDynamicImport(() => import('./AssignSongsToAlbumModal').then((m) => ({ default: m.AssignSongsToAlbumModal })))
);

export interface AppModalsProps {
  // Auth Modal
  isAuthModalOpen: boolean;
  onCloseAuthModal: () => void;
  onOpenSetupWizard?: () => void;

  // Version History
  isHistoryModalOpen: boolean;
  historySong: Song | null;
  onCloseHistoryModal: () => void;
  onSongRestored: (song: Song, pushResult?: PushResult) => void;
  isAuthor: boolean;

  // Rename Song
  isRenameModalOpen: boolean;
  renamingSong: Song | null;
  onCloseRenameModal: () => void;
  onRenameSuccess: (renamedSong: Song, updatedSongs: Song[], pushResult?: PushResult) => void;

  // Delete Song
  isDeleteModalOpen: boolean;
  deletingSong: Song | null;
  onCloseDeleteModal: () => void;
  onDeleteSuccess: (deletedSong: Song, updatedSongs: Song[], pushResult?: PushResult) => void;

  // Keyboard Shortcuts
  isKeyboardShortcutsOpen: boolean;
  onCloseKeyboardShortcuts: () => void;

  // Quick Start
  isQuickStartOpen: boolean;
  onCloseQuickStart: () => void;
  onStartWithLyrics: () => void;
  onStartWithAudioFile: (file: File) => void;
  onStartWithTemplate: (template: typeof SONGWRITING_TEMPLATES[0]) => void;

  // Git Notification Toast
  gitToast: ToastData | null;
  onDismissGitToast: () => void;

  // Video Visualizer
  isVisualizerModalOpen: boolean;
  visualizerSong: Song | null;
  songs: Song[];
  albums?: Album[];
  onSelectOtherSong: (song: Song) => void;
  onCloseVisualizer: () => void;

  // Delete Album Confirmation
  pendingDeleteAlbum?: Album | null;
  onConfirmDeleteAlbum?: () => void;
  onCancelDeleteAlbum?: () => void;

  // Duplicate Song Title Confirmation
  pendingDuplicateCreation?: {
    attemptedTitle: string;
    conflictingSong: Song;
    onKeepWithDiscriminator: (resolvedTitle: string, resolvedSlug: string) => void;
    onDiscard: () => void;
  } | null;

  // Assign Songs to Album Modal (single song or batch from catalog)
  assignAlbumSongs?: Song[] | null;
  onCloseAssignToAlbum?: () => void;
  onAssignSongsToAlbum?: (
    target: AssignAlbumTarget,
    targetSongs: Song[],
    options?: { trackNumber?: number }
  ) => Promise<void> | void;
  onUnlinkSongFromAlbum?: (song: Song, albumId?: string) => Promise<void> | void;
}

export const AppModals: React.FC<AppModalsProps> = ({
  isAuthModalOpen,
  onCloseAuthModal,
  onOpenSetupWizard,

  isHistoryModalOpen,
  historySong,
  onCloseHistoryModal,
  onSongRestored,
  isAuthor,

  isRenameModalOpen,
  renamingSong,
  onCloseRenameModal,
  onRenameSuccess,

  isDeleteModalOpen,
  deletingSong,
  onCloseDeleteModal,
  onDeleteSuccess,

  isKeyboardShortcutsOpen,
  onCloseKeyboardShortcuts,

  isQuickStartOpen,
  onCloseQuickStart,
  onStartWithLyrics,
  onStartWithAudioFile,
  onStartWithTemplate,

  gitToast,
  onDismissGitToast,

  isVisualizerModalOpen,
  visualizerSong,
  songs,
  albums,
  onSelectOtherSong,
  onCloseVisualizer,

  pendingDeleteAlbum,
  onConfirmDeleteAlbum,
  onCancelDeleteAlbum,

  pendingDuplicateCreation,

  assignAlbumSongs,
  onCloseAssignToAlbum,
  onAssignSongsToAlbum,
  onUnlinkSongFromAlbum
}) => {
  return (
    <>
      <Suspense fallback={null}>
        {isAuthModalOpen && (
          <GitHubAuthModal
            isOpen={isAuthModalOpen}
            onClose={onCloseAuthModal}
            onOpenSetupWizard={onOpenSetupWizard}
          />
        )}

        {isHistoryModalOpen && historySong && (
          <VersionHistory
            song={historySong}
            isOpen={isHistoryModalOpen}
            onClose={onCloseHistoryModal}
            onRestoreSong={onSongRestored}
            isAuthor={isAuthor}
          />
        )}

        {isRenameModalOpen && renamingSong && (
          <RenameFileModal
            song={renamingSong}
            isOpen={isRenameModalOpen}
            onClose={onCloseRenameModal}
            onRenameSuccess={onRenameSuccess}
          />
        )}

        {isDeleteModalOpen && deletingSong && (
          <DeleteSongModal
            song={deletingSong}
            isOpen={isDeleteModalOpen}
            onClose={onCloseDeleteModal}
            onDeleteSuccess={onDeleteSuccess}
          />
        )}

        {isKeyboardShortcutsOpen && (
          <KeyboardShortcutsModal
            isOpen={isKeyboardShortcutsOpen}
            onClose={onCloseKeyboardShortcuts}
          />
        )}

        {isQuickStartOpen && (
          <SongwritingQuickStartModal
            isOpen={isQuickStartOpen}
            onClose={onCloseQuickStart}
            onStartWithLyrics={onStartWithLyrics}
            onStartWithAudioFile={onStartWithAudioFile}
            onStartWithTemplate={onStartWithTemplate}
          />
        )}

        {isVisualizerModalOpen && visualizerSong && (
          <ErrorBoundary compact onReset={onCloseVisualizer}>
            <SongVideoVisualizerModal
              song={visualizerSong}
              albums={albums}
              allSongs={songs}
              onSelectOtherSong={onSelectOtherSong}
              onClose={onCloseVisualizer}
            />
          </ErrorBoundary>
        )}

        {assignAlbumSongs && assignAlbumSongs.length > 0 && onAssignSongsToAlbum && onCloseAssignToAlbum && (
          <AssignSongsToAlbumModal
            isOpen={true}
            onClose={onCloseAssignToAlbum}
            targetSongs={assignAlbumSongs}
            albums={albums || []}
            onAssign={(target, options) => onAssignSongsToAlbum(target, assignAlbumSongs, options)}
            onUnlinkSong={onUnlinkSongFromAlbum}
          />
        )}
      </Suspense>

      <ConfirmDialog
        isOpen={Boolean(pendingDeleteAlbum)}
        title="Eliminar álbum"
        message={
          pendingDeleteAlbum
            ? `¿Estás seguro de que deseas eliminar el álbum "${pendingDeleteAlbum.title}"? Las canciones del catálogo no se borrarán.`
            : ''
        }
        confirmLabel="Eliminar álbum"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={() => onConfirmDeleteAlbum?.()}
        onCancel={() => onCancelDeleteAlbum?.()}
      />

      <DuplicateTitleModal
        isOpen={Boolean(pendingDuplicateCreation)}
        attemptedTitle={pendingDuplicateCreation?.attemptedTitle || ''}
        conflictingSong={pendingDuplicateCreation?.conflictingSong || null}
        existingSongs={songs}
        onKeepWithDiscriminator={(resolvedTitle, resolvedSlug) => {
          pendingDuplicateCreation?.onKeepWithDiscriminator(resolvedTitle, resolvedSlug);
        }}
        onDiscard={() => {
          pendingDuplicateCreation?.onDiscard();
        }}
      />

      <GitNotificationToast
        toast={gitToast}
        onDismiss={onDismissGitToast}
      />
    </>
  );
};
