import { EnhancedLrcToken, LrcMetadata, ParsedLrc, SyncedLyricLine, formatLrcTimestamp } from '../../types/lyrics';
import { parsePerformanceCueLine, stripInlinePerformanceCues } from './performanceCues';
import {
  isCompactTabLine,
  isFencedTabStartLine,
  stripInlineTabTokens
} from '../music/tabNotation';
import {
  isCompactRhythmOrPercussionLine,
  isFencedRhythmOrPercussionStartLine
} from '../music/rhythmNotation';

/**
 * Expresión regular para metadatos LRC estándar: [tag:valor]
 * ej. [ti:Canción], [ar:Tony], [offset:500]
 */
const METADATA_REGEX = /^\[([a-zA-Z]+)\s*:\s*([^\]]*)\]$/;

/**
 * Expresión regular para marcas de tiempo LRC estándar:
 * [mm:ss.xx], [mm:ss.xxx], [mm:ss], [hh:mm:ss.xx], y marcas con signo negativo [-mm:ss.xx]
 */
const TIMESTAMP_REGEX = /\[(-?\d{1,2}:[0-5]?\d(?::[0-5]?\d)?(?:\.\d{1,3})?)\]/g;

/**
 * Expresión regular para marcas Enhanced LRC por palabra/sílaba:
 * <mm:ss.xx>, <mm:ss.xxx>, <mm:ss>, <hh:mm:ss.xx>
 */
export const ENHANCED_TIMESTAMP_REGEX = /<(-?\d{1,2}:[0-5]?\d(?::[0-5]?\d)?(?:\.\d{1,3})?)>/g;

/**
 * Parsea una cadena de tiempo LRC (ej. "01:23.45", "74.2", "01:12") a segundos flotantes
 */
export function parseLrcTimeToSeconds(timeStr: string): { seconds: number; isNegative: boolean } {
  const cleanStr = timeStr.trim();
  const isNegative = cleanStr.startsWith('-');
  const unsignedStr = isNegative ? cleanStr.slice(1) : cleanStr;

  const parts = unsignedStr.split(':');
  let seconds = 0;

  if (parts.length === 3) {
    // [hh:mm:ss.xx]
    const hours = parseFloat(parts[0]) || 0;
    const mins = parseFloat(parts[1]) || 0;
    const secs = parseFloat(parts[2]) || 0;
    seconds = hours * 3600 + mins * 60 + secs;
  } else if (parts.length === 2) {
    // [mm:ss.xx]
    const mins = parseFloat(parts[0]) || 0;
    const secs = parseFloat(parts[1]) || 0;
    seconds = mins * 60 + secs;
  } else {
    seconds = parseFloat(unsignedStr) || 0;
  }

  return {
    seconds: isNegative ? -seconds : seconds,
    isNegative
  };
}

/**
 * Elimina marcas de orden de bytes (BOM) y normaliza saltos de línea CRLF/CR a LF
 */
export function cleanRawText(raw: string): string {
  if (!raw) return '';
  // 1. Eliminar Byte Order Mark (BOM UTF-8 \uFEFF o UTF-16 \uFFFE)
  let text = raw.replace(/^[\uFEFF\uFFFE]/, '');
  // 2. Normalizar CRLF (\r\n) y CR (\r) a LF (\n)
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return text;
}

/**
 * Detecta si una cadena de texto contiene marcas de tiempo LRC válidas
 */
export function isLrcContent(content: string): boolean {
  if (!content) return false;
  return /\[\d{1,2}:[0-5]?\d(?:\.\d{1,3})?\]/.test(content);
}

/**
 * Detecta si una cadena de texto contiene marcas Enhanced LRC palabra/sílaba (<mm:ss.xx>)
 */
export function isEnhancedLrcContent(content: string): boolean {
  if (!content) return false;
  return /<-?\d{1,2}:[0-5]?\d(?::[0-5]?\d)?(?:\.\d{1,3})?>/.test(content);
}

/**
 * Extrae tokens cronológicos de una línea Enhanced LRC (ej. "<00:16.35>No <00:16.72>soy")
 * devolviendo el texto plano limpio y la lista de tokens con tiempos ajustados.
 */
