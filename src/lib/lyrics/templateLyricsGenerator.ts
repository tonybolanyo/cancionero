import {
  LyricsGenerationRequest,
  LyricsGenerationResult,
  LyricsMood,
  LyricsRhymeScheme
} from '../../types/lyricsGeneration';
import {
  buildSectionNames,
  getSuggestedChordPalette,
  inferSuggestedTitle
} from './lyricsPromptBuilder';

const SPANISH_STOPWORDS = new Set([
  'a', 'al', 'algo', 'algunas', 'algunos', 'ante', 'antes', 'aqui', 'aquí', 'asi', 'así', 'aun', 'aún',
  'bajo', 'bien', 'cada', 'casi', 'como', 'cómo', 'con', 'contra', 'cual', 'cuales', 'cuando', 'cuándo',
  'de', 'del', 'desde', 'donde', 'dónde', 'dos', 'el', 'él', 'ella', 'ellas', 'ellos', 'en', 'entre',
  'era', 'es', 'esa', 'esas', 'ese', 'eso', 'esos', 'esta', 'está', 'están', 'estas', 'este', 'esto',
  'estos', 'fue', 'fueron', 'gran', 'ha', 'había', 'hacer', 'hacia', 'hasta', 'hay', 'idea', 'la', 'las',
  'le', 'les', 'letra', 'lo', 'los', 'luego', 'mas', 'más', 'me', 'mi', 'mí', 'mis', 'mucho', 'muy',
  'nada', 'ni', 'no', 'nos', 'nuestro', 'nuestra', 'o', 'otra', 'otro', 'para', 'pero', 'poco', 'por',
  'porque', 'puede', 'puedo', 'que', 'qué', 'quien', 'quién', 'quiero', 'se', 'sea', 'ser', 'si', 'sí',
  'sin', 'sobre', 'solo', 'sólo', 'son', 'soy', 'su', 'sus', 'tal', 'tambien', 'también', 'tan', 'tanto',
  'te', 'tema', 'tener', 'tiene', 'tienen', 'todo', 'toda', 'todos', 'todas', 'trata', 'tu', 'tú', 'tus',
  'un', 'una', 'unas', 'uno', 'unos', 'va', 'vamos', 'vez', 'ya', 'yo', 'cancion', 'canción', 'historia',
  'habla', 'hablar', 'escribe', 'escribir', 'crear', 'genera', 'generar', 'tono', 'estilo', 'versos'
]);

const ENGLISH_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'but', 'by', 'can', 'could', 'did', 'do', 'does',
  'for', 'from', 'get', 'had', 'has', 'have', 'he', 'her', 'here', 'him', 'his', 'how', 'i', 'if', 'in',
  'into', 'is', 'it', 'its', 'just', 'like', 'lyrics', 'make', 'me', 'more', 'my', 'no', 'not', 'of',
  'on', 'one', 'or', 'our', 'out', 'she', 'so', 'some', 'song', 'story', 'tell', 'than', 'that', 'the',
  'their', 'them', 'then', 'there', 'they', 'this', 'to', 'too', 'up', 'us', 'very', 'want', 'was', 'we',
  'were', 'what', 'when', 'where', 'which', 'who', 'will', 'with', 'would', 'write', 'you', 'your', 'about'
]);

interface RhymingPair {
  a: string;
  b: string;
}

interface MoodBank {
  verses: RhymingPair[][];
  chorusHooks: RhymingPair[][];
  bridges: RhymingPair[][];
  themes: { es: string; en: string };
}

