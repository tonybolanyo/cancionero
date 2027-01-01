import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Cpu,
  Feather,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Sparkles,
  Square,
  Wand2,
  X
} from 'lucide-react';
import { AccessibleModal } from '../modals/AccessibleModal';
import {
  BROWSER_LLM_PROFILES,
  BrowserLlmProfileId,
  ChromeAiSupport,
  LYRICS_GENRE_LABELS,
  LYRICS_MOOD_LABELS,
  LYRICS_RHYME_LABELS,
  LYRICS_STRUCTURE_LABELS,
  LyricsGenerationEngine,
  LyricsGenerationProgressInfo,
  LyricsGenerationResult,
  LyricsGenre,
  LyricsLanguage,
  LyricsMood,
  LyricsRhymeScheme,
  LyricsStructurePreset,
  OllamaModelInfo
} from '../../types/lyricsGeneration';
import {
  LyricsGenerationService,
  isLyricsGenerationCancelledError
} from '../../services/lyricsGenerationService';
import {
  DEFAULT_OLLAMA_BASE_URL,
  listOllamaModels
} from '../../services/ollamaLyricsService';
import {
  CHROME_AI_MODEL_LABEL,
  checkChromeAiSupport
} from '../../services/chromeAiLyricsService';

const PREFS_STORAGE_KEY = 'cancionero_lyrics_generator_prefs_v1';

interface StoredGeneratorPrefs {
  engine: LyricsGenerationEngine;
  language: LyricsLanguage;
  mood: LyricsMood;
  genre: LyricsGenre;
  structure: LyricsStructurePreset;
  rhymeScheme: LyricsRhymeScheme;
  includeSuggestedChords: boolean;
  browserModelProfile: BrowserLlmProfileId;
  allowWasmFallback: boolean;
  ollamaBaseUrl: string;
  ollamaModel: string;
}

const DEFAULT_PREFS: StoredGeneratorPrefs = {
  engine: 'templates',
  language: 'es',
  mood: 'melancolico',
  genre: 'cancion_autor',
  structure: 'clasica',
  rhymeScheme: 'ABAB',
  includeSuggestedChords: true,
  browserModelProfile: 'qwen25-05b',
  allowWasmFallback: true,
  ollamaBaseUrl: DEFAULT_OLLAMA_BASE_URL,
  ollamaModel: 'qwen2.5:3b'
};

const VALID_ENGINES = new Set<LyricsGenerationEngine>([
  'templates',
  'chrome_ai',
  'browser_llm',
  'ollama'
]);

function loadStoredPrefs(): StoredGeneratorPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<StoredGeneratorPrefs>;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      engine:
        parsed.engine && VALID_ENGINES.has(parsed.engine)
          ? parsed.engine
          : DEFAULT_PREFS.engine,
      browserModelProfile:
        parsed.browserModelProfile && parsed.browserModelProfile in BROWSER_LLM_PROFILES
          ? parsed.browserModelProfile
          : DEFAULT_PREFS.browserModelProfile
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function saveStoredPrefs(prefs: StoredGeneratorPrefs): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

function inferGenreFromSong(rawGenre?: string): LyricsGenre {
  const g = (rawGenre || '').toLowerCase();
  if (g.includes('balada')) return 'balada';
  if (g.includes('folk')) return 'folk';
  if (g.includes('rock')) return 'rock_acustico';
  if (g.includes('indie')) return 'indie';
  if (g.includes('bolero')) return 'bolero';
  if (g.includes('pop')) return 'pop';
  return 'cancion_autor';
}

const SAMPLE_PROMPTS_ES = [
  'Un reencuentro en una estación de tren lluviosa después de varios años, entre la nostalgia y las ganas de empezar de nuevo.',
  'Una noche de verano junto al mar con guitarra y amigos, celebrando lo sencillo y la libertad del camino.',
  'Echar de menos la casa de la infancia, las tardes lentas y la voz de quienes ya no están.'
];

