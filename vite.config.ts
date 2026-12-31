import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { patchEssentiaWasmToEsm } from './scripts/essentiaCspPatch.mjs';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

function essentiaCspSafePlugin(): Plugin {
  const virtualId = '\0essentia-wasm-csp-safe.js';
  const essentiaWasmFile = path.resolve(
    rootDir,
    'node_modules/essentia.js/dist/essentia-wasm.web.js'
  );
  return {
    name: 'essentia-csp-safe-plugin',
    enforce: 'pre',
    resolveId(source) {
      const normalized = source.replace(/\\/g, '/');
      if (
        normalized === 'essentia.js/dist/essentia-wasm.web.js' ||
        normalized.endsWith('/essentia.js/dist/essentia-wasm.web.js')
      ) {
        return virtualId;
      }
      return null;
    },
    load(id) {
      if (id !== virtualId) return null;
      const raw = fs.readFileSync(essentiaWasmFile, 'utf-8');
      return patchEssentiaWasmToEsm(raw);
    }
  };
}

function buildStaticCspMetaPlugin(): Plugin {
  return {
    name: 'static-csp-meta-plugin',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html) {
      // Remove any pre-existing CSP meta tag to guarantee idempotency
      const cleanedHtml = html.replace(
        /\s*<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>\s*/gi,
        '\n'
      );

      const scriptHashes: string[] = [];
      const inlineScriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
      let match: RegExpExecArray | null;
      while ((match = inlineScriptRegex.exec(cleanedHtml)) !== null) {
        const attrs = match[1] || '';
        const body = match[2] || '';
        if (/\bsrc\s*=/.test(attrs)) continue;
        if (/type\s*=\s*["']application\/ld\+json["']/i.test(attrs)) continue;
        if (!body.trim()) continue;
        const hash = crypto.createHash('sha256').update(body, 'utf8').digest('base64');
        scriptHashes.push(`'sha256-${hash}'`);
      }

      const cspDirectives = [
        "default-src 'self'",
        [
          "script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://apis.google.com https://accounts.google.com https://www.googletagmanager.com",
          ...scriptHashes
        ].join(' '),
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob: https:",
        "media-src 'self' blob: data: https:",
        "worker-src 'self' blob:",
        "connect-src 'self' https://api.github.com https://raw.githubusercontent.com https://cdn.jsdelivr.net https://huggingface.co https://*.hf.co https://open.spotify.com https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://accounts.google.com https://securetoken.googleapis.com https://identitytoolkit.googleapis.com https://fonts.googleapis.com https://fonts.gstatic.com https://www.googletagmanager.com https://www.google-analytics.com",
        "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://open.spotify.com https://*.firebaseapp.com https://accounts.google.com",
        "object-src 'none'",
        "base-uri 'self'"
      ].join('; ');

      const escapedCsp = cspDirectives.replace(/"/g, '&quot;');
      const cspMetaTag = `    <meta http-equiv="Content-Security-Policy" content="${escapedCsp}" />`;
      return cleanedHtml.replace('<head>', `<head>\n${cspMetaTag}`);
    }
  };
}

export default defineConfig(() => {
  const rawBase =
    process.env.VITE_BASE_URL ||
    process.env.BASE_PATH ||
    (process.env.GITHUB_ACTIONS === 'true' || process.env.WORKERS_CI === '1'
      ? '/cancionero/'
      : '/');
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

  return {
    base,
    plugins: [
      essentiaCspSafePlugin(),
      react(),
      tailwindcss(),
      {
        name: 'public-catalog-only-build-plugin',
        apply: 'build',
        enforce: 'pre',
        resolveId(source, importer) {
          if (
            importer &&
            importer.replace(/\\/g, '/').endsWith('/src/data/initialSongs.ts') &&
            source.endsWith('catalog.json') &&
            !source.endsWith('catalog.public.json')
          ) {
            const publicLite = path.resolve(rootDir, 'public/catalog.public.json');
            if (fs.existsSync(publicLite)) {
              return publicLite;
            }
          }
          return null;
        },
        closeBundle() {
          const distCatalog = path.resolve(rootDir, 'dist/catalog.json');
          if (fs.existsSync(distCatalog)) {
            fs.rmSync(distCatalog, { force: true });
          }

          // Cloudflare Workers Static Assets rejects public/_redirects rule `/* /index.html 200` (code 100324).
          // SPA routing is handled by `not_found_handling = "single-page-application"` in wrangler.toml.
          // Strip dist/_redirects here so stale copies in remote branches never break deployment.
          const distRedirects = path.resolve(rootDir, 'dist/_redirects');
          if (fs.existsSync(distRedirects)) {
            fs.rmSync(distRedirects, { force: true });
          }

          // Cloudflare Workers Static Assets enforces a 25 MiB per-file cap.
          // @huggingface/transformers emits a 25.6 MiB ort-wasm binary into dist/assets/
          // even though the worker loads ONNX Runtime WASM from jsDelivr CDN on demand.
          const distAssetsDir = path.resolve(rootDir, 'dist/assets');
          if (fs.existsSync(distAssetsDir)) {
            const MAX_ASSET_BYTES = 20 * 1024 * 1024;
            for (const entry of fs.readdirSync(distAssetsDir)) {
              if (!/^ort-wasm.*\.wasm$/i.test(entry)) continue;
              const fullPath = path.join(distAssetsDir, entry);
              if (fs.statSync(fullPath).size > MAX_ASSET_BYTES) {
                fs.rmSync(fullPath, { force: true });
              }
            }
          }
        }
      },
      VitePWA({
        registerType: 'prompt',
        injectRegister: 'auto',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          '404.html'
        ],
        manifest: {
          id: base,
          name: 'Cancionero de versos perdidos',
          short_name: 'Cancionero',
          description:
            'Cancionero de autor con letras, acordes, diccionario armónico, atril de directo y estudio de audio 100% local.',
          theme_color: '#0f0e0d',
          background_color: '#0f0e0d',
          display: 'standalone',
          orientation: 'any',
          lang: 'es',
          start_url: base,
          scope: base,
          categories: ['music', 'entertainment', 'utilities'],
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable'
            },
            {
              src: 'icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any'
            }
          ]
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          // Keep initial PWA precache lightweight: defer WASM DSP binaries, full catalog, and analysis JSONs to runtime caching
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          globIgnores: [
            '**/sitemap*.xml',
            '**/feed.xml',
            'cancionero/**',
            '404.html',
            '**/*.wasm',
            'analysis/**',
            'diagrams/**',
            'catalog.json',
            'data/*.json',
            '**/*.map'
          ],
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/\/api\//, /\.(?:json|wasm|xml|txt|webmanifest)$/i],
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            },
            {
              urlPattern: /\/(?:data\/.*-dictionary\.json|essentia-wasm\.web\.wasm|assets\/ort-wasm[^/]*\.wasm)(?:\?.*)?$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'cancionero-dsp-dictionaries',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 30
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            },
            {
              urlPattern: /\/(?:catalog\.public|albums|setlists)\.json(?:\?.*)?$/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'cancionero-catalog-data',
                networkTimeoutSeconds: 4,
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 7
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            },
            {
              urlPattern: /\/analysis\/[^/]+\.json(?:\?.*)?$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'cancionero-song-analysis',
                expiration: {
                  maxEntries: 100,
                  maxAgeSeconds: 60 * 60 * 24 * 30
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            },
            {
              urlPattern: /\/api\/(?:health|separate-stems\/status|transcribe-guitar-tab\/external\/status)(?:\?.*)?$/i,
              method: 'GET',
              handler: 'NetworkFirst',
              options: {
                cacheName: 'cancionero-api-get',
                networkTimeoutSeconds: 4,
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            },
            {
              urlPattern: ({ request }) =>
                request.destination === 'image' || request.destination === 'audio',
              handler: 'CacheFirst',
              options: {
                cacheName: 'cancionero-media-assets',
                expiration: {
                  maxEntries: 60,
                  maxAgeSeconds: 60 * 60 * 24 * 30
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            }
          ]
        },
        devOptions: {
          enabled: false
        }
      }),
      buildStaticCspMetaPlugin(),
      {
        name: 'sync-assets-plugin',
        buildStart() {
          const copyIfChanged = (src: string, dst: string) => {
            if (!fs.existsSync(src)) return;
            if (fs.existsSync(dst)) {
              const s = fs.statSync(src);
              const d = fs.statSync(dst);
              if (s.size === d.size && s.mtimeMs <= d.mtimeMs) return;
            }
            fs.copyFileSync(src, dst);
          };

          try {
            const publicDir = path.resolve(rootDir, 'public');
            if (!fs.existsSync(publicDir)) {
              fs.mkdirSync(publicDir, { recursive: true });
            }
            const publicCatalog = path.resolve(publicDir, 'catalog.json');
            if (fs.existsSync(publicCatalog)) {
              fs.rmSync(publicCatalog, { force: true });
            }
            for (const jsonFile of ['albums.json', 'setlists.json']) {
              copyIfChanged(
                path.resolve(rootDir, jsonFile),
                path.resolve(publicDir, jsonFile)
              );
            }
            const wasmSource = path.resolve(rootDir, 'node_modules/essentia.js/dist/essentia-wasm.web.wasm');
            const publicWasm = path.resolve(publicDir, 'essentia-wasm.web.wasm');
            if (fs.existsSync(wasmSource) && !fs.existsSync(publicWasm)) {
              fs.copyFileSync(wasmSource, publicWasm);
            }
            const publicDataDir = path.resolve(publicDir, 'data');
            if (!fs.existsSync(publicDataDir)) {
              fs.mkdirSync(publicDataDir, { recursive: true });
            }
            for (const dictFile of ['chord-dictionary.json', 'scale-dictionary.json']) {
              copyIfChanged(
                path.resolve(rootDir, 'data', dictFile),
                path.resolve(publicDataDir, dictFile)
              );
            }
          } catch (err) {
            console.warn('Vite assets sync plugin notice:', err);
          }
        }
      }
    ],
    worker: {
      format: 'es',
      plugins: () => [essentiaCspSafePlugin()]
    },
    build: {
      reportCompressedSize: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('essentia-wasm-csp-safe')) return 'vendor-audio';
            if (!id.includes('node_modules')) return undefined;
            if (
              id.includes('node_modules/react/') ||
              id.includes('node_modules/react-dom/') ||
              id.includes('node_modules/scheduler/')
            ) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/firebase/') || id.includes('node_modules/@firebase/')) {
              return 'vendor-firebase';
            }
            if (
              id.includes('node_modules/recharts/') ||
              id.includes('node_modules/d3-') ||
              id.includes('node_modules/victory-vendor/')
            ) {
              return 'vendor-charts';
            }
            if (id.includes('node_modules/marked/')) {
              return 'vendor-marked';
            }
            if (id.includes('node_modules/katex/')) {
              return 'vendor-katex';
            }
            if (id.includes('node_modules/jspdf/') || id.includes('node_modules/jszip/')) {
              return 'vendor-export';
            }
            if (id.includes('node_modules/motion/') || id.includes('node_modules/framer-motion/')) {
              return 'vendor-motion';
            }
            if (id.includes('node_modules/lucide-react/')) {
              return 'vendor-icons';
            }
            if (
              id.includes('node_modules/essentia.js/') ||
              id.includes('node_modules/web-audio-beat-detector/') ||
              id.includes('node_modules/@audio/beat/')
            ) {
              return 'vendor-audio';
            }
            return undefined;
          }
        }
      }
    },
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.')
      },
      dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime']
    },
    optimizeDeps: {
      entries: ['index.html', 'src/main.tsx'],
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'js-yaml',
        'recharts',
        'firebase/app',
        'firebase/auth',
        'jspdf',
        'jszip',
        'katex',
        'marked',
        'web-audio-beat-detector'
      ],
      exclude: ['@huggingface/transformers', 'mermaid']
    },
    server: (() => {
      // HMR is disabled in AI Studio via DISABLE_HMR or Cloud Run K_SERVICE env var.
      // Do not modify—file watching is disabled to prevent flickering and save CPU/RAM.
      const disableHmr = process.env.DISABLE_HMR === 'true' || Boolean(process.env.K_SERVICE);
      return {
        hmr: !disableHmr,
        watch: disableHmr ? null : {}
      };
    })()
  };
});
