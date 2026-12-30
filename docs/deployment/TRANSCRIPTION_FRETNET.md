# Implementación de FretNet en Cancionero

FretNet es un modelo especializado en transcripción de guitarra que detecta **string exacto y fret** en tiempo real, produciendo tablaturas precisas.

## Qué es FretNet

- **Especialidad**: Detección de string (0-5) + fret (0-24)
- **Entrada**: Audio en WAV/MP3
- **Salida**: String + Fret coordinates (formato guitarra nativo)
- **Precisión**: 85-95% en audio limpio
- **Licencia**: MIT (open source)
- **GitHub**: https://github.com/cwitkowitz/guitar-transcription-continuous

---

## Requisitos

### Hardware
- **Mínimo**: CPU dual-core (2+ GHz), 4GB RAM
- **Recomendado**: GPU NVIDIA (CUDA 11.8+), 8GB RAM+

### Software
- Python 3.9+
- PyTorch (CPU o GPU)
- librosa, scipy, numpy
- FastAPI o Flask (para API wrapper)

---

## Instalación

### 1. Clonar el Repositorio

```bash
git clone https://github.com/cwitkowitz/guitar-transcription-continuous.git
cd guitar-transcription-continuous
pip install -r requirements.txt
```

### 2. Descargar Modelos Pre-entrenados

```bash
# El repo incluye script de descarga
python scripts/download_model.py

# Verifica que los modelos estén en:
ls checkpoints/
```

### 3. Crear API Wrapper

Crea `fretnet_api.py`:

```python
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.responses import JSONResponse
import librosa
import numpy as np
import torch
from your_fretnet_model import FretNetModel

app = FastAPI()
model = FretNetModel.load("checkpoints/best_model.pt")

@app.post("/transcribe")
async def transcribe(audio: UploadFile = File(...), mode: str = Form("auto")):
    contents = await audio.read()
    y, sr = librosa.load(contents, sr=16000)
    
    # Run FretNet
    string_indices, frets = model.transcribe(y, sr)
    
    # Normalize to Cancionero format
    steps = []
    for time, (string_idx, fret) in enumerate(zip(string_indices, frets)):
        steps.append({
            "timeSec": time * 0.01,  # 10ms frames
            "durationSec": 0.01,
            "notes": [{"stringIndex": int(string_idx), "fret": int(fret)}]
        })
    
    return {
        "model": "fretnet",
        "mode": mode,
        "steps": steps
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
```

### 4. Ejecutar API

```bash
python fretnet_api.py
# Escucha en http://localhost:8000
```

---

## Docker

```dockerfile
FROM python:3.10

WORKDIR /app

RUN git clone https://github.com/cwitkowitz/guitar-transcription-continuous.git .
RUN pip install -r requirements.txt
RUN python scripts/download_model.py

COPY fretnet_api.py .

EXPOSE 8000

CMD ["python", "fretnet_api.py"]
```

Compilar y ejecutar:

```bash
docker build -t fretnet-api .
docker run -p 8000:8000 fretnet-api
```

---

## Configurar en Cancionero

En `.env` del servidor:

```env
GUITAR_TRANSCRIBER_URL="http://localhost:8000"
GUITAR_TRANSCRIBER_MODEL="fretnet"
GUITAR_TRANSCRIBER_TOKEN=""
```

Verificar:

```bash
curl http://localhost:3000/api/transcribe-guitar-tab/external/status

# Debe responder:
{
  "configured": true,
  "available": true,
  "model": "fretnet",
  "supportsFretboard": true
}
```

---

## Testing

```bash
# Descargar audio de prueba
curl -O https://ejemplo.com/sample.wav

# Transcribir
curl -X POST -F "audio=@sample.wav" -F "mode=solo" \
  http://localhost:8000/transcribe
```

---

## Troubleshooting

| Problema | Solución |
|----------|----------|
| ModuleNotFoundError: torch | `pip install torch` |
| CUDA not available | Instala CUDA 11.8+ o usa CPU |
| "model file not found" | Ejecuta `python scripts/download_model.py` |
| Port 8000 already in use | `docker run -p 9000:8000 fretnet-api` |

---

## Ver También

- [TRANSCRIPTION_SERVICES_GUIDE.md](TRANSCRIPTION_SERVICES_GUIDE.md)
- [TRANSCRIPTION_YOURMT3.md](TRANSCRIPTION_YOURMT3.md)
- [TRANSCRIPTION_DOCKER.md](TRANSCRIPTION_DOCKER.md)

---

Versión: 2.71.0
