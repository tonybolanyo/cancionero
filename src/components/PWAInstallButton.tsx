import React, { useId, useState } from 'react';
import { Download, Share, PlusSquare, CheckCircle2, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { AccessibleModal } from './modals/AccessibleModal';

export interface PWAInstallButtonProps {
  variant?: 'header' | 'drawer';
  onAfterClick?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  onAfterClick
}) => {
  const { canInstall, isIOS, hasNativePrompt, promptInstall } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const iosTitleId = useId();

  if (!canInstall) return null;

  const handleClick = async () => {
    if (hasNativePrompt) {
      await promptInstall();
      onAfterClick?.();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      {variant === 'drawer' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] flex items-center justify-between text-sm font-medium transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <Download className="w-4 h-4 shrink-0" />
            <span>Instalar Cancionero (Offline)</span>
          </span>
          <span className="text-[11px] font-mono opacity-80">PWA</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          title="Instalar Cancionero como aplicación para uso sin conexión en local de ensayo o escenario"
          className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
          <span className="hidden xl:inline">Instalar App</span>
        </button>
      )}

      <AccessibleModal
        isOpen={showIOSGuide}
        onClose={() => setShowIOSGuide(false)}
        titleId={iosTitleId}
        panelClassName="relative w-full max-w-sm max-h-[92vh] flex flex-col rounded-2xl bg-[var(--bg-modal)] border border-[var(--border-subtle)] shadow-[var(--modal-shadow)] text-[var(--text-primary)] overflow-hidden transition-colors duration-200"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)]">
          <h2 id={iosTitleId} className="text-sm font-semibold text-[var(--text-primary)]">
            Instalar en iPhone / iPad
          </h2>
          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            aria-label="Cerrar instrucciones de instalación"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-4 text-sm text-[var(--text-secondary)]">
          <p className="text-xs leading-relaxed">
            Instala <strong>Cancionero</strong> en tu pantalla de inicio para abrir letras, acordes, diccionarios y atril de escenario aunque no tengas cobertura.
          </p>
          <ol className="space-y-3 text-xs">
            <li className="flex items-start gap-2.5">
              <span className="w-6 h-6 rounded-full bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-mono font-bold flex items-center justify-center shrink-0">
                1
              </span>
              <span className="pt-0.5 flex items-center gap-1.5 flex-wrap">
                Pulsa el botón <Share className="w-3.5 h-3.5 text-[var(--accent-primary)] inline" /> <strong>Compartir</strong> en la barra inferior de Safari.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-6 h-6 rounded-full bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-mono font-bold flex items-center justify-center shrink-0">
                2
              </span>
              <span className="pt-0.5 flex items-center gap-1.5 flex-wrap">
                Elige <PlusSquare className="w-3.5 h-3.5 text-[var(--accent-primary)] inline" /> <strong>Añadir a pantalla de inicio</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-6 h-6 rounded-full bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-mono font-bold flex items-center justify-center shrink-0">
                3
              </span>
              <span className="pt-0.5 flex items-center gap-1.5 flex-wrap">
                Confirma pulsando <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 inline" /> <strong>Añadir</strong>.
              </span>
            </li>
          </ol>
          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            className="w-full py-2 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold text-xs cursor-pointer"
          >
            Entendido
          </button>
        </div>
      </AccessibleModal>
    </>
  );
};
