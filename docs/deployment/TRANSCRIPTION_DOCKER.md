# Docker Compose: Stack Completo de Transcripción

Despliega FretNet y YourMT3+ juntos con Docker Compose para desarrollo y testing.

## Requisitos

- Docker Desktop 4.0+
- Docker Compose 2.0+
- 10GB espacio en disco (para modelos)
- GPU NVIDIA (opcional pero recomendado)

---

## docker-compose.yml

```yaml
version: '3.8'

services:
  # FretNet: String + Fret
  fretnet:
    image: fretnet-api:latest
    ports:
      - "8000:8000"
    environment:
      MODEL_PATH: /models/fretnet
      DEVICE: cuda  # cuda o cpu
    volumes:
      - ./models/fretnet:/models/fretnet
    networks:
      - transcription
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8000/status"]
      interval: 30s
      timeout: 10s
      retries: 3

  # YourMT3+: MIDI Polifónico
  yourmt3:
    image: yourmt3-api:latest
    ports:
      - "9000:9000"
    environment:
      MODEL_PATH: /models/yourmt3
      DEVICE: cuda
    volumes:
      - ./models/yourmt3:/models/yourmt3
    networks:
      - transcription
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:9000/status"]
      interval: 30s
      timeout: 10s
      retries: 3

  # Cancionero Server (opcional)
  cancionero:
    image: node:20-alpine
    working_dir: /app
    ports:
      - "3000:3000"
    environment:
      GUITAR_TRANSCRIBER_URL: http://fretnet:8000
      GUITAR_TRANSCRIBER_MODEL: fretnet
      GUITAR_TRANSCRIBER_TOKEN: ""
    volumes:
      - .:/app
    networks:
      - transcription
    command: npm run dev

networks:
  transcription:
    driver: bridge
```

---

## Dockerfiles

### Dockerfile.fretnet

```dockerfile
FROM nvidia/cuda:11.8.0-runtime-ubuntu22.04

WORKDIR /app

RUN apt-get update && apt-get install -y \
  python3.10 python3-pip git && \
  rm -rf /var/lib/apt/lists/*

RUN git clone https://github.com/cwitkowitz/guitar-transcription-continuous.git .
RUN pip install -r requirements.txt
RUN python scripts/download_model.py

COPY fretnet_api.py .

EXPOSE 8000

CMD ["python", "fretnet_api.py"]
```

### Dockerfile.yourmt3

```dockerfile
FROM nvidia/cuda:11.8.0-runtime-ubuntu22.04

WORKDIR /app

RUN apt-get update && apt-get install -y \
  python3.10 python3-pip git && \
  rm -rf /var/lib/apt/lists/*

RUN git clone https://github.com/mimbres/YourMT3.git .
RUN pip install -r requirements.txt
RUN huggingface-cli download mimbres/YourMT3 --repo-type model --local-dir ./models

COPY yourmt3_api.py .

EXPOSE 9000

CMD ["python", "yourmt3_api.py"]
```

---

## Inicio Rápido

### 1. Compilar Imágenes

```bash
docker build -t fretnet-api:latest -f Dockerfile.fretnet .
docker build -t yourmt3-api:latest -f Dockerfile.yourmt3 .
```

### 2. Levantar Stack

```bash
docker-compose up -d
```

### 3. Verificar Estado

```bash
# FretNet
curl http://localhost:8000/status

# YourMT3+
curl http://localhost:9000/status

# Cancionero
open http://localhost:3000
```

### 4. Ver Logs

```bash
docker-compose logs -f fretnet
docker-compose logs -f yourmt3
docker-compose logs -f cancionero
```

---

## Gestión

### Parar

```bash
docker-compose down
```

### Limpiar Todo (incluye volúmenes)

```bash
docker-compose down -v
```

### Reiniciar Servicio Específico

```bash
docker-compose restart fretnet
```

### Ejecutar Comando en Contenedor

```bash
docker-compose exec fretnet python -c "print('test')"
```

---

## GPU NVIDIA

### Verificar NVIDIA Docker Runtime

```bash
docker run --rm --gpus all nvidia/cuda:11.8.0-runtime-ubuntu22.04 nvidia-smi
```

### Configurar en docker-compose.yml

```yaml
services:
  fretnet:
    runtime: nvidia
    environment:
      NVIDIA_VISIBLE_DEVICES: all
```

---

## Volúmenes para Modelos

Mejor práctica: usar volúmenes nombrados para reutilizar modelos:

```yaml
volumes:
  fretnet_models:
  yourmt3_models:

services:
  fretnet:
    volumes:
      - fretnet_models:/models

  yourmt3:
    volumes:
      - yourmt3_models:/models
```

---

## Variables de Entorno

Crear `.env.docker`:

```env
FRETNET_PORT=8000
YOURMT3_PORT=9000
DEVICE=cuda
MODEL_FRETNET_PATH=/models/fretnet
MODEL_YOURMT3_PATH=/models/yourmt3
```

Usar en compose:

```yaml
env_file: .env.docker
```

---

## Troubleshooting

| Problema | Solución |
|----------|----------|
| OOM (out of memory) | Aumenta DOCKER_MEMORY, reduce batch size |
| CUDA not found | Verifica nvidia-docker, reinstala |
| Port already in use | Cambia puerto en docker-compose.yml |
| Modelos no descargan | Verifica internet, valida rutas |

---

## Ver También

- [TRANSCRIPTION_SERVICES_GUIDE.md](TRANSCRIPTION_SERVICES_GUIDE.md)
- [TRANSCRIPTION_FRETNET.md](TRANSCRIPTION_FRETNET.md)
- [TRANSCRIPTION_YOURMT3.md](TRANSCRIPTION_YOURMT3.md)

---

Versión: 2.71.0
