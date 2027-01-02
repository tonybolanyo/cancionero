/**
 * Looper Cover Tutorial & Per-Song "Audio Original → Loop" Walkthrough Engine
 *
 * Pure zero-DOM module that:
 *  1. Provides structured, practical Spanish lessons on how to build live looper
 *     covers (focused on single-track pedals like the Boss RC-20XL, acoustic guitar
 *     percussion, timing beat 1, dynamic layering, UNDO/REDO, and STOP silences).
 *  2. Generates a song-specific, step-by-step derivation walkthrough explaining
 *     EXACTLY how the rhythm pattern, acoustic percussion groove, phrase banks,
 *     and progressive layers are reached from the original song's audio analysis,
 *     chords, and sections.
 *  3. Supplies ready-to-play Web Audio practice patterns for every song and for
 *     the 4 acoustic guitar percussion zones (BO, CA, CU, PU).
 */

import { parseLyricsDocumentBlocks } from './tabNotation';
import { extractSectionProgressions } from './midiExporter';
import {
  derivePercussionFromStrumPattern,
  PERCUSSION_LANE_META,
  type ParsedRhythmBlock,
  type PercussionHitSymbol,
  type PercussionLaneId,
  type StrumGridStep
} from './rhythmNotation';
import {
  buildLooperArrangementPlan,
  type LooperArrangementPlan,
  type LooperPedalProfile,
  type LooperStrategyMode
} from './looperArrangement';
import type { SavedAudioAnalysis } from '../../types/song';

export interface LooperTutorialLesson {
  id: string;
  number: number;
  title: string;
  subtitle: string;
  goal: string;
  keyTakeaway: string;
  points: Array<{
    heading: string;
    detail: string;
  }>;
  practiceDrill: string;
}

export interface LooperCommonMistake {
  mistake: string;
  whyItHappens: string;
  fix: string;
}

export interface AcousticPadLesson {
  id: PercussionLaneId;
  symbol: PercussionHitSymbol;
  drumRole: string;
  title: string;
  guitarZone: string;
  technique: string;
  micTip: string;
  looperLayer: 1 | 2;
  practiceBlock: ParsedRhythmBlock;
}

export interface LooperWalkthroughStep {
  id: 'listen' | 'rhythm' | 'percussion' | 'harmony' | 'layers' | 'rehearse';
  number: number;
  title: string;
  status: 'detected' | 'derived' | 'pending';
  statusLabel: string;
  summary: string;
  howFromAudio: string;
  bullets: string[];
  actionTip: string;
}

export interface LooperProgressionGroupInfo {
  key: string;
  displayChords: string;
  sections: string[];
  count: number;
  assignedPhrase?: string;
}

export interface LooperPracticeCheckItem {
  id: string;
  phase: 'Escucha' | 'Grabación' | 'Dinámica' | 'Directo';
  label: string;
  tip: string;
}

export interface LooperSongWalkthrough {
  songTitle?: string;
  bpm: number;
  timeSignature: string;
  key?: string;
  hasAudioAnalysis: boolean;
  analysisSourceLabel: string;
  hasBeatsData: boolean;
  hasStructureData: boolean;
  hasExtractedRhythm: boolean;
  hasExtractedPercussion: boolean;
  hasTabAssets: boolean;
  sectionCount: number;
  sectionNames: string[];
  distinctProgressions: LooperProgressionGroupInfo[];
  rhythmBlockSource: 'song' | 'analysis' | 'suggested';
  percussionBlockSource: 'song' | 'analysis' | 'derived' | 'suggested';
  practiceRhythmBlock: ParsedRhythmBlock;
  practicePercussionBlock: ParsedRhythmBlock;
  steps: LooperWalkthroughStep[];
  checklist: LooperPracticeCheckItem[];
  plan: LooperArrangementPlan;
}

export interface BuildWalkthroughInput {
  title?: string;
  lyrics: string;
  tempo?: number;
  timeSignature?: string;
  key?: string;
  audioAnalysis?: SavedAudioAnalysis | null;
  pedalProfile?: LooperPedalProfile;
  strategyMode?: LooperStrategyMode;
  plan?: LooperArrangementPlan;
}

function makeSingleBarCountLabels(timeSignature: string): {
  labels: string[];
  stepsPerBar: number;
  subdivisionsPerBeat: number;
} {
  const match = (timeSignature || '4/4').match(/^(\d{1,2})\/(\d{1,2})$/);
  const num = match ? Math.max(1, parseInt(match[1], 10)) : 4;
  const den = match ? Math.max(1, parseInt(match[2], 10)) : 4;

  if (den === 8 && num % 3 === 0) {
    const groups = Math.max(1, num / 3);
    const labels: string[] = [];
    for (let g = 1; g <= groups; g++) {
      labels.push(`${g}`, '·', '·');
    }
    return { labels, stepsPerBar: labels.length, subdivisionsPerBeat: 3 };
  }

  if (num === 3 && den === 4) {
    return {
      labels: ['1', '&', '2', '&', '3', '&'],
      stepsPerBar: 6,
      subdivisionsPerBeat: 2
    };
  }

  const beats = Math.min(6, Math.max(2, num));
  const labels: string[] = [];
  for (let b = 1; b <= beats; b++) {
    labels.push(`${b}`, '&');
  }
  return { labels, stepsPerBar: labels.length, subdivisionsPerBeat: 2 };
}

/**
 * Generates a realistic starter strumming pattern matching the song's time signature & BPM.
 */
