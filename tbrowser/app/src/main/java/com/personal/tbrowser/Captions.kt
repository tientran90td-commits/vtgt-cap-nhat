package com.personal.tbrowser

import android.util.Log
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

data class Cue(val startMs: Long, val endMs: Long, val text: String)

/**
 * Speech for the dubbing: YouTube caption tracks (fetched like TTube does, from the player
 * response of mobile clients whose caption URLs download without a PO token), WebVTT
 * parsing, and re-cutting roll-up captions into spoken sentences.
 */
object Captions {
    private const val TAG = "TBrowserCaptions"

    data class Track(val language: String, val url: String, val auto: Boolean)

    private data class Client(
        val name: String, val id: String, val version: String, val userAgent: String,
        val osName: String, val osVersion: String, val make: String, val model: String, val platform: String,
    )

    private val clients = listOf(
        Client(
            "ANDROID_VR", "28", "1.65.10",
            "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
            "Android", "12L", "Oculus", "Quest 3", "MOBILE",
        ),
        Client(
            "IOS", "5", "21.10.3",
            "com.google.ios.youtube/21.10.3 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)",
            "iPhone", "18.1.0.22B83", "Apple", "iPhone16,2", "MOBILE",
        ),
    )

    /** YouTube video id from a page URL, or null. */
    fun youtubeId(pageUrl: String?): String? {
        val url = pageUrl ?: return null
        val host = url.toHttpUrlOrNull()?.host ?: return null
        if (!host.endsWith("youtube.com") && host != "youtu.be" && !host.endsWith("youtube-nocookie.com")) return null
        Regex("""[?&]v=([A-Za-z0-9_-]{11})""").find(url)?.let { return it.groupValues[1] }
        Regex("""/(?:shorts|embed|live)/([A-Za-z0-9_-]{11})""").find(url)?.let { return it.groupValues[1] }
        if (host == "youtu.be") Regex("""youtu\.be/([A-Za-z0-9_-]{11})""").find(url)?.let { return it.groupValues[1] }
        return null
    }

    fun youtubeTracks(videoId: String): List<Track> {
        for (client in clients) {
            val response = runCatching { player(videoId, client) }
                .onFailure { Log.w(TAG, "${client.name} player failed", it) }.getOrNull() ?: continue
            val tracks = response.optJSONObject("captions")
                ?.optJSONObject("playerCaptionsTracklistRenderer")
                ?.optJSONArray("captionTracks") ?: continue
            val list = ArrayList<Track>()
            for (i in 0 until tracks.length()) {
                val o = tracks.optJSONObject(i) ?: continue
                val base = o.optString("baseUrl").toHttpUrlOrNull() ?: continue
                val lang = o.optString("languageCode")
                if (lang.isBlank()) continue
                val vtt = base.newBuilder().setQueryParameter("fmt", "vtt").build().toString()
                list += Track(lang, vtt, o.optString("kind") == "asr")
            }
            if (list.isNotEmpty()) return list
        }
        return emptyList()
    }

    /** A downloadable YouTube stream; [userAgent] must be sent with the request. */
    data class Stream(val label: String, val url: String, val mime: String, val userAgent: String, val audioOnly: Boolean)

    /**
     * Direct streams of a YouTube video from the mobile clients' player response: the
     * video+audio format(s) and the audio-only ones (for downloads and for the speech model).
     */
    fun youtubeStreams(videoId: String): List<Stream> {
        for (client in clients) {
            val streaming = runCatching { player(videoId, client) }.getOrNull()?.optJSONObject("streamingData") ?: continue
            val list = ArrayList<Stream>()
            streaming.optJSONArray("formats")?.let { formats ->
                for (i in 0 until formats.length()) {
                    val f = formats.optJSONObject(i) ?: continue
                    val url = f.optString("url").takeIf { it.startsWith("http") } ?: continue
                    val mime = f.optString("mimeType").substringBefore(';')
                    list += Stream("Video ${f.optString("qualityLabel", "")} (có tiếng)".replace("  ", " "), url, mime, client.userAgent, false)
                }
            }
            streaming.optJSONArray("adaptiveFormats")?.let { formats ->
                for (i in 0 until formats.length()) {
                    val f = formats.optJSONObject(i) ?: continue
                    val mime = f.optString("mimeType").substringBefore(';')
                    if (!mime.startsWith("audio/")) continue
                    val url = f.optString("url").takeIf { it.startsWith("http") } ?: continue
                    val kbps = f.optInt("bitrate") / 1000
                    val kind = if (mime == "audio/mp4") "m4a" else "webm"
                    list += Stream("Chỉ âm thanh $kind · ${kbps}kbps", url, mime, client.userAgent, true)
                }
            }
            if (list.isNotEmpty()) return list.sortedWith(compareBy<Stream> { it.audioOnly }.thenBy { it.mime != "audio/mp4" })
        }
        return emptyList()
    }

