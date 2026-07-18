/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Our app lives under /app/ so the root of the origin can serve the REAL bball-gm.com
// through a same-origin proxy — that's what lets the chat read/write the site's
// localStorage and show changes in its actual UI (see plan/notes.md, proxy pivot).
const SITE = 'https://bball-gm.com'
const proxyEntry = { target: SITE, changeOrigin: true }

export default defineConfig({
  plugins: [react()],
  base: '/app/',
  build: {
    // Emit into dist/app so Vercel can serve our files at /app/* while rewrites at the
    // origin root proxy the real site (see vercel.json).
    outDir: 'dist/app',
  },
  server: {
    proxy: {
      // Site SPA routes (exact) — wouter routes discovered in the site bundle
      '^/$': proxyEntry,
      '^/teams$': proxyEntry,
      '^/players$': proxyEntry,
      '^/salary-cap$': proxyEntry,
      // Site static assets + API
      '/assets': proxyEntry,
      '/images': proxyEntry,
      '/favicon.svg': proxyEntry,
      '/api': proxyEntry,
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
  },
})
