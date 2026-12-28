// Unit tests (tests/unit): Vitest runs them in headless Chromium, the engine of Android's WebView.
// With --coverage (npm run test:unit), the run fails if they leave any line, statement, branch or
// function of web/js uncovered.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// The libraries resolve as in the app, through the import map in web/index.html: a name ending in
// "/" maps every path under it ("chessops/chess.js"), any other name maps itself.
const web = new URL('web/', import.meta.url);
const html = readFileSync(new URL('index.html', web), 'utf8');
const { imports } = JSON.parse(html.match(/<script type="importmap">([^<]*)<\/script>/)[1]);
const alias = Object.entries(imports).map(([name, path]) => ({
  find: new RegExp(`^${name}${name.endsWith('/') ? '' : '$'}`),
  replacement: fileURLToPath(new URL(path, web)).replaceAll('\\', '/'),
}));

// The vendored libraries name source maps that `npm run vendor` leaves out. Loading their files
// here, rather than letting Vite read them, keeps Vite from looking for the maps.
const vendor = fileURLToPath(new URL('vendor/', web)).replaceAll('\\', '/');
const loadVendorWithoutMaps = {
  name: 'load-vendor-without-maps',
  load: id => (id.startsWith(vendor) && id.endsWith('.js') ? readFileSync(id, 'utf8') : null),
};

export default defineConfig({
  plugins: [loadVendorWithoutMaps],
  resolve: { alias },
  test: {
    include: ['tests/unit/**/*.test.js'],
    setupFiles: ['tests/unit/setup.js'],
    browser: {
      enabled: true,
      headless: true,
      // gc() and exact heap sizes (performance.memory), for the tests that measure memory.
      provider: playwright({
        launchOptions: { args: ['--js-flags=--expose-gc', '--enable-precise-memory-info'] },
      }),
      instances: [{ browser: 'chromium' }],
      viewport: { width: 390, height: 844 },
    },
    coverage: {
      provider: 'v8',
      include: ['web/js/**/*.js'],
      thresholds: { 100: true },
    },
  },
});
