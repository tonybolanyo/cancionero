import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Pencil,
  Trash2,
  Undo2,
  Volume2,
  X
} from 'lucide-react';
import {
  ChordSelection,
  countTotalEditableChords,
  deleteChordAt,
  EditableLyricLine,
  moveChordBySyllables,
  moveChordToAdjacentLine,
  moveChordToSyllable,
  parseEditableLyricLines,
  PositionedChord,
  renameChordAt
} from '../../lib/lyrics/chordPositionEditor';
import { playChordPreview } from '../../lib/audio/chordSynth';

export interface ChordSyllableMoverProps {
  lyrics: string;
  onLyricsChange: (nextLyrics: string) => void;
  tuning?: string;
}

export const ChordSyllableMover: React.FC<ChordSyllableMoverProps> = ({
  lyrics,
  onLyricsChange,
  tuning
}) => {
  const [selection, setSelection] = useState<ChordSelection | null>(null);
  const [undoStack, setUndoStack] = useState<Array<{ lyrics: string; selection: ChordSelection | null }>>([]);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');

  const parsedLines = useMemo(() => parseEditableLyricLines(lyrics), [lyrics]);
  const totalChords = useMemo(() => countTotalEditableChords(parsedLines), [parsedLines]);

  const selectedLine: EditableLyricLine | null = selection ? parsedLines[selection.lineIndex] ?? null : null;
  const selectedChord: PositionedChord | null =
    selectedLine && selection
      ? selectedLine.chords.find((c) => c.occurrenceIndex === selection.occurrenceIndex) ?? null
      : null;

  const commitEdit = (nextLyrics: string, nextSelection: ChordSelection | null) => {
    if (nextLyrics === lyrics) {
      setSelection(nextSelection);
      return;
    }
    setUndoStack((prev) => [...prev.slice(-29), { lyrics, selection }]);
    onLyricsChange(nextLyrics);
    setSelection(nextSelection);
  };

  const handleSelectChord = (lineIndex: number, chord: PositionedChord) => {
    if (
      selection &&
      selection.lineIndex === lineIndex &&
      selection.occurrenceIndex === chord.occurrenceIndex
    ) {
      setSelection(null);
      setIsRenaming(false);
      return;
    }
    setSelection({ lineIndex, occurrenceIndex: chord.occurrenceIndex });
    setIsRenaming(false);
    setRenameDraft(chord.chord);
  };

  const handleTapSyllable = (lineIndex: number, anchorIndex: number) => {
    if (!selection || !selectedChord) return;
    if (selection.lineIndex !== lineIndex) return;
    const res = moveChordToSyllable(lyrics, selection.lineIndex, selection.occurrenceIndex, anchorIndex);
    commitEdit(res.lyrics, res.selection);
  };

  const handleNudge = (delta: -1 | 1) => {
    if (!selection) return;
    const res = moveChordBySyllables(lyrics, selection.lineIndex, selection.occurrenceIndex, delta);
    commitEdit(res.lyrics, res.selection);
  };

  const handleMoveLine = (direction: -1 | 1) => {
    if (!selection) return;
    const res = moveChordToAdjacentLine(lyrics, selection.lineIndex, selection.occurrenceIndex, direction);
    commitEdit(res.lyrics, res.selection);
  };

  const handleDelete = () => {
    if (!selection) return;
    const res = deleteChordAt(lyrics, selection.lineIndex, selection.occurrenceIndex);
    setIsRenaming(false);
    commitEdit(res.lyrics, res.selection);
  };

  const handleSubmitRename = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selection) return;
    const clean = renameDraft.trim();
    if (!clean) return;
    const res = renameChordAt(lyrics, selection.lineIndex, selection.occurrenceIndex, clean);
    setIsRenaming(false);
    commitEdit(res.lyrics, res.selection);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    onLyricsChange(prev.lyrics);
    setSelection(prev.selection);
    setIsRenaming(false);
  };

  const hasPrevLyricLine = useMemo(() => {
    if (!selection) return false;
    for (let i = selection.lineIndex - 1; i >= 0; i--) {
      if (parsedLines[i].kind === 'lyric') return true;
    }
    return false;
  }, [parsedLines, selection]);

  const hasNextLyricLine = useMemo(() => {
    if (!selection) return false;
    for (let i = selection.lineIndex + 1; i < parsedLines.length; i++) {
      if (parsedLines[i].kind === 'lyric') return true;
    }
    return false;
  }, [parsedLines, selection]);

  return (
    <div className="flex flex-col h-full bg-[var(--bg-surface)]">
      {/* Compact helper strip */}
      <div className="px-3 sm:px-4 py-2 bg-[var(--bg-surface-subtle)]/60 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-[var(--text-secondary)] leading-snug">
          {selectedChord ? (
            <>
              <strong className="font-mono text-[var(--accent-primary)]">[{selectedChord.chord}]</strong>{' '}
              seleccionado ·{' '}
              {selectedLine?.kind === 'lyric'
                ? 'toca la sílaba destino o usa las flechas'
                : 'usa ← / → para reordenar o pulsa eliminar'}
            </>
          ) : (
            'Toca cualquier acorde para moverlo a otra sílaba, cambiarlo o borrarlo.'
          )}
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-[11px] text-[var(--text-muted)]">
            {totalChords} {totalChords === 1 ? 'acorde' : 'acordes'}
          </span>
          {undoStack.length > 0 && (
            <button
              type="button"
              onClick={handleUndo}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-semibold cursor-pointer active:scale-95 transition-transform"
              title="Deshacer último movimiento de acorde"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>Deshacer</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable syllable & chord canvas */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-4 space-y-2.5 pb-28 max-h-[620px]">
        {totalChords === 0 ? (
          <div className="py-10 text-center text-sm text-[var(--text-muted)]">
            No hay acordes en la letra todavía. Insértalos primero o cambia a la vista de texto.
          </div>
        ) : (
          parsedLines.map((line) => {
            if (line.kind === 'blank') {
              return <div key={`blank-${line.lineIndex}`} className="h-2.5" />;
            }

            if (line.kind === 'header') {
              return (
                <div
                  key={`head-${line.lineIndex}`}
                  className="pt-3 pb-1 border-b border-[var(--border-subtle)] text-xs font-mono font-bold uppercase tracking-wider text-[var(--accent-primary)]"
                >
                  {line.raw.replace(/^#+\s*/, '')}
                </div>
              );
            }

            if (line.kind === 'tab' || line.kind === 'cue') {
              return (
                <div
                  key={`cue-${line.lineIndex}`}
                  className="text-[11px] font-mono text-[var(--text-muted)] italic truncate py-0.5"
                >
                  {line.raw}
                </div>
              );
            }

            if (line.kind === 'chord-only') {
              return (
                <div
                  key={`chords-${line.lineIndex}`}
                  className="flex flex-wrap items-center gap-2 py-1.5"
                >
                  {line.chords.map((ch) => {
                    const isSelected =
                      selection?.lineIndex === line.lineIndex &&
                      selection?.occurrenceIndex === ch.occurrenceIndex;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => handleSelectChord(line.lineIndex, ch)}
                        className={`min-h-[40px] px-3 py-1.5 rounded-lg font-mono text-sm font-bold border transition-all cursor-pointer active:scale-95 ${
                          isSelected
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/40 shadow-sm'
                            : 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] border-[var(--accent-border)] hover:border-[var(--accent-primary)]'
                        }`}
                      >
                        {ch.chord}
                      </button>
                    );
                  })}
                </div>
              );
            }

            // Sung lyric line with tappable syllables and floating chord chips
            const isActiveTargetLine = Boolean(selection && selection.lineIndex === line.lineIndex && selectedChord);
            const trailingChords = line.chords.filter((c) => c.anchorIndex >= line.syllables.length);
            const hasChordsOnLine = line.chords.length > 0;

            return (
              <div
                key={`lyric-${line.lineIndex}`}
                className={`rounded-xl px-2 py-2 transition-colors ${
                  isActiveTargetLine
                    ? 'bg-[var(--accent-subtle)]/35 border border-[var(--accent-border)]'
                    : hasChordsOnLine
                    ? 'bg-[var(--bg-surface-subtle)]/30 border border-transparent'
                    : 'border border-transparent'
                }`}
              >
                <div className="flex flex-wrap items-end gap-y-2.5">
                  {line.syllables.map((syl, sylIdx) => {
                    const attached = line.chords.filter((c) => c.anchorIndex === sylIdx);
                    const hasPrevWordGap =
                      sylIdx > 0 && /\s/.test(syl.precedingGap);
                    const leadingPunct =
                      sylIdx === 0
                        ? syl.precedingGap.trimStart()
                        : syl.precedingGap.replace(/^\s+/, '');
                    const wordEndPunct =
                      sylIdx === line.syllables.length - 1
                        ? syl.trailingSuffix.trimEnd()
                        : '';

                    return (
                      <div
                        key={`syl-${line.lineIndex}-${sylIdx}`}
                        className={`inline-flex flex-col items-start justify-end ${
                          hasPrevWordGap ? 'ml-2.5' : 'ml-0.5'
                        }`}
                      >
                        {/* Floating chord badges attached to this syllable */}
                        <div className="min-h-[28px] flex items-center gap-1 mb-0.5">
                          {attached.map((ch) => {
                            const isSelected =
                              selection?.lineIndex === line.lineIndex &&
                              selection?.occurrenceIndex === ch.occurrenceIndex;
                            return (
                              <button
                                key={ch.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectChord(line.lineIndex, ch);
                                }}
                                aria-label={`Seleccionar acorde ${ch.chord}`}
                                className={`min-h-[30px] px-2 py-0.5 rounded-md font-mono text-xs font-bold border transition-all cursor-pointer active:scale-95 whitespace-nowrap ${
                                  isSelected
                                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/45 shadow-sm scale-105'
                                    : 'bg-[var(--bg-surface)] text-[var(--accent-primary)] border-[var(--accent-border)] shadow-2xs hover:border-[var(--accent-primary)]'
                                }`}
                              >
                                {ch.chord}
                              </button>
                            );
                          })}
                        </div>

                        {/* Tappable syllable chip */}
                        <button
                          type="button"
                          onClick={() => handleTapSyllable(line.lineIndex, sylIdx)}
                          disabled={!isActiveTargetLine}
                          aria-label={`Mover acorde a sílaba ${syl.text}`}
                          className={`min-h-[38px] px-1.5 py-1 rounded-lg text-[15px] leading-tight transition-all ${
                            isActiveTargetLine
                              ? 'cursor-pointer border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-primary)] hover:bg-[var(--accent-subtle)] active:scale-95 text-[var(--text-primary)]'
                              : attached.length > 0
                              ? 'border border-[var(--accent-border)]/70 bg-[var(--bg-surface)] text-[var(--text-primary)] cursor-default'
                              : 'border border-transparent text-[var(--text-primary)] cursor-default'
                          } ${syl.isStressed ? 'font-semibold' : 'font-normal'}`}
                        >
                          {leadingPunct && (
                            <span className="text-[var(--text-muted)] font-normal">{leadingPunct}</span>
                          )}
                          <span>{syl.text}</span>
                          {wordEndPunct && (
                            <span className="text-[var(--text-muted)] font-normal">{wordEndPunct}</span>
                          )}
                        </button>
                      </div>
                    );
                  })}

                  {/* Trailing chord slot (for chords at the very end of the line like [Dsus4] [D]) */}
                  {(trailingChords.length > 0 || isActiveTargetLine) && (
                    <div className="inline-flex flex-col items-start justify-end ml-2.5">
                      <div className="min-h-[28px] flex items-center gap-1 mb-0.5">
                        {trailingChords.map((ch) => {
                          const isSelected =
                            selection?.lineIndex === line.lineIndex &&
                            selection?.occurrenceIndex === ch.occurrenceIndex;
                          return (
                            <button
                              key={ch.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectChord(line.lineIndex, ch);
                              }}
                              aria-label={`Seleccionar acorde final ${ch.chord}`}
                              className={`min-h-[30px] px-2 py-0.5 rounded-md font-mono text-xs font-bold border transition-all cursor-pointer active:scale-95 whitespace-nowrap ${
                                isSelected
                                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/45 shadow-sm scale-105'
                                  : 'bg-[var(--bg-surface)] text-[var(--accent-primary)] border-[var(--accent-border)] shadow-2xs hover:border-[var(--accent-primary)]'
                              }`}
                            >
                              {ch.chord}
                            </button>
                          );
                        })}
                      </div>
                      {isActiveTargetLine && (
                        <button
                          type="button"
                          onClick={() => handleTapSyllable(line.lineIndex, line.syllables.length)}
                          className="min-h-[38px] px-2 py-1 rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 hover:border-[var(--accent-primary)] text-[11px] font-mono text-[var(--text-muted)] cursor-pointer active:scale-95"
                          title="Mover el acorde al final de la línea"
                        >
                          Final
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Sticky touch-friendly action bar when a chord is selected */}
      {selectedChord && selection && (
        <div className="sticky bottom-0 z-20 px-3 py-2.5 bg-[var(--bg-surface)]/95 backdrop-blur border-t border-[var(--accent-border)] shadow-lg">
          {isRenaming ? (
            <form onSubmit={handleSubmitRename} className="flex items-center gap-2 max-w-md mx-auto">
              <input
                type="text"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                autoFocus
                placeholder="Ej. D, G/B, Em7"
                className="flex-1 min-h-[44px] px-3 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] font-mono text-sm font-bold text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
              <button
                type="submit"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold cursor-pointer active:scale-95"
                aria-label="Guardar nombre del acorde"
              >
                <Check className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => setIsRenaming(false)}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] cursor-pointer active:scale-95"
                aria-label="Cancelar edición"
              >
                <X className="w-5 h-5" />
              </button>
            </form>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-2.5 py-1 rounded-md bg-[var(--accent-primary)] text-[var(--accent-text)] font-mono text-sm font-bold truncate">
                    [{selectedChord.chord}]
                  </span>
                  <button
                    type="button"
                    onClick={() => playChordPreview(selectedChord.chord, 'guitar', tuning)}
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] cursor-pointer active:scale-95"
                    aria-label="Escuchar acorde"
                    title="Escuchar acorde"
                  >
                    <Volume2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRenameDraft(selectedChord.chord);
                      setIsRenaming(true);
                    }}
                    className="min-h-[40px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-xs font-medium text-[var(--text-primary)] cursor-pointer active:scale-95"
                    aria-label="Cambiar acorde"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Cambiar</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="min-h-[40px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 text-xs font-semibold text-rose-600 dark:text-rose-400 cursor-pointer active:scale-95"
                    aria-label="Eliminar acorde"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Borrar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelection(null)}
                    className="min-h-[40px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] cursor-pointer active:scale-95"
                    aria-label="Cerrar controles"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => handleNudge(-1)}
                  disabled={selectedChord.anchorIndex <= 0}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-sm font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)] disabled:opacity-35 cursor-pointer active:scale-95"
                  aria-label="Mover una sílaba a la izquierda"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span className="text-xs">Izq.</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleNudge(1)}
                  disabled={
                    selectedLine?.kind === 'lyric'
                      ? selectedChord.anchorIndex >= selectedLine.syllables.length
                      : selectedLine?.kind === 'chord-only'
                      ? selectedChord.occurrenceIndex >= selectedLine.chords.length - 1
                      : true
                  }
                  className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-sm font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)] disabled:opacity-35 cursor-pointer active:scale-95"
                  aria-label="Mover una sílaba a la derecha"
                >
                  <span className="text-xs">Der.</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveLine(-1)}
                  disabled={!hasPrevLyricLine}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-sm font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)] disabled:opacity-35 cursor-pointer active:scale-95"
                  aria-label="Subir al verso anterior"
                >
                  <ArrowUp className="w-4 h-4" />
                  <span className="text-xs">Subir</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveLine(1)}
                  disabled={!hasNextLyricLine}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-sm font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)] disabled:opacity-35 cursor-pointer active:scale-95"
                  aria-label="Bajar al verso siguiente"
                >
                  <ArrowDown className="w-4 h-4" />
                  <span className="text-xs">Bajar</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
