import React, { useEffect, useMemo, useState } from 'react';
import { Volume2 } from 'lucide-react';
import {
  FrettedVoicing,
  StringLabelMode,
  resolveGuitarTuning
} from '../lib/music/chordDiagrams';
import { playChordPreview } from '../lib/audio/chordSynth';
import { useChordPositions } from '../hooks/useChordPositions';
import { ChordPositionSelector, ChordPositionInfo } from './ChordPositionSelector';
import {
  ChordDiagramCard as OriginalChordDiagramCard,
  ChordDiagramCardProps,
  FrettedDiagramSvg
} from './ChordDiagramCard';

export interface EnhancedChordDiagramCardProps extends ChordDiagramCardProps {
  showMultiplePositions?: boolean;
  showPositionInfo?: boolean;
  stringLabelMode?: StringLabelMode;
  referenceKey?: string;
  targetBaseFret?: number;
  targetLowestMidi?: number;
  targetCentroidMidi?: number;
  previousFrets?: number[];
}

/**
 * Enhanced Chord Diagram Card that supports multiple positions from the chord dictionary.
 * Reuses FrettedDiagramSvg for consistent rendering, sounding note labels, and Roman-numeral degrees.
 * Falls back to the dynamic ChordDiagramCard if no dictionary data is available.
 */
export const EnhancedChordDiagramCard: React.FC<EnhancedChordDiagramCardProps> = ({
  chord,
  instrument,
  tuning,
  soundingChord,
  functionalLabel,
  stringLabelMode = 'notes',
  referenceKey,
  highlighted = false,
  compact = false,
  onSelect,
  voicingOverride,
  positionLabel,
  targetBaseFret,
  targetLowestMidi,
  targetCentroidMidi,
  previousFrets,
  showMultiplePositions = true,
  showPositionInfo = false
}) => {
  const { positions, selectedPosition, setSelectedPosition } =
    useChordPositions({
      chord,
      tuning,
      targetBaseFret,
      targetLowestMidi,
      targetCentroidMidi,
      previousFrets
    });

  const [localLabelMode, setLocalLabelMode] = useState<StringLabelMode | null>(null);
  useEffect(() => {
    setLocalLabelMode(null);
  }, [stringLabelMode]);
  const effectiveLabelMode = localLabelMode ?? stringLabelMode;

  const tuningSpec = useMemo(() => resolveGuitarTuning(tuning), [tuning]);

  const currentPosition = positions[selectedPosition] ?? positions[0];

  const currentVoicing: FrettedVoicing | null = useMemo(() => {
    if (instrument !== 'guitar' || !currentPosition) return null;
    const positive = currentPosition.frets.filter(f => f > 0);
    const maxF = positive.length > 0 ? Math.max(...positive) : 1;
    const minF = positive.length > 0 ? Math.min(...positive) : 1;
    const baseFret =
      currentPosition.baseFret >= 1
        ? currentPosition.baseFret
        : maxF <= 4
        ? 1
        : minF;

    const midiNotes = currentPosition.frets
      .map((f, s) => (f >= 0 ? tuningSpec.openMidi[s] + f : -1))
      .filter(n => n >= 0);

    return {
      chord: soundingChord || chord,
      instrument: 'guitar',
      frets: currentPosition.frets,
      baseFret,
      barre: currentPosition.barre ?? undefined,
      midiNotes,
      stringNames: tuningSpec.stringNames
    };
  }, [instrument, currentPosition, tuningSpec, soundingChord, chord]);

  // If no dictionary data for guitar (or using ukulele/piano), use dynamic ChordDiagramCard
  if (instrument !== 'guitar' || !currentPosition || !currentVoicing) {
    return (
      <OriginalChordDiagramCard
        chord={chord}
        instrument={instrument}
        tuning={tuning}
        soundingChord={soundingChord}
        functionalLabel={functionalLabel}
        stringLabelMode={effectiveLabelMode}
        referenceKey={referenceKey}
        voicingOverride={voicingOverride}
        positionLabel={positionLabel}
        highlighted={highlighted}
        compact={compact}
        onSelect={onSelect}
      />
    );
  }

  return (
    <div className={`w-full flex flex-col items-center ${compact ? 'gap-1.5' : 'gap-2.5'}`}>
      {/* Main chord diagram card */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => {
          playChordPreview(soundingChord || chord, instrument, tuning, 0, currentVoicing);
          onSelect?.(chord);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            playChordPreview(soundingChord || chord, instrument, tuning, 0, currentVoicing);
            onSelect?.(chord);
          }
        }}
        className={`group w-full flex flex-col items-center rounded-xl border transition-all cursor-pointer ${
          compact ? 'px-2.5 py-2' : 'px-4 py-3'
        } ${
          highlighted
            ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)] shadow-sm'
            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--accent-border)] hover:bg-[var(--bg-surface-subtle)]'
        }`}
        title={`Pulsa para escuchar ${soundingChord || chord} (${currentPosition.name})`}
      >
        <div className="w-full flex items-center justify-between gap-1.5 mb-1">
          <span className="font-mono font-bold text-sm text-[var(--accent-primary)]">
            {chord}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLocalLabelMode((prev) =>
                  (prev ?? stringLabelMode) === 'notes' ? 'roman' : 'notes'
                );
              }}
              className="px-1.5 py-0.5 rounded text-[10px] font-mono border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
              title="Alternar entre notas que suenan y grados romanos de la escala"
            >
              {effectiveLabelMode === 'roman' ? 'I–V' : 'Notas'}
            </button>
            <Volume2 className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-[var(--accent-primary)] transition-colors" />
          </div>
        </div>

        {functionalLabel && (
          <span className="text-[10px] font-mono text-[var(--text-muted)] mb-1">
            {functionalLabel}
          </span>
        )}

        <div className="font-mono text-[10px] text-[var(--text-muted)] mb-1.5 font-semibold text-center">
          {currentPosition.name}
        </div>

        <FrettedDiagramSvg
          voicing={currentVoicing}
          tuning={tuning}
          stringLabelMode={effectiveLabelMode}
          referenceKey={referenceKey}
          compact={compact}
        />

        {soundingChord && soundingChord !== chord && (
          <span className="mt-1 text-[10px] font-mono text-[var(--text-muted)]">
            Suena: {soundingChord}
          </span>
        )}
      </div>

      {/* Position selector */}
      {showMultiplePositions && positions.length > 1 && (
        <ChordPositionSelector
          positions={positions}
          selectedPosition={selectedPosition}
          onSelectPosition={setSelectedPosition}
          compact={compact}
        />
      )}

      {/* Optional position info */}
      {showPositionInfo && (
        <div className="w-full bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-lg p-2.5">
          <ChordPositionInfo position={currentPosition} compact={compact} />
        </div>
      )}
    </div>
  );
};
