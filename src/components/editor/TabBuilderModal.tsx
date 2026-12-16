import React, { useEffect, useId, useMemo, useState } from 'react';
import { Guitar, Plus, RotateCcw, Trash2, Wand2, X } from 'lucide-react';
import {
  ParsedTabBlock,
  RHYTHM_DURATION_PRESETS,
  parseTabStringOrFence,
  resolveTabProfile,
  serializeTabBlockToAscii,
  serializeTabBlockToCompact,
  TAB_INSTRUMENT_LABELS,
  TabColumn,
  TabInstrument,
  TabLinkTechnique,
  TabOrnament
} from '../../lib/music/tabNotation';
import { TabDiagramBlock } from '../TabDiagramBlock';
import { AccessibleModal } from '../modals/AccessibleModal';
import { TabRhythmControls } from './TabRhythmControls';
import { TabInsertionLocationPicker } from './TabInsertionLocationPicker';
import { TabInsertionTarget } from '../../utils/tabInsertion';

export type TabOutputFormat = 'compact-block' | 'inline' | 'ascii-block';

interface TabPreset {
  id: string;
  label: string;
  instrument: TabInstrument;
  title: string;
  compactBody: string;
}

const TAB_PRESETS: TabPreset[] = [
  {
    id: 'arpeggio-am',
    label: 'Arpegio Am',
    instrument: 'guitar',
    title: 'Intro',
    compactBody: '{tab "Intro": A:0 D:2 G:2 B:1 e:0 B:1 G:2 D:2 | A:0 D:2 G:2 B:1 e:0h1-0}'
  },
  {
    id: 'pentatonic-lick',
    label: 'Punteo Ligado',
    instrument: 'guitar',
    title: 'Adorno',
    compactBody: '{tab "Adorno": G:2/4 B:3-5 e:3h5p3 B:5 G:4~ | e:0}'
  },
  {
    id: 'walking-bass',
    label: 'Línea de Bajo',
    instrument: 'bass',
    title: 'Bajo',
    compactBody: '{tab bass "Bajo": E:0-3 A:0-2 D:2-0 A:3-2 | E:0}'
  },
  {
    id: 'uke-riff',
    label: 'Punteo Ukelele',
    instrument: 'ukulele',
    title: 'Intro',
    compactBody: '{tab ukulele "Intro": G:0 C:0 E:0 A:3-2-0 | C:2 E:3 A:2h3p2}'
  }
];

export interface TabBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  tuning: string;
  tempo: number;
  timeSignature?: string;
  lyrics?: string;
  cursorOffset?: number;
  onInsertTab: (snippet: string, target?: TabInsertionTarget) => void;
  initialTab?: ParsedTabBlock | null;
  onOpenAudioTranscriber?: () => void;
}

