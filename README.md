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
  app/src/main/java/.../PickedFile.kt     pending PGN across activity restarts
  app/src/main/AndroidManifest.xml, res/   manifest, icon, colours, theme
  app/src/androidTest/.../MainActivityTest.kt   the activity's tests, on an emulator
  app/build.gradle.kts            app build: SDK levels, signing, Lint
  build.gradle.kts                plugins: Android, Kotlin, Spotless (ktlint)
web/                             the web app, copied into the APK's assets
  index.html                      loads the styles, the import map and js/app.js
  style.css                       every style, in one file
  js/app.js                       hash router: library, opening and drill pages
  js/library.js                   library page: list, add, rename, delete
  js/opening.js                   opening page: board, move list, scratch line, Stockfish
  js/drill.js                     drill page
  js/chess.js                     PGN to move tree, lines, the opening page's line, SAN (chessops)
  js/engine.js                    Stockfish in a Web Worker
  js/session.js                   what the app keeps while it runs: the last tree, `remembered`
  js/store.js                     everything saved in localStorage
  js/ui.js                        DOM helpers, dialogs, navigation, the board (chessground)
  vendor/                         the libraries, copied by `npm run vendor` (not in git)
scripts/vendor.js                copies the libraries' browser files into web/vendor/
scripts/serve.js                 serves web/ for development and the integration tests
tests/unit/                      unit tests of web/js's modules, and their helpers
tests/integration/               integration tests, one per workflow, and their helpers
tests/shared/board.js            reads the board's pieces and arrows, for both kinds of test
tests/shared/page.js             hides or shows the page, counts its frames, for both kinds of test
tests/fixtures/                  PGN files: one to import, and repertoires in the forms Lichess,
                                 chess.com and ChessBase export
vitest.config.js                 runs the unit tests
playwright.config.js             runs the integration tests
.github/workflows/apk.yml        CI: checks, tests, builds and releases the APK
```

### The Android shell

`MainActivity.kt` serves `web/` from the APK's assets at
`https://appassets.androidplatform.net/assets/` with `WebViewAssetLoader`, because ES modules, Web
Workers and WebAssembly don't load from `file://`. It also:

- opens Android's file picker for the page's file input, accepting any file type, because Android
  often doesn't recognise `.pgn`;
- passes the back button to the page, and leaves the app when the page says it's on the library;
- keeps the page clear of the system bars, the display cutout and the keyboard, and tells the page
  how far Android's back gesture reaches in from each side, which the board keeps clear of: a piece
  dragged sideways from the a- or h-file would otherwise go back (`style.css`);
- saves the WebView's history when Android restarts the app, so the page comes back where it was;
  but not a history of more than 100 KB, which Android would end the app for: the page then starts
  again on the library. The history holds where each opening shown was left, in each page's entry
  (`session.js`), and what the Add dialog holds, up to 10,000 characters (`library.js`): it comes to
  100 KB only with hundreds of openings shown;
- hands the new page a file picked across a restart or after the page's process ended. If the picker
  is open again when the page reloads, the activity waits for the user's choice. Closing the picker
  without a choice keeps the previous file.
- pauses the WebView while the app is out of sight, and destroys it when the activity ends;
- turns off the WebView's access to `content://` addresses, which the page doesn't need;
- starts a new page if Android ends the page's process (to free memory) or it crashes: at once and
  on the library if the app was on screen; once the app is back, and where the page was, if it
  was out of sight.

`PickedFile.kt` reads the file off the main thread. Its ViewModel keeps a single read and its
result across activity restarts. Only the URI goes into Android's saved state so a new app process
can read it again. Dropping or replacing the file cancels the read. For files larger than the page
takes (5 MB, `library.js`), the reader stops one byte past the limit and sends only the name and
the error.

The app installs on Android 8 and later (`minSdk` 26), but the page needs a WebView of version 114
or later; on phones with Google Play, the WebView updates through it, apart from Android. By MDN's
compatibility data, the newest features the page uses came in these versions: the `scrollend`
event in 114, `color-mix()` in 111, the `lh` unit in 109 and `dvh` in 108.

