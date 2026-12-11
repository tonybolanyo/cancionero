import React from 'react';
import { GitSyncWorkspace } from '../components/GitSyncModal';
import { useAuth } from '../context/AuthContext';
import { AuthorAccessGuard } from '../components/AuthorAccessGuard';
import { PageBackNav } from '../components/routing/PageBackNav';
import { Song } from '../types/song';
import { Album } from '../types/album';

interface GitSyncPageProps {
  songs: Song[];
  onSongsUpdated: (songs: Song[]) => void;
  onAlbumsUpdated?: (albums: Album[]) => void;
  onOpenAuthModal?: () => void;
}

export const GitSyncPage: React.FC<GitSyncPageProps> = ({
  songs,
  onSongsUpdated,
  onAlbumsUpdated,
  onOpenAuthModal
}) => {
  const { isAuthor } = useAuth();

  if (!isAuthor) {
    return (
      <AuthorAccessGuard
        title="Sincronización Git Reservada al Autor"
        description="La gestión de commits, copias de seguridad, restauración y sincronización con el repositorio remoto de GitHub está reservada exclusivamente para el autor propietario."
        onOpenAuthModal={onOpenAuthModal}
      />
    );
  }

  return (
    <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 animate-fade-in">
      <div className="flex items-center justify-between gap-4 mb-6 pb-4 border-b border-[var(--border-subtle)]">
        <PageBackNav />
      </div>

      <GitSyncWorkspace
        songs={songs}
        onSongsUpdated={onSongsUpdated}
        onAlbumsUpdated={onAlbumsUpdated}
        mode="page"
      />
    </div>
  );
};
