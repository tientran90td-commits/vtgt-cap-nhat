package com.personal.tbrowser

import android.content.Context
import android.view.View
import android.webkit.WebView

/**
 * A tab's WebView. When [keepVisible] is set (background play, small window) the page is not
 * told that its window went away, so the engine does not pause its media.
 */
class TabWebView(context: Context) : WebView(context) {
    var keepVisible = false

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(if (keepVisible) View.VISIBLE else visibility)
    }
}
