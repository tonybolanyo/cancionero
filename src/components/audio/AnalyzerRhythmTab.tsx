import React, { useState } from 'react';
import { Check, Copy, Drum, FilePlus2, RotateCcw } from 'lucide-react';
import { BeatAnalysis } from '../../lib/audio/onsets';
import type { TempoCurveAnalysis } from '../../lib/audio/tempo';
import type { BeatElasticityPreset } from '../../lib/audio/elasticBeatTracker';
import type { ExtractedRhythmAnalysis } from '../../lib/audio/rhythmPatternExtractor';
import type { RhythmInsertionOptions } from '../../utils/rhythmInsertion';
import {
  serializePercussionBlockToMarkdown,
  serializeRhythmBlockToMarkdown
} from '../../lib/music/rhythmNotation';
import { RhythmPatternBlock } from '../RhythmPatternBlock';
import {
  COMMON_TIME_SIGNATURES_LIST,
  MeterAnalysis,
  TimeSignature,
  UNCOMMON_TIME_SIGNATURES_LIST
} from '../../lib/audio/meter';

const ELASTICITY_OPTIONS: Array<{ id: BeatElasticityPreset; label: string; hint: string }> = [
  { id: 'strict', label: 'Estricto', hint: 'Claqueta o batería estable' },
  { id: 'balanced', label: 'Equilibrado', hint: 'Banda orgánica o acústica moderada' },
  { id: 'rubato', label: 'Rubato', hint: 'Voz y guitarra libre con acelerando o ritardando' }
];

export interface AnalyzerRhythmTabProps {
  file: File | null;
  beatAnalysis: BeatAnalysis | null;
  meterAnalysis: MeterAnalysis | null;
  minTempo: number;
  maxTempo: number;
  onMinTempoChange: (val: number) => void;
  onMaxTempoChange: (val: number) => void;
  isCalculatingTempo: boolean;
  displayOffset?: number;
  beatElasticity?: BeatElasticityPreset;
  tempoCurve?: TempoCurveAnalysis | null;
  onElasticityChange?: (preset: BeatElasticityPreset) => void;
  onManualMeterChange: (meter: TimeSignature) => void;
  onRecalculateTempoRange: (file: File, minTempo: number, maxTempo: number) => void;
  rhythmAnalysis?: ExtractedRhythmAnalysis | null;
  isExtractingRhythm?: boolean;
  rhythmForceSixteenth?: boolean;
  hasDecodedAudio?: boolean;
  onExtractRhythm?: (options?: { forceSixteenth?: boolean }) => void;
  onInsertRhythmPatterns?: (
    rhythm: ExtractedRhythmAnalysis,
    options: RhythmInsertionOptions
  ) => void;
}

