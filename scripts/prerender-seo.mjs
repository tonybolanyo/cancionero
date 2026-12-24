#!/usr/bin/env node
/**
 * Static HTML Pre-rendering for Clean URLs (SEO + GitHub Pages HTTP 200)
 * Reads dist/index.html, catalog.json, and albums.json to generate pre-rendered
 * HTML pages for published songs, albums, and static views under dist/.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadFundamentosDocs } from './lib/fundamentosDocs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');
const templatePath = path.join(distDir, 'index.html');
const catalogPath = path.join(projectRoot, 'catalog.json');
const albumsPath = path.join(projectRoot, 'albums.json');

const configPath = path.join(projectRoot, 'cancionero.config.json');
const siteConfig = fs.existsSync(configPath)
  ? JSON.parse(fs.readFileSync(configPath, 'utf-8'))
  : {};
const fallbackUrl = `https://${process.env.DOMAIN || 'tonygb.com'}/cancionero`;
const siteUrl = (process.env.VITE_SITE_URL || siteConfig.site?.url || fallbackUrl).replace(/\/+$/, '');
const siteName = siteConfig.site?.name || 'Cancionero de versos perdidos';
const artistName = siteConfig.author?.fullName || 'Tony García Bernal';

const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre'
];

function normalizeMonth(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  const intMonth = Math.trunc(n);
  return intMonth >= 1 && intMonth <= 12 ? intMonth : undefined;
}

function formatYearMonthLong(year, month) {
  const safeYear = typeof year === 'number' && Number.isFinite(year) ? Math.trunc(year) : undefined;
  const safeMonth = normalizeMonth(month);
  if (safeYear && safeMonth) return `${MONTH_NAMES_ES[safeMonth - 1]} ${safeYear}`;
  if (safeYear) return String(safeYear);
  if (safeMonth) return MONTH_NAMES_ES[safeMonth - 1];
  return '';
}

function formatReleaseIsoDate(year, month) {
  const safeYear = typeof year === 'number' && Number.isFinite(year) ? Math.trunc(year) : undefined;
  if (!safeYear) return undefined;
  const safeMonth = normalizeMonth(month);
  return safeMonth ? `${safeYear}-${String(safeMonth).padStart(2, '0')}` : `${safeYear}-01-01`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripChords(lyrics) {
  return String(lyrics || '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/^##\s*/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function upsertMetaTag(html, attrName, attrValue, content) {
  const safeContent = escapeHtml(content);
  const regex = new RegExp(`<meta\\s+[^>]*${attrName}=["']${attrValue}["'][^>]*>`, 'i');
  const tag = `<meta ${attrName}="${attrValue}" content="${safeContent}" />`;
  if (regex.test(html)) {
    return html.replace(regex, tag);
  }
  return html.replace('</head>', `  ${tag}\n</head>`);
}

