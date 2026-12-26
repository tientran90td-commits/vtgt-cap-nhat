package com.personal.tbrowser

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.media.AudioAttributes
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.webkit.JavascriptInterface
import android.webkit.WebView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.coroutines.resume

object DubSettings {
    private var prefs: SharedPreferences? = null

    var enabled = true
        private set
    /** Level the original soundtrack drops to while the Vietnamese voice is talking (0..1). */
    var originalVolume = 0.2f
        private set
    /** [OfflineVoices.SYSTEM] for the phone's own TTS, otherwise an [OfflineVoices.Voice] id. */
    var voiceId = OfflineVoices.SYSTEM
        private set
    var voiceRate = 1f
        private set
    var leadMs = 0
        private set
    /** Tell male from female speakers and read men's lines with [maleVoiceId]. */
    var genderAware = true
        private set
    var maleVoiceId = "nam"
        private set

    fun init(context: Context) {
        val p = context.getSharedPreferences("dub", Context.MODE_PRIVATE)
        prefs = p
        enabled = p.getBoolean("enabled", true)
        originalVolume = p.getFloat("original_volume", 0.2f)
        voiceId = p.getString("voice", OfflineVoices.SYSTEM) ?: OfflineVoices.SYSTEM
        voiceRate = p.getFloat("voice_rate", 1f)
        leadMs = p.getInt("lead_ms", 0)
        genderAware = p.getBoolean("gender_aware", true)
        maleVoiceId = p.getString("male_voice", "nam") ?: "nam"
    }

    fun switchOn(on: Boolean) { enabled = on; prefs?.edit()?.putBoolean("enabled", on)?.apply() }
    fun changeOriginalVolume(v: Float) { originalVolume = v.coerceIn(0f, 1f); prefs?.edit()?.putFloat("original_volume", originalVolume)?.apply() }
    fun changeVoice(id: String) { voiceId = id; prefs?.edit()?.putString("voice", id)?.apply() }
    fun changeVoiceRate(v: Float) { voiceRate = v.coerceIn(0.7f, 1.6f); prefs?.edit()?.putFloat("voice_rate", voiceRate)?.apply() }
    fun changeLead(ms: Int) { leadMs = ms.coerceIn(-2000, 2000); prefs?.edit()?.putInt("lead_ms", leadMs)?.apply() }
    fun switchGender(on: Boolean) { genderAware = on; prefs?.edit()?.putBoolean("gender_aware", on)?.apply() }
    fun changeMaleVoice(id: String) { maleVoiceId = id; prefs?.edit()?.putString("male_voice", id)?.apply() }
}

/**
 * Vietnamese AI voice-over for videos on web pages, ported from TTube.
 *
 * The page script (assets/tbrowser.js) reports the main <video>'s position four times a
 * second. For a YouTube page the speech comes from the video's caption tracks (fetched like
 * TTube does); on other sites from the video's own subtitle tracks. Sentences are translated
 * to Vietnamese and read on cue by the phone's TTS or an offline Piper voice, with the
 * original sound turned down while the voice talks.
 *
 * Male and female speakers: the page script measures the pitch of the original voice; a short
 * moment into each sentence its median pitch picks the male voice (under ~165 Hz) or the main
 * voice.
 */
