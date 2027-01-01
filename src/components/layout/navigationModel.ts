import { NavTab } from '../../hooks/useSongCatalog';
import { AppRoute } from '../../context/NavigationContext';

export interface NavItemDescriptor {
  id: string;
  label: string;
  title?: string;
  isActive: boolean;
  badgeText?: string;
  hasDot?: boolean;
  tone?: 'default' | 'primary' | 'danger';
}

export interface NavigationModelInput {
  isAuthor: boolean;
  activeTab: NavTab;
  isAlbumsActive: boolean;
  activeRouteName?: AppRoute['name'];
  hasUncommittedChanges: boolean;
  hasNewAlbum?: boolean;
  hasAudioAnalyzer?: boolean;
  hasVideoVisualizer?: boolean;
  hasSongbook?: boolean;
  hasChordDictionary?: boolean;
  hasScaleDictionary?: boolean;
  hasAlgorithmLab?: boolean;
  hasLooperGuide?: boolean;
  hasAuthorGuide?: boolean;
  hasSetupWizard?: boolean;
}

export function isCatalogRoute(activeRouteName?: AppRoute['name']): boolean {
  return !activeRouteName || activeRouteName === 'catalog';
}

export function getPrimaryNavItems(input: NavigationModelInput): NavItemDescriptor[] {
  const onCatalog = isCatalogRoute(input.activeRouteName) && !input.isAlbumsActive;

  const items: NavItemDescriptor[] = [
    {
      id: 'tab-all',
      label: 'Canciones',
      isActive: onCatalog && input.activeTab === 'all'
    },
    {
      id: 'albums',
      label: 'Álbumes',
      isActive: input.isAlbumsActive
    },
    {
      id: 'tab-published',
      label: 'Publicadas',
      isActive: onCatalog && input.activeTab === 'published'
    },
    {
      id: 'tab-private',
      label: 'Inéditas',
      isActive: onCatalog && input.activeTab === 'private'
    }
  ];

  if (input.isAuthor) {
    items.push({
      id: 'tab-drafts',
      label: 'Borradores',
      isActive: onCatalog && input.activeTab === 'drafts'
    });
  }

  return items;
}

export function getAuthorStudioItems(input: NavigationModelInput): NavItemDescriptor[] {
  if (!input.isAuthor) {
    return [];
  }

  const onCatalog = isCatalogRoute(input.activeRouteName);
  const items: NavItemDescriptor[] = [
    {
      id: 'new-song',
      label: 'Nueva Canción',
      title: 'Crear o escribir una nueva canción',
      isActive: input.activeRouteName === 'song-new',
      tone: 'primary'
    }
  ];

  if (input.hasNewAlbum) {
    items.push({
      id: 'new-album',
      label: 'Nuevo Álbum',
      title: 'Crear un nuevo álbum o disco',
      isActive: input.activeRouteName === 'album-new'
    });
  }

  items.push(
    {
      id: 'git-sync',
      label: 'Sincronización Git',
      title: 'Archivos Markdown / JSON y Sincronización Git',
      isActive: input.activeRouteName === 'git-sync',
      hasDot: input.hasUncommittedChanges,
      badgeText: input.hasUncommittedChanges ? 'Pendiente' : undefined
    },
    {
      id: 'tab-dashboard',
      label: 'Dashboard y Respaldos',
      title: 'Estadísticas del repertorio y copias de seguridad',
      isActive: onCatalog && input.activeTab === 'dashboard'
    }
  );

  if (input.hasAudioAnalyzer) {
    items.push({
      id: 'audio-analyzer',
      label: 'Detector de Audio',
      title: 'Analizar un audio suelto para crear una nueva canción (tempo, tonalidad y acordes)',
      isActive: input.activeRouteName === 'audio-analyzer'
    });
  }

  items.push({
    id: 'spotify-import',
    label: 'Importar Disco (Spotify)',
    title: 'Importar canciones de un disco de Spotify',
    isActive: input.activeRouteName === 'spotify-import'
  });

  if (input.hasVideoVisualizer) {
    items.push({
      id: 'video-visualizer',
      label: 'Vídeo YouTube',
      title: 'Generar vídeo para YouTube con letra sincronizada',
      isActive: input.activeRouteName === 'video-visualizer',
      tone: 'danger'
    });
  }

  if (input.hasAuthorGuide) {
    items.push({
      id: 'author-guide',
      label: 'Guía de Codificación',
      title: 'Referencia rápida para codificar canciones en Markdown, acordes y tablatura',
      isActive: input.activeRouteName === 'author-guide'
    });
  }

  if (input.hasSetupWizard) {
    items.push({
      id: 'setup-wizard',
      label: 'Asistente de configuración',
      title: 'Configurar usuario autor, almacenamiento, APIs y despliegue paso a paso',
      isActive: input.activeRouteName === 'setup-wizard'
    });
  }

  return items;
}

export function getResourceItems(input: NavigationModelInput): NavItemDescriptor[] {
  const items: NavItemDescriptor[] = [];

  if (input.hasSongbook) {
    items.push({
      id: 'songbook',
      label: 'Cancionero PDF',
      title: 'Exportar repertorio en formato Cancionero imprimible (PDF) para atril',
      isActive: input.activeRouteName === 'songbook'
    });
  }

  if (input.hasChordDictionary) {
    items.push({
      id: 'chord-dictionary',
      label: 'Diccionario de Acordes',
      title: 'Diccionario de acordes para guitarra',
      isActive: input.activeRouteName === 'chord-dictionary'
    });
  }

  if (input.hasScaleDictionary) {
    items.push({
      id: 'scale-dictionary',
      label: 'Diccionario de Escalas',
      title: 'Diccionario de escalas para guitarra',
      isActive: input.activeRouteName === 'scale-dictionary'
    });
  }

  if (input.hasAlgorithmLab) {
    items.push({
      id: 'algorithm-lab',
      label: 'Laboratorio DSP / MIR',
      title: 'Curso interactivo y comparativa en vivo de algoritmos de acordes y transcripción de guitarra',
      isActive: input.activeRouteName === 'algorithm-lab'
    });
  }

  if (input.hasLooperGuide) {
    items.push({
      id: 'looper-guide',
      label: 'Guía de Looper (RC-20XL)',
      title: 'Tutorial paso a paso y simulador para hacer versiones con pedal de looper desde el audio original',
      isActive: input.activeRouteName === 'looper-guide'
    });
  }

  items.push({
    id: 'about',
    label: 'Manifiesto',
    title: 'Sobre el proyecto y manifiesto de autor',
    isActive: input.activeRouteName === 'about'
  });

  return items;
}
