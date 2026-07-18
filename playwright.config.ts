// Opt-in real-browser e2e (`npm run test:e2e`) — NEVER part of the default `npm test`.
// This is the only automated coverage of the DOM-automation layer (siteDriver against the
// real site through the dev proxy); jsdom cannot verify it (plan/TESTS.md).
import { defineConfig } from '@playwright/test'

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173'

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  retries: 0,
  workers: 1,
  use: { baseURL },
  // With E2E_BASE_URL set, an already-running dev server is used instead.
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'npm run dev',
        url: `${baseURL}/app/`,
        reuseExistingServer: true,
        timeout: 30_000,
      },
})