export function buildStarterStrumBlock(
  timeSignature: string = '4/4',
  tempo: number = 96,
  title: string = 'Patrón base sugerido'
): ParsedRhythmBlock {
  const { labels, stepsPerBar, subdivisionsPerBeat } = makeSingleBarCountLabels(timeSignature);
  let symbols: Array<'D' | 'U' | 'x' | 'T' | '-'>;
  let accents: boolean[];

  if (timeSignature.startsWith('6/8')) {
    symbols = ['T', '-', 'U', 'x', '-', 'U'];
    accents = [true, false, false, true, false, false];
  } else if (timeSignature.startsWith('3/4')) {
    symbols = ['T', '-', 'D', 'U', 'x', 'U'];
    accents = [true, false, false, false, true, false];
  } else if (stepsPerBar === 8) {
    // Classic acoustic pop/rock boom-chick / syncopated strum
    symbols = ['D', '-', 'x', 'U', '-', 'U', 'x', 'U'];
    accents = [true, false, true, false, false, false, true, false];
  } else {
    symbols = labels.map((_, idx) => (idx === 0 ? 'T' : idx % 4 === 2 ? 'x' : idx % 2 === 0 ? 'D' : 'U'));
    accents = labels.map((_, idx) => idx === 0 || idx % 4 === 2);
  }

  const strumSteps: StrumGridStep[] = labels.map((label, idx) => ({
    label,
    symbol: symbols[idx] ?? '-',
    accent: accents[idx] ?? false,
    barStart: idx === 0
  }));

  return {
    id: `starter-rhythm-${timeSignature.replace(/\W+/g, '')}-${tempo}`,
    kind: 'rhythm',
    title,
    tempo,
    timeSignature,
    subdivisionsPerBeat,
    stepsPerBar,
    barCount: 1,
    styleTag: timeSignature.startsWith('3/4')
      ? 'Vals acústico sugerido'
      : timeSignature.startsWith('6/8')
      ? 'Compuesto 6/8 sugerido'
      : 'Pop acústico sugerido',
    countLabels: labels,
    strumSteps,
    notes: 'Punto de partida recomendado hasta extraer el patrón exacto desde el audio original.',
    sourceFormat: 'fence',
    rawSource: ''
  };
}

/**
 * Generates an acoustic 4-lane percussion block representing the Ed Sheeran-style loop.
 */
export function buildDemoRc20xlPracticeGroove(
  timeSignature: string = '4/4',
  tempo: number = 96
): ParsedRhythmBlock {
  const strum = buildStarterStrumBlock(timeSignature, tempo, 'Groove acústico de práctica');
  const perc = derivePercussionFromStrumPattern(strum.strumSteps || [], {
    tempo,
    timeSignature,
    stepsPerBar: strum.stepsPerBar,
    title: 'Groove acústico RC-20XL'
  });
  return perc;
}

/**
 * Builds an isolated 1-bar practice block for a single acoustic percussion zone (BO, CA, CU, PU).
 */
function buildSingleZonePadBlock(
  laneId: PercussionLaneId,
  symbol: PercussionHitSymbol
): ParsedRhythmBlock {
  const meta = PERCUSSION_LANE_META[laneId];
  const hitPattern: Record<PercussionLaneId, PercussionHitSymbol[]> = {
    BO: [symbol, '-', '-', '-', symbol, '-', '-', '-'],
    CA: ['-', '-', symbol, '-', '-', '-', symbol, '-'],
    CU: ['-', symbol, '-', symbol, '-', symbol, '-', symbol],
    PU: ['-', '-', '-', symbol, '-', '-', '-', symbol]
  };
  return {
    id: `pad-${laneId}`,
    kind: 'percussion',
    title: `Zona ${laneId}: ${meta.label}`,
    tempo: 92,
    timeSignature: '4/4',
    subdivisionsPerBeat: 2,
    stepsPerBar: 8,
    barCount: 1,
    countLabels: ['1', '&', '2', '&', '3', '&', '4', '&'],
    lanes: [
      {
        id: laneId,
        label: meta.label,
        guitarZone: meta.guitarZone,
        technique: meta.technique,
        hits: hitPattern[laneId],
        looperLayer: meta.looperLayer
      }
    ],
    sourceFormat: 'fence',
    rawSource: ''
  };
}

export const ACOUSTIC_PAD_LESSONS: AcousticPadLesson[] = [
  {
    id: 'BO',
    symbol: 'B',
    drumRole: 'Bombo (Kick)',
    title: 'Bombo en el cuerpo (BO)',
    guitarZone: 'Curva inferior / costado grave junto al puente',
    technique: 'Golpea con la base carnosa de la palma (muñeca suelta) buscando el resonador grave de la caja.',
    micTip: 'Suele salir mejor con micro condensador o piezo interno de contacto; con pastilla magnética apenas suena.',
    looperLayer: 1,
    practiceBlock: buildSingleZonePadBlock('BO', 'B')
  },
  {
    id: 'CA',
    symbol: 'S',
    drumRole: 'Caja (Snare)',
    title: 'Caja seca en tapa (CA)',
    guitarZone: 'Zona plana entre la boca y el puente (o lateral superior)',
    technique: 'Choque seco y corto con dedos juntos o borde de palma; no dejes la mano apoyada para que respire.',
    micTip: 'Cuida el volumen: en directo la tapa se dispara rápido. Golpea al 60 % en el loop para no tapar tu voz.',
    looperLayer: 1,
    practiceBlock: buildSingleZonePadBlock('CA', 'S')
  },
  {
    id: 'CU',
    symbol: 'x',
    drumRole: 'Hi-hat / Charles',
    title: 'Cuerdas muteadas (CU)',
    guitarZone: 'Sobre la boca, tapando todas las cuerdas con la mano izquierda',
    technique: 'Rasgueo corto y percusivo en contratiempos ("&") simulando el pulso constante del charles.',
    micTip: 'Mantén un nivel parejo: esta capa es la que empuja la canción al hacer OVERDUB sobre BO+CA.',
    looperLayer: 2,
    practiceBlock: buildSingleZonePadBlock('CU', 'x')
  },
  {
    id: 'PU',
    symbol: 'r',
    drumRole: 'Aro / Rimshot',
    title: 'Puente o aro (PU)',
    guitarZone: 'Madera del puente o borde superior del aro con nudillo/uña',
    technique: 'Toque agudo y ligero para síncopas y ghost notes. Ideal como última capa para quitar/poner con UNDO.',
    micTip: 'Úsalo con moderación: basta 1 o 2 golpes estratégicos por compás para crear sensación de banda.',
    looperLayer: 2,
    practiceBlock: buildSingleZonePadBlock('PU', 'r')
  }
];