    private fun player(videoId: String, c: Client): JSONObject {
        val client = JSONObject()
            .put("clientName", c.name).put("clientVersion", c.version).put("clientScreen", "WATCH")
            .put("platform", c.platform).put("deviceMake", c.make).put("deviceModel", c.model)
            .put("osName", c.osName).put("osVersion", c.osVersion).put("hl", "en").put("gl", "US")
        val body = JSONObject()
            .put("context", JSONObject().put("client", client))
            .put("videoId", videoId).put("contentCheckOk", true).put("racyCheckOk", true)
        val request = Request.Builder()
            .url("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .header("User-Agent", c.userAgent)
            .header("X-Goog-Api-Format-Version", "2")
            .header("X-YouTube-Client-Name", c.id)
            .header("X-YouTube-Client-Version", c.version)
            .build()
        Net.client.newCall(request).execute().use { r ->
            check(r.isSuccessful) { "HTTP ${r.code}" }
            return JSONObject(r.body!!.string())
        }
    }

    fun fetchVtt(url: String): List<Cue> =
        runCatching { parseVtt(Net.getText(url)) }.onFailure { Log.w(TAG, "caption fetch failed", it) }.getOrDefault(emptyList())

    private val timeLine = Regex("""((?:\d+:)?\d{1,2}:\d{2}[.,]\d{3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{3})""")

    fun parseVtt(text: String): List<Cue> {
        val cues = ArrayList<Cue>()
        val lines = text.replace("\r", "").split('\n')
        var i = 0
        while (i < lines.size) {
            val m = timeLine.find(lines[i])
            if (m == null) { i++; continue }
            val start = time(m.groupValues[1])
            val end = time(m.groupValues[2])
            i++
            val body = StringBuilder()
            while (i < lines.size && lines[i].isNotBlank()) {
                if (body.isNotEmpty()) body.append('\n')
                body.append(lines[i].replace(Regex("<[^>]+>"), "").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ").trim())
                i++
            }
            if (body.isNotBlank()) cues += Cue(start, end, body.toString())
        }
        return cues
    }

    private fun time(s: String): Long {
        val parts = s.replace(',', '.').split(':')
        var ms = 0.0
        for (p in parts) ms = ms * 60 + p.toDouble()
        return (ms * 1000).toLong()
    }

    /**
     * Turn caption cues into spoken sentences (from TTube). YouTube's auto captions roll up,
     * so repeated lines are dropped, each cue's words are spread over its time span, and the
     * words are re-cut at sentence ends (or every ~7 s when there is no punctuation).
     */
    fun sentences(raw: List<Cue>): List<Cue> {
        val recent = ArrayDeque<String>()
        class Word(val start: Long, val end: Long, val text: String)
        val words = ArrayList<Word>()
        for (cue in raw.sortedBy { it.startMs }) {
            if (cue.endMs - cue.startMs < 60) continue
            val lines = cue.text.lines().map { it.replace(Regex("\\[[^\\]]*\\]"), "").trim() }.filter { it.isNotEmpty() }
            val newLines = lines.filter { it !in recent }
            newLines.forEach {
                recent.addLast(it)
                if (recent.size > 4) recent.removeFirst()
            }
            val tokens = newLines.joinToString(" ").split(Regex("\\s+")).filter { it.isNotBlank() }
            if (tokens.none { token -> token.any { it.isLetterOrDigit() } }) continue
            val span = cue.endMs - cue.startMs
            tokens.forEachIndexed { i, token ->
                words += Word(cue.startMs + span * i / tokens.size, cue.startMs + span * (i + 1) / tokens.size, token)
            }
        }
        val out = ArrayList<Cue>()
        var current = ArrayList<Word>()
        fun close() {
            if (current.isEmpty()) return
            val text = current.joinToString(" ") { it.text }
            if (text.any { it.isLetterOrDigit() }) out += Cue(current.first().start, current.last().end, text)
            current = ArrayList()
        }
        for (word in words) {
            if (current.isNotEmpty() && word.start - current.last().end > 1_200) close()
            current.add(word)
            val duration = current.last().end - current.first().start
            if ((word.text.last() in ".?!…。？！" && duration >= 1_200) || duration > 7_000) close()
        }
        close()
        return out
    }
}
