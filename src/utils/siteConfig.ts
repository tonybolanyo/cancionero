import rawConfig from '../../cancionero.config.json';
import metadata from '../../metadata.json';

export type SupportedLocale = 'es' | 'en';

export interface CancioneroConfig {
  site: {
    name: string;
    subtitle: string;
    description: string;
    url: string;
    defaultLocale: SupportedLocale;
    supportedLocales: SupportedLocale[];
  };
  author: {
    displayName: string;
    fullName: string;
    email: string;
    githubUser: string;
  };
  features: {
    offlinePack: boolean;
    listeningQueue: boolean;
    universalImporter: boolean;
    languageSwitcher: boolean;
    ogImages: boolean;
  };
  theme: {
    ogBackground: string;
    ogSurface: string;
    ogAccent: string;
    ogText: string;
    ogMuted: string;
  };
}

export interface SiteMetadata {
  name: string;
  subtitle: string;
  description: string;
  url: string;
  author: string;
  authorFullName: string;
  authorEmail: string;
}

const cfg = rawConfig as Partial<CancioneroConfig>;

export const siteConfig: CancioneroConfig = {
  site: {
    name: cfg.site?.name || metadata.name || 'Cancionero de versos perdidos',
    subtitle:
      cfg.site?.subtitle ||
      metadata.subtitle ||
      'Canciones de autor, letras íntimas y poesía acústica',
    description:
      cfg.site?.description ||
      metadata.description ||
      'Versos que se perdieron un día y regresaron convertidos en canciones.',
    url: (cfg.site?.url || 'https://tonygb.com/cancionero').replace(/\/+$/, ''),
    defaultLocale: cfg.site?.defaultLocale === 'en' ? 'en' : 'es',
    supportedLocales: Array.isArray(cfg.site?.supportedLocales) && cfg.site.supportedLocales.length > 0
      ? (cfg.site.supportedLocales.filter((l): l is SupportedLocale => l === 'es' || l === 'en'))
      : ['es', 'en']
  },
  author: {
    displayName: cfg.author?.displayName || 'Tony',
    fullName: cfg.author?.fullName || 'Tony García Bernal',
    email: cfg.author?.email || 'tony@tonygb.com',
    githubUser: cfg.author?.githubUser || 'tonygb'
  },
  features: {
    offlinePack: cfg.features?.offlinePack !== false,
    listeningQueue: cfg.features?.listeningQueue !== false,
    universalImporter: cfg.features?.universalImporter !== false,
    languageSwitcher: cfg.features?.languageSwitcher !== false,
    ogImages: cfg.features?.ogImages !== false
  },
  theme: {
    ogBackground: cfg.theme?.ogBackground || '#141210',
    ogSurface: cfg.theme?.ogSurface || '#211c17',
    ogAccent: cfg.theme?.ogAccent || '#d97706',
    ogText: cfg.theme?.ogText || '#faf5ef',
    ogMuted: cfg.theme?.ogMuted || '#a8a095'
  }
};

export const siteMetadata: SiteMetadata = {
  name: siteConfig.site.name,
  subtitle: siteConfig.site.subtitle,
  description: siteConfig.site.description,
  url: siteConfig.site.url,
  author: siteConfig.author.displayName,
  authorFullName: siteConfig.author.fullName,
  authorEmail: siteConfig.author.email
};
