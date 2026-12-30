#!/usr/bin/env node
/**
 * Compila en tiempo de compilación todos los bloques ```mermaid de doc/fundamentos/*.md
 * a imágenes vectoriales (SVG) y rasterizadas responsive en varios tamaños (WebP + PNG)
 * en ambos temas (light y dark) dentro de public/diagrams/.
 *
 * También genera src/lib/docs/mermaidManifest.json con las rutas relativas (con hash
 * de contenido para caché CDN inmutable), dimensiones intrínsecas y metadatos SEO/alt.
 *
 * 100% Node.js puro + sharp (ya instalado). No requiere Chromium ni Puppeteer.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import { renderMermaidToSvg } from './lib/mermaidRenderer.mjs';
import { hashMermaidCode, normalizeMermaidCode } from './lib/mermaidHash.mjs';
import { compareDocNames, normalizeDocSlug, stripInlineMarkdown } from './lib/fundamentosDocs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const docsDir = path.join(projectRoot, 'doc', 'fundamentos');
const outDir = path.join(projectRoot, 'public', 'diagrams');
const manifestPath = path.join(projectRoot, 'src', 'lib', 'docs', 'mermaidManifest.json');

const TARGET_WIDTHS = [480, 800, 1200, 1600];
const THEMES = ['light', 'dark'];

function getDiagramTypeLabel(type) {
  if (type === 'sequence') return 'Diagrama de secuencia';
  if (type === 'state') return 'Diagrama de estados';
  return 'Diagrama de flujo';
}

function buildDescriptionFromSource(code, type, heading) {
  const clean = normalizeMermaidCode(code);
  const labelPrefix = getDiagramTypeLabel(type);
  const titlePart = heading ? `: ${heading}` : '';

  if (type === 'sequence') {
    const participants = [];
    for (const line of clean.split('\n')) {
      const m = line.trim().match(/^(?:participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/i);
      if (m) participants.push((m[2] || m[1]).trim());
    }
    const detail = participants.length
      ? ` entre ${participants.join(', ')}.`
      : '.';
    return `${labelPrefix}${titlePart}${detail}`;
  }

  if (type === 'state') {
    const states = new Set();
    for (const line of clean.split('\n').slice(1)) {
      const m = line.trim().match(/^([A-Za-z0-9_.-]+)\s*-->\s*([A-Za-z0-9_.-]+)/);
      if (m) {
        states.add(m[1]);
        states.add(m[2]);
      }
    }
    const list = Array.from(states);
    return `${labelPrefix}${titlePart}${list.length ? `. Estados: ${list.join(', ')}.` : '.'}`;
  }

  // Flowchart: collect readable node labels for rich SEO alt text
  const labels = [];
  const labelRe = /\[\s*"?([^"\]]+?)"?\s*\]|\{\s*"?([^"}]+?)"?\s*\}/g;
  let m;
  while ((m = labelRe.exec(clean)) !== null) {
    const raw = (m[1] || m[2] || '').replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();
    if (raw && !labels.includes(raw)) {
      labels.push(raw);
    }
    if (labels.length >= 10) break;
  }
  const summary = labels.length ? `. Etapas: ${labels.join(' → ')}.` : '.';
  return `${labelPrefix}${titlePart}${summary}`;
}

function extractMermaidBlocks(markdown, filename) {
  const lines = String(markdown || '').split(/\r?\n/);
  const blocks = [];
  let lastHeading = '';
  let inMermaid = false;
  let buffer = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inMermaid) {
      const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
      if (headingMatch) {
        lastHeading = stripInlineMarkdown(headingMatch[1]);
      }
      if (/^```mermaid\s*$/i.test(trimmed)) {
        inMermaid = true;
        buffer = [];
      }
    } else if (/^```\s*$/.test(trimmed)) {
      inMermaid = false;
      const code = normalizeMermaidCode(buffer.join('\n'));
      if (code) {
        blocks.push({
          code,
          heading: lastHeading,
          index: blocks.length + 1,
          filename
        });
      }
      buffer = [];
    } else {
      buffer.push(line);
    }
  }

  return blocks;
}

function computeResponsiveWidths(naturalWidth) {
  // Always provide mobile (480), tablet (800), desktop (1200) and Retina/wide (1600)
  // without bloating tiny diagrams past ~2x their intrinsic width.
  const maxUseful = Math.max(800, Math.min(1600, Math.ceil((naturalWidth * 2) / 100) * 100));
  const widths = TARGET_WIDTHS.filter((w) => w <= maxUseful);
  return widths.length >= 2 ? widths : [480, 800];
}

export async function generateMermaidDiagrams() {
  if (!fs.existsSync(docsDir)) {
    console.warn('⚠️  doc/fundamentos no encontrado; se omite la generación de diagramas Mermaid.');
    return { count: 0, files: 0 };
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });

  const filenames = fs
    .readdirSync(docsDir)
    .filter((f) => f.toLowerCase().endsWith('.md'))
    .sort(compareDocNames);

  const manifest = {
    version: 1,
    diagrams: {}
  };
  const validFiles = new Set();
  let diagramCount = 0;
  let generatedFiles = 0;
  let totalBytes = 0;

  for (const filename of filenames) {
    const slug = normalizeDocSlug(filename) || 'readme';
    const fullPath = path.join(docsDir, filename);
    const markdown = fs.readFileSync(fullPath, 'utf-8');
    const blocks = extractMermaidBlocks(markdown, filename);

    for (const block of blocks) {
      const hash = hashMermaidCode(block.code);
      if (manifest.diagrams[hash]) continue;

      const filePrefix = `${slug}-${block.index}-${hash}`;
      const lightMeta = renderMermaidToSvg(block.code, {
        theme: 'light',
        title: block.heading || `${getDiagramTypeLabel('flowchart')} ${slug}`,
        desc: ''
      });

      const title = block.heading
        ? `${block.heading}`
        : `${getDiagramTypeLabel(lightMeta.type)} · ${slug}`;
      const alt = buildDescriptionFromSource(block.code, lightMeta.type, block.heading);
      const widths = computeResponsiveWidths(lightMeta.width);

      const entry = {
        hash,
        id: filePrefix,
        type: lightMeta.type,
        docFile: filename,
        docSlug: normalizeDocSlug(filename),
        title,
        alt,
        width: lightMeta.width,
        height: lightMeta.height,
        widths,
        themes: {}
      };

      const forceRebuild = process.argv.includes('--force');

      for (const theme of THEMES) {
        const svgName = `${filePrefix}-${theme}.svg`;
        const svgPath = path.join(outDir, svgName);
        const webpMap = {};
        const pngMap = {};

        const expectedFiles = [svgPath];
        for (const w of widths) {
          const webpName = `${filePrefix}-${theme}-${w}.webp`;
          const pngName = `${filePrefix}-${theme}-${w}.png`;
          webpMap[String(w)] = `diagrams/${webpName}`;
          pngMap[String(w)] = `diagrams/${pngName}`;
          expectedFiles.push(path.join(outDir, webpName), path.join(outDir, pngName));
        }

        const allExist = !forceRebuild && expectedFiles.every((f) => fs.existsSync(f));
        if (allExist) {
          validFiles.add(svgName);
          for (const w of widths) {
            validFiles.add(`${filePrefix}-${theme}-${w}.webp`);
            validFiles.add(`${filePrefix}-${theme}-${w}.png`);
          }
          for (const f of expectedFiles) {
            totalBytes += fs.statSync(f).size;
            generatedFiles++;
          }
          entry.themes[theme] = {
            svg: `diagrams/${svgName}`,
            webp: webpMap,
            png: pngMap
          };
          continue;
        }

        const rendered = renderMermaidToSvg(block.code, {
          theme,
          title,
          desc: alt
        });

        const svgBuffer = Buffer.from(rendered.svg, 'utf-8');
        fs.writeFileSync(svgPath, svgBuffer);
        validFiles.add(svgName);
        totalBytes += svgBuffer.length;
        generatedFiles++;

        // Rasterize SVG once at the highest target width, then downscale for smaller responsive widths
        const maxWidth = widths[widths.length - 1];
        const maxHeight = Math.max(1, Math.round((rendered.height / rendered.width) * maxWidth));
        const density = Math.max(72, Math.min(288, Math.round((maxWidth / rendered.width) * 144)));
        const masterBuffer = await sharp(svgBuffer, { density })
          .resize(maxWidth, maxHeight, { fit: 'fill', kernel: 'lanczos3' })
          .png({ compressionLevel: 2 })
          .toBuffer();

        await Promise.all(
          widths.map(async (w) => {
            const webpName = `${filePrefix}-${theme}-${w}.webp`;
            const pngName = `${filePrefix}-${theme}-${w}.png`;
            const webpPath = path.join(outDir, webpName);
            const pngPath = path.join(outDir, pngName);

            const targetHeight = Math.max(1, Math.round((rendered.height / rendered.width) * w));
            const pipeline =
              w === maxWidth
                ? sharp(masterBuffer)
                : sharp(masterBuffer).resize(w, targetHeight, { fit: 'fill', kernel: 'lanczos3' });

            const [webpInfo, pngInfo] = await Promise.all([
              pipeline
                .clone()
                .webp({ quality: 86, effort: 2, smartSubsample: true })
                .toFile(webpPath),
              pipeline
                .clone()
                .png({ compressionLevel: 6, palette: true, quality: 88, effort: 2 })
                .toFile(pngPath)
            ]);

            validFiles.add(webpName);
            validFiles.add(pngName);
            totalBytes += webpInfo.size + pngInfo.size;
            generatedFiles += 2;
          })
        );

        entry.themes[theme] = {
          svg: `diagrams/${svgName}`,
          webp: webpMap,
          png: pngMap
        };
      }

      manifest.diagrams[hash] = entry;
      diagramCount++;
    }
  }

  // Clean up obsolete diagram assets no longer referenced by any markdown block
  for (const existing of fs.readdirSync(outDir)) {
    if (!validFiles.has(existing)) {
      fs.rmSync(path.join(outDir, existing), { force: true });
    }
  }

  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');

  const mb = (totalBytes / (1024 * 1024)).toFixed(2);
  console.log(
    `✅ Diagramas Mermaid pre-renderizados: ${diagramCount} diagramas (${generatedFiles} archivos SVG/WebP/PNG, ${mb} MB) en public/diagrams/`
  );
  return { count: diagramCount, files: generatedFiles, totalBytes };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await generateMermaidDiagrams();
}
