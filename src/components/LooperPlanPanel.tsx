import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  Eye,
  EyeOff,
  Footprints,
  Layers,
  RefreshCw,
  Repeat,
  RotateCcw,
  RotateCw,
  Square,
  Volume2,
  Waves
} from 'lucide-react';
import {
  formatLooperPlanAsText,
  type LooperActionType,
  type LooperArrangementPlan,
  type LooperPedalProfile,
  type LooperSectionCue,
  type LooperStrategyMode,
  type LooperStructureSourcePref
} from '../lib/music/looperArrangement';
import { buildLooperSongWalkthrough } from '../lib/music/looperTutorial';
import type { SavedAudioAnalysis } from '../types/song';
import { LooperWalkthroughView } from './LooperWalkthroughView';
import { LooperTutorialGuide } from './LooperTutorialGuide';

export type LooperPanelSubTab = 'script' | 'walkthrough' | 'tutorial';

const ACTION_STYLE_MAP: Record<
  LooperActionType,
  {
    badge: string;
    borderLeft: string;
    stageBanner: string;
  }
> = {
  live: {
    badge: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
    borderLeft: 'border-l-slate-400',
    stageBanner: 'bg-slate-500/15 border-slate-500/35 text-slate-200'
  },
  rec: {
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
    borderLeft: 'border-l-emerald-500',
    stageBanner: 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
  },
  overdub: {
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
    borderLeft: 'border-l-sky-500',
    stageBanner: 'bg-sky-500/20 border-sky-400/50 text-sky-200'
  },
  undo: {
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40',
    borderLeft: 'border-l-amber-500',
    stageBanner: 'bg-amber-500/20 border-amber-400/60 text-amber-200'
  },
  redo: {
    badge: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/40',
    borderLeft: 'border-l-violet-500',
    stageBanner: 'bg-violet-500/20 border-violet-400/60 text-violet-200'
  },
  silence: {
    badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40',
    borderLeft: 'border-l-rose-500',
    stageBanner: 'bg-rose-500/20 border-rose-400/60 text-rose-200'
  },
  switch: {
    badge: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/40',
    borderLeft: 'border-l-indigo-500',
    stageBanner: 'bg-indigo-500/20 border-indigo-400/60 text-indigo-200'
  },
  play: {
    badge: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/35',
    borderLeft: 'border-l-teal-500',
    stageBanner: 'bg-teal-500/15 border-teal-400/45 text-teal-200'
  }
};

function renderActionIcon(action: LooperActionType, className = 'w-3.5 h-3.5 shrink-0') {
  switch (action) {
    case 'rec':
      return <span className="w-2.5 h-2.5 rounded-full bg-current shrink-0" aria-hidden="true" />;
    case 'overdub':
      return <Layers className={className} />;
    case 'undo':
      return <RotateCcw className={className} />;
    case 'redo':
      return <RotateCw className={className} />;
    case 'silence':
      return <Square className="w-3 h-3 fill-current shrink-0" />;
    case 'switch':
      return <Repeat className={className} />;
    case 'play':
      return <Volume2 className={className} />;
    default:
      return <Footprints className={className} />;
  }
}

export interface LooperCueInlineBadgeProps {
  cue: LooperSectionCue;
  totalPhrases: number;
  variant?: 'standard' | 'stage';
}

/**
 * Compact foot-switch cue rendered next to / above section headings in Standard View & Stage Mode.
 */
