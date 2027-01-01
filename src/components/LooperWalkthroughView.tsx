import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Circle,
  Footprints,
  Layers,
  Music2,
  RotateCcw,
  Sparkles,
  Waves
} from 'lucide-react';
import type { LooperSongWalkthrough } from '../lib/music/looperTutorial';
import { RhythmPatternBlock } from './RhythmPatternBlock';

export interface LooperWalkthroughViewProps {
  walkthrough: LooperSongWalkthrough;
  songId?: string;
  onOpenAudioAnalyzer?: () => void;
  onSwitchToScript?: () => void;
  onSwitchToTutorial?: () => void;
  onOpenStageMode?: () => void;
}

const STEP_STATUS_STYLES = {
  detected: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300',
  derived: 'bg-sky-500/15 border-sky-500/35 text-sky-700 dark:text-sky-300',
  pending: 'bg-amber-500/15 border-amber-500/35 text-amber-700 dark:text-amber-300'
};

function readChecklistState(storageKey: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Per-song reverse-engineering walkthrough explaining step-by-step how to go from
 * the original audio recording to rhythm patterns, acoustic percussion loops,
 * minimal phrase banks, and live dynamic performance on a looper pedal.
 */
export const LooperWalkthroughView: React.FC<LooperWalkthroughViewProps> = ({
  walkthrough,
  songId,
  onOpenAudioAnalyzer,
  onSwitchToScript,
  onSwitchToTutorial,
  onOpenStageMode
}) => {
  const storageKey = `cancionero_looper_practice_${songId || 'generic'}`;
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>(() =>
    readChecklistState(storageKey)
  );

  useEffect(() => {
    setCheckedMap(readChecklistState(storageKey));
  }, [storageKey]);

  const toggleCheck = (id: string) => {
    setCheckedMap((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota issues
      }
      return next;
    });
  };

  const resetChecklist = () => {
    setCheckedMap({});
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Ignore
    }
  };

  const doneCount = walkthrough.checklist.filter((item) => checkedMap[item.id]).length;
  const totalCount = walkthrough.checklist.length;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header & Real Song Diagnostics */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h4 className="font-serif text-xl font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Waves className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
              <span>
                Del audio original al loop
                {walkthrough.songTitle ? `: ${walkthrough.songTitle}` : ''}
              </span>
            </h4>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
              Así se construyen los patrones, las frases y las capas de esta canción concreta paso a paso a partir de su grabación original.
            </p>
          </div>
          {onOpenAudioAnalyzer && (
            <button
              type="button"
              onClick={onOpenAudioAnalyzer}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{walkthrough.hasExtractedRhythm ? 'Revisar en Analizador' : 'Extraer desde audio'}</span>
            </button>
          )}
        </div>

        {/* Real Song Data Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] block">
              Pulso / Compás
            </span>
            <strong className="font-mono text-sm text-[var(--text-primary)]">
              {walkthrough.bpm} BPM · {walkthrough.timeSignature}
            </strong>
          </div>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] block">
              Tonalidad
            </span>
            <strong className="font-mono text-sm text-[var(--text-primary)]">
              {walkthrough.key || 'Por definir'}
            </strong>
          </div>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] block">
              Origen datos
            </span>
            <strong className="text-xs text-[var(--text-primary)] leading-snug block truncate">
              {walkthrough.analysisSourceLabel}
            </strong>
          </div>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] block">
              Progresiones únicas
            </span>
            <strong className="font-mono text-sm text-[var(--text-primary)]">
              {walkthrough.distinctProgressions.length} → {walkthrough.plan.totalPhrases}{' '}
              {walkthrough.plan.totalPhrases === 1 ? 'frase' : 'frases'}
            </strong>
          </div>
        </div>
      </div>

      {/* 6 Reverse-Engineering Steps */}
      <div className="space-y-4">
        {walkthrough.steps.map((step) => (
          <div
            key={step.id}
            className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-7 h-7 rounded-full bg-[var(--accent-primary)] text-[var(--accent-text)] font-mono text-xs font-bold flex items-center justify-center shrink-0">
                  {step.number}
                </span>
                <h5 className="font-serif text-base sm:text-lg font-bold text-[var(--text-primary)]">
                  {step.title}
                </h5>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full border font-mono text-[10px] font-semibold uppercase tracking-wider ${STEP_STATUS_STYLES[step.status]}`}
              >
                {step.statusLabel}
              </span>
            </div>

            <p className="text-xs sm:text-sm text-[var(--text-primary)] leading-relaxed">
              {step.summary}
            </p>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              <strong className="font-mono text-[10px] uppercase tracking-wider text-[var(--accent-primary)] mr-1.5">
                Cómo sale del audio original:
              </strong>
              {step.howFromAudio}
            </div>

            <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
              {step.bullets.map((b, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0 mt-0.5" />
                  <span>{b}</span>
                </li>
              ))}
            </ul>

            {/* Embedded Playable Rhythm Pattern for Step 2 */}
            {step.id === 'rhythm' && (
              <div className="pt-1 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span className="font-mono uppercase tracking-wider flex items-center gap-1">
                    <Music2 className="w-3.5 h-3.5" />
                    <span>
                      {walkthrough.rhythmBlockSource === 'suggested'
                        ? 'Patrón de rasgueo sugerido (pruébalo en bucle)'
                        : 'Patrón de rasgueo real de la canción'}
                    </span>
                  </span>
                </div>
                <RhythmPatternBlock
                  pattern={walkthrough.practiceRhythmBlock}
                  tempo={walkthrough.bpm}
                  timeSignature={walkthrough.timeSignature}
                  compact
                />
              </div>
            )}

            {/* Embedded Playable 4-Lane Acoustic Percussion Block for Step 3 */}
            {step.id === 'percussion' && (
              <div className="pt-1 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span className="font-mono uppercase tracking-wider flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5" />
                    <span>
                      {walkthrough.percussionBlockSource === 'song' ||
                      walkthrough.percussionBlockSource === 'analysis'
                        ? 'Traducción percusiva real de la canción (filtra C1 y C2 para ensayar)'
                        : 'Traducción percusiva recomendada (filtra C1 y C2 para grabar capas)'}
                    </span>
                  </span>
                </div>
                <RhythmPatternBlock
                  pattern={walkthrough.practicePercussionBlock}
                  tempo={walkthrough.bpm}
                  timeSignature={walkthrough.timeSignature}
                  compact
                  defaultShowLegend={false}
                />
              </div>
            )}

            {/* Grouped Progression Table for Step 4 */}
            {step.id === 'harmony' && walkthrough.distinctProgressions.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)] font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      <th className="py-2 px-3">Progresión detectada</th>
                      <th className="py-2 px-3">Secciones que la usan</th>
                      <th className="py-2 px-3">Asignación</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {walkthrough.distinctProgressions.map((grp) => (
                      <tr key={grp.key}>
                        <td className="py-2 px-3 font-mono font-semibold text-[var(--text-primary)]">
                          {grp.displayChords}
                        </td>
                        <td className="py-2 px-3 text-[var(--text-secondary)]">
                          {grp.sections.join(', ')}
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px] text-[var(--accent-primary)] font-semibold">
                          {walkthrough.plan.strategyUsed === 'groove_single'
                            ? 'En directo (sobre F1)'
                            : grp.assignedPhrase || 'En directo'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex items-start gap-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
              <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                <strong>Consejo clave:</strong> {step.actionTip}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Interactive Rehearsal Checklist */}
      <section className="rounded-2xl border border-[var(--accent-border)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h5 className="font-serif text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Footprints className="w-4 h-4 text-[var(--accent-primary)]" />
              <span>Checklist de ensayo de esta versión</span>
            </h5>
            <p className="text-xs text-[var(--text-secondary)]">
              Tu progreso se guarda automáticamente en este navegador ({doneCount}/{totalCount} completados · {pct}%).
            </p>
          </div>
          {doneCount > 0 && (
            <button
              type="button"
              onClick={resetChecklist}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reiniciar</span>
            </button>
          )}
        </div>

        {/* Progress bar */}
        <div className="h-2 w-full rounded-full bg-[var(--bg-surface-subtle)] overflow-hidden">
          <div
            className="h-full bg-[var(--accent-primary)] transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="space-y-2">
          {walkthrough.checklist.map((item) => {
            const done = Boolean(checkedMap[item.id]);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => toggleCheck(item.id)}
                className={`w-full text-left flex items-start gap-3 p-3 rounded-xl border transition-colors cursor-pointer ${
                  done
                    ? 'border-emerald-500/35 bg-emerald-500/10'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/70 hover:border-[var(--accent-border)]'
                }`}
              >
                {done ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
                      {item.phase}
                    </span>
                    <span
                      className={`text-xs sm:text-sm font-medium ${
                        done
                          ? 'text-emerald-800 dark:text-emerald-200 line-through opacity-85'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {item.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">{item.tip}</p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Footer CTAs */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
          {onSwitchToScript && (
            <button
              type="button"
              onClick={onSwitchToScript}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:border-[var(--accent-border)] text-[var(--text-primary)] font-medium cursor-pointer"
            >
              Ver guión en directo
            </button>
          )}
          {onSwitchToTutorial && (
            <button
              type="button"
              onClick={onSwitchToTutorial}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:border-[var(--accent-border)] text-[var(--text-primary)] font-medium cursor-pointer"
            >
              Abrir simulador RC-20XL
            </button>
          )}
          {onOpenStageMode && (
            <button
              type="button"
              onClick={onOpenStageMode}
              className="px-3 py-1.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] font-semibold cursor-pointer"
            >
              Ensayar en atril
            </button>
          )}
        </div>
      </section>
    </div>
  );
};
