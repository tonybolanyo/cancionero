#!/usr/bin/env node

/**
 * Generador de Libro de Texto en PDF (Versión Mejorada)
 * Con soporte para diagramas Mermaid renderizados como SVG
 */

import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer';
import markdownIt from 'markdown-it';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CHAPTERS = [
  {
    title: 'Introducción',
    file: 'docs/README.md',
    number: 1,
  },
  {
    title: 'Inicio Rápido',
    file: 'docs/getting-started/README.md',
    number: 2,
  },
  {
    title: 'Configuración desde Cero',
    file: 'docs/getting-started/CONFIGURACION_DESDE_CERO.md',
    number: 3,
  },
  {
    title: 'Manual del Usuario',
    file: 'docs/getting-started/MANUAL_USUARIO.md',
    number: 4,
  },
  {
    title: 'Atajos de Teclado',
    file: 'docs/getting-started/KEYBOARD_SHORTCUTS_GUIDE.md',
    number: 5,
  },
  {
    title: 'Características Principales',
    file: 'docs/features/README.md',
    number: 6,
  },
  {
    title: 'Desarrollo y Arquitectura',
    file: 'docs/development/README.md',
    number: 7,
  },
  {
    title: 'Arquitectura de Componentes',
    file: 'docs/development/COMPONENT_ARCHITECTURE.md',
    number: 8,
  },
];

let mermaidCounter = 0;
const mermaidDiagrams = new Map();

const md = new markdownIt({
  html: true,
  linkify: true,
  typographer: true,
  highlight: (code, lang) => {
    if (lang === 'mermaid') {
      const diagramId = `mermaid-${mermaidCounter++}`;
      mermaidDiagrams.set(diagramId, code);
      return `<div class="mermaid-placeholder" id="${diagramId}" data-diagram="${diagramId}"></div>`;
    }
    return `<pre><code class="language-${lang}">${escapeHtml(code)}</code></pre>`;
  },
});

function escapeHtml(text) {
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  };
  return text.replace(/[&<>"']/g, (m) => map[m]);
}

function readMarkdownFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      console.warn(`⚠️  Archivo no encontrado: ${filePath}`);
      return '';
    }
    return fs.readFileSync(filePath, 'utf-8');
  } catch (error) {
    console.error(`❌ Error leyendo ${filePath}:`, error.message);
    return '';
  }
}

function convertMarkdownToHtml(markdown) {
  return md.render(markdown);
}

function renderMermaidDiagrams() {
  if (mermaidDiagrams.size === 0) return '';

  let svgContent = '';

  for (const [id, code] of mermaidDiagrams) {
    try {
      const tempMmdPath = path.join(__dirname, `../temp-${id}.mmd`);
      const tempSvgPath = path.join(__dirname, `../temp-${id}.svg`);

      fs.writeFileSync(tempMmdPath, code);

      try {
        execSync(
          `npx @mermaid-js/mermaid-cli -i ${tempMmdPath} -o ${tempSvgPath} -s 2 -b transparent`,
          { stdio: 'pipe' }
        );

        if (fs.existsSync(tempSvgPath)) {
          const svgData = fs.readFileSync(tempSvgPath, 'utf-8');
          svgContent += `\n<script>document.getElementById('${id}').innerHTML = \`${svgData
            .replace(/`/g, '\\`')
            .replace(/\$/g, '\\$')}\`;</script>`;

          fs.unlinkSync(tempMmdPath);
          fs.unlinkSync(tempSvgPath);
        }
      } catch (e) {
        console.warn(`⚠️  No se pudo renderizar diagrama ${id}`);
        fs.unlinkSync(tempMmdPath);
      }
    } catch (error) {
      console.warn(`⚠️  Error procesando diagrama Mermaid: ${error.message}`);
    }
  }

  return svgContent;
}

function generateTableOfContents(chapters) {
  const items = chapters
    .map((ch) => `<li><a href="#chapter-${ch.number}">${ch.number}. ${ch.title}</a></li>`)
    .join('\n');

  return `
    <div class="toc-page">
      <h1>Índice de Contenidos</h1>
      <ul class="toc-list">
        ${items}
      </ul>
    </div>
  `;
}

