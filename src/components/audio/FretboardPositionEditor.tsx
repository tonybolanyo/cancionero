import React, { useMemo, useState, useEffect } from 'react';
import { Sparkles, RotateCcw, SlidersHorizontal, AlertCircle } from 'lucide-react';
import type { TabColumn } from '../../lib/music/tabNotation';
import {
  type FingeringOptimizationProfile,
  type TabPlayabilityMetrics,
  computeCagedPositionOptions,
  computeTabPlayabilityMetrics,
  formatMidiNoteName,
  getNotePositionAlternatives,
  optimizeTabFingering,
  relocateSingleNotePosition
} from '../../lib/music/fretboardOptimizer';

export interface FretboardPositionEditorProps {
  columns: TabColumn[];
  originalColumns?: TabColumn[];
  openMidi: number[];
  stringNames: string[];
  keyHint?: string;
  onChangeColumns: (nextColumns: TabColumn[]) => void;
  /** Optional callback to preview a newly updated column sequence immediately. */
  onNoteRelocated?: (nextColumns: TabColumn[]) => void;
  compact?: boolean;
}

const PROFILE_OPTIONS: Array<{
  id: FingeringOptimizationProfile;
  label: string;
  hint: string;
}> = [
  {
    id: 'balanced',
    label: 'Equilibrado',
    hint: 'Combina poco desplazamiento de la mano y cambios suaves de cuerda.'
  },
  {
    id: 'min_hand_shift',
    label: 'Menor desplazamiento',
    hint: 'Mantiene la mano en el mismo rango de trastes subiendo y bajando cuerdas (1↔6).'
  },
  {
    id: 'min_string_change',
    label: 'Menor cambio de cuerda',
    hint: 'Reduce saltos entre cuerdas para frases ligadas y slides en la misma cuerda.'
  }
];

interface FlatEditableNote {
  key: string;
  columnIndex: number;
  noteIndex: number;
  stepNumber: number;
  isChordMember: boolean;
  chordSize: number;
  stringIndex: number;
  stringName: string;
  fret: number;
  midi: number;
  noteName: string;
  hasOrnament?: string;
}