export function parseEnhancedLrcTokens(
  rawLyricText: string,
  offsetSeconds: number = 0
): { plainText: string; tokens: EnhancedLrcToken[]; hadNegative: boolean } {
  if (!rawLyricText) return { plainText: '', tokens: [], hadNegative: false };

  const matches = Array.from(rawLyricText.matchAll(ENHANCED_TIMESTAMP_REGEX));
  if (matches.length === 0) {
    return { plainText: rawLyricText.trim(), tokens: [], hadNegative: false };
  }

  const tokens: EnhancedLrcToken[] = [];
  const plainParts: string[] = [];
  let hadNegative = false;

  // Texto previo a la primera marca <...> si existiera
  const firstStart = matches[0].index ?? 0;
  if (firstStart > 0) {
    const prefix = rawLyricText.slice(0, firstStart).trim();
    if (prefix) plainParts.push(prefix);
  }

  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const rawTime = match[1];
    const { seconds, isNegative } = parseLrcTimeToSeconds(rawTime);
    if (isNegative || seconds < 0) hadNegative = true;

    const adjustedTime = Math.max(0, Math.round((seconds + offsetSeconds) * 100) / 100);
    const segmentStart = (match.index ?? 0) + match[0].length;
    const segmentEnd = i + 1 < matches.length ? (matches[i + 1].index ?? rawLyricText.length) : rawLyricText.length;
    const tokenText = rawLyricText.slice(segmentStart, segmentEnd).trim();

    if (tokenText) {
      plainParts.push(tokenText);
      tokens.push({
        time: adjustedTime,
        text: tokenText,
        rawTime
      });
    }
  }

  return {
    plainText: plainParts.join(' ').replace(/[ \t]{2,}/g, ' ').trim(),
    tokens,
    hadNegative
  };
}

/**
 * Parsea un contenido de texto completo en formato LRC (.lrc)
 * Soporta:
 * - BOM y saltos de línea CRLF/LF
 * - Metadatos [ar:], [ti:], [al:], [offset:], [by:], [length:]
 * - Múltiples marcas de tiempo por línea ([00:12.00][00:24.00] Texto)
 * - Tiempos negativos (ajustados a 0 con advertencia explicable)
 * - Tiempos desordenados (reordenados cronológicamente con validación)
 */
