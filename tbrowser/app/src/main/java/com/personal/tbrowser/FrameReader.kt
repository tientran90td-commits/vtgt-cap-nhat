package com.personal.tbrowser

import android.graphics.Rect
import android.graphics.RectF
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.util.Log
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import okhttp3.Response
import java.io.File
import java.io.InputStream

/**
 * Reads the subtitles drawn into a video ahead of playback: the video is decoded on its own
 * (file or HLS link), a frame every [STEP_MS] is read with [ScreenText], and readings that stay
 * the same become timed lines ([Line]) with where they are in the picture.
 */
class FrameReader(private val onLine: (Line) -> Unit) {
    /** A subtitle line in the video, in the spoken language; [box] is a fraction of the picture. */
    class Line(val startMs: Long, val endMs: Long, val text: String, val box: RectF, val lines: Int)

    private val reader = ScreenText(null)

    /** Media time up to which the video has been read. */
    @Volatile var readUntil = -1L
        private set

    /** Start of the line still on screen at [readUntil] (not handed over yet), or null. */
    val openSince: Long? get() = if (open) start - STEP_MS / 2 else null

    /** One way the followed line was read, and how often. */
    private class Reading(val text: String, val norm: String, var count: Int, val box: RectF, val lines: Int)

    // The line being followed across frames: every reading of it, the best is kept at the end.
    @Volatile private var open = false
    private val readings = ArrayList<Reading>()
    private var start = 0L
    private var last = 0L
    private var seen = 0
    private var misses = 0

    private fun sample(at: Long, line: ScreenText.Line?, frame: Rect) {
        readUntil = at
        val read = line?.text?.let(::clean)
        val n = read?.let(::normalized).orEmpty()
        if (read == null || n.length < 2) {
            // One frame without text (a fade, a blur) does not end the line.
            if (open && ++misses >= 2) close()
            return
        }
        if (open && readings.any { related(n, it.norm) }) {
            misses = 0
            last = at
            seen++
            val same = readings.firstOrNull { it.norm == n }
            if (same != null) same.count++ else readings += Reading(read, n, 1, boxOf(line!!, frame), line.lines)
            return
        }
        close()
        open = true
        readings += Reading(read, n, 1, boxOf(line!!, frame), line.lines)
        start = at
        last = at
        seen = 1
        misses = 0
    }

    private fun boxOf(line: ScreenText.Line, frame: Rect): RectF {
        val w = frame.width().toFloat().coerceAtLeast(1f)
        val h = frame.height().toFloat().coerceAtLeast(1f)
        return RectF((line.box.left - frame.left) / w, (line.box.top - frame.top) / h, (line.box.right - frame.left) / w, (line.box.bottom - frame.top) / h)
    }

    /**
     * The followed line ended: hand it over if it was read more than once (not a blur). Of its
     * readings, the most complete one read more than once wins (a missed second line or a
     * misread letter only shows in a few frames).
     */
    fun close() {
        if (!open) return
        open = false
        if (seen >= 2 && readings.isNotEmpty()) {
            val top = readings.maxOf { it.count }
            val trusted = readings.filter { it.count >= maxOf(2, top / 3) }.ifEmpty { readings }
            val longest = trusted.maxOf { it.norm.length }
            val best = trusted.filter { it.norm.length >= longest * 0.9 }.maxWith(compareBy<Reading>({ it.count }, { it.norm.length }))
            // Cover every way the line showed (one line or two).
            val box = RectF(best.box)
            trusted.forEach { box.union(it.box) }
            onLine(Line(start - STEP_MS / 2, last + STEP_MS / 2, best.text, box, trusted.maxOf { it.lines }))
        }
        readings.clear()
        seen = 0
        misses = 0
    }

    fun release() = reader.close()

    // ------------------------------------------------------------------ decoding

