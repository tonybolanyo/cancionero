#!/usr/bin/env node

/**
 * Generador de Libro de Texto en PDF
 * Convierte documentos Markdown en un PDF profesional con:
 * - Portada personalizada
 * - Índice de contenidos
 * - Encabezados y pies de página
 * - Renderización de diagramas Mermaid
 * - Formato de libro de texto
 */

import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer';
import markdownIt from 'markdown-it';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configuración de capítulos fundamentales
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

const md = new markdownIt({
  html: true,
  linkify: true,
  typographer: true,
  highlight: (code, lang) => {
    if (lang === 'mermaid') {
      return `<div class="mermaid">${code}</div>`;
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

      /* Portada */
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

      /* Tabla de Contenidos */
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

      /* Encabezado y Pie de Página */
      @page {
        size: A4;
        margin: 2.5cm 2cm 2.5cm 2cm;
        
        @top-center {
          content: "Cancionero - Fundamentos y Referencia";
          font-size: 10pt;
          color: #999;
        }
        
        @bottom-center {
          content: counter(page);
          font-size: 10pt;
          color: #999;
        }

        @bottom-left {
          content: "© 2026 Cancionero Project";
          font-size: 9pt;
          color: #bbb;
        }
      }

      /* Capítulos */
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

      /* Encabezados en contenido */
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

      /* Párrafos y listas */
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

      /* Código */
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

      /* Bloques de cita */
      blockquote {
        border-left: 4px solid #667eea;
        padding: 12px 20px;
        margin: 15px 0;
        background: #f9f9f9;
        font-style: italic;
        color: #666;
        page-break-inside: avoid;
      }

      /* Tablas */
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

      /* Enlaces */
      a {
        color: #667eea;
        text-decoration: none;
      }

      a:hover {
        text-decoration: underline;
      }

      /* Diagramas Mermaid */
      .mermaid {
        display: flex;
        justify-content: center;
        margin: 20px 0;
        page-break-inside: avoid;
      }

      svg {
        max-width: 100%;
        height: auto;
      }

      /* Imágenes */
      img {
        max-width: 100%;
        height: auto;
        margin: 15px 0;
        page-break-inside: avoid;
      }

      /* Estilos de impresión */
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
  console.log('🚀 Iniciando generación del PDF de Fundamentos...\n');

  try {
    // Paso 1: Leer y convertir todos los capítulos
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

    // Portada
    htmlContent += generateCover();

    // Tabla de contenidos
    htmlContent += generateTableOfContents(CHAPTERS);

    // Capítulos
    for (const chapter of CHAPTERS) {
      console.log(`  → Procesando: ${chapter.title}...`);
      const markdown = readMarkdownFile(chapter.file);
      if (markdown) {
        const html = convertMarkdownToHtml(markdown);
        htmlContent += generateChapterHTML(chapter, html);
      }
    }

    htmlContent += '</body></html>';

    // Paso 2: Guardar HTML temporal
    const tempHtmlPath = path.join(__dirname, '../temp-textbook.html');
    fs.writeFileSync(tempHtmlPath, htmlContent);
    console.log(`\n✅ HTML generado: ${tempHtmlPath}`);

    // Paso 3: Convertir a PDF usando Puppeteer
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

    // Esperar a que Mermaid renderice (si está disponible)
    await page.evaluate(() => {
      return new Promise((resolve) => {
        setTimeout(resolve, 2000);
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

    console.log(`\n✅ PDF generado exitosamente!`);
    console.log(`📄 Ubicación: ${outputPath}`);
    console.log(`📊 Tamaño: ${(fs.statSync(outputPath).size / 1024 / 1024).toFixed(2)} MB`);

    // Limpiar archivo temporal
    fs.unlinkSync(tempHtmlPath);
    console.log('\n🧹 Archivos temporales eliminados');

    console.log('\n✨ ¡Libro de texto generado correctamente!');
    console.log('   Contiene:');
    console.log(`   • ${CHAPTERS.length} capítulos`);
    console.log('   • Portada profesional');
    console.log('   • Índice de contenidos');
    console.log('   • Encabezados y pies de página');
    console.log('   • Formato optimizado para impresión');

    return outputPath;
  } catch (error) {
    console.error('\n❌ Error generando PDF:', error.message);
    if (error.stack) {
      console.error(error.stack);
    }
    process.exit(1);
  }
}

// Ejecutar
generatePDF().catch(console.error);