export function parseLrc(rawContent: string): ParsedLrc {
  const warnings: string[] = [];
  const metadata: LrcMetadata = {};
  const rawText = cleanRawText(rawContent);

  if (!rawText.trim()) {
    return {
      metadata,
      lines: [],
      hasTimestamps: false,
      warnings: ['El archivo de letra proporcionado está vacío.'],
      rawText: ''
    };
  }

  const rawLines = rawText.split('\n');
  const extractedLines: Array<{ time: number; text: string; rawTime: string; originalIndex: number }> = [];

  let hadNegativeTime = false;
  let offsetMs = 0;

  // Primer paso: extraer metadatos y pares de tiempo/texto
  for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex++) {
    const rawLine = rawLines[lineIndex].trim();
    if (!rawLine) continue;

    // Verificar si es una etiqueta de metadatos: [tag:valor]
    const metaMatch = rawLine.match(METADATA_REGEX);
    if (metaMatch) {
      const tag = metaMatch[1].toLowerCase();
      const val = metaMatch[2].trim();

      if (tag === 'ti') metadata.title = val;
      else if (tag === 'ar') metadata.artist = val;
      else if (tag === 'al') metadata.album = val;
      else if (tag === 'by') metadata.by = val;
      else if (tag === 're') metadata.re = val;
      else if (tag === 'length') metadata.length = val;
      else if (tag === 'offset') {
        const parsedOffset = parseInt(val, 10);
        if (!isNaN(parsedOffset)) {
          metadata.offset = parsedOffset;
          offsetMs = parsedOffset;
        } else {
          warnings.push(`Metadato offset no numérico ignorado: "${val}".`);
        }
      } else {
        metadata[tag] = val;
      }
      continue;
    }

    // Verificar si la línea contiene marcas de tiempo
    const timeMatches = Array.from(rawLine.matchAll(TIMESTAMP_REGEX));
    if (timeMatches.length === 0) {
      // Línea de texto sin marcas de tiempo (ej. cabeceras de sección o anotaciones)
      continue;
    }

    // El texto lírico es el resto de la línea tras quitar todas las marcas de tiempo
    const lyricText = rawLine.replace(TIMESTAMP_REGEX, '').trim();

    // Soportar múltiples marcas por línea:
    // ej. [00:10.50][00:20.50] Estribillo repetido
    for (const match of timeMatches) {
      const timeStr = match[1];
      const { seconds, isNegative } = parseLrcTimeToSeconds(timeStr);

      if (isNegative || seconds < 0) {
        hadNegativeTime = true;
      }

      extractedLines.push({
        time: seconds,
        text: lyricText,
        rawTime: timeStr,
        originalIndex: lineIndex
      });
    }
  }

  if (hadNegativeTime) {
    warnings.push('Se detectaron marcas de tiempo negativas en el archivo. Se ajustaron a 0.00s.');
  }

  // Aplicar offset si está definido (LRC spec: offset en ms)
  const offsetSeconds = offsetMs / 1000;
  if (offsetMs !== 0) {
    for (const line of extractedLines) {
      line.time = Math.max(0, line.time + offsetSeconds);
    }
  }

  // Verificar si las líneas estaban desordenadas cronológicamente
  let wasDisordered = false;
  for (let i = 1; i < extractedLines.length; i++) {
    if (extractedLines[i].time < extractedLines[i - 1].time) {
      wasDisordered = true;
      break;
    }
  }

  if (wasDisordered) {
    warnings.push('Las marcas de tiempo estaban desordenadas en el archivo y fueron reordenadas cronológicamente.');
  }

  // Ordenar de forma estable por tiempo ascendente
  extractedLines.sort((a, b) => {
    if (Math.abs(a.time - b.time) < 0.001) {
      return a.originalIndex - b.originalIndex;
    }
    return a.time - b.time;
  });

  // Asegurar que ningún tiempo sea negativo y crear los objetos SyncedLyricLine finales
  let hasEnhancedTimestamps = false;
  const lines: SyncedLyricLine[] = extractedLines.map((item, idx) => {
    const enhanced = parseEnhancedLrcTokens(item.text, offsetSeconds);
    if (enhanced.hadNegative) {
      hadNegativeTime = true;
    }
    const lineHasEnhanced = enhanced.tokens.length > 0;
    if (lineHasEnhanced) {
      hasEnhancedTimestamps = true;
    }
    return {
      id: `lrc-line-${idx}-${Math.round(Math.max(0, item.time) * 100)}`,
      time: Math.max(0, Math.round(item.time * 100) / 100),
      text: lineHasEnhanced ? enhanced.plainText : item.text,
      rawTime: item.rawTime,
      ...(lineHasEnhanced
        ? {
            tokens: enhanced.tokens,
            enhancedText: item.text
          }
        : {})
    };
  });

  const hasTimestamps = lines.length > 0;
  if (!hasTimestamps && rawLines.length > 0) {
    warnings.push('No se encontraron marcas de tiempo con formato [mm:ss.xx] en el texto.');
  }

  return {
    metadata,
    lines,
    hasTimestamps,
    hasEnhancedTimestamps,
    warnings,
    rawText
  };
}

/**
 * Serializa líneas sincronizadas y metadatos a formato estándar LRC (.lrc)
 * o Enhanced LRC (<mm:ss.xx>) cuando se indica `{ enhanced: true }`.
 */
export function serializeToLrc(
  lines: SyncedLyricLine[],
  metadata?: LrcMetadata,
  options?: { enhanced?: boolean }
): string {
  const output: string[] = [];
  const useEnhanced = options?.enhanced === true;

  if (metadata) {
    if (metadata.title) output.push(`[ti:${metadata.title}]`);
    if (metadata.artist) output.push(`[ar:${metadata.artist}]`);
    if (metadata.album) output.push(`[al:${metadata.album}]`);
    if (metadata.by) output.push(`[by:${metadata.by}]`);
    if (metadata.offset !== undefined && metadata.offset !== 0) output.push(`[offset:${metadata.offset}]`);
    if (metadata.length) output.push(`[length:${metadata.length}]`);
    if (metadata.re) output.push(`[re:${metadata.re}]`);

    // Añadir línea en blanco tras cabecera de metadatos si hay alguno
    if (output.length > 0) output.push('');
  }

  for (const line of lines) {
    const timestamp = `[${formatLrcTimestamp(line.time)}]`;
    let body = line.text;
    if (useEnhanced) {
      if (line.tokens && line.tokens.length > 0) {
        body = line.tokens
          .map((tok) => `<${formatLrcTimestamp(tok.time)}>${tok.text}`)
          .join(' ');
      } else if (line.enhancedText && isEnhancedLrcContent(line.enhancedText)) {
        body = line.enhancedText;
      }
    }
    output.push(`${timestamp} ${body}`.trimEnd());
  }

  return output.join('\n');
}

/**
 * Crea un Blob en formato LRC (o Enhanced LRC) listo para descarga
 */
