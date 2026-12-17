package com.tensei.ytxtube

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.media.AudioAttributes
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.session.MediaController
import com.google.android.gms.tasks.Task
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.util.Locale
import kotlin.coroutines.resume
import kotlin.math.abs

/** Persisted switches for the Vietnamese voice-over. */
object DubSettings {
    private const val PREFS = "mytube_dub"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_ORIGINAL = "original_volume"
    private const val KEY_VOICE_RATE = "voice_rate"
    private var prefs: SharedPreferences? = null

    var enabled by mutableStateOf(false)
        private set

    /** Level the original soundtrack drops to while the Vietnamese voice is talking (0..1). */
    var originalVolume by mutableFloatStateOf(0.2f)
        private set

    /** Extra multiplier on top of the automatic speed fitting. */
    var voiceRate by mutableFloatStateOf(1f)
        private set

    fun init(context: Context) {
        prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        enabled = prefs?.getBoolean(KEY_ENABLED, false) ?: false
        originalVolume = prefs?.getFloat(KEY_ORIGINAL, 0.2f) ?: 0.2f
        voiceRate = prefs?.getFloat(KEY_VOICE_RATE, 1f) ?: 1f
    }

    fun switchOn(on: Boolean) {
        enabled = on
        prefs?.edit()?.putBoolean(KEY_ENABLED, on)?.apply()
    }

    fun changeOriginalVolume(value: Float) {
        originalVolume = value.coerceIn(0f, 1f)
        prefs?.edit()?.putFloat(KEY_ORIGINAL, originalVolume)?.apply()
    }

    fun changeVoiceRate(value: Float) {
        voiceRate = value.coerceIn(0.7f, 1.6f)
        prefs?.edit()?.putFloat(KEY_VOICE_RATE, voiceRate)?.apply()
    }
}

/**
 * "AI" Vietnamese voice-over for foreign videos.
 *
 * Pipeline, all on the phone and without any server of our own:
 *  1. Recognise: read the video's caption tracks. The auto-generated (ASR) track tells us which
 *     language is spoken and already holds YouTube's speech recognition with timings.
 *  2. Translate: ask YouTube's timedtext endpoint for the same track auto-translated to
 *     Vietnamese (`tlang=vi`). If that is refused, translate the cues on-device with ML Kit.
 *  3. Speak: read each cue with Android's Vietnamese text-to-speech voice, speeding the voice up
 *     when a sentence would overrun its slot, and duck the original soundtrack while it talks.
 */
