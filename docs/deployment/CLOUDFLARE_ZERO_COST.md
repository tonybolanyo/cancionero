# Despliegue Gratuito (0 €/mes): Cloudflare Pages + Functions + R2

Guía paso a paso para publicar **Cancionero de versos perdidos** a **0 €/mes**, manteniendo el frontend estático, el backend ligero en el borde (`/api/*`) y almacenamiento de maquetas con **0 € de tráfico de salida** en R2.

## 1. Arquitectura

- **Cloudflare Workers con Static Assets (`dist/`)**: ancho de banda ilimitado, HTTPS automático, SPA routing vía `not_found_handling = "single-page-application"` en `wrangler.toml` (sin `public/_redirects`, que provoca el error `100324` en Workers) y caché vía `public/_headers`.
- **Cloudflare Pages Functions (`functions/api/*`)**:
  - `GET /api/health` — comprobación de runtime y capacidades activas (sin secretos).
  - `POST /api/streaming/durations` — resolución de duraciones de Spotify / SoundCloud reutilizando `src/lib/server/streamingDurations.ts`.
  - `GET /api/media/[[key]]` — streaming de audio desde R2 para claves `public/*` con soporte `Range` (imprescindible para saltar por la barra en móvil).
- **Cloudflare R2 (10 GB gratis, 0 € egress)**: ideal para sustituir tomas que hoy solo viven en `localBlobKey` (local del navegador) y escucharlas desde cualquier dispositivo.

## 2. Desplegar desde Cloudflare Dashboard (incluso desde el móvil)

El repositorio incluye `worker.ts` y `wrangler.toml` configurados como **Cloudflare Worker con Static Assets**, por lo que funciona directamente con el comando por defecto **`npx wrangler deploy`**:

1. En **Cloudflare Dashboard → Workers & Pages → Create**, conecta tu repositorio de GitHub.
2. Configura:
   - **Build command:** `npm run build`
   - **Deploy command:** `npx wrangler deploy` *(valor por defecto)*
   - **Variables de build:**
     - `VITE_BASE_URL=/` (o `/cancionero/` si comparte subruta bajo otro dominio).
     - `DOMAIN=tonygb.com`
     - `VITE_GITHUB_ALLOWED_USER=tonygb`
3. Los archivos estáticos de `dist/` se sirven gratis desde el borde sin consumir ejecuciones de Worker (`run_worker_first = ["/api/*", "/catalog.json"]`).
4. También puedes desplegar desde local con CLI:
   ```bash
   VITE_BASE_URL=/ npm run build
   npx wrangler deploy
   ```
5. Configura los **secretos** (nunca en el repositorio):
   ```bash
   npx wrangler pages secret put SPOTIFY_CLIENT_ID --project-name=cancionero-versos-perdidos
   npx wrangler pages secret put SPOTIFY_CLIENT_SECRET --project-name=cancionero-versos-perdidos
   npx wrangler pages secret put GEMINI_API_KEY --project-name=cancionero-versos-perdidos
   npx wrangler pages secret put GITHUB_SESSION_SECRET --project-name=cancionero-versos-perdidos
   ```

## 3. Activar despliegue automático desde GitHub Actions (opcional)

El repositorio incluye `.github/workflows/deploy-cloudflare-pages.yml`. No afecta a GitHub Pages: solo se ejecuta manualmente (`workflow_dispatch`) o cuando activas la variable `CF_PAGES_ENABLED=true`.

1. En **GitHub → Settings → Secrets and variables → Actions → Secrets**, añade:
   - `CLOUDFLARE_API_TOKEN` (permiso `Cloudflare Pages: Edit`).
   - `CLOUDFLARE_ACCOUNT_ID`.
2. En **Variables**, añade:
   - `CF_PAGES_ENABLED=true`
   - `CF_PAGES_PROJECT=cancionero-versos-perdidos`
   - `CF_VITE_BASE_URL=/` (opcional, por defecto `/`).

## 4. Conectar Cloudflare R2 para audio multi-dispositivo (0 € egress)

1. Crea el bucket gratuito:
   ```bash
   npx wrangler r2 bucket create cancionero-audio
   ```
2. Descomenta el bloque `[[r2_buckets]]` en `wrangler.toml` (o enlaza `AUDIO_BUCKET` → `cancionero-audio` en **Cloudflare Dashboard → Pages → Settings → Functions → R2 bucket bindings**).
3. Sube una maqueta usando el helper del repo:
   ```bash
   node scripts/r2-upload.mjs ./maquetas/mi-tema.mp3 --slug mi-tema --visibility public
   ```
   *(Puedes probar primero con `--dry-run`.)*
4. Copia la URL devuelta (p. ej. `/api/media/public/mi-tema.mp3` o `https://audio.tonygb.com/public/mi-tema.mp3`) en el campo `audioUrl` o dentro de `audioTakes` en la canción.

> **Privacidad:** `functions/api/media/[[key]].ts` solo sirve claves bajo `public/*` y nunca expone `private/*`. Mantén los borradores e inéditas privados usando Google Drive o URLs firmadas.