    /**
     * Read from [fromMs] until the end, or until [keepGoing] (given the media time reached)
     * says stop. Throws when the video cannot be read at all.
     */
    fun scan(url: String, hls: Boolean, headers: Map<String, String>, fromMs: Long, keepGoing: (Long) -> Boolean) {
        nextSample = fromMs
        if (hls) scanHls(url, headers, fromMs, keepGoing) else {
            val extractor = MediaExtractor()
            val source = HttpSource(url, headers)
            try {
                extractor.setDataSource(source)
                decode(extractor, fromMs, null, keepGoing)
            } finally {
                extractor.release()
                source.close()
            }
        }
        close()
    }

    private var nextSample = 0L

    /**
     * Decode the video track; every [STEP_MS] of media time, read the lower half of the frame.
     * [rebaseTo]: the first frame's time on the video's timeline (HLS segments carry their own).
     */
    private fun decode(extractor: MediaExtractor, fromMs: Long, rebaseTo: Long?, keepGoing: (Long) -> Boolean) {
        val track = (0 until extractor.trackCount).firstOrNull {
            extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
        } ?: error("no video track")
        extractor.selectTrack(track)
        val format = extractor.getTrackFormat(track)
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
        if (fromMs > 0) extractor.seekTo(fromMs * 1000, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
        val offsetMs = if (rebaseTo != null) rebaseTo - extractor.sampleTime.coerceAtLeast(0) / 1000 else 0L
        val codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
        try {
            codec.configure(format, null, null, 0)
            codec.start()
            val info = MediaCodec.BufferInfo()
            var inputDone = false
            while (true) {
                if (!inputDone) {
                    val i = codec.dequeueInputBuffer(10_000)
                    if (i >= 0) {
                        val n = extractor.readSampleData(codec.getInputBuffer(i)!!, 0)
                        if (n < 0) {
                            codec.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputDone = true
                        } else {
                            codec.queueInputBuffer(i, 0, n, extractor.sampleTime, 0)
                            extractor.advance()
                        }
                    }
                }
                val o = codec.dequeueOutputBuffer(info, 10_000)
                if (o < 0) continue
                val at = info.presentationTimeUs / 1000 + offsetMs
                val end = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                if (info.size > 0 && at >= nextSample) {
                    nextSample = at + STEP_MS
                    val frame = copyLowerHalf(codec, o)
                    codec.releaseOutputBuffer(o, false)
                    if (frame != null) {
                        val line = runCatching { reader.readFrame(frame.nv21, frame.width, frame.height, frame.area, frame.whole) }
                            .onFailure { Log.w(TAG, "reading a frame failed", it) }
                            .getOrNull()
                        sample(at, line, frame.whole)
                    }
                } else {
                    codec.releaseOutputBuffer(o, false)
                }
                if (end || !keepGoing(at)) break
            }
        } finally {
            runCatching { codec.stop() }
            codec.release()
        }
    }

    private class Frame(val nv21: ByteArray, val width: Int, val height: Int, val area: Rect, val whole: Rect)

    /** The lower half of a decoded frame, brightness only (enough for reading letters). */
    private fun copyLowerHalf(codec: MediaCodec, index: Int): Frame? {
        val image = runCatching { codec.getOutputImage(index) }.getOrNull() ?: return null
        image.use { img ->
            val crop = Rect(img.cropRect)
            val top = (crop.top + crop.height() / 2) and 1.inv()
            val w = crop.width() and 1.inv()
            val h = (crop.bottom - top) and 1.inv()
            if (w < 64 || h < 32) return null
            val plane = img.planes[0]
            val buffer = plane.buffer
            val rowStride = plane.rowStride
            val pixelStride = plane.pixelStride
            val out = ByteArray(w * h * 3 / 2)
            for (r in 0 until h) {
                val base = (top + r) * rowStride + crop.left * pixelStride
                if (pixelStride == 1) {
                    buffer.position(base)
                    buffer.get(out, r * w, w)
                } else {
                    for (c in 0 until w) out[r * w + c] = buffer.get(base + c * pixelStride)
                }
            }
            java.util.Arrays.fill(out, w * h, out.size, 128.toByte())
            return Frame(out, w, h, Rect(crop.left, top, crop.left + w, top + h), crop)
        }
    }

    /**
     * The video file over TBrowser's own connection (secure DNS, "Chống chặn web", the page's
     * cookies), read in ranges as the decoder asks.
     */
    private class HttpSource(private val url: String, private val headers: Map<String, String>) : android.media.MediaDataSource() {
        private var response: Response? = null
        private var stream: InputStream? = null
        private var at = -1L
        private var size = -1L

        private fun open(position: Long) {
            closeStream()
            val request = Request.Builder().url(url)
                .apply { headers.forEach { (k, v) -> header(k, v) } }
                .header("Range", "bytes=$position-")
                .build()
            val r = Net.client.newCall(request).execute()
            if (r.code != 206 && !(r.code == 200 && position == 0L)) {
                r.close()
                throw java.io.IOException("HTTP ${r.code}")
            }
            if (size < 0) {
                size = r.header("Content-Range")?.substringAfterLast('/')?.toLongOrNull()
                    ?: r.body?.contentLength()?.takeIf { it >= 0 && r.code == 200 } ?: -1L
            }
            response = r
            stream = r.body!!.byteStream()
            at = position
        }

        @Synchronized
        override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
            if (size == 0) return 0
            if (this.size in 0..position) return -1
            // Close ahead: read on rather than ask again.
            if (stream == null || position < at || position > at + 512 * 1024) open(position)
            while (at < position) {
                val skipped = stream!!.skip(position - at)
                if (skipped <= 0) {
                    open(position)
                    break
                }
                at += skipped
            }
            var n = stream!!.read(buffer, offset, size)
            if (n < 0) {
                if (this.size < 0 || position < this.size) {
                    open(position)
                    n = stream!!.read(buffer, offset, size)
                }
                if (n < 0) return -1
            }
            at += n
            return n
        }

        @Synchronized
        override fun getSize(): Long {
            if (size < 0 && stream == null) runCatching { open(0) }
            return size
        }

        private fun closeStream() {
            runCatching { response?.close() }
            response = null
            stream = null
        }

        @Synchronized
        override fun close() = closeStream()
    }