The page and the activity talk through four functions on `window`, set by the web app, and an object
that the activity adds:

- `appBack()`: the activity calls it on back. It returns `false` on the library, so the app
  closes.
- `appFileComing()`: the activity calls it as it starts reading a file picked while Android
  restarted the app or ended the page's process. It opens the library, if another page shows, and
  the Add dialog: the one open, such as one restored with the page, or a new one in place of any
  other dialog. The dialog says it is reading the file, and can't add until it has it.
- `appOpenFile(file)`: the activity calls it with `{ name, base64 }`, the file's bytes in base64,
  or `{ name, error }`, where `error` is `'tooLarge'` or `'unreadable'`. The page decodes the bytes,
  fills the dialog and updates its draft, or shows the error, before returning `true`. Until then,
  Android keeps the file for the next page unless the user drops it.
- `appGestureZones(left, right)`: the activity calls it when how far the back gesture reaches in
  from each side changes, in CSS pixels.
- `android.gestureZones()`: the page asks the activity that as it starts (`app.js`), as the
  activity can't tell a page that hasn't started, such as one restored after a restart. It
  returns `[left, right]` as JSON.
- `android.dropPickedFile()`: the page tells the activity that it dropped that file, as the Add
  dialog does when the user chooses another file or writes PGN while it is read, or closes the
  dialog. The activity then doesn't hand it over, or bring it back with the next restart.

### The web app

The web app is plain HTML, CSS and ES modules, with no build step. `index.html` maps the library
names (`chessground`, `chessops/…`) to `web/vendor/` with an import map.