export const LOOPER_TUTORIAL_LESSONS: LooperTutorialLesson[] = [
  {
    id: 'rc20xl-anatomy',
    number: 1,
    title: 'Domina los 2 pedales del Boss RC-20XL',
    subtitle: 'Qué hace cada pulsación y la regla de oro del UNDO de 1 nivel',
    goal: 'Entender de memoria cuándo pisar el pedal izquierdo, cuándo el derecho y por qué no puedes perder la última capa.',
    keyTakeaway: 'El RC-20XL solo guarda 1 nivel de UNDO/REDO: la ÚLTIMA capa que grabas es tu interruptor dinámico.',
    points: [
      {
        heading: 'Pedal izquierdo (REC → PLAY → OVERDUB)',
        detail: 'En una frase vacía inicia la grabación (REC). La segunda pulsación cierra el loop y arranca la reproducción (PLAY). En reproducción, pulsar de nuevo entra en OVERDUB para sumar una capa encima.'
      },
      {
        heading: 'Pedal derecho (STOP / TAP TEMPO)',
        detail: 'Una pulsación corta corta el loop en seco (silencio dramático). Al estar parado, varias pulsaciones ajustan el tempo. Usa este corte antes de un estribillo final para que la reentrada suene el doble de grande.'
      },
      {
        heading: 'Pulsación larga en pedal derecho (UNDO / REDO)',
        detail: 'Mantener pulsado (~2 s) borra temporalmente la ÚLTIMA capa grabada sin detener el loop. Si vuelves a mantenerlo pulsado sin grabar nada nuevo, la recupera (REDO). Si grabas un nuevo overdub mientras está en UNDO, pierdes esa capa.'
      },
      {
        heading: 'Auto-cuantización (Auto-Quantize)',
        detail: 'Conviene mantenerla activada en directo si ya marcaste el tempo (TAP): ajusta el cierre de la frase para que no se desplace tras 16 compases.'
      }
    ],
    practiceDrill: 'Usa el simulador interactivo de abajo: graba C1, cierra con PLAY, añade C2, quítala con UNDO, recupérala con REDO y remata con STOP.'
  },
  {
    id: 'audio-to-acoustic',
    number: 2,
    title: 'Cómo transformar una canción original en versión looper',
    subtitle: 'Qué elementos del audio van al pedal y cuáles dejas en directo',
    goal: 'Aprender a escuchar cualquier canción como un productor minimalista: separar pulso, armonía y melodía.',
    keyTakeaway: 'Si la canción tiene 3 o más progresiones distintas, mete SOLO el ritmo en el loop y toca los acordes en directo.',
    points: [
      {
        heading: '1. Extrae el esqueleto rítmico del audio',
        detail: 'Olvida los arreglos secundarios al principio. Escucha únicamente dónde cae el bombo (normalmente 1 y 3 en 4/4) y la caja (normalmente 2 y 4). Ese es tu compás de 1 vuelta.'
      },
      {
        heading: '2. Cuenta cuántas ruedas de acordes tiene',
        detail: 'Si toda la canción gira sobre la misma progresión (ej. Am–F–C–G), puedes grabarla en una sola frase armónica. Si cambia entre estrofa, estribillo y puente, en 1 pista es mucho más fluido grabar solo percusión.'
      },
      {
        heading: '3. Nunca metas la melodía principal en la base',
        detail: 'El loop sostiene la canción; tú aportas la emoción con la voz, los cambios de dinámica en mano derecha y los punteos/solos.'
      },
      {
        heading: '4. Empieza sin loop',
        detail: 'Tocar la intro o la primera estrofa solo con guitarra y voz engancha al público y hace que la entrada de la primera capa de percusión sea un momento musical.'
      }
    ],
    practiceDrill: 'Escucha 30 segundos del audio original contando «1 & 2 & 3 & 4 &». Apunta en qué números cae lo más grave (BO) y lo más seco (CA).'
  },
  {
    id: 'percussion-layers',
    number: 3,
    title: 'Percusión acústica por capas (método Ed Sheeran)',
    subtitle: 'Construir un groove con cuerpo, tapa, cuerdas y puente sin saturar',
    goal: 'Lograr un loop limpio, con pegada y espacio para la voz y la guitarra armónica.',
    keyTakeaway: 'Menos capas pero mejor colocadas suenan mucho más grandes que 6 capas embarradas.',
    points: [
      {
        heading: 'Capa 1 — El motor (BO + CA)',
        detail: 'Graba siempre bombo (curva inferior) y caja (tapa) juntos en una sola vuelta limpia. Si tu caja queda desigual, borra y repite: todo lo demás se apoya aquí.'
      },
      {
        heading: 'Capa 2 — El movimiento (CU)',
        detail: 'Añade cuerdas muteadas en corcheas o contratiempos (&) en la segunda sección o pre-estribillo. El salto de energía es inmediato.'
      },
      {
        heading: 'Capa 3 — El interruptor UNDO (PU / acento)',
        detail: 'Graba el puente/aro o un rasgueo agudo como última capa. Así podrás quitarla en la segunda estrofa con UNDO y traerla de vuelta en el estribillo final con REDO.'
      }
    ],
    practiceDrill: 'Graba el loop 10 % más suave de lo que tocarías sin pedal. Al sumarse 2-3 capas, la ganancia total se multiplica y si entras fuerte se satura la mezcla.'
  },
  {
    id: 'timing-beat-one',
    number: 4,
    title: 'Clavar el tiempo 1 y cerrar el loop sin cortes',
    subtitle: 'El secreto mecánico que evita el temido "salto" entre vueltas',
    goal: 'Asegurar que cada vuelta vuelva exactamente a tiempo aunque toques sin baterista.',
    keyTakeaway: 'Cuenta 1 compás entero en el aire y pisa el pedal en el exacto instante del ataque del tiempo 1, NO antes.',
    points: [
      {
        heading: 'Cuenta previa interna (y mueve el pie)',
        detail: 'Marca el pulso con el talón durante el último compás antes de grabar. Baja la punta del pie en el "1" junto con tu mano derecha.'
      },
      {
        heading: 'Cierra en el SIGUIENTE tiempo 1',
        detail: 'Si el loop es de 1 compás (1-2-3-4), no pises en el "4": deja sonar el "4 &" y pisa PLAY exactamente al caer el "1" del compás siguiente.'
      },
      {
        heading: 'No cortes tu movimiento al cerrar',
        detail: 'Sigue tocando el primer golpe después de cerrar el loop como si nada. Así escondes la costura del pedal y evitas silencios raros.'
      }
    ],
    practiceDrill: 'Activa el metrónomo de la canción, cuenta "1-2-3-4" y practica cerrar 5 loops seguidos de 1 compás dejando sonar 4 vueltas para evaluar si el pulso cojea.'
  },
  {
    id: 'live-dynamics',
    number: 5,
    title: 'Arco dinámico en directo (el secreto para no aburrir)',
    subtitle: 'Usar progresión, UNDO/REDO y silencios STOP como un arreglo de banda',
    goal: 'Hacer que una canción de 3 minutos evolucione de principio a fin con una sola pista.',
    keyTakeaway: 'El silencio (`STOP`) es tu efecto más potente: un parón de 1 compás hace que el estribillo final explote.',
    points: [
      {
        heading: 'Arranque (Energía 1)',
        detail: 'Intro o Estrofa 1 completamente en directo. Crea intimidad y permite escuchar tu letra.'
      },
      {
        heading: 'Crecimiento (Energía 2 → 4)',
        detail: 'Graba la base C1 al entrar la estrofa 2 o pre-estribillo, y suma C2 (chasquido) al explotar el primer estribillo.'
      },
      {
        heading: 'Respiro (Energía 2 — UNDO)',
        detail: 'En la estrofa siguiente o el puente, mantén pulsado UNDO para retirar la última capa. El público siente que la "banda" se recoge para escucharte.'
      },
      {
        heading: 'Clímax y final (Energía 5 → 1)',
        detail: 'Usa STOP para un corte seco o REDO en el tiempo 1 del último estribillo. Remata el acorde final con un STOP limpio o un acorde abierto en directo.'
      }
    ],
    practiceDrill: 'Abre tu canción en el Atril con el botón Looper activado y repasa en voz alta las acciones antes de tocar ("directo… REC… +CAPA… UNDO… REDO… STOP").'
  }
];

