package com.tensei.ytxtube

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.PlaybackParams
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig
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
 * Free, open-source Vietnamese voices that run on the phone (no network once downloaded).
 *
 * Engine: k2-fsa/sherpa-onnx (Apache-2.0). Voices: Piper VITS models published in
 * sherpa-onnx's `tts-models` release, with its Vietnamese lexicon and text normaliser:
 *  - vi_VN-vais1000-medium: VAIS-1000 corpus, CC BY 4.0, one female speaker.
 *  - vi_VN-vivos-x_low: VIVOS corpus, CC BY-NC-SA 4.0 (non-commercial), 65 speakers;
 *    the speakers below were picked for clarity and to cover male and female voices.
 */
object OfflineVoices {
    const val SYSTEM = "system"

    private const val BASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/"
    private const val TAG = "TTubeVoices"

    enum class Pack(val archive: String, val model: String, val sizeMb: Int) {
        Vais("vits-piper-vi_VN-vais1000-medium", "vi_VN-vais1000-medium.onnx", 67),
        Vivos("vits-piper-vi_VN-vivos-x_low", "vi_VN-vivos-x_low.onnx", 33),
    }

    data class Voice(val id: String, val name: String, val description: String, val pack: Pack, val speaker: Int)

    val voices = listOf(
        Voice("mai", "Mai", "Nữ · rõ và tự nhiên nhất", Pack.Vais, 0),
        Voice("lan", "Lan", "Nữ · giọng cao", Pack.Vivos, 62),
        Voice("ha", "Hà", "Nữ", Pack.Vivos, 58),
        Voice("nam", "Nam", "Nam · giọng trầm", Pack.Vivos, 55),
        Voice("minh", "Minh", "Nam", Pack.Vivos, 8),
    )

    fun find(id: String?): Voice? = voices.firstOrNull { it.id == id }

    /** Pack being downloaded right now and its progress (0..1), for the settings sheet. */
    var downloading by mutableStateOf<Pack?>(null)
        private set
    var progress by mutableFloatStateOf(0f)
        private set

    /** Bumped whenever a pack finishes installing so the sheet refreshes its badges. */
    var installedVersion by mutableStateOf(0)
        private set

    private val root: File get() = File(YTXTubeApplication.appContext.filesDir, "voices")
    private val lexicon: File get() = File(root, "lexicon-vi.txt")
    private val normaliser: File get() = File(root, "vietnamese_tn.fst")
    private fun dir(pack: Pack) = File(root, pack.archive)
    private fun model(pack: Pack) = File(dir(pack), pack.model)
    private fun tokens(pack: Pack) = File(dir(pack), "tokens.txt")

    fun isInstalled(pack: Pack): Boolean =
        model(pack).length() > 0 && tokens(pack).length() > 0 && lexicon.length() > 0 && normaliser.length() > 0

    private val installLock = Mutex()

    /** Download a voice pack once; later calls return immediately. */
    suspend fun install(pack: Pack): Boolean = withContext(Dispatchers.IO) {
        installLock.withLock {
            if (isInstalled(pack)) return@withLock true
            downloading = pack
            progress = 0f
            try {
                root.mkdirs()
                if (lexicon.length() == 0L) download(BASE + "lexicon-vi.txt", lexicon, null)
                if (normaliser.length() == 0L) {
                    fetch(BASE + "vietnamese-tn.tar.bz2", null) { input ->
                        extract(input, root) { name -> name.endsWith("vietnamese_tn.fst") }
                    }
                }
                val target = dir(pack)
                val staging = File(root, pack.archive + ".part").apply { deleteRecursively(); mkdirs() }
                fetch(BASE + pack.archive + ".tar.bz2", pack.sizeMb * 1_000_000L) { input ->
                    extract(input, staging) { name -> name.endsWith(".onnx") || name.endsWith("tokens.txt") }
                }
                target.deleteRecursively()
                if (!staging.renameTo(target)) error("could not move ${staging.name}")
                isInstalled(pack).also { if (it) installedVersion++ }
            } catch (e: Exception) {
                Log.w(TAG, "Installing ${pack.archive} failed", e)
                false
            } finally {
                downloading = null
            }
        }
    }

    private fun download(url: String, to: File, expected: Long?) {
        val part = File(to.path + ".part")
        fetch(url, expected) { input -> part.outputStream().use { input.copyTo(it) } }
        if (!part.renameTo(to)) error("could not move ${part.name}")
    }

