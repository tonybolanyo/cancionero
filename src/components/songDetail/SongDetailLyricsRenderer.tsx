import React, { useState } from 'react';
import { Square, Volume2 } from 'lucide-react';
import { SavedChordSegment, SavedMusicalSection } from '../../types/song';
import { SectionProgression } from '../../lib/music/midiExporter';
import {
  areSegmentsChordOrCueOnly,
  formatChordSegmentLyricText,
  hasChordBrackets,
  hasInlinePerformanceCues,
  parseLyricLineWithCues,
  parsePerformanceCueLine,
  tokenizeLineWithChordsAndCues
} from '../../lib/lyrics/performanceCues';
import {
  computeBarlineChordSlots,
  findActiveAudioChord,
  findActiveAudioSection
} from '../../lib/lyrics/lyricBarlines';
import {
  hasInlineTabTokens,
  parseLyricsDocumentBlocks,
  splitLineInlineTabs,
  transposeTabBlock
} from '../../lib/music/tabNotation';
import { TabDiagramBlock } from '../TabDiagramBlock';
import { RhythmPatternBlock } from '../RhythmPatternBlock';
import {
  findLooperCueForHeading,
  type LooperArrangementPlan
} from '../../lib/music/looperArrangement';
import { LooperCueInlineBadge } from '../LooperPlanPanel';

export interface SongDetailLyricsRendererProps {
  transposedLyrics: string;
  showChords: boolean;
  chordPosition: 'above' | 'inline';
  fontSize: 'sm' | 'base' | 'lg';
  tempo?: number;
  timeSignature?: string;
  tuning?: string;
  capoFret?: number;
  defaultCapoFret?: number;
  onSaveDefaultCapo?: (capoFret: number) => void;
  audioAnalysisChords?: SavedChordSegment[];
  audioAnalysisSections?: SavedMusicalSection[];
  currentTime?: number;
  isPlayingAudio?: boolean;
  hasActiveLrc?: boolean;
  sectionProgressions: SectionProgression[];
  playingProgressionId: string | null;
  activeProgressionStep: { id: string; index: number } | null;
  onToggleProgression: (progId: string, chords: string[]) => void;
  onInlineChordClick: (soundingChord: string) => void;
  formatDisplayedChord: (soundingChord: string) => string;
  looperPlan?: LooperArrangementPlan | null;
  showLooperCues?: boolean;
}