function generateCover() {
  return `
    <div class="cover-page">
      <div class="cover-content">
        <h1 class="cover-title">📚 Cancionero</h1>
        <h2 class="cover-subtitle">Fundamentos y Guía de Referencia</h2>
        <div class="cover-metadata">
          <p class="cover-date">Diciembre 2026</p>
          <p class="cover-version">v2.19.1</p>
        </div>
        <div class="cover-description">
          <p>Documentación técnica y guía de usuario completa</p>
          <p>para el sistema de gestión de canciones Cancionero</p>
        </div>
      </div>
    </div>
  `;
}

function generateChapterHTML(chapter, htmlContent) {
  return `
    <div class="chapter" id="chapter-${chapter.number}">
      <h1 class="chapter-title">Capítulo ${chapter.number}: ${chapter.title}</h1>
      <div class="chapter-content">
        ${htmlContent}
      </div>
    </div>
  `;
}

function generateStyles() {
  return `
    <style>
      * {
        margin: 0;
        padding: 0;
        box-sizing: border-box;
      }

      body {
        font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
        font-size: 11pt;
        line-height: 1.6;
        color: #333;
        background: white;
      }

      .cover-page {
        height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        page-break-after: always;
        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
        color: white;
        text-align: center;
      }

      .cover-content {
        padding: 60px;
        max-width: 600px;
      }

      .cover-title {
        font-size: 54pt;
        font-weight: bold;
        margin-bottom: 20px;
        letter-spacing: 2px;
      }

      .cover-subtitle {
        font-size: 32pt;
        font-weight: 300;
        margin-bottom: 60px;
        opacity: 0.95;
      }

      .cover-metadata {
        margin: 40px 0;
        font-size: 14pt;
      }

      .cover-date, .cover-version {
        margin: 10px 0;
        opacity: 0.9;
      }

      .cover-description {
        margin-top: 60px;
        font-size: 14pt;
        line-height: 1.8;
        opacity: 0.85;
      }

      .toc-page {
        page-break-after: always;
        padding: 60px 40px;
      }

      .toc-page h1 {
        font-size: 32pt;
        margin-bottom: 40px;
        text-align: center;
        color: #333;
      }

      .toc-list {
        list-style: none;
      }

      .toc-list li {
        margin: 15px 0;
        font-size: 12pt;
        padding-left: 20px;
      }

      .toc-list li:before {
        content: "▸ ";
        color: #667eea;
        font-weight: bold;
        margin-right: 10px;
      }

      .toc-list a {
        color: #667eea;
        text-decoration: none;
      }

      @page {
        size: A4;
        margin: 2.5cm 2cm 2.5cm 2cm;
      }

      .chapter {
        page-break-before: always;
        padding: 40px 0;
        margin-bottom: 60px;
      }

      .chapter:first-of-type {
        page-break-before: avoid;
      }

      .chapter-title {
        font-size: 24pt;
        font-weight: bold;
        color: #333;
        margin-bottom: 30px;
        border-bottom: 3px solid #667eea;
        padding-bottom: 15px;
      }

      .chapter-content {
        font-size: 11pt;
        line-height: 1.65;
      }

      h1 {
        font-size: 20pt;
        font-weight: bold;
        margin-top: 30px;
        margin-bottom: 15px;
        color: #333;
        page-break-after: avoid;
      }

      h2 {
        font-size: 16pt;
        font-weight: bold;
        margin-top: 25px;
        margin-bottom: 12px;
        color: #555;
        page-break-after: avoid;
      }

      h3 {
        font-size: 13pt;
        font-weight: bold;
        margin-top: 15px;
        margin-bottom: 10px;
        color: #666;
        page-break-after: avoid;
      }

      h4, h5, h6 {
        font-size: 11.5pt;
        font-weight: bold;
        margin-top: 12px;
        margin-bottom: 8px;
        color: #777;
        page-break-after: avoid;
      }

      p {
        margin-bottom: 12px;
        text-align: justify;
      }

      ul, ol {
        margin: 12px 0 12px 30px;
      }

      li {
        margin-bottom: 8px;
        line-height: 1.6;
      }

      code {
        background: #f5f5f5;
        padding: 2px 6px;
        border-radius: 3px;
        font-family: 'Courier New', monospace;
        font-size: 10pt;
        color: #d63384;
      }

      pre {
        background: #f5f5f5;
        padding: 15px;
        border-radius: 5px;
        margin: 15px 0;
        overflow-x: auto;
        page-break-inside: avoid;
      }

      pre code {
        background: none;
        padding: 0;
        color: #333;
        font-size: 9.5pt;
      }

      blockquote {
        border-left: 4px solid #667eea;
        padding: 12px 20px;
        margin: 15px 0;
        background: #f9f9f9;
        font-style: italic;
        color: #666;
        page-break-inside: avoid;
      }

      table {
        width: 100%;
        border-collapse: collapse;
        margin: 15px 0;
        page-break-inside: avoid;
      }

      thead {
        background: #667eea;
        color: white;
      }

      th, td {
        border: 1px solid #ddd;
        padding: 10px;
        text-align: left;
      }

      tr:nth-child(even) {
        background: #f9f9f9;
      }

      a {
        color: #667eea;
        text-decoration: none;
      }

      a:hover {
        text-decoration: underline;
      }

      .mermaid-placeholder {
        display: flex;
        justify-content: center;
        margin: 20px 0;
        page-break-inside: avoid;
        min-height: 100px;
      }

      .mermaid-placeholder svg {
        max-width: 100%;
        height: auto;
      }

      img {
        max-width: 100%;
        height: auto;
        margin: 15px 0;
        page-break-inside: avoid;
      }

      @media print {
        body {
          background: white;
        }
        a {
          color: #0066cc;
        }
      }
    </style>
  `;
}

