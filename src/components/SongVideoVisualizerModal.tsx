import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Play,
  Pause,
  RotateCcw,
  Film,
  Sliders,
  Volume2,
  VolumeX,
  Upload,
  Music,
  ShieldCheck,
  Video
} from 'lucide-react';
import { Song } from '../types/song';
import { Album } from '../types/album';
import { useAuth } from '../context/AuthContext';
import { useKeyboardShortcuts, SHORTCUT_PRIORITY } from '../hooks/useKeyboardShortcuts';
import { StorageService } from '../services/storageService';
import { useAvailableAudioTakes } from '../hooks/useAvailableAudioTakes';
import {
  ASPECT_RATIO_LIST,
  ASPECT_RATIO_PRESETS,
  DEFAULT_VIDEO_STUDIO_SETTINGS,
  EFFECT_OPTIONS,
  RESOLUTION_PRESETS,
  THEME_OPTIONS,
  formatFileSize,
  formatVideoTime,
  getVideoDimensions
} from '../lib/video/presets';
import {
  deleteCustomVideoTemplate,
  getAllVideoTemplates,
  loadCustomVideoTemplates,
  saveCustomVideoTemplate,
  validateTemplateSpec
} from '../lib/video/templateRegistry';
import { useVideoVisualizerRecorder } from '../lib/video/useVideoVisualizerRecorder';
import { AUDIO_FILE_INPUT_ACCEPT } from '../lib/audio/audioFormats';
import type {
  AspectRatioId,
  BackgroundTheme,
  EffectOption,
  LyricFontStyle,
  ResolutionConfig,
  ThemeOption,
  VideoResolution,
  VideoStudioSettings,
  VideoTemplateSpec,
  VisualizerEffect
} from '../lib/video/types';
import { VisualizerSettingsTab } from './video/VisualizerSettingsTab';
import { VisualizerExportTab } from './video/VisualizerExportTab';
import { AccessibleModal } from './modals/AccessibleModal';

export { formatFileSize, RESOLUTION_PRESETS, EFFECT_OPTIONS, THEME_OPTIONS };
export type {
  VideoResolution,
  ResolutionConfig,
  VisualizerEffect,
  EffectOption,
  BackgroundTheme,
  ThemeOption,
  LyricFontStyle
};

const STUDIO_SETTINGS_STORAGE_KEY = 'cancionero_video_studio_settings_v1';

