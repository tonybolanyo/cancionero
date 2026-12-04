import React, { useMemo, useState } from 'react';
import { Volume2, Guitar, Piano, Sparkles, Music, RefreshCw } from 'lucide-react';
import {
  ChordVoicing,
  FrettedVoicing,
  PianoVoicing,
  InstrumentType,
  CapoSuggestion,
  StringLabelMode,
  AudioChordContextHint,
  SavedChordVoicingOverride,
  getChordVoicing,
  getFrettedStringDetails,
  getPianoNoteDetails,
  resolveGuitarTuning,
  suggestOptimalCapo,
  chordShapeWithCapo,
  resolveSongChordVoicings
} from '../lib/music/chordDiagrams';
import { chordToFunctionalSymbol } from '../lib/music/harmonyEngine';
import { playChordPreview } from '../lib/audio/chordSynth';
import { AccidentalPreference } from '../utils/markdownParser';

export type HarmonicNotationView = 'chords' | 'roman' | 'nashville';

export interface FrettedSvgProps {
  voicing: FrettedVoicing;
  tuning?: string;
  stringLabelMode?: StringLabelMode;
  referenceKey?: string;
  compact?: boolean;
}

export const FrettedDiagramSvg: React.FC<FrettedSvgProps> = ({
  voicing,
  tuning,
  stringLabelMode = 'notes',
  referenceKey,
  compact = false
}) => {
  const numStrings = voicing.frets.length;
  const positiveFrets = voicing.frets.filter(f => f > 0);
  const minPositive = positiveFrets.length > 0 ? Math.min(...positiveFrets) : 1;
  const maxPositive = positiveFrets.length > 0 ? Math.max(...positiveFrets) : 1;
  const safeBaseFret =
    voicing.baseFret >= 1 ? voicing.baseFret : maxPositive <= 4 ? 1 : minPositive;

  const maxRelFret = positiveFrets.reduce(
    (max, f) => Math.max(max, f - safeBaseFret + 1),
    4
  );
  const numFrets = Math.max(4, Math.min(6, maxRelFret));

  const width = compact
    ? numStrings === 4 ? 92 : 120
    : numStrings === 4 ? 108 : 144;
  const padLeft = compact ? 20 : 24;
  const padRight = compact ? 10 : 14;
  const padTop = compact ? 18 : 20;
  const fretStep = compact ? 14.5 : 17;
  const gridW = width - padLeft - padRight;
  const gridH = numFrets * fretStep;
  const padBottom = compact ? 16 : 26;
  const height = padTop + gridH + padBottom;

  const stringStep = gridW / Math.max(1, numStrings - 1);
  const dotR = compact ? 3.8 : 4.5;

  const stringDetails = useMemo(
    () => getFrettedStringDetails(voicing, tuning, referenceKey),
    [voicing, tuning, referenceKey]
  );

  // Validate barre geometry before drawing
  const barreBounds = useMemo(() => {
    if (!voicing.barre || voicing.barre < safeBaseFret) return null;
    const relFret = voicing.barre - safeBaseFret + 1;
    if (relFret < 1 || relFret > numFrets) return null;
    const firstIdx = voicing.frets.findIndex(f => f === voicing.barre);
    let lastIdx = -1;
    for (let i = voicing.frets.length - 1; i >= 0; i--) {
      if (voicing.frets[i] === voicing.barre) {
        lastIdx = i;
        break;
      }
    }
    if (firstIdx < 0 || lastIdx <= firstIdx) return null;
    return { relFret, firstIdx, lastIdx };
  }, [voicing.barre, voicing.frets, safeBaseFret, numFrets]);

  const sizeClass = compact
    ? numStrings === 4 ? 'w-[92px] h-auto' : 'w-[118px] h-auto'
    : numStrings === 4 ? 'w-[108px] h-auto' : 'w-[144px] h-auto';

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={sizeClass}
      aria-label={`Diagrama de ${voicing.chord}`}
    >
      {/* Horizontal fret wires */}
      {Array.from({ length: numFrets + 1 }, (_, f) => {
        // Avoid drawing fret wire 0 underneath/over the nut when baseFret <= 1
        if (f === 0 && safeBaseFret <= 1) return null;
        return (
          <line
            key={`fret-${f}`}
            x1={padLeft}
            y1={padTop + f * fretStep}
            x2={padLeft + gridW}
            y2={padTop + f * fretStep}
            stroke="var(--border-medium)"
            strokeWidth={f === 0 && safeBaseFret > 1 ? 1.6 : 1}
          />
        );
      })}

      {/* Nut or base fret label */}
      {safeBaseFret <= 1 ? (
        <rect
          x={padLeft - 0.5}
          y={padTop - 2.5}
          width={gridW + 1}
          height={3.2}
          rx={1}
          fill="var(--text-primary)"
        />
      ) : (
        <text
          x={padLeft - 5}
          y={padTop + fretStep * 0.5 + 3}
          fontSize={compact ? '8' : '8.5'}
          fontFamily="monospace"
          fontWeight="bold"
          textAnchor="end"
          fill="var(--accent-primary)"
        >
          {safeBaseFret}fr
        </text>
      )}

      {/* Vertical strings */}
      {Array.from({ length: numStrings }, (_, s) => (
        <line
          key={`str-${s}`}
          x1={padLeft + s * stringStep}
          y1={padTop}
          x2={padLeft + s * stringStep}
          y2={padTop + gridH}
          stroke="var(--text-muted)"
          strokeWidth={1 + (numStrings - s) * 0.13}
          opacity={0.7}
        />
      ))}

      {/* Optional Barre indicator */}
      {barreBounds && (
        <rect
          x={padLeft + barreBounds.firstIdx * stringStep - dotR}
          y={padTop + (barreBounds.relFret - 0.5) * fretStep - dotR}
          width={(barreBounds.lastIdx - barreBounds.firstIdx) * stringStep + dotR * 2}
          height={dotR * 2}
          rx={dotR}
          fill="var(--accent-primary)"
          opacity={0.92}
        />
      )}

      {/* Finger dots + O / X markers */}
      {voicing.frets.map((fret, s) => {
        const x = padLeft + s * stringStep;
        const detail = stringDetails[s];
        const isRoot = detail?.isRoot ?? false;

        if (fret === -1) {
          return (
            <text
              key={`x-${s}`}
              x={x}
              y={padTop - 6.5}
              fontSize={compact ? '8.5' : '9.5'}
              fontFamily="monospace"
              fontWeight="bold"
              textAnchor="middle"
              fill="var(--text-muted)"
            >
              ×
            </text>
          );
        }
        if (fret === 0) {
          return (
            <circle
              key={`o-${s}`}
              cx={x}
              cy={padTop - 9.5}
              r={compact ? 2.8 : 3.2}
              fill="none"
              stroke={isRoot ? 'var(--accent-primary)' : 'var(--text-secondary)'}
              strokeWidth={isRoot ? 1.8 : 1.3}
            />
          );
        }

        const relFret = fret - safeBaseFret + 1;
        if (relFret < 1 || relFret > numFrets) return null;
        const y = padTop + (relFret - 0.5) * fretStep;
        const isInsideBarre =
          barreBounds !== null &&
          fret === voicing.barre &&
          s >= barreBounds.firstIdx &&
          s <= barreBounds.lastIdx;

        return (
          <g key={`dot-${s}`}>
            {!isInsideBarre && (
              <circle
                cx={x}
                cy={y}
                r={dotR}
                fill="var(--accent-primary)"
                stroke="var(--bg-surface)"
                strokeWidth={0.9}
              />
            )}
            {isRoot && (
              <circle
                cx={x}
                cy={y}
                r={compact ? 1.5 : 1.8}
                fill="var(--bg-surface)"
              />
            )}
          </g>
        );
      })}

      {/* Per-string sounding note OR Roman-numeral scale degree */}
      {stringDetails.map((detail, s) => {
        const x = padLeft + s * stringStep;
        const isMuted = detail.fret < 0;
        const label = stringLabelMode === 'roman' ? detail.romanDegree : detail.noteName;
        const fontSize = compact
          ? label.length >= 3 ? '6.5' : '7.4'
          : label.length >= 3 ? '7.3' : '8.3';

        return (
          <text
            key={`snd-${s}`}
            x={x}
            y={padTop + gridH + (compact ? 11 : 12)}
            fontSize={fontSize}
            fontFamily="monospace"
            fontWeight={detail.isRoot && !isMuted ? 'bold' : '600'}
            textAnchor="middle"
            fill={
              isMuted
                ? 'var(--text-muted)'
                : detail.isRoot
                ? 'var(--accent-primary)'
                : 'var(--text-primary)'
            }
            opacity={isMuted ? 0.5 : 1}
          >
            {label}
          </text>
        );
      })}

      {/* Subtle open-string tuning reference row (non-compact) */}
      {!compact &&
        voicing.stringNames.map((name, s) => (
          <text
            key={`lbl-${s}`}
            x={padLeft + s * stringStep}
            y={padTop + gridH + 22.5}
            fontSize="6.5"
            fontFamily="monospace"
            textAnchor="middle"
            fill="var(--text-muted)"
            opacity={0.62}
          >
            {name}
          </text>
        ))}
    </svg>
  );
};

