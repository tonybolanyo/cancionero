import { Song } from '../types/song';

export const LEGACY_TIMESTAMP_ID_REGEX = /^cancion-\d+$/;

export const LEGACY_RENAMED_SONG_ID_MAP: Record<string, string> = {
  'cancion-1793618828515': 'el-enanito-impotente',
  'cancion-1795344608590': 'sonrisa-de-alquiler',
  'cancion-1795367898820': 'derrotado',
  'cancion-1795526575419': 'companera',
  'cancion-1795526732047': 'corazon-cobarde-cover',
  'cancion-1795532253670': 'deja-de-quejarte',
  'cancion-1795532368380': 'derecho-a-olvidar',
  'cancion-1795532434151': 'el-capitan-esta-triste-acustica',
  'cancion-1795532495131': 'en-el-fondo-del-dia',
  'cancion-1795532563124': 'expectativas-de-papel',
  'cancion-1795532646597': 'malismo-de-temporada',
  'cancion-1795532706138': 'mapas-de-papel',
  'cancion-1795912449983': 'que-no-deja-de-cantar',
  'cancion-1796143909806': 'la-nina-de-los-libros',
  'cancion-1796151630876': 'vasos-y-risas',
  'cancion-1796159132039': 'erase-una-vez-el-manana',
  'cancion-1796639213801': 'fulgencio-sabe-lo-que-has-hecho',
  'cancion-1796639830161': 'es-contigo-la-vida',
  'cancion-1796639901496': 'inexplicable',
  'cancion-1796639944634': 'a-destiempo',
  'cancion-1796640009230': 'cerveza-y-diablo-del-sur',
  'cancion-1796640067122': 'el-capitan-esta-triste',
  'cancion-1796640117654': 'entre-ramas-y-cielo',
  'cancion-1796640184606': 'la-suerte-a-su-modo',
  'cancion-1796640243134': 'mantra-del-cambio',
  'cancion-1796640297951': 'no-jose-luis',
  'cancion-1796640359437': 'rock-y-luna',
  'cancion-1796640409213': 'silencio-de-enero',
  'cancion-1796640452468': 'subterraneo',
  'cancion-1796640509635': 'tolerancia-a-la-lucidez',
  'cancion-1796741147805': 'calcetines-rebeldes',
  'cancion-1796741235904': 'el-hada-de-las-chuches',
  'cancion-1796741284517': 'empanao',
  'cancion-1796741323116': 'la-daily-de-las-nueve',
  'cancion-1796741367487': 'las-gafas-nuevas',
  'cancion-1796741402685': 'el-rey-del-hogar',
  'cancion-1796741432533': 'un-ganglio-en-galia',
  'cancion-1796742045019': 'andar-sencillo',
  'cancion-1796742120870': 'aprender-a-volar',
  'cancion-1796742216869': 'aprendiz-y-maestro',
  'cancion-1796742517407': 'caperucita-y-el-uber-rojo',
  'cancion-1796742557641': 'carmen',
  'cancion-1796742594931': 'celuloide',
  'cancion-1796742649761': 'corazon-cobarde',
  'cancion-1796742708452': 'de-hermanos-y-cuentos',
  'cancion-1796742760750': 'domingo',
  'cancion-1796742805972': 'el-apagon'
};

/**
 * Converts a song title into a URL- and GitHub-safe lowercase ASCII slug.
 * Strips diacritics (e.g., á -> a, ñ -> n) and collapses non-alphanumeric separators to "-".
 */
export function slugifySongTitle(
  title: string | null | undefined,
  maxLength: number = 120
): string {
  if (!title || typeof title !== 'string') return '';
  const raw = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!raw) return '';
  if (raw.length <= maxLength) return raw;
  return raw.slice(0, maxLength).replace(/-+$/g, '');
}

/**
 * Sanitizes a user-edited custom slug or filename (supports "-" and "_" for manual file renaming).
 */
export function sanitizeCustomSongSlug(
  input: string | null | undefined,
  maxLength: number = 120
): string {
  if (!input || typeof input !== 'string') return '';
  const raw = input
    .trim()
    .replace(/\.md$/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!raw) return '';
  if (raw.length <= maxLength) return raw;
  return raw.slice(0, maxLength).replace(/^-+|-+$/g, '');
}

/**
 * Normalizes a song title for duplicate-title comparison (case-, whitespace-, and diacritic-insensitive).
 */
