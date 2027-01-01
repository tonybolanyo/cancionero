import React, { useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Eraser,
  Feather,
  Guitar,
  MessageSquareText,
  MoveHorizontal,
  Music,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Undo2,
  UploadCloud,
  Volume2,
  Wand2
} from 'lucide-react';
import { SavedAudioAnalysis } from '../../types/song';
import { formatLrcTimestamp } from '../../types/lyrics';
import {
  areSegmentsChordOrCueOnly,
  formatChordSegmentLyricText,
  hasChordBrackets,
  hasInlinePerformanceCues,
  parseLyricLineWithCues,
  parsePerformanceCueLine,
  PERFORMANCE_CUE_PRESETS
} from '../../lib/lyrics/performanceCues';
import { SONGWRITING_TEMPLATES } from '../../utils/songwriterHelper';
import {
  HarmonicChordEntry,
  MUSICAL_MODE_LABELS,
  MusicalMode,
  ChordSuggestion
} from '../../lib/music/harmonyEngine';
import { playChordPreview } from '../../lib/audio/chordSynth';
import { SectionProgression } from '../../lib/music/midiExporter';
import { PoeticAnalysisSummary } from '../../lib/lyrics/poeticAnalysis';
import {
  EditorVerseLine,
  SuggestedChordOption,
  formatVerseStampLabel
} from '../../lib/lyrics/tapToSync';
import {
  hasInlineTabTokens,
  ParsedTabBlock,
  parseLyricsDocumentBlocks,
  splitLineInlineTabs
} from '../../lib/music/tabNotation';
import { TabDiagramBlock } from '../TabDiagramBlock';
import { RhythmPatternBlock } from '../RhythmPatternBlock';
import { TabBuilderModal } from './TabBuilderModal';
import { GuitarTabTranscriberModal } from './GuitarTabTranscriberModal';
import { ChordSyllableMover } from './ChordSyllableMover';
import { TabInsertionTarget } from '../../utils/tabInsertion';

export interface LyricsChordEditorProps {
  keySignature: string;
  tempo: string;
  tuning: string;
  musicalMode: MusicalMode | 'auto';
  onMusicalModeChange: (mode: MusicalMode | 'auto') => void;
  chordPaletteTab: HarmonicChordEntry['category'];
  onChordPaletteTabChange: (tab: HarmonicChordEntry['category']) => void;
  activeCategoryChords: HarmonicChordEntry[];
  onInsertChordAtCursor: (chordName: string) => void;
  customChordInput: string;
  onCustomChordInputChange: (val: string) => void;
  onAddCustomChord: () => void;
  onInsertSection: (sectionName: string) => void;
  onInsertCue: (cueText: string, mode: 'inline' | 'block' | 'box') => void;
  onInsertTab: (snippet: string, target?: TabInsertionTarget) => void;
  cursorOffset?: number;
  onApplyTemplate: (templateId: string) => void;
  onOpenLyricsGenerator?: () => void;
  hasDetectedChords: boolean;
  detectedChordsCount: number;
  onInsertDetectedChords: () => void;
  canUndoChordInsertion: boolean;
  onUndoChordInsertion: () => void;
  onStripChords: () => void;
  lastChordBeforeCursor: string | null;
  contextualNextChords: ChordSuggestion[];
  showStandPreview: boolean;
  onShowStandPreviewChange: (show: boolean) => void;
  savedAudioAnalysis: SavedAudioAnalysis | null;
  showPoeticAnalysis: boolean;
  onTogglePoeticAnalysis: (show: boolean) => void;
  poeticAnalysis: PoeticAnalysisSummary | null;
  linesCount: number;
  lyricsTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  lyrics: string;
  onLyricsChange: (val: string) => void;
  onUpdateCursorPosition: () => void;
  sectionProgressions: SectionProgression[];
  playingProgressionId: string | null;
  activeProgressionStep: { id: string; index: number } | null;
  onToggleProgression: (progId: string, chords: string[]) => void;
  onExportCurrentMidi: () => void;
  // Tap-to-Sync live assistant props
  isTapSyncMode: boolean;
  onToggleTapSyncMode: () => void;
  tapSyncAutoChord: boolean;
  onTapSyncAutoChordChange: (enabled: boolean) => void;
  tapSyncVerses: EditorVerseLine[];
  activeTapVerseIndex: number;
  onSelectTapVerse: (index: number) => void;
  onTapSyncStampLine: (withSuggestedChord?: boolean) => void;
  onTapSyncPlaceChord: (chordName: string, advance?: boolean) => void;
  onTapSyncUndo: () => void;
  canTapSyncUndo: boolean;
  suggestedChordsAtPlayhead: SuggestedChordOption[];
  audioUrl: string;
  isPlayingLocalAudio: boolean;
  audioCurrentTime: number;
  audioDuration: number;
  onToggleLocalAudio: () => void;
  onSeekAudio: (seconds: number) => void;
  onRequestAudioUpload: () => void;
  tapSyncPanelRef?: React.RefObject<HTMLDivElement | null>;
  activeAudioFile?: File | null;
  timeSignature?: string;
  hasServerApiKey?: boolean | null;
  backendConsent?: boolean;
  onBackendConsentChange?: (val: boolean) => void;
}

