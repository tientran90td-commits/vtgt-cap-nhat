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
        // With "Chống chặn web" on, through the same local proxy as the pages (secure DNS and
        // the split first packet), so blocked video servers can be read too.
        .proxySelector(object : java.net.ProxySelector() {
            override fun select(uri: java.net.URI?): List<java.net.Proxy> {
                val port = Bypass.port
                return if (Prefs.bypass && port > 0) listOf(java.net.Proxy(java.net.Proxy.Type.HTTP, java.net.InetSocketAddress("127.0.0.1", port)))
                else listOf(java.net.Proxy.NO_PROXY)
            }
            override fun connectFailed(uri: java.net.URI?, sa: java.net.SocketAddress?, ioe: java.io.IOException?) {}
        })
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
