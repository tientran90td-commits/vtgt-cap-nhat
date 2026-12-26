// TBrowser: YouTube ads. They come from YouTube's own servers, so blocking ad hosts cannot remove
// them. This takes the ad slots out of the player data, skips any ad that still starts (muted,
// jumped to its end, Skip pressed) and hides promoted cards in the page.
(function () {
  var host = location.hostname;
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(host)) return;
  if (window.__tbYt) return;
  window.__tbYt = true;
  try { if (window.TBAds && !TBAds.on(host)) return; } catch (e) {}

  // ---- 1. Remove ads from the player data
  var KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];
  function prune(o) {
    if (!o || typeof o !== 'object') return o;
    for (var i = 0; i < KEYS.length; i++) if (KEYS[i] in o) { try { delete o[KEYS[i]]; } catch (e) {} }
    if (o.playerResponse) prune(o.playerResponse);
    return o;
  }

  var initial;
  try {
    Object.defineProperty(window, 'ytInitialPlayerResponse', {
      configurable: true,
      get: function () { return initial; },
      set: function (v) { initial = prune(v); }
    });
  } catch (e) {}

  var realFetch = window.fetch;
  if (realFetch) {
    window.fetch = function (input) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var p = realFetch.apply(this, arguments);
      if (url.indexOf('/youtubei/v1/player') < 0 && url.indexOf('/youtubei/v1/get_watch') < 0) return p;
      return p.then(function (res) {
        if (!res.ok) return res;
        return res.clone().text().then(function (text) {
          if (text.indexOf('adPlacements') < 0 && text.indexOf('playerAds') < 0 && text.indexOf('adSlots') < 0) return res;
          var j;
          try { j = JSON.parse(text); } catch (e) { return res; }
          if (Array.isArray(j)) j.forEach(prune); else prune(j);
          return new Response(JSON.stringify(j), { status: res.status, statusText: res.statusText, headers: res.headers });
        }).catch(function () { return res; });
      });
    };
  }

  // ---- 2. Hide promoted cards, banners and the "ad blockers are not allowed" dialog
  var css = [
    'ytd-ad-slot-renderer', 'ytd-in-feed-ad-layout-renderer', 'ytd-promoted-sparkles-web-renderer',
    'ytd-promoted-video-renderer', 'ytd-display-ad-renderer', 'ytd-companion-slot-renderer',
    'ytd-action-companion-ad-renderer', 'ytd-player-legacy-desktop-watch-ads-renderer',
    'ytd-banner-promo-renderer', 'ytd-statement-banner-renderer', 'ytd-merch-shelf-renderer',
    'ytd-search-pyv-renderer', 'ytd-video-masthead-ad-v3-renderer', '#player-ads', '#masthead-ad',
    '.ytp-ad-overlay-container', '.ytp-ad-overlay-slot', '.ytp-featured-product', '.ytd-mealbar-promo-renderer',
    'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
    'ytd-rich-item-renderer:has(ytd-ad-slot-renderer)', 'ytd-rich-section-renderer:has(ytd-statement-banner-renderer)',
    'tp-yt-paper-dialog:has(ytd-enforcement-message-view-model)', 'ytd-enforcement-message-view-model',
    'ad-slot-renderer', 'ytm-promoted-sparkles-web-renderer', 'ytm-companion-ad-renderer',
    'ytm-promoted-video-renderer', 'ytm-rich-item-renderer:has(ad-slot-renderer)'
  ].join(',') + '{display:none!important}';
  function addCss() {
    if (document.getElementById('__tbytcss')) return;
    var s = document.createElement('style');
    s.id = '__tbytcss';
    s.textContent = css;
    (document.head || document.documentElement).appendChild(s);
  }
  if (document.documentElement) addCss(); else document.addEventListener('DOMContentLoaded', addCss);

  // ---- 3. Skip any ad that still plays
  var saved = null;
  setInterval(function () {
    var p = document.querySelector('.html5-video-player');
    var v = p && p.querySelector('video');
    if (p && v && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting'))) {
      if (!saved) saved = { muted: v.muted, rate: v.playbackRate || 1 };
      v.muted = true;
      try { if (v.playbackRate < 16) v.playbackRate = 16; } catch (e) {}
      if (isFinite(v.duration) && v.duration > 0 && v.currentTime < v.duration - 0.3) {
        try { v.currentTime = v.duration - 0.1; } catch (e) {}
      }
      var skip = p.querySelector('.ytp-skip-ad-button,.ytp-ad-skip-button,.ytp-ad-skip-button-modern,.ytp-ad-skip-button-slot button,button[id^="skip-button"]');
      if (skip) skip.click();
    } else if (saved && v) {
      v.muted = saved.muted;
      try { v.playbackRate = saved.rate; } catch (e) {}
      saved = null;
    }
    var nag = document.querySelector('ytd-enforcement-message-view-model');
    if (nag) {
      var dialog = nag.closest('tp-yt-paper-dialog');
      (dialog || nag).remove();
      var backdrop = document.querySelector('tp-yt-iron-overlay-backdrop');
      if (backdrop) backdrop.remove();
      if (v && v.paused) { var r = v.play(); if (r && r.catch) r.catch(function () {}); }
    }
  }, 300);
})();
