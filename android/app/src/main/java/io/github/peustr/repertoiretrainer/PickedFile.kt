package io.github.peustr.repertoiretrainer

import android.content.ContentResolver
import android.net.Uri
import android.os.CancellationSignal
import android.provider.OpenableColumns
import android.util.Base64
import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import kotlin.concurrent.thread
import org.json.JSONObject

// One file waiting for a reloaded page. The ViewModel keeps the read and its result across
// activity recreation. Only the URI goes into saved state so a new process can read it again.
internal class PickedFile(private val state: SavedStateHandle) : ViewModel() {
    private var read: FileRead? = null

    fun select(uri: Uri) {
        read?.cancel()
        read = null
        state[URI] = uri
    }

    // Start only once the page can take the file and any picker opened again has answered.
    fun delivery(resolver: ContentResolver): LiveData<String>? {
        val uri = state.get<Uri>(URI) ?: return null
        val current = read ?: FileRead(resolver, uri).also { read = it }
        return current.result
    }

    // An old page's reply must never discard a newer choice, even one at the same URI.
    fun finish(delivery: LiveData<String>) {
        if (read?.result !== delivery) return
        state.remove<Uri>(URI)
        read?.cancel()
        read = null
    }

    override fun onCleared() {
        read?.cancel()
    }

    private companion object {
        const val URI = "pickedFile"
    }
}

// Uses the application's resolver. A provider that ignores cancellation can keep this read
// waiting, so it holds no activity and a replacement starts independently.
private class FileRead(private val resolver: ContentResolver, private val uri: Uri) {
    val result = MutableLiveData<String>()
    private val signal = CancellationSignal()

    @Volatile private var input: InputStream? = null

    init {
        thread(name = "Read PGN") {
            val bytes = runCatching { readAtMost(MAX_FILE_BYTES + 1) }.getOrNull()
            if (signal.isCanceled) return@thread
            val file = JSONObject().put("name", displayName() ?: "PGN")
            if (signal.isCanceled) return@thread
            when {
                bytes == null -> file.put("error", "unreadable")
                bytes.size > MAX_FILE_BYTES -> file.put("error", "tooLarge")
                else -> file.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
            }
            // Up to 7 MB of text, built off the UI thread.
            result.postValue("window.appOpenFile($file)")
        }
    }

    // Both the provider call and closing a stream can block. The signal covers opening the file
    // and looking up its name. Closing the stream interrupts an already running read.
    fun cancel() {
        if (result.value != null) return
        thread(name = "Cancel PGN") {
            signal.cancel()
            try {
                input?.close()
            } catch (_: IOException) {
                // The file has already been dropped. The reader also closes it on exit.
            }
        }
    }

    // A video chosen by mistake could exceed the app's memory. Read just one byte past the
    // page's limit to distinguish it from a file that fits exactly.
    private fun readAtMost(limit: Int): ByteArray? =
        resolver.openAssetFileDescriptor(uri, "r", signal)?.use { descriptor ->
            descriptor.createInputStream().use { stream ->
                input = stream
                try {
                    val bytes = ByteArrayOutputStream()
                    val buffer = ByteArray(64 * 1024)
                    while (bytes.size() < limit) {
                        signal.throwIfCanceled()
                        val count = stream.read(buffer, 0, minOf(buffer.size, limit - bytes.size()))
                        if (count < 0) break
                        bytes.write(buffer, 0, count)
                    }
                    bytes.toByteArray()
                } finally {
                    input = null
                }
            }
        }

    private fun displayName(): String? = runCatching {
        val columns = arrayOf(OpenableColumns.DISPLAY_NAME)
        resolver.query(uri, columns, null, null, null, signal)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        }
    }.getOrNull()

    private companion object {
        const val MAX_FILE_BYTES = 5 * 1024 * 1024 // the most the page takes (library.js)
    }
}
