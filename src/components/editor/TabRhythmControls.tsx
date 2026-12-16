import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Clock,
  Hand,
  PauseCircle,
  Plus,
  Sparkles,
  Timer,
  Trash2,
  Volume2
} from 'lucide-react';
import {
  RHYTHM_DURATION_PRESETS,
  TabColumn,
  applyAutoBarlinesToColumns,
  describeDurationBeats,
  parseBeatsPerMeasureFromTimeSig
} from '../../lib/music/tabNotation';
import { RhythmQuantizeGrid } from '../../lib/music/guitarTabTranscriber';
import { playMetronomeClick } from '../../lib/audio/chordSynth';

export const TIME_SIGNATURE_OPTIONS = ['4/4', '3/4', '2/4', '6/8', '12/8'];

export interface TabRhythmControlsProps {
  columns: TabColumn[];
  onChangeColumns: (nextColumns: TabColumn[]) => void;
  stringNames: string[];
  tempo: number;
  onTempoChange: (tempo: number) => void;
  timeSignature: string;
  onTimeSignatureChange: (ts: string) => void;
  explicitRhythmMeta: boolean;
  onExplicitRhythmMetaChange: (explicit: boolean) => void;
  quantizeGrid?: RhythmQuantizeGrid;
  onQuantizeGridChange?: (grid: RhythmQuantizeGrid) => void;
  onDetectTempoFromAudio?: () => void;
  canDetectTempoFromAudio?: boolean;
  onStartFragmentAudio?: () => void;
  onStopFragmentAudio?: () => void;
  hasFragmentAudio?: boolean;
}

function snapBeats(rawBeats: number, grid: RhythmQuantizeGrid): number {
  const safe = Math.max(0.2, Math.min(4, Number.isFinite(rawBeats) ? rawBeats : 0.5));
  if (grid === 'eighth') return Math.max(0.5, Math.min(4, Math.round(safe * 2) / 2));
  if (grid === 'sixteenth') return Math.max(0.25, Math.min(4, Math.round(safe * 4) / 4));
  if (grid === 'triplet') {
    return Number(Math.max(0.33, Math.min(4, Math.round(safe * 3) / 3)).toFixed(2));
  }
  const canonical = [0.25, 0.33, 0.5, 0.75, 1, 1.5, 2, 3, 4];
  for (const c of canonical) {
    if (Math.abs(safe - c) <= Math.max(0.05, c * 0.14)) return c;
  }
  return Number(Math.max(0.25, Math.min(4, Math.round(safe * 4) / 4)).toFixed(2));
}

