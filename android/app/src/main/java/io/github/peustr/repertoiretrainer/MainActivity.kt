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
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

// Hosts the web app, bundled as assets and served from
// https://appassets.androidplatform.net/assets/ (ES modules, Web Workers and WebAssembly don't load
// from file://). The page has two hooks for this activity: window.appBack() for the back button,
// and window.appOpenFile() for a file picked across a restart.
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView

    // The callback of the page's file input while the picker is open.
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null

    // A file picked while Android restarted the app, waiting for the page to load.
    private var fileForReloadedPage: Uri? = null
    private var pageLoaded = false

    // Set when the page's process has ended, so that the restarted activity starts afresh.
    private var pageProcessGone = false

    // The PGN picker accepts any file type, because Android often doesn't recognise .pgn. If
    // Android restarted the app while the picker was open, the page that asked is gone: the file
    // goes to the reloaded page instead.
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
        val paper = getColor(R.color.paper)
        web =
            WebView(this).apply {
                // Transparent, so that the paper behind it shows until the page draws. With an
                // opaque colour, the WebView shows #121212 (Chromium's background for a page in a
                // dark colour scheme) for about 0.4 s on a cold start, before the page's first
                // frame.
                setBackgroundColor(Color.TRANSPARENT)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                webViewClient = PageClient()
                webChromeClient = FilePickerClient()
            }

        // Keep the page clear of the status bar, navigation bar, display cutout and keyboard.
        val root =
            FrameLayout(this).apply {
                setBackgroundColor(paper)
                addView(web)
            }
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
        if (savedInstanceState?.let { web.restoreState(it) } == null) {
            web.loadUrl("https://appassets.androidplatform.net/assets/index.html")
        }
    }

    // While the app is out of sight, the WebView's timers and work that can wait are paused. (The
    // page stops Stockfish's search itself, when it is hidden.)
    override fun onPause() {
        web.onPause()
        web.pauseTimers()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        web.resumeTimers()
        web.onResume()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (!pageProcessGone) web.saveState(outState)
    }

    // Ends the page and its process, Stockfish included, rather than leaving them to Android.
    override fun onDestroy() {
        (web.parent as? ViewGroup)?.removeView(web)
        web.destroy()
        super.onDestroy()
    }

    // Hands a file picked across a restart to the page's Add dialog, once the page has loaded.
    private fun sendFileToReloadedPage() {
        val uri = fileForReloadedPage?.takeIf { pageLoaded } ?: return
        fileForReloadedPage = null
        val bytes =
            runCatching { contentResolver.openInputStream(uri)?.use { it.readBytes() } }
                .getOrNull() ?: return
        val data = JSONObject.quote(Base64.encodeToString(bytes, Base64.NO_WRAP))
        val name = JSONObject.quote(displayName(uri) ?: "PGN")
        web.evaluateJavascript("window.appOpenFile?.($data, $name)", null)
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
        // used any more, so the activity starts again with a new one. With the app on screen, the
        // page starts on the library rather than where it was, which could end the same way
        // (Stockfish with more memory than the phone can spare). With the app out of sight,
        // Android gives the new activity the state it saved when the app went out of sight, so
        // the page comes back where it was.
        override fun onRenderProcessGone(
            view: WebView?,
            detail: RenderProcessGoneDetail?
        ): Boolean {
            pageProcessGone = true
            recreate()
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
            pickFile.launch("*/*")
            return true
        }
    }

    companion object {
        private val INSET_TYPES =
            WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or
                WindowInsetsCompat.Type.ime()
    }
}
