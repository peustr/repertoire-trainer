package io.github.peustr.repertoiretrainer

import android.annotation.SuppressLint
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.util.Base64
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

// Hosts the web app, bundled as assets and served from https://appassets.androidplatform.net/assets/
// (ES modules, Web Workers and WASM don't load from file://).
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private var pendingFiles: ValueCallback<Array<Uri>>? = null
    private var pageLoaded = false
    private var orphanFile: Uri? = null

    // The PGN picker accepts any file type, because Android often doesn't recognise .pgn. If Android
    // restarted the app while the picker was open, the page that asked is gone: the file goes to the
    // reloaded page instead.
    private val pickFile = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callback = pendingFiles
        pendingFiles = null
        if (callback != null) callback.onReceiveValue(uri?.let { arrayOf(it) })
        else {
            orphanFile = uri
            openOrphanFile()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        val paper = getColor(R.color.paper)
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        web = WebView(this).apply {
            setBackgroundColor(paper)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                    val url = request?.url ?: return null
                    return loader.shouldInterceptRequest(url)?.apply {
                        MIME_TYPES[url.lastPathSegment?.substringAfterLast('.')]?.let { mimeType = it }
                    }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    pageLoaded = true
                    openOrphanFile()
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    view: WebView?,
                    callback: ValueCallback<Array<Uri>>?,
                    params: WebChromeClient.FileChooserParams?,
                ): Boolean {
                    pendingFiles?.onReceiveValue(null)
                    pendingFiles = callback
                    pickFile.launch("*/*")
                    return true
                }
            }
        }

        // Keep the page clear of the status bar, navigation bar, display cutout and keyboard.
        val root = FrameLayout(this).apply {
            setBackgroundColor(paper)
            addView(web)
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val types = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            val bars = insets.getInsets(types)
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)

        // Back closes a dialog or goes back a page inside the app; on the library it leaves the app.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("window.appBack ? appBack() : false") { handled ->
                    if (handled != "true") finish()
                }
            }
        })

        // After Android restarted the app (to free memory, or for a new font size), the page comes back
        // where it was: each page keeps its progress in its history entry.
        if (savedInstanceState?.let { web.restoreState(it) } == null) {
            web.loadUrl("https://appassets.androidplatform.net/assets/index.html")
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    // Hands a file chosen across a restart to the page's Add dialog, once the page has loaded.
    private fun openOrphanFile() {
        val uri = orphanFile?.takeIf { pageLoaded } ?: return
        orphanFile = null
        val bytes = runCatching { contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull() ?: return
        val name = runCatching {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
        }.getOrNull() ?: "PGN"
        val data = JSONObject.quote(Base64.encodeToString(bytes, Base64.NO_WRAP))
        web.evaluateJavascript("window.appOpenFile?.($data, ${JSONObject.quote(name)})", null)
    }

    companion object {
        // Module scripts and WebAssembly need exact MIME types; don't rely on the platform's guesses.
        private val MIME_TYPES = mapOf("js" to "text/javascript", "wasm" to "application/wasm", "css" to "text/css")
    }
}
