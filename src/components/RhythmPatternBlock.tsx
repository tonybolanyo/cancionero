import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Repeat,
  Square,
  Volume2
} from 'lucide-react';
import {
  PERCUSSION_SYMBOL_LEGEND,
  STRUM_SYMBOL_LEGEND,
  type ParsedRhythmBlock,
  type PercussionHitSymbol,
  type PercussionLaneId,
  type StrumGridStep
} from '../lib/music/rhythmNotation';
import { playRhythmPatternSequence, type TabPlaybackHandle } from '../lib/audio/chordSynth';

export interface RhythmPatternBlockProps {
  pattern: ParsedRhythmBlock;
  tempo?: number;
  timeSignature?: string;
  compact?: boolean;
  className?: string;
  /** Optional default state for the acoustic technique legend */
  defaultShowLegend?: boolean;
}

const LANE_STYLE_MAP: Record<
  PercussionLaneId,
  {
    zoneHint: string;
    activeCell: string;
    softCell: string;
    labelTone: string;
  }
> = {
  CU: {
    zoneHint: 'Cuerdas muteadas',
    activeCell: 'bg-sky-500/20 text-sky-700 dark:text-sky-300 border-sky-500/40 font-bold',
    softCell: 'bg-sky-500/10 text-sky-700/85 dark:text-sky-300/85 border-sky-500/25',
    labelTone: 'text-sky-700 dark:text-sky-300'
  },
  PU: {
    zoneHint: 'Puente / aro',
    activeCell: 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40 font-bold',
    softCell: 'bg-amber-500/10 text-amber-700/85 dark:text-amber-300/85 border-amber-500/25',
    labelTone: 'text-amber-700 dark:text-amber-300'
  },
  CA: {
    zoneHint: 'Tapa (caja)',
    activeCell: 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/40 font-bold',
    softCell: 'bg-rose-500/10 text-rose-700/85 dark:text-rose-300/85 border-rose-500/25',
    labelTone: 'text-rose-700 dark:text-rose-300'
  },
  BO: {
    zoneHint: 'Curva inf. (bombo)',
    activeCell: 'bg-violet-500/20 text-violet-700 dark:text-violet-300 border-violet-500/40 font-bold',
    softCell: 'bg-violet-500/10 text-violet-700/85 dark:text-violet-300/85 border-violet-500/25',
    labelTone: 'text-violet-700 dark:text-violet-300'
  }
};

function isStrongPercHit(sym: PercussionHitSymbol): boolean {
  return sym === 'B' || sym === 'S' || sym === 'X' || sym === 'r';
}

function describePercHit(sym: PercussionHitSymbol): string {
  switch (sym) {
    case 'B':
      return 'Bombo fuerte (base de la palma en la curva inferior)';
    case 'b':
      return 'Bombo suave / rebote grave';
    case 'S':
      return 'Caja fuerte (palmada/dedos en tapa armónica)';
    case 'k':
      return 'Toque suave de madera en la tapa';
    case 'r':
      return 'Click en puente o aro lateral (nudillo/uña)';
    case 't':
      return 'Tap ligero en el aro';
    case 'X':
      return 'Chasquido fuerte en cuerdas muteadas';
    case 'x':
      return 'Chasquido suave / barrido muteado (efecto hi-hat)';
    default:
      return 'Silencio';
  }
}

function isBeatNumberLabel(label: string): boolean {
  return /^[1-9]\d*$/.test(label.trim());
}

