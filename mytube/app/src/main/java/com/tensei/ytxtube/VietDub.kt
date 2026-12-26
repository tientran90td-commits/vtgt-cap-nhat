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
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.asCoroutineDispatcher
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
    private const val KEY_VOICE = "voice"
    private const val KEY_LEAD = "lead_ms"
    private const val KEY_GENDER = "gender_aware"
    private const val KEY_MALE = "male_voice"
    private var prefs: SharedPreferences? = null

    var enabled by mutableStateOf(true)
        private set

    /** Level the original soundtrack drops to while the Vietnamese voice is talking (0..1). */
    var originalVolume by mutableFloatStateOf(0.2f)
        private set

    /** [OfflineVoices.SYSTEM] for the phone's own TTS, otherwise an [OfflineVoices.Voice] id. */
    var voiceId by mutableStateOf(OfflineVoices.SYSTEM)
        private set

    /** Start each sentence this many ms early (negative: later), to line the voice up by ear. */
    var leadMs by mutableStateOf(0)
        private set

    /** Extra multiplier on top of the automatic speed fitting. */
    var voiceRate by mutableFloatStateOf(1f)
        private set

    /** Tell male from female speakers and read men's lines with [maleVoiceId]. */
    var genderAware by mutableStateOf(true)
        private set

    /** Offline voice for male speakers ([voiceId] reads everyone else). */
    var maleVoiceId by mutableStateOf("nam")
        private set

    fun switchGender(on: Boolean) {
        genderAware = on
        prefs?.edit()?.putBoolean(KEY_GENDER, on)?.apply()
    }

    fun changeMaleVoice(id: String) {
        maleVoiceId = id
        prefs?.edit()?.putString(KEY_MALE, id)?.apply()
    }

    fun init(context: Context) {
        prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        genderAware = prefs?.getBoolean(KEY_GENDER, true) ?: true
        maleVoiceId = prefs?.getString(KEY_MALE, "nam") ?: "nam"
        enabled = prefs?.getBoolean(KEY_ENABLED, true) ?: true
        originalVolume = prefs?.getFloat(KEY_ORIGINAL, 0.2f) ?: 0.2f
        voiceRate = prefs?.getFloat(KEY_VOICE_RATE, 1f) ?: 1f
        voiceId = prefs?.getString(KEY_VOICE, OfflineVoices.SYSTEM) ?: OfflineVoices.SYSTEM
        leadMs = prefs?.getInt(KEY_LEAD, 0) ?: 0
    }

    fun switchOn(on: Boolean) {
        enabled = on
        prefs?.edit()?.putBoolean(KEY_ENABLED, on)?.apply()
    }

    fun changeOriginalVolume(value: Float) {
        originalVolume = value.coerceIn(0f, 1f)
        prefs?.edit()?.putFloat(KEY_ORIGINAL, originalVolume)?.apply()
    }

    fun changeLead(ms: Int) {
        leadMs = ms.coerceIn(-2_000, 2_000)
        prefs?.edit()?.putInt(KEY_LEAD, leadMs)?.apply()
    }

    fun changeVoice(id: String) {
        voiceId = id
        prefs?.edit()?.putString(KEY_VOICE, id)?.apply()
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
 *  2. Translate: cut the words into sentences and translate them in batches with Google
 *     Translate; if that is unreachable, translate on-device with ML Kit. (YouTube's own
 *     `tlang=vi` caption translation is rate-limited with HTTP 429, so it is not used.)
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

    /** Offline (sherpa-onnx) voice in use, or null for the phone's TTS. */
    private var offlineVoice: OfflineVoices.Voice? = null
    private var voiceError: String? = null
    private val clips = ClipPlayer()
    private val synth = java.util.concurrent.Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val pending = HashMap<Long, Deferred<OfflineVoices.Clip?>>()

    /** Voice for male speakers when the speaker's gender is followed, else null. */
    private var maleVoice: OfflineVoices.Voice? = null
    private var lastGender = SpeakerPitch.Gender.FEMALE

    /** Key of a prefetched clip: the sentence start, negated for the male voice. */
    private fun clipKey(cue: ParsedCue, male: Boolean) = if (male) -(cue.startMs + 1) else cue.startMs

    private val followsGender: Boolean
        get() = DubSettings.genderAware && maleVoice != null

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
            if (lastPos >= 0) clearPending()
            stopVoice()
            nextIndex = synchronized(cues) { cues.indexOfFirst { it.endMs > pos }.let { if (it < 0) cues.size else it } }
        }
        lastPos = pos
        lastTick = now

        if (!player.isPlaying) {
            if (speaking) stopVoice()
            return
        }
        prefetch(pos)

        // "at" is the video time the voice should be at now, shifted by the user's timing offset.
        val at = pos + DubSettings.leadMs
        val cue = synchronized(cues) { cues.getOrNull(nextIndex) } ?: return
        if (at < cue.startMs - 60) return
        if (at > cue.endMs) {
            // Missed entirely (e.g. while the voice was finishing the previous line).
            nextIndex++
            return
        }
        if (speaking && at - cue.startMs < 1_500) return // let the previous sentence finish

        // Listen to the first moments of the sentence to hear whether a man or a woman speaks.
        var male = false
        if (followsGender) {
            val decideAt = minOf(cue.startMs + GENDER_LISTEN_MS, maxOf(cue.startMs, cue.endMs - 300))
            if (pos < decideAt) return
            lastGender = SpeakerPitch.gender(GENDER_WINDOW_MS) ?: lastGender
            male = lastGender == SpeakerPitch.Gender.MALE
        }

        val nextStart = synchronized(cues) { cues.getOrNull(nextIndex + 1)?.startMs } ?: (cue.endMs + 400)
        val slotEnd = maxOf(cue.endMs, nextStart - 100)
        speak(cue, slotEnd, speed, male)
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

            val voiceJob = launch { ensureVoice() }
            val result = withContext(Dispatchers.IO) {
                runCatching { loadVietnameseCues(id) }.getOrElse { Outcome.Failed(it.javaClass.simpleName) }
            }
            if (videoId != id) return@launch

            if (result is Outcome.Skip) {
                show(result.message, durationMs = 6_000)
                resumeAfterPrep()
                return@launch
            }
            if (result is Outcome.Failed) {
                Log.w(TAG, "Dub failed for $id: ${result.reason}")
                show(I18n.t("dub_failed", "Không lồng tiếng được") + (result.reason?.let { ": $it" } ?: ""), durationMs = 9_000)
                resumeAfterPrep()
                return@launch
            }
            val ready = result as Outcome.Ready

            voiceJob.join()
            if (ttsReady != true) {
                val offlineProblem = voiceError
                if (offlineProblem != null) {
                    show(offlineProblem, durationMs = 9_000)
                } else {
                    show(noVoiceMessage(), durationMs = 9_000)
                    openVoiceInstaller()
                }
                resumeAfterPrep()
                return@launch
            }

            synchronized(cues) {
                cues.clear()
                cues.addAll(ready.cues)
            }
            lastPos = -1
            active = true
            offlineVoice?.let { voice ->
                // Have the first sentences ready before the video starts, so they are on time.
                show(I18n.t("dub_voice_warmup", "Đang chuẩn bị giọng đọc…"), sticky = true)
                val start = controller()?.currentPosition ?: 0L
                val first = synchronized(cues) { cues.filter { it.endMs > start }.take(2) }
                first.forEach { cue -> pending.getOrPut(cue.startMs) { synthAsync(voice, cue) } }
                withTimeoutOrNull(8_000) { first.forEach { cue -> pending[cue.startMs]?.await() } }
                if (videoId != id) return@launch
            }
            spokenCount = 0
            readyCount = 0
            lagAverage = -1f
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
        // Two independent sources of caption tracks: the InnerTube player response of a mobile
        // client (its URLs download without a PO token) and NewPipe's extraction.
        val fromPlayer = runCatching { CaptionTracks.loadFromPlayer(id) }.getOrDefault(emptyList())
        val fromNewPipe = CaptionTracks.get(id)
            ?: StreamCache.get(id)?.let { CaptionTracks.fromStreamInfo(it) }.orEmpty()
        val tracks = (fromPlayer + fromNewPipe).distinctBy { it.url }
        if (tracks.isEmpty()) {
            return Outcome.Skip(I18n.t("dub_no_captions", "Video không có dữ liệu giọng nói để AI nhận diện"))
        }

        val spoken = (tracks.firstOrNull { it.autoGenerated } ?: tracks.first()).languageTag.baseLanguage()
        if (spoken == "vi") return Outcome.Skip(I18n.t("dub_already_vi", "Video tiếng Việt – không cần lồng tiếng"))

        // A human-made Vietnamese subtitle is the best script we can get.
        for (track in tracks.filter { !it.autoGenerated && it.languageTag.baseLanguage() == "vi" }) {
            fetchCues(id, track.url)?.let { return Outcome.Ready(it) }
        }

        // The words actually spoken: a human transcript in the spoken language, else YouTube's
        // speech recognition (ASR) track, else any track.
        val sources = (
            tracks.filter { !it.autoGenerated && it.languageTag.baseLanguage() == spoken } +
                tracks.filter { it.autoGenerated } +
                tracks
            ).distinctBy { it.url }.take(MAX_SOURCES)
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

        withContext(Dispatchers.Main) { show(I18n.t("dub_translating", "Đang dịch sang tiếng Việt…"), sticky = true) }

        // Translate what is about to play first so the video can start quickly; the rest follows
        // in the background and is spliced in as it arrives.
        val engine = DubTranslator(sourceLang)
        val startPos = withContext(Dispatchers.Main) { controller()?.currentPosition ?: 0L }
        val first = original.indexOfFirst { it.endMs > startPos }.coerceAtLeast(0)
        val headEnd = minOf(original.size, first + FIRST_BATCH)
        val translatedHead = engine.translate(original.subList(first, headEnd))
        if (translatedHead.isNullOrEmpty()) {
            engine.close()
            return Outcome.Failed(engine.error ?: I18n.t("dub_err_translate", "dịch thất bại"))
        }

        val remaining = original.subList(headEnd, original.size) + original.subList(0, first)
        return Outcome.Ready(translatedHead) { forId ->
            try {
                for (chunk in remaining.chunked(FIRST_BATCH)) {
                    if (videoId != forId || !DubSettings.enabled) break
                    val done = engine.translate(chunk) ?: continue
                    synchronized(cues) {
                        for (vi in done) {
                            val at = cues.indexOfFirst { it.startMs > vi.startMs }.let { if (it < 0) cues.size else it }
                            cues.add(at, vi)
                            if (at < nextIndex) nextIndex++
                        }
                    }
                }
            } finally {
                engine.close()
            }
        }
    }

    /**
     * Translation to Vietnamese. Google Translate's public endpoint first (fast, good quality,
     * dozens of sentences per request); Google ML Kit on-device translation when that is
     * unreachable (downloads a ~30 MB model once, then works offline).
     */
    private inner class DubTranslator(private val sourceLang: String) {
        private var onlineFailures = 0
        private var offline: Translator? = null
        private var offlineBroken = false
        var error: String? = null
            private set

        suspend fun translate(batch: List<ParsedCue>): List<ParsedCue>? {
            if (batch.isEmpty()) return emptyList()
            if (onlineFailures < 2) {
                val online = withContext(Dispatchers.IO) { runCatching { translateOnline(batch.map { it.text }) }.getOrNull() }
                if (online != null) {
                    onlineFailures = 0
                    return batch.zip(online) { cue, text -> cue.copy(text = text.trim()) }.filter { it.text.isNotBlank() }
                }
                onlineFailures++
            }
            val t = offlineTranslator() ?: return null
            return batch.mapNotNull { cue -> translate(t, cue) }
        }

        private fun translateOnline(texts: List<String>): List<String>? {
            val out = ArrayList<String>(texts.size)
            var group = ArrayList<String>()
            var size = 0
            fun flush(): Boolean {
                if (group.isEmpty()) return true
                val lines = googleTranslate(group) ?: return false
                out.addAll(lines)
                group = ArrayList()
                size = 0
                return true
            }
            for (text in texts) {
                if (size + text.length > ONLINE_CHARS && !flush()) return null
                group.add(text.replace('\n', ' '))
                size += text.length + 1
            }
            if (!flush()) return null
            return out.takeIf { it.size == texts.size }
        }

        /** One request: lines joined by newlines come back translated line by line. */
        private fun googleTranslate(lines: List<String>): List<String>? {
            val url = okhttp3.HttpUrl.Builder()
                .scheme("https")
                .host("translate.googleapis.com")
                .addPathSegments("translate_a/single")
                .addQueryParameter("client", "gtx")
                .addQueryParameter("sl", "auto")
                .addQueryParameter("tl", "vi")
                .addQueryParameter("dt", "t")
                .addQueryParameter("q", lines.joinToString("\n"))
                .build()
            val request = okhttp3.Request.Builder().url(url).header("User-Agent", Net.USER_AGENT).build()
            Net.client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    Log.w(TAG, "translate HTTP ${response.code}")
                    return null
                }
                val segments = org.json.JSONArray(response.body?.string().orEmpty()).optJSONArray(0) ?: return null
                val text = buildString {
                    for (i in 0 until segments.length()) append(segments.optJSONArray(i)?.optString(0).orEmpty())
                }
                val translated = text.split('\n')
                if (translated.size == lines.size) return translated
                Log.w(TAG, "translate returned ${translated.size} lines for ${lines.size}")
                // Line structure lost: fall back to one request per line for this group.
                return lines.map { line -> googleTranslate(listOf(line))?.firstOrNull() ?: return null }
            }
        }

        private suspend fun offlineTranslator(): Translator? {
            offline?.let { return it }
            if (offlineBroken) return null
            val mlSource = TranslateLanguage.fromLanguageTag(sourceLang)
            if (mlSource == null) {
                offlineBroken = true
                error = I18n.t("dub_unsupported", "chưa hỗ trợ dịch ngôn ngữ của video này")
                return null
            }
            val t = Translation.getClient(
                TranslatorOptions.Builder()
                    .setSourceLanguage(mlSource)
                    .setTargetLanguage(TranslateLanguage.VIETNAMESE)
                    .build(),
            )
            withContext(Dispatchers.Main) {
                show(I18n.t("dub_model", "Đang tải gói dịch AI (chỉ lần đầu, ~30 MB)…"), sticky = true)
            }
            val ok = t.downloadModelIfNeeded(DownloadConditions.Builder().build()).awaitDone(180_000)
            withContext(Dispatchers.Main) { show(I18n.t("dub_translating", "Đang dịch sang tiếng Việt…"), sticky = true) }
            if (!ok) {
                t.close()
                offlineBroken = true
                error = I18n.t("dub_err_model", "không kết nối được dịch vụ dịch, kiểm tra mạng")
                return null
            }
            offline = t
            return t
        }

        fun close() {
            offline?.close()
            offline = null
        }
    }

    /** Download and clean one caption track, or null when nothing usable came back. */
    private fun fetchCues(videoId: String, url: String): List<ParsedCue>? {
        val base = url.toHttpUrlOrNull() ?: return null
        for (format in listOf("vtt", "srv3")) {
            val plain = base.newBuilder().setQueryParameter("fmt", format).build()
            prepareCues(SubtitleParser.fetchAndParse(plain.toString())).takeIf { it.isNotEmpty() }?.let { return it }
            // Web-client caption URLs come back empty without a PO token.
            if (base.queryParameter("pot") == null) {
                for (token in poTokens(videoId)) {
                    val withToken = plain.newBuilder().setQueryParameter("pot", token).build()
                    prepareCues(SubtitleParser.fetchAndParse(withToken.toString())).takeIf { it.isNotEmpty() }?.let { return it }
                }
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
     * Turn caption cues into spoken sentences. YouTube's auto captions roll up (each cue repeats
     * the previous line and the punctuation lands at the start of the next cue), so we drop
     * repeated lines, spread each cue's words over its time span, and re-cut at sentence ends
     * (or every ~7 s when there is no punctuation).
     */
    private fun prepareCues(raw: List<ParsedCue>): List<ParsedCue> {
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

        val sentences = ArrayList<ParsedCue>()
        var current = ArrayList<Word>()
        fun close() {
            if (current.isEmpty()) return
            val text = current.joinToString(" ") { it.text }
            if (text.any { it.isLetterOrDigit() }) sentences += ParsedCue(current.first().start, current.last().end, text)
            current = ArrayList()
        }
        for (word in words) {
            if (current.isNotEmpty() && word.start - current.last().end > 1_200) close()
            current.add(word)
            val duration = current.last().end - current.first().start
            if ((word.text.last() in ".?!…。？！" && duration >= 1_200) || duration > 7_000) close()
        }
        close()
        return sentences
    }

    // ---------------------------------------------------------------- voice

    /** Engine and voice in use, shown in the settings sheet. */
    var voiceLabel by mutableStateOf<String?>(null)
        private set
    private var googleTtsInstalled = false

    /** Make the chosen voice ready: an offline voice (downloaded once) or the phone's TTS. */
    private suspend fun ensureVoice() {
        ensureMainVoice()
        ensureMaleVoice()
    }

    /** The offline voice for male speakers, downloaded when needed; null when not used. */
    private suspend fun ensureMaleVoice() {
        val wanted = OfflineVoices.find(DubSettings.maleVoiceId)?.takeIf { DubSettings.genderAware && it.id != DubSettings.voiceId }
        if (wanted == null) {
            maleVoice = null
            return
        }
        if (maleVoice == wanted) return
        if (!OfflineVoices.isReady(wanted)) {
            withContext(Dispatchers.Main) {
                show(
                    I18n.t("dub_voice_download", "Đang tải giọng") + " nam ${wanted.name} (${OfflineVoices.downloadMb(wanted)} MB, " +
                        I18n.t("dub_once", "chỉ lần đầu") + ")…",
                    sticky = true,
                )
            }
            if (!OfflineVoices.prepare(wanted)) {
                maleVoice = null
                return
            }
        }
        maleVoice = wanted.takeIf { withContext(synth) { OfflineVoices.load(it) } }
    }

    private suspend fun ensureMainVoice() {
        val wanted = OfflineVoices.find(DubSettings.voiceId)
        if (wanted == null) {
            offlineVoice = null
            voiceError = null
            ensureTts()
            return
        }
        if (offlineVoice == wanted && ttsReady == true) return
        voiceError = null
        if (!OfflineVoices.isReady(wanted)) {
            withContext(Dispatchers.Main) {
                show(
                    I18n.t("dub_voice_download", "Đang tải giọng") + " ${wanted.name} (${OfflineVoices.downloadMb(wanted)} MB, " +
                        I18n.t("dub_once", "chỉ lần đầu") + ")…",
                    sticky = true,
                )
            }
            if (!OfflineVoices.prepare(wanted)) {
                offlineVoice = null
                ttsReady = false
                voiceError = I18n.t("dub_voice_download_failed", "Không tải được giọng") + " ${wanted.name}, " +
                    I18n.t("dub_check_network", "kiểm tra mạng rồi bấm Thử lại")
                return
            }
        }
        val loaded = withContext(synth) { OfflineVoices.load(wanted) }
        offlineVoice = wanted.takeIf { loaded }
        ttsReady = loaded
        voiceLabel = "${wanted.name} · offline"
        if (!loaded) voiceError = I18n.t("dub_voice_load_failed", "Không mở được giọng") + " ${wanted.name}"
    }

    /** Called by the sheet when the user picks another voice. */
    fun onVoiceChanged(testMale: Boolean = false) {
        stopVoice()
        clearPending()
        offlineVoice = null
        maleVoice = null
        ttsReady = null
        voiceLabel = null
        if (DubSettings.voiceId != OfflineVoices.SYSTEM) runCatching { tts?.shutdown() }.also { tts = null }
        scope.launch(Dispatchers.Main) {
            ensureVoice()
            val male = maleVoice
            if (testMale && male != null) {
                val sample = I18n.t("dub_sample_male", "Xin chào, đây là giọng nam lồng tiếng của TTube.")
                val clip = withContext(synth) { OfflineVoices.synthesize(male, sample, DubSettings.voiceRate) }
                if (clip != null) clips.play(clip, 1f) {}
                return@launch
            }
            if (!testMale) testVoice()
        }
    }

    private fun synthAsync(voice: OfflineVoices.Voice, cue: ParsedCue): Deferred<OfflineVoices.Clip?> =
        scope.async(synth) { OfflineVoices.synthesize(voice, cue.text, DubSettings.voiceRate) }

    /** Synthesize the next few sentences ahead of time so each one starts on cue. */
    private fun prefetch(pos: Long) {
        val main = offlineVoice
        val male = maleVoice.takeIf { followsGender }
        if (main == null && male == null) return
        val upcoming = synchronized(cues) { (nextIndex until minOf(cues.size, nextIndex + PREFETCH)).map { cues[it] } }
        for (cue in upcoming) {
            if (main != null && clipKey(cue, false) !in pending) pending[clipKey(cue, false)] = synthAsync(main, cue)
            if (male != null && clipKey(cue, true) !in pending) pending[clipKey(cue, true)] = synthAsync(male, cue)
        }
        val stale = pending.keys.filter { (if (it < 0) -it - 1 else it) < pos - 3_000 }
        for (key in stale) pending.remove(key)?.cancel()
    }

    private fun clearPending() {
        pending.values.forEach { it.cancel() }
        pending.clear()
    }

    private fun speakOffline(voice: OfflineVoices.Voice, cue: ParsedCue, slotEnd: Long, playbackSpeed: Float, male: Boolean = false) {
        utteranceSeq++
        val seq = utteranceSeq
        speaking = true
        duck(true)
        val prefetched = pending.remove(clipKey(cue, male))
        val job = prefetched ?: synthAsync(voice, cue)
        scope.launch(Dispatchers.Main) {
            val clip = runCatching { job.await() }.getOrNull()
            if (seq != utteranceSeq) return@launch
            val at = (controller()?.currentPosition ?: 0L) + DubSettings.leadMs
            if (clip == null || at > cue.endMs + 1_500) {
                finished("dub-$seq")
                return@launch
            }
            val lag = (at - cue.startMs).coerceAtLeast(0L)
            recordLag(lag, prefetched != null && prefetched.isCompleted)
            // Keep each sentence inside what is left of its slot; past ~1.35× it is hard to follow.
            val leftMs = ((slotEnd - at) / playbackSpeed).coerceAtLeast(400f)
            val fit = (clip.durationMs / leftMs).coerceIn(1f, 1.35f)
            clips.play(clip, (fit * playbackSpeed).coerceIn(0.5f, 2.5f)) { finished("dub-$seq") }
        }
    }

    /** How late sentences start on average, for the settings sheet. */
    var timing by mutableStateOf<String?>(null)
        private set
    private var lagAverage = -1f
    private var readyCount = 0
    private var spokenCount = 0

    private fun recordLag(lagMs: Long, wasReady: Boolean) {
        lagAverage = if (lagAverage < 0) lagMs.toFloat() else lagAverage * 0.8f + lagMs * 0.2f
        spokenCount++
        if (wasReady) readyCount++
        timing = I18n.t("dub_lag", "Độ trễ giọng đọc") + ": " + String.format(Locale.US, "%.1f s", lagAverage / 1000f) +
            " · " + I18n.t("dub_ready_ahead", "tạo sẵn") + " $readyCount/$spokenCount " + I18n.t("dub_sentences", "câu") +
            " · " + I18n.t("dub_synth_speed", "tốc độ tạo") + " " + String.format(Locale.US, "%.2f×", OfflineVoices.realTimeFactor)
    }

    /**
     * Find an engine that really has a Vietnamese voice. Many phones (Xiaomi, Oppo, …) ship a
     * default engine that claims to accept any language and then reads Vietnamese text with a
     * Chinese or English voice, which sounds like gibberish. So Google's engine is tried first,
     * and an engine only counts when it lists an installed voice whose locale is Vietnamese.
     */
    private suspend fun ensureTts() {
        if (ttsReady == true && tts != null) return
        runCatching { tts?.shutdown() }
        tts = null
        voiceLabel = null

        val probe = createEngine(null)
        if (probe == null) {
            ttsReady = false
            return
        }
        val engines = runCatching { probe.engines }.getOrNull().orEmpty()
        googleTtsInstalled = engines.any { it.name == GOOGLE_TTS }
        val default = runCatching { probe.defaultEngine }.getOrNull()
        val order = (listOf(GOOGLE_TTS, default) + engines.map { it.name })
            .filterNotNull()
            .distinct()
            .filter { name -> engines.any { it.name == name } }

        var current: TextToSpeech? = probe
        var currentName = default
        for (name in order) {
            val engine = (
                if (name == currentName && current != null) {
                    current
                } else {
                    runCatching { current?.shutdown() }
                    current = null
                    createEngine(name)?.also {
                        current = it
                        currentName = name
                    }
                }
                ) ?: continue
            val voice = vietnameseVoice(engine) ?: continue
            configure(engine)
            tts = engine
            ttsReady = true
            val label = engines.firstOrNull { it.name == name }?.label ?: name
            voiceLabel = "$label · ${voice.name}"
            Log.i(TAG, "Using TTS engine $name voice ${voice.name}")
            return
        }
        runCatching { current?.shutdown() }
        ttsReady = false
    }

    private suspend fun createEngine(engine: String?): TextToSpeech? {
        var created: TextToSpeech? = null
        val result = withTimeoutOrNull(8_000) {
            suspendCancellableCoroutine { cont ->
                val listener = TextToSpeech.OnInitListener { code -> if (cont.isActive) cont.resume(code) }
                created = if (engine == null) TextToSpeech(context, listener) else TextToSpeech(context, listener, engine)
            }
        }
        if (result != TextToSpeech.SUCCESS) {
            runCatching { created?.shutdown() }
            return null
        }
        return created
    }

    /** Select and return an installed Vietnamese voice, or null when the engine has none. */
    private fun vietnameseVoice(t: TextToSpeech): Voice? {
        val vi = Locale.forLanguageTag("vi-VN")
        if (runCatching { t.isLanguageAvailable(vi) }.getOrDefault(TextToSpeech.LANG_NOT_SUPPORTED) < TextToSpeech.LANG_AVAILABLE) return null
        val voices: Set<Voice> = runCatching { t.voices }.getOrNull().orEmpty()
        val best = voices
            .filter { it.locale.language == "vi" && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty() }
            .sortedWith(compareBy<Voice> { it.isNetworkConnectionRequired }.thenByDescending { it.quality })
            .firstOrNull() ?: return null
        runCatching { t.setLanguage(vi) }
        if (runCatching { t.setVoice(best) }.getOrDefault(TextToSpeech.ERROR) != TextToSpeech.SUCCESS) return null
        return best.takeIf { t.voice?.locale?.language == "vi" }
    }

    private fun configure(t: TextToSpeech) {
        t.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build(),
        )
        t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {
                if (utteranceId == SAMPLE_ID) return
                scope.launch(Dispatchers.Main) { speaking = true; duck(true) }
            }

            override fun onDone(utteranceId: String?) = finished(utteranceId)

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) = finished(utteranceId)

            override fun onStop(utteranceId: String?, interrupted: Boolean) = finished(utteranceId)
        })
    }

    /** "Nghe thử" in the settings sheet. */
    fun testVoice() {
        scope.launch(Dispatchers.Main) {
            val sample = I18n.t("dub_sample", "Xin chào, đây là giọng lồng tiếng Việt của TTube.")
            if (OfflineVoices.find(DubSettings.voiceId) != null) {
                ensureVoice()
                val voice = offlineVoice
                if (voice == null) {
                    show(voiceError ?: I18n.t("dub_failed", "Không lồng tiếng được"), durationMs = 9_000)
                    return@launch
                }
                val clip = withContext(synth) { OfflineVoices.synthesize(voice, sample, DubSettings.voiceRate) }
                if (clip != null) clips.play(clip, 1f) {}
                return@launch
            }
            ensureTts()
            val t = tts
            if (ttsReady != true || t == null) {
                show(noVoiceMessage(), durationMs = 9_000)
                openVoiceInstaller()
                return@launch
            }
            t.setSpeechRate(DubSettings.voiceRate)
            t.speak(
                I18n.t("dub_sample", "Xin chào, đây là giọng lồng tiếng Việt của TTube."),
                TextToSpeech.QUEUE_FLUSH,
                Bundle(),
                SAMPLE_ID,
            )
        }
    }

    private fun noVoiceMessage(): String =
        if (googleTtsInstalled) {
            I18n.t("dub_no_voice_google", "Cần tải giọng Tiếng Việt cho \"Dịch vụ giọng nói của Google\" rồi bấm Thử lại")
        } else {
            I18n.t("dub_no_voice", "Máy chưa có giọng đọc tiếng Việt – hãy cài \"Dịch vụ giọng nói của Google\" rồi bấm Thử lại")
        }

    private fun finished(utteranceId: String?) {
        scope.launch(Dispatchers.Main) {
            if (utteranceId != "dub-$utteranceSeq") return@launch
            speaking = false
            delay(450)
            if (!speaking) duck(false)
        }
    }

    private fun speak(cue: ParsedCue, slotEnd: Long, playbackSpeed: Float, male: Boolean = false) {
        if (male) maleVoice?.let { voice ->
            speakOffline(voice, cue, slotEnd, playbackSpeed, male = true)
            return
        }
        offlineVoice?.let { voice ->
            speakOffline(voice, cue, slotEnd, playbackSpeed)
            return
        }
        val at = (controller()?.currentPosition ?: cue.startMs) + DubSettings.leadMs
        val slotMs = ((slotEnd - at) / playbackSpeed).coerceAtLeast(400f)
        val text = cue.text
        val t = tts ?: return
        // Vietnamese is written one syllable per word; a TTS voice reads ~4 syllables/s at 1.0×.
        // Speed up only a little when a sentence is long: past ~1.4× the voice turns to chatter.
        val syllables = text.split(' ').count { it.any(Char::isLetterOrDigit) }.coerceAtLeast(1)
        val naturalMs = syllables / 4.0f * 1000f
        val fit = (naturalMs / slotMs).coerceIn(1f, 1.4f)
        val rate = (fit * DubSettings.voiceRate * playbackSpeed.coerceIn(0.5f, 2f)).coerceIn(0.7f, 1.9f)
        t.setSpeechRate(rate)
        utteranceSeq++
        val params = Bundle().apply { putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1f) }
        t.speak(text, TextToSpeech.QUEUE_FLUSH, params, "dub-$utteranceSeq")
        speaking = true
        duck(true)
    }

    private fun stopVoice() {
        if (speaking) {
            utteranceSeq++
            runCatching { tts?.stop() }
            clips.stop()
        }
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

    /** Last outcome for the settings sheet, kept after the pill fades. */
    var lastResult by mutableStateOf<String?>(null)
        private set

    private fun show(message: String, sticky: Boolean = false, durationMs: Long = 3_500) {
        status = message
        if (!sticky) lastResult = message
        statusJob?.cancel()
        if (!sticky) {
            statusJob = scope.launch(Dispatchers.Main) {
                delay(durationMs)
                status = null
            }
        }
    }

    private fun openVoiceInstaller() {
        val intents = buildList {
            if (googleTtsInstalled) {
                add(Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA).setPackage(GOOGLE_TTS))
            } else {
                add(Intent(Intent.ACTION_VIEW, android.net.Uri.parse("market://details?id=$GOOGLE_TTS")))
                add(Intent(Intent.ACTION_VIEW, android.net.Uri.parse("https://play.google.com/store/apps/details?id=$GOOGLE_TTS")))
            }
            add(Intent("com.android.settings.TTS_SETTINGS"))
        }
        for (intent in intents) {
            if (runCatching { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
        }
    }

    private fun reset(restoreVolume: Boolean) {
        prepareJob?.cancel()
        prepareJob = null
        if (pausedForPrep) resumeAfterPrep()
        runCatching { tts?.stop() }
        clips.stop()
        clearPending()
        speaking = false
        active = false
        videoId = null
        synchronized(cues) { cues.clear() }
        nextIndex = 0
        lastPos = -1
        lastGender = SpeakerPitch.Gender.FEMALE
        SpeakerPitch.clear()
        if (status != null && statusJob?.isActive != true) status = null
        if (restoreVolume) {
            ducked = true
            duck(false)
        }
    }

    /** Prepare the current video again (from the settings sheet). */
    fun retry() {
        reset(restoreVolume = true)
    }

    fun release() {
        reset(restoreVolume = true)
        loop?.cancel()
        runCatching { tts?.shutdown() }
        tts = null
        ttsReady = null
        offlineVoice = null
        Thread {
            OfflineVoices.unload()
            synth.close()
        }.start()
    }

    companion object {
        private const val TAG = "TTubeDub"
        private const val FIRST_BATCH = 25
        private const val PREFETCH = 6
        /** How far into a sentence to listen before choosing the male or female voice. */
        private const val GENDER_LISTEN_MS = 350L
        private const val GENDER_WINDOW_MS = 550L
        private const val GOOGLE_TTS = "com.google.android.tts"
        private const val SAMPLE_ID = "dub-sample"
        private const val ONLINE_CHARS = 1_800
        private const val MAX_SOURCES = 3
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