export function createLrcBlob(
  lines: SyncedLyricLine[],
  metadata?: LrcMetadata,
  options?: { enhanced?: boolean }
): Blob {
  const lrcString = serializeToLrc(lines, metadata, options);
  return new Blob([lrcString], { type: 'text/plain;charset=utf-8' });
}

/**
 * Expresión regular para acordes entre corchetes:
 * Soporta cifrado anglosajón (C, Dm, G7, Bb/D, F#m7, Cadd9)
 * y cifrado tradicional en español (Do, Re, Mim, Sol7, Fa#m)
 * Ignora marcas de tiempo LRC como [00:12.30] y metadatos [ti:...]
 */
export const CHORD_BRACKET_REGEX =
  /\[\s*(?:(?:[A-G]|Do|Re|Mi|Fa|Sol|La|Si)[#b]?(?:maj|min|m|M|dim|aug|sus|add|b|#)?[0-9]*(?:[\+\-b#][0-9]+)?(?:\/(?:[A-G]|Do|Re|Mi|Fa|Sol|La|Si)[#b]?)?|N\.C\.)\s*\]/gi;

/**
 * Limpia los acordes entre corchetes de una letra o línea de texto.
 * Preserva el texto cantado y normaliza espacios en blanco innecesarios.
 * Si una línea solo contenía acordes (ej. "[Am]  [G]  [F]  [E7]"), se convierte en línea vacía.
 */
export function stripChordsFromText(text: string, options?: { cleanMarkdownHeaders?: boolean }): string {
  if (!text) return '';
  const lines = cleanRawText(text).split('\n');
  let inTabFence = false;
  let inChordProTab = false;

  const cleanedLines = lines.map(line => {
    const trimmed = line.trim();
    if (inTabFence) {
      if (trimmed.startsWith('```')) {
        inTabFence = false;
      }
      return line;
    }
    if (inChordProTab) {
      if (/^\{(?:end_of_tab|eot)\}$/i.test(trimmed)) {
        inChordProTab = false;
      }
      return line;
    }
    if (isFencedTabStartLine(trimmed) || isFencedRhythmOrPercussionStartLine(trimmed)) {
      inTabFence = true;
      return line;
    }
    if (/^\{(?:start_of_tab|sot)(?:\s*:.*)?\}$/i.test(trimmed)) {
      inChordProTab = true;
      return line;
    }
    if (isCompactTabLine(trimmed) || isCompactRhythmOrPercussionLine(trimmed)) {
      return line;
    }

    if (!trimmed) return '';

    // Si es cabecera markdown (## Intro, ## Estrofa 1)
    if (trimmed.startsWith('#')) {
      if (options?.cleanMarkdownHeaders) {
        return trimmed.replace(/^#+\s*/, '').trim();
      }
      return line;
    }

    // Preservar notas de interpretación (> nota o {c: ...}) al limpiar solo acordes
    if (parsePerformanceCueLine(trimmed)) {
      return line;
    }

    // Quitar acordes (preserva anotaciones [*nota])
    const stripped = line.replace(CHORD_BRACKET_REGEX, '');
    // Si la línea solo tenía acordes, devolver línea vacía
    if (!stripped.trim()) {
      return '';
    }

    // Normalizar espacios múltiples dentro de la línea preservando sangría inicial si la hay
    const leadingSpaces = stripped.match(/^\s*/)?.[0] || '';
    const compactText = stripped.trim().replace(/[ \t]{2,}/g, ' ');
    return `${leadingSpaces}${compactText}`;
  });

  return cleanedLines.join('\n');
}

/**
 * Limpia todas las marcas de tiempo LRC ([mm:ss.xx]) y etiquetas de metadatos ([ti:...], [ar:...]),
 * dejando la letra limpia en texto plano con saltos de línea y estructura intacta.
 */
export function stripLrcTimestamps(lrcContent: string): string {
  if (!lrcContent) return '';
  const text = cleanRawText(lrcContent);
  const lines = text.split('\n');
  const resultLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      // Preservar separación entre estrofas si la última no es vacía
      if (resultLines.length > 0 && resultLines[resultLines.length - 1] !== '') {
        resultLines.push('');
      }
      continue;
    }

    // Omitir etiquetas de metadatos [ti:...], [ar:...], [offset:...], etc.
    if (METADATA_REGEX.test(trimmed)) {
      continue;
    }

    // Quitar todas las marcas de tiempo [mm:ss.xx]
    let cleanLine = trimmed.replace(TIMESTAMP_REGEX, '');
    // Quitar marcas inline tipo <mm:ss.xx> si las hay
    cleanLine = cleanLine.replace(/<\-?\d{1,2}:[0-5]?\d(?::[0-5]?\d)?(?:\.\d{1,3})?>/g, '');
    cleanLine = cleanLine.trim().replace(/[ \t]{2,}/g, ' ');

    if (cleanLine) {
      resultLines.push(cleanLine);
    }
  }

  return resultLines.join('\n');
}

/**
 * Convierte letra con acordes a formato LRC sincronizado:
 * - Limpia los acordes de cada línea.
 * - Si existingLrc ya contiene marcas de tiempo, transfiere las marcas existentes a las líneas de letra limpias.
 * - Si no hay marcas existentes, genera marcas secuenciales iniciales ([00:00.00], [00:04.00], ...)
 *   para facilitar la posterior sincronización.
 */
export function copyLyricsToLrcFormat(
  lyrics: string,
  options?: {
    existingLrc?: string;
    title?: string;
    artist?: string;
    album?: string;
    intervalSeconds?: number;
  }
): string {
  const rawLines = cleanRawText(lyrics).split('\n');
  const rawLyricLines: string[] = [];
  let inTabFence = false;
  let inChordProTab = false;

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (inTabFence) {
      if (trimmed.startsWith('```')) {
        inTabFence = false;
      }
      continue;
    }
    if (inChordProTab) {
      if (/^\{(?:end_of_tab|eot)\}$/i.test(trimmed)) {
        inChordProTab = false;
      }
      continue;
    }
    if (isFencedTabStartLine(trimmed) || isFencedRhythmOrPercussionStartLine(trimmed)) {
      inTabFence = true;
      continue;
    }
    if (/^\{(?:start_of_tab|sot)(?:\s*:.*)?\}$/i.test(trimmed)) {
      inChordProTab = true;
      continue;
    }
    if (isCompactTabLine(trimmed) || isCompactRhythmOrPercussionLine(trimmed)) continue;

    // Omitir cabeceras markdown (## Intro, ## Estrofa 1, etc.) y notas de interpretación (> ...) ya que no son versos cantados
    if (trimmed.startsWith('#') || parsePerformanceCueLine(trimmed)) continue;

    // Quitar tabs inline, acordes y notas inline [*nota]
    const withoutTabs = stripInlineTabTokens(trimmed);
    const withoutChords = withoutTabs.replace(CHORD_BRACKET_REGEX, '');
    const stripped = stripInlinePerformanceCues(withoutChords).trim().replace(/[ \t]{2,}/g, ' ');
    if (stripped.length > 0) {
      rawLyricLines.push(stripped);
    }
  }

  if (rawLyricLines.length === 0) {
    return '';
  }

  // Verificar si existingLrc ya tenía marcas de tiempo útiles
  const existingParsed = options?.existingLrc ? parseLrc(options.existingLrc) : null;
  const existingTimes = existingParsed && existingParsed.lines.length > 0
    ? existingParsed.lines.map(l => l.time)
    : [];

  const interval = options?.intervalSeconds || 4;
  const outputLines: string[] = [];

  // Metadatos
  const title = options?.title || existingParsed?.metadata.title;
  const artist = options?.artist || existingParsed?.metadata.artist;
  const album = options?.album || existingParsed?.metadata.album;

  if (title) outputLines.push(`[ti:${title}]`);
  if (artist) outputLines.push(`[ar:${artist}]`);
  if (album) outputLines.push(`[al:${album}]`);
  if (outputLines.length > 0) outputLines.push('');

  let lastTime = 0;
  for (let i = 0; i < rawLyricLines.length; i++) {
    const lineText = rawLyricLines[i];
    let time: number;

    if (i < existingTimes.length) {
      time = existingTimes[i];
      lastTime = time;
    } else if (existingTimes.length > 0) {
      // Líneas adicionales tras las existentes
      lastTime += interval;
      time = lastTime;
    } else {
      // Sin marcas previas: generar marcas progresivas
      time = i * interval;
      lastTime = time;
    }

    outputLines.push(`[${formatLrcTimestamp(time)}] ${lineText}`);
  }

  return outputLines.join('\n');
}

/**
 * Convierte contenido LRC a formato de Letra (limpiando marcas de tiempo y metadatos).
 */
export function copyLrcToLyricsFormat(lrcContent: string): string {
  return stripLrcTimestamps(lrcContent);
}

