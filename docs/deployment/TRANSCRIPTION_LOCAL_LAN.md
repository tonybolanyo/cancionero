# Configuración de Red Local (LAN)

Despliega transcripción de guitarra en tu red local para acceso desde múltiples dispositivos.

## Configuración de Red

### 1. Networking Local

En máquina con FretNet/YourMT3+:

```bash
# Escuchar en todas las interfaces
export LISTEN_HOST=0.0.0.0
export LISTEN_PORT=8000

python fretnet_api.py
# o
python yourmt3_api.py
```

**Verificar accesibilidad**:

```bash
# Desde otra máquina en la red
curl http://192.168.1.50:8000/status
```

### 2. mDNS (Bonjour/Avahi)

Acceso por nombre en lugar de IP:

```bash
# En servidor Linux
sudo apt install avahi-daemon
sudo systemctl start avahi-daemon

# Configurar en fretnet_api.py
from zeroconf import ServiceInfo, Zeroconf

service_info = ServiceInfo(
    "_http._tcp.local.",
    "transcription-fretnet._http._tcp.local.",
    addresses=[socket.inet_aton("0.0.0.0")],
    port=8000,
    properties={"model": "fretnet"}
)

zeroconf = Zeroconf()
zeroconf.register_service(service_info)

# En Cancionero .env
GUITAR_TRANSCRIBER_URL="http://transcription-fretnet.local:8000"
```

### 3. /etc/hosts (Simple)

Editar en cada máquina cliente:

```bash
# /etc/hosts
192.168.1.50 transcriber.local
```

Usar en Cancionero:

```env
GUITAR_TRANSCRIBER_URL="http://transcriber.local:8000"
```

---

## Firewall

### Linux (iptables/ufw)

```bash
# Permitir puerto 8000
sudo ufw allow 8000/tcp

# Permitir desde subnet específica
sudo ufw allow from 192.168.1.0/24 to any port 8000
```

### macOS

```bash
# Permitir en System Preferences → Security & Privacy → Firewall
# O vía terminal:
sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add /usr/bin/python3
```

### Windows

```powershell
# PowerShell como admin
New-NetFirewallRule -DisplayName "FretNet API" `
  -Direction Inbound -LocalPort 8000 -Protocol TCP -Action Allow
```

---

## Autenticación Bearer Token

Proteger el endpoint con token:

### Servidor

```python
from fastapi import FastAPI, Header, HTTPException

app = FastAPI()
API_TOKEN = "your-secret-token-here"

@app.post("/transcribe")
async def transcribe(
    authorization: str = Header(None),
    audio: UploadFile = File(...)
):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")
    
    token = authorization.split(" ")[1]
    if token != API_TOKEN:
        raise HTTPException(status_code=403, detail="Invalid token")
    
    # ... transcripción ...
```

### Cancionero .env

```env
GUITAR_TRANSCRIBER_URL="http://192.168.1.50:8000"
GUITAR_TRANSCRIBER_MODEL="fretnet"
GUITAR_TRANSCRIBER_TOKEN="your-secret-token-here"
```

---

## Configuración Multi-Máquina

```
┌─────────────────────────────────────────────┐
│          Red Local 192.168.1.0/24          │
├─────────────────────────────────────────────┤
│                                              │
│  Máquina A (GPU)          Máquina B (Cancionero) │
│  - FretNet API            - Servidor Node   │
│    Port 8000              - Cancionero app  │
│    192.168.1.50           - 192.168.1.100   │
│                                              │
│  Curl mDNS:                                  │
│  curl -H "Authorization: Bearer TOKEN" \    │
│    http://transcriber.local:8000/transcribe │
│                                              │
└─────────────────────────────────────────────┘
```

### Configuración en Cancionero (Máquina B)

```env
# server.ts .env
GUITAR_TRANSCRIBER_URL="http://transcriber.local:8000"
GUITAR_TRANSCRIBER_MODEL="fretnet"
GUITAR_TRANSCRIBER_TOKEN="secure-token-123"
```

---

## Testing

### Verificar desde otro dispositivo

```bash
# Dispositivo 1 (con servidor)
python fretnet_api.py

# Dispositivo 2 (con Cancionero)
curl -X POST -F "audio=@test.wav" \
  -H "Authorization: Bearer secure-token-123" \
  http://192.168.1.50:8000/transcribe
```

---

## Troubleshooting

| Problema | Solución |
|----------|----------|
| Connection refused | Verifica firewall, puerto, servidor activo |
| mDNS no funciona | Instala avahi-daemon, reinicia |
| Token rechazado | Verifica GUITAR_TRANSCRIBER_TOKEN exactamente igual |
| Latencia alta | Verifica ancho de banda, usa cable Ethernet |

---

## Ver También

- [TRANSCRIPTION_SERVICES_GUIDE.md](TRANSCRIPTION_SERVICES_GUIDE.md)
- [TRANSCRIPTION_DOCKER.md](TRANSCRIPTION_DOCKER.md)

---

Versión: 2.71.0
