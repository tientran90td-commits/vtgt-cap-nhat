package com.personal.tbrowser

import android.annotation.SuppressLint
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.view.isVisible
import java.util.Locale

/**
 * TBrowser's own full screen player over the page's video: title, small window and more on
 * top; previous, −10 s, play/pause, +10 s and next in the middle; the time bar; lock, rotate,
 * picture fit and quality at the bottom. It fades out after a few seconds of playing; a tap
 * brings it back, a double tap on the left or right side jumps 10 s.
 */
class FullPlayer(private val root: FrameLayout, private val actions: Actions) {
    interface Actions {
        fun close()
        fun pip()
        fun more()
        fun toggle()
        fun seekBy(seconds: Int)
        fun seekTo(seconds: Double)
        fun skip(direction: Int)
        fun rotate()
        fun fit(mode: String)
        fun quality()
    }

    private val context = root.context
    private val density = context.resources.displayMetrics.density
    private fun dp(v: Float) = (v * density).toInt()

    @SuppressLint("ClickableViewAccessibility")
    private val frame = FrameLayout(context).apply { isVisible = false }
    private val controls = FrameLayout(context).apply { setBackgroundColor(0x73000000) }
    private val title = TextView(context).apply {
        setTextColor(Color.WHITE)
        textSize = 19f
        maxLines = 1
        ellipsize = android.text.TextUtils.TruncateAt.END
        setShadowLayer(4f, 0f, 1f, 0x80000000.toInt())
    }
    private val play = icon(R.drawable.ic_pause, "Phát / tạm dừng", 64f, 14f) { actions.toggle() }
    private val current = timeText()
    private val total = timeText().apply { alpha = 0.8f }
    private val seek = SeekBar(context).apply {
        max = 1000
        progressTintList = ColorStateList.valueOf(Color.WHITE)
        thumbTintList = ColorStateList.valueOf(Color.WHITE)
        progressBackgroundTintList = ColorStateList.valueOf(0x66FFFFFF)
    }
    private val lockButton = icon(R.drawable.ic_lock_closed, "Mở khóa", 52f, 13f) { unlock() }.apply {
        background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(0x66000000)
        }
        isVisible = false
    }
    private val flash = TextView(context).apply {
        setTextColor(Color.WHITE)
        textSize = 17f
        setPadding(dp(16f), dp(8f), dp(16f), dp(8f))
        background = GradientDrawable().apply {
            cornerRadius = dp(20f).toFloat()
            setColor(0x99000000.toInt())
        }
        isVisible = false
    }

    /** Rows of buttons (what subtitle reading must leave out). */
    private val groups = ArrayList<View>()
    private var duration = 0.0
    private var paused = false
    private var dragging = false
    private var locked = false
    private val fits = listOf("contain" to "Vừa màn hình", "cover" to "Phóng to lấp đầy", "fill" to "Kéo giãn")
    private var fit = 0

    private val hideLater = Runnable { setControls(false) }
    private val hideFlash = Runnable { flash.animate().alpha(0f).setDuration(200).withEndAction { flash.isVisible = false }.start() }
    private val hideLock = Runnable { lockButton.isVisible = false }

    init {
        // Top: close, title, small window, more.
        val top = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8f), dp(8f), dp(8f), 0)
            addView(icon(R.drawable.ic_close, "Thoát toàn màn hình", 52f, 13f) { actions.close() })
            addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(12f) })
            addView(icon(R.drawable.ic_pip, "Cửa sổ nhỏ", 52f, 13f) { actions.pip() })
            addView(icon(R.drawable.ic_more, "Thêm", 52f, 13f) { actions.more() })
        }
        controls.addView(top, FrameLayout.LayoutParams(-1, -2, Gravity.TOP))
        groups += top

        // Middle: previous, −10 s, play/pause, +10 s, next.
        val middle = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            addView(icon(R.drawable.ic_skip_prev, "Video trước", 56f, 14f) { actions.skip(-1) })
            addView(space())
            addView(icon(R.drawable.ic_rewind, "Lùi 10 giây", 56f, 13f) { seekBy(-10) })
            addView(space())
            addView(play)
            addView(space())
            addView(icon(R.drawable.ic_fast_forward, "Tới 10 giây", 56f, 13f) { seekBy(10) })
            addView(space())
            addView(icon(R.drawable.ic_skip_next, "Video tiếp", 56f, 14f) { actions.skip(1) })
        }
        controls.addView(middle, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        groups += middle

        // Bottom: times, bar, lock / rotate / fit / quality.
        val bottom = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16f), 0, dp(16f), dp(14f))
            addView(FrameLayout(context).apply {
                addView(current, FrameLayout.LayoutParams(-2, -2, Gravity.START))
                addView(total, FrameLayout.LayoutParams(-2, -2, Gravity.END))
            }, LinearLayout.LayoutParams(-1, -2).apply { marginStart = dp(6f); marginEnd = dp(6f) })
            addView(seek, LinearLayout.LayoutParams(-1, dp(32f)))
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                addView(action(R.drawable.ic_lock_closed, "Khóa") { lock() }, LinearLayout.LayoutParams(0, dp(48f), 1f))
                addView(action(R.drawable.ic_rotate, "Xoay") { actions.rotate() }, LinearLayout.LayoutParams(0, dp(48f), 1f))
                addView(action(R.drawable.ic_aspect, "Tỷ lệ") { nextFit() }, LinearLayout.LayoutParams(0, dp(48f), 1f))
                addView(action(R.drawable.ic_settings, "Chất lượng") { actions.quality() }, LinearLayout.LayoutParams(0, dp(48f), 1f))
            }, LinearLayout.LayoutParams(-1, -2))
        }
        controls.addView(bottom, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        groups += bottom

        frame.addView(controls, FrameLayout.LayoutParams(-1, -1))
        frame.addView(lockButton, FrameLayout.LayoutParams(dp(52f), dp(52f), Gravity.START or Gravity.CENTER_VERTICAL).apply { marginStart = dp(24f) })
        frame.addView(flash, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        root.addView(frame, FrameLayout.LayoutParams(-1, -1))

        seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(bar: SeekBar, value: Int, fromUser: Boolean) {
                if (fromUser) current.text = clock(duration * value / 1000)
            }
            override fun onStartTrackingTouch(bar: SeekBar) {
                dragging = true
                frame.removeCallbacks(hideLater)
            }
            override fun onStopTrackingTouch(bar: SeekBar) {
                dragging = false
                if (duration > 0) actions.seekTo(duration * bar.progress / 1000)
                hideSoon()
            }
        })

        val gestures = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent) = true
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                if (locked) {
                    lockButton.isVisible = true
                    frame.removeCallbacks(hideLock)
                    frame.postDelayed(hideLock, 2_500)
                } else {
                    setControls(!controls.isVisible)
                }
                return true
            }
            override fun onDoubleTap(e: MotionEvent): Boolean {
                if (locked) return true
                val w = frame.width
                when {
                    e.x < w * 0.35f -> seekBy(-10)
                    e.x > w * 0.65f -> seekBy(10)
                    else -> actions.toggle()
                }
                return true
            }
        })
        frame.setOnTouchListener { _, e -> gestures.onTouchEvent(e) }
    }

    private fun icon(res: Int, label: String, size: Float, pad: Float, onClick: () -> Unit) = ImageButton(context).apply {
        setImageResource(res)
        imageTintList = ColorStateList.valueOf(Color.WHITE)
        contentDescription = label
        scaleType = ImageView.ScaleType.FIT_CENTER
        setPadding(dp(pad), dp(pad), dp(pad), dp(pad))
        setBackgroundResource(R.drawable.ripple_round)
        layoutParams = LinearLayout.LayoutParams(dp(size), dp(size))
        setOnClickListener {
            onClick()
            hideSoon()
        }
    }

    private fun action(res: Int, label: String, onClick: () -> Unit) = TextView(context).apply {
        text = label
        setTextColor(Color.WHITE)
        textSize = 15f
        gravity = Gravity.CENTER
        compoundDrawablePadding = dp(10f)
        setCompoundDrawablesRelativeWithIntrinsicBounds(ContextCompat.getDrawable(context, res)?.mutate()?.apply { setTint(Color.WHITE) }, null, null, null)
        setBackgroundResource(R.drawable.ripple_tile)
        setOnClickListener {
            onClick()
            hideSoon()
        }
    }

    private fun space() = View(context).apply { layoutParams = LinearLayout.LayoutParams(dp(22f), 1) }

    private fun timeText() = TextView(context).apply {
        setTextColor(Color.WHITE)
        textSize = 14f
        text = "00:00"
    }

    private fun clock(seconds: Double): String {
        val s = seconds.toLong().coerceAtLeast(0)
        return if (s >= 3600) String.format(Locale.US, "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60)
        else String.format(Locale.US, "%02d:%02d", s / 60, s % 60)
    }

    // ------------------------------------------------------------------ state

    val showing: Boolean get() = frame.isVisible

    fun show(name: String) {
        title.text = name
        locked = false
        fit = 0
        lockButton.isVisible = false
        frame.isVisible = true
        frame.bringToFront()
        setControls(true)
    }

    fun hide() {
        frame.removeCallbacks(hideLater)
        frame.isVisible = false
    }

    /** The small window: nothing over the video. */
    fun setPip(on: Boolean) {
        if (on) frame.isVisible = false
    }

    fun restore() {
        frame.isVisible = true
        setControls(true)
    }

    /** Position, length (0 when unknown) and pause state of the page's video. */
    fun update(position: Double, length: Double, isPaused: Boolean) {
        duration = length
        if (!dragging) {
            current.text = clock(position)
            total.text = if (length > 0) clock(length) else "--:--"
            seek.progress = if (length > 0) (position / length * 1000).toInt() else 0
        }
        if (isPaused != paused) {
            paused = isPaused
            play.setImageResource(if (paused) R.drawable.ic_play else R.drawable.ic_pause)
            if (paused) {
                frame.removeCallbacks(hideLater)
                if (!locked) setControls(true)
            } else {
                hideSoon()
            }
        }
    }

    fun title(name: String) {
        title.text = name
    }

    /** The controls on screen, in window coordinates (not subtitles to read). */
    fun obstacles(): List<Rect> {
        if (!frame.isVisible || !controls.isVisible) return emptyList()
        return groups.map { v ->
            val at = IntArray(2).also { v.getLocationInWindow(it) }
            Rect(at[0], at[1], at[0] + v.width, at[1] + v.height)
        }
    }

    private fun setControls(on: Boolean) {
        frame.removeCallbacks(hideLater)
        if (on) {
            controls.alpha = 0f
            controls.isVisible = true
            controls.animate().alpha(1f).setDuration(150).start()
            hideSoon()
        } else if (controls.isVisible) {
            controls.animate().alpha(0f).setDuration(200).withEndAction { controls.isVisible = false }.start()
        }
    }

    private fun hideSoon() {
        frame.removeCallbacks(hideLater)
        if (!paused && !dragging) frame.postDelayed(hideLater, 3_500)
    }

    fun flash(message: String) {
        flash.text = message
        flash.alpha = 1f
        flash.isVisible = true
        frame.removeCallbacks(hideFlash)
        frame.postDelayed(hideFlash, 900)
    }

    private fun seekBy(seconds: Int) {
        actions.seekBy(seconds)
        flash(if (seconds > 0) "+$seconds giây" else "$seconds giây")
    }

    private fun nextFit() {
        fit = (fit + 1) % fits.size
        actions.fit(fits[fit].first)
        flash(fits[fit].second)
    }

    private fun lock() {
        locked = true
        setControls(false)
        lockButton.isVisible = true
        frame.removeCallbacks(hideLock)
        frame.postDelayed(hideLock, 2_500)
        flash("Đã khóa màn hình")
    }

    private fun unlock() {
        locked = false
        lockButton.isVisible = false
        setControls(true)
        flash("Đã mở khóa")
    }
}
