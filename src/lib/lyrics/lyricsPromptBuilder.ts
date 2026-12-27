import {
  LYRICS_GENRE_LABELS,
  LYRICS_MOOD_LABELS,
  LYRICS_RHYME_LABELS,
  LYRICS_STRUCTURE_LABELS,
  LyricsGenerationRequest
} from '../../types/lyricsGeneration';
import { buildHarmonicPalette } from '../music/harmonyEngine';

export interface LyricsPromptBundle {
  systemPrompt: string;
  userPrompt: string;
  chordPaletteHint: string[];
}

export function getSuggestedChordPalette(keySignature?: string): string[] {
  const safeKey = (keySignature || 'Am').trim() || 'Am';
  try {
    const palette = buildHarmonicPalette(safeKey);
    const chords = palette.diatonicTriads.slice(0, 6).map((c) => c.chord);
    if (chords.length >= 4) return chords;
  } catch {
    // Fallback below if key string is non-standard
  }
  return ['Am', 'F', 'C', 'G'];
}

export function buildSectionNames(request: LyricsGenerationRequest): string[] {
  const base = LYRICS_STRUCTURE_LABELS[request.structure]?.sections || LYRICS_STRUCTURE_LABELS.clasica.sections;
  if (request.language === 'en') {
    return base.map((sec) => {
      switch (sec) {
        case 'Estrofa 1': return 'Verse 1';
        case 'Estrofa 2': return 'Verse 2';
        case 'Estrofa 3': return 'Verse 3';
        case 'Estribillo': return 'Chorus';
        case 'Estribillo Final': return 'Final Chorus';
        case 'Puente': return 'Bridge';
        case 'Coda': return 'Outro';
        default: return sec;
      }
    });
  }
  return base;
}