export const LyricsChordEditor: React.FC<LyricsChordEditorProps> = ({
  keySignature,
  tempo,
  tuning,
  musicalMode,
  onMusicalModeChange,
  chordPaletteTab,
  onChordPaletteTabChange,
  activeCategoryChords,
  onInsertChordAtCursor,
  customChordInput,
  onCustomChordInputChange,
  onAddCustomChord,
  onInsertSection,
  onInsertCue,
  onInsertTab,
  cursorOffset,
  onApplyTemplate,
  onOpenLyricsGenerator,
  hasDetectedChords,
  detectedChordsCount,
  onInsertDetectedChords,
  canUndoChordInsertion,
  onUndoChordInsertion,
  onStripChords,
  lastChordBeforeCursor,
  contextualNextChords,
  showStandPreview,
  onShowStandPreviewChange,
  savedAudioAnalysis,
  showPoeticAnalysis,
  onTogglePoeticAnalysis,
  poeticAnalysis,
  linesCount,
  lyricsTextareaRef,
  lyrics,
  onLyricsChange,
  onUpdateCursorPosition,
  sectionProgressions,
  playingProgressionId,
  activeProgressionStep,
  onToggleProgression,
  onExportCurrentMidi,
  isTapSyncMode,
  onToggleTapSyncMode,
  tapSyncAutoChord,
  onTapSyncAutoChordChange,
  tapSyncVerses,
  activeTapVerseIndex,
  onSelectTapVerse,
  onTapSyncStampLine,
  onTapSyncPlaceChord,
  onTapSyncUndo,
  canTapSyncUndo,
  suggestedChordsAtPlayhead,
  audioUrl,
  isPlayingLocalAudio,
  audioCurrentTime,
  audioDuration,
  onToggleLocalAudio,
  onSeekAudio,
  onRequestAudioUpload,
  tapSyncPanelRef,
  activeAudioFile = null,
  timeSignature = '4/4',
  hasServerApiKey = null,
  backendConsent,
  onBackendConsentChange
}) => {
  const [rightPaneTab, setRightPaneTab] = useState<'stand' | 'tap-sync'>('tap-sync');
  const [editorViewMode, setEditorViewMode] = useState<'text' | 'move-chords'>('text');
  const [customCueText, setCustomCueText] = useState('');
  const [customCueMode, setCustomCueMode] = useState<'inline' | 'block' | 'box'>('inline');
  const [isTabBuilderOpen, setIsTabBuilderOpen] = useState(false);
  const [isAudioTabTranscriberOpen, setIsAudioTabTranscriberOpen] = useState(false);
  const [builderSeedTab, setBuilderSeedTab] = useState<ParsedTabBlock | null>(null);

  const inlineCuePresets = PERFORMANCE_CUE_PRESETS.filter((p) => p.mode === 'inline');
  const blockCuePresets = PERFORMANCE_CUE_PRESETS.filter((p) => p.mode !== 'inline');

  const handleSubmitCustomCue = () => {
    const clean = customCueText.trim();
    if (!clean) return;
    onInsertCue(clean, customCueMode);
    setCustomCueText('');
  };

  const activeTapVerse = tapSyncVerses[activeTapVerseIndex] || null;
  const stampedVersesCount = tapSyncVerses.filter((v) => v.timestamp !== null).length;

  const parsedTempoValue = Number.isFinite(parseInt(tempo, 10)) && parseInt(tempo, 10) > 0
    ? parseInt(tempo, 10)
    : 96;

  const renderLyricsStandPreview = () => {
    const blocks = parseLyricsDocumentBlocks(lyrics, tuning);
    let currentSecId = 'section-0';
    let chordIndexInSec = 0;

    return blocks.map((block, bIdx) => {
      if (block.type === 'heading') {
        const heading = block.title;
        const matchedSec = sectionProgressions.find(
          (s) => s.title.toLowerCase() === heading.toLowerCase()
        );
        currentSecId = matchedSec?.id || `heading-${block.lineIndex}`;
        chordIndexInSec = 0;
        const isPlayingThisSec = matchedSec && playingProgressionId === matchedSec.id;

        return (
          <div
            key={`head-${bIdx}`}
            className="flex items-center justify-between gap-2 mt-5 mb-1.5 border-b border-[var(--border-subtle)] pb-0.5"
          >
            <h4 className="text-xs font-mono uppercase tracking-wider text-[var(--accent-primary)] font-bold">
              {heading}
            </h4>
            {matchedSec && matchedSec.chords.length > 0 && (
              <button
                type="button"
                onClick={() => onToggleProgression(matchedSec.id, matchedSec.chords)}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono transition-colors cursor-pointer ${
                  isPlayingThisSec
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] border border-[var(--border-subtle)]'
                }`}
                title={
                  isPlayingThisSec
                    ? 'Detener progresión'
                    : `Escuchar progresión (${matchedSec.chords.join(' - ')})`
                }
              >
                {isPlayingThisSec ? (
                  <Square className="w-2.5 h-2.5 fill-current" />
                ) : (
                  <Volume2 className="w-2.5 h-2.5" />
                )}
                <span>{isPlayingThisSec ? 'Detener' : 'Oír'}</span>
              </button>
            )}
          </div>
        );
      }

      if (block.type === 'empty') return <div key={`empty-${bIdx}`} className="h-3" />;

      if (block.type === 'tab') {
        return (
          <TabDiagramBlock
            key={`tab-${block.tab.id}-${bIdx}`}
            tab={block.tab}
            tempo={parsedTempoValue}
            timeSignature={timeSignature}
          />
        );
      }

      if (block.type === 'rhythm') {
        return (
          <RhythmPatternBlock
            key={`rhythm-${block.rhythm.id}-${bIdx}`}
            pattern={block.rhythm}
            tempo={parsedTempoValue}
            timeSignature={timeSignature}
          />
        );
      }

      const line = block.rawLine;
      const idx = block.lineIndex;
      const metricInfo = poeticAnalysis?.lines[idx];
      const renderMetricTag = () => {
        if (!showPoeticAnalysis || !metricInfo || metricInfo.isEmpty || metricInfo.isSectionHeader) {
          return null;
        }
        const stressTooltip =
          metricInfo.stressType === 'aguda'
            ? 'Aguda (+1)'
            : metricInfo.stressType === 'esdrujula'
            ? 'Esdrújula (-1)'
            : 'Llana (0)';
        const detailTitle = `${metricInfo.verseName}: ${metricInfo.grammaticalSyllables} gram.${
          metricInfo.sinalefas > 0 ? ` - ${metricInfo.sinalefas} sinalefa(s)` : ''
        } · Final ${stressTooltip} = ${metricInfo.metricSyllables} síl. métricas`;

        return (
          <div
            className="flex items-center gap-1.5 shrink-0 font-mono text-[10px] tabular-nums select-none self-end pb-0.5"
            title={detailTitle}
          >
            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
              {metricInfo.metricSyllables} síl.
              {metricInfo.sinalefas > 0 && (
                <span className="ml-1 text-[var(--accent-primary)]">({metricInfo.sinalefas} sin.)</span>
              )}
            </span>
            {metricInfo.rhymeLetter !== '-' ? (
              <span
                className={`px-1.5 py-0.5 rounded font-bold border ${
                  metricInfo.rhymeType === 'consonante'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                }`}
                title={`Rima ${metricInfo.rhymeType}`}
              >
                {metricInfo.rhymeLetter} {metricInfo.rhymeType === 'consonante' ? 'cons' : 'ason'}
              </span>
            ) : (
              <span className="px-1.5 py-0.5 rounded text-[var(--text-muted)] border border-transparent">-</span>
            )}
          </div>
        );
      };

      const cueLine = parsePerformanceCueLine(line);
      if (cueLine) {
        return (
          <div
            key={`cue-${bIdx}`}
            className={`my-1.5 px-2.5 py-1 rounded-md border font-sans text-xs inline-flex flex-wrap items-baseline gap-1.5 max-w-full ${
              cueLine.variant === 'box'
                ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] italic'
            }`}
          >
            {cueLine.variant === 'box' && (
              <span className="font-mono text-[9px] uppercase tracking-wider font-bold text-[var(--accent-primary)] not-italic shrink-0">
                Aviso
              </span>
            )}
            <span className={cueLine.variant === 'box' ? 'italic' : ''}>{cueLine.text}</span>
          </div>
        );
      }

      const renderTextFragment = (textFragment: string, keyPrefix: string) => {
        if (hasChordBrackets(textFragment) || hasInlinePerformanceCues(textFragment)) {
          const segments = parseLyricLineWithCues(textFragment, { includeChords: true });
          const chordOnlyRow = areSegmentsChordOrCueOnly(segments);

          if (chordOnlyRow) {
            return segments.map((segment, sIdx) => {
              if (!segment.chord && !segment.cue) return null;
              let isStepActive = false;
              if (segment.chord) {
                const thisChordIdx = chordIndexInSec;
                chordIndexInSec++;
                isStepActive =
                  activeProgressionStep !== null &&
                  activeProgressionStep.id === currentSecId &&
                  activeProgressionStep.index === thisChordIdx;
              }
              return (
                <span
                  key={`${keyPrefix}-${sIdx}`}
                  className="inline-flex items-center gap-1 mr-2 my-0.5 min-h-5 select-none"
                >
                  {segment.chord && (
                    <span
                      className={`inline-flex items-center text-[11px] font-bold h-4 rounded px-0.5 transition-colors ${
                        isStepActive
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                          : 'text-[var(--accent-primary)]'
                      }`}
                    >
                      {segment.chord}
                    </span>
                  )}
                  {segment.cue && (
                    <span className="inline-flex items-center px-1 rounded bg-[var(--state-warning-bg)] border border-[var(--state-warning-border)] text-[var(--state-warning-text)] font-sans italic font-medium text-[9px] leading-tight whitespace-nowrap">
                      {segment.cue}
                    </span>
                  )}
                </span>
              );
            });
          }

          return segments.map((segment, sIdx) => {
            let isStepActive = false;
            if (segment.chord) {
              const thisChordIdx = chordIndexInSec;
              chordIndexInSec++;
              isStepActive =
                activeProgressionStep !== null &&
                activeProgressionStep.id === currentSecId &&
                activeProgressionStep.index === thisChordIdx;
            }
            return (
              <span key={`${keyPrefix}-${sIdx}`} className="inline-flex flex-col mr-1">
                {segment.chord || segment.cue ? (
                  <span className="inline-flex items-center gap-1 h-4 select-none">
                    {segment.chord && (
                      <span
                        className={`text-[11px] font-bold h-3.5 rounded px-0.5 transition-colors ${
                          isStepActive
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                            : 'text-[var(--accent-primary)]'
                        }`}
                      >
                        {segment.chord}
                      </span>
                    )}
                    {segment.cue && (
                      <span className="px-1 rounded bg-[var(--state-warning-bg)] border border-[var(--state-warning-border)] text-[var(--state-warning-text)] font-sans italic font-medium text-[9px] leading-tight whitespace-nowrap">
                        {segment.cue}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-[11px] font-bold select-none h-4">{'\u00A0'}</span>
                )}
                <span className="font-serif text-sm text-[var(--text-primary)] leading-normal">
                  {formatChordSegmentLyricText(segment.text)}
                </span>
              </span>
            );
          });
        }
        return (
          <span key={`${keyPrefix}-plain`} className="font-serif text-sm text-[var(--text-secondary)] leading-relaxed">
            {textFragment}
          </span>
        );
      };

      if (hasInlineTabTokens(line)) {
        const fragments = splitLineInlineTabs(line, {
          idPrefix: `preview-inline-${idx}`,
          songTuning: tuning
        });
        return (
          <div key={`inline-tab-${bIdx}`} className="flex items-end justify-between gap-3 my-0.5">
            <div className="flex flex-wrap items-end gap-1.5 min-w-0">
              {fragments.map((frag, fIdx) =>
                frag.type === 'tab' && frag.tab ? (
                  <TabDiagramBlock
                    key={`it-${bIdx}-${fIdx}`}
                    tab={frag.tab}
                    tempo={parsedTempoValue}
                    timeSignature={timeSignature}
                    compact
                  />
                ) : (
                  <span key={`txt-${bIdx}-${fIdx}`} className="inline-flex flex-wrap items-end font-mono leading-none">
                    {renderTextFragment(frag.rawText || '', `frag-${bIdx}-${fIdx}`)}
                  </span>
                )
              )}
            </div>
            {renderMetricTag()}
          </div>
        );
      }

      if (hasChordBrackets(line) || hasInlinePerformanceCues(line)) {
        return (
          <div key={`line-${bIdx}`} className="flex items-end justify-between gap-3 my-0.5">
            <div className="flex flex-wrap items-end font-mono leading-none min-w-0">
              {renderTextFragment(line, `line-${bIdx}`)}
            </div>
            {renderMetricTag()}
          </div>
        );
      }

      return (
        <div key={`plain-${bIdx}`} className="flex items-baseline justify-between gap-3 my-0.5">
          <p className="font-serif text-sm text-[var(--text-secondary)] leading-relaxed min-w-0">
            {line}
          </p>
          {renderMetricTag()}
        </div>
      );
    });
  };

  const renderTapSyncTimelineList = () => {
    if (tapSyncVerses.length === 0) {
      return (
        <div className="p-6 text-center text-xs text-[var(--text-muted)]">
          Escribe versos en el editor para comenzar a marcar tiempos LRC y acordes en vivo.
        </div>
      );
    }

    return (
      <div className="space-y-1.5">
        {tapSyncVerses.map((verse, idx) => {
          const isCurrent = idx === activeTapVerseIndex;
          const isStamped = verse.timestamp !== null;

          return (
            <div
              key={`${verse.rawLineIndex}-${idx}`}
              onClick={() => {
                onSelectTapVerse(idx);
                if (verse.timestamp !== null) {
                  onSeekAudio(verse.timestamp);
                }
              }}
              className={`flex items-center justify-between gap-2.5 p-2 rounded-lg border transition-colors cursor-pointer ${
                isCurrent
                  ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)]'
                  : isStamped
                  ? 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--accent-border)]'
                  : 'bg-[var(--bg-surface)]/60 border-[var(--border-subtle)]/60 opacity-80 hover:opacity-100'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span className="text-[11px] font-mono text-[var(--text-muted)] w-5 text-right shrink-0 tabular-nums">
                  {idx + 1}.
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded font-mono text-[11px] tabular-nums shrink-0 border ${
                    isStamped
                      ? 'bg-[var(--bg-surface-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-semibold'
                      : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                  }`}
                >
                  {formatVerseStampLabel(verse.timestamp)}
                </span>
                <div className="min-w-0 flex-1">
                  {verse.sectionTitle && (
                    <span className="mr-1.5 text-[10px] font-mono uppercase text-[var(--text-muted)]">
                      {verse.sectionTitle} ·
                    </span>
                  )}
                  <span
                    className={`font-serif text-xs sm:text-sm truncate inline-block max-w-full align-bottom ${
                      isCurrent ? 'font-bold text-[var(--text-primary)]' : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {verse.cleanText}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {verse.chords.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[10px] font-mono font-bold text-[var(--accent-primary)]">
                    {verse.chords.map((c) => `[${c}]`).join(' ')}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col">
      {/* Dynamic Harmonic Palette + Contextual Next-Chord Suggestions + Section Anchors */}
      <div className="bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] px-4 py-2.5 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-[var(--text-primary)] mr-1 flex items-center gap-1">
              <Music className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Armonía [{keySignature}]:</span>
            </span>

            <select
              value={musicalMode}
              onChange={(e) => onMusicalModeChange(e.target.value as MusicalMode | 'auto')}
              className="px-2 py-1 text-[11px] font-medium rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer"
              title="Seleccionar modo o escala armónica"
            >
              <option value="auto">Modo automático</option>
              {(Object.keys(MUSICAL_MODE_LABELS) as MusicalMode[]).map((m) => (
                <option key={m} value={m}>
                  {MUSICAL_MODE_LABELS[m]}
                </option>
              ))}
            </select>

            <div className="flex items-center bg-[var(--bg-surface-subtle)] p-0.5 rounded border border-[var(--border-subtle)]">
              {(
                [
                  { id: 'diatonic', label: 'Diatónicos' },
                  { id: 'seventh', label: '7ª' },
                  { id: 'secondary_dominant', label: 'Dom. Sec.' },
                  { id: 'modal_interchange', label: 'Int. Modal' }
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onChordPaletteTabChange(tab.id)}
                  className={`px-2 py-0.5 rounded text-[11px] whitespace-nowrap cursor-pointer transition-colors ${
                    chordPaletteTab === tab.id
                      ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] font-semibold shadow-2xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activeCategoryChords.map((entry) => (
              <div
                key={`${entry.category}-${entry.chord}`}
                className="inline-flex items-center rounded bg-[var(--accent-subtle)] border border-[var(--accent-border)] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => onInsertChordAtCursor(entry.chord)}
                  className="px-2 py-1 text-xs font-mono font-bold text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                  title={`Insertar [${entry.chord}] (${entry.roman} · ${entry.functionLabel})`}
                >
                  {entry.chord}
                  <span className="ml-1 text-[9px] font-normal opacity-75">{entry.roman}</span>
                </button>
                <button
                  type="button"
                  onClick={() => playChordPreview(entry.chord, 'guitar', tuning)}
                  className="px-1.5 py-1 text-[var(--text-muted)] hover:text-[var(--accent-primary)] border-l border-[var(--accent-border)]/50 cursor-pointer"
                  title={`Escuchar ${entry.chord}`}
                >
                  <Volume2 className="w-3 h-3" />
                </button>
              </div>
            ))}

            <div className="flex items-center gap-1 pl-1">
              <input
                type="text"
                value={customChordInput}
                onChange={(e) => onCustomChordInputChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onAddCustomChord();
                  }
                }}
                placeholder="ej. B7, D/F#"
                className="w-20 px-1.5 py-0.5 text-xs font-mono rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
              <button
                type="button"
                onClick={onAddCustomChord}
                disabled={!customChordInput.trim()}
                className="px-1.5 py-0.5 text-xs font-semibold rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:text-[var(--accent-primary)] cursor-pointer disabled:opacity-40"
                title="Insertar acorde personalizado"
              >
                +
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[var(--text-muted)] font-medium mr-1">Sección:</span>
            {(['Intro', 'Estrofa 1', 'Estrofa 2', 'Estribillo', 'Puente', 'Coda'] as const).map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => onInsertSection(sec)}
                className="px-2 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)] text-[11px] text-[var(--text-secondary)] transition-colors cursor-pointer"
              >
                + {sec}
              </button>
            ))}

            <div className="h-4 w-px bg-[var(--border-subtle)] mx-1" />

            <select
              onChange={(e) => {
                if (e.target.value) {
                  onApplyTemplate(e.target.value);
                  e.target.value = '';
                }
              }}
              className="text-[11px] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded px-2 py-0.5 text-[var(--text-secondary)] focus:outline-none cursor-pointer"
              defaultValue=""
            >
              <option value="" disabled>
                Plantillas...
              </option>
              {SONGWRITING_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>

            {onOpenLyricsGenerator && (
              <button
                type="button"
                onClick={onOpenLyricsGenerator}
                className="px-2.5 py-0.5 text-[11px] font-semibold rounded bg-[var(--accent-subtle)] hover:bg-[var(--accent-primary)] text-[var(--accent-primary)] hover:text-[var(--accent-text)] border border-[var(--accent-border)] flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                title="Generar letra desde una descripción (Plantillas, Gemini Nano en Chrome, modelo en navegador u Ollama local)"
              >
                <Sparkles className="w-3 h-3" />
                <span>Generar letra</span>
              </button>
            )}

            {hasDetectedChords && (
              <button
                type="button"
                onClick={onInsertDetectedChords}
                className="px-2.5 py-1 text-xs font-semibold rounded bg-purple-600 hover:bg-purple-700 text-white flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                title="Insertar acordes detectados automáticamente en las sílabas exactas de la letra"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Insertar acordes ({detectedChordsCount})</span>
              </button>
            )}

            {canUndoChordInsertion && (
              <button
                type="button"
                onClick={onUndoChordInsertion}
                className="px-2.5 py-1 text-xs font-semibold rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/40 flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
                title="Deshacer la inserción de acordes y restaurar la letra anterior"
              >
                <Undo2 className="w-3.5 h-3.5 text-amber-500" />
                <span>Deshacer</span>
              </button>
            )}

            <button
              type="button"
              onClick={onStripChords}
              className="p-1 rounded text-[var(--text-muted)] hover:text-rose-500 hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
              title="Eliminar todos los acordes [C] para dejar solo la poesía"
            >
              <Eraser className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Contextual Next-Chord Suggestions Bar */}
        <div className="pt-1.5 border-t border-[var(--border-subtle)]/70 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="text-[var(--text-muted)] font-medium">
            {lastChordBeforeCursor
              ? `Tras [${lastChordBeforeCursor}], próximo acorde probable:`
              : 'Sugerencia armónica inicial:'}
          </span>
          {contextualNextChords.map((sug) => (
            <button
              key={`sug-${sug.chord}-${sug.reason}`}
              type="button"
              onClick={() => onInsertChordAtCursor(sug.chord)}
              onContextMenu={(e) => {
                e.preventDefault();
                playChordPreview(sug.chord, 'guitar', tuning);
              }}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[var(--text-primary)] transition-colors cursor-pointer"
              title={`Insertar [${sug.chord}] · ${sug.reason} (clic derecho para escuchar)`}
            >
              <strong className="font-mono text-[var(--accent-primary)]">{sug.chord}</strong>
              <span className="text-[10px] text-[var(--text-muted)]">{sug.reason}</span>
            </button>
          ))}
        </div>

        {/* Performance / Interpretation Cues Strip ([*nota] inline & > block cues) */}
        <div className="pt-1.5 border-t border-[var(--border-subtle)]/70 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-semibold text-[var(--text-primary)] mr-0.5 inline-flex items-center gap-1 whitespace-nowrap shrink-0">
            <MessageSquareText className="w-3.5 h-3.5 text-[var(--state-warning-text)]" />
            <span>Interpretación:</span>
          </span>

          {inlineCuePresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onInsertCue(preset.cue, preset.mode)}
              className="px-1.5 py-0.5 rounded bg-[var(--state-warning-bg)] border border-[var(--state-warning-border)] text-[var(--state-warning-text)] hover:brightness-95 font-sans italic font-medium text-[11px] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              title={`Insertar [*${preset.cue}] — ${preset.description}`}
            >
              [* {preset.label}]
            </button>
          ))}

          <div className="h-3.5 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

          {blockCuePresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onInsertCue(preset.cue, preset.mode)}
              className={`px-2 py-0.5 rounded border text-[11px] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                preset.mode === 'box'
                  ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-medium hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)]'
                  : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)] italic hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]'
              }`}
              title={`Insertar línea "${preset.mode === 'box' ? '> ! ' : '> '}${preset.cue}" — ${preset.description}`}
            >
              {preset.mode === 'box' ? `> ! ${preset.label}` : `> ${preset.label}`}
            </button>
          ))}

          <div className="flex items-center gap-1 pl-1 ml-auto">
            <select
              value={customCueMode}
              onChange={(e) => setCustomCueMode(e.target.value as 'inline' | 'block' | 'box')}
              aria-label="Tipo de nota de interpretación"
              className="px-1.5 py-0.5 text-[11px] rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] cursor-pointer shrink-0"
            >
              <option value="inline">En sílaba [*nota]</option>
              <option value="block">Bloque &gt; nota</option>
              <option value="box">Aviso &gt; ! nota</option>
            </select>
            <input
              type="text"
              value={customCueText}
              onChange={(e) => setCustomCueText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSubmitCustomCue();
                }
              }}
              placeholder={customCueMode === 'inline' ? 'ej. rubato, falsete' : 'Indicación de sección...'}
              className="w-36 px-2 py-0.5 text-[11px] rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
            <button
              type="button"
              onClick={handleSubmitCustomCue}
              disabled={!customCueText.trim()}
              className="px-2 py-0.5 text-[11px] font-semibold rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)] cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
              title="Insertar nota de interpretación en la posición del cursor"
            >
              + Nota
            </button>

            <div className="h-3.5 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

            <button
              type="button"
              onClick={() => {
                setBuilderSeedTab(null);
                setIsTabBuilderOpen(true);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              title="Abrir constructor interactivo de punteos y tablaturas SVG (Guitarra, Bajo, Ukelele)"
            >
              <Guitar className="w-3.5 h-3.5" />
              <span>+ Punteo / Tab</span>
            </button>

            <button
              type="button"
              onClick={() => setIsAudioTabTranscriberOpen(true)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)] font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              title="Transcribir un solo o arpegio de guitarra desde un stem o fragmento de audio"
            >
              <Wand2 className="w-3 h-3" />
              <span>Solo/Arpegio de Audio</span>
            </button>
          </div>
        </div>
      </div>

      {/* Inline Tap-to-Sync Live Console (above the workbench when active) */}
      {isTapSyncMode && (
        <div
          ref={tapSyncPanelRef}
          tabIndex={-1}
          aria-label="Consola Tap-to-Sync de tiempos LRC y acordes"
          className="bg-[var(--bg-surface-subtle)] border-b border-[var(--accent-border)] px-4 py-3 space-y-2.5 focus:outline-none"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[var(--accent-primary)] text-[var(--accent-text)] text-xs font-bold whitespace-nowrap">
                <Clock className="w-3.5 h-3.5" />
                <span>Tap-to-Sync en Vivo</span>
              </span>

              {audioUrl ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onToggleLocalAudio}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                    title="Reproducir o pausar maqueta (Tecla P)"
                  >
                    {isPlayingLocalAudio ? (
                      <Pause className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    ) : (
                      <Play className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    )}
                    <span>{isPlayingLocalAudio ? 'Pausar [P]' : 'Reproducir [P]'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSeekAudio(Math.max(0, audioCurrentTime - 3))}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-mono text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    title="Retroceder 3 segundos"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>-3s</span>
                  </button>

                  <span className="font-mono text-xs font-bold text-[var(--text-primary)] tabular-nums">
                    {formatLrcTimestamp(audioCurrentTime)}
                    {audioDuration > 0 && (
                      <span className="text-[var(--text-muted)] font-normal">
                        {' '}
                        / {formatLrcTimestamp(audioDuration)}
                      </span>
                    )}
                  </span>

                  {audioDuration > 0 && (
                    <input
                      type="range"
                      min={0}
                      max={audioDuration}
                      step={0.05}
                      value={Math.min(audioCurrentTime, audioDuration)}
                      onChange={(e) => onSeekAudio(parseFloat(e.target.value))}
                      aria-label="Posición de la maqueta"
                      className="w-28 sm:w-40 accent-[var(--accent-primary)] cursor-pointer"
                    />
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <span>Carga una maqueta de audio para sincronizar al vuelo.</span>
                  <button
                    type="button"
                    onClick={onRequestAudioUpload}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--accent-primary)] text-[var(--accent-text)] text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>Subir Audio</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                {stampedVersesCount}/{tapSyncVerses.length} versos con LRC
              </span>
              <button
                type="button"
                onClick={onToggleTapSyncMode}
                className="px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cerrar Tap-to-Sync [Esc]
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="flex flex-col gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectTapVerse(Math.max(0, activeTapVerseIndex - 1))}
                  disabled={activeTapVerseIndex <= 0}
                  className="p-0.5 rounded border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                  title="Verso anterior (Flecha arriba)"
                >
                  <ChevronUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSelectTapVerse(Math.min(Math.max(0, tapSyncVerses.length - 1), activeTapVerseIndex + 1))
                  }
                  disabled={activeTapVerseIndex >= tapSyncVerses.length - 1}
                  className="p-0.5 rounded border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                  title="Verso siguiente (Flecha abajo)"
                >
                  <ChevronDown className="w-3 h-3" />
                </button>
              </div>

              {activeTapVerse ? (
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                    <span className="font-bold text-[var(--accent-primary)] tabular-nums">
                      Verso {activeTapVerseIndex + 1}/{tapSyncVerses.length}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] tabular-nums">
                      {formatVerseStampLabel(activeTapVerse.timestamp)}
                    </span>
                    {activeTapVerse.chords.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] font-bold">
                        {activeTapVerse.chords.map((c) => `[${c}]`).join(' ')}
                      </span>
                    )}
                  </div>
                  <p className="font-serif text-sm font-semibold text-[var(--text-primary)] truncate">
                    {activeTapVerse.cleanText}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">No hay versos disponibles en el editor.</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={tapSyncAutoChord}
                  onChange={(e) => onTapSyncAutoChordChange(e.target.checked)}
                  className="accent-[var(--accent-primary)] cursor-pointer"
                />
                <span>Auto-acorde</span>
              </label>

              <button
                type="button"
                onClick={() => onTapSyncStampLine(tapSyncAutoChord)}
                disabled={!activeTapVerse}
                className="px-3 py-1.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                title="Asignar [mm:ss.xx] al verso activo y avanzar (Barra Espaciadora)"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Marcar Tiempo [Espacio]</span>
              </button>

              <button
                type="button"
                onClick={() => onTapSyncStampLine(true)}
                disabled={!activeTapVerse || suggestedChordsAtPlayhead.length === 0}
                className="px-2.5 py-1.5 rounded-lg bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                title={`Asignar [mm:ss.xx] e insertar [${suggestedChordsAtPlayhead[0]?.chord || ''}] (Tecla A)`}
              >
                <Music className="w-3.5 h-3.5" />
                <span>Tiempo + [{suggestedChordsAtPlayhead[0]?.chord || 'Acorde'}] [A]</span>
              </button>

              <button
                type="button"
                onClick={onTapSyncUndo}
                disabled={!canTapSyncUndo}
                className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer flex items-center gap-1 whitespace-nowrap"
                title="Deshacer último marcaje (Tecla Backspace)"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Deshacer [⌫]</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[11px] text-[var(--text-muted)] font-medium mr-1">
              Insertar acorde en verso activo (teclas 1–6):
            </span>
            {suggestedChordsAtPlayhead.map((opt, idx) => (
              <button
                key={`tap-sug-${opt.chord}-${opt.source}`}
                type="button"
                onClick={() => onTapSyncPlaceChord(opt.chord, false)}
                disabled={!activeTapVerse}
                title={`${opt.chord}${opt.reason ? ` (${opt.reason})` : ''} — Atajo tecla ${idx + 1}`}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-mono text-xs transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40 ${
                  opt.isCurrentAtPlayhead
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-bold'
                    : opt.source === 'detected'
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] border-[var(--accent-border)] font-semibold hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)]'
                    : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-border)] hover:text-[var(--accent-primary)]'
                }`}
              >
                <span className="text-[10px] opacity-75">{idx + 1}</span>
                <span>[{opt.chord}]</span>
                {opt.isCurrentAtPlayhead && (
                  <span className="text-[9px] uppercase tracking-wider opacity-90">En maqueta</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Editor Workbench: Left Code/Lyrics + Right Live Atril / Tap-to-Sync Map */}
      <div
        className={`flex-1 grid ${
          showStandPreview ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
        } divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-subtle)] min-h-[460px]`}
      >
        {/* Left: Code/Lyrics Editor or Mobile Chord-Syllable Mover */}
        <div className="flex flex-col relative bg-[var(--bg-surface)]">
          <div className="px-3 sm:px-4 py-2 bg-[var(--bg-surface-subtle)]/50 border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] font-mono flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center bg-[var(--bg-surface)] p-0.5 rounded-md border border-[var(--border-subtle)] font-sans">
                <button
                  type="button"
                  onClick={() => setEditorViewMode('text')}
                  className={`px-2 py-0.5 rounded text-[11px] cursor-pointer whitespace-nowrap transition-colors ${
                    editorViewMode === 'text'
                      ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Texto
                </button>
                <button
                  type="button"
                  onClick={() => setEditorViewMode('move-chords')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] cursor-pointer whitespace-nowrap transition-colors ${
                    editorViewMode === 'move-chords'
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                  title="Mover, cambiar o borrar acordes tocando directamente sobre cada sílaba"
                >
                  <MoveHorizontal className="w-3 h-3" />
                  <span>Mover acordes</span>
                </button>
              </div>
              {savedAudioAnalysis && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-700 dark:text-purple-300 border border-purple-500/20 font-sans">
                  Análisis guardado ({savedAudioAnalysis.key || keySignature} ·{' '}
                  {savedAudioAnalysis.tempo || tempo} BPM)
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onToggleTapSyncMode}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                  isTapSyncMode
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-semibold'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
                title="Sincronizar marcas LRC y acordes sugeridos pulsando teclas mientras suena el audio"
              >
                <Clock className="w-3 h-3" />
                <span>Tap-to-Sync</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !showPoeticAnalysis;
                  onTogglePoeticAnalysis(next);
                  if (next && !showStandPreview) {
                    onShowStandPreviewChange(true);
                  }
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                  showPoeticAnalysis
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] border-[var(--accent-border)] font-semibold'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
                title="Analizar métrica poética (sílabas, sinalefas, ley del acento final) y esquema de rimas por estrofa"
              >
                <Feather className="w-3 h-3" />
                <span>Métrica y Rima</span>
              </button>
              <span className="hidden xl:inline">
                {editorViewMode === 'move-chords'
                  ? 'Toca un acorde y luego la sílaba destino'
                  : (
                    <>Inserta <code>[Acorde]</code> justo antes de la sílaba acentuada</>
                  )}
              </span>
            </div>
          </div>

          {editorViewMode === 'move-chords' ? (
            <ChordSyllableMover
              lyrics={lyrics}
              onLyricsChange={onLyricsChange}
              tuning={tuning}
            />
          ) : (
            <div className="flex-1 flex relative">
              <div className="w-10 py-3 bg-[var(--bg-surface-subtle)]/30 border-r border-[var(--border-subtle)] select-none text-right pr-2 font-mono text-[11px] text-[var(--text-muted)]/60 leading-relaxed overflow-hidden">
                {Array.from({ length: Math.max(linesCount, 18) }, (_, i) => (
                  <div key={i + 1}>{i + 1}</div>
                ))}
              </div>

              <textarea
                ref={lyricsTextareaRef}
                value={lyrics}
                onChange={(e) => {
                  onLyricsChange(e.target.value);
                  onUpdateCursorPosition();
                }}
                onKeyUp={onUpdateCursorPosition}
                onClick={onUpdateCursorPosition}
                onSelect={onUpdateCursorPosition}
                placeholder="Escribe versos, acordes [Am], notas puntuales [*hablado] y notas de sección > Dinámica: pp"
                className="flex-1 p-3 font-mono text-xs sm:text-sm bg-transparent text-[var(--text-primary)] leading-relaxed resize-none focus:outline-none"
                spellCheck={false}
              />
            </div>
          )}
        </div>

        {/* Right: Live Stand Preview / Tap-to-Sync Guide */}
        {showStandPreview && (
          <div className="flex flex-col bg-[var(--bg-surface-subtle)]/30">
            <div className="px-4 py-2 bg-[var(--bg-surface-subtle)]/70 border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] font-mono flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {isTapSyncMode ? (
                  <div className="flex items-center bg-[var(--bg-surface)] p-0.5 rounded border border-[var(--border-subtle)]">
                    <button
                      type="button"
                      onClick={() => setRightPaneTab('tap-sync')}
                      className={`px-2 py-0.5 rounded text-[11px] cursor-pointer whitespace-nowrap ${
                        rightPaneTab === 'tap-sync'
                          ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-bold'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Guía Tap-to-Sync
                    </button>
                    <button
                      type="button"
                      onClick={() => setRightPaneTab('stand')}
                      className={`px-2 py-0.5 rounded text-[11px] cursor-pointer whitespace-nowrap ${
                        rightPaneTab === 'stand'
                          ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-bold'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Atril en Vivo
                    </button>
                  </div>
                ) : (
                  <span className="flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
                    <BookOpen className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    <span>Atril en Vivo</span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {sectionProgressions.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const allChords = sectionProgressions.flatMap((s) => s.chords);
                        onToggleProgression('__full_song__', allChords);
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] transition-colors cursor-pointer ${
                        playingProgressionId === '__full_song__'
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-semibold'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--accent-primary)]'
                      }`}
                      title="Reproducir progresión armónica completa al tempo configurado"
                    >
                      {playingProgressionId === '__full_song__' ? (
                        <Square className="w-2.5 h-2.5 fill-current" />
                      ) : (
                        <Volume2 className="w-3 h-3 text-[var(--accent-primary)]" />
                      )}
                      <span>{playingProgressionId === '__full_song__' ? 'Detener' : 'Oír progresión'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onExportCurrentMidi}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[10px] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] cursor-pointer"
                      title="Exportar progresión armónica a archivo MIDI (.mid)"
                    >
                      <Download className="w-2.5 h-2.5" />
                      <span>MIDI</span>
                    </button>
                  </>
                )}
                <span className="font-bold text-[var(--accent-primary)]">Tono: {keySignature}</span>
              </div>
            </div>

            {showPoeticAnalysis && poeticAnalysis && poeticAnalysis.totalVerses > 0 && (
              <div className="px-4 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2 font-mono tabular-nums text-[var(--text-secondary)]">
                  <Feather className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>{poeticAnalysis.totalVerses} versos</span>
                  {poeticAnalysis.dominantMetricLength && (
                    <span>
                      · Dominante:{' '}
                      <strong className="text-[var(--text-primary)]">
                        {poeticAnalysis.dominantMetricLength} síl.
                      </strong>
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                  {poeticAnalysis.stanzas.map((st, sIdx) => (
                    <span
                      key={st.stanzaIndex}
                      className="px-1.5 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                      title={st.title || `Estrofa ${sIdx + 1}`}
                    >
                      {st.title ? `${st.title}: ` : `E${sIdx + 1}: `}
                      <strong className="text-[var(--accent-primary)]">{st.scheme}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex-1 p-5 overflow-y-auto max-h-[580px] space-y-1">
              {isTapSyncMode && rightPaneTab === 'tap-sync'
                ? renderTapSyncTimelineList()
                : renderLyricsStandPreview()}
            </div>
          </div>
        )}
      </div>

      <TabBuilderModal
        isOpen={isTabBuilderOpen}
        onClose={() => setIsTabBuilderOpen(false)}
        tuning={tuning}
        tempo={parsedTempoValue}
        timeSignature={timeSignature}
        lyrics={lyrics}
        cursorOffset={cursorOffset}
        initialTab={builderSeedTab}
        onOpenAudioTranscriber={() => setIsAudioTabTranscriberOpen(true)}
        onInsertTab={onInsertTab}
      />

      <GuitarTabTranscriberModal
        isOpen={isAudioTabTranscriberOpen}
        onClose={() => setIsAudioTabTranscriberOpen(false)}
        tuning={tuning}
        tempo={parsedTempoValue}
        timeSignature={timeSignature}
        keySignature={keySignature}
        lyrics={lyrics}
        cursorOffset={cursorOffset}
        songAudioFile={activeAudioFile}
        songAudioUrl={audioUrl}
        hasServerApiKey={hasServerApiKey}
        backendConsent={backendConsent}
        onBackendConsentChange={onBackendConsentChange}
        onInsertTab={onInsertTab}
        onOpenInBuilder={(tab) => {
          setBuilderSeedTab(tab);
          setIsTabBuilderOpen(true);
        }}
      />
    </div>
  );
};

