import React from 'react';
import { BookOpen, Disc, Music2, Search } from 'lucide-react';
import { AppRoute } from '../../context/NavigationContext';
import { useLocale } from '../../context/LocaleContext';

export interface MobileBottomNavProps {
  activeRouteName?: AppRoute['name'];
  isAlbumsActive: boolean;
  onSelectCatalog: () => void;
  onSelectAlbums: () => void;
  onSelectSongbook: () => void;
  onFocusSearch: () => void;
}

const HIDDEN_ROUTES = new Set<AppRoute['name']>([
  'song-new',
  'song-edit',
  'album-new',
  'album-edit',
  'video-visualizer'
]);

export function shouldShowMobileBottomNav(routeName?: AppRoute['name']): boolean {
  if (!routeName) return true;
  return !HIDDEN_ROUTES.has(routeName);
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeRouteName,
  isAlbumsActive,
  onSelectCatalog,
  onSelectAlbums,
  onSelectSongbook,
  onFocusSearch
}) => {
  const { t } = useLocale();
  if (!shouldShowMobileBottomNav(activeRouteName)) return null;

  const isCatalogActive =
    !isAlbumsActive &&
    activeRouteName !== 'songbook' &&
    activeRouteName !== 'chord-dictionary' &&
    activeRouteName !== 'scale-dictionary' &&
    activeRouteName !== 'algorithm-lab' &&
    activeRouteName !== 'docs' &&
    activeRouteName !== 'author-guide' &&
    activeRouteName !== 'setup-wizard';

  const isSongbookActive = activeRouteName === 'songbook';

  const itemClass = (active: boolean) =>
    `flex-1 min-h-[52px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer select-none ${
      active
        ? 'text-[var(--accent-primary)] font-semibold'
        : 'text-[var(--text-secondary)] active:text-[var(--text-primary)]'
    }`;

  return (
    <nav
      aria-label="Navegación rápida móvil"
      className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md shadow-[0_-4px_20px_rgba(0,0,0,0.08)]"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="flex items-stretch justify-around px-1">
        <button
          type="button"
          onClick={onSelectCatalog}
          aria-current={isCatalogActive ? 'page' : undefined}
          className={itemClass(isCatalogActive)}
        >
          <Music2 className="w-4.5 h-4.5" />
          <span>{t('nav.catalog')}</span>
        </button>

        <button
          type="button"
          onClick={onSelectAlbums}
          aria-current={isAlbumsActive ? 'page' : undefined}
          className={itemClass(isAlbumsActive)}
        >
          <Disc className="w-4.5 h-4.5" />
          <span>{t('nav.albums')}</span>
        </button>

        <button
          type="button"
          onClick={onSelectSongbook}
          aria-current={isSongbookActive ? 'page' : undefined}
          className={itemClass(isSongbookActive)}
        >
          <BookOpen className="w-4.5 h-4.5" />
          <span>{t('nav.songbook')}</span>
        </button>

        <button
          type="button"
          onClick={onFocusSearch}
          className={itemClass(false)}
          aria-label={t('nav.search')}
        >
          <Search className="w-4.5 h-4.5" />
          <span>{t('nav.search')}</span>
        </button>
      </div>
    </nav>
  );
};
