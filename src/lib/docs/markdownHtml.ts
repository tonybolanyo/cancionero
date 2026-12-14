import { Marked, type Tokens } from 'marked';
import katex from 'katex';
import {
  isSafeDocImageHref,
  rewriteDocHref,
  slugifyHeading,
  stripInlineMarkdown
} from './fundamentosMeta';

function escapeHtmlAttr(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlBody(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderLatex(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      output: 'htmlAndMathml'
    });
  } catch {
    return `<code class="doc-math-fallback">${escapeHtmlBody(tex)}</code>`;
  }
}

export interface RenderMarkdownOptions {
  baseUrl?: string;
  omitFirstH1?: boolean;
}

/**
 * Renders GFM Markdown + LaTeX ($...$ / $$...$$) + Mermaid blocks + rewritten internal `.md` links
 * to clean semantic HTML. Safe for both React SPA rendering and static HTML generation.
 */
export function renderFundamentosMarkdownToHtml(
  markdown: string,
  options: RenderMarkdownOptions = {}
): string {
  const { baseUrl, omitFirstH1 = true } = options;
  const usedHeadingIds = new Map<string, number>();
  let skippedFirstH1 = false;

  const instance = new Marked({
    gfm: true,
    breaks: false
  });

  instance.use({
    extensions: [
      {
        name: 'mathBlock',
        level: 'block',
        start(src: string) {
          return src.indexOf('$$');
        },
        tokenizer(src: string) {
          const match = /^ {0,3}\$\$([\s\S]+?)\$\$(?:\s*(?:\r?\n|$))/.exec(src);
          if (!match) return undefined;
          return {
            type: 'mathBlock',
            raw: match[0],
            text: match[1].trim()
          };
        },
        renderer(token) {
          const tex = String((token as unknown as { text?: string }).text || '');
          return `<div class="doc-math-block">${renderLatex(tex, true)}</div>\n`;
        }
      },
      {
        name: 'mathInline',
        level: 'inline',
        start(src: string) {
          return src.indexOf('$');
        },
        tokenizer(src: string) {
          const match = /^\$(?!\$|\s)((?:\\.|[^$\r\n])+?)(?<!\s)\$/.exec(src);
          if (!match) return undefined;
          return {
            type: 'mathInline',
            raw: match[0],
            text: match[1]
          };
        },
        renderer(token) {
          const tex = String((token as unknown as { text?: string }).text || '');
          return `<span class="doc-math-inline">${renderLatex(tex, false)}</span>`;
        }
      }
    ],
    renderer: {
      html({ text }: Tokens.HTML | Tokens.Tag) {
        return escapeHtmlBody(text);
      },
      image({ href, title, text }: Tokens.Image) {
        const cleanHref = String(href || '').trim();
        if (!isSafeDocImageHref(cleanHref)) {
          return `<span class="doc-blocked-image">${escapeHtmlBody(text || '')}</span>`;
        }
        const titleAttr = title ? ` title="${escapeHtmlAttr(title)}"` : '';
        return `<img src="${escapeHtmlAttr(cleanHref)}" alt="${escapeHtmlAttr(text || '')}"${titleAttr} loading="lazy" decoding="async" />`;
      },
      heading({ tokens, depth }: Tokens.Heading) {
        const innerHtml = this.parser.parseInline(tokens);
        if (omitFirstH1 && depth === 1 && !skippedFirstH1) {
          skippedFirstH1 = true;
          return '';
        }

        const plainText = stripInlineMarkdown(
          tokens.map((t) => ('raw' in t ? String(t.raw) : '')).join('')
        );
        const baseId = slugifyHeading(plainText);
        const seen = usedHeadingIds.get(baseId) ?? 0;
        usedHeadingIds.set(baseId, seen + 1);
        const id = seen === 0 ? baseId : `${baseId}-${seen}`;

        return `<h${depth} id="${escapeHtmlAttr(id)}"><a class="doc-heading-anchor" href="#${escapeHtmlAttr(id)}" aria-label="Enlace directo a sección">#</a>${innerHtml}</h${depth}>\n`;
      },
      link({ href, title, tokens }: Tokens.Link) {
        const innerHtml = this.parser.parseInline(tokens);
        const rewritten = rewriteDocHref(href || '', baseUrl);
        const titleAttr = title ? ` title="${escapeHtmlAttr(title)}"` : '';

        if (rewritten.isExternal) {
          return `<a href="${escapeHtmlAttr(rewritten.href)}"${titleAttr} target="_blank" rel="noopener noreferrer" class="doc-external-link">${innerHtml}</a>`;
        }

        if (rewritten.isInternalDoc) {
          const slugAttr = ` data-doc-slug="${escapeHtmlAttr(rewritten.slug ?? '')}"`;
          const hashAttr = rewritten.hash ? ` data-doc-hash="${escapeHtmlAttr(rewritten.hash)}"` : '';
          return `<a href="${escapeHtmlAttr(rewritten.href)}"${slugAttr}${hashAttr}${titleAttr} class="doc-internal-link">${innerHtml}</a>`;
        }

        return `<a href="${escapeHtmlAttr(rewritten.href)}"${titleAttr}>${innerHtml}</a>`;
      },
      code({ text, lang }: Tokens.Code) {
        const normalizedLang = (lang || '').trim().toLowerCase();
        if (normalizedLang === 'mermaid') {
          return `<figure class="doc-mermaid-figure"><pre class="mermaid">${escapeHtmlBody(text)}</pre></figure>\n`;
        }
        const langClass = normalizedLang ? `language-${escapeHtmlAttr(normalizedLang)}` : 'language-plaintext';
        const langBadge = normalizedLang
          ? `<span class="doc-code-lang">${escapeHtmlBody(normalizedLang)}</span>`
          : '';
        return `<div class="doc-code-wrap">${langBadge}<pre class="doc-code-block"><code class="${langClass}">${escapeHtmlBody(text)}</code></pre></div>\n`;
      },
      table(token: Tokens.Table) {
        const resolveAlign = (rawAlign: 'left' | 'center' | 'right' | null | undefined) => {
          return rawAlign === 'left' || rawAlign === 'center' || rawAlign === 'right'
            ? ` style="text-align:${rawAlign}"`
            : '';
        };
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

        return `<div class="doc-table-wrap"><table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table></div>\n`;
      }
    }
  });

  const parsed = instance.parse(markdown);
  return typeof parsed === 'string' ? parsed : '';
}