function loadSavedStudioSettings(): VideoStudioSettings {
  try {
    const raw = localStorage.getItem(STUDIO_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_VIDEO_STUDIO_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<VideoStudioSettings>;
    return {
      ...DEFAULT_VIDEO_STUDIO_SETTINGS,
      ...parsed,
      metadataFields: Array.isArray(parsed.metadataFields)
        ? parsed.metadataFields
        : DEFAULT_VIDEO_STUDIO_SETTINGS.metadataFields
    };
  } catch {
    return DEFAULT_VIDEO_STUDIO_SETTINGS;
  }
}

export interface SongVideoVisualizerWorkspaceProps {
  song: Song;
  albums?: Album[];
  onClose?: () => void;
  allSongs?: Song[];
  onSelectOtherSong?: (song: Song) => void;
  mode?: 'modal' | 'page';
}

interface SongVideoVisualizerModalProps {
  song: Song;
  albums?: Album[];
  onClose: () => void;
  allSongs?: Song[];
  onSelectOtherSong?: (song: Song) => void;
}

export const SongVideoVisualizerWorkspace: React.FC<SongVideoVisualizerWorkspaceProps> = ({
  song,
  albums,
  onClose,
  allSongs = [],
  onSelectOtherSong,
  mode = 'page'
}) => {
  const { isAuthor } = useAuth();
  const { register, unregister } = useKeyboardShortcuts();

  const resolvedAlbums = useMemo<Album[]>(() => {
    if (albums && albums.length > 0) return albums;
    return StorageService.getAlbums();
  }, [albums]);

  const [templates, setTemplates] = useState<VideoTemplateSpec[]>(() => getAllVideoTemplates());
  const [customTemplateIds, setCustomTemplateIds] = useState<Set<string>>(
    () => new Set(loadCustomVideoTemplates().map((t) => t.id))
  );
  const [settings, setSettings] = useState<VideoStudioSettings>(() => loadSavedStudioSettings());
  const [customBgUrl, setCustomBgUrl] = useState<string | null>(null);
  const [selectedAudioTakeId, setSelectedAudioTakeId] = useState<string>(
    () => song.primaryAudioTakeId || 'primary'
  );
  const [rightPanelTab, setRightPanelTab] = useState<'studio' | 'export'>('studio');

  // Reset selected take when switching song
  useEffect(() => {
    setSelectedAudioTakeId(song.primaryAudioTakeId || 'primary');
  }, [song.id, song.primaryAudioTakeId]);

  // Persist studio settings
  useEffect(() => {
    try {
      localStorage.setItem(STUDIO_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage errors
    }
  }, [settings]);

  const activeTemplate = useMemo<VideoTemplateSpec>(() => {
    return (
      templates.find((t) => t.id === settings.templateId) ||
      templates[0]
    );
  }, [templates, settings.templateId]);

  const updateSettings = (patch: Partial<VideoStudioSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const handleSelectTemplate = (tpl: VideoTemplateSpec) => {
    const d = tpl.defaults || {};
    setSettings((prev) => ({
      ...prev,
      templateId: tpl.id,
      theme: d.themeId || prev.theme,
      effect: d.effect || prev.effect,
      fontStyle: d.fontStyle || prev.fontStyle,
      lyricAlign: d.align || prev.lyricAlign,
      coverShape: d.coverShape || prev.coverShape,
      showCover: d.showCover !== undefined ? d.showCover : prev.showCover,
      showMetadataBadge: d.showMetadata !== undefined ? d.showMetadata : prev.showMetadataBadge,
      showChords: d.showChords !== undefined ? d.showChords : prev.showChords,
      showChordDiagram: d.showChordDiagram !== undefined ? d.showChordDiagram : prev.showChordDiagram,
      showWaveform: d.showWaveform !== undefined ? d.showWaveform : prev.showWaveform,
      showProgressBar: d.showProgress !== undefined ? d.showProgress : prev.showProgressBar,
      showSectionBadge: d.showSectionBadge !== undefined ? d.showSectionBadge : prev.showSectionBadge
    }));
  };

  const handleImportTemplateJson = (jsonText: string): { ok: boolean; error?: string } => {
    try {
      const parsed = JSON.parse(jsonText);
      const result = validateTemplateSpec(parsed);
      if (!result.valid || !result.template) {
        return { ok: false, error: result.errors.join(' ') };
      }
      saveCustomVideoTemplate(result.template);
      setTemplates(getAllVideoTemplates());
      setCustomTemplateIds(new Set(loadCustomVideoTemplates().map((t) => t.id)));
      handleSelectTemplate(result.template);
      return { ok: true };
    } catch {
      return { ok: false, error: 'El texto del archivo no es un JSON sintácticamente válido.' };
    }
  };

  const handleDeleteCustomTemplate = (templateId: string) => {
    deleteCustomVideoTemplate(templateId);
    const updated = getAllVideoTemplates();
    setTemplates(updated);
    setCustomTemplateIds(new Set(loadCustomVideoTemplates().map((t) => t.id)));
    if (settings.templateId === templateId && updated[0]) {
      handleSelectTemplate(updated[0]);
    }
  };

  const recorder = useVideoVisualizerRecorder({
    song,
    albums: resolvedAlbums,
    isAuthor,
    settings,
    template: activeTemplate,
    customBgUrl,
    selectedAudioTakeId,
    onRecordingComplete: () => setRightPanelTab('export')
  });

  // Register Escape only when rendered as a modal overlay
  useEffect(() => {
    if (!isAuthor || mode !== 'modal' || !onClose) return;

    register('video-visualizer-escape', {
      key: 'Escape',
      priority: SHORTCUT_PRIORITY.MODAL + 1,
      description: 'Cerrar estudio de vídeo',
      when: () => isAuthor && mode === 'modal',
      callback: () => {
        onClose();
        return true;
      }
    });

    return () => unregister('video-visualizer-escape');
  }, [isAuthor, mode, register, unregister, onClose]);

  const handleCustomImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const url = URL.createObjectURL(file);
      setCustomBgUrl(url);
      updateSettings({ theme: 'custom-image' });
    }
  };

  const activeDim = getVideoDimensions(settings.aspectRatio, settings.quality);
  const ratioPreset = ASPECT_RATIO_PRESETS[settings.aspectRatio] || ASPECT_RATIO_PRESETS['16:9'];
  const isModal = mode === 'modal';
  const rawAudioTakes = useMemo(() => song.audioTakes || [], [song.audioTakes]);
  const { visibleTakes: audioTakes } = useAvailableAudioTakes(rawAudioTakes);

  if (!isAuthor) {
    return null;
  }

  return (
    <div
      className={
        isModal
          ? 'relative w-full max-w-[1380px] max-h-[96vh] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-[var(--text-primary)]'
          : 'w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl shadow-sm flex flex-col overflow-hidden text-[var(--text-primary)]'
      }
    >
      {/* Hidden Audio Element */}
      {recorder.resolvedAudioUrl && (
        <audio
          ref={recorder.audioRef}
          src={recorder.resolvedAudioUrl}
          crossOrigin="anonymous"
          playsInline
          onTimeUpdate={recorder.handleTimeUpdate}
          onLoadedMetadata={recorder.handleLoadedMetadata}
          onEnded={recorder.handleAudioEnded}
          onError={(e) => {
            console.warn('Error en el elemento de audio de SongVideoVisualizerModal:', e);
            recorder.setIsPlaying(false);
            recorder.setAudioError('No se pudo cargar la pista de audio para el visualizador.');
          }}
        />
      )}

      {/* Top Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] flex items-center justify-center shrink-0">
            <Video className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {isModal ? (
                <h2 id="video-visualizer-title" className="font-serif text-lg font-bold text-[var(--text-primary)] truncate">
                  Estudio de Vídeo Musical
                </h2>
              ) : (
                <h1 id="video-visualizer-title" className="font-serif text-xl font-bold text-[var(--text-primary)] truncate">
                  Estudio de Vídeo Musical
                </h1>
              )}
            </div>
            <p className="text-xs text-[var(--text-muted)] truncate font-mono tabular-nums">
              {song.title} · {ratioPreset.shortLabel} ({activeDim.width}×{activeDim.height}) · {activeTemplate?.name}
            </p>
          </div>
        </div>

        {/* Song / Take / Close Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {allSongs.length > 1 && onSelectOtherSong && (
            <select
              value={song.id}
              onChange={(e) => {
                const target = allSongs.find((s) => s.id === e.target.value);
                if (target) onSelectOtherSong(target);
              }}
              aria-label="Seleccionar canción"
              className="text-xs px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] focus:outline-none cursor-pointer max-w-[190px]"
            >
              {allSongs.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          )}

          {audioTakes.length > 0 && (
            <select
              value={selectedAudioTakeId}
              onChange={(e) => setSelectedAudioTakeId(e.target.value)}
              aria-label="Seleccionar toma de audio"
              className="text-xs px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] focus:outline-none cursor-pointer max-w-[180px]"
            >
              <option value="primary">Audio principal</option>
              {audioTakes.map((take) => (
                <option key={take.id} value={take.id}>
                  {take.label}{take.category ? ` (${take.category})` : ''}
                </option>
              ))}
            </select>
          )}

          {isModal && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-xl hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
              title="Cerrar estudio"
              aria-label="Cerrar"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Split Studio Workspace */}
      <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
        {/* Left/Center: Live Canvas Stage & Transport */}
        <div className="lg:col-span-7 p-4 sm:p-5 flex flex-col gap-3.5 border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
          {/* Quick Aspect Ratio Switcher Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-x-auto">
              {ASPECT_RATIO_LIST.map((preset) => {
                const active = settings.aspectRatio === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={recorder.isRecording}
                    onClick={() => updateSettings({ aspectRatio: preset.id as AspectRatioId })}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                      active
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-bold'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {preset.shortLabel}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => updateSettings({ showSafeZones: !settings.showSafeZones })}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                settings.showSafeZones
                  ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] text-[var(--accent-primary)]'
                  : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
              title="Mostrar guías de zona segura para TikTok, Reels y Shorts"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Zonas seguras</span>
            </button>
          </div>

          {/* Responsive Aspect-Adaptive Canvas Viewport */}
          <div className="relative w-full min-h-[280px] sm:min-h-[380px] flex-1 bg-zinc-950 rounded-2xl border border-[var(--border-subtle)] p-3 flex items-center justify-center overflow-hidden">
            <div
              className="relative w-full h-full flex items-center justify-center"
              style={{ maxHeight: isModal ? '48vh' : '560px' }}
            >
              <canvas
                ref={recorder.canvasRef}
                width={activeDim.width}
                height={activeDim.height}
                style={{
                  aspectRatio: `${activeDim.width} / ${activeDim.height}`,
                  maxHeight: isModal ? '48vh' : '540px',
                  maxWidth: '100%'
                }}
                className="w-auto h-auto max-w-full max-h-full rounded-xl shadow-2xl object-contain bg-black"
              />
            </div>

            {recorder.isRecording && (
              <div className="absolute top-4 left-4 flex items-center gap-2 px-3 py-1 rounded-lg bg-red-600/95 text-white font-mono text-xs font-bold shadow-lg">
                <span>GRABANDO ({recorder.recordingProgress}%)</span>
              </div>
            )}
          </div>

          {/* Playback Transport Bar */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={recorder.togglePlay}
                className="w-10 h-10 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] flex items-center justify-center transition-colors cursor-pointer shrink-0"
                title={recorder.isPlaying ? 'Pausar' : 'Reproducir'}
                aria-label={recorder.isPlaying ? 'Pausar' : 'Reproducir'}
              >
                {recorder.isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
              </button>

              <button
                type="button"
                onClick={() => recorder.handleSeek(0)}
                className="p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer shrink-0"
                title="Reiniciar"
                aria-label="Reiniciar desde el inicio"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <div className="font-mono text-xs text-[var(--text-muted)] tabular-nums whitespace-nowrap">
                <span className="text-[var(--text-primary)] font-bold">{formatVideoTime(recorder.currentTime)}</span>
                <span> / {formatVideoTime(recorder.duration)}</span>
              </div>
            </div>

            <div className="flex-1 min-w-[140px] flex items-center">
              <input
                type="range"
                min="0"
                max={recorder.duration || 100}
                step="0.25"
                value={recorder.currentTime}
                onChange={(e) => recorder.handleSeek(parseFloat(e.target.value))}
                aria-label="Posición de reproducción"
                className="w-full accent-[var(--accent-primary)] cursor-pointer"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => recorder.setIsMuted(!recorder.isMuted)}
                className="p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
                title={recorder.isMuted ? 'Activar sonido' : 'Silenciar'}
                aria-label={recorder.isMuted ? 'Activar sonido' : 'Silenciar'}
              >
                {recorder.isMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4" />}
              </button>

              {!recorder.isRecording ? (
                <button
                  type="button"
                  onClick={recorder.startRecording}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-red-600 hover:bg-red-700 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Film className="w-3.5 h-3.5" />
                  <span>Grabar Vídeo</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={recorder.stopRecording}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-zinc-800 hover:bg-zinc-700 flex items-center gap-1.5 transition-colors cursor-pointer border border-zinc-600 whitespace-nowrap shrink-0"
                >
                  <Pause className="w-3.5 h-3.5" />
                  <span>Detener ({recorder.recordingProgress}%)</span>
                </button>
              )}
            </div>
          </div>

          {/* Audio Source Bar */}
          <div className="px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Music className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              <span className="text-[var(--text-secondary)] truncate">
                {recorder.isLoadingAudio && 'Cargando pista de audio y forma de onda...'}
                {!recorder.isLoadingAudio && recorder.audioError && recorder.audioError}
                {!recorder.isLoadingAudio && !recorder.audioError && recorder.audioSourceType === 'drive' && 'Maqueta privada desde Google Drive'}
                {!recorder.isLoadingAudio && !recorder.audioError && recorder.audioSourceType === 'take' && 'Toma de audio seleccionada'}
                {!recorder.isLoadingAudio && !recorder.audioError && recorder.audioSourceType === 'custom' && `Archivo local: ${recorder.customAudioFile?.name}`}
                {!recorder.isLoadingAudio && !recorder.audioError && recorder.audioSourceType === 'url' && 'Pista de audio vinculada a la canción'}
                {!recorder.isLoadingAudio && !recorder.audioError && recorder.audioSourceType === 'synthetic' && 'Modo acústico procedimental (sin archivo adjunto)'}
              </span>
            </div>

            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-primary)] hover:bg-[var(--accent-subtle)] rounded-lg border border-[var(--accent-border)] cursor-pointer transition-colors whitespace-nowrap shrink-0">
              <Upload className="w-3.5 h-3.5" />
              <span>Cargar otro audio</span>
              <input
                type="file"
                accept={AUDIO_FILE_INPUT_ACCEPT}
                onChange={recorder.handleCustomAudioUpload}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {/* Right Studio Inspector & Export Panel */}
        <div className="lg:col-span-5 flex flex-col bg-[var(--bg-surface)]">
          <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]">
            <button
              type="button"
              onClick={() => setRightPanelTab('studio')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                rightPanelTab === 'studio'
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Diseño y Capas</span>
            </button>

            <button
              type="button"
              onClick={() => setRightPanelTab('export')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                rightPanelTab === 'export'
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              <span>Exportar {recorder.recordedBlob ? '· Listo' : ''}</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-5 max-h-[68vh] lg:max-h-[700px]">
            {rightPanelTab === 'studio' ? (
              <VisualizerSettingsTab
                settings={settings}
                onUpdateSettings={updateSettings}
                templates={templates}
                customTemplateIds={customTemplateIds}
                onSelectTemplate={handleSelectTemplate}
                onImportTemplateJson={handleImportTemplateJson}
                onDeleteCustomTemplate={handleDeleteCustomTemplate}
                onCustomImageUpload={handleCustomImageUpload}
                extractedPalette={recorder.extractedPalette}
                hasAlbumCover={recorder.hasAlbumCover}
                isRecording={recorder.isRecording}
              />
            ) : (
              <VisualizerExportTab
                aspectRatio={settings.aspectRatio}
                quality={settings.quality}
                recordedBlob={recorder.recordedBlob}
                recordedVideoUrl={recorder.recordedVideoUrl}
                isUploadingToDrive={recorder.isUploadingToDrive}
                driveUploadSuccess={recorder.driveUploadSuccess}
                driveUploadError={recorder.driveUploadError}
                onDownloadVideo={recorder.handleDownloadVideo}
                onSaveToDrive={recorder.handleSaveToDrive}
                onGoToPreview={() => setRightPanelTab('studio')}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const SongVideoVisualizerModal: React.FC<SongVideoVisualizerModalProps> = ({
  song,
  albums,
  onClose,
  allSongs = [],
  onSelectOtherSong
}) => {
  const { isAuthor } = useAuth();

  return (
    <AccessibleModal
      isOpen={isAuthor}
      onClose={onClose}
      titleId="video-visualizer-title"
      zIndexClass="z-50"
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md animate-fadeIn overflow-y-auto"
      panelClassName="relative w-full max-w-[1380px] flex items-center justify-center focus:outline-none"
    >
      <SongVideoVisualizerWorkspace
        song={song}
        albums={albums}
        onClose={onClose}
        allSongs={allSongs}
        onSelectOtherSong={onSelectOtherSong}
        mode="modal"
      />
    </AccessibleModal>
  );
};
