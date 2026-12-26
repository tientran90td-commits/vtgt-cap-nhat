// TBrowser: ad blocking that needs to run inside the page, before the page's own scripts.
// The app (AdBlock.kt, through TBAds.page) says what applies to this frame's site:
//  - c: CSS selectors of ad elements to hide (EasyList, ABPVN, uBlock lists);
//  - j: uBlock-style "+js(...)" rules: small functions that defuse anti-adblock scripts,
//       pop-ups and ad loaders (same names and arguments as uBlock Origin's scriptlets, written
//       here for TBrowser).
(function () {
  if (window.__tbAds) return;
  window.__tbAds = true;
  var data;
  try {
    if (!window.TBAds || !TBAds.page) return;
    data = JSON.parse(TBAds.page(location.hostname, window.top === window) || 'null');
  } catch (e) { return; }
  if (!data) return;

  // ------------------------------------------------------------------ helpers
  var magic = 'tb' + Math.random().toString(36).slice(2);
  window.addEventListener('error', function (e) {
    if (String(e.message || '').indexOf(magic) >= 0) e.preventDefault();
  }, true);
  function abort() { throw new ReferenceError(magic); }

  function isObj(v) { return v !== null && (typeof v === 'object' || typeof v === 'function'); }

  /** "/regex/flags" or a plain string (matched anywhere); '' matches everything. */
  function regex(s, flags) {
    if (s === undefined || s === null || s === '') return /^/;
    var m = /^\/(.+)\/([dgimsuvy]*)$/.exec(s);
    if (m) { try { return new RegExp(m[1], flags === undefined ? m[2].replace('g', '') : flags || m[2]); } catch (e) { return /(?!)/; } }
    return new RegExp(String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags || '');
  }
  /** A test for text, "!" in front turns it around. */
  function needle(s) {
    var not = false;
    if (s && s.charAt(0) === '!') { not = true; s = s.slice(1); }
    var r = regex(s);
    return function (t) { return r.test(String(t)) !== not; };
  }
  function fnText(f) {
    try { return typeof f === 'function' ? Function.prototype.toString.call(f) : String(f); } catch (e) { return ''; }
  }
  function delayTest(spec) {
    if (spec === undefined || spec === '') return function () { return true; };
    var not = spec.charAt(0) === '!';
    if (not) spec = spec.slice(1);
    var op = spec.charAt(0), n = parseInt(op === '<' || op === '>' ? spec.slice(1) : spec, 10);
    return function (d) {
      d = Number(d) || 0;
      var ok = op === '<' ? d < n : op === '>' ? d > n : d === n;
      return ok !== not;
    };
  }
  function proxy(owner, name, apply) {
    var f = owner && owner[name];
    if (typeof f !== 'function') return;
    try { owner[name] = new Proxy(f, { apply: apply }); } catch (e) {}
  }

  var SAFE = {
    'undefined': undefined, 'false': false, 'true': true, 'null': null, "''": '', '': '', 'emptyStr': '',
    'yes': 'yes', 'no': 'no', 'on': 'on', 'off': 'off', 'ok': 'ok', 'accept': 'accept', 'reject': 'reject',
    'allowed': 'allowed', 'denied': 'denied', 'necessary': 'necessary', 'required': 'required',
    'noopFunc': function () {}, 'trueFunc': function () { return true; }, 'falseFunc': function () { return false; },
    'throwFunc': function () { throw new Error(); }, 'noopCallbackFunc': function () { return function () {}; },
    'noopPromiseResolve': function () { return Promise.resolve(); },
    'noopPromiseReject': function () { return Promise.reject(); }
  };
  var NONE = {};
  function constant(v, trusted) {
    if (v === '[]' || v === 'emptyArr') return [];
    if (v === '{}' || v === 'emptyObj') return {};
    if (Object.prototype.hasOwnProperty.call(SAFE, v)) return SAFE[v];
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    if (trusted) { try { return JSON.parse(v); } catch (e) { return v; } }
    return NONE;
  }

  /** Follow "a.b.c" from [owner]; parts not there yet are waited for. [done](object, last name). */
  function chain(owner, path, done) {
    var i = path.indexOf('.');
    if (i < 0) { done(owner, path); return; }
    var p = path.slice(0, i), rest = path.slice(i + 1), v;
    try { v = owner[p]; } catch (e) { return; }
    if (isObj(v)) { chain(v, rest, done); return; }
    var d = Object.getOwnPropertyDescriptor(owner, p);
    if (d && d.configurable === false) return;
    try {
      if (d && (d.get || d.set)) {
        // Someone else watches it already (TBrowser's YouTube code): watch along.
        Object.defineProperty(owner, p, {
          configurable: true, enumerable: d.enumerable,
          get: d.get,
          set: function (a) {
            if (d.set) d.set.call(this, a);
            var now = d.get ? d.get.call(this) : a;
            if (isObj(now)) chain(now, rest, done);
          }
        });
        return;
      }
      Object.defineProperty(owner, p, {
        configurable: true, enumerable: true,
        get: function () { return v; },
        set: function (a) { v = a; if (isObj(a)) chain(a, rest, done); }
      });
    } catch (e) {}
  }

  function onReady(f) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', f, { once: true });
    else f();
  }
  /** Run [f] now, when the page is parsed, and as the page changes (for 20 s, or always). */
  function watchDom(f, always) {
    try { f(); } catch (e) {}
    onReady(function () { try { f(); } catch (e) {} });
    var queued = false;
    var obs = new MutationObserver(function () {
      if (queued) return;
      queued = true;
      setTimeout(function () { queued = false; try { f(); } catch (e) {} }, 50);
    });
    obs.observe(document, { childList: true, subtree: true, attributes: true });
    if (!always) setTimeout(function () { obs.disconnect(); }, 20000);
  }

  /** "url:/x/ method:POST" or a bare URL pattern: tests on a request. */
  var KEYS = { url: 1, method: 1, body: 1, headers: 1, mode: 1, credentials: 1, cache: 1, redirect: 1,
    referrer: 1, referrerPolicy: 1, integrity: 1, keepalive: 1, signal: 1, priority: 1 };
  function props(spec) {
    var list = [];
    String(spec || '').split(/\s+/).forEach(function (p) {
      if (!p) return;
      var i = p.indexOf(':'), k = 'url', v = p;
      if (i > 0 && KEYS[p.slice(0, i)]) { k = p.slice(0, i); v = p.slice(i + 1); }
      list.push([k, needle(v)]);
    });
    return function (details) {
      for (var i = 0; i < list.length; i++) if (!list[i][1](details[list[i][0]] === undefined ? '' : details[list[i][0]])) return false;
      return true;
    };
  }
  function fetchDetails(args) {
    var input = args[0], init = args[1] || {}, d = {};
    try {
      if (input instanceof Request) { d.url = input.url; d.method = input.method; }
      else d.url = String(input);
    } catch (e) { d.url = String(input); }
    for (var k in init) { try { d[k] = typeof init[k] === 'string' ? init[k] : JSON.stringify(init[k]); } catch (e) {} }
    if (!d.method) d.method = 'GET';
    return d;
  }
  function bodyText(spec) {
    if (spec === 'emptyObj' || spec === '{}') return '{}';
    if (spec === 'emptyArr' || spec === '[]') return '[]';
    if (spec === 'true' || spec === 'false') return spec;
    return '';
  }

  // ------------------------------------------------------------------ the scriptlets
  var S = {};

  S['set-constant'] = function (path, value, mode, trusted) {
    var v = constant(value, trusted);
    if (v === NONE || !path) return;
    if (mode === 'asFunction') { var f = v; v = function () { return f; }; }
    else if (mode === 'asCallback') { var g = v; v = function () { return function () { return g; }; }; }
    else if (mode === 'asResolved') v = Promise.resolve(v);
    else if (mode === 'asRejected') v = Promise.reject(v);
    chain(window, path, function (owner, prop) {
      var d = Object.getOwnPropertyDescriptor(owner, prop);
      if (d && d.configurable === false) { try { owner[prop] = v; } catch (e) {} return; }
      try {
        Object.defineProperty(owner, prop, {
          configurable: true, enumerable: true,
          get: function () { return v; }, set: function () {}
        });
      } catch (e) {}
    });
  };
  S['trusted-set-constant'] = function (path, value, mode) { S['set-constant'](path, value, mode, true); };

  S['abort-on-property-read'] = function (path) {
    if (!path) return;
    chain(window, path, function (owner, prop) {
      try { Object.defineProperty(owner, prop, { configurable: true, get: abort, set: function () {} }); } catch (e) {}
    });
  };
  S['abort-on-property-write'] = function (path) {
    if (!path) return;
    chain(window, path, function (owner, prop) {
      var v = owner[prop];
      try { Object.defineProperty(owner, prop, { configurable: true, get: function () { return v; }, set: abort }); } catch (e) {}
    });
  };

  function guard(path, check) {
    chain(window, path, function (owner, prop) {
      var d = Object.getOwnPropertyDescriptor(owner, prop) || {}, v = owner[prop];
      try {
        Object.defineProperty(owner, prop, {
          configurable: true,
          get: function () { check(); return d.get ? d.get.call(this) : v; },
          set: function (a) { check(); if (d.set) d.set.call(this, a); else v = a; }
        });
      } catch (e) {}
    });
  }
  S['abort-current-script'] = function (path, text, context) {
    if (!path) return;
    var test = regex(text), ctx = context ? regex(context) : null, me = document.currentScript;
    guard(path, function () {
      var s = document.currentScript;
      if (!(s instanceof HTMLScriptElement) || s === me) return;
      if (ctx && !ctx.test(s.src)) return;
      var t = s.src && !s.textContent ? s.src : s.textContent;
      if (test.test(t)) abort();
    });
  };
  S['abort-on-stack-trace'] = function (path, text) {
    if (!path) return;
    var test = regex(text);
    guard(path, function () {
      var stack = '';
      try { stack = new Error().stack || ''; } catch (e) {}
      var lines = stack.split('\n').slice(3).join('\n');
      if (text === 'inlineScript' ? lines.indexOf(location.href) >= 0 : test.test(lines)) abort();
    });
  };

  S['prevent-addEventListener'] = function (type, pattern) {
    var t = type ? regex(type) : null, p = needle(pattern);
    if (typeof EventTarget === 'undefined') return;
    proxy(EventTarget.prototype, 'addEventListener', function (target, self, args) {
      var h = args[1], text = h && typeof h === 'object' && h.handleEvent ? fnText(h.handleEvent) : fnText(h);
      if ((!t || t.test(String(args[0]))) && p(text)) return;
      return Reflect.apply(target, self, args);
    });
  };

  function timers(name, text, delay, boost) {
    var p = needle(text), dt = delay === '*' ? function () { return true; } : delayTest(delay);
    proxy(window, name, function (target, self, args) {
      if (p(fnText(args[0])) && dt(args[1])) {
        if (boost === undefined) args[0] = function () {};
        else args[1] = Math.max(1, (Number(args[1]) || 0) * boost);
      }
      return Reflect.apply(target, self, args);
    });
  }
  S['prevent-setTimeout'] = function (text, delay) { timers('setTimeout', text, delay); };
  S['prevent-setInterval'] = function (text, delay) { timers('setInterval', text, delay); };
  function booster(name) {
    return function (text, delay, boost) {
      var b = parseFloat(boost);
      if (!isFinite(b)) b = 0.05;
      timers(name, text, delay === undefined || delay === '' ? '1000' : delay, Math.min(Math.max(b, 0.001), 50));
    };
  }
  S['nano-setInterval-booster'] = booster('setInterval');
  S['nano-setTimeout-booster'] = booster('setTimeout');
  S['prevent-requestAnimationFrame'] = function (text) {
    var p = needle(text);
    proxy(window, 'requestAnimationFrame', function (target, self, args) {
      if (p(fnText(args[0]))) args[0] = function () {};
      return Reflect.apply(target, self, args);
    });
  };

  S['prevent-window-open'] = function (pattern) {
    var p = needle(pattern);
    proxy(window, 'open', function (target, self, args) {
      var url = args[0] === undefined ? '' : String(args[0]);
      if (!p(url)) return Reflect.apply(target, self, args);
      // A window that is never shown: the page sees a pop-up that opened.
      var w = {
        closed: false, opener: window, name: String(args[1] || ''), location: { href: url },
        close: function () { this.closed = true; }, focus: function () {}, blur: function () {},
        postMessage: function () {}, addEventListener: function () {}, removeEventListener: function () {}
      };
      try { w.document = document.implementation.createHTMLDocument(''); } catch (e) {}
      return w;
    });
  };

  S['prevent-fetch'] = function (spec, response) {
    var test = props(spec);
    proxy(window, 'fetch', function (target, self, args) {
      var d = fetchDetails(args);
      if (!test(d)) return Reflect.apply(target, self, args);
      var r = new Response(bodyText(response), { status: 200, statusText: 'OK' });
      try { Object.defineProperty(r, 'url', { value: d.url }); } catch (e) {}
      return Promise.resolve(r);
    });
  };

  S['prevent-xhr'] = function (spec, response) {
    if (typeof XMLHttpRequest === 'undefined') return;
    var test = props(spec), key = '__tbNo' + Math.random().toString(36).slice(2), P = XMLHttpRequest.prototype;
    proxy(P, 'open', function (target, self, args) {
      self[key] = test({ method: String(args[0] || 'GET'), url: String(args[1] || '') }) ? String(args[1]) : null;
      return Reflect.apply(target, self, args);
    });
    proxy(P, 'send', function (target, self, args) {
      if (self[key] === null || self[key] === undefined) return Reflect.apply(target, self, args);
      var text = bodyText(response), url = self[key];
      var json;
      try { json = JSON.parse(text || 'null'); } catch (e) {}
      try {
        Object.defineProperties(self, {
          readyState: { value: 4, configurable: true }, status: { value: 200, configurable: true },
          statusText: { value: 'OK', configurable: true }, responseURL: { value: url, configurable: true },
          responseText: { value: text, configurable: true },
          response: { value: self.responseType === 'json' ? json : text, configurable: true }
        });
      } catch (e) {}
      setTimeout(function () {
        ['readystatechange', 'load', 'loadend'].forEach(function (n) {
          try { self.dispatchEvent(new Event(n)); } catch (e) {}
        });
      }, 1);
    });
  };

  // JSON: take ad entries out of data the page parses.
  function walk(obj, parts, i, del) {
    if (!isObj(obj)) return false;
    var key = parts[i], last = i === parts.length - 1, found = false;
    if (key === '[]' || key === '*' || key === '[-]') {
      for (var k in obj) {
        if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
        if (last) { if (del) { try { delete obj[k]; } catch (e) {} } found = true; }
        else if (walk(obj[k], parts, i + 1, del)) found = true;
      }
      return found;
    }
    if (!(key in obj)) return false;
    if (last) { if (del) { try { delete obj[key]; } catch (e) {} } return true; }
    return walk(obj[key], parts, i + 1, del);
  }
  function pruner(prune, needles) {
    var paths = String(prune || '').split(/ +/).filter(Boolean).map(function (p) { return p.split('.'); });
    var need = String(needles || '').split(/ +/).filter(Boolean).map(function (p) { return p.split('.'); });
    return function (o) {
      if (!isObj(o) || !paths.length) return o;
      for (var i = 0; i < need.length; i++) if (!walk(o, need[i], 0, false)) return o;
      for (i = 0; i < paths.length; i++) walk(o, paths[i], 0, true);
      return o;
    };
  }
  S['json-prune'] = function (prune, needles) {
    var cut = pruner(prune, needles);
    proxy(JSON, 'parse', function (target, self, args) { return cut(Reflect.apply(target, self, args)); });
    if (typeof Response !== 'undefined') proxy(Response.prototype, 'json', function (target, self, args) {
      return Reflect.apply(target, self, args).then(cut);
    });
  };

  // Text of responses (YouTube's player data).
  function replacer(pattern, replacement) {
    var re = pattern === '*' ? /^[\s\S]*$/ : (function () {
      var m = /^\/(.+)\/([dgimsuvy]*)$/.exec(pattern);
      if (m) { try { return new RegExp(m[1], m[2].indexOf('g') >= 0 ? m[2] : m[2] + 'g'); } catch (e) { return null; } }
      return new RegExp(String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    })();
    var rep = replacement === undefined ? '' : replacement;
    return function (text) { return re ? text.replace(re, rep) : text; };
  }
  S['trusted-replace-fetch-response'] = function (pattern, replacement, spec) {
    if (!pattern) return;
    var change = replacer(pattern, replacement), test = props(spec);
    proxy(window, 'fetch', function (target, self, args) {
      var p = Reflect.apply(target, self, args);
      if (!test(fetchDetails(args))) return p;
      return p.then(function (resp) {
        return resp.clone().text().then(function (text) {
          var out = change(text);
          if (out === text) return resp;
          var r = new Response(out, { status: resp.status, statusText: resp.statusText, headers: resp.headers });
          try {
            Object.defineProperty(r, 'url', { value: resp.url });
            Object.defineProperty(r, 'type', { value: resp.type });
            Object.defineProperty(r, 'redirected', { value: resp.redirected });
          } catch (e) {}
          return r;
        }, function () { return resp; });
      });
    });
  };
  S['trusted-replace-xhr-response'] = function (pattern, replacement, spec) {
    if (!pattern || typeof XMLHttpRequest === 'undefined') return;
    var change = replacer(pattern, replacement), test = props(spec), P = XMLHttpRequest.prototype;
    var key = '__tbRx' + Math.random().toString(36).slice(2);
    proxy(P, 'open', function (target, self, args) {
      self[key] = test({ method: String(args[0] || 'GET'), url: String(args[1] || '') }) ? {} : null;
      return Reflect.apply(target, self, args);
    });
    ['responseText', 'response'].forEach(function (name) {
      var d = Object.getOwnPropertyDescriptor(P, name);
      if (!d || !d.get) return;
      try {
        Object.defineProperty(P, name, {
          configurable: true, enumerable: d.enumerable,
          get: function () {
            var v = d.get.call(this), memo = this[key];
            if (!memo || this.readyState !== 4 || typeof v !== 'string') return v;
            if (memo.input !== v) { memo.input = v; memo.output = change(v); }
            return memo.output;
          }
        });
      } catch (e) {}
    });
  };

  // Page elements and inline scripts.
  function nodeText(name, pattern, replacement) {
    if (!name || typeof MutationObserver === 'undefined') return;
    var nameTest = /^\/.*\/[a-z]*$/.test(name) ? regex(name) : null, lower = name.toLowerCase();
    var test = regex(pattern);
    var change = replacement === undefined ? null : replacer(pattern, replacement);
    function handle(n) {
      var nn = n.nodeName.toLowerCase();
      if (nameTest ? !nameTest.test(nn) : nn !== lower) return;
      var t = n.textContent;
      if (!t || !test.test(t)) return;
      n.textContent = change ? change(t) : '';
    }
    var obs = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var added = records[i].addedNodes;
        for (var j = 0; j < added.length; j++) handle(added[j]);
      }
    });
    obs.observe(document, { childList: true, subtree: true });
    onReady(function () { setTimeout(function () { obs.disconnect(); }, 20000); });
  }
  S['remove-node-text'] = function (name, pattern) { nodeText(name, pattern); };
  S['replace-node-text'] = function (name, pattern, replacement) { nodeText(name, pattern, replacement || ''); };

  S['remove-attr'] = function (attrs, selector, behavior) {
    var names = String(attrs || '').split(/\s*\|\s*/).filter(Boolean);
    if (!names.length) return;
    var sel = selector || names.map(function (a) { return '[' + a + ']'; }).join(',');
    watchDom(function () {
      var els = document.querySelectorAll(sel);
      for (var i = 0; i < els.length; i++) for (var j = 0; j < names.length; j++) els[i].removeAttribute(names[j]);
    }, /stay/.test(behavior || ''));
  };
  S['remove-class'] = function (classes, selector, behavior) {
    var names = String(classes || '').split(/\s*\|\s*/).filter(Boolean);
    if (!names.length) return;
    var sel = selector || names.map(function (c) { return '.' + CSS.escape(c); }).join(',');
    watchDom(function () {
      var els = document.querySelectorAll(sel);
      for (var i = 0; i < els.length; i++) els[i].classList.remove.apply(els[i].classList, names);
    }, /stay/.test(behavior || ''));
  };
  S['set-attr'] = function (selector, attr, value) {
    if (!selector || !attr) return;
    watchDom(function () {
      var els = document.querySelectorAll(selector);
      for (var i = 0; i < els.length; i++) {
        var v = value === undefined ? '' : value;
        if (/^\[.+\]$/.test(v)) v = els[i].getAttribute(v.slice(1, -1)) || '';
        if (els[i].getAttribute(attr) !== v) els[i].setAttribute(attr, v);
      }
    });
  };
  S['href-sanitizer'] = function (selector, source) {
    if (!selector) return;
    watchDom(function () {
      var els = document.querySelectorAll(selector);
      for (var i = 0; i < els.length; i++) {
        var a = els[i], v = '';
        if (!source || source === 'text') v = (a.textContent || '').trim();
        else if (/^\[.+\]$/.test(source)) v = a.getAttribute(source.slice(1, -1)) || '';
        else if (source.charAt(0) === '?') { try { v = new URL(a.href).searchParams.get(source.slice(1)) || ''; } catch (e) {} }
        if (/^https?:\/\//.test(v) && a.href !== v) a.setAttribute('href', v);
      }
    });
  };

  // Storage and cookies.
  function storage(kind, key, value, trusted) {
    var st;
    try { st = window[kind]; } catch (e) { return; }
    if (!st || !key) return;
    try {
      if (value === '$remove$') {
        if (/^\/.+\/$/.test(key)) {
          var r = regex(key);
          for (var i = st.length - 1; i >= 0; i--) { var k = st.key(i); if (r.test(k)) st.removeItem(k); }
        } else st.removeItem(key);
        return;
      }
      var v;
      if (value === '$now$') v = String(Date.now());
      else if (value === '$currentDate$') v = String(new Date());
      else if (value === '$currentISODate$') v = new Date().toISOString();
      else if (trusted) v = value;
      else {
        var c = constant(value);
        if (c === NONE || typeof c === 'function') return;
        v = c === undefined ? 'undefined' : JSON.stringify(c) === undefined ? String(c) : (typeof c === 'string' ? c : JSON.stringify(c));
      }
      st.setItem(key, v);
    } catch (e) {}
  }
  S['set-local-storage-item'] = function (k, v) { storage('localStorage', k, v); };
  S['trusted-set-local-storage-item'] = function (k, v) { storage('localStorage', k, v, true); };
  S['set-session-storage-item'] = function (k, v) { storage('sessionStorage', k, v); };
  S['set-cookie'] = function (name, value, path) {
    if (!name) return;
    var c = constant(value === undefined ? '' : value);
    var v = c === NONE ? (/^[\w.-]{0,64}$/.test(value) ? value : null) : c;
    if (v === null || typeof v === 'function') return;
    var cookie = encodeURIComponent(name) + '=' + encodeURIComponent(String(v === undefined ? '' : v));
    if (path !== 'none') cookie += '; path=' + (path && path.charAt(0) === '/' ? path : '/');
    try { document.cookie = cookie; } catch (e) {}
  };
  S['remove-cookie'] = function (pattern) {
    var p = needle(pattern);
    function clear() {
      String(document.cookie || '').split(';').forEach(function (c) {
        var name = c.split('=')[0].trim();
        if (!name || !p(name)) return;
        var parts = location.hostname.split('.');
        var domains = [''];
        for (var i = 0; i < parts.length - 1; i++) domains.push('; domain=.' + parts.slice(i).join('.'));
        domains.forEach(function (d) {
          ['; path=/', ''].forEach(function (path) {
            try { document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT' + path + d; } catch (e) {}
          });
        });
      });
    }
    clear();
    window.addEventListener('beforeunload', clear);
    document.addEventListener('visibilitychange', clear);
  };

  // Others.
  S['noeval'] = function () { proxy(window, 'eval', function () {}); };
  S['prevent-eval-if'] = function (text) {
    var p = needle(text);
    proxy(window, 'eval', function (target, self, args) {
      if (p(String(args[0]))) return;
      return Reflect.apply(target, self, args);
    });
  };
  S['nowebrtc'] = function () {
    function Fake() {
      return {
        close: function () {}, createDataChannel: function () { return { close: function () {} }; },
        createOffer: function () { return Promise.reject(new Error()); },
        setLocalDescription: function () { return Promise.resolve(); },
        addEventListener: function () {}, removeEventListener: function () {}
      };
    }
    ['RTCPeerConnection', 'webkitRTCPeerConnection'].forEach(function (n) {
      if (window[n]) { try { window[n] = Fake; } catch (e) {} }
    });
  };
  S['bab-defuser'] = function () {
    var bab = /babasbm|blockadblock|BlockAdBlock/i;
    proxy(window, 'eval', function (target, self, args) {
      if (bab.test(String(args[0]))) return;
      return Reflect.apply(target, self, args);
    });
    proxy(window, 'setTimeout', function (target, self, args) {
      if (bab.test(fnText(args[0]))) args[0] = function () {};
      return Reflect.apply(target, self, args);
    });
  };
  S['fuckadblock.js-3.2.0'] = function () {
    function Fab() {}
    Fab.prototype = {
      check: function () { return this; }, clearEvent: function () { return this; }, emitEvent: function () { return this; },
      on: function (detected, f) { if (!detected && typeof f === 'function') setTimeout(f, 1); return this; },
      onDetected: function () { return this; },
      onNotDetected: function (f) { if (typeof f === 'function') setTimeout(f, 1); return this; },
      setOption: function () { return this; }
    };
    var one = new Fab();
    ['FuckAdBlock', 'BlockAdBlock', 'SniffAdBlock'].forEach(function (n) {
      try { Object.defineProperty(window, n, { value: Fab, configurable: true }); } catch (e) {}
    });
    ['fuckAdBlock', 'blockAdBlock', 'sniffAdBlock'].forEach(function (n) {
      try { Object.defineProperty(window, n, { value: one, configurable: true }); } catch (e) {}
    });
  };
  S['popads-dummy'] = function () {
    try { delete window.PopAds; delete window.popns; } catch (e) {}
    try { Object.defineProperties(window, { PopAds: { value: {} }, popns: { value: {} } }); } catch (e) {}
  };
  S['refresh-defuser'] = function () {
    onReady(function () {
      var m = document.querySelectorAll('meta[http-equiv="refresh" i]');
      for (var i = 0; i < m.length; i++) m[i].remove();
    });
  };
  S['window.name-defuser'] = function () { if (window === window.top) { try { window.name = ''; } catch (e) {} } };
  S['disable-newtab-links'] = function () {
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[target]') : null;
      if (a) a.removeAttribute('target');
    }, true);
  };

  var ALIAS = {
    'set': 'set-constant', 'trusted-set': 'trusted-set-constant',
    'aopr': 'abort-on-property-read', 'aopw': 'abort-on-property-write', 'aost': 'abort-on-stack-trace',
    'acs': 'abort-current-script', 'acis': 'abort-current-script', 'abort-current-inline-script': 'abort-current-script',
    'aeld': 'prevent-addEventListener', 'addEventListener-defuser': 'prevent-addEventListener',
    'nostif': 'prevent-setTimeout', 'no-setTimeout-if': 'prevent-setTimeout', 'setTimeout-defuser': 'prevent-setTimeout',
    'nosiif': 'prevent-setInterval', 'no-setInterval-if': 'prevent-setInterval', 'setInterval-defuser': 'prevent-setInterval',
    'nano-sib': 'nano-setInterval-booster', 'adjust-setInterval': 'nano-setInterval-booster',
    'nano-stb': 'nano-setTimeout-booster', 'adjust-setTimeout': 'nano-setTimeout-booster',
    'norafif': 'prevent-requestAnimationFrame', 'no-requestAnimationFrame-if': 'prevent-requestAnimationFrame',
    'nowoif': 'prevent-window-open', 'no-window-open-if': 'prevent-window-open', 'window.open-defuser': 'prevent-window-open',
    'no-fetch-if': 'prevent-fetch', 'no-xhr-if': 'prevent-xhr',
    'trusted-rpfr': 'trusted-replace-fetch-response',
    'rmnt': 'remove-node-text', 'rpnt': 'replace-node-text', 'trusted-rpnt': 'replace-node-text',
    'trusted-replace-node-text': 'replace-node-text',
    'ra': 'remove-attr', 'rc': 'remove-class',
    'cookie-remover': 'remove-cookie', 'silent-noeval': 'noeval', 'noeval-if': 'prevent-eval-if',
    'nobab': 'bab-defuser', 'nofab': 'fuckadblock.js-3.2.0', 'popads.net': 'popads-dummy',
    'prevent-refresh': 'refresh-defuser'
  };

  // ------------------------------------------------------------------ run
  var rules = data.j || [];
  for (var i = 0; i < rules.length; i++) {
    var r = rules[i], name = ALIAS[r[0]] || r[0], f = S[name];
    if (f) { try { f.apply(null, r.slice(1)); } catch (e) {} }
  }

  // Hide ad elements: a style sheet the page's own security rules cannot refuse.
  var selectors = data.c || [];
  if (selectors.length) {
    var sheet = null;
    try { sheet = new CSSStyleSheet(); } catch (e) {}
    function add(target, list) {
      try { target.insertRule(list.join(',') + '{display:none!important}', target.cssRules.length); return true; } catch (e) { return false; }
    }
    function fill(target) {
      for (var k = 0; k < selectors.length; k += 300) {
        var part = selectors.slice(k, k + 300);
        if (!add(target, part)) for (var m = 0; m < part.length; m++) add(target, [part[m]]);
      }
    }
    if (sheet && 'adoptedStyleSheets' in document) {
      fill(sheet);
      var adopt = function () {
        try {
          if (document.adoptedStyleSheets.indexOf(sheet) < 0) document.adoptedStyleSheets = document.adoptedStyleSheets.concat([sheet]);
        } catch (e) {}
      };
      adopt();
      onReady(adopt);
      window.addEventListener('load', adopt);
    } else {
      var el = document.createElement('style');
      (document.head || document.documentElement).appendChild(el);
      if (el.sheet) fill(el.sheet);
    }
  }
})();
