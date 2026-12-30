import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { siteConfig, SupportedLocale } from '../utils/siteConfig';

const STORAGE_KEY = 'cancionero_locale';

export const TRANSLATIONS = {
  es: {
    'nav.catalog': 'Catálogo',
    'nav.albums': 'Álbumes',
    'nav.songbook': 'Repertorio',
    'nav.search': 'Buscar',
    'nav.chords': 'Acordes',
    'nav.scales': 'Escalas',
    'nav.resources': 'Recursos',
    'nav.studio': 'Taller',
    'nav.authorAccess': 'Acceso Autor',
    'nav.newSong': 'Nueva Canción',
    'nav.newSongShort': 'Nueva',
    'nav.switchLangLabel': 'Cambiar idioma a inglés',
    'footer.dashboard': 'Dashboard de Autor',
    'footer.gitSync': 'Sincronizar con Git',
    'footer.authorAccess': 'Acceso Autor (GitHub)',
    'footer.songbook': 'Cancionero PDF (Atril)',
    'footer.offlinePack': 'Repertorio offline',
    'footer.docs': 'Documentación MIR & DSP',
    'footer.authorGuide': 'Guía de Codificación',
    'footer.setupWizard': 'Asistente de configuración',
    'footer.manifesto': 'Manifiesto',
    'footer.contact': 'Contacto de Autor',
    'footer.rights': 'Todos los derechos reservados.',
    'footer.updatedAt': 'Actualizado',
    'catalog.publicHeading': 'Repertorio Público',
    'catalog.adminHeading': 'Panel de Administración & Catálogo',
    'filters.searchPlaceholder': 'Buscar por título, álbum, verso, tonalidad, género, fecha...',
    'filters.favorites': 'Favoritas',
    'filters.surprise': 'Sorpréndeme',
    'album.share': 'Compartir',
    'album.linkCopied': 'Enlace copiado',
    'album.downloadSongbook': 'Descargar Songbook PDF (Atril)',
    'album.generatingSongbook': 'Generando Songbook PDF...',
    'album.listeningMode': 'Modo Escucha',
    'album.options': 'Opciones',
    'album.packingZip': 'Empaquetando...',
    'songbook.shareQr': 'Compartir / QR',
    'songbook.startLive': 'Iniciar Directo (Modo Escenario)',
    'songbook.listeningMode': 'Modo Escucha',
    'songbook.quickSheet': 'Hoja 1 pág.',
    'songbook.exportZip': 'Exportar ZIP',
    'songbook.packingZip': 'Empaquetando...',
    'songbook.savedSetlists': 'Repertorios Guardados',
    'songbook.heading': 'Edición Impresa y Repertorio de Directo',
    'offline.title': 'Repertorio Offline para Atril',
    'offline.ariaLabel': 'Repertorio sin conexión',
    'offline.savedMessage': 'Repertorio guardado para lectura y atril sin conexión.',
    'offline.download': 'Descargar / Actualizar',
    'offline.clear': 'Borrar caché',
    'offline.close': 'Cerrar',
    'queue.closeAria': 'Cerrar Modo Escucha',
    'queue.openSong': 'Abrir ficha',
    'queue.queueLabel': 'Cola',
    'queue.auto': 'Auto',
    'queue.directAudio': 'Audio directo',
    'queue.noLyrics': 'Esta pista todavía no tiene letra disponible.',
    'queue.streamingHint': 'Esta pista no tiene archivo de audio directo aquí. Escúchala en plataformas:'
  },
  en: {
    'nav.catalog': 'Catalog',
    'nav.albums': 'Albums',
    'nav.songbook': 'Setlists',
    'nav.search': 'Search',
    'nav.chords': 'Chords',
    'nav.scales': 'Scales',
    'nav.resources': 'Resources',
    'nav.studio': 'Studio',
    'nav.authorAccess': 'Author Sign In',
    'nav.newSong': 'New Song',
    'nav.newSongShort': 'New',
    'nav.switchLangLabel': 'Switch language to Spanish',
    'footer.dashboard': 'Author Dashboard',
    'footer.gitSync': 'Sync with Git',
    'footer.authorAccess': 'Author Sign In (GitHub)',
    'footer.songbook': 'Songbook PDF (Stand)',
    'footer.offlinePack': 'Offline pack',
    'footer.docs': 'MIR & DSP Docs',
    'footer.authorGuide': 'Author Coding Guide',
    'footer.setupWizard': 'Setup Wizard',
    'footer.manifesto': 'Manifesto',
    'footer.contact': 'Contact Author',
    'footer.rights': 'All rights reserved.',
    'footer.updatedAt': 'Updated',
    'catalog.publicHeading': 'Public Repertoire',
    'catalog.adminHeading': 'Admin & Catalog Panel',
    'filters.searchPlaceholder': 'Search by title, album, lyric, key, genre, date...',
    'filters.favorites': 'Favorites',
    'filters.surprise': 'Surprise me',
    'album.share': 'Share',
    'album.linkCopied': 'Link copied',
    'album.downloadSongbook': 'Download Songbook PDF (Stand)',
    'album.generatingSongbook': 'Building Songbook PDF...',
    'album.listeningMode': 'Listening Mode',
    'album.options': 'Options',
    'album.packingZip': 'Packing...',
    'songbook.shareQr': 'Share / QR',
    'songbook.startLive': 'Start Live (Stage Mode)',
    'songbook.listeningMode': 'Listening Mode',
    'songbook.quickSheet': '1-Page Sheet',
    'songbook.exportZip': 'Export ZIP',
    'songbook.packingZip': 'Packing...',
    'songbook.savedSetlists': 'Saved Setlists',
    'songbook.heading': 'Print Edition & Live Setlists',
    'offline.title': 'Offline Repertoire Pack',
    'offline.ariaLabel': 'Offline repertoire',
    'offline.savedMessage': 'Repertoire saved for offline reading and stage mode.',
    'offline.download': 'Download / Update',
    'offline.clear': 'Clear cache',
    'offline.close': 'Close',
    'queue.closeAria': 'Close Listening Mode',
    'queue.openSong': 'Open song sheet',
    'queue.queueLabel': 'Queue',
    'queue.auto': 'Auto',
    'queue.directAudio': 'Direct audio',
    'queue.noLyrics': 'No lyrics are available for this track yet.',
    'queue.streamingHint': 'No direct audio file is hosted here for this track. Listen on streaming platforms:'
  }
} as const;

