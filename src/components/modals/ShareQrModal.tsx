import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, QrCode, Share2, X } from 'lucide-react';
import { useDialogFocusManagement } from './AccessibleModal';

export interface ShareQrModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  url: string;
  onClose: () => void;
}

export const ShareQrModal: React.FC<ShareQrModalProps> = ({
  isOpen,
  title,
  subtitle,
  url,
  onClose
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);

  useDialogFocusManagement({
    isOpen,
    panelRef,
    onClose,
    closeOnEscape: true,
    lockBodyScroll: true
  });

  useEffect(() => {
    if (!isOpen || !url) return;
    let active = true;
    setError(null);
    QRCode.toDataURL(url, {
      width: 280,
      margin: 2,
      color: {
        dark: '#141210',
        light: '#ffffff'
      }
    })
      .then((dataUrl) => {
        if (active) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (active) setError('No se pudo generar el código QR para esta URL.');
      });
    return () => {
      active = false;
    };
  }, [isOpen, url]);

  if (!isOpen) return null;

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleNativeShare = async () => {
    try {
      await navigator.share({ title, text: subtitle || title, url });
    } catch {
      // user cancelled or unsupported
    }
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const safeName = title.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'qr-cancionero';
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `qr-${safeName}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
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
        aria-label={`Compartir: ${title}`}
        className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-mono uppercase tracking-wider text-[var(--accent-primary)] font-semibold flex items-center gap-1.5 mb-1">
              <QrCode className="w-3.5 h-3.5" />
              <span>Compartir enlace y QR de atril</span>
            </div>
            <h2 className="font-serif text-lg font-bold text-[var(--text-primary)] truncate">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-[var(--text-muted)] mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col items-center justify-center p-5 rounded-xl bg-white border border-[var(--border-subtle)]">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`Código QR para ${title}`}
              className="w-56 h-56 object-contain"
            />
          ) : error ? (
            <p className="text-xs text-red-600 text-center py-8">{error}</p>
          ) : (
            <div className="w-56 h-56 flex items-center justify-center text-xs text-neutral-500">
              Generando QR...
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            readOnly
            value={url}
            aria-label="Enlace para compartir"
            className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-xs font-mono text-[var(--text-secondary)] truncate"
          />
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copiado' : 'Copiar'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
          {canNativeShare && (
            <button
              type="button"
              onClick={() => void handleNativeShare()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)] cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Enviar...</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadQr}
            disabled={!qrDataUrl}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:opacity-40 cursor-pointer ml-auto"
          >
            <Download className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>Descargar QR (.png)</span>
          </button>
        </div>
      </div>
    </div>
  );
};
