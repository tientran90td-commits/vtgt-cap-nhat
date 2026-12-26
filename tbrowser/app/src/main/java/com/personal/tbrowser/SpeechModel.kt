package com.personal.tbrowser

import android.util.Log
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.io.BufferedInputStream
import java.io.File
import java.io.InputStream

/**
 * Offline speech recognition for videos without subtitles, with sherpa-onnx (Apache-2.0):
 * SenseVoice (English, Chinese, Japanese, Korean, Cantonese; int8) and the Silero voice
 * activity detector, which cuts the audio into spoken sentences. Downloaded once on request.
 */
object SpeechModel {
    private const val TAG = "TBrowserAsr"
    private const val BASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/"
    private const val ARCHIVE = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09"
    const val SIZE_MB = 167
    const val RATE = 16_000

    private val root get() = File(App.instance.filesDir, "asr")
    private val dir get() = File(root, "sense-voice")
    private val model get() = File(dir, "model.int8.onnx")
    private val tokens get() = File(dir, "tokens.txt")
    private val vadModel get() = File(root, "silero_vad.onnx")

    /** Download progress 0..1 while installing, otherwise -1. */
    @Volatile var progress = -1f
        private set

    fun isInstalled(): Boolean = model.length() > 0 && tokens.length() > 0 && vadModel.length() > 0

    private val installLock = Mutex()

    suspend fun install(): Boolean = withContext(Dispatchers.IO) {
        installLock.withLock {
            if (isInstalled()) return@withLock true
            progress = 0f
            try {
                root.mkdirs()
                if (vadModel.length() == 0L) {
                    val part = File(vadModel.path + ".part")
                    fetch(BASE + "silero_vad.onnx", null) { input -> part.outputStream().use { input.copyTo(it) } }
                    check(part.renameTo(vadModel)) { "could not move the VAD model" }
                }
                val staging = File(root, "sense-voice.part").apply { deleteRecursively(); mkdirs() }
                fetch("$BASE$ARCHIVE.tar.bz2", SIZE_MB * 1_000_000L) { input ->
                    TarArchiveInputStream(BZip2CompressorInputStream(BufferedInputStream(input, 1 shl 16))).use { tar ->
                        while (true) {
                            val entry = tar.nextEntry ?: break
                            val name = entry.name.substringAfterLast('/')
                            if (entry.isDirectory || (name != "model.int8.onnx" && name != "tokens.txt")) continue
                            File(staging, name).outputStream().use { tar.copyTo(it) }
                        }
                    }
                }
                dir.deleteRecursively()
                check(staging.renameTo(dir)) { "could not move the speech model" }
                isInstalled()
            } catch (e: Exception) {
                Log.w(TAG, "Installing the speech model failed", e)
                false
            } finally {
                progress = -1f
            }
        }
    }

    private fun fetch(url: String, expected: Long?, consume: (InputStream) -> Unit) {
        val request = Request.Builder().url(url).header("User-Agent", Net.USER_AGENT).build()
        Net.client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) error("HTTP ${response.code} for $url")
            val body = response.body ?: error("empty body")
            val total = body.contentLength().takeIf { it > 0 } ?: expected
            val counting = object : InputStream() {
                val inner = body.byteStream()
                var read = 0L
                override fun read(): Int = inner.read().also { if (it >= 0) count(1) }
                override fun read(b: ByteArray, off: Int, len: Int): Int = inner.read(b, off, len).also { if (it > 0) count(it) }
                private fun count(n: Int) {
                    read += n
                    if (total != null && total > 0) progress = (read.toFloat() / total).coerceIn(0f, 0.99f)
                }
                override fun close() = inner.close()
            }
            consume(counting)
        }
    }

    private var recognizer: OfflineRecognizer? = null

    @Synchronized
    private fun recognizer(): OfflineRecognizer? {
        recognizer?.let { return it }
        if (!isInstalled()) return null
        val config = OfflineRecognizerConfig(
            featConfig = FeatureConfig(sampleRate = RATE, featureDim = 80),
            modelConfig = OfflineModelConfig(
                senseVoice = OfflineSenseVoiceModelConfig(
                    model = model.path,
                    language = "auto",
                    useInverseTextNormalization = true,
                ),
                tokens = tokens.path,
                numThreads = 2,
                debug = false,
                provider = "cpu",
            ),
        )
        return runCatching { OfflineRecognizer(null, config) }
            .onFailure { Log.w(TAG, "Loading the speech model failed", it) }
            .getOrNull()
            .also { recognizer = it }
    }

    /** A new voice activity detector: feed 16 kHz audio, take out spoken sentences. */
    fun newVad(): Vad? = runCatching {
        Vad(
            null,
            VadModelConfig(
                sileroVadModelConfig = SileroVadModelConfig(
                    model = vadModel.path,
                    threshold = 0.5f,
                    minSilenceDuration = 0.3f,
                    minSpeechDuration = 0.25f,
                    windowSize = 512,
                    maxSpeechDuration = 8f,
                ),
                sampleRate = RATE,
                numThreads = 1,
                provider = "cpu",
                debug = false,
            ),
        )
    }.onFailure { Log.w(TAG, "Loading the VAD failed", it) }.getOrNull()

    /** Text spoken in a 16 kHz sentence, or null. Heavy: call off the main thread. */
    @Synchronized
    fun transcribe(samples: FloatArray): String? {
        val r = recognizer() ?: return null
        val stream = r.createStream()
        return try {
            stream.acceptWaveform(samples, RATE)
            r.decode(stream)
            r.getResult(stream).text.trim().takeIf { t -> t.any { it.isLetterOrDigit() } }
        } catch (e: Exception) {
            Log.w(TAG, "Recognition failed", e)
            null
        } finally {
            stream.release()
        }
    }

    @Synchronized
    fun unload() {
        recognizer?.release()
        recognizer = null
    }
}
