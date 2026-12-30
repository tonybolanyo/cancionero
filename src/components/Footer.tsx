import React, { useState } from 'react';
import { FolderGit2, Lock, BarChart3, BookOpen, GraduationCap, FileCode2, CloudOff, SlidersHorizontal } from 'lucide-react';
import { AppLogoIcon } from './AppLogoIcon';
import { siteMetadata } from '../utils/siteConfig';
import { DISPLAY_VERSION, BUILD_TIMESTAMP } from '../config/version';
import { getDocRoutePath } from '../lib/docs/fundamentosMeta';
import { routeToPath } from '../context/NavigationContext';
import { OfflinePackModal } from './modals/OfflinePackModal';
import { useLocale } from '../context/LocaleContext';

function formatBuildTimestamp(iso: string, locale: 'es' | 'en'): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-ES', {
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(date);
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

interface FooterProps {
  isAuthor: boolean;
  onDashboardClick: () => void;
  onGitSyncClick: () => void;
  onAuthClick: () => void;
  onAboutClick: () => void;
  onSongbookClick?: () => void;
  onDocsClick?: () => void;
  onAuthorGuideClick?: () => void;
  onSetupWizardClick?: () => void;
  showSetupLinkPublic?: boolean;
}

export function Footer({
  isAuthor,
  onDashboardClick,
  onGitSyncClick,
  onAuthClick,
  onAboutClick,
  onSongbookClick,
  onDocsClick,
  onAuthorGuideClick,
  onSetupWizardClick,
  showSetupLinkPublic = false
}: FooterProps) {
  const [isOfflineModalOpen, setIsOfflineModalOpen] = useState(false);
  const { t, locale } = useLocale();
  const docsHref = getDocRoutePath();
  const authorGuideHref = routeToPath({ name: 'author-guide' });
  const setupWizardHref = routeToPath({ name: 'setup-wizard' });
  const formattedBuildDate = formatBuildTimestamp(BUILD_TIMESTAMP, locale === 'en' ? 'en' : 'es');

  return (
    <footer className="mt-auto border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] py-10 transition-colors duration-200">
      <div className="max-w-[1920px] 3xl:max-w-[2560px] 4xl:max-w-[3200px] w-full mx-auto px-4 sm:px-6 lg:px-8 xl:px-12">
        {/* Main footer content */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-6 text-xs text-[var(--text-muted)]">
          <div>
            <p className="font-serif text-[var(--text-primary)] font-semibold mb-1">
              {siteMetadata.name}
            </p>
            <p className="text-[var(--text-muted)] max-w-xl">
              {siteMetadata.description}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center sm:justify-end gap-x-6 gap-y-2.5">
            {isAuthor && (
              <button
                onClick={onDashboardClick}
                className="flex items-center gap-1.5 hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
                aria-label="Dashboard & Estadísticas de Autor"
              >
                <BarChart3 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>{t('footer.dashboard')}</span>
              </button>
            )}

            {isAuthor ? (
              <button
                onClick={onGitSyncClick}
                className="flex items-center gap-1.5 hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
                aria-label="Sincronizar con Git"
              >
                <FolderGit2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>{t('footer.gitSync')}</span>
              </button>
            ) : (
              <button
                onClick={onAuthClick}
                className="flex items-center gap-1.5 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                aria-label="Acceso Autor (GitHub)"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{t('footer.authorAccess')}</span>
              </button>
            )}

            {onSetupWizardClick && (isAuthor || showSetupLinkPublic) && (
              <a
                href={setupWizardHref}
                onClick={(e) => {
                  e.preventDefault();
                  onSetupWizardClick();
                }}
                className="flex items-center gap-1.5 hover:text-[var(--accent-primary)] transition-colors"
                aria-label="Asistente de configuración"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>{t('footer.setupWizard')}</span>
              </a>
            )}

            {onSongbookClick && (
              <button
                onClick={onSongbookClick}
                className="flex items-center gap-1.5 hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
                aria-label="Cancionero PDF para atril"
              >
                <BookOpen className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>{t('footer.songbook')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsOfflineModalOpen(true)}
              className="flex items-center gap-1.5 hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
              aria-label="Descargar repertorio sin conexión"
            >
              <CloudOff className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>{t('footer.offlinePack')}</span>
            </button>

            <a
              href={docsHref}
              onClick={(e) => {
                if (onDocsClick) {
                  e.preventDefault();
                  onDocsClick();
                }
              }}
              className="flex items-center gap-1.5 hover:text-[var(--accent-primary)] transition-colors"
              aria-label="Documentación técnica MIR y DSP"
            >
              <GraduationCap className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>{locale === 'en' ? t('footer.docs') : 'Documentación MIR & DSP'}</span>
            </a>

            <a
              href={authorGuideHref}
              onClick={(e) => {
                if (onAuthorGuideClick) {
                  e.preventDefault();
                  onAuthorGuideClick();
                }
              }}
              className="flex items-center gap-1.5 hover:text-[var(--accent-primary)] transition-colors"
              aria-label="Guía de codificación para el autor"
            >
              <FileCode2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>{t('footer.authorGuide')}</span>
            </a>

            <button
              onClick={onAboutClick}
              className="hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              aria-label={t('footer.manifesto')}
            >
              {t('footer.manifesto')}
            </button>
            <a
              href={`mailto:${siteMetadata.authorEmail}`}
              className="hover:text-[var(--text-primary)] transition-colors"
              aria-label={t('footer.contact')}
            >
              {t('footer.contact')}
            </a>
          </div>
        </div>

        {/* Version info - subtle display at bottom */}
        <div className="mt-6 pt-6 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <AppLogoIcon className="w-4 h-4 text-[var(--accent-primary)] opacity-70 shrink-0" />
            <span>{DISPLAY_VERSION}</span>
            {formattedBuildDate && (
              <span className="text-[var(--text-muted)] opacity-75">
                <span aria-hidden="true" className="mr-3">·</span>
                <time dateTime={BUILD_TIMESTAMP}>
                  {t('footer.updatedAt')}: {formattedBuildDate}
                </time>
              </span>
            )}
          </div>
          <p className="text-[0.7rem] opacity-50">
            © {new Date().getFullYear()} {siteMetadata.name}. {t('footer.rights')}
          </p>
        </div>
      </div>

      <OfflinePackModal
        isOpen={isOfflineModalOpen}
        onClose={() => setIsOfflineModalOpen(false)}
      />
    </footer>
  );
}
