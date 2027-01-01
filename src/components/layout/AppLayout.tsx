import React, { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { Header } from '../Header';
import { Footer } from '../Footer';
import { SkipLink } from '../SkipLink';
import { SeoHelper } from '../SeoHelper';
import { OfflineStatusBanner } from '../OfflineStatusBanner';
import { MobileBottomNav, shouldShowMobileBottomNav } from './MobileBottomNav';
import { Song } from '../../types/song';
import { NavTab } from '../../hooks/useSongCatalog';
import { AppRoute } from '../../context/NavigationContext';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { PendingPushQueueSummary } from '../../utils/offlineQueue';
import {
  PWA_NEED_REFRESH_EVENT,
  applyAppUpdate,
  hasPendingAppUpdate
} from '../../pwa/registerSw';

export interface AppLayoutProps {
  children: React.ReactNode;
  activeSong?: Song | null;
  activeTab: NavTab;
  isAlbumsActive: boolean;
  activeRouteName?: AppRoute['name'];
  hasUncommittedChanges: boolean;
  pendingPushQueue?: PendingPushQueueSummary;
  isAuthor: boolean;
  onOpenNewSong: () => void;
  onOpenNewAlbum: () => void;
  onOpenSpotifyImport: () => void;
  onOpenGitModal: () => void;
  onSelectTab: (tab: NavTab) => void;
  onSelectAlbums: () => void;
  onOpenAbout: () => void;
  onOpenAuthModal: () => void;
  onOpenAudioAnalyzer?: () => void;
  onOpenSongbook: () => void;
  onOpenVideoVisualizer?: () => void;
  onOpenChordDictionary?: () => void;
  onOpenScaleDictionary?: () => void;
  onOpenAlgorithmLab?: () => void;
  onOpenLooperGuide?: () => void;
  onOpenDocs?: () => void;
  onOpenAuthorGuide?: () => void;
  onOpenSetupWizard?: () => void;
  showSetupLinkPublic?: boolean;
}

const EMPTY_QUEUE: PendingPushQueueSummary = {
  uncommittedFilesCount: 0,
  unpushedCommitsCount: 0,
  totalPendingCount: 0,
  hasPendingPush: false
};

export const AppLayout: React.FC<AppLayoutProps> = ({
  children,
  activeSong,
  activeTab,
  isAlbumsActive,
  activeRouteName,
  hasUncommittedChanges,
  pendingPushQueue = EMPTY_QUEUE,
  isAuthor,
  onOpenNewSong,
  onOpenNewAlbum,
  onOpenSpotifyImport,
  onOpenGitModal,
  onSelectTab,
  onSelectAlbums,
  onOpenAbout,
  onOpenAuthModal,
  onOpenAudioAnalyzer,
  onOpenSongbook,
  onOpenVideoVisualizer,
  onOpenChordDictionary,
  onOpenScaleDictionary,
  onOpenAlgorithmLab,
  onOpenLooperGuide,
  onOpenDocs,
  onOpenAuthorGuide,
  onOpenSetupWizard,
  showSetupLinkPublic
}) => {
  const { isOnline, isOfflineReady, reconnectedRecently, dismissReconnected } = useOnlineStatus();
  const [hasAppUpdate, setHasAppUpdate] = useState<boolean>(() => hasPendingAppUpdate());
  const [dismissedUpdateBanner, setDismissedUpdateBanner] = useState(false);
  const [isApplyingUpdate, setIsApplyingUpdate] = useState(false);

  useEffect(() => {
    const handleNeedRefresh = () => {
      setHasAppUpdate(true);
      setDismissedUpdateBanner(false);
    };
    window.addEventListener(PWA_NEED_REFRESH_EVENT, handleNeedRefresh);
    return () => {
      window.removeEventListener(PWA_NEED_REFRESH_EVENT, handleNeedRefresh);
    };
  }, []);

  const handleApplyAppUpdate = async () => {
    setIsApplyingUpdate(true);
    try {
      await applyAppUpdate();
    } catch {
      setIsApplyingUpdate(false);
    }
  };

  const showMobileNav = shouldShowMobileBottomNav(activeRouteName);

  const handleMobileFocusSearch = () => {
    const focusSearchInput = () => {
      const input = document.querySelector<HTMLInputElement>(
        '#catalogo-section input[type="text"]'
      );
      if (input) {
        input.scrollIntoView({ behavior: 'smooth', block: 'center' });
        window.setTimeout(() => input.focus({ preventScroll: true }), 180);
        return true;
      }
      return false;
    };

    if (focusSearchInput()) return;
    onSelectTab('all');
    window.setTimeout(() => {
      if (!focusSearchInput()) {
        window.setTimeout(focusSearchInput, 260);
      }
    }, 120);
  };

  return (
    <div
      className={`min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col font-sans transition-colors duration-200 ${
        showMobileNav ? 'pb-16 md:pb-0' : ''
      }`}
    >
      {/* Accessibility Skip Link */}
      <SkipLink />

      {/* SEO Meta Tags (DocsPage manages granular article meta tags per chapter) */}
      {activeRouteName !== 'docs' && (
        <SeoHelper
          title={activeSong ? `${activeSong.title} - Cancionero de versos perdidos` : 'Cancionero de versos perdidos'}
          description="Versos que se perdieron un día y regresaron convertidos en canciones. Canciones propias, letras íntimas y pequeñas verdades hechas de guitarra, memoria y poesía."
          keywords={['canciones', 'poesía', 'acústico', 'cantautor', 'álbumes', 'discografía', 'singer-songwriter']}
          song={activeSong || undefined}
          routeName={activeRouteName}
        />
      )}

      {/* 3-Zone Top Bar Navigation */}
      <Header
        onOpenNewSong={onOpenNewSong}
        onOpenNewAlbum={onOpenNewAlbum}
        onOpenSpotifyImport={onOpenSpotifyImport}
        onOpenGitModal={onOpenGitModal}
        onSelectTab={onSelectTab}
        onSelectAlbums={onSelectAlbums}
        activeTab={activeTab}
        isAlbumsActive={isAlbumsActive}
        activeRouteName={activeRouteName}
        hasUncommittedChanges={hasUncommittedChanges}
        onOpenAbout={onOpenAbout}
        onOpenAuthModal={onOpenAuthModal}
        onOpenAudioAnalyzer={onOpenAudioAnalyzer}
        onOpenSongbook={onOpenSongbook}
        onOpenVideoVisualizer={onOpenVideoVisualizer}
        onOpenChordDictionary={onOpenChordDictionary}
        onOpenScaleDictionary={onOpenScaleDictionary}
        onOpenAlgorithmLab={onOpenAlgorithmLab}
        onOpenLooperGuide={onOpenLooperGuide}
        onOpenAuthorGuide={onOpenAuthorGuide}
        onOpenSetupWizard={onOpenSetupWizard}
      />

      {/* Non-disruptive PWA Update Available Banner */}
      {hasAppUpdate && !dismissedUpdateBanner && (
        <div
          role="status"
          aria-live="polite"
          className="border-b border-[var(--accent-border)] bg-[var(--accent-subtle)]/90 text-[var(--text-primary)] text-xs"
        >
          <div className="max-w-[1920px] 3xl:max-w-[2560px] 4xl:max-w-[3200px] w-full mx-auto px-3 sm:px-6 lg:px-8 xl:px-12 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <RefreshCw className={`w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0 ${isApplyingUpdate ? 'animate-spin' : ''}`} />
              <span className="font-medium">
                Nueva versión de Cancionero disponible. Actualiza cuando termines tu edición.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleApplyAppUpdate()}
                disabled={isApplyingUpdate}
                className="min-h-[32px] px-3 py-1 rounded-md bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold text-xs hover:bg-[var(--accent-hover)] transition-colors cursor-pointer disabled:opacity-60"
              >
                {isApplyingUpdate ? 'Actualizando...' : 'Actualizar ahora'}
              </button>
              <button
                type="button"
                onClick={() => setDismissedUpdateBanner(true)}
                aria-label="Posponer actualización"
                className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discreet Offline & Pending GitHub Push Queue Indicator */}
      <OfflineStatusBanner
        isOnline={isOnline}
        isOfflineReady={isOfflineReady}
        reconnectedRecently={reconnectedRecently}
        onDismissReconnected={dismissReconnected}
        isAuthor={isAuthor}
        pendingQueue={pendingPushQueue}
        onOpenGitSync={onOpenGitModal}
      />

      {/* Main Page Content Router */}
      <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
        {children}
      </main>

      {/* Editorial Footer */}
      <Footer
        isAuthor={isAuthor}
        onDashboardClick={() => onSelectTab('dashboard')}
        onGitSyncClick={onOpenGitModal}
        onAuthClick={onOpenAuthModal}
        onAboutClick={onOpenAbout}
        onSongbookClick={onOpenSongbook}
        onDocsClick={onOpenDocs}
        onAuthorGuideClick={onOpenAuthorGuide}
        onSetupWizardClick={onOpenSetupWizard}
        showSetupLinkPublic={showSetupLinkPublic}
      />

      {/* Compact One-Handed Mobile Bottom Navigation */}
      <MobileBottomNav
        activeRouteName={activeRouteName}
        isAlbumsActive={isAlbumsActive}
        onSelectCatalog={() => onSelectTab('all')}
        onSelectAlbums={onSelectAlbums}
        onSelectSongbook={onOpenSongbook}
        onFocusSearch={handleMobileFocusSearch}
      />
    </div>
  );
};
