# Despliegue Gratuito (0 €/mes): Cloudflare Pages + Functions + R2

Guía paso a paso para publicar **Cancionero de versos perdidos** a **0 €/mes**, manteniendo el frontend estático, el backend ligero en el borde (`/api/*`) y almacenamiento de maquetas con **0 € de tráfico de salida** en R2.

## 1. Arquitectura

- **Cloudflare Pages (`dist/`)**: ancho de banda ilimitado, HTTPS automático, SPA routing vía `public/_redirects` y caché vía `public/_headers`.
- **Cloudflare Pages Functions (`functions/api/*`)**:
  - `GET /api/health` — comprobación de runtime y capacidades activas (sin secretos).
  - `POST /api/streaming/durations` — resolución de duraciones de Spotify / SoundCloud reutilizando `src/lib/server/streamingDurations.ts`.
  - `GET /api/media/[[key]]` — streaming de audio desde R2 para claves `public/*` con soporte `Range` (imprescindible para saltar por la barra en móvil).
- **Cloudflare R2 (10 GB gratis, 0 € egress)**: ideal para sustituir tomas que hoy solo viven en `localBlobKey` (local del navegador) y escucharlas desde cualquier dispositivo.

## 2. Crear proyecto y desplegar por primera vez

1. Inicia sesión con Wrangler (o conecta GitHub en **Cloudflare Dashboard → Workers & Pages → Create → Pages**):
   ```bash
   npx wrangler login
   ```
2. Crea el proyecto en Pages (una sola vez):
   ```bash
   npx wrangler pages project create cancionero-versos-perdidos --production-branch=main
   ```
3. Configura los parámetros de compilación en Cloudflare Dashboard (o usa el workflow `.github/workflows/deploy-cloudflare-pages.yml`):
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Variables:**
     - `VITE_BASE_URL=/` (si usas un subdominio propio como `cancionero.tonygb.com`) o `/cancionero/` (si cuelga de subruta).
     - `DOMAIN=tonygb.com`
     - `VITE_GITHUB_ALLOWED_USER=tonygb`
4. Despliega manualmente desde local cuando quieras probar:
   ```bash
   VITE_BASE_URL=/ npm run build
   npx wrangler pages deploy dist --project-name=cancionero-versos-perdidos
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
