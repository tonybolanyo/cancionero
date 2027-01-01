export type LyricsGenerationEngine = 'templates' | 'chrome_ai' | 'browser_llm' | 'ollama';

export type LyricsLanguage = 'es' | 'en';

export type LyricsMood =
  | 'melancolico'
  | 'esperanzador'
  | 'intimo'
  | 'rebelde'
  | 'nostalgico'
  | 'alegre'
  | 'misterioso';

export type LyricsGenre =
  | 'cancion_autor'
  | 'balada'
  | 'folk'
  | 'rock_acustico'
  | 'indie'
  | 'bolero'
  | 'pop';

export type LyricsStructurePreset = 'clasica' | 'corta' | 'balada' | 'narrativa';

export type LyricsRhymeScheme = 'ABAB' | 'AABB' | 'libre';

export type LocalTextGenDevice = 'webgpu' | 'wasm';

export type BrowserLlmProfileId =
  | 'smollm2-360m'
  | 'qwen25-05b'
  | 'llama32-1b'
  | 'qwen25-15b';

export interface BrowserLlmProfile {
  id: BrowserLlmProfileId;
  modelId: string;
  label: string;
  shortTag: string;
  approxSize: string;
  webgpuDtype: 'q4f16' | 'q4' | 'q8';
  wasmDtype: 'q4' | 'q8';
  description: string;
  recommended?: boolean;
  spanishQuality: 'Básica' | 'Buena' | 'Muy buena';
}

export const BROWSER_LLM_PROFILES: Record<BrowserLlmProfileId, BrowserLlmProfile> = {
  'smollm2-360m': {
    id: 'smollm2-360m',
    modelId: 'HuggingFaceTB/SmolLM2-360M-Instruct',
    label: 'Ultraligero',
    shortTag: 'SmolLM2 360M',
    approxSize: '~250 MB',
    webgpuDtype: 'q4f16',
    wasmDtype: 'q4',
    description: 'Descarga más rápida e inferencia ligera; ideal para inglés o pruebas ágiles.',
    spanishQuality: 'Básica'
  },
  'qwen25-05b': {
    id: 'qwen25-05b',
    modelId: 'onnx-community/Qwen2.5-0.5B-Instruct',
    label: 'Equilibrado',
    shortTag: 'Qwen2.5 0.5B',
    approxSize: '~400 MB',
    webgpuDtype: 'q4f16',
    wasmDtype: 'q4',
    description: 'Buen equilibrio entre peso, velocidad y comprensión del español.',
    recommended: true,
    spanishQuality: 'Buena'
  },
  'llama32-1b': {
    id: 'llama32-1b',
    modelId: 'onnx-community/Llama-3.2-1B-Instruct-q4f16',
    label: 'Llama 1B',
    shortTag: 'Llama 3.2 1B',
    approxSize: '~750 MB',
    webgpuDtype: 'q4f16',
    wasmDtype: 'q4',
    description: 'Versos con mejor ritmo y estructura narrativa; recomendado con WebGPU.',
    spanishQuality: 'Buena'
  },
  'qwen25-15b': {
    id: 'qwen25-15b',
    modelId: 'onnx-community/Qwen2.5-1.5B-Instruct',
    label: 'Calidad alta',
    shortTag: 'Qwen2.5 1.5B',
    approxSize: '~1.1 GB',
    webgpuDtype: 'q4f16',
    wasmDtype: 'q4',
    description: 'La mejor calidad poética en español sin salir del navegador (ideal con WebGPU).',
    spanishQuality: 'Muy buena'
  }
};

export const LYRICS_MOOD_LABELS: Record<LyricsMood, string> = {
  melancolico: 'Melancólico',
  esperanzador: 'Esperanzador',
  intimo: 'Íntimo',
  rebelde: 'Rebelde',
  nostalgico: 'Nostálgico',
  alegre: 'Alegre',
  misterioso: 'Misterioso'
};

