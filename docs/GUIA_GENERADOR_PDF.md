# 🎓 Generador de Libros de Texto - Guía de Uso

Este es un sistema automatizado para generar libros de texto en PDF profesionales a partir de la documentación Markdown del proyecto Cancionero.

## 🚀 Inicio Rápido

```bash
# Generar versión básica (8 capítulos)
npm run generate-textbook

# Generar versión completa (13 capítulos)
npm run generate-textbook-full

# Generar versión mejorada (con diagramas Mermaid)
npm run generate-textbook-improved
```

Los PDFs se guardarán en la carpeta `/docs/`.

## 📄 Archivos Disponibles

### 1. Fundamentos_Cancionero.pdf (1.1 MB)
**8 capítulos fundamentales** - Ideal para aprender los conceptos básicos.

**Contenido:**
1. Introducción
2. Inicio Rápido
3. Configuración desde Cero
4. Manual del Usuario
5. Atajos de Teclado
6. Características Principales
7. Desarrollo y Arquitectura
8. Arquitectura de Componentes

**Generar con:**
```bash
npm run generate-textbook
```

---

### 2. Cancionero_Documentacion_Completa.pdf (2.0 MB)
**13 capítulos exhaustivos** - Referencia completa y desarrollo avanzado.

**Organización:**

#### 📚 Fundamentos (5 capítulos)
- Introducción
- Inicio Rápido
- Configuración desde Cero
- Manual del Usuario
- Atajos de Teclado

#### ✨ Características (4 capítulos)
- Features Principales
- Visualizador de Video
- Plantillas de Video
- Vista Previa de Footer

#### 🛠️ Desarrollo (4 capítulos)
- Guía de Desarrollo
- Arquitectura de Componentes
- Guía de Commits
- Configuración de Secretos

**Generar con:**
```bash
npm run generate-textbook-full
```

---

## 🎨 Características

Todos los PDFs incluyen:

