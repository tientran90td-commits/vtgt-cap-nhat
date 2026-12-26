// TBrowser PC: whole-page translation, injected only when the user presses Translate.
(function () {
  if (window.__tbTranslate) return;
  window.TBTranslate = { request: function (id, json) { try { chrome.webview.postMessage(JSON.stringify({ k: 'tr', id: id, json: json })); } catch (e) {} } };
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
})();
