import React from 'react';
import { SpotifyAlbumImportWorkspace } from '../components/SpotifyAlbumImportModal';
import { useAppNavigation } from '../context/NavigationContext';
import { useAuth } from '../context/AuthContext';
import { AuthorAccessGuard } from '../components/AuthorAccessGuard';
import { PageBackNav } from '../components/routing/PageBackNav';
import { Song } from '../types/song';
import { Album } from '../types/album';

interface SpotifyImportPageProps {
  songs: Song[];
  onImport: (songs: Song[], album?: Album) => void;
  onOpenAuthModal?: () => void;
}

export const SpotifyImportPage: React.FC<SpotifyImportPageProps> = ({
  songs,
  onImport,
  onOpenAuthModal
}) => {
  const { goBack, goToCatalog } = useAppNavigation();
  const { isAuthor } = useAuth();

  if (!isAuthor) {
    return (
      <AuthorAccessGuard
        title="Importación de Álbumes Reservada al Autor"
        description="La importación y creación de canciones en el catálogo desde discos de Spotify está reservada exclusivamente para el autor propietario."
        onOpenAuthModal={onOpenAuthModal}
      />
    );
  }

  return (
    <div className="max-w-[1200px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 animate-fade-in">
      <div className="flex items-center justify-between gap-4 mb-6 pb-4 border-b border-[var(--border-subtle)]">
        <PageBackNav />
      </div>

      <SpotifyAlbumImportWorkspace
        onImport={onImport}
        onComplete={goToCatalog}
        onClose={() => goBack({ name: 'catalog' })}
        existingSongs={songs}
        mode="page"
      />
    </div>
  );
};
