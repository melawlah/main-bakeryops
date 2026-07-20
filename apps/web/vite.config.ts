import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon-32.png', 'apple-touch-icon.png', 'icon.svg', 'icon-maskable-512.png'],
      manifest: {
        name: 'BakeryOps — Wazobia Bakery',
        short_name: 'BakeryOps',
        description: 'Wholesale bakery operations platform for Wazobia Bakery',
        theme_color: '#2C1810',
        background_color: '#FDF7F0',
        display: 'standalone',
        orientation: 'portrait-primary',
        scope: '/',
        start_url: '/wholesale',
        icons: [
          { src: 'icon-72.png', sizes: '72x72', type: 'image/png' },
          { src: 'icon-96.png', sizes: '96x96', type: 'image/png' },
          { src: 'icon-128.png', sizes: '128x128', type: 'image/png' },
          { src: 'icon-144.png', sizes: '144x144', type: 'image/png' },
          { src: 'icon-152.png', sizes: '152x152', type: 'image/png' },
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-384.png', sizes: '384x384', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          {
            name: 'Orders',
            short_name: 'Orders',
            description: 'View and manage orders',
            url: '/wholesale/orders',
            icons: [{ src: 'icon-96.png', sizes: '96x96' }],
          },
          {
            name: 'Production',
            short_name: 'Production',
            description: 'View production plan',
            url: '/wholesale/production',
            icons: [{ src: 'icon-96.png', sizes: '96x96' }],
          },
        ],
        categories: ['business', 'productivity'],
        lang: 'en-CA',
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // Push-notification handlers live in a separate file imported into the
        // Workbox-generated service worker (see public/sw-push.js).
        importScripts: ['/sw-push.js'],
        runtimeCaching: [
          {
            // Dashboard API responses — fresh-first, short cache for offline peek.
            urlPattern: /^https?:\/\/.*\/api\/dashboard\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-dashboard-cache',
              expiration: { maxEntries: 10, maxAgeSeconds: 5 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'gstatic-fonts-cache',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
        ],
        navigateFallback: '/index.html',
        // Never serve the SPA shell for API/webhook calls.
        navigateFallbackDenylist: [/^\/api\//, /^\/webhooks\//],
      },
      devOptions: {
        enabled: false, // PWA off in dev — avoids stale-cache confusion.
      },
    }),
  ],
})
