package io.github.peustr.repertoiretrainer

import android.app.Activity
import android.app.Instrumentation
import android.content.ContentValues
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Parcel
import android.os.ParcelFileDescriptor
import android.os.Process
import android.os.SystemClock
import android.provider.MediaStore
import android.system.Os
import android.system.OsConstants
import android.system.StructPollfd
import android.util.Size
import android.view.ViewGroup
import android.webkit.WebView
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleCallback
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.webkit.WebViewCompat
import java.io.File
import java.io.FileDescriptor
import java.io.RandomAccessFile
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.roundToInt
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

// What the activity itself does, on an emulator: the back button, restarts, screen
// changes, going out of sight (Stockfish's CPU use included), a page state too large to save, the
// system bars, the display cutout, the back gesture and the keyboard, a file picked, also across a
// restart or the page's process ending, and a new page when the page's process ends.
// Also how the page looks at Android's largest font size, which scales the text in the WebView in a
// way that a desktop browser doesn't (style.css). The rest of the web app is tested in tests/, in a
// browser (README).
@RunWith(AndroidJUnit4::class)
class MainActivityTest {
    private lateinit var scenario: ActivityScenario<MainActivity>

    @Before
    fun startOnTheLibrary() {
        shell("logcat -c") // so that close() reads only this test's errors
        scenario = ActivityScenario.launch(MainActivity::class.java)
        waitFor("document.readyState === 'complete' && document.querySelector('#app.library')")
        evaluate("localStorage.clear()")
    }

    // As in the integration tests, a test fails when the page throws an error. WebView logs it
    // under the tag "chromium", as it logs the page's console, in this app's process (the test's
    // own): other apps on the emulator have WebViews too.
    @After
    fun close() {
        scenario.close()
        val errors = shell("logcat -d --pid=${Process.myPid()} -s chromium:I").lines()
            .filter { "Uncaught" in it }
        assertEquals(emptyList<String>(), errors)
    }

    @Test
    fun backOnTheLibraryLeavesTheAppAndEndsThePageProcess() {
        val page = pageProcesses().single()

        pressBack()

        waitUntil { scenario.state == Lifecycle.State.DESTROYED }
        // At once: left to Android, it ends when the WebView is garbage-collected, which took more
        // than 30 seconds with the app idle.
        waitUntil("the page's process to end", timeoutMs = 2_000) {
            page !in shell("ps -A -o PID").lines().map { it.trim() }
        }
    }

    @Test
    fun backOnAnOpeningGoesBackToTheLibrary() {
        openTestOpening()

        pressBack()

        waitFor("document.querySelector('#app.library')")
        assertEquals(Lifecycle.State.RESUMED, scenario.state)
    }

    @Test
    fun aRestartBringsThePageBackWhereItWas() {
        openTestOpening()
        evaluate("document.querySelector('[aria-label=\"Next move\"]').click()")
        waitFor(ON_E4)

        scenario.recreate() // as for a new font size, or after Android freed the app's memory

        waitFor("location.hash === '#/opening/t1' && $ON_E4")
    }

    // After a restart, Back from an opening opened from the library loads the page anew, on the
    // library's history entry, which holds what the app remembered when the library last showed.
    @Test
    fun backFromAnOpeningARestartBroughtBackReopensItWhereItWasLeft() {
        openTestOpening()
        pressBack()
        waitFor("document.querySelector('#app.library')")
        evaluate(TAP_FIRST_OPENING)
        waitFor("document.querySelector('#app.opening')")
        evaluate("document.querySelector('[aria-label=\"Next move\"]').click()")
        waitFor(ON_E4)
        scenario.recreate()
        waitFor("location.hash === '#/opening/t1' && $ON_E4")

        evaluate("window.beforeBack = true")
        pressBack()
        waitFor("window.beforeBack === undefined && document.querySelector('#app.library')")
        evaluate(TAP_FIRST_OPENING)

        waitFor(ON_E4)
    }

    @Test
    fun aPageProcessEndingOnScreenStartsANewPageOnTheLibrary() {
        openTestOpening()
        // Out of sight and back, so that Android has saved where the page was.
        scenario.moveToState(Lifecycle.State.CREATED)
        scenario.moveToState(Lifecycle.State.RESUMED)

        endPageProcess()

        waitFor("document.querySelector('#app.library')")
    }

    @Test
    fun aPageProcessEndingOutOfSightStartsANewPageWhereItWasOnceTheAppIsBack() {
        openTestOpening()
        scenario.moveToState(Lifecycle.State.CREATED) // out of sight, as behind another app
        val pageBefore = webView()

        endPageProcess()
        SystemClock.sleep(2_000)
        assertSame(pageBefore, webView()) // no new page while out of sight

        scenario.moveToState(Lifecycle.State.RESUMED)
        waitFor("location.hash === '#/opening/t1'")
        assertNotSame(pageBefore, webView())
    }

    @Test
    fun goingOutOfSightWithAPageStateTooLargeForAndroidKeepsTheApp() {
        // Where 20,000 openings were left, which the page keeps in its history entry as it loads
        // (session.js): about 1 MB, more than Android takes of an app's state.
        evaluate(
            "sessionStorage.setItem('remembered', JSON.stringify({ engine: false, at: " +
                "Object.fromEntries(Array.from({ length: 20000 }, (_, i) => " +
                "[(1735689600000 + i).toString(36), Array(20).fill(0)])) })); location.reload()"
        )
        waitUntil("the page's state to hold them") { pageStateBytes() > 1_000_000 }

        scenario.moveToState(Lifecycle.State.CREATED) // out of sight: Android saves the app's state
        scenario.moveToState(Lifecycle.State.RESUMED)

        waitFor("document.querySelector('#app.library')")
    }

