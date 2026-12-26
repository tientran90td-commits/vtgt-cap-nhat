package com.personal.tbrowser

import android.util.Log
import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.dnsoverhttps.DnsOverHttps
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit

/**
 * "Chống chặn web": a small proxy inside the app that all WebView traffic goes through.
 *
 * Many network blocks work in two ways, and this undoes both on the phone itself:
 *  - DNS: the provider's DNS answers blocked names with a wrong address. Names are resolved
 *    here with DNS-over-HTTPS (Cloudflare, then Google, then the system resolver).
 *  - SNI filtering: equipment reads the site name in the first TLS packet and resets the
 *    connection (ERR_CONNECTION_RESET). The TLS ClientHello is split into two TLS records,
 *    cut in the middle of the site name, and sent as separate TCP packets, which such filters
 *    cannot read. Plain HTTP requests are split inside the Host header the same way.
 *
 * It is not a VPN: the address you connect to is still visible, so blocks by IP address remain.
 */
object Bypass {
    private const val TAG = "TBrowserBypass"

    @Volatile var port = 0
        private set
    private var server: ServerSocket? = null
    private val pool = Executors.newCachedThreadPool()

    // ---------------------------------------------------------------- DNS over HTTPS

    private val bootstrap = OkHttpClient.Builder()
        .connectTimeout(3, TimeUnit.SECONDS)
        .readTimeout(3, TimeUnit.SECONDS)
        .build()

    /**
     * Big services that are never blocked go straight through with the provider's DNS: it is
     * cached on the phone and points at servers in Vietnam (DoH answers often point abroad,
     * which makes videos start slowly).
     */
    private val DIRECT = setOf(
        "youtube.com", "googlevideo.com", "ytimg.com", "ggpht.com", "youtu.be", "youtube-nocookie.com",
        "google.com", "google.com.vn", "gstatic.com", "googleapis.com", "googleusercontent.com", "gvt1.com", "gvt2.com",
        "googlesyndication.com", "doubleclick.net", "facebook.com", "fbcdn.net", "messenger.com", "instagram.com",
        "cdninstagram.com", "tiktok.com", "tiktokcdn.com", "tiktokv.com", "tiktokcdn-us.com", "byteoversea.com",
        "ibytedtos.com", "zalo.me", "zaloapp.com", "zadn.vn", "microsoft.com", "live.com", "bing.com", "msn.com",
        "apple.com", "icloud.com", "github.com", "githubusercontent.com", "shopee.vn", "susercontent.com",
        "lazada.vn", "netflix.com", "nflxvideo.net", "spotify.com", "scdn.co", "x.com", "twimg.com", "twitter.com",
        "discord.com", "discordapp.com", "discordapp.net", "cloudflare.com", "akamaihd.net", "akamaized.net",
    )

    fun isDirect(host: String): Boolean {
        var h = host.lowercase()
        while (true) {
            if (h in DIRECT) return true
            val dot = h.indexOf('.')
            if (dot < 0) return false
            h = h.substring(dot + 1)
        }
    }

    private val resolvers: List<Dns> = listOf(
        doh("https://cloudflare-dns.com/dns-query", "1.1.1.1", "1.0.0.1", "2606:4700:4700::1111"),
        doh("https://dns.google/dns-query", "8.8.8.8", "8.8.4.4", "2001:4860:4860::8888"),
    )

    private fun doh(url: String, vararg ips: String): Dns = DnsOverHttps.Builder()
        .client(bootstrap)
        .url(url.toHttpUrl())
        .bootstrapDnsHosts(ips.map { InetAddress.getByName(it) })
        .includeIPv6(false)
        .build()

    private class Cached(val at: Long, val addresses: List<InetAddress>)
    private val cache = ConcurrentHashMap<String, Cached>()

    private val inFlight = ConcurrentHashMap<String, Future<List<InetAddress>>>()