const SAMPLE_PROMPTS_EN = [
  'Walking through an empty train station in the rain, remembering an old love and deciding to move forward.',
  'A summer road trip by the coast with friends, windows down and guitars in the back seat.'
];

export interface LyricsGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  songTitle?: string;
  songGenre?: string;
  keySignature?: string;
  tempo?: string;
  hasExistingLyrics: boolean;
  onApply: (
    lyrics: string,
    mode: 'replace' | 'append',
    options?: { suggestedTitle?: string; engineLabel?: string }
  ) => void;
}

const ENGINE_CARDS: Array<{
  id: LyricsGenerationEngine;
  title: string;
  subtitle: string;
  badge: string;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    id: 'templates',
    title: 'Plantillas locales',
    subtitle: 'Instantáneo, offline y sin descargas.',
    badge: '0 MB',
    icon: Feather
  },
  {
    id: 'chrome_ai',
    title: 'Gemini Nano (Chrome)',
    subtitle: 'IA integrada en Chrome de escritorio.',
    badge: 'Chrome IA',
    icon: Globe
  },
  {
    id: 'browser_llm',
    title: 'Modelo en navegador',
    subtitle: 'IA local (WebGPU / WASM) en caché.',
    badge: 'Local IA',
    icon: Cpu
  },
  {
    id: 'ollama',
    title: 'Ollama local',
    subtitle: 'Tu equipo con modelos 3B–8B.',
    badge: 'localhost',
    icon: Server
  }
];

