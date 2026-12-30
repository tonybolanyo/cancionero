import { detect } from '@audio/beat';
import { arbitrateTempoBpm, type TempoCurveAnalysis } from './tempo';
import { refineBeatsForRubato, type BeatElasticityPreset } from './elasticBeatTracker';

export interface BeatWorkerRequest {
  id: string;
  channelData: Float32Array;
  sampleRate: number;
  minBpm?: number;
  maxBpm?: number;
  targetBpm?: number;
  elasticity?: BeatElasticityPreset;
}

export interface BeatWorkerResponse {
  id: string;
  success: boolean;
  result?: {
    onsets: number[];
    beats: number[];
    tempo: number;
    tempoCurve?: TempoCurveAnalysis;
    elasticity?: BeatElasticityPreset;
    trackedBy?: 'ellis_dp' | 'audio_beat';
  };
  error?: string;
}

self.onmessage = (e: MessageEvent<BeatWorkerRequest>) => {
  const { id, channelData, sampleRate, minBpm, maxBpm, targetBpm, elasticity } = e.data;
  try {
    const safeMinBpm = minBpm ?? 55;
    const safeMaxBpm = maxBpm ?? 180;
    const res = detect(channelData, {
      fs: sampleRate,
      minBpm: safeMinBpm,
      maxBpm: safeMaxBpm
    });

    const onsets = Array.from(res.onsets);
    const initialBeats = Array.from(res.beats);
    const detectedTempo = Number(res.bpm.toFixed(2));
    const effectiveElasticity: BeatElasticityPreset = elasticity ?? 'balanced';

    // Reconcile primary targetBpm (from tempo.ts) with @audio/beat tempo before DP tracking
    const unified = arbitrateTempoBpm({
      primaryBpm: targetBpm && targetBpm > 0 ? targetBpm : detectedTempo,
      secondaryBpm: detectedTempo,
      onsets,
      beats: initialBeats,
      minBpm: safeMinBpm,
      maxBpm: safeMaxBpm
    });

    const refined = refineBeatsForRubato(channelData, sampleRate, {
      targetBpm: unified.bpm,
      initialBeats,
      elasticity: effectiveElasticity
    });

    const usedDp = refined.beats.length >= 4 && refined.beats !== initialBeats;

    const response: BeatWorkerResponse = {
      id,
      success: true,
      result: {
        onsets,
        beats: refined.beats,
        tempo: usedDp ? refined.tempo : unified.bpm,
        tempoCurve: refined.tempoCurve,
        elasticity: effectiveElasticity,
        trackedBy: usedDp ? 'ellis_dp' : 'audio_beat'
      }
    };
    self.postMessage(response);
  } catch (err: any) {
    const response: BeatWorkerResponse = {
      id,
      success: false,
      error: err?.message || 'Error analizando onsets y compases rítmicos'
    };
    self.postMessage(response);
  }
};

