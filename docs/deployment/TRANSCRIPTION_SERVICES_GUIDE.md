# Guía Completa: Servicios de Transcripción de Guitarra

Cancionero soporta transcripción automática de solos y arpegios en guitarra. Este documento te ayuda a elegir la mejor opción según tus necesidades, presupuesto e infraestructura.

## Tabla de Contenidos

1. [Comparativa Rápida](#comparativa-rápida)
2. [Decisión: ¿Qué Opción Elegir?](#decisión-qué-opción-elegir)
3. [Transcriptor Integrado](#transcriptor-integrado)
4. [Arquitectura de Integración](#arquitectura-de-integración)
5. [Próximos Pasos](#próximos-pasos)

---

## Comparativa Rápida

| Aspecto | Integrado | FretNet | YourMT3+ | Cloudflare | Colab |
|--------|-----------|---------|----------|-----------|-------|
| Qué transcribe | Solo/arpegios | String+Fret | MIDI | Proxy | MIDI |
| Setup | Ninguno | 15 min | 20 min | 30 min | 5 min |
| Costo | Gratis | Gratis* | Gratis* | €5-25 o gratis | Gratis |
| Hardware | CPU | GPU ideal | GPU ideal | Cloudflare | GPU Google |
| Latencia | Instant | 2-10s | 5-15s | 1-5s | 10-30s |
| Precisión | 70-80% | 85-95% | 80-90% | Depende | 80-90% |

*Gratuito si ejecutas localmente.

---

## Decisión: ¿Qué Opción Elegir?

### Usuario Casual
Usa el **transcriptor integrado** (sin configuración). Funciona inmediatamente en el navegador. DSP local + modelos ONNX + fallback Gemini.

### Con GPU en Casa
Despliega **FretNet o YourMT3+ en Docker local**. Mejor precisión, sin costos de servidor. Funciona en red local (LAN).

### Acceso Múltiples Dispositivos
Despliega en un **servidor dedicado** con HTTPS. Funciona en cualquier red. Autenticación con Bearer token.

### Cloud Integrado
Usa **Cloudflare Workers**. Mismo proveedor que Cancionero. €5-25/mes o gratis <100k req.

### Experimentar Rápido
Usa **Google Colab**. GPU NVIDIA T4 gratuita. Perfecto para testing.

---

## Transcriptor Integrado

Cancionero incluye un transcriptor **listo para usar sin configuración**:

### Qué Hace
- **Solo/Arpegios**: Detecta notas individuales
- **DSP Local**: Análisis espectral en el navegador (Essentia.js)
- **Modelos ONNX**: Basic Pitch + SwiftF0 en WASM
- **Fallback IA**: Gemini API como alternativa (opcional)

### Verificar que Funciona

1. Abre Cancionero
2. Busca canción con audio
3. Abre panel de Audio → Detector
4. Click en "Transcribir solo/arpegios"
5. Resultado en ~2-5 segundos

---

## Arquitectura de Integración

### Flujo General

```
[Cancionero Front-end]
       ↓
[/api/transcribe-guitar-tab/external]
       ↓
[Backend Express valida + reenvía]
       ↓
[Microservicio Externo]
       ↓
[Response normalizado]
       ↓
[UI muestra tabs]
```

### Variables de Entorno

```env
GUITAR_TRANSCRIBER_URL="http://localhost:8000"
GUITAR_TRANSCRIBER_MODEL="fretnet"
GUITAR_TRANSCRIBER_TOKEN=""
```

### Endpoints API

```bash
GET /api/transcribe-guitar-tab/external/status

POST /api/transcribe-guitar-tab/external
Body: multipart/form-data
- audio: <archivo .wav/.mp3>
- mode: auto | solo | arpeggio
```

---

## Próximos Pasos

1. [TRANSCRIPTION_FRETNET.md](TRANSCRIPTION_FRETNET.md)
2. [TRANSCRIPTION_YOURMT3.md](TRANSCRIPTION_YOURMT3.md)
3. [TRANSCRIPTION_CLOUDFLARE.md](TRANSCRIPTION_CLOUDFLARE.md)
4. [TRANSCRIPTION_LOCAL_LAN.md](TRANSCRIPTION_LOCAL_LAN.md)
5. [TRANSCRIPTION_DOCKER.md](TRANSCRIPTION_DOCKER.md)
6. [TRANSCRIPTION_PRICING.md](TRANSCRIPTION_PRICING.md)

---

Versión: 2.71.0
