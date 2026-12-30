# 🎵 Cancionero de Versos Perdidos

> **Canciones de autor, letras íntimas y poesía acústica.**  
> *Versos que se perdieron un día y regresaron convertidos en canciones. Canciones propias, letras íntimas y pequeñas verdades hechas de guitarra, memoria y poesía.*

Aplicación web moderna desarrollada en **React 19**, **Vite** y **Tailwind CSS**, diseñada como un archivo vivo de composiciones musicales para cantautores e instrumentistas.

---

## 🚀 Comienza Aquí

* **📖 Manual de Usuario**: Lee el [Manual de Usuario de la Aplicación](docs/getting-started/MANUAL_USUARIO.md) (catálogo, ficha de canción, acordes, herramientas de autor y vídeo)
* **🎬 Estudio de Vídeo Musical**: Consulta la [Guía del Generador de Vídeo](docs/features/VIDEO_VISUALIZER.md) y cómo crear [Plantillas JSON de Vídeo](docs/features/VIDEO_TEMPLATES.md)
* **🛠️ Instalar desde cero**: Lee la [Guía Rápida de Configuración desde Cero](docs/getting-started/CONFIGURACION_DESDE_CERO.md) (GitHub, secretos, Gemini, Spotify, Google Drive)
* **👤 Despliegue rápido**: Lee la [Guía de Inicio Rápido (Despliegue & SEO)](docs/getting-started/QUICKSTART.md)
* **⌨️ Atajos útiles**: Consulta los [Atajos de Teclado](docs/getting-started/KEYBOARD_SHORTCUTS_GUIDE.md)
* **🔗 Despliegue**: Ve a [Despliegue en GitHub Pages](docs/deployment/README_DEPLOYMENT.md)

---

## ✨ Características Principales

* 🎼 **Visor interactivo de acordes y letras** con transposición en tiempo real, cejilla, diagramas (guitarra/ukelele/piano), metrónomo, afinador y modo escenario.
* 🔍 **Búsqueda instantánea y filtros avanzados** por título, versos, tonalidad, rango BPM, audio/LRC, etiquetas y plataforma.
* 🎛️ **Tres modos de visualización**: Tarjetas, Lista ampliada y Tabla de atril.
* 🎬 **Estudio de Vídeo Musical multiformato** (`16:9`, `16:10`, `4:3`, `1:1`, `4:5`, `9:16`) basado en plantillas JSON extensibles, portada del disco, karaoke LRC, acordes *play-along*, forma de onda y 7 visualizaciones reactivas.
* 🎧 **Integración multimedia** con Spotify, Apple Music, YouTube, SoundCloud, Google Drive y múltiples tomas de audio.
* 📦 **Sincronización Git** con commits y push automáticos.
* 🏷️ **Renombrado de archivos Markdown** con control de versiones y exportación Cancionero PDF / ChordPro / MIDI.
* 🎙️ **Detector automático de audio** (IA + DSP) para BPM, tonalidad, acordes y sincronización LRC por sílabas.
* 🔐 **Seguridad sin secretos**: Autenticación de autor segura sin credenciales en el código.

---

## 📚 Documentación Completa

La documentación está organizada por categorías en el directorio `/docs`:

### 🎯 Por Rol

| Rol | Documentación |
|-----|---------------|
| **Usuario** | [Manual de Usuario](docs/getting-started/MANUAL_USUARIO.md) y [Getting Started](docs/getting-started/) |
| **Vídeo y Plantillas** | [Estudio de Vídeo](docs/features/VIDEO_VISUALIZER.md) y [Plantillas JSON](docs/features/VIDEO_TEMPLATES.md) |
| **Desarrollador** | [Development](docs/development/) → Configuración, commits, implementación |
| **Diseñador** | [Styling](docs/styling/) → Sistema CSS, variables, arquitectura visual |
| **DevOps** | [Deployment](docs/deployment/) → GitHub Pages, Cloudflare, SEO |

### 📖 Índice de Documentación

- **[Manual de Usuario](docs/getting-started/MANUAL_USUARIO.md)** - Guía completa de uso de la aplicación
- **[Estudio de Vídeo y Plantillas JSON](docs/features/VIDEO_VISUALIZER.md)** - Generación de vídeo multiformato y [creación de plantillas JSON](docs/features/VIDEO_TEMPLATES.md)
- **[Getting Started](docs/getting-started/)** - Inicio rápido, atajos, cheatsheets
- **[Features](docs/features/)** - Características detalladas y previsualizaciones
- **[Development](docs/development/)** - Configuración, secretos, guía de commits
- **[Deployment](docs/deployment/)** - GitHub Pages, Cloudflare, SEO
- **[Styling](docs/styling/)** - Sistema CSS, variables, arquitectura de estilos
- **[Accessibility](docs/accessibility/)** - Accesibilidad, pruebas, contribuciones
- **[Automation](docs/automation/)** - Versionado, changelog, flujos de trabajo
- **[Content](docs/content/)** - Gestión de contenido, metadatos
- **[Changelog](docs/changelog/)** - Historial de versiones y cambios

