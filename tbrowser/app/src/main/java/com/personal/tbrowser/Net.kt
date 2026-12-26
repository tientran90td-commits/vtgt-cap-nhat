package com.personal.tbrowser

import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

object Net {
    const val USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0"

    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        // With "Chống chặn web" on, the app's own requests use secure DNS too.
        .dns(object : Dns {
            override fun lookup(hostname: String) =
                if (Prefs.bypass) Bypass.dns.lookup(hostname) else Dns.SYSTEM.lookup(hostname)
        })
        .build()

    fun getText(url: String, userAgent: String = USER_AGENT): String {
        val request = Request.Builder().url(url).header("User-Agent", userAgent).build()
        return client.newCall(request).execute().use { r ->
            if (!r.isSuccessful) error("HTTP ${r.code}")
            r.body?.string() ?: error("empty body")
        }
    }
}

/** Texts are written in Vietnamese directly; kept so code shared with TTube compiles unchanged. */
object I18n {
    fun t(@Suppress("UNUSED_PARAMETER") key: String, text: String): String = text
}
