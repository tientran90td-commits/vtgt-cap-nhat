package com.tensei.ytxtube

import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt

/**
 * Tells male from female speakers by the pitch (F0) of the original soundtrack.
 *
 * A tap in the player's audio pipeline sees the decoded sound slightly before it is heard.
 * Every ~85 ms of audio is down-sampled to ~12 kHz and its pitch found by normalised
 * autocorrelation (70–400 Hz). Adult male voices sit around 85–155 Hz, female voices around
 * 165–255 Hz, so the median pitch of the voiced frames around the start of a sentence decides
 * who is talking.
 */
object SpeakerPitch {
    enum class Gender { MALE, FEMALE }

    const val THRESHOLD_HZ = 165f
    private const val TARGET_RATE = 12_000
    private const val FRAME = 1024
    private const val HISTORY = 64

    private val times = LongArray(HISTORY)
    private val pitches = FloatArray(HISTORY)
    private var head = 0
    private var count = 0

    /** Gender of the voice heard in the last [windowMs] of audio, or null when unclear. */
    @Synchronized
    fun gender(windowMs: Long): Gender? {
        val since = SystemClock.uptimeMillis() - windowMs
        val voiced = ArrayList<Float>()
        for (i in 0 until count) {
            val idx = (head - 1 - i + HISTORY) % HISTORY
            if (times[idx] < since) break
            if (pitches[idx] > 0f) voiced += pitches[idx]
        }
        if (voiced.size < 3) return null
        voiced.sort()
        val median = voiced[voiced.size / 2]
        return if (median < THRESHOLD_HZ) Gender.MALE else Gender.FEMALE
    }

    @Synchronized
    private fun record(f0: Float) {
        times[head] = SystemClock.uptimeMillis()
        pitches[head] = f0
        head = (head + 1) % HISTORY
        if (count < HISTORY) count++
    }

    @Synchronized
    fun clear() {
        count = 0
    }

    /** Pitch in Hz of one mono frame sampled at [rate], or 0 when it is not voiced speech. */
    fun pitchOf(x: FloatArray, rate: Int): Float {
        var energy = 0.0
        for (v in x) energy += v * v
        if (sqrt(energy / x.size) < 0.01) return 0f
        val minLag = rate / 400
        val maxLag = rate / 70
        val n = x.size - maxLag
        if (n <= minLag) return 0f
        val corr = FloatArray(maxLag + 1)
        var best = 0f
        for (lag in minLag..maxLag) {
            var xy = 0.0
            var xx = 0.0
            var yy = 0.0
            for (i in 0 until n) {
                val a = x[i]
                val b = x[i + lag]
                xy += a * b
                xx += a * a
                yy += b * b
            }
            val r = if (xx > 0 && yy > 0) (xy / sqrt(xx * yy)).toFloat() else 0f
            corr[lag] = r
            if (r > best) best = r
        }
        if (best < 0.6f) return 0f
        // The first strong peak, not a multiple of the period (which would halve the pitch).
        for (lag in minLag + 1 until maxLag) {
            if (corr[lag] >= best * 0.9f && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) {
                return rate.toFloat() / lag
            }
        }
        return 0f
    }

    /** Audio tap for ExoPlayer's [TeeAudioProcessor]. */
    @OptIn(UnstableApi::class)
    class Tap : TeeAudioProcessor.AudioBufferSink {
        private var sampleRate = 0
        private var channels = 0
        private var encoding = C.ENCODING_INVALID
        private var step = 1
        private val frame = FloatArray(FRAME)
        private var filled = 0
        private var acc = 0f
        private var accCount = 0

        override fun flush(sampleRateHz: Int, channelCount: Int, encoding: Int) {
            sampleRate = sampleRateHz
            channels = channelCount.coerceAtLeast(1)
            this.encoding = encoding
            step = (sampleRateHz / TARGET_RATE).coerceAtLeast(1)
            filled = 0
            acc = 0f
            accCount = 0
        }

        override fun handleBuffer(buffer: ByteBuffer) {
            if (!DubSettings.enabled || !DubSettings.genderAware || sampleRate <= 0) return
            val b = buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
            when (encoding) {
                C.ENCODING_PCM_16BIT -> while (b.remaining() >= 2 * channels) {
                    var sum = 0f
                    for (c in 0 until channels) sum += b.short / 32768f
                    add(sum / channels)
                }
                C.ENCODING_PCM_FLOAT -> while (b.remaining() >= 4 * channels) {
                    var sum = 0f
                    for (c in 0 until channels) sum += b.float
                    add(sum / channels)
                }
                else -> return
            }
        }

        private fun add(sample: Float) {
            // Average blocks of samples: a crude low-pass before down-sampling.
            acc += sample
            if (++accCount < step) return
            frame[filled++] = acc / accCount
            acc = 0f
            accCount = 0
            if (filled == FRAME) {
                filled = 0
                record(pitchOf(frame, sampleRate / step))
            }
        }
    }
}
