import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  SkipForward,
  Circle,
  Copy,
  Check,
  Download,
  ArrowLeft,
  GitBranch,
  Library
} from 'lucide-react';
import type { SetupConfigState, SetupStepId, SetupStepStatus } from '../../types/setup';
import type { SetupStepDefinition } from '../../data/setupSteps';
import {
  buildEnvExportSnippet,
  buildCancioneroConfigJson,
  buildCloudflareCommandsSnippet,
  buildGitHubActionsChecklist,
  triggerTextFileDownload
} from '../../services/setupService';

type ExportTab = 'env' | 'json' | 'cloudflare' | 'github-actions';

export interface SetupSummaryPanelProps {
  steps: SetupStepDefinition[];
  stepStatuses: Record<SetupStepId, SetupStepStatus>;
  config: SetupConfigState;
  onJumpToStep: (stepId: SetupStepId) => void;
  onPrevStep: () => void;
  onGoToCatalog: () => void;
  onGoToGitSync: () => void;
}

const EXPORT_TABS: Array<{ id: ExportTab; label: string; filename: string }> = [
  { id: 'env', label: '.env', filename: '.env.example.local' },
  { id: 'json', label: 'cancionero.config.json', filename: 'cancionero.config.json' },
  { id: 'cloudflare', label: 'Cloudflare CLI', filename: 'cloudflare-setup.sh' },
  { id: 'github-actions', label: 'GitHub Actions', filename: 'github-actions-vars.txt' }
];

const STATUS_META: Record<
  SetupStepStatus,
  { label: string; className: string; icon: React.ReactNode }
> = {
  configured: {
    label: 'Configurado',
    className: 'text-emerald-700 dark:text-emerald-400',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
  },
  pending: {
    label: 'Pendiente',
    className: 'text-amber-700 dark:text-amber-400',
    icon: <AlertCircle className="w-3.5 h-3.5 shrink-0" />
  },
  skipped: {
    label: 'Omitido',
    className: 'text-[var(--text-muted)]',
    icon: <SkipForward className="w-3.5 h-3.5 shrink-0" />
  },
  optional: {
    label: 'Opcional',
    className: 'text-[var(--text-secondary)]',
    icon: <Circle className="w-3.5 h-3.5 shrink-0" />
  }
};

export const SetupSummaryPanel: React.FC<SetupSummaryPanelProps> = ({
  steps,
  stepStatuses,
  config,
  onJumpToStep,
  onPrevStep,
  onGoToCatalog,
  onGoToGitSync
}) => {
  const [activeTab, setActiveTab] = useState<ExportTab>('env');
  const [copied, setCopied] = useState(false);

  const summarySteps = useMemo(() => steps.filter((s) => s.id !== 'summary'), [steps]);

  const activeTabMeta = EXPORT_TABS.find((t) => t.id === activeTab) || EXPORT_TABS[0];

  const exportContent = useMemo(() => {
    switch (activeTab) {
      case 'env':
        return buildEnvExportSnippet(config);
      case 'json':
        return buildCancioneroConfigJson(config);
      case 'cloudflare':
        return buildCloudflareCommandsSnippet(config);
      case 'github-actions':
        return buildGitHubActionsChecklist(config);
    }
  }, [activeTab, config]);

  const counts = useMemo(() => {
    let configured = 0;
    let pending = 0;
    let skipped = 0;
    let optional = 0;
    for (const s of summarySteps) {
      const st = stepStatuses[s.id];
      if (st === 'configured') configured += 1;
      else if (st === 'pending') pending += 1;
      else if (st === 'skipped') skipped += 1;
      else optional += 1;
    }
    return { configured, pending, skipped, optional };
  }, [summarySteps, stepStatuses]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(exportContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleDownload = () => {
    triggerTextFileDownload(activeTabMeta.filename, exportContent);
  };

  return (
    <article className="space-y-8">
      {/* Header */}
      <header className="pb-6 border-b border-[var(--border-subtle)] space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[var(--text-muted)] tabular-nums">
          <span>
            Paso {String(steps.length).padStart(2, '0')} / {String(steps.length).padStart(2, '0')}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {counts.configured} configurados · {counts.pending} pendientes · {counts.optional}{' '}
            opcionales · {counts.skipped} omitidos
          </span>
        </div>
        <h2 className="font-serif text-2xl sm:text-3xl font-bold text-[var(--text-primary)] tracking-tight">
          Resumen y exportación de configuración
        </h2>
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
          Revisa el estado de cada integración y descarga o copia las plantillas listas para usar.
          Los archivos exportados nunca incluyen secretos privados reales; complétalos directamente
          en tu servidor o gestor de secretos.
        </p>
      </header>

      {/* Status Table */}
      <section className="space-y-3">
        <h3 className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]">
          Estado por función
        </h3>

        <div className="overflow-x-auto border-y border-[var(--border-subtle)]">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]">
                <th className="py-2.5 pr-4 font-medium w-12">Nº</th>
                <th className="py-2.5 pr-4 font-medium">Función</th>
                <th className="py-2.5 pr-4 font-medium">Estado</th>
                <th className="py-2.5 text-right font-medium">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {summarySteps.map((s) => {
                const st = stepStatuses[s.id];
                const meta = STATUS_META[st];
                return (
                  <tr key={s.id} className="hover:bg-[var(--bg-surface-subtle)]/60 transition-colors">
                    <td className="py-3 pr-4 text-xs font-mono text-[var(--text-muted)] tabular-nums">
                      {s.number}
                    </td>
                    <td className="py-3 pr-4 font-medium text-[var(--text-primary)]">
                      {s.shortTitle}
                    </td>
                    <td className="py-3 pr-4">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${meta.className}`}>
                        {meta.icon}
                        <span>{meta.label}</span>
                      </span>
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={() => onJumpToStep(s.id)}
                        className="text-xs font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                      >
                        Editar
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Export Templates */}
      <section className="space-y-4 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]">
            Plantillas exportables (sin secretos)
          </h3>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--border-medium)] rounded-md transition-colors cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Copiado</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copiar</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] rounded-md transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Descargar</span>
            </button>
          </div>
        </div>

        {/* Tab Bar */}
        <div
          role="tablist"
          aria-label="Formatos de exportación"
          className="flex flex-wrap gap-1 border-b border-[var(--border-subtle)]"
        >
          {EXPORT_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveTab(tab.id);
                  setCopied(false);
                }}
                className={`px-3.5 py-2 text-xs font-mono transition-colors cursor-pointer border-b-2 -mb-px ${
                  active
                    ? 'border-[var(--accent-primary)] text-[var(--accent-primary)] font-semibold'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <pre className="p-4 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-xs font-mono text-[var(--text-primary)] overflow-x-auto leading-relaxed max-h-[420px]">
          <code>{exportContent}</code>
        </pre>
      </section>

      {/* Footer Actions */}
      <footer className="pt-6 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <button
          type="button"
          onClick={onPrevStep}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--border-medium)] rounded-lg transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Anterior</span>
        </button>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <button
            type="button"
            onClick={onGoToGitSync}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] hover:border-[var(--border-medium)] rounded-lg transition-colors cursor-pointer"
          >
            <GitBranch className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>Ir a Sincronización Git</span>
          </button>

          <button
            type="button"
            onClick={onGoToCatalog}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors cursor-pointer"
          >
            <Library className="w-4 h-4" />
            <span>Volver al catálogo</span>
          </button>
        </div>
      </footer>
    </article>
  );
};
