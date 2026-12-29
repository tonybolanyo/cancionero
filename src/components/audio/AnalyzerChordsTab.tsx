import React, { useMemo, useState } from 'react';
import { BarChart3, ChevronDown, ChevronUp, Loader2, Lock, Sparkles, Unlock, X } from 'lucide-react';
import { ChordSegment, getChordConfidenceTier } from '../../lib/audio/chords';
import { MusicalSection } from '../../lib/audio/structure';
import { KeyAnalysis } from '../../lib/audio/keyAnalysis';
import { buildHarmonicPalette } from '../../lib/music/harmonyEngine';
import { AccidentalPreference, respellChord } from '../../utils/markdownParser';
import {
  CHROMATIC_NOTES_FLATS,
  CHROMATIC_NOTES_SHARPS,
  formatAnalyzerClock
} from '../../hooks/useAudioAnalyzerWorkflow';

export interface GroupedChordSection {
  id: string;
  label: string | null;
  startTime: number;
  endTime: number;
  items: Array<{ chord: ChordSegment; globalIdx: number }>;
}

export interface AnalyzerChordsTabProps {
  effectiveSections: MusicalSection[];
  effectiveChords: ChordSegment[];
  groupedChordSections: GroupedChordSection[];
  currentTime: number;
  activeChordIndex: number;
  followActiveChord: boolean;
  onToggleFollowActiveChord: () => void;
  accidentalPreference: AccidentalPreference;
  onToggleAccidentalPreference: () => void;
  onSeek: (time: number) => void;
  chordButtonRefs: React.MutableRefObject<Map<number, HTMLButtonElement>>;
  isAnalyzingKey: boolean;
  musicalNotes?: string;
  keyAnalysis: KeyAnalysis | null;
  effectiveKey?: string;
  onUpdateChord?: (index: number, nextChord: string, options?: { lock?: boolean }) => void;
  onToggleChordLock?: (index: number) => void;
  showChromaChart: boolean;
  onToggleChromaChart: () => void;
  canAnalyzeNeuralChords?: boolean;
  isAnalyzingNeuralChords?: boolean;
  neuralChordStatus?: string;
  neuralChordError?: string | null;
  neuralChordCached?: boolean;
  onAnalyzeChordsWithNeuralOnnx?: () => void;
}

