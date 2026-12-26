package com.personal.tbrowser

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Keeps the browser alive while a page plays sound with the app in the background, and shows
 * the media notification (also on the lock screen and for headset buttons).
 * The page itself is controlled by [BrowserActivity] through [controller].
 */
class MediaService : Service() {

    companion object {
        private const val CHANNEL = "playback"
        private const val ID = 7
        private const val EXTRA_TITLE = "title"
        private const val EXTRA_SITE = "site"
        private const val EXTRA_PLAYING = "playing"
        const val ACTION_PLAY = "com.personal.tbrowser.PLAY"
        const val ACTION_PAUSE = "com.personal.tbrowser.PAUSE"
        const val ACTION_CLOSE = "com.personal.tbrowser.CLOSE"

        /** Receives "play", "pause" and "close" from the notification. */
        @Volatile var controller: ((String) -> Unit)? = null

        @Volatile var running = false
            private set

        fun show(context: Context, title: String, site: String, playing: Boolean) {
            val intent = Intent(context, MediaService::class.java)
                .putExtra(EXTRA_TITLE, title).putExtra(EXTRA_SITE, site).putExtra(EXTRA_PLAYING, playing)
            runCatching { ContextCompat.startForegroundService(context, intent) }
        }

        fun hide(context: Context) {
            if (running) context.stopService(Intent(context, MediaService::class.java))
        }
    }

    private lateinit var session: MediaSessionCompat
    private var title = ""
    private var site = ""
    private var playing = true

    override fun onCreate() {
        super.onCreate()
        running = true
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, "Phát dưới nền", NotificationManager.IMPORTANCE_LOW).apply {
                    setShowBadge(false)
                },
            )
        }
        session = MediaSessionCompat(this, "TBrowser").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() = send("play")
                override fun onPause() = send("pause")
                override fun onStop() = send("close")
            })
            isActive = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PLAY -> send("play")
            ACTION_PAUSE -> send("pause")
            ACTION_CLOSE -> {
                send("close")
                stopSelf()
                return START_NOT_STICKY
            }
            else -> {
                title = intent?.getStringExtra(EXTRA_TITLE).orEmpty()
                site = intent?.getStringExtra(EXTRA_SITE).orEmpty()
                playing = intent?.getBooleanExtra(EXTRA_PLAYING, true) ?: true
            }
        }
        val notification = build()
        val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0
        runCatching { ServiceCompat.startForeground(this, ID, notification, type) }
            .onFailure { stopSelf() }
        return START_NOT_STICKY
    }

    private fun send(command: String) {
        if (command == "play") playing = true
        if (command == "pause") playing = false
        controller?.invoke(command)
        if (command != "close" && running) {
            runCatching { getSystemService(NotificationManager::class.java).notify(ID, build()) }
        }
    }

    private fun action(action: String, requestCode: Int): PendingIntent =
        PendingIntent.getService(
            this, requestCode, Intent(this, MediaService::class.java).setAction(action),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

    private fun build(): Notification {
        session.setMetadata(
            MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title.ifBlank { site })
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, site)
                .build(),
        )
        session.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE or
                    PlaybackStateCompat.ACTION_PLAY_PAUSE or PlaybackStateCompat.ACTION_STOP)
                .setState(
                    if (playing) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED,
                    PlaybackStateCompat.PLAYBACK_POSITION_UNKNOWN, 1f,
                )
                .build(),
        )
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, BrowserActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val toggle = if (playing) {
            NotificationCompat.Action(R.drawable.ic_pause, "Tạm dừng", action(ACTION_PAUSE, 1))
        } else {
            NotificationCompat.Action(R.drawable.ic_play, "Phát", action(ACTION_PLAY, 2))
        }
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title.ifBlank { site })
            .setContentText(site)
            .setContentIntent(open)
            .setDeleteIntent(action(ACTION_CLOSE, 3))
            .setOngoing(playing)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(toggle)
            .addAction(NotificationCompat.Action(R.drawable.ic_close, "Đóng", action(ACTION_CLOSE, 3)))
            .setStyle(
                androidx.media.app.NotificationCompat.MediaStyle()
                    .setMediaSession(session.sessionToken)
                    .setShowActionsInCompactView(0, 1),
            )
            .build()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        running = false
        session.isActive = false
        session.release()
        super.onDestroy()
    }
}