class VietDubber(
    private val scope: CoroutineScope,
    private val controller: () -> MediaController?,
    private val eligible: () -> Boolean,
) {
    /** Short status line shown over the video, or null. */
    var status by mutableStateOf<String?>(null)
        private set

    /** True while the voice-over for the current video is ready and running. */
    var active by mutableStateOf(false)
        private set

    private val context: Context get() = YTXTubeApplication.appContext

    private var loop: Job? = null
    private var prepareJob: Job? = null
    private var statusJob: Job? = null
    private var duckJob: Job? = null

    private var tts: TextToSpeech? = null
    private var ttsReady: Boolean? = null
    private var triedGoogleEngine = false

    private var videoId: String? = null
    private val cues = ArrayList<ParsedCue>()
    private var nextIndex = 0
    private var lastPos = -1L
    private var lastTick = 0L
    private var speaking = false
    private var utteranceSeq = 0
    private var pausedForPrep = false
    private var ducked = false

    fun start() {
        if (loop?.isActive == true) return
        loop = scope.launch(Dispatchers.Main) {
            while (isActive) {
                runCatching { tick() }.onFailure { Log.w(TAG, "tick failed", it) }
                delay(if (DubSettings.enabled) 100 else 400)
            }
        }
    }

    private fun tick() {
        val player = controller()
        if (!DubSettings.enabled || player == null || !eligible()) {
            if (videoId != null || active) reset(restoreVolume = true)
            return
        }

        val id = player.currentMediaItem?.mediaId?.takeIf { it.isNotBlank() }
        if (id != videoId) {
            reset(restoreVolume = true)
            videoId = id
            if (id != null) prepare(id)
            return
        }
        if (!active) return

        val pos = player.currentPosition
        val now = android.os.SystemClock.uptimeMillis()
        val speed = player.playbackParameters.speed.takeIf { it > 0f } ?: 1f
        val expected = if (player.isPlaying && lastPos >= 0) lastPos + ((now - lastTick) * speed).toLong() else lastPos
        if (lastPos < 0 || abs(pos - expected) > 1500) {
            // Seek, first tick, or a long stall: start again from the cue under the playhead.
            stopVoice()
            nextIndex = synchronized(cues) { cues.indexOfFirst { it.endMs > pos }.let { if (it < 0) cues.size else it } }
        }
        lastPos = pos
        lastTick = now

        if (!player.isPlaying) {
            if (speaking) stopVoice()
            return
        }

        val cue = synchronized(cues) { cues.getOrNull(nextIndex) } ?: return
        if (pos < cue.startMs - 60) return
        if (pos > cue.endMs) {
            // Missed entirely (e.g. while the voice was finishing the previous line).
            nextIndex++
            return
        }
        if (speaking && pos - cue.startMs < 900) return // let the previous sentence finish a moment

        val nextStart = synchronized(cues) { cues.getOrNull(nextIndex + 1)?.startMs } ?: (cue.endMs + 400)
        val slotMs = ((maxOf(cue.endMs, nextStart - 100) - pos) / speed).coerceAtLeast(400f)
        speak(cue.text, slotMs, speed)
        nextIndex++
    }

    // ---------------------------------------------------------------- preparation

    private fun prepare(id: String) {
        prepareJob?.cancel()
        prepareJob = scope.launch(Dispatchers.Main) {
            val player = controller() ?: return@launch
            show(I18n.t("dub_detecting", "AI đang nhận diện giọng nói…"), sticky = true)
            if (player.playWhenReady) {
                player.pause()
                pausedForPrep = true
            }

            val voiceJob = launch { ensureTts() }
            val result = withContext(Dispatchers.IO) {
                runCatching { loadVietnameseCues(id) }.getOrElse { Outcome.Failed(it.javaClass.simpleName) }
            }
            if (videoId != id) return@launch

            if (result is Outcome.Skip) {
                show(result.message)
                resumeAfterPrep()
                return@launch
            }
            if (result is Outcome.Failed) {
                Log.w(TAG, "Dub failed for $id: ${result.reason}")
                show(I18n.t("dub_failed", "Không lồng tiếng được") + (result.reason?.let { ": $it" } ?: ""))
                resumeAfterPrep()
                return@launch
            }
            val ready = result as Outcome.Ready

            voiceJob.join()
            if (ttsReady != true) {
                show(I18n.t("dub_no_voice", "Máy chưa có giọng đọc tiếng Việt – hãy tải trong cài đặt Chuyển văn bản thành giọng nói"))
                openVoiceInstaller()
                resumeAfterPrep()
                return@launch
            }

            synchronized(cues) {
                cues.clear()
                cues.addAll(ready.cues)
            }
            lastPos = -1
            active = true
            show(I18n.t("dub_ready", "Đã bật lồng tiếng Việt") + ready.note)
            resumeAfterPrep()

            ready.rest?.let { rest -> launch(Dispatchers.IO) { rest(id) } }
        }
    }

    private fun resumeAfterPrep() {
        if (pausedForPrep) {
            pausedForPrep = false
            controller()?.play()
        }
    }

    private sealed interface Outcome {
        data class Ready(
            val cues: List<ParsedCue>,
            val note: String = "",
            val rest: (suspend (String) -> Unit)? = null,
        ) : Outcome
        data class Skip(val message: String) : Outcome
        data class Failed(val reason: String?) : Outcome
    }

    private suspend fun loadVietnameseCues(id: String): Outcome {
        // Two independent sources of caption tracks: NewPipe's extraction and the InnerTube
        // player response of another client. Their URLs differ and one often works when the
        // other comes back empty.
        val fromNewPipe = CaptionTracks.get(id)
            ?: StreamCache.get(id)?.let { CaptionTracks.fromStreamInfo(it) }.orEmpty()
        val fromPlayer = runCatching { CaptionTracks.loadFromPlayer(id) }.getOrDefault(emptyList())
        val tracks = (fromNewPipe + fromPlayer).distinctBy { it.url }
        if (tracks.isEmpty()) {
            return Outcome.Skip(I18n.t("dub_no_captions", "Video không có dữ liệu giọng nói để AI nhận diện"))
        }

        val spoken = (tracks.firstOrNull { it.autoGenerated } ?: tracks.first()).languageTag.baseLanguage()
        if (spoken == "vi") return Outcome.Skip(I18n.t("dub_already_vi", "Video tiếng Việt – không cần lồng tiếng"))

        // A human-made Vietnamese subtitle is the best script we can get.
        for (track in tracks.filter { !it.autoGenerated && it.languageTag.baseLanguage() == "vi" }) {
            fetchCues(id, track.url)?.let { return Outcome.Ready(it) }
        }

        val sources = (
            tracks.filter { !it.autoGenerated && it.languageTag.baseLanguage() == spoken } +
                tracks.filter { it.autoGenerated } +
                tracks
            ).distinctBy { it.url }.take(MAX_SOURCES)

        withContext(Dispatchers.Main) { show(I18n.t("dub_translating", "Đang dịch sang tiếng Việt…"), sticky = true) }

        // 1) YouTube's own translation of the track, timings included.
        for (source in sources) {
            val vi = fetchCues(id, source.url, tlang = "vi")
            if (vi != null && looksVietnamese(vi)) return Outcome.Ready(vi)
        }
        Log.i(TAG, "timedtext translation unavailable for $id, falling back to on-device translation")

        // 2) On-device translation (Google ML Kit, free, works offline once the model is downloaded).
        var original: List<ParsedCue>? = null
        var sourceLang = spoken
        for (source in sources) {
            original = fetchCues(id, source.url)
            if (original != null) {
                sourceLang = source.languageTag.baseLanguage()
                break
            }
        }
        if (original == null) {
            return Outcome.Failed(I18n.t("dub_err_fetch", "YouTube không trả về lời thoại của video"))
        }
        if (sourceLang == "vi") return Outcome.Ready(original)
        val mlSource = TranslateLanguage.fromLanguageTag(sourceLang)
            ?: return Outcome.Skip(I18n.t("dub_unsupported", "Chưa hỗ trợ dịch ngôn ngữ của video này"))

        val translator = Translation.getClient(
            TranslatorOptions.Builder()
                .setSourceLanguage(mlSource)
                .setTargetLanguage(TranslateLanguage.VIETNAMESE)
                .build(),
        )
        withContext(Dispatchers.Main) {
            show(I18n.t("dub_model", "Đang tải gói dịch AI (chỉ lần đầu, ~30 MB)…"), sticky = true)
        }
        val downloaded = translator.downloadModelIfNeeded(DownloadConditions.Builder().build()).awaitDone(180_000)
        if (!downloaded) {
            translator.close()
            return Outcome.Failed(I18n.t("dub_err_model", "không tải được gói dịch AI, kiểm tra mạng"))
        }
        withContext(Dispatchers.Main) { show(I18n.t("dub_translating", "Đang dịch sang tiếng Việt…"), sticky = true) }

        // Translate what is about to play first so the video can start quickly; the rest follows
        // in the background and is spliced in as it arrives.
        val startPos = withContext(Dispatchers.Main) { controller()?.currentPosition ?: 0L }
        val first = original.indexOfFirst { it.endMs > startPos }.coerceAtLeast(0)
        val head = original.subList(first, minOf(original.size, first + FIRST_BATCH))
        val translatedHead = head.mapNotNull { cue -> translate(translator, cue) }
        if (translatedHead.isEmpty()) {
            translator.close()
            return Outcome.Failed(I18n.t("dub_err_translate", "dịch thất bại"))
        }

        val remaining = original.subList(0, first) + original.subList(minOf(original.size, first + FIRST_BATCH), original.size)
        return Outcome.Ready(translatedHead) { forId ->
            try {
                for (cue in remaining.sortedBy { abs(it.startMs - startPos) + if (it.startMs < startPos) 3_600_000 else 0 }) {
                    if (videoId != forId || !DubSettings.enabled) break
                    val vi = translate(translator, cue) ?: continue
                    synchronized(cues) {
                        val at = cues.indexOfFirst { it.startMs > vi.startMs }.let { if (it < 0) cues.size else it }
                        cues.add(at, vi)
                        if (at < nextIndex) nextIndex++
                    }
                }
            } finally {
                translator.close()
            }
        }
    }

    /**
     * Download and clean one caption track, or null when nothing usable came back.
     *
     * YouTube's timedtext endpoint now answers web-client caption URLs with an empty body unless
     * a PO token (`pot`) is attached, so after the plain URL we retry with the tokens the app
     * already generates for playback, and with the srv3 format as a last resort.
     */
    private fun fetchCues(videoId: String, url: String, tlang: String? = null): List<ParsedCue>? {
        val base = url.toHttpUrlOrNull()?.newBuilder()?.apply { if (tlang != null) setQueryParameter("tlang", tlang) }?.build()
            ?: return null
        val variants = buildList {
            add(base)
            if (base.queryParameter("pot") == null) {
                poTokens(videoId).forEach { add(base.newBuilder().setQueryParameter("pot", it).build()) }
            }
        }
        for (format in listOf("vtt", "srv3")) {
            for (variant in variants) {
                val target = variant.newBuilder().setQueryParameter("fmt", format).build().toString()
                val cues = prepareCues(SubtitleParser.fetchAndParse(target))
                if (cues.isNotEmpty()) return cues
            }
        }
        return null
    }

    private val tokenCache = HashMap<String, List<String>>()

    private fun poTokens(videoId: String): List<String> = synchronized(tokenCache) {
        tokenCache.getOrPut(videoId) {
            val session = Account.visitorData() ?: ("guest_" + System.currentTimeMillis())
            val result = runCatching { YTXTubeApplication.poTokens?.getWebClientPoToken(videoId, session) }.getOrNull()
            listOfNotNull(result?.playerRequestPoToken, result?.streamingDataPoToken).filter { it.isNotBlank() }.distinct()
        }
    }

    private suspend fun translate(translator: Translator, cue: ParsedCue): ParsedCue? {
        val text = translator.translate(cue.text).awaitOrNull(20_000)?.trim().orEmpty()
        return if (text.isBlank()) null else cue.copy(text = text)
    }

    /**
     * Clean a cue list for speech: drop the 10 ms "roll-up" cues and repeated lines that YouTube's
     * auto captions use, then join fragments into sentences so the voice sounds natural.
     */
    private fun prepareCues(raw: List<ParsedCue>): List<ParsedCue> {
        val recent = ArrayDeque<String>()
        val fresh = ArrayList<ParsedCue>()
        for (cue in raw.sortedBy { it.startMs }) {
            if (cue.endMs - cue.startMs < 60) continue
            val lines = cue.text.lines().map { it.replace(Regex("\\[[^\\]]*\\]"), "").trim() }.filter { it.isNotEmpty() }
            val newLines = lines.filter { it !in recent }
            newLines.forEach {
                recent.addLast(it)
                if (recent.size > 4) recent.removeFirst()
            }
            val text = newLines.joinToString(" ").replace(Regex("\\s+"), " ").trim()
            if (text.isNotEmpty() && text.any { it.isLetterOrDigit() }) fresh += ParsedCue(cue.startMs, cue.endMs, text)
        }

        val merged = ArrayList<ParsedCue>()
        for (cue in fresh) {
            val last = merged.lastOrNull()
            val canJoin = last != null &&
                cue.startMs - last.endMs < 350 &&
                cue.endMs - last.startMs < 7_000 &&
                last.text.length + cue.text.length < 180 &&
                last.text.last() !in ".?!…。？！"
            if (canJoin) {
                merged[merged.lastIndex] = ParsedCue(last!!.startMs, maxOf(last.endMs, cue.endMs), last.text + " " + cue.text)
            } else {
                merged += cue
            }
        }
        // Overlapping auto-caption timings: end each cue where the next one starts.
        for (i in 0 until merged.size - 1) {
            val a = merged[i]
            val b = merged[i + 1]
            if (a.endMs > b.startMs) merged[i] = a.copy(endMs = maxOf(a.startMs + 300, b.startMs))
        }
        return merged
    }

    private fun looksVietnamese(cues: List<ParsedCue>): Boolean {
        val sample = cues.take(30).joinToString(" ") { it.text }.lowercase()
        if (sample.isBlank()) return false
        val marked = sample.count { it in VI_MARKS }
        val letters = sample.count { it.isLetter() }.coerceAtLeast(1)
        return marked.toFloat() / letters > 0.05f
    }

    // ---------------------------------------------------------------- voice

    private suspend fun ensureTts() {
        if (ttsReady == true && tts != null) return
        val ok = initEngine(null)
        if (!ok && !triedGoogleEngine) {
            triedGoogleEngine = true
            val google = "com.google.android.tts"
            val hasGoogle = runCatching { tts?.engines?.any { it.name == google } }.getOrNull() == true
            if (hasGoogle && tts?.defaultEngine != google) {
                tts?.shutdown()
                tts = null
                initEngine(google)
            }
        }
    }

    private suspend fun initEngine(engine: String?): Boolean {
        val result = withTimeoutOrNull(8_000) {
            suspendCancellableCoroutine { cont ->
                val listener = TextToSpeech.OnInitListener { code -> if (cont.isActive) cont.resume(code) }
                tts = if (engine == null) TextToSpeech(context, listener) else TextToSpeech(context, listener, engine)
            }
        }
        val engineReady = result == TextToSpeech.SUCCESS
        val t = tts
        if (!engineReady || t == null) {
            ttsReady = false
            return false
        }
        val vi = Locale.forLanguageTag("vi-VN")
        val lang = t.setLanguage(vi)
        if (lang == TextToSpeech.LANG_MISSING_DATA || lang == TextToSpeech.LANG_NOT_SUPPORTED) {
            ttsReady = false
            return false
        }
        pickVoice(t)
        t.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build(),
        )
        t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {
                scope.launch(Dispatchers.Main) { speaking = true; duck(true) }
            }

            override fun onDone(utteranceId: String?) = finished(utteranceId)

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) = finished(utteranceId)

            override fun onStop(utteranceId: String?, interrupted: Boolean) = finished(utteranceId)
        })
        ttsReady = true
        return true
    }

    private fun finished(utteranceId: String?) {
        scope.launch(Dispatchers.Main) {
            if (utteranceId != "dub-$utteranceSeq") return@launch
            speaking = false
            delay(450)
            if (!speaking) duck(false)
        }
    }

    /** Prefer an installed, good-quality Vietnamese voice so there is no network lag. */
    private fun pickVoice(t: TextToSpeech) {
        val voices: Set<Voice> = runCatching { t.voices }.getOrNull().orEmpty()
        val best = voices
            .filter { it.locale.language == "vi" && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty() }
            .sortedWith(compareBy<Voice> { it.isNetworkConnectionRequired }.thenByDescending { it.quality })
            .firstOrNull()
        if (best != null) runCatching { t.setVoice(best) }
    }

    private fun speak(text: String, slotMs: Float, playbackSpeed: Float) {
        val t = tts ?: return
        // Vietnamese is written one syllable per word; a TTS voice reads ~4.6 syllables/s at 1.0×.
        val syllables = text.split(' ').count { it.any(Char::isLetterOrDigit) }.coerceAtLeast(1)
        val naturalMs = syllables / 4.6f * 1000f
        val fit = (naturalMs / slotMs).coerceIn(1f, 1.9f)
        val rate = (fit * DubSettings.voiceRate * playbackSpeed.coerceIn(0.5f, 2f)).coerceIn(0.6f, 2.6f)
        t.setSpeechRate(rate)
        utteranceSeq++
        val params = Bundle().apply { putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1f) }
        t.speak(text, TextToSpeech.QUEUE_FLUSH, params, "dub-$utteranceSeq")
        speaking = true
        duck(true)
    }

    private fun stopVoice() {
        if (speaking) runCatching { tts?.stop() }
        speaking = false
        duck(false)
    }

    private fun duck(down: Boolean) {
        val target = if (down) DubSettings.originalVolume else 1f
        if (down == ducked && duckJob?.isActive != true) {
            // Already there; still follow slider changes while ducked.
            if (down) controller()?.let { if (abs(it.volume - target) > 0.01f) it.volume = target }
            return
        }
        ducked = down
        duckJob?.cancel()
        duckJob = scope.launch(Dispatchers.Main) {
            val player = controller() ?: return@launch
            val from = player.volume
            val steps = 8
            for (i in 1..steps) {
                player.volume = from + (target - from) * i / steps
                delay(25)
            }
        }
    }

    // ---------------------------------------------------------------- misc

    private fun show(message: String, sticky: Boolean = false) {
        status = message
        statusJob?.cancel()
        if (!sticky) {
            statusJob = scope.launch(Dispatchers.Main) {
                delay(3_500)
                status = null
            }
        }
    }

    private fun openVoiceInstaller() {
        runCatching {
            context.startActivity(
                Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        }
    }

    private fun reset(restoreVolume: Boolean) {
        prepareJob?.cancel()
        prepareJob = null
        if (pausedForPrep) resumeAfterPrep()
        runCatching { tts?.stop() }
        speaking = false
        active = false
        videoId = null
        synchronized(cues) { cues.clear() }
        nextIndex = 0
        lastPos = -1
        if (status != null && statusJob?.isActive != true) status = null
        if (restoreVolume) {
            ducked = true
            duck(false)
        }
    }

    fun release() {
        reset(restoreVolume = true)
        loop?.cancel()
        runCatching { tts?.shutdown() }
        tts = null
        ttsReady = null
    }

    companion object {
        private const val TAG = "TTubeDub"
        private const val FIRST_BATCH = 12
        private const val MAX_SOURCES = 3
        private const val VI_MARKS = "ăâđêôơưáàảãạắằẳẵặấầẩẫậéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ"
    }
}

private fun String.baseLanguage(): String = substringBefore('-').substringBefore('_').lowercase(Locale.ROOT)

private suspend fun <T> Task<T>.awaitOrNull(timeoutMs: Long): T? = withTimeoutOrNull(timeoutMs) {
    suspendCancellableCoroutine { cont ->
        addOnSuccessListener { value -> if (cont.isActive) cont.resume(value) }
        addOnFailureListener { error ->
            Log.w("TTubeDub", "ML Kit task failed", error)
            if (cont.isActive) cont.resume(null)
        }
        addOnCanceledListener { if (cont.isActive) cont.resume(null) }
    }
}

private suspend fun <T> Task<T>.awaitDone(timeoutMs: Long): Boolean = withTimeoutOrNull(timeoutMs) {
    suspendCancellableCoroutine { cont ->
        addOnSuccessListener { if (cont.isActive) cont.resume(true) }
        addOnFailureListener { error ->
            Log.w("TTubeDub", "ML Kit task failed", error)
            if (cont.isActive) cont.resume(false)
        }
        addOnCanceledListener { if (cont.isActive) cont.resume(false) }
    }
} ?: false
