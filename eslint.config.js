// ESLint's recommended rules, with the globals of where each file runs: the browser for the web app
// and the unit tests, Node for the scripts, the configs and the integration tests.
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['web/vendor/', 'android/', 'coverage/', 'test-results/', '.vitest/'] },
  js.configs.recommended,
  {
    files: ['web/**/*.js', 'tests/unit/**/*.js', 'tests/shared/**/*.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['scripts/**/*.js', 'tests/integration/**/*.js', '*.config.js'],
    languageOptions: { globals: globals.node },
  },
];