function upsertCanonical(html, href) {
  const safeHref = escapeHtml(href);
  const regex = /<link\s+[^>]*rel=["']canonical["'][^>]*>/i;
  const tag = `<link rel="canonical" href="${safeHref}" />`;
  if (regex.test(html)) {
    return html.replace(regex, tag);
  }
  return html.replace('</head>', `  ${tag}\n</head>`);
}

function injectStructuredData(html, schemaObj) {
  if (!schemaObj) return html;
  const json = JSON.stringify(schemaObj).replace(/</g, '\\u003c');
  const scriptTag = `<script type="application/ld+json" data-structured-data="true">${json}</script>`;
  const regex = /<script\s+[^>]*data-structured-data=["']true["'][^>]*>[\s\S]*?<\/script>/i;
  if (regex.test(html)) {
    return html.replace(regex, scriptTag);
  }
  return html.replace('</head>', `  ${scriptTag}\n</head>`);
}

function injectPrerenderBody(html, articleHtml) {
  return html.replace(
    '<div id="root"></div>',
    `<div id="root">${articleHtml}</div>`
  );
}

function renderHtmlPage(template, meta) {
  let out = template;
  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(meta.title)}</title>`);
  out = upsertMetaTag(out, 'name', 'description', meta.description);
  out = upsertMetaTag(out, 'property', 'og:title', meta.title);
  out = upsertMetaTag(out, 'property', 'og:description', meta.description);
  out = upsertMetaTag(out, 'property', 'og:url', meta.canonicalUrl);
  out = upsertMetaTag(out, 'property', 'og:type', meta.ogType || 'website');
  out = upsertMetaTag(out, 'name', 'twitter:title', meta.title);
  out = upsertMetaTag(out, 'name', 'twitter:description', meta.description);
  const ogImageUrl = meta.ogImageUrl || `${siteUrl}/og/default.png`;
  out = upsertMetaTag(out, 'property', 'og:image', ogImageUrl);
  out = upsertMetaTag(out, 'property', 'og:image:width', '1200');
  out = upsertMetaTag(out, 'property', 'og:image:height', '630');
  out = upsertMetaTag(out, 'name', 'twitter:card', 'summary_large_image');
  out = upsertMetaTag(out, 'name', 'twitter:image', ogImageUrl);
  out = upsertCanonical(out, meta.canonicalUrl);
  if (meta.structuredData) {
    out = injectStructuredData(out, meta.structuredData);
  }
  if (meta.articleHtml) {
    out = injectPrerenderBody(out, meta.articleHtml);
  }
  return out;
}

function writeRouteHtml(relDir, htmlContent) {
  const targetDir = path.join(distDir, ...relDir.split('/').filter(Boolean));
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, 'index.html'), htmlContent, 'utf-8');
}

export function prerenderSeoPages() {
  if (!fs.existsSync(templatePath)) {
    console.warn('⚠️  dist/index.html no encontrado; se omite el prerender SEO.');
    return { count: 0 };
  }

  const template = fs.readFileSync(templatePath, 'utf-8');
  const songs = fs.existsSync(catalogPath)
    ? JSON.parse(fs.readFileSync(catalogPath, 'utf-8'))
    : [];
  const albums = fs.existsSync(albumsPath)
    ? JSON.parse(fs.readFileSync(albumsPath, 'utf-8'))
    : [];

  let count = 0;

  // 1. Pre-render public songs (published + inéditas) under dist/cancion/<id>/index.html
  for (const song of Array.isArray(songs) ? songs : []) {
    if (!song || !song.id || (song.status !== 'published' && song.status !== 'private')) continue;
    const safeId = encodeURIComponent(song.id);
    const canonicalUrl = `${siteUrl}/cancion/${safeId}/`;
    const title = `${song.title} - ${siteName}`;
    const songDateLabel = formatYearMonthLong(song.year, song.month);
    const description =
      song.notes ||
      `Canción "${song.title}" en ${song.key || 'Am'} por ${artistName}. ${
        song.genre ? `Género: ${song.genre}. ` : ''
      }${songDateLabel ? `${normalizeMonth(song.month) ? 'Fecha' : 'Año'}: ${songDateLabel}.` : ''}`.trim();
    const cleanLyrics = stripChords(song.lyrics);
    const structuredData = {
      '@context': 'https://schema.org',
      '@type': 'MusicRecording',
      name: song.title,
      description,
      url: canonicalUrl,
      datePublished: formatReleaseIsoDate(song.year, song.month),
      genre: song.genre || 'Singer-Songwriter',
      byArtist: {
        '@type': 'MusicGroup',
        name: artistName,
        url: `${siteUrl}/`
      }
    };

    const articleHtml = `
      <article data-seo-prerender="true" style="max-width:48rem;margin:2rem auto;padding:1rem;font-family:Georgia,serif;">
        <header>
          <p>${escapeHtml(song.genre || 'Canción de Autor')} · ${escapeHtml(songDateLabel)} · Tono ${escapeHtml(song.key || '')}</p>
          <h1>${escapeHtml(song.title)}</h1>
          <p>${escapeHtml(description)}</p>
        </header>
        <pre style="white-space:pre-wrap;font-family:inherit;line-height:1.7;">${escapeHtml(cleanLyrics)}</pre>
      </article>
    `.trim();

    const html = renderHtmlPage(template, {
      title,
      description,
      canonicalUrl,
      ogType: 'music.song',
      ogImageUrl: `${siteUrl}/og/songs/${safeId}.png`,
      structuredData,
      articleHtml
    });
    writeRouteHtml(`cancion/${song.id}`, html);
    count++;
  }

  // 2. Pre-render albums under dist/album/<id>/index.html
  for (const album of Array.isArray(albums) ? albums : []) {
    if (!album || !album.id) continue;
    const canonicalUrl = `${siteUrl}/album/${encodeURIComponent(album.id)}/`;
    const title = `${album.title} - Discografía - ${siteName}`;
    const albumDateLabel = formatYearMonthLong(album.year, album.month);
    const description = album.notes || `Álbum "${album.title}" (${albumDateLabel}) de ${album.artist || artistName}.`.trim();
    const tracksHtml = Array.isArray(album.tracks)
      ? album.tracks
          .map((t) => `<li>${escapeHtml(t.order)}. ${escapeHtml(t.title)}</li>`)
          .join('')
      : '';
    const structuredData = {
      '@context': 'https://schema.org',
      '@type': 'MusicAlbum',
      name: album.title,
      description,
      datePublished: formatReleaseIsoDate(album.year, album.month),
      url: canonicalUrl,
      byArtist: {
        '@type': 'MusicGroup',
        name: album.artist || artistName
      }
    };
    const articleHtml = `
      <article data-seo-prerender="true" style="max-width:48rem;margin:2rem auto;padding:1rem;font-family:Georgia,serif;">
        <h1>${escapeHtml(album.title)}</h1>
        <p>${escapeHtml(description)}</p>
        <ol>${tracksHtml}</ol>
      </article>
    `.trim();

    const html = renderHtmlPage(template, {
      title,
      description,
      canonicalUrl,
      ogType: 'music.album',
      ogImageUrl: `${siteUrl}/og/albums/${encodeURIComponent(album.id)}.png`,
      structuredData,
      articleHtml
    });
    writeRouteHtml(`album/${album.id}`, html);
    count++;
  }

  // 3. Pre-render core static views (public routes only)
  const staticViews = [
    {
      relDir: 'albumes',
      title: `Discografía y Álbumes - ${siteName}`,
      description: 'Discografía completa, discos conceptuales y repertorio de canciones de Tony García Bernal.'
    },
    {
      relDir: 'cancionero-atril',
      title: `Atril / Cancionero en Vivo - ${siteName}`,
      description: 'Modo atril para ensayo y escenario con setlists, transporte de acordes y letras completas.'
    },
    {
      relDir: 'diccionario-acordes',
      title: `Diccionario de Acordes - ${siteName}`,
      description: 'Biblioteca interactiva de diagramas de acordes para guitarra, ukelele y teclado.'
    },
    {
      relDir: 'diccionario-escalas',
      title: `Diccionario de Escalas - ${siteName}`,
      description: 'Guía visual de escalas musicales y posiciones sobre el mástil.'
    },
    {
      relDir: 'acerca-de',
      title: `Acerca del Cancionero - ${siteName}`,
      description: 'Manifiesto, historia y proceso creativo detrás del Cancionero de versos perdidos.'
    }
  ];

  for (const view of staticViews) {
    const canonicalUrl = `${siteUrl}/${view.relDir}/`;
    const parsedBasePath = new URL(siteUrl).pathname.replace(/\/+$/, '');
    const html = renderHtmlPage(template, {
      title: view.title,
      description: view.description,
      canonicalUrl,
      articleHtml: `<main data-seo-prerender="true" style="max-width:48rem;margin:2rem auto;padding:1rem;"><h1>${escapeHtml(view.title)}</h1><p>${escapeHtml(view.description)}</p><footer><a href="${escapeHtml(`${parsedBasePath}/fundamentos/`)}">Documentación MIR &amp; DSP</a></footer></main>`
    });
    writeRouteHtml(view.relDir, html);
    count++;
  }

  // 4. Pre-render documentation course & chapters directly from doc/fundamentos/*.md
  const parsedBasePath = new URL(siteUrl).pathname.replace(/\/+$/, '');
  const docsEntries = loadFundamentosDocs({
    projectRoot,
    siteUrl,
    basePath: parsedBasePath
  });

  const docsIndexLinksHtml = docsEntries
    .map(
      (entry) =>
        `<li><a href="${escapeHtml(entry.hrefPath)}">${escapeHtml(entry.chapterLabel)}: ${escapeHtml(entry.shortTitle)}</a></li>`
    )
    .join('');

  for (let i = 0; i < docsEntries.length; i++) {
    const doc = docsEntries[i];
    const prevDoc = i > 0 ? docsEntries[i - 1] : null;
    const nextDoc = i < docsEntries.length - 1 ? docsEntries[i + 1] : null;

    const seoTitle = doc.slug
      ? `${doc.shortTitle} · Fundamentos MIR y DSP - ${siteName}`
      : `Fundamentos de Análisis Musical Digital (MIR y DSP) - ${siteName}`;

    const breadcrumbItems = [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: `${siteUrl}/` },
      { '@type': 'ListItem', position: 2, name: 'Fundamentos MIR y DSP', item: `${siteUrl}/fundamentos/` }
    ];
    if (doc.slug) {
      breadcrumbItems.push({
        '@type': 'ListItem',
        position: 3,
        name: doc.chapterLabel,
        item: doc.canonicalUrl
      });
    }

    const structuredData = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': doc.slug ? 'TechArticle' : 'Course',
          headline: doc.title,
          name: doc.title,
          description: doc.description,
          inLanguage: 'es',
          url: doc.canonicalUrl,
          ...(doc.slug
            ? {
                isPartOf: {
                  '@type': 'Course',
                  name: 'Curso de Fundamentos de Análisis Musical Digital (MIR y DSP)',
                  url: `${siteUrl}/fundamentos/`
                }
              }
            : {
                provider: {
                  '@type': 'Organization',
                  name: siteName,
                  url: `${siteUrl}/`
                }
              }),
          author: {
            '@type': 'Person',
            name: artistName
          }
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: breadcrumbItems
        }
      ]
    };

    const paginationHtml = [
      prevDoc ? `<a href="${escapeHtml(prevDoc.hrefPath)}" rel="prev">← ${escapeHtml(prevDoc.shortTitle)}</a>` : '',
      nextDoc ? `<a href="${escapeHtml(nextDoc.hrefPath)}" rel="next">${escapeHtml(nextDoc.shortTitle)} →</a>` : ''
    ]
      .filter(Boolean)
      .join(' · ');

    const articleHtml = `
      <article data-seo-prerender="true" style="max-width:56rem;margin:2rem auto;padding:1rem;line-height:1.7;">
        <nav aria-label="Migas de pan">
          <a href="${escapeHtml(`${parsedBasePath}/`)}">${escapeHtml(siteName)}</a> /
          <a href="${escapeHtml(`${parsedBasePath}/fundamentos/`)}">Fundamentos MIR &amp; DSP</a>
          ${doc.slug ? ` / <span>${escapeHtml(doc.chapterLabel)}</span>` : ''}
        </nav>
        <header>
          <p>${escapeHtml(doc.chapterLabel)}</p>
          <h1>${escapeHtml(doc.title)}</h1>
        </header>
        <section>${doc.bodyHtml}</section>
        ${paginationHtml ? `<nav aria-label="Capítulos">${paginationHtml}</nav>` : ''}
        <aside aria-label="Índice del curso">
          <h2>Índice completo</h2>
          <ul>${docsIndexLinksHtml}</ul>
        </aside>
      </article>
    `.trim();

    const html = renderHtmlPage(template, {
      title: seoTitle,
      description: doc.description,
      canonicalUrl: doc.canonicalUrl,
      ogType: 'article',
      structuredData,
      articleHtml
    });

    writeRouteHtml(doc.relDir, html);
    count++;
  }

  console.log(`✅ Pre-render SEO completado: ${count} rutas estáticas generadas en dist/`);
  return { count };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  prerenderSeoPages();
}
