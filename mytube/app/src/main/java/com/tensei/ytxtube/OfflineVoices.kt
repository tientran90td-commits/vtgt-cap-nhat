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

    /** A built-in voice lives in a downloadable [pack]; an imported one in its own [folder]. */
    data class Voice(
        val id: String,
        val name: String,
        val description: String,
        val pack: Pack?,
        val speaker: Int,
        val folder: String? = null,
        /** Catalogue key ([CatalogVoice.key]) for voices downloaded from the free voice list. */
        val source: String? = null,
    )

    private val builtIn = listOf(
        Voice("mai", "Mai", "Nữ · rõ và tự nhiên nhất", Pack.Vais, 0),
        Voice("lan", "Lan", "Nữ · giọng cao", Pack.Vivos, 62),
        Voice("ha", "Hà", "Nữ", Pack.Vivos, 58),
        Voice("nam", "Nam", "Nam · giọng trầm", Pack.Vivos, 55),
        Voice("minh", "Minh", "Nam", Pack.Vivos, 8),
    )

    /** Piper voices the user imported from files (see [importVoice]). */
    private val custom = androidx.compose.runtime.mutableStateListOf<Voice>()
    private var customLoaded = false

    val voices: List<Voice>
        get() {
            loadCustom()
            return builtIn + custom
        }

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
        model(pack).length() > 0 && tokens(pack).length() > 0 && sharedReady()

    private fun sharedReady() = lexicon.length() > 0 && normaliser.length() > 0

    private val customRoot: File get() = File(root, "custom")
    private fun modelFile(voice: Voice): File =
        voice.folder?.let { File(File(customRoot, it), "model.onnx") } ?: model(voice.pack!!)
    private fun tokensFile(voice: Voice): File =
        voice.folder?.let { File(File(customRoot, it), "tokens.txt") } ?: tokens(voice.pack!!)

    /** True when the voice can speak without downloading anything. */
    fun isReady(voice: Voice): Boolean =
        if (voice.pack != null) isInstalled(voice.pack) else modelFile(voice).length() > 0 && tokensFile(voice).length() > 0 && sharedReady()

    /** Download whatever the voice still needs (its pack, or the shared Vietnamese lexicon). */
    suspend fun prepare(voice: Voice): Boolean =
        if (voice.pack != null) install(voice.pack) else installShared() && isReady(voice)

    /** Download size still needed for [voice], in MB (0 when ready). */
    fun downloadMb(voice: Voice): Int = when {
        isReady(voice) -> 0
        voice.pack != null -> voice.pack.sizeMb
        else -> 4
    }

    private suspend fun installShared(): Boolean = withContext(Dispatchers.IO) {
        installLock.withLock {
            runCatching { downloadShared() }.onFailure { Log.w(TAG, "Shared files failed", it) }
            sharedReady()
        }
    }

    private fun downloadShared() {
        root.mkdirs()
        if (lexicon.length() == 0L) download(BASE + "lexicon-vi.txt", lexicon, null)
        if (normaliser.length() == 0L) {
            fetch(BASE + "vietnamese-tn.tar.bz2", null) { input ->
                extract(input, root) { name -> name.endsWith("vietnamese_tn.fst") }
            }
        }
    }

    private fun loadCustom() {
        if (customLoaded) return
        customLoaded = true
        val dirs = customRoot.listFiles()?.filter { it.isDirectory }.orEmpty().sortedBy { it.name }
        for (dir in dirs) {
            val info = runCatching { org.json.JSONObject(File(dir, "voice.json").readText()) }.getOrNull() ?: continue
            val speakers = info.optJSONArray("speakers")
            val source = info.optString("source").ifBlank { null }
            if (speakers == null || speakers.length() == 0) {
                custom += Voice("custom:${dir.name}:0", info.optString("name", dir.name), info.optString("description"), null, 0, dir.name, source)
            } else {
                for (i in 0 until speakers.length()) {
                    val sp = speakers.getJSONObject(i)
                    custom += Voice(
                        "custom:${dir.name}:${sp.optInt("id")}",
                        info.optString("name", dir.name) + " · " + sp.optString("name"),
                        info.optString("description"),
                        null,
                        sp.optInt("id"),
                        dir.name,
                        source,
                    )
                }
            }
        }
    }

    /**
     * Import a Piper voice the user picked: its `.onnx` model and `.onnx.json` config.
     *
     * Piper's own model files lack the metadata sherpa-onnx reads, and sherpa-onnx wants a
     * tokens.txt. Both come from the JSON config: tokens from `phoneme_id_map`, and the
     * metadata is appended to the model as extra ONNX `metadata_props` entries. Protobuf
     * merges repeated fields that are appended to a message, so the model stays valid
     * without re-encoding 60 MB. Returns the new voices, or throws with a readable message.
     */
    suspend fun importVoice(uris: List<android.net.Uri>): List<Voice> = withContext(Dispatchers.IO) {
        val resolver = YTXTubeApplication.appContext.contentResolver
        fun nameOf(uri: android.net.Uri): String =
            resolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            } ?: uri.lastPathSegment.orEmpty()

        val named = uris.map { it to nameOf(it) }
        val jsonUri = named.firstOrNull { it.second.endsWith(".json", true) }?.first
            ?: error(I18n.t("dub_import_need_json", "Thiếu file .onnx.json đi kèm model"))
        val modelPair = named.firstOrNull { it.second.endsWith(".onnx", true) }
            ?: error(I18n.t("dub_import_need_onnx", "Thiếu file model .onnx"))
        val config = org.json.JSONObject(resolver.openInputStream(jsonUri)!!.bufferedReader().use { it.readText() })
        val display = modelPair.second.removeSuffix(".onnx")
        val added = writePiper(config, display, I18n.t("dub_imported", "Giọng Piper đã thêm"), null) { model ->
            resolver.openInputStream(modelPair.first)!!.use { input -> model.outputStream().use { input.copyTo(it, 1 shl 16) } }
        }
        installShared()
        added
    }

    /**
     * Turn a Piper model into a sherpa-onnx voice folder under [customRoot].
     *
     * Piper's own model files lack the metadata sherpa-onnx reads, and sherpa-onnx wants a
     * tokens.txt. Both come from the JSON config: tokens from `phoneme_id_map`, and the
     * metadata is appended to the model as extra ONNX `metadata_props` entries. Protobuf
     * merges repeated fields that are appended to a message, so the model stays valid
     * without re-encoding 60 MB. [copyModel] writes the raw model to the file it is given.
     */
    private suspend fun writePiper(
        config: org.json.JSONObject,
        display: String,
        description: String,
        source: String?,
        copyModel: (File) -> Unit,
    ): List<Voice> {
        val idMap = config.optJSONObject("phoneme_id_map")
            ?: error(I18n.t("dub_import_not_piper", "File .json không phải cấu hình Piper"))
        val sampleRate = config.optJSONObject("audio")?.optInt("sample_rate", 22050)?.let { if (it == 22500) 22050 else it } ?: 22050
        val espeakVoice = config.optJSONObject("espeak")?.optString("voice").orEmpty().ifBlank { "vi" }
        val speakers = config.optInt("num_speakers", 1).coerceAtLeast(1)

        val ascii = java.text.Normalizer.normalize(display, java.text.Normalizer.Form.NFD)
            .replace(Regex("\\p{M}+"), "").replace('đ', 'd').replace('Đ', 'D')
        val folder = ascii.replace(Regex("[^A-Za-z0-9._-]+"), "_").trim('_').take(60) +
            "-" + System.currentTimeMillis().toString(36)
        val dir = File(customRoot, folder).apply { mkdirs() }
        try {
            // tokens.txt: one code point per line with its id, as sherpa-onnx's piper script writes it.
            File(dir, "tokens.txt").bufferedWriter().use { out ->
                for (key in idMap.keys()) {
                    if (key == "\n" || key.codePointCount(0, key.length) != 1) continue
                    val value = idMap.get(key)
                    val id = if (value is org.json.JSONArray) value.getInt(0) else (value as Number).toInt()
                    out.write("$key $id\n")
                }
            }
            val model = File(dir, "model.onnx")
            copyModel(model)
            appendMetadata(
                model,
                linkedMapOf(
                    "model_type" to "vits",
                    "comment" to "piper",
                    "language" to "Vietnamese",
                    "voice" to espeakVoice,
                    "version" to "1",
                    "has_espeak" to "1",
                    "n_speakers" to speakers.toString(),
                    "sample_rate" to sampleRate.toString(),
                ),
            )

            val accent = if (espeakVoice.contains("south")) I18n.t("dub_south", "giọng miền Nam") else espeakVoice
            val info = org.json.JSONObject()
                .put("name", display)
                .put("description", "$description · $accent")
            if (source != null) info.put("source", source)
            val idNames = config.optJSONObject("speaker_id_map")
            if (speakers > 1) {
                val list = org.json.JSONArray()
                val entries = idNames?.keys()?.asSequence()?.map { it to idNames.getInt(it) }?.toList()
                    ?: (0 until speakers).map { "#$it" to it }
                entries.sortedBy { it.second }.take(20).forEach { (n, i) -> list.put(org.json.JSONObject().put("id", i).put("name", n)) }
                info.put("speakers", list)
            }
            File(dir, "voice.json").writeText(info.toString())
        } catch (e: Throwable) {
            dir.deleteRecursively()
            throw e
        }
        val before = custom.map { it.id }.toSet()
        withContext(Dispatchers.Main) {
            custom.clear()
            customLoaded = false
            loadCustom()
            installedVersion++
        }
        return custom.filter { it.id !in before }
    }

    // ------------------------------------------------------------------ free voice list

    /** A free community Piper voice that can be downloaded straight from the voice picker. */
    data class CatalogVoice(
        val key: String,
        val name: String,
        val description: String,
        val modelUrl: String,
        val configUrl: String,
        val sizeMb: Int = 63,
    )

    /**
     * NGHI-TTS (github.com/nghimestudio/nghitts, Apache-2.0, "free, allowed for commercial use")
     * serves its Vietnamese Piper voices from a public API; the list is read live so new voices
     * show up without an app update. Voices that imitate named singers/actors are left out.
     */
    private const val NGHI = "https://nghitts.app/api/"
    private val nghiSkipped = setOf("Mỹ Tâm", "Mỹ Tâm Real", "Trấn Thành", "Ngọc Ngạn", "Việt Thảo")
    private val nghiFirst = listOf("Ngọc Huyền (mới)", "Mai Phương", "Minh Quang", "Ban Mai", "Thanh Phương Viettel")

    /** Female voices from huggingface.co/congchualong/piper-voices (Apache-2.0), pinned to a commit. */
    private const val HF = "https://huggingface.co/congchualong/piper-voices/resolve/f792c6a4e0d8c628a109d7b0b54cc4c8ec1726d2/"
    private val huggingFace = listOf(
        "leyen" to "Lê Yến",
        "hoaimy" to "Hoài My",
        "huyenngoc" to "Huyền Ngọc",
        "mailinh250626" to "Mai Linh",
        "doanhdoanh" to "Doanh Doanh",
        "dungdien" to "Dung Điền",
    )

    var catalog by mutableStateOf<List<CatalogVoice>?>(null)
        private set
    var catalogError by mutableStateOf<String?>(null)
        private set
    /** Key of the catalogue voice being downloaded right now (progress in [progress]). */
    var fetchingKey by mutableStateOf<String?>(null)
        private set

    /** Keys of catalogue voices already on the phone. */
    fun installedKeys(): Set<String> = voices.mapNotNull { it.source }.toSet()

    suspend fun loadCatalog() = withContext(Dispatchers.IO) {
        catalogError = null
        val nghi = runCatching {
            val body = getText(NGHI + "models")
            val arr = org.json.JSONObject(body).getJSONArray("models")
            (0 until arr.length()).map { arr.getString(it) }
                .filter { it.isNotBlank() && it !in nghiSkipped }
                .sortedBy { nghiFirst.indexOf(it).let { i -> if (i < 0) 100 else i } }
                .map { n ->
                    val url = NGHI + "model/" + android.net.Uri.encode(n)
                    CatalogVoice("nghi:$n", n, "NGHI-TTS", "$url.onnx", "$url.onnx.json")
                }
        }.onFailure { Log.w(TAG, "NGHI-TTS list failed", it) }
        val hf = huggingFace.map { (file, name) ->
            CatalogVoice("hf:congchualong/$file", name, I18n.t("dub_female", "Nữ") + " · Hugging Face", "$HF$file.onnx", "$HF$file.onnx.json")
        }
        if (nghi.isFailure) {
            catalogError = I18n.t("dub_catalog_failed", "Không tải được danh sách NGHI-TTS") + ": " + (nghi.exceptionOrNull()?.message ?: "")
        }
        catalog = nghi.getOrDefault(emptyList()) + hf
    }

    /** Download a catalogue voice and set it up like an imported one. */
    suspend fun installCatalog(entry: CatalogVoice): List<Voice> = withContext(Dispatchers.IO) {
        installLock.withLock {
            voices.filter { it.source == entry.key }.takeIf { it.isNotEmpty() }?.let { return@withLock it }
            fetchingKey = entry.key
            progress = 0f
            try {
                downloadShared()
                val config = org.json.JSONObject(getText(entry.configUrl))
                writePiper(config, entry.name, entry.description, entry.key) { model ->
                    download(entry.modelUrl, model, entry.sizeMb * 1_000_000L)
                }
            } finally {
                fetchingKey = null
            }
        }
    }

    private fun getText(url: String): String {
        val request = Request.Builder().url(url).header("User-Agent", Net.USER_AGENT).build()
        return Net.client.newCall(request).execute().use { r ->
            if (!r.isSuccessful) error("HTTP ${r.code}")
            r.body?.string() ?: error("empty body")
        }
    }

    fun isCustom(voice: Voice) = voice.folder != null

    fun deleteCustom(voice: Voice) {
        val folder = voice.folder ?: return
        synchronized(this) { engines.remove(File(File(customRoot, folder), "model.onnx").path)?.release() }
        File(customRoot, folder).deleteRecursively()
        custom.removeAll { it.folder == folder }
        installedVersion++
    }

    private fun appendMetadata(model: File, entries: Map<String, String>) {
        fun varint(value: Int, out: java.io.ByteArrayOutputStream) {
            var v = value
            while (true) {
                if (v and 0x7f.inv() == 0) {
                    out.write(v)
                    return
                }
                out.write((v and 0x7f) or 0x80)
                v = v ushr 7
            }
        }
        fun field(number: Int, data: ByteArray): ByteArray {
            val out = java.io.ByteArrayOutputStream()
            out.write((number shl 3) or 2)
            varint(data.size, out)
            out.write(data)
            return out.toByteArray()
        }
        java.io.FileOutputStream(model, true).use { out ->
            for ((key, value) in entries) {
                // ModelProto.metadata_props = 14; StringStringEntryProto { key = 1; value = 2 }.
                out.write(field(14, field(1, key.toByteArray()) + field(2, value.toByteArray())))
            }
        }
    }

    private val installLock = Mutex()

    /** Download a voice pack once; later calls return immediately. */
    suspend fun install(pack: Pack): Boolean = withContext(Dispatchers.IO) {
        installLock.withLock {
            if (isInstalled(pack)) return@withLock true
            downloading = pack
            progress = 0f
            try {
                downloadShared()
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

    /** Loaded engines by model path; two stay loaded so a male and a female voice can alternate. */
    private val engines = LinkedHashMap<String, OfflineTts>()

    /** Load (or reuse) the engine for a voice. Heavy: call off the main thread. */
    @Synchronized
    fun load(voice: Voice): Boolean = engineFor(voice) != null

    @Synchronized
    private fun engineFor(voice: Voice): OfflineTts? {
        val path = modelFile(voice).path
        engines.remove(path)?.let {
            engines[path] = it // most recently used last
            return it
        }
        if (!isReady(voice)) return null
        while (engines.size >= 2) {
            val oldest = engines.keys.first()
            engines.remove(oldest)?.release()
        }
        val config = OfflineTtsConfig(
            model = OfflineTtsModelConfig(
                vits = OfflineTtsVitsModelConfig(
                    model = path,
                    tokens = tokensFile(voice).path,
                    lexicon = lexicon.path,
                ),
                numThreads = Runtime.getRuntime().availableProcessors().coerceIn(2, 4),
            ),
            ruleFsts = normaliser.path,
            maxNumSentences = 1,
        )
        val engine = runCatching { OfflineTts(null, config) }
            .onFailure { Log.w(TAG, "Could not load $path", it) }
            .getOrNull() ?: return null
        engines[path] = engine
        return engine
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
        val engine = engineFor(voice) ?: return null
        val started = android.os.SystemClock.elapsedRealtime()
        val audio = runCatching { engine.generate(text, voice.speaker, speed) }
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
        engines.values.forEach { it.release() }
        engines.clear()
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
