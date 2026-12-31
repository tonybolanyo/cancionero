import { resolveAppUrl } from '../../utils/appUrl';

export const FUNDAMENTOS_ROUTE_PREFIX = 'fundamentos';

export interface DocTocItem {
  id: string;
  text: string;
  depth: number;
}

export interface DocNavLink {
  slug: string;
  title: string;
  shortTitle: string;
}

export interface FundamentosDocSummary {
  slug: string;
  filename: string;
  order: number;
  chapterLabel: string;
  shortTitle: string;
  title: string;
  description: string;
  toc: DocTocItem[];
  wordCount: number;
  readingMinutes: number;
}

/**
 * Normalizes a markdown filename or slug to the canonical documentation slug.
 * `README.md` / `index.md` map to '' (root `/fundamentos/`).
 */
export function normalizeDocSlug(rawSlugOrFilename?: string | null): string {
  const cleaned = String(rawSlugOrFilename || '')
    .trim()
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+|\/+$/g, '')
    .replace(/^doc\/fundamentos\//i, '')
    .replace(/^fundamentos\//i, '');

  const withoutExt = cleaned.replace(/\.md$/i, '');
  if (!withoutExt || /^readme$/i.test(withoutExt) || /^index$/i.test(withoutExt)) {
    return '';
  }
  return withoutExt;
}

/**
 * Builds the application route path (respecting Vite BASE_URL) for a documentation slug.
 */
export function getDocRoutePath(slug?: string | null, baseUrl?: string, hash?: string): string {
  const normalizedSlug = normalizeDocSlug(slug);
  const relPath = normalizedSlug
    ? `${FUNDAMENTOS_ROUTE_PREFIX}/${encodeURIComponent(normalizedSlug)}/`
    : `${FUNDAMENTOS_ROUTE_PREFIX}/`;
  const fullPath = resolveAppUrl(relPath, baseUrl);
  if (!hash) return fullPath;
  const cleanHash = hash.startsWith('#') ? hash : `#${hash}`;
  return `${fullPath}${cleanHash}`;
}

/**
 * Deterministic ordering of files in doc/fundamentos/:
 * README.md first, numbered chapters (01-..08) in numeric order, glosario.md last.
 */
export function getDocOrderWeight(filenameOrSlug: string): number {
  const slug = normalizeDocSlug(filenameOrSlug);
  if (!slug) return 0;
  if (slug.toLowerCase() === 'glosario') return 10000;
  const numMatch = slug.match(/^(\d+)-/);
  if (numMatch) {
    return parseInt(numMatch[1], 10);
  }
  return 5000;
}

export function compareDocNames(a: string, b: string): number {
  const wa = getDocOrderWeight(a);
  const wb = getDocOrderWeight(b);
  if (wa !== wb) return wa - wb;
  return a.localeCompare(b, 'es');
}

/**
 * Derives a clean chapter badge label ("Índice", "Cap. 1", "Glosario", etc.)
 */
export function getDocChapterLabel(slug: string): string {
  const clean = normalizeDocSlug(slug);
  if (!clean) return 'Índice del Curso';
  if (clean.toLowerCase() === 'glosario') return 'Glosario';
  const match = clean.match(/^0*(\d+)-/);
  if (match) return `Capítulo ${match[1]}`;
  return 'Documento';
}

/**
 * Derives a compact sidebar title from the full H1 heading.
 */
export function getCompactDocTitle(slug: string, fullTitle: string): string {
  const cleanSlug = normalizeDocSlug(slug);
  if (!cleanSlug) return 'Introducción e Índice';
  if (cleanSlug.toLowerCase() === 'glosario') return 'Glosario Técnico (MIR/DSP)';
  return fullTitle
    .replace(/^Capítulo\s+\d+\s*:\s*/i, '')
    .trim();
}

/**
 * GitHub/Spanish-friendly heading slugifier (accent-insensitive, lowercase, hyphenated).
 */
export function slugifyHeading(rawText: string): string {
  const plain = String(rawText || '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\$([^$]*)\$/g, '$1')
    .replace(/[*_~[\]()]/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  return plain || 'seccion';
}

/**
 * Strips inline Markdown & LaTeX noise for clean plain-text meta descriptions and TOC labels.
 */
export function stripInlineMarkdown(raw: string): string {
  return String(raw || '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\$\$([\s\S]*?)\$\$/g, ' ')
    .replace(/\$([^$]+)\$/g, '$1')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/[*_~>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts title, clean SEO summary, headings TOC, and reading stats directly from the Markdown source.
 */
export function extractDocMetadata(markdown: string, filenameOrSlug: string): FundamentosDocSummary {
  const slug = normalizeDocSlug(filenameOrSlug);
  const filename = slug ? `${slug}.md` : 'README.md';
  const lines = String(markdown || '').split(/\r?\n/);

  let title = '';
  for (const line of lines) {
    const h1Match = line.match(/^#\s+(.+)$/);
    if (h1Match) {
      title = stripInlineMarkdown(h1Match[1]);
      break;
    }
  }
  if (!title) {
    title = slug ? slug.replace(/-/g, ' ') : 'Fundamentos de Análisis Musical Digital (MIR y DSP)';
  }

  // Find first clean paragraph for SEO meta description (skip headings, blockquotes, hr, code, tables)
  let description = '';
  let inFence = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed) continue;
    if (
      trimmed.startsWith('#') ||
      trimmed.startsWith('>') ||
      trimmed.startsWith('---') ||
      trimmed.startsWith('|') ||
      trimmed.startsWith('$$') ||
      trimmed.startsWith('![') ||
      /^\*\*Siguiente paso:/.test(trimmed)
    ) {
      continue;
    }
    const candidate = stripInlineMarkdown(trimmed);
    if (candidate.length >= 40) {
      description = candidate.length > 210 ? `${candidate.slice(0, 207).trimEnd()}...` : candidate;
      break;
    }
  }

  if (!description) {
    description = `${title}. Documentación técnica completa sobre algoritmos MIR y DSP del Cancionero.`;
  }

  // Extract headings (H2 & H3) with deduplicated anchor IDs
  const toc: DocTocItem[] = [];
  const usedIds = new Map<string, number>();
  inFence = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const hMatch = trimmed.match(/^(#{2,3})\s+(.+)$/);
    if (!hMatch) continue;
    const depth = hMatch[1].length;
    const text = stripInlineMarkdown(hMatch[2]);
    const baseId = slugifyHeading(text);
    const seen = usedIds.get(baseId) ?? 0;
    usedIds.set(baseId, seen + 1);
    const id = seen === 0 ? baseId : `${baseId}-${seen}`;
    toc.push({ id, text, depth });
  }

  const plainWords = stripInlineMarkdown(markdown)
    .split(/\s+/)
    .filter(Boolean).length;
  const readingMinutes = Math.max(2, Math.ceil(plainWords / 190));

  return {
    slug,
    filename,
    order: getDocOrderWeight(filename),
    chapterLabel: getDocChapterLabel(slug),
    shortTitle: getCompactDocTitle(slug, title),
    title,
    description,
    toc,
    wordCount: plainWords,
    readingMinutes
  };
}

export interface RewrittenDocHref {
  href: string;
  isExternal: boolean;
  isInternalDoc: boolean;
  slug?: string;
  hash?: string;
}

export function sanitizeExternalHref(rawHref: string): string | null {
  const trimmed = String(rawHref || '').trim();
  if (!trimmed) return null;
  const compact = trimmed.replace(/[\u0000-\u0020\u007F]+/g, '');
  if (!/^(https?:\/\/|mailto:)/i.test(compact)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function isSafeDocImageHref(rawHref: string): boolean {
  const trimmed = String(rawHref || '').trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return false;
  if (sanitizeExternalHref(trimmed) && !/^mailto:/i.test(trimmed)) {
    return true;
  }
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\') || trimmed.startsWith('\\')) return false;
  if (/^(\/|\.\/|\.\.\/)/.test(trimmed)) {
    return true;
  }
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
}

/**
 * Rewrites markdown `.md` relative links to clean HTML application routes while keeping
 * external URLs and intra-page `#anchor` links intact, rejecting unsafe URI schemes.
 */
export function rewriteDocHref(rawHref: string, baseUrl?: string): RewrittenDocHref {
  const trimmed = String(rawHref || '').trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { href: '#', isExternal: false, isInternalDoc: false };
  }

  const safeExternal = sanitizeExternalHref(trimmed);
  if (safeExternal) {
    return { href: safeExternal, isExternal: true, isInternalDoc: false };
  }

  if (trimmed.startsWith('#')) {
    return { href: trimmed, isExternal: false, isInternalDoc: false, hash: trimmed };
  }

  // Reject protocol-relative URLs (//evil.com, /\evil.com) or unknown/dangerous URI schemes (javascript:, vbscript:, data:, etc.)
  const beforeDelimiter = trimmed.split(/[/?#]/, 1)[0] || '';
  if (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/\\') ||
    trimmed.startsWith('\\') ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(beforeDelimiter)
  ) {
    return { href: '#', isExternal: false, isInternalDoc: false };
  }

  const [pathPart, hashPart] = trimmed.split('#');
  const cleanFile = pathPart
    .replace(/^(\.\/)+/, '')
    .replace(/^doc\/fundamentos\//i, '')
    .replace(/^\/+/, '');

  if (/\.md$/i.test(cleanFile) || /^fundamentos(\/|$)/i.test(cleanFile)) {
    const targetSlug = normalizeDocSlug(cleanFile);
    const hash = hashPart ? `#${hashPart}` : undefined;
    return {
      href: getDocRoutePath(targetSlug, baseUrl, hash),
      isExternal: false,
      isInternalDoc: true,
      slug: targetSlug,
      hash
    };
  }

  return { href: trimmed, isExternal: false, isInternalDoc: false };
}

/**
 * Normalizes Mermaid source (CRLF -> LF, trimmed).
 * Keep in exact sync with `scripts/lib/mermaidHash.mjs`.
 */
export function normalizeMermaidCode(code: string): string {
  return String(code ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
}

/**
 * Deterministic 12-hex-char hash (browser + Node compatible) matching build-time diagram assets.
 * Keep in exact sync with `scripts/lib/mermaidHash.mjs`.
 */
export function hashMermaidCode(code: string): string {
  const input = normalizeMermaidCode(code);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, 12);
}