export const FretboardPositionEditor: React.FC<FretboardPositionEditorProps> = ({
  columns,
  originalColumns,
  openMidi,
  stringNames,
  keyHint,
  onChangeColumns,
  onNoteRelocated,
  compact = false
}) => {
  const [profile, setProfile] = useState<FingeringOptimizationProfile>('balanced');
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [lastComparison, setLastComparison] = useState<{
    before: TabPlayabilityMetrics;
    after: TabPlayabilityMetrics;
    relocatedNotes: number;
    label: string;
  } | null>(null);
  const [selectedNoteKey, setSelectedNoteKey] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const metrics = useMemo(
    () => computeTabPlayabilityMetrics(columns, openMidi),
    [columns, openMidi]
  );

  const flatNotes = useMemo<FlatEditableNote[]>(() => {
    const out: FlatEditableNote[] = [];
    let stepNum = 0;
    for (let cIdx = 0; cIdx < columns.length; cIdx++) {
      const col = columns[cIdx];
      if (col.isBarline || col.isRest || col.notes.length === 0) continue;
      stepNum += 1;
      const pitchedCount = col.notes.filter((n) => typeof n.fret === 'number').length;
      for (let nIdx = 0; nIdx < col.notes.length; nIdx++) {
        const n = col.notes[nIdx];
        if (typeof n.fret !== 'number') continue;
        const midi = (openMidi[n.stringIndex] ?? 0) + n.fret;
        out.push({
          key: `${cIdx}:${nIdx}`,
          columnIndex: cIdx,
          noteIndex: nIdx,
          stepNumber: stepNum,
          isChordMember: pitchedCount > 1,
          chordSize: pitchedCount,
          stringIndex: n.stringIndex,
          stringName: stringNames[n.stringIndex] ?? String(n.stringIndex + 1),
          fret: n.fret,
          midi,
          noteName: formatMidiNoteName(midi),
          hasOrnament: n.ornament || n.linkToNext
        });
      }
    }
    return out;
  }, [columns, openMidi, stringNames]);

  useEffect(() => {
    if (flatNotes.length === 0) {
      setSelectedNoteKey(null);
      return;
    }
    if (!selectedNoteKey || !flatNotes.some((n) => n.key === selectedNoteKey)) {
      setSelectedNoteKey(flatNotes[0].key);
    }
  }, [flatNotes, selectedNoteKey]);

  const selectedNote = useMemo(
    () => flatNotes.find((n) => n.key === selectedNoteKey) ?? flatNotes[0] ?? null,
    [flatNotes, selectedNoteKey]
  );

  const selectedAlternatives = useMemo(() => {
    if (!selectedNote) return [];
    const col = columns[selectedNote.columnIndex];
    const alts = getNotePositionAlternatives(selectedNote.midi, openMidi, stringNames, 20, true);
    return alts.map((alt) => {
      const collides = Boolean(
        col?.notes.some(
          (other, idx) =>
            idx !== selectedNote.noteIndex &&
            typeof other.fret === 'number' &&
            other.stringIndex === alt.stringIndex
        )
      );
      return { ...alt, conflictsWithChord: collides };
    });
  }, [selectedNote, columns, openMidi, stringNames]);

  // Compute movable CAGED boxes / fret zones from originalColumns (if provided) so switching boxes is repeatable
  const baseForBoxes = originalColumns && originalColumns.length > 0 ? originalColumns : columns;
  const cagedOptions = useMemo(
    () => computeCagedPositionOptions(baseForBoxes, openMidi, keyHint, profile, 20),
    [baseForBoxes, openMidi, keyHint, profile]
  );

  const activeBox = useMemo(
    () => cagedOptions.find((b) => b.id === selectedBoxId) ?? null,
    [cagedOptions, selectedBoxId]
  );

  const isModified = useMemo(() => {
    if (!originalColumns || originalColumns.length !== columns.length) return lastComparison !== null;
    for (let i = 0; i < columns.length; i++) {
      const a = columns[i].notes;
      const b = originalColumns[i].notes;
      if (a.length !== b.length) return true;
      for (let j = 0; j < a.length; j++) {
        if (a[j].stringIndex !== b[j].stringIndex || a[j].fret !== b[j].fret) return true;
      }
    }
    return false;
  }, [columns, originalColumns, lastComparison]);

  const handleRunAutoOptimize = () => {
    setInlineError(null);
    setSelectedBoxId(null);
    const res = optimizeTabFingering(columns, openMidi, { profile, maxFret: 20 });
    onChangeColumns(res.columns);
    onNoteRelocated?.(res.columns);
    setLastComparison({
      before: res.before,
      after: res.after,
      relocatedNotes: res.relocatedNotes,
      label: PROFILE_OPTIONS.find((p) => p.id === profile)?.label ?? 'Automático'
    });
  };

  const handleApplyBox = (boxId: string) => {
    const box = cagedOptions.find((b) => b.id === boxId);
    if (!box) return;
    setInlineError(null);
    setSelectedBoxId(box.id);
    const before = computeTabPlayabilityMetrics(columns, openMidi);
    let relocatedNotes = 0;
    for (let i = 0; i < Math.min(columns.length, box.columns.length); i++) {
      const a = columns[i].notes;
      const b = box.columns[i].notes;
      for (let j = 0; j < Math.min(a.length, b.length); j++) {
        if (a[j].stringIndex !== b[j].stringIndex || a[j].fret !== b[j].fret) {
          relocatedNotes += 1;
        }
      }
    }
    onChangeColumns(box.columns);
    onNoteRelocated?.(box.columns);
    setLastComparison({
      before,
      after: box.metrics,
      relocatedNotes,
      label: box.shortLabel
    });
  };

  const handleRelocateNote = (targetStringIndex: number, targetFret: number) => {
    if (!selectedNote) return;
    setInlineError(null);
    const res = relocateSingleNotePosition(
      columns,
      openMidi,
      selectedNote.columnIndex,
      selectedNote.noteIndex,
      targetStringIndex,
      targetFret
    );
    if (res.error) {
      setInlineError(res.error);
      return;
    }
    if (res.changed) {
      setSelectedBoxId(null);
      const after = computeTabPlayabilityMetrics(res.columns, openMidi);
      setLastComparison({
        before: metrics,
        after,
        relocatedNotes: 1,
        label: `Nota ${selectedNote.noteName}`
      });
      onChangeColumns(res.columns);
      onNoteRelocated?.(res.columns);
    }
  };

  const handleReset = () => {
    if (!originalColumns) return;
    setInlineError(null);
    setSelectedBoxId(null);
    setLastComparison(null);
    onChangeColumns(originalColumns.map((c) => ({ ...c, notes: c.notes.map((n) => ({ ...n })) })));
  };

  // Fretboard SVG layout (shows frets 0..maxVisibleFret covering all passage notes + alternatives)
  const maxVisibleFret = useMemo(() => {
    let hi = Math.max(12, metrics.maxFret + 2);
    for (const alt of selectedAlternatives) {
      if (alt.fret + 1 > hi) hi = alt.fret + 1;
    }
    if (activeBox && activeBox.fretMax + 1 > hi) hi = activeBox.fretMax + 1;
    return Math.min(20, hi);
  }, [metrics.maxFret, selectedAlternatives, activeBox]);

  const passageDotSet = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of flatNotes) {
      const k = `${n.stringIndex}:${n.fret}`;
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return map;
  }, [flatNotes]);

  if (flatNotes.length === 0) {
    return (
      <div className="p-3 rounded-lg border border-dashed border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
        No hay notas afinadas en esta tablatura para optimizar posiciones.
      </div>
    );
  }

  const numStrings = openMidi.length;
  const svgPadLeft = 36;
  const svgPadRight = 14;
  const svgPadTop = 16;
  const svgPadBottom = 22;
  const fretWidth = 34;
  const stringGap = 20;
  const svgWidth = svgPadLeft + (maxVisibleFret + 1) * fretWidth + svgPadRight;
  const svgHeight = svgPadTop + (numStrings - 1) * stringGap + svgPadBottom;

  const fretCenterX = (fret: number) =>
    fret === 0 ? svgPadLeft - 14 : svgPadLeft + (fret - 0.5) * fretWidth;
  const stringY = (sIdx: number) => svgPadTop + sIdx * stringGap;

  const markerFrets = [3, 5, 7, 9, 12, 15, 17, 19].filter((f) => f <= maxVisibleFret);

  return (
    <div
      className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] ${
        compact ? 'p-3 space-y-3' : 'p-4 space-y-4'
      }`}
    >
      {/* Header + live playability metrics */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
          <span>Optimización de cuerda y posición</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-[var(--text-secondary)]">
          <span>
            Rango: <strong className="text-[var(--text-primary)]">tr. {metrics.minFret}–{metrics.maxFret}</strong>
          </span>
          <span>
            Desplaz.: <strong className="text-[var(--text-primary)]">{metrics.totalHandDisplacement} tr</strong>
          </span>
          <span>
            Camb. mano: <strong className="text-[var(--text-primary)]">{metrics.handShiftCount}</strong>
          </span>
          <span>
            Camb. cuerda: <strong className="text-[var(--text-primary)]">{metrics.stringChangeCount}</strong>
          </span>
        </div>
      </div>

      {/* Optimization profile + Auto-Optimize action */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="inline-flex flex-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 gap-0.5"
          role="radiogroup"
          aria-label="Criterio de optimización de digitación"
        >
          {PROFILE_OPTIONS.map((opt) => {
            const active = profile === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setProfile(opt.id)}
                title={opt.hint}
                className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleRunAutoOptimize}
          className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[var(--accent-primary)] text-white text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Optimizar digitación</span>
        </button>

        {originalColumns && isModified && (
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Restaurar</span>
          </button>
        )}
      </div>

      {/* Before -> After summary */}
      {lastComparison && (
        <div className="text-[11px] text-[var(--text-secondary)] border-l-2 border-[var(--accent-primary)] pl-2.5 py-0.5">
          <strong className="text-[var(--text-primary)]">{lastComparison.label}:</strong>{' '}
          {lastComparison.relocatedNotes > 0
            ? `${lastComparison.relocatedNotes} nota${lastComparison.relocatedNotes === 1 ? '' : 's'} reubicada${lastComparison.relocatedNotes === 1 ? '' : 's'}`
            : 'Ya estaba en la posición óptima'}{' '}
          · Desplaz. {lastComparison.before.totalHandDisplacement} →{' '}
          <strong className="text-[var(--text-primary)]">
            {lastComparison.after.totalHandDisplacement} tr
          </strong>{' '}
          · Camb. mano {lastComparison.before.handShiftCount} →{' '}
          <strong className="text-[var(--text-primary)]">
            {lastComparison.after.handShiftCount}
          </strong>{' '}
          · Camb. cuerda {lastComparison.before.stringChangeCount} →{' '}
          <strong className="text-[var(--text-primary)]">
            {lastComparison.after.stringChangeCount}
          </strong>
        </div>
      )}

      {/* Movable CAGED / fret box selector */}
      {cagedOptions.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-[var(--text-secondary)]">
              Posiciones fijas {keyHint ? `(CAGED en ${keyHint})` : 'por rango de trastes'}
            </span>
            <span className="text-[var(--text-muted)]">
              Mueve todo el pasaje manteniendo la mano en una caja cómoda
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {cagedOptions.map((box) => {
              const active = selectedBoxId === box.id;
              return (
                <button
                  key={box.id}
                  type="button"
                  onClick={() => handleApplyBox(box.id)}
                  title={`${box.description} (${box.coveragePct}% de notas dentro del rango)`}
                  className={`inline-flex flex-col items-start px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                    active
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-border)]'
                  }`}
                >
                  <span className="text-[11px] font-semibold leading-tight">{box.shortLabel}</span>
                  <span className="text-[10px] font-mono opacity-75 leading-tight">
                    {box.coveragePct}% · Δ{box.metrics.totalHandDisplacement}tr · {box.metrics.stringChangeCount}cc
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Note-by-note interactive selector */}
      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-medium text-[var(--text-secondary)]">
            Ajuste manual nota a nota (elige una nota para cambiar su cuerda y traste)
          </span>
          {selectedNote && (
            <span className="font-mono text-[var(--text-muted)]">
              Seleccionada: <strong className="text-[var(--text-primary)]">{selectedNote.noteName}</strong>{' '}
              ({selectedNote.stringIndex + 1}ª {selectedNote.stringName} · tr. {selectedNote.fret})
            </span>
          )}
        </div>

        {/* Scrollable clickable notes strip */}
        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {flatNotes.map((n) => {
            const isSelected = selectedNote?.key === n.key;
            return (
              <button
                key={n.key}
                type="button"
                onClick={() => {
                  setInlineError(null);
                  setSelectedNoteKey(n.key);
                }}
                className={`shrink-0 flex flex-col items-center px-2 py-1 rounded-md border text-[10px] font-mono transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-border)]'
                }`}
                title={`Paso ${n.stepNumber}${n.isChordMember ? ' (nota de acorde)' : ''}: ${n.noteName} en ${n.stringIndex + 1}ª cuerda (${n.stringName}), traste ${n.fret}`}
              >
                <span className="font-semibold leading-tight">{n.noteName}</span>
                <span className="opacity-80 leading-tight">
                  {n.stringName}:{n.fret}
                </span>
              </button>
            );
          })}
        </div>

        {/* Alternative position buttons for selected note */}
        {selectedNote && selectedAlternatives.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[var(--text-muted)] mr-1">
              Opciones para <strong>{selectedNote.noteName}</strong>:
            </span>
            {selectedAlternatives.map((alt) => {
              const isCurrent =
                alt.stringIndex === selectedNote.stringIndex && alt.fret === selectedNote.fret;
              return (
                <button
                  key={`${alt.stringIndex}-${alt.fret}`}
                  type="button"
                  disabled={alt.conflictsWithChord && !isCurrent}
                  onClick={() => handleRelocateNote(alt.stringIndex, alt.fret)}
                  title={
                    alt.conflictsWithChord && !isCurrent
                      ? 'Otra nota del mismo acorde ya ocupa esta cuerda'
                      : `Mover ${selectedNote.noteName} a la ${alt.stringNumber}ª cuerda (${alt.stringName}), traste ${alt.fret}`
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-mono transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                    isCurrent
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-semibold'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-border)]'
                  }`}
                >
                  <span>
                    {alt.stringNumber}ª ({alt.stringName}) · tr. {alt.fret}
                  </span>
                  {isCurrent && <span className="text-[10px]">actual</span>}
                </button>
              );
            })}
          </div>
        )}

        {inlineError && (
          <div className="inline-flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{inlineError}</span>
          </div>
        )}

        {/* Interactive Mini-Fretboard SVG */}
        <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
          <svg
            width={svgWidth}
            height={svgHeight}
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            role="img"
            aria-label="Diapasón interactivo de posiciones alternativas"
            className="block select-none"
          >
            {/* Shaded active CAGED / fret zone */}
            {activeBox && (
              <rect
                x={
                  activeBox.fretMin === 0
                    ? svgPadLeft - 24
                    : svgPadLeft + (activeBox.fretMin - 1) * fretWidth
                }
                y={svgPadTop - 10}
                width={
                  (activeBox.fretMax - Math.max(0, activeBox.fretMin - 1)) * fretWidth +
                  (activeBox.fretMin === 0 ? 24 : 0)
                }
                height={(numStrings - 1) * stringGap + 20}
                rx={6}
                fill="currentColor"
                className="text-amber-500/15"
              />
            )}

            {/* Nut & Fret wires */}
            <line
              x1={svgPadLeft}
              y1={svgPadTop}
              x2={svgPadLeft}
              y2={stringY(numStrings - 1)}
              stroke="currentColor"
              strokeWidth={3}
              className="text-[var(--text-primary)] opacity-60"
            />
            {Array.from({ length: maxVisibleFret }, (_, i) => i + 1).map((fret) => (
              <line
                key={`fret-${fret}`}
                x1={svgPadLeft + fret * fretWidth}
                y1={svgPadTop}
                x2={svgPadLeft + fret * fretWidth}
                y2={stringY(numStrings - 1)}
                stroke="currentColor"
                strokeWidth={1}
                className="text-[var(--text-muted)] opacity-35"
              />
            ))}

            {/* Inlay markers & fret numbers */}
            {markerFrets.map((fret) => (
              <g key={`mk-${fret}`}>
                <circle
                  cx={fretCenterX(fret)}
                  cy={svgPadTop + ((numStrings - 1) * stringGap) / 2}
                  r={fret === 12 ? 4 : 3}
                  fill="currentColor"
                  className="text-[var(--text-muted)] opacity-15"
                />
                <text
                  x={fretCenterX(fret)}
                  y={svgHeight - 5}
                  textAnchor="middle"
                  fontSize={9}
                  fill="currentColor"
                  className="font-mono text-[var(--text-muted)] opacity-75"
                >
                  {fret}
                </text>
              </g>
            ))}

            {/* Guitar strings (1=high e on top, 6=low E on bottom) */}
            {stringNames.slice(0, numStrings).map((name, sIdx) => (
              <g key={`str-${sIdx}`}>
                <text
                  x={8}
                  y={stringY(sIdx) + 3.5}
                  fontSize={10}
                  fontWeight={600}
                  fill="currentColor"
                  className="font-mono text-[var(--text-secondary)]"
                >
                  {name}
                </text>
                <line
                  x1={svgPadLeft}
                  y1={stringY(sIdx)}
                  x2={svgPadLeft + maxVisibleFret * fretWidth}
                  y2={stringY(sIdx)}
                  stroke="currentColor"
                  strokeWidth={0.8 + sIdx * 0.28}
                  className="text-[var(--text-secondary)] opacity-45"
                />
              </g>
            ))}

            {/* Other notes in passage (context dots) */}
            {Array.from(passageDotSet.keys()).map((key) => {
              const [sStr, fStr] = key.split(':');
              const sIdx = Number(sStr);
              const fret = Number(fStr);
              if (fret > maxVisibleFret) return null;
              const isSelected =
                selectedNote?.stringIndex === sIdx && selectedNote?.fret === fret;
              if (isSelected) return null;
              return (
                <circle
                  key={`ctx-${key}`}
                  cx={fretCenterX(fret)}
                  cy={stringY(sIdx)}
                  r={4.5}
                  fill="currentColor"
                  className="text-[var(--text-secondary)] opacity-25"
                />
              );
            })}

            {/* Clickable alternative positions for the currently selected note */}
            {selectedNote &&
              selectedAlternatives.map((alt) => {
                if (alt.fret > maxVisibleFret) return null;
                const isCurrent =
                  alt.stringIndex === selectedNote.stringIndex && alt.fret === selectedNote.fret;
                const cx = fretCenterX(alt.fret);
                const cy = stringY(alt.stringIndex);

                if (isCurrent) {
                  return (
                    <g key={`cur-${alt.stringIndex}-${alt.fret}`}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={8.5}
                        fill="var(--accent-primary)"
                        stroke="var(--bg-surface)"
                        strokeWidth={1.5}
                      />
                      <text
                        x={cx}
                        y={cy + 3.2}
                        textAnchor="middle"
                        fontSize={9}
                        fontWeight={700}
                        fill="#ffffff"
                        className="font-mono"
                      >
                        {alt.fret}
                      </text>
                    </g>
                  );
                }

                return (
                  <g
                    key={`alt-${alt.stringIndex}-${alt.fret}`}
                    onClick={() => {
                      if (!alt.conflictsWithChord) {
                        handleRelocateNote(alt.stringIndex, alt.fret);
                      }
                    }}
                    className={alt.conflictsWithChord ? 'cursor-not-allowed' : 'cursor-pointer'}
                  >
                    <title>
                      {alt.conflictsWithChord
                        ? `Ocupada por otra nota del acorde`
                        : `Mover ${selectedNote.noteName} a ${alt.stringNumber}ª (${alt.stringName}) tr. ${alt.fret}`}
                    </title>
                    <circle
                      cx={cx}
                      cy={cy}
                      r={7.5}
                      fill="var(--bg-surface)"
                      stroke="var(--accent-primary)"
                      strokeWidth={1.5}
                      strokeDasharray={alt.conflictsWithChord ? '2 2' : undefined}
                      opacity={alt.conflictsWithChord ? 0.35 : 0.95}
                    />
                    <text
                      x={cx}
                      y={cy + 3}
                      textAnchor="middle"
                      fontSize={8.5}
                      fontWeight={600}
                      fill="var(--accent-primary)"
                      opacity={alt.conflictsWithChord ? 0.45 : 1}
                      className="font-mono"
                    >
                      {alt.fret}
                    </text>
                  </g>
                );
              })}
          </svg>
        </div>
      </div>
    </div>
  );
};