---

## 💻 Inicio Rápido

```bash
# Instalar dependencias
npm install

# Ejecutar tests unitarios
npm test

# Desarrollo local
npm run dev

# Compilar para producción
npm run build

# Previsualizar compilación
npm run preview
```

El servidor estará en `http://localhost:3000`.

---

## 🎸 Servicios Externos Opcionales de Transcripción (FretNet / YourMT3+)

El transcriptor de solos y arpegios funciona en local sin configuración adicional (DSP local, Basic Pitch ONNX, SwiftF0 ONNX y Gemini opcional). Si además quieres acoplar un microservicio dedicado de transcripción polifónica en tu **red local** o en un **servidor/cloud externo**, el proxy del backend soporta los siguientes proyectos:

* **FretNet** *(cuerda y traste nativos — 0 = `e` aguda .. 5 = `E` grave)*: [cwitkowitz/guitar-transcription-continuous](https://github.com/cwitkowitz/guitar-transcription-continuous)
* **YourMT3+** *(transcripción multitarea/polifónica MIDI)*: [mimbres/YourMT3](https://github.com/mimbres/YourMT3) · checkpoints en [Hugging Face (`mimbres/YourMT3`)](https://huggingface.co/mimbres/YourMT3)

### 📖 Guías de Transcripción

Para desplegar un servicio de transcripción, consulta la documentación detallada:

* **[Comparativa de Servicios](docs/deployment/TRANSCRIPTION_SERVICES_GUIDE.md)** - FretNet vs YourMT3+, ventajas y desventajas
* **[Opciones Gratuitas](docs/deployment/TRANSCRIPTION_PRICING.md)** - Análisis de costos y serv. free tier
* **[Red Local (LAN)](docs/deployment/TRANSCRIPTION_LOCAL_LAN.md)** - Levanta el servicio en tu red local
* **[Despliegue en Cloudflare Workers](docs/deployment/TRANSCRIPTION_CLOUDFLARE.md)** - Integración serverless
* **[Docker Container](docs/deployment/TRANSCRIPTION_DOCKER.md)** - Containerización con Docker Compose
* **[FretNet Específico](docs/deployment/TRANSCRIPTION_FRETNET.md)** - Configuración completa de FretNet
* **[YourMT3+ Específico](docs/deployment/TRANSCRIPTION_YOURMT3.md)** - Configuración completa de YourMT3+

### Variables de Entorno en el Servidor

Puedes preparar la URL y el modelo desde el **Asistente de Setup → FretNet / MT3** y añadir el token únicamente en el `.env` del servidor (nunca en el navegador ni en Git):

```env
# Ejemplo en red local (LAN)
GUITAR_TRANSCRIBER_URL="http://192.168.1.50:8000"
# O en servidor / cloud externo con HTTPS
# GUITAR_TRANSCRIBER_URL="https://tu-transcriptor.ejemplo.com"

GUITAR_TRANSCRIBER_MODEL="fretnet"   # fretnet | yourmt3 | generic
GUITAR_TRANSCRIBER_TOKEN=""          # Opcional: token Bearer enviado en Authorization
```

### Configuración Según Tu Escenario

**Red local (LAN)**: Levanta el servicio escuchando en `0.0.0.0:<puerto>` en una máquina con GPU/CPU dedicada. Consulta [Red Local (LAN)](docs/deployment/TRANSCRIPTION_LOCAL_LAN.md) para instrucciones completas.

**Servidor / cloud externo**: Despliega con **HTTPS** y configura `GUITAR_TRANSCRIBER_TOKEN`. Consulta:
  - [Cloudflare Workers](docs/deployment/TRANSCRIPTION_CLOUDFLARE.md) para serverless
  - [Docker Container](docs/deployment/TRANSCRIPTION_DOCKER.md) para tu propio servidor

### Contrato HTTP Esperado por el Proxy (`/transcribe`)

El backend del cancionero expone `GET /api/transcribe-guitar-tab/external/status` y `POST /api/transcribe-guitar-tab/external`, reenviando la petición a:

* **Endpoint**: `POST ${GUITAR_TRANSCRIBER_URL}/transcribe`
* **Cabecera opcional**: `Authorization: Bearer ${GUITAR_TRANSCRIBER_TOKEN}`
* **Cuerpo `multipart/form-data`**: `audio` (archivo), `mode` (`auto` | `arpeggio` | `solo`), `tuning`, `tempo`, `timeSignature`, `model`
* **Respuesta JSON**: admite tanto `steps[]` agrupados por instante como una lista plana de notas con `stringIndex`/`string` (0–5) + `fret` (0–24) para FretNet, o `midi`/`pitch`/`midiNote` (28–96) para YourMT3+:

```json
{
  "model": "fretnet",
  "mode": "solo",
  "steps": [
    {
      "timeSec": 0.5,
      "durationSec": 0.25,
      "notes": [{ "stringIndex": 2, "fret": 7, "technique": "bend" }]
    }
  ]
}
```

### Comprobación Rápida

```bash
curl http://localhost:3000/api/transcribe-guitar-tab/external/status
```

Para guías de deploymentdetalladas, consulta [docs/deployment/TRANSCRIPTION_*.md](docs/deployment/)

---

## 🔐 Autenticación del Autor

* El repositorio es 100% público y seguro sin guardar credenciales.
* Los autores introducen su Personal Access Token directamente en el navegador.
* El acceso se verifica automáticamente contra la API de GitHub.
* Los tokens se guardan solo localmente en el navegador (`sessionStorage`/`localStorage`).

→ [Más detalles en la documentación de despliegue](docs/deployment/README_DEPLOYMENT.md)

---

## 📂 Estructura del Proyecto y Arquitectura SOLID

→ Para una guía técnica detallada de la arquitectura de componentes y patrones SOLID, consulta **[Arquitectura de Componentes SOLID](docs/development/COMPONENT_ARCHITECTURE.md)**.

```text
├── .github/workflows/          # GitHub Actions (despliegue automático)
├── src/                        # Código fuente (React 19, Vite, Tailwind CSS)
│   ├── components/             # Componentes organizados por dominio
│   │   ├── layout/             # Shell visual (Header, Footer, SkipLink, AppLayout)
│   │   ├── catalog/            # Catálogo, filtros, vistas en cuadrícula/atril
│   │   ├── modals/             # Diálogos y modales globales (AppModals)
│   │   ├── audio/              # Reproductores, DSP, métrica y sincronización LRC
│   │   ├── video/              # Estudio de Vídeo Musical e inspector de plantillas
│   │   ├── routing/            # Enrutador de vistas (AppRouter)
│   │   ├── auth/               # Guardias de acceso para autor
│   │   └── seo/                # Metadatos dinámicos y OpenGraph
│   ├── lib/video/              # Motor de vídeo Canvas, timeline y plantillas JSON (*.json)
│   ├── hooks/                  # Custom hooks desacoplados (useSongCatalog, etc.)
│   ├── pages/                  # Vistas y páginas completas independientes
│   ├── context/                # Contextos de React (Theme, Auth, Navigation)
│   ├── services/               # Servicios Git y persistencia en disco/Storage
│   └── utils/                  # Utilidades de transposición, PDF y parseo
├── test/                       # Batería de pruebas unitarias (Node.js test runner)
├── songs/                      # Catálogo de canciones en formato Markdown
├── docs/                       # 📖 Documentación estructurada
├── public/                     # Archivos estáticos y catálogo generado
├── package.json                # Dependencias, scripts y configuración
└── package-lock.json           # Bloqueo de versiones sincronizado para despliegues
```

---

## 📝 Documentation Maintenance

Documentation is maintained synchronized with code changes. All documentation files are in the `/docs` directory.

### For AI Assistants and Contributors

- **Copilot Users:** [Copilot Documentation Guide](docs/COPILOT_INSTRUCTIONS.md) - Step-by-step instructions for maintaining docs during Copilot sessions
- **Google AI Studio Users:** [Google AI Studio Instructions](docs/GOOGLE_AI_STUDIO_INSTRUCTIONS.md) - Detailed prompts and workflow for documentation generation
- **General Maintenance:** [Documentation Maintenance Guide](docs/DOCUMENTATION_MAINTENANCE.md) - When and how to update documentation
- **Style Guide:** [Documentation Style Guide](docs/DOCUMENTATION_GUIDE.md) - Formatting, conventions, and best practices

### Key Rules for Documentation

1. All documentation files go in `/docs` organized by category
2. Markdown format (.md) with no emojis in text content
3. Include both functional descriptions and developer technical details
4. Update documentation simultaneously with code changes
5. Include screenshots/videos for user-facing features using Playwright
6. Maintain cross-references between related documentation

### Quick Links for Specific Roles

| Role | Start Here |
|------|-----------|
| New User | [Getting Started](docs/getting-started/QUICKSTART.md) |
| Developer | [Development Setup](docs/development/README.md) |
| Contributor | [Commit Guide](docs/development/COMMIT_GUIDE.md) |
| DevOps | [Deployment Guide](docs/deployment/README.md) |
| Designer | [CSS System](docs/styling/CSS_DESIGN_SYSTEM.md) |
| Maintaining Docs | [Maintenance Guide](docs/DOCUMENTATION_MAINTENANCE.md) |

---

## 📄 License

Song content and lyrics © by the author. Application code available under MIT license.
