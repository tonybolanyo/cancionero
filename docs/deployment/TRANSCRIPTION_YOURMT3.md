# Implementación de YourMT3+ en Cancionero

YourMT3+ es un modelo multi-task de transcripción MIDI que genera transcripción polifónica completa (guitarra, bajo, batería y más).

## Qué es YourMT3+

- **Especialidad**: MIDI completo (pitch, duración, instrumentos)
- **Entrada**: Audio en WAV/MP3
- **Salida**: MIDI events (notas con pitch MIDI 28-96)
- **Precisión**: 80-90% en audio multiinstrumento
- **Licencia**: Apache 2.0 (open source)
- **GitHub**: https://github.com/mimbres/YourMT3
- **Modelos**: https://huggingface.co/mimbres/YourMT3

---

## Requisitos

### Hardware
- **Mínimo**: CPU quad-core (2.5+ GHz), 8GB RAM
- **Recomendado**: GPU NVIDIA (CUDA 11.8+), 16GB RAM+

### Software
- Python 3.9+
- PyTorch con CUDA
- librosa, scipy, numpy
- FastAPI

---

## Instalación

### 1. Clonar y Dependencias

```bash
git clone https://github.com/mimbres/YourMT3.git
cd YourMT3
pip install -r requirements.txt
```

### 2. Descargar Modelos desde Hugging Face

```bash
# Opción A: CLI de huggingface
huggingface-cli download mimbres/YourMT3 --repo-type model --local-dir ./models

# Opción B: Python
from huggingface_hub import snapshot_download
snapshot_download("mimbres/YourMT3", local_dir="./models")
```

### 3. Crear API Wrapper

Crea `yourmt3_api.py`:

```python
from fastapi import FastAPI, UploadFile, File, Form
import librosa
import numpy as np
import torch
from your_mt3_model import YourMT3Model

app = FastAPI()
model = YourMT3Model.from_pretrained("./models/mimbres_yourmt3")

@app.post("/transcribe")
async def transcribe(audio: UploadFile = File(...), mode: str = Form("auto")):
    contents = await audio.read()
    y, sr = librosa.load(contents, sr=16000)
    
    # Run YourMT3+
    midi_events = model.transcribe(y, sr)
    
    # Normalize to Cancionero format
    steps = []
    for event in midi_events:
        steps.append({
            "timeSec": event["time"],
            "durationSec": event["duration"],
            "notes": [{"midi": event["pitch"]}]
        })
    
    return {
        "model": "yourmt3",
        "mode": mode,
        "steps": steps
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=9000)
```

### 4. Ejecutar API

```bash
python yourmt3_api.py
# Escucha en http://localhost:9000
```

---

## Docker

```dockerfile
FROM nvidia/cuda:11.8.0-runtime-ubuntu22.04
FROM python:3.10

WORKDIR /app

RUN git clone https://github.com/mimbres/YourMT3.git .
RUN pip install -r requirements.txt
RUN huggingface-cli download mimbres/YourMT3 --repo-type model --local-dir ./models

COPY yourmt3_api.py .

EXPOSE 9000

CMD ["python", "yourmt3_api.py"]
```

---

## Configurar en Cancionero

En `.env` del servidor:

```env
GUITAR_TRANSCRIBER_URL="http://localhost:9000"
GUITAR_TRANSCRIBER_MODEL="yourmt3"
GUITAR_TRANSCRIBER_TOKEN=""
```

---

## Comparativa FretNet vs YourMT3+

| Aspecto | FretNet | YourMT3+ |
|--------|---------|----------|
| **Output** | String + Fret | MIDI pitch |
| **Polifónica** | No | Sí |
| **Flexible** | Solo guitarra | Multi-instrumento |
| **Latencia** | Rápida (2-5s) | Media (5-15s) |
| **Curva aprendizaje** | Suave | Media |

**Recomendación**: Usa FretNet si necesitas string+fret exacto; usa YourMT3+ si necesitas MIDI completo o múltiples instrumentos.

---

## Ver También

- [TRANSCRIPTION_SERVICES_GUIDE.md](TRANSCRIPTION_SERVICES_GUIDE.md)
- [TRANSCRIPTION_FRETNET.md](TRANSCRIPTION_FRETNET.md)
- [TRANSCRIPTION_DOCKER.md](TRANSCRIPTION_DOCKER.md)

---

Versión: 2.71.0