export const AnalyzerRhythmTab: React.FC<AnalyzerRhythmTabProps> = ({
  file,
  beatAnalysis,
  meterAnalysis,
  minTempo,
  maxTempo,
  onMinTempoChange,
  onMaxTempoChange,
  isCalculatingTempo,
  displayOffset,
  beatElasticity = 'balanced',
  tempoCurve,
  onElasticityChange,
  onManualMeterChange,
  onRecalculateTempoRange,
  rhythmAnalysis = null,
  isExtractingRhythm = false,
  rhythmForceSixteenth = false,
  hasDecodedAudio = false,
  onExtractRhythm,
  onInsertRhythmPatterns
}) => {
  const [includeStrum, setIncludeStrum] = useState(true);
  const [includePercussion, setIncludePercussion] = useState(true);
  const [includeVariations, setIncludeVariations] = useState(true);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);

  const canInsert =
    Boolean(rhythmAnalysis) &&
    Boolean(onInsertRhythmPatterns) &&
    (includeStrum || includePercussion);

  const handleCopyMarkdown = async () => {
    if (!rhythmAnalysis) return;
    const chunks: string[] = [];
    if (includeStrum) {
      chunks.push(serializeRhythmBlockToMarkdown(rhythmAnalysis.mainStrumPattern));
    }
    if (includePercussion) {
      chunks.push(serializePercussionBlockToMarkdown(rhythmAnalysis.mainPercussionPattern));
    }
    if (includeVariations && rhythmAnalysis.sectionVariations.length > 0) {
      for (const v of rhythmAnalysis.sectionVariations) {
        chunks.push(`<!-- Antes de: ## ${v.sectionLabel} -->`);
        if (includeStrum) {
          chunks.push(serializeRhythmBlockToMarkdown(v.strumPattern));
        }
        if (includePercussion) {
          chunks.push(serializePercussionBlockToMarkdown(v.percussionPattern));
        }
      }
    }
    try {
      await navigator.clipboard.writeText(chunks.join('\n\n'));
      setCopiedMarkdown(true);
      window.setTimeout(() => setCopiedMarkdown(false), 2000);
    } catch {
      // Clipboard unavailable in restricted iframe
    }
  };

  return (
    <div className="space-y-4">
      {/* Extracted Rhythm & Acoustic Percussion Looper Section */}
      <div className="space-y-3 pb-4 border-b border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <h6 className="font-semibold text-xs text-[var(--text-primary)] flex items-center gap-1.5">
              <Drum className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Patrón rítmico y percusión para looper</span>
            </h6>
            <p className="text-[11px] text-[var(--text-muted)]">
              Transcribe el rasgueo general y una base percusiva solo con golpes y chasquidos en la guitarra acústica.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onExtractRhythm && hasDecodedAudio && (
              <>
                <div
                  className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-0.5 text-[10px] font-mono"
                  role="group"
                  aria-label="Resolución de subdivisión"
                >
                  <button
                    type="button"
                    disabled={isExtractingRhythm}
                    onClick={() => onExtractRhythm({ forceSixteenth: false })}
                    title="Subdivisión automática (corcheas o semicorcheas)"
                    className={`px-2 py-1 rounded-md cursor-pointer transition-colors disabled:opacity-40 ${
                      !rhythmForceSixteenth
                        ? 'bg-[var(--bg-modal)] text-[var(--text-primary)] font-semibold shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Auto
                  </button>
                  <button
                    type="button"
                    disabled={isExtractingRhythm}
                    onClick={() => onExtractRhythm({ forceSixteenth: true })}
                    title="Forzar rejilla de semicorcheas (16 pasos en 4/4)"
                    className={`px-2 py-1 rounded-md cursor-pointer transition-colors disabled:opacity-40 ${
                      rhythmForceSixteenth
                        ? 'bg-[var(--bg-modal)] text-[var(--text-primary)] font-semibold shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    16 pasos
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isExtractingRhythm}
                  onClick={() => onExtractRhythm()}
                  className="min-h-[34px] sm:min-h-[30px] px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:border-[var(--accent-border)] text-[var(--text-primary)] text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <RotateCcw className={`w-3 h-3 ${isExtractingRhythm ? 'animate-spin' : ''}`} />
                  <span>{isExtractingRhythm ? 'Extrayendo…' : rhythmAnalysis ? 'Reextraer' : 'Extraer ritmo'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {rhythmAnalysis ? (
          <div className="space-y-3">
            {/* Metadata summary strip */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-[var(--text-secondary)] bg-[var(--bg-surface-subtle)] px-3 py-1.5 rounded-lg border border-[var(--border-subtle)]">
              <span>
                Compás: <strong className="text-[var(--text-primary)]">{rhythmAnalysis.timeSignature}</strong>
              </span>
              <span>
                Tempo: <strong className="text-[var(--text-primary)]">{rhythmAnalysis.tempo} BPM</strong>
              </span>
              <span>
                Rejilla: <strong className="text-[var(--text-primary)]">{rhythmAnalysis.subdivisionLabel}</strong>
              </span>
              {rhythmAnalysis.totalMeasuresAnalyzed > 0 && (
                <span>
                  Compases: <strong className="text-[var(--text-primary)]">{rhythmAnalysis.totalMeasuresAnalyzed}</strong>
                </span>
              )}
              <span className="text-[var(--text-muted)]">
                · {rhythmAnalysis.source === 'gemini_ai' ? 'IA' : rhythmAnalysis.source === 'hybrid_ai_dsp' ? 'Híbrido IA+DSP' : 'DSP local'}
              </span>
            </div>

            {/* Main strumming & percussion looper blocks */}
            <div className="space-y-2.5">
              <RhythmPatternBlock
                pattern={rhythmAnalysis.mainStrumPattern}
                tempo={rhythmAnalysis.tempo}
                timeSignature={rhythmAnalysis.timeSignature}
              />
              <RhythmPatternBlock
                pattern={rhythmAnalysis.mainPercussionPattern}
                tempo={rhythmAnalysis.tempo}
                timeSignature={rhythmAnalysis.timeSignature}
                defaultShowLegend={false}
              />
            </div>

            {/* Section variations */}
            {rhythmAnalysis.sectionVariations.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                    Variaciones detectadas por sección ({rhythmAnalysis.sectionVariations.length})
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)]">
                    Se insertan justo antes del bloque correspondiente
                  </span>
                </div>

                <div className="space-y-2.5">
                  {rhythmAnalysis.sectionVariations.map((variation) => (
                    <div
                      key={variation.sectionId}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/50 p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-[var(--text-primary)]">
                          Antes de <span className="font-mono">## {variation.sectionLabel}</span>
                        </span>
                        <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
                          Cambio {Math.round(variation.differenceScore * 100)}%
                          {variation.measureCount > 0 ? ` · ${variation.measureCount} comp.` : ''}
                        </span>
                      </div>
                      <RhythmPatternBlock
                        pattern={variation.strumPattern}
                        tempo={rhythmAnalysis.tempo}
                        timeSignature={rhythmAnalysis.timeSignature}
                        compact
                      />
                      <RhythmPatternBlock
                        pattern={variation.percussionPattern}
                        tempo={rhythmAnalysis.tempo}
                        timeSignature={rhythmAnalysis.timeSignature}
                        compact
                        defaultShowLegend={false}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Inclusion toggles & Markdown / Insert actions */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeStrum}
                    onChange={(e) => setIncludeStrum(e.target.checked)}
                    className="rounded border-[var(--border-subtle)] accent-[var(--accent-primary)]"
                  />
                  <span>Rasgueo</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includePercussion}
                    onChange={(e) => setIncludePercussion(e.target.checked)}
                    className="rounded border-[var(--border-subtle)] accent-[var(--accent-primary)]"
                  />
                  <span>Percusión looper</span>
                </label>
                {rhythmAnalysis.sectionVariations.length > 0 && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeVariations}
                      onChange={(e) => setIncludeVariations(e.target.checked)}
                      className="rounded border-[var(--border-subtle)] accent-[var(--accent-primary)]"
                    />
                    <span>Variaciones ({rhythmAnalysis.sectionVariations.length})</span>
                  </label>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!includeStrum && !includePercussion}
                  onClick={() => void handleCopyMarkdown()}
                  className="min-h-[36px] sm:min-h-[32px] px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:border-[var(--accent-border)] text-[var(--text-primary)] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  {copiedMarkdown ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copiar Markdown</span>
                    </>
                  )}
                </button>

                {onInsertRhythmPatterns && (
                  <button
                    type="button"
                    disabled={!canInsert}
                    onClick={() =>
                      onInsertRhythmPatterns(rhythmAnalysis, {
                        includeStrum,
                        includePercussion,
                        includeVariations,
                        replaceExisting: true
                      })
                    }
                    className="min-h-[36px] sm:min-h-[32px] px-3 py-1 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>Insertar en la canción</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/50 px-3 py-3 text-[11px] text-[var(--text-muted)]">
            {hasDecodedAudio
              ? 'Pulsa «Extraer ritmo» para obtener el patrón general y la transcripción percusiva acústica para looper.'
              : 'Carga un archivo de audio para extraer automáticamente el patrón de rasgueo y la base percusiva para looper.'}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h6 className="font-semibold text-xs text-[var(--text-primary)]">
              Ajuste manual de compás
            </h6>
            <p className="text-[11px] text-[var(--text-muted)]">
              Corrige la métrica si la canción tiene rubato o cambios de acento
            </p>
          </div>
          {!beatAnalysis && file && (
            <span className="text-[11px] text-[var(--text-muted)]">
              Esperando rejilla de pulsos…
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {COMMON_TIME_SIGNATURES_LIST.map((m) => (
            <button
              key={m}
              type="button"
              disabled={!beatAnalysis}
              onClick={() => onManualMeterChange(m)}
              className={`min-h-[42px] sm:min-h-[34px] px-3.5 py-1.5 rounded-lg font-mono text-xs font-semibold cursor-pointer transition-colors border disabled:opacity-40 whitespace-nowrap ${
                meterAnalysis?.meter === m
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-border)]'
              }`}
            >
              {m}
            </button>
          ))}

          <select
            aria-label="Seleccionar compás irregular o compuesto"
            disabled={!beatAnalysis}
            value={
              meterAnalysis && UNCOMMON_TIME_SIGNATURES_LIST.includes(meterAnalysis.meter)
                ? meterAnalysis.meter
                : ''
            }
            onChange={(e) => {
              if (e.target.value) {
                onManualMeterChange(e.target.value as TimeSignature);
              }
            }}
            className={`min-h-[42px] sm:min-h-[34px] px-3 py-1.5 rounded-lg font-mono text-xs font-semibold cursor-pointer border disabled:opacity-40 focus:outline-none ${
              meterAnalysis && UNCOMMON_TIME_SIGNATURES_LIST.includes(meterAnalysis.meter)
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border-[var(--border-subtle)]'
            }`}
          >
            <option value="" disabled>
              Irregular…
            </option>
            {UNCOMMON_TIME_SIGNATURES_LIST.map((m) => (
              <option key={m} value={m} className="bg-[var(--bg-modal)] text-[var(--text-primary)]">
                {m}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="pt-3 border-t border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <h6 className="font-semibold text-xs text-[var(--text-primary)]">
            Rango de búsqueda de BPM
          </h6>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
              <span>Mín</span>
              <input
                type="number"
                min={40}
                max={200}
                value={minTempo}
                onChange={(e) => onMinTempoChange(Math.max(30, Number(e.target.value) || 60))}
                className="w-16 min-h-[38px] sm:min-h-[32px] px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] font-mono tabular-nums text-center text-xs"
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
              <span>Máx</span>
              <input
                type="number"
                min={80}
                max={300}
                value={maxTempo}
                onChange={(e) => onMaxTempoChange(Math.max(minTempo + 10, Number(e.target.value) || 180))}
                className="w-16 min-h-[38px] sm:min-h-[32px] px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] font-mono tabular-nums text-center text-xs"
              />
            </label>
            {file && (
              <button
                type="button"
                onClick={() => onRecalculateTempoRange(file, minTempo, maxTempo)}
                disabled={isCalculatingTempo}
                className="min-h-[38px] sm:min-h-[32px] px-3 py-1 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {isCalculatingTempo ? 'Calculando…' : 'Recalcular ritmo'}
              </button>
            )}
          </div>
        </div>

        <div className="space-y-1.5 text-xs">
          <h6 className="font-semibold text-xs text-[var(--text-primary)]">
            Datos de rejilla rítmica
          </h6>
          <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-[11px] bg-[var(--bg-surface-subtle)] p-2.5 rounded-lg border border-[var(--border-subtle)]">
            <div>
              <span className="text-[var(--text-muted)] block">Offset 1.er beat</span>
              <strong className="text-[var(--text-primary)]">
                {typeof displayOffset === 'number'
                  ? `${displayOffset.toFixed(3)}s (${Math.round(displayOffset * 1000)} ms)`
                  : '—'}
              </strong>
            </div>
            <div>
              <span className="text-[var(--text-muted)] block">Pulsos / Ataques</span>
              <strong className="text-[var(--text-primary)]">
                {beatAnalysis ? `${beatAnalysis.beats.length} / ${beatAnalysis.onsets.length}` : '—'}
              </strong>
            </div>
          </div>
        </div>
      </div>

      {/* Elastic Beat Tracking & Local Tempo Curve (Paso 16) */}
      <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h6 className="font-semibold text-xs text-[var(--text-primary)]">
              Elasticidad de pulso (rubato)
            </h6>
            <p className="text-[11px] text-[var(--text-muted)]">
              Ajusta cuánto puede fluctuar la rejilla entre estrofa, estribillo y final
            </p>
          </div>
          {onElasticityChange && (
            <div className="flex items-center gap-1 flex-wrap">
              {ELASTICITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isCalculatingTempo}
                  onClick={() => onElasticityChange(opt.id)}
                  title={opt.hint}
                  className={`min-h-[34px] sm:min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                    beatElasticity === opt.id
                      ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                      : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {tempoCurve && tempoCurve.points.length >= 2 && (
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-2.5 space-y-2 text-[11px]">
            <div className="flex items-center justify-between gap-2 flex-wrap font-mono tabular-nums">
              <span className="text-[var(--text-secondary)]">
                Rango local:{' '}
                <strong className="text-[var(--text-primary)]">
                  {tempoCurve.minBpm}–{tempoCurve.maxBpm} BPM
                </strong>
                <span className="text-[var(--text-muted)]">
                  {' '}
                  · Deriva {tempoCurve.driftBpm >= 0 ? '+' : ''}
                  {tempoCurve.driftBpm} BPM
                </span>
              </span>
              <span
                className={
                  tempoCurve.isRubato
                    ? 'font-semibold text-amber-600 dark:text-amber-400'
                    : 'font-medium text-emerald-600 dark:text-emerald-400'
                }
              >
                {tempoCurve.isRubato ? 'Tempo variable / rubato' : 'Pulso estable'}
              </span>
            </div>

            {tempoCurve.points.some((p) => p.label) && (
              <div className="flex flex-wrap gap-1.5 font-mono tabular-nums">
                {tempoCurve.points.map((pt, idx) => (
                  <span
                    key={`${pt.label || idx}-${pt.time}`}
                    className="px-2 py-0.5 rounded bg-[var(--bg-modal)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                  >
                    {pt.label || `Tramo ${idx + 1}`}:{' '}
                    <strong className="text-[var(--text-primary)]">{pt.bpm}</strong>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