export type TranslationKey = keyof typeof TRANSLATIONS.es;

export function translate(locale: SupportedLocale, key: TranslationKey): string {
  return TRANSLATIONS[locale]?.[key] ?? TRANSLATIONS.es[key];
}

function resolveInitialLocale(): SupportedLocale {
  try {
    if (typeof window !== 'undefined') {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored === 'es' || stored === 'en') return stored;
    }
  } catch {
    // Ignore storage read errors
  }
  return siteConfig.site.defaultLocale;
}

export interface LocaleContextValue {
  locale: SupportedLocale;
  setLocale: (next: SupportedLocale) => void;
  toggleLocale: () => void;
  t: (key: TranslationKey) => string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export const LocaleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<SupportedLocale>(resolveInitialLocale);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(STORAGE_KEY, locale);
      }
    } catch {
      // Ignore storage write errors
    }
  }, [locale]);

  const setLocale = useCallback((next: SupportedLocale) => {
    setLocaleState(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => (prev === 'es' ? 'en' : 'es'));
  }, []);

  const t = useCallback((key: TranslationKey) => translate(locale, key), [locale]);

  const value = useMemo(
    () => ({ locale, setLocale, toggleLocale, t }),
    [locale, setLocale, toggleLocale, t]
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
};

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) {
    return {
      locale: siteConfig.site.defaultLocale,
      setLocale: () => {},
      toggleLocale: () => {},
      t: (key) => translate(siteConfig.site.defaultLocale, key)
    };
  }
  return ctx;
}