    @Test
    fun aRestartKeepsTheAddDialogAsItWas() {
        evaluate("document.querySelector('footer button').click()") // Add opening
        type("dialog textarea", "1. e4 {important} e5 2. Bc4 *")
        type("dialog input[placeholder=Name]", "Practice")
        evaluate("document.querySelector('dialog input[value=black]').click()")
        SystemClock.sleep(1_000) // the dialog keeps what it has once changes pause (library.js)

        scenario.recreate()

        waitFor(
            "document.querySelector('dialog[open] textarea')?.value === " +
                "'1. e4 {important} e5 2. Bc4 *' && " +
                "document.querySelector('dialog input[placeholder=Name]').value === 'Practice' " +
                "&& document.querySelector('dialog input[value=black]').checked"
        )
    }

    // The dialog opens with what it kept, and the browser doesn't put back its own copy of the
    // fields over it (ui.js): here a name entered in the moment before Android stopped the app,
    // which the dialog hadn't kept yet (library.js).
    @Test
    fun aRestartOpensTheAddDialogWithWhatItKept() {
        evaluate("document.querySelector('footer button').click()") // Add opening
        type("dialog textarea", "1. e4 c5 *")
        SystemClock.sleep(1_000) // the dialog keeps what it has once changes pause (library.js)
        evaluate("document.querySelector('dialog input[placeholder=Name]').value = 'Sicilian'")
        SystemClock.sleep(1_000)

        scenario.recreate()

        val name = "document.querySelector('dialog[open] input[placeholder=Name]')"
        waitFor(
            "document.querySelector('dialog[open] textarea')?.value === '1. e4 c5 *' && " +
                "$name.value === '' && $name.validationMessage === 'Enter a name.'"
        )
    }

    // The longest PGN the Add dialog keeps across a restart (library.js), in the page's state,
    // which Android keeps only up to MainActivity's limit. A character beyond Latin-1, such as "…",
    // has the page keep the text at two bytes a character, its most. The state also holds where
    // each opening shown was left, in each page's history entry: here 350 openings, 20 moves in,
    // with the library, an opening and its drill in the history.
    @Test
    fun aRestartKeepsTheAddDialogWithTheLongestPgnItKeeps() {
        evaluate(
            "sessionStorage.setItem('remembered', JSON.stringify({ engine: false, at: " +
                "Object.fromEntries(Array.from({ length: 350 }, (_, i) => " +
                "[(1735689600000 + i).toString(36), Array(20).fill(0)])) }))"
        )
        openTestOpening()
        pressBack()
        waitFor("document.querySelector('#app.library')")
        evaluate(TAP_FIRST_OPENING)
        waitFor("document.querySelector('#app.opening')")
        evaluate(
            "[...document.querySelectorAll('button')].find(b => b.textContent === 'Train').click()"
        )
        waitFor("document.querySelector('#app.drill')")
        pressBack()
        waitFor("document.querySelector('#app.opening')")
        pressBack()
        waitFor("document.querySelector('#app.library')")
        evaluate("document.querySelector('footer button').click()") // Add opening
        type("dialog textarea", "1. e4 {…} e5 *      ", repeat = 500) // 10,000 characters
        waitUntil("the page's state to hold the text") { pageStateBytes() > 90_000 }

        scenario.recreate()

        waitFor("document.querySelector('dialog[open] textarea')?.value.length === 10000")
    }

    @Test
    fun screenChangesKeepTheActivityAndWhatTheUserTyped() {
        evaluate("document.querySelector('footer button').click()") // Add opening
        evaluate("document.querySelector('dialog textarea').value = '1. e4 *'")
        val before = activity()
        val nightMode = shell("cmd uimode night").substringAfter(": ").trim()
        val size = displayOverride("size")
        val density = displayOverride("density")

        try {
            shell("wm size 1000x1700")
            shell("wm density 360")
            shell("cmd uimode night ${if (nightMode == "yes") "no" else "yes"}")
            SystemClock.sleep(2_000)
        } finally {
            shell("wm size $size")
            shell("wm density $density")
            shell("cmd uimode night $nightMode")
        }

        assertSame(before, activity())
        waitFor("document.querySelector('dialog[open] textarea')?.value === '1. e4 *'")
    }

    @Test
    fun outOfSightThePageIsHiddenAndItsTimersPaused() {
        evaluate(
            """
            window.seen = [];
            document.addEventListener('visibilitychange', () =>
              seen.push(document.visibilityState));
            window.ticks = [];
            setInterval(() => ticks.push(Date.now()), 100);
            """
        )

        scenario.moveToState(Lifecycle.State.CREATED) // out of sight, as behind another app
        val hiddenAt = System.currentTimeMillis()
        SystemClock.sleep(3_000)
        val backAt = System.currentTimeMillis()
        scenario.moveToState(Lifecycle.State.RESUMED)

        waitFor("seen.join() === 'hidden,visible' && ticks.at(-1) > $backAt")
        // A hidden page's timers would still run about once a second; paused, they don't run.
        val ticksOutOfSight = "ticks.filter(t => t > ${hiddenAt + 500} && t < $backAt).length"
        assertEquals("0", evaluate(ticksOutOfSight))
    }

