package com.personal.tbrowser

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.media.AudioAttributes
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.webkit.CookieManager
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
import kotlin.coroutines.cancellation.CancellationException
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
    /** Show Vietnamese subtitles over the video (also without the voice). */
    var subtitles = true
        private set
    val active: Boolean get() = enabled || subtitles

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
        subtitles = p.getBoolean("subtitles", true)
    }

    fun switchSubtitles(on: Boolean) { subtitles = on; prefs?.edit()?.putBoolean("subtitles", on)?.apply() }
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
    @Volatile private var key: String? = null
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

    // Speech recognition, for videos without subtitles (see Transcriber).
    private class AsrSource(val hls: Boolean, val url: String, val headers: Map<String, String>)
    private val asrExecutor = Executors.newSingleThreadExecutor()
    private val asrThread = asrExecutor.asCoroutineDispatcher()
    @Volatile private var playhead = 0L
    private var lastVideoTick = 0L
    private var pageVideoTick = 0L

    /** Found media links of the tab on screen (for HLS / file sources). */
    var mediaUrls: () -> List<String> = { emptyList() }
    /** Vietnamese subtitle to show over the video, or null. */
    var onSubtitle: (String?) -> Unit = {}
    private var subtitle: String? = null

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

    /** Whether the person wants Vietnamese subtitles / the voice for the video on screen. */
    var wantSubs = false
        private set
    var wantDub = false
        private set
    /** Getting the video's speech ready (with a percentage on the status pill). */
    var preparing = false
        private set
    /** A video is on screen (the buttons can be used). */
    val hasVideo: Boolean get() = key != null
    /** The buttons' state changed. */
    var onState: () -> Unit = {}
    /** The speech model is needed and not installed: offer the download. */
    var onNeedModel: () -> Unit = {}

    private fun onTick(view: WebView, url: String?, pos: Long, paused: Boolean, rate: Float, tracks: Int) {
        if (view !== web) return
        // Every frame of the page reports (ads and widgets in iframes too, mostly without a
        // video): the page's own video wins, and the video is only gone when no frame has
        // shown one for a while.
        val now = SystemClock.uptimeMillis()
        val fromPage = url.orEmpty().substringBefore('#') == view.url.orEmpty().substringBefore('#')
        if (pos < 0) {
            if (key != null && now - lastVideoTick > VIDEO_GONE_MS) reset(restoreVolume = true)
            return
        }
        if (!fromPage && now - pageVideoTick < VIDEO_GONE_MS) return
        lastVideoTick = now
        if (fromPage) pageVideoTick = now
        playhead = pos
        val yt = Captions.youtubeId(url)
        val newKey = if (yt != null) "yt:$yt" else "page:" + url.orEmpty().substringBefore('#')
        if (newKey != key) {
            reset(restoreVolume = true)
            key = newKey
            lastPos = pos
            // Videos that come with subtitles start by themselves (as set in the settings);
            // the others wait for the buttons, as the AI has to listen to the whole video first.
            if (yt != null || tracks > 0) {
                wantSubs = DubSettings.subtitles
                wantDub = DubSettings.enabled
                if (wantSubs || wantDub) prepare(newKey, allowListen = false)
            }
            onState()
            return
        }
        if (!ready) return
        if (wantSubs) updateSubtitle(pos)
        if (!wantDub) {
            lastPos = pos
            return
        }
        if (paused) {
            if (speaking) stopVoice()
            lastPos = pos
            return
        }
        if (lastPos >= 0 && (pos < lastPos - 1_500 || pos > lastPos + 3_000)) {
            // Seek: start again from the sentence under the playhead.
            stopVoice()
            clearPending()
            nextIndex = indexAt(pos)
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
            if (key != null && ready && wantDub) speak(cue, slotEnd, rate, lastMale)
        }
    }

    private fun indexAt(pos: Long) = synchronized(cues) {
        cues.indexOfFirst { it.endMs > pos }.let { if (it < 0) cues.size else it }
    }

    // ---------------------------------------------------------------- buttons

    /** The subtitles button on the video. */
    fun toggleSubtitles() = want(!wantSubs, wantDub)

    /** The voice-over button on the video. */
    fun toggleDub() = want(wantSubs, !wantDub)

    /** The switches in the settings changed: apply them to the video on screen too. */
    fun applySettings() {
        if (key != null) want(DubSettings.subtitles, DubSettings.enabled)
    }

    private fun want(subs: Boolean, dub: Boolean) {
        val k = key
        if (k == null) {
            show("Hãy mở một video trước")
            return
        }
        val dubNow = dub && !wantDub
        wantSubs = subs
        wantDub = dub
        if (!subs) setSubtitle(null)
        if (!dub) {
            stopVoice()
            clearPending()
        }
        onState()
        when {
            !subs && !dub -> {
                if (preparing) cancelPrep() else show("Đã tắt phụ đề và lồng tiếng")
            }
            preparing -> Unit
            !ready -> prepare(k, allowListen = true)
            dubNow -> scope.launch {
                show("Đang chuẩn bị giọng đọc…", sticky = true)
                ensureVoice()
                if (key != k) return@launch
                if (ttsReady != true && offlineVoice == null) {
                    wantDub = false
                    onState()
                    show(noVoiceMessage(), durationMs = 9_000)
                    return@launch
                }
                js("window.__tbListen&&window.__tbListen($followsGender)")
                nextIndex = indexAt(lastPos)
                show(activeLabel())
            }
            else -> show(activeLabel())
        }
    }

    private fun cancelPrep() {
        prepareJob?.cancel()
        prepareJob = null
        preparing = false
        finishPrep()
        onState()
        show("Đã hủy")
    }

    // ---------------------------------------------------------------- preparing

    /** Vietnamese sentences of the video, or why there are none. */
    private class Speech(val cues: List<Cue>, val message: String? = null)

    /** Sentences in the spoken language (or already Vietnamese); [listen]: none exist, the AI may listen. */
    private class Original(
        val cues: List<Cue>,
        val vietnamese: Boolean = false,
        val message: String? = null,
        val listen: Boolean = false,
    )

    /** Shown to the person as is. */
    private class Problem(message: String) : Exception(message)

    private fun activeLabel(): String {
        val who = if (followsGender) " · nam: ${maleVoice?.name}" else ""
        return when {
            wantDub && wantSubs -> "Đang lồng tiếng + phụ đề · ${voiceLabel.orEmpty()}$who"
            wantDub -> "Đang lồng tiếng Việt · ${voiceLabel.orEmpty()}$who"
            else -> "Đang hiện phụ đề tiếng Việt"
        }
    }

    private fun progress(label: String, fraction: Float) {
        show("$label ${(fraction.coerceIn(0f, 1f) * 100).toInt()}%", sticky = true)
    }

    /**
     * Everything is ready before the video goes on: all sentences heard and translated (shown
     * as a percentage), so the subtitles and the voice land on time. Results are kept on the
     * phone, so the same video opens at once next time.
     */
    private fun prepare(forKey: String, allowListen: Boolean) {
        preparing = true
        onState()
        pauseVideo()
        show("Đang lấy lời thoại…", sticky = true)
        prepareJob = scope.launch {
            try {
                val speech = try {
                    loadSpeech(forKey, allowListen)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Problem) {
                    Speech(emptyList(), e.message)
                } catch (e: Exception) {
                    Log.w("TBrowserDub", "preparing failed", e)
                    Speech(emptyList(), "Không tạo được: ${e.javaClass.simpleName}")
                }
                if (key != forKey) return@launch
                if (speech.cues.isEmpty()) {
                    wantSubs = false
                    wantDub = false
                    show(speech.message ?: "Không tạo được phụ đề cho video này", durationMs = 8_000)
                    return@launch
                }
                synchronized(cues) {
                    cues.clear()
                    cues.addAll(speech.cues.sortedBy { it.startMs })
                }
                if (wantDub) {
                    show("Đang chuẩn bị giọng đọc…", sticky = true)
                    ensureVoice()
                    if (key != forKey) return@launch
                    if (ttsReady != true && offlineVoice == null) {
                        wantDub = false
                        show(noVoiceMessage(), durationMs = 9_000)
                    }
                }
                nextIndex = indexAt(playhead)
                lastPos = playhead
                js("window.__tbListen&&window.__tbListen(${followsGender && wantDub})")
                ready = true
                offlineVoice?.takeIf { wantDub }?.let { v ->
                    // Have the first sentences ready before the video moves on.
                    val first = synchronized(cues) { cues.drop(nextIndex).take(2) }
                    withTimeoutOrNull(8_000) {
                        for (cue in first) pending.getOrPut(clipKey(cue, false)) { synthAsync(v, cue) }.await()
                    }
                    if (key != forKey) return@launch
                }
                if (wantSubs || wantDub) show(activeLabel())
            } finally {
                if (key == forKey) {
                    preparing = false
                    finishPrep()
                    onState()
                }
            }
        }
    }

    private suspend fun loadSpeech(forKey: String, allowListen: Boolean): Speech {
        withContext(Dispatchers.IO) { SubtitleCache.load(forKey) }?.let { return Speech(it) }
        val youtubeId = forKey.removePrefix("yt:").takeIf { forKey.startsWith("yt:") }
        var original = if (youtubeId != null) withContext(Dispatchers.IO) { youtubeOriginal(youtubeId) } else pageOriginal()
        var listened = false
        if (original.cues.isEmpty()) {
            if (!original.listen) return Speech(emptyList(), original.message)
            if (!allowListen) {
                return Speech(emptyList(), "Video không có phụ đề · bấm nút CC hoặc lồng tiếng trên video để AI tự nghe")
            }
            if (!SpeechModel.isInstalled()) {
                onNeedModel()
                throw Problem("Video không có phụ đề: cần tải bộ AI nghe giọng nói (${SpeechModel.SIZE_MB} MB, một lần) để tự tạo")
            }
            val heard = listen(forKey, youtubeId)
            if (heard.isEmpty()) throw Problem("AI không nghe thấy lời thoại nào trong video")
            original = Original(heard)
            listened = true
        }
        val vi = if (original.vietnamese) original.cues else {
            translateAll(forKey, original.cues, if (listened) 0.9f else 0f)
                ?: throw Problem("Không dịch được, kiểm tra mạng rồi bấm lại")
        }
        if (vi.isEmpty()) throw Problem("Không có lời thoại để dịch")
        withContext(Dispatchers.IO) { SubtitleCache.save(forKey, vi) }
        return Speech(vi)
    }

    /** Translate every sentence, in batches, showing how far it got. */
    private suspend fun translateAll(forKey: String, original: List<Cue>, from: Float): List<Cue>? {
        val out = ArrayList<Cue>(original.size)
        val chunks = original.chunked(TRANSLATE_BATCH)
        for ((i, chunk) in chunks.withIndex()) {
            if (key != forKey) return null
            progress("Đang dịch sang tiếng Việt…", from + (1 - from) * i / chunks.size)
            var done: List<Cue>? = null
            for (attempt in 0 until 3) {
                done = withContext(Dispatchers.IO) { translateCues(chunk) }
                if (done != null) break
                delay(1_000L * (attempt + 1))
            }
            out += done ?: return null
        }
        return out
    }

    /** The AI listens to the whole soundtrack, ahead of playback, and writes down each sentence. */
    private suspend fun listen(forKey: String, youtubeId: String?): List<Cue> {
        show("Đang tìm âm thanh của video…", sticky = true)
        val source = runCatching { findAsrSource(youtubeId) }.getOrNull()
            ?: throw Problem("Trang này không cho đọc âm thanh video nên AI chưa nghe được")
        val seconds = evaluate("window.__tbDur?String(window.__tbDur()):''")?.toDoubleOrNull() ?: 0.0
        if (seconds.isInfinite()) throw Problem("Video phát trực tiếp: chưa tạo phụ đề được")
        val durationMs = (seconds * 1000).toLong()
        val heard = ArrayList<Cue>()
        val transcriber = Transcriber { synchronized(heard) { heard.addAll(it) } }
        val ticker = scope.launch {
            while (true) {
                val p = if (durationMs > 0) transcriber.heardUntil.toFloat() / durationMs else 0f
                progress("AI đang nghe lời thoại…", 0.9f * p)
                delay(500)
            }
        }
        try {
            withContext(asrThread) {
                val job = coroutineContext[Job]
                val keepGoing: (Long) -> Boolean = { job?.isActive == true && key == forKey }
                val sink: (FloatArray, Long) -> Unit = { samples, at -> transcriber.feed(samples, at) }
                try {
                    if (source.hls) Transcriber.fromHls(source.url, source.headers, 0, keepGoing, sink)
                    else Transcriber.fromUrl(source.url, source.headers, 0, keepGoing, sink)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Log.w("TBrowserAsr", "reading the video's sound failed", e)
                    if (synchronized(heard) { heard.isEmpty() }) throw Problem("Không đọc được âm thanh của video này")
                }
                transcriber.finish()
            }
        } finally {
            ticker.cancel()
        }
        return synchronized(heard) { heard.sortedBy { it.startMs } }
    }

    /** Where the video's sound can be read from start to end, or null. */
    private suspend fun findAsrSource(youtubeId: String?): AsrSource? {
        if (youtubeId != null) {
            val audio = withContext(Dispatchers.IO) { Captions.youtubeStreams(youtubeId) }
                .firstOrNull { it.audioOnly && it.mime == "audio/mp4" }
                ?: withContext(Dispatchers.IO) { Captions.youtubeStreams(youtubeId) }.firstOrNull { it.audioOnly }
                ?: return null
            return AsrSource(false, audio.url, mapOf("User-Agent" to audio.userAgent))
        }
        val view = web ?: return null
        val page = view.url.orEmpty()
        val agent = view.settings.userAgentString
        fun headers(url: String): Map<String, String> = buildMap {
            put("User-Agent", agent)
            if (page.startsWith("http")) put("Referer", page)
            CookieManager.getInstance().getCookie(url)?.let { put("Cookie", it) }
        }
        val src = evaluate("window.__tbSrc?window.__tbSrc():''").orEmpty()
        if (src.startsWith("http")) {
            return AsrSource(src.contains(".m3u8", true), src, headers(src))
        }
        // blob: players (hls.js and the like) load an HLS playlist the page asked for.
        val hls = mediaUrls().lastOrNull { it.contains(".m3u8", true) } ?: return null
        return AsrSource(true, hls, headers(hls))
    }

    // ---------------------------------------------------------------- subtitles

    private fun updateSubtitle(pos: Long) {
        val cue = synchronized(cues) {
            var found: Cue? = null
            for (c in cues) {
                if (c.startMs > pos + 150) break
                found = c
            }
            found?.takeIf { pos <= it.endMs + 400 }
        }
        setSubtitle(cue?.text)
    }

    private fun setSubtitle(text: String?) {
        if (text == subtitle) return
        subtitle = text
        onSubtitle(text)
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

    /** Lines of a YouTube video: a Vietnamese track, or one in the spoken language. */
    private fun youtubeOriginal(id: String): Original {
        val tracks = Captions.youtubeTracks(id)
        if (tracks.isEmpty()) return Original(emptyList(), listen = true)
        val spoken = (tracks.firstOrNull { it.auto } ?: tracks.first()).language.base()
        if (spoken == "vi") return Original(emptyList(), message = "Video tiếng Việt – không cần dịch")
        for (t in tracks.filter { !it.auto && it.language.base() == "vi" }) {
            Captions.sentences(Captions.fetchVtt(t.url)).takeIf { it.isNotEmpty() }?.let { return Original(it, vietnamese = true) }
        }
        val sources = (tracks.filter { !it.auto && it.language.base() == spoken } + tracks.filter { it.auto } + tracks)
            .distinctBy { it.url }.take(4)
        for (source in sources) {
            val original = Captions.sentences(Captions.fetchVtt(source.url))
            if (original.isEmpty()) continue
            return Original(original, vietnamese = source.language.base() == "vi")
        }
        return Original(emptyList(), listen = true)
    }

    /** Lines from the page video's own subtitle tracks (sites other than YouTube). */
    private suspend fun pageOriginal(): Original {
        val json = evaluate("window.__tbCues?window.__tbCues():'[]'") ?: "[]"
        val arr = runCatching { JSONArray(json) }.getOrNull() ?: JSONArray()
        val raw = ArrayList<Cue>()
        var lang = ""
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            lang = o.optString("l", lang)
            raw += Cue((o.optDouble("s") * 1000).toLong(), (o.optDouble("e") * 1000).toLong(), o.optString("t"))
        }
        val sentences = Captions.sentences(raw)
        if (sentences.isEmpty()) return Original(emptyList(), listen = true)
        return Original(sentences, vietnamese = lang.base() == "vi")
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

    /** Make the subtitles of the video on screen again, without the saved copy (from the dialog). */
    fun retry() {
        val k = key ?: return
        val subs = wantSubs || DubSettings.subtitles
        val dub = wantDub || DubSettings.enabled
        scope.launch {
            withContext(Dispatchers.IO) { SubtitleCache.remove(k) }
            reset(restoreVolume = true)
            key = k
            wantSubs = subs
            wantDub = dub
            if (subs || dub) prepare(k, allowListen = true)
            onState()
        }
    }

    private fun reset(restoreVolume: Boolean) {
        prepareJob?.cancel()
        prepareJob = null
        if (pausedForPrep) finishPrep()
        runCatching { tts?.stop() }
        clips.stop()
        clearPending()
        js("window.__tbListen&&window.__tbListen(false)")
        setSubtitle(null)
        val hadVideo = key != null || preparing
        preparing = false
        wantSubs = false
        wantDub = false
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
        if (hadVideo) onState()
    }

    fun release() {
        reset(restoreVolume = true)
        runCatching { tts?.shutdown() }
        tts = null
        scope.cancel()
        Thread {
            OfflineVoices.unload()
            SpeechModel.unload()
            synth.close()
            asrExecutor.shutdown()
        }.start()
    }

    companion object {
        private const val TRANSLATE_BATCH = 40
        private const val VIDEO_GONE_MS = 2_000L
        private const val PREFETCH = 6
        private const val GOOGLE_TTS = "com.google.android.tts"
        /** How far into a sentence to listen before choosing the male or female voice. */
        private const val GENDER_LISTEN_MS = 400L
        private const val GENDER_WINDOW_MS = 700L
    }
}