    /**
     * Resolve with DNS-over-HTTPS: Cloudflare and Google are asked at once and the first answer
     * wins (2.5 s at most), then the system resolver. Answers are kept for 30 minutes and
     * simultaneous lookups of one name share a single query.
     */
    val dns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            if (hostname.all { it.isDigit() || it == '.' } || hostname.contains(':')) return listOf(InetAddress.getByName(hostname))
            if (isDirect(hostname)) return Dns.SYSTEM.lookup(hostname)
            cache[hostname]?.takeIf { System.currentTimeMillis() - it.at < 30 * 60_000 }?.let { return it.addresses }
            val future = inFlight.computeIfAbsent(hostname) { name -> pool.submit<List<InetAddress>> { resolveNow(name) } }
            return try {
                future.get(8, TimeUnit.SECONDS)
            } catch (e: Exception) {
                Dns.SYSTEM.lookup(hostname)
            } finally {
                inFlight.remove(hostname, future)
            }
        }
    }

    private fun resolveNow(hostname: String): List<InetAddress> {
        val race = ExecutorCompletionService<List<InetAddress>?>(pool)
        val jobs = resolvers.map { r -> race.submit { runCatching { r.lookup(hostname) }.getOrNull() } }
        val deadline = System.currentTimeMillis() + 2_500
        try {
            repeat(jobs.size) {
                val left = deadline - System.currentTimeMillis()
                if (left <= 0) return@repeat
                val found = race.poll(left, TimeUnit.MILLISECONDS)?.get() ?: return@repeat
                if (found.isNotEmpty()) {
                    cache[hostname] = Cached(System.currentTimeMillis(), found)
                    return found
                }
            }
        } finally {
            jobs.forEach { it.cancel(true) }
        }
        return Dns.SYSTEM.lookup(hostname)
    }

    // ---------------------------------------------------------------- proxy

    /** Start the proxy (once) and return its port on 127.0.0.1. */
    @Synchronized
    fun start(): Int {
        if (server != null) return port
        val s = ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"))
        server = s
        port = s.localPort
        Thread({
            while (!s.isClosed) {
                val client = runCatching { s.accept() }.getOrNull() ?: continue
                pool.execute { handle(client) }
            }
        }, "bypass-accept").apply { isDaemon = true }.start()
        Log.i(TAG, "proxy on 127.0.0.1:$port")
        return port
    }

    private fun handle(client: Socket) {
        var upstream: Socket? = null
        try {
            client.tcpNoDelay = true
            client.soTimeout = 30_000
            val input = client.getInputStream()
            val head = readHead(input) ?: return
            val text = String(head, Charsets.ISO_8859_1)
            val firstLine = text.substringBefore("\r\n")
            val parts = firstLine.split(' ')
            if (parts.size < 3) return
            val method = parts[0]
            val target = parts[1]

            if (method.equals("CONNECT", true)) {
                val host = target.substringBeforeLast(':').trim('[', ']')
                val port = target.substringAfterLast(':').toIntOrNull() ?: 443
                val direct = isDirect(host)
                upstream = connect(host, port)
                client.getOutputStream().apply {
                    write("HTTP/1.1 200 Connection Established\r\n\r\n".toByteArray())
                    flush()
                }
                client.soTimeout = 0
                // First packet from the browser: the TLS ClientHello.
                val buf = ByteArray(16 * 1024)
                val n = input.read(buf)
                if (n <= 0) return
                if (direct) upstream.getOutputStream().apply { write(buf, 0, n); flush() }
                else writeSplitHello(upstream.getOutputStream(), buf.copyOf(n), host)
                pipe(client, upstream)
            } else {
                // Plain HTTP through a proxy: "GET http://host/path HTTP/1.1".
                val url = runCatching { java.net.URI(target) }.getOrNull() ?: return
                val host = url.host ?: return
                val port = if (url.port > 0) url.port else 80
                val path = (url.rawPath?.ifEmpty { "/" } ?: "/") + (url.rawQuery?.let { "?$it" } ?: "")
                val headers = text.substringAfter("\r\n").split("\r\n")
                    .filter { it.isNotEmpty() && !it.startsWith("Proxy-", true) && !it.startsWith("Connection:", true) }
                val request = "$method $path ${parts[2]}\r\n" + headers.joinToString("\r\n") + "\r\nConnection: close\r\n\r\n"
                upstream = connect(host, port)
                val out = upstream.getOutputStream()
                val bytes = request.toByteArray(Charsets.ISO_8859_1)
                val cut = request.indexOf("Host:", ignoreCase = true).let { if (it < 0) 2 else it + 2 }
                out.write(bytes, 0, cut)
                out.flush()
                Thread.sleep(5)
                out.write(bytes, cut, bytes.size - cut)
                out.flush()
                client.soTimeout = 0
                pipe(client, upstream)
            }
        } catch (e: Exception) {
            Log.d(TAG, "connection ended: ${e.javaClass.simpleName}")
        } finally {
            runCatching { upstream?.close() }
            runCatching { client.close() }
        }
    }

    private fun readHead(input: InputStream): ByteArray? {
        val out = java.io.ByteArrayOutputStream()
        var matched = 0
        while (out.size() < 32 * 1024) {
            val b = input.read()
            if (b < 0) return null
            out.write(b)
            matched = when {
                b == '\r'.code && (matched == 0 || matched == 2) -> matched + 1
                b == '\n'.code && (matched == 1 || matched == 3) -> matched + 1
                else -> 0
            }
            if (matched == 4) return out.toByteArray()
        }
        return null
    }

    private fun connect(host: String, port: Int): Socket {
        var last: Exception? = null
        // IPv4 first: a missing IPv6 route can otherwise stall each connection.
        for (address in dns.lookup(host).sortedBy { if (it is java.net.Inet4Address) 0 else 1 }.take(4)) {
            val s = Socket()
            try {
                s.tcpNoDelay = true
                s.connect(InetSocketAddress(address, port), 8_000)
                return s
            } catch (e: Exception) {
                last = e
                runCatching { s.close() }
            }
        }
        throw last ?: java.io.IOException("no address for $host")
    }

    /**
     * Send the ClientHello as two TLS records cut inside the server name, each in its own TCP
     * packet. Servers reassemble handshake messages across records (allowed by the TLS spec).
     */
    private fun writeSplitHello(out: OutputStream, data: ByteArray, host: String) {
        val isHandshake = data.size > 5 && data[0] == 0x16.toByte()
        val recordLen = if (isHandshake) ((data[3].toInt() and 0xff) shl 8) or (data[4].toInt() and 0xff) else 0
        if (!isHandshake || recordLen + 5 > data.size || recordLen < 8) {
            out.write(data)
            out.flush()
            return
        }
        val payload = data.copyOfRange(5, 5 + recordLen)
        val name = host.toByteArray(Charsets.US_ASCII)
        val at = indexOf(payload, name)
        val cut = (if (at >= 0) at + name.size / 2 else payload.size / 2).coerceIn(1, payload.size - 1)
        fun record(from: Int, to: Int): ByteArray {
            val len = to - from
            return byteArrayOf(0x16, data[1], data[2], (len shr 8).toByte(), len.toByte()) + payload.copyOfRange(from, to)
        }
        val first = record(0, cut)
        // The first record itself goes out in two TCP packets as well.
        out.write(first, 0, 3)
        out.flush()
        Thread.sleep(3)
        out.write(first, 3, first.size - 3)
        out.flush()
        Thread.sleep(3)
        out.write(record(cut, payload.size))
        if (data.size > 5 + recordLen) out.write(data, 5 + recordLen, data.size - 5 - recordLen)
        out.flush()
    }

    private fun indexOf(hay: ByteArray, needle: ByteArray): Int {
        if (needle.isEmpty()) return -1
        outer@ for (i in 0..hay.size - needle.size) {
            for (j in needle.indices) if (hay[i + j] != needle[j]) continue@outer
            return i
        }
        return -1
    }

    /** Copy both directions until either side closes. */
    private fun pipe(a: Socket, b: Socket) {
        val back = pool.submit {
            runCatching { copy(b.getInputStream(), a.getOutputStream()) }
            runCatching { a.shutdownOutput() }
        }
        runCatching { copy(a.getInputStream(), b.getOutputStream()) }
        runCatching { b.shutdownOutput() }
        runCatching { back.get(120, TimeUnit.SECONDS) }
    }

    private fun copy(input: InputStream, out: OutputStream) {
        val buf = ByteArray(32 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) return
            out.write(buf, 0, n)
            out.flush()
        }
    }
}
