package com.tensei.ytxtube

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Outline
import android.graphics.PixelFormat
import android.graphics.SurfaceTexture
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * TTube's own floating video window, drawn over other apps (games included).
 *
 * Android's picture-in-picture window has a size and position the system decides: it
 * cannot be made very small and stays clear of the screen edges. This overlay can be
 * dragged anywhere (right up to the top edge), resized by pinching or by dragging the
 * corner handle, and remembers its size and place. It needs the "display over other
 * apps" permission; without it the app keeps using the normal PiP window.
 *
 * The video keeps playing in [PlaybackService]'s player; this window only gives it a
 * second surface and hands the app's own surface back when it closes.
 */
object FloatingWindow {
    private const val PREFS = "floating_window"

    var showing by mutableStateOf(false)
        private set

    /** Whether the overlay permission is granted; refreshed when the app comes back. */
    var allowed by mutableStateOf(false)
        private set

    private var player: Player? = null
    private val main = Handler(Looper.getMainLooper())

    private var wm: WindowManager? = null
    private var root: FrameLayout? = null
    private var controls: FrameLayout? = null
    private var playButton: ImageView? = null
    private var params: WindowManager.LayoutParams? = null
    private var surface: Surface? = null
    private var aspect = 16f / 9f

    private val hideControls = Runnable { controls?.visibility = View.GONE }

    private val listener = object : Player.Listener {
        override fun onVideoSizeChanged(videoSize: VideoSize) {
            if (videoSize.width <= 0 || videoSize.height <= 0) return
            aspect = videoSize.width * videoSize.pixelWidthHeightRatio / videoSize.height
            params?.let { resizeTo(it.width) }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) = updatePlayIcon()
    }

    /** Called by the playback service with its player (null when the service goes away). */
    fun attach(p: Player?) {
        if (p == null) hide()
        player = p
    }

    fun refreshPermission(context: Context) {
        allowed = canShow(context)
    }

    fun canShow(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)

