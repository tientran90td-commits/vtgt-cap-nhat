package com.personal.tbrowser

import android.content.Context
import android.util.Log
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Host-based ad and tracker blocker.
 *
 * The block list is StevenBlack's unified hosts file (MIT): bundled into the APK at build
 * time and refreshed from GitHub once a week. A request is blocked when its host, or any
 * parent domain of it, is on the list.
 */
object AdBlock {
    private const val TAG = "TBrowserAdBlock"
    private const val SOURCE = "https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts"
    private const val WEEK = 7L * 24 * 3600 * 1000

    @Volatile private var hosts: Set<String> = emptySet()
    private val io = Executors.newSingleThreadExecutor()

    val size: Int get() = hosts.size

    /** CSS that hides the most common ad slots left empty after blocking. */
    const val HIDE_CSS =
        "ins.adsbygoogle,.adsbygoogle,[id^='google_ads_'],[id^='div-gpt-ad'],iframe[src*='doubleclick.net']," +
            "iframe[src*='googlesyndication'],[data-ad-slot],[data-google-query-id],.ad-banner,.ad-container," +
            "amp-ad,amp-embed{display:none!important}"

    fun init(context: Context) {
        val app = context.applicationContext
        io.execute {
            val updated = File(app.filesDir, "hosts.txt")
            hosts = runCatching {
                if (updated.length() > 0) updated.inputStream().use { parse(it) }
                else app.assets.open("hosts.txt").use { parse(it) }
            }.onFailure { Log.w(TAG, "No block list", it) }.getOrDefault(emptySet())
            Log.i(TAG, "loaded ${hosts.size} hosts")
            if (System.currentTimeMillis() - Prefs.hostsUpdatedAt > WEEK) refresh(updated)
        }
    }

    private fun refresh(target: File) {
        runCatching {
            val conn = URL(SOURCE).openConnection() as HttpURLConnection
            conn.connectTimeout = 15_000
            conn.readTimeout = 30_000
            val part = File(target.path + ".part")
            conn.inputStream.use { input -> part.outputStream().use { input.copyTo(it) } }
            val fresh = part.inputStream().use { parse(it) }
            if (fresh.size > 10_000) {
                part.renameTo(target)
                hosts = fresh
                Prefs.hostsUpdatedAt = System.currentTimeMillis()
                Log.i(TAG, "refreshed: ${fresh.size} hosts")
            } else {
                part.delete()
            }
        }.onFailure { Log.w(TAG, "refresh failed", it) }
    }

    private fun parse(input: java.io.InputStream): Set<String> {
        val set = HashSet<String>(200_000)
        input.bufferedReader().forEachLine { raw ->
            val line = raw.substringBefore('#').trim()
            if (line.isEmpty()) return@forEachLine
            val parts = line.split(' ', '\t').filter { it.isNotEmpty() }
            if (parts.size < 2) return@forEachLine
            if (parts[0] != "0.0.0.0" && parts[0] != "127.0.0.1") return@forEachLine
            val host = parts[1].lowercase()
            if (host == "localhost" || host == "0.0.0.0" || host.endsWith(".localdomain") || !host.contains('.')) return@forEachLine
            set += host
        }
        return set
    }

    fun isBlocked(host: String?): Boolean {
        if (host.isNullOrEmpty()) return false
        val list = hosts
        if (list.isEmpty()) return false
        var h = host.lowercase()
        while (true) {
            if (h in list) return true
            val dot = h.indexOf('.')
            if (dot < 0 || dot == h.lastIndexOf('.')) return false
            h = h.substring(dot + 1)
        }
    }

    fun empty(): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
}
