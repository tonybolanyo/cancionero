import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Unlock, Scissors, ArrowLeftToLine, ArrowRightToLine, X, Check } from 'lucide-react';
import type { ChordSegment } from '../../lib/audio/chords';
import type { MusicalSection, MusicalSectionType } from '../../lib/audio/structure';
import { respellChord, type AccidentalPreference } from '../../utils/markdownParser';
import { buildHarmonicPalette } from '../../lib/music/harmonyEngine';

const SECTION_TYPES: MusicalSectionType[] = [
  'Intro',
  'Estrofa',
  'Estribillo',
  'Puente',
  'Instrumental',
  'Outro'
];

export interface BeatTimelineEditPopoverProps {
  mode: 'chord' | 'section';
  chordIndex?: number;
  chords?: ChordSegment[] | null;
  sectionIndex?: number;
  sections?: MusicalSection[] | null;
  currentTime: number;
  accidentalPreference?: AccidentalPreference;
  keyContext?: string;
  onRenameChord?: (index: number, nextChord: string, options?: { lock?: boolean }) => void;
  onToggleChordLock?: (index: number) => void;
  onSplitChord?: (index: number, splitTime?: number) => void;
  onMergeChord?: (index: number, direction: 'prev' | 'next') => void;
  onRenameSection?: (index: number, label: string, type?: MusicalSectionType) => void;
  onClose: () => void;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}.${tenths}`;
}

export const BeatTimelineEditPopover: React.FC<BeatTimelineEditPopoverProps> = ({
  mode,
  chordIndex,
  chords,
  sectionIndex,
  sections,
  currentTime,
  accidentalPreference = 'sharps',
  keyContext,
  onRenameChord,
  onToggleChordLock,
  onSplitChord,
  onMergeChord,
  onRenameSection,
  onClose
}) => {
  const activeChord =
    mode === 'chord' && chords && typeof chordIndex === 'number' ? chords[chordIndex] : undefined;
  const activeSection =
    mode === 'section' && sections && typeof sectionIndex === 'number'
      ? sections[sectionIndex]
      : undefined;

  const [chordDraft, setChordDraft] = useState<string>(activeChord?.chord ?? '');
  const [sectionLabelDraft, setSectionLabelDraft] = useState<string>(activeSection?.label ?? '');
  const [sectionTypeDraft, setSectionTypeDraft] = useState<MusicalSectionType>(
    activeSection?.type ?? 'Estrofa'
  );

  useEffect(() => {
    setChordDraft(activeChord?.chord ?? '');
  }, [activeChord?.chord, chordIndex]);

  useEffect(() => {
    setSectionLabelDraft(activeSection?.label ?? '');
    setSectionTypeDraft(activeSection?.type ?? 'Estrofa');
  }, [activeSection?.label, activeSection?.type, sectionIndex]);

  const diatonicSuggestions = useMemo(() => {
    if (!keyContext) return [];
    try {
      return buildHarmonicPalette(keyContext).diatonicTriads;
    } catch {
      return [];
    }
  }, [keyContext]);

  if (mode === 'chord' && activeChord && typeof chordIndex === 'number') {
    const canSplit = activeChord.endTime - activeChord.startTime >= 0.4;
    const playheadInside =
      currentTime >= activeChord.startTime + 0.2 && currentTime <= activeChord.endTime - 0.2;
    const splitTarget = playheadInside ? currentTime : undefined;
    const canMergePrev = Boolean(chords && chordIndex > 0);
    const canMergeNext = Boolean(chords && chordIndex < chords.length - 1);
    const candidates = (activeChord.candidates ?? []).slice(0, 3);
    const isLocked = activeChord.locked === true;

    const commitChordRename = (e?: React.FormEvent) => {
      e?.preventDefault();
      const cleaned = chordDraft.trim();
      if (!cleaned || !onRenameChord) return;
      onRenameChord(chordIndex, cleaned, { lock: true });
    };

    return (
      <div
        className="px-3.5 py-2.5 bg-[var(--bg-surface-subtle)] border-t border-[var(--border-subtle)] space-y-2.5 text-xs"
        role="region"
        aria-label="Editar acorde en la línea de tiempo"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <form onSubmit={commitChordRename} className="flex items-center gap-1.5 flex-wrap">
            <label htmlFor="bt-chord-input" className="text-[11px] font-semibold text-[var(--text-secondary)]">
              Acorde:
            </label>
            <input
              id="bt-chord-input"
              type="text"
              value={chordDraft}
              onChange={(e) => setChordDraft(e.target.value)}
              className="w-24 min-h-[36px] sm:min-h-[28px] px-2 rounded-lg bg-[var(--bg-modal)] border border-[var(--border-subtle)] focus:border-[var(--accent-border)] focus:outline-none font-mono font-bold text-xs text-[var(--text-primary)]"
              placeholder="Ej. Am7"
            />
            {onRenameChord && (
              <button
                type="submit"
                className="min-h-[36px] sm:min-h-[28px] px-2.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Guardar</span>
              </button>
            )}
            <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums ml-1">
              {formatClock(activeChord.startTime)} – {formatClock(activeChord.endTime)}
            </span>
          </form>

          <div className="flex items-center gap-1.5 flex-wrap">
            {onSplitChord && (
              <button
                type="button"
                disabled={!canSplit}
                onClick={() => onSplitChord(chordIndex, splitTarget)}
                className="min-h-[36px] sm:min-h-[28px] px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-modal)] text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:opacity-40 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                title={
                  playheadInside
                    ? `Dividir en el cursor (${formatClock(currentTime)})`
                    : 'Dividir por la mitad'
                }
              >
                <Scissors className="w-3 h-3" />
                <span>{playheadInside ? 'Dividir aquí' : 'Dividir'}</span>
              </button>
            )}

            {onMergeChord && canMergePrev && (
              <button
                type="button"
                onClick={() => onMergeChord(chordIndex, 'prev')}
                className="min-h-[36px] sm:min-h-[28px] px-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-modal)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-border)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                title="Unir con el acorde anterior manteniendo esta etiqueta"
              >
                <ArrowLeftToLine className="w-3 h-3" />
                <span>Unir</span>
              </button>
            )}

            {onMergeChord && canMergeNext && (
              <button
                type="button"
                onClick={() => onMergeChord(chordIndex, 'next')}
                className="min-h-[36px] sm:min-h-[28px] px-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-modal)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-border)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                title="Unir con el siguiente acorde manteniendo esta etiqueta"
              >
                <span>Unir</span>
                <ArrowRightToLine className="w-3 h-3" />
              </button>
            )}

            {onToggleChordLock && (
              <button
                type="button"
                onClick={() => onToggleChordLock(chordIndex)}
                className={`min-h-[36px] sm:min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors inline-flex items-center gap-1 cursor-pointer ${
                  isLocked
                    ? 'bg-emerald-600 text-white border-emerald-500'
                    : 'bg-[var(--bg-modal)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-emerald-500/60 hover:text-[var(--text-primary)]'
                }`}
              >
                {isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                <span>{isLocked ? 'Fijado' : 'Fijar'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar editor de acorde"
              className="min-h-[36px] sm:min-h-[28px] min-w-[36px] sm:min-w-[28px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-modal)] text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {(candidates.length > 0 || diatonicSuggestions.length > 0) && onRenameChord && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-wrap">
            {candidates.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap">
                <span className="text-[11px] text-[var(--text-muted)] mr-0.5">Candidatos:</span>
                {candidates.map((cand) => {
                  const label = respellChord(cand.chord, accidentalPreference);
                  const isCurrent = cand.chord === activeChord.chord;
                  return (
                    <button
                      key={cand.chord}
                      type="button"
                      onClick={() => onRenameChord(chordIndex, cand.chord, { lock: true })}
                      className={`min-h-[30px] sm:min-h-[24px] px-2 rounded-md font-mono text-[11px] border cursor-pointer whitespace-nowrap ${
                        isCurrent
                          ? 'bg-purple-600 text-white border-purple-500 font-semibold'
                          : 'bg-[var(--bg-modal)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-purple-400'
                      }`}
                    >
                      {label} ({Math.round(cand.score * 100)}%)
                    </button>
                  );
                })}
              </div>
            )}

            {diatonicSuggestions.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap">
                <span className="text-[11px] text-[var(--text-muted)] mr-0.5">
                  Tonalidad ({respellChord(keyContext || '', accidentalPreference)}):
                </span>
                {diatonicSuggestions.map((entry) => {
                  const label = respellChord(entry.chord, accidentalPreference);
                  const isCurrent = entry.chord === activeChord.chord;
                  return (
                    <button
                      key={entry.chord}
                      type="button"
                      onClick={() => onRenameChord(chordIndex, entry.chord, { lock: true })}
                      title={`${entry.roman} · ${entry.functionLabel}`}
                      className={`min-h-[30px] sm:min-h-[24px] px-1.5 rounded-md font-mono text-[11px] border cursor-pointer whitespace-nowrap ${
                        isCurrent
                          ? 'bg-teal-600 text-white border-teal-500 font-semibold'
                          : 'bg-[var(--bg-modal)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-teal-400 hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  if (mode === 'section' && activeSection && typeof sectionIndex === 'number') {
    const commitSectionRename = (e?: React.FormEvent) => {
      e?.preventDefault();
      if (!sectionLabelDraft.trim() || !onRenameSection) return;
      onRenameSection(sectionIndex, sectionLabelDraft.trim(), sectionTypeDraft);
    };

    return (
      <div
        className="px-3.5 py-2.5 bg-[var(--bg-surface-subtle)] border-t border-[var(--border-subtle)] text-xs"
        role="region"
        aria-label="Editar sección en la línea de tiempo"
      >
        <form onSubmit={commitSectionRename} className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <label htmlFor="bt-section-input" className="text-[11px] font-semibold text-[var(--text-secondary)]">
              Sección:
            </label>
            <input
              id="bt-section-input"
              type="text"
              value={sectionLabelDraft}
              onChange={(e) => setSectionLabelDraft(e.target.value)}
              className="w-36 min-h-[36px] sm:min-h-[28px] px-2 rounded-lg bg-[var(--bg-modal)] border border-[var(--border-subtle)] focus:border-[var(--accent-border)] focus:outline-none text-xs text-[var(--text-primary)]"
              placeholder="Ej. Estribillo 2"
            />
            <select
              aria-label="Tipo de sección"
              value={sectionTypeDraft}
              onChange={(e) => setSectionTypeDraft(e.target.value as MusicalSectionType)}
              className="min-h-[36px] sm:min-h-[28px] px-2 rounded-lg bg-[var(--bg-modal)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
            >
              {SECTION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            {onRenameSection && (
              <button
                type="submit"
                className="min-h-[36px] sm:min-h-[28px] px-2.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Guardar</span>
              </button>
            )}
            <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
              {formatClock(activeSection.startTime)} – {formatClock(activeSection.endTime)}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar editor de sección"
            className="min-h-[36px] sm:min-h-[28px] min-w-[36px] sm:min-w-[28px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-modal)] text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>
    );
  }

  return null;
};