export const LOOPER_COMMON_MISTAKES: LooperCommonMistake[] = [
  {
    mistake: 'Grabar todo el loop durante la intro',
    whyItHappens: 'Por querer tener "seguridad" antes de empezar a cantar.',
    fix: 'Retrasa el primer REC a la segunda estrofa o al estribillo: la canción gana narrativa y el público vive el montaje contigo.'
  },
  {
    mistake: 'El loop se adelanta o se corta al final',
    whyItHappens: 'Pisar PLAY un instante antes o después del "1" siguiente.',
    fix: 'Toca la guitarra primero, deja que tu cuerpo lleve el "1-2-3-4" y pisa siempre sincronizado con la mano derecha en el tiempo 1.'
  },
  {
    mistake: 'Perder la capa de UNDO al grabar otra cosa',
    whyItHappens: 'El Boss RC-20XL solo recuerda 1 overdub en el buffer UNDO/REDO.',
    fix: 'Si hiciste UNDO para vaciar una estrofa, NO grabes otra capa encima: usa REDO cuando quieras volver a subir.'
  },
  {
    mistake: 'Mezcla embarrada o volumen disparado',
    whyItHappens: 'Grabar cada capa tan fuerte como un rasgueo de directo o usar demasiadas pistas armónicas.',
    fix: 'Baja la intensidad al grabar (60-70 %), deja espacio en medios para tu voz y usa la estrategia de 1 sola frase percusiva si hay varios acordes.'
  },
  {
    mistake: 'La percusión no suena al conectar la guitarra',
    whyItHappens: 'Las pastillas magnéticas de boca solo captan vibración de cuerdas, no golpes en la madera.',
    fix: 'Usa pastilla piezo/micrófono interno o un micro de voz/guitarra apuntando ligeramente hacia la caja al grabar BO y CA.'
  }
];