export const LooperCueInlineBadge: React.FC<LooperCueInlineBadgeProps> = ({
  cue,
  totalPhrases,
  variant = 'standard'
}) => {
  const styles = ACTION_STYLE_MAP[cue.action];
  const phraseTag = totalPhrases > 1 ? ` ${cue.phraseShortCode}` : '';

  if (variant === 'stage') {
    return (
      <div
        className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1.5 mb-1 px-3 py-1.5 rounded-lg border text-xs sm:text-sm font-sans ${styles.stageBanner}`}
      >
        <span className="inline-flex items-center gap-1.5 font-mono font-bold uppercase tracking-wide shrink-0">
          {renderActionIcon(cue.action, 'w-3.5 h-3.5 shrink-0')}
          <span>
            {cue.shortBadge}
            {phraseTag}
          </span>
        </span>
        {cue.layerAddedOrRemoved && (
          <span className="font-mono text-xs font-semibold opacity-95">
            ({cue.layerAddedOrRemoved})
          </span>
        )}
        <span className="opacity-95 leading-snug">{cue.pedalInstruction}</span>
      </div>
    );
  }

  return (
    <span
      title={`${cue.actionLabel}: ${cue.pedalInstruction}`}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono text-[10px] font-bold uppercase tracking-wide whitespace-nowrap ${styles.badge}`}
    >
      {renderActionIcon(cue.action, 'w-3 h-3 shrink-0')}
      <span>
        {cue.shortBadge}
        {phraseTag}
      </span>
      {cue.layerAddedOrRemoved && (
        <span className="font-semibold opacity-85 normal-case">{cue.layerAddedOrRemoved}</span>
      )}
    </span>
  );
};

export interface LooperStageSummaryStripProps {
  plan: LooperArrangementPlan;
  pedalProfile: LooperPedalProfile;
  onPedalProfileChange: (next: LooperPedalProfile) => void;
}

/**
 * Compact Stage Mode (Atril) header strip reminding the player of total banks & UNDO slot.
 */
