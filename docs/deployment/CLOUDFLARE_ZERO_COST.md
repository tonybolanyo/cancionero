# Despliegue Gratuito (0 €/mes): Cloudflare Pages + Workers + R2

Guía práctica para desplegar **Cancionero de versos perdidos** manteniendo coste **0 €** y recuperando los endpoints dinámicos que no corren en GitHub Pages puro.

## Arquitectura recomendada

- **Frontend estático (`dist/`)**: Cloudflare Pages (ancho de banda ilimitado, SPA routing vía `public/_redirects`, cabeceras óptimas en `public/_headers`).
- **Endpoints ligeros (`/api/*`)**: Cloudflare Pages Functions / Worker (100.000 peticiones/día gratis) para:
  - Sesión con cookie `HttpOnly` (GitHub PAT).
  - Proxy de commits atómicos hacia GitHub.
  - Consulta de duraciones de Spotify / SoundCloud.
  - Proxy a Gemini API (capa gratuita de Google AI Studio).
- **Audio y maquetas multi-dispositivo (opcional)**: Cloudflare R2 (10 GB gratis, **0 € de tráfico de salida**), complementando Google Drive para maquetas privadas.

## Pasos de configuración

1. Conecta el repositorio de GitHub en **Cloudflare Dashboard → Workers & Pages → Create → Pages**.
2. Configura el build:
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Variable de entorno:** `VITE_BASE_URL=/` (si usas un dominio/subdominio propio como `cancionero.tonygb.com`) o `/cancionero/` si compartes ruta bajo otro sitio.
   - **Variable de entorno:** `DOMAIN=tonygb.com`
3. Los archivos `public/_headers` y `public/_redirects` incluidos en el repositorio se aplican automáticamente en cada despliegue:
   - `/* /index.html 200` resuelve rutas limpias SPA sin necesidad del truco `404.html`.
   - `catalog.public.json` se cachea con `stale-while-revalidate` y contiene solo canciones publicadas (~10x más ligero que `catalog.json`).
   - `analysis/*.json` se descarga bajo demanda solo al abrir análisis avanzados.
4. Para conservar todas las canciones inéditas/borradores privadas:
   - La web pública lee `catalog.public.json`.
   - Cuando el autor inicia sesión, la app carga el catálogo completo desde la API autenticada de GitHub.
5. *(Opcional)* Para subir maquetas escuchables desde cualquier dispositivo sin llenar el repo Git:
   - Crea un bucket en **Cloudflare R2** (10 GB gratis), habilita un subdominio público solo para maquetas publicadas o URLs firmadas para privadas, y guarda la URL resultante en `audioUrl` / `audioTakes`.