    @Test
    fun outOfSightStockfishStopsUsingTheCpu() {
        // The deepest search the settings offer, which takes the emulator minutes.
        evaluate("localStorage.setItem('engine', '{\"depth\":30,\"lines\":3,\"memory\":32}')")
        openTestOpening()
        evaluate("document.querySelector('.switch input').click()") // Stockfish on
        waitFor("document.querySelector('.engine-lines .line')")
        val searching = pageCpuShare()

        scenario.moveToState(Lifecycle.State.CREATED) // out of sight, as behind another app
        SystemClock.sleep(1_000) // the search ends
        val outOfSight = pageCpuShare()
        // Back in sight: an activity closed out of sight takes ActivityScenario 45 seconds to end.
        scenario.moveToState(Lifecycle.State.RESUMED)

        // Searching, it shares the emulator's cores with the page's drawing, done in software, and
        // with a newly started emulator's own work; an idle page uses none.
        assertTrue("searching: $searching of a core", searching > 0.1)
        assertTrue("out of sight: $outOfSight of a core", outOfSight < 0.05)
    }

    @Test
    fun keepsThePageClearOfTheSystemBars() {
        scenario.onActivity {
            val web = webView()
            val window = it.window.decorView
            val bars = ViewCompat.getRootWindowInsets(window)!!
                .getInsets(WindowInsetsCompat.Type.systemBars())
            val at = IntArray(2).also { place -> web.getLocationInWindow(place) }
            assertTrue(bars.top > 0)
            assertTrue(at[1] >= bars.top)
            assertTrue(at[1] + web.height <= window.height - bars.bottom)
        }
    }

    @Test
    fun keepsTheAddDialogClearOfTheKeyboard() {
        evaluate("document.querySelector('footer button').click()") // Add opening
        waitFor("document.querySelector('dialog[open]')")

        tap("document.querySelector('dialog textarea')") // the keyboard opens, as for typing PGN

        waitUntil("the page to sit above the keyboard") {
            val keyboard = windowInsets(WindowInsetsCompat.Type.ime())
            keyboard.bottom > 0 && pageBox().bottom <= windowSize().height - keyboard.bottom
        }
    }

    // A piece dragged sideways from the a- or h-file would otherwise make Android's back gesture.
    @Test
    fun withGestureNavigationTheBoardKeepsClearOfTheBackGesture() = withNavigation("gestural") {
        openTestOpening()

        waitForTheBoardClearOfTheBackGesture()
    }

    // A page loaded anew, as after a restart or on Back to a page Android restored, lays its board
    // out clear of the back gesture from the start, before it draws a frame with it. The test adds
    // a script to the start of each page that records the board's width.
    @Test
    fun withGestureNavigationAPageLoadedAnewDrawsItsBoardClearOfTheGestureAtOnce() =
        withNavigation("gestural") {
            openTestOpening()
            scenario.onActivity {
                WebViewCompat.addDocumentStartJavaScript(webView(), RECORD_BOARD_WIDTHS, setOf("*"))
            }

            evaluate("location.reload()")

            assertBoardWidthNeverChanged()
            waitForTheBoardClearOfTheBackGesture()
        }

    // The same after a restart, which the test repeats, as the restored page can start before or
    // after the new activity learns the insets. The test adds its script to each new page.
    @Test
    fun withGestureNavigationARestoredPageLaysItsBoardOutClearOfTheGestureAtOnce() =
        withNavigation("gestural") {
            openTestOpening()
            val recordInEachNewPage = ActivityLifecycleCallback { activity, stage ->
                if (stage == Stage.CREATED) {
                    val web = webViewOf(activity)
                    WebViewCompat.addDocumentStartJavaScript(web, RECORD_BOARD_WIDTHS, setOf("*"))
                }
            }
            val monitor = ActivityLifecycleMonitorRegistry.getInstance()
            monitor.addLifecycleCallback(recordInEachNewPage)
            try {
                repeat(5) {
                    scenario.recreate()

                    assertBoardWidthNeverChanged()
                    waitForTheBoardClearOfTheBackGesture()
                }
            } finally {
                monitor.removeLifecycleCallback(recordInEachNewPage)
            }
        }

    @Test
    fun withButtonNavigationTheBoardTakesThePageWidth() = withNavigation("threebutton") {
        openTestOpening()

        waitUntil("the board to take the page's width") {
            val board = boardBox()
            val page = pageBox()
            board != null && abs(board.left - page.left) <= 1 && abs(board.right - page.right) <= 1
        }
    }

    @Test
    fun keepsThePageClearOfTheDisplayCutout() {
        val before = emulatedCutout()
        // Cutouts down the screen's left and right edges, as on a screen that curves round the
        // phone's sides: no system bar is there, so only the cutout's own insets keep the page
        // clear of them.
        val waterfall = "com.android.internal.display.cutout.emulation.waterfall"
        shell("cmd overlay enable-exclusive --category $waterfall")
        try {
            waitUntil("the page to sit clear of the cutouts") {
                val cutout = windowInsets(WindowInsetsCompat.Type.displayCutout())
                val page = pageBox()
                cutout.left > 0 && cutout.right > 0 &&
                    page.left >= cutout.left && page.right <= windowSize().width - cutout.right
            }
        } finally {
            shell(
                before?.let { "cmd overlay enable-exclusive --category $it" }
                    ?: "cmd overlay disable $waterfall"
            )
        }
    }