`app.js` shows a page for the address: `#/` is the library, `#/opening/<id>` an opening and
`#/drill/<id>` its drill (`pageAddress()` and `addressedPage()` in `ui.js` write and read them). Any
other address is replaced with the library's. Each page renders into `#app` and returns a function
that frees what it holds (the board's listeners, Stockfish, timers); the router calls it before the
next page. A page keeps its progress (a drill's line and whether a wrong move was played in it, the
board's flip, what the Add dialog holds if its PGN and name come to at most 10,000 characters) in
its history entry with `savePageState()`, and the router copies into every page's entry what the app
remembers between visits (`session.js`: Stockfish on or off, the move each opening was left at), so
that both come back after Android restarts the app. `session.js` also keeps it in the session's
storage, which a page loaded anew while the app runs reads: Back from a page that Android restored
loads the page before it anew. It holds the move tree of the opening shown or added last too, which
its opening and drill pages share (an opening added keeps the tree the Add dialog read), and forgets
both for an opening that is deleted.

`chess.js` reads a PGN in English notation, as Lichess, chess.com and ChessBase export it, with
chessops, and merges all its games into one move tree; the comment above `newNode()` describes a
node. A line is a path from the start to a leaf. Illegal moves, and games that start from another
position, are left out and reported. Comments keep their text, without commands such as Lichess's
arrows and clock times, each comment on a line of its own, and the move list shows the
annotation symbols of Lichess's study editor.

It takes games as those three export them: a game starts with its headers or after a blank line, its
moves have no blank line among them, and its comments are in braces. Other PGNs can read
differently: games with only a result between them run on as one game, a blank line among a game's
moves ends the game there and starts another from the starting position with the moves after it, and
a comment after a semicolon is left out. Text that chessops doesn't read as a move at all, such as
`Nf9`, is dropped without being reported, and the moves after it are read as the other side's: the
first of them that can't be played ends the line and is reported as illegal (`1. e4 e5 2. Nf9 Nc6`
reports `2. Nc6`).

The board promotes a pawn to a queen. A promotion played between the same squares as an
under-promotion in the PGN plays that under-promotion, on the opening page and in the drill
(`playsMove()`).

The opening page's move list nests each variation in the box of the line it leaves, 8 deep, and
writes a variation nested deeper in brackets in the deepest box: Chromium's renderer ends when it
lays out boxes nested a few hundred deep.

### Stored data

Everything the app keeps after it is closed is in the WebView's localStorage, under three kinds of
key (`store.js`):

- `openings`: the library, as a list of
  `{ id, name, colour, lineCount, illegalMoveCount, skippedGameCount }`. The counts summarise each
  PGN, so the library shows them without reading any PGN. They are worked out when an opening is
  added, so a change to how PGNs are read changes them only for openings added after it.
- `pgn:<id>`: an opening's PGN, as it was added. It is read only when the opening is opened.
- `engine`: Stockfish's settings, `{ depth, lines, memory }`, once they have been changed.

What the app remembers between visits, `remembered` (`session.js`), is kept only until the app is
closed, in the session's storage and in the pages' history entries (see above).

The data belongs to the page's origin, `https://appassets.androidplatform.net` (`MainActivity.kt`):
a change of domain would leave every user's openings behind.

The WebView keeps about 5 million characters there, so PGNs of about 5 MB in all fill it; the Add
dialog then says there is not enough storage space left.

### Stockfish

Stockfish 19 runs in a Web Worker, as the lite single-threaded WebAssembly build (about 2 MB). The
multi-threaded builds need `SharedArrayBuffer`, which Android's WebView doesn't provide, so the
engine uses one core whatever the phone has.

The worker starts with the first position Stockfish analyses while the app is in sight. It is
ended, freeing its memory, when Stockfish is switched off, when the opening page is left and when
its settings are saved with a change. While it runs, a position searched to the end isn't searched
again: going back to it, or reaching it by another move order with as many moves since the last
capture or pawn move, shows its lines at once. A search stops while the app is out of sight, and
its position is searched again when the app is back. The settings dialog (the sliders icon next to
the switch) sets:

| Setting | Default | Choices                   | What it does                                     |
| ------- | ------- | ------------------------- | ------------------------------------------------ |
| Depth   | 20      | 12 to 30, in steps of 2   | the depth of each search; deeper takes longer    |
| Lines   | 3       | 1 to 5                    | how many of the best moves are shown             |
| Memory  | 32 MB   | 16, 32, 64, 128 or 256 MB | Stockfish's hash table: more helps deep searches |

Stockfish uses about 60 MB besides its table. On the emulator (Android's WebView, API 37), the
page's process grew in the first 8 seconds of a search by about 73 MB with a table of 16 MB, 89 MB
with 32 MB, 121 MB with 64 MB, 186 MB with 128 MB and 314 MB with 256 MB.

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
`.editorconfig` sets the indentation and the 100-character lines for Prettier and ktlint. CI fails
if any of them finds something.

```sh
npm run format    # formats the web code
npm run lint      # ESLint and Prettier's check

cd android
./gradlew spotlessApply   # formats the Kotlin code
./gradlew spotlessCheck   # checks it
./gradlew lintRelease     # Android Lint
```

### Testing

There are three kinds of test, and CI runs all of them on every push to `main`. The first two run
in headless Chromium, the browser engine of Android's WebView.

- **Unit tests** (`tests/unit/`, with Vitest's browser mode) test each module of `web/js` through
  what the user sees and does: the page's text, the board's pieces and arrows, taps and typing.
  The tests of `chess.js`, `store.js` and `engine.js`, which show nothing, call their functions;
  `session.js` is tested through the pages that use it. A fake worker answers in place of
  Stockfish, and fake timers stand in for the app's pauses. They must cover every line, statement,
  branch and function of `web/js`: `npm run test:unit`, which measures that, fails below 100%.
- **Integration tests** (`tests/integration/`, with Playwright) run each workflow of the app once,
  from start to end, on a phone-sized screen, against the app as `scripts/serve.js` serves it, with
  the real Stockfish: adding an opening from a PGN file, adding one from pasted PGN, renaming,
  deleting, browsing an opening, exploring moves that aren't in its PGN, analysing with Stockfish,
  changing Stockfish's settings and training. A test also fails when the page logs an error. A new
  workflow gets a new integration test.
- **Activity tests** (`android/app/src/androidTest/`, with AndroidX Test) run on an Android emulator
  and check what `MainActivity.kt` itself does: the back button, the page's process ending with the
  app, a restart, changes of screen size and theme, pausing the page out of sight (Stockfish's CPU
  use included), a page state too large to save, Back after a restart, the system bars, the display
  cutout, the keyboard and the back gesture, a file picked, also across a restart or the page's
  process ending, or read slowly, and a new page when the page's process ends, on screen or out of
  sight. One checks the opening page and the library at Android's largest font size, which scales
  the text in a way that a desktop browser doesn't (`style.css`), on a phone's screen size, which it
  sets.

The tests load the libraries from `web/vendor/`, so run `npm run vendor` first.

```sh
npx playwright install --only-shell chromium   # once: the headless Chromium (about 300 MB)
npm test                   # the unit tests, then the integration tests
npm run test:unit          # coverage/index.html then shows what the tests reach, line by line
npm run test:integration
npx vitest run tests/unit/drill.test.js -t "Show move"   # one file's tests whose name matches

cd android
./gradlew connectedCheck   # the activity tests, on a running emulator
```

The activity tests install a debug build, which can't install over a release build signed with the
release key: uninstall that from the emulator first. They clear the app's openings, and change the
font size, screen size, dark mode and navigation (gestures or buttons), and show a display cutout
(as Developer options can), for a moment, putting them back afterwards.

While a user action runs in a unit test (a click, a tap, filling a field), Vitest moves fake timers
on by 50 ms every 50 ms. A test that checks how long a pause lasts must therefore start the pause
without one, as the drill's tests explain.

### Building an APK on your machine

CI builds the APK that you install; a local build is for testing on a phone or an emulator. Run
`npm run vendor` first: the APK takes its files from `web/`. Gradle needs the JDK and the Android
SDK, and the release build is signed with the key that the last four variables name (in PowerShell
here):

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
number: set `GITHUB_RUN_NUMBER` above CI's latest run to install over a CI build. GitHub counts the
runs of each workflow file, so renaming or replacing `apk.yml` starts the count at 1 again: the APKs
it builds then won't install over the earlier ones.

## Releases

Every push to `main` runs `.github/workflows/apk.yml`: it lints the code, runs the tests, builds
the release APK and puts it in the GitHub release tagged `latest`, as `repertoire-trainer.apk`.
Install it from the release page on the phone; each new APK installs over the last one and keeps
the openings. The new APK is uploaded beside the last one first, under a name of its own, and
takes the name `repertoire-trainer.apk` once it downloads whole; the last one is renamed
`repertoire-trainer-previous.apk` meanwhile, and gets its name back if the new one can't take it.
Apart from what earlier runs left, no APK is deleted until the new one has the name, so a run that
fails leaves one to install. The workflow changes only the release's files named
`repertoire-trainer*.apk`.

When tests fail, the run's page offers what they left to download: `test-results` (Playwright's
traces and Vitest's screenshots) and `activity-test-results` (the activity tests' report and the
emulator's log). A run that failed, for example on a flaky emulator, can be re-run from its page
with "Re-run failed jobs" for 30 days. It releases its APK only if its commit is still the newest
on `main`.

That works only while every APK is signed with the same key. The keystore and its passwords are in
three Actions secrets (`KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_PASSWORD`) and must never be
committed; the key's alias, `repertoire-trainer`, is in `apk.yml`. Keep a backup of the keystore
file and its passwords: without them, an update can't install over the app, and installing a newly
signed one means uninstalling it, which deletes the openings from the phone.

## Updating a library

The libraries are pinned to exact versions in `package.json`.

1. Change the version in `package.json` and run `npm install`.
2. Run `npm run vendor`. If the library moved or renamed its files (Stockfish's file names include
   its version), change the paths in `scripts/vendor.js`.
3. Check the app in the browser, then on Android.
