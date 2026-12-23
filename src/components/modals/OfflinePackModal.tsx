import React, { useEffect, useState } from 'react';
import { CheckCircle2, CloudOff, Download, HardDrive, Trash2, X } from 'lucide-react';
import {
  OfflinePackStatus,
  clearOfflinePack,
  downloadOfflinePack,
  formatBytesCompact,
  getOfflinePackStatus
} from '../../services/offlinePackService';
import { useDialogFocusManagement } from './AccessibleModal';
import { useLocale } from '../../context/LocaleContext';

export interface OfflinePackModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const OfflinePackModal: React.FC<OfflinePackModalProps> = ({ isOpen, onClose }) => {
  const [status, setStatus] = useState<OfflinePackStatus | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const { t } = useLocale();
  const panelRef = React.useRef<HTMLDivElement>(null);

  useDialogFocusManagement({
    isOpen,
    panelRef,
    onClose,
    closeOnEscape: true,
    lockBodyScroll: true
  });

  useEffect(() => {
    if (!isOpen) return;
    setMessage(null);
    void getOfflinePackStatus().then(setStatus);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleDownload = async () => {
    setIsWorking(true);
    setMessage(null);
    try {
      const next = await downloadOfflinePack((done, total, label) => {
        setProgress({ done, total, label });
      });
      setStatus(next);
      setMessage(t('offline.savedMessage'));
    } catch {
      setMessage('No se pudo completar la descarga offline. Comprueba tu conexión.');
    } finally {
      setIsWorking(false);
      setProgress(null);
    }
  };

  const handleClear = async () => {
    setIsWorking(true);
    setMessage(null);
    try {
      const next = await clearOfflinePack();
      setStatus(next);
      setMessage('Caché del repertorio offline eliminada.');
    } finally {
      setIsWorking(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('offline.ariaLabel')}
        className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-[var(--accent-primary)] font-semibold flex items-center gap-1.5 mb-1">
              <CloudOff className="w-3.5 h-3.5" />
              <span>Modo Sin Conexión (PWA Ligera)</span>
            </div>
            <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
              {t('offline.title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('offline.close')}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          Descarga únicamente el <strong>catálogo público (letras y acordes)</strong>, los álbumes, repertorios y los diccionarios de acordes/escalas (~1 MB). No descarga maquetas de audio ni motores WASM pesados.
        </p>

        <div className="p-4 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-2 text-xs">
          {!status ? (
            <span className="text-[var(--text-muted)]">Comprobando caché local...</span>
          ) : !status.supported ? (
            <span className="text-amber-600 dark:text-amber-400">
              Este navegador no admite almacenamiento Cache API para modo sin conexión.
            </span>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>Estado local</span>
                </span>
                <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1">
                  {status.isDownloaded ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Disponible ({status.cachedCount}/{status.expectedCount})</span>
                    </>
                  ) : (
                    <span>No descargado</span>
                  )}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Espacio del repertorio</span>
                <span className="font-mono font-semibold text-[var(--text-primary)]">
                  {formatBytesCompact(status.cachedBytes)}
                </span>
              </div>
              {status.quotaUsedBytes !== undefined && status.quotaTotalBytes !== undefined && (
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-muted)]">Uso total del sitio</span>
                  <span className="font-mono text-[var(--text-secondary)]">
                    {formatBytesCompact(status.quotaUsedBytes)} / {formatBytesCompact(status.quotaTotalBytes)}
                  </span>
                </div>
              )}
              {status.lastUpdatedAt && (
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-muted)]">Última actualización</span>
                  <span className="font-mono text-[var(--text-secondary)]">
                    {new Date(status.lastUpdatedAt).toLocaleString('es-ES', {
                      dateStyle: 'short',
                      timeStyle: 'short'
                    })}
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {progress && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px] font-mono text-[var(--text-muted)]">
              <span className="truncate">{progress.label}</span>
              <span>{progress.done}/{progress.total}</span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--bg-surface-subtle)] overflow-hidden">
              <div
                className="h-full bg-[var(--accent-primary)] transition-all"
                style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {message && (
          <p className="text-xs font-medium text-[var(--accent-primary)] bg-[var(--accent-subtle)] border border-[var(--accent-border)] rounded-lg px-3 py-2">
            {message}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => void handleClear()}
            disabled={isWorking || !status?.isDownloaded}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-rose-500 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] disabled:opacity-40 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t('offline.clear')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={isWorking || status?.supported === false}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('offline.download')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
