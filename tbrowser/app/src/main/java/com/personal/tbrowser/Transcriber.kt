package com.personal.tbrowser

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.util.Log
import com.k2fsa.sherpa.onnx.Vad
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import java.io.File
import java.nio.ByteOrder
import kotlin.math.abs

/**
 * Turns a video's audio into timed sentences in the spoken language, with [SpeechModel].
 *
 * Audio comes in as 16 kHz mono with the media time of its first sample; when the time jumps
 * (seek, gap) the sentence detector starts over. Each spoken sentence becomes a [Cue].
 */
class Transcriber(private val onCues: (List<Cue>) -> Unit) {
    private var vad: Vad? = null
    private var baseMs = 0L
    private var fed = 0L

    /** Media time up to which audio has been heard. */
    @Volatile var heardUntil = -1L
        private set

    @Synchronized
    fun feed(samples: FloatArray, atMs: Long) {
        if (samples.isEmpty()) return
        val expected = baseMs + fed * 1000 / SpeechModel.RATE
        if (vad == null || abs(atMs - expected) > 400) {
            finishLocked()
            vad = SpeechModel.newVad() ?: return
            baseMs = atMs
            fed = 0
        }
        val v = vad ?: return
        v.acceptWaveform(samples)
        fed += samples.size
        heardUntil = baseMs + fed * 1000 / SpeechModel.RATE
        drain(v)
    }

    /** End of the audio: hand over the last sentence too. */
    @Synchronized
    fun finish() = finishLocked()

    private fun finishLocked() {
        val v = vad ?: return
        runCatching { v.flush() }
        drain(v)
        runCatching { v.release() }
        vad = null
    }

    private fun drain(v: Vad) {
        val out = ArrayList<Cue>()
        while (!v.empty()) {
            val segment = v.front()
            v.pop()
            val start = baseMs + segment.start.toLong() * 1000 / SpeechModel.RATE
            val end = start + segment.samples.size * 1000L / SpeechModel.RATE
            val text = SpeechModel.transcribe(segment.samples) ?: continue
            out += Cue(start, end, text)
        }
        if (out.isNotEmpty()) onCues(out)
    }

    // ------------------------------------------------------------------ sources