export function buildLyricsPrompt(request: LyricsGenerationRequest): LyricsPromptBundle {
  const chordPaletteHint = request.includeSuggestedChords
    ? getSuggestedChordPalette(request.keySignature)
    : [];
  const sections = buildSectionNames(request);
  const moodLabel = LYRICS_MOOD_LABELS[request.mood];
  const genreLabel = LYRICS_GENRE_LABELS[request.genre];
  const rhymeLabel = LYRICS_RHYME_LABELS[request.rhymeScheme];
  const isSpanish = request.language === 'es';

  const systemPrompt = isSpanish
    ? [
        'Eres un letrista y compositor experto en canciones en español.',
        'Tu tarea es escribir únicamente la letra de la canción en formato Markdown para un cancionero.',
        'Usa encabezados "## Nombre de sección" (por ejemplo: ## Estrofa 1, ## Estribillo, ## Puente).',
        'No escribas introducciones, explicaciones, comentarios finales ni comillas envolviendo el resultado.',
        request.includeSuggestedChords
          ? `Coloca acordes entre corchetes justo antes de la sílaba donde cambian, usando principalmente estos acordes de la tonalidad ${request.keySignature || 'Am'}: ${chordPaletteHint.join(', ')}.`
          : 'No incluyas acordes ni tablaturas; escribe solo los versos.'
      ].join(' ')
    : [
        'You are an experienced songwriter and lyricist.',
        'Output ONLY the song lyrics formatted in Markdown for a songbook.',
        'Use "## Section Name" headings (e.g., ## Verse 1, ## Chorus, ## Bridge).',
        'Do not add introductions, explanations, notes, or surrounding quotes.',
        request.includeSuggestedChords
          ? `Place chords in square brackets right before the syllable where they change, using mainly these chords from key ${request.keySignature || 'Am'}: ${chordPaletteHint.join(', ')}.`
          : 'Do not include chords or tabs; write lyrics only.'
      ].join(' ');

  const lines: string[] = [];
  if (isSpanish) {
    lines.push(`Escribe una letra original a partir de esta idea:\n"${request.description.trim()}"`);
    if (request.titleHint?.trim()) {
      lines.push(`Título orientativo: ${request.titleHint.trim()}`);
    }
    lines.push(`Género / estilo: ${genreLabel}`);
    lines.push(`Tono emocional: ${moodLabel}`);
    lines.push(`Esquema de rima preferido: ${rhymeLabel}`);
    if (request.keySignature?.trim()) {
      lines.push(`Tonalidad: ${request.keySignature.trim()}${request.tempo ? ` · ${request.tempo} BPM` : ''}`);
    }
    lines.push(`Estructura obligatoria: ${sections.map((s) => `## ${s}`).join(', ')}`);
    lines.push('Escribe 4 versos claros y cantables por cada estrofa y estribillo (2 a 4 en el puente). Si hay Intro u Outro, solo deja una línea breve o los acordes.');
    lines.push('Devuelve exclusivamente la letra en Markdown.');
  } else {
    lines.push(`Write original song lyrics based on this description:\n"${request.description.trim()}"`);
    if (request.titleHint?.trim()) {
      lines.push(`Working title: ${request.titleHint.trim()}`);
    }
    lines.push(`Genre / style: ${genreLabel}`);
    lines.push(`Emotional mood: ${moodLabel}`);
    lines.push(`Preferred rhyme scheme: ${rhymeLabel}`);
    if (request.keySignature?.trim()) {
      lines.push(`Key: ${request.keySignature.trim()}${request.tempo ? ` · ${request.tempo} BPM` : ''}`);
    }
    lines.push(`Required structure: ${sections.map((s) => `## ${s}`).join(', ')}`);
    lines.push('Write 4 singable lines per verse and chorus (2 to 4 for bridge).');
    lines.push('Return only the Markdown lyrics.');
  }

  return {
    systemPrompt,
    userPrompt: lines.join('\n'),
    chordPaletteHint
  };
}

/**
 * Strips common conversational preambles/code fences returned by small local models
 * so the lyrics drop cleanly into the Song Editor.
 */
export function sanitizeGeneratedLyrics(rawOutput: string): string {
  let cleaned = (rawOutput || '').replace(/\r\n/g, '\n').trim();

  // Remove wrapping markdown code fences if the model wrapped the whole answer
  const fenceMatch = cleaned.match(/^```(?:markdown|md|text)?\s*\n([\s\S]*?)\n```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  // Strip common leading filler lines before the first `## ` heading
  const firstHeadingIdx = cleaned.search(/^#{1,3}\s+/m);
  if (firstHeadingIdx > 0) {
    const prefix = cleaned.slice(0, firstHeadingIdx).trim();
    const looksLikePreamble =
      prefix.length < 180 &&
      /(?:aquí|aqui|claro|por supuesto|esta es|letra:|here is|sure|of course|certainly|title:)/i.test(prefix);
    if (looksLikePreamble) {
      cleaned = cleaned.slice(firstHeadingIdx).trim();
    }
  }

  // Normalize markdown bold section headers like **Estribillo** or [Estrofa 1]
  cleaned = cleaned
    .replace(/^\*\*((?:Intro|Estrofa|Verso|Estribillo|Coro|Puente|Coda|Outro|Verse|Chorus|Bridge)[^*]{0,28})\*\*:?\s*$/gim, '## $1')
    .replace(/^\[((?:Intro|Estrofa|Verso|Estribillo|Coro|Puente|Coda|Outro|Verse|Chorus|Bridge)[^\]]{0,28})\]:?\s*$/gim, '## $1')
    .replace(/^###\s+/gm, '## ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return cleaned;
}

export function inferSuggestedTitle(description: string, fallbackLanguage: 'es' | 'en' = 'es'): string {
  const clean = description
    .replace(/[\r\n]+/g, ' ')
    .replace(/[.,;:!?()[\]{}"'«»¿¡]+/g, ' ')
    .trim();
  if (!clean) {
    return fallbackLanguage === 'es' ? 'Nueva canción' : 'Untitled song';
  }
  const stopwords = new Set([
    'una', 'uno', 'unos', 'unas', 'sobre', 'para', 'con', 'sin', 'por', 'que', 'del', 'las', 'los', 'como',
    'cancion', 'canción', 'letra', 'tema', 'escribe', 'hacer', 'quiero', 'habla', 'trata', 'donde', 'cuando',
    'este', 'esta', 'estos', 'estas', 'más', 'mas', 'pero', 'muy', 'bien', 'todo', 'toda', 'todos', 'todas',
    'about', 'with', 'from', 'that', 'this', 'song', 'lyrics', 'write', 'about', 'story', 'into', 'when', 'where'
  ]);
  const words = clean
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopwords.has(w.toLowerCase()))
    .slice(0, 4);

  const picked = words.length > 0 ? words : clean.split(/\s+/).slice(0, 3);
  const title = picked.join(' ');
  return title.charAt(0).toUpperCase() + title.slice(1);
}
