package com.personal.tbrowser

import android.util.Log
import okhttp3.HttpUrl
import okhttp3.Request
import org.json.JSONArray

/**
 * Translation to Vietnamese with Google Translate's public endpoint (the same one TTube
 * uses): lines joined by newlines come back translated line by line.
 */
object Translate {
    private const val TAG = "TBrowserTranslate"
    private const val CHARS = 1800

    /** Translate every text; null when the service could not be reached. */
    fun toVietnamese(texts: List<String>): List<String>? {
        val out = ArrayList<String>(texts.size)
        var group = ArrayList<String>()
        var size = 0
        fun flush(): Boolean {
            if (group.isEmpty()) return true
            val lines = request(group) ?: return false
            out.addAll(lines)
            group = ArrayList()
            size = 0
            return true
        }
        for (text in texts) {
            val line = text.replace('\n', ' ')
            if (size + line.length > CHARS && !flush()) return null
            group.add(line)
            size += line.length + 1
        }
        if (!flush()) return null
        return out.takeIf { it.size == texts.size }
    }

    private fun request(lines: List<String>): List<String>? {
        val url = HttpUrl.Builder()
            .scheme("https")
            .host("translate.googleapis.com")
            .addPathSegments("translate_a/single")
            .addQueryParameter("client", "gtx")
            .addQueryParameter("sl", "auto")
            .addQueryParameter("tl", "vi")
            .addQueryParameter("dt", "t")
            .addQueryParameter("q", lines.joinToString("\n"))
            .build()
        val request = Request.Builder().url(url).header("User-Agent", Net.USER_AGENT).build()
        return runCatching {
            Net.client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    Log.w(TAG, "HTTP ${response.code}")
                    return null
                }
                val segments = JSONArray(response.body?.string().orEmpty()).optJSONArray(0) ?: return null
                val text = buildString {
                    for (i in 0 until segments.length()) append(segments.optJSONArray(i)?.optString(0).orEmpty())
                }
                val translated = text.split('\n')
                if (translated.size == lines.size) return translated
                if (lines.size == 1) return listOf(text.replace('\n', ' '))
                // Line structure lost: one request per line for this group.
                lines.map { line -> request(listOf(line))?.firstOrNull() ?: return null }
            }
        }.onFailure { Log.w(TAG, "translate failed", it) }.getOrNull()
    }
}
