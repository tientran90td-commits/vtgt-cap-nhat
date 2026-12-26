package com.personal.tbrowser

import android.content.Context
import android.util.Log
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.util.concurrent.Executors

/**
 * Ad and tracker blocking, built into the APK by filters/build_filters.py:
 *  - hosts.txt: StevenBlack hosts + hostsVN + EasyList/ABPVN host rules. A request is blocked
 *    when its host, or a parent domain of it, is on the list.
 *  - cosmetic.txt: element-hiding rules, applied to each page as a style sheet.
 *  - network.txt: address rules of EasyList, EasyPrivacy, ABPVN and uBlock's lists that need
 *    more than a host name ("/ads/banner", "$script,third-party", "@@" exceptions).
 *  - scriptlets.txt: uBlock "+js(...)" rules per site, run by assets/scriptlets.js.
 */
object AdBlock {
    private const val TAG = "TBrowserAdBlock"

    @Volatile private var hosts: Set<String> = emptySet()
    @Volatile private var generic: List<String> = emptyList()
    @Volatile private var genericJson = "[]"
    @Volatile private var siteHide: Map<String, List<String>> = emptyMap()
    @Volatile private var siteKeep: Map<String, Set<String>> = emptyMap()
    private val scripts = object : LinkedHashMap<String, String>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?) = size > 48
    }
    private val io = Executors.newSingleThreadExecutor()

    val size: Int get() = hosts.size

    private const val TEMPLATE =
        "(function(g,s){if(window.__tbcos)return;window.__tbcos=1;var e=document.createElement('style');e.id='__tbcos';" +
            "(document.head||document.documentElement).appendChild(e);var sh=e.sheet;" +
            "function add(l){try{sh.insertRule(l.join(',')+'{display:none!important}',sh.cssRules.length);return 1}catch(x){return 0}}" +
            "function all(a){for(var i=0;i<a.length;i+=300){var c=a.slice(i,i+300);if(!add(c))for(var j=0;j<c.length;j++)add([c[j]])}}" +
            "all(s);all(g)})("

    fun init(context: Context) {
        val app = context.applicationContext
        io.execute {
            // Older versions refreshed a StevenBlack-only copy here; the bundled list is now fuller.
            File(app.filesDir, "hosts.txt").delete()
            hosts = runCatching { app.assets.open("hosts.txt").use { parseHosts(it) } }
                .onFailure { Log.w(TAG, "No block list", it) }.getOrDefault(emptySet())
            runCatching { app.assets.open("cosmetic.txt").use { parseCosmetic(it) } }
                .onFailure { Log.w(TAG, "No element hiding rules", it) }
            runCatching { app.assets.open("network.txt").use { Rules.load(it) } }
                .onFailure { Log.w(TAG, "No address rules", it) }
            runCatching { app.assets.open("scriptlets.txt").use { parseScriptlets(it) } }
                .onFailure { Log.w(TAG, "No scriptlet rules", it) }
            Log.i(TAG, "address rules: ${Rules.count}, scriptlet sites: ${scriptletRules.size}")
            Log.i(TAG, "loaded ${hosts.size} hosts, ${generic.size} generic rules, ${siteHide.size} sites")
        }
    }

    private fun parseHosts(input: java.io.InputStream): Set<String> {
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

    private fun parseCosmetic(input: java.io.InputStream) {
        val gen = ArrayList<String>(16_000)
        val hide = HashMap<String, MutableList<String>>()
        val keep = HashMap<String, MutableSet<String>>()
        input.bufferedReader().forEachLine { line ->
            if (line.startsWith("##")) { gen += line.substring(2); return@forEachLine }
            val exc = line.indexOf("#@#")
            val at = if (exc >= 0) exc else line.indexOf("##")
            if (at <= 0) return@forEachLine
            val selector = line.substring(at + if (exc >= 0) 3 else 2)
            for (domain in line.substring(0, at).split(',')) {
                if (exc >= 0) keep.getOrPut(domain) { HashSet() } += selector
                else hide.getOrPut(domain) { ArrayList() } += selector
            }
        }
        generic = gen
        genericJson = JSONArray(gen).toString()
        siteHide = hide
        siteKeep = keep
        synchronized(scripts) { scripts.clear() }
    }

    /** Script that hides ad elements on a page of this host (null when there is nothing to hide). */
    fun cosmeticScript(host: String?): String? {
        if (host.isNullOrEmpty()) return null
        synchronized(scripts) { scripts[host]?.let { return it } }
        val add = ArrayList<String>()
        val skip = HashSet<String>()
        var h = host.lowercase()
        while (true) {
            siteHide[h]?.let { add += it }
            siteKeep[h]?.let { skip += it }
            val dot = h.indexOf('.')
            if (dot < 0 || dot == h.lastIndexOf('.')) break
            h = h.substring(dot + 1)
        }
        val gen = when {
            "*" in skip -> "[]"
            skip.isEmpty() -> genericJson
            else -> JSONArray(generic.filter { it !in skip }).toString()
        }
        if (gen == "[]" && add.isEmpty()) return null
        val script = TEMPLATE + gen + "," + JSONArray(add.filter { it !in skip }).toString() + ")"
        synchronized(scripts) { scripts[host] = script }
        return script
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

    private val GIF = byteArrayOf(
        0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80.toByte(), 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x21, 0xF9.toByte(), 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2C, 0x00, 0x00, 0x00, 0x00,
        0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3B,
    )

    /**
     * What a blocked request gets instead: an empty file of the kind the page expects (a script
     * that does nothing, a blank pixel), so pages that check whether their ads loaded see no
     * error.
     */
    fun emptyFor(types: Int): WebResourceResponse {
        val (mime, bytes) = when {
            types == T_SCRIPT -> "application/javascript" to ByteArray(0)
            types == T_CSS -> "text/css" to ByteArray(0)
            types == T_IMAGE -> "image/gif" to GIF
            types == T_FRAME -> "text/html" to ByteArray(0)
            else -> "text/plain" to ByteArray(0)
        }
        return WebResourceResponse(mime, "utf-8", 200, "OK", mapOf("Access-Control-Allow-Origin" to "*"), ByteArrayInputStream(bytes))
    }

    // ---------------------------------------------------------------- request types

    const val T_SCRIPT = 1
    const val T_IMAGE = 2
    const val T_CSS = 4
    const val T_XHR = 8
    const val T_MEDIA = 16
    const val T_FONT = 32
    const val T_FRAME = 64
    const val T_OBJECT = 128
    const val T_PING = 256
    const val T_SOCKET = 512
    const val T_OTHER = 1024
    const val T_DOC = 2048
    private const val T_ANY = 4095

    private val TYPE_NAMES = mapOf(
        "script" to T_SCRIPT, "image" to T_IMAGE, "stylesheet" to T_CSS, "css" to T_CSS,
        "xmlhttprequest" to T_XHR, "xhr" to T_XHR, "media" to T_MEDIA, "font" to T_FONT,
        "subdocument" to T_FRAME, "frame" to T_FRAME, "object" to T_OBJECT, "ping" to T_PING,
        "websocket" to T_SOCKET, "other" to T_OTHER, "document" to T_DOC, "doc" to T_DOC, "all" to T_ANY,
    )

    /**
     * What a request may be, from its address and Accept header (WebView does not say): one
     * type when it is clear, several when not ("*" requests can be scripts, XHR, pings...).
     */
    fun typesOf(url: String, accept: String?, mainFrame: Boolean): Int {
        if (mainFrame) return T_DOC
        val a = accept.orEmpty()
        when {
            a.startsWith("text/css") -> return T_CSS
            a.startsWith("image/") -> return T_IMAGE
            a.startsWith("text/html") || a.contains("application/xhtml") -> return T_FRAME
        }
        val path = url.substringBefore('?').substringBefore('#').substringAfterLast('/').lowercase()
        val ext = path.substringAfterLast('.', "")
        return when (ext) {
            "js", "mjs" -> T_SCRIPT
            "css" -> T_CSS
            "png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "avif", "bmp" -> T_IMAGE
            "woff", "woff2", "ttf", "otf", "eot" -> T_FONT
            "mp4", "webm", "m3u8", "ts", "m4s", "mp3", "m4a", "aac", "ogg", "mpd" -> T_MEDIA
            "html", "htm" -> T_FRAME or T_XHR
            "json" -> T_XHR or T_OTHER
            else -> T_SCRIPT or T_XHR or T_PING or T_OTHER or T_MEDIA or T_IMAGE or T_FONT
        }
    }

    // ---------------------------------------------------------------- sites

    private val TWO_PART = setOf(
        "com.vn", "net.vn", "org.vn", "edu.vn", "gov.vn", "co.uk", "org.uk", "ac.uk", "com.au", "net.au",
        "co.jp", "ne.jp", "or.jp", "co.kr", "or.kr", "com.br", "com.cn", "net.cn", "com.tw", "com.hk",
        "co.in", "co.id", "com.sg", "com.my", "co.th", "com.tr", "com.mx", "com.ar", "co.nz", "co.za",
    )

    /** The site a host belongs to ("m.example.co.uk" → "example.co.uk"). */
    fun site(host: String): String {
        val h = host.lowercase().trimEnd('.')
        val parts = h.split('.')
        if (parts.size <= 2) return h
        val last2 = parts.takeLast(2).joinToString(".")
        return if (last2 in TWO_PART) parts.takeLast(3).joinToString(".") else last2
    }

    /** Keys a host is listed under: itself, its parents, and "name.*" forms. */
    private fun keysOf(host: String): List<String> {
        val out = ArrayList<String>(8)
        var h = host.lowercase()
        while (true) {
            out += h
            val parts = h.split('.')
            if (parts.size >= 2) out += parts.dropLast(1).joinToString(".") + ".*"
            if (parts.size >= 3) out += parts.dropLast(2).joinToString(".") + ".*"
            val dot = h.indexOf('.')
            if (dot < 0) break
            h = h.substring(dot + 1)
        }
        return out
    }

    private fun domainMatches(host: String, domain: String): Boolean {
        if (domain.endsWith(".*")) return keysOf(host).contains(domain)
        return host == domain || host.endsWith(".$domain")
    }

    // ---------------------------------------------------------------- address rules

    private class Rule(
        val pattern: String,
        val exception: Boolean,
        val important: Boolean,
        val types: Int,
        val party: Int, // 0 any, 1 first, 2 third
        val domains: Array<String>?,
        val notDomains: Array<String>?,
        val matchCase: Boolean,
    ) {
        @Volatile private var compiled: Regex? = null
        @Volatile private var bad = false

        fun test(url: String): Boolean {
            if (bad) return false
            val re = compiled ?: runCatching { toRegex(pattern, matchCase) }.getOrNull().also {
                if (it == null) bad = true else compiled = it
            } ?: return false
            return re.containsMatchIn(url)
        }

        fun applies(types: Int, thirdParty: Boolean, from: String): Boolean {
            if (this.types != 0 && this.types and types == 0) return false
            if (party == 1 && thirdParty || party == 2 && !thirdParty) return false
            if (notDomains != null && notDomains.any { domainMatches(from, it) }) return false
            if (domains != null && domains.none { domainMatches(from, it) }) return false
            return true
        }
    }

    private fun toRegex(pattern: String, matchCase: Boolean): Regex {
        val options = if (matchCase) emptySet() else setOf(RegexOption.IGNORE_CASE)
        if (pattern.length > 2 && pattern.startsWith("/") && pattern.endsWith("/")) {
            return Regex(pattern.substring(1, pattern.length - 1), options)
        }
        val sb = StringBuilder()
        var p = pattern
        when {
            p.startsWith("||") -> { sb.append("^[a-z][a-z0-9+.-]*://(?:[^/?#]*\\.)?"); p = p.substring(2) }
            p.startsWith("|") -> { sb.append("^"); p = p.substring(1) }
        }
        val end = p.endsWith("|")
        if (end) p = p.dropLast(1)
        for (c in p) when (c) {
            '*' -> sb.append(".*")
            '^' -> sb.append("(?:[^\\w.%-]|$)")
            else -> if (c.isLetterOrDigit()) sb.append(c) else sb.append('\\').append(c)
        }
        if (end) sb.append('$')
        return Regex(sb.toString(), options)
    }

    /** Address rules, found by a word of their pattern that the address must contain. */
    private object Rules {
        @Volatile var count = 0
        @Volatile private var block: Map<String, List<Rule>> = emptyMap()
        @Volatile private var allow: Map<String, List<Rule>> = emptyMap()
        @Volatile private var pages: List<Rule> = emptyList()
        private const val NONE = ""
        private val COMMON = setOf("http", "https", "www", "com", "net", "org", "html", "php", "js")

        fun load(input: java.io.InputStream) {
            val b = HashMap<String, MutableList<Rule>>()
            val a = HashMap<String, MutableList<Rule>>()
            val doc = ArrayList<Rule>()
            var n = 0
            input.bufferedReader().forEachLine { line ->
                val rule = parse(line) ?: return@forEachLine
                n++
                if (rule.exception && rule.types and T_DOC != 0 && rule.types != 0) {
                    doc += rule
                    return@forEachLine
                }
                (if (rule.exception) a else b).getOrPut(token(rule.pattern)) { ArrayList(2) } += rule
            }
            block = b
            allow = a
            pages = doc
            count = n
        }

        private fun parse(line: String): Rule? {
            if (line.isBlank()) return null
            var text = line
            val exception = text.startsWith("@@")
            if (exception) text = text.substring(2)
            var options = ""
            if (!(text.startsWith("/") && text.endsWith("/"))) {
                val at = text.lastIndexOf('$')
                if (at >= 0 && !(text.startsWith("/") && text.indexOf('/', 1) > at)) {
                    options = text.substring(at + 1)
                    text = text.substring(0, at)
                }
            }
            var types = 0
            var notTypes = 0
            var party = 0
            var important = false
            var matchCase = false
            var domains: ArrayList<String>? = null
            var notDomains: ArrayList<String>? = null
            if (options.isNotEmpty()) for (o in options.split(',')) {
                val neg = o.startsWith("~")
                val name = o.removePrefix("~")
                when {
                    name.startsWith("domain=") -> for (d in name.substring(7).split('|')) {
                        if (d.startsWith("~")) (notDomains ?: ArrayList<String>().also { notDomains = it }) += d.substring(1)
                        else if (d.isNotEmpty()) (domains ?: ArrayList<String>().also { domains = it }) += d
                    }
                    name == "third-party" || name == "3p" || name == "strict3p" -> party = if (neg) 1 else 2
                    name == "first-party" || name == "1p" || name == "strict1p" -> party = if (neg) 2 else 1
                    name == "important" -> important = true
                    name == "match-case" -> matchCase = true
                    name == "empty" || name == "mp4" -> {}
                    else -> {
                        val t = TYPE_NAMES[name] ?: continue
                        if (neg) notTypes = notTypes or t else types = types or t
                    }
                }
            }
            if (notTypes != 0) types = (if (types == 0) T_ANY else types) and notTypes.inv()
            if (types == T_ANY) types = 0
            if (text.isEmpty()) text = "*"
            return Rule(text, exception, important, types, party, domains?.toTypedArray(), notDomains?.toTypedArray(), matchCase)
        }

        /** The longest word of the pattern an address surely holds whole, or NONE. */
        private fun token(pattern: String): String {
            if (pattern.startsWith("/") && pattern.endsWith("/") && pattern.length > 2) return NONE
            val p = pattern.lowercase()
            var best = NONE
            var i = 0
            while (i < p.length) {
                if (!p[i].isLetterOrDigit()) { i++; continue }
                var j = i
                while (j < p.length && p[j].isLetterOrDigit()) j++
                val before = if (i == 0) null else p[i - 1]
                val after = if (j == p.length) null else p[j]
                // Cut by a wildcard, or at an open end, the address may hold more letters.
                val startOk = before != null && before != '*'
                val endOk = after != null && after != '*'
                val word = p.substring(i, j)
                if (startOk && endOk && word.length >= 2 && word !in COMMON && word.length > best.length) best = word
                i = j
            }
            return best
        }

        private val WORD = Regex("[a-z0-9]+")

        private fun find(map: Map<String, List<Rule>>, url: String, lower: String, types: Int, third: Boolean, from: String, important: Boolean?): Rule? {
            fun scan(list: List<Rule>?): Rule? {
                if (list == null) return null
                for (r in list) {
                    if (important != null && r.important != important) continue
                    if (r.applies(types, third, from) && r.test(url)) return r
                }
                return null
            }
            scan(map[NONE])?.let { return it }
            for (m in WORD.findAll(lower)) {
                if (m.value.length < 2) continue
                scan(map[m.value])?.let { return it }
            }
            return null
        }

        fun blocked(url: String, types: Int, third: Boolean, from: String): Boolean {
            val lower = url.lowercase()
            if (find(block, url, lower, types, third, from, true) != null) return true
            if (find(block, url, lower, types, third, from, false) == null) return false
            return find(allow, url, lower, types, third, from, null) == null
        }

        fun pageAllowed(url: String, host: String): Boolean = pages.any { it.applies(T_DOC, false, host) && it.test(url) }
    }

    /** Ads may run on this page: an "@@...$document" rule lets the site be. */
    fun pageAllowed(url: String?): Boolean {
        if (url.isNullOrEmpty() || !url.startsWith("http")) return false
        val host = android.net.Uri.parse(url).host ?: return false
        return Rules.pageAllowed(url, host.lowercase())
    }

    /**
     * Whether the address rules block this request. [from] is the site the request comes
     * from (the frame's page), for "third-party" and "domain=" rules.
     */
    fun blockedByRules(url: String, host: String, types: Int, from: String): Boolean {
        if (Rules.count == 0 || from.isEmpty()) return false
        val third = site(host) != site(from)
        return Rules.blocked(url, types, third, from.lowercase())
    }

    // ---------------------------------------------------------------- scriptlets

    @Volatile private var scriptletRules: Map<String, List<String>> = emptyMap()
    @Volatile private var scriptletKeep: Map<String, Set<String>> = emptyMap()
    private val pages = object : LinkedHashMap<String, String>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?) = size > 64
    }

    private fun parseScriptlets(input: java.io.InputStream) {
        val run = HashMap<String, MutableList<String>>()
        val keep = HashMap<String, MutableSet<String>>()
        input.bufferedReader().forEachLine { line ->
            val exc = line.indexOf("#@#")
            val at = if (exc >= 0) exc else line.indexOf("##")
            if (at <= 0) return@forEachLine
            val body = line.substring(at + if (exc >= 0) 3 else 2)
            for (domain in line.substring(0, at).split(',')) {
                if (exc >= 0) keep.getOrPut(domain) { HashSet() } += body
                else run.getOrPut(domain) { ArrayList(2) } += body
            }
        }
        scriptletRules = run
        scriptletKeep = keep
        synchronized(pages) { pages.clear() }
    }

    /**
     * What assets/scriptlets.js runs in a frame of [host]: JSON {c: selectors to hide, j: [[name,
     * args...]]}, or "" when nothing applies. [top]: the page itself (iframes get no generic
     * hiding: ad frames are blocked or hidden from the page).
     */
    fun pageData(host: String?, top: Boolean): String {
        if (host.isNullOrEmpty()) return ""
        val cacheKey = (if (top) "1" else "0") + host
        synchronized(pages) { pages[cacheKey]?.let { return it } }
        val keys = keysOf(host)
        val run = LinkedHashSet<String>()
        val keep = HashSet<String>()
        for (k in keys) {
            scriptletRules[k]?.let { run += it }
            scriptletKeep[k]?.let { keep += it }
        }
        val js = JSONArray()
        if ("" !in keep) for (body in run) {
            if (body in keep) continue
            val parts = body.split('\t')
            if (keep.contains(parts[0])) continue
            js.put(JSONArray(parts))
        }
        // Element hiding (as cosmeticScript, as data).
        val add = ArrayList<String>()
        val skip = HashSet<String>()
        var h = host.lowercase()
        while (true) {
            siteHide[h]?.let { add += it }
            siteKeep[h]?.let { skip += it }
            val dot = h.indexOf('.')
            if (dot < 0 || dot == h.lastIndexOf('.')) break
            h = h.substring(dot + 1)
        }
        val css = StringBuilder("[")
        var first = true
        fun put(list: List<String>) {
            for (sel in list) {
                if (sel in skip) continue
                if (!first) css.append(',')
                first = false
                css.append(JSONObject.quote(sel))
            }
        }
        put(add)
        if (top && "*" !in skip) put(generic)
        css.append(']')
        val out = if (js.length() == 0 && first) "" else "{\"j\":$js,\"c\":$css}"
        synchronized(pages) { pages[cacheKey] = out }
        return out
    }
}
