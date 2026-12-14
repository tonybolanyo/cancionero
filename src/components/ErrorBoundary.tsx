import React from 'react';
import { AlertTriangle, Download, Home, RefreshCw } from 'lucide-react';
import { StorageService } from '../services/storageService';

export function isChunkLoadError(error: Error | null | undefined): boolean {
  if (!error) return false;
  const msg = String(error.message || error.name || '').toLowerCase();
  return (
    error.name === 'ChunkLoadError' ||
    msg.includes('chunkloaderror') ||
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('loading chunk')
  );
}

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string | number;
  compact?: boolean;
  title?: string;
  onReset?: () => void;
  onReturnToCatalog?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      error
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ErrorBoundary captured an error:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  private handleRetry = (): void => {
    const chunkError = isChunkLoadError(this.state.error);
    this.setState({ hasError: false, error: null });
    this.props.onReset?.();
    if (chunkError && typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleDownloadEmergencyBackup = (): void => {
    try {
      const json = StorageService.exportFullBackupJson();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cancionero-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.warn('Could not generate emergency backup:', err);
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const chunkError = isChunkLoadError(this.state.error);
    const heading = this.props.title || (chunkError
      ? 'Módulo desactualizado o sin conexión'
      : 'Algo no ha salido como se esperaba');
    const description = chunkError
      ? 'Parece que una actualización reciente o un corte de red impidió cargar esta vista. Recarga para sincronizar la última versión.'
      : 'Tus canciones y cambios locales siguen guardados en el dispositivo. Puedes reintentar esta vista, volver al catálogo o descargar una copia de seguridad.';

    if (this.props.compact) {
      return (
        <div
          role="alert"
          className="p-4 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-[var(--text-primary)] space-y-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <p className="font-semibold">{heading}</p>
              <p className="text-[var(--text-secondary)]">{description}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{chunkError ? 'Recargar página' : 'Reintentar'}</span>
            </button>
            <button
              type="button"
              onClick={this.handleDownloadEmergencyBackup}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Respaldo JSON</span>
            </button>
          </div>
        </div>
      );
    }

    return (
      <div
        role="alert"
        className="max-w-lg mx-auto my-12 p-6 sm:p-8 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-sm text-center space-y-5"
      >
        <div className="w-12 h-12 rounded-2xl bg-red-500/10 border border-red-500/25 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6 text-red-500" />
        </div>
        <div className="space-y-2">
          <h2 className="font-serif text-xl font-bold text-[var(--text-primary)]">
            {heading}
          </h2>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
            {description}
          </p>
          {this.state.error?.message && (
            <p className="text-[11px] font-mono text-[var(--text-muted)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-lg px-3 py-2 break-words">
              {this.state.error.message}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={this.handleRetry}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{chunkError ? 'Recargar aplicación' : 'Reintentar vista'}</span>
          </button>

          {this.props.onReturnToCatalog && (
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, error: null });
                this.props.onReturnToCatalog?.();
              }}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Home className="w-4 h-4" />
              <span>Ir al catálogo</span>
            </button>
          )}

          <button
            type="button"
            onClick={this.handleDownloadEmergencyBackup}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Descargar respaldo JSON</span>
          </button>
        </div>
      </div>
    );
  }
}
