# Repertoire Trainer

A small, offline Android app for learning chess opening repertoires. You add an opening from a PGN
file, browse it on a board with its variations and comments, check positions with Stockfish, and
drill every line from memory while the app plays the other side.

The app is a web page in an Android shell: one Kotlin activity hosts a WebView, which shows the web
app bundled in the APK. The same web app runs in a desktop browser for development.

## How it fits together

```
android/                         the Android shell
  app/src/main/java/.../MainActivity.kt
  app/src/main/AndroidManifest.xml, res/   manifest, icon, colours, theme
  app/build.gradle.kts            app build: SDK levels, signing, Lint
  build.gradle.kts                plugins: Android, Kotlin, Spotless (ktlint)
web/                             the web app, copied into the APK's assets
  index.html                      loads the styles, the import map and js/app.js
  style.css                       every style, in one file
  js/app.js                       hash router: library, opening and drill pages
  js/library.js                   library page: list, add, rename, delete
  js/opening.js                   opening page: board, move list, scratch line, Stockfish
  js/drill.js                     drill page
  js/chess.js                     PGN to move tree, lines, SAN (on top of chessops)
  js/engine.js                    Stockfish in a Web Worker
  js/store.js                     everything saved in localStorage
  js/ui.js                        DOM helpers, dialogs, navigation, the board (chessground)
  vendor/                         the libraries, copied by `npm run vendor` (not in git)
scripts/vendor.js                copies the libraries' browser files into web/vendor/
scripts/serve.js                 serves web/ for development
.github/workflows/apk.yml        CI: checks, builds and releases the APK
```

### The Android shell

`MainActivity.kt` serves `web/` from the APK's assets at
`https://appassets.androidplatform.net/assets/` with `WebViewAssetLoader`, because ES modules, Web
Workers and WebAssembly don't load from `file://`. It also:

- opens Android's file picker for the page's file input, accepting any file type, because Android
  often doesn't recognise `.pgn`;
- passes the back button to the page, and leaves the app when the page says it's on the library;
- keeps the page clear of the system bars, the display cutout and the keyboard;
- saves the WebView's history when Android restarts the app, so the page comes back where it was;
- pauses the WebView while the app is out of sight, and destroys it when the activity ends;
- starts again on the library if Android ends the page's process (to free memory) or it crashes.

The page and the activity talk through two functions on `window`, set by the web app:

| Function                        | Called by the activity                             | Returns                                     |
| ------------------------------- | -------------------------------------------------- | ------------------------------------------- |
| `appBack()`                     | on back                                            | `false` on the library, so the app closes   |
| `appOpenFile(base64, fileName)` | with a file picked while Android restarted the app | nothing; opens the Add dialog with the file |

### The web app

The web app is plain HTML, CSS and ES modules, with no build step. `index.html` maps the library
names (`chessground`, `chessops/…`) to `web/vendor/` with an import map.

`app.js` shows a page for the address: `#/` is the library, `#/opening/<id>` an opening and
`#/drill/<id>` its drill. Each page renders into `#app` and returns a function that frees what it
holds (the board's listeners, Stockfish, timers); the router calls it before the next page. A page
keeps its progress (the position, a drill's line) in its history entry with `savePageState()`.

`chess.js` reads a PGN with chessops and merges all its games into one move tree; the comment above
`newNode()` describes a node. A line is a path from the start to a leaf. Moves the PGN reader can't
read, and games that start from another position, are left out and reported.

### Stored data

Everything is in the WebView's localStorage, under three kinds of key (`store.js`):

- `openings`: the library, as a list of
  `{ id, name, colour, lineCount, unreadMoveCount, skippedGameCount }`. The counts summarise each
  PGN, so the library shows them without reading any PGN.
- `pgn:<id>`: an opening's PGN, as it was added. It is read only when the opening is opened.
- `engine`: Stockfish's settings, `{ depth, lines, memory }`, once they have been changed.

`store.js` also reads the older format, which kept each PGN inside its `openings` entry, and moves
the PGNs to their own keys when the app starts.

### Stockfish

Stockfish 19 runs in a Web Worker, as the lite single-threaded WebAssembly build (about 2 MB). The
multi-threaded builds need `SharedArrayBuffer`, which Android's WebView doesn't provide, so the
engine uses one core whatever the phone has.

The worker starts when Stockfish is switched on. It is ended, freeing its memory, when Stockfish is
switched off, when the opening page is left and when its settings change. A search stops while the
app is out of sight. The settings dialog (the sliders icon next to the switch) sets:

| Setting | Default | Choices         | What it does                                              |
| ------- | ------- | --------------- | --------------------------------------------------------- |
| Depth   | 20      | 12 to 30        | how deep each position is searched; deeper takes longer   |
| Lines   | 3       | 1 to 5          | how many of the best moves are shown                      |
| Memory  | 32 MB   | 16 MB to 256 MB | Stockfish's hash table; more helps deep searches a little |

## Developing

You need Node.js 24. For an APK you also need JDK 21 and the Android SDK.

```sh
npm ci            # installs the libraries and the tools
npm run vendor    # copies the libraries into web/vendor/
npm run dev       # serves web/ on http://localhost:8080
```

Use a desktop browser with a phone-sized window. Everything works except what needs Android: the
system file picker, the back button and restarts.

### Formatting and linting

Prettier formats the web code (and the Markdown, JSON and YAML), and ESLint checks the JavaScript.
ktlint, through Gradle's Spotless plugin, formats the Kotlin code, and Android Lint checks the app.
`.editorconfig` sets the indentation and the 100-character lines for all of them. CI fails if any of
them finds something.

```sh
npm run format    # formats the web code
npm run lint      # ESLint and Prettier's check

cd android
./gradlew spotlessApply   # formats the Kotlin code
./gradlew spotlessCheck   # checks it
./gradlew lintRelease     # Android Lint
```

### Building an APK on your machine

CI builds the APK that you install; a local build is for testing on a phone or an emulator. Run
`npm run vendor` first: the APK takes its files from `web/`. The release build is signed with the
key named by four environment variables (in PowerShell here):

```powershell
$env:JAVA_HOME = "<path to JDK 21>"
$env:ANDROID_HOME = "<path to the Android SDK>"
$env:KEYSTORE_FILE = "<path to release.jks>"
$env:KEYSTORE_PASSWORD = "<keystore password>"
$env:KEY_ALIAS = "<key alias>"
$env:KEY_PASSWORD = "<key password>"
cd android
.\gradlew assembleRelease
```

The APK is `android/app/build/outputs/apk/release/app-release.apk`. Its version number comes from
`GITHUB_RUN_NUMBER` (1 when it isn't set), and Android won't install an APK over one with a higher
number: set `GITHUB_RUN_NUMBER` above CI's latest run to install over a CI build.

## Releases

Every push to `main` runs `.github/workflows/apk.yml`: it lints the code, builds the release APK
and puts it in the GitHub release tagged `latest`, as `repertoire-trainer.apk`. Install it from
the release page on the phone; each new APK installs over the last one and keeps the openings.

That works only while every APK is signed with the same key. The keystore and its passwords are in
four Actions secrets (`KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`) and must
never be committed. Keep a backup of the keystore file and its passwords: without them, an update
can't install over the app, and installing a newly signed one means uninstalling it, which deletes
the openings.

## Updating a library

The libraries are pinned to exact versions in `package.json`.

1. Change the version in `package.json` and run `npm install`.
2. Run `npm run vendor`. If the library moved or renamed its files (Stockfish's file names include
   its version), change the paths in `scripts/vendor.js`, and in `js/engine.js` for Stockfish.
3. Check the app in the browser, then on Android.
