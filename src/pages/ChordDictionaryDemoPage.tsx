import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, Guitar, AlertCircle, Search } from 'lucide-react';
import { EnhancedChordDiagramCard } from '../components/EnhancedChordDiagramCard';
import { loadChordDictionary, getAllChords } from '../services/chordDictionaryService';
import { StringLabelMode } from '../lib/music/chordDiagrams';
import { PageBackNav } from '../components/routing/PageBackNav';

const SCALE_KEY_OPTIONS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const ROOT_FILTERS = ['Todos', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const ChordDictionaryDemoPage: React.FC = () => {
  const [allChords, setAllChords] = useState<string[]>([]);
  const [selectedChords, setSelectedChords] = useState<string[]>(['C', 'Am', 'G', 'D']);
  const [stringLabelMode, setStringLabelMode] = useState<StringLabelMode>('notes');
  const [referenceKey, setReferenceKey] = useState<string>('');
  const [showPositionInfo, setShowPositionInfo] = useState<boolean>(false);
  const [rootFilter, setRootFilter] = useState<string>('Todos');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    demo: true,
    all: false,
    guide: false
  });

  const initializeDictionary = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);
      await loadChordDictionary();
      const chords = getAllChords();
      setAllChords(chords);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al cargar el diccionario de acordes';
      setError(message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    initializeDictionary();
  }, [initializeDictionary]);

  const filteredChords = useMemo(() => {
    return allChords.filter(chord => {
      if (rootFilter !== 'Todos') {
        const rootMatch = chord.match(/^([A-G]#?)/);
        if (!rootMatch || rootMatch[1] !== rootFilter) return false;
      }
      if (searchQuery.trim()) {
        return chord.toLowerCase().includes(searchQuery.trim().toLowerCase());
      }
      return true;
    });
  }, [allChords, rootFilter, searchQuery]);

  const toggleChord = (chord: string) => {
    setSelectedChords(prev =>
      prev.includes(chord)
        ? prev.filter(c => c !== chord)
        : [...prev, chord]
    );
  };

  const toggleSection = (section: string) => {
    setExpandedSections(prev => ({
      ...prev,
      [section]: !prev[section]
    }));
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto space-y-8">
        <div className="pb-4 border-b border-[var(--border-subtle)]">
          <PageBackNav />
        </div>
        {/* Header */}
        <div className="text-center space-y-3">
          <div className="flex items-center justify-center gap-3 mb-4">
            <Guitar className="w-8 h-8 text-[var(--accent-primary)]" />
            <h1 className="text-4xl font-bold text-[var(--text-primary)]">
              Diccionario de Acordes
            </h1>
          </div>
          <p className="text-lg text-[var(--text-secondary)]">
            Sistema de múltiples posiciones verificadas para acordes de guitarra (EADGBE)
          </p>
          <p className="text-sm text-[var(--text-muted)]">
            Explora cada postura con las notas reales que suenan por cuerda o sus grados romanos dentro de la escala
          </p>
        </div>

        {/* Error State */}
        {error && (
          <div className="bg-[var(--state-error-bg)] border border-[var(--state-error-border)] text-[var(--state-error-text)] rounded-lg p-4 flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
              <div>
                <h3 className="font-semibold">Error</h3>
                <p className="text-sm opacity-90">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={initializeDictionary}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--state-error-border)] hover:bg-[var(--bg-hover)] transition-colors shrink-0 cursor-pointer"
            >
              Reintentar
            </button>
          </div>
        )}

        {/* Loading State */}
        {isLoading && (
          <div className="text-center py-12">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[var(--accent-primary)] mx-auto"></div>
            <p className="mt-4 text-[var(--text-muted)]">Cargando diccionario de acordes...</p>
          </div>
        )}

        {!isLoading && !error && (
          <>
            {/* Demo Section */}
            <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl overflow-hidden">
              <button
                type="button"
                onClick={() => toggleSection('demo')}
                className="w-full px-6 py-4 flex items-center justify-between hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
              >
                <div className="text-left">
                  <h2 className="text-2xl font-bold text-[var(--text-primary)]">
                    Acordes Seleccionados ({selectedChords.length})
                  </h2>
                  <p className="text-sm text-[var(--text-muted)] mt-1">
                    Alterna entre posiciones en el mástil y visualiza notas o grados romanos en cada cuerda
                  </p>
                </div>
                <ChevronDown
                  className={`w-6 h-6 text-[var(--text-muted)] transition-transform ${
                    expandedSections.demo ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {expandedSections.demo && (
                <div className="border-t border-[var(--border-subtle)] px-6 py-6 space-y-6">
                  {/* Diagram Controls Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-xl p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--text-secondary)]">
                        Etiqueta por cuerda:
                      </span>
                      <div
                        className="flex items-center bg-[var(--bg-surface)] p-0.5 rounded-lg border border-[var(--border-subtle)]"
                        role="group"
                        aria-label="Modo de etiqueta por cuerda"
                      >
                        <button
                          type="button"
                          onClick={() => setStringLabelMode('notes')}
                          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                            stringLabelMode === 'notes'
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold shadow-xs'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          Notas que suenan (C, E, G)
                        </button>
                        <button
                          type="button"
                          onClick={() => setStringLabelMode('roman')}
                          className={`px-3 py-1.5 rounded-md text-xs font-mono transition-colors cursor-pointer ${
                            stringLabelMode === 'roman'
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold shadow-xs'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          Grados Romanos (I, III, V)
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      {stringLabelMode === 'roman' && (
                        <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                          <span>Escala base:</span>
                          <select
                            value={referenceKey}
                            onChange={(e) => setReferenceKey(e.target.value)}
                            className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-xs font-mono font-semibold text-[var(--accent-primary)] focus:outline-none cursor-pointer"
                            aria-label="Escala de referencia para grados romanos"
                          >
                            <option value="">Raíz de cada acorde</option>
                            {SCALE_KEY_OPTIONS.map(k => (
                              <option key={k} value={k}>
                                Escala de {k}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      <button
                        type="button"
                        onClick={() => setShowPositionInfo(prev => !prev)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          showPositionInfo
                            ? 'bg-[var(--accent-subtle)] border-[var(--accent-primary)] text-[var(--accent-primary)]'
                            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-border)]'
                        }`}
                      >
                        {showPositionInfo ? 'Ocultar ficha técnica' : 'Ver ficha técnica'}
                      </button>
                    </div>
                  </div>

                  {selectedChords.length === 0 ? (
                    <p className="text-[var(--text-muted)] text-center py-8">
                      Selecciona acordes de la lista de abajo
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                      {selectedChords.map(chord => (
                        <div key={chord} className="flex flex-col items-center">
                          <EnhancedChordDiagramCard
                            chord={chord}
                            instrument="guitar"
                            stringLabelMode={stringLabelMode}
                            referenceKey={referenceKey || undefined}
                            showMultiplePositions={true}
                            showPositionInfo={showPositionInfo}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Selector Section */}
            <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl overflow-hidden">
              <button
                type="button"
                onClick={() => toggleSection('all')}
                className="w-full px-6 py-4 flex items-center justify-between hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
              >
                <div className="text-left">
                  <h2 className="text-2xl font-bold text-[var(--text-primary)]">
                    Explorar y Seleccionar Acordes
                  </h2>
                  <p className="text-sm text-[var(--text-muted)] mt-1">
                    {allChords.length} acordes disponibles en el diccionario
                  </p>
                </div>
                <ChevronDown
                  className={`w-6 h-6 text-[var(--text-muted)] transition-transform ${
                    expandedSections.all ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {expandedSections.all && (
                <div className="border-t border-[var(--border-subtle)] px-6 py-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap gap-1.5">
                      {ROOT_FILTERS.map(root => (
                        <button
                          key={root}
                          type="button"
                          onClick={() => setRootFilter(root)}
                          className={`px-2.5 py-1 rounded-lg font-mono text-xs font-semibold transition-colors cursor-pointer ${
                            rootFilter === root
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                              : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]'
                          }`}
                        >
                          {root}
                        </button>
                      ))}
                    </div>

                    <div className="relative w-full sm:w-56">
                      <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Buscar acorde (ej. m7b5, 9)..."
                        className="w-full pl-9 pr-3 py-1.5 rounded-lg text-xs font-mono bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {filteredChords.map(chord => (
                      <button
                        key={chord}
                        type="button"
                        onClick={() => toggleChord(chord)}
                        className={`px-3 py-2 rounded-lg font-mono font-semibold text-sm transition-all cursor-pointer ${
                          selectedChords.includes(chord)
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] shadow-sm'
                            : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]'
                        }`}
                      >
                        {chord}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Guide Section */}
            <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl overflow-hidden">
              <button
                type="button"
                onClick={() => toggleSection('guide')}
                className="w-full px-6 py-4 flex items-center justify-between hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
              >
                <div className="text-left">
                  <h2 className="text-2xl font-bold text-[var(--text-primary)]">
                    Cómo Funciona
                  </h2>
                  <p className="text-sm text-[var(--text-muted)] mt-1">
                    Lectura de diagramas, notas por cuerda y notación de grados romanos
                  </p>
                </div>
                <ChevronDown
                  className={`w-6 h-6 text-[var(--text-muted)] transition-transform ${
                    expandedSections.guide ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {expandedSections.guide && (
                <div className="border-t border-[var(--border-subtle)] px-6 py-6 space-y-6">
                  <div>
                    <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-3">
                      Características
                    </h3>
                    <ul className="space-y-2 text-sm text-[var(--text-secondary)]">
                      <li className="flex items-start gap-2">
                        <span className="text-[var(--accent-primary)] font-bold mt-0.5">•</span>
                        <span><strong>Múltiples posiciones verificadas</strong>: Cada acorde incluye distintas posturas ergonómicas a lo largo del mástil</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="text-[var(--accent-primary)] font-bold mt-0.5">•</span>
                        <span><strong>Notas reales por cuerda</strong>: Debajo de cada cuerda se muestra la nota exacta que suena (o × si está muteada)</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="text-[var(--accent-primary)] font-bold mt-0.5">•</span>
                        <span><strong>Grados romanos (estilo Nashville)</strong>: Puedes alternar a grados dentro de la escala (<code className="font-mono">I, bIII, III, IV, V, bVII, VII</code>) respecto al acorde o a una tonalidad fija</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="text-[var(--accent-primary)] font-bold mt-0.5">•</span>
                        <span><strong>Audición por postura</strong>: Pulsa sobre cualquier diagrama para escuchar exactamente los trastes de esa posición</span>
                      </li>
                    </ul>
                  </div>

                  <div>
                    <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-3">
                      Dificultad de Acordes
                    </h3>
                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-3">
                        <span className="px-3 py-1 rounded bg-[var(--state-success-bg)] text-[var(--state-success-text)] border border-[var(--state-success-border)] font-semibold">Fácil</span>
                        <span className="text-[var(--text-secondary)]">Acordes abiertos, cómodos y con pocos dedos</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="px-3 py-1 rounded bg-[var(--state-warning-bg)] text-[var(--state-warning-text)] border border-[var(--state-warning-border)] font-semibold">Medio</span>
                        <span className="text-[var(--text-secondary)]">Requieren cejilla o posiciones intermedias</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="px-3 py-1 rounded bg-[var(--state-error-bg)] text-[var(--state-error-text)] border border-[var(--state-error-border)] font-semibold">Difícil</span>
                        <span className="text-[var(--text-secondary)]">Cejillas altas o digitaciones jazz extendidas</span>
                      </div>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-3">
                      Lectura de Diagramas
                    </h3>
                    <div className="bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-2 text-sm text-[var(--text-secondary)]">
                      <p><strong className="text-[var(--text-primary)]">○</strong> = Cuerda abierta (al aire)</p>
                      <p><strong className="text-[var(--text-primary)]">×</strong> = Cuerda silenciada (no se toca)</p>
                      <p><strong className="text-[var(--text-primary)]">●</strong> = Dedo en ese traste (el punto interior claro indica la tónica / grado I)</p>
                      <p><strong className="text-[var(--text-primary)]">Nfr</strong> = Número de traste inicial cuando no parte de la cejuela</p>
                      <p><strong className="text-[var(--text-primary)]">Barra continua</strong> = Cejilla con el dedo índice</p>
                      <p><strong className="text-[var(--text-primary)]">Fila inferior superior</strong> = Nota que suena o grado romano (I–VII) en cada cuerda</p>
                      <p><strong className="text-[var(--text-primary)]">Fila inferior tenue</strong> = Afinación al aire de cada cuerda (E A D G B e)</p>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* Info Box */}
            <div className="bg-[var(--state-info-bg)] border border-[var(--state-info-border)] text-[var(--state-info-text)] rounded-lg p-4">
              <p className="text-sm">
                <strong>Nota:</strong> El diccionario de acordes se carga desde{' '}
                <code className="bg-[var(--bg-code)] text-[var(--code-text)] border border-[var(--code-border)] px-2 py-0.5 rounded font-mono text-xs">
                  /public/data/chord-dictionary.json
                </code>
                {' '}con {allChords.length} acordes verificados en afinación estándar EADGBE.
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default ChordDictionaryDemoPage;