export const TabRhythmControls: React.FC<TabRhythmControlsProps> = ({
  columns,
  onChangeColumns,
  stringNames,
  tempo,
  onTempoChange,
  timeSignature,
  onTimeSignatureChange,
  explicitRhythmMeta,
  onExplicitRhythmMetaChange,
  quantizeGrid = 'sixteenth',
  onQuantizeGridChange,
  onDetectTempoFromAudio,
  canDetectTempoFromAudio = false,
  onStartFragmentAudio,
  onStopFragmentAudio,
  hasFragmentAudio = false
}) => {
  const [selectedColIdx, setSelectedColIdx] = useState<number | null>(null);
  const [isTapRhythmActive, setIsTapRhythmActive] = useState(false);
  const [tapStepPos, setTapStepPos] = useState(0);
  const [tapWithMetronome, setTapWithMetronome] = useState(true);
  const [tapWithAudio, setTapWithAudio] = useState(false);

  const tapTempoStampsRef = useRef<number[]>([]);
  const tapRhythmTimesRef = useRef<number[]>([]);
  const metronomeTimerRef = useRef<number | null>(null);
  const tapRhythmColsSnapshotRef = useRef<TabColumn[]>([]);

  // Indices of playable note/chord columns (skipping barlines & existing rests)
  const playableNoteIndices = useMemo(() => {
    const out: number[] = [];
    columns.forEach((col, idx) => {
      if (!col.isBarline && !col.isRest && col.notes.length > 0) {
        out.push(idx);
      }
    });
    return out;
  }, [columns]);

  // Keep selected index within bounds
  useEffect(() => {
    if (selectedColIdx !== null && selectedColIdx >= columns.length) {
      setSelectedColIdx(columns.length > 0 ? columns.length - 1 : null);
    }
  }, [columns.length, selectedColIdx]);

  // Stop metronome interval on unmount or stop
  const stopTapRhythmLoop = () => {
    if (metronomeTimerRef.current !== null) {
      window.clearInterval(metronomeTimerRef.current);
      metronomeTimerRef.current = null;
    }
    onStopFragmentAudio?.();
  };

  useEffect(() => {
    return () => stopTapRhythmLoop();
  }, []);

  const handleTapTempo = () => {
    const now = performance.now();
    playMetronomeClick(false);
    const prev = tapTempoStampsRef.current;
    if (prev.length > 0 && now - prev[prev.length - 1] > 2100) {
      tapTempoStampsRef.current = [now];
      return;
    }
    const next = [...prev, now].slice(-6);
    tapTempoStampsRef.current = next;
    if (next.length >= 2) {
      const diffs: number[] = [];
      for (let i = 1; i < next.length; i++) {
        diffs.push(next[i] - next[i - 1]);
      }
      const avgMs = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      if (avgMs > 220 && avgMs < 1550) {
        const bpm = Math.max(40, Math.min(240, Math.round(60000 / avgMs)));
        onTempoChange(bpm);
      }
    }
  };

  const handleSetColumnDuration = (colIdx: number, beats: number) => {
    const next = columns.map((c, idx) =>
      idx === colIdx ? { ...c, durationBeats: beats } : c
    );
    onChangeColumns(next);
  };

  const handleInsertRestAfter = (colIdx: number) => {
    const next = [...columns];
    next.splice(colIdx + 1, 0, {
      isRest: true,
      notes: [],
      durationBeats: 0.5
    });
    onChangeColumns(next);
    setSelectedColIdx(colIdx + 1);
  };

  const handleInsertBarlineAfter = (colIdx: number) => {
    if (columns[colIdx]?.isBarline || columns[colIdx + 1]?.isBarline) return;
    const next = [...columns];
    next.splice(colIdx + 1, 0, {
      isBarline: true,
      notes: [],
      durationBeats: 0
    });
    onChangeColumns(next);
    setSelectedColIdx(colIdx + 1);
  };

  const handleDeleteColumn = (colIdx: number) => {
    const next = columns.filter((_, idx) => idx !== colIdx);
    onChangeColumns(next);
    setSelectedColIdx(next.length > 0 ? Math.min(colIdx, next.length - 1) : null);
  };

  const handleApplyAutoBarlines = () => {
    const rebuilt = applyAutoBarlinesToColumns(columns, timeSignature);
    onChangeColumns(rebuilt);
    setSelectedColIdx(null);
  };

  const handleQuantizeExisting = (targetGrid: RhythmQuantizeGrid) => {
    onQuantizeGridChange?.(targetGrid);
    const quantized = columns.map((col) => {
      if (col.isBarline) return col;
      return {
        ...col,
        durationBeats: snapBeats(col.durationBeats || 0.5, targetGrid)
      };
    });
    onChangeColumns(applyAutoBarlinesToColumns(quantized, timeSignature));
  };

  // Start / Finish Tap-Rhythm mode
  const startTapRhythm = () => {
    if (playableNoteIndices.length === 0) return;
    tapRhythmColsSnapshotRef.current = columns.map((c) => ({
      ...c,
      notes: c.notes.map((n) => ({ ...n }))
    }));
    tapRhythmTimesRef.current = [];
    setTapStepPos(0);
    setIsTapRhythmActive(true);
    setSelectedColIdx(playableNoteIndices[0]);

    if (tapWithAudio && hasFragmentAudio) {
      onStartFragmentAudio?.();
    }

    if (tapWithMetronome) {
      const quarterBeatsPerBar = parseBeatsPerMeasureFromTimeSig(timeSignature);
      const isCompound = timeSignature.endsWith('/8') && parseInt(timeSignature, 10) % 3 === 0;
      const pulseQuarterBeats = isCompound ? 1.5 : 1;
      const pulsesPerBar = isCompound
        ? Math.max(2, Math.round(parseInt(timeSignature, 10) / 3))
        : Math.max(1, Math.round(quarterBeatsPerBar));
      const intervalMs = Math.max(180, (60 / Math.max(40, tempo)) * pulseQuarterBeats * 1000);
      let beatNum = 0;
      playMetronomeClick(true);
      beatNum = 1;
      metronomeTimerRef.current = window.setInterval(() => {
        playMetronomeClick(beatNum % pulsesPerBar === 0);
        beatNum++;
      }, intervalMs);
    }
  };

  const finishTapRhythm = (commitFinalTap: boolean) => {
    stopTapRhythmLoop();
    const times = [...tapRhythmTimesRef.current];
    if (commitFinalTap && times.length > 0 && times.length <= playableNoteIndices.length) {
      times.push(performance.now());
    }
    setIsTapRhythmActive(false);

    if (times.length < 2) return;

    const gridForTap: RhythmQuantizeGrid =
      quantizeGrid === 'free' ? 'sixteenth' : quantizeGrid;
    const baseCols = tapRhythmColsSnapshotRef.current
      .filter((c) => !c.isBarline && !c.isRest && c.notes.length > 0)
      .map((c) => ({ ...c, notes: c.notes.map((n) => ({ ...n })) }));

    for (let k = 0; k < Math.min(baseCols.length, times.length - 1); k++) {
      const dtSec = Math.max(0.06, (times[k + 1] - times[k]) / 1000);
      const rawBeats = (dtSec * tempo) / 60;
      baseCols[k].durationBeats = snapBeats(rawBeats, gridForTap);
    }

    onChangeColumns(applyAutoBarlinesToColumns(baseCols, timeSignature));
    onExplicitRhythmMetaChange(true);
    setSelectedColIdx(null);
  };

  const handleRecordRhythmTap = () => {
    if (!isTapRhythmActive) return;
    const now = performance.now();
    const times = tapRhythmTimesRef.current;

    if (times.length >= playableNoteIndices.length) {
      finishTapRhythm(true);
      return;
    }

    times.push(now);
    const nextPos = times.length;
    setTapStepPos(nextPos);

    if (nextPos < playableNoteIndices.length) {
      setSelectedColIdx(playableNoteIndices[nextPos]);
    } else {
      // Wait for user to either tap one final release or click Finalizar, updating last note preview
      setSelectedColIdx(playableNoteIndices[playableNoteIndices.length - 1]);
    }

    // Live-update durations so user sees SVG spacing update on the fly
    if (times.length >= 2) {
      const gridForTap: RhythmQuantizeGrid =
        quantizeGrid === 'free' ? 'sixteenth' : quantizeGrid;
      const k = times.length - 2;
      const colIdx = playableNoteIndices[k];
      if (colIdx !== undefined && columns[colIdx]) {
        const dtSec = Math.max(0.06, (times[k + 1] - times[k]) / 1000);
        const snapped = snapBeats((dtSec * tempo) / 60, gridForTap);
        const nextCols = columns.map((c, idx) =>
          idx === colIdx ? { ...c, durationBeats: snapped } : c
        );
        onChangeColumns(nextCols);
      }
    }
  };

  // Spacebar shortcut while Tap-Rhythm is armed
  useEffect(() => {
    if (!isTapRhythmActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleRecordRhythmTap();
      } else if (e.code === 'Enter') {
        e.preventDefault();
        finishTapRhythm(true);
      } else if (e.code === 'Escape') {
        e.preventDefault();
        stopTapRhythmLoop();
        setIsTapRhythmActive(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const formatColChipLabel = (col: TabColumn): string => {
    if (col.isBarline) return '|';
    if (col.isRest || col.notes.length === 0) return 'Sil.';
    if (col.notes.length === 1) {
      const n = col.notes[0];
      const sLabel = stringNames[n.stringIndex] || String(n.stringIndex + 1);
      return `${sLabel}:${n.fret}`;
    }
    return `${col.notes.length}c`;
  };

  const selectedCol =
    selectedColIdx !== null && columns[selectedColIdx] ? columns[selectedColIdx] : null;
  const totalBeats = useMemo(
    () =>
      columns
        .filter((c) => !c.isBarline)
        .reduce((acc, c) => acc + (c.durationBeats || 0.5), 0),
    [columns]
  );

  return (
    <div className="p-3 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
      {/* Row 1: Tempo, Compás, Auto-detect, Save-Meta, Auto-barlines */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>Tiempos, Tempo y Compás</span>
          </span>

          <div className="inline-flex items-center gap-1 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-md px-2 py-0.5">
            <label htmlFor="tab-tempo-input" className="text-[10px] text-[var(--text-muted)]">
              BPM
            </label>
            <input
              id="tab-tempo-input"
              type="number"
              min={40}
              max={240}
              value={tempo}
              onChange={(e) => {
                const v = Math.max(40, Math.min(240, parseInt(e.target.value, 10) || 96));
                onTempoChange(v);
              }}
              className="w-12 bg-transparent font-mono text-xs font-bold text-[var(--text-primary)] text-center focus:outline-none tabular-nums"
            />
          </div>

          <button
            type="button"
            onClick={handleTapTempo}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] cursor-pointer transition-colors"
            title="Pulsa varias veces al ritmo de la canción para fijar el BPM"
          >
            <Hand className="w-3 h-3" />
            <span>Tap BPM</span>
          </button>

          {canDetectTempoFromAudio && onDetectTempoFromAudio && (
            <button
              type="button"
              onClick={onDetectTempoFromAudio}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] cursor-pointer transition-colors"
              title="Estimar BPM automáticamente a partir de los ataques del fragmento de audio"
            >
              <Sparkles className="w-3 h-3" />
              <span>Detectar BPM</span>
            </button>
          )}

          <select
            value={timeSignature}
            onChange={(e) => onTimeSignatureChange(e.target.value)}
            aria-label="Compás de la frase"
            className="px-2 py-1 rounded-md text-xs font-mono bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer"
          >
            {TIME_SIGNATURE_OPTIONS.map((ts) => (
              <option key={ts} value={ts}>
                {ts}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer"
            title="Guarda @BPM y compás en el texto del punteo para respetarlos al oírlo incluso si difieren del tempo global"
          >
            <input
              type="checkbox"
              checked={explicitRhythmMeta}
              onChange={(e) => onExplicitRhythmMetaChange(e.target.checked)}
              className="accent-[var(--accent-primary)]"
            />
            <span>Fijar BPM/compás en punteo</span>
          </label>

          <button
            type="button"
            onClick={handleApplyAutoBarlines}
            disabled={playableNoteIndices.length === 0}
            className="px-2 py-1 rounded-md text-[11px] font-mono bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] cursor-pointer disabled:opacity-40"
            title={`Recalcular barras de compás | según las duraciones (${timeSignature})`}
          >
            | Auto-compases
          </button>
        </div>
      </div>

      {/* Row 2: Quantize + Live Tap-Rhythm Recorder */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[var(--text-muted)] font-medium">Cuadrícula:</span>
          {(
            [
              { id: 'free', label: 'Libre' },
              { id: 'eighth', label: 'Corcheas (1/8)' },
              { id: 'sixteenth', label: 'Semicorcheas (1/16)' },
              { id: 'triplet', label: 'Tresillos' }
            ] as const
          ).map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => handleQuantizeExisting(q.id)}
              className={`px-2 py-0.5 rounded text-[10px] font-medium border cursor-pointer transition-colors ${
                quantizeGrid === q.id
                  ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-bold'
                  : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {q.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isTapRhythmActive ? (
            <button
              type="button"
              disabled={playableNoteIndices.length === 0}
              onClick={startTapRhythm}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold bg-[var(--bg-surface)] border border-[var(--accent-border)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] cursor-pointer disabled:opacity-40 transition-colors"
              title="Marca el ritmo real de cada nota pulsando la barra espaciadora o haciendo clic al vuelo"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Marcar tiempos al vuelo</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleRecordRhythmTap}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-bold bg-[var(--accent-primary)] text-[var(--accent-text)] cursor-pointer animate-pulse"
              >
                <Hand className="w-3.5 h-3.5" />
                <span>
                  {tapStepPos < playableNoteIndices.length
                    ? `Marcar nota ${tapStepPos + 1}/${playableNoteIndices.length} (Espacio)`
                    : 'Cerrar última nota (Espacio)'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => finishTapRhythm(tapStepPos >= playableNoteIndices.length)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-600 text-white cursor-pointer"
              >
                <Check className="w-3 h-3" />
                <span>Aplicar</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  stopTapRhythmLoop();
                  setIsTapRhythmActive(false);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] cursor-pointer"
              >
                <PauseCircle className="w-3 h-3" />
                <span>Cancelar</span>
              </button>
            </div>
          )}

          {!isTapRhythmActive && (
            <div className="flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tapWithMetronome}
                  onChange={(e) => setTapWithMetronome(e.target.checked)}
                  className="accent-[var(--accent-primary)]"
                />
                <Timer className="w-3 h-3" />
                <span>Pulso guía</span>
              </label>

              {hasFragmentAudio && onStartFragmentAudio && (
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tapWithAudio}
                    onChange={(e) => setTapWithAudio(e.target.checked)}
                    className="accent-[var(--accent-primary)]"
                  />
                  <Volume2 className="w-3 h-3" />
                  <span>Oír corte</span>
                </label>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Row 3: Interactive Step Timeline Chips */}
      {columns.length > 0 && (
        <div className="space-y-2 pt-1.5 border-t border-[var(--border-subtle)]">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>
              Haz clic en cualquier paso para ajustar su figura, añadir silencio o dividir compás:
            </span>
            <span className="font-mono tabular-nums">
              Total: {Number(totalBeats.toFixed(2))} tiempos
            </span>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-1">
            {columns.map((col, idx) => {
              const isSelected = selectedColIdx === idx;
              const isCurrentTapTarget =
                isTapRhythmActive && playableNoteIndices[tapStepPos] === idx;
              const desc = describeDurationBeats(col.durationBeats || 0.5);

              if (col.isBarline) {
                return (
                  <button
                    key={`step-${idx}`}
                    type="button"
                    onClick={() => setSelectedColIdx(isSelected ? null : idx)}
                    className={`px-1.5 py-1.5 rounded border text-xs font-mono font-bold shrink-0 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)]'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:border-[var(--accent-border)]'
                    }`}
                    title="Barra de compás (clic para eliminar)"
                  >
                    |
                  </button>
                );
              }

              return (
                <button
                  key={`step-${idx}`}
                  type="button"
                  onClick={() => setSelectedColIdx(isSelected ? null : idx)}
                  className={`px-2 py-1 rounded-md border text-center shrink-0 cursor-pointer transition-colors ${
                    isCurrentTapTarget
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] ring-2 ring-[var(--accent-border)]'
                      : isSelected
                      ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] text-[var(--text-primary)]'
                      : col.isRest
                      ? 'bg-[var(--bg-canvas)] border-dashed border-[var(--border-strong)] text-[var(--text-muted)] hover:border-[var(--accent-border)]'
                      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-border)]'
                  }`}
                  title={`${formatColChipLabel(col)} — ${desc.name}`}
                >
                  <div className="font-mono text-[11px] font-bold leading-tight">
                    {formatColChipLabel(col)}
                  </div>
                  <div className="text-[10px] font-mono opacity-80 leading-tight mt-0.5 tabular-nums">
                    {desc.glyph} {desc.shortLabel}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Inline Duration & Rest Palette for selected step */}
          {selectedCol && selectedColIdx !== null && (
            <div className="p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--accent-border)] flex flex-wrap items-center justify-between gap-2">
              {selectedCol.isBarline ? (
                <div className="flex items-center justify-between w-full gap-2 text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">
                    Barra separadora de compás seleccionada
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteColumn(selectedColIdx)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-[11px] font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Quitar barra</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] font-semibold text-[var(--text-secondary)] mr-1">
                      Duración ({formatColChipLabel(selectedCol)}):
                    </span>
                    {RHYTHM_DURATION_PRESETS.map((preset) => {
                      const active =
                        Math.abs((selectedCol.durationBeats || 0.5) - preset.beats) < 0.03;
                      return (
                        <button
                          key={preset.token}
                          type="button"
                          onClick={() => handleSetColumnDuration(selectedColIdx, preset.beats)}
                          className={`px-2 py-1 rounded text-[11px] font-mono border cursor-pointer transition-colors ${
                            active
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-bold'
                              : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-border)]'
                          }`}
                          title={preset.name}
                        >
                          {preset.glyph} {preset.shortLabel}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleInsertRestAfter(selectedColIdx)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)] cursor-pointer"
                      title="Insertar un silencio rítmico justo después de este paso"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Silencio</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleInsertBarlineAfter(selectedColIdx)}
                      className="px-2 py-1 rounded text-[11px] font-mono bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)] cursor-pointer"
                      title="Insertar barra de compás después de este paso"
                    >
                      | Compás
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteColumn(selectedColIdx)}
                      className="p-1 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                      title="Eliminar este paso"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