export const LooperStageSummaryStrip: React.FC<LooperStageSummaryStripProps> = ({
  plan,
  pedalProfile,
  onPedalProfileChange
}) => {
  return (
    <div className="px-4 sm:px-6 py-2 bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 font-mono font-bold text-[var(--accent-primary)]">
          <Footprints className="w-3.5 h-3.5" />
          <span>{plan.pedalName}</span>
        </span>
        <span className="font-mono text-[var(--text-primary)] font-semibold">
          {plan.totalPhrases} {plan.totalPhrases === 1 ? 'frase' : 'frases'} · {plan.totalLayers} capas
        </span>
        <span className="text-[var(--text-secondary)] truncate max-w-[480px]">
          {plan.undoRuleSummary}
        </span>
      </div>

      <div className="flex items-center gap-1 bg-[var(--bg-surface)] p-0.5 rounded-lg border border-[var(--border-subtle)] font-mono text-[11px]">
        <button
          type="button"
          onClick={() => onPedalProfileChange('rc20xl')}
          className={`px-2 py-1 rounded cursor-pointer transition-colors ${
            pedalProfile === 'rc20xl'
              ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-bold'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          RC-20XL
        </button>
        <button
          type="button"
          onClick={() => onPedalProfileChange('multitrack')}
          className={`px-2 py-1 rounded cursor-pointer transition-colors ${
            pedalProfile === 'multitrack'
              ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-bold'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          Multipista
        </button>
      </div>
    </div>
  );
};

export interface LooperPlanPanelProps {
  plan: LooperArrangementPlan;
  songId?: string;
  songTitle?: string;
  songKey?: string;
  lyrics?: string;
  audioAnalysis?: SavedAudioAnalysis | null;
  pedalProfile: LooperPedalProfile;
  onPedalProfileChange: (next: LooperPedalProfile) => void;
  strategyMode: LooperStrategyMode;
  onStrategyModeChange: (next: LooperStrategyMode) => void;
  structureSourcePreference?: LooperStructureSourcePref;
  onStructureSourcePreferenceChange?: (next: LooperStructureSourcePref) => void;
  onRefreshAnalysis?: () => Promise<void> | void;
  isRefreshingAnalysis?: boolean;
  showInlineCues?: boolean;
  onToggleInlineCues?: () => void;
  onOpenStageMode?: () => void;
  onOpenAudioAnalyzer?: () => void;
  initialSubTab?: LooperPanelSubTab;
}

function formatSecShort(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const LooperPlanPanel: React.FC<LooperPlanPanelProps> = ({
  plan,
  songId,
  songTitle,
  songKey,
  lyrics,
  audioAnalysis,
  pedalProfile,
  onPedalProfileChange,
  strategyMode,
  onStrategyModeChange,
  structureSourcePreference = 'auto',
  onStructureSourcePreferenceChange,
  onRefreshAnalysis,
  isRefreshingAnalysis = false,
  showInlineCues = false,
  onToggleInlineCues,
  onOpenStageMode,
  onOpenAudioAnalyzer,
  initialSubTab = 'script'
}) => {
  const [copied, setCopied] = useState(false);
  const [subTab, setSubTab] = useState<LooperPanelSubTab>(initialSubTab);

  const walkthrough = useMemo(
    () =>
      buildLooperSongWalkthrough({
        title: songTitle,
        lyrics: lyrics || '',
        tempo: plan.tempo,
        timeSignature: plan.timeSignature,
        key: songKey,
        audioAnalysis: audioAnalysis || null,
        pedalProfile,
        strategyMode,
        plan
      }),
    [songTitle, lyrics, plan, songKey, audioAnalysis, pedalProfile, strategyMode]
  );

  const handleCopy = async () => {
    const text = formatLooperPlanAsText(plan, songTitle);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      {/* Header & Pedal Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
        <div className="space-y-1 min-w-0">
          <h3 className="font-serif text-xl font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Footprints className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
            <span>Guía progresiva de Looper en directo</span>
          </h3>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
            {plan.strategyReason}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {onRefreshAnalysis && (
            <button
              type="button"
              onClick={() => void onRefreshAnalysis()}
              disabled={isRefreshingAnalysis}
              title="Recargar el último análisis de audio guardado y recalcular las secciones"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:border-[var(--accent-border)] text-[var(--text-primary)] font-medium cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingAnalysis ? 'animate-spin' : ''}`} />
              <span>{isRefreshingAnalysis ? 'Actualizando…' : 'Actualizar'}</span>
            </button>
          )}

          {onToggleInlineCues && (
            <button
              type="button"
              onClick={onToggleInlineCues}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium transition-colors cursor-pointer whitespace-nowrap ${
                showInlineCues
                  ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-semibold'
                  : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {showInlineCues ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{showInlineCues ? 'Avisos visibles en letra' : 'Ver avisos en letra'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:border-[var(--accent-border)] text-[var(--text-primary)] font-medium cursor-pointer whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-500" />
                <span>Copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar guía</span>
              </>
            )}
          </button>

          {onOpenStageMode && (
            <button
              type="button"
              onClick={onOpenStageMode}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] font-semibold cursor-pointer whitespace-nowrap"
            >
              <span>Abrir en atril</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-view Switcher: Script vs Audio-to-Loop Walkthrough vs Tutorial */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] w-fit text-xs">
        <button
          type="button"
          onClick={() => setSubTab('script')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'script'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Footprints className="w-3.5 h-3.5" />
          <span>Guión en directo</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('walkthrough')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'walkthrough'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Waves className="w-3.5 h-3.5" />
          <span>Del audio al loop</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('tutorial')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'tutorial'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>Tutorial RC-20XL</span>
        </button>
      </div>

      {/* Mode Selectors */}
      {subTab !== 'tutorial' && (
      <div className="flex flex-wrap items-center gap-4 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
            Pedal:
          </span>
          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-0.5">
            <button
              type="button"
              onClick={() => onPedalProfileChange('rc20xl')}
              className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                pedalProfile === 'rc20xl'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Boss RC-20XL (1 pista)
            </button>
            <button
              type="button"
              onClick={() => onPedalProfileChange('multitrack')}
              className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                pedalProfile === 'multitrack'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Multipista (ej. RC-50)
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
            Estrategia:
          </span>
          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-0.5">
            {(
              [
                { id: 'auto', label: 'Auto (mín. pistas)' },
                { id: 'groove_single', label: '1 pista rítmica' },
                { id: 'harmonic_minimal', label: 'Frases armónicas' }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onStrategyModeChange(opt.id)}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                  strategyMode === opt.id
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        {onStructureSourcePreferenceChange && plan.analysisSectionCount > 0 && (
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
              Estructura:
            </span>
            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-0.5">
              {(
                [
                  { id: 'auto', label: 'Auto' },
                  { id: 'analysis', label: `Análisis (${plan.analysisSectionCount})` },
                  { id: 'lyrics', label: `Letra (${plan.lyricsSectionCount})` }
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onStructureSourcePreferenceChange(opt.id)}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                    structureSourcePreference === opt.id
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      )}

      {/* Active structure origin indicator */}
      {subTab !== 'tutorial' && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-mono ${
              plan.structureSource === 'analysis'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            {plan.structureSource === 'analysis'
              ? `Estructura: Análisis de audio (${plan.cues.length} secciones)`
              : `Estructura: Encabezados de la letra (${plan.cues.length} secciones)`}
          </span>
          {plan.analyzedAt && plan.structureSource === 'analysis' && (
            <span className="text-[var(--text-muted)]">
              Analizado: {new Date(plan.analyzedAt).toLocaleDateString('es-ES')}
            </span>
          )}
          {plan.structureSource === 'lyrics' && plan.analysisSectionCount > plan.lyricsSectionCount && (
            <span className="text-amber-700 dark:text-amber-300">
              Hay {plan.analysisSectionCount} secciones en el análisis de audio; cambia a «Auto» o «Análisis» para usarlas.
            </span>
          )}
        </div>
      )}

      {subTab === 'walkthrough' && (
        <LooperWalkthroughView
          walkthrough={walkthrough}
          songId={songId}
          onOpenAudioAnalyzer={onOpenAudioAnalyzer}
          onSwitchToScript={() => setSubTab('script')}
          onSwitchToTutorial={() => setSubTab('tutorial')}
          onOpenStageMode={onOpenStageMode}
        />
      )}

      {subTab === 'tutorial' && (
        <LooperTutorialGuide
          practiceBlock={walkthrough.practicePercussionBlock}
          tempo={walkthrough.bpm}
          timeSignature={walkthrough.timeSignature}
          compact
        />
      )}

      {subTab === 'script' && (
      <>
      {/* Quick KPIs & Hardware Rule */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] block">
            Frases / Bancos
          </span>
          <strong className="font-serif text-xl text-[var(--text-primary)]">
            {plan.totalPhrases}
          </strong>
          <span className="block text-[11px] text-[var(--text-secondary)]">
            {plan.totalPhrases === 1 ? 'Cero cambios de banco' : 'Mínimo agrupado'}
          </span>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] block">
            Capas progresivas
          </span>
          <strong className="font-serif text-xl text-[var(--text-primary)]">
            {plan.totalLayers}
          </strong>
          <span className="block text-[11px] text-[var(--text-secondary)]">
            Se construyen poco a poco
          </span>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] block">
            Uso de UNDO / REDO
          </span>
          <strong className="font-serif text-xl text-[var(--text-primary)]">
            {plan.usesUndoRedo ? 'Sí' : 'Opcional'}
          </strong>
          <span className="block text-[11px] text-[var(--text-secondary)]">
            Para vaciar y subir tensión
          </span>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] block">
            Silencios (STOP)
          </span>
          <strong className="font-serif text-xl text-[var(--text-primary)]">
            {plan.usesSilence ? 'Sí' : 'Opcional'}
          </strong>
          <span className="block text-[11px] text-[var(--text-secondary)]">
            Cortes dramáticos en directo
          </span>
        </div>
      </div>

      {/* Golden Hardware Rule */}
      <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-4 py-3 text-xs sm:text-sm text-[var(--text-primary)] leading-relaxed">
        <strong className="font-mono text-[11px] uppercase tracking-wider text-[var(--accent-primary)] mr-2">
          Regla {pedalProfile === 'rc20xl' ? 'Boss RC-20XL' : 'Multipista'}:
        </strong>
        {plan.undoRuleSummary}
      </div>

      {/* Phrase Bank Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {plan.phrases.map((phrase) => (
          <div
            key={phrase.id}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/70 p-3.5 space-y-2 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-[var(--accent-primary)] text-[var(--accent-text)]">
                  {phrase.shortCode}
                </span>
                <span>{phrase.label}</span>
              </span>
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                {phrase.role === 'groove' ? 'Base rítmica' : 'Frase armónica'}
              </span>
            </div>
            <p className="text-[var(--text-secondary)]">{phrase.summary}</p>
            <div className="space-y-1 pt-1 border-t border-[var(--border-subtle)]">
              {phrase.layers.map((layer, idx) => (
                <div key={layer.id} className="flex items-baseline gap-2 text-[11px]">
                  <span className="font-mono font-bold text-[var(--accent-primary)] shrink-0">
                    C{idx + 1}
                  </span>
                  <span className="text-[var(--text-primary)] font-medium">{layer.label}:</span>
                  <span className="text-[var(--text-muted)]">{layer.detail}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {plan.warnings.length > 0 && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 space-y-1 text-xs text-amber-800 dark:text-amber-200">
          {plan.warnings.map((w, i) => (
            <div key={i} className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Step-by-Step Live Timeline */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-mono text-xs uppercase tracking-wider font-bold text-[var(--text-muted)]">
            Guión paso a paso durante la canción ({plan.cues.length} secciones)
          </h4>
          <span className="text-[11px] text-[var(--text-muted)]">
            Energía 1 → 5
          </span>
        </div>

        <div className="space-y-2">
          {plan.cues.map((cue) => {
            const st = ACTION_STYLE_MAP[cue.action];
            return (
              <div
                key={cue.id}
                className={`rounded-xl border border-[var(--border-subtle)] border-l-4 ${st.borderLeft} bg-[var(--bg-surface)] p-3.5 space-y-2`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-mono text-xs uppercase tracking-wider font-bold text-[var(--text-primary)]">
                      {cue.sectionTitle}
                    </span>
                    {typeof cue.startTime === 'number' && typeof cue.endTime === 'number' && (
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {formatSecShort(cue.startTime)}–{formatSecShort(cue.endTime)}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono text-[10px] font-bold uppercase tracking-wide ${st.badge}`}
                    >
                      {renderActionIcon(cue.action, 'w-3 h-3 shrink-0')}
                      <span>
                        {cue.actionLabel}
                        {plan.totalPhrases > 1 ? ` · ${cue.phraseShortCode}` : ''}
                      </span>
                    </span>
                    {cue.layerAddedOrRemoved && (
                      <span className="font-mono text-[11px] font-semibold text-[var(--accent-primary)]">
                        {cue.layerAddedOrRemoved}
                      </span>
                    )}
                    {cue.chordSummary && (
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        ({cue.chordSummary})
                      </span>
                    )}
                  </div>

                  {/* Energy indicator */}
                  <div className="flex items-center gap-0.5 shrink-0" aria-label={`Energía ${cue.energy} de 5`}>
                    {[1, 2, 3, 4, 5].map((lvl) => (
                      <span
                        key={lvl}
                        className={`w-1.5 rounded-sm ${
                          lvl <= cue.energy ? 'bg-[var(--accent-primary)]' : 'bg-[var(--border-subtle)]'
                        }`}
                        style={{ height: `${6 + lvl * 2}px` }}
                      />
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-2 text-xs">
                  <div className="md:col-span-6 text-[var(--text-primary)]">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] block mb-0.5">
                      Qué pisar en el pedal
                    </span>
                    <span>{cue.pedalInstruction}</span>
                  </div>

                  <div className="md:col-span-3 text-[var(--text-secondary)]">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] block mb-0.5">
                      Capas sonando en el loop
                    </span>
                    {cue.activeLayers.length > 0 ? (
                      <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">
                        {cue.activeLayers.join(' + ')}
                      </span>
                    ) : (
                      <span className="italic text-[var(--text-muted)]">Silencio / directo</span>
                    )}
                    {cue.isUndoActive && cue.undoSlotLayer && (
                      <span className="block text-[10px] font-mono text-amber-600 dark:text-amber-400">
                        (REDO listo: {cue.undoSlotLayer})
                      </span>
                    )}
                  </div>

                  <div className="md:col-span-3 text-[var(--text-secondary)]">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] block mb-0.5">
                      En directo
                    </span>
                    <span>{cue.livePlayInstruction}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      </>
      )}
    </div>
  );
};
