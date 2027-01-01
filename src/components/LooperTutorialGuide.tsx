import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Footprints,
  Headphones,
  Layers,
  Play,
  RotateCcw,
  RotateCw,
  Square,
  Volume2
} from 'lucide-react';
import {
  ACOUSTIC_PAD_LESSONS,
  buildDemoRc20xlPracticeGroove,
  LOOPER_COMMON_MISTAKES,
  LOOPER_TUTORIAL_LESSONS
} from '../lib/music/looperTutorial';
import { playRhythmPatternSequence, type TabPlaybackHandle } from '../lib/audio/chordSynth';
import type { ParsedRhythmBlock } from '../lib/music/rhythmNotation';

type SimState = 'empty' | 'recording' | 'playing' | 'overdub' | 'stopped';

export interface LooperTutorialGuideProps {
  /** Optional song-specific groove block to power the RC-20XL simulator */
  practiceBlock?: ParsedRhythmBlock;
  tempo?: number;
  timeSignature?: string;
  compact?: boolean;
}

const SIM_STEPS = [
  { key: 'rec', label: '1. Graba C1 (BO+CA)' },
  { key: 'play', label: '2. Cierra y reproduce' },
  { key: 'overdub', label: '3. Añade C2 (CU+PU)' },
  { key: 'undo', label: '4. Quita C2 (UNDO)' },
  { key: 'redo', label: '5. Recupera C2 (REDO)' },
  { key: 'stop', label: '6. Silencio (STOP)' }
] as const;

/**
 * Interactive tutorial for learning how to create live looper covers with a
 * single-track pedal (Boss RC-20XL), acoustic guitar body percussion, and
 * dynamic UNDO/REDO + STOP arrangement techniques.
 */
