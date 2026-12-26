package com.personal.tbrowser

import android.app.Application
import android.content.Context
import android.content.SharedPreferences
import androidx.appcompat.app.AppCompatDelegate

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        instance = this
        Prefs.init(this)
        AppCompatDelegate.setDefaultNightMode(Prefs.nightMode)
        AdBlock.init(this)
        History.init(this)
        DubSettings.init(this)
    }

    companion object {
        lateinit var instance: App
            private set
    }
}

/** Small settings store. */
object Prefs {
    private lateinit var prefs: SharedPreferences

    fun init(context: Context) {
        prefs = context.getSharedPreferences("tbrowser", Context.MODE_PRIVATE)
    }

    /** AppCompatDelegate night mode: follow the system until the user picks light or dark. */
    var nightMode: Int
        get() = prefs.getInt("night_mode", AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM)
        set(v) = prefs.edit().putInt("night_mode", v).apply()

    /** Secure DNS + split TLS handshake through the in-app proxy (see [Bypass]). */
    var bypass: Boolean
        get() = prefs.getBoolean("bypass", true)
        set(v) = prefs.edit().putBoolean("bypass", v).apply()

    /** Keep pages playing when the app is in the background or the screen is off. */
    var bgPlay: Boolean
        get() = prefs.getBoolean("bg_play", true)
        set(v) = prefs.edit().putBoolean("bg_play", v).apply()

    /** Shrink a playing video into the picture-in-picture window when leaving the app. */
    var autoPip: Boolean
        get() = prefs.getBoolean("auto_pip", true)
        set(v) = prefs.edit().putBoolean("auto_pip", v).apply()

    var adBlock: Boolean
        get() = prefs.getBoolean("adblock", true)
        set(v) = prefs.edit().putBoolean("adblock", v).apply()

    /** Sites (host names) where the ad blocker is turned off. */
    var adBlockOff: Set<String>
        get() = prefs.getStringSet("adblock_off", emptySet()) ?: emptySet()
        set(v) = prefs.edit().putStringSet("adblock_off", v).apply()

    var homePage: String
        get() = prefs.getString("home", HOME) ?: HOME
        set(v) = prefs.edit().putString("home", v).apply()

    var skippedVersion: String?
        get() = prefs.getString("skipped_version", null)
        set(v) = prefs.edit().putString("skipped_version", v).apply()

    var hostsUpdatedAt: Long
        get() = prefs.getLong("hosts_updated", 0L)
        set(v) = prefs.edit().putLong("hosts_updated", v).apply()

    /** Normal (not incognito) tabs to reopen: URLs joined by newlines, plus the selected index. */
    var savedTabs: List<String>
        get() = prefs.getString("tabs", "").orEmpty().split('\n').filter { it.isNotBlank() }
        set(v) = prefs.edit().putString("tabs", v.joinToString("\n")).apply()

    var savedIndex: Int
        get() = prefs.getInt("tab_index", 0)
        set(v) = prefs.edit().putInt("tab_index", v).apply()

    const val HOME = "file:///android_asset/home.html"
}
