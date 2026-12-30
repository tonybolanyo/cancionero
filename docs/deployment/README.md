# 🚀 Deployment

Guías para despliegue en GitHub Pages, configuración de Cloudflare, servicios de transcripción y optimización SEO.

## 📖 Contenidos

### Despliegue Base
- **[README_DEPLOYMENT.md](README_DEPLOYMENT.md)** - Guía completa de despliegue en GitHub Pages
- **[GITHUB_PAGES_CLOUDFLARE_SETUP.md](GITHUB_PAGES_CLOUDFLARE_SETUP.md)** - Integración con Cloudflare

### Servicios de Transcripción 🎙️
- **[TRANSCRIPTION_SERVICES_GUIDE.md](TRANSCRIPTION_SERVICES_GUIDE.md)** - Comparativa de FretNet vs YourMT3+
- **[TRANSCRIPTION_FRETNET.md](TRANSCRIPTION_FRETNET.md)** - Despliegue local/on-premises con FretNet
- **[TRANSCRIPTION_YOURMT3.md](TRANSCRIPTION_YOURMT3.md)** - Integración con YourMT3+
- **[TRANSCRIPTION_LOCAL_LAN.md](TRANSCRIPTION_LOCAL_LAN.md)** - Servicio en red local con acceso compartido
- **[TRANSCRIPTION_CLOUDFLARE.md](TRANSCRIPTION_CLOUDFLARE.md)** - Despliegue en Cloudflare Workers
- **[TRANSCRIPTION_DOCKER.md](TRANSCRIPTION_DOCKER.md)** - Containerización con Docker
- **[TRANSCRIPTION_PRICING.md](TRANSCRIPTION_PRICING.md)** - Análisis de costos y opciones gratuitas

### Optimización SEO
- **[SEO_QUICKSTART.md](SEO_QUICKSTART.md)** - Inicio rápido en SEO
- **[SEO_IMPLEMENTATION.md](SEO_IMPLEMENTATION.md)** - Implementación SEO detallada
- **[SEO_INDEX.md](SEO_INDEX.md)** - Índice de prácticas SEO

## 🎯 Empieza por Aquí

### Primera vez desplegando
1. Sigue [README_DEPLOYMENT.md](README_DEPLOYMENT.md) paso a paso
2. Verifica que el workflow en `.github/workflows/deploy-pages.yml` se ejecute correctamente

### Con Cloudflare
1. Lee [GITHUB_PAGES_CLOUDFLARE_SETUP.md](GITHUB_PAGES_CLOUDFLARE_SETUP.md)
2. Configura los DNS según las instrucciones

### Agregar Transcripción
1. Comienza por [TRANSCRIPTION_SERVICES_GUIDE.md](TRANSCRIPTION_SERVICES_GUIDE.md) para elegir servicio
2. Revisa [TRANSCRIPTION_PRICING.md](TRANSCRIPTION_PRICING.md) para opciones gratuitas
3. Sigue la guía específica según tu elección:
   - **Local:** [TRANSCRIPTION_FRETNET.md](TRANSCRIPTION_FRETNET.md) o [TRANSCRIPTION_LOCAL_LAN.md](TRANSCRIPTION_LOCAL_LAN.md)
   - **Cloud Cloudflare:** [TRANSCRIPTION_CLOUDFLARE.md](TRANSCRIPTION_CLOUDFLARE.md)
   - **Docker:** [TRANSCRIPTION_DOCKER.md](TRANSCRIPTION_DOCKER.md)
   - **YourMT3+ Service:** [TRANSCRIPTION_YOURMT3.md](TRANSCRIPTION_YOURMT3.md)

### Optimización SEO
1. Comienza con [SEO_QUICKSTART.md](SEO_QUICKSTART.md)
2. Implementa recomendaciones de [SEO_IMPLEMENTATION.md](SEO_IMPLEMENTATION.md)
3. Revisa [SEO_INDEX.md](SEO_INDEX.md) como referencia

## ⚙️ Configuración de Variables

El despliegue usa variables de GitHub Actions:

```
VITE_GITHUB_ALLOWED_USER = tu-usuario-github
VITE_BASE_URL = /cancionero/ (automático con configure-pages)
GEMINI_API_KEY = secreto para análisis de audio (opcional)
```

### Variables para Transcripción

Si configuras un servicio de transcripción:

```
# Cloudflare Workers
CLOUDFLARE_ACCOUNT_ID = tu-id-de-cuenta
CLOUDFLARE_API_TOKEN = tu-token-api
CLOUDFLARE_WORKER_URL = https://transcription.tu-dominio.com

# Servidor local/LAN
TRANSCRIPTION_API_URL = http://192.168.1.100:5000
TRANSCRIPTION_API_KEY = tu-clave-api (si está configurada)

# YourMT3+ Cloud
YOURMT3_API_KEY = tu-clave-api
```

## 🔄 Flujos Automáticos

Dos workflows se ejecutan en cada push a main/master:

1. **deploy-pages.yml** - Compila y despliega a GitHub Pages
2. **purge-cloudflare-cache.yml** - Limpia caché de Cloudflare (si está configurado)

## 📊 URLs Resultantes

Después del despliegue:
- Web: `https://tu-usuario.github.io/cancionero/`
- Con dominio personalizado: `https://tu-dominio.com/`
- API Transcripción (si está configurada): `https://transcription.tu-dominio.com` o según configuración local

