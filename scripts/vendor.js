// Copies the browser files of the pinned libraries into web/vendor/ (gitignored).
import { cpSync, rmSync } from 'node:fs';

const out = 'web/vendor/';
const copy = (from, to, filter) =>
  cpSync('node_modules/' + from, out + to, { recursive: true, filter });

rmSync(out, { recursive: true, force: true });
copy('@lichess-org/chessground/dist/chessground.min.js', 'chessground.js');
for (const name of ['base', 'cburnett']) {
  copy(`@lichess-org/chessground/assets/chessground.${name}.css`, `chessground.${name}.css`);
}
copy(
  '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  'inter-latin-wght-normal.woff2',
);
// Not its types, source maps, or the modules that neither the app nor chessops loads.
const unused = /\.(d\.ts|map)$|[\\/](debug|index|transform)\.js$/;
copy('chessops/dist', 'chessops', file => !unused.test(file));
copy('@badrap/result/dist/mjs/index.mjs', 'result.js');
// Under a name without its version, which only this script has to know. The script loads the
// .wasm file of its own name.
for (const ext of ['js', 'wasm']) {
  copy(`stockfish/bin/stockfish-19-lite-single.${ext}`, `stockfish/stockfish.${ext}`);
}
console.log('Copied the libraries into ' + out);
