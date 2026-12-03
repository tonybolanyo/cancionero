import { SyncedLyricLine } from '../../types/lyrics';
import type { InstrumentType } from '../music/chordDiagrams';

export type AspectRatioId = '16:9' | '16:10' | '4:3' | '1:1' | '4:5' | '9:16';

export type VideoQualityId = '1080p' | '720p' | '360p';

/** Kept as alias for backwards compatibility with existing callers/exports */
export type VideoResolution = VideoQualityId;

export type OrientationCategory = 'landscape' | 'square' | 'portrait';

export interface AspectRatioPreset {
  id: AspectRatioId;
  label: string;
  shortLabel: string;
  ratioWidth: number;
  ratioHeight: number;
  orientation: OrientationCategory;
  platforms: string;
  dimensions: Record<VideoQualityId, { width: number; height: number; bitrate: number }>;
}

export interface ResolutionConfig {
  label: string;
  width: number;
  height: number;
  bitrate: number;
  description: string;
}

export type VisualizerEffect =
  | 'spectrum-bars'
  | 'dual-mirror-bars'
  | 'wave-ribbon'
  | 'circular-orb'
  | 'pulse-ring'
  | 'particle-burst'
  | 'acoustic-minimal';

export interface EffectOption {
  id: VisualizerEffect;
  name: string;
  description: string;
}

export type BackgroundTheme =
  | 'midnight'
  | 'warm-amber'
  | 'classic-vinyl'
  | 'emerald-folk'
  | 'deep-space'
  | 'crimson-stage'
  | 'paper-editorial'
  | 'album-palette'
  | 'cover-art'
  | 'custom-image';

export interface VideoColorPalette {
  bgStops: [string, string, string];
  spotlightRgba: string;
  surfaceBg: string;
  surfaceBorder: string;
  primary: string;
  secondary: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  lyricBase: string;
  lyricHighlight: string;
  chordAccent: string;
  particleRgb: string;
  isLight?: boolean;
}

export interface ThemeOption {
  id: BackgroundTheme;
  name: string;
  gradient: string;
  accent: string;
  description: string;
  palette: VideoColorPalette;
}

export type LyricFontStyle =
  | 'serif'
  | 'playfair'
  | 'cormorant'
  | 'sans'
  | 'dm-sans'
  | 'oswald'
  | 'mono';

export interface FontOption {
  id: LyricFontStyle;
  label: string;
  canvasFont: string;
  previewClass: string;
  description: string;
}

export type TextAlignment = 'left' | 'center' | 'right';
export type VerticalAlignment = 'top' | 'middle' | 'bottom';
export type CoverShape = 'square' | 'rounded' | 'circle' | 'vinyl-disc' | 'vinyl-sleeve';

export type SongMetadataField =
  | 'title'
  | 'artist'
  | 'albumTitle'
  | 'year'
  | 'trackNumber'
  | 'genre'
  | 'key'
  | 'tempo'
  | 'timeSignature'
  | 'tuning'
  | 'notes'
  | 'watermark';

export type TemplateLayerType =
  | 'cover'
  | 'metadata'
  | 'lyrics'
  | 'chords'
  | 'visualizer'
  | 'waveform'
  | 'progress';

export interface NormalizedRect {
  /** Left position normalized 0..1 of canvas width */
  x: number;
  /** Top position normalized 0..1 of canvas height */
  y: number;
  /** Width normalized 0..1 of canvas width */
  w: number;
  /** Height normalized 0..1 of canvas height */
  h: number;
}

export interface TemplateLayerVisibilityCondition {
  requiresCover?: boolean;
  requiresChords?: boolean;
  requiresWaveform?: boolean;
  requiresAlbum?: boolean;
}

export interface VideoTemplateLayer {
  id: string;
  type: TemplateLayerType;
  zIndex: number;
  frame: NormalizedRect;
  align?: TextAlignment;
  valign?: VerticalAlignment;
  visibleIf?: TemplateLayerVisibilityCondition;
  config?: Record<string, unknown>;
  /** Optional overrides keyed by exact AspectRatioId ('9:16', '1:1') or OrientationCategory ('portrait', 'square', 'landscape') */
  aspectOverrides?: Partial<Record<AspectRatioId | OrientationCategory, Partial<NormalizedRect> & {
    align?: TextAlignment;
    valign?: VerticalAlignment;
    hidden?: boolean;
    config?: Record<string, unknown>;
  }>>;
}

export interface VideoTemplateDefaults {
  themeId?: BackgroundTheme;
  effect?: VisualizerEffect;
  fontStyle?: LyricFontStyle;
  align?: TextAlignment;
  coverShape?: CoverShape;
  showCover?: boolean;
  showMetadata?: boolean;
  showChords?: boolean;
  showChordDiagram?: boolean;
  showWaveform?: boolean;
  showProgress?: boolean;
  showSectionBadge?: boolean;
}

export interface VideoTemplateBackgroundConfig {
  mode?: 'theme' | 'cover-blur' | 'theme-or-cover-blur';
  coverBlurPx?: number;
  scrimOpacity?: number;
  particles?: boolean;
  vignette?: boolean;
}

export interface VideoTemplateSpec {
  $schema: 'cancionero-video-template/v1';
  id: string;
  name: string;
  description: string;
  version: string;
  author?: string;
  supportedAspects?: AspectRatioId[];
  defaults?: VideoTemplateDefaults;
  background?: VideoTemplateBackgroundConfig;
  layers: VideoTemplateLayer[];
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  baseSize: number;
  alpha: number;
  hue: number;
}

export interface LyricFrameState {
  active: SyncedLyricLine | null;
  next: SyncedLyricLine | null;
  prev: SyncedLyricLine | null;
  activeIndex: number;
  /** 0..1 continuous karaoke progress across the active line */
  lineProgress: number;
}

export interface ChordTimelineEvent {
  startTime: number;
  endTime: number;
  chord: string;
  source: 'analysis' | 'lyrics';
}

export interface ChordFrameState {
  current: ChordTimelineEvent | null;
  next: ChordTimelineEvent | null;
  /** 0..1 progress within the active chord segment */
  progressToNext: number;
  timeRemainingSec: number;
}

export interface SectionFrameState {
  label: string;
  type: string;
}

export interface VideoStudioSettings {
  aspectRatio: AspectRatioId;
  quality: VideoQualityId;
  templateId: string;
  theme: BackgroundTheme;
  effect: VisualizerEffect;
  fontStyle: LyricFontStyle;
  lyricFontScale: number;
  chordFontScale: number;
  metadataFontScale: number;
  lyricAlign: TextAlignment;
  coverShape: CoverShape;
  showCover: boolean;
  showMetadataBadge: boolean;
  metadataFields: SongMetadataField[];
  showChords: boolean;
  showChordDiagram: boolean;
  chordInstrument: InstrumentType;
  showWaveform: boolean;
  showProgressBar: boolean;
  showSectionBadge: boolean;
  showSafeZones: boolean;
  lrcOffsetMs: number;
  watermarkText: string;
  customAccentColor: string | null;
}