    // With button navigation, so that the board takes the page's width at the default font size:
    // the back gesture's zones would narrow it.
    @Test
    fun atTheLargestFontSizeThePagesKeepTheirTextReadable() = withNavigation("threebutton") {
        val fontScale = shell("settings get system font_scale").trim()
        val size = displayOverride("size")
        val density = displayOverride("density")
        try {
            // A phone's screen, 411×914 in the page's pixels, whatever the emulator's own: 720×1600
            // at density 280, as Android takes a size of at most three times the screen's longer
            // side (on a 320×640 screen, 1080x2400 would become 1080x1920).
            shell("wm size 720x1600")
            shell("wm density 280")
            shell("settings put system font_scale 2.0") // restarts the activity
            waitFor("getComputedStyle(document.body).fontSize === '30px'") // the restarted page
            val comment = "The king pawn opening fights for the centre at once. ".repeat(6)
            openTestOpening("Sicilian Najdorf", "1. e4 { $comment} e5 *")
            evaluate("document.querySelector('[aria-label=\"Next move\"]').click()")
            evaluate("document.querySelector('.switch input').click()") // Stockfish on
            waitFor("document.querySelectorAll('.engine-lines .line').length === 3")

            // The board gives up room for the panel, whose text has grown (style.css, .panel): at
            // the default font size it takes the page's width on this screen.
            waitFor("document.querySelector('.board').clientWidth < innerWidth * 0.8")
            // The name has the header's first row; Stockfish's switch goes to the second.
            waitFor("document.querySelector('h1').clientWidth > innerWidth / 2")
            // Each of Stockfish's lines fits its row, and keeps room for the space and "…" that end
            // its later moves when cut short: a part of them reads as a full stop.
            waitFor(
                "[...document.querySelectorAll('.engine-lines .line')]" +
                    ".every(line => line.scrollHeight <= line.clientHeight)"
            )
            waitFor(
                "[...document.querySelectorAll('.pv-rest')].every(rest => {" +
                    " const context = document.createElement('canvas').getContext('2d');" +
                    " context.font = getComputedStyle(rest).font;" +
                    " return parseFloat(getComputedStyle(rest).flexBasis) >=" +
                    " context.measureText(' \\u2026').width })"
            )
            // The comment's box has room for more than three lines.
            val box = "document.querySelector('.comment')"
            waitFor("($box.clientHeight - 16) / parseFloat(getComputedStyle($box).lineHeight) > 3")
            // On the library, the opening's colour dot has grown with its name (11px at 100%), and
            // the header's mark with its title (28.5px at 100%).
            evaluate("location.hash = '#/'")
            waitFor("document.querySelector('.dot')?.getBoundingClientRect().height >= 20")
            waitFor("document.querySelector('.mark').getBoundingClientRect().height >= 50")
        } finally {
            shell("wm size $size")
            shell("wm density $density")
            // A device whose font size was never changed has no such setting: "null". Putting it
            // back restarts the activity, which this waits for, so that what follows (putting the
            // navigation back) acts on the new one. It may have been the largest already, as a run
            // cut short leaves it.
            if (fontScale != "2.0") {
                restartingTheActivity(
                    if (fontScale == "null") {
                        "settings delete system font_scale"
                    } else {
                        "settings put system font_scale $fontScale"
                    }
                )
            }
        }
    }