export const SongDetailLyricsRenderer: React.FC<SongDetailLyricsRendererProps> = ({
  transposedLyrics,
  showChords,
  chordPosition,
  fontSize,
  tempo = 96,
  timeSignature = '4/4',
  tuning,
  capoFret = 0,
  defaultCapoFret = 0,
  onSaveDefaultCapo,
  audioAnalysisChords,
  audioAnalysisSections,
  currentTime = 0,
  isPlayingAudio = false,
  hasActiveLrc = false,
  sectionProgressions,
  playingProgressionId,
  activeProgressionStep,
  onToggleProgression,
  onInlineChordClick,
  formatDisplayedChord,
  looperPlan = null,
  showLooperCues = false
}) => {
  const [showBarlines, setShowBarlines] = useState<boolean>(false);
  const blocks = parseLyricsDocumentBlocks(transposedLyrics, tuning);
  let currentSecId = 'section-0';
  let chordIndexInSec = 0;
  const headingSeenCounts = new Map<string, number>();

  const hasChordsInSong = showChords && hasChordBrackets(transposedLyrics);
  const activeAnalysisChord =
    !hasActiveLrc && (isPlayingAudio || currentTime > 0)
      ? findActiveAudioChord(audioAnalysisChords, currentTime)
      : null;
  const activeAnalysisSection =
    !hasActiveLrc && (isPlayingAudio || currentTime > 0)
      ? findActiveAudioSection(audioAnalysisSections, currentTime)
      : null;

  const renderTextFragment = (textFragment: string, keyPrefix: string) => {
    const lineHasChords = hasChordBrackets(textFragment);
    const lineHasCues = hasInlinePerformanceCues(textFragment);

    if ((showChords && lineHasChords) || lineHasCues) {
      if (chordPosition === 'above' || !showChords) {
        const segments = parseLyricLineWithCues(textFragment, {
          includeChords: showChords && lineHasChords
        });
        const chordOnlyRow = areSegmentsChordOrCueOnly(segments);

        if (chordOnlyRow) {
          const chordList = segments.filter((s) => s.chord).map((s) => s.chord!);
          const barSlots =
            showBarlines && chordList.length > 0
              ? computeBarlineChordSlots(chordList, {
                  meter: timeSignature,
                  tempo
                })
              : null;
          let slotPointer = 0;

          return segments.map((segment, sIdx) => {
            const chord = segment.chord;
            const cue = segment.cue;
            if (!chord && !cue) return null;
            const displayChord = chord ? formatDisplayedChord(chord) : '';
            const slot = chord && barSlots ? barSlots[slotPointer++] : null;
            let isStepActive = false;
            if (chord) {
              const thisChordIdx = chordIndexInSec;
              chordIndexInSec++;
              isStepActive =
                activeProgressionStep !== null &&
                activeProgressionStep.id === currentSecId &&
                activeProgressionStep.index === thisChordIdx;
            }
            const isAudioActive =
              Boolean(chord && activeAnalysisChord && activeAnalysisChord.chord === chord);
            return (
              <span
                key={`${keyPrefix}-${sIdx}`}
                className="inline-flex items-center gap-1 mr-1.5 my-0.5 min-h-5 select-none"
              >
                {slot?.startsBar && (
                  <span className="font-mono text-xs text-[var(--text-muted)] mr-0.5" aria-hidden="true">
                    |
                  </span>
                )}
                {chord && (
                  <button
                    type="button"
                    onClick={() => onInlineChordClick(chord)}
                    className={`inline-flex items-center text-left text-xs font-bold hover:underline select-none h-5 cursor-pointer rounded px-0.5 transition-colors ${
                      isStepActive || isAudioActive
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                        : 'text-[var(--accent-primary)]'
                    }`}
                    title={
                      capoFret > 0 && displayChord !== chord
                        ? `Postura tocada: ${displayChord} · Suena real: ${chord}`
                        : `Oír y ver diagrama de ${chord}`
                    }
                  >
                    {displayChord}
                  </button>
                )}
                {slot && (
                  <span className="font-mono text-xs text-[var(--text-muted)] tracking-tight" aria-hidden="true">
                    {'·'.repeat(Math.max(1, Math.min(4, slot.beats)))}
                  </span>
                )}
                {slot?.endsBar && (
                  <span className="font-mono text-xs text-[var(--text-muted)] ml-0.5" aria-hidden="true">
                    |
                  </span>
                )}
                {cue && (
                  <span className="inline-flex items-center px-1 rounded bg-[var(--state-warning-bg)] border border-[var(--state-warning-border)] text-[var(--state-warning-text)] font-sans italic font-medium text-[10px] leading-tight whitespace-nowrap">
                    {cue}
                  </span>
                )}
              </span>
            );
          });
        }

        return segments.map((segment, sIdx) => {
          const chord = segment.chord;
          const cue = segment.cue;
          const text = segment.text;
          const displayChord = chord ? formatDisplayedChord(chord) : '';
          let isStepActive = false;
          if (chord) {
            const thisChordIdx = chordIndexInSec;
            chordIndexInSec++;
            isStepActive =
              activeProgressionStep !== null &&
              activeProgressionStep.id === currentSecId &&
              activeProgressionStep.index === thisChordIdx;
          }
          return (
            <span key={`${keyPrefix}-${sIdx}`} className="inline-flex flex-col mr-1">
              {chord || cue ? (
                <span className="inline-flex items-center gap-1 h-4 select-none">
                  {chord && (
                    <button
                      type="button"
                      onClick={() => onInlineChordClick(chord)}
                      className={`text-left text-xs font-bold hover:underline select-none h-4 cursor-pointer rounded px-0.5 transition-colors ${
                        isStepActive
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                          : 'text-[var(--accent-primary)]'
                      }`}
                      title={`Oír y ver diagrama de ${chord}`}
                    >
                      {displayChord}
                    </button>
                  )}
                  {cue && (
                    <span className="px-1 rounded bg-[var(--state-warning-bg)] border border-[var(--state-warning-border)] text-[var(--state-warning-text)] font-sans italic font-medium text-[10px] leading-tight whitespace-nowrap">
                      {cue}
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-xs font-bold select-none h-4">{'\u00A0'}</span>
              )}
              <span
                className={`font-serif text-[var(--text-primary)] leading-normal ${
                  fontSize === 'sm' ? 'text-sm' : fontSize === 'lg' ? 'text-lg' : 'text-base'
                }`}
              >
                {formatChordSegmentLyricText(text)}
              </span>
            </span>
          );
        });
      }

      const tokens = tokenizeLineWithChordsAndCues(textFragment, { includeChords: showChords });
      return tokens.map((token, pIdx) => {
        if (token.type === 'chord') {
          const chordSymbol = token.value;
          const thisChordIdx = chordIndexInSec;
          chordIndexInSec++;
          const isStepActive =
            activeProgressionStep !== null &&
            activeProgressionStep.id === currentSecId &&
            activeProgressionStep.index === thisChordIdx;
          return (
            <button
              key={`${keyPrefix}-${pIdx}`}
              type="button"
              onClick={() => onInlineChordClick(chordSymbol)}
              className={`inline-block px-1.5 py-0.5 rounded font-mono font-semibold text-xs border -translate-y-1 mx-0.5 select-none cursor-pointer transition-colors ${
                isStepActive
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)]'
                  : 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] border-[var(--accent-border)]'
              }`}
              title={`Oír y ver diagrama de ${chordSymbol}`}
            >
              {formatDisplayedChord(chordSymbol)}
            </button>
          );
        }
        if (token.type === 'cue') {
          return (
            <span
              key={`${keyPrefix}-${pIdx}`}
              className="inline-block px-1.5 py-0.5 rounded bg-[var(--state-warning-bg)] border border-[var(--state-warning-border)] text-[var(--state-warning-text)] font-sans italic font-medium text-[11px] -translate-y-0.5 mx-0.5 select-none"
            >
              {token.value}
            </span>
          );
        }
        return (
          <span
            key={`${keyPrefix}-${pIdx}`}
            className={`font-serif text-[var(--text-primary)] ${
              fontSize === 'sm' ? 'text-sm' : fontSize === 'lg' ? 'text-lg' : 'text-base'
            }`}
          >
            {token.value}
          </span>
        );
      });
    }

    return (
      <span
        key={`${keyPrefix}-plain`}
        className={`font-serif text-[var(--text-secondary)] ${
          fontSize === 'sm' ? 'text-sm' : fontSize === 'lg' ? 'text-lg' : 'text-base'
        }`}
      >
        {textFragment}
      </span>
    );
  };

  return (
    <div className="max-w-3xl">
      {(hasChordsInSong || activeAnalysisChord || activeAnalysisSection || (onSaveDefaultCapo && capoFret !== defaultCapoFret)) && (
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2 border-b border-[var(--border-subtle)] text-[11px] font-mono text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-2">
            {hasChordsInSong && (
              <button
                type="button"
                onClick={() => setShowBarlines((prev) => !prev)}
                aria-pressed={showBarlines}
                className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                  showBarlines
                    ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-semibold'
                    : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
                title="Mostrar barras de compás y duración estimada en líneas de acordes"
              >
                {showBarlines ? '| Compases: Sí |' : '| Compases |'}
              </button>
            )}
            {capoFret > 0 && (
              <span className="text-[var(--text-secondary)]">
                Cejilla {capoFret}: se muestra postura tocada (pasa el cursor para ver el acorde real que suena)
              </span>
            )}
            {onSaveDefaultCapo && capoFret !== defaultCapoFret && (
              <button
                type="button"
                onClick={() => onSaveDefaultCapo(capoFret)}
                className="px-2 py-0.5 rounded border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-primary)] hover:underline cursor-pointer"
                title="Guardar la cejilla actual como valor por defecto en el archivo de la canción"
              >
                Guardar cejilla {capoFret}
              </button>
            )}
          </div>

          {(activeAnalysisSection || activeAnalysisChord) && (
            <div className="inline-flex items-center gap-2 px-2 py-0.5 rounded bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)]">
              {activeAnalysisSection && (
                <span className="uppercase tracking-wider">{activeAnalysisSection.label}</span>
              )}
              {activeAnalysisChord && (
                <span className="font-bold">
                  {formatDisplayedChord(activeAnalysisChord.chord)}
                  {capoFret > 0 && formatDisplayedChord(activeAnalysisChord.chord) !== activeAnalysisChord.chord
                    ? ` (suena ${activeAnalysisChord.chord})`
                    : ''}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          const headingTitle = block.title;
          const matchedSec = sectionProgressions.find(
            (s) => s.title.toLowerCase() === headingTitle.toLowerCase()
          );
          currentSecId = matchedSec?.id || `heading-${idx}`;
          chordIndexInSec = 0;
          const isPlayingThisSec = matchedSec && playingProgressionId === matchedSec.id;
          const normTitle = headingTitle.toLowerCase();
          const occIdx = headingSeenCounts.get(normTitle) || 0;
          headingSeenCounts.set(normTitle, occIdx + 1);
          const looperCue =
            showLooperCues && looperPlan
              ? findLooperCueForHeading(looperPlan, headingTitle, occIdx)
              : undefined;

          return (
            <div
              key={idx}
              className="flex flex-wrap items-center justify-between gap-2 mt-6 mb-2 border-b border-[var(--border-subtle)] pb-1"
            >
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h4 className="text-xs font-mono uppercase tracking-wider text-[var(--accent-primary)] font-semibold">
                  {headingTitle}
                </h4>
                {looperCue && looperPlan && (
                  <LooperCueInlineBadge
                    cue={looperCue}
                    totalPhrases={looperPlan.totalPhrases}
                    variant="standard"
                  />
                )}
              </div>
              {showChords && matchedSec && matchedSec.chords.length > 0 && (
                <button
                  type="button"
                  onClick={() => onToggleProgression(matchedSec.id, matchedSec.chords)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                    isPlayingThisSec
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold'
                      : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] border border-[var(--border-subtle)]'
                  }`}
                  title={
                    isPlayingThisSec
                      ? 'Detener progresión de la sección'
                      : `Escuchar progresión (${matchedSec.chords.join(' - ')})`
                  }
                >
                  {isPlayingThisSec ? (
                    <Square className="w-2.5 h-2.5 fill-current" />
                  ) : (
                    <Volume2 className="w-3 h-3" />
                  )}
                  <span>{isPlayingThisSec ? 'Detener' : 'Oír sección'}</span>
                </button>
              )}
            </div>
          );
        }

        if (block.type === 'empty') {
          return <div key={idx} className="h-4" />;
        }

        if (block.type === 'tab') {
          if (!showChords) return null;
          const displayedTab =
            capoFret > 0 && block.tab.instrument !== 'bass'
              ? transposeTabBlock(block.tab, -capoFret)
              : block.tab;
          return (
            <TabDiagramBlock
              key={block.tab.id || idx}
              tab={displayedTab}
              tempo={tempo}
              timeSignature={timeSignature}
            />
          );
        }

        if (block.type === 'rhythm') {
          if (!showChords) return null;
          return (
            <RhythmPatternBlock
              key={block.rhythm.id || idx}
              pattern={block.rhythm}
              tempo={tempo}
              timeSignature={timeSignature}
            />
          );
        }

        const line = block.rawLine;

        const cueLine = parsePerformanceCueLine(line);
        if (cueLine) {
          return (
            <div
              key={idx}
              className={`my-2 px-3 py-1.5 rounded-lg border font-sans text-xs sm:text-sm inline-flex flex-wrap items-baseline gap-2 max-w-full ${
                cueLine.variant === 'box'
                  ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] italic'
              }`}
            >
              {cueLine.variant === 'box' && (
                <span className="font-mono text-[10px] uppercase tracking-wider font-bold text-[var(--accent-primary)] not-italic shrink-0">
                  Indicación
                </span>
              )}
              <span className={cueLine.variant === 'box' ? 'italic' : ''}>{cueLine.text}</span>
            </div>
          );
        }

        if (hasInlineTabTokens(line)) {
          const fragments = splitLineInlineTabs(line, {
            idPrefix: `detail-line-${idx}`,
            songTuning: tuning
          });
          return (
            <div key={idx} className="flex flex-wrap items-end gap-x-1.5 gap-y-1 my-1 leading-none">
              {fragments.map((frag, fIdx) => {
                if (frag.type === 'tab' && frag.tab) {
                  if (!showChords) return null;
                  const displayedTab =
                    capoFret > 0 && frag.tab.instrument !== 'bass'
                      ? transposeTabBlock(frag.tab, -capoFret)
                      : frag.tab;
                  return (
                    <TabDiagramBlock
                      key={`tab-${fIdx}`}
                      tab={displayedTab}
                      tempo={tempo}
                      timeSignature={timeSignature}
                      compact
                    />
                  );
                }
                if (!frag.rawText) return null;
                return (
                  <span key={`txt-${fIdx}`} className="inline-flex flex-wrap items-end">
                    {renderTextFragment(frag.rawText, `l${idx}-f${fIdx}`)}
                  </span>
                );
              })}
            </div>
          );
        }

        const lineHasChords = hasChordBrackets(line);
        const lineHasCues = hasInlinePerformanceCues(line);

        if ((showChords && lineHasChords) || lineHasCues) {
          if (chordPosition === 'above' || !showChords) {
            return (
              <div key={idx} className="flex flex-wrap items-end my-1 font-mono leading-none">
                {renderTextFragment(line, `l${idx}`)}
              </div>
            );
          }

          return (
            <p
              key={idx}
              className="leading-relaxed font-mono text-[var(--text-primary)] flex flex-wrap items-baseline gap-1 my-1"
            >
              {renderTextFragment(line, `l${idx}`)}
            </p>
          );
        }

        return (
          <p
            key={idx}
            className={`leading-relaxed font-serif text-[var(--text-secondary)] my-1 ${
              fontSize === 'sm' ? 'text-sm' : fontSize === 'lg' ? 'text-lg' : 'text-base'
            }`}
          >
            {line}
          </p>
        );
      })}
    </div>
  );
};