class Dubber(private val context: Context, private val onStatus: (String?) -> Unit) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val synth = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val clips = ClipPlayer()

    private var web: WebView? = null
    private var key: String? = null
    private var ready = false
    private var prepareJob: Job? = null
    private var statusJob: Job? = null
    private val cues = ArrayList<Cue>()
    private var nextIndex = 0
    private var lastPos = -1L
    private var pausedForPrep = false
    private var deciding = false
    private var lastMale = false

    private var tts: TextToSpeech? = null
    private var ttsReady: Boolean? = null
    private var offlineVoice: OfflineVoices.Voice? = null
    private var maleVoice: OfflineVoices.Voice? = null
    private var googleTtsInstalled = false
    private val pending = HashMap<Long, Deferred<OfflineVoices.Clip?>>()
    private var utteranceSeq = 0
    private var speaking = false
    private var ducked = false

    /** Last message, for the settings dialog. */
    var lastResult: String? = null
        private set
    var voiceLabel: String? = null
        private set

    private val followsGender: Boolean get() = DubSettings.genderAware && maleVoice != null

    /** Key of a prefetched clip: the sentence start, negated for the male voice. */
    private fun clipKey(cue: Cue, male: Boolean) = if (male) -(cue.startMs + 1) else cue.startMs

    /** JavaScript bridge, one per WebView (installed as `TBDub`). */
    inner class Bridge(private val view: WebView) {
        @JavascriptInterface
        fun tick(url: String?, posMs: Double, paused: Boolean, rate: Double, tracks: Int) {
            scope.launch { onTick(view, url, posMs.toLong(), paused, rate.toFloat(), tracks) }
        }
    }

    /** The tab on screen changed: stop dubbing the old one. */
    fun switchTo(view: WebView?) {
        if (view === web) return
        reset(restoreVolume = true)
        web = view
    }

    private fun onTick(view: WebView, url: String?, pos: Long, paused: Boolean, rate: Float, tracks: Int) {
        if (view !== web) return
        if (!DubSettings.enabled) {
            if (key != null) reset(restoreVolume = true)
            return
        }
        if (pos < 0) return
        val yt = Captions.youtubeId(url)
        val newKey = when {
            yt != null -> "yt:$yt"
            tracks > 0 -> "page:" + url.orEmpty().substringBefore('#')
            else -> null
        }
        if (newKey == null) {
            if (key != null) reset(restoreVolume = true)
            return
        }
        if (newKey != key) {
            reset(restoreVolume = true)
            key = newKey
            lastPos = pos
            prepare(newKey, yt, pos)
            return
        }
        if (!ready) return
        if (paused) {
            if (speaking) stopVoice()
            lastPos = pos
            return
        }
        if (lastPos >= 0 && (pos < lastPos - 1_500 || pos > lastPos + 3_000)) {
            // Seek: start again from the sentence under the playhead.
            stopVoice()
            clearPending()
            nextIndex = synchronized(cues) { cues.indexOfFirst { it.endMs > pos }.let { if (it < 0) cues.size else it } }
        }
        lastPos = pos
        prefetch(pos)
        if (deciding) return

        val at = pos + DubSettings.leadMs
        val cue = synchronized(cues) {
            while (nextIndex < cues.size && cues[nextIndex].endMs < at) nextIndex++
            cues.getOrNull(nextIndex)
        } ?: return
        if (at < cue.startMs - 60) return
        if (speaking && at - cue.startMs < 1_500) return // let the previous sentence finish
        val slotEnd = maxOf(cue.endMs, synchronized(cues) { cues.getOrNull(nextIndex + 1)?.startMs } ?: (cue.endMs + 1_500))

        if (!followsGender) {
            nextIndex++
            speak(cue, slotEnd, rate, male = false)
            return
        }
        // Listen to the first moments of the sentence to hear whether a man or a woman speaks.
        val decideAt = minOf(cue.startMs + GENDER_LISTEN_MS, maxOf(cue.startMs, cue.endMs - 300))
        if (pos < decideAt) return
        nextIndex++
        deciding = true
        scope.launch {
            val g = evaluate("window.__tbGenderAt?window.__tbGenderAt(${cue.startMs - 100},${cue.startMs + GENDER_WINDOW_MS}):''")
            deciding = false
            lastMale = when (g) {
                "m" -> true
                "f" -> false
                else -> lastMale
            }
            if (key != null && ready) speak(cue, slotEnd, rate, lastMale)
        }
    }

    // ---------------------------------------------------------------- preparing

    /** Speech of the video: sentences to read now, an optional message, and the rest to translate later. */
    private class Speech(
        val cues: List<Cue>,
        val message: String? = null,
        val rest: (suspend (String) -> Unit)? = null,
    )

    private fun prepare(forKey: String, youtubeId: String?, startPos: Long) {
        show("AI đang nhận diện giọng nói…", sticky = true)
        pauseVideo()
        prepareJob = scope.launch {
            val voice = scope.async { ensureVoice() }
            val speech = runCatching {
                if (youtubeId != null) withContext(Dispatchers.IO) { youtubeSpeech(youtubeId, startPos) } else pageSpeech()
            }.getOrElse { Speech(emptyList(), "Không lồng tiếng được: ${it.javaClass.simpleName}") }
            if (key != forKey) return@launch
            if (speech.cues.isEmpty()) {
                show(speech.message ?: "Không lồng tiếng được video này", durationMs = 6_000)
                finishPrep()
                return@launch
            }
            voice.await()
            if (key != forKey) return@launch
            if (ttsReady != true && offlineVoice == null) {
                show(noVoiceMessage(), durationMs = 9_000)
                finishPrep()
                return@launch
            }
            synchronized(cues) {
                cues.clear()
                cues.addAll(speech.cues.sortedBy { it.startMs })
                nextIndex = cues.indexOfFirst { it.endMs > startPos }.let { if (it < 0) cues.size else it }
            }
            js("window.__tbListen&&window.__tbListen($followsGender)")
            ready = true
            offlineVoice?.let { v ->
                // Have the first sentences ready before the video moves on.
                show("Đang chuẩn bị giọng đọc…", sticky = true)
                val first = synchronized(cues) { cues.drop(nextIndex).take(2) }
                withTimeoutOrNull(8_000) {
                    for (cue in first) pending.getOrPut(clipKey(cue, false)) { synthAsync(v, cue) }.await()
                }
                if (key != forKey) return@launch
            }
            val who = if (followsGender) " · nam: ${maleVoice?.name}" else ""
            show("Đang lồng tiếng Việt · ${voiceLabel.orEmpty()}$who")
            finishPrep()
            speech.rest?.let { rest -> scope.launch { rest(forKey) } }
        }
    }

    private fun pauseVideo() {
        pausedForPrep = true
        js("window.__tbPause&&window.__tbPause(true)")
    }

    private fun finishPrep() {
        if (pausedForPrep) {
            pausedForPrep = false
            js("window.__tbPause&&window.__tbPause(false)")
        }
    }

    /** Speech of a YouTube video in Vietnamese: a Vietnamese track, or a translated one. */
    private fun youtubeSpeech(id: String, startPos: Long): Speech {
        val tracks = Captions.youtubeTracks(id)
        if (tracks.isEmpty()) return Speech(emptyList(), "Video không có dữ liệu giọng nói để AI nhận diện")
        val spoken = (tracks.firstOrNull { it.auto } ?: tracks.first()).language.base()
        if (spoken == "vi") return Speech(emptyList(), "Video tiếng Việt – không cần lồng tiếng")
        for (t in tracks.filter { !it.auto && it.language.base() == "vi" }) {
            Captions.sentences(Captions.fetchVtt(t.url)).takeIf { it.isNotEmpty() }?.let { return Speech(it) }
        }
        val sources = (tracks.filter { !it.auto && it.language.base() == spoken } + tracks.filter { it.auto } + tracks)
            .distinctBy { it.url }.take(4)
        for (source in sources) {
            val original = Captions.sentences(Captions.fetchVtt(source.url))
            if (original.isEmpty()) continue
            if (source.language.base() == "vi") return Speech(original)
            return translated(original, startPos)
        }
        return Speech(emptyList(), "YouTube không trả về lời thoại của video")
    }

    /** Translate what is about to play now and the rest in the background. */
    private fun translated(original: List<Cue>, startPos: Long): Speech {
        scope.launch { show("Đang dịch sang tiếng Việt…", sticky = true) }
        val first = original.indexOfFirst { it.endMs > startPos }.coerceAtLeast(0)
        val headEnd = minOf(original.size, first + FIRST_BATCH)
        val head = translateCues(original.subList(first, headEnd))
            ?: return Speech(emptyList(), "Không dịch được, kiểm tra mạng rồi thử lại")
        val rest = original.subList(headEnd, original.size) + original.subList(0, first)
        return Speech(head) { forKey ->
            for (chunk in rest.chunked(FIRST_BATCH)) {
                if (key != forKey || !DubSettings.enabled) break
                val done = withContext(Dispatchers.IO) { translateCues(chunk) } ?: continue
                if (key != forKey) break
                synchronized(cues) {
                    for (vi in done) {
                        val at = cues.indexOfFirst { it.startMs > vi.startMs }.let { if (it < 0) cues.size else it }
                        cues.add(at, vi)
                        if (at < nextIndex) nextIndex++
                    }
                }
            }
        }
    }

    /** Speech from the page video's own subtitle tracks (sites other than YouTube). */
    private suspend fun pageSpeech(): Speech {
        val json = evaluate("window.__tbCues?window.__tbCues():'[]'") ?: return Speech(emptyList())
        val arr = runCatching { JSONArray(json) }.getOrNull() ?: return Speech(emptyList())
        val raw = ArrayList<Cue>()
        var lang = ""
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            lang = o.optString("l", lang)
            raw += Cue((o.optDouble("s") * 1000).toLong(), (o.optDouble("e") * 1000).toLong(), o.optString("t"))
        }
        val sentences = Captions.sentences(raw)
        if (sentences.isEmpty()) return Speech(emptyList(), "Video trên trang này không có phụ đề để lồng tiếng")
        if (lang.base() == "vi") return Speech(sentences)
        show("Đang dịch sang tiếng Việt…", sticky = true)
        val vi = withContext(Dispatchers.IO) { translateCues(sentences) }
            ?: return Speech(emptyList(), "Không dịch được, kiểm tra mạng rồi thử lại")
        return Speech(vi)
    }

    private fun translateCues(batch: List<Cue>): List<Cue>? {
        if (batch.isEmpty()) return emptyList()
        val vi = Translate.toVietnamese(batch.map { it.text }) ?: return null
        return batch.zip(vi) { c, t -> c.copy(text = t.trim()) }.filter { it.text.isNotBlank() }
    }

    // ---------------------------------------------------------------- voices

    private suspend fun ensureVoice() {
        ensureMainVoice()
        ensureMaleVoice()
    }

    private suspend fun ensureMainVoice() {
        val wanted = OfflineVoices.find(DubSettings.voiceId)
        if (wanted == null) {
            offlineVoice = null
            ensureTts()
            return
        }
        if (offlineVoice == wanted) return
        if (!OfflineVoices.isReady(wanted)) {
            show("Đang tải giọng ${wanted.name} (${OfflineVoices.downloadMb(wanted)} MB, chỉ lần đầu)…", sticky = true)
            if (!OfflineVoices.prepare(wanted)) {
                show("Không tải được giọng ${wanted.name}, dùng giọng của máy", durationMs = 6_000)
                offlineVoice = null
                ensureTts()
                return
            }
        }
        val loaded = withContext(synth) { OfflineVoices.load(wanted) }
        offlineVoice = wanted.takeIf { loaded }
        voiceLabel = "${wanted.name} · offline"
        if (!loaded) ensureTts()
    }

    /** The offline voice for male speakers, downloaded when needed; null when not used. */
    private suspend fun ensureMaleVoice() {
        val wanted = OfflineVoices.find(DubSettings.maleVoiceId)
            ?.takeIf { DubSettings.genderAware && it.id != DubSettings.voiceId }
        if (wanted == null) {
            maleVoice = null
            return
        }
        if (maleVoice == wanted) return
        if (!OfflineVoices.isReady(wanted)) {
            show("Đang tải giọng nam ${wanted.name} (${OfflineVoices.downloadMb(wanted)} MB, chỉ lần đầu)…", sticky = true)
            if (!OfflineVoices.prepare(wanted)) {
                maleVoice = null
                return
            }
        }
        maleVoice = wanted.takeIf { withContext(synth) { OfflineVoices.load(it) } }
    }

    /** Called by the settings dialog after a voice change; plays a sample of the new voice. */
    fun onVoiceChanged(testMale: Boolean = false) {
        stopVoice()
        clearPending()
        offlineVoice = null
        maleVoice = null
        ttsReady = null
        voiceLabel = null
        scope.launch {
            ensureVoice()
            js("window.__tbListen&&window.__tbListen(${followsGender && ready})")
            val male = maleVoice
            if (testMale) {
                if (male != null) {
                    val clip = withContext(synth) {
                        OfflineVoices.synthesize(male, "Xin chào, đây là giọng nam lồng tiếng của TBrowser.", DubSettings.voiceRate)
                    }
                    if (clip != null) clips.play(clip, 1f) {}
                }
            } else {
                testVoice()
            }
        }
    }

    private fun synthAsync(voice: OfflineVoices.Voice, cue: Cue): Deferred<OfflineVoices.Clip?> =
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
        pending.keys.filter { (if (it < 0) -it - 1 else it) < pos - 3_000 }.forEach { pending.remove(it)?.cancel() }
    }

    private fun clearPending() {
        pending.values.forEach { it.cancel() }
        pending.clear()
    }

    private fun speak(cue: Cue, slotEnd: Long, playbackSpeed: Float, male: Boolean) {
        val speed = playbackSpeed.coerceIn(0.25f, 4f)
        val useMale = male && maleVoice != null
        val voice = if (useMale) maleVoice else offlineVoice
        if (voice != null) {
            utteranceSeq++
            val seq = utteranceSeq
            speaking = true
            duck(true)
            val job = pending.remove(clipKey(cue, useMale)) ?: synthAsync(voice, cue)
            scope.launch {
                val clip = runCatching { job.await() }.getOrNull()
                if (seq != utteranceSeq) return@launch
                val at = lastPos + DubSettings.leadMs
                if (clip == null || at > cue.endMs + 1_500) {
                    finished("dub-$seq")
                    return@launch
                }
                // Keep each sentence inside what is left of its slot; past ~1.35× it is hard to follow.
                val leftMs = ((slotEnd - at) / speed).coerceAtLeast(400f)
                val fit = (clip.durationMs / leftMs).coerceIn(1f, 1.35f)
                clips.play(clip, (fit * speed).coerceIn(0.5f, 2.5f)) { finished("dub-$seq") }
            }
            return
        }
        val t = tts ?: return
        if (ttsReady != true) return
        val at = lastPos + DubSettings.leadMs
        val slotMs = ((slotEnd - at) / speed).coerceAtLeast(400f)
        // Vietnamese is written one syllable per word; a TTS voice reads ~4 syllables/s at 1.0×.
        val syllables = cue.text.split(' ').count { it.any(Char::isLetterOrDigit) }.coerceAtLeast(1)
        val fit = (syllables / 4.0f * 1000f / slotMs).coerceIn(1f, 1.4f)
        t.setSpeechRate((fit * DubSettings.voiceRate * speed.coerceIn(0.5f, 2f)).coerceIn(0.7f, 1.9f))
        utteranceSeq++
        t.speak(cue.text, TextToSpeech.QUEUE_FLUSH, Bundle(), "dub-$utteranceSeq")
        speaking = true
        duck(true)
    }

    private fun finished(utteranceId: String?) {
        scope.launch {
            if (utteranceId != "dub-$utteranceSeq") return@launch
            speaking = false
            delay(450)
            if (!speaking) duck(false)
        }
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
        if (down == ducked) return
        ducked = down
        val v = if (down) DubSettings.originalVolume else 1f
        js("window.__tbSetVolume&&window.__tbSetVolume(" + String.format(Locale.US, "%.2f", v) + ")")
    }

    /** Google's engine first; an engine counts only if it has an installed Vietnamese voice. */
    private suspend fun ensureTts() {
        if (ttsReady == true && tts != null) return
        runCatching { tts?.shutdown() }
        tts = null
        val probe = createEngine(null)
        if (probe == null) {
            ttsReady = false
            return
        }
        val engines = runCatching { probe.engines }.getOrNull().orEmpty()
        googleTtsInstalled = engines.any { it.name == GOOGLE_TTS }
        val default = runCatching { probe.defaultEngine }.getOrNull()
        val order = (listOf(GOOGLE_TTS, default) + engines.map { it.name }).filterNotNull().distinct()
            .filter { n -> engines.any { it.name == n } }
        var current: TextToSpeech? = probe
        var currentName = default
        for (name in order) {
            val engine = if (name == currentName && current != null) {
                current
            } else {
                runCatching { current?.shutdown() }
                current = null
                createEngine(name)?.also {
                    current = it
                    currentName = name
                }
            } ?: continue
            val voice = vietnameseVoice(engine) ?: continue
            configure(engine)
            tts = engine
            ttsReady = true
            voiceLabel = (engines.firstOrNull { it.name == name }?.label ?: name) + " · " + voice.name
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

    private fun vietnameseVoice(t: TextToSpeech): Voice? {
        val vi = Locale.forLanguageTag("vi-VN")
        if (runCatching { t.isLanguageAvailable(vi) }.getOrDefault(TextToSpeech.LANG_NOT_SUPPORTED) < TextToSpeech.LANG_AVAILABLE) return null
        val best = runCatching { t.voices }.getOrNull().orEmpty()
            .filter { it.locale.language == "vi" && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty() }
            .sortedWith(compareBy<Voice> { it.isNetworkConnectionRequired }.thenByDescending { it.quality })
            .firstOrNull() ?: return null
        runCatching { t.setLanguage(vi) }
        if (runCatching { t.setVoice(best) }.getOrDefault(TextToSpeech.ERROR) != TextToSpeech.SUCCESS) return null
        return best.takeIf { t.voice?.locale?.language == "vi" }
    }

    private fun configure(t: TextToSpeech) {
        t.setAudioAttributes(
            AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),
        )
        t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) = finished(utteranceId)
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) = finished(utteranceId)
            override fun onStop(utteranceId: String?, interrupted: Boolean) = finished(utteranceId)
        })
    }

    /** "Nghe thử" in the settings dialog. */
    fun testVoice() {
        scope.launch {
            val sample = "Xin chào, đây là giọng lồng tiếng Việt của TBrowser."
            ensureVoice()
            offlineVoice?.let { v ->
                val clip = withContext(synth) { OfflineVoices.synthesize(v, sample, DubSettings.voiceRate) }
                if (clip != null) clips.play(clip, 1f) {}
                return@launch
            }
            val t = tts
            if (ttsReady != true || t == null) {
                show(noVoiceMessage(), durationMs = 9_000)
                openVoiceInstaller()
                return@launch
            }
            t.setSpeechRate(DubSettings.voiceRate)
            t.speak(sample, TextToSpeech.QUEUE_FLUSH, Bundle(), "dub-sample")
        }
    }

    private fun noVoiceMessage() = if (googleTtsInstalled) {
        "Cần tải giọng Tiếng Việt cho \"Dịch vụ giọng nói của Google\", hoặc chọn một giọng offline"
    } else {
        "Máy chưa có giọng đọc tiếng Việt – chọn một giọng offline trong Lồng tiếng Việt"
    }

    private fun openVoiceInstaller() {
        val intents = listOf(
            Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA).setPackage(GOOGLE_TTS),
            Intent("com.android.settings.TTS_SETTINGS"),
        )
        for (intent in intents) {
            if (runCatching { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
        }
    }

    // ---------------------------------------------------------------- page glue

    private fun js(code: String) {
        runCatching { web?.evaluateJavascript(code, null) }
    }

    private suspend fun evaluate(code: String): String? = suspendCancellableCoroutine { cont ->
        val view = web
        if (view == null) {
            cont.resume(null)
            return@suspendCancellableCoroutine
        }
        view.evaluateJavascript(code) { result ->
            // The result is a JSON value: a quoted string here.
            val text = runCatching { org.json.JSONTokener(result).nextValue() as? String }.getOrNull()
            if (cont.isActive) cont.resume(text)
        }
    }

    private fun show(message: String?, sticky: Boolean = false, durationMs: Long = 3_500) {
        if (message != null && !sticky) lastResult = message
        onStatus(message)
        statusJob?.cancel()
        if (message != null && !sticky) {
            statusJob = scope.launch {
                delay(durationMs)
                onStatus(null)
            }
        }
    }

    /** Prepare the current video again (from the dialog). */
    fun retry() {
        reset(restoreVolume = true)
    }

    private fun reset(restoreVolume: Boolean) {
        prepareJob?.cancel()
        prepareJob = null
        if (pausedForPrep) finishPrep()
        runCatching { tts?.stop() }
        clips.stop()
        clearPending()
        js("window.__tbListen&&window.__tbListen(false)")
        speaking = false
        deciding = false
        lastMale = false
        ready = false
        key = null
        synchronized(cues) { cues.clear() }
        nextIndex = 0
        lastPos = -1
        if (restoreVolume) {
            ducked = true
            duck(false)
        }
        statusJob?.cancel()
        onStatus(null)
    }

    fun release() {
        reset(restoreVolume = true)
        runCatching { tts?.shutdown() }
        tts = null
        scope.cancel()
        Thread {
            OfflineVoices.unload()
            synth.close()
        }.start()
    }

    companion object {
        private const val FIRST_BATCH = 25
        private const val PREFETCH = 6
        private const val GOOGLE_TTS = "com.google.android.tts"
        /** How far into a sentence to listen before choosing the male or female voice. */
        private const val GENDER_LISTEN_MS = 400L
        private const val GENDER_WINDOW_MS = 700L
    }
}

private fun String.base(): String = substringBefore('-').substringBefore('_').lowercase(Locale.ROOT)
