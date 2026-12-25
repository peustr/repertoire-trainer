package io.github.peustr.repertoiretrainer

import android.app.Activity
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.os.Parcel
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.util.Size
import android.view.ViewGroup
import android.webkit.WebView
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.webkit.WebViewCompat
import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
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
// changes, going out of sight, a page state too large to save, the system bars, the display cutout
// and the keyboard, a file picked across a restart, and a new page when the page's process ends.
// Also how the page looks at Android's largest font size, which scales the text in the WebView in a
// way that a desktop browser doesn't (style.css). The rest of the web app is tested in tests/, in a
// browser (README).
@RunWith(AndroidJUnit4::class)
class MainActivityTest {
    private lateinit var scenario: ActivityScenario<MainActivity>

    @Before
    fun startOnTheLibrary() {
        scenario = ActivityScenario.launch(MainActivity::class.java)
        waitFor("document.readyState === 'complete' && document.querySelector('#app.library')")
        evaluate("localStorage.clear()")
    }

    @After
    fun close() = scenario.close()

    @Test
    fun backOnTheLibraryLeavesTheApp() {
        pressBack()

        waitUntil { scenario.state == Lifecycle.State.DESTROYED }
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
    fun goingOutOfSightWithALargePgnInTheAddDialogKeepsTheApp() {
        evaluate("document.querySelector('footer button').click()") // Add opening
        // About 1 MB, as a large repertoire's export: more than Android takes of an app's state.
        evaluate("document.querySelector('dialog textarea').value = '1. e4 e5 * '.repeat(100000)")
        // The text reaches the page's state a moment later.
        waitUntil("the page's state to hold the text") { pageStateBytes() > 1_000_000 }

        scenario.moveToState(Lifecycle.State.CREATED) // out of sight: Android saves the app's state
        scenario.moveToState(Lifecycle.State.RESUMED)

        waitFor("document.querySelector('#app.library')")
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

    @Test
    fun atTheLargestFontSizeThePagesKeepTheirTextReadable() {
        val fontScale = shell("settings get system font_scale").trim()
        val size = displayOverride("size")
        val density = displayOverride("density")
        try {
            // A phone's screen, 411×914 in the page's pixels, whatever the emulator's own: 720×1600
            // at density 280, as Android takes a size of at most three times the screen's longer
            // side (on CI's 320×640 screen, 1080x2400 would become 1080x1920).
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
            // the default font size it takes the window's width on this screen.
            waitFor("document.querySelector('.board').clientWidth < innerWidth * 0.8")
            // The name has the header's first row; Stockfish's switch goes to the second.
            waitFor("document.querySelector('h1').clientWidth > innerWidth / 2")
            // Each of Stockfish's lines fits its row.
            waitFor(
                "[...document.querySelectorAll('.engine-lines .line')]" +
                    ".every(line => line.scrollHeight <= line.clientHeight)"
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
            // A device whose font size was never changed has no such setting: "null".
            if (fontScale == "null") {
                shell("settings delete system font_scale")
            } else {
                shell("settings put system font_scale $fontScale")
            }
            shell("wm size $size")
            shell("wm density $density")
        }
    }

    @Test
    fun aFilePickedWhileTheAppRestartsGoesToTheNewPage() {
        pickAcrossARestart("Italian.pgn") { it.writeText(ITALIAN) }

        val pgn = JSONObject.quote(ITALIAN)
        waitFor("document.querySelector('dialog[open] textarea')?.value === $pgn")
    }

    @Test
    fun aFileTooLargePickedWhileTheAppRestartsIsRefused() {
        // A 15 MB video picked by mistake: the activity reads one byte more than the page takes
        // (library.js), so that the page refuses it, and no more. library.test.js checks the
        // page's limit against the same 5 MB: the two tests keep the two limits equal.
        val maxBytes = 5 * 1024 * 1024
        pickAcrossARestart(
            "video.mp4",
            write = { RandomAccessFile(it, "rw").use { file -> file.setLength(3L * maxBytes) } },
            beforeAnswering = {
                evaluate(
                    """
                    const open = window.appOpenFile;
                    window.appOpenFile = (base64, name) => {
                      window.handedOver = base64.length;
                      return open(base64, name);
                    };
                    """
                )
            }
        )

        waitFor("window.handedOver === ${4 * ((maxBytes + 1 + 2) / 3)}") // in base64
        waitFor("document.querySelector('dialog[open] .error')?.textContent.includes('too large')")
    }

    // Opens the Add dialog's file picker, restarts the activity with the picker open, and picks a
    // file that write() fills. Android's picker is kept from opening (the request the activity
    // makes: any openable file): the test stands in for it. beforeAnswering() runs on the restarted
    // page, once it shows the library, before the file is picked.
    private fun pickAcrossARestart(
        name: String,
        beforeAnswering: (() -> Unit)? = null,
        write: (File) -> Unit
    ) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val request = IntentFilter(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            addDataType("*/*")
        }
        val picker = instrumentation.addMonitor(request, null, true)
        evaluate("document.querySelector('footer button').click()") // Add opening
        waitFor("document.querySelector('dialog[open]')")
        tap("document.querySelector('dialog .field button')") // Choose PGN file
        waitUntil("the picker to open") { picker.hits == 1 }
        instrumentation.removeMonitor(picker)

        scenario.recreate() // as for a new font size
        val file = File(activity().cacheDir, name).also(write)
        beforeAnswering?.let {
            waitFor("document.querySelector('#app.library')")
            it()
        }
        answerPicker(Uri.fromFile(file))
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
    // its result registry, under the request code that it saved with its state for the picker.
    private fun answerPicker(uri: Uri) = scenario.onActivity {
        val registry = it.activityResultRegistry
        val saved = Bundle().also { bundle -> registry.onSaveInstanceState(bundle) }
        val picker = saved.getStringArrayList("KEY_COMPONENT_ACTIVITY_LAUNCHED_KEYS")!!.single()
        val keys = saved.getStringArrayList("KEY_COMPONENT_ACTIVITY_REGISTERED_KEYS")!!
        val codes = saved.getIntegerArrayList("KEY_COMPONENT_ACTIVITY_REGISTERED_RCS")!!
        val answer = Intent().setData(uri)
        assertTrue(registry.dispatchResult(codes[keys.indexOf(picker)], Activity.RESULT_OK, answer))
    }

    private fun webView(): WebView {
        var web: WebView? = null
        scenario.onActivity {
            val content = it.findViewById<ViewGroup>(android.R.id.content)
            web = (content.getChildAt(0) as ViewGroup).getChildAt(0) as WebView
        }
        return web!!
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

    // Waits until a condition, in JavaScript, holds on the page.
    private fun waitFor(condition: String) =
        waitUntil("the page to show $condition") { evaluate("Boolean($condition)") == "true" }

    private fun waitUntil(what: String = "the activity to end", condition: () -> Boolean) {
        val end = SystemClock.uptimeMillis() + 20_000
        while (!condition()) {
            check(SystemClock.uptimeMillis() < end) { "Timed out waiting for $what" }
            SystemClock.sleep(100)
        }
    }

    companion object {
        private const val ON_E4 = "document.querySelector('.moves .active')?.textContent === '1.e4'"
        private const val ITALIAN = "1. e4 e5 2. Nf3 Nc6 3. Bc4 *"
    }
}
