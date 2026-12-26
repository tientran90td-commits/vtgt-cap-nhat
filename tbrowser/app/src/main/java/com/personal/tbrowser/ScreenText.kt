package com.personal.tbrowser

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.PixelCopy
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlin.math.abs

/**
 * Reads the subtitles drawn into the picture of the video on screen: a copy of that part of
 * the window goes to Google's on-device text recognition (ML Kit), and the lines that look
 * like subtitles (centred, of subtitle size, the lowest group) come back as one line.
 */
class ScreenText(private val activity: Activity?) {
    /** A subtitle line and where it is, in window coordinates. */
    class Line(val text: String, val box: Rect, val lines: Int)

    private var recognizer: TextRecognizer? = null
    private var script = ""
    private var busy = false
    /** Why reading failed last (e.g. Google's text model is still downloading). */
    var problem: String? = null
        private set

    private fun client(): TextRecognizer {
        val wanted = DubSettings.screenScript
        recognizer?.takeIf { script == wanted }?.let { return it }
        recognizer?.close()
        script = wanted
        return when (wanted) {
            "zh" -> TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
            "ja" -> TextRecognition.getClient(JapaneseTextRecognizerOptions.Builder().build())
            "ko" -> TextRecognition.getClient(KoreanTextRecognizerOptions.Builder().build())
            else -> TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        }.also { recognizer = it }
    }

    /**
     * Read [area] of the window (the lower part of the video), leaving out [skip] (TBrowser's
     * own buttons and subtitle). [done] gets the subtitle, or null when there is none.
     */
    fun read(area: Rect, video: Rect, skip: List<Rect>, done: (Line?) -> Unit) {
        if (busy || area.width() < 60 || area.height() < 30) return
        busy = true
        // Enough pixels for small text, not more than the recognizer needs.
        val scale = minOf(1f, 1280f / area.width())
        val bitmap = Bitmap.createBitmap(
            (area.width() * scale).toInt().coerceAtLeast(1),
            (area.height() * scale).toInt().coerceAtLeast(1),
            Bitmap.Config.ARGB_8888,
        )
        try {
            PixelCopy.request(activity!!.window, area, bitmap, { result ->
                if (result != PixelCopy.SUCCESS) {
                    busy = false
                    done(null)
                    return@request
                }
                try {
                    client().process(InputImage.fromBitmap(bitmap, 0))
                        .addOnSuccessListener { text ->
                            problem = null
                            failures = 0
                            busy = false
                            val line = runCatching { pick(text, area, video, scale, skip) }.getOrNull()
                            done(line)
                        }
                        .addOnFailureListener { e -> failed(e, done) }
                } catch (e: Throwable) {
                    failed(e, done)
                }
            }, Handler(Looper.getMainLooper()))
        } catch (e: Throwable) {
            failed(e, done)
        }
    }

    /**
     * Read a decoded video frame (the lower part of it, NV21 of [width]×[height], lying at
     * [area] of the whole [frame]); blocking, off the main thread. The box is in frame pixels.
     */
    fun readFrame(nv21: ByteArray, width: Int, height: Int, area: Rect, frame: Rect): Line? {
        val image = InputImage.fromByteArray(nv21, width, height, 0, InputImage.IMAGE_FORMAT_NV21)
        val text = com.google.android.gms.tasks.Tasks.await(client().process(image), 20, java.util.concurrent.TimeUnit.SECONDS)
        return pick(text, area, frame, 1f, emptyList())
    }

    private fun failed(e: Throwable, done: (Line?) -> Unit) {
        Log.w("TBrowserOcr", "text recognition failed", e)
        problem = e.message ?: e.javaClass.simpleName
        failures++
        busy = false
        done(null)
    }

    /** Reading failed this many times in a row (the caller stops after a few). */
    var failures = 0
        private set

    private fun pick(text: Text, area: Rect, video: Rect, scale: Float, skip: List<Rect>): Line? {
        val videoH = video.height().coerceAtLeast(1)
        val centre = video.centerX()
        val found = ArrayList<Pair<String, Rect>>()
        for (block in text.textBlocks) for (line in block.lines) {
            val b = line.boundingBox ?: continue
            val r = Rect(
                area.left + (b.left / scale).toInt(), area.top + (b.top / scale).toInt(),
                area.left + (b.right / scale).toInt(), area.top + (b.bottom / scale).toInt(),
            )
            if (skip.any { Rect.intersects(it, r) }) continue
            val value = line.text.trim()
            if (value.count { it.isLetter() } < 2) continue
            // Subtitle size, and centred in the picture (titles, logos and clocks are not).
            if (r.height() < videoH * 0.025f || r.height() > videoH * 0.2f) continue
            if (abs(r.centerX() - centre) > video.width() * 0.2f) continue
            found += value to r
        }
        if (found.isEmpty()) return null
        // The lowest group of lines close together (a subtitle of one or two lines).
        found.sortBy { it.second.top }
        val group = ArrayList<Pair<String, Rect>>()
        group += found.last()
        for (i in found.size - 2 downTo 0) {
            val above = found[i]
            val first = group.first().second
            if (first.top - above.second.bottom > first.height()) break
            group.add(0, above)
        }
        val box = Rect(group.first().second)
        group.forEach { box.union(it.second) }
        val cjk = script == "zh" || script == "ja"
        val joined = group.joinToString(if (cjk) "" else " ") { it.first }.replace(Regex("\\s+"), " ").trim()
        return Line(joined, box, group.size)
    }

    fun close() {
        runCatching { recognizer?.close() }
        recognizer = null
    }
}
