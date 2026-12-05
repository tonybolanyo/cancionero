#!/usr/bin/env node

/**
 * Generador de Libro Completo en PDF
 * Incluye todos los documentos disponibles organizados por secciones
 */

import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer';
import markdownIt from 'markdown-it';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Capítulos organizados por secciones temáticas
const CHAPTERS = [
  {
    section: 'Fundamentos',
    chapters: [
      { title: 'Introducción', file: 'docs/README.md', number: 1 },
      { title: 'Inicio Rápido', file: 'docs/getting-started/README.md', number: 2 },
      { title: 'Configuración desde Cero', file: 'docs/getting-started/CONFIGURACION_DESDE_CERO.md', number: 3 },
      { title: 'Manual del Usuario', file: 'docs/getting-started/MANUAL_USUARIO.md', number: 4 },
      { title: 'Atajos de Teclado', file: 'docs/getting-started/KEYBOARD_SHORTCUTS_GUIDE.md', number: 5 },
    ],
  },
  {
    section: 'Características',
    chapters: [
      { title: 'Features Principales', file: 'docs/features/README.md', number: 6 },
      { title: 'Visualizador de Video', file: 'docs/features/VIDEO_VISUALIZER.md', number: 7 },
      { title: 'Plantillas de Video', file: 'docs/features/VIDEO_TEMPLATES.md', number: 8 },
      { title: 'Vista Previa de Footer', file: 'docs/features/FOOTER_PREVIEW.md', number: 9 },
    ],
  },
  {
    section: 'Desarrollo',
    chapters: [
      { title: 'Guía de Desarrollo', file: 'docs/development/README.md', number: 10 },
      { title: 'Arquitectura de Componentes', file: 'docs/development/COMPONENT_ARCHITECTURE.md', number: 11 },
      { title: 'Guía de Commits', file: 'docs/development/COMMIT_GUIDE.md', number: 12 },
      { title: 'Configuración de Secretos', file: 'docs/development/SECRETS_CONFIGURATION.md', number: 13 },
    ],
  },
  {
    section: 'Características Avanzadas',
    chapters: [
      { title: 'Sincronización de Letras', file: 'docs/archive/LYRICS_SYNC_USER_GUIDE.md', number: 14 },
      { title: 'Sincronización Técnica', file: 'docs/archive/LYRICS_SYNC_TECHNICAL.md', number: 15 },
      { title: 'Generador LRC', file: 'docs/archive/LRC_SYNC_GENERATOR.md', number: 16 },
    ],
  },
];

const md = new markdownIt({
  html: true,
  linkify: true,
  typographer: true,
});

function readMarkdownFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      return '';
    }
    return fs.readFileSync(filePath, 'utf-8');
  } catch (error) {
    return '';
  }
}

function generateTableOfContents() {
  let toc = '<div class="toc-page"><h1>Índice de Contenidos</h1>';

  CHAPTERS.forEach((section) => {
    toc += `<div class="toc-section"><h2>${section.section}</h2><ul>`;
    section.chapters.forEach((ch) => {
      toc += `<li><a href="#chapter-${ch.number}">${ch.number}. ${ch.title}</a></li>`;
    });
    toc += '</ul></div>';
  });

  toc += '</div>';
  return toc;
}