    // ------------------------------------------------------------------ HLS

    private class Segment(val url: String, val startMs: Long)

    private fun scanHls(url: String, headers: Map<String, String>, fromMs: Long, keepGoing: (Long) -> Boolean) {
        var playlistUrl = url
        var text = get(playlistUrl, headers)
        if (text.contains("#EXT-X-STREAM-INF")) {
            // A stream around 720p: letters big enough, not more to download than needed.
            val lines = text.lines()
            val variants = lines.indices.filter { lines[it].startsWith("#EXT-X-STREAM-INF") }.mapNotNull { i ->
                val uri = lines.drop(i + 1).firstOrNull { it.isNotBlank() && !it.startsWith("#") } ?: return@mapNotNull null
                val height = Regex("""RESOLUTION=\d+x(\d+)""").find(lines[i])?.groupValues?.get(1)?.toIntOrNull()
                val bandwidth = Regex("""BANDWIDTH=(\d+)""").find(lines[i])?.groupValues?.get(1)?.toLongOrNull() ?: Long.MAX_VALUE
                Triple(uri.trim(), height, bandwidth)
            }
            val pick = variants.filter { (it.second ?: 0) in 400..720 }.minByOrNull { kotlin.math.abs((it.second ?: 0) - 600) }
                ?: variants.minByOrNull { it.third }
                ?: error("no stream in the playlist")
            playlistUrl = resolve(playlistUrl, pick.first)
            text = get(playlistUrl, headers)
        }
        if (Regex("""#EXT-X-KEY:METHOD=(?!NONE)""").containsMatchIn(text)) error("encrypted stream")
        val init = Regex("""#EXT-X-MAP:URI="([^"]+)"""").find(text)?.groupValues?.get(1)?.let { getBytes(resolve(playlistUrl, it), headers) }
        val segments = ArrayList<Segment>()
        var t = 0L
        var duration = 0L
        for (line in text.lines()) {
            val l = line.trim()
            if (l.startsWith("#EXTINF:")) duration = ((l.substringAfter(':').substringBefore(',').toDoubleOrNull() ?: 0.0) * 1000).toLong()
            else if (l.isNotEmpty() && !l.startsWith("#")) {
                segments += Segment(resolve(playlistUrl, l), t)
                t += duration
            }
        }
        if (segments.isEmpty()) error("empty playlist")
        val file = File(App.instance.cacheDir, "frames-${System.nanoTime()}")
        try {
            var index = segments.indexOfLast { it.startMs <= fromMs }.coerceAtLeast(0)
            while (index < segments.size) {
                val seg = segments[index++]
                if (!keepGoing(seg.startMs)) return
                val bytes = runCatching { getBytes(seg.url, headers) }.getOrElse { Log.w(TAG, "segment failed", it); continue }
                file.outputStream().use { o -> init?.let { o.write(it) }; o.write(bytes) }
                val extractor = MediaExtractor()
                try {
                    extractor.setDataSource(file.path)
                    // Segment times are the stream's own: put them on the playlist's timeline.
                    decode(extractor, 0, seg.startMs, keepGoing)
                } catch (e: Exception) {
                    Log.w(TAG, "segment decode failed", e)
                } finally {
                    extractor.release()
                }
            }
        } finally {
            file.delete()
        }
    }

    private fun resolve(base: String, ref: String): String = base.toHttpUrlOrNull()?.resolve(ref)?.toString() ?: ref

    private fun request(url: String, headers: Map<String, String>): Request =
        Request.Builder().url(url).apply { headers.forEach { (k, v) -> header(k, v) } }.build()

    private fun get(url: String, headers: Map<String, String>): String =
        Net.client.newCall(request(url, headers)).execute().use { r ->
            check(r.isSuccessful) { "HTTP ${r.code}" }
            r.body!!.string()
        }

    private fun getBytes(url: String, headers: Map<String, String>): ByteArray =
        Net.client.newCall(request(url, headers)).execute().use { r ->
            check(r.isSuccessful) { "HTTP ${r.code}" }
            r.body!!.bytes()
        }

    // ------------------------------------------------------------------ text

    private fun clean(text: String): String = text
        .replace('|', 'I')
        .replace(Regex("""(?<=\s|^)l(?=\s|')"""), "I")
        .replace(Regex("""\s+"""), " ")
        .replace(Regex("""\s+([,.!?…:;])"""), "$1")
        .replace(Regex("""^[\-–—•·]+\s*"""), "")
        .trim()

    companion object {
        private const val TAG = "TBrowserFrames"
        const val STEP_MS = 250L

        fun normalized(text: String) = text.lowercase(java.util.Locale.ROOT).filter { it.isLetterOrDigit() }

        /** Readings of one subtitle: alike, or one holds the other (a line of two was missed). */
        fun related(a: String, b: String): Boolean {
            if (similar(a, b)) return true
            val (short, long) = if (a.length <= b.length) a to b else b to a
            return short.length >= 6 && long.contains(short)
        }

        /** The same line read twice can differ by a few letters. */
        fun similar(a: String, b: String): Boolean {
            if (a == b) return true
            val longest = maxOf(a.length, b.length)
            if (longest == 0) return true
            if (kotlin.math.abs(a.length - b.length) > longest / 4 + 1) return false
            var prev = IntArray(b.length + 1) { it }
            var cur = IntArray(b.length + 1)
            for (i in 1..a.length) {
                cur[0] = i
                for (j in 1..b.length) {
                    cur[j] = minOf(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
                }
                val t = prev; prev = cur; cur = t
            }
            return prev[b.length] <= longest / 5 + 1
        }
    }
}