const ES_MOOD_BANKS: Record<LyricsMood, MoodBank> = {
  melancolico: {
    themes: { es: 'la ausencia y la memoria', en: 'absence and memory' },
    verses: [
      [
        { a: 'Cae la tarde despacio sobre {kw1}', b: 'mientras el tiempo desata su nudo en {kw2}' },
        { a: 'En el espejo se esconde tu nombre', b: 'como una sombra que nadie se asombre' }
      ],
      [
        { a: 'Quedó en la mesa el rastro de {kw1}', b: 'y en la ventana la luz de tu adiós' },
        { a: 'Todo lo dulce se vuelve silencio', b: 'cuando la noche nos habla de {kw2}' }
      ],
      [
        { a: 'Guardo en el pecho la calma de enero', b: 'la misma lluvia que apaga el sendero' },
        { a: 'Y aunque pregunto qué queda de {kw1}', b: 'solo responde el eco de {kw2}' }
      ],
      [
        { a: 'Pasan los trenes borrando la huella', b: 'de lo que fuimos debajo de aquella' },
        { a: 'luna cansada que mira hacia {kw1}', b: 'y se acostumbra a vivir sin {kw2}' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Y si regresa la sombra de {kw1}', b: 'que me encuentre cantando despacio' },
        { a: 'No hay despedida que borre a {kw2}', b: 'ni silencio que llene este espacio' }
      ],
      [
        { a: 'Duele la historia que deja {kw1}', b: 'pero al cantarla se vuelve más leve' },
        { a: 'Gira la rueda buscando {kw2}', b: 'como la brasa que nunca se muere' }
      ],
      [
        { a: 'Se fue la prisa, se quedó el frío', b: 'tu voz perdida cruza por {kw1}' },
        { a: 'Canto bajito para el vacío', b: 'por si me escuchas cerca de {kw2}' }
      ]
    ],
    bridges: [
      [
        { a: 'Tal vez mañana cambie el paisaje', b: 'y aprenda al fin a soltar el equipaje' },
        { a: 'Mientras la cuerda sigue vibrando', b: 'tu viejo nombre se va despertando' }
      ],
      [
        { a: 'No pido milagros, ni quiero volver', b: 'tan solo entender lo que no pudo ser' },
        { a: 'Que {kw1} me enseñe a mirar sin temor', b: 'lo que nos queda después del dolor' }
      ]
    ]
  },
  esperanzador: {
    themes: { es: 'la luz que regresa', en: 'returning light' },
    verses: [
      [
        { a: 'Se abre la niebla después de {kw1}', b: 'y el horizonte se pinta de miel' },
        { a: 'Ya no le temo al invierno que pasa', b: 'si encuentro fuego en medio de {kw2}' }
      ],
      [
        { a: 'Cada mañana inventa un sendero', b: 'donde respiran la calma y el viento' },
        { a: 'Traigo en las manos semillas de {kw1}', b: 'para sembrarlas en cada momento' }
      ],
      [
        { a: 'Cruza la plaza el sol de febrero', b: 'y deja atrás lo que tanto dolía' },
        { a: 'Vuelve a encenderse la voz en {kw1}', b: 'como promesa de un nuevo día' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Que salga el sol por encima de {kw1}', b: 'que nadie apague las ganas de andar' },
        { a: 'Aún queda cielo detrás de {kw2}', b: 'aún queda canto para empezar' }
      ],
      [
        { a: 'Levántate ahora, abre la puerta', b: 'hay luz creciendo cerca de {kw1}' },
        { a: 'Con la mirada firme y despierta', b: 'vamos llegando juntos a {kw2}' }
      ]
    ],
    bridges: [
      [
        { a: 'Lo que se rompe también nos enseña', b: 'a levantar una casa pequeña' },
        { a: 'Donde no mande la duda ni el miedo', b: 'y sea {kw1} el mapa que llevo' }
      ]
    ]
  },
  intimo: {
    themes: { es: 'la confidencia cercana', en: 'close intimacy' },
    verses: [
      [
        { a: 'Habla bajito que escucha la sala', b: 'y cada nota nos cuida la piel' },
        { a: 'Entre tus manos descansa {kw1}', b: 'como un secreto que sabe a laurel' }
      ],
      [
        { a: 'No hace falta encender las farolas', b: 'si nos bastamos mirando hacia {kw1}' },
        { a: 'Se queda el ruido detrás de las olas', b: 'mientras el tiempo se vuelve de luz' }
      ],
      [
        { a: 'A media voz se entienden las cosas', b: 'que no se dicen con tanta prisa' },
        { a: 'Trae la memoria de {kw1}', b: 'y la dibuja sobre tu risa' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Quédate cerca cuando hable {kw1}', b: 'sin prometerme nada eterno' },
        { a: 'Que en tu latido encuentro {kw2}', b: 'y un abrigo para el invierno' }
      ],
      [
        { a: 'Solo nosotros en esta canción', b: 'sin más testigos que el viento y {kw1}' },
        { a: 'Latido a latido, en la misma dirección', b: 'buscando calma cerca de {kw2}' }
      ]
    ],
    bridges: [
      [
        { a: 'Si el mundo grita afuera de casa', b: 'aquí el silencio es lo que nos abraza' },
        { a: 'Y aunque se apague la última vela', b: 'queda tu risa, queda esta estela' }
      ]
    ]
  },
  rebelde: {
    themes: { es: 'la libertad y la fuerza', en: 'freedom and defiance' },
    verses: [
      [
        { a: 'No me acomodo al guion de la acera', b: 'ni pido turno para respirar' },
        { a: 'Llevo en los hombros la fuerza de {kw1}', b: 'y en la garganta ganas de gritar' }
      ],
      [
        { a: 'Cierran las puertas con llave de hierro', b: 'pero no entienden de viento ni mar' },
        { a: 'Cuando se enciende la voz en {kw1}', b: 'no hay muro alto que pueda callar' }
      ],
      [
        { a: 'Que se acostumbren a oír nuestros pasos', b: 'firmes y libres frente a {kw2}' },
        { a: 'Ya no heredamos los viejos fracasos', b: 'hoy escribimos un rumbo distinto' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Rompe el silencio, defiende {kw1}', b: 'que nadie dicte por dónde has de ir' },
        { a: 'Sube la voz hasta que arda {kw2}', b: 'no nos callamos para sobrevivir' }
      ],
      [
        { a: 'No hay más cadenas que nos detengan', b: 'somos la chispa dentro de {kw1}' },
        { a: 'Venga lo oscuro, vengan las penas', b: 'vamos abriendo paso hacia {kw2}' }
      ]
    ],
    bridges: [
      [
        { a: 'Dicen que el sueño no cambia la historia', b: 'pero la calle guarda memoria' },
        { a: 'Y si nos caemos, volvemos arriba', b: 'con la palabra despierta y viva' }
      ]
    ]
  },
  nostalgico: {
    themes: { es: 'los días pasados', en: 'days gone by' },
    verses: [
      [
        { a: 'Huele a cuaderno y a tarde de otoño', b: 'cuando cruzaba el barrio por {kw1}' },
        { a: 'Éramos dueños de cada verano', b: 'y de las risas perdidas en {kw2}' }
      ],
      [
        { a: 'Abro el cajón de las fotos gastadas', b: 'donde el reloj se paró sin avisar' },
        { a: 'Vuelven las viejas canciones amadas', b: 'con el sabor de lo que no vuelve más' }
      ],
      [
        { a: 'Aún me acuerdo del bar de la esquina', b: 'y del aroma de lluvia en {kw1}' },
        { a: 'Toda la vida corría ligera', b: 'sin preguntarse qué iba a pasar' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Vuelve un instante aquella canción', b: 'que nos guardaba junto a {kw1}' },
        { a: 'Cambian los años y la estación', b: 'pero no olvido el brillo de {kw2}' }
      ],
      [
        { a: 'Cómo se echa de menos la calma', b: 'de aquellas tardes mirando hacia {kw1}' },
        { a: 'Quedan tatuadas muy dentro del alma', b: 'como una carta que siempre se lee' }
      ]
    ],
    bridges: [
      [
        { a: 'No quiero quedarme viviendo en ayer', b: 'solo darle las gracias por todo lo que fue' },
        { a: 'Porque en cada paso que doy hacia hoy', b: 'llevo un pedazo de quien ayer soy' }
      ]
    ]
  },
  alegre: {
    themes: { es: 'la fiesta y el camino', en: 'joy and the open road' },
    verses: [
      [
        { a: 'Salí a la calle con paso ligero', b: 'el sol arriba y {kw1} por delante' },
        { a: 'No hay equipaje que pese si quiero', b: 'hacer de cada minuto un instante' }
      ],
      [
        { a: 'Suena la cuerda marcando el compás', b: 'gira la tarde llena de color' },
        { a: 'Deja las penas quedándose atrás', b: 'que hoy nos alcanza de sobra el valor' }
      ],
      [
        { a: 'Abre el balcón que la brisa nos llama', b: 'trae noticias buenas de {kw2}' },
        { a: 'Hoy la alegría en la voz se derrama', b: 'y se contagia de esquina en esquina' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Canta conmigo que hoy sobra la vida', b: 'baila despacio cerca de {kw1}' },
        { a: 'Toda la sombra se queda dormida', b: 'cuando nos juntas bajo {kw2}' }
      ],
      [
        { a: 'Arriba el pulso, que siga el viaje', b: 'vamos riendo sin mirar atrás' },
        { a: 'Llevo en el pecho el mejor paisaje', b: 'esta guitarra y ganas de más' }
      ]
    ],
    bridges: [
      [
        { a: 'Y si la lluvia nos pilla bailando', b: 'nos reiremos mirando hacia el cielo' },
        { a: 'Porque lo bueno se va multiplicando', b: 'cuando se canta sincero y sin miedo' }
      ]
    ]
  },
  misterioso: {
    themes: { es: 'lo oculto y la noche', en: 'mystery and night' },
    verses: [
      [
        { a: 'Cruza la niebla un rumor sin testigo', b: 'bajo los arcos que guardan {kw1}' },
        { a: 'Nadie pregunta qué lleva consigo', b: 'quien se perdió persiguiendo a {kw2}' }
      ],
      [
        { a: 'Brilla una clave detrás del cristal', b: 'mientras la luna dibuja un sendero' },
        { a: 'Hay una puerta entre el bien y el final', b: 'que solo cede al compás del misterio' }
      ],
      [
        { a: 'Susurra el agua en el fondo del pozo', b: 'un viejo mapa trazado con sal' },
        { a: 'Cada silencio esconde un destello', b: 'que no se deja atrapar ni nombrar' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Sigue la señal que deja {kw1}', b: 'cuando se apagan todas las luces' },
        { a: 'En el secreto que guarda {kw2}', b: 'nacen caminos que nunca conoces' }
      ],
      [
        { a: 'Mira de cerca lo que no se ve', b: 'entre la sombra y la voz de {kw1}' },
        { a: 'Todo enigma guarda una llave', b: 'para quien sepa escuchar en {kw2}' }
      ]
    ],
    bridges: [
      [
        { a: 'No todo nombre merece ser dicho', b: 'ni toda puerta se abre de frente' },
        { a: 'A veces basta seguir el sonido', b: 'que vibra oculto en medio del viento' }
      ]
    ]
  }
};

const EN_MOOD_BANKS: Record<LyricsMood, MoodBank> = {
  melancolico: {
    themes: { es: 'melancolía', en: 'absence and memory' },
    verses: [
      [
        { a: 'Evening falls quiet across {kw1}', b: 'while hollow shadows drift through {kw2}' },
        { a: 'I keep the echoes inside my coat', b: 'and trace your silence note by note' }
      ],
      [
        { a: 'The coffee cools beside the door', b: 'like promises we spoke before' },
        { a: 'Still every road leads back to {kw1}', b: 'under a sky fading to blue' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'If memory calls out through {kw1}', b: 'I will keep singing low and slow' },
        { a: 'No distant tide can hide {kw2}', b: 'the quiet truth I used to know' }
      ]
    ],
    bridges: [
      [
        { a: 'Maybe tomorrow turns the page', b: 'and frees this heart from yesterday' },
        { a: 'Till then the strings hold on to light', b: 'and carry us into the night' }
      ]
    ]
  },
  esperanzador: {
    themes: { es: 'esperanza', en: 'returning light' },
    verses: [
      [
        { a: 'Morning breaks open above {kw1}', b: 'painting the rooftops warm and bright' },
        { a: 'I leave the heavy clouds behind', b: 'and follow sparks into the light' }
      ],
      [
        { a: 'A steady wind blows through {kw2}', b: 'clearing the dust from yesterday' },
        { a: 'We plant a song in open ground', b: 'and watch the darkness fade away' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Let the sun rise over {kw1}', b: 'let every quiet voice ring true' },
        { a: 'There is still sky beyond {kw2}', b: 'and every road begins anew' }
      ]
    ],
    bridges: [
      [
        { a: 'Even the cracks let daylight in', b: 'teaching us where we might begin' },
        { a: 'Step by step we find our way', b: 'toward the promise of the day' }
      ]
    ]
  },
  intimo: {
    themes: { es: 'intimidad', en: 'quiet closeness' },
    verses: [
      [
        { a: 'Speak softly now, the room is still', b: 'holding the warmth of {kw1} close' },
        { a: 'No need to chase the distant hill', b: 'when quiet truth is what we chose' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Stay near me underneath {kw1}', b: 'no grand illusions left to prove' },
        { a: 'Inside the hush around {kw2}', b: 'we find the steady pulse we move' }
      ]
    ],
    bridges: [
      [
        { a: 'Let the loud world drift out of sight', b: 'we only need this candlelight' }
      ]
    ]
  },
  rebelde: {
    themes: { es: 'rebeldía', en: 'freedom and defiance' },
    verses: [
      [
        { a: 'We will not walk their narrow line', b: 'or trade our voice for quiet sleep' },
        { a: 'We carry fire from {kw1}', b: 'and keep the promise we will keep' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Break through the quiet, stand for {kw1}', b: 'no wall can hold a rising sound' },
        { a: 'We light the spark around {kw2}', b: 'and turn this whole horizon round' }
      ]
    ],
    bridges: [
      [
        { a: 'If we fall down we rise again', b: 'stronger than every heavy chain' }
      ]
    ]
  },
  nostalgico: {
    themes: { es: 'nostalgia', en: 'old days' },
    verses: [
      [
        { a: 'Old photographs fade on the shelf', b: 'remembering how we crossed {kw1}' },
        { a: 'The summers ran ahead of time', b: 'and left their laughter in {kw2}' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Bring back the melody we knew', b: 'when days were wide beside {kw1}' },
        { a: 'The seasons turn from gold to blue', b: 'but never wash away {kw2}' }
      ]
    ],
    bridges: [
      [
        { a: 'I do not ask to stay behind', b: 'just keep those mornings close in mind' }
      ]
    ]
  },
  alegre: {
    themes: { es: 'alegría', en: 'joy and movement' },
    verses: [
      [
        { a: 'Step out beneath the open sun', b: 'with {kw1} waiting down the street' },
        { a: 'A brand new rhythm has begun', b: 'and every chord feels light and sweet' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Sing out with me, the day is bright', b: 'we move together toward {kw1}' },
        { a: 'We leave the shadows out of sight', b: 'and chase the laughter of {kw2}' }
      ]
    ],
    bridges: [
      [
        { a: 'Even the rain becomes a song', b: 'when we keep dancing all night long' }
      ]
    ]
  },
  misterioso: {
    themes: { es: 'misterio', en: 'night secrets' },
    verses: [
      [
        { a: 'A whisper drifts across the fog', b: 'where ancient lanterns guard {kw1}' },
        { a: 'We trace the secret in the dark', b: 'beneath the silver of {kw2}' }
      ]
    ],
    chorusHooks: [
      [
        { a: 'Follow the echo past {kw1}', b: 'where hidden rivers start to gleam' },
        { a: 'Inside the riddle of {kw2}', b: 'we wake the edge of every dream' }
      ]
    ],
    bridges: [
      [
        { a: 'Not every door unlocks by day', b: 'some open when we lose our way' }
      ]
    ]
  }
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(input: string, extraSeed: number): number {
  let h = 2166136261 ^ (extraSeed * 2654435761);
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function extractDescriptionKeywords(description: string, language: 'es' | 'en'): string[] {
  const stopwords = language === 'es' ? SPANISH_STOPWORDS : ENGLISH_STOPWORDS;
  const cleaned = description
    .toLowerCase()
    .replace(/[.,;:!?()[\]{}"'«»¿¡/\\|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return [];

  const tokens = cleaned.split(' ').filter((token) => token.length >= 3 && !stopwords.has(token));
  const unique: string[] = [];
  for (const token of tokens) {
    if (!unique.includes(token)) unique.push(token);
  }
  return unique.slice(0, 6);
}

function applyKeywords(line: string, kw1: string, kw2: string): string {
  return line
    .replace(/\{kw1\}/g, kw1)
    .replace(/\{kw2\}/g, kw2);
}

function orderByRhymeScheme(pairs: RhymingPair[], scheme: LyricsRhymeScheme, kw1: string, kw2: string): string[] {
  if (pairs.length === 0) return [];
  if (pairs.length === 1) {
    return [applyKeywords(pairs[0].a, kw1, kw2), applyKeywords(pairs[0].b, kw1, kw2)];
  }
  const [p1, p2] = pairs;
  const a1 = applyKeywords(p1.a, kw1, kw2);
  const a2 = applyKeywords(p1.b, kw1, kw2);
  const b1 = applyKeywords(p2.a, kw1, kw2);
  const b2 = applyKeywords(p2.b, kw1, kw2);

  if (scheme === 'AABB') {
    return [a1, a2, b1, b2];
  }
  if (scheme === 'libre') {
    return [a1, b1, a2, b2].map((l) => l.replace(/,$/, ''));
  }
  // ABAB default
  return [a1, b1, a2, b2];
}

function pickUnique<T>(items: T[], rng: () => number, used: Set<number>): T {
  const candidates = items.map((_, i) => i).filter((i) => !used.has(i));
  const pool = candidates.length > 0 ? candidates : items.map((_, i) => i);
  const chosenIdx = pool[Math.floor(rng() * pool.length)];
  used.add(chosenIdx);
  return items[chosenIdx];
}

function decorateWithChords(lines: string[], chords: string[], lineOffset: number): string[] {
  if (chords.length === 0) return lines;
  return lines.map((line, idx) => {
    const chord = chords[(lineOffset + idx) % chords.length];
    return `[${chord}] ${line}`;
  });
}

function buildDescriptionLine(description: string, language: 'es' | 'en', kw1: string): string {
  const trimmed = description.trim().replace(/[.!?]+$/, '');
  if (!trimmed) {
    return language === 'es'
      ? `Vuelve a nombrarse el eco de ${kw1}`
      : `We speak again the quiet name of ${kw1}`;
  }
  // Keep it short and singable if the user wrote a concise phrase
  const words = trimmed.split(/\s+/);
  if (words.length <= 8) {
    const cap = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
    return language === 'es' ? `Todo recuerda a ${cap.toLowerCase()}` : `Everything returns to ${cap.toLowerCase()}`;
  }
  return language === 'es'
    ? `Guardo en la voz lo que dice ${kw1}`
    : `I keep alive the promise of ${kw1}`;
}

export function generateLyricsFromTemplates(request: LyricsGenerationRequest): LyricsGenerationResult {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const isEs = request.language === 'es';
  const bank = isEs ? ES_MOOD_BANKS[request.mood] : EN_MOOD_BANKS[request.mood];
  const keywords = extractDescriptionKeywords(request.description, request.language);
  const seed = hashSeed(
    `${request.description}|${request.mood}|${request.genre}|${request.structure}|${request.rhymeScheme}`,
    request.variationSeed ?? 0
  );
  const rng = mulberry32(seed);

  const fallbackKw1 = isEs ? 'la tarde' : 'the evening';
  const fallbackKw2 = isEs ? 'tu nombre' : 'your voice';
  const kw1 = keywords[0] || fallbackKw1;
  const kw2 = keywords[1] || keywords[0] || fallbackKw2;
  const kw3 = keywords[2] || kw1;
  const kw4 = keywords[3] || kw2;

  const sections = buildSectionNames(request);
  const palette = request.includeSuggestedChords
    ? getSuggestedChordPalette(request.keySignature)
    : [];

  const usedVerses = new Set<number>();
  const usedChoruses = new Set<number>();
  const usedBridges = new Set<number>();

  let cachedChorusLines: string[] | null = null;
  const outputBlocks: string[] = [];

  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const section = sections[sIdx];
    const lower = section.toLowerCase();

    if (lower.includes('intro')) {
      const introLine = palette.length >= 4
        ? `${palette.slice(0, 4).map((c) => `[${c}]`).join('  ')}`
        : isEs
        ? '(Instrumental)'
        : '(Instrumental)';
      outputBlocks.push(`## ${section}\n${introLine}`);
      continue;
    }

    if (lower.includes('outro') || lower.includes('coda')) {
      const outroLine = palette.length >= 4
        ? `${palette.slice(0, 4).map((c) => `[${c}]`).join('  ')}`
        : isEs
        ? `Y se queda sonando ${kw1}...`
        : `And the echo of ${kw1} stays...`;
      outputBlocks.push(`## ${section}\n${outroLine}`);
      continue;
    }

    if (lower.includes('estribillo') || lower.includes('chorus')) {
      if (!cachedChorusLines) {
        const chosen = pickUnique(bank.chorusHooks, rng, usedChoruses);
        const rawLines = orderByRhymeScheme(chosen, request.rhymeScheme, kw1, kw2);
        // Slightly echo the user's description on line 4 on shorter sketches if distinct
        const chorusChords = palette.length >= 4 ? [palette[2], palette[0], palette[3], palette[1]] : palette;
        cachedChorusLines = decorateWithChords(rawLines, chorusChords, 0);
      }
      outputBlocks.push(`## ${section}\n${cachedChorusLines.join('\n')}`);
      continue;
    }

    if (lower.includes('puente') || lower.includes('bridge')) {
      const chosen = pickUnique(bank.bridges, rng, usedBridges);
      const rawLines = orderByRhymeScheme(chosen, request.rhymeScheme, kw3, kw4);
      const bridgeChords = palette.length >= 4 ? [palette[3], palette[1], palette[2], palette[0]] : palette;
      const lines = decorateWithChords(rawLines, bridgeChords, 0);
      outputBlocks.push(`## ${section}\n${lines.join('\n')}`);
      continue;
    }

    // Verse
    const chosen = pickUnique(bank.verses, rng, usedVerses);
    const localKw1 = sIdx === 0 ? kw1 : kw3;
    const localKw2 = sIdx === 0 ? kw2 : kw4;
    const rawLines = orderByRhymeScheme(chosen, request.rhymeScheme, localKw1, localKw2);
    if (sIdx === 0 && rawLines.length >= 4 && request.description.trim().length > 0 && rng() > 0.35) {
      rawLines[3] = buildDescriptionLine(request.description, request.language, localKw1);
    }
    const verseLines = decorateWithChords(rawLines, palette, sIdx % Math.max(1, palette.length));
    outputBlocks.push(`## ${section}\n${verseLines.join('\n')}`);
  }

  const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    lyrics: outputBlocks.join('\n\n'),
    suggestedTitle: request.titleHint?.trim() || inferSuggestedTitle(request.description, request.language),
    engine: 'templates',
    model: 'Motor local de plantillas y rima',
    keywordsUsed: keywords,
    elapsedMs: Math.max(1, Math.round(finishedAt - startedAt))
  };
}
