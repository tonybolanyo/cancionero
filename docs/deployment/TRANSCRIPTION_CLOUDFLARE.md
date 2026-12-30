# Despliegue en Cloudflare Workers

Integra transcripción de guitarra directamente en Cloudflare, el mismo proveedor que aloja Cancionero.

## Ventajas

- **Mismo proveedor**: Integración fluida con Cancionero
- **R2 Storage**: 10 GB gratis para modelos
- **KV Cache**: Resultados cacheados
- **Global**: Desplegado en 300+ ciudades
- **Pricing**: Gratis <100k req/mes o €5-25/mes

---

## Requisitos

- Cuenta Cloudflare (incluye Workers gratis)
- wrangler CLI: `npm install -g wrangler`
- Modelos de FretNet o YourMT3+ (~500 MB)

---

## Setup

### 1. Crear Proyecto Worker

```bash
npm create cloudflare@latest transcription-worker
cd transcription-worker
```

### 2. Configurar wrangler.toml

```toml
name = "transcription-worker"
main = "src/index.ts"
compatibility_date = "2026-12-23"
workers_dev = true

[env.production]
routes = [
  { pattern = "tonygb.com/api/transcribe", zone_name = "tonygb.com" }
]

[[r2_buckets]]
binding = "MODELS_BUCKET"
bucket_name = "cancionero-transcription-models"

[[kv_namespaces]]
binding = "TRANSCRIPTION_CACHE"
id = "your-kv-namespace-id"
```

### 3. Código del Worker

Crea `src/index.ts`:

```typescript
import { Router } from 'itty-router';

const router = Router();

interface Env {
  MODELS_BUCKET: R2Bucket;
  TRANSCRIPTION_CACHE: KVNamespace;
}

router.post('/transcribe', async (request: Request, env: Env) => {
  const formData = await request.formData();
  const audio = formData.get('audio') as File;
  const mode = formData.get('mode') || 'auto';
  
  // Hash de audio para cache
  const audioHash = await hashBlob(audio);
  
  // Verificar cache
  const cached = await env.TRANSCRIPTION_CACHE.get(audioHash);
  if (cached) {
    return new Response(cached, {
      headers: { 'Content-Type': 'application/json' }
    });
  }
  
  // Descargar modelo de R2
  const model = await env.MODELS_BUCKET.get('fretnet-model.onnx');
  if (!model) {
    return new Response('Model not found', { status: 404 });
  }
  
  // Usar ONNX Runtime para inferencia
  const result = await runONNXInference(audio, model, mode);
  
  // Cachear resultado (1 día)
  await env.TRANSCRIPTION_CACHE.put(audioHash, JSON.stringify(result), {
    expirationTtl: 86400
  });
  
  return new Response(JSON.stringify(result), {
    headers: { 'Content-Type': 'application/json' }
  });
});

router.get('/status', () => {
  return new Response(JSON.stringify({
    configured: true,
    available: true,
    model: 'fretnet',
    supportsFretboard: true
  }));
});

export default {
  fetch: (request: Request, env: Env) => router.handle(request, env),
};

async function hashBlob(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

async function runONNXInference(audio: File, model: R2Object, mode: string) {
  // Implementación usando ONNX.js
  // Para producción, considera usar edge-runtime con libonnx
  return {
    model: 'fretnet',
    mode,
    steps: []
  };
}
```

### 4. Cargar Modelos en R2

```bash
# Crear bucket
wrangler r2 bucket create cancionero-transcription-models

# Subir modelo
wrangler r2 object put cancionero-transcription-models/fretnet-model.onnx \
  --file=./models/fretnet.onnx
```

### 5. Deploy

```bash
wrangler deploy
```

---

## Configurar en Cancionero

En `.env` del servidor:

```env
GUITAR_TRANSCRIBER_URL="https://transcription-worker.yourname.workers.dev"
GUITAR_TRANSCRIBER_MODEL="fretnet"
GUITAR_TRANSCRIBER_TOKEN="your-bearer-token"
```

---

## Pricing

| Métrica | Plan Gratis | Plan Pagado |
|--------|-----------|-----------|
| Requests/mes | 100,000 | Ilimitado |
| R2 Storage | 10 GB | Pago por uso |
| KV Storage | 1 GB | Pago por uso |
| CPU time | 10 ms/req | 50 ms/req |
| Costo mensual | Gratis | €5-25/mes |

---

## Monitoreo

```bash
# Ver logs
wrangler tail

# Métricas en dashboard
# https://dash.cloudflare.com/workers
```

---

## Ver También

- [TRANSCRIPTION_SERVICES_GUIDE.md](TRANSCRIPTION_SERVICES_GUIDE.md)
- [TRANSCRIPTION_PRICING.md](TRANSCRIPTION_PRICING.md)
- [docs/deployment/CLOUDFLARE_ZERO_COST.md](CLOUDFLARE_ZERO_COST.md)

---

Versión: 2.71.0
