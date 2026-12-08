import React, { useId, useRef } from 'react';
import { AlertTriangle, Check, FileText, Trash2, X } from 'lucide-react';
import { Song } from '../../types/song';
import { AccessibleModal } from './AccessibleModal';
import { buildDiscriminatedSongTitleAndSlug } from '../../utils/songSlug';

export interface DuplicateTitleModalProps {
  isOpen: boolean;
  attemptedTitle: string;
  conflictingSong: Song | null;
  existingSongs: Song[];
  isProcessing?: boolean;
  editReturnLabel?: string;
  onKeepWithDiscriminator: (resolvedTitle: string, resolvedSlug: string) => void;
  onDiscard: () => void;
  onBackToEdit?: () => void;
}

export const DuplicateTitleModal: React.FC<DuplicateTitleModalProps> = ({
  isOpen,
  attemptedTitle,
  conflictingSong,
  existingSongs,
  isProcessing = false,
  editReturnLabel,
  onKeepWithDiscriminator,
  onDiscard,
  onBackToEdit
}) => {
  const titleId = useId();
  const descriptionId = useId();
  const keepButtonRef = useRef<HTMLButtonElement | null>(null);

  if (!isOpen || !conflictingSong) return null;

  const { title: discriminatedTitle, slug: discriminatedSlug } =
    buildDiscriminatedSongTitleAndSlug(attemptedTitle || conflictingSong.title, existingSongs);

  const handleDismiss = onBackToEdit || onDiscard;

  const statusLabel =
    conflictingSong.status === 'published'
      ? 'Publicada'
      : conflictingSong.status === 'draft'
        ? 'Borrador'
        : 'Inédita';

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={isProcessing ? () => {} : handleDismiss}
      titleId={titleId}
      ariaDescribedBy={descriptionId}
      closeOnBackdropClick={!isProcessing}
      closeOnEscape={!isProcessing}
      initialFocusRef={keepButtonRef}
      zIndexClass="z-[75]"
      panelClassName="relative w-full max-w-lg rounded-2xl bg-[var(--bg-modal)] border border-[var(--border-subtle)] shadow-[var(--modal-shadow)] overflow-hidden text-[var(--text-primary)] transition-colors duration-200"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 p-5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/60">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 bg-[var(--state-warning-bg)] text-[var(--state-warning-text)] border-[var(--state-warning-border)]">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h3 id={titleId} className="font-serif text-base sm:text-lg font-bold text-[var(--text-primary)] leading-snug">
              Ya existe una canción con este título
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Evita archivos duplicados eligiendo cómo continuar
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          disabled={isProcessing}
          aria-label="Cerrar aviso"
          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer disabled:opacity-40 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div id={descriptionId} className="p-5 space-y-4 bg-[var(--bg-modal)] text-sm text-[var(--text-secondary)]">
        <p className="leading-relaxed">
          Ya existe una canción llamada{' '}
          <strong className="text-[var(--text-primary)] font-semibold">
            &ldquo;{conflictingSong.title}&rdquo;
          </strong>{' '}
          en tu catálogo. Puedes mantener esta nueva versión añadiendo un discriminador al título o descartarla para no duplicarla.
        </p>

        {/* Existing song card */}
        <div className="p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--text-muted)]">Canción existente:</span>
            <span className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] font-medium">
              {statusLabel}
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[var(--text-primary)]">
            <FileText className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            <span className="truncate">songs/{conflictingSong.id}.md</span>
          </div>
        </div>

        {/* Discriminated target preview */}
        <div className="p-3.5 rounded-xl bg-[var(--accent-subtle)] border border-[var(--accent-border)] space-y-1.5 text-xs">
          <div className="font-semibold text-[var(--accent-primary)]">
            Si decides mantenerla, se guardará como:
          </div>
          <div className="font-serif text-sm font-bold text-[var(--text-primary)]">
            {discriminatedTitle}
          </div>
          <div className="font-mono text-[var(--text-secondary)]">
            Archivo: <strong className="text-[var(--accent-primary)]">songs/{discriminatedSlug}.md</strong>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 px-5 py-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onDiscard}
            disabled={isProcessing}
            className="w-full sm:w-auto px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--state-error-bg)] text-[var(--state-error-text)] border border-[var(--state-error-border)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Descartar canción</span>
          </button>

          {onBackToEdit && editReturnLabel && (
            <button
              type="button"
              onClick={onBackToEdit}
              disabled={isProcessing}
              className="px-3 py-2 text-xs font-medium rounded-lg bg-[var(--button-secondary-bg)] text-[var(--button-secondary-text)] border border-[var(--button-secondary-border)] hover:bg-[var(--button-secondary-hover-bg)] transition-colors cursor-pointer disabled:opacity-50"
            >
              {editReturnLabel}
            </button>
          )}
        </div>

        <button
          ref={keepButtonRef}
          type="button"
          onClick={() => onKeepWithDiscriminator(discriminatedTitle, discriminatedSlug)}
          disabled={isProcessing}
          className="w-full sm:w-auto px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--button-primary-bg)] hover:bg-[var(--button-primary-hover-bg)] text-[var(--button-primary-text)] transition-colors cursor-pointer shadow-sm disabled:opacity-50 flex items-center justify-center gap-1.5"
        >
          {isProcessing ? (
            <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
          ) : (
            <Check className="w-3.5 h-3.5" />
          )}
          <span>Mantener como &ldquo;{discriminatedTitle}&rdquo;</span>
        </button>
      </div>
    </AccessibleModal>
  );
};
