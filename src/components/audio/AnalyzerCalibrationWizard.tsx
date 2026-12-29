import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Download,
  Loader2,
  Play,
  RotateCcw,
  Save,
  Trash2,
  Upload
} from 'lucide-react';
import type { ChordSegment } from '../../lib/audio/chords';
import type { KeyAnalysis } from '../../lib/audio/keyAnalysis';
import type { FunctionalKeyContext } from '../../lib/music/functionalTransitions';
import type { NeuralChordFrameProb } from '../../lib/audio/neuralChordAdapter';
import { extractCalibrationSamples } from '../../lib/audio/benchmarkMetrics';
import {
  DEFAULT_CALIBRATION_PROFILE,
  buildBlankGoldenSetTemplate,
  buildCalibrationCodeSnippet,
  buildGoldenSetEntryFromAnalysis,
  evaluateGoldenSetEntries,
  loadCalibrationBaseline,
  loadCalibrationProfile,
  normalizeUploadedBenchmarkEntry,
  resetCalibrationProfile,
  runBtc170GridSearch,
  saveCalibrationBaseline,
  saveCalibrationProfile,
  type AudioCalibrationProfile,
  type Btc170CalibrationParams,
  type Btc170GridSearchCandidate,
  type CalibrationBenchmarkSummary,
  type GoldenSetFilePayload
} from '../../lib/audio/calibrationConfig';
import { downloadChordExport } from '../../lib/audio/chords';

type CalibrationStepId = 'golden' | 'baseline' | 'signal' | 'tune' | 'export';

const STEPS: Array<{ id: CalibrationStepId; index: string; label: string; title: string }> = [
  { id: 'golden', index: '01', label: 'Referencia', title: '01. Prepara tu conjunto de referencia (Golden set)' },
  { id: 'baseline', index: '02', label: 'Línea base', title: '02. Evalúa la línea base antes de ajustar' },
  { id: 'signal', index: '03', label: 'Señal', title: '03. Aísla la señal armónica y ejecuta BTC-170' },
  { id: 'tune', index: '04', label: 'Parámetros', title: '04. Calibra umbrales y ejecuta el barrido automático' },
  { id: 'export', index: '05', label: 'Exportar', title: '05. Compara resultados y exporta tu calibración' }
];

const BENCHMARK_CLI_CMD = 'node scripts/benchmark-analysis.mjs --dir ./benchmark/golden';
const GRID_SEARCH_CLI_CMD =
  'npx tsx scripts/grid-search-btc170.ts --dir ./benchmark/golden --out ./benchmark/calibracion-audio.json';
const VERIFY_TESTS_CMD =
  'npx tsx --test test/functionalViterbiAndRhythm.test.ts test/neuralChordEngine.test.ts test/chordCandidatesAndConfidence.test.ts test/basicPitchTranscription.test.ts test/swiftF0Transcription.test.ts test/guitarDspHints.test.ts test/externalGuitarTranscriber.test.ts test/calibrationConfig.test.ts';

const BUTTON_SECONDARY =
  'min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]';

const BUTTON_PRIMARY =
  'min-h-[40px] sm:min-h-[34px] px-3.5 py-1.5 rounded-lg bg-[var(--accent-primary)] text-white hover:opacity-90 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-1';

export interface AnalyzerCalibrationWizardProps {
  songName: string;
  effectiveChords: ChordSegment[];
  beats: number[];
  bpm: number | null;
  keyAnalysis: KeyAnalysis | null;
  lastHarmonyStemLabel: string | null;
  hasAudioLoaded: boolean;
  isAnalyzingNeuralChords: boolean;
  neuralChordCached: boolean;
  hasCachedNeuralFrames: boolean;
  neuralChordStatus: string;
  getCachedNeuralResult: () => {
    frames: NeuralChordFrameProb[];
    vocabulary: string[];
    durationSeconds: number;
    device: 'webgpu' | 'wasm';
    stemLabel?: string;
  } | null;
  onRunNeuralChords: () => void;
  onRedecodeNeuralChords: (override?: Partial<Btc170CalibrationParams>) => number;
  onOpenTab: (tab: 'chords' | 'rhythm' | 'advanced') => void;
}

function fmtPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(1)}%`;
}

function fmtDeltaPct(next: number | null, base: number | null, invert = false): string | null {
  if (next === null || base === null) return null;
  const diff = (next - base) * 100;
  if (Math.abs(diff) < 0.05) return '0.0 pp';
  const sign = diff > 0 ? '+' : '';
  const marker = invert ? (diff < 0 ? 'mejora' : 'peor') : diff > 0 ? 'mejora' : 'peor';
  return `${sign}${diff.toFixed(1)} pp (${marker})`;
}

export const AnalyzerCalibrationWizard: React.FC<AnalyzerCalibrationWizardProps> = ({
  songName,
  effectiveChords,
  beats,
  bpm,
  keyAnalysis,
  lastHarmonyStemLabel,
  hasAudioLoaded,
  isAnalyzingNeuralChords,
  neuralChordCached,
  hasCachedNeuralFrames,
  neuralChordStatus,
  getCachedNeuralResult,
  onRunNeuralChords,
  onRedecodeNeuralChords,
  onOpenTab
}) => {
  const [step, setStep] = useState<CalibrationStepId>('golden');
  const [profile, setProfile] = useState<AudioCalibrationProfile>(() => loadCalibrationProfile());
  const [goldenEntries, setGoldenEntries] = useState<GoldenSetFilePayload[]>([]);
  const [baseline, setBaseline] = useState<CalibrationBenchmarkSummary | null>(() =>
    loadCalibrationBaseline()
  );
  const [gridResults, setGridResults] = useState<Btc170GridSearchCandidate[]>([]);
  const [isSearchingGrid, setIsSearchingGrid] = useState(false);
  const [includeFramesInExport, setIncludeFramesInExport] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const goldenInputRef = useRef<HTMLInputElement>(null);
  const profileInputRef = useRef<HTMLInputElement>(null);

  const lockedSamples = useMemo(
    () => extractCalibrationSamples(effectiveChords),
    [effectiveChords]
  );
  const lockedChordCount = useMemo(
    () => effectiveChords.filter((c) => c.locked === true && c.endTime > c.startTime).length,
    [effectiveChords]
  );
  const evaluation = useMemo(
    () => (goldenEntries.length > 0 ? evaluateGoldenSetEntries(goldenEntries) : null),
    [goldenEntries]
  );
  const codeSnippet = useMemo(() => buildCalibrationCodeSnippet(profile), [profile]);

  const currentStepIdx = STEPS.findIndex((s) => s.id === step);
  const currentStepDef = STEPS[currentStepIdx] || STEPS[0];

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      setError('No se pudo copiar al portapapeles.');
    }
  };

  const flashNotice = (msg: string) => {
    setError(null);
    setNotice(msg);
  };

  const handleUploadGoldenFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const loaded: GoldenSetFilePayload[] = [];
    let skipped = 0;

    for (const file of files) {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const fallbackId = file.name.replace(/\.json$/i, '');
        const items = Array.isArray(parsed) ? parsed : [parsed];
        for (let i = 0; i < items.length; i++) {
          const entry = normalizeUploadedBenchmarkEntry(
            items[i],
            items.length > 1 ? `${fallbackId}-${i + 1}` : fallbackId
          );
          if (entry) loaded.push(entry);
          else skipped++;
        }
      } catch {
        skipped++;
      }
    }

    if (loaded.length === 0) {
      setError('Ningún archivo JSON contenía anotaciones válidas de acordes, pulsos o LRC.');
      return;
    }

    setGoldenEntries((prev) => {
      const byId = new Map(prev.map((item) => [item.id, item]));
      for (const item of loaded) byId.set(item.id, item);
      return Array.from(byId.values());
    });
    flashNotice(
      `${loaded.length} archivo(s) de referencia cargados${skipped > 0 ? ` (${skipped} omitidos)` : ''}.`
    );
  };

  const handleExportCurrentGolden = () => {
    if (effectiveChords.length === 0) {
      setError('Analiza primero una canción para poder exportarla como referencia.');
      return;
    }
    const cached = includeFramesInExport ? getCachedNeuralResult() : null;
    const keyContext: FunctionalKeyContext | null = keyAnalysis
      ? {
          key: keyAnalysis.key,
          scale: keyAnalysis.scale,
          ...(keyAnalysis.mode ? { mode: keyAnalysis.mode } : {}),
          confidence: keyAnalysis.confidence
        }
      : null;
    const payload = buildGoldenSetEntryFromAnalysis({
      id: songName || 'cancion-referencia',
      chords: effectiveChords,
      beats,
      bpm,
      durationSeconds: cached?.durationSeconds,
      keyContext,
      neuralFrames: cached ? { frames: cached.frames, vocabulary: cached.vocabulary } : null
    });
    downloadChordExport(
      JSON.stringify(payload, null, 2),
      `${payload.id}.golden.json`,
      'application/json'
    );
    setGoldenEntries((prev) => {
      const next = prev.filter((p) => p.id !== payload.id);
      next.push(payload);
      return next;
    });
    const framesInfo = cached ? ` · con ${cached.frames.length} frames BTC-170` : '';
    flashNotice(
      `Exportado ${payload.id}.golden.json y añadido a la lista local (${lockedChordCount > 0 ? `${lockedChordCount} acordes fijados` : 'todos los acordes actuales'}${framesInfo}).`
    );
  };

  const handleDownloadBlankTemplate = () => {
    const tpl = buildBlankGoldenSetTemplate();
    downloadChordExport(
      JSON.stringify(tpl, null, 2),
      'ejemplo-balada-acustica.golden.json',
      'application/json'
    );
    flashNotice('Plantilla golden JSON descargada.');
  };

  const handleSaveBaseline = () => {
    if (!evaluation) {
      setError('Carga al menos un archivo golden JSON antes de fijar la línea base.');
      return;
    }
    saveCalibrationBaseline(evaluation);
    setBaseline(evaluation);
    flashNotice('Línea base guardada en este navegador para comparar futuras rondas.');
  };

  const handleSaveProfile = (nextProfile: AudioCalibrationProfile = profile) => {
    const saved = saveCalibrationProfile(nextProfile);
    setProfile(saved);
    flashNotice('Calibración guardada. Se aplicará en BTC-170, Basic Pitch y SwiftF0.');
  };

  const handleResetProfile = () => {
    const restored = resetCalibrationProfile();
    setProfile(restored);
    flashNotice('Valores predeterminados del proyecto restaurados.');
  };

  const handleRedecodeNow = (override?: Partial<Btc170CalibrationParams>) => {
    const count = onRedecodeNeuralChords(override);
    if (count > 0) {
      flashNotice(`Acordes BTC-170 recalibrados al instante (${count} segmentos).`);
    } else {
      setError('Ejecuta primero BTC-170 ONNX en el paso 03 (o en Acordes) para cachear los frames neuronales.');
    }
  };

  const handleRunGridSearch = () => {
    const cached = getCachedNeuralResult();
    if (!cached) {
      setError('Necesitas ejecutar BTC-170 ONNX una vez en la canción actual antes del barrido.');
      return;
    }

    const referenceFromLocked = effectiveChords
      .filter((c) => c.locked === true && c.endTime > c.startTime)
      .map((c) => ({ startTime: c.startTime, endTime: c.endTime, chord: c.chord }));

    const referenceFromGolden = goldenEntries.find(
      (entry) => entry.referenceChords && entry.referenceChords.length > 0
    )?.referenceChords;

    const referenceChords =
      referenceFromLocked.length >= 2 ? referenceFromLocked : referenceFromGolden || [];

    if (referenceChords.length === 0) {
      setError(
        'Fija al menos 2 acordes con el candado en la pestaña Acordes o sube un JSON golden en el paso 01.'
      );
      return;
    }

    setIsSearchingGrid(true);
    setError(null);
    window.setTimeout(() => {
      try {
        const keyContext: FunctionalKeyContext | null = keyAnalysis
          ? {
              key: keyAnalysis.key,
              scale: keyAnalysis.scale,
              ...(keyAnalysis.mode ? { mode: keyAnalysis.mode } : {}),
              confidence: keyAnalysis.confidence
            }
          : null;

        const ranked = runBtc170GridSearch({
          frames: cached.frames,
          beats,
          vocabulary: cached.vocabulary,
          referenceChords,
          durationSeconds: cached.durationSeconds,
          keyContext,
          beamWidth: profile.btc170.beamWidth
        });

        setGridResults(ranked.slice(0, 5));
        if (ranked.length > 0) {
          const sourceLabel =
            referenceFromLocked.length >= 2 ? `${referenceFromLocked.length} acordes fijados` : 'archivo golden';
          flashNotice(
            `Barrido completado (${ranked.length} combinaciones frente a ${sourceLabel}).`
          );
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error durante el barrido de parámetros.');
      } finally {
        setIsSearchingGrid(false);
      }
    }, 20);
  };

  const handleApplyGridWinner = (candidate: Btc170GridSearchCandidate) => {
    const next: AudioCalibrationProfile = {
      ...profile,
      btc170: { ...candidate.params }
    };
    handleSaveProfile(next);
    const count = onRedecodeNeuralChords(candidate.params);
    flashNotice(
      `Combinación aplicada y guardada (switch ${candidate.params.switchPenalty}, trans ${candidate.params.transitionWeight}, minProb ${candidate.params.minChordProbability})${count > 0 ? ` · ${count} acordes actualizados` : ''}.`
    );
  };

  const handleExportProfile = () => {
    downloadChordExport(
      JSON.stringify(profile, null, 2),
      'calibracion-audio.json',
      'application/json'
    );
    flashNotice('Perfil calibracion-audio.json descargado.');
  };

  const handleImportProfile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const saved = saveCalibrationProfile(parsed);
      setProfile(saved);
      flashNotice(`Perfil importado desde ${file.name}.`);
    } catch {
      setError('No se pudo leer el archivo JSON de calibración.');
    }
  };

  const renderNumberControl = (opts: {
    id: string;
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    hint: string;
    onChange: (val: number) => void;
  }) => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={opts.id} className="text-xs font-semibold text-[var(--text-primary)]">
          {opts.label}
        </label>
        <span className="font-mono text-xs tabular-nums text-[var(--accent-primary)]">
          {opts.value}
        </span>
      </div>
      <input
        id={opts.id}
        type="range"
        min={opts.min}
        max={opts.max}
        step={opts.step}
        value={opts.value}
        onChange={(e) => opts.onChange(Number(e.target.value))}
        className="w-full accent-[var(--accent-primary)] cursor-pointer"
      />
      <p className="text-[11px] text-[var(--text-muted)] leading-snug">{opts.hint}</p>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Header summary */}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h5 className="font-serif font-bold text-sm text-[var(--text-primary)]">
            Asistente de calibración
          </h5>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            <span>{goldenEntries.length} referencias cargadas</span>
            <span aria-hidden="true"> · </span>
            <span>{lockedChordCount} acordes fijados en la toma actual</span>
            <span aria-hidden="true"> · </span>
            <span>{hasCachedNeuralFrames ? 'Frames BTC-170 listos' : 'Sin frames BTC-170 en memoria'}</span>
          </p>
        </div>
      </div>

      {/* Step selector (interactive tablist) */}
      <div
        role="tablist"
        aria-label="Pasos del asistente de calibración"
        className="grid grid-cols-2 sm:grid-cols-5 gap-1 p-1 rounded-lg bg-[var(--bg-surface-subtle)]"
      >
        {STEPS.map((item) => {
          const active = item.id === step;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setStep(item.id);
                setError(null);
              }}
              className={`min-h-[40px] sm:min-h-[34px] px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                active
                  ? 'bg-[var(--bg-modal)] text-[var(--text-primary)] shadow-xs border border-[var(--border-subtle)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="font-mono text-[11px] opacity-70 mr-1">{item.index}.</span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Feedback messages */}
      {(notice || error) && (
        <div
          className={`px-3.5 py-2.5 rounded-lg border text-xs ${
            error
              ? 'bg-red-500/10 border-red-500/25 text-red-700 dark:text-red-300'
              : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-800 dark:text-emerald-300'
          }`}
        >
          {error || notice}
        </div>
      )}

      {/* Step content */}
      <div className="space-y-4 pt-1">
        <h6 className="text-sm font-semibold text-[var(--text-primary)]">{currentStepDef.title}</h6>

        {step === 'golden' && (
          <div className="space-y-4">
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              En la app: corrige los acordes dudosos en la pestaña Acordes y fíjalos con el candado
              para crear tu referencia. Fuera de la app (opcional): guarda entre 5 y 8 archivos{' '}
              <code className="font-mono">.golden.json</code> en{' '}
              <code className="font-mono">benchmark/golden/</code> y súbelos aquí para medirlos todos a la vez.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={goldenInputRef}
                type="file"
                accept=".json,application/json"
                multiple
                onChange={(e) => void handleUploadGoldenFiles(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => goldenInputRef.current?.click()}
                className={BUTTON_PRIMARY}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Subir archivos golden (.json)</span>
              </button>

              <button
                type="button"
                onClick={handleExportCurrentGolden}
                disabled={effectiveChords.length === 0}
                className={BUTTON_SECONDARY}
              >
                <Download className="w-3.5 h-3.5" />
                <span>Exportar canción actual</span>
              </button>

              <button type="button" onClick={handleDownloadBlankTemplate} className={BUTTON_SECONDARY}>
                <Download className="w-3.5 h-3.5" />
                <span>Descargar plantilla</span>
              </button>

              <button type="button" onClick={() => onOpenTab('chords')} className={BUTTON_SECONDARY}>
                <span>Ir a Acordes</span>
              </button>
            </div>

            {hasCachedNeuralFrames && (
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeFramesInExport}
                  onChange={(e) => setIncludeFramesInExport(e.target.checked)}
                  className="accent-[var(--accent-primary)] cursor-pointer"
                />
                <span>
                  Incluir frames BTC-170 al exportar (necesario para ejecutar el barrido CLI multi-canción)
                </span>
              </label>
            )}

            {lockedSamples.length > 0 && (
              <p className="text-xs text-[var(--text-muted)]">
                La toma actual tiene {lockedSamples.length} muestra(s) verificadas por usuario (
                {lockedSamples.filter((s) => s.wasCorrected).length} corregidas frente al primer candidato).
              </p>
            )}

            {goldenEntries.length > 0 && (
              <div className="border-t border-[var(--border-subtle)] pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    Archivos cargados en esta sesión
                  </span>
                  <button
                    type="button"
                    onClick={() => setGoldenEntries([])}
                    className="text-xs text-[var(--text-muted)] hover:text-red-600 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Vaciar</span>
                  </button>
                </div>
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {goldenEntries.map((entry) => (
                    <li
                      key={entry.id}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-medium text-[var(--text-primary)] truncate">
                        {entry.id}
                      </span>
                      <span className="text-[var(--text-muted)] font-mono tabular-nums whitespace-nowrap">
                        {[
                          entry.referenceChords ? `${entry.referenceChords.length} acordes` : null,
                          entry.referenceBeats ? `${entry.referenceBeats.length} pulsos` : null,
                          entry.referenceBpm ? `${entry.referenceBpm} BPM` : null
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {step === 'baseline' && (
          <div className="space-y-4">
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Las métricas se calculan directamente en el navegador sobre los archivos subidos en el
              paso 01 (usando las mismas fórmulas de <code className="font-mono">benchmarkMetrics.ts</code>).
              Guarda una línea base para comparar el avance tras calibrar.
            </p>

            {evaluation ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs font-mono tabular-nums text-[var(--text-primary)]">
                    <span>Root Acc: {fmtPct(evaluation.avgRootAccuracy)}</span>
                    <span aria-hidden="true"> · </span>
                    <span>WCSR: {fmtPct(evaluation.avgWcsr)}</span>
                    <span aria-hidden="true"> · </span>
                    <span>Slash FP: {fmtPct(evaluation.avgSlashFpRate)}</span>
                    {evaluation.avgBeatF1 !== null && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span>Beat F1: {fmtPct(evaluation.avgBeatF1)}</span>
                      </>
                    )}
                  </p>
                  <button type="button" onClick={handleSaveBaseline} className={BUTTON_PRIMARY}>
                    <Save className="w-3.5 h-3.5" />
                    <span>Guardar como línea base</span>
                  </button>
                </div>

                <div className="overflow-x-auto border-t border-[var(--border-subtle)]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                        <th className="py-2 pr-3 font-medium">Canción</th>
                        <th className="py-2 px-2 font-medium text-right">Root Acc</th>
                        <th className="py-2 px-2 font-medium text-right">WCSR</th>
                        <th className="py-2 px-2 font-medium text-right">Slash FP</th>
                        <th className="py-2 px-2 font-medium text-right">Beat F1</th>
                        <th className="py-2 px-2 font-medium text-right">BPM MAE</th>
                        <th className="py-2 pl-2 font-medium text-right">LRC MAE</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)] font-mono tabular-nums">
                      {evaluation.songs.map((row) => (
                        <tr key={row.id}>
                          <td className="py-2 pr-3 font-sans font-medium text-[var(--text-primary)]">
                            {row.id}
                          </td>
                          <td className="py-2 px-2 text-right">{fmtPct(row.chords?.rootAccuracy)}</td>
                          <td className="py-2 px-2 text-right">{fmtPct(row.chords?.wcsr)}</td>
                          <td className="py-2 px-2 text-right">
                            {fmtPct(row.chords?.slashFalsePositiveRate)}
                          </td>
                          <td className="py-2 px-2 text-right">{fmtPct(row.beats?.fMeasure)}</td>
                          <td className="py-2 px-2 text-right">
                            {row.beats ? row.beats.bpmMae.toFixed(1) : '—'}
                          </td>
                          <td className="py-2 pl-2 text-right">
                            {row.lrc ? `${row.lrc.maeMs.toFixed(0)} ms` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
                Todavía no hay archivos golden cargados. Vuelve al paso 01 para subir tus JSON o
                exportar la canción actual.
              </div>
            )}

            <div className="border-t border-[var(--border-subtle)] pt-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Equivalente fuera de la app (terminal local)
                </span>
                <button
                  type="button"
                  onClick={() => void copyText(BENCHMARK_CLI_CMD, 'cli-bench')}
                  className={BUTTON_SECONDARY}
                >
                  {copiedId === 'cli-bench' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'cli-bench' ? 'Copiado' : 'Copiar comando'}</span>
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--text-secondary)] overflow-x-auto">
                {BENCHMARK_CLI_CMD}
              </pre>
              <div className="flex items-center justify-between gap-2 pt-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Barrido automático multi-canción (genera perfil importable)
                </span>
                <button
                  type="button"
                  onClick={() => void copyText(GRID_SEARCH_CLI_CMD, 'cli-grid')}
                  className={BUTTON_SECONDARY}
                >
                  {copiedId === 'cli-grid' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'cli-grid' ? 'Copiado' : 'Copiar comando'}</span>
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--text-secondary)] overflow-x-auto">
                {GRID_SEARCH_CLI_CMD}
              </pre>
            </div>
          </div>
        )}

        {step === 'signal' && (
          <div className="space-y-4">
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Antes de tocar umbrales numéricos, reduce el ruido de voz y batería separando en 6
              pistas con <strong>HTDemucs 6 stems</strong> (<code className="font-mono">guitar</code> +{' '}
              <code className="font-mono">piano</code> + <code className="font-mono">other</code>) y
              ejecuta <strong>BTC-170 ONNX</strong> una vez para dejar sus frames cacheados en memoria.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-t border-[var(--border-subtle)] pt-3">
              <div className="space-y-1">
                <div className="font-semibold text-[var(--text-primary)]">Entrada armónica actual</div>
                <div className="text-[var(--text-secondary)]">
                  {lastHarmonyStemLabel
                    ? `Stems aislados activos (${lastHarmonyStemLabel})`
                    : 'Mezcla completa (sin stems aislados aún)'}
                </div>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-[var(--text-primary)]">Estado BTC-170 ONNX</div>
                <div className="text-[var(--text-secondary)]">
                  {hasCachedNeuralFrames
                    ? 'Frames neuronales en memoria (listos para barrido instantáneo)'
                    : neuralChordCached
                      ? 'Modelo descargado en caché · pendiente de ejecutar en esta toma'
                      : 'Modelo aún no descargado (~12 MB bajo demanda)'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onRunNeuralChords}
                disabled={!hasAudioLoaded || isAnalyzingNeuralChords}
                className={BUTTON_PRIMARY}
              >
                {isAnalyzingNeuralChords ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                <span>{isAnalyzingNeuralChords ? 'Analizando BTC-170…' : 'Ejecutar BTC-170 ONNX'}</span>
              </button>

              <button type="button" onClick={() => onOpenTab('advanced')} className={BUTTON_SECONDARY}>
                <span>Abrir Stems (Ajustes)</span>
              </button>

              <button type="button" onClick={() => onOpenTab('rhythm')} className={BUTTON_SECONDARY}>
                <span>Revisar modo rítmico / Rubato</span>
              </button>
            </div>

            {neuralChordStatus && (
              <p className="text-[11px] text-[var(--text-muted)] font-mono">{neuralChordStatus}</p>
            )}
          </div>
        )}

        {step === 'tune' && (
          <div className="space-y-5">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Acordes BTC-170 ONNX (Viterbi funcional)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRedecodeNow(profile.btc170)}
                    disabled={!hasCachedNeuralFrames}
                    className={BUTTON_SECONDARY}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Recalcular BTC-170</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRunGridSearch}
                    disabled={!hasCachedNeuralFrames || isSearchingGrid}
                    className={BUTTON_PRIMARY}
                  >
                    {isSearchingGrid ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    <span>{isSearchingGrid ? 'Probando combinaciones…' : 'Barrido automático'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {renderNumberControl({
                  id: 'cal-btc-switch',
                  label: 'switchPenalty',
                  value: profile.btc170.switchPenalty,
                  min: 0.1,
                  max: 1.2,
                  step: 0.02,
                  hint: 'Súbelo si hay acordes fantasma de 1 beat; bájalo si omite acordes de paso.',
                  onChange: (val) =>
                    setProfile((prev) => ({
                      ...prev,
                      btc170: { ...prev.btc170, switchPenalty: val }
                    }))
                })}
                {renderNumberControl({
                  id: 'cal-btc-trans',
                  label: 'transitionWeight',
                  value: profile.btc170.transitionWeight,
                  min: 0,
                  max: 1.2,
                  step: 0.05,
                  hint: 'Peso de la armonía funcional (V7 → I, relativas menores). Bájalo en temas modales.',
                  onChange: (val) =>
                    setProfile((prev) => ({
                      ...prev,
                      btc170: { ...prev.btc170, transitionWeight: val }
                    }))
                })}
                {renderNumberControl({
                  id: 'cal-btc-minprob',
                  label: 'minChordProbability',
                  value: profile.btc170.minChordProbability,
                  min: 0.04,
                  max: 0.35,
                  step: 0.01,
                  hint: 'Súbelo si inventa acordes en intros mudas; bájalo si marca demasiados N.',
                  onChange: (val) =>
                    setProfile((prev) => ({
                      ...prev,
                      btc170: { ...prev.btc170, minChordProbability: val }
                    }))
                })}
                {renderNumberControl({
                  id: 'cal-btc-beam',
                  label: 'beamWidth',
                  value: profile.btc170.beamWidth,
                  min: 3,
                  max: 16,
                  step: 1,
                  hint: 'Candidatos por beat evaluados por Viterbi (8 es un buen equilibrio).',
                  onChange: (val) =>
                    setProfile((prev) => ({
                      ...prev,
                      btc170: { ...prev.btc170, beamWidth: Math.round(val) }
                    }))
                })}
              </div>

              {gridResults.length > 0 && (
                <div className="border-t border-[var(--border-subtle)] pt-3 space-y-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    Mejores combinaciones del barrido BTC-170
                  </span>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                          <th className="py-1.5 pr-2 font-medium">switch</th>
                          <th className="py-1.5 px-2 font-medium">trans</th>
                          <th className="py-1.5 px-2 font-medium">minProb</th>
                          <th className="py-1.5 px-2 font-medium text-right">Root Acc</th>
                          <th className="py-1.5 px-2 font-medium text-right">WCSR</th>
                          <th className="py-1.5 px-2 font-medium text-right">Slash FP</th>
                          <th className="py-1.5 pl-2 font-medium text-right">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)] font-mono tabular-nums">
                        {gridResults.map((cand, idx) => (
                          <tr key={`${cand.params.switchPenalty}-${cand.params.transitionWeight}-${cand.params.minChordProbability}`}>
                            <td className="py-1.5 pr-2">{cand.params.switchPenalty}</td>
                            <td className="py-1.5 px-2">{cand.params.transitionWeight}</td>
                            <td className="py-1.5 px-2">{cand.params.minChordProbability}</td>
                            <td className="py-1.5 px-2 text-right">{fmtPct(cand.rootAccuracy)}</td>
                            <td className="py-1.5 px-2 text-right font-semibold text-[var(--text-primary)]">
                              {fmtPct(cand.wcsr)}
                            </td>
                            <td className="py-1.5 px-2 text-right">
                              {fmtPct(cand.slashFalsePositiveRate)}
                            </td>
                            <td className="py-1.5 pl-2 text-right">
                              <button
                                type="button"
                                onClick={() => handleApplyGridWinner(cand)}
                                className="text-[var(--accent-primary)] hover:underline font-sans font-semibold cursor-pointer"
                              >
                                {idx === 0 ? 'Aplicar mejor' : 'Aplicar'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                Guitarra polifónica (Basic Pitch ONNX)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {renderNumberControl({
                  id: 'cal-bp-arp-onset',
                  label: 'Arpegio · onsetThreshold',
                  value: profile.basicPitch.arpeggioOnsetThreshold,
                  min: 0.2,
                  max: 0.75,
                  step: 0.01,
                  hint: 'Bájalo a 0.34–0.38 si faltan notas suaves en fingerpicking.',
                  onChange: (val) =>
                    setProfile((prev) => ({
                      ...prev,
                      basicPitch: { ...prev.basicPitch, arpeggioOnsetThreshold: val }
                    }))
                })}
                {renderNumberControl({
                  id: 'cal-bp-arp-frame',
                  label: 'Arpegio · frameThreshold',
                  value: profile.basicPitch.arpeggioFrameThreshold,
                  min: 0.12,
                  max: 0.6,
                  step: 0.01,
                  hint: 'Súbelo a 0.32–0.38 si se cuelan armónicos o notas fantasma.',
                  onChange: (val) =>
                    setProfile((prev) => ({
                      ...prev,
                      basicPitch: { ...prev.basicPitch, arpeggioFrameThreshold: val }
                    }))
                })}
                {renderNumberControl({
                  id: 'cal-bp-solo-onset',
                  label: 'Solo · onsetThreshold',
                  value: profile.basicPitch.soloOnsetThreshold,
                  min: 0.2,
                  max: 0.75,
                  step: 0.01,
                  hint: 'Umbral de ataque para pasajes en modo solo.',
                  onChange: (val) =>
                    setProfile((prev) => ({
                      ...prev,
                      basicPitch: { ...prev.basicPitch, soloOnsetThreshold: val }
                    }))
                })}
                {renderNumberControl({
                  id: 'cal-bp-solo-frame',
                  label: 'Solo · frameThreshold',
                  value: profile.basicPitch.soloFrameThreshold,
                  min: 0.12,
                  max: 0.6,
                  step: 0.01,
                  hint: 'Umbral de energía sostenida para evitar ruido entre frases.',
                  onChange: (val) =>
                    setProfile((prev) => ({
                      ...prev,
                      basicPitch: { ...prev.basicPitch, soloFrameThreshold: val }
                    }))
                })}
                {renderNumberControl({
                  id: 'cal-bp-minlen',
                  label: 'minNoteLengthSec',
                  value: profile.basicPitch.minNoteLengthSec,
                  min: 0.04,
                  max: 0.18,
                  step: 0.005,
                  hint: 'Bájalo si se fusionan ligados rápidos; súbelo para filtrar chasquidos.',
                  onChange: (val) =>
                    setProfile((prev) => ({
                      ...prev,
                      basicPitch: { ...prev.basicPitch, minNoteLengthSec: val }
                    }))
                })}
              </div>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                Solos monofónicos expresivos (SwiftF0 ONNX)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {renderNumberControl({
                  id: 'cal-sf-conf',
                  label: 'minConfidence',
                  value: profile.swiftF0.minConfidence,
                  min: 0.4,
                  max: 0.9,
                  step: 0.02,
                  hint: 'Bájalo a 0.55–0.62 con distorsión/reverb; súbelo a 0.74–0.80 en acústica seca.',
                  onChange: (val) =>
                    setProfile((prev) => ({
                      ...prev,
                      swiftF0: { ...prev.swiftF0, minConfidence: val }
                    }))
                })}
                {renderNumberControl({
                  id: 'cal-sf-minlen',
                  label: 'minNoteDurationSec',
                  value: profile.swiftF0.minNoteDurationSec,
                  min: 0.04,
                  max: 0.16,
                  step: 0.005,
                  hint: 'Duración mínima de nota detectada por SwiftF0 (default 0.065 s).',
                  onChange: (val) =>
                    setProfile((prev) => ({
                      ...prev,
                      swiftF0: { ...prev.swiftF0, minNoteDurationSec: val }
                    }))
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <button type="button" onClick={() => handleSaveProfile()} className={BUTTON_PRIMARY}>
                <Save className="w-3.5 h-3.5" />
                <span>Guardar calibración en la app</span>
              </button>
              <button type="button" onClick={handleResetProfile} className={BUTTON_SECONDARY}>
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restaurar defaults</span>
              </button>
            </div>
          </div>
        )}

        {step === 'export' && (
          <div className="space-y-4">
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Los cambios guardados ya están activos en este navegador. Desde aquí puedes exportar tu
              perfil, cargar uno anterior o copiar los valores finales y el comando de pruebas para
              fijarlos en el repositorio.
            </p>

            {evaluation && baseline && (
              <div className="border-t border-[var(--border-subtle)] pt-3 space-y-1.5 text-xs">
                <span className="font-semibold text-[var(--text-primary)]">
                  Comparativa Antes → Después
                </span>
                <p className="font-mono tabular-nums text-[var(--text-secondary)]">
                  <span>
                    Root Acc: {fmtPct(baseline.avgRootAccuracy)} → {fmtPct(evaluation.avgRootAccuracy)}
                    {fmtDeltaPct(evaluation.avgRootAccuracy, baseline.avgRootAccuracy)
                      ? ` (${fmtDeltaPct(evaluation.avgRootAccuracy, baseline.avgRootAccuracy)})`
                      : ''}
                  </span>
                </p>
                <p className="font-mono tabular-nums text-[var(--text-secondary)]">
                  <span>
                    WCSR: {fmtPct(baseline.avgWcsr)} → {fmtPct(evaluation.avgWcsr)}
                    {fmtDeltaPct(evaluation.avgWcsr, baseline.avgWcsr)
                      ? ` (${fmtDeltaPct(evaluation.avgWcsr, baseline.avgWcsr)})`
                      : ''}
                  </span>
                </p>
                <p className="font-mono tabular-nums text-[var(--text-secondary)]">
                  <span>
                    Slash FP: {fmtPct(baseline.avgSlashFpRate)} → {fmtPct(evaluation.avgSlashFpRate)}
                    {fmtDeltaPct(evaluation.avgSlashFpRate, baseline.avgSlashFpRate, true)
                      ? ` (${fmtDeltaPct(evaluation.avgSlashFpRate, baseline.avgSlashFpRate, true)})`
                      : ''}
                  </span>
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={profileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleImportProfile(e)}
                className="hidden"
              />
              <button type="button" onClick={handleExportProfile} className={BUTTON_PRIMARY}>
                <Download className="w-3.5 h-3.5" />
                <span>Descargar calibracion-audio.json</span>
              </button>
              <button
                type="button"
                onClick={() => profileInputRef.current?.click()}
                className={BUTTON_SECONDARY}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Importar perfil</span>
              </button>
              <button
                type="button"
                onClick={() => void copyText(codeSnippet, 'snippet')}
                className={BUTTON_SECONDARY}
              >
                {copiedId === 'snippet' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedId === 'snippet' ? 'Copiado' : 'Copiar resumen'}</span>
              </button>
            </div>

            <pre className="p-3 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--text-secondary)] overflow-x-auto leading-relaxed">
              {codeSnippet}
            </pre>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
              <span>
                Valores base por defecto: switch {DEFAULT_CALIBRATION_PROFILE.btc170.switchPenalty} · trans{' '}
                {DEFAULT_CALIBRATION_PROFILE.btc170.transitionWeight} · minProb{' '}
                {DEFAULT_CALIBRATION_PROFILE.btc170.minChordProbability}
              </span>
              <button
                type="button"
                onClick={() => void copyText(VERIFY_TESTS_CMD, 'tests')}
                className="text-[var(--accent-primary)] hover:underline font-semibold cursor-pointer"
              >
                {copiedId === 'tests' ? 'Comando copiado' : 'Copiar comando de pruebas'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Footer navigation */}
      <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => setStep(STEPS[Math.max(0, currentStepIdx - 1)].id)}
          disabled={currentStepIdx === 0}
          className={BUTTON_SECONDARY}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Anterior</span>
        </button>

        <span className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
          Paso {currentStepIdx + 1} de {STEPS.length}
        </span>

        <button
          type="button"
          onClick={() => setStep(STEPS[Math.min(STEPS.length - 1, currentStepIdx + 1)].id)}
          disabled={currentStepIdx === STEPS.length - 1}
          className={BUTTON_PRIMARY}
        >
          <span>Siguiente</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