export const AnalyzerChordsTab: React.FC<AnalyzerChordsTabProps> = ({
  effectiveSections,
  effectiveChords,
  groupedChordSections,
  currentTime,
  activeChordIndex,
  followActiveChord,
  onToggleFollowActiveChord,
  accidentalPreference,
  onToggleAccidentalPreference,
  onSeek,
  chordButtonRefs,
  isAnalyzingKey,
  musicalNotes,
  keyAnalysis,
  effectiveKey,
  onUpdateChord,
  onToggleChordLock,
  showChromaChart,
  onToggleChromaChart,
  canAnalyzeNeuralChords = false,
  isAnalyzingNeuralChords = false,
  neuralChordStatus = '',
  neuralChordError = null,
  neuralChordCached = false,
  onAnalyzeChordsWithNeuralOnnx
}) => {
  const [selectedChordIdx, setSelectedChordIdx] = useState<number | null>(null);

  const resolvedKeyForPalette = useMemo(() => {
    if (effectiveKey) return effectiveKey;
    if (keyAnalysis?.key) {
      return keyAnalysis.scale === 'minor' && !keyAnalysis.key.endsWith('m')
        ? `${keyAnalysis.key}m`
        : keyAnalysis.key;
    }
    return 'C';
  }, [effectiveKey, keyAnalysis?.key, keyAnalysis?.scale]);

  const diatonicSuggestions = useMemo(() => {
    try {
      return buildHarmonicPalette(resolvedKeyForPalette).diatonicTriads;
    } catch {
      return [];
    }
  }, [resolvedKeyForPalette]);

  const lowConfidenceCount = useMemo(
    () =>
      effectiveChords.filter(
        (c) => !c.locked && getChordConfidenceTier(c.confidence) === 'low'
      ).length,
    [effectiveChords]
  );

  const lockedCount = useMemo(
    () => effectiveChords.filter((c) => c.locked === true).length,
    [effectiveChords]
  );

  return (
    <div className="space-y-4">
      {/* Musical Sections */}
      {effectiveSections.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--text-primary)]">
              Estructura de la canción
            </span>
            <span className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
              {effectiveSections.length} partes · Pulsa para saltar
            </span>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {effectiveSections.map((sec) => {
              const isActive = currentTime >= sec.startTime && currentTime < sec.endTime;
              const badgeTone =
                sec.type === 'Intro'
                  ? 'border-indigo-400/50 text-indigo-600 dark:text-indigo-300'
                  : sec.type === 'Estribillo'
                  ? 'border-amber-400/60 text-amber-600 dark:text-amber-300'
                  : sec.type === 'Puente'
                  ? 'border-pink-400/60 text-pink-600 dark:text-pink-300'
                  : sec.type === 'Instrumental' || sec.type === 'Outro'
                  ? 'border-slate-400/60 text-slate-600 dark:text-slate-300'
                  : 'border-teal-400/50 text-teal-600 dark:text-teal-300';

              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => onSeek(sec.startTime)}
                  className={`min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-lg font-mono text-xs font-semibold transition-colors shrink-0 cursor-pointer flex items-center gap-2 border whitespace-nowrap ${
                    isActive
                      ? 'bg-teal-600 text-white border-teal-500'
                      : `bg-[var(--bg-surface-subtle)] ${badgeTone} hover:bg-[var(--bg-surface)]`
                  }`}
                >
                  <span className="text-[10px] opacity-75 tabular-nums">
                    {formatAnalyzerClock(sec.startTime)}
                  </span>
                  <span>{sec.label}</span>
                  {sec.isVocal === false && (
                    <span className="text-[10px] opacity-75 font-normal">Inst.</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Unified Chords Sequence */}
      {effectiveChords.length > 0 ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-xs text-[var(--text-primary)]">
                Secuencia de acordes ({effectiveChords.length})
              </span>
              {lowConfidenceCount > 0 && (
                <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400">
                  {lowConfidenceCount} dudosos (&lt;55%)
                </span>
              )}
              {lockedCount > 0 && (
                <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                  {lockedCount} fijados
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {onAnalyzeChordsWithNeuralOnnx && canAnalyzeNeuralChords && (
                <button
                  type="button"
                  onClick={onAnalyzeChordsWithNeuralOnnx}
                  disabled={isAnalyzingNeuralChords}
                  className={`min-h-[40px] sm:min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                    isAnalyzingNeuralChords
                      ? 'bg-purple-600/20 border-purple-500/50 text-purple-700 dark:text-purple-300'
                      : 'bg-[var(--bg-surface-subtle)] border-purple-500/40 text-purple-700 dark:text-purple-300 hover:bg-purple-600/10'
                  }`}
                  title={
                    neuralChordCached
                      ? 'Refinar acordes con ChordMini / BTC-170 (pesos en caché local, conserva acordes fijados)'
                      : 'Descargar (~12 MB) y refinar acordes con ChordMini / BTC-170 ONNX (conserva acordes fijados)'
                  }
                >
                  {isAnalyzingNeuralChords ? (
                    <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  ) : (
                    <Sparkles className="w-3 h-3 shrink-0" />
                  )}
                  <span>{isAnalyzingNeuralChords ? 'Analizando…' : 'BTC-170 ONNX'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onToggleFollowActiveChord}
                aria-pressed={followActiveChord}
                className={`min-h-[40px] sm:min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  followActiveChord
                    ? 'bg-purple-600/15 border-purple-500/40 text-purple-700 dark:text-purple-300'
                    : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
                title="Desplazar automáticamente al acorde que suena"
              >
                {followActiveChord ? 'Seguir: Sí' : 'Seguir: No'}
              </button>
              <button
                type="button"
                onClick={onToggleAccidentalPreference}
                className="min-h-[40px] sm:min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] cursor-pointer whitespace-nowrap"
              >
                {accidentalPreference === 'flats' ? '♭ Bemoles' : '♯ Sostenidos'}
              </button>
            </div>
          </div>

          {(isAnalyzingNeuralChords || neuralChordStatus || neuralChordError) && (
            <div className="space-y-1.5">
              {neuralChordError ? (
                <div className="px-3 py-2 rounded-lg text-[11px] bg-amber-500/10 border border-amber-500/40 text-amber-700 dark:text-amber-300">
                  {neuralChordError}
                </div>
              ) : (
                neuralChordStatus && (
                  <p className="text-[11px] font-mono text-[var(--text-muted)]">
                    {neuralChordStatus}
                  </p>
                )
              )}
            </div>
          )}

          <div className="space-y-3">
            {groupedChordSections.map((group) => {
              const isSectionActive =
                group.label !== null &&
                currentTime >= group.startTime &&
                currentTime < group.endTime;

              return (
                <div key={group.id} className="space-y-1.5">
                  {group.label && (
                    <button
                      type="button"
                      onClick={() => onSeek(group.startTime)}
                      className={`inline-flex items-center gap-2 text-[11px] font-semibold cursor-pointer transition-colors ${
                        isSectionActive
                          ? 'text-teal-600 dark:text-teal-300'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span>{group.label}</span>
                      <span className="font-mono tabular-nums opacity-75">
                        {formatAnalyzerClock(group.startTime)}
                      </span>
                    </button>
                  )}

                  <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 gap-1.5">
                    {group.items.map(({ chord: chordSeg, globalIdx }) => {
                      const isActive = activeChordIndex === globalIdx;
                      const isSelected = selectedChordIdx === globalIdx;
                      const isLocked = chordSeg.locked === true;
                      const tier = getChordConfidenceTier(chordSeg.confidence);
                      const isLowConf = !isLocked && tier === 'low';
                      const confPct =
                        typeof chordSeg.confidence === 'number'
                          ? `${Math.round(chordSeg.confidence * 100)}%`
                          : null;
                      const displayedChord = respellChord(chordSeg.chord, accidentalPreference);
                      const invText =
                        chordSeg.inversion === '1st'
                          ? '1ª inv.'
                          : chordSeg.inversion === '2nd'
                          ? '2ª inv.'
                          : chordSeg.inversion === '3rd'
                          ? '3ª inv.'
                          : chordSeg.inversion === 'slash'
                          ? 'Inv.'
                          : '';
                      const fretText =
                        typeof chordSeg.suggestedBaseFret === 'number' && chordSeg.suggestedBaseFret > 1
                          ? `Tr.${chordSeg.suggestedBaseFret}`
                          : '';
                      const subTag = [invText, fretText].filter(Boolean).join(' · ');

                      const cardTone = isActive
                        ? 'bg-purple-600 text-white border-purple-500'
                        : isLocked
                        ? 'bg-emerald-500/10 text-[var(--text-primary)] border-emerald-500/60 hover:border-emerald-400'
                        : isLowConf
                        ? 'bg-amber-500/10 text-[var(--text-primary)] border-dashed border-amber-500/75 hover:border-amber-400'
                        : 'bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-purple-400/60';

                      const titleParts = [
                        `Saltar a ${displayedChord} (${chordSeg.startTime.toFixed(1)}s)`
                      ];
                      if (isLocked) titleParts.push('Fijado manualmente');
                      else if (confPct) titleParts.push(`Confianza ${confPct}`);
                      if (subTag) titleParts.push(subTag);

                      return (
                        <button
                          key={globalIdx}
                          ref={(el) => {
                            if (el) chordButtonRefs.current.set(globalIdx, el);
                            else chordButtonRefs.current.delete(globalIdx);
                          }}
                          type="button"
                          onClick={() => {
                            onSeek(chordSeg.startTime);
                            setSelectedChordIdx((prev) => (prev === globalIdx ? null : globalIdx));
                          }}
                          aria-pressed={isSelected}
                          className={`relative min-h-[44px] sm:min-h-[38px] px-2 py-1.5 rounded-lg font-mono transition-colors cursor-pointer flex flex-col items-center justify-center border ${cardTone} ${
                            isSelected ? 'ring-2 ring-[var(--accent-primary)] ring-offset-1 ring-offset-[var(--bg-modal)]' : ''
                          }`}
                          title={titleParts.join(' · ')}
                        >
                          {isLocked && (
                            <Lock
                              className={`w-2.5 h-2.5 absolute top-1 right-1 ${
                                isActive ? 'text-white' : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                              aria-label="Fijado"
                            />
                          )}
                          <strong className="text-xs sm:text-sm leading-tight">{displayedChord}</strong>
                          <span className="text-[10px] opacity-75 tabular-nums flex items-center gap-1">
                            <span>{formatAnalyzerClock(chordSeg.startTime)}</span>
                            {isLowConf && confPct && (
                              <span
                                className={
                                  isActive
                                    ? 'text-amber-200 font-semibold'
                                    : 'text-amber-600 dark:text-amber-400 font-semibold'
                                }
                              >
                                {confPct}
                              </span>
                            )}
                          </span>
                          {subTag && (
                            <span className="text-[9px] opacity-80 leading-tight truncate max-w-full">
                              {subTag}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {selectedChordIdx !== null &&
                    group.items.some((item) => item.globalIdx === selectedChordIdx) &&
                    (() => {
                      const selSeg = effectiveChords[selectedChordIdx];
                      if (!selSeg) return null;
                      const selDisplayed = respellChord(selSeg.chord, accidentalPreference);
                      const selLocked = selSeg.locked === true;
                      const selConfPct =
                        typeof selSeg.confidence === 'number'
                          ? `${Math.round(selSeg.confidence * 100)}%`
                          : null;
                      const selTier = getChordConfidenceTier(selSeg.confidence);
                      const selCandidates = (selSeg.candidates || []).slice(0, 3);

                      return (
                        <div className="p-3 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 flex-wrap font-mono">
                              <strong className="text-sm text-[var(--text-primary)]">
                                {selDisplayed}
                              </strong>
                              <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                {formatAnalyzerClock(selSeg.startTime)} – {formatAnalyzerClock(selSeg.endTime)}
                              </span>
                              {selConfPct && !selLocked && (
                                <span
                                  className={`text-[11px] font-semibold tabular-nums ${
                                    selTier === 'low'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : selTier === 'high'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-[var(--text-secondary)]'
                                  }`}
                                >
                                  Confianza {selConfPct}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              {onToggleChordLock && (
                                <button
                                  type="button"
                                  onClick={() => onToggleChordLock(selectedChordIdx)}
                                  className={`min-h-[36px] sm:min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                                    selLocked
                                      ? 'bg-emerald-600 text-white border-emerald-500'
                                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-emerald-500/60 hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  {selLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                                  <span>{selLocked ? 'Fijado' : 'Fijar'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedChordIdx(null)}
                                aria-label="Cerrar selector de acorde"
                                className="min-h-[36px] sm:min-h-[28px] min-w-[36px] sm:min-w-[28px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {selCandidates.length > 0 && onUpdateChord && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] text-[var(--text-muted)] mr-1">
                                Candidatos:
                              </span>
                              {selCandidates.map((cand) => {
                                const candLabel = respellChord(cand.chord, accidentalPreference);
                                const isCurrent = cand.chord === selSeg.chord;
                                return (
                                  <button
                                    key={cand.chord}
                                    type="button"
                                    onClick={() => onUpdateChord(selectedChordIdx, cand.chord, { lock: true })}
                                    className={`min-h-[34px] sm:min-h-[28px] px-2.5 py-1 rounded-lg font-mono text-[11px] border transition-colors cursor-pointer whitespace-nowrap ${
                                      isCurrent
                                        ? 'bg-purple-600 text-white border-purple-500 font-semibold'
                                        : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-purple-400'
                                    }`}
                                  >
                                    {candLabel} ({Math.round(cand.score * 100)}%)
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {diatonicSuggestions.length > 0 && onUpdateChord && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] text-[var(--text-muted)] mr-1">
                                Tonalidad ({respellChord(resolvedKeyForPalette, accidentalPreference)}):
                              </span>
                              {diatonicSuggestions.map((entry) => {
                                const diatLabel = respellChord(entry.chord, accidentalPreference);
                                const isCurrent = entry.chord === selSeg.chord;
                                return (
                                  <button
                                    key={entry.chord}
                                    type="button"
                                    onClick={() => onUpdateChord(selectedChordIdx, entry.chord, { lock: true })}
                                    title={`${entry.roman} · ${entry.functionLabel}`}
                                    className={`min-h-[34px] sm:min-h-[28px] px-2 py-1 rounded-lg font-mono text-[11px] border transition-colors cursor-pointer whitespace-nowrap ${
                                      isCurrent
                                        ? 'bg-teal-600 text-white border-teal-500 font-semibold'
                                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-teal-400 hover:text-[var(--text-primary)]'
                                    }`}
                                  >
                                    {diatLabel}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="py-6 text-center text-xs text-[var(--text-muted)]">
          {isAnalyzingKey
            ? 'Detectando progresión armónica…'
            : 'No hay segmentos de acordes detectados todavía.'}
        </div>
      )}

      {musicalNotes && (
        <div className="pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] leading-relaxed">
          {musicalNotes}
        </div>
      )}

      {/* Optional Collapsible Chromagram */}
      {keyAnalysis?.chroma && keyAnalysis.chroma.length === 12 && (
        <div className="pt-2 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={onToggleChromaChart}
            className="flex items-center justify-between w-full text-left text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer py-1"
          >
            <span className="flex items-center gap-1.5">
              <BarChart3 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Perfil armónico por nota (12 tonos)</span>
            </span>
            {showChromaChart ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showChromaChart && (
            <div className="grid grid-cols-12 gap-1 mt-2 items-end h-20 bg-[var(--bg-surface-subtle)] p-2 rounded-lg border border-[var(--border-subtle)]">
              {(accidentalPreference === 'flats' ? CHROMATIC_NOTES_FLATS : CHROMATIC_NOTES_SHARPS).map((note, idx) => {
                const value = keyAnalysis.chroma[idx] ?? 0;
                const heightPercent = Math.max(6, Math.round(value * 100));
                const rootPitch = respellChord(keyAnalysis.key.replace(/m$/, ''), accidentalPreference);
                const isRoot = note === rootPitch;

                return (
                  <div key={note} className="flex flex-col items-center justify-end h-full" title={`${note}: ${(value * 100).toFixed(1)}%`}>
                    <div className="w-full flex items-end justify-center h-12">
                      <div
                        style={{ height: `${heightPercent}%` }}
                        className={`w-full max-w-[14px] rounded-t ${
                          isRoot ? 'bg-[var(--accent-primary)]' : 'bg-[var(--accent-primary)]/30'
                        }`}
                      />
                    </div>
                    <span
                      className={`text-[9px] font-mono mt-1 font-semibold ${
                        isRoot ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {note}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
