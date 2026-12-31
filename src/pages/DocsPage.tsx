import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronRight,
  Clock,
  FileText,
  GraduationCap,
  List,
  Menu,
  Search,
  X
} from 'lucide-react';
import 'katex/dist/katex.min.css';
import { useAppNavigation } from '../context/NavigationContext';
import { useTheme } from '../context/ThemeContext';
import { SeoHelper } from '../components/SeoHelper';
import { generateBreadcrumbSchema } from '../hooks/useMetaTags';
import { getAppBaseUrl } from '../utils/appUrl';
import { getCanonicalUrl, getSiteUrl, SEO_CONFIG } from '../utils/seoConfig';
import {
  getAllFundamentosDocs,
  getFundamentosDocBySlug
} from '../lib/docs/fundamentosContent';
import { getDocRoutePath } from '../lib/docs/fundamentosMeta';
import { renderFundamentosMarkdownToHtml } from '../lib/docs/markdownHtml';
import { ErrorBoundary } from '../components/ErrorBoundary';

interface DocsPageProps {
  slug?: string;
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return '';
  }
}

export const DocsPage: React.FC<DocsPageProps> = ({ slug }) => {
  const { navigate, goBack, goToCatalog, canGoBack, previousRoute } = useAppNavigation();
  const { theme } = useTheme();
  const allDocs = useMemo(() => getAllFundamentosDocs(), []);
  const activeDoc = useMemo(
    () => getFundamentosDocBySlug(slug) || allDocs[0],
    [slug, allDocs]
  );

  const [chapterFilter, setChapterFilter] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const articleRef = useRef<HTMLDivElement | null>(null);
  const baseUrl = getAppBaseUrl();

  const renderedHtml = useMemo(() => {
    if (!activeDoc) return '';
    return renderFundamentosMarkdownToHtml(activeDoc.markdown, {
      baseUrl,
      omitFirstH1: true
    });
  }, [activeDoc, baseUrl]);

  const filteredDocs = useMemo(() => {
    const q = chapterFilter.trim().toLowerCase();
    if (!q) return allDocs;
    return allDocs.filter(
      (doc) =>
        doc.title.toLowerCase().includes(q) ||
        doc.shortTitle.toLowerCase().includes(q) ||
        doc.chapterLabel.toLowerCase().includes(q) ||
        doc.toc.some((h) => h.text.toLowerCase().includes(q))
    );
  }, [allDocs, chapterFilter]);

  // Dynamically initialize and render Mermaid diagrams only when needed
  useEffect(() => {
    const container = articleRef.current;
    if (!container) return;

    const mermaidNodes = Array.from(
      container.querySelectorAll<HTMLElement>('pre.mermaid')
    );
    if (mermaidNodes.length === 0) return;

    // Reset clean source before rendering (handles theme toggle or chapter changes)
    mermaidNodes.forEach((node) => {
      if (!node.dataset.mermaidRaw) {
        node.dataset.mermaidRaw = node.textContent || '';
      }
      node.removeAttribute('data-processed');
      node.textContent = node.dataset.mermaidRaw;
    });

    let cancelled = false;

    import('mermaid')
      .then(({ default: mermaid }) => {
        if (cancelled) return;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: theme === 'dark' ? 'dark' : 'neutral',
          fontFamily: 'var(--font-sans)'
        });
        return mermaid.run({ nodes: mermaidNodes });
      })
      .catch(() => {
        // Keep raw Mermaid source fallback readable on failure
      });

    return () => {
      cancelled = true;
    };
  }, [renderedHtml, theme]);

  // Scroll to hash anchor when landing on a chapter section
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.hash) return;
    const rawId = safeDecodeURIComponent(window.location.hash.slice(1));
    if (!rawId || rawId.startsWith('/')) return;

    const timer = window.setTimeout(() => {
      const target = document.getElementById(rawId);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);

    return () => window.clearTimeout(timer);
  }, [activeDoc?.slug]);

  // Handle clicks inside rendered HTML for seamless SPA navigation
  const handleArticleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement | null)?.closest('a');
    if (!anchor) return;

    const docSlugAttr = anchor.getAttribute('data-doc-slug');
    const docHashAttr = anchor.getAttribute('data-doc-hash');
    const hrefAttr = anchor.getAttribute('href') || '';

    if (docSlugAttr !== null) {
      event.preventDefault();
      const targetUrl = getDocRoutePath(docSlugAttr, baseUrl, docHashAttr || undefined);
      navigate(targetUrl);
      setMobileMenuOpen(false);
      return;
    }

    if (hrefAttr.startsWith('#')) {
      event.preventDefault();
      const targetId = safeDecodeURIComponent(hrefAttr.slice(1));
      if (!targetId) return;
      const el = document.getElementById(targetId);
      if (el) {
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${hrefAttr}`);
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  if (!activeDoc) {
    return null;
  }

  const canonicalPath = activeDoc.slug
    ? `/fundamentos/${encodeURIComponent(activeDoc.slug)}/`
    : '/fundamentos/';
  const canonicalUrl = getCanonicalUrl(canonicalPath);
  const pageTitle = activeDoc.slug
    ? `${activeDoc.shortTitle} · Fundamentos MIR y DSP - ${SEO_CONFIG.site.name}`
    : `Fundamentos de Análisis Musical Digital (MIR y DSP) - ${SEO_CONFIG.site.name}`;

  const breadcrumbs = [
    { name: 'Inicio', url: getSiteUrl('/') },
    { name: 'Fundamentos MIR y DSP', url: getCanonicalUrl('/fundamentos/') },
    ...(activeDoc.slug
      ? [{ name: activeDoc.chapterLabel, url: canonicalUrl }]
      : [])
  ];

  const articleStructuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': activeDoc.slug ? 'TechArticle' : 'Course',
        headline: activeDoc.title,
        name: activeDoc.title,
        description: activeDoc.description,
        inLanguage: 'es',
        url: canonicalUrl,
        ...(activeDoc.slug
          ? {
              isPartOf: {
                '@type': 'Course',
                name: 'Curso de Fundamentos de Análisis Musical Digital (MIR y DSP)',
                url: getCanonicalUrl('/fundamentos/')
              }
            }
          : {
              provider: {
                '@type': 'Organization',
                name: SEO_CONFIG.site.name,
                url: getSiteUrl('/')
              }
            }),
        author: {
          '@type': 'Person',
          name: SEO_CONFIG.artist.name
        }
      },
      generateBreadcrumbSchema(breadcrumbs)
    ]
  };

  return (
    <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 animate-fade-in">
      <SeoHelper
        title={pageTitle}
        description={activeDoc.description}
        ogType="article"
        canonicalUrl={canonicalUrl}
        ogUrl={canonicalUrl}
        keywords={[
          'MIR',
          'DSP',
          'BPM',
          'detección de acordes',
          'tonalidad',
          'bajo',
          'inversiones',
          'Viterbi',
          'Web Audio API',
          'Essentia',
          activeDoc.shortTitle
        ]}
        structuredData={articleStructuredData}
      />

      {/* Top breadcrumb & mobile drawer toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6 pb-4 border-b border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-[var(--text-secondary)]">
          {canGoBack && previousRoute?.name !== 'catalog' && (
            <>
              <button
                type="button"
                onClick={() => goBack({ name: 'catalog' })}
                className="inline-flex items-center gap-1.5 font-medium hover:text-[var(--accent-primary)] transition-colors cursor-pointer group"
              >
                <ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
                <span>Volver atrás</span>
              </button>
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            </>
          )}
          <button
            type="button"
            onClick={goToCatalog}
            className="inline-flex items-center gap-1.5 font-medium hover:text-[var(--accent-primary)] transition-colors cursor-pointer group"
          >
            {!(canGoBack && previousRoute?.name !== 'catalog') && (
              <ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
            )}
            <span>Catálogo</span>
          </button>
          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          <a
            href={getDocRoutePath('', baseUrl)}
            onClick={(e) => {
              e.preventDefault();
              navigate({ name: 'docs' });
            }}
            className="hover:text-[var(--accent-primary)] transition-colors font-medium"
          >
            Fundamentos MIR &amp; DSP
          </a>
          {activeDoc.slug && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              <span className="text-[var(--text-primary)] font-semibold">
                {activeDoc.chapterLabel}
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          className="lg:hidden inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--border-medium)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)] transition-colors cursor-pointer"
          aria-expanded={mobileMenuOpen}
          aria-label="Índice de capítulos"
        >
          {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          <span>Capítulos ({allDocs.length})</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[290px_minmax(0,1fr)_240px] gap-6 lg:gap-8 items-start">
        {/* Left Sidebar: Course Chapters Navigation */}
        <aside
          aria-label="Índice del curso"
          className={`${
            mobileMenuOpen ? 'block' : 'hidden'
          } lg:block lg:sticky lg:top-20 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-4 shadow-sm`}
        >
          <div className="flex items-center gap-2 mb-3">
            <GraduationCap className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <h2 className="text-xs font-mono uppercase tracking-wider font-bold text-[var(--text-primary)]">
              Temario Completo
            </h2>
          </div>

          <div className="relative mb-3">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={chapterFilter}
              onChange={(e) => setChapterFilter(e.target.value)}
              placeholder="Filtrar capítulos o temas..."
              aria-label="Filtrar capítulos o temas"
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
            />
          </div>

          <nav className="space-y-1 max-h-[65vh] overflow-y-auto pr-1">
            {filteredDocs.map((doc) => {
              const isActive = doc.slug === activeDoc.slug;
              const href = getDocRoutePath(doc.slug, baseUrl);
              return (
                <a
                  key={doc.filename}
                  href={href}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(doc.slug ? { name: 'docs', slug: doc.slug } : { name: 'docs' });
                    setMobileMenuOpen(false);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`block px-3 py-2 rounded-xl text-xs transition-colors border ${
                    isActive
                      ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--text-primary)] font-semibold'
                      : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span
                      className={`font-mono text-[10px] uppercase tracking-wider ${
                        isActive ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {doc.chapterLabel}
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)]">
                      {doc.readingMinutes} min
                    </span>
                  </div>
                  <div className="leading-snug">{doc.shortTitle}</div>
                </a>
              );
            })}
            {filteredDocs.length === 0 && (
              <p className="text-xs text-[var(--text-muted)] py-3 text-center">
                No hay capítulos que coincidan con "{chapterFilter}".
              </p>
            )}
          </nav>
        </aside>

        {/* Center Main Document Reader */}
        <article className="min-w-0 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-5 sm:p-8 lg:p-10 shadow-sm">
          <header className="mb-8 pb-6 border-b border-[var(--border-subtle)]">
            <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-[var(--accent-primary)] uppercase tracking-widest mb-2">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <BookOpen className="w-3.5 h-3.5" />
                {activeDoc.chapterLabel}
              </span>
              <span className="text-[var(--border-strong)]">•</span>
              <span className="inline-flex items-center gap-1 text-[var(--text-muted)] normal-case tracking-normal">
                <Clock className="w-3.5 h-3.5" />
                ~{activeDoc.readingMinutes} min de lectura
              </span>
              <span className="text-[var(--border-strong)]">•</span>
              <span className="inline-flex items-center gap-1 text-[var(--text-muted)] normal-case tracking-normal">
                <FileText className="w-3.5 h-3.5" />
                doc/fundamentos/{activeDoc.filename}
              </span>
            </div>

            <h1 className="font-serif text-2xl sm:text-3xl lg:text-4xl font-bold text-[var(--text-primary)] leading-tight">
              {activeDoc.title}
            </h1>
          </header>

          {/* Compact mobile/tablet TOC */}
          {activeDoc.toc.length > 0 && (
            <details className="xl:hidden mb-6 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4">
              <summary className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider font-semibold text-[var(--text-primary)] cursor-pointer select-none">
                <List className="w-4 h-4 text-[var(--accent-primary)]" />
                <span>Contenido del documento ({activeDoc.toc.length} secciones)</span>
              </summary>
              <nav aria-label="Tabla de contenidos" className="mt-3 space-y-1.5 border-t border-[var(--border-subtle)] pt-3">
                {activeDoc.toc.map((item) => (
                  <a
                    key={item.id}
                    href={`#${item.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      const el = document.getElementById(item.id);
                      if (el) {
                        window.history.replaceState(window.history.state, '', `${window.location.pathname}#${item.id}`);
                        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }
                    }}
                    className={`block text-xs hover:text-[var(--accent-primary)] transition-colors ${
                      item.depth === 3
                        ? 'pl-4 text-[var(--text-muted)]'
                        : 'font-medium text-[var(--text-secondary)]'
                    }`}
                  >
                    {item.text}
                  </a>
                ))}
              </nav>
            </details>
          )}

          {/* Rendered Markdown HTML */}
          <ErrorBoundary
            compact
            resetKey={`${activeDoc.slug || 'index'}-${theme}`}
            title="No se pudo renderizar esta sección del documento"
          >
            <div
              ref={articleRef}
              onClick={handleArticleClick}
              className="doc-prose"
              dangerouslySetInnerHTML={{ __html: renderedHtml }}
            />
          </ErrorBoundary>

          {/* Previous / Next Chapter Pagination */}
          {(activeDoc.prev || activeDoc.next) && (
            <nav
              aria-label="Navegación entre capítulos"
              className="mt-10 pt-6 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 gap-4"
            >
              {activeDoc.prev ? (
                <a
                  href={getDocRoutePath(activeDoc.prev.slug, baseUrl)}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(
                      activeDoc.prev?.slug
                        ? { name: 'docs', slug: activeDoc.prev.slug }
                        : { name: 'docs' }
                    );
                  }}
                  className="group p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:border-[var(--accent-primary)] transition-colors flex flex-col gap-1"
                >
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                    <ArrowLeft className="w-3.5 h-3.5 group-hover:-translate-x-0.5 transition-transform" />
                    Anterior
                  </span>
                  <span className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] transition-colors">
                    {activeDoc.prev.shortTitle}
                  </span>
                </a>
              ) : (
                <div />
              )}

              {activeDoc.next && (
                <a
                  href={getDocRoutePath(activeDoc.next.slug, baseUrl)}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(
                      activeDoc.next?.slug
                        ? { name: 'docs', slug: activeDoc.next.slug }
                        : { name: 'docs' }
                    );
                  }}
                  className="group p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:border-[var(--accent-primary)] transition-colors flex flex-col items-end text-right gap-1"
                >
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                    Siguiente
                    <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                  </span>
                  <span className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] transition-colors">
                    {activeDoc.next.shortTitle}
                  </span>
                </a>
              )}
            </nav>
          )}
        </article>

        {/* Right Sticky Table of Contents (Desktop XL) */}
        {activeDoc.toc.length > 0 && (
          <aside
            aria-label="En este documento"
            className="hidden xl:block sticky top-20 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-4 shadow-sm"
          >
            <div className="flex items-center gap-2 mb-3">
              <List className="w-4 h-4 text-[var(--accent-primary)]" />
              <h2 className="text-xs font-mono uppercase tracking-wider font-bold text-[var(--text-primary)]">
                En este capítulo
              </h2>
            </div>
            <nav className="space-y-1.5 max-h-[68vh] overflow-y-auto pr-1">
              {activeDoc.toc.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    const el = document.getElementById(item.id);
                    if (el) {
                      window.history.replaceState(window.history.state, '', `${window.location.pathname}#${item.id}`);
                      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                  }}
                  className={`block text-xs leading-snug py-0.5 hover:text-[var(--accent-primary)] transition-colors ${
                    item.depth === 3
                      ? 'pl-3 border-l border-[var(--border-subtle)] text-[var(--text-muted)]'
                      : 'text-[var(--text-secondary)] font-medium'
                  }`}
                >
                  {item.text}
                </a>
              ))}
            </nav>
          </aside>
        )}
      </div>
    </div>
  );
};
