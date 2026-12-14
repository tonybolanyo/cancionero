# Security Summary

Se completó la revisión y el endurecimiento integral de seguridad de **Cancionero de versos perdidos** tanto para el despliegue estático en GitHub Pages como para el servidor Express local:

- **Saneado estricto de HTML, Markdown y documentación (`src/lib/docs/markdownHtml.ts`, `src/lib/docs/fundamentosMeta.ts`, `scripts/lib/fundamentosDocs.mjs`)**: Todo HTML incrustado en documentos Markdown se escapa, se bloquean esquemas de URL peligrosos (`javascript:`, `vbscript:`, `data:text/html`, rutas protocol-relative `//`) en enlaces e imágenes, y la alineación de tablas queda restringida a `left`, `center` y `right`.
- **Almacén cifrado de sesiones sin claves predecibles (`src/utils/tokenVault.ts`)**: Los tokens temporales en cliente se cifran con AES-256-GCM usando claves `CryptoKey` no extraíbles guardadas en IndexedDB o claves efímeras aleatorias en memoria, con caducidad explícita e invalidación automática ante respuestas HTTP `401`.
- **Validación defensiva de catálogos remotos (`src/utils/catalogValidation.ts`, `src/services/githubSyncService.ts`, `src/services/storageService.ts`)**: Los JSON externos (`catalog.json`, `albums.json`, `setlists.json`) se validan eliminando claves peligrosas (`__proto__`, `constructor`, `prototype`) y saneando URLs multimedia e identificadores de archivo.
- **Endurecimiento del servidor Express (`server.ts`, `src/lib/server/requestSecurity.ts`)**: Cache de verificación indexada mediante HMAC-SHA256 con tamaño acotado, limitador de peticiones por ventana deslizante sin reinicio completo de ventanas activas, limpieza periódica de archivos temporales de audio huérfanos, cabeceras de seguridad (`Referrer-Policy`, `Permissions-Policy`, `X-Content-Type-Options`) y CSP estricta con hashes SHA-256 de scripts en línea sincronizada entre Express y el build estático (`vite.config.ts`).

---

## PoC Verification

- **Pruebas automatizadas (`npm test` con `--test-concurrency=2`)**: 422 pruebas superadas en 86 suites (0 fallos), incluyendo la nueva suite `test/securityAndStability.test.ts` (sanitización Markdown/HTML, bóveda AES-GCM, defensa contra polución de prototipos, validación de URLs, cache HMAC-SHA256, rate limiter, limpieza de temporales, errores de chunk/cuota, integridad de catálogo y guardas de navegación).
- **Verificación de tipos (`npm run lint` / `tsc --noEmit`)**: Compilación sin errores.
- **Compilación de producción (`npm run build`)**: Generación completa de `dist/` con Service Worker PWA en modo `prompt`, `<meta http-equiv="Content-Security-Policy">` con hash SHA-256 en `dist/index.html`, 92 rutas pre-renderizadas y `dist/sitemap.xml` (93 URLs).
- **Sincronización de dependencias**: `package-lock.json` sincronizado al 100% con `package.json` (0 discrepancias para `npm ci`).
- **Servidor de desarrollo**: Verificado en ejecución en el puerto `3000` con respuestas `200 OK` en `/api/health` y `/`.