private fun String.base(): String = substringBefore('-').substringBefore('_').lowercase(Locale.ROOT)

/** Vietnamese subtitles already made, kept on the phone by video (the newest 300). */
private object SubtitleCache {
    private val dir get() = java.io.File(App.instance.filesDir, "subtitles")

    private fun file(key: String): java.io.File {
        val hash = java.security.MessageDigest.getInstance("SHA-1").digest(key.toByteArray())
            .joinToString("") { "%02x".format(it) }
        return java.io.File(dir, "$hash.json")
    }

    fun load(key: String): List<Cue>? = runCatching {
        val f = file(key)
        if (!f.exists()) return null
        val arr = JSONArray(f.readText())
        f.setLastModified(System.currentTimeMillis())
        List(arr.length()) { i ->
            val o = arr.getJSONArray(i)
            Cue(o.getLong(0), o.getLong(1), o.getString(2))
        }.takeIf { it.isNotEmpty() }
    }.getOrNull()

    fun save(key: String, cues: List<Cue>) {
        runCatching {
            dir.mkdirs()
            val arr = JSONArray()
            cues.forEach { arr.put(JSONArray().put(it.startMs).put(it.endMs).put(it.text)) }
            file(key).writeText(arr.toString())
            dir.listFiles()?.sortedByDescending { it.lastModified() }?.drop(300)?.forEach { it.delete() }
        }
    }

    fun remove(key: String) {
        file(key).delete()
    }
}
