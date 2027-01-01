import { AudioAnalysisResult, analyzeAudioWithWebAudio } from '../utils/webAudioAnalyzer';
import { requestServerAudioAnalysis } from '../lib/audio/serverAudioClient';
import { getStoredAuthorToken, isRuntimeAuthorVerified, isServerCookieAuthActive } from '../utils/authConfig';
import {
  SUPPORTED_AUDIO_SHORT_LABEL,
  isSupportedAudioFile,
  resolveAudioMimeType
} from '../lib/audio/audioFormats';

import {
  HybridDspAnchorContext,
  extractHybridDspPromptHints,
  mergeHybridAnalysisResult
} from '../lib/audio/hybridAlignment';
import { buildRhythmPatternsFromAiResponse } from '../lib/audio/rhythmPatternExtractor';

export interface AnalysisProgressCallback {
  (stage: 'reading' | 'ai_analysis' | 'dsp_analysis' | 'complete', message: string): void;
}

export class AudioAnalysisService {
  /**
   * Analyzes an uploaded audio file (WAV, FLAC, AIFF, M4A, OGG/Opus, MP3, etc.)
   * Prioritizes 100% local client-side processing in the browser via Web Audio API + Essentia WASM,
   * fully adhering to privacy, offline and GitHub Pages requirements (0 API credits required).
   * Server AI is only attempted if explicitly requested via options.useServerAi and user is authorized author.
   * When `options.dspAnchor` is provided alongside `useServerAi`, Gemini's semantic chords are aligned
   * to the local beat/downbeat/HPCP grid (`source: 'hybrid_ai_dsp'`).
   */
  static async analyzeAudio(
    file: File,
    onProgress?: AnalysisProgressCallback,
    options?: {
      useServerAi?: boolean;
      authToken?: string;
      tuningHint?: string;
      dspAnchor?: HybridDspAnchorContext | null;
    }
  ): Promise<AudioAnalysisResult> {
    if (!isSupportedAudioFile(file)) {
      throw new Error(
        `Formato no soportado. Por favor sube un archivo de audio (${SUPPORTED_AUDIO_SHORT_LABEL})`
      );
    }

    onProgress?.('reading', 'Leyendo archivo de audio...');

    // 1. Optional Server-Side AI / Hybrid AI + DSP (only if explicitly enabled with author credentials or HttpOnly server cookie)
    if (options?.useServerAi) {
      const token = options?.authToken || getStoredAuthorToken();
      const canUseServerCookie = isRuntimeAuthorVerified() && isServerCookieAuthActive();
      if (!token && !canUseServerCookie) {
        console.info('Audio analysis: no author session available for server AI, using client Web Audio DSP.');
      } else {
        try {
          const dspHints = extractHybridDspPromptHints(options.dspAnchor);
          onProgress?.(
            'ai_analysis',
            dspHints
              ? 'Consultando IA con anclas rítmicas locales (fusión híbrida IA + DSP)...'
              : 'Consultando modelo de Inteligencia Artificial (tempo, escala, acordes)...'
          );

          const mimeType = resolveAudioMimeType(file);
          const { ok, data, durationSeconds } = await requestServerAudioAnalysis(
            file,
            mimeType,
            token || undefined,
            dspHints
          );

          if (ok && data) {
            if (data.success && data.analysis) {
              const a = data.analysis;
              const rawAiResult: AudioAnalysisResult = {
                tempo: Number(a.tempo) || 96,
                key: a.key || 'Am',
                scale: a.scale || 'Menor',
                timeSignature: a.timeSignature || '4/4',
                tuning: a.tuning || 'Estándar (EADGBE)',
                durationSeconds: durationSeconds > 0 ? durationSeconds : (Number(a.durationSeconds) || 0),
                chordProgression: a.chordProgression || 'Am - F - C - G',
                chords: Array.isArray(a.chords)
                  ? a.chords.map((c: any) => ({
                      timestamp: c.timestamp || '0:00',
                      chord: c.chord || 'Am',
                      section: c.section
                    }))
                  : [],
                musicalNotes: a.musicalNotes || 'Análisis armónico generado por IA.',
                suggestedLyricsChords: a.suggestedLyricsChords,
                rhythmAnalysis: a.rhythmPattern
                  ? buildRhythmPatternsFromAiResponse(
                      a.rhythmPattern,
                      Number(a.tempo) || 96,
                      a.timeSignature || '4/4'
                    ) || undefined
                  : undefined,
                source: 'gemini_ai'
              };

              const hasAlignableGrid = Boolean(
                options.dspAnchor &&
                ((options.dspAnchor.beats && options.dspAnchor.beats.length >= 2) ||
                  (options.dspAnchor.beatWindows && options.dspAnchor.beatWindows.length >= 2))
              );

              if (hasAlignableGrid) {
                const { merged, stats } = mergeHybridAnalysisResult(rawAiResult, options.dspAnchor);
                onProgress?.(
                  'complete',
                  `Fusión híbrida completada (${stats.alignedCount} acordes alineados a pulsos locales).`
                );
                return {
                  ...merged,
                  alignmentStats: stats
                };
              }

              onProgress?.('complete', 'Análisis completado con éxito mediante IA.');
              return rawAiResult;
            } else if (data.creditsDepleted) {
              console.info('Créditos de prepago agotados en AI Studio. Usando motor local de DSP.');
            }
          }
        } catch (err) {
          console.warn('Server-side AI analysis not available or depleted, using client Web Audio DSP:', err);
        }
      }
    }

    // 2. Default & reliable path: Local Client-Side Web Audio API + Essentia WASM
    onProgress?.('dsp_analysis', 'Procesando señal con motor local Web Audio DSP...');
    const dspResult = await analyzeAudioWithWebAudio(file, {
      tuningHint: options?.tuningHint
    });
    onProgress?.('complete', 'Análisis local completado exitosamente.');
    return dspResult;
  }
}
