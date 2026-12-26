package com.personal.tbrowser

import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.PopupWindow
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.view.isVisible

/**
 * The floating buttons over the video on screen (subtitles, voice-over, download, listen in the
 * background, small window, full screen) and the Vietnamese subtitle line, placed by the
 * video's position. The subtitle lives in a window of its own: copies of the activity's window
 * (for reading the subtitles drawn in the video) never contain it, so it can lie right over
 * the original line.
 */
class VideoBar(private val root: FrameLayout, private val actions: Actions) {
    interface Actions {
        fun subtitles()
        fun dub()
        fun download()
        fun background()
        fun pip()
        fun fullscreen()
    }

    private val context = root.context
    private val density = context.resources.displayMetrics.density
    private fun dp(v: Float) = (v * density).toInt()

    private val bar = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(4f), dp(3f), dp(4f), dp(3f))
        background = GradientDrawable().apply {
            cornerRadius = dp(22f).toFloat()
            setColor(ContextCompat.getColor(context, R.color.accent))
        }
        elevation = dp(6f).toFloat()
        isVisible = false
    }
    private val cc = button(R.drawable.ic_subtitles, "Phụ đề tiếng Việt") { actions.subtitles() }
    private val dub = button(R.drawable.ic_dub, "Lồng tiếng Việt") { actions.dub() }
    private val full: ImageButton

    private val subtitle = TextView(context).apply {
        setTextColor(Color.WHITE)
        gravity = Gravity.CENTER
        setShadowLayer(3f, 0f, 0f, Color.BLACK)
        setPadding(dp(6f), dp(1f), dp(6f), dp(2f))
        setLineSpacing(0f, 1.0f)
        // A thin box, dark enough to hide the original line under it.
        background = GradientDrawable().apply {
            cornerRadius = dp(4f).toFloat()
            setColor(0xEB111111.toInt())
        }
    }
    private val popup = PopupWindow(subtitle, ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, false).apply {
        isTouchable = false
        isFocusable = false
        isClippingEnabled = false
        animationStyle = 0
        setBackgroundDrawable(null)
    }
    private var subtitleText: String? = null
    private var hidden = false

    init {
        bar.addView(cc)
        bar.addView(dub)
        bar.addView(divider())
        bar.addView(button(R.drawable.ic_download, "Tải video") { actions.download() })
        bar.addView(button(R.drawable.ic_headphones, "Nghe dưới nền") { actions.background() })
        bar.addView(button(R.drawable.ic_pip, "Cửa sổ nhỏ") { actions.pip() })
        full = button(R.drawable.ic_fullscreen, "Toàn màn hình") { actions.fullscreen() }
        bar.addView(full)
        root.addView(bar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }

    private fun button(icon: Int, label: String, onClick: () -> Unit) = ImageButton(context).apply {
        setImageResource(icon)
        imageTintList = ColorStateList.valueOf(Color.WHITE)
        contentDescription = label
        tooltipText = label
        scaleType = android.widget.ImageView.ScaleType.FIT_CENTER
        setPadding(dp(8f), dp(8f), dp(8f), dp(8f))
        setBackgroundResource(R.drawable.ripple_round)
        layoutParams = LinearLayout.LayoutParams(dp(38f), dp(38f))
        setOnClickListener { onClick() }
    }

    private fun divider() = View(context).apply {
        setBackgroundColor(0x55FFFFFF)
        layoutParams = LinearLayout.LayoutParams(dp(1f), dp(20f)).apply {
            marginStart = dp(3f)
            marginEnd = dp(3f)
        }
    }

    private fun mark(button: ImageButton, on: Boolean, busy: Boolean) {
        button.background = if (on) GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(0x40FFFFFF)
        } else ContextCompat.getDrawable(context, R.drawable.ripple_round)
        button.alpha = if (busy) 0.55f else 1f
    }

    fun setState(subs: Boolean, dub: Boolean, preparing: Boolean, fullscreen: Boolean) {
        mark(cc, subs, preparing && subs)
        mark(this.dub, dub, preparing && dub)
        full.setImageResource(if (fullscreen) R.drawable.ic_fullscreen_exit else R.drawable.ic_fullscreen)
        full.contentDescription = if (fullscreen) "Thoát toàn màn hình" else "Toàn màn hình"
    }

    private var video: Rect? = null
    private var whole = false

    /** The page's part of the screen (root content coordinates): nothing is drawn outside it. */
    var clip: Rect? = null

    /**
     * [video]: where the video is, from the root's content corner (null: unknown); [whole]: the video fills the
     * screen (full screen, small window); [buttons]: show the buttons.
     */
    fun place(video: Rect?, whole: Boolean, buttons: Boolean) {
        this.video = video
        this.whole = whole
        val allowed = buttons && (video != null || whole)
        if (!allowed) {
            wanted = false
            root.removeCallbacks(sleep)
            bar.animate().cancel()
            bar.isVisible = false
        } else if (!wanted) {
            // A video just came on screen: show the buttons for a moment.
            wanted = true
            wake()
        }
        // Right away (scrolling): a frame late, the line would trail behind the video.
        if (root.isLaidOut) layout() else root.post { layout() }
    }

    /** The buttons may show (a video is on screen). */
    private var wanted = false

    private val sleep = Runnable {
        bar.animate().cancel()
        bar.animate().alpha(0f).setDuration(250).withEndAction { bar.isVisible = false }.start()
    }

    /** Show the buttons for a few seconds (the video was tapped); they hide again by themselves. */
    fun wake() {
        if (!wanted) return
        root.removeCallbacks(sleep)
        if (!bar.isVisible) {
            bar.alpha = 0f
            bar.isVisible = true
            root.post { layout() }
        }
        bar.animate().cancel()
        bar.animate().alpha(0.94f).setDuration(160).start()
        root.postDelayed(sleep, 3_500)
    }

    /** Where the video is, in window coordinates (for taps). */
    fun hit(x: Float, y: Float, origin: IntArray): Boolean {
        if (whole) return true
        val v = video ?: return false
        return v.contains(x.toInt() - origin[0], y.toInt() - origin[1])
    }

    /** The subtitle drawn in the picture (root content coordinates) and its lines: the Vietnamese line covers it. */
    private var cover: Rect? = null
    private var coverLines = 1

    fun cover(box: Rect?, lines: Int) {
        if (box == cover && lines == coverLines) return
        cover = box
        coverLines = lines.coerceAtLeast(1)
        if (popup.isShowing) root.post { layout() }
    }

    /** TBrowser's own views over the video, in window coordinates (not to be read as subtitles). */
    fun obstacles(): List<Rect> = listOf(bar).filter { it.isVisible && it.width > 0 }.map { v ->
        val at = IntArray(2).also { v.getLocationInWindow(it) }
        Rect(at[0], at[1], at[0] + v.width, at[1] + v.height).apply { inset(-dp(4f), -dp(4f)) }
    }

    fun subtitle(text: String?) {
        subtitleText = text
        root.post { layout() }
    }

    /** Hide the subtitle (small window) or bring it back. */
    fun hideSubtitle(hide: Boolean) {
        hidden = hide
        root.post { layout() }
    }

    fun release() {
        runCatching { popup.dismiss() }
    }

    private fun layout() {
        // Children sit inside the root's padding: positions are from its content corner.
        val w = root.width - root.paddingLeft - root.paddingRight
        val h = root.height - root.paddingTop - root.paddingBottom
        if (w <= 0 || h <= 0) return
        val bounds = clip?.let { Rect(it).apply { intersect(0, 0, w, h) } } ?: Rect(0, 0, w, h)
        val area = if (whole || video == null) Rect(0, 0, w, h) else Rect(video).apply { if (!intersect(bounds)) setEmpty() }
        if (bar.isVisible) {
            bar.measure(View.MeasureSpec.UNSPECIFIED, View.MeasureSpec.UNSPECIFIED)
            val margin = dp(8f)
            val bw = bar.measuredWidth
            val bh = bar.measuredHeight
            val v = video
            val right = if (whole || v == null) area.right else v.right
            val x = (right - bw - margin).coerceIn(margin, maxOf(margin, w - bw - margin))
            // Out of the picture's way: just under the video, else just above it; only when
            // the video fills the screen, in its top right corner. Always on the page's part
            // of the screen.
            val y = when {
                whole || v == null -> margin + dp(16f)
                v.bottom + dp(6f) + bh <= bounds.bottom - margin -> v.bottom + dp(6f)
                v.top - dp(6f) - bh >= bounds.top + margin -> v.top - dp(6f) - bh
                else -> maxOf(v.top, bounds.top) + margin
            }.coerceIn(bounds.top, maxOf(bounds.top, bounds.bottom - bh))
            bar.translationX = x.toFloat()
            bar.translationY = y.toFloat()
        }
        layoutSubtitle(area)
    }

    private fun layoutSubtitle(area: Rect) {
        val text = subtitleText
        if (text.isNullOrBlank() || hidden || (video == null && !whole) || area.isEmpty || root.windowToken == null || !root.isAttachedToWindow) {
            if (popup.isShowing) runCatching { popup.dismiss() }
            return
        }
        subtitle.text = text
        val box = cover
        val maxWidth = (area.width() * 0.96f).toInt()
        if (box != null) {
            // Same size as the original letters, over the original line.
            val lineHeight = box.height().toFloat() / coverLines
            subtitle.setTextSize(TypedValue.COMPLEX_UNIT_PX, (lineHeight * 0.72f).coerceIn(dp(10f).toFloat(), dp(26f).toFloat()))
            subtitle.minWidth = minOf(box.width() + dp(10f), maxWidth)
            subtitle.minHeight = box.height() + dp(4f)
        } else {
            subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, (area.width() / 26f / density).coerceIn(10f, 22f))
            subtitle.minWidth = 0
            subtitle.minHeight = 0
        }
        subtitle.maxWidth = maxWidth
        subtitle.measure(
            View.MeasureSpec.makeMeasureSpec(maxWidth, View.MeasureSpec.AT_MOST),
            View.MeasureSpec.UNSPECIFIED,
        )
        val w = subtitle.measuredWidth
        val h = subtitle.measuredHeight
        val x: Int
        val y: Int
        if (box != null) {
            x = (box.centerX() - w / 2).coerceIn(area.left, maxOf(area.left, area.right - w))
            y = box.bottom + dp(2f) - h
        } else {
            val bottomGap = if (whole) (area.height() * 0.1f).toInt() else (area.height() * 0.12f).toInt()
            x = area.left + (area.width() - w) / 2
            y = (area.bottom - bottomGap - h).coerceAtLeast(area.top)
        }
        // The line goes with the video: scrolled out of the page's view, it is not drawn
        // over the address bar or the buttons below.
        if (y < area.top - h / 3 || y + h > area.bottom + h / 3) {
            if (popup.isShowing) runCatching { popup.dismiss() }
            return
        }
        // The popup is placed in window coordinates.
        val at = IntArray(2).also { root.getLocationInWindow(it) }
        val wx = at[0] + root.paddingLeft + x
        val wy = at[1] + root.paddingTop + y
        runCatching {
            if (popup.isShowing) popup.update(wx, wy, w, h)
            else {
                popup.width = w
                popup.height = h
                popup.showAtLocation(root, Gravity.TOP or Gravity.START, wx, wy)
            }
        }
    }
}