function normalizeKey(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function dedupeChords(chords: string[]): string[] {
  const out: string[] = [];
  for (const c of chords) {
    const clean = c.trim();
    if (!clean) continue;
    if (out.length === 0 || out[out.length - 1] !== clean) out.push(clean);
  }
  return out;
}

function shortProgKey(chords: string[]): string {
  const d = dedupeChords(chords);
  if (d.length === 0) return '';
  if (d.length > 8) return d.slice(0, 8).join('-');
  for (let p = 1; p <= Math.floor(d.length / 2); p++) {
    if (d.length % p !== 0) continue;
    let periodic = true;
    for (let i = p; i < d.length; i++) {
      if (d[i] !== d[i % p]) {
        periodic = false;
        break;
      }
    }
    if (periodic) return d.slice(0, p).join('-');
  }
  return d.join('-');
}

function formatAnalysisSourceLabel(source?: SavedAudioAnalysis['source']): string {
  switch (source) {
    case 'hybrid_ai_dsp':
      return 'Análisis híbrido (Audio + DSP)';
    case 'essentia_wasm':
      return 'Análisis DSP local (Essentia)';
    case 'client_dsp':
      return 'Análisis DSP en navegador';
    case 'gemini_ai':
      return 'Análisis asistido de audio';
    default:
      return 'Sin análisis de audio guardado';
  }
}

/**
 * Generates the complete song-specific "Del audio original al loop en directo" walkthrough.
 */
export function buildLooperSongWalkthrough(input: BuildWalkthroughInput): LooperSongWalkthrough {
  const pedalProfile: LooperPedalProfile = input.pedalProfile || 'rc20xl';
  const strategyMode: LooperStrategyMode = input.strategyMode || 'auto';
  const audio = input.audioAnalysis || null;

  const bpm = Math.round(input.tempo || audio?.tempo || 96);
  const timeSignature = input.timeSignature || audio?.timeSignature || '4/4';
  const key = input.key || audio?.key;

  const blocks = parseLyricsDocumentBlocks(input.lyrics || '');
  const songRhythmBlocks: ParsedRhythmBlock[] = [];
  const songPercBlocks: ParsedRhythmBlock[] = [];
  const tabTitles: string[] = [];
  const sectionNames: string[] = [];

  for (const b of blocks) {
    if (b.type === 'heading' && b.title.trim()) {
      sectionNames.push(b.title.trim());
    } else if (b.type === 'rhythm') {
      if (b.rhythm.kind === 'percussion') {
        songPercBlocks.push(b.rhythm);
      } else {
        songRhythmBlocks.push(b.rhythm);
      }
    } else if (b.type === 'tab') {
      tabTitles.push(
        b.tab.title?.trim() || (b.tab.instrument === 'bass' ? 'Línea de bajo' : 'Arpegio / punteo')
      );
    }
  }

  const plan =
    input.plan ||
    buildLooperArrangementPlan({
      title: input.title,
      lyrics: input.lyrics,
      tempo: bpm,
      timeSignature,
      audioAnalysis: audio,
      pedalProfile,
      strategyMode
    });

  const effectiveSectionNames =
    plan.structureSource === 'analysis' && plan.cues.length > 0
      ? plan.cues.map((c) => c.sectionTitle)
      : sectionNames;

  // Group real chord progressions by section (use analyzed section chords when structure comes from audio analysis)
  const rawProgressions = extractSectionProgressions(input.lyrics || '');
  const groupMap = new Map<string, { chords: string[]; sections: string[] }>();
  if (plan.structureSource === 'analysis' && plan.cues.length > 0) {
    for (const cue of plan.cues) {
      const chords = (cue.chordSummary || '')
        .replace(/…$/, '')
        .split(' - ')
        .map((s) => s.trim())
        .filter(Boolean);
      const k = shortProgKey(chords);
      if (!k) continue;
      const existing = groupMap.get(k);
      if (existing) {
        existing.sections.push(cue.sectionTitle);
      } else {
        groupMap.set(k, {
          chords: k.split('-'),
          sections: [cue.sectionTitle]
        });
      }
    }
  }
  if (groupMap.size === 0) {
    for (const prog of rawProgressions) {
      const k = shortProgKey(prog.chords);
      if (!k) continue;
      const existing = groupMap.get(k);
      if (existing) {
        existing.sections.push(prog.title);
      } else {
        groupMap.set(k, {
          chords: k.split('-'),
          sections: [prog.title]
        });
      }
    }
  }

  const distinctProgressions: LooperProgressionGroupInfo[] = Array.from(groupMap.entries()).map(
    ([progKey, data]) => {
      const displayChords = data.chords.join(' - ');
      const matchedPhrase =
        plan.strategyUsed === 'groove_single'
          ? plan.phrases[0]?.shortCode
          : plan.phrases.find(
              (p) => p.chordProgression && normalizeKey(p.chordProgression) === normalizeKey(displayChords)
            )?.shortCode;
      return {
        key: progKey,
        displayChords,
        sections: data.sections,
        count: data.sections.length,
        assignedPhrase: matchedPhrase
      };
    }
  );

  // Resolve best playable rhythm block (song markdown -> audioAnalysis -> suggested starter)
  const analysisRhythm = audio?.rhythmAnalysis?.mainStrumPattern;
  const analysisPerc = audio?.rhythmAnalysis?.mainPercussionPattern;

  let practiceRhythmBlock: ParsedRhythmBlock;
  let rhythmBlockSource: 'song' | 'analysis' | 'suggested';
  if (songRhythmBlocks.length > 0) {
    practiceRhythmBlock = songRhythmBlocks[0];
    rhythmBlockSource = 'song';
  } else if (analysisRhythm) {
    practiceRhythmBlock = analysisRhythm;
    rhythmBlockSource = 'analysis';
  } else {
    practiceRhythmBlock = buildStarterStrumBlock(
      timeSignature,
      bpm,
      `Patrón guía (${timeSignature})`
    );
    rhythmBlockSource = 'suggested';
  }

  // Resolve best playable acoustic percussion block
  let practicePercussionBlock: ParsedRhythmBlock;
  let percussionBlockSource: 'song' | 'analysis' | 'derived' | 'suggested';
  if (songPercBlocks.length > 0) {
    practicePercussionBlock = songPercBlocks[0];
    percussionBlockSource = 'song';
  } else if (analysisPerc) {
    practicePercussionBlock = analysisPerc;
    percussionBlockSource = 'analysis';
  } else if (rhythmBlockSource !== 'suggested' && practiceRhythmBlock.strumSteps?.length) {
    practicePercussionBlock = derivePercussionFromStrumPattern(practiceRhythmBlock.strumSteps, {
      tempo: bpm,
      timeSignature,
      stepsPerBar: practiceRhythmBlock.stepsPerBar,
      title: 'Traducción acústica sugerida (desde el rasgueo)'
    });
    percussionBlockSource = 'derived';
  } else {
    practicePercussionBlock = buildDemoRc20xlPracticeGroove(timeSignature, bpm);
    percussionBlockSource = 'suggested';
  }

  const hasAudioAnalysis = Boolean(audio);
  const hasBeatsData = Boolean(audio?.beats?.length || audio?.downbeats?.length);
  const hasStructureData = Boolean(audio?.sections?.length);
  const hasExtractedRhythm = rhythmBlockSource === 'song' || rhythmBlockSource === 'analysis';
  const hasExtractedPercussion =
    percussionBlockSource === 'song' || percussionBlockSource === 'analysis';
  const hasTabAssets = tabTitles.length > 0;

  const uniqueSectionsPreview =
    effectiveSectionNames.length > 0
      ? effectiveSectionNames.slice(0, 8).join(' → ') + (effectiveSectionNames.length > 8 ? '…' : '')
      : 'Sin encabezados de sección detectados';

  // Step 1: Listen & Map Original Audio
  const step1Bullets: string[] = [
    `Pulso y compás de referencia: ${bpm} BPM en ${timeSignature}${key ? ` · Tonalidad: ${key}` : ''}.`,
    `Mapa de secciones (${effectiveSectionNames.length} · ${plan.structureSource === 'analysis' ? 'desde análisis de audio' : 'desde letra Markdown'}): ${uniqueSectionsPreview}.`
  ];
  if (hasBeatsData) {
    step1Bullets.push(
      `Rejilla detectada desde el audio: ${audio?.beats?.length || 0} pulsos y ${audio?.downbeats?.length || 0} tiempos fuertes (compases).`
    );
  }
  if (audio?.isRubato) {
    step1Bullets.push(
      'Aviso de tempo elástico (rubato): al grabar en el looper conviene fijar un pulso estable con TAP TEMPO.'
    );
  }

  // Step 2: Rhythm extraction
  const step2Bullets: string[] = [];
  if (rhythmBlockSource === 'song') {
    step2Bullets.push(
      `La canción ya incluye ${songRhythmBlocks.length} bloque${songRhythmBlocks.length === 1 ? '' : 's'} de patrón rítmico en su letra (se usa el principal para definir el loop base).`
    );
  } else if (rhythmBlockSource === 'analysis') {
    step2Bullets.push(
      'El análisis de audio ya extrajo un patrón de rasgueo principal listo para practicar abajo.'
    );
  } else {
    step2Bullets.push(
      `Aún no hay un bloque rítmico transcrito: generamos un patrón guía ${timeSignature} a ${bpm} BPM para que puedas practicar ahora mismo.`
    );
  }
  step2Bullets.push(
    'Al escuchar el original, localiza los tiempos fuertes (normalmente 1 y 3) y los contratiempos (&) que dan sensación de movimiento.'
  );

  // Step 3: Percussion mapping
  const step3Bullets: string[] = [
    'Bombo (BO) en la curva inferior de la guitarra ← sigue los golpes graves del audio original.',
    'Caja (CA) en la tapa armónica ← marca los acentos secos (ej. tiempos 2 y 4).',
    'Cuerdas muteadas (CU) ← emulan el hi-hat/charles para subir energía en la Capa 2.',
    'Puente/aro (PU) ← añade síncopas agudas pensadas como última capa (fácil de quitar con UNDO).'
  ];
  if (percussionBlockSource === 'song') {
    step3Bullets.unshift('Usando la matriz percusiva guardada directamente en la canción.');
  } else if (percussionBlockSource === 'derived') {
    step3Bullets.unshift(
      'Convertimos automáticamente los acentos del rasgueo de la canción en golpes BO / CA / CU / PU.'
    );
  }

  // Step 4: Harmonic bank minimization
  const step4Bullets: string[] = [];
  if (distinctProgressions.length === 0) {
    step4Bullets.push('No se detectaron progresiones repetitivas de acordes: una sola base percusiva sirve para todo el tema.');
  } else {
    step4Bullets.push(
      `Se detectaron ${distinctProgressions.length} progresi${distinctProgressions.length === 1 ? 'ón' : 'ones'} de acordes distinta${distinctProgressions.length === 1 ? '' : 's'} entre las secciones.`
    );
    distinctProgressions.slice(0, 4).forEach((g) => {
      step4Bullets.push(
        `${g.displayChords} → ${g.sections.join(', ')}${g.assignedPhrase ? ` (${g.assignedPhrase})` : ''}`
      );
    });
  }

  // Step 5: Layer order & UNDO design
  const phrase0 = plan.phrases[0];
  const step5Bullets: string[] = [];
  if (phrase0) {
    phrase0.layers.forEach((layer, idx) => {
      step5Bullets.push(`C${idx + 1} · ${layer.label}: ${layer.detail}`);
    });
  }
  step5Bullets.push(plan.undoRuleSummary);
  if (hasTabAssets) {
    step5Bullets.push(
      `Punteos/arpegios detectados para tocar en directo o como detalle: ${tabTitles.slice(0, 3).join(', ')}.`
    );
  }

  const firstRecCue = plan.cues.find((c) => c.action === 'rec');
  const firstUndoCue = plan.cues.find((c) => c.action === 'undo');
  const firstStopCue = plan.cues.find((c) => c.action === 'silence');

  const steps: LooperWalkthroughStep[] = [
    {
      id: 'listen',
      number: 1,
      title: 'Escucha activa y mapa del audio original',
      status: hasAudioAnalysis || hasBeatsData ? 'detected' : 'derived',
      statusLabel: hasAudioAnalysis ? 'Análisis detectado' : 'Leído de la letra',
      summary: `Primero aislamos el pulso (${bpm} BPM, ${timeSignature}) y dividimos la canción en sus ${effectiveSectionNames.length || 1} bloques reales.`,
      howFromAudio:
        'Reproduce la versión original y cuenta los compases en voz alta. En este paso decides dónde hay calma (para no grabar aún) y dónde explota la canción (para lanzar el loop).',
      bullets: step1Bullets,
      actionTip:
        'No pienses todavía en el pedal: interioriza el tempo dando golpes suaves en el muslo durante 2 vueltas de estrofa.'
    },
    {
      id: 'rhythm',
      number: 2,
      title: 'Extraer el patrón rítmico base',
      status: hasExtractedRhythm ? 'detected' : 'derived',
      statusLabel:
        rhythmBlockSource === 'song'
          ? 'En la canción'
          : rhythmBlockSource === 'analysis'
          ? 'Extraído del audio'
          : 'Guía sugerida',
      summary:
        'Reducimos toda la batería y el rasgueo de la versión original a 1 solo compás repetible (el "ADN" del groove).',
      howFromAudio:
        'El analizador de audio detecta los picos de energía (onsets) de cada compás y promedia dónde caen los golpes más repetidos. Si tu canción aún no tiene bloque rítmico, usa el patrón de ejemplo de abajo o ábrelo en el Analizador de audio.',
      bullets: step2Bullets,
      actionTip:
        'Cuando reproduzcas el patrón de abajo en bucle, comprueba si encaja encima de la grabación original a mitad de volumen.'
    },
    {
      id: 'percussion',
      number: 3,
      title: 'Traducir la batería a golpes de guitarra acústica',
      status: hasExtractedPercussion ? 'detected' : 'derived',
      statusLabel:
        percussionBlockSource === 'song'
          ? 'En la canción'
          : percussionBlockSource === 'analysis'
          ? 'Extraído del audio'
          : percussionBlockSource === 'derived'
          ? 'Derivado del ritmo'
          : 'Guía sugerida',
      summary:
        'Convertimos el compás anterior en 4 zonas tocables en una sola guitarra acústica (BO, CA, CU, PU) divididas en capas de grabación.',
      howFromAudio:
        'Las frecuencias graves del audio (<160 Hz) pasan a Bombo (BO); los golpes secos medios (caja/palma) pasan a Tapa (CA); el brillo constante pasa a Cuerdas muteadas (CU); y las síncopas agudas al Puente (PU).',
      bullets: step3Bullets,
      actionTip:
        'Pulsa "Reproducir" en la matriz percusiva y filtra primero solo C1 (BO+CA): ese es literalmente el primer loop que grabarás.'
    },
    {
      id: 'harmony',
      number: 4,
      title: 'Minimizar frases y bancos para tu pedal',
      status: 'detected',
      statusLabel: `${plan.totalPhrases} ${plan.totalPhrases === 1 ? 'frase' : 'frases'}`,
      summary: plan.strategyReason,
      howFromAudio:
        'En lugar de crear un banco distinto por cada sección (difícil de pisar en directo con un Boss RC-20XL), agrupamos las secciones que repiten la misma rueda de acordes o dejamos toda la armonía libre en tus manos sobre una sola pista rítmica.',
      bullets: step4Bullets,
      actionTip:
        'Puedes alternar arriba entre «1 pista rítmica» y «Frases armónicas» para comprobar qué versión te resulta más cómoda al cantar.'
    },
    {
      id: 'layers',
      number: 5,
      title: 'Orden de grabación y diseño de UNDO / REDO / STOP',
      status: 'detected',
      statusLabel: plan.usesUndoRedo ? 'Con UNDO/REDO' : 'Construcción progresiva',
      summary:
        'Decidimos qué capa entra en cada sección para que la canción crezca sola sin construir todo el loop en el compás 1.',
      howFromAudio:
        'Comparando la energía natural de Intro, Estrofa, Estribillo y Puente, asignamos la grabación base (REC) después del arranque, sumamos capas en las subidas y reservamos la última capa para retirarla con UNDO o cortarla con STOP.',
      bullets: step5Bullets,
      actionTip: firstRecCue
        ? `Tu primer pisotón de grabación (REC) ocurre en «${firstRecCue.sectionTitle}»: hasta entonces, toca libre y mira al público.`
        : 'Graba el loop 1 vuelta exacta y sigue tocando encima sin mirar el pedal.'
    },
    {
      id: 'rehearse',
      number: 6,
      title: 'Cómo ensayarlo hasta dominarlo en directo',
      status: 'pending',
      statusLabel: 'Checklist práctico',
      summary:
        'Sigue este orden en 10-15 minutos de práctica antes de llevarte la canción al escenario o grabarla.',
      howFromAudio:
        'Primero alinea tu mano derecha y tu pie con el pulso original; después practica solo el bucle de percusión sin cantar; por último añade letra, acordes y las pulsaciones largas de UNDO/REDO.',
      bullets: [
        'Empieza 10 BPM más lento si es tu primera vez con esta base percusiva.',
        'Practica siempre la transición clave antes del estribillo final para interiorizar el pie.',
        'Cuando te salga fluido, ábrelo en el Atril o imprime la Guía de Looper en PDF.'
      ],
      actionTip: 'Marca cada paso del checklist inferior para guardar tu progreso con esta canción.'
    }
  ];

  // Tailored practice checklist
  const checklist: LooperPracticeCheckItem[] = [
    {
      id: 'pulse',
      phase: 'Escucha',
      label: `Contar el pulso a ${bpm} BPM (${timeSignature}) sobre la versión original`,
      tip: 'Asegúrate de identificar claramente dónde cae el tiempo 1 en cada compás.'
    },
    {
      id: 'c1-clean',
      phase: 'Grabación',
      label: `Clavar 1 vuelta limpia de la Capa 1 (${phrase0?.layers[0]?.shortLabel || 'base'}) sin saltos`,
      tip: 'Deja correr 4 vueltas seguidas y comprueba que no se adelanta ni se corta el final.'
    },
    {
      id: 'first-rec',
      phase: 'Grabación',
      label: firstRecCue
        ? `Entrar en directo y pisar REC justo en «${firstRecCue.sectionTitle}»`
        : 'Arrancar la intro en directo y grabar la base en el momento exacto',
      tip: 'Toca primero el tiempo 1 con la guitarra y baja el pie exactamente a la vez.'
    },
    {
      id: 'overdub-balance',
      phase: 'Dinámica',
      label: 'Sumar la Capa 2 (OVERDUB) al 60-70 % de volumen para no saturar',
      tip: 'Mantén espacio en la mezcla para que la voz y los acordes brillen encima.'
    }
  ];

  if (plan.usesUndoRedo) {
    checklist.push({
      id: 'undo-redo-drill',
      phase: 'Dinámica',
      label: firstUndoCue
        ? `Practicar UNDO largo en «${firstUndoCue.sectionTitle}» y REDO al volver a subir`
        : 'Practicar UNDO/REDO de 1 nivel sin grabar ninguna capa en medio',
      tip: 'Recuerda: en Boss RC-20XL mantener pulsado el pedal derecho ~2 s quita/recupera la última capa.'
    });
  }

  if (plan.usesSilence) {
    checklist.push({
      id: 'stop-break',
      phase: 'Dinámica',
      label: firstStopCue
        ? `Clavar el silencio (STOP) en «${firstStopCue.sectionTitle}» y volver en el tiempo 1`
        : 'Practicar el corte seco con STOP antes del remate final',
      tip: 'Un compás de silencio hace que la vuelta del loop suene el doble de potente.'
    });
  }

  if (plan.totalPhrases > 1) {
    checklist.push({
      id: 'phrase-switch',
      phase: 'Directo',
      label: `Ensayar el cambio entre las ${plan.totalPhrases} frases (${plan.phrases.map((p) => p.shortCode).join(' / ')})`,
      tip: 'Practica la pequeña pausa o acorde puente mientras cambias de banco con el pie.'
    });
  }

  checklist.push({
    id: 'full-run',
    phase: 'Directo',
    label: 'Tocar la canción entera de corrido usando el Atril con avisos de Looper',
    tip: 'Si se te va un loop en un ensayo, no pares: usa STOP y sigue con guitarra y voz hasta recuperar.'
  });

  return {
    songTitle: input.title,
    bpm,
    timeSignature,
    key,
    hasAudioAnalysis,
    analysisSourceLabel: formatAnalysisSourceLabel(audio?.source),
    hasBeatsData,
    hasStructureData,
    hasExtractedRhythm,
    hasExtractedPercussion,
    hasTabAssets,
    sectionCount: effectiveSectionNames.length,
    sectionNames: effectiveSectionNames,
    distinctProgressions,
    rhythmBlockSource,
    percussionBlockSource,
    practiceRhythmBlock,
    practicePercussionBlock,
    steps,
    checklist,
    plan
  };
}
