import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: '/kitchen-diary/',
  plugins: [
    react(),
    VitePWA({
      // The new worker takes over at once; the page registers it and reloads itself
      // (src/pwa/auto-update.ts), so the plugin injects no registration of its own.
      registerType: 'autoUpdate',
      injectRegister: false,
      manifest: {
        name: 'Kitchen Diary',
        short_name: 'Kitchen Diary',
        start_url: '/kitchen-diary/',
        scope: '/kitchen-diary/',
        display: 'standalone',
        background_color: '#FFE6EF',
        theme_color: '#FFE6EF',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Said outright: without the plugin's own registration it does not turn these on itself.
        skipWaiting: true,
        clientsClaim: true,
      },
    }),
  ],
  build: {
    rolldownOptions: {
      output: {
        // The product table is the biggest single piece and changes rarely: in a file of its
        // own it loads beside the app code and stays cached across releases that do not touch it.
        codeSplitting: {
          groups: [{ name: 'products', test: /[\/]data[\/]nutrition[\/]products\.ts$/ }],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
  },
})
