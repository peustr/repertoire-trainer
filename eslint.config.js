// ESLint's recommended rules, with the globals of the browser (web/) and Node (scripts/).
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['web/vendor/', 'android/'] },
  js.configs.recommended,
  { files: ['web/**/*.js'], languageOptions: { globals: globals.browser } },
  { files: ['scripts/**/*.js', 'eslint.config.js'], languageOptions: { globals: globals.node } },
];