export const TabBuilderModal: React.FC<TabBuilderModalProps> = ({
  isOpen,
  onClose,
  tuning,
  tempo,
  timeSignature = '4/4',
  lyrics = '',
  cursorOffset,
  onInsertTab,
  initialTab = null,
  onOpenAudioTranscriber
}) => {
  const hasCursorContext = typeof cursorOffset === 'number';
  const [instrument, setInstrument] = useState<TabInstrument>('guitar');
  const [title, setTitle] = useState<string>('Intro');
  const [outputFormat, setOutputFormat] = useState<TabOutputFormat>('compact-block');
  const [columns, setColumns] = useState<TabColumn[]>([
    { notes: [{ stringIndex: 4, fret: 0 }], durationBeats: 0.5 },
    { notes: [{ stringIndex: 3, fret: 2 }], durationBeats: 0.5 },
    { notes: [{ stringIndex: 2, fret: 2 }], durationBeats: 0.5 },
    { notes: [{ stringIndex: 1, fret: 1 }], durationBeats: 0.5 },
    { notes: [{ stringIndex: 0, fret: 0 }], durationBeats: 0.5 }
  ]);
  const [activeDurationBeats, setActiveDurationBeats] = useState<number>(0.5);
  const [builderTempo, setBuilderTempo] = useState<number>(tempo || 96);
  const [builderTimeSig, setBuilderTimeSig] = useState<string>(timeSignature || '4/4');
  const [explicitRhythmMeta, setExplicitRhythmMeta] = useState<boolean>(false);
  const [insertionTarget, setInsertionTarget] = useState<TabInsertionTarget>({
    kind: hasCursorContext ? 'cursor' : 'song_end'
  });

  const [stackChordMode, setStackChordMode] = useState<boolean>(false);
  const [activeLinkFromPrev, setActiveLinkFromPrev] = useState<TabLinkTechnique | null>(null);
  const [vibratoActive, setVibratoActive] = useState<boolean>(false);

  const titleId = useId();
  const profile = useMemo(() => resolveTabProfile(instrument, tuning), [instrument, tuning]);

  useEffect(() => {
    if (!isOpen) return;
    setInsertionTarget((prev) => {
      if (prev.kind === 'cursor' && !hasCursorContext) {
        return { kind: 'song_end' };
      }
      return prev;
    });
    if (initialTab) {
      setInstrument(initialTab.instrument);
      setTitle(initialTab.title || 'Solo');
      setBuilderTempo(initialTab.tempo ?? tempo ?? 96);
      setBuilderTimeSig(initialTab.timeSignature ?? timeSignature ?? '4/4');
      setExplicitRhythmMeta(Boolean(initialTab.explicitRhythmMeta));
      setColumns(initialTab.columns.map((c) => ({ ...c, notes: c.notes.map((n) => ({ ...n })) })));
      setActiveLinkFromPrev(null);
      setVibratoActive(false);
      setStackChordMode(false);
    } else {
      setBuilderTempo(tempo || 96);
      setBuilderTimeSig(timeSignature || '4/4');
    }
  }, [isOpen, initialTab, tempo, timeSignature, hasCursorContext]);

  const switchInstrument = (nextInst: TabInstrument) => {
    const nextProfile = resolveTabProfile(nextInst, tuning);
    setInstrument(nextInst);
    setColumns((prev) =>
      prev
        .map((col) => {
          if (col.isBarline) return col;
          const validNotes = col.notes.filter((n) => n.stringIndex < nextProfile.stringNames.length);
          return validNotes.length > 0 ? { ...col, notes: validNotes } : null;
        })
        .filter((c): c is TabColumn => c !== null)
    );
  };

  const applyPreset = (preset: TabPreset) => {
    setInstrument(preset.instrument);
    setTitle(preset.title);
    const parsed = parseTabStringOrFence(preset.compactBody, tuning);
    if (parsed) {
      setColumns(parsed.columns);
    }
    setActiveLinkFromPrev(null);
    setVibratoActive(false);
    setStackChordMode(false);
  };

  const handleFretClick = (stringIndex: number, fret: number | 'x') => {
    const ornament: TabOrnament | undefined = vibratoActive && fret !== 'x' ? '~' : undefined;

    setColumns((prev) => {
      const next = prev.map((c) => ({ ...c, notes: [...c.notes] }));

      if (stackChordMode && next.length > 0 && !next[next.length - 1].isBarline) {
        const lastCol = next[next.length - 1];
        const existingIdx = lastCol.notes.findIndex((n) => n.stringIndex === stringIndex);
        if (existingIdx >= 0) {
          // Update or toggle off if clicking the exact same fret
          if (lastCol.notes[existingIdx].fret === fret) {
            lastCol.notes.splice(existingIdx, 1);
            if (lastCol.notes.length === 0) {
              next.pop();
            }
          } else {
            lastCol.notes[existingIdx] = { stringIndex, fret, ornament };
          }
        } else {
          lastCol.notes.push({ stringIndex, fret, ornament });
          lastCol.notes.sort((a, b) => a.stringIndex - b.stringIndex);
        }
        return next;
      }

      // Attach technique link from previous column's note on the SAME string if selected
      if (activeLinkFromPrev && next.length > 0 && !next[next.length - 1].isBarline) {
        const prevCol = next[next.length - 1];
        const prevSameStringIdx = prevCol.notes.findIndex((n) => n.stringIndex === stringIndex);
        if (prevSameStringIdx >= 0) {
          prevCol.notes[prevSameStringIdx] = {
            ...prevCol.notes[prevSameStringIdx],
            linkToNext: activeLinkFromPrev
          };
        }
      }

      next.push({
        notes: [{ stringIndex, fret, ornament }],
        durationBeats: activeDurationBeats
      });
      return next;
    });

    if (activeLinkFromPrev) {
      setActiveLinkFromPrev(null);
    }
    if (vibratoActive) {
      setVibratoActive(false);
    }
  };

  const handleAddRest = () => {
    setColumns((prev) => [
      ...prev,
      { isRest: true, notes: [], durationBeats: activeDurationBeats }
    ]);
    setActiveLinkFromPrev(null);
  };

  const handleAddBarline = () => {
    setColumns((prev) => {
      if (prev.length === 0 || prev[prev.length - 1].isBarline) return prev;
      return [...prev, { isBarline: true, notes: [], durationBeats: 0 }];
    });
    setActiveLinkFromPrev(null);
  };

  const handleUndoStep = () => {
    setColumns((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setColumns([]);
    setActiveLinkFromPrev(null);
    setVibratoActive(false);
  };

  const previewTabBlock: ParsedTabBlock = useMemo(
    () => ({
      id: 'builder-preview',
      instrument,
      title: title.trim() || undefined,
      tempo: builderTempo,
      timeSignature: builderTimeSig,
      explicitRhythmMeta,
      stringNames: profile.stringNames,
      openMidi: profile.openMidi,
      columns,
      sourceFormat: outputFormat === 'inline' ? 'inline' : outputFormat === 'ascii-block' ? 'ascii' : 'compact',
      rawSource: ''
    }),
    [instrument, title, builderTempo, builderTimeSig, explicitRhythmMeta, profile, columns, outputFormat]
  );

  const serializedSnippet = useMemo(() => {
    if (columns.length === 0) return '';
    if (outputFormat === 'ascii-block') {
      return serializeTabBlockToAscii(previewTabBlock, true);
    }
    return serializeTabBlockToCompact(previewTabBlock, {
      asInline: outputFormat === 'inline'
    });
  }, [previewTabBlock, columns.length, outputFormat]);

  const handleConfirmInsert = () => {
    if (!serializedSnippet) return;
    onInsertTab(serializedSnippet, insertionTarget);
    onClose();
  };

  if (!isOpen) return null;

  const frets = Array.from({ length: 16 }, (_, i) => i);
  const lastCol = columns.length > 0 && !columns[columns.length - 1].isBarline
    ? columns[columns.length - 1]
    : null;

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      titleId={titleId}
      zIndexClass="z-50"
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/70 backdrop-blur-sm animate-fadeIn"
      panelClassName="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl overflow-hidden text-[var(--text-primary)]"
    >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Guitar className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <div className="min-w-0">
              <h3 id={titleId} className="text-sm font-bold text-[var(--text-primary)] truncate">
                Constructor de Punteos y Arreglos
              </h3>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                Pulsa trastes en el mástil para armar el punteo con vista SVG y audio en vivo
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer shrink-0"
            aria-label="Cerrar constructor de punteos"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Row 1: Instrument, Title, Format & Presets */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
                {(['guitar', 'bass', 'ukulele'] as TabInstrument[]).map((inst) => (
                  <button
                    key={inst}
                    type="button"
                    onClick={() => switchInstrument(inst)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                      instrument === inst
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-bold'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {TAB_INSTRUMENT_LABELS[inst]} ({inst === 'guitar' ? '6c' : '4c'})
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Título (ej. Intro, Solo)"
                className="w-36 sm:w-44 px-2.5 py-1 text-xs rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              />

              <select
                value={outputFormat}
                onChange={(e) => setOutputFormat(e.target.value as TabOutputFormat)}
                aria-label="Formato Markdown de salida"
                className="px-2.5 py-1 text-xs rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] cursor-pointer"
              >
                <option value="compact-block">Bloque compacto {'{tab: ...}'}</option>
                <option value="inline">En línea con verso {'[tab: ...]'}</option>
                <option value="ascii-block">Bloque ASCII ```tab</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {onOpenAudioTranscriber && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAudioTranscriber();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  title="Transcribir un solo o arpegio de guitarra desde un archivo de audio"
                >
                  <Wand2 className="w-3 h-3" />
                  <span>Transcribir de audio</span>
                </button>
              )}
              <span className="text-[11px] text-[var(--text-muted)] mr-0.5">Ejemplos:</span>
              {TAB_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="px-2 py-1 rounded-md text-[11px] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)] cursor-pointer whitespace-nowrap shrink-0"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Row 2: Step controls & Techniques */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setStackChordMode((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  stackChordMode
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-bold'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
                title="Permite pulsar varias cuerdas en el mismo tiempo (pellizco o acorde simultáneo)"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Mismo tiempo ({stackChordMode ? 'Activo' : 'Apagado'})</span>
              </button>

              <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5" />

              <span className="text-[11px] text-[var(--text-muted)] font-medium">Ligado siguiente:</span>
              {(
                [
                  { id: 'h', label: 'h (Hammer)' },
                  { id: 'p', label: 'p (Pull)' },
                  { id: '/', label: '/ (Slide ↑)' },
                  { id: '\\', label: '\\ (Slide ↓)' },
                  { id: 'b', label: 'b (Bend)' }
                ] as const
              ).map((tech) => (
                <button
                  key={tech.id}
                  type="button"
                  disabled={columns.length === 0 || stackChordMode}
                  onClick={() =>
                    setActiveLinkFromPrev((prev) => (prev === tech.id ? null : tech.id))
                  }
                  className={`px-2 py-1 rounded-md text-[11px] font-mono border cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 transition-colors ${
                    activeLinkFromPrev === tech.id
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-bold'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--accent-border)]'
                  }`}
                >
                  {tech.label}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setVibratoActive((v) => !v)}
                className={`px-2 py-1 rounded-md text-[11px] font-mono border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  vibratoActive
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-bold'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--accent-border)]'
                }`}
                title="Añadir vibrato (~) a la próxima nota"
              >
                ~ Vibrato
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleAddRest}
                className="px-2.5 py-1 rounded-md text-xs font-mono bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)] cursor-pointer whitespace-nowrap shrink-0"
                title="Añadir silencio rítmico con la figura seleccionada"
              >
                + Silencio (r)
              </button>
              <button
                type="button"
                onClick={handleAddBarline}
                disabled={columns.length === 0 || Boolean(columns[columns.length - 1]?.isBarline)}
                className="px-2.5 py-1 rounded-md text-xs font-mono bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)] cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
                title="Insertar barra separadora de compás"
              >
                | Compás
              </button>
              <button
                type="button"
                onClick={handleUndoStep}
                disabled={columns.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
                title="Deshacer último paso"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Deshacer</span>
              </button>
              <button
                type="button"
                onClick={handleClear}
                disabled={columns.length === 0}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-rose-500 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
                title="Vaciar punteo"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Active Duration Palette before clicking frets */}
          <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
            <span className="text-[11px] font-medium text-[var(--text-muted)] mr-1">
              Duración al pulsar traste / silencio:
            </span>
            {RHYTHM_DURATION_PRESETS.filter((p) => p.beats <= 4).map((preset) => {
              const active = Math.abs(activeDurationBeats - preset.beats) < 0.02;
              return (
                <button
                  key={preset.token}
                  type="button"
                  onClick={() => setActiveDurationBeats(preset.beats)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono border cursor-pointer transition-colors ${
                    active
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-bold'
                      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-border)]'
                  }`}
                  title={preset.name}
                >
                  {preset.glyph} {preset.shortLabel}
                </button>
              );
            })}
          </div>

          {/* Row 3: Interactive Fretboard Grid */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 overflow-x-auto">
            <div className="min-w-[660px]">
              {/* Fret header numbers */}
              <div className="grid grid-cols-[44px_34px_repeat(16,minmax(0,1fr))] gap-1 mb-1.5 text-[10px] font-mono text-[var(--text-muted)] text-center tabular-nums">
                <span className="text-left pl-1">Cda</span>
                <span title="Nota muteada (x)">×</span>
                {frets.map((f) => (
                  <span
                    key={f}
                    className={
                      [3, 5, 7, 9, 12, 15].includes(f)
                        ? 'font-bold text-[var(--accent-primary)]'
                        : ''
                    }
                  >
                    {f}
                  </span>
                ))}
              </div>

              {/* String rows */}
              <div className="space-y-1.5">
                {profile.stringNames.map((sName, sIdx) => {
                  const lastNoteOnString = lastCol?.notes.find((n) => n.stringIndex === sIdx);
                  return (
                    <div
                      key={`${sName}-${sIdx}`}
                      className="grid grid-cols-[44px_34px_repeat(16,minmax(0,1fr))] gap-1 items-center"
                    >
                      <span className="font-mono text-xs font-bold text-[var(--text-primary)] pl-1">
                        {sName}
                        <span className="text-[10px] text-[var(--text-muted)] font-normal ml-0.5">
                          ({sIdx + 1})
                        </span>
                      </span>

                      <button
                        type="button"
                        onClick={() => handleFretClick(sIdx, 'x')}
                        className={`h-7 rounded border text-[11px] font-mono font-bold cursor-pointer transition-colors ${
                          lastNoteOnString?.fret === 'x'
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)]'
                            : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-subtle)] hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]'
                        }`}
                        title={`Cuerda ${sName} muteada (x)`}
                      >
                        x
                      </button>

                      {frets.map((fret) => {
                        const isLastSelected = lastNoteOnString?.fret === fret;
                        return (
                          <button
                            key={fret}
                            type="button"
                            onClick={() => handleFretClick(sIdx, fret)}
                            className={`h-7 rounded border text-[11px] font-mono tabular-nums cursor-pointer transition-colors ${
                              isLastSelected
                                ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-bold'
                                : fret === 0
                                ? 'bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border-[var(--border-strong)] hover:border-[var(--accent-primary)] font-semibold'
                                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)]'
                            }`}
                            title={`Cuerda ${sName}, traste ${fret}`}
                          >
                            {fret}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Row 4: Live SVG & Audio Preview */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="font-semibold text-[var(--text-primary)]">
                Vista previa vectorial y audio ({profile.label})
              </span>
              <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                {columns.filter((c) => !c.isBarline).length} pasos
              </span>
            </div>

            {columns.length > 0 ? (
              <TabDiagramBlock
                tab={previewTabBlock}
                tempo={builderTempo}
                timeSignature={builderTimeSig}
                maxWidth={780}
              />
            ) : (
              <div className="py-6 text-center rounded-xl border border-dashed border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
                Pulsa cualquier traste arriba o elige un ejemplo rápido para previsualizar el punteo.
              </div>
            )}
          </div>

          {/* Rhythm & Timing Workbench */}
          {columns.length > 0 && (
            <TabRhythmControls
              columns={columns}
              onChangeColumns={setColumns}
              stringNames={profile.stringNames}
              tempo={builderTempo}
              onTempoChange={(nextBpm) => {
                setBuilderTempo(nextBpm);
                if (nextBpm !== tempo) setExplicitRhythmMeta(true);
              }}
              timeSignature={builderTimeSig}
              onTimeSignatureChange={(nextTs) => {
                setBuilderTimeSig(nextTs);
                if (nextTs !== timeSignature) setExplicitRhythmMeta(true);
              }}
              explicitRhythmMeta={explicitRhythmMeta}
              onExplicitRhythmMetaChange={setExplicitRhythmMeta}
            />
          )}

          {/* Destination & Role Picker */}
          {serializedSnippet && (
            <TabInsertionLocationPicker
              lyrics={lyrics}
              cursorOffset={cursorOffset}
              title={title}
              onTitleChange={setTitle}
              target={insertionTarget}
              onTargetChange={setInsertionTarget}
              snippetPreview={serializedSnippet}
              hasCursorContext={hasCursorContext}
            />
          )}

          {/* Row 5: Generated Markdown Preview */}
          {serializedSnippet && (
            <div className="space-y-1">
              <span className="text-[11px] font-medium text-[var(--text-muted)]">
                Código Markdown generado (editable manualmente tras insertar):
              </span>
              <pre className="p-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--text-primary)] overflow-x-auto whitespace-pre-wrap">
                {serializedSnippet}
              </pre>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex items-center justify-between gap-3">
          <span className="text-[11px] text-[var(--text-muted)] hidden sm:inline">
            Se insertará en la ubicación seleccionada dentro de la canción.
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap shrink-0"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleConfirmInsert}
              disabled={!serializedSnippet}
              className="px-4 py-1.5 rounded-lg text-xs font-bold bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              Insertar en letra
            </button>
          </div>
        </div>
    </AccessibleModal>
  );
};
