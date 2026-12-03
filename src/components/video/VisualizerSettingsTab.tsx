import React, { useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Download,
  Film,
  Guitar,
  LayoutGrid,
  Palette,
  Sliders,
  Sparkles,
  Trash2,
  Type,
  Upload
} from 'lucide-react';
import {
  ALL_METADATA_FIELDS,
  ASPECT_RATIO_LIST,
  EFFECT_OPTIONS,
  FONT_OPTIONS,
  RESOLUTION_PRESETS,
  THEME_OPTIONS
} from '../../lib/video/presets';
import { createStarterTemplateJson } from '../../lib/video/templateRegistry';
import {
  AspectRatioId,
  BackgroundTheme,
  CoverShape,
  LyricFontStyle,
  SongMetadataField,
  TextAlignment,
  VideoColorPalette,
  VideoQualityId,
  VideoStudioSettings,
  VideoTemplateSpec,
  VisualizerEffect
} from '../../lib/video/types';
import { InstrumentType } from '../../lib/music/chordDiagrams';
import { TemplateSchematicThumbnail } from './TemplateSchematicThumbnail';

export type StudioInspectorSection = 'templates' | 'style' | 'elements';

export interface VisualizerSettingsTabProps {
  settings: VideoStudioSettings;
  onUpdateSettings: (patch: Partial<VideoStudioSettings>) => void;
  templates: VideoTemplateSpec[];
  customTemplateIds: Set<string>;
  onSelectTemplate: (template: VideoTemplateSpec) => void;
  onImportTemplateJson: (jsonText: string) => { ok: boolean; error?: string };
  onDeleteCustomTemplate: (templateId: string) => void;
  onCustomImageUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  extractedPalette: VideoColorPalette | null;
  hasAlbumCover: boolean;
  isRecording: boolean;
}

