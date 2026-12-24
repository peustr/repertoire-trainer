package io.github.peustr.repertoiretrainer

import android.annotation.SuppressLint
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.util.Base64
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.os.BundleCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayOutputStream
import org.json.JSONObject

// Hosts the web app, bundled as assets and served from
// https://appassets.androidplatform.net/assets/ (ES modules, Web Workers and WebAssembly don't load
// from file://). The page has two hooks for this activity: window.appBack() for the back button,
// and window.appOpenFile() for a file picked across a restart.
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView

    // The callback of the page's file input while the picker is open.
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null

    // A file picked while Android restarted the app or the page, waiting for the new page to take
    // it; sendingFile while it is read and handed over.
    private var fileForReloadedPage: Uri? = null
    private var sendingFile = false
    private var pageLoaded = false

    // Set when the page's process has ended: the WebView can't be used any more.
    private var pageProcessGone = false

    // The page's state as last saved, which a restarted activity gives back to the page; null once
    // the page's process has ended with the app on screen, so that it starts afresh.
    private var pageState: Bundle? = null

    // The PGN picker accepts any file type, because Android often doesn't recognise .pgn. If
    // Android restarted the app, or ended the page's process, while the picker was open, the page
    // that asked is gone: the file goes to the reloaded page instead.
    private val pickFile =
        registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
            val callback = fileChooserCallback
            fileChooserCallback = null
            if (callback != null) {
                callback.onReceiveValue(uri?.let { arrayOf(it) })
            } else {
                fileForReloadedPage = uri
                sendFileToReloadedPage()
            }
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            SystemBarStyle.dark(Color.TRANSPARENT),
            SystemBarStyle.dark(Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)
        web =
            WebView(this).apply {
                // Transparent, so that the window's paper colour (themes.xml) shows until the page
                // draws. With an opaque colour, the WebView shows #121212 (Chromium's background
                // for a page in a dark colour scheme) for about 0.4 s on a cold start, before the
                // page's first frame.
                setBackgroundColor(Color.TRANSPARENT)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                webViewClient = PageClient()
                webChromeClient = FilePickerClient()
            }

        // Keep the page clear of the status bar, navigation bar, display cutout and keyboard.
        val root = FrameLayout(this).apply { addView(web) }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(INSET_TYPES)
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)

        // Back closes a dialog or goes back a page inside the app; on the library, it leaves the
        // app.
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    web.evaluateJavascript("window.appBack ? appBack() : false") { handled ->
                        if (handled != "true") finish()
                    }
                }
            }
        )

        // After Android restarted the app (to free memory, or for a new font size), the page comes
        // back where it was: each page keeps its progress in its history entry.
        pageState = savedInstanceState?.getBundle(PAGE_STATE)
        fileForReloadedPage = savedInstanceState?.let {
            BundleCompat.getParcelable(it, PICKED_FILE, Uri::class.java)
        }
        if (pageState?.let { web.restoreState(it) } == null) {
            web.loadUrl("https://appassets.androidplatform.net/assets/index.html")
        }
    }

    // While the app is out of sight, the WebView's timers and work that can wait are paused. (The
    // page stops Stockfish's search itself, when it is hidden.) A page whose process ended while
    // the app was out of sight starts again once the app is back (see onRenderProcessGone).
    override fun onStart() {
        super.onStart()
        if (pageProcessGone) {
            recreate()
        } else {
            web.resumeTimers()
            web.onResume()
        }
    }

    override fun onStop() {
        if (!pageProcessGone) {
            web.onPause()
            web.pauseTimers()
        }
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (!pageProcessGone) pageState = Bundle().also { web.saveState(it) }
        outState.putBundle(PAGE_STATE, pageState)
        outState.putParcelable(PICKED_FILE, fileForReloadedPage)
    }

    // Ends the page and its process, Stockfish included, rather than leaving them to Android.
    override fun onDestroy() {
        (web.parent as? ViewGroup)?.removeView(web)
        web.destroy()
        super.onDestroy()
    }

    // Hands a file picked across a restart to the page, once the page has loaded. It is read off
    // the main thread. A file that can't be read, or that is larger than any PGN (a video picked
    // by mistake, which could use up the app's memory), reaches the page as null, and the Add
    // dialog says it couldn't be read. The file waits until the page answers that it has it: if
    // the page goes first (its process ended, or Android restarted the app), the activity starts
    // again and the new page gets it. Opening the picker again drops it: the user chooses anew (see
    // onShowFileChooser).
    private fun sendFileToReloadedPage() {
        val uri = fileForReloadedPage?.takeIf { pageLoaded && !sendingFile } ?: return
        sendingFile = true
        Thread {
            val bytes = runCatching { readAtMost(uri, MAX_FILE_BYTES) }.getOrNull()
            val data = bytes?.let { JSONObject.quote(Base64.encodeToString(it, Base64.NO_WRAP)) }
            val name = JSONObject.quote(displayName(uri) ?: "PGN")
            runOnUiThread {
                if (isDestroyed || !pageLoaded) return@runOnUiThread
                if (fileForReloadedPage != uri) {
                    sendingFile = false
                    return@runOnUiThread
                }
                web.evaluateJavascript("window.appOpenFile($data, $name)") { hasIt ->
                    sendingFile = false
                    if (hasIt == "true") fileForReloadedPage = null
                }
            }
        }.start()
    }

    // A file's bytes, or null if it can't be opened or has more than `limit`.
    private fun readAtMost(uri: Uri, limit: Int): ByteArray? =
        contentResolver.openInputStream(uri)?.use { input ->
            val bytes = ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                bytes.write(buffer, 0, read)
                if (bytes.size() > limit) return null
            }
            bytes.toByteArray()
        }

    private fun displayName(uri: Uri): String? = runCatching {
        val columns = arrayOf(OpenableColumns.DISPLAY_NAME)
        contentResolver.query(uri, columns, null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        }
    }.getOrNull()

    private inner class PageClient : WebViewClient() {
        override fun shouldInterceptRequest(
            view: WebView?,
            request: WebResourceRequest?
        ): WebResourceResponse? {
            val url = request?.url ?: return null
            return assetLoader.shouldInterceptRequest(url)
        }

        override fun onPageFinished(view: WebView?, url: String?) {
            pageLoaded = true
            sendFileToReloadedPage()
        }

        // Android ended the page's process to free memory, or it crashed: this WebView can't be
        // used any more, so the activity starts again with a new one. With the app on screen, that
        // happens now, and the page starts on the library rather than where it was, which could
        // end the same way (Stockfish with more memory than the phone can spare). With the app out
        // of sight, it waits for the app to be back (onStart), so as not to take memory again
        // while the app isn't used, and the page comes back where it was when the app went out of
        // sight. A file picked meanwhile goes to the new page.
        override fun onRenderProcessGone(
            view: WebView?,
            detail: RenderProcessGoneDetail?
        ): Boolean {
            pageProcessGone = true
            pageLoaded = false
            fileChooserCallback = null
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
                pageState = null
                recreate()
            }
            return true
        }

        private val assetLoader =
            WebViewAssetLoader
                .Builder()
                .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this@MainActivity))
                .build()
    }

    private inner class FilePickerClient : WebChromeClient() {
        override fun onShowFileChooser(
            view: WebView?,
            callback: ValueCallback<Array<Uri>>?,
            params: FileChooserParams?
        ): Boolean {
            fileChooserCallback?.onReceiveValue(null)
            fileChooserCallback = callback
            fileForReloadedPage = null // the user chooses again, rather than wait for that one
            pickFile.launch("*/*")
            return true
        }
    }

    companion object {
        private const val PAGE_STATE = "page"
        private const val PICKED_FILE = "file"
        private const val MAX_FILE_BYTES = 10 * 1024 * 1024 // far more than any PGN of openings

        private val INSET_TYPES =
            WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or
                WindowInsetsCompat.Type.ime()
    }
}
