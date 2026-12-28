// ESLint's recommended rules, with the globals of where each file runs: the browser for the web app
// and the unit tests, Node for the scripts, the configs and the integration tests.
import js from '@eslint/js';
import globals from 'globals';

export default [
  // ESLint doesn't read .gitignore: these hold copies of the libraries (a local Gradle build copies
  // web/ into android/app/build) and the coverage report's own scripts.
  { ignores: ['web/vendor/', 'android/', 'coverage/'] },
  js.configs.recommended,
  {
    files: ['web/**/*.js', 'tests/unit/**/*.js', 'tests/shared/**/*.js'],
    languageOptions: { globals: globals.browser },
  },
  // gc(), which vitest.config.js gives the unit tests that measure memory.
  { files: ['tests/unit/**/*.js'], languageOptions: { globals: { gc: 'readonly' } } },
  {
    files: ['scripts/**/*.js', 'tests/integration/**/*.js', '*.config.js'],
    languageOptions: { globals: globals.node },
  },
];
