# 📚 Libros de Texto Generados - Cancionero

¡Se han generado exitosamente dos versiones profesionales de PDF listos para imprimir y encuadernar!

## 📄 Archivos Generados

### 1. **Fundamentos_Cancionero.pdf** (1.1 MB)
Versión completa con los 8 capítulos fundamentales, ideal para aprender los conceptos básicos.

**Contenido:**
- 📖 Introducción al proyecto
- 🚀 Inicio rápido y primeros pasos
- ⚙️ Configuración desde cero
- 👥 Manual completo del usuario
- ⌨️ Referencia de atajos de teclado
- ✨ Características principales
- 🛠️ Guía de desarrollo y arquitectura
- 🏗️ Arquitectura detallada de componentes

**Uso ideal:** Estudiar, referencia rápida, aprendizaje estructurado

---

### 2. **Cancionero_Documentacion_Completa.pdf** (2.0 MB)
Documentación exhaustiva con 13 capítulos organizados en 4 secciones temáticas.

**Contenido por sección:**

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

**Uso ideal:** Referencia completa, documentación de archivo, desarrollo avanzado

---

## 🎨 Características de Formato

Ambos PDFs incluyen:

✅ **Portada Profesional**
   - Gradiente de color (#667eea → #764ba2)
   - Metadatos (versión, fecha)
   - Descripción del proyecto

✅ **Índice Automático**
   - Tabla de contenidos clickeable
   - Organizado por secciones (en versión completa)
   - Numeración de capítulos

✅ **Encabezados y Pies de Página**
   - Título del documento en el encabezado
   - Número de página en el pie
   - Copyright del proyecto

✅ **Tipografía Profesional**
   - Fuente: Segoe UI
   - Cuerpo: 10.5pt-11pt
   - Espaciado: 1.55-1.6 de altura de línea

✅ **Estilos Consistentes**
   - Títulos y secciones diferenciadas
   - Código fuente con fondo gris
   - Tablas con encabezados coloreados
   - Bloques de cita con bordes

✅ **Optimizado para Impresión**
   - Formato A4 (210mm × 297mm)
   - Márgenes: 2.5cm (superior/inferior), 2cm (lateral)
   - Fondo blanco para economizar tinta
   - Colores y contraste optimizados

---

## 🔧 Generación de PDFs

### Comando Rápido (Fundamentos)
```bash
npm run generate-textbook
```

### Comando Versión Mejorada (Con soporte Mermaid)
```bash
npm run generate-textbook-improved
```

### Comando Versión Completa
```bash
npm run generate-textbook-full
```

---

## 📋 Especificaciones Técnicas

| Aspecto | Detalles |
|---------|----------|
| **Formato** | PDF 1.4 |
| **Tamaño de Página** | A4 (210 × 297 mm) |
| **Márgenes** | 2.5cm (top/bot) + 2cm (lat) |
| **Tipografía** | Segoe UI, 10.5-11pt |
| **Paleta** | Gradiente #667eea-#764ba2 |
| **Encabezado** | "Cancionero - Fundamentos y Referencia" |
| **Pie de Página** | Número de página + Copyright |
| **Renderizado** | Puppeteer + markdown-it |
| **Versión del Proyecto** | 2.19.1 |

---

## 🖨️ Recomendaciones de Impresión

### Configuración Óptima
1. **Papel**: A4 (80g/m²)
2. **Modo Color**: A color para mejor experiencia visual (gradiente de portada)
3. **Calidad**: Normal/Alta
4. **Orientación**: Vertical
5. **Escala**: 100% (sin reducir)
6. **Márgenes**: Dejar los predeterminados (ya incluidos en PDF)

### Encuadernación
1. **Tipo**: Espiral o canutillos (recomendado)
2. **Acabado**: Portada plastificada (opcional)
3. **Número de Copias**: 1-50 (según necesidad)

---

## 🛠️ Scripts Disponibles

Todos los scripts están en la carpeta `/scripts`:

```
scripts/
├── generate-textbook-pdf.js      (Versión básica)
├── generate-textbook-pdf-v2.js   (Versión mejorada con Mermaid)
├── generate-textbook-pdf-full.js (Versión completa)
└── ...
```

### Para Desarrolladores: Personalizar

Edita el array `CHAPTERS` en cualquier script para:
- Agregar más capítulos
- Cambiar el orden
- Renumerar secciones
- Modificar títulos

Ejemplo:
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

---

## 📦 Dependencias

Los scripts usan:
- **puppeteer** (1.1 MB) - Renderizado HTML→PDF
- **markdown-it** (ya incluida) - Procesamiento Markdown
- **@mermaid-js/mermaid-cli** (opcional) - Renderización de diagramas

---

## ✨ Características Especiales

### Versión Mejorada (v2)
- ✅ Detecta y renderiza diagramas Mermaid como SVG
- ✅ Mejor manejo de código fuente
- ✅ Soporte para diagramas complejos

### Versión Completa
- ✅ Organización por secciones temáticas
- ✅ Más capítulos de contenido
- ✅ Referencia exhaustiva
- ✅ Incluso documentación técnica avanzada

---

## 🐛 Solución de Problemas

| Problema | Solución |
|----------|----------|
| PDF vacío | Verifica que los archivos `.md` existan en `/docs` |
| Diagramas no renderizados | Instala `@mermaid-js/mermaid-cli`: `npm install -D @mermaid-js/mermaid-cli` |
| Error de Puppeteer en Linux | El script ya incluye flags `--no-sandbox` |
| PDF cortado | Verifica márgenes en la configuración de impresora |
| Fuentes incorrectas | Algunos sistemas no tienen Segoe UI instalada (fallback a genérica) |

---

## 📊 Estadísticas

### Fundamentos_Cancionero.pdf
- **Capítulos**: 8
- **Páginas**: 8+
- **Tamaño**: 1.1 MB
- **Tiempo generación**: ~15 segundos

### Cancionero_Documentacion_Completa.pdf
- **Capítulos**: 13
- **Secciones**: 4
- **Páginas**: 8+
- **Tamaño**: 2.0 MB
- **Tiempo generación**: ~20 segundos

---

## 🎯 Próximos Pasos

1. **Descargar**: Los PDFs están listos en `/docs`
2. **Revisar**: Abre en Adobe Reader o navegador web
3. **Imprimir**: Usa la configuración recomendada arriba
4. **Encuadernar**: Lleva a un encuadernador local
5. **Compartir**: Distribuye entre el equipo

---

## 📝 Notas

- Los PDFs se regeneran cada vez que ejecutas el script
- El HTML temporal se elimina automáticamente
- Los archivos Markdown se leen directamente del repositorio
- Cambios en `/docs` se reflejarán la próxima ejecución

---

**Generado**: 2026-12-05  
**Versión**: 2.0  
**Estado**: ✅ Producción  

**Generador**: Copilot SWE Agent + Puppeteer + markdown-it