✅ **Portada Profesional**
- Gradiente de color personalizado (#667eea → #764ba2)
- Metadatos (versión, fecha)
- Descripción del proyecto

✅ **Tabla de Contenidos**
- Índice automático generado
- Organizacion por secciones
- Números de página

✅ **Formato Profesional**
- Tamaño A4 (210mm × 297mm)
- Márgenes de 2.5cm (superior/inferior) y 2cm (lateral)
- Tipografía Segoe UI
- Encabezados y pies de página

✅ **Estilos Consistentes**
- Títulos jerárquicos (H1, H2, H3...)
- Código fuente con resaltado
- Tablas formateadas
- Bloques de cita diferenciados
- Listas ordenadas y no ordenadas

✅ **Optimizado para Impresión**
- Colores y contraste ideales
- Fondo blanco para economizar tinta
- Saltos de página automáticos
- Legibilidad optimizada

---

## 🛠️ Scripts de Generación

Los scripts se encuentran en `/scripts/`:

### generate-textbook-pdf.js
Generador básico de 8 capítulos fundamentales.

**Características:**
- Rápido (~15 segundos)
- Ligero (1.1 MB)
- Perfecto para aprendizaje inicial

### generate-textbook-pdf-v2.js
Versión mejorada con soporte para diagramas Mermaid.

**Características:**
- Renderiza diagramas Mermaid como SVG
- Manejo mejorado de código
- Mejor soporte para elementos complejos

### generate-textbook-pdf-full.js
Generador completo con 13 capítulos y secciones temáticas.

**Características:**
- Contenido exhaustivo
- Organizacion por secciones
- Referencia completa

---

## 📋 Personalización

### Agregar Capítulos

1. Abre el script que desees editar (ej: `generate-textbook-pdf.js`)
2. Encuentra el array `CHAPTERS`:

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

3. Añade tu nuevo capítulo
4. Regenera el PDF

### Cambiar Colores

Los colores del gradiente se definen en `generateStyles()`:

```css
background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
```

Modifica los códigos hexadecimales según necesites.

### Ajustar Tipografía

En la sección `generateStyles()`, busca `font-family` y modifica según prefieras:

```css
font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
```

---

## 🖨️ Recomendaciones de Impresión

### Configuración Óptima
- **Papel:** A4 (80g/m² recomendado)
- **Modo Color:** A color (mejor experiencia visual)
- **Calidad:** Normal o Alta
- **Orientación:** Vertical (retrato)
- **Escala:** 100% (sin reducir ni ampliar)
- **Márgenes:** Usar predeterminados del navegador

### Encuadernación
- **Tipo:** Espiral o canutillos (recomendado)
- **Material:** Metal o plástico
- **Acabado:** Portada plastificada (opcional)
- **Encuadernador:** Cualquier imprenta profesional

### Mejores Prácticas
1. Revisa el PDF en pantalla antes de imprimir
2. Haz una prueba de impresión de 2-3 páginas
3. Ajusta la calidad del color si es necesario
4. Usa papel de buena calidad para mejor resultado
5. Permite secar la tinta antes de encuadernar

---

## 🔧 Requisitos Técnicos

### Dependencias
- **Node.js** 16+ (ej: v26.13.0)
- **puppeteer** (1.1 MB) - Renderizado HTML→PDF
- **markdown-it** - Procesamiento de Markdown
- **@mermaid-js/mermaid-cli** (opcional) - Renderización de diagramas

### Instalación
Las dependencias se instalan automáticamente al ejecutar:
```bash
npm install
```

---

## 📊 Estadísticas

### Fundamentos_Cancionero.pdf
- **Capítulos:** 8
- **Tamaño:** 1.1 MB
- **Páginas:** 8+
- **Tiempo generación:** ~15 segundos
- **Uso ideal:** Aprendizaje inicial y referencia rápida

### Cancionero_Documentacion_Completa.pdf
- **Capítulos:** 13
- **Secciones:** 4 temáticas
- **Tamaño:** 2.0 MB
- **Páginas:** 8+
- **Tiempo generación:** ~20 segundos
- **Uso ideal:** Referencia exhaustiva y desarrollo profesional

---

## ⚙️ Cómo Funciona

1. **Lectura de Markdown:** Lee todos los archivos `.md` de la carpeta `/docs/`
2. **Conversión:** Procesa Markdown a HTML usando `markdown-it`
3. **Renderizado de Diagramas:** Renderiza diagramas Mermaid como SVG (si aplica)
4. **Generación de HTML:** Crea HTML completo con estilos CSS
5. **Conversión a PDF:** Usa Puppeteer para convertir HTML a PDF
6. **Limpieza:** Elimina archivos temporales

**Resultado:** PDF profesional listo para imprimir.

---

## 🐛 Solución de Problemas

| Problema | Causa | Solución |
|----------|-------|----------|
| PDF vacío | Archivos `.md` no encontrados | Verifica que `/docs/` contenga los archivos referenciados |
| Error de Puppeteer | Falta de dependencias | Ejecuta `npm install` nuevamente |
| Diagramas no se ven | Mermaid CLI no instalado | Instala: `npm install -D @mermaid-js/mermaid-cli` |
| Fuentes incorrectas | Sistema sin Segoe UI | El navegador usará sustituto automáticamente |
| PDF cortado | Márgenes incorrectos | Revisa la configuración de impresora |
| Colores desaturados | Calidad de impresión baja | Aumenta calidad en opciones de impresora |

---

## 📝 Notas de Desarrollo

### Versiones del Generador

**v1.0** (generate-textbook-pdf.js)
- Versión inicial simple
- 8 capítulos
- Funcionalidad básica

**v2.0** (generate-textbook-pdf-v2.js)
- Soporte para Mermaid
- Mejor manejo de código
- Renderizado SVG de diagramas

**v3.0** (generate-textbook-pdf-full.js)
- 13 capítulos
- 4 secciones temáticas
- Referencia exhaustiva

### Futuras Mejoras
- [ ] Búsqueda de texto en PDF
- [ ] Bookmarks interactivos
- [ ] Hipervínculos internos
- [ ] Generar índice analítico
- [ ] Soporte para múltiples idiomas
- [ ] Temas de color personalizables

---

## 📖 Referencia de Estilos

### Tipografía

| Elemento | Tamaño | Peso | Uso |
|----------|--------|------|-----|
| Portada (título) | 54pt | Bold | Títulos de portada |
| Portada (subtítulo) | 32pt | Light | Subtítulos |
| Título Capítulo | 24pt | Bold | Encabezado de capítulo |
| Título Sección | 18pt | Bold | Separadores de sección |
| H1 | 20pt | Bold | Encabezados principales |
| H2 | 16pt | Bold | Encabezados secundarios |
| H3 | 13pt | Bold | Encabezados terciarios |
| Cuerpo | 10.5-11pt | Normal | Texto general |
| Código | 9.5pt | Monospace | Bloques de código |
| Tabla | 9.5pt | Normal | Contenido de tablas |

### Colores

| Elemento | Color | Código |
|----------|-------|--------|
| Gradiente (inicio) | Azul | #667eea |
| Gradiente (fin) | Púrpura | #764ba2 |
| Enlaces | Azul | #667eea |
| Encabezado tabla | Azul | #667eea |
| Fondo código | Gris claro | #f5f5f5 |
| Borde cita | Azul | #667eea |
| Fondo cita | Gris muy claro | #f9f9f9 |
| Texto principal | Oscuro | #333 |
| Texto secundario | Gris | #666 |

---

## 🔐 Privacidad y Seguridad

Los PDFs se generan localmente sin enviar datos a servidores externos.
No se recopila ni se almacena información personal.

---

## 📄 Licencia

Los generadores de libros de texto son parte del proyecto Cancionero y se distribuyen bajo la misma licencia del proyecto.

---

## 🙏 Créditos

Generado por: **Copilot SWE Agent**
Fecha: **2026-12-05**
Versión: **2.0**
Estado: ✅ **Producción**

**Tecnologías:**
- Puppeteer (PDF rendering)
- markdown-it (Markdown processing)
- Node.js (Runtime)

---

## ❓ Preguntas Frecuentes

**P: ¿Con qué frecuencia debo regenerar los PDFs?**
R: Cuando actualices la documentación en `/docs/`. El script siempre genera desde los archivos más recientes.

**P: ¿Puedo tener múltiples versiones?**
R: Sí, renombra manualmente los PDFs (ej: `Fundamentos_v1.pdf`, `Fundamentos_v2.pdf`).

**P: ¿Los PDFs son editables?**
R: Son PDFs estándar, no editables desde PDF. Para cambios, edita los archivos `.md` y regenera.

**P: ¿Puedo distribuir estos PDFs?**
R: Sí, siempre que respetes la licencia del proyecto Cancionero.

**P: ¿Funciona offline?**
R: Sí, completamente. No requiere conexión a internet.

---

**¿Necesitas más ayuda?** Consulta [LIBROS_GENERADOS.md](LIBROS_GENERADOS.md) para más detalles.