    private fun fetch(url: String, expected: Long?, consume: (InputStream) -> Unit) {
        val request = Request.Builder().url(url).header("User-Agent", Net.USER_AGENT).build()
        Net.client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) error("HTTP ${response.code} for $url")
            val body = response.body ?: error("empty body for $url")
            val total = body.contentLength().takeIf { it > 0 } ?: expected
            val counting = object : InputStream() {
                val inner = body.byteStream()
                var read = 0L
                override fun read(): Int = inner.read().also { if (it >= 0) count(1) }
                override fun read(b: ByteArray, off: Int, len: Int): Int = inner.read(b, off, len).also { if (it > 0) count(it) }
                private fun count(n: Int) {
                    read += n
                    if (total != null && total > 0) progress = (read.toFloat() / total).coerceIn(0f, 1f)
                }
                override fun close() = inner.close()
            }
            consume(counting)
        }
    }

    private fun extract(input: InputStream, into: File, wanted: (String) -> Boolean) {
        TarArchiveInputStream(BZip2CompressorInputStream(BufferedInputStream(input, 1 shl 16))).use { tar ->
            while (true) {
                val entry = tar.nextEntry ?: break
                if (entry.isDirectory || !wanted(entry.name)) continue
                val out = File(into, entry.name.substringAfterLast('/'))
                out.outputStream().use { tar.copyTo(it) }
            }
        }
    }

    // ------------------------------------------------------------------ synthesis

    private var engine: OfflineTts? = null
    private var enginePack: Pack? = null

    /** Load (or reuse) the engine for a voice. Heavy: call off the main thread. */
    @Synchronized
    fun load(voice: Voice): Boolean {
        if (enginePack == voice.pack && engine != null) return true
        engine?.release()
        engine = null
        enginePack = null
        if (!isInstalled(voice.pack)) return false
        val config = OfflineTtsConfig(
            model = OfflineTtsModelConfig(
                vits = OfflineTtsVitsModelConfig(
                    model = model(voice.pack).path,
                    tokens = tokens(voice.pack).path,
                    lexicon = lexicon.path,
                ),
                numThreads = Runtime.getRuntime().availableProcessors().coerceIn(2, 4),
            ),
            ruleFsts = normaliser.path,
            maxNumSentences = 1,
        )
        engine = runCatching { OfflineTts(null, config) }
            .onFailure { Log.w(TAG, "Could not load ${voice.pack.model}", it) }
            .getOrNull()
        enginePack = voice.pack.takeIf { engine != null }
        return engine != null
    }

    /** Synthesis time divided by audio length, averaged (lower is faster; < 1 is real time). */
    @Volatile
    var realTimeFactor = 0f
        private set

    class Clip(val pcm: ShortArray, val sampleRate: Int) {
        val durationMs: Long get() = pcm.size * 1000L / sampleRate
    }

    /** Synthesize one sentence; [speed] > 1 talks faster. Heavy: call off the main thread. */
    @Synchronized
    fun synthesize(voice: Voice, text: String, speed: Float = 1f): Clip? {
        if (!load(voice)) return null
        val started = android.os.SystemClock.elapsedRealtime()
        val audio = runCatching { engine?.generate(text, voice.speaker, speed) }
            .onFailure { Log.w(TAG, "generate failed", it) }
            .getOrNull() ?: return null
        if (audio.samples.isEmpty()) return null
        val rtf = (android.os.SystemClock.elapsedRealtime() - started) / (audio.samples.size * 1000f / audio.sampleRate)
        realTimeFactor = if (realTimeFactor == 0f) rtf else realTimeFactor * 0.8f + rtf * 0.2f
        val pcm = ShortArray(audio.samples.size) { i -> (audio.samples[i].coerceIn(-1f, 1f) * 32_767f).toInt().toShort() }
        return Clip(pcm, audio.sampleRate)
    }

    @Synchronized
    fun unload() {
        engine?.release()
        engine = null
        enginePack = null
    }
}

/** Plays synthesized clips through an AudioTrack, one at a time. */
class ClipPlayer {
    private var track: AudioTrack? = null
    private val main = Handler(Looper.getMainLooper())
    private var token = 0

    /** Play [clip] at [rate]; [onDone] runs on the main thread when it ends or is replaced. */
    fun play(clip: OfflineVoices.Clip, rate: Float, onDone: () -> Unit) {
        stop()
        val myToken = ++token
        val t = runCatching {
            AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build(),
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(clip.sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build(),
                )
                .setTransferMode(AudioTrack.MODE_STATIC)
                .setBufferSizeInBytes(clip.pcm.size * 2)
                .build()
        }.getOrNull()
        if (t == null) {
            onDone()
            return
        }
        track = t
        t.write(clip.pcm, 0, clip.pcm.size)
        if (abs1(rate)) runCatching { t.playbackParams = PlaybackParams().setSpeed(rate).setPitch(1f) }
        t.play()
        // AudioTrack's marker callback is unreliable with speed changes; time it instead.
        val playMs = (clip.durationMs / rate.coerceAtLeast(0.25f)).toLong() + 60
        main.postDelayed({ if (token == myToken) { stop(); onDone() } }, playMs)
    }

    private fun abs1(rate: Float) = rate < 0.98f || rate > 1.02f

    fun stop() {
        token++
        track?.let { t ->
            runCatching { t.pause(); t.flush() }
            runCatching { t.stop() }
            t.release()
        }
        track = null
    }
}
