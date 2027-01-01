import { defineConfig, loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { assertViteApiUrl } from '../../scripts/check-vite-api-url.mjs';

// Phone portrait + tablet/desktop POS. Existing sofa art remains precached.
export default defineConfig(({ command, mode }) => {
  // Build-time safety net (incident 2026-06-13): never bake a localhost API URL
  // into a deployed bundle. Reads the SAME value Vite will inline (process.env
  // wins over the root .env). No-op for `vite dev` (command === 'serve').
  const env = loadEnv(mode, fileURLToPath(new URL('../../', import.meta.url)));
  const simulation = mode === 'simulation';
  if (!simulation) assertViteApiUrl({ value: env.VITE_API_URL, command, app: 'pos' });

  return {
    // Never inherit a real URL or key from root .env in the simulation build.
    define: simulation ? Object.fromEntries(Object.entries({
      VITE_BACKEND_TARGET: 'houzs',
      VITE_API_URL: '/api',
      VITE_HOUZS_API_URL: '/api/scm',
      VITE_HOUZS_POS_URL: '/api',
      VITE_HOUZS_COMPANY_ID: '2',
      VITE_BACKEND_PORTAL_URL: '/catalog',
      VITE_SUPABASE_URL: 'http://127.0.0.1:6288',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'simulation-placeholder-not-a-key',
    }).map(([key, value]) => [`import.meta.env.${key}`, JSON.stringify(value)])) : undefined,
    plugins: [
      react(),
      ...(simulation ? [{
        name: 'simulation-network-isolation',
        enforce: 'pre' as const,
        // Keep simulation entirely local: its own CSP, and the design tokens'
        // system-font fallbacks instead of the web fonts. Production does not
        // register this plugin and retains its fonts.
        transformIndexHtml: (html: string) => ({
          html: html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>/, ''),
          tags: [{
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; object-src 'none'; form-action 'none'; base-uri 'self'",
            },
            injectTo: 'head-prepend' as const,
          }],
        }),
      }] : []),
      VitePWA({
        disable: simulation,
        // 'prompt' (not 'autoUpdate'): the new worker downloads and then waits
        // until it is told to take over. src/lib/app-update.ts registers it and
        // does that between two screens. 'autoUpdate' would reload the page there
        // and then, in the middle of an order.
        registerType: 'prompt',
        injectRegister: false,
        manifest: {
          name: "2990's POS",
          short_name: '2990 POS',
          description: "Sales POS for 2990's Home — phone, tablet and desktop",
          theme_color: '#221F20',
          background_color: '#FFF9EB',
          display: 'standalone',
          orientation: 'any',
          start_url: '/',
          icons: [
            { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          // clientsClaim so the NEW worker takes control of the already-open page
          // the instant it skip-waits. Without it the generated SW never calls
          // clients.claim(), so after SKIP_WAITING the controllerchange that
          // app-update.ts reloads on never fires. skipWaiting stays false: we skip
          // on demand via the message it sends, not automatically.
          clientsClaim: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          // PR #131 fix — raise precache size limit. PR #118 added 2.11 MB
          // bedframe hero photos which blew past the workbox default of 2 MB
          // and broke EVERY GH Actions deploy since 2026-05-26 10:39 UTC.
          // 5 MB gives headroom for future model photos without dropping any
          // into runtime-only caching.
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: /\/api\/products.*/i,
              handler: 'StaleWhileRevalidate',
              options: { cacheName: 'api-products' },
            },
            {
              // Customers' homes that a signed-in tablet has shown (`?keep`), for when it has no network.
              // With one the photo is always asked for: one that was taken down is not there any more.
              // src/lib/product-story-api.ts clears out those that no story shows.
              urlPattern: ({ url }) => url.pathname.startsWith('/product-stories/media/') && url.searchParams.has('keep'),
              handler: 'NetworkFirst',
              options: {
                // Our API answers by origin (Vary): without these a kept photo is never let go of again.
                cacheName: 'story-homes', networkTimeoutSeconds: 4, matchOptions: { ignoreVary: true },
                cacheableResponse: { statuses: [200] }, expiration: { maxEntries: 300, maxAgeSeconds: 14 * 24 * 60 * 60, matchOptions: { ignoreVary: true } },
              },
            },
          ],
        },
      }),
    ],
    envDir: '../../',
    build: {
      // Demo output must never replace the directory used by production deploys.
      outDir: simulation ? 'dist-simulation' : 'dist',
      // Code-splitting (perf, 2026-06-13): without this the POS bundled into a
      // single ~1.2 MB chunk. Route components are lazy() in router.tsx; this
      // additionally carves the big node_modules vendors into their own chunks
      // so they cache across deploys (app code churns far more often than React /
      // Supabase / TanStack do) and download in parallel.
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (
              id.includes('/react-dom/') || id.includes('/react/') ||
              id.includes('/scheduler/') || id.includes('/react-router/')
            ) return 'react-vendor';
            if (id.includes('/@supabase/')) return 'supabase';
            if (/\/@tanstack\/(react-query|query-core)\//.test(id)) return 'query';
            if (id.includes('/lucide-react/')) return 'icons';
            if (id.includes('/react-hook-form/')) return 'forms';
            if (id.includes('/zod/')) return 'zod';
            // The rest goes with what uses it. Gathered in one file it put the PDF makers, for
            // printing an order, into what the POS loads to start: almost half of it (2026-12-27).
            return undefined;
          },
        },
      },
    },
    server: simulation
      ? { port: 6288, host: '127.0.0.1', strictPort: true, hmr: false }
      : { port: 6273, host: true, strictPort: false },
    preview: { port: 4273 },
  };
});