    /** Opens the system screen where the user allows "display over other apps" for TTube. */
    fun requestPermission(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
        val intent = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + context.packageName))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(intent) }
            .onFailure { runCatching { context.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
    }

    private fun dp(context: Context, v: Float) = (v * context.resources.displayMetrics.density).roundToInt()

    private fun screen(context: Context): Pair<Int, Int> {
        val wm = wm ?: context.getSystemService(WindowManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val b = wm.currentWindowMetrics.bounds
            return b.width() to b.height()
        }
        val m = android.util.DisplayMetrics()
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(m)
        return m.widthPixels to m.heightPixels
    }

    @SuppressLint("ClickableViewAccessibility")
    fun show(context: Context, videoAspect: Float): Boolean {
        val p = player ?: return false
        if (!canShow(context)) return false
        if (root != null) return true
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val windowManager = app.getSystemService(WindowManager::class.java)
        wm = windowManager
        aspect = p.videoSize.takeIf { it.width > 0 && it.height > 0 }
            ?.let { it.width * it.pixelWidthHeightRatio / it.height }
            ?: videoAspect.takeIf { it > 0 } ?: (16f / 9f)

        val (sw, sh) = screen(app)
        val width = dp(app, prefs.getFloat("width_dp", 220f)).coerceIn(dp(app, 90f), sw)
        val lp = WindowManager.LayoutParams(
            width,
            (width / aspect).roundToInt(),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            } else {
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE
            },
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = prefs.getInt("x", sw - width - dp(app, 16f))
            y = prefs.getInt("y", dp(app, 48f))
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        params = lp

        val radius = dp(app, 10f).toFloat()
        val frame = FrameLayout(app).apply {
            setBackgroundColor(Color.BLACK)
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) = outline.setRoundRect(0, 0, view.width, view.height, radius)
            }
            clipToOutline = true
        }
        val texture = TextureView(app).apply {
            surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                override fun onSurfaceTextureAvailable(st: SurfaceTexture, w: Int, h: Int) {
                    val s = Surface(st)
                    surface = s
                    player?.setVideoSurface(s)
                }
                override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, w: Int, h: Int) {}
                override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
                    surface?.let { s ->
                        player?.clearVideoSurface(s)
                        s.release()
                    }
                    surface = null
                    return true
                }
                override fun onSurfaceTextureUpdated(st: SurfaceTexture) {}
            }
        }
        frame.addView(texture, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        fun button(icon: Int, sizeDp: Float, gravity: Int, onClick: () -> Unit) = ImageView(app).apply {
            setImageResource(icon)
            val pad = dp(app, 5f)
            setPadding(pad, pad, pad, pad)
            setOnClickListener { onClick(); bumpControls() }
            layoutParams = FrameLayout.LayoutParams(dp(app, sizeDp), dp(app, sizeDp), gravity)
        }
        val overlay = FrameLayout(app).apply {
            setBackgroundColor(0x66000000)
            visibility = View.GONE
        }
        overlay.addView(button(R.drawable.ic_float_open, 30f, Gravity.TOP or Gravity.START) { openApp(app) })
        overlay.addView(button(R.drawable.ic_float_close, 30f, Gravity.TOP or Gravity.END) { hide(pause = true) })
        val play = button(R.drawable.ic_pip_pause, 40f, Gravity.CENTER) {
            val pl = player ?: return@button
            if (pl.isPlaying) pl.pause() else pl.play()
        }
        overlay.addView(play)
        val handle = ImageView(app).apply {
            setImageResource(R.drawable.ic_float_resize)
            val pad = dp(app, 4f)
            setPadding(pad, pad, pad, pad)
            layoutParams = FrameLayout.LayoutParams(dp(app, 28f), dp(app, 28f), Gravity.BOTTOM or Gravity.END)
        }
        overlay.addView(handle)
        frame.addView(overlay, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        controls = overlay
        playButton = play

        // Drag the corner handle to resize.
        var handleDownX = 0f
        var handleDownY = 0f
        var handleStartW = 0
        handle.setOnTouchListener { _, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    handleDownX = e.rawX
                    handleDownY = e.rawY
                    handleStartW = lp.width
                    main.removeCallbacks(hideControls)
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - handleDownX
                    val dy = (e.rawY - handleDownY) * aspect
                    resizeTo(handleStartW + ((dx + dy) / 2f).roundToInt())
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    save(app)
                    bumpControls()
                }
            }
            true
        }

        // Drag anywhere to move, pinch to resize, tap to show the buttons.
        val slop = ViewConfiguration.get(app).scaledTouchSlop
        val scale = ScaleGestureDetector(app, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                resizeTo((lp.width * detector.scaleFactor).roundToInt())
                return true
            }
        })
        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var moved = false
        var pinched = false
        frame.setOnTouchListener { _, e ->
            scale.onTouchEvent(e)
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX
                    downY = e.rawY
                    startX = lp.x
                    startY = lp.y
                    moved = false
                    pinched = false
                }
                MotionEvent.ACTION_POINTER_DOWN -> pinched = true
                MotionEvent.ACTION_MOVE -> if (!pinched) {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (moved || abs(dx) + abs(dy) > slop) {
                        moved = true
                        lp.x = startX + dx.roundToInt()
                        lp.y = startY + dy.roundToInt()
                        place()
                    }
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved && !pinched) toggleControls() else save(app)
                }
            }
            true
        }

        return runCatching {
            windowManager.addView(frame, lp)
            root = frame
            showing = true
            p.addListener(listener)
            updatePlayIcon()
            resizeTo(lp.width)
            true
        }.getOrElse {
            android.util.Log.w("YTXTube", "floating window failed", it)
            root = null
            params = null
            false
        }
    }

    /** Close the window and give the video back to the app. */
    fun hide(pause: Boolean = false) {
        val frame = root ?: return
        main.removeCallbacks(hideControls)
        val p = player
        p?.removeListener(listener)
        val s = surface
        if (p != null) {
            val shared = SharedVideoTexture.surface
            if (shared != null && shared.isValid) p.setVideoSurface(shared) else if (s != null) p.clearVideoSurface(s)
            if (pause) p.pause()
        }
        runCatching { wm?.removeView(frame) }
        root = null
        controls = null
        playButton = null
        params = null
        showing = false
    }

    private fun openApp(context: Context) {
        val intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        runCatching { context.startActivity(intent) }
        hide()
    }

    private fun toggleControls() {
        val c = controls ?: return
        if (c.visibility == View.VISIBLE) {
            c.visibility = View.GONE
            main.removeCallbacks(hideControls)
        } else {
            c.visibility = View.VISIBLE
            bumpControls()
        }
    }

    private fun bumpControls() {
        main.removeCallbacks(hideControls)
        main.postDelayed(hideControls, 3_000)
    }

    private fun updatePlayIcon() {
        playButton?.setImageResource(if (player?.isPlaying == true) R.drawable.ic_pip_pause else R.drawable.ic_pip_play)
    }

    private fun resizeTo(requested: Int) {
        val lp = params ?: return
        val frame = root ?: return
        val ctx = frame.context
        val (sw, sh) = screen(ctx)
        var w = requested.coerceIn(dp(ctx, 90f), sw)
        var h = (w / aspect).roundToInt()
        if (h > sh) {
            h = sh
            w = (h * aspect).roundToInt()
        }
        // Keep the window's centre where it was while it grows or shrinks.
        lp.x += (lp.width - w) / 2
        lp.y += (lp.height - h) / 2
        lp.width = w
        lp.height = h
        place()
    }

    /** Clamp to the screen (the very top edge included) and apply. */
    private fun place() {
        val lp = params ?: return
        val frame = root ?: return
        val (sw, sh) = screen(frame.context)
        lp.x = lp.x.coerceIn(0, (sw - lp.width).coerceAtLeast(0))
        lp.y = lp.y.coerceIn(0, (sh - lp.height).coerceAtLeast(0))
        runCatching { wm?.updateViewLayout(frame, lp) }
    }

    private fun save(context: Context) {
        val lp = params ?: return
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putFloat("width_dp", lp.width / context.resources.displayMetrics.density)
            .putInt("x", lp.x)
            .putInt("y", lp.y)
            .apply()
    }
}