export const LYRICS_GENRE_LABELS: Record<LyricsGenre, string> = {
  cancion_autor: 'Canción de autor',
  balada: 'Balada acústica',
  folk: 'Folk / Viaje',
  rock_acustico: 'Rock acústico',
  indie: 'Indie',
  bolero: 'Bolero',
  pop: 'Pop melódico'
};

export const LYRICS_STRUCTURE_LABELS: Record<LyricsStructurePreset, { label: string; detail: string; sections: string[] }> = {
  clasica: {
    label: 'Clásica',
    detail: 'Estrofa 1 · Estribillo · Estrofa 2 · Puente · Estribillo Final',
    sections: ['Estrofa 1', 'Estribillo', 'Estrofa 2', 'Puente', 'Estribillo Final']
  },
  corta: {
    label: 'Corta (boceto)',
    detail: 'Estrofa 1 · Estribillo · Estrofa 2',
    sections: ['Estrofa 1', 'Estribillo', 'Estrofa 2']
  },
  balada: {
    label: 'Balada íntima',
    detail: 'Intro · Estrofa 1 · Estribillo · Estrofa 2 · Estribillo · Outro',
    sections: ['Intro', 'Estrofa 1', 'Estribillo', 'Estrofa 2', 'Estribillo', 'Outro']
  },
  narrativa: {
    label: 'Narrativa',
    detail: 'Estrofa 1 · Estrofa 2 · Estribillo · Estrofa 3 · Puente · Coda',
    sections: ['Estrofa 1', 'Estrofa 2', 'Estribillo', 'Estrofa 3', 'Puente', 'Coda']
  }
};

export const LYRICS_RHYME_LABELS: Record<LyricsRhymeScheme, string> = {
  ABAB: 'Cruzada (ABAB)',
  AABB: 'Pareada (AABB)',
  libre: 'Verso libre'
};

export type LyricsGenerationProgressPhase =
  | 'preparing'
  | 'downloading-model'
  | 'loading-model'
  | 'generating';

export interface LyricsGenerationProgressInfo {
  phase: LyricsGenerationProgressPhase;
  message: string;
  progress?: number;
  loadedBytes?: number;
  totalBytes?: number;
  file?: string;
  partialText?: string;
}

export interface LocalTextGenSupport {
  hasWebGpu: boolean;
  hasWasm: boolean;
  canRunLocal: boolean;
  recommendedDevice?: LocalTextGenDevice;
  reason?: string;
}

export type ChromeAiAvailability =
  | 'unsupported'
  | 'unavailable'
  | 'downloadable'
  | 'downloading'
  | 'available';

export interface ChromeAiSupport {
  supported: boolean;
  availability: ChromeAiAvailability;
  canUse: boolean;
  message: string;
  requiresUserActivation?: boolean;
}

export interface OllamaModelInfo {
  name: string;
  sizeBytes?: number;
  modifiedAt?: string;
  parameterSize?: string;
}

export interface LyricsGenerationRequest {
  engine: LyricsGenerationEngine;
  description: string;
  language: LyricsLanguage;
  mood: LyricsMood;
  genre: LyricsGenre;
  structure: LyricsStructurePreset;
  rhymeScheme: LyricsRhymeScheme;
  keySignature?: string;
  tempo?: string;
  titleHint?: string;
  includeSuggestedChords: boolean;
  variationSeed?: number;
  // Browser LLM options
  browserModelProfile?: BrowserLlmProfileId;
  allowWasmFallback?: boolean;
  temperature?: number;
  maxNewTokens?: number;
  // Ollama options
  ollamaBaseUrl?: string;
  ollamaModel?: string;
}

export interface LyricsGenerationResult {
  lyrics: string;
  suggestedTitle?: string;
  engine: LyricsGenerationEngine;
  model?: string;
  device?: LocalTextGenDevice;
  keywordsUsed?: string[];
  elapsedMs: number;
}