function renderStrumGlyph(step: StrumGridStep, isActive: boolean) {
  const tone = isActive ? 'text-[var(--accent-primary)]' : 'text-[var(--text-primary)]';
  if (step.symbol === 'D') {
    return (
      <span className={`inline-flex flex-col items-center leading-none ${tone}`} title="Rasgueo abajo (D)">
        <ArrowDown className="w-3.5 h-3.5 stroke-[2.4]" />
        <span className="text-[9px] font-mono opacity-70 mt-0.5">D</span>
      </span>
    );
  }
  if (step.symbol === 'U') {
    return (
      <span
        className={`inline-flex flex-col items-center leading-none ${isActive ? 'text-[var(--accent-primary)]' : 'text-[var(--text-secondary)]'}`}
        title="Rasgueo arriba (U)"
      >
        <ArrowUp className="w-3.5 h-3.5 stroke-[2.1]" />
        <span className="text-[9px] font-mono opacity-70 mt-0.5">U</span>
      </span>
    );
  }
  if (step.symbol === 'x' || step.symbol === 'X') {
    return (
      <span
        className={`inline-flex flex-col items-center leading-none ${
          isActive ? 'text-[var(--accent-primary)]' : 'text-rose-600 dark:text-rose-400'
        }`}
        title={step.symbol === 'X' ? 'Slap fuerte sobre cuerdas (X)' : 'Chasquido muteado (x)'}
      >
        <span className="text-sm font-mono font-bold leading-3.5">×</span>
        <span className="text-[9px] font-mono opacity-75 mt-0.5">{step.symbol}</span>
      </span>
    );
  }
  if (step.symbol === 'T') {
    return (
      <span
        className={`inline-flex flex-col items-center leading-none ${
          isActive ? 'text-[var(--accent-primary)]' : 'text-violet-600 dark:text-violet-400'
        }`}
        title="Golpe grave / pulgar (T)"
      >
        <span className="text-xs font-mono font-black leading-3.5">●</span>
        <span className="text-[9px] font-mono opacity-75 mt-0.5">T</span>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-col items-center leading-none text-[var(--text-muted)]/50" title="Mano en el aire / silencio">
      <span className="text-sm font-mono leading-3.5">·</span>
      <span className="text-[9px] font-mono opacity-0 mt-0.5">-</span>
    </span>
  );
}

export const RhythmPatternBlock: React.FC<RhythmPatternBlockProps> = ({
  pattern,
  tempo = 96,
  timeSignature = '4/4',
  compact = false,
  className = '',
  defaultShowLegend = false
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [withMetronome, setWithMetronome] = useState(false);
  const [layerFilter, setLayerFilter] = useState<1 | 2 | 'all'>('all');
  const [activeStepIdx, setActiveStepIdx] = useState<number | null>(null);
  const [showLegend, setShowLegend] = useState(defaultShowLegend);
  const handleRef = useRef<TabPlaybackHandle | null>(null);

  useEffect(() => {
    return () => {
      handleRef.current?.stop();
      handleRef.current = null;
    };
  }, [pattern.id, pattern.rawSource]);

  const effectiveTempo = pattern.tempo ?? tempo;
  const effectiveTimeSig = pattern.timeSignature || timeSignature;
  const isPercussion = pattern.kind === 'percussion';

  const handleTogglePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isPlaying) {
      handleRef.current?.stop();
      handleRef.current = null;
      setIsPlaying(false);
      setActiveStepIdx(null);
      return;
    }

    setIsPlaying(true);
    handleRef.current = playRhythmPatternSequence(pattern, {
      tempo: effectiveTempo,
      loop: loopEnabled,
      withMetronome,
      looperLayerFilter: isPercussion ? layerFilter : 'all',
      onStepChange: (idx) => setActiveStepIdx(idx),
      onEnded: () => {
        setIsPlaying(false);
        setActiveStepIdx(null);
        handleRef.current = null;
      }
    });
  };

  const countLabels = pattern.countLabels || [];
  const totalSteps = isPercussion
    ? (pattern.lanes?.[0]?.hits.length || 0)
    : (pattern.strumSteps?.length || 0);
  const isDense = totalSteps >= 12;

  const metaSegments: string[] = [];
  if (pattern.title) metaSegments.push(pattern.title);
  metaSegments.push(isPercussion ? 'Percusión Looper' : 'Patrón rítmico');
  metaSegments.push(`${effectiveTempo} BPM · ${effectiveTimeSig}`);
  if (pattern.styleTag) metaSegments.push(pattern.styleTag);

  return (
    <div
      className={`my-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] ${
        compact ? 'px-2.5 py-2' : 'px-3.5 py-2.5'
      } max-w-full ${className}`}
    >
      {/* Header matching TabDiagramBlock */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-secondary)] font-medium min-w-0">
          {metaSegments.map((seg, idx) => (
            <React.Fragment key={`${seg}-${idx}`}>
              {idx > 0 && (
                <span aria-hidden="true" className="text-[var(--text-muted)]">
                  ·
                </span>
              )}
              <span
                className={
                  idx === 0 && pattern.title
                    ? 'text-[var(--text-primary)] font-semibold'
                    : idx === 1
                    ? isPercussion
                      ? 'text-violet-600 dark:text-violet-400 font-medium'
                      : 'text-emerald-600 dark:text-emerald-400 font-medium'
                    : ''
                }
              >
                {seg}
              </span>
            </React.Fragment>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {isPercussion && (
            <div
              className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden text-[10px] font-mono"
              role="group"
              aria-label="Filtrar capa del looper"
            >
              {(['all', 1, 2] as const).map((lv) => (
                <button
                  key={String(lv)}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isPlaying) {
                      handleRef.current?.stop();
                      setIsPlaying(false);
                      setActiveStepIdx(null);
                    }
                    setLayerFilter(lv);
                  }}
                  className={`px-2 py-1 transition-colors cursor-pointer whitespace-nowrap ${
                    layerFilter === lv
                      ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-bold'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                  title={
                    lv === 'all'
                      ? 'Reproducir todas las capas juntas'
                      : lv === 1
                      ? 'Solo Capa 1: Bombo y Caja (grabación base del looper)'
                      : 'Solo Capa 2: Cuerdas y Puente (overdub superior)'
                  }
                >
                  {lv === 'all' ? 'Todo' : `C${lv}`}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setLoopEnabled((v) => !v);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-mono border transition-colors cursor-pointer ${
              loopEnabled
                ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-bold'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
            title="Repetir en bucle para practicar con el pedal de looper"
          >
            <Repeat className="w-2.5 h-2.5" />
            <span>Bucle</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setWithMetronome((v) => !v);
            }}
            className={`px-2 py-1 rounded-md text-[10px] font-mono border transition-colors cursor-pointer ${
              withMetronome
                ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-bold'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
            title="Activar pulso de metrónomo"
          >
            Pulso
          </button>

          <button
            type="button"
            onClick={handleTogglePlay}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-mono transition-colors cursor-pointer shrink-0 ${
              isPlaying
                ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] border border-[var(--border-subtle)]'
            }`}
            title={
              isPlaying
                ? 'Detener reproducción'
                : `Escuchar ${isPercussion ? 'base de percusión' : 'patrón rítmico'} a ${effectiveTempo} BPM`
            }
          >
            {isPlaying ? (
              <Square className="w-2.5 h-2.5 fill-current" />
            ) : (
              <Volume2 className="w-3 h-3" />
            )}
            <span>{isPlaying ? 'Detener' : isPercussion ? 'Oír base' : 'Oír ritmo'}</span>
          </button>
        </div>
      </div>

      {/* Main Grid */}
      <div className="overflow-x-auto pb-1">
        {!isPercussion && pattern.strumSteps && (
          <div className="inline-block min-w-full align-middle">
            <div
              className="grid gap-1 items-center"
              style={{
                gridTemplateColumns: `auto repeat(${pattern.strumSteps.length}, minmax(${isDense ? '24px' : '34px'}, 1fr))`
              }}
            >
              {/* Ruler row */}
              <span className="text-[10px] font-mono text-[var(--text-muted)] pr-2 text-right select-none">
                Tiempo
              </span>
              {pattern.strumSteps.map((step, idx) => {
                const isBeat = isBeatNumberLabel(countLabels[idx] || step.label);
                const isActive = activeStepIdx === idx;
                return (
                  <div
                    key={`ruler-${idx}`}
                    className={`text-center text-[11px] font-mono tabular-nums py-0.5 rounded-t select-none ${
                      isActive
                        ? 'text-[var(--accent-primary)] font-black'
                        : isBeat
                        ? 'text-[var(--text-primary)] font-bold'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {countLabels[idx] || step.label}
                  </div>
                );
              })}

              {/* Accent row (only if any accents exist) */}
              {pattern.strumSteps.some((s) => s.accent) && (
                <>
                  <span className="text-[10px] font-mono text-[var(--text-muted)] pr-2 text-right select-none">
                    Acento
                  </span>
                  {pattern.strumSteps.map((step, idx) => (
                    <div
                      key={`acc-${idx}`}
                      className={`text-center text-[11px] font-mono leading-none select-none ${
                        step.accent
                          ? 'text-amber-600 dark:text-amber-400 font-black'
                          : 'text-transparent'
                      }`}
                    >
                      {step.accent ? '>' : '·'}
                    </div>
                  ))}
                </>
              )}

              {/* Strum cells */}
              <span className="text-[10px] font-mono text-[var(--text-muted)] pr-2 text-right select-none">
                Rasgueo
              </span>
              {pattern.strumSteps.map((step, idx) => {
                const isActive = activeStepIdx === idx;
                const isBeat = isBeatNumberLabel(countLabels[idx] || step.label);
                return (
                  <div
                    key={`strum-${idx}`}
                    className={`flex items-center justify-center rounded-md border py-1.5 transition-colors ${
                      step.barStart ? 'border-l-2 border-l-[var(--border-strong)]' : ''
                    } ${
                      isActive
                        ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]'
                        : step.symbol !== '-'
                        ? isBeat
                          ? 'bg-[var(--bg-surface)] border-[var(--border-strong)]'
                          : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
                        : 'bg-transparent border-dashed border-[var(--border-subtle)]/70'
                    }`}
                  >
                    {renderStrumGlyph(step, isActive)}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {isPercussion && pattern.lanes && (
          <div className="inline-block min-w-full align-middle">
            <div
              className="grid gap-1 items-center"
              style={{
                gridTemplateColumns: `auto repeat(${totalSteps}, minmax(${isDense ? '22px' : '30px'}, 1fr))`
              }}
            >
              {/* Count ruler */}
              <span className="text-[10px] font-mono text-[var(--text-muted)] pr-2 text-right select-none">
                Tiempo
              </span>
              {Array.from({ length: totalSteps }).map((_, idx) => {
                const label = countLabels[idx] || String(idx + 1);
                const isBeat = isBeatNumberLabel(label);
                const isActive = activeStepIdx === idx;
                return (
                  <div
                    key={`p-ruler-${idx}`}
                    className={`text-center text-[10.5px] font-mono tabular-nums py-0.5 select-none ${
                      isActive
                        ? 'text-[var(--accent-primary)] font-black'
                        : isBeat
                        ? 'text-[var(--text-primary)] font-bold'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {label}
                  </div>
                );
              })}

              {/* Percussion lanes */}
              {pattern.lanes.map((lane) => {
                const style = LANE_STYLE_MAP[lane.id];
                const isMutedByFilter = layerFilter !== 'all' && lane.looperLayer !== layerFilter;
                return (
                  <React.Fragment key={lane.id}>
                    <div
                      className={`pr-2 text-right select-none transition-opacity ${
                        isMutedByFilter ? 'opacity-35' : ''
                      }`}
                      title={`${lane.label} (${lane.guitarZone}): ${lane.technique}`}
                    >
                      <span className={`text-[11px] font-mono font-bold block leading-tight ${style.labelTone}`}>
                        {lane.label}
                      </span>
                      <span className="text-[9px] text-[var(--text-muted)] block leading-tight">
                        C{lane.looperLayer} · {style.zoneHint}
                      </span>
                    </div>

                    {lane.hits.map((hit, idx) => {
                      const isActive = activeStepIdx === idx;
                      const isHit = hit !== '-';
                      const strong = isStrongPercHit(hit);
                      const isBeat = isBeatNumberLabel(countLabels[idx] || '');
                      return (
                        <div
                          key={`${lane.id}-${idx}`}
                          title={`${lane.label} · ${countLabels[idx] || idx + 1}: ${describePercHit(hit)}`}
                          className={`h-7 flex items-center justify-center rounded border text-[11px] font-mono transition-colors select-none ${
                            isMutedByFilter ? 'opacity-25' : ''
                          } ${
                            isActive
                              ? isHit
                                ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-black scale-[1.03]'
                                : 'bg-[var(--accent-subtle)] border-[var(--accent-primary)]/60 text-[var(--text-muted)]'
                              : isHit
                              ? strong
                                ? style.activeCell
                                : style.softCell
                              : isBeat
                              ? 'bg-[var(--bg-surface)]/70 border-[var(--border-subtle)] text-[var(--text-muted)]/40'
                              : 'bg-transparent border-[var(--border-subtle)]/50 text-[var(--text-muted)]/30'
                          }`}
                        >
                          {isHit ? hit : '·'}
                        </div>
                      );
                    })}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Optional compact notes */}
      {pattern.notes && (
        <p className="mt-1.5 text-[11px] text-[var(--text-secondary)] italic leading-snug">
          {pattern.notes}
        </p>
      )}

      {/* Expandable technique & looper layer legend */}
      <div className="mt-2 pt-1.5 border-t border-[var(--border-subtle)]/80">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setShowLegend((v) => !v);
          }}
          className="inline-flex items-center gap-1 text-[10.5px] font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          {showLegend ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          <span>
            {showLegend
              ? 'Ocultar leyenda'
              : isPercussion
              ? 'Leyenda y capas para looper (guitarra acústica)'
              : 'Leyenda de símbolos'}
          </span>
        </button>

        {showLegend && (
          <div className="mt-2 space-y-2 text-[11px]">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
              {(isPercussion ? PERCUSSION_SYMBOL_LEGEND : STRUM_SYMBOL_LEGEND).map((entry) => (
                <div
                  key={entry.symbol}
                  className="flex items-start gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1"
                >
                  <code className="font-mono font-bold text-[var(--accent-primary)] w-4 text-center shrink-0">
                    {entry.symbol}
                  </code>
                  <div className="min-w-0 leading-tight">
                    <span className="font-semibold text-[var(--text-primary)] block">
                      {entry.name}
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)] block">
                      {entry.detail}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {isPercussion && pattern.looperLayers && pattern.looperLayers.length > 0 && (
              <div className="rounded-md border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2.5 py-1.5 space-y-1 text-[10.5px]">
                <span className="font-mono font-bold uppercase tracking-wider text-[var(--accent-primary)] block">
                  Orden sugerido de grabación en pedal de looper
                </span>
                {pattern.looperLayers.map((layer) => (
                  <p key={layer.layer} className="text-[var(--text-primary)] leading-snug">
                    <strong className="font-mono">C{layer.layer}:</strong> {layer.instructions}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
