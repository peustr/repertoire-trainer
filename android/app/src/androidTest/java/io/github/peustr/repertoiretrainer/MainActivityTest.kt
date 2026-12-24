package io.github.peustr.repertoiretrainer

import android.os.SystemClock
import android.view.ViewGroup
import android.webkit.WebView
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.webkit.WebViewCompat
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

// What the activity itself does, on a device or an emulator: the back button, restarts, and a new
// page when the page's process ends. The web app is tested in tests/, in a browser (README).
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

    // Adds a one-line opening to the library and opens it.
    private fun openTestOpening() {
        evaluate(
            """
            localStorage.setItem('openings', JSON.stringify([{ id: 't1', name: 'Test',
              colour: 'white', lineCount: 1, illegalMoveCount: 0, skippedGameCount: 0 }]));
            localStorage.setItem('pgn:t1', '1. e4 e5 *');
            location.hash = '#/opening/t1';
            """
        )
        waitFor("document.querySelector('#app.opening')")
    }

    private fun pressBack() = scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }

    private fun webView(): WebView {
        var web: WebView? = null
        scenario.onActivity {
            val content = it.findViewById<ViewGroup>(android.R.id.content)
            web = (content.getChildAt(0) as ViewGroup).getChildAt(0) as WebView
        }
        return web!!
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
    }
}
