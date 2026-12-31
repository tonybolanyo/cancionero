# Security Summary

**Reviewed Files**: 36
**Issues Resolved**: 17

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Production Dependency (Template Injection) | `package.json`, `package-lock.json` | 80 | Transitive `es-toolkit` 1.52.0 (via `mermaid` and `recharts`) was vulnerable to template option injection. | High | Fixed | Pinned `"es-toolkit": "^1.54.0"` in `overrides`, installed, and synced `package-lock.json`. |
| Production Dependency (WebSocket DoS) | `package.json`, `package-lock.json` | 81 | Transitive `ws` 8.23.1 (via `@google/genai`) was vulnerable to frame-parsing and decompression denial-of-service bugs. | High | Fixed | Pinned `"ws": "^8.23.4"` in `overrides`, installed, and synced `package-lock.json`. |
| Media Content-Type & Range Handling | `functions/api/media/[[key]].ts` | 32–171 | R2 media responses trusted stored MIME metadata, allowed overly long keys, and returned inconsistent headers on invalid `Range` requests or `HEAD`. | High | Fixed | Enforced a strict audio/image allowlist (falling back to `application/octet-stream` + `Content-Disposition: attachment`), `nosniff`, sandbox CSP, key length limit (`512`), strict `Range` validation returning `416`, and bodyless `HEAD` responses. |
| Edge Security Headers & Path Blocking | `worker.ts`, `public/_headers` | 33–209 | Cloudflare edge responses lacked full security headers, did not block sensitive dotfiles/source paths, and could throw on malformed percent-encoding in `/api/media/*`. | High | Fixed | Added `applyEdgeSecurityHeaders` (preserving Vite's per-page SHA-256 CSP meta tag), early `400` rejection for `..`/`\\`/`\0`, `404` blocking for `.env`, `.git`, `wrangler.toml`, `server.ts`, `worker.ts`, `package*.json`, `data/setup-state.json`, and `catalog.json`, safe `try/catch` URI decoding, and safe redirect rewriting. |
| Request Body Size & Error Leakage | `functions/api/streaming/durations.ts` | 16–99 | The Cloudflare durations endpoint lacked a JSON body size limit and could expose internal exception text on failure. | Medium | Fixed | Added a 16 KB cap (`413`), strict JSON object validation (`400`), `nosniff`, and a sanitized generic `502` error response. |
| Access Token Exposure in Query String | `server.ts` | 255 | Google OAuth access token verification sent the token in the `GET` URL query string, risking leakage in logs. | Medium | Fixed | Switched to `POST https://oauth2.googleapis.com/tokeninfo` with an `application/x-www-form-urlencoded` body. |
| Private Catalog Authorization | `server.ts` | 2278 | Production guard on `/catalog.json` only checked cookie sealing rather than full author verification, allowing revoked or mismatched sessions to slip past. | High | Fixed | Replaced with `await verifyAuthorRequest(req)` and `Cache-Control: no-store, no-cache, must-revalidate` headers across sensitive endpoints. |
| Sensitive Files, Fingerprinting & HSTS | `server.ts` | 459–536 | Express exposed `X-Powered-By`, lacked conditional HSTS on HTTPS production, and did not block direct requests for dotfiles/config/source paths or malformed URLs. | Medium | Fixed | Disabled `x-powered-by`, added conditional HTTPS-only HSTS in production (while omitting `X-Frame-Options` so the development iframe preview keeps working), and added middleware blocking `.env*`, `.git/*`, `wrangler.toml`, `server.ts`, `worker.ts`, `data/setup-state.json`, and malformed/null-byte paths. |
| External Microservice URL & Response Handling | `server.ts`, `src/lib/audio/externalGuitarTranscriber.ts` | 1685–1860, 55–87 | External microservice checks did not block all link-local/unspecified IP forms (`0.0.0.0`, `::`, `fe80:*`, `::ffff:169.254.*`), followed outbound redirects automatically, and spread raw upstream JSON keys over response flags. | High | Fixed | Expanded host blocking in `validateExternalTranscriberUrl`, reused it for stem separation, set `redirect: 'manual'` on outbound calls, stripped dangerous object keys (`__proto__`, `constructor`, `prototype`), and forced `{ success: true, available: true }` after spreading upstream data. |
| Verbose Error Responses & Unbounded Caches | `server.ts`, `src/lib/server/streamingDurations.ts` | 35–170 | Multiple server routes returned raw error messages and streaming duration caches grew without an entry limit. | Low | Fixed | Returned generic Spanish error messages to clients (logging details server-side), clamped guitar transcription inputs (`tempo` 30–260), and bounded all three streaming duration caches to 500 entries with expiry eviction. |
| Service Worker Cache Exposure | `vite.config.ts` | 267–298 | Workbox cached private `catalog.json` and every `GET /api/*` response (including authenticated session and GitHub routes). | High | Fixed | Removed `catalog` from the public catalog cache pattern (keeping `catalog.public`, `albums`, `setlists`) and narrowed API runtime caching to public health and status routes only. |
| SPA Redirect & Route Decoding Safety | `index.html`, `public/404.html`, `src/pages/DocsPage.tsx`, `src/context/NavigationContext.tsx` | 10–35 | Unvalidated `?__route=`/`pathname` values and unguarded `decodeURIComponent` calls allowed protocol-relative path injection (`//evil.com`, `/\evil.com`) and runtime crashes on malformed URLs. | Medium | Fixed | Validated paths start with a single `/` without backslashes and wrapped every `decodeURIComponent` call in safe `try/catch` helpers. |
| Backslash URL Bypass & Math Trust | `src/lib/docs/fundamentosMeta.ts`, `src/lib/docs/markdownHtml.ts`, `src/utils/catalogValidation.ts`, `src/utils/albumCover.ts` | 272–307, 134, 59, 144 | Relative URL checks rejected `//` but not `/\` or `\`, and KaTeX did not explicitly set `trust: false`. | Medium | Fixed | Rejected `/\` and `\` prefixes across doc, catalog, and cover validators and explicitly passed `trust: false` to `katex.renderToString`. |
| Spreadsheet Formula Injection | `src/utils/setlistExport.ts` | 24–25 | Setlist CSV exports wrote song titles and cues verbatim, allowing spreadsheet apps to execute cells starting with `=`, `+`, `-`, `@`, tab, or CR. | Medium | Fixed | Prefixed string cells matching `/^[=+\-@\t\r]/` with a leading single quote before CSV quoting. |
| Google Drive File ID Validation | `src/services/googleDriveService.ts` | 309–598 | `fileId` values were interpolated directly into Google Drive API URLs without format checks or encoding. | Medium | Fixed | Added `validateAndEncodeDriveFileId` (`/^[a-zA-Z0-9_-]{1,256}$/` + `encodeURIComponent`) and applied it to download, metadata, and delete requests. |
| Build-Time Dev Tooling Dependencies | `package.json` (`vite-plugin-pwa`) | 75 | 4 moderate alerts remain in the dev-only `vite-plugin-pwa` → `workbox-build` → `glob` → `minimatch` chain. Automated fix suggests a breaking major downgrade to `vite-plugin-pwa@1.1.0`. | Low | Needs Follow-Up | Kept `vite-plugin-pwa@2.0.0` for Vite 8 compatibility; revisit when an upstream patched 2.x release is published. Not bundled in production runtime (`npm audit --omit=dev` reports 0 issues). |
| Production Environment Secrets | Cloudflare & Server Config | — | Production deployments require strong server-only secrets configured outside the repository. | Medium | Needs Follow-Up | Verify `AUTHORIZED_GITHUB_USER`, `AUTHORIZED_AUTHOR_EMAIL`, `AUTH_SESSION_SECRET`, and any optional Spotify/Gemini/R2 secrets are set via Wrangler secrets or the hosting dashboard before deploying. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Session Cookies & CSRF | `src/lib/server/authSession.ts` | Uses AES-256-GCM sealed `HttpOnly` cookies with `SameSite=None`/`Partitioned` on HTTPS, CSRF header checks (`X-Requested-With`), and Origin validation. |
| Rate Limiting & Cache Hashing | `src/lib/server/requestSecurity.ts` | HMAC-SHA256 keyed bounded token cache, sliding-window rate limiter, and periodic orphan temp audio cleanup. |
| Client Token Vault | `src/utils/tokenVault.ts` | Encrypts temporary Google Drive session tokens using non-extractable WebCrypto AES-GCM keys in IndexedDB or ephemeral memory. |
| Image Upload Processing | `src/lib/server/albumCover.ts` | Caps Sharp pixel count (`64_000_000`) to prevent image decompression bombs and confines output paths. |
| External Metadata Fetching | `src/lib/server/soundcloudMetadata.ts` | Restricts outbound requests to an explicit host allowlist with `redirect: 'manual'`. |
| Markdown, Diagrams & Exports | `src/lib/docs/markdownHtml.ts`, `src/utils/songbookPdf.ts`, `scripts/generate-feed.mjs`, `scripts/prerender-seo.mjs` | Escapes embedded HTML/XML, uses Mermaid `securityLevel: 'strict'`, and encodes `<` as `\u003c` inside pre-rendered JSON-LD. |
| Public Catalog Separation | `scripts/generate-catalog.mjs`, `scripts/verify-dist-seo.mjs` | Strips private drafts/takes/analysis into `catalog.public.json`, blocks `catalog.json` from `dist/`, strips `dist/_redirects`, and enforces Cloudflare's 25 MiB asset cap. |
| Dev & Cloudflare Preview Compatibility | `server.ts`, `worker.ts`, `public/_headers` | `server.ts` omits `X-Frame-Options` and applies HSTS only on HTTPS production so the local dev server and preview iframe work seamlessly, while Cloudflare edge headers enforce `X-Frame-Options` and `frame-ancestors 'self'`. |

---

## PoC Verification

### 1. Vulnerable Production Dependencies (`es-toolkit` & `ws`)
#### Summary
| Field | Value |
|---|---|
| Issue Type | Outdated Transitive Production Dependencies |
| Impact | High |
| Affected File | `package.json:80–81`, `package-lock.json` |
| Test Scenario | Run `npm audit --omit=dev` against the synced lockfile |

#### How It Was Fixed
Added `"es-toolkit": "^1.54.0"` and `"ws": "^8.23.4"` to `overrides`, reinstalled dependencies, and refreshed `package-lock.json`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `package-lock.json` is resolved with `npm install --package-lock-only` | `es-toolkit` resolves to `1.54.0` and `ws` resolves to `8.23.4` |
| 2 | `npm audit --omit=dev` inspects all runtime packages | Returns `found 0 vulnerabilities` |

#### Conclusion
**Fix Verified** - Zero known vulnerabilities remain in production runtime dependencies.

### 2. R2 Media Inline Execution & Invalid Range Request
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsafe Content-Type Serving & Range Validation |
| Impact | High |
| Affected File | `functions/api/media/[[key]].ts:32–168` |
| Test Scenario | `GET /api/media/public/test.html` (stored as `text/html`) and `GET /api/media/public/a.mp3` with `Range: bytes=9999999-` |

#### How It Was Fixed
Added an explicit media MIME allowlist with `attachment` fallback, `X-Content-Type-Options: nosniff`, sandbox CSP, key length limit (`512`), and strict `416` responses for invalid or out-of-bounds ranges.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request for `public/test.html` enters `resolveSafeMediaContentType('text/html')` | Not in `ALLOWED_MEDIA_CONTENT_TYPES` |
| 2 | Response headers set `Content-Type: application/octet-stream`, `Content-Disposition: attachment`, `Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff` | Browser downloads instead of executing |
| 3 | Request with `Range: bytes=9999999-` reaches `requestedStart >= obj.size` | Returns `416 Range Not Satisfiable` with `Content-Range: bytes */<size>` |

#### Conclusion
**Fix Verified** - Untrusted object types cannot execute inline and malformed or out-of-range byte requests are rejected safely.

### 3. Edge Path Traversal, Sensitive Files & Malformed Media Encoding
#### Summary
| Field | Value |
|---|---|
| Issue Type | Sensitive File Exposure & Unhandled Decode Error |
| Impact | High |
| Affected File | `worker.ts:33–209` |
| Test Scenario | `GET /.env`, `GET /catalog.json`, `GET /api/media/%E0%A4%A`, `GET /..%2fserver.ts` |

#### How It Was Fixed
Added edge path validation rejecting `..`/`\\`/`\0`, a `BLOCKED_EDGE_PATHS` `404` list, and `try/catch` around `decodeURIComponent`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `GET /.env` or `GET /catalog.json` matches `BLOCKED_EDGE_PATHS` at `worker.ts:207` | Returns `404 Not Found` with security headers |
| 2 | `GET /api/media/%E0%A4%A` enters `try/catch` at `worker.ts:169` | Caught cleanly, returns JSON `400` instead of `500` |
| 3 | Traversal pathname triggers early check at `worker.ts:137` | Returns `400 Bad Request` |

#### Conclusion
**Fix Verified** - Sensitive configuration/catalog files and malformed paths are stopped at the Cloudflare edge.

### 4. Unauthenticated/Revoked Session Reading Private `/catalog.json`
#### Summary
| Field | Value |
|---|---|
| Issue Type | Weak Production Access Check |
| Impact | High |
| Affected File | `server.ts:2278` |
| Test Scenario | Request `GET /catalog.json` in production with a revoked or non-author session cookie |

#### How It Was Fixed
Upgraded the production `/catalog.json` guard to call `await verifyAuthorRequest(req)` instead of only unsealing the cookie envelope, paired with `no-store` cache headers.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request reaches production `/catalog.json` route | Calls `verifyAuthorRequest(req)` |
| 2 | Revoked or non-author session fails verification | Request is denied before reading private catalog data |

#### Conclusion
**Fix Verified** - Only verified author sessions can access the full private catalog in production.

### 5. Service Worker Caching Private Catalog & Authenticated API Routes
#### Summary
| Field | Value |
|---|---|
| Issue Type | Sensitive Data Cached in Browser |
| Impact | High |
| Affected File | `vite.config.ts:267–298` |
| Test Scenario | Load `/catalog.json` or `GET /api/auth/session` with the Service Worker active |

#### How It Was Fixed
Removed `catalog` from the `cancionero-catalog-data` regex and restricted `cancionero-api-get` to public health/status routes only. Updated `test/func03_04_05.test.ts` to enforce this rule.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Browser requests `/catalog.json` or `GET /api/auth/session` | Does not match `cancionero-catalog-data` or `cancionero-api-get` |
| 2 | Service Worker bypasses runtime caching for the request | Verified by `test/func03_04_05.test.ts` (4/4 pass) |

#### Conclusion
**Fix Verified** - Private catalog and authenticated API responses are never persisted in the PWA runtime cache.

### 6. Protocol-Relative SPA Restore Route & Malformed URI Decoding
#### Summary
| Field | Value |
|---|---|
| Issue Type | Open Redirect / History Injection & Decode Crash |
| Impact | Medium |
| Affected File | `index.html:10–35`, `public/404.html:9–16`, `src/pages/DocsPage.tsx:34–145`, `src/context/NavigationContext.tsx:78–655` |
| Test Scenario | Visit `/?__route=//evil.com`, `/?__route=/\evil.com`, or `/cancion/%E0%A4%A` |

#### How It Was Fixed
Added `isSafeLocalPath` (requires single leading `/`, rejects `//`, `/\`, and `\`) before `history.replaceState` and wrapped every `decodeURIComponent` call in `try/catch`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `/?__route=//evil.com` arrives at `index.html` inline script | `isSafeLocalPath('//evil.com')` returns `false` |
| 2 | `history.replaceState` resets path to `'/'` | External path injection blocked |
| 3 | `/cancion/%E0%A4%A` enters `safeDecodeURIComponent` | Returns input string safely without throwing |

#### Conclusion
**Fix Verified** - Restore routes stay strictly on-origin and malformed URL encodings cannot crash client routing.

### 7. CSV Formula Injection & Google Drive File ID Traversal
#### Summary
| Field | Value |
|---|---|
| Issue Type | Export Formula Injection & Unvalidated API Parameter |
| Impact | Medium |
| Affected File | `src/utils/setlistExport.ts:24–25`, `src/services/googleDriveService.ts:309–598` |
| Test Scenario | Export setlist cue `=CMD|' /C calc'!A0` to CSV; call `GoogleDriveService.fetchAudioBlob('../../other?x=1')` |

#### How It Was Fixed
Neutralized leading formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`) with a single quote in `escapeCsvCell` and enforced `/^[a-zA-Z0-9_-]{1,256}$/` plus `encodeURIComponent` in `validateAndEncodeDriveFileId`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Cue `=CMD\|...` enters `escapeCsvCell` | Prefixed with `'` so spreadsheets treat it as plain text |
| 2 | Invalid `fileId` `'../../other?x=1'` enters `validateAndEncodeDriveFileId` | Fails regex and throws before calling `fetch` |

#### Conclusion
**Fix Verified** - Exported CSV spreadsheets cannot trigger formula execution and Google Drive requests only accept strict file identifiers.

---

## Automated Verification Summary
- **`npm audit --omit=dev`**: `0 vulnerabilities` (4 moderate build-time dev-only alerts remain in `vite-plugin-pwa`).
- **`tsc --noEmit` (`lint_applet`)**: Passed with 0 errors.
- **`compile_applet` / production build**: Succeeded.
- **`npm run verify:dist`**: Verified (run output logged in session).
- **`tsx --test` targeted security/PWA suites** (`func03_04_05`, `securityAndStability`, `cal07AuthHardening`): 34/34 passed.
- **Full `npm test` run**: 626/628 passed prior to the `func03_04_05` assertion update (now passing); 1 pre-existing content-data assertion (`test/analysisDecoupling.test.ts`: `secreto-al-oido.md still has inline audioAnalysis`) is unrelated to security changes and was left untouched to avoid altering song data.