export function normalizeSongTitleKey(title: string | null | undefined): string {
  if (!title || typeof title !== 'string') return '';
  return title
    .trim()
    .replace(/\s+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Finds an existing song that collides with the candidate title (by normalized title or resulting slug).
 */
export function findDuplicateSongByTitle(
  title: string | null | undefined,
  existingSongs: Song[],
  excludeSongId?: string
): Song | undefined {
  if (!title || typeof title !== 'string') return undefined;
  const trimmed = title.trim();
  if (!trimmed) return undefined;

  const targetKey = normalizeSongTitleKey(trimmed);
  const targetSlug = slugifySongTitle(trimmed);

  const exactTitleMatch = existingSongs.find((s) => {
    if (excludeSongId && s.id === excludeSongId) return false;
    return normalizeSongTitleKey(s.title) === targetKey;
  });
  if (exactTitleMatch) return exactTitleMatch;

  if (!targetSlug) return undefined;

  return existingSongs.find((s) => {
    if (excludeSongId && s.id === excludeSongId) return false;
    return s.id === targetSlug || slugifySongTitle(s.title) === targetSlug;
  });
}

/**
 * Derives a unique slug for a song title against existing song IDs (e.g., "mi-cancion", "mi-cancion-2").
 */
export function buildUniqueSlugForSong(
  title: string | null | undefined,
  existingSongs: Pick<Song, 'id'>[],
  excludeSongId?: string,
  fallbackSlug: string = 'nueva-cancion'
): string {
  const base = slugifySongTitle(title) || fallbackSlug;
  const usedIds = new Set(
    existingSongs
      .filter((s) => !excludeSongId || s.id !== excludeSongId)
      .map((s) => s.id)
  );

  if (!usedIds.has(base)) {
    return base;
  }

  let counter = 2;
  while (counter < 10000) {
    const suffix = `-${counter}`;
    const trimmedBase = base.slice(0, Math.max(1, 120 - suffix.length)).replace(/-+$/g, '');
    const candidate = `${trimmedBase}${suffix}`;
    if (!usedIds.has(candidate)) {
      return candidate;
    }
    counter += 1;
  }

  return `${base.slice(0, 100)}-${Date.now()}`;
}

export interface DiscriminatedSongIdentity {
  title: string;
  slug: string;
  discriminatorNumber: number;
}

/**
 * Generates a discriminated song title (e.g., "Mi Canción (2)") and matching unique slug ("mi-cancion-2")
 * that does not collide with any existing song title or ID.
 */
export function buildDiscriminatedSongTitleAndSlug(
  title: string,
  existingSongs: Song[],
  excludeSongId?: string
): DiscriminatedSongIdentity {
  const cleaned = title.trim().replace(/\s+/g, ' ') || 'Nueva Canción';
  const suffixMatch = cleaned.match(/^(.*?)\s*\((\d+)\)$/);
  const baseTitle = suffixMatch && suffixMatch[1].trim() ? suffixMatch[1].trim() : cleaned;
  let counter = suffixMatch ? Math.max(2, Number(suffixMatch[2]) + 1) : 2;

  const usedIds = new Set(
    existingSongs
      .filter((s) => !excludeSongId || s.id !== excludeSongId)
      .map((s) => s.id)
  );

  while (counter < 10000) {
    const candidateTitle = `${baseTitle} (${counter})`;
    const candidateSlug = slugifySongTitle(candidateTitle) || `nueva-cancion-${counter}`;
    const hasTitleCollision = Boolean(
      findDuplicateSongByTitle(candidateTitle, existingSongs, excludeSongId)
    );

    if (!hasTitleCollision && !usedIds.has(candidateSlug)) {
      return {
        title: candidateTitle,
        slug: candidateSlug,
        discriminatorNumber: counter
      };
    }

    counter += 1;
  }

  const fallbackTitle = `${baseTitle} (${Date.now()})`;
  return {
    title: fallbackTitle,
    slug: buildUniqueSlugForSong(fallbackTitle, existingSongs, excludeSongId),
    discriminatorNumber: counter
  };
}

/**
 * Returns the canonical .md filename for a song, always using title slug format if a legacy timestamp ID is present.
 */
export function getSongMdFilename(song: Pick<Song, 'id' | 'title'>): string {
  if (LEGACY_TIMESTAMP_ID_REGEX.test(song.id)) {
    const slug = slugifySongTitle(song.title);
    if (slug) return `${slug}.md`;
  }
  return `${song.id}.md`;
}
