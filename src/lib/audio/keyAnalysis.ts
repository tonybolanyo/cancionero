import type { KeyWorkerRequest, KeyWorkerResponse, KeyAnalysis, ChordSegment } from '../../workers/keyAnalysis.worker';
import { extractMonoChannelData } from './bufferUtils';
import { extractAccompanimentSignal } from './hpssVocalSuppression';
import { computeBeatSynchronousChromagrams, computeWindowedChromagrams, WindowedChroma } from './chroma';
import { detectChordsFromChromagram, defaultChordRecognizer } from './chords';
import { averageWindowedChroma, detectKeyFromChroma } from './keyDetection';
import { estimateDetuningCents } from './tuning';

export type { KeyAnalysis, ChordSegment };

export interface KeyAnalysisOptions {
  tempo?: number;
  downbeats?: number[];
  meter?: string;
}

const DEFAULT_KEY_WORKER_TIMEOUT_MS = 120_000;

/**
 * Synchronous chromagram + Krumhansl-Schmuckler + Beat-Sync Metric Viterbi key & chord analysis fallback.
 * Reuses pre-computed windowedChroma when provided to avoid duplicate DSP work.
 */
export function analyzeKeyFromChromagram(
  audioBuffer: AudioBuffer,
  options?: {
    beats?: number[];
    windowedChroma?: WindowedChroma[];
    channelData?: Float32Array;
    detuningCents?: number;
    referenceA4Hz?: number;
    detectedTempo?: number;
    downbeats?: number[];
    meter?: string;
  }
): KeyAnalysis {
  const channelData = options?.channelData ?? extractMonoChannelData(audioBuffer);
  const sampleRate = audioBuffer.sampleRate;

  let detuningCents = options?.detuningCents;
  let referenceA4Hz = options?.referenceA4Hz;

  if (detuningCents === undefined || referenceA4Hz === undefined) {
    const detuning = estimateDetuningCents(channelData, sampleRate);
    detuningCents = detuning.cents;
    referenceA4Hz = detuning.confidence >= 0.35 ? detuning.referenceA4Hz : 440;
  }

  const hasBeatGrid = Boolean(options?.beats && options.beats.length >= 4);
  const windows =
    options?.windowedChroma ??
    (hasBeatGrid
      ? computeBeatSynchronousChromagrams(channelData, sampleRate, options!.beats!, {
          downbeats: options?.downbeats,
          referenceA4Hz,
          suppressOnsets: true,
          onsetSilenceWindowMs: 70
        })
      : computeWindowedChromagrams(channelData, sampleRate, {
          windowDurationSec: 1.5,
          hopDurationSec: 0.75,
          dualBand: true,
          tripleBand: true,
          referenceA4Hz,
          suppressOnsets: true,
          onsetSilenceWindowMs: 80
        }));

  const avgChroma = averageWindowedChroma(windows);
  const detected = detectKeyFromChroma(avgChroma);
  const scale: 'major' | 'minor' = detected.scale === 'Menor' ? 'minor' : 'major';
  const rootKey = detected.key.replace(/m$/, '');

  const alignedChords = detectChordsFromChromagram(windows, defaultChordRecognizer, options?.beats, {
    keyContext: {
      key: rootKey,
      scale,
      confidence: 0.75
    },
    detectedTempo: options?.detectedTempo,
    downbeats: options?.downbeats,
    meter: options?.meter
  });

  const chords: ChordSegment[] = alignedChords.map(seg => ({
    startTime: seg.startTime,
    endTime: seg.endTime,
    chord: seg.chord,
    confidence: seg.confidence ?? 0.75,
    strength: seg.confidence ?? 0.75,
    lowestMidi: seg.lowestMidi,
    centroidMidi: seg.centroidMidi,
    suggestedBaseFret: seg.suggestedBaseFret,
    inversion: seg.inversion
  }));

  return {
    key: rootKey,
    scale,
    confidence: 0.75,
    chroma: avgChroma,
    algorithm: 'Goertzel Chromagram + Krumhansl-Schmuckler + Metric Viterbi',
    chords,
    detuningCents,
    referenceA4Hz
  };
}

/**
 * Runs musical key, scale, and chromagram analysis using Essentia.js WASM in a Web Worker.
 * Offloads heavy signal processing, FFT, and HPCP computations from the main thread
 * and terminates the Worker immediately upon completion or failure to free WASM memory.
 *
 * @param audioBuffer The decoded AudioBuffer from the user's audio file
 * @returns Promise<KeyAnalysis> containing key, scale ('major' | 'minor'), confidence, chroma, and algorithm
 */
export async function analyzeKeyWithEssentia(
  audioBuffer: AudioBuffer,
  beats?: number[],
  options?: KeyAnalysisOptions
): Promise<KeyAnalysis> {
  if (typeof Worker === 'undefined') {
    return analyzeKeyFromChromagram(audioBuffer, {
      beats,
      detectedTempo: options?.tempo,
      downbeats: options?.downbeats,
      meter: options?.meter
    });
  }

  const { default: KeyWorker } = await import('../../workers/keyAnalysis.worker?worker');

  return new Promise((resolve, reject) => {
    let worker: Worker | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const cleanup = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (worker) {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        try {
          worker.terminate();
        } catch {
          // ignore worker termination errors
        }
        worker = null;
      }
    };

    const handleMessage = (e: MessageEvent<KeyWorkerResponse>) => {
      if (e.data.id !== requestId || settled) return;
      settled = true;
      cleanup();

      if (e.data.success && e.data.result) {
        resolve(e.data.result);
      } else {
        reject(new Error(e.data.error || 'Error al analizar la tonalidad con Essentia'));
      }
    };

    const handleError = (err: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Fallo en el Web Worker de Essentia: ${err.message}`));
    };

    const requestId = `key-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

    try {
      const accompaniment = extractAccompanimentSignal(audioBuffer);
      const channelData = accompaniment.mono;
      const transferables: ArrayBuffer[] = [channelData.buffer as ArrayBuffer];
      const useHarmonicBuffer = accompaniment.sideSuppressionApplied;
      if (useHarmonicBuffer) {
        transferables.push(accompaniment.harmonic.buffer as ArrayBuffer);
      }

      worker = new KeyWorker();

      timeoutId = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('El análisis de tonalidad con Essentia excedió el tiempo límite.'));
      }, DEFAULT_KEY_WORKER_TIMEOUT_MS);

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);

      const request: KeyWorkerRequest = {
        id: requestId,
        channelData,
        ...(useHarmonicBuffer
          ? {
              harmonicChannelData: accompaniment.harmonic,
              sideSuppressionApplied: true
            }
          : {}),
        sampleRate: audioBuffer.sampleRate,
        beats,
        tempo: options?.tempo,
        downbeats: options?.downbeats,
        meter: options?.meter
      };

      // Transfer Float32Array buffer(s) for zero-copy memory performance
      worker.postMessage(request, transferables);
    } catch (err: any) {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
  });
}
