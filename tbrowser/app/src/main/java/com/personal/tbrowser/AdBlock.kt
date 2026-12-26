package com.personal.tbrowser

import android.content.Context
import android.util.Log
import android.webkit.WebResourceResponse
import org.json.JSONArray
import java.io.ByteArrayInputStream
import java.io.File
import java.util.concurrent.Executors

/**
 * Ad and tracker blocking, built into the APK by filters/build_filters.py:
 *  - hosts.txt: StevenBlack hosts + hostsVN + EasyList/ABPVN host rules. A request is blocked
 *    when its host, or a parent domain of it, is on the list.
 *  - cosmetic.txt: EasyList + ABPVN element-hiding rules, applied to each page as a style sheet.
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
}