    @Test
    @SdkSuppress(minSdkVersion = Build.VERSION_CODES.Q) // for MediaStore.Downloads
    fun aFilePickedGoesToTheAddDialog() {
        // A file in Downloads, at a content:// address, as Android's picker gives it.
        val resolver = activity().contentResolver
        val values = ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, "Italian.pgn") }
        val file = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)!!
        try {
            resolver.openOutputStream(file)!!.use { it.write(ITALIAN.toByteArray()) }
            val answer = Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(file))

            openPicker(answer)

            // The file's name: "Italian (1).pgn" if a run cut short left an Italian.pgn behind.
            val columns = arrayOf(MediaStore.Downloads.DISPLAY_NAME)
            val fileName = resolver.query(file, columns, null, null)!!.use {
                it.moveToFirst()
                it.getString(0)
            }
            val pgn = JSONObject.quote(ITALIAN)
            waitFor(
                "document.querySelector('dialog[open] textarea')?.value === $pgn && " +
                    "document.querySelector('dialog label.field input').value === " +
                    JSONObject.quote(fileName.removeSuffix(".pgn"))
            )
        } finally {
            resolver.delete(file, null, null)
        }
    }

    @Test
    fun aFilePickedWhileTheAppRestartsGoesToTheNewPage() {
        pickAcrossARestart(
            "Italian.pgn",
            beforeAnswering = { recordHandOver() },
            write = { it.writeText(ITALIAN) }
        )

        waitForItalianFile()
        assertEquals(JSONObject.quote(ITALIAN), evaluate("window.draftOnReturn"))
    }

    @Test
    fun aRestartBeforeThePageAcceptsAFileRetriesWithTheSameBytes() {
        pickAcrossARestart(
            "Italian.pgn",
            beforeAnswering = {
                evaluate("window.appOpenFile = () => { window.received = true; return false; }")
            },
            write = { it.writeText(ITALIAN) }
        )
        waitFor("window.received")
        // The next page must be able to take the file even if it can no longer be opened.
        assertTrue(File(activity().cacheDir, "Italian.pgn").delete())
        scenario.recreate()

        waitForItalianFile()
    }

    @Test
    fun aFilePickedAsThePageProcessEndsGoesToTheNewPage() {
        val file = File(activity().cacheDir, "Italian.pgn").apply { writeText(ITALIAN) }
        openPicker(answer = null)
        // With the picker open, the app is out of sight, and its page's process ends. The file
        // reaches the activity as it comes back in sight, before the activity starts a new page.
        scenario.moveToState(Lifecycle.State.CREATED)
        endPageProcess()
        SystemClock.sleep(2_000) // the user picks, and the activity hears that the process ended
        answerPicker(Uri.fromFile(file))
        scenario.moveToState(Lifecycle.State.RESUMED)

        waitForItalianFile()
    }

    // The PGN pasted while the activity reads the file is kept: the page drops the file, and so
    // does the activity, which the next restart then doesn't bring back.
    @Test
    fun aPgnPastedWhileAFilePickedAcrossARestartIsReadIsKept() {
        withSlowFile { writer ->
            type("dialog textarea", "1. d4 d5 *")
            waitFor(ADD_ENABLED)
            waitFor("history.state?.addDraft?.pgn === '1. d4 d5 *'")
            waitForReaderToClose(writer)

            scenario.recreate()

            val kept = "document.querySelector('dialog[open] textarea')?.value === '1. d4 d5 *'"
            waitFor("$kept && $ADD_ENABLED")
            SystemClock.sleep(2_000) // for the activity to tell of the file again, had it kept it
            assertEquals("true", evaluate("$kept && $ADD_ENABLED"))
        }
    }

    @Test
    fun aFilePickedAcrossARestartIsTakenWhenOnlyTheNameChangedWhileItWasRead() {
        withSlowFile { writer ->
            type("dialog input[placeholder=Name]", "Practice")

            finishFile(writer, ITALIAN)

            waitFor(
                "document.querySelector('dialog[open] textarea').value === " +
                    "${JSONObject.quote(ITALIAN)} && $ADD_ENABLED && " +
                    "document.querySelector('dialog input[placeholder=Name]').value === 'Practice'"
            )
        }
    }

    @Test
    fun aSingleReadSurvivesRepeatedRestartsUntilTheDialogCloses() {
        withSlowFile { writer ->
            repeat(3) {
                scenario.recreate()
                waitFor(READING)
            }
            pressBack()
            waitFor("!document.querySelector('dialog[open]')")
            waitForReaderToClose(writer)
        }
    }

    // A file still being read when the user opens the picker again and Android restarts the app:
    // closing the picker without a file keeps it, as it does without a restart (library.js).
    @Test
    fun aFileBeingReadIsKeptWhenThePickerOpenedAgainAcrossARestartIsClosed() {
        withSlowFile { writer ->
            openPicker(answer = null)
            scenario.recreate()
            finishFile(writer, ITALIAN) // the file is ready while the second picker is open
            answerPicker(null)

            waitForItalianFile()
        }
    }

    // The restarted page can load behind the picker. A second file must reach it even if the first
    // file never finishes reading. Otherwise the first file can delay or displace the second.
    @Test
    fun aFilePickedAgainAcrossARestartDoesNotWaitForTheFirstFile() {
        withSlowFile { writer ->
            openPicker(answer = null)
            scenario.recreate()
            waitFor("document.readyState === 'complete' && document.querySelector('#app.library')")

            val italian = File(activity().cacheDir, "Italian.pgn").apply { writeText(ITALIAN) }
            answerPicker(Uri.fromFile(italian))

            waitForItalianFile()
            waitForReaderToClose(writer)
        }
    }

    private fun waitForItalianFile() {
        val pgn = JSONObject.quote(ITALIAN)
        waitFor(
            "document.querySelector('dialog[open] textarea')?.value === $pgn && " +
                "history.state?.addDraft?.pgn === $pgn && $ADD_ENABLED"
        )
    }

    @Test
    fun aFileTooLargePickedWhileTheAppRestartsIsRefused() {
        // One byte larger than the page takes (library.js), as a video picked by mistake is by far:
        // the activity hands over none of it, only the file's name and why. The next test hands
        // over a file of the largest size; library.test.js checks the page's limit against the
        // same 5 MB. The tests keep the two limits equal.
        pickAcrossARestart(
            "video.mp4",
            write = { RandomAccessFile(it, "rw").use { file -> file.setLength(MAX_BYTES + 1L) } },
            beforeAnswering = { recordHandOver() }
        )

        waitFor("document.querySelector('dialog[open] .error')?.textContent.includes('too large')")
        assertTrue(evaluate("window.handedOver")!!.toInt() < 100)
    }

    @Test
    fun aFileOfTheLargestSizePickedWhileTheAppRestartsGoesToTheNewPage() {
        pickAcrossARestart(
            "Italian.pgn",
            write = { it.writeText(ITALIAN.padEnd(MAX_BYTES)) },
            beforeAnswering = { recordHandOver() }
        )

        waitFor("document.querySelector('dialog[open] textarea')?.value.length === $MAX_BYTES")
        assertTrue(evaluate("window.handedOver")!!.toInt() > MAX_BYTES) // its bytes, in base64
    }

    @Test
    fun aFileLargerThanTheAppsMemoryPickedWhileTheAppRestartsIsRefused() {
        // A video of 2 GB, more than the app's memory: the activity reads one byte past the limit
        // and no further, or it would run out of memory and report the file unreadable.
        pickAcrossARestart(
            "video.mp4",
            write = { RandomAccessFile(it, "rw").use { file -> file.setLength(1L shl 31) } }
        )

        waitFor("document.querySelector('dialog[open] .error')?.textContent.includes('too large')")
    }

    // Record the size of the handoff and the draft at the instant the page accepts the file.
    // The activity can discard the file as soon as appOpenFile returns true.
    private fun recordHandOver() = evaluate(
        """
        const open = window.appOpenFile;
        window.appOpenFile = file => {
          window.handedOver = JSON.stringify(file).length;
          const accepted = open(file);
          window.draftOnReturn = accepted && history.state?.addDraft?.pgn;
          return accepted;
        };
        """
    )

    // A slow file, as from the cloud. Hold the write end of a pipe open while the activity
    // reads it. Once connected, remove the name so that a second open after a restart fails.
    private fun withSlowFile(test: (FileDescriptor) -> Unit) {
        val pipe = File(activity().cacheDir, SLOW_FILE)
        var writer: FileDescriptor? = null
        try {
            pickAcrossARestart(pipe.name) {
                it.delete() // as a run cut short may have left it
                Os.mkfifo(it.path, OsConstants.S_IRUSR or OsConstants.S_IWUSR)
            }
            waitFor("$READING && !($ADD_ENABLED)")
            waitUntil("the activity to open the file") {
                writer = runCatching {
                    Os.open(pipe.path, OsConstants.O_WRONLY or OsConstants.O_NONBLOCK, 0)
                }.getOrNull()
                writer != null
            }
            assertTrue(pipe.delete())
            test(writer!!)
        } finally {
            writer?.let { if (it.valid()) Os.close(it) }
            pipe.delete()
        }
    }

    private fun finishFile(writer: FileDescriptor, text: String) {
        val bytes = text.toByteArray()
        Os.write(writer, bytes, 0, bytes.size)
        Os.close(writer)
    }

    // The write end reports POLLERR as soon as the last reader has closed its end.
    private fun waitForReaderToClose(writer: FileDescriptor) {
        val poll = StructPollfd().apply { fd = writer }
        waitUntil("the activity to release the file") {
            Os.poll(arrayOf(poll), 0)
            poll.revents.toInt() and OsConstants.POLLERR != 0
        }
    }

    // Opens the Add dialog's file picker, restarts the activity with the picker open, and picks a
    // file that write() fills. beforeAnswering() runs on the restarted page, once it shows the
    // library, before the file is picked.
    private fun pickAcrossARestart(
        name: String,
        beforeAnswering: (() -> Unit)? = null,
        write: (File) -> Unit
    ) {
        openPicker(answer = null)

        scenario.recreate() // as for a new font size
        val file = File(activity().cacheDir, name).also(write)
        beforeAnswering?.let {
            waitFor("document.querySelector('#app.library')")
            it()
        }
        answerPicker(Uri.fromFile(file))
    }

    // Opens the Add dialog's file picker. Android's picker is kept from opening (the request the
    // activity makes: any openable file): the test stands in for it, with `answer` at once, or
    // later (answerPicker) if it is null.
    private fun openPicker(answer: Instrumentation.ActivityResult?) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val request = IntentFilter(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            addDataType("*/*")
        }
        val picker = instrumentation.addMonitor(request, answer, true)
        evaluate("document.querySelector('footer button').click()") // Add opening
        waitFor("document.querySelector('dialog[open]')")
        tap("document.querySelector('dialog .field button')") // Choose PGN file
        waitUntil("the picker to open") { picker.hits == 1 }
        instrumentation.removeMonitor(picker)
    }

    // Adds a one-line opening to the library and opens it.
    private fun openTestOpening(name: String = "Test", pgn: String = "1. e4 e5 *") {
        evaluate(
            """
            localStorage.setItem('openings', JSON.stringify([{ id: 't1',
              name: ${JSONObject.quote(name)}, colour: 'white', lineCount: 1, illegalMoveCount: 0,
              skippedGameCount: 0 }]));
            localStorage.setItem('pgn:t1', ${JSONObject.quote(pgn)});
            location.hash = '#/opening/t1';
            """
        )
        waitFor("document.querySelector('#app.opening')")
    }

    // The screen's size or density as the user set it ("Override size: 1000x1700"), or "reset" for
    // the device's own.
    private fun displayOverride(setting: String): String {
        val override = Regex("Override $setting: (\\S+)").find(shell("wm $setting"))
        return override?.groupValues?.get(1) ?: "reset"
    }

    // The display cutout the emulator shows in place of the device's own (an overlay such as
    // "…cutout.emulation.waterfall"), or null if none.
    private fun emulatedCutout(): String? =
        Regex("\\[x] (\\S+\\.cutout\\.emulation\\.\\S+)").find(shell("cmd overlay list"))
            ?.groupValues?.get(1)

    // Runs a test with the system's navigation set to "gestural" or "threebutton", then puts back
    // the navigation the emulator had (its navigation_mode: 0, 1 or 2 for these overlays).
    private fun withNavigation(mode: String, test: () -> Unit) {
        val modes = listOf("threebutton", "twobutton", "gestural")
        val before = modes[shell("settings get secure navigation_mode").trim().toInt()]
        if (before == mode) return test()
        setNavigation(mode)
        try {
            test()
        } finally {
            setNavigation(before)
        }
    }

    private fun setNavigation(mode: String) = restartingTheActivity(
        "cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.$mode"
    )

    // Runs a shell command that changes the system's resources, such as its navigation or font
    // size, for which Android starts the activity again: this waits for the new one's page.
    private fun restartingTheActivity(command: String) {
        val before = activity()
        shell(command)
        waitUntil("the activity to start again") { activity() !== before }
        waitFor("document.readyState === 'complete' && document.querySelector('#app')")
    }

    // The board's box in the activity's window, or null while the page can't say.
    private fun boardBox(): Rect? {
        val edges = evaluate(
            "(b => b && [b.left, b.top, b.right, b.bottom])" +
                "(document.querySelector('.board')?.getBoundingClientRect())"
        )?.takeIf { it.startsWith("[") }?.let(::JSONArray) ?: return null
        val density = activity().resources.displayMetrics.density
        val page = pageBox()
        fun px(i: Int) = (edges.getDouble(i) * density).roundToInt()
        return Rect(page.left + px(0), page.top + px(1), page.left + px(2), page.top + px(3))
    }

    // The WebView's box in the activity's window.
    private fun pageBox(): Rect {
        val at = IntArray(2)
        var size = Pair(0, 0)
        scenario.onActivity {
            val web = webView()
            web.getLocationInWindow(at)
            size = Pair(web.width, web.height)
        }
        return Rect(at[0], at[1], at[0] + size.first, at[1] + size.second)
    }

    // The size of the activity's window.
    private fun windowSize(): Size {
        var size = Size(0, 0)
        scenario.onActivity { size = Size(it.window.decorView.width, it.window.decorView.height) }
        return size
    }

    // The insets of the window for a kind of inset, such as the keyboard's.
    private fun windowInsets(types: Int): Insets {
        var insets = Insets.NONE
        scenario.onActivity {
            ViewCompat.getRootWindowInsets(it.window.decorView)?.let { all ->
                insets = all.getInsets(types)
            }
        }
        return insets
    }

    private fun pressBack() = scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }

    private fun activity(): MainActivity {
        var activity: MainActivity? = null
        scenario.onActivity { activity = it }
        return activity!!
    }

    // Runs a shell command, as adb does, and returns what it printed.
    private fun shell(command: String): String {
        val output = InstrumentationRegistry.getInstrumentation().uiAutomation
            .executeShellCommand(command)
        return ParcelFileDescriptor.AutoCloseInputStream(output)
            .bufferedReader().use { it.readText() }
    }

    // Taps the middle of an element of the page, found by a script, as a finger would: the page
    // opens the file picker only for a user's tap.
    private fun tap(element: String) {
        val box = JSONObject(
            evaluate(
                "(({ left, top, width, height }) => ({ left, top, width, height }))" +
                    "(($element).getBoundingClientRect())"
            )!!
        )
        val at = IntArray(2)
        var density = 0f
        scenario.onActivity {
            webView().getLocationOnScreen(at)
            density = it.resources.displayMetrics.density
        }
        val x = at[0] + (box.getDouble("left") + box.getDouble("width") / 2) * density
        val y = at[1] + (box.getDouble("top") + box.getDouble("height") / 2) * density
        shell("input tap ${x.toInt()} ${y.toInt()}")
    }

    // Gives the picker's answer to the activity, as Android does once the activity is back: through
    // its result registry, under the request code that it saved with its state for the picker. A
    // null `uri` closes the picker without a file.
    private fun answerPicker(uri: Uri?) = scenario.onActivity {
        val registry = it.activityResultRegistry
        val saved = Bundle().also { bundle -> registry.onSaveInstanceState(bundle) }
        val picker = saved.getStringArrayList("KEY_COMPONENT_ACTIVITY_LAUNCHED_KEYS")!!.single()
        val keys = saved.getStringArrayList("KEY_COMPONENT_ACTIVITY_REGISTERED_KEYS")!!
        val codes = saved.getIntegerArrayList("KEY_COMPONENT_ACTIVITY_REGISTERED_RCS")!!
        val result = if (uri != null) Activity.RESULT_OK else Activity.RESULT_CANCELED
        val answer = uri?.let { Intent().setData(it) }
        assertTrue(registry.dispatchResult(codes[keys.indexOf(picker)], result, answer))
    }

    private fun webView(): WebView {
        var web: WebView? = null
        scenario.onActivity { web = webViewOf(it) }
        return web!!
    }

    private fun webViewOf(activity: Activity): WebView {
        val content = activity.findViewById<ViewGroup>(android.R.id.content)
        return (content.getChildAt(0) as ViewGroup).getChildAt(0) as WebView
    }

    // Waits until the board sits clear of the back gesture's zones, which the device must have.
    private fun waitForTheBoardClearOfTheBackGesture() =
        waitUntil("the board to sit clear of the back gesture") {
            val gestures = windowInsets(WindowInsetsCompat.Type.systemGestures())
            val board = boardBox()
            gestures.left > 0 && gestures.right > 0 && board != null &&
                board.left >= gestures.left && board.right <= windowSize().width - gestures.right
        }

    // Checks that the board had one width each time RECORD_BOARD_WIDTHS recorded it.
    private fun assertBoardWidthNeverChanged() {
        waitFor("window.boardWidths?.length === 30")
        val recorded = JSONArray(evaluate("boardWidths"))
        val widths = List(recorded.length()) { recorded.getInt(it) }
        assertEquals(List(widths.size) { widths.last() }, widths)
    }

    // The size of the page's state, as the activity would save it now (MainActivity).
    private fun pageStateBytes(): Int {
        val web = webView()
        var bytes = 0
        scenario.onActivity {
            val parcel = Parcel.obtain()
            try {
                parcel.writeBundle(Bundle().also { web.saveState(it) })
                bytes = parcel.dataSize()
            } finally {
                parcel.recycle()
            }
        }
        return bytes
    }

    // The ids of the page's processes: the WebView renderers that the app has bound, as Android
    // lists them. (Other apps' pages run in processes of the same name.)
    private fun pageProcesses(): List<String> {
        val app = InstrumentationRegistry.getInstrumentation().targetContext.packageName
        val renderer = Regex("\\bapp=ProcessRecord\\{\\S+ (\\d+):\\S*sandboxed_process")
        return renderer.findAll(shell("dumpsys activity services $app"))
            .map { it.groupValues[1] }.distinct().toList()
    }

    // The share of a core that the page's process uses over a second: Stockfish runs in it. Its CPU
    // time is in /proc/<id>/stat, after the name: user and system time are the 12th and 13th fields
    // there, in clock ticks of 10 ms.
    private fun pageCpuShare(): Double {
        fun ticks() = pageProcesses().sumOf { id ->
            val fields = shell("cat /proc/$id/stat").substringAfterLast(") ").split(' ')
            fields[11].toLong() + fields[12].toLong()
        }
        val before = ticks()
        SystemClock.sleep(1_000)
        return (ticks() - before) / 100.0
    }

    // Ends the page's process, as Android does to free memory.
    private fun endPageProcess() =
        scenario.onActivity { WebViewCompat.getWebViewRenderProcess(webView())!!.terminate() }

    // Runs a script in the page, returning its result as JSON, or null if the page doesn't answer
    // within a second (a page whose process has ended never does).
    private fun evaluate(script: String): String? {
        val result = ArrayBlockingQueue<String>(1)
        scenario.onActivity { webView().evaluateJavascript(script) { result.add(it) } }
        return result.poll(1, TimeUnit.SECONDS)
    }

    // Types text, `repeat` times over, into a field of the page, as the keyboard does: the field
    // takes the text, then tells the page of it.
    private fun type(selector: String, text: String, repeat: Int = 1) = evaluate(
        "(field => { field.value = ${JSONObject.quote(text)}.repeat($repeat); " +
            "field.dispatchEvent(new Event('input', { bubbles: true })) })" +
            "(document.querySelector(${JSONObject.quote(selector)}))"
    )

    // Waits until a condition, in JavaScript, holds on the page. One that throws, as it can on a
    // page still loading, doesn't hold yet: that isn't the page's error (close()).
    private fun waitFor(condition: String) = waitUntil("the page to show $condition") {
        val holds = "(() => { try { return Boolean($condition) } catch { return false } })()"
        evaluate(holds) == "true"
    }

    private fun waitUntil(
        what: String = "the activity to end",
        timeoutMs: Long = 20_000,
        condition: () -> Boolean
    ) {
        val end = SystemClock.uptimeMillis() + timeoutMs
        while (!condition()) {
            check(SystemClock.uptimeMillis() < end) { "Timed out waiting for $what" }
            SystemClock.sleep(100)
        }
    }

    companion object {
        private const val TAP_FIRST_OPENING =
            "document.querySelector('.name').closest('button').click()"
        private const val ON_E4 = "document.querySelector('.moves .active')?.textContent === '1.e4'"
        private const val ITALIAN = "1. e4 e5 2. Nf3 Nc6 3. Bc4 *"
        private const val MAX_BYTES = 5 * 1024 * 1024 // the largest file the page takes
        private const val SLOW_FILE = "Slow.pgn" // a pipe (withSlowFile)
        private const val READING =
            "[...document.querySelectorAll('dialog[open] p')]" +
                ".some(p => !p.hidden && p.textContent === 'Reading the file…')"
        private const val ADD_ENABLED =
            "document.querySelector('dialog[open] button.primary')?.disabled === false"

        // Records the board's width 30 times: as soon as the page puts the board in, before any
        // frame, then at each frame. A page that starts before the activity's first layout has no
        // width yet, and nothing is drawn: a width of 0 isn't recorded.
        private const val RECORD_BOARD_WIDTHS =
            "window.boardWidths = [];" +
                "const record = () => {" +
                "  const board = document.querySelector('.board');" +
                "  const width = Math.round(board.getBoundingClientRect().width);" +
                "  if (width > 0) boardWidths.push(width);" +
                "  if (boardWidths.length < 30) requestAnimationFrame(record);" +
                "};" +
                "new MutationObserver((changes, observer) => {" +
                "  if (!document.querySelector('.board')) return;" +
                "  observer.disconnect();" +
                "  record();" +
                "}).observe(document.documentElement, { childList: true, subtree: true })"
    }
}
