import React, { useMemo, useState } from 'react';
import { FileInput, Sparkles, Check, Wand2, X } from 'lucide-react';
import { AccessibleModal } from '../modals/AccessibleModal';
import { importUniversalSongText, UniversalImportResult } from '../../lib/lyrics/universalImporter';

export interface UniversalImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApply: (result: UniversalImportResult, applyMetadata: boolean) => void;
}

const SAMPLE_UG = `[Verse 1]
Am          F
Caminando despacio por el borde
C           G
la guitarra guarda lo que escondes

[Chorus]
F     G     Am
Vuelve la canción perdida`;

export const UniversalImportModal: React.FC<UniversalImportModalProps> = ({
  isOpen,
  onClose,
  onApply
}) => {
  const [rawText, setRawText] = useState('');
  const [applyMetadata, setApplyMetadata] = useState(true);

  const preview = useMemo(() => importUniversalSongText(rawText), [rawText]);
  const hasMetadata = Object.values(preview.metadata).some((v) => v !== undefined && v !== '');

  const handleConfirm = () => {
    if (!preview.lyrics.trim()) return;
    onApply(preview, applyMetadata);
    setRawText('');
    onClose();
  };

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel="Importador universal de acordes, letras y tablaturas"
      panelClassName="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl p-5 sm:p-6"
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
              Importador Universal (Acordes, ChordPro y Tabs)
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Pega texto desde Ultimate Guitar, ChordPro, tablaturas ASCII o letra plana.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar importador"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
          <p>
            Convierte automáticamente acordes encima de la letra a <code>[Acorde]</code>, secciones a{' '}
            <code>## Sección</code> y tablaturas a bloques <code>```tab</code>.
          </p>
          <button
            type="button"
            onClick={() => setRawText(SAMPLE_UG)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] text-[var(--text-primary)] font-medium cursor-pointer shrink-0"
          >
            <Wand2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>Probar ejemplo</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="universal-import-source"
              className="text-xs font-semibold text-[var(--text-primary)]"
            >
              Texto original
            </label>
            <textarea
              id="universal-import-source"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={13}
              spellCheck={false}
              placeholder={`Ejemplo:\nKey: Am\n\n[Verse 1]\nAm       F\nVerso con acordes arriba\n\ne|--0--1--3--|\nB|--1--1--0--|`}
              className="w-full rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] outline-none p-3 font-mono text-xs text-[var(--text-primary)] resize-y leading-relaxed"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                Vista previa convertida
              </span>
              {rawText.trim() && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[10px] font-mono text-[var(--accent-primary)]">
                  <Sparkles className="w-3 h-3" />
                  {preview.formatLabel}
                </span>
              )}
            </div>
            <pre className="w-full flex-1 min-h-[245px] max-h-[320px] overflow-auto rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] p-3 font-mono text-xs text-[var(--text-primary)] whitespace-pre-wrap leading-relaxed m-0">
              {preview.lyrics || 'Pega una canción a la izquierda para previsualizar el resultado.'}
            </pre>
          </div>
        </div>

        {rawText.trim() && (
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-xs">
            <div className="flex flex-wrap items-center gap-3 font-mono text-[var(--text-secondary)]">
              <span>{preview.stats.chordCount} acordes</span>
              <span>·</span>
              <span>{preview.stats.sectionCount} secciones</span>
              {preview.stats.tabBlockCount > 0 && (
                <>
                  <span>·</span>
                  <span>{preview.stats.tabBlockCount} tab(s)</span>
                </>
              )}
            </div>

            {hasMetadata && (
              <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={applyMetadata}
                  onChange={(e) => setApplyMetadata(e.target.checked)}
                  className="accent-[var(--accent-primary)]"
                />
                <span>
                  Aplicar metadatos detectados (
                  {[
                    preview.metadata.title && `Título: ${preview.metadata.title}`,
                    preview.metadata.key && `Tono: ${preview.metadata.key}`,
                    preview.metadata.tempo && `${preview.metadata.tempo} BPM`,
                    preview.metadata.capo !== undefined && `Cejilla ${preview.metadata.capo}`
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  )
                </span>
              </label>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!preview.lyrics.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {preview.lyrics.trim() ? <Check className="w-3.5 h-3.5" /> : <FileInput className="w-3.5 h-3.5" />}
            <span>Aplicar al editor</span>
          </button>
        </div>
      </div>
    </AccessibleModal>
  );
};
