import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Cpu,
  Download,
  HardDrive,
  Layers,
  LoaderCircle,
  RefreshCw,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import type { StemBuffers, StemName } from '../../lib/audio/stemRouter';
import {
  HTDEMUCS_6S_MODEL_URLS,
  STEM_LABELS_ES,
  STEM_NAMES,
  clearLocalStems,
  decodeLocalStemRecords,
  deleteLocalStem,
  loadLocalStemRecords,
  saveLocalStemBlob,
  validateStemModelUrl,
  type StoredStemEntry
} from '../../lib/audio/stemStorage';
import {
  StemSeparationService,
  type StemSeparationCapabilities,
  type StemSeparationProgress
} from '../../services/stemSeparationService';
import { AUDIO_FILE_INPUT_ACCEPT, isSupportedAudioFile } from '../../lib/audio/audioFormats';

export interface AnalyzerStemsPanelProps {
  scopeId: string;
  decodedAudioBuffer: AudioBuffer | null;
  onAnalyzeWithStems?: (stems: StemBuffers, sampleRate: number) => Promise<void>;
  isAnalyzing?: boolean;
}

const DEFAULT_MODEL_PLACEHOLDER = HTDEMUCS_6S_MODEL_URLS[0];

export const AnalyzerStemsPanel: React.FC<AnalyzerStemsPanelProps> = ({
  scopeId,
  decodedAudioBuffer,
  onAnalyzeWithStems,
  isAnalyzing = false
}) => {
  const [stems, setStems] = useState<Partial<Record<StemName, StoredStemEntry>>>({});
  const [previewUrls, setPreviewUrls] = useState<Partial<Record<StemName, string>>>({});
  const [sourceMode, setSourceMode] = useState<'import' | 'onnx'>('import');
  const [onnxMode, setOnnxMode] = useState<'file' | 'url'>('file');
  const [localModelFile, setLocalModelFile] = useState<File | null>(null);
  const [modelUrl, setModelUrl] = useState<string>('');
  const [isModelCached, setIsModelCached] = useState<boolean>(false);
  const [allowWasmFallback, setAllowWasmFallback] = useState<boolean>(true);
  const [capabilities, setCapabilities] = useState<StemSeparationCapabilities | null>(null);
  const [isSeparating, setIsSeparating] = useState<boolean>(false);
  const [isReanalyzing, setIsReanalyzing] = useState<boolean>(false);
  const [progress, setProgress] = useState<StemSeparationProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const previewUrlsRef = useRef<Partial<Record<StemName, string>>>({});

  const revokeAllPreviews = () => {
    for (const url of Object.values(previewUrlsRef.current)) {
      if (url) URL.revokeObjectURL(url);
    }
    previewUrlsRef.current = {};
  };

  const syncPreviewUrls = (entries: Partial<Record<StemName, StoredStemEntry>>) => {
    revokeAllPreviews();
    const next: Partial<Record<StemName, string>> = {};
    for (const stem of STEM_NAMES) {
      const entry = entries[stem];
      if (entry?.blob) {
        next[stem] = URL.createObjectURL(entry.blob);
      }
    }
    previewUrlsRef.current = next;
    setPreviewUrls(next);
  };

  useEffect(() => {
    let cancelled = false;
    void loadLocalStemRecords(scopeId).then((loaded) => {
      if (cancelled) return;
      setStems(loaded);
      syncPreviewUrls(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [scopeId]);

  useEffect(() => {
    let cancelled = false;
    void StemSeparationService.getCapabilities().then((caps) => {
      if (!cancelled) setCapabilities(caps);
    });
    return () => {
      cancelled = true;
      abortRef.current?.abort();
      revokeAllPreviews();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const check = validateStemModelUrl(modelUrl);
    if (!check.valid || !check.normalizedUrl) {
      setIsModelCached(false);
      return;
    }
    void StemSeparationService.isModelCached(check.normalizedUrl).then((cached) => {
      if (!cancelled) setIsModelCached(cached);
    });
    return () => {
      cancelled = true;
    };
  }, [modelUrl]);

  const activeStemCount = STEM_NAMES.filter((s) => Boolean(stems[s])).length;

  const handleImportStem = async (stem: StemName, file: File | null) => {
    if (!file) return;
    if (!isSupportedAudioFile(file)) {
      setError(`Formato no soportado para ${STEM_LABELS_ES[stem]}. Usa WAV, MP3, M4A, FLAC u OGG.`);
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const saved = await saveLocalStemBlob(scopeId, stem, file, {
        mimeType: file.type || 'audio/wav',
        fileName: file.name
      });
      setStems((prev) => {
        const next = { ...prev, [stem]: saved };
        syncPreviewUrls(next);
        return next;
      });
      setNotice(`Pista «${STEM_LABELS_ES[stem]}» guardada en caché local del navegador.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el stem en IndexedDB.');
    }
  };

  const handleRemoveStem = async (stem: StemName) => {
    setError(null);
    await deleteLocalStem(scopeId, stem);
    setStems((prev) => {
      const next = { ...prev };
      delete next[stem];
      syncPreviewUrls(next);
      return next;
    });
  };

  const handleClearAllStems = async () => {
    setError(null);
    setNotice(null);
    await clearLocalStems(scopeId);
    setStems({});
    syncPreviewUrls({});
    setNotice('Se eliminaron todos los stems guardados localmente para esta toma.');
  };

  const handleDownloadStem = (stem: StemName) => {
    const entry = stems[stem];
    const url = previewUrls[stem];
    if (!entry || !url) return;
    const link = document.createElement('a');
    link.href = url;
    link.download = entry.fileName || `${stem}.wav`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleRunOnnxSeparation = async () => {
    if (!decodedAudioBuffer) {
      setError('Carga primero un archivo de audio en el analizador para poder separar sus pistas.');
      return;
    }
    if (onnxMode === 'file' && !localModelFile) {
      setError('Selecciona un archivo de modelo .onnx local desde tu equipo.');
      return;
    }
    if (onnxMode === 'url') {
      const check = validateStemModelUrl(modelUrl);
      if (!check.valid) {
        setError(check.reason || 'Introduce una URL válida de un modelo .onnx.');
        return;
      }
    }

    setError(null);
    setNotice(null);
    setIsSeparating(true);
    setProgress({ phase: 'init', message: 'Iniciando worker ONNX…', progress: 0 });
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await StemSeparationService.separateFromAudioBuffer(
        decodedAudioBuffer,
        {
          localModelFile: onnxMode === 'file' ? localModelFile : null,
          modelUrl: onnxMode === 'url' ? modelUrl : undefined,
          allowWasmFallback,
          signal: controller.signal
        },
        (update) => setProgress(update)
      );

      const savedMap: Partial<Record<StemName, StoredStemEntry>> = {};
      for (const stem of result.stemNames) {
        const blob = result.blobs[stem];
        if (!blob) continue;
        savedMap[stem] = await saveLocalStemBlob(scopeId, stem, blob, {
          mimeType: 'audio/wav',
          fileName: `${stem}.wav`
        });
      }
      setStems(savedMap);
      syncPreviewUrls(savedMap);
      if (onnxMode === 'url' && modelUrl.trim()) {
        setIsModelCached(true);
      }
      setNotice(
        `${result.stemCount} stems separados localmente con ${result.device.toUpperCase()} y guardados en IndexedDB.`
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setNotice('Separación cancelada.');
      } else {
        setError(err instanceof Error ? err.message : 'Falló la separación ONNX en el navegador.');
      }
    } finally {
      abortRef.current = null;
      setIsSeparating(false);
    }
  };

  const handleClearModelCache = async () => {
    const check = validateStemModelUrl(modelUrl);
    if (!check.valid || !check.normalizedUrl) return;
    await StemSeparationService.clearCachedModel(check.normalizedUrl);
    setIsModelCached(false);
    setNotice('Modelo ONNX eliminado de la caché del navegador.');
  };

  const handleReanalyzeWithStems = async () => {
    if (!onAnalyzeWithStems || activeStemCount === 0) return;
    setError(null);
    setNotice(null);
    setIsReanalyzing(true);
    try {
      const decoded = await decodeLocalStemRecords(stems);
      await onAnalyzeWithStems(decoded.buffers, decoded.sampleRate);
      const used: string[] = [];
      if (decoded.buffers.drums) used.push('batería → pulsos');
      if (decoded.buffers.guitar || decoded.buffers.piano) {
        const parts = [
          decoded.buffers.guitar ? 'guitarra' : null,
          decoded.buffers.piano ? 'piano' : null,
          decoded.buffers.other ? 'other' : null
        ]
          .filter(Boolean)
          .join('+');
        used.push(`${parts} → acordes/BTC-170`);
      } else if (decoded.buffers.other) {
        used.push('armonía → acordes');
      }
      if (decoded.buffers.vocals) used.push('voz → secciones');
      setNotice(`Reanálisis completado usando stems locales (${used.join(', ') || 'disponibles'}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error reanalizando con los stems locales.');
    } finally {
      setIsReanalyzing(false);
    }
  };

  return (
    <div className="space-y-3 pt-3 border-t border-[var(--border-subtle)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h6 className="font-semibold text-xs text-[var(--text-primary)] flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>Stems locales (sin servidor externo)</span>
          </h6>
          <p className="text-[11px] text-[var(--text-muted)]">
            Importa pistas ya separadas o ejecuta un modelo ONNX/WebGPU directamente en tu navegador. Todo queda guardado en local.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSourceMode('import')}
            className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
              sourceMode === 'import'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Importar archivos
          </button>
          <button
            type="button"
            onClick={() => setSourceMode('onnx')}
            className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
              sourceMode === 'onnx'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Separar (ONNX/WebGPU)
          </button>
        </div>
      </div>

      {sourceMode === 'import' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {STEM_NAMES.map((stem) => {
            const entry = stems[stem];
            const url = previewUrls[stem];
            return (
              <div
                key={stem}
                className="p-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-2 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {STEM_LABELS_ES[stem]}
                  </span>
                  <div className="flex items-center gap-1">
                    <label className="px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] cursor-pointer inline-flex items-center gap-1">
                      <Upload className="w-3 h-3" />
                      <span>{entry ? 'Cambiar' : 'Cargar'}</span>
                      <input
                        type="file"
                        accept={AUDIO_FILE_INPUT_ACCEPT}
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0] || null;
                          void handleImportStem(stem, file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {entry && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleDownloadStem(stem)}
                          className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] cursor-pointer"
                          title={`Descargar ${entry.fileName}`}
                          aria-label={`Descargar ${STEM_LABELS_ES[stem]}`}
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveStem(stem)}
                          className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-red-500 cursor-pointer"
                          title={`Eliminar ${STEM_LABELS_ES[stem]}`}
                          aria-label={`Eliminar ${STEM_LABELS_ES[stem]}`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {entry && url ? (
                  <div className="space-y-1">
                    <p className="font-mono text-[10px] text-[var(--text-muted)] truncate">
                      {entry.fileName}
                    </p>
                    <audio controls src={url} className="w-full h-8" preload="metadata" />
                  </div>
                ) : (
                  <p className="text-[10px] text-[var(--text-muted)]">
                    Sin pista asignada (usará la mezcla completa como respaldo).
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {sourceMode === 'onnx' && (
        <div className="p-3 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-2.5 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[var(--text-secondary)]">
              <Cpu className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              {capabilities?.hasWebGpu
                ? 'WebGPU disponible (aceleración GPU)'
                : capabilities?.hasWasm
                  ? 'Sin WebGPU (solo CPU/WASM, más lento)'
                  : 'WebAssembly no disponible'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOnnxMode('file')}
                className={`underline cursor-pointer ${onnxMode === 'file' ? 'font-semibold text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'}`}
              >
                Archivo .onnx local
              </button>
              <button
                type="button"
                onClick={() => setOnnxMode('url')}
                className={`underline cursor-pointer ${onnxMode === 'url' ? 'font-semibold text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'}`}
              >
                URL con caché
              </button>
            </div>
          </div>

          {onnxMode === 'file' ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] cursor-pointer inline-flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>Seleccionar modelo .onnx</span>
                <input
                  type="file"
                  accept=".onnx"
                  className="hidden"
                  onChange={(e) => {
                    setLocalModelFile(e.target.files?.[0] || null);
                    setError(null);
                    e.target.value = '';
                  }}
                />
              </label>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {localModelFile
                  ? `${localModelFile.name} (${(localModelFile.size / (1024 * 1024)).toFixed(1)} MB)`
                  : 'Sin archivo seleccionado'}
              </span>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] text-[var(--text-muted)]">Presets:</span>
                <button
                  type="button"
                  onClick={() => setModelUrl(HTDEMUCS_6S_MODEL_URLS[0])}
                  className="px-2 py-0.5 rounded border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-primary)] text-[10px] font-semibold cursor-pointer hover:opacity-90"
                >
                  HTDemucs 6 stems (guitarra + piano)
                </button>
                <button
                  type="button"
                  onClick={() => setModelUrl(HTDEMUCS_6S_MODEL_URLS[1])}
                  className="px-2 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] text-[10px] cursor-pointer hover:text-[var(--text-primary)]"
                >
                  Mirror alternativo
                </button>
              </div>
              <input
                type="url"
                value={modelUrl}
                onChange={(e) => setModelUrl(e.target.value)}
                placeholder={DEFAULT_MODEL_PLACEHOLDER}
                className="w-full px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] font-mono text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
                <span>
                  {isModelCached
                    ? 'Modelo guardado en caché local del navegador (sin red en próximas ejecuciones).'
                    : 'Compatible con Demucs-ONNX de 4 o 6 pistas (`htdemucs` y `htdemucs_6s` con guitarra y piano).'}
                </span>
                {isModelCached && (
                  <button
                    type="button"
                    onClick={() => void handleClearModelCache()}
                    className="text-red-500 hover:underline cursor-pointer shrink-0"
                  >
                    Vaciar caché
                  </button>
                )}
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={allowWasmFallback}
              onChange={(e) => setAllowWasmFallback(e.target.checked)}
            />
            <span>Permitir ejecución alternativa en CPU (WASM) si WebGPU no está disponible.</span>
          </label>

          {isSeparating && progress && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[var(--text-secondary)]">
                <span>{progress.message}</span>
                {typeof progress.progress === 'number' && <span>{progress.progress}%</span>}
              </div>
              <div className="w-full h-1.5 rounded-full bg-[var(--border-subtle)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent-primary)] transition-all duration-200"
                  style={{ width: `${Math.max(4, Math.min(100, progress.progress ?? 15))}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRunOnnxSeparation()}
              disabled={isSeparating || !decodedAudioBuffer}
              className="px-3 py-1.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSeparating ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Layers className="w-3.5 h-3.5" />
              )}
              <span>{isSeparating ? 'Separando…' : 'Separar stems (4/6)'}</span>
            </button>

            {isSeparating && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] text-xs inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancelar</span>
              </button>
            )}
          </div>
        </div>
      )}

      {activeStemCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="text-[var(--text-secondary)] font-mono">
            {activeStemCount}/{STEM_NAMES.length} stems listos en IndexedDB
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {onAnalyzeWithStems && (
              <button
                type="button"
                onClick={() => void handleReanalyzeWithStems()}
                disabled={isReanalyzing || isAnalyzing}
                className="px-3 py-1.5 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isReanalyzing ? 'animate-spin' : ''}`} />
                <span>{isReanalyzing ? 'Reanalizando…' : 'Reanalizar con estos stems'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleClearAllStems()}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-red-500 cursor-pointer"
            >
              Limpiar stems
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 p-2.5 rounded-lg bg-red-500/10 border border-red-500/25 text-red-700 dark:text-red-300 text-[11px]">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-start gap-2 p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[11px]">
          <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}
    </div>
  );
};