export const LyricsGeneratorModal: React.FC<LyricsGeneratorModalProps> = ({
  isOpen,
  onClose,
  songTitle,
  songGenre,
  keySignature = 'Am',
  tempo,
  hasExistingLyrics,
  onApply
}) => {
  const initialPrefs = useMemo(() => loadStoredPrefs(), []);
  const [engine, setEngine] = useState<LyricsGenerationEngine>(initialPrefs.engine);
  const [description, setDescription] = useState('');
  const [language, setLanguage] = useState<LyricsLanguage>(initialPrefs.language);
  const [mood, setMood] = useState<LyricsMood>(initialPrefs.mood);
  const [genre, setGenre] = useState<LyricsGenre>(
    () => (songGenre ? inferGenreFromSong(songGenre) : initialPrefs.genre)
  );
  const [structure, setStructure] = useState<LyricsStructurePreset>(initialPrefs.structure);
  const [rhymeScheme, setRhymeScheme] = useState<LyricsRhymeScheme>(initialPrefs.rhymeScheme);
  const [includeSuggestedChords, setIncludeSuggestedChords] = useState<boolean>(
    initialPrefs.includeSuggestedChords
  );
  const [variationSeed, setVariationSeed] = useState(0);

  // Browser LLM state
  const [browserModelProfile, setBrowserModelProfile] = useState<BrowserLlmProfileId>(
    initialPrefs.browserModelProfile
  );
  const [allowWasmFallback, setAllowWasmFallback] = useState<boolean>(
    initialPrefs.allowWasmFallback
  );
  const localSupport = useMemo(() => LyricsGenerationService.getLocalSupport(), []);

  // Chrome Built-in AI (Gemini Nano) state
  const [chromeAiSupport, setChromeAiSupport] = useState<ChromeAiSupport | null>(null);
  const [isCheckingChromeAi, setIsCheckingChromeAi] = useState(false);

  // Ollama state
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState<string>(initialPrefs.ollamaBaseUrl);
  const [ollamaModel, setOllamaModel] = useState<string>(initialPrefs.ollamaModel);
  const [ollamaModels, setOllamaModels] = useState<OllamaModelInfo[]>([]);
  const [isCheckingOllama, setIsCheckingOllama] = useState(false);
  const [ollamaStatus, setOllamaStatus] = useState<{
    type: 'idle' | 'ok' | 'error';
    message?: string;
  }>({ type: 'idle' });

  // Generation & output state
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressInfo, setProgressInfo] = useState<LyricsGenerationProgressInfo | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [generatedText, setGeneratedText] = useState('');
  const [lastResult, setLastResult] = useState<LyricsGenerationResult | null>(null);
  const [applySuggestedTitle, setApplySuggestedTitle] = useState<boolean>(() => !songTitle?.trim());

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    saveStoredPrefs({
      engine,
      language,
      mood,
      genre,
      structure,
      rhymeScheme,
      includeSuggestedChords,
      browserModelProfile,
      allowWasmFallback,
      ollamaBaseUrl,
      ollamaModel
    });
  }, [
    engine,
    language,
    mood,
    genre,
    structure,
    rhymeScheme,
    includeSuggestedChords,
    browserModelProfile,
    allowWasmFallback,
    ollamaBaseUrl,
    ollamaModel
  ]);

  useEffect(() => {
    if (isOpen) {
      setApplySuggestedTitle(!songTitle?.trim());
    } else if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setIsGenerating(false);
    }
  }, [isOpen, songTitle]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setIsCheckingChromeAi(true);
    void checkChromeAiSupport(language)
      .then((support) => {
        if (!cancelled) setChromeAiSupport(support);
      })
      .finally(() => {
        if (!cancelled) setIsCheckingChromeAi(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, language]);

  const handleRefreshChromeAi = async () => {
    setIsCheckingChromeAi(true);
    try {
      const support = await checkChromeAiSupport(language);
      setChromeAiSupport(support);
    } finally {
      setIsCheckingChromeAi(false);
    }
  };

  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, []);

  const handleDetectOllamaModels = async () => {
    setIsCheckingOllama(true);
    setOllamaStatus({ type: 'idle' });
    setErrorMsg(null);
    try {
      const models = await listOllamaModels(ollamaBaseUrl);
      setOllamaModels(models);
      if (models.length === 0) {
        setOllamaStatus({
          type: 'error',
          message: 'Ollama respondió, pero no hay modelos instalados. Ejecuta: ollama pull qwen2.5:3b'
        });
      } else {
        if (!models.some((m) => m.name === ollamaModel)) {
          setOllamaModel(models[0].name);
        }
        setOllamaStatus({
          type: 'ok',
          message: `${models.length} modelo${models.length === 1 ? '' : 's'} detectado${models.length === 1 ? '' : 's'}.`
        });
      }
    } catch (err) {
      setOllamaModels([]);
      setOllamaStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'No se pudo conectar con Ollama.'
      });
    } finally {
      setIsCheckingOllama(false);
    }
  };

  const runGeneration = async (seedOverride?: number, engineOverride?: LyricsGenerationEngine) => {
    const activeEngine = engineOverride || engine;
    if (!description.trim()) {
      setErrorMsg('Escribe una descripción de la canción (tema, escena o emoción).');
      return;
    }

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setIsGenerating(true);
    setErrorMsg(null);
    setProgressInfo({
      phase: 'preparing',
      message:
        activeEngine === 'templates'
          ? 'Construyendo borrador local...'
          : activeEngine === 'chrome_ai'
          ? `Preparando ${CHROME_AI_MODEL_LABEL}...`
          : activeEngine === 'ollama'
          ? `Conectando con Ollama (${ollamaModel})...`
          : `Preparando ${BROWSER_LLM_PROFILES[browserModelProfile].shortTag}...`
    });
    setGeneratedText('');
    setLastResult(null);

    try {
      const result = await LyricsGenerationService.generate(
        {
          engine: activeEngine,
          description: description.trim(),
          language,
          mood,
          genre,
          structure,
          rhymeScheme,
          keySignature,
          tempo,
          titleHint: songTitle?.trim() || undefined,
          includeSuggestedChords,
          variationSeed: seedOverride ?? variationSeed,
          browserModelProfile,
          allowWasmFallback,
          ollamaBaseUrl,
          ollamaModel
        },
        (info) => {
          setProgressInfo(info);
          if (info.partialText) {
            setGeneratedText(info.partialText);
          }
        },
        controller.signal
      );

      setGeneratedText(result.lyrics);
      setLastResult(result);
      setProgressInfo(null);
    } catch (err) {
      if (isLyricsGenerationCancelledError(err)) {
        setProgressInfo(null);
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo generar la letra.');
      setProgressInfo(null);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setIsGenerating(false);
    }
  };

  const handleCancelGeneration = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (engine === 'browser_llm') {
      LyricsGenerationService.cancel();
    }
    setIsGenerating(false);
    setProgressInfo(null);
  };

  const handleApply = (mode: 'replace' | 'append') => {
    const clean = generatedText.trim();
    if (!clean) return;
    const engineLabel =
      lastResult?.engine === 'templates'
        ? 'Plantillas locales'
        : lastResult?.engine === 'chrome_ai'
        ? lastResult.model || CHROME_AI_MODEL_LABEL
        : lastResult?.engine === 'ollama'
        ? `Ollama (${lastResult.model || ollamaModel})`
        : `Navegador (${lastResult?.model || BROWSER_LLM_PROFILES[browserModelProfile].shortTag})`;

    onApply(clean, mode, {
      suggestedTitle:
        applySuggestedTitle && lastResult?.suggestedTitle && !songTitle?.trim()
          ? lastResult.suggestedTitle
          : undefined,
      engineLabel
    });
    onClose();
  };

  const handleRandomPrompt = () => {
    const pool = language === 'es' ? SAMPLE_PROMPTS_ES : SAMPLE_PROMPTS_EN;
    const next = pool[Math.floor(Math.random() * pool.length)];
    setDescription(next);
    setErrorMsg(null);
  };

  const handleRegenerate = () => {
    const nextSeed = variationSeed + 1;
    setVariationSeed(nextSeed);
    void runGeneration(nextSeed);
  };

  const activeEngineLabel = ENGINE_CARDS.find((c) => c.id === engine)?.title || 'Local';
  const selectedProfile = BROWSER_LLM_PROFILES[browserModelProfile];

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel="Generador local de letras sin IA externa"
      panelClassName="w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl p-5 sm:p-6"
    >
      <div className="space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[var(--accent-primary)]" />
              <span>Generar letra local (sin IA externa)</span>
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Elige en cada ocasión cómo crear un borrador desde tu descripción: plantillas, Gemini Nano en Chrome, modelo en el navegador u Ollama local.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar generador de letras"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 4-Engine Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {ENGINE_CARDS.map((card) => {
            const Icon = card.icon;
            const active = engine === card.id;
            return (
              <button
                key={card.id}
                type="button"
                disabled={isGenerating}
                onClick={() => {
                  setEngine(card.id);
                  setErrorMsg(null);
                }}
                className={`text-left p-3 rounded-xl border transition-all cursor-pointer disabled:opacity-60 ${
                  active
                    ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] shadow-xs'
                    : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] hover:border-[var(--accent-border)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                      active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{card.title}</span>
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                      active
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold'
                        : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-subtle)]'
                    }`}
                  >
                    {card.badge}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] mt-1 leading-snug">
                  {card.subtitle}
                </p>
              </button>
            );
          })}
        </div>

        {/* Main 2-column workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Prompt + Settings */}
          <div className="lg:col-span-6 space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="lyrics-gen-description"
                  className="text-xs font-semibold text-[var(--text-primary)]"
                >
                  Descripción de la canción
                </label>
                <button
                  type="button"
                  onClick={handleRandomPrompt}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-primary)] hover:underline cursor-pointer"
                >
                  <Wand2 className="w-3 h-3" />
                  <span>Idea de ejemplo</span>
                </button>
              </div>
              <textarea
                id="lyrics-gen-description"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  language === 'es'
                    ? 'Ej: Una despedida serena en un café de invierno, recordando lo vivido sin rencor y mirando hacia adelante...'
                    : 'Ex: A quiet goodbye at a winter café, remembering the good times without regret...'
                }
                className="w-full rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] outline-none p-3 text-xs sm:text-sm text-[var(--text-primary)] resize-y leading-relaxed"
              />
            </div>

            {/* Common Musical/Poetic Controls */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">Idioma</span>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as LyricsLanguage)}
                  className="w-full px-2 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer"
                >
                  <option value="es">Español</option>
                  <option value="en">Inglés</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">Tono / Ánimo</span>
                <select
                  value={mood}
                  onChange={(e) => setMood(e.target.value as LyricsMood)}
                  className="w-full px-2 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer"
                >
                  {(Object.keys(LYRICS_MOOD_LABELS) as LyricsMood[]).map((m) => (
                    <option key={m} value={m}>
                      {LYRICS_MOOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">Género</span>
                <select
                  value={genre}
                  onChange={(e) => setGenre(e.target.value as LyricsGenre)}
                  className="w-full px-2 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer"
                >
                  {(Object.keys(LYRICS_GENRE_LABELS) as LyricsGenre[]).map((g) => (
                    <option key={g} value={g}>
                      {LYRICS_GENRE_LABELS[g]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 col-span-2 sm:col-span-2">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">Estructura</span>
                <select
                  value={structure}
                  onChange={(e) => setStructure(e.target.value as LyricsStructurePreset)}
                  className="w-full px-2 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer"
                >
                  {(Object.keys(LYRICS_STRUCTURE_LABELS) as LyricsStructurePreset[]).map((s) => (
                    <option key={s} value={s}>
                      {LYRICS_STRUCTURE_LABELS[s].label} — {LYRICS_STRUCTURE_LABELS[s].detail}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">Rima</span>
                <select
                  value={rhymeScheme}
                  onChange={(e) => setRhymeScheme(e.target.value as LyricsRhymeScheme)}
                  className="w-full px-2 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer"
                >
                  {(Object.keys(LYRICS_RHYME_LABELS) as LyricsRhymeScheme[]).map((r) => (
                    <option key={r} value={r}>
                      {LYRICS_RHYME_LABELS[r]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeSuggestedChords}
                onChange={(e) => setIncludeSuggestedChords(e.target.checked)}
                className="accent-[var(--accent-primary)] cursor-pointer"
              />
              <span>
                Incluir acordes sugeridos en tonalidad{' '}
                <strong className="font-mono text-[var(--accent-primary)]">{keySignature}</strong>
              </span>
            </label>

            {/* Engine-specific Options */}
            {engine === 'templates' && (
              <div className="p-3 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] leading-relaxed">
                Extrae palabras clave de tu descripción y compone un borrador rimado y editable al instante, 100% sin red ni descargas. Pulsa <strong>Otra versión</strong> para probar distintas combinaciones.
              </div>
            )}

            {engine === 'chrome_ai' && (
              <div className="p-3 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">
                    IA integrada en Chrome (LanguageModel)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${
                        isCheckingChromeAi
                          ? 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                          : chromeAiSupport?.availability === 'available'
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                          : chromeAiSupport?.availability === 'downloadable' ||
                            chromeAiSupport?.availability === 'downloading'
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                          : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {isCheckingChromeAi
                        ? 'Comprobando...'
                        : chromeAiSupport?.availability === 'available'
                        ? 'Listo'
                        : chromeAiSupport?.availability === 'downloadable'
                        ? 'Descargable'
                        : chromeAiSupport?.availability === 'downloading'
                        ? 'Descargando'
                        : 'No disponible'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRefreshChromeAi()}
                      disabled={isCheckingChromeAi}
                      title="Volver a comprobar disponibilidad de Gemini Nano"
                      aria-label="Volver a comprobar disponibilidad de Gemini Nano"
                      className="p-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[var(--text-secondary)] cursor-pointer disabled:opacity-50"
                    >
                      {isCheckingChromeAi ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                </div>

                <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                  {chromeAiSupport?.message ||
                    'Comprobando si tu navegador incluye Gemini Nano para generación local sin descargas adicionales.'}
                </p>

                <p className="text-[10px] text-[var(--text-muted)] leading-snug">
                  Funciona en Chrome de escritorio reciente sin claves API ni servidor. Chrome gestiona y comparte el modelo localmente entre sitios.
                </p>
              </div>
            )}

            {engine === 'browser_llm' && (
              <div className="p-3 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">Perfil del modelo local</span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${
                      localSupport.hasWebGpu
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {localSupport.hasWebGpu ? 'WebGPU listo' : 'Modo WASM'}
                  </span>
                </div>

                <select
                  value={browserModelProfile}
                  onChange={(e) => setBrowserModelProfile(e.target.value as BrowserLlmProfileId)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer"
                >
                  {(Object.keys(BROWSER_LLM_PROFILES) as BrowserLlmProfileId[]).map((id) => {
                    const p = BROWSER_LLM_PROFILES[id];
                    return (
                      <option key={id} value={id}>
                        {p.shortTag} ({p.approxSize}) — Español: {p.spanishQuality}
                        {p.recommended ? ' · Recomendado' : ''}
                      </option>
                    );
                  })}
                </select>

                <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                  {selectedProfile.description} La primera vez se descarga y queda guardado en la caché de tu navegador.
                </p>

                {!localSupport.hasWebGpu && (
                  <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowWasmFallback}
                      onChange={(e) => setAllowWasmFallback(e.target.checked)}
                      className="accent-[var(--accent-primary)] cursor-pointer"
                    />
                    <span>Permitir ejecución por WASM (más lenta sin GPU)</span>
                  </label>
                )}
              </div>
            )}

            {engine === 'ollama' && (
              <div className="p-3 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-2.5 text-xs">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={ollamaBaseUrl}
                    onChange={(e) => setOllamaBaseUrl(e.target.value)}
                    placeholder="http://localhost:11434"
                    aria-label="URL del servidor Ollama"
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleDetectOllamaModels()}
                    disabled={isCheckingOllama}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[11px] font-semibold text-[var(--text-primary)] cursor-pointer shrink-0 disabled:opacity-60"
                  >
                    {isCheckingOllama ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3 h-3" />
                    )}
                    <span>Detectar modelos</span>
                  </button>
                </div>

                {ollamaModels.length > 0 ? (
                  <select
                    value={ollamaModel}
                    onChange={(e) => setOllamaModel(e.target.value)}
                    aria-label="Modelo de Ollama"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono text-xs text-[var(--text-primary)] cursor-pointer"
                  >
                    {ollamaModels.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name}
                        {m.parameterSize ? ` (${m.parameterSize})` : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={ollamaModel}
                    onChange={(e) => setOllamaModel(e.target.value)}
                    placeholder="Nombre del modelo (ej. qwen2.5:3b, llama3.2)"
                    aria-label="Nombre del modelo de Ollama"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                )}

                {ollamaStatus.type === 'ok' && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                    {ollamaStatus.message}
                  </p>
                )}
                {ollamaStatus.type === 'error' && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 leading-snug">
                    {ollamaStatus.message}
                  </p>
                )}

                <p className="text-[10px] text-[var(--text-muted)] leading-snug">
                  Para permitir la conexión desde el navegador inicia Ollama con:{' '}
                  <code className="font-mono text-[var(--text-secondary)]">OLLAMA_ORIGINS=&quot;*&quot; ollama serve</code>
                </p>
              </div>
            )}

            {/* Generate / Cancel Button */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {!isGenerating ? (
                <button
                  type="button"
                  disabled={engine === 'chrome_ai' && !isCheckingChromeAi && Boolean(chromeAiSupport && !chromeAiSupport.canUse)}
                  onClick={() => void runGeneration()}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] text-xs sm:text-sm font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Generar con {activeEngineLabel}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCancelGeneration}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Cancelar generación</span>
                </button>
              )}

              {generatedText.trim() && !isGenerating && (
                <button
                  type="button"
                  onClick={handleRegenerate}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
                  title="Generar una variación nueva con el mismo motor"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Otra versión</span>
                </button>
              )}
            </div>

            {/* Error Banner */}
            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p className="leading-snug">{errorMsg}</p>
                </div>
                {engine !== 'templates' && (
                  <button
                    type="button"
                    onClick={() => {
                      setEngine('templates');
                      setErrorMsg(null);
                      void runGeneration(variationSeed, 'templates');
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] border border-rose-500/30 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)] cursor-pointer"
                  >
                    <Feather className="w-3 h-3 text-[var(--accent-primary)]" />
                    <span>Probar con Plantillas locales ahora</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Right: Live Preview / Editable Output */}
          <div className="lg:col-span-6 flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="lyrics-gen-preview"
                className="text-xs font-semibold text-[var(--text-primary)]"
              >
                Vista previa editable
              </label>
              {lastResult && (
                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                  {lastResult.model || lastResult.engine}
                  {lastResult.device ? ` · ${lastResult.device}` : ''} ·{' '}
                  {lastResult.elapsedMs < 1000
                    ? `${lastResult.elapsedMs} ms`
                    : `${(lastResult.elapsedMs / 1000).toFixed(1)} s`}
                </span>
              )}
            </div>

            {progressInfo && (
              <div className="p-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-primary)] shrink-0" />
                    <span className="truncate">{progressInfo.message}</span>
                  </span>
                  {typeof progressInfo.progress === 'number' && (
                    <span className="font-mono text-[10px] tabular-nums shrink-0">
                      {progressInfo.progress}%
                    </span>
                  )}
                </div>
                {typeof progressInfo.progress === 'number' && (
                  <div className="w-full h-1.5 rounded-full bg-[var(--border-subtle)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--accent-primary)] transition-all duration-150"
                      style={{ width: `${Math.max(2, Math.min(100, progressInfo.progress))}%` }}
                    />
                  </div>
                )}
              </div>
            )}

            <textarea
              id="lyrics-gen-preview"
              rows={17}
              value={generatedText}
              onChange={(e) => setGeneratedText(e.target.value)}
              spellCheck={true}
              placeholder="Aquí aparecerá la letra generada. Podrás editar cualquier verso antes de pasarla al editor principal."
              className="flex-1 w-full rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] outline-none p-3 font-mono text-xs text-[var(--text-primary)] resize-y leading-relaxed"
            />

            {lastResult?.suggestedTitle && !songTitle?.trim() && (
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={applySuggestedTitle}
                  onChange={(e) => setApplySuggestedTitle(e.target.checked)}
                  className="accent-[var(--accent-primary)] cursor-pointer"
                />
                <span>
                  Usar también título sugerido:{' '}
                  <strong className="text-[var(--text-primary)]">&quot;{lastResult.suggestedTitle}&quot;</strong>
                </span>
              </label>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cerrar
              </button>

              {hasExistingLyrics && (
                <button
                  type="button"
                  disabled={!generatedText.trim() || isGenerating}
                  onClick={() => handleApply('append')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-xs font-semibold text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Añadir al final</span>
                </button>
              )}

              <button
                type="button"
                disabled={!generatedText.trim() || isGenerating}
                onClick={() => handleApply('replace')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{hasExistingLyrics ? 'Reemplazar letra' : 'Insertar letra'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </AccessibleModal>
  );
};