    companion object {
        private const val TAG = "TBrowserAsr"

        /**
         * Decode the audio of [extractor] (already given its source) from [startMs], handing
         * 16 kHz mono blocks with their media time (pts + [offsetMs]) to [sink]. Stops at the
         * end or when [keepGoing] (called with the media time reached) returns false.
         */
        fun decode(extractor: MediaExtractor, startMs: Long, offsetMs: Long, keepGoing: (Long) -> Boolean, sink: (FloatArray, Long) -> Unit) {
            val track = (0 until extractor.trackCount).firstOrNull {
                extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
            } ?: error("no audio track")
            extractor.selectTrack(track)
            val format = extractor.getTrackFormat(track)
            if (startMs > 0) extractor.seekTo(startMs * 1000, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            val codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
            try {
                codec.configure(format, null, null, 0)
                codec.start()
                var rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                var channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                var float = false
                val info = MediaCodec.BufferInfo()
                var inputDone = false
                while (true) {
                    if (!inputDone) {
                        val i = codec.dequeueInputBuffer(10_000)
                        if (i >= 0) {
                            val buffer = codec.getInputBuffer(i)!!
                            val n = extractor.readSampleData(buffer, 0)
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
                    if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        val f = codec.outputFormat
                        rate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                        channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                        float = f.containsKey(MediaFormat.KEY_PCM_ENCODING) &&
                            f.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT
                    } else if (o >= 0) {
                        val out = codec.getOutputBuffer(o)
                        val end = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                        val at = info.presentationTimeUs / 1000 + offsetMs
                        if (out != null && info.size > 0 && info.presentationTimeUs >= startMs * 1000 - 50_000) {
                            out.position(info.offset)
                            out.limit(info.offset + info.size)
                            sink(toMono16k(out.slice().order(ByteOrder.nativeOrder()), float, channels, rate), at)
                        }
                        codec.releaseOutputBuffer(o, false)
                        if (end || !keepGoing(at)) break
                    }
                }
            } finally {
                runCatching { codec.stop() }
                codec.release()
            }
        }

        /** Interleaved PCM to 16 kHz mono floats (box filter, then pick). */
        private fun toMono16k(data: java.nio.ByteBuffer, float: Boolean, channels: Int, rate: Int): FloatArray {
            val ch = channels.coerceAtLeast(1)
            val frames = if (float) data.remaining() / 4 / ch else data.remaining() / 2 / ch
            val mono = FloatArray(frames)
            if (float) {
                val f = data.asFloatBuffer()
                for (i in 0 until frames) { var s = 0f; for (c in 0 until ch) s += f.get(i * ch + c); mono[i] = s / ch }
            } else {
                val s16 = data.asShortBuffer()
                for (i in 0 until frames) { var s = 0f; for (c in 0 until ch) s += s16.get(i * ch + c); mono[i] = s / ch / 32768f }
            }
            if (rate == SpeechModel.RATE) return mono
            val ratio = rate.toDouble() / SpeechModel.RATE
            val n = (frames / ratio).toInt()
            val out = FloatArray(n)
            for (i in 0 until n) {
                val a = (i * ratio).toInt()
                val b = minOf(frames, ((i + 1) * ratio).toInt().coerceAtLeast(a + 1))
                var s = 0f
                for (k in a until b) s += mono[k]
                out[i] = s / (b - a)
            }
            return out
        }

        /** Audio of a media file or URL (mp4, webm, mp3…). */
        fun fromUrl(url: String, headers: Map<String, String>, startMs: Long, keepGoing: (Long) -> Boolean, sink: (FloatArray, Long) -> Unit) {
            val extractor = MediaExtractor()
            try {
                extractor.setDataSource(url, headers)
                decode(extractor, startMs, 0, keepGoing, sink)
            } finally {
                extractor.release()
            }
        }

        // ---- HLS (.m3u8): the playlist's segments, downloaded one by one ahead of playback

        private class Segment(val url: String, val startMs: Long, val durationMs: Long)

        fun fromHls(url: String, headers: Map<String, String>, startMs: Long, keepGoing: (Long) -> Boolean, sink: (FloatArray, Long) -> Unit) {
            var playlistUrl = url
            var text = get(playlistUrl, headers)
            if (text.contains("#EXT-X-STREAM-INF")) {
                // Master playlist: an audio-only rendition if there is one, else the lightest stream.
                val audio = Regex("""#EXT-X-MEDIA:[^\n]*TYPE=AUDIO[^\n]*URI="([^"]+)"""").find(text)?.groupValues?.get(1)
                val variant = audio ?: run {
                    val lines = text.lines()
                    lines.indices.filter { lines[it].startsWith("#EXT-X-STREAM-INF") }
                        .minByOrNull { Regex("""BANDWIDTH=(\d+)""").find(lines[it])?.groupValues?.get(1)?.toLongOrNull() ?: Long.MAX_VALUE }
                        ?.let { i -> lines.drop(i + 1).firstOrNull { it.isNotBlank() && !it.startsWith("#") } }
                } ?: error("no stream in the playlist")
                playlistUrl = resolve(playlistUrl, variant.trim())
                text = get(playlistUrl, headers)
            }
            if (Regex("""#EXT-X-KEY:METHOD=(?!NONE)""").containsMatchIn(text)) error("encrypted stream")
            val init = Regex("""#EXT-X-MAP:URI="([^"]+)"""").find(text)?.groupValues?.get(1)?.let { resolve(playlistUrl, it) }
            val segments = ArrayList<Segment>()
            var t = 0L
            var duration = 0L
            for (line in text.lines()) {
                val l = line.trim()
                if (l.startsWith("#EXTINF:")) duration = ((l.substringAfter(':').substringBefore(',').toDoubleOrNull() ?: 0.0) * 1000).toLong()
                else if (l.isNotEmpty() && !l.startsWith("#")) {
                    segments += Segment(resolve(playlistUrl, l), t, duration)
                    t += duration
                }
            }
            if (segments.isEmpty()) error("empty playlist")
            val initBytes = init?.let { getBytes(it, headers) }
            val dir = File(App.instance.cacheDir, "asr").apply { mkdirs() }
            val file = File(dir, "segment-${System.nanoTime()}")
            try {
                var first = segments.indexOfLast { it.startMs <= startMs }.coerceAtLeast(0)
                while (first < segments.size) {
                    val seg = segments[first++]
                    if (!keepGoing(seg.startMs)) return
                    val bytes = runCatching { getBytes(seg.url, headers) }.getOrElse { Log.w(TAG, "segment failed", it); continue }
                    file.outputStream().use { o -> initBytes?.let { o.write(it) }; o.write(bytes) }
                    val extractor = MediaExtractor()
                    try {
                        extractor.setDataSource(file.path)
                        // Segment timestamps are the stream's own: place them on the playlist's timeline.
                        var firstPts = -1L
                        var stop = false
                        decode(extractor, 0, 0, { at -> !stop && keepGoing(at) }) { samples, pts ->
                            if (firstPts < 0) firstPts = pts
                            val at = seg.startMs + (pts - firstPts)
                            if (at + 200 < startMs) return@decode
                            sink(samples, at)
                        }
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

        private fun resolve(base: String, ref: String): String =
            base.toHttpUrlOrNull()?.resolve(ref)?.toString() ?: ref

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
    }
}