export const LooperTutorialGuide: React.FC<LooperTutorialGuideProps> = ({
  practiceBlock,
  tempo = 94,
  timeSignature = '4/4',
  compact = false
}) => {
  const [openLessonId, setOpenLessonId] = useState<string>(LOOPER_TUTORIAL_LESSONS[0].id);
  const [activePadId, setActivePadId] = useState<string | null>(null);
  const [audioEnabled, setAudioEnabled] = useState(true);

  // Interactive Boss RC-20XL 2-pedal simulator state
  const [simState, setSimState] = useState<SimState>('empty');
  const [layers, setLayers] = useState<Array<{ id: 1 | 2; label: string }>>([]);
  const [undoLayer, setUndoLayer] = useState<{ id: 1 | 2; label: string } | null>(null);
  const [undoActive, setUndoActive] = useState(false);
  const [lastMessage, setLastMessage] = useState<string>(
    'Pulsa el pedal izquierdo (REC) para empezar a grabar la Capa 1 (Bombo + Caja).'
  );
  const [completedMissions, setCompletedMissions] = useState<Set<string>>(() => new Set());

  const handleRef = useRef<TabPlaybackHandle | null>(null);
  const padHandleRef = useRef<TabPlaybackHandle | null>(null);

  const simGroove = useMemo(
    () => practiceBlock || buildDemoRc20xlPracticeGroove(timeSignature, tempo),
    [practiceBlock, timeSignature, tempo]
  );

  const stopAllAudio = () => {
    handleRef.current?.stop();
    handleRef.current = null;
    padHandleRef.current?.stop();
    padHandleRef.current = null;
    setActivePadId(null);
  };

  useEffect(() => {
    return () => {
      stopAllAudio();
    };
  }, []);

  const syncSimAudio = (nextState: SimState, hasC1: boolean, hasC2Visible: boolean) => {
    handleRef.current?.stop();
    handleRef.current = null;
    if (!audioEnabled) return;
    if (nextState === 'empty' || nextState === 'stopped') return;

    const filter: 1 | 2 | 'all' =
      hasC1 && hasC2Visible ? 'all' : hasC1 ? 1 : 2;

    handleRef.current = playRhythmPatternSequence(simGroove, {
      tempo: simGroove.tempo || tempo,
      loop: true,
      withMetronome: nextState === 'recording' || nextState === 'overdub',
      looperLayerFilter: filter
    });
  };

  const markMission = (key: string) => {
    setCompletedMissions((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const handleLeftPedal = () => {
    if (simState === 'empty') {
      const nextLayers = [{ id: 1 as const, label: 'C1 · Bombo + Caja (BO+CA)' }];
      setSimState('recording');
      setLayers(nextLayers);
      setUndoLayer(null);
      setUndoActive(false);
      setLastMessage('REC activo: toca 1 vuelta limpia de BO+CA y vuelve a pulsar el pedal izq. para cerrar en el tiempo 1.');
      markMission('rec');
      syncSimAudio('recording', true, false);
      return;
    }

    if (simState === 'recording') {
      setSimState('playing');
      setLastMessage('PLAY activo: tu base está sonando en bucle. Pulsa el pedal izq. otra vez para entrar en OVERDUB.');
      markMission('play');
      syncSimAudio('playing', true, false);
      return;
    }

    if (simState === 'playing') {
      if (layers.length < 2) {
        const nextLayer = { id: 2 as const, label: 'C2 · Cuerdas + Puente (CU+PU)' };
        setLayers([...layers, nextLayer]);
        setUndoLayer(nextLayer);
        setUndoActive(false);
        setSimState('overdub');
        setLastMessage('OVERDUB activo: se añade C2 (CU+PU). Quedará lista en el buffer de UNDO de 1 nivel.');
        markMission('overdub');
        syncSimAudio('overdub', true, true);
      } else if (undoActive) {
        // Teach real RC-20XL hardware caveat!
        setUndoActive(false);
        setSimState('overdub');
        setLastMessage('Nuevo OVERDUB grabado sobre una capa que estaba en UNDO: en el RC-20XL real esto reemplaza el buffer anterior.');
        syncSimAudio('overdub', true, true);
      } else {
        setSimState('overdub');
        setLastMessage('OVERDUB activo: reforzando las capas existentes. Pulsa de nuevo para volver a PLAY.');
        syncSimAudio('overdub', true, true);
      }
      return;
    }

    if (simState === 'overdub') {
      setSimState('playing');
      setLastMessage('PLAY activo con las capas sumadas. Prueba a mantener pulsado UNDO en el pedal derecho.');
      syncSimAudio('playing', true, layers.length >= 2 && !undoActive);
      return;
    }

    if (simState === 'stopped') {
      setSimState('playing');
      setLastMessage('PLAY desde silencio: el loop vuelve entero en el tiempo 1 con máximo impacto.');
      syncSimAudio('playing', true, layers.length >= 2 && !undoActive);
    }
  };

  const handleRightStop = () => {
    if (simState === 'empty') {
      setLastMessage('El pedal está vacío. Primero pulsa el pedal izquierdo para grabar C1.');
      return;
    }
    if (simState === 'stopped') {
      setLastMessage('Ya está en silencio (STOP). Pulsa el pedal izquierdo para relanzar el loop en el tiempo 1.');
      return;
    }
    setSimState('stopped');
    setLastMessage('STOP activo (silencio dramático): toca solo guitarra y voz antes de relanzar el estribillo.');
    markMission('stop');
    syncSimAudio('stopped', false, false);
  };

  const handleRightUndoRedo = () => {
    if (simState === 'empty') {
      setLastMessage('No hay capas grabadas todavía.');
      return;
    }
    if (!undoLayer) {
      setLastMessage('Primero añade una Capa 2 (OVERDUB) para poder usar UNDO/REDO sin borrar la base entera.');
      return;
    }
    if (!undoActive) {
      setUndoActive(true);
      setSimState(simState === 'stopped' ? 'stopped' : 'playing');
      setLastMessage(`UNDO activo: «${undoLayer.label}» retirada temporalmente. Deja espacio a la voz y usa REDO para volver.`);
      markMission('undo');
      syncSimAudio(simState === 'stopped' ? 'stopped' : 'playing', true, false);
    } else {
      setUndoActive(false);
      setSimState(simState === 'stopped' ? 'stopped' : 'playing');
      setLastMessage(`REDO activo: «${undoLayer.label}» recuperada al instante sin regrabar nada.`);
      markMission('redo');
      syncSimAudio(simState === 'stopped' ? 'stopped' : 'playing', true, true);
    }
  };

  const handleResetSim = () => {
    handleRef.current?.stop();
    handleRef.current = null;
    setSimState('empty');
    setLayers([]);
    setUndoLayer(null);
    setUndoActive(false);
    setLastMessage('Simulador reiniciado. Pulsa el pedal izquierdo (REC) para empezar de nuevo.');
  };

  const handlePlayPad = (padId: string, block: ParsedRhythmBlock) => {
    if (activePadId === padId) {
      padHandleRef.current?.stop();
      padHandleRef.current = null;
      setActivePadId(null);
      return;
    }
    // Pause main sim audio while auditioning individual zone
    handleRef.current?.stop();
    handleRef.current = null;
    padHandleRef.current?.stop();
    setActivePadId(padId);
    padHandleRef.current = playRhythmPatternSequence(block, {
      tempo: 92,
      loop: true,
      withMetronome: false
    });
  };

  const stateBadgeMeta: Record<SimState, { label: string; tone: string }> = {
    empty: { label: 'VACÍO', tone: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30' },
    recording: { label: 'REC (C1)', tone: 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/45' },
    playing: { label: 'PLAY', tone: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/45' },
    overdub: { label: 'OVERDUB', tone: 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/45' },
    stopped: { label: 'STOP / SILENCIO', tone: 'bg-slate-700/20 text-slate-700 dark:text-slate-200 border-slate-500/45' }
  };

  const audibleLayers =
    simState === 'empty' || simState === 'stopped'
      ? []
      : layers.filter((l) => !(undoActive && undoLayer?.id === l.id));

  return (
    <div className={`space-y-6 ${compact ? '' : 'max-w-5xl'}`}>
      {/* Hero intro */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
            <h3 className="font-serif text-xl font-bold text-[var(--text-primary)]">
              Tutorial: cómo hacer versiones con looper (Boss RC-20XL)
            </h3>
          </div>
          <span className="font-mono text-[11px] px-2.5 py-1 rounded-full bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] font-semibold">
            Enfoque 1 pista + guitarra acústica
          </span>
        </div>
        <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
          Aprende el método completo para convertir cualquier canción en un directo dinámico con un solo pedal de looper:
          cómo escuchar el tema original, qué golpes van al cuerpo de la guitarra, cuándo pisar cada pedal y cómo
          usar <strong>UNDO/REDO</strong> y <strong>STOP</strong> para que el loop nunca suene plano ni repetitivo.
        </p>
      </div>

      {/* Interactive Boss RC-20XL Dual-Pedal Simulator */}
      <section className="rounded-2xl border border-[var(--accent-border)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h4 className="font-serif text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Footprints className="w-4 h-4 text-[var(--accent-primary)]" />
              <span>Entrenador interactivo Boss RC-20XL</span>
            </h4>
            <p className="text-xs text-[var(--text-secondary)]">
              Prueba los 2 pedales con sonido real antes de ensayar con tu guitarra ({Math.round(simGroove.tempo || tempo)} BPM · {simGroove.timeSignature}).
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={audioEnabled}
                onChange={(e) => {
                  const next = e.target.checked;
                  setAudioEnabled(next);
                  if (!next) {
                    handleRef.current?.stop();
                    handleRef.current = null;
                  }
                }}
                className="accent-[var(--accent-primary)]"
              />
              <Volume2 className="w-3.5 h-3.5" />
              <span>Sonido</span>
            </label>
            <button
              type="button"
              onClick={handleResetSim}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:border-[var(--border-medium)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reiniciar</span>
            </button>
          </div>
        </div>

        {/* Status LED + Live feedback */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3.5 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`px-2 py-0.5 rounded border font-mono text-[11px] font-bold uppercase tracking-wider shrink-0 ${stateBadgeMeta[simState].tone}`}
            >
              {stateBadgeMeta[simState].label}
            </span>
            <span className="text-xs text-[var(--text-primary)]">{lastMessage}</span>
          </div>
        </div>

        {/* Pedalboard */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <button
            type="button"
            onClick={handleLeftPedal}
            className="md:col-span-5 rounded-xl border-2 border-[var(--border-medium)] bg-[var(--bg-surface-subtle)] hover:border-[var(--accent-primary)] active:scale-[0.99] transition-all p-4 text-left cursor-pointer space-y-1.5"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Pedal izquierdo
              </span>
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  simState === 'recording'
                    ? 'bg-rose-500 animate-pulse'
                    : simState === 'overdub'
                    ? 'bg-amber-500 animate-pulse'
                    : simState === 'playing'
                    ? 'bg-emerald-500'
                    : 'bg-slate-400/50'
                }`}
              />
            </div>
            <div className="font-serif text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
              {simState === 'empty' ? (
                <>
                  <span className="w-3 h-3 rounded-full bg-rose-500 shrink-0" />
                  <span>REC (Grabar C1)</span>
                </>
              ) : simState === 'recording' || simState === 'overdub' ? (
                <>
                  <Play className="w-4 h-4 text-emerald-500 fill-current" />
                  <span>PLAY (Cerrar vuelta)</span>
                </>
              ) : simState === 'stopped' ? (
                <>
                  <Play className="w-4 h-4 text-emerald-500 fill-current" />
                  <span>PLAY (Relanzar)</span>
                </>
              ) : (
                <>
                  <Layers className="w-4 h-4 text-sky-500" />
                  <span>OVERDUB (+Capa)</span>
                </>
              )}
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Ciclo: REC → PLAY → OVERDUB → PLAY. Pisa siempre junto al tiempo 1.
            </p>
          </button>

          <div className="md:col-span-4 rounded-xl border-2 border-[var(--border-medium)] bg-[var(--bg-surface-subtle)] p-3.5 space-y-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] block">
              Pedal derecho
            </span>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={handleRightStop}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 font-semibold text-xs cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Square className="w-3 h-3 fill-current" />
                  <span>Pulsación corta: STOP</span>
                </span>
                <span className="font-mono text-[10px] opacity-80">Silencio</span>
              </button>
              <button
                type="button"
                onClick={handleRightUndoRedo}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border font-semibold text-xs cursor-pointer ${
                  undoActive
                    ? 'border-violet-500/45 bg-violet-500/15 hover:bg-violet-500/25 text-violet-700 dark:text-violet-300'
                    : 'border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {undoActive ? <RotateCw className="w-3.5 h-3.5" /> : <RotateCcw className="w-3.5 h-3.5" />}
                  <span>Pulsación larga: {undoActive ? 'REDO' : 'UNDO'}</span>
                </span>
                <span className="font-mono text-[10px] opacity-80">~2 seg</span>
              </button>
            </div>
          </div>

          {/* Layer stack visualization */}
          <div className="md:col-span-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3.5 space-y-2 text-xs">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] block">
              Memoria de 1 pista
            </span>
            {layers.length === 0 ? (
              <p className="text-[11px] text-[var(--text-muted)] italic">Sin capas grabadas</p>
            ) : (
              <div className="space-y-1.5">
                {layers.map((l) => {
                  const isUndone = undoActive && undoLayer?.id === l.id;
                  const isAudible = audibleLayers.some((a) => a.id === l.id);
                  return (
                    <div
                      key={l.id}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-mono ${
                        isUndone
                          ? 'border-dashed border-amber-500/50 bg-amber-500/5 text-amber-700 dark:text-amber-300 line-through'
                          : isAudible
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 font-semibold'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                      }`}
                    >
                      {l.label}
                      {isUndone && <span className="ml-1 no-underline inline-block">(en buffer)</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Mini-mission tracker */}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {SIM_STEPS.map((st) => {
            const done = completedMissions.has(st.key);
            return (
              <span
                key={st.key}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium ${
                  done
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                    : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                }`}
              >
                <CheckCircle2 className={`w-3 h-3 ${done ? 'opacity-100' : 'opacity-35'}`} />
                <span>{st.label}</span>
              </span>
            );
          })}
        </div>
      </section>

      {/* 4-Zone Acoustic Guitar Percussion Pad Lab */}
      <section className="space-y-3">
        <div>
          <h4 className="font-serif text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Headphones className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>Mapa de percusión en tu guitarra acústica (4 zonas)</span>
          </h4>
          <p className="text-xs text-[var(--text-secondary)]">
            Pulsa cada tarjeta para escuchar el patrón aislado de esa zona y saber exactamente dónde golpear y en qué capa grabarla.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {ACOUSTIC_PAD_LESSONS.map((pad) => {
            const isPlaying = activePadId === pad.id;
            return (
              <button
                key={pad.id}
                type="button"
                onClick={() => handlePlayPad(pad.id, pad.practiceBlock)}
                className={`text-left rounded-xl border p-3.5 space-y-2 transition-colors cursor-pointer ${
                  isPlaying
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-border)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded font-mono text-xs font-bold bg-[var(--accent-primary)] text-[var(--accent-text)]">
                      {pad.id}
                    </span>
                    <span className="font-semibold text-sm text-[var(--text-primary)]">{pad.title}</span>
                  </div>
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]">
                    {isPlaying ? <Square className="w-2.5 h-2.5 fill-current text-[var(--accent-primary)]" /> : <Play className="w-2.5 h-2.5 fill-current" />}
                    <span>C{pad.looperLayer}</span>
                  </span>
                </div>
                <p className="text-xs text-[var(--text-primary)]">
                  <strong>Rol en batería:</strong> {pad.drumRole} · <strong>Zona:</strong> {pad.guitarZone}
                </p>
                <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">{pad.technique}</p>
                <p className="text-[11px] text-[var(--text-muted)] italic">{pad.micTip}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 5 Structured Lessons (Accordion) */}
      <section className="space-y-2.5">
        <h4 className="font-serif text-lg font-bold text-[var(--text-primary)]">
          Método paso a paso (5 lecciones)
        </h4>
        <div className="space-y-2">
          {LOOPER_TUTORIAL_LESSONS.map((lesson) => {
            const isOpen = openLessonId === lesson.id;
            return (
              <div
                key={lesson.id}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenLessonId(isOpen ? '' : lesson.id)}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-7 h-7 rounded-full bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] font-mono text-xs font-bold flex items-center justify-center shrink-0">
                      {lesson.number}
                    </span>
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-[var(--text-primary)]">{lesson.title}</div>
                      <div className="text-xs text-[var(--text-secondary)] truncate">{lesson.subtitle}</div>
                    </div>
                  </div>
                  {isOpen ? (
                    <ChevronUp className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  )}
                </button>

                {isOpen && (
                  <div className="px-4 pb-4 pt-2 border-t border-[var(--border-subtle)] space-y-3 text-xs sm:text-sm">
                    <p className="text-[var(--text-secondary)]">
                      <strong className="text-[var(--text-primary)]">Objetivo:</strong> {lesson.goal}
                    </p>
                    <div className="rounded-lg border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]">
                      <strong className="font-mono uppercase text-[10px] tracking-wider text-[var(--accent-primary)] mr-1.5">
                        Idea clave:
                      </strong>
                      {lesson.keyTakeaway}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {lesson.points.map((pt, idx) => (
                        <div
                          key={idx}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3 space-y-1 text-xs"
                        >
                          <div className="font-semibold text-[var(--text-primary)]">{pt.heading}</div>
                          <p className="text-[var(--text-secondary)] leading-relaxed">{pt.detail}</p>
                        </div>
                      ))}
                    </div>
                    <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
                      <strong>Ejercicio práctico:</strong> {lesson.practiceDrill}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Common Mistakes Table */}
      <section className="space-y-2.5">
        <h4 className="font-serif text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-500" />
          <span>Errores frecuentes al empezar (y cómo resolverlos)</span>
        </h4>
        <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                <th className="py-2.5 px-3">Error habitual</th>
                <th className="py-2.5 px-3">Por qué pasa</th>
                <th className="py-2.5 px-3">Solución práctica</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {LOOPER_COMMON_MISTAKES.map((row, idx) => (
                <tr key={idx} className="align-top">
                  <td className="py-2.5 px-3 font-semibold text-[var(--text-primary)]">{row.mistake}</td>
                  <td className="py-2.5 px-3 text-[var(--text-secondary)]">{row.whyItHappens}</td>
                  <td className="py-2.5 px-3 text-emerald-700 dark:text-emerald-300 font-medium">{row.fix}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
