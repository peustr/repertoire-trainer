// Integration tests (tests/integration): each workflow of the app from start to end, in headless
// Chromium with a phone's screen, against the app as scripts/serve.js serves it, with the real
// Stockfish.
import { defineConfig, devices } from '@playwright/test';

const PORT = 8181; // not the dev server's 8080, which may be running

export default defineConfig({
  testDir: 'tests/integration',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { ...devices['Pixel 7'], baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  webServer: {
    command: 'node scripts/serve.js',
    env: { PORT: String(PORT) },
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
  },
});
