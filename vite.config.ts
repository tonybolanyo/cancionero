import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  const rawBase =
    process.env.VITE_BASE_URL ||
    process.env.BASE_PATH ||
    (process.env.GITHUB_ACTIONS === 'true' ? '/cancionero/' : '/');
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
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
          maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,wasm}', 'data/*.json'],
          globIgnores: ['**/sitemap*.xml', 'cancionero/**', '404.html', '**/ort-wasm*.wasm'],
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/\/api\//, /\.(?:json|wasm|xml|txt|webmanifest)$/i],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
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
              urlPattern: /\/(?:catalog|albums|setlists)\.json(?:\?.*)?$/i,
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
              urlPattern: /\/api\/.*/i,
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
      {
        name: 'sync-assets-plugin',
        buildStart() {
          try {
            const publicDir = path.resolve(rootDir, 'public');
            if (!fs.existsSync(publicDir)) {
              fs.mkdirSync(publicDir, { recursive: true });
            }
            for (const jsonFile of ['catalog.json', 'albums.json', 'setlists.json']) {
              const srcJson = path.resolve(rootDir, jsonFile);
              const dstJson = path.resolve(publicDir, jsonFile);
              if (fs.existsSync(srcJson)) {
                fs.copyFileSync(srcJson, dstJson);
              }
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
              const srcDict = path.resolve(rootDir, 'data', dictFile);
              const dstDict = path.resolve(publicDataDir, dictFile);
              if (fs.existsSync(srcDict)) {
                fs.copyFileSync(srcDict, dstDict);
              }
            }
          } catch (err) {
            console.warn('Vite assets sync plugin notice:', err);
          }
        }
      }
    ],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.')
      },
      dedupe: ['react', 'react-dom']
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'js-yaml',
        'jspdf',
        'jszip',
        'recharts',
        'firebase/app',
        'firebase/auth',
        'web-audio-beat-detector'
      ],
      exclude: ['@huggingface/transformers']
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {}
    }
  };
});
