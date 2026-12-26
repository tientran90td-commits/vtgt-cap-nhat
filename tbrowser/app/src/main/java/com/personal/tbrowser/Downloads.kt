package com.personal.tbrowser

import android.Manifest
import android.app.Activity
import android.app.DownloadManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.net.URLDecoder

/** File and video downloads through Android's DownloadManager (saved in Downloads). */
object Downloads {
    private val mediaExt = Regex("""\.(mp4|webm|m4v|mov|mkv|3gp|m3u8|mpd|mp3|m4a|aac|ogg|opus|wav|flac)(\?|$)""", RegexOption.IGNORE_CASE)

    /** True for URLs that look like a video or audio file (for the media button). */
    fun looksLikeMedia(url: String, accept: String?): Boolean {
        if (!url.startsWith("http")) return false
        val path = url.substringBefore('#')
        if (mediaExt.containsMatchIn(path.substringBefore('?')) || mediaExt.containsMatchIn(path)) {
            // Skip the tiny segments of a stream: the playlist itself is what matters.
            return !Regex("""(seg|frag|chunk|range=)""", RegexOption.IGNORE_CASE).containsMatchIn(path) ||
                path.contains(".m3u8") || path.contains(".mpd")
        }
        return accept?.startsWith("video/") == true
    }

    fun isStream(url: String) = url.contains(".m3u8", true) || url.contains(".mpd", true)

    /** Ask, then download. [cookies] are the tab's cookie manager (incognito tabs have their own). */
    fun ask(
        activity: Activity,
        url: String,
        userAgent: String?,
        contentDisposition: String?,
        mimeType: String?,
        referer: String?,
        cookies: CookieManager?,
    ) {
        if (url.startsWith("blob:")) {
            toast(activity, "Trang này tạo file ngay trong trình duyệt (blob) nên chưa tải được")
            return
        }
        val name = if (url.startsWith("data:")) {
            "tbrowser-" + System.currentTimeMillis() + "." + (android.webkit.MimeTypeMap.getSingleton()
                .getExtensionFromMimeType(url.substringAfter("data:").substringBefore(';').substringBefore(',')) ?: "bin")
        } else {
            URLUtil.guessFileName(url, contentDisposition, mimeType)
        }
        if (isStream(url)) {
            AlertDialog.Builder(activity)
                .setTitle("Luồng video (HLS/DASH)")
                .setMessage("Video này được phát theo từng đoạn nên không tải thẳng thành 1 file được. Bạn có thể sao chép link để mở bằng app khác.")
                .setPositiveButton("Sao chép link") { _, _ -> copy(activity, url) }
                .setNegativeButton("Đóng", null)
                .show()
            return
        }
        val field = EditText(activity).apply {
            setText(name)
            setSingleLine()
            selectAll()
        }
        val box = FrameLayout(activity).apply {
            val pad = (20 * activity.resources.displayMetrics.density).toInt()
            setPadding(pad, pad / 2, pad, 0)
            addView(field)
        }
        AlertDialog.Builder(activity)
            .setTitle("Tải xuống")
            .setView(box)
            .setPositiveButton("Tải") { _, _ ->
                val fileName = field.text.toString().trim().ifEmpty { name }.replace('/', '_')
                if (url.startsWith("data:")) saveData(activity, url, fileName)
                else enqueue(activity, url, userAgent, mimeType, referer, cookies, fileName)
            }
            .setNegativeButton("Hủy", null)
            .show()
    }

    private fun needsPermission(activity: Activity): Boolean {
        if (Build.VERSION.SDK_INT >= 29) return false
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) return false
        ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), 7)
        toast(activity, "Cho phép quyền bộ nhớ rồi bấm tải lại")
        return true
    }

    private fun enqueue(
        activity: Activity,
        url: String,
        userAgent: String?,
        mimeType: String?,
        referer: String?,
        cookies: CookieManager?,
        fileName: String,
    ) {
        if (needsPermission(activity)) return
        runCatching {
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                val mime = mimeType?.takeIf { it.isNotBlank() && it != "application/octet-stream" }
                    ?: android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(fileName.substringAfterLast('.', "").lowercase())
                if (mime != null) setMimeType(mime)
                (cookies ?: CookieManager.getInstance()).getCookie(url)?.let { addRequestHeader("Cookie", it) }
                if (!userAgent.isNullOrBlank()) addRequestHeader("User-Agent", userAgent)
                if (!referer.isNullOrBlank() && referer.startsWith("http")) addRequestHeader("Referer", referer)
                setTitle(fileName)
                setDescription("TBrowser")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
            }
            (activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(request)
        }.onSuccess {
            toast(activity, "Đang tải: $fileName")
        }.onFailure {
            toast(activity, "Không tải được: ${it.message ?: it.javaClass.simpleName}")
        }
    }

    /** data: URLs (images or files made by the page) are decoded and written directly. */
    private fun saveData(activity: Activity, url: String, fileName: String) {
        if (needsPermission(activity)) return
        runCatching {
            val header = url.substringAfter("data:").substringBefore(',')
            val payload = url.substringAfter(',')
            val bytes = if (header.endsWith(";base64")) Base64.decode(payload, Base64.DEFAULT)
            else URLDecoder.decode(payload, "UTF-8").toByteArray()
            val mime = header.substringBefore(';').ifBlank { "application/octet-stream" }
            if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                }
                val uri = activity.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: error("no uri")
                activity.contentResolver.openOutputStream(uri)!!.use { it.write(bytes) }
            } else {
                @Suppress("DEPRECATION")
                val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                dir.mkdirs()
                File(dir, fileName).writeBytes(bytes)
            }
        }.onSuccess {
            toast(activity, "Đã lưu vào Tải xuống: $fileName")
        }.onFailure {
            toast(activity, "Không lưu được: ${it.message ?: it.javaClass.simpleName}")
        }
    }

    fun openDownloads(activity: Activity) {
        runCatching { activity.startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS)) }
            .onFailure { toast(activity, "Không mở được thư mục tải xuống") }
    }

    fun copy(context: Context, text: String) {
        (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
            .setPrimaryClip(ClipData.newPlainText("link", text))
        toast(context, "Đã sao chép")
    }

    fun toast(context: Context, text: String) = Toast.makeText(context, text, Toast.LENGTH_SHORT).show()
}
