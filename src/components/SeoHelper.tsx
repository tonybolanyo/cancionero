import { useMemo } from 'react';
import {
  useMetaTags,
  generateSongSchema,
  generateBreadcrumbSchema,
  type MetaTagsConfig
} from '../hooks/useMetaTags';
import { Song } from '../types/song';
import { SEO_CONFIG, getCanonicalUrl, getSiteUrl } from '../utils/seoConfig';
import { formatYearMonth } from '../utils/releaseDate';
import type { AppRoute } from '../context/NavigationContext';

interface SeoHelperProps {
  title?: string;
  description?: string;
  keywords?: string[];
  ogImage?: string;
  ogUrl?: string;
  song?: Song | null;
  routeName?: AppRoute['name'];
  breadcrumbs?: Array<{ name: string; url?: string }>;
  ogType?: string;
  canonicalUrl?: string;
  structuredData?: Record<string, unknown>;
}

const ROUTE_SEO_META: Partial<
  Record<AppRoute['name'], { title: string; description: string; path: string; robots?: string }>
> = {
  catalog: {
    title: SEO_CONFIG.site.name,
    description: SEO_CONFIG.site.description,
    path: '/',
  },
  albums: {
    title: `Discografía y Álbumes - ${SEO_CONFIG.site.name}`,
    description: 'Explora los álbumes, discos conceptuales y repertorio completo de canciones originales.',
    path: '/albumes/',
  },
  songbook: {
    title: `Atril / Cancionero en Vivo - ${SEO_CONFIG.site.name}`,
    description: 'Modo atril para ensayo y escenario con setlists, transporte de acordes y letras listas para tocar.',
    path: '/cancionero-atril/',
  },
  'audio-analyzer': {
    title: `Analizador Armónico y Rítmico - ${SEO_CONFIG.site.name}`,
    description: 'Detección local de BPM, tonalidad, cromagrama y acordes en el navegador mediante Web Audio API y WASM.',
    path: '/analizador-audio/',
    robots: SEO_CONFIG.robots.noIndex,
  },
  'chord-dictionary': {
    title: `Diccionario de Acordes - ${SEO_CONFIG.site.name}`,
    description: 'Biblioteca interactiva de digitaciones de acordes para guitarra, ukelele y teclado.',
    path: '/diccionario-acordes/',
  },
  'scale-dictionary': {
    title: `Diccionario de Escalas - ${SEO_CONFIG.site.name}`,
    description: 'Guía visual de escalas musicales, modos y digitaciones en mástil para improvisación y composición.',
    path: '/diccionario-escalas/',
  },
  'algorithm-lab': {
    title: `Laboratorio de Algoritmos DSP / MIR - ${SEO_CONFIG.site.name}`,
    description: 'Curso interactivo para ingeniería y ciencia de audio: ejecuta y compara en vivo detección de acordes, cromagrama, ritmo y transcripción de guitarra.',
    path: '/laboratorio-algoritmos/',
  },
  'looper-guide': {
    title: `Guía de Versiones con Looper (Boss RC-20XL) - ${SEO_CONFIG.site.name}`,
    description: 'Tutorial interactivo paso a paso, simulador de pedal Boss RC-20XL y desglose por canción desde el audio original hasta los loops en directo.',
    path: '/guia-looper/',
  },
  about: {
    title: `Acerca del Cancionero - ${SEO_CONFIG.site.name}`,
    description: 'Manifiesto, historia y proceso artesanal detrás del Cancionero de versos perdidos.',
    path: '/acerca-de/',
  },
  docs: {
    title: `Fundamentos MIR y DSP - ${SEO_CONFIG.site.name}`,
    description: 'Curso técnico completo sobre los algoritmos de detección de BPM, tonalidad, acordes, bajo e inversiones.',
    path: '/fundamentos/',
  },
};

/**
 * SeoHelper component - Manages SEO meta tags and structured data
 * Use this component at the root level or in route-specific pages
 */
export function SeoHelper({
  title,
  description,
  keywords,
  ogImage,
  ogUrl,
  song,
  routeName,
  breadcrumbs,
  ogType,
  canonicalUrl,
  structuredData,
}: SeoHelperProps) {
  const seoConfig = useMemo<MetaTagsConfig>(() => {
    if (song) {
      const songTitle = `${song.title} - ${SEO_CONFIG.site.name}`;
      const songDateLabel = formatYearMonth(song.year, song.month, 'long');
      const songDescription =
        song.notes ||
        `Canción en ${song.key} por ${SEO_CONFIG.artist.name}. ${
          song.genre ? `Género: ${song.genre}. ` : ''
        }${songDateLabel ? `${song.month ? 'Fecha' : 'Año'}: ${songDateLabel}. ` : ''}`;
      const songUrl = getCanonicalUrl(`/cancion/${encodeURIComponent(song.id)}/`);

      return {
        title: songTitle,
        description: songDescription,
        keywords: [
          'canción',
          'poesía',
          song.title,
          song.genre || 'acústico',
          song.key,
          ...(song.tags || []),
        ],
        ogTitle: songTitle,
        ogDescription: songDescription,
        ogUrl: songUrl,
        ogType: 'music.song',
        twitterTitle: songTitle,
        twitterDescription: songDescription,
        canonicalUrl: songUrl,
        robots: SEO_CONFIG.robots.default,
        structuredData: generateSongSchema({
          id: song.id,
          title: song.title,
          description: songDescription,
          year: song.year,
          month: song.month,
          duration: song.duration,
          genre: song.genre,
          spotifyUrl: song.spotifyUrl,
          youtubeUrl: song.youtubeUrl,
        }),
      };
    }

    const routeMeta = routeName ? ROUTE_SEO_META[routeName] : undefined;
    const resolvedUrl =
      canonicalUrl ||
      ogUrl ||
      (routeMeta ? getCanonicalUrl(routeMeta.path) : getSiteUrl());

    const resolvedStructuredData =
      structuredData ||
      (breadcrumbs && breadcrumbs.length > 0 ? generateBreadcrumbSchema(breadcrumbs) : undefined);

    return {
      title: title || routeMeta?.title,
      description: description || routeMeta?.description,
      keywords,
      ogImage,
      ogUrl: resolvedUrl,
      ogType: ogType || 'website',
      canonicalUrl: resolvedUrl,
      robots: routeMeta?.robots || SEO_CONFIG.robots.default,
      ...(resolvedStructuredData ? { structuredData: resolvedStructuredData } : {}),
    };
  }, [song, routeName, breadcrumbs, title, description, keywords, ogImage, ogUrl, ogType, canonicalUrl, structuredData]);

  useMetaTags({
    ...seoConfig,
    ogTitle: seoConfig.ogTitle || seoConfig.title,
    ogDescription: seoConfig.ogDescription || seoConfig.description,
    twitterTitle: seoConfig.twitterTitle || seoConfig.ogTitle || seoConfig.title,
    twitterDescription:
      seoConfig.twitterDescription || seoConfig.ogDescription || seoConfig.description,
    twitterImage: seoConfig.ogImage,
    canonicalUrl: seoConfig.canonicalUrl,
  });

  return null;
}

export default SeoHelper;
