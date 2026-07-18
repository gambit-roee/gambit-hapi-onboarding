// Opt-in live suite (plan/TESTS.md): runs against the REAL bball-gm.com API.
// Never part of the default `npm test` run — invoke with `npm run test:live`.
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    // jsdom so the site bridge's localStorage writes work in the live session
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/live/**/*.livetest.ts'],
    testTimeout: 30_000,
  },
})