function generateCover() {
  return `
    <div class="cover-page">
      <div class="cover-content">
        <h1 class="cover-title">📚 Cancionero</h1>
        <h2 class="cover-subtitle">Documentación Completa</h2>
        <div class="cover-metadata">
          <p class="cover-date">Diciembre 2026</p>
          <p class="cover-version">v2.19.1</p>
          <p class="cover-chapters">${CHAPTERS.reduce((sum, s) => sum + s.chapters.length, 0)} Capítulos</p>
        </div>
        <div class="cover-description">
          <p>Referencia técnica y guía del usuario</p>
          <p>para el sistema de gestión de canciones Cancionero</p>
        </div>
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
        font-size: 10.5pt;
        line-height: 1.55;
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
      }

      .cover-subtitle {
        font-size: 32pt;
        font-weight: 300;
        margin-bottom: 60px;
      }

      .cover-metadata {
        margin: 40px 0;
        font-size: 12pt;
      }

      .cover-chapters {
        font-weight: bold;
        margin-top: 15px;
      }

      .cover-description {
        margin-top: 60px;
        font-size: 13pt;
        line-height: 1.8;
      }

      .toc-page {
        page-break-after: always;
        padding: 60px 40px;
      }

      .toc-page h1 {
        font-size: 32pt;
        margin-bottom: 40px;
        text-align: center;
      }

      .toc-section {
        margin-bottom: 30px;
      }

      .toc-section h2 {
        font-size: 14pt;
        color: #667eea;
        margin-bottom: 12px;
        font-weight: bold;
        border-bottom: 2px solid #667eea;
        padding-bottom: 8px;
      }

      .toc-section ul {
        list-style: none;
        padding-left: 20px;
      }

      .toc-section li {
        margin: 6px 0;
        font-size: 11pt;
      }

      .toc-section a {
        color: #333;
        text-decoration: none;
      }

      .toc-section li:before {
        content: "▸ ";
        color: #667eea;
        margin-right: 8px;
      }

      @page {
        size: A4;
        margin: 2.5cm 2cm 2.5cm 2cm;
      }

      .section-break {
        page-break-before: always;
        padding: 40px 0 20px;
        margin-bottom: 20px;
        border-top: 3px solid #667eea;
        border-bottom: 1px solid #ddd;
      }

      .section-break h1 {
        font-size: 28pt;
        font-weight: bold;
        color: #667eea;
        margin: 0;
      }

      .chapter {
        margin-bottom: 50px;
      }

      .chapter-title {
        font-size: 18pt;
        font-weight: bold;
        color: #333;
        margin: 25px 0 15px;
        padding-bottom: 10px;
        border-bottom: 2px solid #ddd;
        page-break-after: avoid;
      }

      .chapter-content {
        font-size: 10.5pt;
        line-height: 1.55;
      }

      h1 {
        font-size: 16pt;
        font-weight: bold;
        margin-top: 20px;
        margin-bottom: 12px;
        color: #333;
        page-break-after: avoid;
      }

      h2 {
        font-size: 13pt;
        font-weight: bold;
        margin-top: 15px;
        margin-bottom: 10px;
        color: #555;
        page-break-after: avoid;
      }

      h3 {
        font-size: 11.5pt;
        font-weight: bold;
        margin-top: 12px;
        margin-bottom: 8px;
        color: #666;
        page-break-after: avoid;
      }

      p {
        margin-bottom: 10px;
      }

      ul, ol {
        margin: 10px 0 10px 25px;
      }

      li {
        margin-bottom: 6px;
        line-height: 1.5;
      }

      code {
        background: #f5f5f5;
        padding: 2px 5px;
        border-radius: 3px;
        font-family: 'Courier New', monospace;
        font-size: 9.5pt;
      }

      pre {
        background: #f5f5f5;
        padding: 12px;
        border-radius: 4px;
        margin: 12px 0;
        overflow-x: auto;
        page-break-inside: avoid;
        font-size: 9pt;
      }

      blockquote {
        border-left: 3px solid #667eea;
        padding: 10px 15px;
        margin: 12px 0;
        background: #f9f9f9;
        font-style: italic;
        color: #666;
      }

      table {
        width: 100%;
        border-collapse: collapse;
        margin: 12px 0;
        font-size: 9.5pt;
        page-break-inside: avoid;
      }

      thead {
        background: #667eea;
        color: white;
      }

      th, td {
        border: 1px solid #ddd;
        padding: 8px;
        text-align: left;
      }

      tr:nth-child(even) {
        background: #fafafa;
      }

      a {
        color: #667eea;
      }

      img {
        max-width: 100%;
        height: auto;
        margin: 12px 0;
        page-break-inside: avoid;
      }

      hr {
        margin: 20px 0;
        border: none;
        border-top: 1px solid #ddd;
      }
    </style>
  `;
}

async function generatePDF() {
  console.log('🚀 Iniciando generación de libro completo...\n');

  try {
    console.log('📖 Recopilando capítulos...');

    let htmlContent = `
      <!DOCTYPE html>
      <html lang="es">
      <head>
        <meta charset="UTF-8">
        <title>Cancionero - Documentación Completa</title>
        ${generateStyles()}
      </head>
      <body>
    `;

    htmlContent += generateCover();
    htmlContent += generateTableOfContents();

    let totalChapters = 0;

    for (const section of CHAPTERS) {
      htmlContent += `<div class="section-break"><h1>${section.section}</h1></div>`;

      for (const chapter of section.chapters) {
        const markdown = readMarkdownFile(chapter.file);
        if (markdown) {
          const html = md.render(markdown);
          htmlContent += `
            <div class="chapter" id="chapter-${chapter.number}">
              <h2 class="chapter-title">${chapter.number}. ${chapter.title}</h2>
              <div class="chapter-content">
                ${html}
              </div>
            </div>
          `;
          totalChapters++;
          console.log(`  ✓ ${chapter.title}`);
        }
      }
    }

    htmlContent += '</body></html>';

    const tempHtmlPath = path.join(__dirname, '../temp-complete-textbook.html');
    fs.writeFileSync(tempHtmlPath, htmlContent);
    console.log(`\n✅ HTML generado (${totalChapters} capítulos incluidos)`);

    console.log('\n🖨️  Generando PDF...');
    const browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const page = await browser.newPage();
    await page.goto(`file://${tempHtmlPath}`, {
      waitUntil: 'networkidle0',
      timeout: 60000,
    });

    await page.evaluate(() => new Promise((r) => setTimeout(r, 2000)));

    const outputPath = path.join(__dirname, '../docs/Cancionero_Documentacion_Completa.pdf');
    await page.pdf({
      path: outputPath,
      format: 'A4',
      margin: { top: '2.5cm', bottom: '2.5cm', left: '2cm', right: '2cm' },
      printBackground: true,
      displayHeaderFooter: false,
    });

    await browser.close();
    fs.unlinkSync(tempHtmlPath);

    const fileSize = (fs.statSync(outputPath).size / 1024 / 1024).toFixed(2);
    console.log(`\n✅ ¡PDF generado exitosamente!`);
    console.log(`📄 Ubicación: ${outputPath}`);
    console.log(`📊 Tamaño: ${fileSize} MB`);
    console.log(`📑 Capítulos: ${totalChapters}`);
    console.log(`\n✨ Listo para imprimir y encuadernar!`);
  } catch (error) {
    console.error('\n❌ Error:', error.message);
    process.exit(1);
  }
}

generatePDF().catch(console.error);
