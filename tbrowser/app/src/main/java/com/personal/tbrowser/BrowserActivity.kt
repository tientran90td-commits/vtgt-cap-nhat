package com.personal.tbrowser

import android.annotation.SuppressLint
import android.app.SearchManager
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.Message
import android.util.Patterns
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.SimpleAdapter
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.isVisible
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import androidx.webkit.ProfileStore
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.button.MaterialButton
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.floatingactionbutton.ExtendedFloatingActionButton
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.android.material.progressindicator.LinearProgressIndicator
import org.json.JSONArray
import java.text.DateFormat
import java.util.Locale
import java.util.Collections
import java.util.Date
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.os.Build
import android.util.Rational
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class BrowserActivity : AppCompatActivity() {

    /** One browser tab. Fields read from WebView threads are volatile. */
    /** Media state from assets/tbrowser.js, for background play and the small window. */
    inner class PlayerBridge(private val tab: Tab) {
        @JavascriptInterface
        fun background(): Boolean = Prefs.bgPlay

        @JavascriptInterface
        fun noAutoplay(): Boolean = Prefs.noAutoplay

        /** The sleep timer's video ended: it was stopped there. */
        @JavascriptInterface
        fun sleepDone() {
            main.post { if (sleepAtEnd) sleepFinished() }
        }

        @JavascriptInterface
        fun state(playing: Boolean, width: Int, height: Int) {
            main.post {
                tab.playing = playing
                if (width > 0 && height > 0) {
                    tab.videoW = width
                    tab.videoH = height
                }
                onMediaState(tab)
            }
        }

        /**
         * "left,top,width,height,scrollX,scrollY,fixed" of the main video on screen (CSS
         * pixels, with the page's scroll then), or "" when there is none.
         */
        @JavascriptInterface
        fun rect(value: String?) {
            val n = value.orEmpty().split(',').mapNotNull { it.trim().toIntOrNull() }
            val r = if (n.size >= 4) Rect(n[0], n[1], n[0] + n[2], n[1] + n[3]) else null
            main.post {
                tab.videoRect = r
                tab.videoScrollX = n.getOrElse(4) { 0 }
                tab.videoScrollY = n.getOrElse(5) { 0 }
                tab.videoFixed = n.size < 7 || n[6] == 1
                if (tab === current) updateVideoBar()
            }
        }
    }

    /** Lets the page scripts know what to block (assets/youtube-ads.js, assets/scriptlets.js). */
    inner class AdsBridge(private val tab: Tab) {
        @JavascriptInterface
        fun on(host: String?): Boolean = adBlockOn && (host == null || host !in adBlockOff)

        /** Elements to hide and uBlock-style rules for a frame of [host] (called as it starts). */
        @JavascriptInterface
        fun page(host: String?, top: Boolean): String {
            if (!adBlockOn || tab.adsAllowed) return ""
            val pageHost = tab.host
            if (pageHost != null && pageHost in adBlockOff || host != null && host in adBlockOff) return ""
            if (top && isHome(tab.url)) return ""
            return AdBlock.pageData(host, top)
        }
    }

    inner class Tab(val incognito: Boolean, var parent: Tab?) {
        lateinit var web: WebView
        var desktop = false
        @Volatile var url: String = ""
        @Volatile var host: String? = null
        var title: String = ""
        var icon: Bitmap? = null
        var thumb: Bitmap? = null
        var pendingUrl: String? = null
        var translated = false
        var loading = false
        val blocked = AtomicInteger()
        /** Media with sound is playing, and the size of the page's video (for the small window). */
        var playing = false
        var videoW = 0
        var videoH = 0
        /** Where the page's main video is, in CSS pixels of the page (null: none on screen). */
        var videoRect: Rect? = null
        /** The page's scroll when [videoRect] was measured, and whether the video stays put on scrolling. */
        var videoScrollX = 0
        var videoScrollY = 0
        var videoFixed = true
        val media: MutableSet<String> = Collections.synchronizedSet(LinkedHashSet())
        /** The filter lists let this page's ads be ("@@...$document"). */
        @Volatile var adsAllowed = false
    }

    private val tabs = ArrayList<Tab>()
    private var current: Tab? = null
    private lateinit var dubber: Dubber
    private val main = Handler(Looper.getMainLooper())
    private val translator = Executors.newFixedThreadPool(3)
    private lateinit var pageScript: String
    private val docStartScript by lazy { WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) }
    private val multiProfile by lazy { WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) }
    private var lastNight = false

    // Read from WebView network threads.
    @Volatile private var adBlockOn = true
    @Volatile private var adBlockOff: Set<String> = emptySet()

    // Views (re-bound when the layout is inflated again for a light/dark switch).
    private lateinit var root: FrameLayout
    private lateinit var topBar: View
    private lateinit var field: View
    private lateinit var siteIcon: ImageView
    private lateinit var address: EditText
    private lateinit var blockedBadge: TextView
    private lateinit var dubButton: ImageButton
    private lateinit var reload: ImageButton
    private lateinit var progress: LinearProgressIndicator
    private lateinit var webContainer: FrameLayout
    private lateinit var dubPill: TextView
    private lateinit var mediaFab: ExtendedFloatingActionButton
    private lateinit var backButton: ImageButton
    private lateinit var forwardButton: ImageButton
    private lateinit var tabsCount: TextView
    private lateinit var fullscreen: FrameLayout

    private var customView: View? = null
    private lateinit var videoBar: VideoBar
    private lateinit var fullPlayer: FullPlayer
    /** The page's video fills the screen by TBrowser's own full screen button. */
    private var pseudoFull = false
    private val hiddenForFull = mutableListOf<View>()
    private var subtitleText: String? = null
    /** The headphones button was pressed: keep playing once the app is left. */
    private var backgroundAsked = false
    private var customCallback: WebChromeClient.CustomViewCallback? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
        fileCallback = null
    }

    // ------------------------------------------------------------------ lifecycle

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        pageScript = assets.open("tbrowser.js").bufferedReader().use { it.readText() } + "\n" +
            assets.open("youtube-ads.js").bufferedReader().use { it.readText() } + "\n" +
            assets.open("scriptlets.js").bufferedReader().use { it.readText() }
        adBlockOn = Prefs.adBlock
        adBlockOff = Prefs.adBlockOff
        MediaService.controller = { command -> main.post { mediaCommand(command) } }
        ContextCompat.registerReceiver(this, pipReceiver, IntentFilter(PIP_TOGGLE), ContextCompat.RECEIVER_NOT_EXPORTED)
        lastNight = isNight()
        dubber = Dubber(applicationContext) { showPill(it) }
        dubber.onSubtitle = { text ->
            subtitleText = text
            if (::videoBar.isInitialized) videoBar.subtitle(text)
        }
        dubber.onState = { updateVideoBar() }
        dubber.onScreenMode = { on -> readScreen(on) }
        dubber.mediaUrls = { current?.media?.let { synchronized(it) { it.toList() } }.orEmpty() }
        dubber.onCover = { box, lines ->
            coverBox = box
            coverLines = lines
            applyCover()
        }
        if (multiProfile) runCatching { ProfileStore.getInstance().deleteProfile(INCOGNITO) }
        setupViews()
        Crashes.takeLast(this)?.let { report ->
            main.postDelayed({
                MaterialAlertDialogBuilder(this)
                    .setTitle("TBrowser vừa bị văng")
                    .setMessage("Gửi đoạn lỗi này cho người làm app để sửa:\n\n" + report.take(1_500))
                    .setPositiveButton("Sao chép lỗi") { _, _ -> Downloads.copy(this, report) }
                    .setNegativeButton("Đóng", null)
                    .show()
            }, 600)
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = goBack()
        })

        applyProxy {
            val start = urlFromIntent(intent)
            val saved = Prefs.savedTabs
            if (saved.isNotEmpty()) {
                saved.forEach { newTab(it, incognito = false, select = false, load = false) }
                select(tabs[Prefs.savedIndex.coerceIn(0, tabs.size - 1)])
            }
            if (start != null || tabs.isEmpty()) newTab(start ?: Prefs.homePage, incognito = false)
        }
        main.postDelayed({ if (!isFinishing) Updates.check(this, manual = false) }, 4_000)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        urlFromIntent(intent)?.let { newTab(it, incognito = false) }
    }

    override fun onResume() {
        super.onResume()
        current?.web?.onResume()
        (current?.web as? TabWebView)?.keepVisible = false
        MediaService.hide(this)
    }

    override fun onPause() {
        super.onPause()
        saveSession()
        CookieManager.getInstance().flush()
        val tab = current ?: return
        if (Build.VERSION.SDK_INT >= 24 && isInPictureInPictureMode) {
            (tab.web as? TabWebView)?.keepVisible = true
            return
        }
        if ((Prefs.bgPlay && tab.playing) || backgroundAsked) {
            backgroundAsked = false
            // Leaving the app (or screen off) while something plays: keep the page "on screen".
            (tab.web as? TabWebView)?.keepVisible = true
            MediaService.show(this, tab.title, tab.host.orEmpty(), true)
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // Android 12+ enters the small window by itself (setAutoEnterEnabled).
        val tab = current ?: return
        if (Build.VERSION.SDK_INT in 26..30 && Prefs.autoPip && tab.playing && tab.videoW > 0) enterPip()
    }

    // ------------------------------------------------------------------ background play & small window

    private val pipReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = mediaCommand("toggle")
    }

    // ------------------------------------------------------------------ sleep timer

    /** When the sleep timer stops playback (elapsed realtime), 0: off. */
    private var sleepAt = 0L
    /** The sleep timer waits for the end of the video playing. */
    private var sleepAtEnd = false

    private val sleepRunnable = Runnable { sleepFinished() }

    private fun sleepFinished() {
        sleepAt = 0L
        sleepAtEnd = false
        main.removeCallbacks(sleepRunnable)
        // Every tab, every frame of it: nothing keeps playing.
        for (t in tabs) {
            t.web.evaluateJavascript(
                "(function(){window.__tbStopAtEnd&&window.__tbStopAtEnd(false);" +
                    "var m=document.querySelectorAll('video,audio');for(var i=0;i<m.length;i++)try{m[i].pause()}catch(e){}" +
                    "var f=document.querySelectorAll('iframe');for(i=0;i<f.length;i++)try{f[i].contentWindow.postMessage({__tbPauseAll:1},'*')}catch(e){}})()",
                null,
            )
        }
        Downloads.toast(this, "Hẹn giờ: đã dừng phát")
    }

    private fun sleepLabel(): String? = when {
        sleepAtEnd -> "Dừng khi hết video này"
        sleepAt > 0 -> {
            val left = ((sleepAt - SystemClock.elapsedRealtime()) / 60_000L).coerceAtLeast(0) + 1
            "Còn khoảng $left phút"
        }
        else -> null
    }

    private fun cancelSleep() {
        main.removeCallbacks(sleepRunnable)
        if (sleepAtEnd) for (t in tabs) t.web.evaluateJavascript("window.__tbStopAtEnd&&window.__tbStopAtEnd(false)", null)
        sleepAt = 0L
        sleepAtEnd = false
    }

    /** Choose when playback stops by itself; [done] after the choice. */
    private fun sleepMenu(done: () -> Unit = {}) {
        val minutes = listOf(15, 30, 45, 60, 90, 120)
        val items = ArrayList<String>()
        items += "Khi hết video này"
        minutes.forEach { items += "Sau $it phút" }
        if (sleepAt > 0 || sleepAtEnd) items += "Tắt hẹn giờ"
        MaterialAlertDialogBuilder(this)
            .setTitle("Hẹn giờ dừng phát" + (sleepLabel()?.let { " · $it" } ?: ""))
            .setItems(items.toTypedArray()) { _, which ->
                cancelSleep()
                when {
                    which == 0 -> {
                        sleepAtEnd = true
                        current?.web?.evaluateJavascript("window.__tbStopAtEnd&&window.__tbStopAtEnd(true)", null)
                        Downloads.toast(this, "Sẽ dừng khi hết video này")
                    }
                    which <= minutes.size -> {
                        val m = minutes[which - 1]
                        sleepAt = SystemClock.elapsedRealtime() + m * 60_000L
                        main.postDelayed(sleepRunnable, m * 60_000L)
                        Downloads.toast(this, "Sẽ dừng phát sau $m phút")
                    }
                    else -> Downloads.toast(this, "Đã tắt hẹn giờ")
                }
                done()
            }
            .setOnCancelListener { done() }
            .show()
    }

    private fun mediaCommand(command: String) {
        val tab = current ?: return
        when (command) {
            "play", "pause", "toggle" -> tab.web.evaluateJavascript("window.__tbMedia&&window.__tbMedia('$command')", null)
            "close" -> {
                tab.web.evaluateJavascript("window.__tbMedia&&window.__tbMedia('pause')", null)
                MediaService.hide(this)
            }
        }
    }

    private fun onMediaState(tab: Tab) {
        if (tab !== current) return
        updatePip()
        if (MediaService.running) MediaService.show(this, tab.title, tab.host.orEmpty(), tab.playing)
    }

    private val hasPip by lazy {
        Build.VERSION.SDK_INT >= 26 && packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    }

    private fun pipParams(): PictureInPictureParams? {
        if (!hasPip || Build.VERSION.SDK_INT < 26) return null
        val tab = current ?: return null
        val builder = PictureInPictureParams.Builder()
        if (tab.videoW > 0 && tab.videoH > 0) {
            val ratio = (tab.videoW.toFloat() / tab.videoH).coerceIn(0.42f, 2.38f)
            builder.setAspectRatio(Rational((ratio * 1000).toInt(), 1000))
        }
        val label = if (tab.playing) "Tạm dừng" else "Phát"
        val toggle = PendingIntent.getBroadcast(
            this, 0, Intent(PIP_TOGGLE).setPackage(packageName),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        builder.setActions(listOf(RemoteAction(
            Icon.createWithResource(this, if (tab.playing) R.drawable.ic_pause else R.drawable.ic_play), label, label, toggle,
        )))
        if (Build.VERSION.SDK_INT >= 31) {
            builder.setAutoEnterEnabled(Prefs.autoPip && tab.playing && tab.videoW > 0)
            builder.setSeamlessResizeEnabled(true)
        }
        return builder.build()
    }

    private fun updatePip() {
        if (Build.VERSION.SDK_INT >= 26 && hasPip) runCatching { pipParams()?.let { setPictureInPictureParams(it) } }
    }

    /** Show the page's video in Android's small window (pinch it to make it bigger or smaller). */
    private fun enterPip() {
        if (Build.VERSION.SDK_INT < 26 || !hasPip) {
            Downloads.toast(this, "Máy không hỗ trợ cửa sổ nhỏ")
            return
        }
        val tab = current ?: return
        if (tab.videoW <= 0) {
            Downloads.toast(this, "Trang này chưa có video đang phát")
            return
        }
        runCatching { enterPictureInPictureMode(pipParams()!!) }
    }

    private val hiddenForPip = mutableListOf<View>()

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        val tab = current ?: return
        val column = webContainer.parent as? ViewGroup
        if (isInPictureInPictureMode) {
            (tab.web as? TabWebView)?.keepVisible = true
            hiddenForPip.clear()
            if (column != null) for (i in 0 until column.childCount) {
                val child = column.getChildAt(i)
                if (child !== webContainer && child.isVisible) {
                    child.isVisible = false
                    hiddenForPip += child
                }
            }
            listOf(mediaFab, dubPill).forEach { if (it.isVisible) { it.isVisible = false; hiddenForPip += it } }
            updateVideoBar(pip = true)
            if (::videoBar.isInitialized) videoBar.hideSubtitle(true)
            if (::fullPlayer.isInitialized) fullPlayer.setPip(true)
            root.setPadding(0, 0, 0, 0)
            if (customView == null) tab.web.evaluateJavascript("window.__tbVideoOnly&&window.__tbVideoOnly(true)", null)
        } else {
            hiddenForPip.forEach { it.isVisible = true }
            hiddenForPip.clear()
            ViewCompat.requestApplyInsets(root)
            if (!pseudoFull) {
                tab.web.evaluateJavascript("window.__tbVideoOnly&&window.__tbVideoOnly(false)", null)
                resetZoom(tab)
            }
            updateVideoBar(pip = false)
            if (::videoBar.isInitialized) videoBar.hideSubtitle(false)
            if (pseudoFull && ::fullPlayer.isInitialized) fullPlayer.restore()
            if (lifecycle.currentState == Lifecycle.State.CREATED) {
                // The small window was closed with its X: stop the video.
                tab.web.evaluateJavascript("window.__tbMedia&&window.__tbMedia('pause')", null)
                (tab.web as? TabWebView)?.keepVisible = false
            }
        }
    }

    override fun onDestroy() {
        main.removeCallbacks(sleepRunnable)
        readScreen(false)
        if (::videoBar.isInitialized) videoBar.release()
        screenText.close()
        MediaService.controller = null
        MediaService.hide(this)
        runCatching { unregisterReceiver(pipReceiver) }
        dubber.release()
        tabs.forEach { runCatching { it.web.destroy() } }
        tabs.clear()
        translator.shutdownNow()
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val night = isNight()
        if (night != lastNight) {
            lastNight = night
            // New colours everywhere: inflate the chrome again and give pages the new theme.
            exitFullscreen()
            setupViews()
            rebuildWebViews()
        }
    }

    private fun isNight() = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun urlFromIntent(intent: Intent?): String? = when (intent?.action) {
        Intent.ACTION_VIEW -> intent.dataString
        Intent.ACTION_WEB_SEARCH -> intent.getStringExtra(SearchManager.QUERY)?.let { toUrl(it) }
        Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)?.let { text ->
            Regex("""https?://\S+""").find(text)?.value ?: toUrl(text)
        }
        else -> null
    }

    // ------------------------------------------------------------------ chrome

    private fun color(id: Int) = ContextCompat.getColor(this, id)

    @SuppressLint("ClickableViewAccessibility")
    private fun setupViews() {
        val keep = current?.web
        (keep?.parent as? ViewGroup)?.removeView(keep)
        setContentView(R.layout.activity_browser)
        root = findViewById(R.id.root)
        // The address field would otherwise take the focus when the app opens (it is the
        // first field), as if the person were typing an address.
        root.isFocusableInTouchMode = true
        root.descendantFocusability = ViewGroup.FOCUS_BEFORE_DESCENDANTS
        topBar = findViewById(R.id.topBar)
        field = findViewById(R.id.field)
        siteIcon = findViewById(R.id.siteIcon)
        address = findViewById(R.id.address)
        blockedBadge = findViewById(R.id.blockedBadge)
        dubButton = findViewById(R.id.dubButton)
        reload = findViewById(R.id.reload)
        progress = findViewById(R.id.progress)
        webContainer = findViewById(R.id.webContainer)
        dubPill = findViewById(R.id.dubPill)
        mediaFab = findViewById(R.id.mediaFab)
        backButton = findViewById(R.id.back)
        forwardButton = findViewById(R.id.forward)
        tabsCount = findViewById(R.id.tabsCount)
        fullscreen = findViewById(R.id.fullscreen)

        val night = isNight()
        WindowInsetsControllerCompat(window, root).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            if (customView != null || pseudoFull) {
                v.setPadding(0, 0, 0, 0)
            } else {
                val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
                val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            }
            main.post { updateVideoBar() }
            insets
        }

        address.setOnFocusChangeListener { _, focused ->
            val tab = current
            if (focused) {
                address.setText(if (tab == null || isHome(tab.url)) "" else tab.url)
                address.selectAll()
            } else {
                updateChrome()
            }
        }
        address.setOnEditorActionListener { _, actionId, event ->
            if (actionId == EditorInfo.IME_ACTION_GO || event?.keyCode == KeyEvent.KEYCODE_ENTER) {
                load(toUrl(address.text.toString()))
                hideKeyboard()
                true
            } else {
                false
            }
        }
        reload.setOnClickListener {
            val tab = current ?: return@setOnClickListener
            if (tab.loading) tab.web.stopLoading() else tab.web.reload()
        }
        blockedBadge.setOnClickListener {
            val tab = current ?: return@setOnClickListener
            Downloads.toast(this, "Đã chặn ${tab.blocked.get()} quảng cáo / theo dõi trên trang này")
        }
        dubButton.setOnClickListener { DubSheet(this, dubber).show() }
        backButton.setOnClickListener { goBack() }
        forwardButton.setOnClickListener { current?.web?.takeIf { it.canGoForward() }?.goForward() }
        findViewById<View>(R.id.home).setOnClickListener { load(Prefs.homePage) }
        findViewById<View>(R.id.tabsButton).apply {
            setOnClickListener { showTabs() }
            setOnLongClickListener {
                newTab(Prefs.homePage, incognito = false)
                true
            }
        }
        findViewById<View>(R.id.menu).setOnClickListener { showMenu() }
        mediaFab.setOnClickListener { downloadVideo() }
        if (::videoBar.isInitialized) videoBar.release()
        videoBar = VideoBar(root, object : VideoBar.Actions {
            override fun subtitles() = dubber.toggleSubtitles()
            override fun dub() = dubber.toggleDub()
            override fun download() = downloadVideo()
            override fun background() = listenInBackground()
            override fun pip() = enterPip()
            override fun fullscreen() = toggleFullscreen()
        })
        videoBar.subtitle(subtitleText)
        fullPlayer = FullPlayer(root, object : FullPlayer.Actions {
            override fun close() = exitPseudoFull()
            override fun pip() = enterPip()
            override fun more() = playerMenu()
            override fun toggle() = page("window.__tbMedia&&window.__tbMedia('toggle')")
            override fun seekBy(seconds: Int) = page("window.__tbSeek&&window.__tbSeek($seconds,true)")
            override fun seekTo(seconds: Double) = page("window.__tbSeek&&window.__tbSeek(${String.format(Locale.US, "%.2f", seconds)},false)")
            override fun skip(direction: Int) {
                current?.web?.evaluateJavascript("window.__tbSkip?window.__tbSkip($direction):''") { r ->
                    if (direction > 0 && r?.contains("none") == true) fullPlayer.flash("Không có video tiếp theo")
                }
            }
            override fun rotate() {
                val landscape = resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
                requestedOrientation = if (landscape) ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            }
            override fun fit(mode: String) = page("window.__tbFit&&window.__tbFit('$mode')")
            override fun quality() = qualityMenu()
        })
        if (pseudoFull) fullPlayer.show(current?.title.orEmpty())
        root.addOnLayoutChangeListener { _, l, t, r, b, ol, ot, or, ob ->
            if (r - l != or - ol || b - t != ob - ot) updateVideoBar()
        }

        if (keep != null) webContainer.addView(keep, 0, FrameLayout.LayoutParams(-1, -1))
        updateChrome()
        root.requestFocus()
    }

    private fun hideKeyboard() {
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(address.windowToken, 0)
        address.clearFocus()
        current?.web?.requestFocus()
    }

    private fun updateChrome() {
        val tab = current ?: return
        if (!address.hasFocus()) address.setText(displayUrl(tab.url))
        address.hint = if (tab.incognito) "Tab ẩn danh · tìm kiếm hoặc nhập địa chỉ" else "Tìm kiếm hoặc nhập địa chỉ"
        when {
            tab.incognito -> siteIcon.setImageResource(R.drawable.ic_incognito)
            tab.url.startsWith("https://") -> siteIcon.setImageResource(R.drawable.ic_lock)
            else -> siteIcon.setImageResource(R.drawable.ic_search)
        }
        siteIcon.setColorFilter(color(if (tab.incognito) R.color.accent else R.color.bar_dim))
        reload.setImageResource(if (tab.loading) R.drawable.ic_close else R.drawable.ic_refresh)
        backButton.alpha = if (tab.web.canGoBack() || tab.parent != null) 1f else 0.35f
        forwardButton.alpha = if (tab.web.canGoForward()) 1f else 0.35f
        tabsCount.text = if (tabs.size > 99) "∞" else tabs.size.toString()
        updateBadge(tab)
        updateMedia(tab)
        dubButton.isVisible = Captions.youtubeId(tab.url) != null || dubber.hasVideo
    }

    private fun updateBadge(tab: Tab) {
        if (tab !== current) return
        val n = tab.blocked.get()
        blockedBadge.isVisible = n > 0 && adBlockOn
        blockedBadge.text = if (n > 999) "999+" else n.toString()
    }

    private fun updateMedia(tab: Tab) {
        if (tab !== current) return
        val n = tab.media.size
        // With a video on screen its own buttons (above the video) download it.
        if (n > 0 && customView == null && !pseudoFull && tab.videoRect == null) {
            mediaFab.text = if (n == 1) "Tải video" else "Tải video ($n)"
            if (!mediaFab.isVisible) {
                mediaFab.isVisible = true
                mediaFab.alpha = 0f
                mediaFab.translationY = 40f
                mediaFab.animate().alpha(1f).translationY(0f).setDuration(220).start()
            }
        } else {
            mediaFab.isVisible = false
        }
    }

    private fun showPill(message: String?) {
        if (!::dubPill.isInitialized) return
        if (message == null) {
            dubPill.animate().alpha(0f).setDuration(200).withEndAction { dubPill.isVisible = false }.start()
            return
        }
        dubPill.text = message
        if (!dubPill.isVisible) {
            dubPill.isVisible = true
            dubPill.translationY = 24f
        }
        dubPill.animate().alpha(1f).translationY(0f).setDuration(200).start()
    }

    private fun isHome(url: String?) = url.isNullOrEmpty() || url == HOME || url == "about:blank"

    private fun displayUrl(url: String): String {
        if (isHome(url)) return ""
        val uri = Uri.parse(url)
        if (uri.scheme == "http" || uri.scheme == "https") {
            return uri.host?.removePrefix("www.").orEmpty()
        }
        return url
    }

    private fun toUrl(input: String): String {
        val t = input.trim()
        if (t.isEmpty()) return Prefs.homePage
        if (Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://").containsMatchIn(t) || t.startsWith("about:") || t.startsWith("data:")) return t
        if (!t.contains(' ') && (Patterns.WEB_URL.matcher(t).matches() || t.startsWith("localhost"))) return "https://$t"
        return "https://www.google.com/search?q=" + Uri.encode(t)
    }

    private fun load(url: String) {
        val tab = current ?: return
        tab.web.loadUrl(url)
    }

    private fun goBack() {
        when {
            customView != null -> exitFullscreen()
            pseudoFull -> exitPseudoFull()
            address.hasFocus() -> hideKeyboard()
            current?.web?.canGoBack() == true -> current?.web?.goBack()
            current?.parent != null && current?.parent in tabs -> current?.let { closeTab(it) }
            else -> moveTaskToBack(true)
        }
    }

    // ------------------------------------------------------------------ tabs

    private fun newTab(
        url: String?,
        incognito: Boolean,
        parent: Tab? = null,
        select: Boolean = true,
        load: Boolean = true,
    ): Tab {
        val tab = Tab(incognito, parent)
        tab.web = createWebView(tab)
        if (url != null) {
            tab.url = url
            if (load) tab.web.loadUrl(url) else tab.pendingUrl = url
        }
        val at = parent?.let { tabs.indexOf(it) + 1 }?.takeIf { it > 0 } ?: tabs.size
        tabs.add(at, tab)
        if (select) select(tab) else updateChrome()
        return tab
    }

    private fun select(tab: Tab) {
        val old = current
        if (old === tab && tab.web.parent != null) return
        old?.let {
            it.thumb = capture(it.web)
            webContainer.removeView(it.web)
            it.web.onPause()
        }
        if (old !== tab) exitPseudoFull()
        current = tab
        (tab.web.parent as? ViewGroup)?.removeView(tab.web)
        webContainer.addView(tab.web, 0, FrameLayout.LayoutParams(-1, -1))
        tab.web.onResume()
        tab.web.alpha = 0f
        tab.web.animate().alpha(1f).setDuration(160).start()
        tab.pendingUrl?.let {
            tab.pendingUrl = null
            tab.web.loadUrl(it)
        }
        dubber.switchTo(tab.web)
        updatePip()
        progress.hide()
        updateChrome()
    }

    private fun closeTab(tab: Tab) {
        val index = tabs.indexOf(tab)
        if (index < 0) return
        tabs.removeAt(index)
        tabs.forEach { if (it.parent === tab) it.parent = tab.parent }
        if (current === tab) {
            current = null
            webContainer.removeView(tab.web)
            val next = tab.parent?.takeIf { it in tabs } ?: tabs.getOrNull(index) ?: tabs.getOrNull(index - 1)
            if (next != null) select(next) else newTab(Prefs.homePage, incognito = false)
        }
        destroy(tab)
        if (tab.incognito && tabs.none { it.incognito }) forgetIncognito()
        updateChrome()
    }

    private fun destroy(tab: Tab) {
        runCatching {
            (tab.web.parent as? ViewGroup)?.removeView(tab.web)
            tab.web.stopLoading()
            tab.web.destroy()
        }
    }

    /** Incognito ends: its cookies, storage and cache go with its profile. */
    private fun forgetIncognito() {
        if (multiProfile) {
            main.postDelayed({ runCatching { ProfileStore.getInstance().deleteProfile(INCOGNITO) } }, 800)
        }
    }

    private fun capture(web: WebView): Bitmap? {
        if (web.width <= 0 || web.height <= 0) return null
        return runCatching {
            val scale = 0.35f
            val bitmap = Bitmap.createBitmap((web.width * scale).toInt(), (web.height * scale).toInt(), Bitmap.Config.RGB_565)
            val canvas = Canvas(bitmap)
            canvas.scale(scale, scale)
            canvas.translate(-web.scrollX.toFloat(), -web.scrollY.toFloat())
            web.draw(canvas)
            bitmap
        }.getOrNull()
    }

    private fun saveSession() {
        val normal = tabs.filter { !it.incognito }
        Prefs.savedTabs = normal.map { it.pendingUrl ?: it.url }.filter { it.isNotBlank() }
        Prefs.savedIndex = normal.indexOf(current).coerceAtLeast(0)
    }

    /** Light/dark switch: pages get a WebView with the new theme, keeping their history. */
    private fun rebuildWebViews() {
        val selected = current
        current = null
        for (tab in tabs) {
            val state = Bundle()
            runCatching { tab.web.saveState(state) }
            destroy(tab)
            tab.web = createWebView(tab)
            if (tab.pendingUrl == null && (state.isEmpty || tab.web.restoreState(state) == null)) {
                if (tab.url.isNotBlank()) tab.web.loadUrl(tab.url)
            }
        }
        (selected ?: tabs.firstOrNull())?.let { select(it) }
    }

    // ------------------------------------------------------------------ web view

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun createWebView(tab: Tab): WebView {
        val themed = ContextThemeWrapper(this, if (isNight()) R.style.Web_Dark else R.style.Web_Light)
        val web = TabWebView(themed)
        // The page's scrolling moves the video at once: the buttons and the subtitle follow
        // without waiting for the page to say where the video went.
        web.onScroll = { if (tab === current && tab.videoRect != null && !tab.videoFixed) updateVideoBar() }
        if (tab.incognito && multiProfile) {
            runCatching {
                ProfileStore.getInstance().getOrCreateProfile(INCOGNITO)
                WebViewCompat.setProfile(web, INCOGNITO)
            }
        }
        web.setBackgroundColor(color(R.color.bar_bg))
        web.isVerticalScrollBarEnabled = false
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportZoom(true)
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = mobileUserAgent(userAgentString)
            if (tab.incognito && !multiProfile) cacheMode = WebSettings.LOAD_NO_CACHE
            if (tab.desktop) applyDesktop(this, true)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(web.settings, true)
        }
        if (!tab.incognito) CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)
        web.addJavascriptInterface(dubber.Bridge(web), "TBDub")
        web.addJavascriptInterface(TranslateBridge(web), "TBTranslate")
        web.addJavascriptInterface(MediaBridge(tab), "TBMedia")
        web.addJavascriptInterface(AdsBridge(tab), "TBAds")
        web.addJavascriptInterface(PlayerBridge(tab), "TBPlayer")
        if (docStartScript) {
            runCatching { WebViewCompat.addDocumentStartJavaScript(web, pageScript, setOf("*")) }
        }
        web.webViewClient = Client(tab)
        web.webChromeClient = Chrome(tab)
        web.setDownloadListener { url, userAgent, disposition, mime, _ ->
            Downloads.ask(this, url, userAgent, disposition, mime, tab.url, cookies(tab))
        }
        web.setOnLongClickListener { onLongPress(tab) }
        return web
    }

    private fun cookies(tab: Tab): CookieManager? =
        if (tab.incognito && multiProfile) runCatching { ProfileStore.getInstance().getProfile(INCOGNITO)?.cookieManager }.getOrNull()
        else CookieManager.getInstance()

    /** WebView's user agent without the "; wv" marker that makes some sites refuse it. */
    private var baseUserAgent: String? = null

    private fun mobileUserAgent(default: String): String {
        val ua = baseUserAgent ?: default.replace("; wv", "").replace(Regex("""\sVersion/\d+\.\d+"""), "").also { baseUserAgent = it }
        return ua
    }

    private fun applyDesktop(settings: WebSettings, on: Boolean) {
        settings.userAgentString = if (on) DESKTOP_UA else baseUserAgent
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
    }

    private fun injectPage(view: WebView) {
        view.evaluateJavascript(pageScript, null)
    }

    private inner class Client(private val tab: Tab) : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val scheme = request.url.scheme?.lowercase()
            if (scheme in setOf("http", "https", "about", "data", "blob", "javascript", "file")) return false
            openExternal(request.url.toString())
            return true
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val host = request.url.host
            val url = request.url.toString()
            if (request.isForMainFrame) tab.adsAllowed = AdBlock.pageAllowed(url)
            if (adBlockOn && !request.isForMainFrame && host != null && !tab.adsAllowed && tab.host !in adBlockOff) {
                val types = AdBlock.typesOf(url, request.requestHeaders["Accept"], false)
                // The frame the request comes from (an ad iframe's own requests count as its site's).
                val from = request.requestHeaders["Referer"]?.let { Uri.parse(it).host } ?: tab.host.orEmpty()
                if (host != tab.host && AdBlock.isBlocked(host) || AdBlock.blockedByRules(url, host, types, from)) {
                    tab.blocked.incrementAndGet()
                    main.post { updateBadge(tab) }
                    return AdBlock.emptyFor(types)
                }
            }
            if (Downloads.looksLikeMedia(url, request.requestHeaders["Accept"]) && tab.media.add(url)) {
                main.post { updateMedia(tab) }
            }
            return null
        }

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            tab.url = url
            tab.host = Uri.parse(url).host
            tab.loading = true
            tab.blocked.set(0)
            tab.media.clear()
            tab.videoRect = null
            if (tab === current) updateVideoBar()
            tab.translated = false
            tab.icon = favicon
            if (!docStartScript) injectPage(view)
            if (tab === current) updateChrome()
        }

        /** Hide ad elements as soon as the new page is drawn (EasyList + ABPVN rules). */
        private fun hideAds(view: WebView, url: String) {
            val host = Uri.parse(url).host ?: return
            // With document-start scripts, assets/scriptlets.js hides them already, in every frame.
            if (docStartScript || !adBlockOn || host in adBlockOff || isHome(url) || tab.adsAllowed) return
            val script = AdBlock.cosmeticScript(host) ?: return
            view.evaluateJavascript(script, null)
        }

        override fun onPageCommitVisible(view: WebView, url: String) {
            hideAds(view, url)
        }

        override fun onPageFinished(view: WebView, url: String) {
            tab.loading = false
            hideAds(view, url)
            if (!docStartScript) injectPage(view)
            if (!tab.incognito && !isHome(url)) History.add(url, view.title)
            if (tab === current) {
                progress.hide()
                updateChrome()
            }
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
            tab.url = url
            tab.host = Uri.parse(url).host
            if (tab === current) updateChrome()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // The page's process crashed or was killed: give the tab a fresh WebView.
            val wasCurrent = tab === current
            if (wasCurrent) current = null
            destroy(tab)
            tab.web = createWebView(tab)
            if (tab.url.isNotBlank()) tab.web.loadUrl(tab.url)
            if (wasCurrent) select(tab)
            return true
        }
    }

    private inner class Chrome(private val tab: Tab) : WebChromeClient() {
        override fun onProgressChanged(view: WebView, newProgress: Int) {
            if (tab !== current) return
            if (newProgress < 100) {
                if (!progress.isVisible) progress.show()
                progress.setProgressCompat(newProgress, true)
            } else {
                progress.setProgressCompat(100, true)
                progress.hide()
            }
        }

        override fun onReceivedTitle(view: WebView, title: String?) {
            tab.title = title.orEmpty()
            if (!tab.incognito && !isHome(view.url)) view.url?.let { History.add(it, title) }
        }

        override fun onReceivedIcon(view: WebView, icon: Bitmap?) {
            tab.icon = icon
        }

        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            // Pop-ups that open without a tap are almost always ads.
            if (!isUserGesture && adBlockOn) return false
            val child = newTab(null, tab.incognito, parent = tab)
            (resultMsg.obj as WebView.WebViewTransport).webView = child.web
            resultMsg.sendToTarget()
            return true
        }

        override fun onCloseWindow(window: WebView) {
            tabs.firstOrNull { it.web === window }?.let { closeTab(it) }
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            enterFullscreen(view, callback)
        }

        override fun onHideCustomView() = exitFullscreen()

        override fun onShowFileChooser(
            webView: WebView,
            filePathCallback: ValueCallback<Array<Uri>>,
            fileChooserParams: FileChooserParams,
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = filePathCallback
            return runCatching { fileChooser.launch(fileChooserParams.createIntent()) }.onFailure {
                fileCallback = null
                filePathCallback.onReceiveValue(null)
            }.isSuccess
        }

        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            callback.invoke(origin, false, false)
        }

        override fun onPermissionRequest(request: PermissionRequest) = request.deny()

        /** No grey play-button poster before a video loads. */
        override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
    }

    private inner class MediaBridge(private val tab: Tab) {
        @JavascriptInterface
        fun found(url: String?) {
            if (url.isNullOrBlank() || !url.startsWith("http")) return
            if (tab.media.add(url)) main.post { updateMedia(tab) }
        }
    }

    /** Page translation: the page script sends batches of text, answers go back by id. */
    private inner class TranslateBridge(private val web: WebView) {
        @JavascriptInterface
        fun request(id: Int, json: String?) {
            val texts = runCatching { JSONArray(json) }.getOrNull() ?: return
            val list = (0 until texts.length()).map { texts.optString(it) }
            translator.execute {
                val vi = Translate.toVietnamese(list) ?: return@execute
                main.post { web.evaluateJavascript("window.__tbTrApply&&window.__tbTrApply($id," + JSONArray(vi) + ")", null) }
            }
        }
    }

    private fun openExternal(url: String) {
        val intent = runCatching {
            if (url.startsWith("intent:")) Intent.parseUri(url, Intent.URI_INTENT_SCHEME) else Intent(Intent.ACTION_VIEW, Uri.parse(url))
        }.getOrNull() ?: return
        intent.addCategory(Intent.CATEGORY_BROWSABLE)
        intent.component = null
        intent.selector = null
        val opened = runCatching { startActivity(intent) }.isSuccess
        if (!opened) {
            intent.getStringExtra("browser_fallback_url")?.takeIf { it.startsWith("http") }?.let { load(it) }
                ?: Downloads.toast(this, "Không có ứng dụng nào mở được liên kết này")
        }
    }

    // ------------------------------------------------------------------ full screen video

    private fun enterFullscreen(view: View, callback: WebChromeClient.CustomViewCallback) {
        if (customView != null) {
            callback.onCustomViewHidden()
            return
        }
        customView = view
        customCallback = callback
        fullscreen.addView(view, FrameLayout.LayoutParams(-1, -1))
        fullscreen.isVisible = true
        mediaFab.isVisible = false
        root.setPadding(0, 0, 0, 0)
        WindowInsetsControllerCompat(window, root).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        updateVideoBar()
    }

    private fun exitFullscreen() {
        val view = customView ?: return
        customView = null
        fullscreen.removeView(view)
        fullscreen.isVisible = false
        WindowInsetsControllerCompat(window, root).show(WindowInsetsCompat.Type.systemBars())
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        ViewCompat.requestApplyInsets(root)
        customCallback?.onCustomViewHidden()
        customCallback = null
        resetZoom()
        current?.let { updateMedia(it) }
        updateVideoBar()
    }

    // ------------------------------------------------------------------ buttons over the video

    private fun updateVideoBar(pip: Boolean = Build.VERSION.SDK_INT >= 24 && isInPictureInPictureMode) {
        if (!::videoBar.isInitialized) return
        val tab = current
        val whole = customView != null || pseudoFull || pip
        videoBar.setState(dubber.wantSubs, dubber.wantDub, dubber.preparing, customView != null || pseudoFull)
        val rect = tab?.let { videoInWindow(it) }?.apply { offset(-rootOrigin()[0], -rootOrigin()[1]) }
        // In TBrowser's own full screen its player has these buttons.
        val buttons = tab != null && !pip && !pseudoFull && !typing() && (rect != null || whole) && !isHome(tab.url)
        val web = tab?.web?.takeIf { it.isAttachedToWindow }
        videoBar.clip = if (whole || web == null) null else {
            val at = IntArray(2).also { web.getLocationInWindow(it) }
            val o = rootOrigin()
            Rect(at[0] - o[0], at[1] - o[1], at[0] - o[0] + web.width, at[1] - o[1] + web.height)
        }
        videoBar.place(rect, whole, buttons)
        applyCover()
        if (tab != null) {
            dubButton.isVisible = Captions.youtubeId(tab.url) != null || dubber.hasVideo
            updateMedia(tab)
        }
        if (!dubber.hasVideo && rect == null && !whole) videoBar.subtitle(null) else videoBar.subtitle(subtitleText)
    }

    /** The keyboard is up for the address (the buttons would be in the way). */
    private fun typing(): Boolean =
        address.hasFocus() && ViewCompat.getRootWindowInsets(root)?.isVisible(WindowInsetsCompat.Type.ime()) == true

    /** The page's main video in window coordinates, or null. */
    private fun videoInWindow(tab: Tab): Rect? {
        val css = tab.videoRect ?: return null
        @Suppress("DEPRECATION")
        val scale = tab.web.scale
        val web = IntArray(2).also { tab.web.getLocationInWindow(it) }
        // Scrolled since the page measured it: moved by as much (the view's scroll is the
        // page's, in screen pixels).
        var dx = 0f
        var dy = 0f
        if (!tab.videoFixed && scale > 0f) {
            dx = tab.web.scrollX - tab.videoScrollX * scale
            dy = tab.web.scrollY - tab.videoScrollY * scale
            if (kotlin.math.abs(dy) > tab.web.height * 3 || kotlin.math.abs(dx) > tab.web.width * 3) {
                dx = 0f
                dy = 0f
            }
        }
        val r = Rect(
            web[0] + (css.left * scale - dx).toInt(), web[1] + (css.top * scale - dy).toInt(),
            web[0] + (css.right * scale - dx).toInt(), web[1] + (css.bottom * scale - dy).toInt(),
        )
        // Scrolled out of the page's view (under the address bar): none on screen.
        val view = Rect(web[0], web[1], web[0] + tab.web.width, web[1] + tab.web.height)
        val seen = Rect(r)
        if (!seen.intersect(view) || seen.height() < 40) return null
        return r
    }

    /** Window position of the root's content corner (where the video buttons are placed from). */
    private fun rootOrigin(): IntArray {
        val at = IntArray(2).also { root.getLocationInWindow(it) }
        return intArrayOf(at[0] + root.paddingLeft, at[1] + root.paddingTop)
    }

    // ---- subtitles drawn in the picture

    /** The original line under the Vietnamese one (fractions of the picture), when read ahead. */
    private var coverBox: android.graphics.RectF? = null
    private var coverLines = 1

    private fun applyCover() {
        if (!::videoBar.isInitialized || screenReading) return
        val tab = current
        val box = coverBox
        if (tab == null || box == null) {
            videoBar.cover(null, 1)
            return
        }
        val video = if (customView != null) Rect(0, 0, window.decorView.width, window.decorView.height) else videoInWindow(tab)
        if (video == null) {
            videoBar.cover(null, 1)
            return
        }
        // Where the picture is inside the video element (it keeps its proportions).
        var left = video.left.toFloat()
        var top = video.top.toFloat()
        var w = video.width().toFloat()
        var h = video.height().toFloat()
        if (tab.videoW > 0 && tab.videoH > 0) {
            val s = minOf(w / tab.videoW, h / tab.videoH)
            val pw = tab.videoW * s
            val ph = tab.videoH * s
            left += (w - pw) / 2
            top += (h - ph) / 2
            w = pw
            h = ph
        }
        val origin = rootOrigin()
        val r = Rect(
            (left + box.left * w).toInt() - origin[0], (top + box.top * h).toInt() - origin[1],
            (left + box.right * w).toInt() - origin[0], (top + box.bottom * h).toInt() - origin[1],
        )
        videoBar.cover(r, coverLines)
    }

    private val screenText by lazy { ScreenText(this) }
    private var screenReading = false
    private var screenProblemShown = false

    private val screenTick = object : Runnable {
        override fun run() {
            if (!screenReading) return
            readScreenOnce()
            main.postDelayed(this, if (current?.playing == true) 250L else 1_000L)
        }
    }

    private fun readScreen(on: Boolean) {
        screenReading = on
        main.removeCallbacks(screenTick)
        if (::videoBar.isInitialized) videoBar.cover(null, 1)
        screenProblemShown = false
        if (on) main.postDelayed(screenTick, 300)
    }

    private fun readScreenOnce() {
        val tab = current ?: return
        if (Build.VERSION.SDK_INT >= 24 && isInPictureInPictureMode) return
        if (!::videoBar.isInitialized || lifecycle.currentState < Lifecycle.State.RESUMED) return
        val video = if (customView != null) {
            Rect(0, 0, window.decorView.width, window.decorView.height)
        } else {
            videoInWindow(tab) ?: return
        }
        val visible = Rect(0, 0, window.decorView.width, window.decorView.height)
        // Subtitles sit in the lower part of the picture.
        val area = Rect(video.left, video.top + (video.height() * 0.5f).toInt(), video.right, video.bottom)
        if (!area.intersect(visible)) return
        val skip = videoBar.obstacles() + if (::fullPlayer.isInitialized) fullPlayer.obstacles() else emptyList()
        screenText.read(area, video, skip) { line ->
            if (!screenReading) return@read
            val origin = rootOrigin()
            line?.let { videoBar.cover(Rect(it.box).apply { offset(-origin[0], -origin[1]) }, it.lines) }
            dubber.onScreenLine(line?.text)
            val problem = screenText.problem
            if (problem != null && !screenProblemShown) {
                screenProblemShown = true
                val waiting = problem.contains("download", true) || problem.contains("module", true)
                showPill(if (waiting) "Đang tải bộ đọc chữ của Google, đợi ít phút rồi thử lại" else "Chưa đọc được chữ trên video: $problem")
                main.postDelayed({ showPill(null) }, 7_000)
            }
            if (screenText.failures >= 8) {
                // Keeps failing: stop instead of trying three times a second.
                readScreen(false)
                showPill("Máy chưa đọc được chữ trên video (cần Google Play services)")
                main.postDelayed({ showPill(null) }, 7_000)
            }
        }
    }

    /**
     * Back to the page's normal size: after the small window or a turn of the screen, the
     * page keeps the zoom it took in the other size.
     */
    private fun resetZoom(tab: Tab? = current) {
        val web = tab?.web ?: return
        main.postDelayed({
            web.evaluateJavascript(
                "(function(){var m=document.querySelector('meta[name=viewport]');if(!m)return;" +
                    "var c=m.content;m.content=c+',maximum-scale=1';setTimeout(function(){m.content=c},400);})()",
                null,
            )
            for (i in 0 until 12) if (!web.zoomOut()) break
        }, 450)
    }

    private fun page(code: String) {
        current?.web?.evaluateJavascript(code, null)
    }

    /** Keeps the full screen player's time bar and play button in step with the video. */
    private val playerTick = object : Runnable {
        override fun run() {
            if (!pseudoFull) return
            current?.web?.evaluateJavascript("window.__tbInfo?window.__tbInfo():''") { result ->
                val json = runCatching { org.json.JSONTokener(result).nextValue() as? String }.getOrNull()
                val info = json?.takeIf { it.startsWith("{") }?.let { runCatching { org.json.JSONObject(it) }.getOrNull() }
                if (info != null && pseudoFull) fullPlayer.update(info.optDouble("t"), info.optDouble("d"), info.optBoolean("p"))
            }
            main.postDelayed(this, 500)
        }
    }

    private fun playerMenu() {
        val tab = current ?: return
        val items = arrayOf(
            "Tốc độ phát",
            if (dubber.wantSubs) "Tắt phụ đề tiếng Việt" else "Phụ đề tiếng Việt",
            if (dubber.wantDub) "Tắt lồng tiếng Việt" else "Lồng tiếng Việt",
            "Tải video",
            "Nghe dưới nền",
            "Cài đặt phụ đề & lồng tiếng",
            "Hẹn giờ dừng phát" + (sleepLabel()?.let { " · $it" } ?: ""),
        )
        MaterialAlertDialogBuilder(this)
            .setTitle(tab.title.take(60))
            .setItems(items) { _, which ->
                when (which) {
                    0 -> speedMenu()
                    1 -> dubber.toggleSubtitles()
                    2 -> dubber.toggleDub()
                    3 -> downloadVideo()
                    4 -> listenInBackground()
                    5 -> DubSheet(this, dubber).show()
                    6 -> sleepMenu()
                }
            }
            .show()
    }

    private fun speedMenu() {
        val speeds = listOf(0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0)
        MaterialAlertDialogBuilder(this)
            .setTitle("Tốc độ phát")
            .setItems(speeds.map { if (it == 1.0) "Bình thường" else "${it}×" }.toTypedArray()) { _, which ->
                page("window.__tbRate&&window.__tbRate(${speeds[which]})")
                fullPlayer.flash(if (speeds[which] == 1.0) "Tốc độ bình thường" else "Tốc độ ${speeds[which]}×")
            }
            .show()
    }

    /** YouTube's own quality levels; other players do not let a page change it. */
    private fun qualityMenu() {
        val tab = current ?: return
        tab.web.evaluateJavascript("window.__tbQualities?window.__tbQualities():''") { result ->
            val json = runCatching { org.json.JSONTokener(result).nextValue() as? String }.getOrNull().orEmpty()
            val info = runCatching { org.json.JSONObject(json) }.getOrNull()
            val list = info?.optJSONArray("list")?.let { arr -> List(arr.length()) { arr.optString(it) } }.orEmpty()
            if (list.isEmpty()) {
                fullPlayer.flash("Trang này không cho đổi chất lượng")
                return@evaluateJavascript
            }
            val names = mapOf(
                "highres" to "4320p", "hd2880" to "2880p", "hd2160" to "2160p (4K)", "hd1440" to "1440p", "hd1080" to "1080p",
                "hd720" to "720p", "large" to "480p", "medium" to "360p", "small" to "240p", "tiny" to "144p", "auto" to "Tự động",
            )
            val cur = info?.optString("cur").orEmpty()
            MaterialAlertDialogBuilder(this)
                .setTitle("Chất lượng")
                .setSingleChoiceItems(list.map { names[it] ?: it }.toTypedArray(), list.indexOf(cur)) { dialog, which ->
                    page("window.__tbQuality&&window.__tbQuality('${list[which]}')")
                    fullPlayer.flash(names[list[which]] ?: list[which])
                    dialog.dismiss()
                }
                .show()
        }
    }

    private var touchX = 0f
    private var touchY = 0f
    private var touchAt = 0L

    /** A tap on the video brings its buttons back for a moment. */
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                touchX = ev.x
                touchY = ev.y
                touchAt = ev.eventTime
            }
            MotionEvent.ACTION_UP -> {
                val slop = 24 * resources.displayMetrics.density
                val tap = ev.eventTime - touchAt < 400 && kotlin.math.abs(ev.x - touchX) < slop && kotlin.math.abs(ev.y - touchY) < slop
                if (tap && ::videoBar.isInitialized && !pseudoFull) {
                    // The activity's touch coordinates are the window's.
                    if (customView != null || videoBar.hit(ev.x, ev.y, rootOrigin())) videoBar.wake()
                }
            }
        }
        return super.dispatchTouchEvent(ev)
    }

    private fun toggleFullscreen() {
        when {
            customView != null -> exitFullscreen()
            pseudoFull -> exitPseudoFull()
            else -> enterPseudoFull()
        }
    }

    /** The page's video over the whole screen, without the page's own full screen. */
    private fun enterPseudoFull() {
        val tab = current ?: return
        pseudoFull = true
        hiddenForFull.clear()
        val column = webContainer.parent as? ViewGroup
        if (column != null) for (i in 0 until column.childCount) {
            val child = column.getChildAt(i)
            if (child !== webContainer && child.isVisible) {
                child.isVisible = false
                hiddenForFull += child
            }
        }
        if (mediaFab.isVisible) { mediaFab.isVisible = false; hiddenForFull += mediaFab }
        root.setPadding(0, 0, 0, 0)
        WindowInsetsControllerCompat(window, root).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        if (tab.videoW == 0 || tab.videoW >= tab.videoH) requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        tab.web.evaluateJavascript("window.__tbVideoOnly&&window.__tbVideoOnly(true)", null)
        fullPlayer.show(tab.title)
        main.removeCallbacks(playerTick)
        main.post(playerTick)
        updateVideoBar()
    }

    private fun exitPseudoFull() {
        if (!pseudoFull) return
        pseudoFull = false
        hiddenForFull.forEach { it.isVisible = true }
        hiddenForFull.clear()
        WindowInsetsControllerCompat(window, root).show(WindowInsetsCompat.Type.systemBars())
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        ViewCompat.requestApplyInsets(root)
        current?.web?.evaluateJavascript("window.__tbVideoOnly&&window.__tbVideoOnly(false)", null)
        current?.web?.evaluateJavascript("window.__tbFit&&window.__tbFit('')", null)
        fullPlayer.hide()
        main.removeCallbacks(playerTick)
        resetZoom()
        updateVideoBar()
    }

    private fun listenInBackground() {
        val tab = current ?: return
        if (!Prefs.bgPlay) Prefs.bgPlay = true
        tab.web.evaluateJavascript("window.__tbMedia&&window.__tbMedia('play')", null)
        backgroundAsked = true
        Downloads.toast(this, "Đang phát dưới nền · điều khiển ở thanh thông báo")
        moveTaskToBack(true)
    }

    /** Download the video on screen: YouTube's own streams, or the links the page loaded. */
    private fun downloadVideo() {
        val tab = current ?: return
        val title = tab.title.replace(Regex("""[\\/:*?"<>|\n]+"""), " ").trim().take(80).ifEmpty { "video" }
        val yt = Captions.youtubeId(tab.url)
        if (yt != null) {
            Downloads.toast(this, "Đang lấy link tải…")
            lifecycleScope.launch {
                val streams = withContext(Dispatchers.IO) { runCatching { Captions.youtubeStreams(yt) }.getOrDefault(emptyList()) }
                if (streams.isEmpty()) {
                    Downloads.toast(this@BrowserActivity, "YouTube không cho tải video này")
                    return@launch
                }
                MaterialAlertDialogBuilder(this@BrowserActivity)
                    .setTitle("Tải video YouTube")
                    .setItems(streams.map { it.label }.toTypedArray()) { _, which ->
                        val s = streams[which]
                        val ext = when {
                            s.mime == "audio/mp4" -> "m4a"
                            s.mime.endsWith("webm") -> "webm"
                            else -> "mp4"
                        }
                        Downloads.ask(this@BrowserActivity, s.url, s.userAgent, "attachment; filename=\"$title.$ext\"", s.mime, null, null)
                    }
                    .setNegativeButton("Đóng", null)
                    .show()
            }
            return
        }
        tab.web.evaluateJavascript("window.__tbSrc?window.__tbSrc():''") { result ->
            val src = runCatching { org.json.JSONTokener(result).nextValue() as? String }.getOrNull().orEmpty()
            if (src.startsWith("http")) tab.media += src
            if (synchronized(tab.media) { tab.media.isEmpty() }) {
                Downloads.toast(this, "Video trên trang này được bảo vệ (blob/DRM) nên chưa tìm thấy link tải")
            } else {
                showMedia()
            }
        }
    }

    // ------------------------------------------------------------------ long press

    private fun onLongPress(tab: Tab): Boolean {
        val hit = tab.web.hitTestResult
        when (hit.type) {
            WebView.HitTestResult.SRC_ANCHOR_TYPE -> linkMenu(hit.extra, null, tab)
            WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE -> {
                val image = hit.extra
                val handler = Handler(Looper.getMainLooper()) { msg ->
                    linkMenu(msg.data.getString("url"), image, tab)
                    true
                }
                tab.web.requestFocusNodeHref(handler.obtainMessage())
            }
            WebView.HitTestResult.IMAGE_TYPE -> linkMenu(null, hit.extra, tab)
            else -> return false
        }
        return true
    }

    private fun linkMenu(link: String?, image: String?, tab: Tab) {
        val actions = ArrayList<Pair<String, () -> Unit>>()
        if (!link.isNullOrBlank()) {
            actions += "Mở trong tab mới" to { newTab(link, tab.incognito, parent = tab, select = false); Downloads.toast(this, "Đã mở trong tab mới") }
            actions += "Mở trong tab ẩn danh" to { newTab(link, incognito = true) }
            actions += "Sao chép liên kết" to { Downloads.copy(this, link) }
            actions += "Chia sẻ liên kết" to { share(link) }
            actions += "Tải liên kết xuống" to { Downloads.ask(this, link, tab.web.settings.userAgentString, null, null, tab.url, cookies(tab)) }
        }
        if (!image.isNullOrBlank()) {
            actions += "Mở ảnh" to { newTab(image, tab.incognito, parent = tab) }
            actions += "Tải ảnh xuống" to { Downloads.ask(this, image, tab.web.settings.userAgentString, null, null, tab.url, cookies(tab)) }
        }
        if (actions.isEmpty()) return
        MaterialAlertDialogBuilder(this)
            .setTitle(link ?: image)
            .setItems(actions.map { it.first }.toTypedArray()) { _, which -> actions[which].second() }
            .show()
    }

    private fun share(text: String) {
        runCatching {
            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Chia sẻ"))
        }
    }

    // ------------------------------------------------------------------ sheets

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun expanded(sheet: BottomSheetDialog) = sheet.apply {
        behavior.state = BottomSheetBehavior.STATE_EXPANDED
        behavior.skipCollapsed = true
    }

    private fun showTabs() {
        current?.let { it.thumb = capture(it.web) }
        val sheet = BottomSheetDialog(this)
        val view = layoutInflater.inflate(R.layout.sheet_tabs, null)
        val list = view.findViewById<RecyclerView>(R.id.tabList)
        val title = view.findViewById<TextView>(R.id.tabsTitle)
        fun refreshTitle() {
            val incognito = tabs.count { it.incognito }
            title.text = "${tabs.size} tab" + if (incognito > 0) " · $incognito ẩn danh" else ""
        }
        refreshTitle()
        list.layoutManager = GridLayoutManager(this, 2)
        list.adapter = object : RecyclerView.Adapter<RecyclerView.ViewHolder>() {
            override fun getItemCount() = tabs.size
            override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) =
                object : RecyclerView.ViewHolder(layoutInflater.inflate(R.layout.item_tab, parent, false)) {}

            override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) {
                val tab = tabs[position]
                val v = holder.itemView
                val card = v as com.google.android.material.card.MaterialCardView
                card.strokeColor = color(if (tab === current) R.color.accent else R.color.divider)
                card.strokeWidth = dp(if (tab === current) 2 else 1)
                v.findViewById<TextView>(R.id.title).text = when {
                    tab.title.isNotBlank() -> tab.title
                    isHome(tab.url) -> "Trang chủ"
                    else -> displayUrl(tab.url)
                }
                v.findViewById<ImageView>(R.id.icon).apply {
                    if (tab.incognito) {
                        setImageResource(R.drawable.ic_incognito)
                        setColorFilter(color(R.color.accent))
                    } else if (tab.icon != null) {
                        clearColorFilter()
                        setImageBitmap(tab.icon)
                    } else {
                        setImageResource(R.drawable.ic_globe)
                        setColorFilter(color(R.color.bar_dim))
                    }
                }
                val thumb = v.findViewById<ImageView>(R.id.thumb)
                val url = v.findViewById<TextView>(R.id.url)
                thumb.setImageBitmap(tab.thumb)
                url.isVisible = tab.thumb == null
                url.text = if (isHome(tab.url)) "Trang chủ" else displayUrl(tab.pendingUrl ?: tab.url)
                v.setOnClickListener {
                    select(tab)
                    sheet.dismiss()
                }
                v.findViewById<View>(R.id.close).setOnClickListener {
                    val at = holder.bindingAdapterPosition
                    if (at < 0) return@setOnClickListener
                    closeTab(tab)
                    notifyItemRemoved(at)
                    refreshTitle()
                    if (tabs.size == 1 && tabs[0] !== tab) notifyItemChanged(0)
                }
            }
        }
        tabs.indexOf(current).takeIf { it >= 0 }?.let { list.scrollToPosition(it) }
        view.findViewById<MaterialButton>(R.id.newTab).setOnClickListener {
            newTab(Prefs.homePage, incognito = false)
            sheet.dismiss()
            address.requestFocus()
        }
        view.findViewById<MaterialButton>(R.id.newIncognito).setOnClickListener {
            if (!multiProfile) Downloads.toast(this, "Tab ẩn danh: không lưu lịch sử")
            newTab(Prefs.homePage, incognito = true)
            sheet.dismiss()
        }
        view.findViewById<MaterialButton>(R.id.closeAll).setOnClickListener {
            MaterialAlertDialogBuilder(this)
                .setTitle("Đóng tất cả tab?")
                .setPositiveButton("Đóng") { _, _ ->
                    tabs.toList().forEach { destroy(it) }
                    tabs.clear()
                    current = null
                    forgetIncognito()
                    newTab(Prefs.homePage, incognito = false)
                    sheet.dismiss()
                }
                .setNegativeButton("Hủy", null)
                .show()
        }
        sheet.setContentView(view)
        expanded(sheet).show()
    }

    private fun showMenu() {
        val tab = current ?: return
        val sheet = BottomSheetDialog(this)
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), 0, dp(12), dp(18))
        }
        box.addView(View(this).apply { setBackgroundResource(R.drawable.handle) }, LinearLayout.LayoutParams(dp(36), dp(4)).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            topMargin = dp(10)
            bottomMargin = dp(14)
        })

        // Page header: title and address of the current page.
        if (!isHome(tab.url)) {
            box.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(10), 0, dp(10), dp(12))
                addView(TextView(context).apply {
                    text = tab.title.ifBlank { displayUrl(tab.url) }
                    setTextColor(color(R.color.bar_fg))
                    textSize = 16f
                    paint.isFakeBoldText = true
                    maxLines = 1
                    ellipsize = android.text.TextUtils.TruncateAt.END
                })
                addView(TextView(context).apply {
                    val blocked = tab.blocked.get()
                    text = displayUrl(tab.url) + if (blocked > 0 && adBlockOn) "  ·  đã chặn $blocked quảng cáo" else ""
                    setTextColor(color(R.color.bar_dim))
                    textSize = 12.5f
                    maxLines = 1
                    ellipsize = android.text.TextUtils.TruncateAt.END
                })
            })
        }

        val tiles = listOf(
            Triple(R.drawable.ic_incognito, "Tab ẩn danh") { newTab(Prefs.homePage, incognito = true) },
            Triple(R.drawable.ic_history, "Lịch sử") { showHistory() },
            Triple(R.drawable.ic_download, "Tải xuống") { Downloads.openDownloads(this) },
            Triple(R.drawable.ic_translate, if (tab.translated) "Bản gốc" else "Dịch trang") { translatePage(tab) },
            Triple(R.drawable.ic_dub, "Lồng tiếng") { DubSheet(this, dubber).show() },
            Triple(R.drawable.ic_pip, "Cửa sổ nhỏ") { enterPip() },
            Triple(R.drawable.ic_share, "Chia sẻ") { if (!isHome(tab.url)) share(tab.url) },
            Triple(R.drawable.ic_delete, "Xóa dữ liệu") { clearData() },
            Triple(R.drawable.ic_update, "Cập nhật") { Updates.check(this, manual = true) },
            Triple(R.drawable.ic_close, "Thoát") { exitApp() },
        )
        tiles.chunked(5).forEach { row ->
            box.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                row.forEach { (icon, label, action) ->
                    addView(menuTile(icon, label) {
                        sheet.dismiss()
                        action()
                    }, LinearLayout.LayoutParams(0, -2, 1f))
                }
            })
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.card_bg)
            setPadding(0, dp(4), 0, dp(4))
        }
        box.addView(card, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) })
        card.addView(switchRow(R.drawable.ic_shield, "Chặn quảng cáo", "${AdBlock.size / 1000}k tên miền quảng cáo & theo dõi", adBlockOn) {
            adBlockOn = it
            Prefs.adBlock = it
            tab.web.reload()
        })
        val host = tab.host
        if (host != null && !isHome(tab.url)) {
            card.addView(switchRow(R.drawable.ic_globe, "Cho phép quảng cáo trên trang này", host, host in adBlockOff) { allow ->
                val set = adBlockOff.toMutableSet()
                if (allow) set += host else set -= host
                adBlockOff = set
                Prefs.adBlockOff = set
                tab.web.reload()
            })
        }
        card.addView(switchRow(R.drawable.ic_lock, "Chống chặn web", "DNS bảo mật + tách gói, vào được trang bị nhà mạng chặn", Prefs.bypass) {
            Prefs.bypass = it
            applyProxy { tab.web.reload() }
        })
        card.addView(switchRow(R.drawable.ic_headphones, "Phát dưới nền", "Thoát app hoặc tắt màn hình vẫn nghe tiếp", Prefs.bgPlay) {
            Prefs.bgPlay = it
        })
        card.addView(switchRow(R.drawable.ic_pause, "Chặn video tự phát", "Video chỉ phát khi bạn bấm phát", Prefs.noAutoplay) { on ->
            Prefs.noAutoplay = on
            for (t in tabs) t.web.evaluateJavascript("window.__tbNoAutoplay&&window.__tbNoAutoplay($on)", null)
        })
        card.addView(switchRow(R.drawable.ic_timer, "Hẹn giờ dừng phát", sleepLabel() ?: "Tự dừng video sau một khoảng thời gian", sleepAt > 0 || sleepAtEnd) { on ->
            sheet.dismiss()
            if (on) sleepMenu() else {
                cancelSleep()
                Downloads.toast(this, "Đã tắt hẹn giờ")
            }
        })
        card.addView(switchRow(R.drawable.ic_pip, "Tự thu nhỏ video khi thoát app", "Chụm/kéo 2 ngón để phóng to, thu nhỏ cửa sổ", Prefs.autoPip) {
            Prefs.autoPip = it
            updatePip()
        })
        card.addView(switchRow(R.drawable.ic_desktop, "Trang bản máy tính", null, tab.desktop) {
            tab.desktop = it
            applyDesktop(tab.web.settings, it)
            tab.web.reload()
        })
        card.addView(switchRow(R.drawable.ic_dark, "Chế độ tối", "Cả giao diện và trang web", isNight()) { dark ->
            sheet.dismiss()
            val mode = if (dark) AppCompatDelegate.MODE_NIGHT_YES else AppCompatDelegate.MODE_NIGHT_NO
            Prefs.nightMode = mode
            main.postDelayed({ AppCompatDelegate.setDefaultNightMode(mode) }, 180)
        })

        box.addView(TextView(this).apply {
            text = "TBrowser ${BuildConfig.VERSION_NAME}"
            setTextColor(color(R.color.bar_dim))
            textSize = 11.5f
            gravity = Gravity.CENTER
            setPadding(0, dp(14), 0, 0)
        })

        sheet.setContentView(android.widget.ScrollView(this).apply { addView(box) })
        expanded(sheet).show()
    }

    /** Close the browser completely (also stops background play). */
    private fun exitApp() {
        current?.web?.evaluateJavascript("window.__tbMedia&&window.__tbMedia('pause')", null)
        MediaService.hide(this)
        saveSession()
        finishAndRemoveTask()
    }

    private fun menuTile(icon: Int, label: String, onClick: () -> Unit): View = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        setBackgroundResource(R.drawable.ripple_tile)
        setPadding(0, dp(8), 0, dp(10))
        addView(ImageView(context).apply {
            setImageResource(icon)
            setColorFilter(color(R.color.bar_fg))
            setBackgroundResource(R.drawable.icon_circle)
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }, LinearLayout.LayoutParams(dp(52), dp(52)))
        addView(TextView(context).apply {
            text = label
            setTextColor(color(R.color.bar_fg))
            textSize = 12f
            gravity = Gravity.CENTER
            maxLines = 1
            setPadding(dp(2), dp(7), dp(2), 0)
        })
        setOnClickListener { onClick() }
    }

    private fun switchRow(icon: Int, title: String, subtitle: String?, checked: Boolean, onChange: (Boolean) -> Unit): View =
        LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(58)
            setPadding(dp(16), dp(6), dp(12), dp(6))
            setBackgroundResource(R.drawable.ripple_tile)
            addView(ImageView(context).apply {
                setImageResource(icon)
                setColorFilter(color(R.color.bar_dim))
            }, LinearLayout.LayoutParams(dp(22), dp(22)))
            val texts = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(16), 0, dp(8), 0)
                addView(TextView(context).apply {
                    text = title
                    setTextColor(color(R.color.bar_fg))
                    textSize = 15f
                })
                if (subtitle != null) addView(TextView(context).apply {
                    text = subtitle
                    setTextColor(color(R.color.bar_dim))
                    textSize = 12f
                })
            }
            addView(texts, LinearLayout.LayoutParams(0, -2, 1f))
            val toggle = MaterialSwitch(context).apply {
                isChecked = checked
                setOnCheckedChangeListener { _, on -> onChange(on) }
            }
            addView(toggle)
            setOnClickListener { toggle.toggle() }
        }

    private fun translatePage(tab: Tab) {
        if (tab.translated) {
            tab.web.evaluateJavascript("window.__tbTrRestore&&window.__tbTrRestore()", null)
            tab.translated = false
            return
        }
        if (isHome(tab.url)) return
        if (!docStartScript) injectPage(tab.web)
        tab.translated = true
        showPill("Đang dịch trang sang tiếng Việt…")
        tab.web.evaluateJavascript("window.__tbTranslate?window.__tbTranslate():0") { count ->
            main.postDelayed({ showPill(null) }, if ((count?.toIntOrNull() ?: 0) > 0) 1_800 else 0)
        }
    }

    private fun showHistory() {
        val entries = History.list()
        if (entries.isEmpty()) {
            Downloads.toast(this, "Chưa có lịch sử")
            return
        }
        val format = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT)
        val rows = entries.map {
            mapOf("t" to it.title.ifBlank { displayUrl(it.url) }, "s" to displayUrl(it.url) + " · " + format.format(Date(it.time)))
        }
        val adapter = SimpleAdapter(this, rows, android.R.layout.simple_list_item_2, arrayOf("t", "s"), intArrayOf(android.R.id.text1, android.R.id.text2))
        MaterialAlertDialogBuilder(this)
            .setTitle("Lịch sử")
            .setAdapter(adapter) { _, which -> load(entries[which].url) }
            .setNeutralButton("Xóa lịch sử") { _, _ ->
                History.clear()
                Downloads.toast(this, "Đã xóa lịch sử")
            }
            .setNegativeButton("Đóng", null)
            .show()
    }

    private fun clearData() {
        MaterialAlertDialogBuilder(this)
            .setTitle("Xóa dữ liệu duyệt web?")
            .setMessage("Xóa lịch sử, cookie (sẽ phải đăng nhập lại), bộ nhớ đệm và dữ liệu trang web.")
            .setPositiveButton("Xóa") { _, _ ->
                CookieManager.getInstance().removeAllCookies(null)
                WebStorage.getInstance().deleteAllData()
                tabs.forEach {
                    it.web.clearCache(true)
                    it.web.clearFormData()
                }
                History.clear()
                Downloads.toast(this, "Đã xóa dữ liệu duyệt web")
            }
            .setNegativeButton("Hủy", null)
            .show()
    }

    private fun showMedia() {
        val tab = current ?: return
        val list = synchronized(tab.media) { tab.media.toList() }.reversed()
        if (list.isEmpty()) return
        val labels = list.map { url ->
            val name = Uri.parse(url).lastPathSegment?.takeIf { it.isNotBlank() } ?: url
            (if (Downloads.isStream(url)) "📡 " else "🎬 ") + name.take(60)
        }
        MaterialAlertDialogBuilder(this)
            .setTitle("Video / âm thanh trên trang")
            .setItems(labels.toTypedArray()) { _, which ->
                val url = list[which]
                MaterialAlertDialogBuilder(this)
                    .setTitle(labels[which])
                    .setItems(arrayOf("Tải xuống", "Sao chép link", "Mở bằng ứng dụng khác")) { _, action ->
                        when (action) {
                            0 -> Downloads.ask(this, url, tab.web.settings.userAgentString, null, null, tab.url, cookies(tab))
                            1 -> Downloads.copy(this, url)
                            2 -> runCatching {
                                startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse(url), if (Downloads.isStream(url)) "video/*" else "video/*"))
                            }.onFailure { Downloads.toast(this, "Không có ứng dụng phát được") }
                        }
                    }
                    .show()
            }
            .show()
    }

    // ------------------------------------------------------------------ anti-blocking proxy

    /** Route WebView traffic through [Bypass] (or directly), then run [then]. */
    private fun applyProxy(then: () -> Unit) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
            if (Prefs.bypass) Downloads.toast(this, "WebView trên máy quá cũ, chưa dùng được Chống chặn web")
            then()
            return
        }
        val executor = ContextCompat.getMainExecutor(this)
        if (Prefs.bypass) {
            val port = runCatching { Bypass.start() }.getOrNull()
            if (port == null) {
                then()
                return
            }
            val config = ProxyConfig.Builder().addProxyRule("127.0.0.1:$port").build()
            ProxyController.getInstance().setProxyOverride(config, executor) { then() }
        } else {
            ProxyController.getInstance().clearProxyOverride(executor) { then() }
        }
    }

    companion object {
        const val HOME = "file:///android_asset/home.html"
        private const val INCOGNITO = "incognito"
        private const val PIP_TOGGLE = "com.personal.tbrowser.PIP_TOGGLE"
        private const val DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    }
}
