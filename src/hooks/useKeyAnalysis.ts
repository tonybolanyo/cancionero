import { useState, useCallback, useRef, useEffect } from 'react';
import {
  KeyAnalysis,
  KeyAnalysisOptions,
  analyzeKeyFromChromagram,
  analyzeKeyWithEssentia
} from '../lib/audio/keyAnalysis';

export interface UseKeyAnalysisReturn {
  keyAnalysis: KeyAnalysis | null;
  isAnalyzingKey: boolean;
  keyError: string | null;
  analyzeKey: (audioBuffer: AudioBuffer, beats?: number[], options?: KeyAnalysisOptions) => Promise<KeyAnalysis | null>;
  resetKeyAnalysis: () => void;
}

/**
 * Hook to execute and manage musical key, scale, and chromagram detection
 * powered by Essentia.js WASM running in a Web Worker.
 */
export function useKeyAnalysis(): UseKeyAnalysisReturn {
  const [keyAnalysis, setKeyAnalysis] = useState<KeyAnalysis | null>(null);
  const [isAnalyzingKey, setIsAnalyzingKey] = useState<boolean>(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const resetKeyAnalysis = useCallback(() => {
    setKeyAnalysis(null);
    setIsAnalyzingKey(false);
    setKeyError(null);
  }, []);

  const analyzeKey = useCallback(async (
    audioBuffer: AudioBuffer,
    beats?: number[],
    options?: KeyAnalysisOptions
  ): Promise<KeyAnalysis | null> => {
    setIsAnalyzingKey(true);
    setKeyError(null);

    try {
      const result = await analyzeKeyWithEssentia(audioBuffer, beats, options);
      if (isMountedRef.current) {
        setKeyAnalysis(result);
        setIsAnalyzingKey(false);
      }
      return result;
    } catch (err: any) {
      console.warn('Essentia key analysis failed, using Goertzel chromagram fallback:', err);
      try {
        const fallback = analyzeKeyFromChromagram(audioBuffer, {
          beats,
          detectedTempo: options?.tempo,
          downbeats: options?.downbeats,
          meter: options?.meter
        });
        if (isMountedRef.current) {
          setKeyAnalysis(fallback);
          setIsAnalyzingKey(false);
        }
        return fallback;
      } catch (fallbackErr: any) {
        if (isMountedRef.current) {
          setKeyError(fallbackErr?.message || err?.message || 'Error al analizar tonalidad y escala.');
          setIsAnalyzingKey(false);
        }
        return null;
      }
    }
  }, []);

  return {
    keyAnalysis,
    isAnalyzingKey,
    keyError,
    analyzeKey,
    resetKeyAnalysis
  };
}