export interface PianoSvgProps {
  voicing: PianoVoicing;
  stringLabelMode?: StringLabelMode;
  referenceKey?: string;
  compact?: boolean;
}

const WHITE_KEY_PCS = [0, 2, 4, 5, 7, 9, 11]; // C D E F G A B
const BLACK_KEY_OFFSETS: Array<{ pc: number; afterWhiteIndex: number }> = [
  { pc: 1, afterWhiteIndex: 0 }, // C#
  { pc: 3, afterWhiteIndex: 1 }, // D#
  { pc: 6, afterWhiteIndex: 3 }, // F#
  { pc: 8, afterWhiteIndex: 4 }, // G#
  { pc: 10, afterWhiteIndex: 5 } // A#
];

export const PianoDiagramSvg: React.FC<PianoSvgProps> = ({
  voicing,
  stringLabelMode = 'notes',
  referenceKey,
  compact = false
}) => {
  const numOctaves = 2;
  const totalWhite = 7 * numOctaves;
  const whiteW = compact ? 10 : 12;
  const whiteH = compact ? 42 : 50;
  const blackW = compact ? 6.4 : 7.5;
  const blackH = compact ? 25 : 30;
  const width = totalWhite * whiteW + 2;
  const height = whiteH + 4;

  const bassPc = voicing.bassPitchClass;
  const rawChordSemis = voicing.midiNotes.slice(1).map(m => m - 60);
  const rootSemi = rawChordSemis[0] ?? 0;
  const isSlashChord = (rootSemi % 12 + 12) % 12 !== bassPc;

  // If slash bass is higher pitch-class than root, shift upper chord up an octave when it fits in 2 octaves
  const maxChordSemi = rawChordSemis.length > 0 ? Math.max(...rawChordSemis) : 0;
  const shiftUp = isSlashChord && rootSemi <= bassPc && maxChordSemi + 12 < 24 ? 12 : 0;

  const activeMidiSet = new Set(
    rawChordSemis.map(s => ((s + shiftUp) % 24 + 24) % 24)
  );
  const bassSemi = isSlashChord ? bassPc : -1;

  const noteDetails = useMemo(
    () => getPianoNoteDetails(voicing, referenceKey),
    [voicing, referenceKey]
  );

  return (
    <div className="flex flex-col items-center gap-1.5">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={compact ? 'w-[128px] h-[44px]' : 'w-[154px] h-[52px]'}
        aria-label={`Acorde de piano ${voicing.chord}`}
      >
        {/* White keys */}
        {Array.from({ length: totalWhite }, (_, i) => {
          const oct = Math.floor(i / 7);
          const pc = WHITE_KEY_PCS[i % 7];
          const semi = oct * 12 + pc;
          const isActive = activeMidiSet.has(semi);
          const isBass = semi === bassSemi;
          const x = 1 + i * whiteW;
          return (
            <g key={`wk-${i}`}>
              <rect
                x={x}
                y={1}
                width={whiteW - 1}
                height={whiteH}
                rx={1.5}
                fill={
                  isBass
                    ? 'var(--accent-active)'
                    : isActive
                    ? 'var(--accent-primary)'
                    : '#fafaf9'
                }
                stroke="var(--border-medium)"
                strokeWidth={0.8}
              />
              {isBass ? (
                <circle
                  cx={x + (whiteW - 1) / 2}
                  cy={whiteH - 7}
                  r={2.4}
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth={1.3}
                />
              ) : isActive ? (
                <circle
                  cx={x + (whiteW - 1) / 2}
                  cy={whiteH - 7}
                  r={2.2}
                  fill="#ffffff"
                />
              ) : null}
            </g>
          );
        })}

        {/* Black keys */}
        {Array.from({ length: numOctaves }, (_, oct) =>
          BLACK_KEY_OFFSETS.map(({ pc, afterWhiteIndex }) => {
            const semi = oct * 12 + pc;
            const isActive = activeMidiSet.has(semi);
            const isBass = semi === bassSemi;
            const x = 1 + (oct * 7 + afterWhiteIndex + 1) * whiteW - blackW / 2 - 0.5;
            return (
              <g key={`bk-${oct}-${pc}`}>
                <rect
                  x={x}
                  y={1}
                  width={blackW}
                  height={blackH}
                  rx={1.2}
                  fill={
                    isBass
                      ? 'var(--accent-active)'
                      : isActive
                      ? 'var(--accent-primary)'
                      : '#1c1917'
                  }
                  stroke="#0c0a09"
                  strokeWidth={0.6}
                />
                {isBass ? (
                  <circle
                    cx={x + blackW / 2}
                    cy={blackH - 5.5}
                    r={2}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth={1.2}
                  />
                ) : isActive ? (
                  <circle
                    cx={x + blackW / 2}
                    cy={blackH - 5.5}
                    r={1.8}
                    fill="#ffffff"
                  />
                ) : null}
              </g>
            );
          })
        )}
      </svg>

      {/* Sounding notes or Roman degrees for piano */}
      <div className="flex flex-wrap items-center justify-center gap-1 max-w-[154px]">
        {noteDetails.map((n, idx) => (
          <span
            key={`${n.pitchClass}-${idx}`}
            className={`text-[9px] font-mono leading-none px-1 py-0.5 rounded ${
              n.isRoot
                ? 'text-[var(--accent-primary)] font-bold bg-[var(--accent-subtle)]'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            {stringLabelMode === 'roman' ? n.romanDegree : n.noteName}
          </span>
        ))}
      </div>
    </div>
  );
};

export interface ChordDiagramCardProps {
  chord: string;
  instrument: InstrumentType;
  tuning?: string;
  soundingChord?: string;
  functionalLabel?: string;
  stringLabelMode?: StringLabelMode;
  referenceKey?: string;
  voicingOverride?: ChordVoicing;
  positionLabel?: string;
  candidateCount?: number;
  onCyclePosition?: () => void;
  highlighted?: boolean;
  compact?: boolean;
  onSelect?: (chord: string) => void;
}

export const ChordDiagramCard: React.FC<ChordDiagramCardProps> = ({
  chord,
  instrument,
  tuning,
  soundingChord,
  functionalLabel,
  stringLabelMode = 'notes',
  referenceKey,
  voicingOverride,
  positionLabel,
  candidateCount = 1,
  onCyclePosition,
  highlighted = false,
  compact = false,
  onSelect
}) => {
  const voicing: ChordVoicing = useMemo(
    () => voicingOverride ?? getChordVoicing(chord, instrument, tuning),
    [voicingOverride, chord, instrument, tuning]
  );

  const handleClick = () => {
    playChordPreview(soundingChord || chord, instrument, tuning, 0, voicing);
    onSelect?.(chord);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleClick();
        }
      }}
      className={`group flex flex-col items-center rounded-xl border transition-all cursor-pointer shrink-0 ${
        compact ? 'px-2.5 py-2' : 'px-3.5 py-2.5'
      } ${
        highlighted
          ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)] shadow-sm'
          : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--accent-border)] hover:bg-[var(--bg-surface-subtle)]'
      }`}
      title={`Pulsa para escuchar ${soundingChord || chord} (${instrument})${positionLabel ? ` · ${positionLabel}` : ''}`}
    >
      <div className="w-full flex items-center justify-between gap-1.5 mb-0.5">
        <span className="font-mono font-bold text-xs text-[var(--accent-primary)]">
          {chord}
        </span>
        <div className="flex items-center gap-1">
          {candidateCount > 1 && onCyclePosition && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCyclePosition();
              }}
              className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
              title="Cambiar posición en el mástil"
              aria-label={`Cambiar posición de ${chord}`}
            >
              <RefreshCw className="w-3 h-3" />
            </button>
          )}
          <Volume2 className="w-3 h-3 text-[var(--text-muted)] group-hover:text-[var(--accent-primary)] transition-colors" />
        </div>
      </div>

      {(functionalLabel || positionLabel) && (
        <div className="w-full flex flex-col items-center mb-1 leading-tight">
          {functionalLabel && (
            <span className="text-[10px] font-mono text-[var(--text-muted)]">
              {functionalLabel}
            </span>
          )}
          {positionLabel && (
            <span className="text-[9.5px] font-mono text-[var(--text-secondary)] truncate max-w-[138px]">
              {positionLabel}
            </span>
          )}
        </div>
      )}

      {voicing.instrument === 'piano' ? (
        <PianoDiagramSvg
          voicing={voicing}
          stringLabelMode={stringLabelMode}
          referenceKey={referenceKey}
          compact={compact}
        />
      ) : (
        <FrettedDiagramSvg
          voicing={voicing}
          tuning={tuning}
          stringLabelMode={stringLabelMode}
          referenceKey={referenceKey}
          compact={compact}
        />
      )}

      {soundingChord && soundingChord !== chord && (
        <span className="mt-1 text-[10px] font-mono text-[var(--text-muted)]">
          Suena: {soundingChord}
        </span>
      )}
    </div>
  );
};

export interface SongChordsBarProps {
  chords: string[];
  soundingKey: string;
  tuning?: string;
  capoFret: number;
  onCapoChange: (fret: number) => void;
  instrument: InstrumentType;
  onInstrumentChange: (instrument: InstrumentType) => void;
  notationView: HarmonicNotationView;
  onNotationViewChange: (view: HarmonicNotationView) => void;
  accidentalPreference: AccidentalPreference;
  semitones?: number;
  audioAnalysisChords?: AudioChordContextHint[];
  savedVoicings?: Record<string, SavedChordVoicingOverride>;
  onSaveVoicing?: (soundingChord: string, override: SavedChordVoicingOverride) => void;
  activeChord?: string | null;
  onChordSelect?: (chord: string) => void;
  compact?: boolean;
}

export const SongChordsBar: React.FC<SongChordsBarProps> = ({
  chords,
  soundingKey,
  tuning,
  capoFret,
  onCapoChange,
  instrument,
  onInstrumentChange,
  notationView,
  onNotationViewChange,
  accidentalPreference,
  semitones = 0,
  audioAnalysisChords,
  savedVoicings,
  onSaveVoicing,
  activeChord,
  onChordSelect,
  compact = false
}) => {
  const [stringLabelMode, setStringLabelMode] = useState<StringLabelMode>('notes');
  const [degreeReference, setDegreeReference] = useState<'chord' | 'key'>('chord');
  const [sessionVoicingOverrides, setSessionVoicingOverrides] = useState<Record<string, SavedChordVoicingOverride>>({});

  const mergedSavedVoicings = useMemo(
    () => ({
      ...(savedVoicings ?? {}),
      ...sessionVoicingOverrides
    }),
    [savedVoicings, sessionVoicingOverrides]
  );

  const resolvedVoicings = useMemo(
    () =>
      resolveSongChordVoicings(chords, {
        instrument,
        tuning,
        capoFret,
        semitones,
        accidentalPreference,
        referenceKey: soundingKey,
        audioAnalysisChords,
        savedVoicings: mergedSavedVoicings
      }),
    [
      chords,
      instrument,
      tuning,
      capoFret,
      semitones,
      accidentalPreference,
      soundingKey,
      audioAnalysisChords,
      mergedSavedVoicings
    ]
  );

  const tuningSpec = useMemo(() => resolveGuitarTuning(tuning), [tuning]);
  const capoSuggestions: CapoSuggestion[] = useMemo(
    () => suggestOptimalCapo(chords, soundingKey, accidentalPreference),
    [chords, soundingKey, accidentalPreference]
  );

  const bestCapo = capoSuggestions[0];
  const showOptimalSuggestion =
    instrument === 'guitar' &&
    bestCapo &&
    bestCapo.capoFret > 0 &&
    bestCapo.openChordCount > (capoSuggestions.find(c => c.capoFret === 0)?.openChordCount ?? 0);

  if (chords.length === 0) return null;

  return (
    <div className="mb-6 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3.5">
      {/* Header Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2 min-w-0">
          <Music className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <span className="font-serif font-bold text-sm text-[var(--text-primary)]">
            Acordes del Tema
          </span>
          <span className="text-xs font-mono text-[var(--text-muted)]">
            · {chords.length} {chords.length === 1 ? 'acorde' : 'acordes'}
            {instrument === 'guitar' && ` · ${tuningSpec.label}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Instrument Selector */}
          <div className="flex items-center bg-[var(--bg-surface-subtle)] p-0.5 rounded-lg border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => onInstrumentChange('guitar')}
              className={`px-2.5 py-1 rounded text-xs whitespace-nowrap flex items-center gap-1 transition-colors cursor-pointer ${
                instrument === 'guitar'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] font-semibold shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Guitar className="w-3.5 h-3.5" />
              <span>Guitarra</span>
            </button>
            <button
              type="button"
              onClick={() => onInstrumentChange('ukulele')}
              className={`px-2.5 py-1 rounded text-xs whitespace-nowrap transition-colors cursor-pointer ${
                instrument === 'ukulele'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] font-semibold shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Ukelele
            </button>
            <button
              type="button"
              onClick={() => onInstrumentChange('piano')}
              className={`px-2.5 py-1 rounded text-xs whitespace-nowrap flex items-center gap-1 transition-colors cursor-pointer ${
                instrument === 'piano'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] font-semibold shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Piano className="w-3.5 h-3.5" />
              <span>Piano</span>
            </button>
          </div>

          {/* Harmonic Notation View Switcher */}
          <div className="flex items-center bg-[var(--bg-surface-subtle)] p-0.5 rounded-lg border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => onNotationViewChange('chords')}
              className={`px-2 py-1 rounded text-xs whitespace-nowrap transition-colors cursor-pointer ${
                notationView === 'chords'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
              title="Mostrar cifrado americano (Am, G, C...)"
            >
              Cifrado
            </button>
            <button
              type="button"
              onClick={() => onNotationViewChange('roman')}
              className={`px-2 py-1 rounded text-xs font-mono whitespace-nowrap transition-colors cursor-pointer ${
                notationView === 'roman'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] font-semibold shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
              title="Vista en grados romanos (i, bVII, bVI, V7)"
            >
              I - V - vi
            </button>
            <button
              type="button"
              onClick={() => onNotationViewChange('nashville')}
              className={`px-2 py-1 rounded text-xs font-mono whitespace-nowrap transition-colors cursor-pointer ${
                notationView === 'nashville'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] font-semibold shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
              title="Sistema Nashville (1, 5, 6m, 4)"
            >
              Nashville
            </button>
          </div>

          {/* Per-string label switcher: Notes vs Roman scale degrees */}
          <div
            className="flex items-center bg-[var(--bg-surface-subtle)] p-0.5 rounded-lg border border-[var(--border-subtle)]"
            role="group"
            aria-label="Etiqueta de notas por cuerda"
          >
            <button
              type="button"
              onClick={() => setStringLabelMode('notes')}
              className={`px-2 py-1 rounded text-xs whitespace-nowrap transition-colors cursor-pointer ${
                stringLabelMode === 'notes'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
              title="Mostrar la nota que suena en cada cuerda"
            >
              Notas
            </button>
            <button
              type="button"
              onClick={() => setStringLabelMode('roman')}
              className={`px-2 py-1 rounded text-xs font-mono whitespace-nowrap transition-colors cursor-pointer ${
                stringLabelMode === 'roman'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] font-semibold shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
              title="Mostrar grado romano en la escala (notación tipo Nashville)"
            >
              Grados I-V
            </button>
          </div>

          {stringLabelMode === 'roman' && soundingKey && (
            <button
              type="button"
              onClick={() => setDegreeReference(prev => (prev === 'chord' ? 'key' : 'chord'))}
              className="px-2 py-1 rounded-lg text-[11px] font-mono border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer whitespace-nowrap"
              title="Cambiar escala de referencia para los grados romanos"
            >
              {degreeReference === 'key' ? `Escala: ${soundingKey}` : 'Escala: Acorde'}
            </button>
          )}

          {/* Capo selector (Guitar / Ukulele) */}
          {instrument !== 'piano' && (
            <div className="flex items-center gap-1.5 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-lg px-2 py-1">
              <span className="text-[11px] font-mono text-[var(--text-muted)] whitespace-nowrap">Cejilla:</span>
              <select
                value={capoFret}
                onChange={(e) => onCapoChange(Number(e.target.value))}
                className="bg-transparent text-xs font-mono font-bold text-[var(--accent-primary)] focus:outline-none cursor-pointer"
                aria-label="Seleccionar traste de cejilla"
              >
                <option value={0}>Sin cejilla</option>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(f => (
                  <option key={f} value={f}>
                    Traste {f}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Optimal Capo Suggestion Banner */}
      {showOptimalSuggestion && capoFret !== bestCapo.capoFret && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-xs">
          <div className="flex items-center gap-2 text-[var(--text-primary)]">
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
            <span>
              Sugerencia cómoda: <strong>{bestCapo.summary}</strong> ({bestCapo.openChordCount}/{bestCapo.totalUniqueChords} acordes abiertos)
            </span>
          </div>
          <button
            type="button"
            onClick={() => onCapoChange(bestCapo.capoFret)}
            className="px-2.5 py-1 rounded bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold text-[11px] whitespace-nowrap cursor-pointer hover:bg-[var(--accent-hover)] transition-colors"
          >
            Aplicar cejilla {bestCapo.capoFret}
          </button>
        </div>
      )}

      {capoFret > 0 && instrument !== 'piano' && (
        <div className="text-xs font-mono text-[var(--text-secondary)]">
          Tono real: <strong className="text-[var(--text-primary)]">{soundingKey}</strong> · Cejilla en <strong>{capoFret}.º traste</strong> → Posturas tocadas en{' '}
          <strong className="text-[var(--accent-primary)]">
            {chordShapeWithCapo(soundingKey, capoFret, accidentalPreference)}
          </strong>
        </div>
      )}

      {/* Chord Diagrams Strip */}
      <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
        {chords.map((soundingChord) => {
          const entry = resolvedVoicings.entries[soundingChord];
          const shapeChord =
            entry?.shapeChord ??
            (capoFret > 0 && instrument !== 'piano'
              ? chordShapeWithCapo(soundingChord, capoFret, accidentalPreference)
              : soundingChord);
          const functionalLabel =
            notationView !== 'chords'
              ? chordToFunctionalSymbol(soundingChord, soundingKey, notationView)
              : chordToFunctionalSymbol(soundingChord, soundingKey, 'roman');
          const candidates = entry?.candidates ?? [];
          const currentFretsKey =
            entry?.voicing && entry.voicing.instrument !== 'piano'
              ? entry.voicing.frets.join(',')
              : '';

          const handleCyclePosition =
            candidates.length > 1
              ? () => {
                  const curIdx = candidates.findIndex(
                    (c) => c.voicing.frets.join(',') === currentFretsKey
                  );
                  const nextCandidate = candidates[(curIdx + 1) % candidates.length];
                  if (!nextCandidate) return;
                  const nextOverride: SavedChordVoicingOverride = {
                    frets: nextCandidate.voicing.frets,
                    baseFret: nextCandidate.voicing.baseFret,
                    barre: nextCandidate.voicing.barre,
                    positionName: nextCandidate.positionName,
                    chord: shapeChord
                  };
                  setSessionVoicingOverrides((prev) => ({
                    ...prev,
                    [soundingChord]: nextOverride
                  }));
                  onSaveVoicing?.(soundingChord, nextOverride);
                }
              : undefined;

          return (
            <ChordDiagramCard
              key={soundingChord}
              chord={shapeChord}
              soundingChord={soundingChord}
              instrument={instrument}
              tuning={tuning}
              functionalLabel={functionalLabel}
              stringLabelMode={stringLabelMode}
              referenceKey={stringLabelMode === 'roman' && degreeReference === 'key' ? soundingKey : undefined}
              voicingOverride={entry?.voicing}
              positionLabel={entry?.positionLabel}
              candidateCount={candidates.length}
              onCyclePosition={handleCyclePosition}
              highlighted={activeChord === soundingChord || activeChord === shapeChord}
              compact={compact}
              onSelect={onChordSelect}
            />
          );
        })}
      </div>
    </div>
  );
};
