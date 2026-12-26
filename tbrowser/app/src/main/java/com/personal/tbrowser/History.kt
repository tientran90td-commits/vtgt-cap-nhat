package com.personal.tbrowser

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/** Browsing history of normal tabs (incognito tabs never write here). */
object History {
    data class Entry(val url: String, val title: String, val time: Long)

    private const val MAX = 1000
    private lateinit var file: File
    private val entries = ArrayList<Entry>()
    private val io = Executors.newSingleThreadExecutor()

    fun init(context: Context) {
        file = File(context.filesDir, "history.json")
        runCatching {
            val arr = JSONArray(file.readText())
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                entries += Entry(o.getString("u"), o.optString("t"), o.optLong("d"))
            }
        }
    }

    @Synchronized
    fun add(url: String, title: String?) {
        if (!url.startsWith("http")) return
        val first = entries.firstOrNull()
        if (first != null && first.url == url) {
            entries[0] = first.copy(title = title?.takeIf { it.isNotBlank() } ?: first.title)
        } else {
            entries.add(0, Entry(url, title.orEmpty(), System.currentTimeMillis()))
            while (entries.size > MAX) entries.removeAt(entries.size - 1)
        }
        save()
    }

    @Synchronized
    fun list(): List<Entry> = entries.toList()

    @Synchronized
    fun clear() {
        entries.clear()
        save()
    }

    private fun save() {
        val snapshot = entries.toList()
        io.execute {
            val arr = JSONArray()
            snapshot.forEach { arr.put(JSONObject().put("u", it.url).put("t", it.title).put("d", it.time)) }
            runCatching { file.writeText(arr.toString()) }
        }
    }
}
