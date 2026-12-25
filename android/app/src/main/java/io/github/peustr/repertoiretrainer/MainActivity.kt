package io.github.peustr.repertoiretrainer

import android.annotation.SuppressLint
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Parcel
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

// Hosts the web app, bundled as assets and served from START_URL (ES modules, Web Workers and
// WebAssembly don't load from file://). The page has two hooks for this activity: window.appBack()
// for the back button, and window.appOpenFile() for a file picked across a restart.
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView

    // The callback of the page's file input while the picker is open.
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null

    // A file picked while Android restarted the app or the page, waiting for the new page to take
    // it (sendFileToReloadedPage).
    private var fileForReloadedPage: Uri? = null

    // Set while that file is read and handed over, so that it is sent once at a time.
    private var sendingFile = false

    // Set once the page has loaded and can take the file; cleared when the page's process ends.
    private var pageLoaded = false

    // Set when the page's process has ended: the WebView can't be used any more.
    private var pageProcessGone = false

    // The page's state as last saved, which a restarted activity gives back to the page; null once
    // the page's process has ended with the app on screen, or when the state is too large to save,
    // so that the page starts afresh.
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
                // draws. With its default background, the WebView shows black for up to about half
                // a second on a cold start, before the page's first frame.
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
        // app. The callback stays enabled because only the page knows, and tells asynchronously,
        // whether it handled back. The cost is that Android's back-to-home preview doesn't play,
        // even on the library; disabling the callback there would break back in its dialogs.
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
            web.loadUrl(START_URL)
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
        if (!pageProcessGone) {
            val state = Bundle().also { web.saveState(it) }
            pageState = state.takeIf { it.parcelSize() <= MAX_PAGE_STATE_BYTES }
        }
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
    // the main thread. A file that can't be read reaches the page as null. Of a file larger than
    // the page takes (a video picked by mistake, which could use up the app's memory), only one
    // byte more than that is read: enough for the page to refuse it as it refuses a file chosen
    // without a restart (library.js). The file waits until the page answers that it has it: if
    // the page goes first (its process ended, or Android restarted the app), the activity starts
    // again and the new page gets it. Opening the picker again drops it: the user chooses anew (see
    // onShowFileChooser).
    private fun sendFileToReloadedPage() {
        val uri = fileForReloadedPage?.takeIf { pageLoaded && !sendingFile } ?: return
        sendingFile = true
        Thread {
            val bytes = runCatching { readAtMost(uri, MAX_FILE_BYTES + 1) }.getOrNull()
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

    // A file's first `limit` bytes. It throws, or returns null, if the file can't be read.
    private fun readAtMost(uri: Uri, limit: Int): ByteArray? =
        contentResolver.openInputStream(uri)?.use { input ->
            val bytes = ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            while (bytes.size() < limit) {
                val read = input.read(buffer, 0, minOf(buffer.size, limit - bytes.size()))
                if (read < 0) break
                bytes.write(buffer, 0, read)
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
        private val assetLoader =
            WebViewAssetLoader
                .Builder()
                .addPathHandler(
                    ASSETS_PATH,
                    WebViewAssetLoader.AssetsPathHandler(this@MainActivity)
                ).build()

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
        private const val MAX_FILE_BYTES = 5 * 1024 * 1024 // the most the page takes (library.js)

        // Android ends an app whose saved state is too large to send to the system, as one of
        // 800 KB was on the emulator. The page's state is a few KB, but the library's history entry
        // also keeps a PGN typed or loaded into the Add dialog, at two bytes a character.
        private const val MAX_PAGE_STATE_BYTES = 100 * 1024

        // The size of a Bundle as Android sends it.
        private fun Bundle.parcelSize(): Int {
            val parcel = Parcel.obtain()
            try {
                parcel.writeBundle(this)
                return parcel.dataSize()
            } finally {
                parcel.recycle()
            }
        }

        // The page's address, on WebViewAssetLoader's own domain. The page's saved data
        // (localStorage) belongs to its origin, so a change of domain would leave every user's
        // openings behind.
        private const val ASSETS_PATH = "/assets/"
        private val START_URL =
            "https://${WebViewAssetLoader.DEFAULT_DOMAIN}${ASSETS_PATH}index.html"

        private val INSET_TYPES =
            WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or
                WindowInsetsCompat.Type.ime()
    }
}
