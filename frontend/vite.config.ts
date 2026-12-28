/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';
import { APP_NAME, APP_SHORT_NAME, APP_DESCRIPTION, THEME_COLOR, BACKGROUND_COLOR } from './src/config.ts';

/** Inject <link rel="preload"> for the self-hosted fonts used above the fold (avoids late swaps / layout shift). */
function preloadFonts(names: string[]): Plugin {
  return {
    name: 'preload-fonts',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter((f) => f.endsWith('.woff2') && names.some((n) => f.includes(`${n}-`)));
        return files.map((f) => ({ tag: 'link', injectTo: 'head' as const, attrs: { rel: 'preload', href: `./${f}`, as: 'font', type: 'font/woff2', crossorigin: '' } }));
      },
    },
  };
}

// Tunnel check-ins and documentation edits don't change the installed app.
const revision = spawnSync('git', ['log', '-1', '--format=%cs', '--', 'frontend', 'backend'], {
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  encoding: 'utf8',
});
const updated = revision.stdout?.trim() || new Date().toISOString().slice(0, 10);

export default defineConfig({
  define: { __APP_UPDATED__: JSON.stringify(updated) },
  base: './',
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    // index.html's <title> comes from src/config.ts so the app name lives in one place.
    { name: 'app-name-title', transformIndexHtml: (html: string) => html.replace('%APP_NAME%', APP_NAME) },
    preloadFonts(['cinzel-latin-700-normal', 'cinzel-latin-600-normal', 'eb-garamond-latin-400-normal']),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/*.png'],
      manifest: {
        name: APP_NAME,
        short_name: APP_SHORT_NAME,
        description: APP_DESCRIPTION,
        theme_color: THEME_COLOR,
        background_color: BACKGROUND_COLOR,
        display: 'standalone',
        
        start_url: './',
        scope: './',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Precache the app shell so it opens offline; campaign data always comes from the API.
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2}'],
        navigateFallback: 'index.html',
        // /cdn-cgi/ is Cloudflare's own, e.g. signing out at its gate.
        navigateFallbackDenylist: [/^\/api\//, /^\/cdn-cgi\//],
        cleanupOutdatedCaches: true,
        // Map images (the user's own uploads) are kept for offline play. Their URLs carry a version (?v=), so a
        // cached copy is never stale. Cleared on sign-out (ui/auth.tsx).
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/') && url.pathname.endsWith('/image') && url.searchParams.has('v'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'map-images',
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  // Dev: forward API calls to FastAPI (uvicorn on :8000).
  server: { proxy: { '/api': { target: process.env.API_TARGET ?? 'http://127.0.0.1:8000', changeOrigin: false } } },
  preview: { proxy: { '/api': { target: process.env.API_TARGET ?? 'http://127.0.0.1:8000', changeOrigin: false } } },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 1500 },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
