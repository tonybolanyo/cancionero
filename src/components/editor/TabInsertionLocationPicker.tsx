import React, { useMemo } from 'react';
import { MapPin, Sparkles } from 'lucide-react';
import {
  TAB_ROLE_PRESETS,
  TabInsertionTarget,
  TabInsertionTargetKind,
  parseSongInsertionStructure,
  previewTabInsertion
} from '../../utils/tabInsertion';

export interface TabInsertionLocationPickerProps {
  lyrics: string;
  cursorOffset?: number;
  title: string;
  onTitleChange: (nextTitle: string) => void;
  target: TabInsertionTarget;
  onTargetChange: (nextTarget: TabInsertionTarget) => void;
  snippetPreview: string;
  hasCursorContext?: boolean;
  onRolePresetChosen?: (presetMode: 'solo' | 'arpeggio') => void;
}

export const TabInsertionLocationPicker: React.FC<TabInsertionLocationPickerProps> = ({
  lyrics,
  cursorOffset,
  title,
  onTitleChange,
  target,
  onTargetChange,
  snippetPreview,
  hasCursorContext = true,
  onRolePresetChosen
}) => {
  const structure = useMemo(() => parseSongInsertionStructure(lyrics), [lyrics]);
  const preview = useMemo(
    () => previewTabInsertion(lyrics, snippetPreview, target, cursorOffset),
    [lyrics, snippetPreview, target, cursorOffset]
  );

  const destinationOptions: Array<{ kind: TabInsertionTargetKind; label: string; disabled?: boolean }> = [
    ...(hasCursorContext ? [{ kind: 'cursor' as const, label: 'En el cursor' }] : []),
    { kind: 'song_start', label: 'Al principio' },
    {
      kind: 'section_start',
      label: 'Inicio de sección',
      disabled: structure.sections.length === 0
    },
    {
      kind: 'section_end',
      label: 'Final de sección',
      disabled: structure.sections.length === 0
    },
    {
      kind: 'after_line',
      label: 'Debajo de un verso',
      disabled: structure.lines.length === 0
    },
    {
      kind: 'inline_line',
      label: 'En línea con verso',
      disabled: structure.lines.length === 0
    },
    { kind: 'new_section', label: 'Nueva sección (##)' },
    { kind: 'song_end', label: 'Al final' }
  ];

  const handleSelectKind = (kind: TabInsertionTargetKind) => {
    if (kind === 'section_start' || kind === 'section_end') {
      onTargetChange({
        ...target,
        kind,
        sectionIndex: target.sectionIndex ?? 0
      });
      return;
    }
    if (kind === 'after_line' || kind === 'inline_line') {
      onTargetChange({
        ...target,
        kind,
        lineIndex: target.lineIndex ?? structure.lines[0]?.lineIndex ?? 0
      });
      return;
    }
    if (kind === 'new_section') {
      onTargetChange({
        ...target,
        kind,
        newSectionTitle: target.newSectionTitle || title || 'Solo',
        newSectionAtTop:
          target.newSectionAtTop ?? title.trim().toLowerCase() === 'intro'
      });
      return;
    }
    onTargetChange({ ...target, kind });
  };

  return (
    <div className="p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
      {/* Role / Fragment type presets */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>Función en la canción</span>
          </span>
          <span className="text-[11px] text-[var(--text-muted)]">
            Elige si es intro, frase intermedia, solo o final
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {TAB_ROLE_PRESETS.map((preset) => {
            const active =
              title.trim().toLowerCase() === preset.title.toLowerCase();
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onTitleChange(preset.title);
                  onRolePresetChosen?.(preset.defaultMode);
                  if (target.kind === 'new_section') {
                    onTargetChange({
                      ...target,
                      newSectionTitle: preset.suggestedHeading,
                      newSectionAtTop: preset.id === 'intro'
                    });
                  }
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Where to insert */}
      <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>Dónde insertar en la canción</span>
          </span>
          <span className="text-[11px] font-medium text-[var(--accent-primary)] truncate">
            {preview.targetSummary}
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {destinationOptions.map((opt) => (
            <button
              key={opt.kind}
              type="button"
              disabled={opt.disabled}
              onClick={() => handleSelectKind(opt.kind)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
                target.kind === opt.kind
                  ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] text-[var(--accent-primary)] font-bold'
                  : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Specific section selector */}
        {(target.kind === 'section_start' || target.kind === 'section_end') &&
          structure.sections.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label
                htmlFor="tab-insert-section-select"
                className="text-[11px] text-[var(--text-muted)]"
              >
                Sección destino:
              </label>
              <select
                id="tab-insert-section-select"
                value={target.sectionIndex ?? 0}
                onChange={(e) =>
                  onTargetChange({
                    ...target,
                    sectionIndex: parseInt(e.target.value, 10) || 0
                  })
                }
                className="px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] cursor-pointer"
              >
                {structure.sections.map((sec) => (
                  <option key={sec.sectionIndex} value={sec.sectionIndex}>
                    {sec.title} ({sec.lines.length} líneas)
                  </option>
                ))}
              </select>
            </div>
          )}

        {/* Specific line selector */}
        {(target.kind === 'after_line' || target.kind === 'inline_line') &&
          structure.lines.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label
                htmlFor="tab-insert-line-select"
                className="text-[11px] text-[var(--text-muted)]"
              >
                {target.kind === 'inline_line' ? 'Insertar en línea:' : 'Insertar debajo de:'}
              </label>
              <select
                id="tab-insert-line-select"
                value={target.lineIndex ?? structure.lines[0].lineIndex}
                onChange={(e) =>
                  onTargetChange({
                    ...target,
                    lineIndex: parseInt(e.target.value, 10) || 0
                  })
                }
                className="flex-1 min-w-[200px] px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] cursor-pointer"
              >
                {structure.lines.map((line) => (
                  <option key={line.lineIndex} value={line.lineIndex}>
                    L{line.lineIndex + 1}: {line.cleanPreview.slice(0, 56)}
                  </option>
                ))}
              </select>
            </div>
          )}

        {/* New section title & placement */}
        {target.kind === 'new_section' && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-1.5">
              <span className="text-[11px] text-[var(--text-muted)]">Encabezado ##:</span>
              <input
                type="text"
                value={target.newSectionTitle ?? title ?? 'Solo'}
                onChange={(e) =>
                  onTargetChange({
                    ...target,
                    newSectionTitle: e.target.value
                  })
                }
                placeholder="Ej. Frase puente, Intro, Solo"
                className="w-44 px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(target.newSectionAtTop)}
                onChange={(e) =>
                  onTargetChange({
                    ...target,
                    newSectionAtTop: e.target.checked
                  })
                }
                className="accent-[var(--accent-primary)]"
              />
              <span>Colocar arriba del todo</span>
            </label>
          </div>
        )}

        {/* Compact context preview */}
        <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-2 font-mono text-[10px] space-y-0.5 overflow-x-auto">
          {preview.beforeLines.map((l, idx) => (
            <div key={`b-${idx}`} className="text-[var(--text-muted)] truncate">
              {l}
            </div>
          ))}
          {preview.insertedLines.map((l, idx) => (
            <div
              key={`ins-${idx}`}
              className="px-1.5 py-0.5 rounded bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-bold truncate"
            >
              + {l}
            </div>
          ))}
          {preview.afterLines.map((l, idx) => (
            <div key={`a-${idx}`} className="text-[var(--text-muted)] truncate">
              {l}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
