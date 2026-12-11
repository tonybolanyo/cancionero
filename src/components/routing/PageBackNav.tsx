import React from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { AppRoute, useAppNavigation } from '../../context/NavigationContext';

export interface PageBackNavExtraLink {
  label: string;
  onClick: () => void;
  title?: string;
}

export interface PageBackNavProps {
  /** Fallback route when using browser back with empty in-app history */
  fallback?: AppRoute | string;
  /** Label for the contextual back button when coming from a non-catalog page */
  backLabel?: string;
  /** Label for the direct catalog action (defaults to "Volver al catálogo") */
  catalogLabel?: string;
  /** Optional contextual link shown after the back/catalog controls (e.g. parent album) */
  extraLink?: PageBackNavExtraLink;
  /** Optional secondary link shown when coming from a non-catalog page (e.g. Álbumes) */
  secondaryLink?: PageBackNavExtraLink;
}

export const PageBackNav: React.FC<PageBackNavProps> = ({
  fallback = { name: 'catalog' },
  backLabel = 'Volver atrás',
  catalogLabel = 'Volver al catálogo',
  extraLink,
  secondaryLink
}) => {
  const { canGoBack, previousRoute, goBack, goToCatalog } = useAppNavigation();

  const showSeparateBackAndCatalog =
    canGoBack && previousRoute !== null && previousRoute.name !== 'catalog';

  return (
    <nav
      aria-label="Navegación de retorno"
      className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs sm:text-sm"
    >
      {showSeparateBackAndCatalog ? (
        <>
          <button
            type="button"
            onClick={() => goBack(fallback)}
            className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer group"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform shrink-0" />
            <span>{backLabel}</span>
          </button>

          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={goToCatalog}
            className="font-medium text-[var(--text-muted)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
          >
            {catalogLabel}
          </button>

          {secondaryLink && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
              <button
                type="button"
                onClick={secondaryLink.onClick}
                title={secondaryLink.title}
                className="font-medium text-[var(--text-muted)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
              >
                {secondaryLink.label}
              </button>
            </>
          )}
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={goToCatalog}
            className="inline-flex items-center gap-2 font-medium text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer group"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform shrink-0" />
            <span>{catalogLabel}</span>
          </button>

          {extraLink && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
              <button
                type="button"
                onClick={extraLink.onClick}
                title={extraLink.title}
                className="font-medium text-[var(--text-muted)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
              >
                {extraLink.label}
              </button>
            </>
          )}
        </>
      )}
    </nav>
  );
};
