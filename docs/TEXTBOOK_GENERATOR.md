# 📚 Generador de Libro de Texto - Cancionero

Generador automatizado de PDFs profesionales a partir de documentación Markdown con soporte para:

- ✨ **Portada personalizada** con gradiente y metadatos
- 📋 **Índice automático** de contenidos
- 📖 **Formato de libro de texto** con encabezados/pies de página
- 🎨 **Diagramas Mermaid** renderizados como SVG
- 🖨️ **Optimizado para impresión** y encuadernación
- 📱 **Responsive** con tipografía profesional

## Uso Rápido

### Generar PDF básico (8 capítulos fundamentales)

```bash
npm run generate-textbook
```

### Generar PDF extendido (con todos los documentos)

```bash
npm run generate-textbook-full
```

## Configuración

Los scripts están en `/scripts`:

- `generate-textbook-pdf.js` - Versión básica con 8 capítulos
- `generate-textbook-pdf-v2.js` - Versión mejorada con soporte Mermaid
- `generate-textbook-pdf-full.js` - Versión completa con todos los documentos

## Capítulos Incluidos (Versión Básica)

1. **Introducción** - Visión general del proyecto
2. **Inicio Rápido** - Primeros pasos
3. **Configuración desde Cero** - Setup completo
4. **Manual del Usuario** - Guía completa de uso
5. **Atajos de Teclado** - Referencia de comandos
6. **Características Principales** - Features destacadas
7. **Desarrollo y Arquitectura** - Para desarrolladores
8. **Arquitectura de Componentes** - Detalles técnicos

## Especificaciones del PDF

- **Formato**: A4 (210mm × 297mm)
- **Márgenes**: 2.5cm superior/inferior, 2cm izquierda/derecha
- **Tipografía**: Segoe UI, 11pt cuerpo
- **Colores**: Gradiente #667eea-#764ba2 (portada)
- **Encabezado**: "Cancionero - Fundamentos y Referencia"
- **Pie de página**: Número de página + Copyright

## Ubicación del Archivo

```
docs/Fundamentos_Cancionero.pdf
```

## Requisitos

- Node.js 16+
- Puppeteer (descargado automáticamente)
- markdown-it (procesamiento de Markdown)
- @mermaid-js/mermaid-cli (renderización de diagramas, opcional)

## Características Avanzadas

### Soporte para Diagramas Mermaid

Los diagramas Mermaid se renderizarán automáticamente como SVG embebido:

```markdown
\`\`\`mermaid
graph TD
    A --> B --> C
\`\`\`
```

### Personalización

Para añadir más capítulos, edita el array `CHAPTERS` en el script:

```javascript
const CHAPTERS = [
  {
    title: 'Mi Capítulo',
    file: 'docs/mi-archivo.md',
    number: 9,
  },
  // ...
];
```

## Solución de Problemas

### El PDF está vacío
Verifica que los archivos Markdown en `docs/` existan y contengan contenido.

### Los diagramas Mermaid no se ven
Instala @mermaid-js/mermaid-cli:
```bash
npm install -D @mermaid-js/mermaid-cli
```

### Error de Puppeteer
En sistemas Linux sin GUI, Puppeteer necesita flags especiales (ya configurados en el script).

## Tipografía y Estilos

| Elemento | Tamaño | Peso |
|----------|--------|------|
| Portada | 54pt | Bold |
| Título Capítulo | 24pt | Bold |
| H1 | 20pt | Bold |
| H2 | 16pt | Bold |
| Cuerpo | 11pt | Normal |
| Código | 9.5pt | Monospace |

## Automatización CI/CD

Para generar automáticamente en cada release, añade a tu workflow:

```yaml
- name: Generate Textbook PDF
  run: npm run generate-textbook
```

## Créditos

Generado por Copilot SWE Agent - Diciembre 2026

---

**Última actualización**: 2026-12-05  
**Versión**: 2.0  
**Estado**: ✅ Producción
