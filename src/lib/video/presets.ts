import { Song } from '../../types/song';
import { SyncedLyricLine } from '../../types/lyrics';
import { parseLrc, cleanRawText, CHORD_BRACKET_REGEX } from '../lyrics/parseLrc';
import { SAMPLE_LRC_TEXT } from '../../data/sampleLrc';
import {
  AspectRatioId,
  AspectRatioPreset,
  BackgroundTheme,
  EffectOption,
  FontOption,
  LyricFontStyle,
  OrientationCategory,
  ResolutionConfig,
  SongMetadataField,
  ThemeOption,
  VideoColorPalette,
  VideoQualityId,
  VideoResolution,
  VideoStudioSettings
} from './types';

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatVideoTime(sec: number): string {
  if (isNaN(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function parseSongDurationSeconds(duration?: string): number {
  if (duration) {
    const parts = duration.split(':');
    if (parts.length === 2) {
      const m = parseInt(parts[0], 10);
      const s = parseInt(parts[1], 10);
      if (!isNaN(m) && !isNaN(s) && m * 60 + s > 0) {
        return m * 60 + s;
      }
    }
  }
  return 180;
}

export function sanitizeVideoFilename(
  title: string,
  resolution: VideoResolution,
  mimeType: string,
  aspectRatio?: AspectRatioId
): string {
  const cleanTitle =
    (title || 'cancion')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'cancion';
  const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
  if (aspectRatio) {
    const cleanRatio = aspectRatio.replace(':', 'x');
    return `${cleanTitle}-${cleanRatio}-${resolution}.${ext}`;
  }
  return `${cleanTitle}-visualizador-${resolution}.${ext}`;
}

export function deriveVisualizerLyrics(
  song: Pick<Song, 'id' | 'title' | 'lyrics' | 'lrc' | 'duration'>,
  showChords: boolean
): SyncedLyricLine[] {
  const rawLrc = song.lrc || (song.id === 'si-me-pierdo' ? SAMPLE_LRC_TEXT : '');
  if (rawLrc && rawLrc.trim()) {
    const parsed = parseLrc(rawLrc);
    if (parsed.lines && parsed.lines.length > 0) {
      return parsed.lines;
    }
  }

  const cleanLyrics = cleanRawText(song.lyrics);
  const rawLines = cleanLyrics.split('\n');
  const validLines: { text: string; chords?: string }[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const hasChords = /\[([A-G][#b]?[^\]]*)\]/.test(trimmed);
    const textOnly = trimmed.replace(CHORD_BRACKET_REGEX, '').trim();
    if (textOnly) {
      validLines.push({
        text: showChords ? trimmed : textOnly,
        chords: hasChords ? trimmed.match(CHORD_BRACKET_REGEX)?.join(' ') : undefined
      });
    }
  }

  if (validLines.length === 0) {
    return [
      { id: '1', time: 0, text: song.title },
      { id: '2', time: 4, text: 'Cancionero de versos perdidos' },
      { id: '3', time: 8, text: 'Música y poesía de autor' }
    ];
  }

  const songEstSeconds = parseSongDurationSeconds(song.duration) || Math.max(120, validLines.length * 5);
  const step = Math.max(1, songEstSeconds - 6) / Math.max(1, validLines.length);

  return validLines.map((item, idx) => ({
    id: `derived-line-${idx}`,
    time: Math.round((4 + idx * step) * 10) / 10,
    text: item.text
  }));
}

export const ASPECT_RATIO_PRESETS: Record<AspectRatioId, AspectRatioPreset> = {
  '16:9': {
    id: '16:9',
    label: '16:9 Panorámico',
    shortLabel: '16:9',
    ratioWidth: 16,
    ratioHeight: 9,
    orientation: 'landscape',
    platforms: 'YouTube, TV y escritorio',
    dimensions: {
      '1080p': { width: 1920, height: 1080, bitrate: 6_000_000 },
      '720p': { width: 1280, height: 720, bitrate: 3_500_000 },
      '360p': { width: 640, height: 360, bitrate: 1_200_000 }
    }
  },
  '16:10': {
    id: '16:10',
    label: '16:10 Estudio',
    shortLabel: '16:10',
    ratioWidth: 16,
    ratioHeight: 10,
    orientation: 'landscape',
    platforms: 'Monitores 16:10 y tabletas',
    dimensions: {
      '1080p': { width: 1920, height: 1200, bitrate: 6_200_000 },
      '720p': { width: 1280, height: 800, bitrate: 3_600_000 },
      '360p': { width: 640, height: 400, bitrate: 1_300_000 }
    }
  },
  '4:3': {
    id: '4:3',
    label: '4:3 Clásico',
    shortLabel: '4:3',
    ratioWidth: 4,
    ratioHeight: 3,
    orientation: 'landscape',
    platforms: 'Formato clásico y iPad',
    dimensions: {
      '1080p': { width: 1440, height: 1080, bitrate: 5_200_000 },
      '720p': { width: 1024, height: 768, bitrate: 3_000_000 },
      '360p': { width: 640, height: 480, bitrate: 1_200_000 }
    }
  },
  '1:1': {
    id: '1:1',
    label: '1:1 Cuadrado',
    shortLabel: '1:1',
    ratioWidth: 1,
    ratioHeight: 1,
    orientation: 'square',
    platforms: 'Instagram Feed y carátula',
    dimensions: {
      '1080p': { width: 1080, height: 1080, bitrate: 4_800_000 },
      '720p': { width: 720, height: 720, bitrate: 2_800_000 },
      '360p': { width: 480, height: 480, bitrate: 1_100_000 }
    }
  },
  '4:5': {
    id: '4:5',
    label: '4:5 Vertical Feed',
    shortLabel: '4:5',
    ratioWidth: 4,
    ratioHeight: 5,
    orientation: 'portrait',
    platforms: 'Instagram Feed vertical',
    dimensions: {
      '1080p': { width: 1080, height: 1350, bitrate: 5_200_000 },
      '720p': { width: 720, height: 900, bitrate: 3_000_000 },
      '360p': { width: 480, height: 600, bitrate: 1_200_000 }
    }
  },
  '9:16': {
    id: '9:16',
    label: '9:16 Móvil Vertical',
    shortLabel: '9:16',
    ratioWidth: 9,
    ratioHeight: 16,
    orientation: 'portrait',
    platforms: 'TikTok, Reels y YouTube Shorts',
    dimensions: {
      '1080p': { width: 1080, height: 1920, bitrate: 6_000_000 },
      '720p': { width: 720, height: 1280, bitrate: 3_500_000 },
      '360p': { width: 360, height: 640, bitrate: 1_200_000 }
    }
  }
};

export const ASPECT_RATIO_LIST: AspectRatioPreset[] = Object.values(ASPECT_RATIO_PRESETS);

export function getOrientationForAspect(aspectRatio: AspectRatioId): OrientationCategory {
  return ASPECT_RATIO_PRESETS[aspectRatio]?.orientation || 'landscape';
}

export function getVideoDimensions(
  aspectRatio: AspectRatioId,
  quality: VideoQualityId
): { width: number; height: number; bitrate: number; label: string } {
  const preset = ASPECT_RATIO_PRESETS[aspectRatio] || ASPECT_RATIO_PRESETS['16:9'];
  const dim = preset.dimensions[quality] || preset.dimensions['1080p'];
  return {
    ...dim,
    label: `${preset.shortLabel} · ${quality} (${dim.width}×${dim.height})`
  };
}

export const RESOLUTION_PRESETS: Record<VideoResolution, ResolutionConfig> = {
  '1080p': {
    label: 'Máxima Nitidez (1080p)',
    width: 1920,
    height: 1080,
    bitrate: 6_000_000,
    description: 'Máxima definición para YouTube, TikTok e Instagram'
  },
  '720p': {
    label: 'Equilibrado (720p HD)',
    width: 1280,
    height: 720,
    bitrate: 3_500_000,
    description: 'Buen balance entre fluidez de grabación y peso de archivo'
  },
  '360p': {
    label: 'Prueba Rápida (360p)',
    width: 640,
    height: 360,
    bitrate: 1_200_000,
    description: 'Borradores ligeros y comprobación ágil'
  }
};

export const EFFECT_OPTIONS: EffectOption[] = [
  { id: 'spectrum-bars', name: 'Barras de Espectro', description: 'Barras ecualizadas con picos flotantes' },
  { id: 'dual-mirror-bars', name: 'Espectro Espejo Dual', description: 'Barras simétricas centradas desde el eje medio' },
  { id: 'wave-ribbon', name: 'Onda Sinusoidal', description: 'Cinta fluida luminosa que oscila con la voz y guitarra' },
  { id: 'circular-orb', name: 'Orbe / Vinilo Radial', description: 'Disco concéntrico con rayos reactivos al compás' },
  { id: 'pulse-ring', name: 'Anillo Armónico', description: 'Aros concéntricos que laten con los graves y acordes' },
  { id: 'particle-burst', name: 'Nebulosa Radial', description: 'Rayos de luz y destellos que vibran con la dinámica' },
  { id: 'acoustic-minimal', name: 'Minimalista Acústico', description: 'Trazo sutil e intimista para temas de cantautor' }
];

export const FONT_OPTIONS: FontOption[] = [
  {
    id: 'serif',
    label: 'Fraunces',
    canvasFont: '"Fraunces", ui-serif, Georgia, serif',
    previewClass: 'font-serif',
    description: 'Editorial literaria de cantautor'
  },
  {
    id: 'playfair',
    label: 'Playfair',
    canvasFont: '"Playfair Display", Georgia, serif',
    previewClass: 'font-serif',
    description: 'Serifa clásica de alto contraste'
  },
  {
    id: 'cormorant',
    label: 'Cormorant',
    canvasFont: '"Cormorant Garamond", Georgia, serif',
    previewClass: 'font-serif',
    description: 'Poética estilizada para baladas'
  },
  {
    id: 'sans',
    label: 'Plus Jakarta',
    canvasFont: '"Plus Jakarta Sans", system-ui, sans-serif',
    previewClass: 'font-sans',
    description: 'Geométrica limpia y contemporánea'
  },
  {
    id: 'dm-sans',
    label: 'DM Sans',
    canvasFont: '"DM Sans", system-ui, sans-serif',
    previewClass: 'font-sans',
    description: 'Lectura directa optimizada para móvil'
  },
  {
    id: 'oswald',
    label: 'Oswald',
    canvasFont: '"Oswald", system-ui, sans-serif',
    previewClass: 'font-sans tracking-tight',
    description: 'Condensada rotunda de alto impacto'
  },
  {
    id: 'mono',
    label: 'JetBrains Mono',
    canvasFont: '"JetBrains Mono", ui-monospace, monospace',
    previewClass: 'font-mono',
    description: 'Estética de libreta y estudio técnico'
  }
];

export function resolveCanvasFontFamily(fontStyle: LyricFontStyle): string {
  return FONT_OPTIONS.find((f) => f.id === fontStyle)?.canvasFont || FONT_OPTIONS[0].canvasFont;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'warm-amber',
    name: 'Crepúsculo Ámbar',
    gradient: 'from-[#1a0e07] via-[#2b160a] to-[#0d0703]',
    accent: '#f59e0b',
    description: 'Calidez de madera de guitarra y luz de lámpara',
    palette: {
      bgStops: ['#1a0e07', '#2b160a', '#0d0703'],
      spotlightRgba: 'rgba(245, 158, 11, 0.16)',
      surfaceBg: 'rgba(24, 14, 8, 0.72)',
      surfaceBorder: 'rgba(245, 158, 11, 0.28)',
      primary: '#f59e0b',
      secondary: '#d97706',
      textPrimary: '#fffbeb',
      textSecondary: 'rgba(254, 243, 199, 0.78)',
      textMuted: 'rgba(253, 230, 138, 0.56)',
      lyricBase: 'rgba(255, 251, 235, 0.38)',
      lyricHighlight: '#ffffff',
      chordAccent: '#fbbf24',
      particleRgb: '251, 191, 36'
    }
  },
  {
    id: 'midnight',
    name: 'Estudio Nocturno',
    gradient: 'from-[#090d16] via-[#0f172a] to-[#050811]',
    accent: '#38bdf8',
    description: 'Azul pizarra y noche profunda con luz cenital',
    palette: {
      bgStops: ['#090d16', '#0f172a', '#050811'],
      spotlightRgba: 'rgba(56, 189, 248, 0.15)',
      surfaceBg: 'rgba(15, 23, 42, 0.72)',
      surfaceBorder: 'rgba(56, 189, 248, 0.28)',
      primary: '#38bdf8',
      secondary: '#0284c7',
      textPrimary: '#f8fafc',
      textSecondary: 'rgba(226, 232, 240, 0.78)',
      textMuted: 'rgba(148, 163, 184, 0.65)',
      lyricBase: 'rgba(248, 250, 252, 0.36)',
      lyricHighlight: '#ffffff',
      chordAccent: '#7dd3fc',
      particleRgb: '186, 230, 253'
    }
  },
  {
    id: 'classic-vinyl',
    name: 'Vinilo Clásico',
    gradient: 'from-[#141416] via-[#1c1b1f] to-[#0a0a0c]',
    accent: '#e2b340',
    description: 'Sobriedad analógica en antracita y oro viejo',
    palette: {
      bgStops: ['#141416', '#1e1d22', '#0a0a0c'],
      spotlightRgba: 'rgba(226, 179, 64, 0.14)',
      surfaceBg: 'rgba(24, 24, 27, 0.76)',
      surfaceBorder: 'rgba(226, 179, 64, 0.25)',
      primary: '#e2b340',
      secondary: '#b48318',
      textPrimary: '#fafaf9',
      textSecondary: 'rgba(231, 229, 228, 0.78)',
      textMuted: 'rgba(168, 162, 158, 0.65)',
      lyricBase: 'rgba(250, 250, 249, 0.36)',
      lyricHighlight: '#ffffff',
      chordAccent: '#facc15',
      particleRgb: '250, 204, 21'
    }
  },
  {
    id: 'emerald-folk',
    name: 'Bosque Acústico',
    gradient: 'from-[#061811] via-[#0b241b] to-[#030d09]',
    accent: '#34d399',
    description: 'Verde esmeralda y musgo, calma orgánica',
    palette: {
      bgStops: ['#061811', '#0a231a', '#030e09'],
      spotlightRgba: 'rgba(52, 211, 153, 0.15)',
      surfaceBg: 'rgba(6, 28, 20, 0.72)',
      surfaceBorder: 'rgba(52, 211, 153, 0.28)',
      primary: '#34d399',
      secondary: '#059669',
      textPrimary: '#ecfdf5',
      textSecondary: 'rgba(209, 250, 229, 0.78)',
      textMuted: 'rgba(167, 243, 208, 0.56)',
      lyricBase: 'rgba(236, 253, 245, 0.36)',
      lyricHighlight: '#ffffff',
      chordAccent: '#6ee7b7',
      particleRgb: '110, 231, 183'
    }
  },
  {
    id: 'deep-space',
    name: 'Noche Íntima',
    gradient: 'from-[#0b051b] via-[#13092b] to-[#05020c]',
    accent: '#c084fc',
    description: 'Púrpura profundo y destellos tenues',
    palette: {
      bgStops: ['#0b051b', '#150a30', '#05020c'],
      spotlightRgba: 'rgba(192, 132, 252, 0.16)',
      surfaceBg: 'rgba(18, 10, 38, 0.74)',
      surfaceBorder: 'rgba(192, 132, 252, 0.28)',
      primary: '#c084fc',
      secondary: '#9333ea',
      textPrimary: '#faf5ff',
      textSecondary: 'rgba(243, 232, 255, 0.78)',
      textMuted: 'rgba(216, 180, 254, 0.58)',
      lyricBase: 'rgba(250, 245, 255, 0.36)',
      lyricHighlight: '#ffffff',
      chordAccent: '#d8b4fe',
      particleRgb: '216, 180, 254'
    }
  },
  {
    id: 'crimson-stage',
    name: 'Escenario Carmesí',
    gradient: 'from-[#1b070a] via-[#2b0b12] to-[#0b0305]',
    accent: '#f43f5e',
    description: 'Terciopelo rojo y foco cálido de teatro acústico',
    palette: {
      bgStops: ['#1b070a', '#2b0b12', '#0b0305'],
      spotlightRgba: 'rgba(244, 63, 94, 0.16)',
      surfaceBg: 'rgba(30, 8, 14, 0.74)',
      surfaceBorder: 'rgba(244, 63, 94, 0.28)',
      primary: '#f43f5e',
      secondary: '#e11d48',
      textPrimary: '#fff1f2',
      textSecondary: 'rgba(255, 228, 230, 0.8)',
      textMuted: 'rgba(253, 164, 175, 0.6)',
      lyricBase: 'rgba(255, 241, 242, 0.36)',
      lyricHighlight: '#ffffff',
      chordAccent: '#fda4af',
      particleRgb: '253, 164, 175'
    }
  },
  {
    id: 'paper-editorial',
    name: 'Papel de Cancionero',
    gradient: 'from-[#f4efe4] via-[#ebe3d3] to-[#dfd5c1]',
    accent: '#b45309',
    description: 'Estética luminosa de cuaderno editorial impreso',
    palette: {
      bgStops: ['#f6f2e9', '#ece4d4', '#dfd4bf'],
      spotlightRgba: 'rgba(180, 83, 9, 0.08)',
      surfaceBg: 'rgba(255, 255, 255, 0.72)',
      surfaceBorder: 'rgba(28, 25, 23, 0.14)',
      primary: '#b45309',
      secondary: '#78350f',
      textPrimary: '#1c1917',
      textSecondary: 'rgba(41, 37, 36, 0.78)',
      textMuted: 'rgba(87, 83, 78, 0.68)',
      lyricBase: 'rgba(28, 25, 23, 0.32)',
      lyricHighlight: '#1c1917',
      chordAccent: '#b45309',
      particleRgb: '180, 83, 9',
      isLight: true
    }
  },
  {
    id: 'album-palette',
    name: 'Paleta del Disco',
    gradient: 'from-[#18181b] via-[#27272a] to-[#09090b]',
    accent: '#f59e0b',
    description: 'Extrae automáticamente los colores de la portada del álbum',
    palette: {
      bgStops: ['#121215', '#1d1d22', '#08080a'],
      spotlightRgba: 'rgba(245, 158, 11, 0.16)',
      surfaceBg: 'rgba(18, 18, 22, 0.72)',
      surfaceBorder: 'rgba(255, 255, 255, 0.18)',
      primary: '#f59e0b',
      secondary: '#d97706',
      textPrimary: '#ffffff',
      textSecondary: 'rgba(255, 255, 255, 0.80)',
      textMuted: 'rgba(255, 255, 255, 0.56)',
      lyricBase: 'rgba(255, 255, 255, 0.38)',
      lyricHighlight: '#ffffff',
      chordAccent: '#fbbf24',
      particleRgb: '255, 255, 255'
    }
  },
  {
    id: 'cover-art',
    name: 'Portada Difuminada',
    gradient: 'from-[#0f172a] to-[#020617]',
    accent: '#f59e0b',
    description: 'Fondo atmosférico derivado de la portada difuminada',
    palette: {
      bgStops: ['#0f172a', '#1e293b', '#020617'],
      spotlightRgba: 'rgba(245, 158, 11, 0.14)',
      surfaceBg: 'rgba(10, 12, 18, 0.65)',
      surfaceBorder: 'rgba(255, 255, 255, 0.18)',
      primary: '#f59e0b',
      secondary: '#ea580c',
      textPrimary: '#ffffff',
      textSecondary: 'rgba(255, 255, 255, 0.84)',
      textMuted: 'rgba(255, 255, 255, 0.6)',
      lyricBase: 'rgba(255, 255, 255, 0.42)',
      lyricHighlight: '#ffffff',
      chordAccent: '#fde047',
      particleRgb: '255, 255, 255'
    }
  }
];

export const ALL_METADATA_FIELDS: Array<{ id: SongMetadataField; label: string }> = [
  { id: 'title', label: 'Título' },
  { id: 'artist', label: 'Autor / Artista' },
  { id: 'albumTitle', label: 'Disco / Álbum' },
  { id: 'year', label: 'Año' },
  { id: 'trackNumber', label: 'Nº de pista' },
  { id: 'genre', label: 'Género' },
  { id: 'key', label: 'Tonalidad' },
  { id: 'tempo', label: 'Tempo (BPM)' },
  { id: 'timeSignature', label: 'Compás' },
  { id: 'tuning', label: 'Afinación' },
  { id: 'notes', label: 'Notas / Historia' },
  { id: 'watermark', label: 'Marca de agua' }
];

export const DEFAULT_VIDEO_STUDIO_SETTINGS: VideoStudioSettings = {
  aspectRatio: '16:9',
  quality: '1080p',
  templateId: 'editorial-clasico',
  theme: 'warm-amber',
  effect: 'spectrum-bars',
  fontStyle: 'serif',
  lyricFontScale: 1,
  chordFontScale: 1,
  metadataFontScale: 1,
  lyricAlign: 'center',
  coverShape: 'rounded',
  showCover: true,
  showMetadataBadge: true,
  metadataFields: ['title', 'artist', 'albumTitle', 'year', 'key', 'tempo', 'watermark'],
  showChords: true,
  showChordDiagram: true,
  chordInstrument: 'guitar',
  showWaveform: true,
  showProgressBar: true,
  showSectionBadge: true,
  showSafeZones: false,
  lrcOffsetMs: 0,
  watermarkText: 'Tony GB · Cancionero de autor',
  customAccentColor: null
};

export function resolveEffectivePalette(
  theme: BackgroundTheme,
  extractedPalette: VideoColorPalette | null,
  customAccentColor: string | null
): VideoColorPalette {
  const baseOption = THEME_OPTIONS.find((t) => t.id === theme) || THEME_OPTIONS[0];
  let palette: VideoColorPalette = { ...baseOption.palette };

  if (theme === 'album-palette' && extractedPalette) {
    palette = { ...extractedPalette };
  } else if (theme === 'cover-art' && extractedPalette) {
    palette = {
      ...palette,
      primary: extractedPalette.primary,
      secondary: extractedPalette.secondary,
      chordAccent: extractedPalette.chordAccent,
      spotlightRgba: extractedPalette.spotlightRgba
    };
  }

  if (customAccentColor && /^#[0-9a-fA-F]{6}$/.test(customAccentColor)) {
    palette = {
      ...palette,
      primary: customAccentColor,
      chordAccent: customAccentColor
    };
  }

  return palette;
}
