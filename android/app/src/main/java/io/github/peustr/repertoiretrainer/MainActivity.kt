package io.github.peustr.repertoiretrainer

import android.annotation.SuppressLint
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Parcel
import android.provider.OpenableColumns
import android.util.Base64
import android.view.ViewGroup
import android.webkit.JavascriptInterface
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
// WebAssembly don't load from file://). The page has four hooks for this activity:
// window.appBack() for the back button, window.appFileComing() and window.appOpenFile() for a file
// picked across a restart, and window.appGestureZones() for the back gesture's zones. It asks the
// activity for those zones, and tells it when it drops that file (PageBridge).
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView

    // The callback of the page's file input while the picker is open.
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null

    // The picker can outlive the page that opened it. If the new page loads behind the picker,
    // wait for the choice before reading a previous file again. Only cancellation keeps that file.
    private var pickerOpen = false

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

    // How far Android's back gesture reaches in from each side beyond the system bars, in the
    // page's CSS pixels: 0 with button navigation. The board keeps clear of it (see style.css). The
    // page reads it on a thread of WebView's own (PageBridge).
    @Volatile private var gestureLeft = 0f

    @Volatile private var gestureRight = 0f

    // The PGN picker accepts any file type, because Android often doesn't recognise .pgn. If
    // Android restarted the app, or ended the page's process, while the picker was open, the page
    // that asked is gone: the file goes to the reloaded page instead. Closing the picker without a
    // file keeps one still waiting for the page, as the page keeps a file it is still reading.
    private val pickFile =
        registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
            pickerOpen = false
            val callback = fileChooserCallback
            fileChooserCallback = null
            if (callback != null) {
                callback.onReceiveValue(uri?.let { arrayOf(it) })
            } else {
                if (uri != null) fileForReloadedPage = uri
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
                // The WebView opens no content:// address. Only an address that the activity
                // loads could be one, as a web page can't load them: a file picked reaches the
                // page through its file input, or as data (appOpenFile).
                settings.allowContentAccess = false
                webViewClient = PageClient()
                webChromeClient = FilePickerClient()
                addJavascriptInterface(PageBridge(), "android")
            }

        // Keep the page clear of the status bar, navigation bar, display cutout and keyboard, and
        // tell it how far the back gesture reaches in beyond them.
        val root = FrameLayout(this).apply { addView(web) }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(INSET_TYPES)
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            val gestures = insets.getInsets(WindowInsetsCompat.Type.systemGestures())
            val density = resources.displayMetrics.density
            gestureLeft = maxOf(gestures.left - bars.left, 0) / density
            gestureRight = maxOf(gestures.right - bars.right, 0) / density
            if (!pageProcessGone) showGestureZones()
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
        pickerOpen = savedInstanceState?.getBoolean(PICKER_OPEN) == true
        fileForReloadedPage = savedInstanceState?.let {
            BundleCompat.getParcelable(it, PICKED_FILE, Uri::class.java)
        }
        // The restored page can start before the new insets come: it starts with the back gesture's
        // zones as they were.
        savedInstanceState?.getFloatArray(GESTURE_ZONES)?.let { (left, right) ->
            gestureLeft = left
            gestureRight = right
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
        outState.putBoolean(PICKER_OPEN, pickerOpen)
        outState.putParcelable(PICKED_FILE, fileForReloadedPage)
        outState.putFloatArray(GESTURE_ZONES, floatArrayOf(gestureLeft, gestureRight))
    }

    // Ends the page and its process, Stockfish included, rather than leaving them to Android.
    override fun onDestroy() {
        (web.parent as? ViewGroup)?.removeView(web)
        web.destroy()
        super.onDestroy()
    }

    // Hands a file picked across a restart to the page, once the page has loaded (appFileComing
    // and appOpenFile in library.js): first that it is coming, so that the Add dialog says it is
    // reading the file, then its name, and its bytes or why they aren't there. It is read off the
    // main thread. Of a file larger than the page takes (a video picked by mistake, which could use
    // up the app's memory), only one byte more than that is read, enough to tell: the page then
    // says it's too large, as it does for a file chosen without a restart. The file waits until the
    // page answers that it has it: if the page goes first (its process ended, or Android restarted
    // the app), the activity starts again and the new page gets it. The page drops it if another
    // file or PGN comes after it in the dialog, or the dialog closes (PageBridge.dropPickedFile).
    private fun sendFileToReloadedPage() {
        if (!pageLoaded || pickerOpen || sendingFile) return
        val uri = fileForReloadedPage ?: return
        sendingFile = true
        web.evaluateJavascript("window.appFileComing()", null)
        Thread {
            val bytes = runCatching { readAtMost(uri, MAX_FILE_BYTES + 1) }.getOrNull()
            val file = JSONObject().put("name", displayName(uri) ?: "PGN")
            when {
                bytes == null -> file.put("error", "unreadable")
                bytes.size > MAX_FILE_BYTES -> file.put("error", "tooLarge")
                else -> file.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
            }
            val call = "window.appOpenFile($file)" // up to 7 MB of text: built off the UI thread
            runOnUiThread {
                if (isDestroyed || !pageLoaded) return@runOnUiThread
                if (fileForReloadedPage != uri) {
                    sendingFile = false // the page dropped the file
                    return@runOnUiThread
                }
                web.evaluateJavascript(call) { hasIt ->
                    sendingFile = false
                    if (hasIt == "true" && fileForReloadedPage == uri) fileForReloadedPage = null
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

    // Tells the page how far the back gesture reaches in from each side. A page that hasn't
    // started yet asks as it starts (PageBridge).
    private fun showGestureZones() =
        web.evaluateJavascript("window.appGestureZones?.($gestureLeft, $gestureRight)", null)

    // What the page asks and tells the activity (app.js, library.js), on a thread of WebView's own.
    private inner class PageBridge {
        // How far the back gesture reaches in from each side, as JSON: the page asks as it starts,
        // as one can start before the activity can tell it (after a restart, or on Back to a page
        // Android restored, which loads anew).
        @JavascriptInterface
        fun gestureZones() = "[$gestureLeft, $gestureRight]"

        // The page dropped the file picked across a restart (library.js), which a restart then
        // doesn't bring back: one being read is no longer handed over (sendFileToReloadedPage).
        @JavascriptInterface
        fun dropPickedFile() = runOnUiThread { fileForReloadedPage = null }
    }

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
            pickerOpen = true
            pickFile.launch("*/*")
            return true
        }
    }

    companion object {
        private const val PAGE_STATE = "page"
        private const val PICKER_OPEN = "pickerOpen"
        private const val PICKED_FILE = "file"
        private const val GESTURE_ZONES = "gestures"
        private const val MAX_FILE_BYTES = 5 * 1024 * 1024 // the most the page takes (library.js)

        // Android ends an app whose saved state is too large to send to the system, as one of
        // 800 KB was on the emulator. The page's state is a few KB, but the library's history entry
        // also keeps what the Add dialog holds, to open it again, if its PGN and name are short
        // enough (library.js): with the longest PGN, and a character in it beyond Latin-1, which
        // has the page keep it at two bytes a character, 21 KB on the emulator. Each page's entry
        // also holds where each opening shown was left (session.js): with the library, an opening
        // and its drill in the history, the rest is room for some 370 openings left 20 moves in.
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