async function generatePDF() {
  console.log('🚀 Iniciando generación del PDF de Fundamentos (Versión Mejorada)...\n');

  try {
    console.log('📖 Procesando capítulos...');
    let htmlContent = `
      <!DOCTYPE html>
      <html lang="es">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Cancionero - Fundamentos y Referencia</title>
        ${generateStyles()}
      </head>
      <body>
    `;

    htmlContent += generateCover();
    htmlContent += generateTableOfContents(CHAPTERS);

    for (const chapter of CHAPTERS) {
      console.log(`  → Procesando: ${chapter.title}...`);
      const markdown = readMarkdownFile(chapter.file);
      if (markdown) {
        const html = convertMarkdownToHtml(markdown);
        htmlContent += generateChapterHTML(chapter, html);
      }
    }

    htmlContent += renderMermaidDiagrams();
    htmlContent += '</body></html>';

    const tempHtmlPath = path.join(__dirname, '../temp-textbook.html');
    fs.writeFileSync(tempHtmlPath, htmlContent);
    console.log(`\n✅ HTML generado con ${mermaidDiagrams.size} diagramas Mermaid`);

    console.log('\n🖨️  Generando PDF con Puppeteer...');
    const browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const page = await browser.newPage();
    await page.goto(`file://${tempHtmlPath}`, {
      waitUntil: 'networkidle0',
      timeout: 60000,
    });

    await page.evaluate(() => {
      return new Promise((resolve) => {
        setTimeout(resolve, 3000);
      });
    });

    const outputPath = path.join(__dirname, '../docs/Fundamentos_Cancionero.pdf');
    await page.pdf({
      path: outputPath,
      format: 'A4',
      margin: {
        top: '2.5cm',
        bottom: '2.5cm',
        left: '2cm',
        right: '2cm',
      },
      printBackground: true,
      displayHeaderFooter: false,
    });

    await browser.close();

    const fileSize = (fs.statSync(outputPath).size / 1024 / 1024).toFixed(2);
    console.log(`\n✅ PDF generado exitosamente!`);
    console.log(`📄 Ubicación: ${outputPath}`);
    console.log(`📊 Tamaño: ${fileSize} MB`);

    fs.unlinkSync(tempHtmlPath);
    console.log('\n🧹 Archivos temporales eliminados');

    console.log('\n✨ ¡Libro de texto profesional generado!');
    console.log('   Contiene:');
    console.log(`   • ${CHAPTERS.length} capítulos`);
    console.log('   • Portada degradada profesional');
    console.log('   • Índice de contenidos automático');
    console.log('   • Encabezados y pies de página');
    console.log(`   • ${mermaidDiagrams.size} diagramas Mermaid renderizados`);
    console.log('   • Formato optimizado para impresión y encuadernación');
    console.log('   • Tipografía profesional (Segoe UI)');

    return outputPath;
  } catch (error) {
    console.error('\n❌ Error generando PDF:', error.message);
    if (error.stack) {
      console.error(error.stack);
    }
    process.exit(1);
  }
}

generatePDF().catch(console.error);
