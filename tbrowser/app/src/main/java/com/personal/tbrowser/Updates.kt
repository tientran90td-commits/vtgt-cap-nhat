package com.personal.tbrowser

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.widget.ProgressBar
import androidx.appcompat.app.AlertDialog
import androidx.core.content.FileProvider
import org.json.JSONArray
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * In-app updates from this repository's GitHub releases (tags "tbrowser-v1.0.<build>").
 * A newer build shows a dialog with Update / Later / Skip this version.
 */
object Updates {
    private const val API = "https://api.github.com/repos/tientran90td-commits/vtgt-cap-nhat/releases?per_page=100"
    private const val PREFIX = "tbrowser-v"
    private val main = Handler(Looper.getMainLooper())

    private class Release(val version: String, val apk: String, val notes: String)

    fun check(activity: Activity, manual: Boolean) {
        Thread {
            val latest = runCatching { latest() }.getOrNull()
            main.post {
                if (activity.isFinishing) return@post
                when {
                    latest == null -> if (manual) Downloads.toast(activity, "Không kiểm tra được bản cập nhật")
                    compare(latest.version, BuildConfig.VERSION_NAME) <= 0 ->
                        if (manual) Downloads.toast(activity, "Bạn đang dùng bản mới nhất (${BuildConfig.VERSION_NAME})")
                    !manual && Prefs.skippedVersion == latest.version -> Unit
                    else -> offer(activity, latest)
                }
            }
        }.start()
    }

    private fun latest(): Release? {
        val conn = URL(API).openConnection() as HttpURLConnection
        conn.setRequestProperty("Accept", "application/vnd.github+json")
        conn.connectTimeout = 10_000
        conn.readTimeout = 15_000
        val arr = conn.inputStream.bufferedReader().use { JSONArray(it.readText()) }
        var best: Release? = null
        for (i in 0 until arr.length()) {
            val r = arr.getJSONObject(i)
            val tag = r.optString("tag_name")
            if (!tag.startsWith(PREFIX) || r.optBoolean("draft")) continue
            val assets = r.optJSONArray("assets") ?: continue
            var apk: String? = null
            for (j in 0 until assets.length()) {
                val a = assets.getJSONObject(j)
                if (a.optString("name").endsWith(".apk")) apk = a.optString("browser_download_url")
            }
            if (apk == null) continue
            val version = tag.removePrefix(PREFIX)
            if (best == null || compare(version, best.version) > 0) best = Release(version, apk, r.optString("body"))
        }
        return best
    }

    private fun compare(a: String, b: String): Int {
        val x = a.split('.').map { it.toIntOrNull() ?: 0 }
        val y = b.split('.').map { it.toIntOrNull() ?: 0 }
        for (i in 0 until maxOf(x.size, y.size)) {
            val d = x.getOrElse(i) { 0 } - y.getOrElse(i) { 0 }
            if (d != 0) return d
        }
        return 0
    }

    private fun offer(activity: Activity, release: Release) {
        AlertDialog.Builder(activity)
            .setTitle("Có bản TBrowser mới: ${release.version}")
            .setMessage("Bạn đang dùng bản ${BuildConfig.VERSION_NAME}. Cập nhật ngay hoặc để sau và tiếp tục dùng bản cũ.")
            .setPositiveButton("Cập nhật") { _, _ -> download(activity, release) }
            .setNegativeButton("Để sau", null)
            .setNeutralButton("Bỏ qua bản này") { _, _ -> Prefs.skippedVersion = release.version }
            .show()
    }

    private fun download(activity: Activity, release: Release) {
        if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
            Downloads.toast(activity, "Cho phép TBrowser cài ứng dụng, rồi bấm Cập nhật lại")
            runCatching {
                activity.startActivity(
                    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")),
                )
            }
            return
        }
        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            val pad = (24 * activity.resources.displayMetrics.density).toInt()
            setPadding(pad, pad / 2, pad, pad / 2)
        }
        val dialog = AlertDialog.Builder(activity)
            .setTitle("Đang tải TBrowser ${release.version}…")
            .setView(bar)
            .setCancelable(false)
            .show()
        Thread {
            val file = runCatching {
                val dir = File(activity.cacheDir, "updates").apply { mkdirs() }
                dir.listFiles()?.forEach { it.delete() }
                val out = File(dir, "TBrowser-${release.version}.apk")
                var url = URL(release.apk)
                var conn: HttpURLConnection
                var hops = 0
                while (true) {
                    conn = url.openConnection() as HttpURLConnection
                    conn.instanceFollowRedirects = false
                    conn.connectTimeout = 15_000
                    conn.readTimeout = 30_000
                    val code = conn.responseCode
                    if (code in 300..399 && hops++ < 5) {
                        url = URL(url, conn.getHeaderField("Location"))
                        continue
                    }
                    break
                }
                val total = conn.contentLengthLong
                conn.inputStream.use { input ->
                    out.outputStream().use { output ->
                        val buf = ByteArray(64 * 1024)
                        var done = 0L
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            output.write(buf, 0, n)
                            done += n
                            if (total > 0) main.post { bar.progress = (done * 100 / total).toInt() }
                        }
                    }
                }
                out
            }.getOrNull()
            main.post {
                dialog.dismiss()
                if (file == null) {
                    Downloads.toast(activity, "Tải bản cập nhật thất bại, thử lại sau")
                    return@post
                }
                val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
                runCatching {
                    activity.startActivity(
                        Intent(Intent.ACTION_VIEW)
                            .setDataAndType(uri, "application/vnd.android.package-archive")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
                    )
                }.onFailure { Downloads.toast(activity, "Không mở được trình cài đặt") }
            }
        }.start()
    }
}
