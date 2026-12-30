import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Marked } from 'marked';
import katex from 'katex';
import { hashMermaidCode } from './mermaidHash.mjs';

const __docsDirname = path.dirname(fileURLToPath(import.meta.url));
const defaultManifestPath = path.resolve(__docsDirname, '../../src/lib/docs/mermaidManifest.json');
const DIAGRAM_SIZES_ATTR =
  '(max-width: 640px) calc(100vw - 3rem), (max-width: 1024px) calc(100vw - 5rem), (max-width: 1280px) calc(100vw - 24rem), 840px';

function loadMermaidManifest(manifestPath = defaultManifestPath) {
  try {
    if (!fs.existsSync(manifestPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    return parsed?.diagrams && typeof parsed.diagrams === 'object' ? parsed.diagrams : {};
  } catch {
    return {};
  }
}

function joinStaticBaseUrl(basePath, relPath) {
  const normalizedBase = String(basePath || '').replace(/\/+$/, '');
  const cleanRel = String(relPath || '').replace(/^\/+/, '');
  return normalizedBase ? `${normalizedBase}/${cleanRel}` : `/${cleanRel}`;
}

function renderStaticMermaidFigure(code, basePath, manifestMap, collectedDiagrams) {
  const hash = hashMermaidCode(code);
  const entry = manifestMap[hash];
  if (!entry || !entry.themes?.light || !entry.themes?.dark) {
    return `<figure class="doc-mermaid-figure"><pre class="mermaid">${escapeHtml(code)}</pre></figure>\n`;
  }

  if (Array.isArray(collectedDiagrams)) {
    collectedDiagrams.push(entry);
  }

  const buildPicture = (theme) => {
    const assets = entry.themes[theme];
    const webpSrcSet = entry.widths
      .filter((w) => Boolean(assets.webp[String(w)]))
      .map((w) => `${joinStaticBaseUrl(basePath, assets.webp[String(w)])} ${w}w`)
      .join(', ');
    const pngSrcSet = entry.widths
      .filter((w) => Boolean(assets.png[String(w)]))
      .map((w) => `${joinStaticBaseUrl(basePath, assets.png[String(w)])} ${w}w`)
      .join(', ');
    const defaultWidth = entry.widths.includes(800) ? 800 : entry.widths[0];
    const fallbackSrc = joinStaticBaseUrl(basePath, assets.png[String(defaultWidth)] || assets.svg);
    const isPrimary = theme === 'light';
    const ariaAttr = isPrimary ? '' : ' aria-hidden="true"';
    const imgAlt = isPrimary ? escapeHtml(entry.alt) : '';
    const roleAttr = isPrimary ? '' : ' role="presentation"';

    return (
      `<picture class="doc-mermaid-picture doc-mermaid-picture--${theme}"${ariaAttr}>` +
        (webpSrcSet ? `<source type="image/webp" srcset="${escapeHtml(webpSrcSet)}" sizes="${escapeHtml(DIAGRAM_SIZES_ATTR)}" />` : '') +
        (pngSrcSet ? `<source type="image/png" srcset="${escapeHtml(pngSrcSet)}" sizes="${escapeHtml(DIAGRAM_SIZES_ATTR)}" />` : '') +
        `<img src="${escapeHtml(fallbackSrc)}"` +
        (pngSrcSet ? ` srcset="${escapeHtml(pngSrcSet)}" sizes="${escapeHtml(DIAGRAM_SIZES_ATTR)}"` : '') +
        ` alt="${imgAlt}"${roleAttr} width="${entry.width}" height="${entry.height}" loading="lazy" decoding="async" />` +
      `</picture>`
    );
  };

  const lightSvgUrl = joinStaticBaseUrl(basePath, entry.themes.light.svg);
  const darkSvgUrl = joinStaticBaseUrl(basePath, entry.themes.dark.svg);

  return (
    `<figure class="doc-mermaid-figure" data-diagram-id="${escapeHtml(entry.id)}">` +
      buildPicture('light') +
      buildPicture('dark') +
      `<figcaption class="doc-mermaid-caption">` +
        `<span class="doc-mermaid-title">${escapeHtml(entry.title)}</span>` +
        `<span class="doc-mermaid-actions">` +
          `<a class="doc-mermaid-svg-link doc-mermaid-svg-link--light" href="${escapeHtml(lightSvgUrl)}" target="_blank" rel="noopener noreferrer">Ver SVG</a>` +
          `<a class="doc-mermaid-svg-link doc-mermaid-svg-link--dark" href="${escapeHtml(darkSvgUrl)}" target="_blank" rel="noopener noreferrer">Ver SVG</a>` +
        `</span>` +
      `</figcaption>` +
      `<details class="doc-mermaid-source">` +
        `<summary>Ver código fuente Mermaid</summary>` +
        `<pre><code>${escapeHtml(code)}</code></pre>` +
      `</details>` +
    `</figure>\n`
  );
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeDocSlug(rawSlugOrFilename) {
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

export function getDocOrderWeight(filenameOrSlug) {
  const slug = normalizeDocSlug(filenameOrSlug);
  if (!slug) return 0;
  if (slug.toLowerCase() === 'glosario') return 10000;
  const numMatch = slug.match(/^(\d+)-/);
  if (numMatch) {
    return parseInt(numMatch[1], 10);
  }
  return 5000;
}

export function compareDocNames(a, b) {
  const wa = getDocOrderWeight(a);
  const wb = getDocOrderWeight(b);
  if (wa !== wb) return wa - wb;
  return a.localeCompare(b, 'es');
}

export function slugifyHeading(rawText) {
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

export function stripInlineMarkdown(raw) {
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

export function getDocChapterLabel(slug) {
  const clean = normalizeDocSlug(slug);
  if (!clean) return 'Índice del Curso';
  if (clean.toLowerCase() === 'glosario') return 'Glosario';
  const match = clean.match(/^0*(\d+)-/);
  if (match) return `Capítulo ${match[1]}`;
  return 'Documento';
}

export function getCompactDocTitle(slug, fullTitle) {
  const clean = normalizeDocSlug(slug);
  if (!clean) return 'Introducción e Índice';
  if (clean.toLowerCase() === 'glosario') return 'Glosario Técnico (MIR/DSP)';
  return fullTitle.replace(/^Capítulo\s+\d+\s*:\s*/i, '').trim();
}

export function buildDocHref(slug, basePath = '/cancionero', hash = '') {
  const normalizedBase = String(basePath || '').replace(/\/+$/, '');
  const cleanSlug = normalizeDocSlug(slug);
  const pathPart = cleanSlug
    ? `${normalizedBase}/fundamentos/${encodeURIComponent(cleanSlug)}/`
    : `${normalizedBase}/fundamentos/`;
  const normalizedPath = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
  if (!hash) return normalizedPath;
  return `${normalizedPath}${hash.startsWith('#') ? hash : `#${hash}`}`;
}

function sanitizeExternalHref(rawHref) {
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

function isSafeStaticDocImageHref(rawHref) {
  const trimmed = String(rawHref || '').trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return false;
  if (sanitizeExternalHref(trimmed) && !/^mailto:/i.test(trimmed)) {
    return true;
  }
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith('//')) return false;
  if (/^(\/|\.\/|\.\.\/)/.test(trimmed)) {
    return true;
  }
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
}

function rewriteStaticDocHref(rawHref, basePath) {
  const trimmed = String(rawHref || '').trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { href: '#', isExternal: false };
  }
  const safeExternal = sanitizeExternalHref(trimmed);
  if (safeExternal) {
    return { href: safeExternal, isExternal: true };
  }
  if (trimmed.startsWith('#')) {
    return { href: trimmed, isExternal: false };
  }

  const beforeDelimiter = trimmed.split(/[/?#]/, 1)[0] || '';
  if (trimmed.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(beforeDelimiter)) {
    return { href: '#', isExternal: false };
  }

  const [pathPart, hashPart] = trimmed.split('#');
  const cleanFile = pathPart
    .replace(/^(\.\/)+/, '')
    .replace(/^doc\/fundamentos\//i, '')
    .replace(/^\/+/, '');

  if (/\.md$/i.test(cleanFile) || /^fundamentos(\/|$)/i.test(cleanFile)) {
    const slug = normalizeDocSlug(cleanFile);
    const hash = hashPart ? `#${hashPart}` : '';
    return {
      href: buildDocHref(slug, basePath, hash),
      isExternal: false
    };
  }

  return { href: trimmed, isExternal: false };
}

function renderLatex(tex, displayMode) {
  try {
    return katex.renderToString(String(tex || '').trim(), {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      output: 'htmlAndMathml'
    });
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

export function renderMarkdownStaticHtml(
  markdown,
  { basePath = '/cancionero', omitFirstH1 = true, manifestMap, collectedDiagrams } = {}
) {
  const usedIds = new Map();
  let skippedFirstH1 = false;
  const activeManifest = manifestMap || loadMermaidManifest();

  const instance = new Marked({ gfm: true, breaks: false });
  instance.use({
    extensions: [
      {
        name: 'mathBlock',
        level: 'block',
        start(src) {
          return src.indexOf('$$');
        },
        tokenizer(src) {
          const match = /^ {0,3}\$\$([\s\S]+?)\$\$(?:\s*(?:\r?\n|$))/.exec(src);
          if (!match) return undefined;
          return {
            type: 'mathBlock',
            raw: match[0],
            text: match[1].trim()
          };
        },
        renderer(token) {
          return `<div class="doc-math-block">${renderLatex(token.text, true)}</div>\n`;
        }
      },
      {
        name: 'mathInline',
        level: 'inline',
        start(src) {
          return src.indexOf('$');
        },
        tokenizer(src) {
          const match = /^\$(?!\$|\s)((?:\\.|[^$\r\n])+?)(?<!\s)\$/.exec(src);
          if (!match) return undefined;
          return {
            type: 'mathInline',
            raw: match[0],
            text: match[1]
          };
        },
        renderer(token) {
          return `<span class="doc-math-inline">${renderLatex(token.text, false)}</span>`;
        }
      }
    ],
    renderer: {
      html({ text }) {
        return String(text ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
      },
      image({ href, title, text }) {
        const cleanHref = String(href || '').trim();
        if (!isSafeStaticDocImageHref(cleanHref)) {
          return `<span class="doc-blocked-image">${escapeHtml(text || '')}</span>`;
        }
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
        return `<img src="${escapeHtml(cleanHref)}" alt="${escapeHtml(text || '')}"${titleAttr} loading="lazy" decoding="async" />`;
      },
      heading({ tokens, depth }) {
        const innerHtml = this.parser.parseInline(tokens);
        if (omitFirstH1 && depth === 1 && !skippedFirstH1) {
          skippedFirstH1 = true;
          return '';
        }
        const plainText = stripInlineMarkdown(
          tokens.map((t) => ('raw' in t ? String(t.raw) : '')).join('')
        );
        const baseId = slugifyHeading(plainText);
        const seen = usedIds.get(baseId) ?? 0;
        usedIds.set(baseId, seen + 1);
        const id = seen === 0 ? baseId : `${baseId}-${seen}`;
        return `<h${depth} id="${escapeHtml(id)}">${innerHtml}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        const innerHtml = this.parser.parseInline(tokens);
        const rewritten = rewriteStaticDocHref(href || '', basePath);
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
        if (rewritten.isExternal) {
          return `<a href="${escapeHtml(rewritten.href)}"${titleAttr} target="_blank" rel="noopener noreferrer">${innerHtml}</a>`;
        }
        return `<a href="${escapeHtml(rewritten.href)}"${titleAttr}>${innerHtml}</a>`;
      },
      code({ text, lang }) {
        const normalizedLang = (lang || '').trim().toLowerCase();
        if (normalizedLang === 'mermaid') {
          return renderStaticMermaidFigure(text, basePath, activeManifest, collectedDiagrams);
        }
        return `<pre><code>${escapeHtml(text)}</code></pre>\n`;
      },
      table(token) {
        const resolveAlign = (rawAlign) =>
          rawAlign === 'left' || rawAlign === 'center' || rawAlign === 'right'
            ? ` style="text-align:${rawAlign}"`
            : '';
        const headerCells = token.header
          .map((cell, idx) => {
            const align = resolveAlign(token.align[idx]);
            return `<th${align}>${this.parser.parseInline(cell.tokens)}</th>`;
          })
          .join('');
        const bodyRows = token.rows
          .map((row) => {
            const cells = row
              .map((cell, idx) => {
                const align = resolveAlign(token.align[idx]);
                return `<td${align}>${this.parser.parseInline(cell.tokens)}</td>`;
              })
              .join('');
            return `<tr>${cells}</tr>`;
          })
          .join('\n');
        return `<table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table>\n`;
      }
    }
  });

  const rendered = instance.parse(markdown);
  return typeof rendered === 'string' ? rendered : '';
}

function extractSummaryAndTitle(markdown, slug) {
  const lines = String(markdown || '').split(/\r?\n/);
  let title = '';
  for (const line of lines) {
    const m = line.match(/^#\s+(.+)$/);
    if (m) {
      title = stripInlineMarkdown(m[1]);
      break;
    }
  }
  if (!title) {
    title = slug ? slug.replace(/-/g, ' ') : 'Curso de Fundamentos MIR y DSP';
  }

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
    const clean = stripInlineMarkdown(trimmed);
    if (clean.length >= 40) {
      description = clean.length > 210 ? `${clean.slice(0, 207).trimEnd()}...` : clean;
      break;
    }
  }

  if (!description) {
    description = `${title}. Documentación técnica completa sobre análisis musical digital (MIR y DSP).`;
  }

  return { title, description };
}

/**
 * Reads all Markdown files directly from doc/fundamentos/ (single source of truth).
 */
export function loadFundamentosDocs({ projectRoot, siteUrl = 'https://tonygb.com/cancionero', basePath = '/cancionero' }) {
  const docsDir = path.join(projectRoot, 'doc', 'fundamentos');
  if (!fs.existsSync(docsDir)) {
    return [];
  }

  const manifestMap = loadMermaidManifest();
  const normalizedSiteUrl = String(siteUrl).replace(/\/+$/, '');
  const filenames = fs
    .readdirSync(docsDir)
    .filter((f) => f.toLowerCase().endsWith('.md'))
    .sort(compareDocNames);

  return filenames.map((filename) => {
    const fullPath = path.join(docsDir, filename);
    const markdown = fs.readFileSync(fullPath, 'utf-8');
    const stat = fs.statSync(fullPath);
    const slug = normalizeDocSlug(filename);
    const relDir = slug ? `fundamentos/${slug}` : 'fundamentos';
    const canonicalUrl = slug
      ? `${normalizedSiteUrl}/fundamentos/${encodeURIComponent(slug)}/`
      : `${normalizedSiteUrl}/fundamentos/`;
    const { title, description } = extractSummaryAndTitle(markdown, slug);
    const chapterLabel = getDocChapterLabel(slug);
    const shortTitle = getCompactDocTitle(slug, title);
    const diagrams = [];
    const bodyHtml = renderMarkdownStaticHtml(markdown, {
      basePath,
      omitFirstH1: true,
      manifestMap,
      collectedDiagrams: diagrams
    });

    return {
      slug,
      relDir,
      filename,
      canonicalUrl,
      hrefPath: buildDocHref(slug, basePath),
      title,
      shortTitle,
      chapterLabel,
      description,
      lastmod: stat.mtime.toISOString().split('T')[0],
      bodyHtml,
      diagrams
    };
  });
}