export const VisualizerSettingsTab: React.FC<VisualizerSettingsTabProps> = ({
  settings,
  onUpdateSettings,
  templates,
  customTemplateIds,
  onSelectTemplate,
  onImportTemplateJson,
  onDeleteCustomTemplate,
  onCustomImageUpload,
  extractedPalette,
  hasAlbumCover,
  isRecording
}) => {
  const [section, setSection] = useState<StudioInspectorSection>('templates');
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);

  const handleTemplateFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    setImportSuccess(null);
    try {
      const text = await file.text();
      const res = onImportTemplateJson(text);
      if (!res.ok) {
        setImportError(res.error || 'No se pudo validar el archivo JSON.');
      } else {
        setImportSuccess(`Plantilla "${file.name}" importada y aplicada.`);
      }
    } catch {
      setImportError('No se pudo leer el archivo JSON seleccionado.');
    }
  };

  const handleDownloadStarterJson = () => {
    const json = createStarterTemplateJson();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla-video-cancionero.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const toggleMetadataField = (fieldId: SongMetadataField) => {
    const current = new Set(settings.metadataFields);
    if (current.has(fieldId)) current.delete(fieldId);
    else current.add(fieldId);
    onUpdateSettings({ metadataFields: Array.from(current) });
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation inside Inspector */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => setSection('templates')}
          className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
            section === 'templates'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs font-semibold'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <LayoutGrid className="w-3.5 h-3.5" />
          <span>Formato y Plantillas</span>
        </button>

        <button
          type="button"
          onClick={() => setSection('style')}
          className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
            section === 'style'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs font-semibold'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Palette className="w-3.5 h-3.5" />
          <span>Estilo y Color</span>
        </button>

        <button
          type="button"
          onClick={() => setSection('elements')}
          className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
            section === 'elements'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs font-semibold'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          <span>Capas y Acordes</span>
        </button>
      </div>

      {/* SECTION 1: ASPECT RATIO, QUALITY & JSON TEMPLATES */}
      {section === 'templates' && (
        <div className="space-y-5">
          {/* Aspect Ratio */}
          <div className="p-4 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold text-sm text-[var(--text-primary)] flex items-center gap-2">
                  <Film className="w-4 h-4 text-[var(--accent-primary)]" />
                  <span>Relación de Aspecto y Calidad</span>
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Adapta automáticamente la composición para YouTube, TikTok, Reels o monitores 16:10 y 4:3.
                </p>
              </div>
              {isRecording && (
                <span className="text-[11px] font-mono text-red-500 font-semibold">
                  Bloqueado al grabar
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {ASPECT_RATIO_LIST.map((preset) => {
                const isSelected = settings.aspectRatio === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isRecording}
                    onClick={() => onUpdateSettings({ aspectRatio: preset.id as AspectRatioId })}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-50 ${
                      isSelected
                        ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/30'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--border-medium)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono font-bold text-xs text-[var(--text-primary)]">
                        {preset.shortLabel}
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)] truncate">
                        {preset.orientation === 'portrait'
                          ? 'Vertical'
                          : preset.orientation === 'square'
                            ? 'Cuadrado'
                            : 'Horizontal'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)] mt-1 truncate">
                      {preset.platforms}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--border-subtle)]">
              {(['1080p', '720p', '360p'] as VideoQualityId[]).map((q) => {
                const cfg = RESOLUTION_PRESETS[q];
                const isSelected = settings.quality === q;
                return (
                  <button
                    key={q}
                    type="button"
                    disabled={isRecording}
                    onClick={() => onUpdateSettings({ quality: q })}
                    className={`py-2 px-3 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                      isSelected
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)]'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="font-mono text-xs font-bold">{q}</div>
                    <div className="text-[10px] opacity-85 truncate">{cfg.label.split(' ')[0]}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* JSON Templates Gallery */}
          <div className="p-4 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold text-sm text-[var(--text-primary)] flex items-center gap-2">
                  <LayoutGrid className="w-4 h-4 text-[var(--accent-primary)]" />
                  <span>Plantillas de Disposición (JSON)</span>
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Cada archivo JSON define capas, alineación y adaptaciones por formato.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadStarterJson}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Esquema base</span>
                </button>

                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Importar JSON</span>
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={handleTemplateFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {importError && (
              <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-500">
                {importError}
              </div>
            )}
            {importSuccess && (
              <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-500">
                {importSuccess}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5">
              {templates.map((tpl) => {
                const isSelected = settings.templateId === tpl.id;
                const isCustom = customTemplateIds.has(tpl.id);
                return (
                  <div
                    key={tpl.id}
                    className={`flex items-center gap-3 p-2.5 rounded-xl border transition-all ${
                      isSelected
                        ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/30'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--border-medium)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectTemplate(tpl)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <TemplateSchematicThumbnail
                        template={tpl}
                        aspectRatio={settings.aspectRatio}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-xs text-[var(--text-primary)] truncate">
                            {tpl.name}
                          </span>
                          {isCustom && (
                            <span className="text-[10px] font-mono text-[var(--accent-primary)] shrink-0">
                              · JSON propio
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2 mt-0.5 leading-snug">
                          {tpl.description}
                        </p>
                      </div>
                    </button>

                    {isCustom && (
                      <button
                        type="button"
                        onClick={() => onDeleteCustomTemplate(tpl.id)}
                        title="Eliminar plantilla importada"
                        className="p-1.5 text-[var(--text-muted)] hover:text-red-500 rounded-lg hover:bg-red-500/10 transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: COLOR THEMES, VISUALIZATIONS & TYPOGRAPHY */}
      {section === 'style' && (
        <div className="space-y-5">
          {/* Color Theme */}
          <div className="p-4 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-sm text-[var(--text-primary)] flex items-center gap-2">
                <Palette className="w-4 h-4 text-[var(--accent-primary)]" />
                <span>Tema de Colores y Atmósfera</span>
              </h3>

              <div className="flex items-center gap-3">
                <label className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5 cursor-pointer">
                  <span>Acento:</span>
                  <input
                    type="color"
                    value={settings.customAccentColor || extractedPalette?.primary || '#f59e0b'}
                    onChange={(e) => onUpdateSettings({ customAccentColor: e.target.value })}
                    className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent p-0"
                  />
                </label>
                {settings.customAccentColor && (
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ customAccentColor: null })}
                    className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] underline cursor-pointer"
                  >
                    Restablecer
                  </button>
                )}

                <label className="text-xs font-semibold text-[var(--accent-primary)] hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Fondo propio</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={onCustomImageUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {THEME_OPTIONS.map((thm) => {
                const isSelected = settings.theme === thm.id;
                const swatchStyle =
                  thm.id === 'album-palette' && extractedPalette
                    ? {
                        background: `linear-gradient(135deg, ${extractedPalette.bgStops[0]}, ${extractedPalette.primary})`
                      }
                    : undefined;
                return (
                  <button
                    key={thm.id}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ theme: thm.id as BackgroundTheme, customAccentColor: null })
                    }
                    className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center gap-1.5 ${
                      isSelected
                        ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/30'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--border-medium)]'
                    }`}
                  >
                    <div
                      style={swatchStyle}
                      className={`w-8 h-8 rounded-full bg-gradient-to-tr ${thm.gradient} border border-white/20 shadow-inner`}
                    />
                    <span className="text-[11px] font-medium text-[var(--text-primary)] truncate max-w-full">
                      {thm.name}
                    </span>
                    {thm.id === 'album-palette' && !hasAlbumCover && (
                      <span className="text-[9px] text-[var(--text-muted)]">Sin portada</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Visualizer Algorithm */}
          <div className="p-4 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
            <h3 className="font-semibold text-sm text-[var(--text-primary)] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[var(--accent-primary)]" />
              <span>Visualización Reactiva</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {EFFECT_OPTIONS.map((opt) => {
                const isSelected = settings.effect === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ effect: opt.id as VisualizerEffect })}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/30'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--border-medium)]'
                    }`}
                  >
                    <span className="font-semibold text-xs text-[var(--text-primary)] block">
                      {opt.name}
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)] block mt-0.5 leading-snug">
                      {opt.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Typography, Alignment & Scales */}
          <div className="p-4 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-4">
            <h3 className="font-semibold text-sm text-[var(--text-primary)] flex items-center gap-2">
              <Type className="w-4 h-4 text-[var(--accent-primary)]" />
              <span>Tipografía, Tamaños y Alineación</span>
            </h3>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {FONT_OPTIONS.map((f) => {
                const isSelected = settings.fontStyle === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => onUpdateSettings({ fontStyle: f.id as LyricFontStyle })}
                    className={`p-2 rounded-lg border text-left cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)]'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className={`text-xs font-semibold block truncate ${f.previewClass}`}>
                      {f.label}
                    </span>
                    <span className="text-[10px] opacity-80 block truncate">{f.description}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-subtle)]">
              <div>
                <span className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  Alineación de Letra
                </span>
                <div className="flex gap-1.5">
                  {(
                    [
                      { id: 'left', label: 'Izquierda', icon: AlignLeft },
                      { id: 'center', label: 'Centro', icon: AlignCenter },
                      { id: 'right', label: 'Derecha', icon: AlignRight }
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = settings.lyricAlign === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateSettings({ lyricAlign: opt.id as TextAlignment })}
                        className={`flex-1 py-2 px-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)]'
                            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <label className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span>Tamaño de letra</span>
                  <span className="font-mono tabular-nums text-[var(--text-primary)]">
                    {Math.round(settings.lyricFontScale * 100)}%
                  </span>
                </label>
                <input
                  type="range"
                  min="0.7"
                  max="1.45"
                  step="0.05"
                  value={settings.lyricFontScale}
                  onChange={(e) => onUpdateSettings({ lyricFontScale: parseFloat(e.target.value) })}
                  className="w-full accent-[var(--accent-primary)] cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span>Tamaño de acordes</span>
                  <span className="font-mono tabular-nums text-[var(--text-primary)]">
                    {Math.round(settings.chordFontScale * 100)}%
                  </span>
                </label>
                <input
                  type="range"
                  min="0.75"
                  max="1.4"
                  step="0.05"
                  value={settings.chordFontScale}
                  onChange={(e) => onUpdateSettings({ chordFontScale: parseFloat(e.target.value) })}
                  className="w-full accent-[var(--accent-primary)] cursor-pointer"
                />
              </div>

              <div className="space-y-1.5">
                <label className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span>Tamaño de metadatos</span>
                  <span className="font-mono tabular-nums text-[var(--text-primary)]">
                    {Math.round(settings.metadataFontScale * 100)}%
                  </span>
                </label>
                <input
                  type="range"
                  min="0.75"
                  max="1.4"
                  step="0.05"
                  value={settings.metadataFontScale}
                  onChange={(e) => onUpdateSettings({ metadataFontScale: parseFloat(e.target.value) })}
                  className="w-full accent-[var(--accent-primary)] cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: LAYERS, COVER, CHORDS, METADATA & SYNC */}
      {section === 'elements' && (
        <div className="space-y-5">
          {/* Cover & Display Toggles */}
          <div className="p-4 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
            <h3 className="font-semibold text-sm text-[var(--text-primary)]">
              Capas Visibles y Portada del Disco
            </h3>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.showCover}
                  onChange={(e) => onUpdateSettings({ showCover: e.target.checked })}
                  className="rounded accent-[var(--accent-primary)]"
                />
                <span className="text-[var(--text-secondary)]">Portada del disco</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.showMetadataBadge}
                  onChange={(e) => onUpdateSettings({ showMetadataBadge: e.target.checked })}
                  className="rounded accent-[var(--accent-primary)]"
                />
                <span className="text-[var(--text-secondary)]">Metadatos de canción</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.showWaveform}
                  onChange={(e) => onUpdateSettings({ showWaveform: e.target.checked })}
                  className="rounded accent-[var(--accent-primary)]"
                />
                <span className="text-[var(--text-secondary)]">Forma de onda completa</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.showProgressBar}
                  onChange={(e) => onUpdateSettings({ showProgressBar: e.target.checked })}
                  className="rounded accent-[var(--accent-primary)]"
                />
                <span className="text-[var(--text-secondary)]">Tiempo y barra de progreso</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.showSectionBadge}
                  onChange={(e) => onUpdateSettings({ showSectionBadge: e.target.checked })}
                  className="rounded accent-[var(--accent-primary)]"
                />
                <span className="text-[var(--text-secondary)]">Sección musical actual</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.showSafeZones}
                  onChange={(e) => onUpdateSettings({ showSafeZones: e.target.checked })}
                  className="rounded accent-[var(--accent-primary)]"
                />
                <span className="text-[var(--text-secondary)]">Guía zona segura móvil</span>
              </label>
            </div>

            {settings.showCover && (
              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                <span className="block text-xs font-medium text-[var(--text-secondary)]">
                  Estilo de Portada
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'rounded', label: 'Redondeada' },
                      { id: 'square', label: 'Cuadrada' },
                      { id: 'circle', label: 'Circular' },
                      { id: 'vinyl-disc', label: 'Vinilo' },
                      { id: 'vinyl-sleeve', label: 'Funda + Vinilo' }
                    ] as Array<{ id: CoverShape; label: string }>
                  ).map((shape) => (
                    <button
                      key={shape.id}
                      type="button"
                      onClick={() => onUpdateSettings({ coverShape: shape.id })}
                      className={`px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer whitespace-nowrap shrink-0 ${
                        settings.coverShape === shape.id
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-semibold'
                          : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {shape.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Play-along Chords */}
          <div className="p-4 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
            <h3 className="font-semibold text-sm text-[var(--text-primary)] flex items-center gap-2">
              <Guitar className="w-4 h-4 text-[var(--accent-primary)]" />
              <span>Acordes para Tocar en Simultáneo</span>
            </h3>

            <div className="flex flex-wrap gap-4 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.showChords}
                  onChange={(e) => onUpdateSettings({ showChords: e.target.checked })}
                  className="rounded accent-[var(--accent-primary)]"
                />
                <span className="text-[var(--text-secondary)]">Mostrar acordes sincronizados</span>
              </label>

              {settings.showChords && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.showChordDiagram}
                    onChange={(e) => onUpdateSettings({ showChordDiagram: e.target.checked })}
                    className="rounded accent-[var(--accent-primary)]"
                  />
                  <span className="text-[var(--text-secondary)]">Mostrar diagrama de trastes / teclas</span>
                </label>
              )}
            </div>

            {settings.showChords && settings.showChordDiagram && (
              <div className="flex gap-2 pt-1">
                {(
                  [
                    { id: 'guitar', label: 'Guitarra' },
                    { id: 'ukulele', label: 'Ukelele' },
                    { id: 'piano', label: 'Teclado' }
                  ] as Array<{ id: InstrumentType; label: string }>
                ).map((inst) => (
                  <button
                    key={inst.id}
                    type="button"
                    onClick={() => onUpdateSettings({ chordInstrument: inst.id })}
                    className={`flex-1 py-1.5 px-3 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                      settings.chordInstrument === inst.id
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)]'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {inst.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Metadata Fields & LRC Sync Offset */}
          <div className="p-4 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
            <h3 className="font-semibold text-sm text-[var(--text-primary)]">
              Campos de Metadatos y Sincronización
            </h3>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              {ALL_METADATA_FIELDS.map((field) => {
                const checked = settings.metadataFields.includes(field.id);
                return (
                  <label key={field.id} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleMetadataField(field.id)}
                      className="rounded accent-[var(--accent-primary)]"
                    />
                    <span className="text-[var(--text-secondary)] truncate">{field.label}</span>
                  </label>
                );
              })}
            </div>

            <div className="pt-2 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Marca de Agua / Firma
                </label>
                <input
                  type="text"
                  value={settings.watermarkText}
                  onChange={(e) => onUpdateSettings({ watermarkText: e.target.value })}
                  placeholder="Tony GB · Cancionero de autor"
                  className="w-full px-3 py-1.5 text-xs rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-medium text-[var(--text-secondary)]">Ajuste fino LRC / Acordes</span>
                  <span className="font-mono tabular-nums text-[var(--text-primary)]">
                    {settings.lrcOffsetMs > 0 ? `+${settings.lrcOffsetMs}` : settings.lrcOffsetMs} ms
                  </span>
                </div>
                <input
                  type="range"
                  min="-2000"
                  max="2000"
                  step="50"
                  value={settings.lrcOffsetMs}
                  onChange={(e) => onUpdateSettings({ lrcOffsetMs: parseInt(e.target.value, 10) })}
                  className="w-full accent-[var(--accent-primary)] cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
