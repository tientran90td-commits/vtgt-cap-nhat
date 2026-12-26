// TBrowser page helper: video position for the Vietnamese dubbing, speaker pitch
// (male/female), volume ducking, media links, and whole-page translation.
(function () {
  if (window.__tbReady) return;
  window.__tbReady = true;

  function mainVideo() {
    var vs = document.getElementsByTagName('video'), best = null, area = 0;
    for (var i = 0; i < vs.length; i++) {
      var v = vs[i], r = v.getBoundingClientRect(), a = r.width * r.height;
      if (v.readyState > 0 && a >= area) { area = a; best = v; }
    }
    return best;
  }

  function sameOrigin(v) {
    var s = v.currentSrc || v.src || '';
    if (!s) return false;
    if (s.indexOf('blob:') === 0) return true;
    try { return new URL(s, location.href).origin === location.origin; } catch (e) { return false; }
  }

  // ---- pitch of the original voice (Web Audio; only for same-origin media, where it is allowed)
  var ctx = null, listen = false, pitches = [], frame = null;

  function attach(v) {
    if (v.__tbAn || v.__tbNoAudio) return;
    if (!sameOrigin(v)) { v.__tbNoAudio = true; return; }
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state !== 'running') { ctx.resume(); return; } // try again on the next tick
      var src = ctx.createMediaElementSource(v);
      var gain = ctx.createGain(), an = ctx.createAnalyser();
      an.fftSize = 4096;
      src.connect(gain); gain.connect(ctx.destination); src.connect(an);
      v.__tbGain = gain; v.__tbAn = an;
    } catch (e) { v.__tbNoAudio = true; }
  }

  function pitchOf(x, rate) {
    var e = 0, i;
    for (i = 0; i < x.length; i++) e += x[i] * x[i];
    if (Math.sqrt(e / x.length) < 0.01) return 0;
    var minLag = Math.floor(rate / 400), maxLag = Math.floor(rate / 70), n = x.length - maxLag;
    if (n <= minLag) return 0;
    var corr = new Float32Array(maxLag + 1), best = 0;
    for (var lag = minLag; lag <= maxLag; lag++) {
      var xy = 0, xx = 0, yy = 0;
      for (i = 0; i < n; i++) { var a = x[i], b = x[i + lag]; xy += a * b; xx += a * a; yy += b * b; }
      var r = (xx > 0 && yy > 0) ? xy / Math.sqrt(xx * yy) : 0;
      corr[lag] = r; if (r > best) best = r;
    }
    if (best < 0.6) return 0;
    for (lag = minLag + 1; lag < maxLag; lag++) {
      if (corr[lag] >= best * 0.9 && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) return rate / lag;
    }
    return 0;
  }

  setInterval(function () {
    if (!listen) return;
    var v = mainVideo();
    if (!v || v.paused) return;
    attach(v);
    var an = v.__tbAn;
    if (!an) return;
    var raw = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(raw);
    var step = Math.max(1, Math.round(ctx.sampleRate / 12000)), m = Math.floor(raw.length / step);
    if (!frame || frame.length !== m) frame = new Float32Array(m);
    for (var i = 0; i < m; i++) { var s = 0; for (var k = 0; k < step; k++) s += raw[i * step + k]; frame[i] = s / step; }
    // The analyser holds the last ~85 ms: stamp it with its middle.
    pitches.push({ t: v.currentTime * 1000 - 40, f: pitchOf(frame, ctx.sampleRate / step) });
    if (pitches.length > 400) pitches.splice(0, 100);
  }, 60);

  window.__tbListen = function (on) { listen = !!on; if (on) pitches = []; };

  /** "m" when a man speaks in [from, to] ms of the video, "f" for a woman, "" when unclear. */
  window.__tbGenderAt = function (from, to) {
    var f = [];
    for (var i = 0; i < pitches.length; i++) {
      var p = pitches[i];
      if (p.t >= from && p.t <= to && p.f > 0) f.push(p.f);
    }
    if (f.length < 3) return '';
    f.sort(function (a, b) { return a - b; });
    return f[Math.floor(f.length / 2)] < 165 ? 'm' : 'f';
  };

  // ---- video control for the dubbing
  window.__tbSetVolume = function (x) {
    var v = mainVideo();
    if (!v) return;
    if (v.__tbGain) v.__tbGain.gain.value = x; else v.volume = x;
  };
  window.__tbPause = function (p) {
    if (!p) lastGesture = Date.now();
    var v = mainVideo();
    if (!v) return;
    if (p) v.pause(); else { var r = v.play(); if (r && r.catch) r.catch(function () {}); }
  };
  window.__tbCues = function () {
    var v = mainVideo(), out = [];
    if (!v || !v.textTracks) return '[]';
    for (var i = 0; i < v.textTracks.length; i++) {
      var t = v.textTracks[i];
      if (t.kind !== 'subtitles' && t.kind !== 'captions') continue;
      if (t.mode === 'disabled') t.mode = 'hidden';
      var c = t.cues;
      if (!c || !c.length) continue;
      for (var j = 0; j < c.length; j++) out.push({ s: c[j].startTime, e: c[j].endTime, t: c[j].text || '', l: t.language || '' });
      break;
    }
    return JSON.stringify(out);
  };

  setInterval(function () {
    if (!window.TBDub) return;
    var v = mainVideo();
    if (!v) { TBDub.tick(location.href, -1, true, 1, 0); return; }
    var n = 0;
    if (v.textTracks) for (var i = 0; i < v.textTracks.length; i++) {
      var k = v.textTracks[i].kind;
      if (k === 'subtitles' || k === 'captions') n++;
    }
    TBDub.tick(location.href, v.currentTime * 1000, v.paused || v.ended, v.playbackRate || 1, n);
  }, 250);

  // ---- media links for the download button
  var reported = {};
  setInterval(function () {
    if (!window.TBMedia) return;
    var els = document.querySelectorAll('video, audio, video source, audio source');
    for (var i = 0; i < els.length; i++) {
      var s = els[i].currentSrc || els[i].src || '';
      if (s && s.indexOf('http') === 0 && !reported[s]) { reported[s] = 1; TBMedia.found(s); }
    }
  }, 2000);

  // ---- translate the page to Vietnamese
  var batches = {}, nextBatch = 0;
  window.__tbTranslate = function () {
    if (!window.TBTranslate || !document.body) return;
    var skip = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, CODE: 1, PRE: 1, svg: 1 };
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentNode;
        if (!p || skip[p.nodeName] || p.isContentEditable || n.__tbDone) return NodeFilter.FILTER_REJECT;
        var t = n.nodeValue.trim();
        return t.length > 1 && /[A-Za-z\u00C0-\uFFFF]/.test(t) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    var list = [], node;
    while ((node = walker.nextNode())) list.push(node);
    var group = [], size = 0;
    function flush() {
      if (!group.length) return;
      var id = nextBatch++;
      batches[id] = group;
      TBTranslate.request(id, JSON.stringify(group.map(function (n) { return n.nodeValue.trim(); })));
      group = []; size = 0;
    }
    for (var i = 0; i < list.length; i++) {
      list[i].__tbDone = true;
      group.push(list[i]); size += list[i].nodeValue.length;
      if (group.length >= 80 || size > 3000) flush();
    }
    flush();
    return list.length;
  };
  window.__tbTrApply = function (id, texts) {
    var nodes = batches[id];
    delete batches[id];
    if (!nodes || !texts) return;
    for (var i = 0; i < nodes.length && i < texts.length; i++) {
      var n = nodes[i], v = n.nodeValue;
      if (n.__tbOrig === undefined) n.__tbOrig = v;
      var lead = v.match(/^\s*/)[0], tail = v.match(/\s*$/)[0];
      n.nodeValue = lead + texts[i] + tail;
      (window.__tbTrNodes = window.__tbTrNodes || []).push(n);
    }
  };
  window.__tbTrRestore = function () {
    var a = window.__tbTrNodes || [];
    for (var i = 0; i < a.length; i++) { if (a[i].__tbOrig !== undefined) a[i].nodeValue = a[i].__tbOrig; a[i].__tbDone = false; }
    window.__tbTrNodes = [];
  };

  // ---- background play and picture-in-picture
  // Pages (YouTube included) pause when they are told the page went hidden: when background
  // play is on they are always told it is visible.
  try {
    if (window.TBPlayer && TBPlayer.background()) {
      var vis = { get: function () { return 'visible'; }, configurable: true };
      var hid = { get: function () { return false; }, configurable: true };
      Object.defineProperty(document, 'visibilityState', vis);
      Object.defineProperty(document, 'webkitVisibilityState', vis);
      Object.defineProperty(document, 'hidden', hid);
      Object.defineProperty(document, 'webkitHidden', hid);
      var stop = function (e) { e.stopImmediatePropagation(); };
      document.addEventListener('visibilitychange', stop, true);
      document.addEventListener('webkitvisibilitychange', stop, true);
    }
  } catch (e) {}

  // Tell the app when sound-playing media starts or stops (muted previews do not count).
  function reportMedia(e) {
    var v = e.target;
    if (!window.TBPlayer || !v || !(v instanceof HTMLMediaElement)) return;
    var playing = !v.paused && !v.ended && !v.muted && v.volume > 0;
    try { TBPlayer.state(playing, v.videoWidth || 0, v.videoHeight || 0); } catch (x) {}
  }
  ['play', 'playing', 'pause', 'ended', 'loadedmetadata', 'volumechange', 'emptied'].forEach(function (t) {
    document.addEventListener(t, reportMedia, true);
  });

  // ---- videos that start by themselves, and the sleep timer's "at the end of this video"
  // A play counts as wanted shortly after a tap or a key in this frame, or when TBrowser
  // itself plays (its own buttons).
  var lastGesture = 0, stopAtEnd = false, stoppedAtEnd = false;
  function gesture() { lastGesture = Date.now(); stoppedAtEnd = false; }
  ['pointerdown', 'touchend', 'keydown', 'click'].forEach(function (t) {
    window.addEventListener(t, function (e) { if (e.isTrusted) gesture(); }, true);
  });
  var noAutoplay = false;
  try { noAutoplay = !!(window.TBPlayer && TBPlayer.noAutoplay && TBPlayer.noAutoplay()); } catch (e) {}
  function toFrames(msg) {
    var f = document.querySelectorAll('iframe');
    for (var i = 0; i < f.length; i++) { try { f[i].contentWindow.postMessage(msg, '*'); } catch (e) {} }
  }
  window.__tbStopAtEnd = function (on) { stopAtEnd = !!on; stoppedAtEnd = false; toFrames({ __tbStopAtEnd: !!on }); };
  window.__tbNoAutoplay = function (on) { noAutoplay = !!on; toFrames({ __tbNoAutoplay: !!on }); };
  // The same from the page to its iframes (players are often in one).
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d !== 'object') return;
    if ('__tbStopAtEnd' in d) window.__tbStopAtEnd(d.__tbStopAtEnd);
    if ('__tbNoAutoplay' in d) window.__tbNoAutoplay(d.__tbNoAutoplay);
    if (d.__tbPauseAll) {
      var m = document.querySelectorAll('video,audio');
      for (var i = 0; i < m.length; i++) { try { m[i].pause(); } catch (x) {} }
      toFrames({ __tbPauseAll: 1 });
    }
  });
  document.addEventListener('ended', function (e) {
    if (stopAtEnd && e.target instanceof HTMLMediaElement) { stoppedAtEnd = true; stopAtEnd = false; try { TBPlayer.sleepDone(); } catch (x) {} }
  }, true);
  document.addEventListener('play', function (e) {
    var v = e.target;
    if (!(v instanceof HTMLMediaElement)) return;
    var wanted = Date.now() - lastGesture < 4000;
    if ((noAutoplay || stoppedAtEnd) && !wanted) { try { v.pause(); } catch (x) {} }
  }, true);
  if (noAutoplay) {
    // Videos marked "autoplay" in the page do not even begin to load and play.
    document.addEventListener('DOMContentLoaded', function () {
      var vs = document.querySelectorAll('video[autoplay],audio[autoplay]');
      for (var i = 0; i < vs.length; i++) { vs[i].autoplay = false; try { vs[i].pause(); } catch (x) {} }
    });
  }

  window.__tbMedia = function (cmd) {
    if (cmd !== 'pause') gesture();
    var v = mainVideo() || document.querySelector('video,audio');
    if (!v) return;
    if (cmd === 'pause' || (cmd === 'toggle' && !v.paused)) v.pause();
    else { var r = v.play(); if (r && r.catch) r.catch(function () {}); }
  };

  // ---- TBrowser's own full screen player
  window.__tbInfo = function () {
    var v = mainVideo();
    if (!v) return '';
    return JSON.stringify({ t: v.currentTime, d: isFinite(v.duration) ? v.duration : 0, p: v.paused || v.ended, r: v.playbackRate });
  };
  window.__tbSeek = function (s, relative) {
    var v = mainVideo();
    if (!v) return;
    var to = relative ? v.currentTime + s : s;
    if (isFinite(v.duration)) to = Math.min(to, v.duration - 0.2);
    v.currentTime = Math.max(0, to);
  };
  window.__tbRate = function (r) { var v = mainVideo(); if (v) v.playbackRate = r; };
  window.__tbFit = function (mode) {
    var v = mainVideo();
    if (v) v.style.setProperty('object-fit', mode, 'important');
  };
  function clickFirst(list) {
    for (var i = 0; i < list.length; i++) {
      var b = document.querySelector(list[i]);
      if (b && !b.disabled && (b.offsetParent !== null || list[i].indexOf('ytp') >= 0)) { b.click(); return true; }
    }
    return false;
  }
  /** Previous / next video: the site's own buttons, else back to the start. */
  window.__tbSkip = function (dir) {
    if (dir > 0) return clickFirst(['.ytp-next-button', 'button[aria-label*="Next" i]', 'button[aria-label*="Tiếp" i]',
      '.vjs-next-button', '.jw-icon-next', '.next-episode', 'a[rel=next]']) ? 'ok' : 'none';
    if (clickFirst(['.ytp-prev-button', 'button[aria-label*="Previous" i]', '.vjs-previous-button', '.jw-icon-prev'])) return 'ok';
    window.__tbSeek(0);
    return 'start';
  };
  /** YouTube's quality levels {list, cur}, or '' elsewhere. */
  window.__tbQualities = function () {
    var p = document.getElementById('movie_player');
    if (!p || !p.getAvailableQualityLevels) return '';
    return JSON.stringify({ list: p.getAvailableQualityLevels(), cur: p.getPlaybackQuality ? p.getPlaybackQuality() : '' });
  };
  window.__tbQuality = function (q) {
    var p = document.getElementById('movie_player');
    if (!p) return;
    try { p.setPlaybackQualityRange(q, q); } catch (e) {}
    try { p.setPlaybackQuality(q); } catch (e) {}
  };

  // Video-only page for the small window: everything but the video is hidden.
  window.__tbVideoOnly = function (on) {
    var root = document.documentElement, old = document.querySelector('video.__tbv');
    if (old) old.classList.remove('__tbv');
    if (!on) { root.classList.remove('__tbvo'); return; }
    var v = mainVideo();
    if (!v) return;
    v.classList.add('__tbv');
    if (!document.getElementById('__tbvocss')) {
      var s = document.createElement('style');
      s.id = '__tbvocss';
      s.textContent =
        'html.__tbvo,html.__tbvo body{background:#000!important;overflow:hidden!important}' +
        'html.__tbvo body *{visibility:hidden!important}' +
        'html.__tbvo *:has(video.__tbv){transform:none!important;filter:none!important;contain:none!important;' +
        'will-change:auto!important;perspective:none!important;backdrop-filter:none!important}' +
        'html.__tbvo video.__tbv{visibility:visible!important;position:fixed!important;left:0!important;top:0!important;' +
        'right:auto!important;bottom:auto!important;width:100vw!important;height:100vh!important;max-width:none!important;' +
        'max-height:none!important;margin:0!important;object-fit:contain!important;transform:none!important;' +
        'z-index:2147483647!important;background:#000!important}';
      (document.head || document.documentElement).appendChild(s);
    }
    root.classList.add('__tbvo');
  };

  // ---- where the main video comes from (for downloads)
  window.__tbSrc = function () {
    var v = mainVideo();
    return v ? (v.currentSrc || v.src || '') : '';
  };

  // ---- where the main video is on screen (for the floating buttons and the subtitle)
  // Every frame finds its own video; iframes pass theirs up to the page, which tells the app.
  (function () {
    var kids = [], last = '', queued = false, top = window.top === window;
    function fixedOf(el) {
      if (el.__tbFixT && Date.now() - el.__tbFixT < 2000) return el.__tbFix;
      var f = 0;
      for (var e = el; e && e.nodeType === 1; e = e.parentElement) {
        var p = getComputedStyle(e).position;
        if (p === 'fixed' || p === 'sticky') { f = 1; break; }
      }
      el.__tbFix = f; el.__tbFixT = Date.now();
      return f;
    }
    function own() {
      var v = mainVideo(), r = v && v.getBoundingClientRect();
      if (!r || r.width <= 120 || r.height <= 60 || r.bottom <= 0 || r.top >= innerHeight) return null;
      return { r: [r.left, r.top, r.width, r.height], a: r.width * r.height, f: fixedOf(v) };
    }
    function best() {
      var b = own(), now = Date.now();
      for (var i = kids.length - 1; i >= 0; i--) {
        var k = kids[i];
        if (now - k.at > 1500 || !k.el.isConnected) { kids.splice(i, 1); continue; }
        if (!k.v) continue;
        var ir = k.el.getBoundingClientRect();
        var c = { r: [ir.left + k.el.clientLeft + k.v.r[0], ir.top + k.el.clientTop + k.v.r[1], k.v.r[2], k.v.r[3]],
          a: k.v.a, f: k.v.f || fixedOf(k.el) };
        if (c.r[1] + c.r[3] <= 0 || c.r[1] >= innerHeight) continue;
        if (!b || c.a > b.a) b = c;
      }
      return b;
    }
    function report() {
      queued = false;
      var b = best();
      if (!top) {
        var k = b ? b.r.map(Math.round).join(',') + ',' + b.f : '';
        if (k === last) return;
        last = k;
        try { parent.postMessage({ __tbRect: b }, '*'); } catch (e) {}
        return;
      }
      if (!window.TBPlayer) return;
      var sx = window.scrollX || 0, sy = window.scrollY || 0, key = '', out = '';
      if (b) {
        var r = b.r.map(Math.round);
        // Unchanged on the page itself: the app follows plain scrolling on its own.
        key = (b.f ? [r[0], r[1]] : [r[0] + Math.round(sx), r[1] + Math.round(sy)]).concat([r[2], r[3], b.f]).join(',');
        out = r.concat([Math.round(sx), Math.round(sy), b.f]).join(',');
      }
      if (key === last) return;
      last = key;
      try { TBPlayer.rect(out); } catch (e) {}
    }
    function soon() {
      if (queued) return;
      queued = true;
      (window.requestAnimationFrame || setTimeout)(report);
    }
    window.addEventListener('message', function (e) {
      var d = e.data;
      if (!d || typeof d !== 'object' || !('__tbRect' in d) || !e.source) return;
      var frames = document.getElementsByTagName('iframe'), el = null;
      for (var i = 0; i < frames.length; i++) if (frames[i].contentWindow === e.source) { el = frames[i]; break; }
      if (!el) return;
      for (i = 0; i < kids.length; i++) if (kids[i].el === el) break;
      kids[i] = { el: el, v: d.__tbRect, at: Date.now() };
      soon();
    });
    // Children say again now and then that their video is still there.
    setInterval(function () { if (!top) last = ''; report(); }, top ? 300 : 1000);
    window.addEventListener('scroll', soon, { capture: true, passive: true });
    window.addEventListener('resize', soon, { passive: true });
  })();
})();
