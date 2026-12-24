# CLAUDE.md

Repertoire Trainer is a small, offline Android chess opening trainer. One Kotlin activity (`android/`) hosts a WebView that serves the web app in `web/` from the APK's assets through `WebViewAssetLoader`. README.md explains how the parts fit together.

## Scope

- Library: openings (name, colour, raw PGN) kept in localStorage. Add from a .pgn file or pasted PGN in English notation, as Lichess, chess.com and ChessBase export it (several games merge into one move tree; illegal moves and games from another start position are reported), rename, and delete after an in-page confirmation.
- Opening view: board, back, forward and flip, the PGN comment for the current move, and a move list with variations and the annotation symbols of Lichess's study editor. Any legal move can be played to explore; moves not in the PGN form a temporary scratch line. A Stockfish toggle shows an eval bar and the top lines in SAN with their depth; a settings dialog sets the search depth, the number of lines and the engine's memory.
- Drill ("Train"): every line (start to leaf) in PGN order, each from move 1. The app plays the opponent, the user plays from memory. A wrong move snaps back with a red flash and offers "Show move". Another repertoire move is pointed out (with "Show move"), not counted as a mistake. A summary closes the drill.
- Out of scope: spaced repetition, stats or history, accounts or sync, anything online, puzzles, sparring or playing the engine, PGN editing or export, themes, sounds, "Train from here".

## Rules

- Build only what is listed above. If something else seems useful, ask first; don't build it.
- Keep the code minimal and readable: no duplicate or dead code, clear names, and comments that explain why.
- Plain HTML, CSS and ES modules; no bundler, framework or TypeScript.
- Libraries are pinned in `package.json`; `npm run vendor` copies the files the app needs into `web/vendor/` (gitignored). Stockfish is the lite single-threaded build only: the multi-threaded builds need SharedArrayBuffer, which Android's WebView doesn't provide.
- Prettier formats the web code and ktlint (through Spotless) the Kotlin code; ESLint lints the JavaScript and Android Lint the app. CI fails when they find anything.
- Unit tests (`tests/unit`, Vitest in headless Chromium) test behaviour, not code, and cover all of `web/js`; each workflow has one integration test (`tests/integration`, Playwright); `android/app/src/androidTest` tests the activity on an emulator. CI runs all three.
- The look is the dark palette (paper, sand, bark, ink, flame) with Inter, as in `web/style.css`.
- Never commit the signing keystore or its passwords: CI reads them from Actions secrets.

## Commands

- `npm ci && npm run vendor`, then `npm run dev` serves `web/` on http://localhost:8080.
- `npm run lint` checks the web code and `npm run format` formats it; in `android/`, `./gradlew spotlessCheck` and `./gradlew spotlessApply` do the same for Kotlin, and `./gradlew lintRelease` runs Android Lint.
- `npm test` runs the unit tests, failing below 100% coverage, then the integration tests; `npx playwright install --only-shell chromium` installs their browser once. In `android/`, `./gradlew connectedCheck` runs the activity tests on an emulator.
- `.github/workflows/apk.yml` checks and tests the code and builds a signed release APK on every push to main, then puts it in the `latest` release.
