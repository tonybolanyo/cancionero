import React from 'react';
import { WifiOff, CloudUpload, CheckCircle2, X } from 'lucide-react';
import { PendingPushQueueSummary } from '../utils/offlineQueue';

export interface OfflineStatusBannerProps {
  isOnline: boolean;
  isOfflineReady: boolean;
  reconnectedRecently: boolean;
  onDismissReconnected: () => void;
  isAuthor: boolean;
  pendingQueue: PendingPushQueueSummary;
  onOpenGitSync: () => void;
}

export const OfflineStatusBanner: React.FC<OfflineStatusBannerProps> = ({
  isOnline,
  isOfflineReady,
  reconnectedRecently,
  onDismissReconnected,
  isAuthor,
  pendingQueue,
  onOpenGitSync
}) => {
  const showPendingWhileOnline = isOnline && isAuthor && pendingQueue.hasPendingPush;
  const showOffline = !isOnline;

  if (!showOffline && !showPendingWhileOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`border-b text-xs transition-colors ${
        showOffline
          ? 'bg-amber-500/10 border-amber-500/25 text-amber-900 dark:text-amber-200'
          : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
      }`}
    >
      <div className="max-w-[1920px] 3xl:max-w-[2560px] 4xl:max-w-[3200px] w-full mx-auto px-3 sm:px-6 lg:px-8 xl:px-12 py-1.5 flex flex-wrap items-center justify-between gap-2">
        {showOffline ? (
          <div className="flex items-center gap-2 min-w-0">
            <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="font-medium truncate">
              Sin conexión · Catálogo, diccionarios y herramientas locales disponibles offline
              {isOfflineReady ? ' (caché lista)' : ''}
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            {reconnectedRecently ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            ) : (
              <CloudUpload className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
            )}
            <span className="truncate">
              {reconnectedRecently
                ? 'Conexión restablecida · '
                : ''}
              Cola pendiente de push a GitHub:{' '}
              <strong className="font-mono text-[var(--text-primary)]">
                {pendingQueue.uncommittedFilesCount > 0 &&
                  `${pendingQueue.uncommittedFilesCount} cambio(s)`}
                {pendingQueue.uncommittedFilesCount > 0 && pendingQueue.unpushedCommitsCount > 0
                  ? ' + '
                  : ''}
                {pendingQueue.unpushedCommitsCount > 0 &&
                  `${pendingQueue.unpushedCommitsCount} commit(s) sin push`}
              </strong>
            </span>
          </div>
        )}

        <div className="flex items-center gap-2 shrink-0">
          {showOffline && isAuthor && pendingQueue.hasPendingPush && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/30 font-mono text-[11px] font-semibold">
              <CloudUpload className="w-3 h-3" />
              <span>
                {pendingQueue.totalPendingCount} en cola para push
              </span>
            </span>
          )}

          {isAuthor && pendingQueue.hasPendingPush && (
            <button
              type="button"
              onClick={onOpenGitSync}
              className="px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] text-[var(--accent-primary)] font-semibold text-[11px] transition-colors cursor-pointer"
            >
              {showOffline ? 'Ver cola local' : 'Subir a GitHub'}
            </button>
          )}

          {showPendingWhileOnline && reconnectedRecently && (
            <button
              type="button"
              onClick={onDismissReconnected}
              aria-label="Ocultar aviso de reconexión"
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
