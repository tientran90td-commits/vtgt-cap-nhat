// TBrowser PC: videos that start by themselves, and the sleep timer's "at the end of this video".
// The app puts "window.__tbNoAuto = true|false;" in front of this script.
(function () {
  if (window.__tbMediaReady) return;
  window.__tbMediaReady = true;
  var noAutoplay = !!window.__tbNoAuto;
  // A play counts as wanted shortly after a click or a key in this frame.
  var lastGesture = 0, stopAtEnd = false, stoppedAtEnd = false;
  function gesture() { lastGesture = Date.now(); stoppedAtEnd = false; }
  ['pointerdown', 'keydown', 'click'].forEach(function (t) {
    window.addEventListener(t, function (e) { if (e.isTrusted) gesture(); }, true);
  });
  function toFrames(msg) {
    var f = document.querySelectorAll('iframe');
    for (var i = 0; i < f.length; i++) { try { f[i].contentWindow.postMessage(msg, '*'); } catch (e) {} }
  }
  function tellApp() {
    if (window.top !== window) { try { window.top.postMessage({ __tbSleepDone: 1 }, '*'); } catch (e) {} return; }
    try { window.chrome.webview.postMessage(JSON.stringify({ k: 'sleepDone' })); } catch (e) {}
  }
  window.__tbNoAutoplay = function (on) { noAutoplay = !!on; toFrames({ __tbNoAutoplay: !!on }); };
  window.__tbStopAtEnd = function (on) { stopAtEnd = !!on; stoppedAtEnd = false; toFrames({ __tbStopAtEnd: !!on }); };
  window.__tbPauseAll = function () {
    var m = document.querySelectorAll('video,audio');
    for (var i = 0; i < m.length; i++) { try { m[i].pause(); } catch (e) {} }
    toFrames({ __tbPauseAll: 1 });
  };
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d !== 'object') return;
    if ('__tbStopAtEnd' in d) window.__tbStopAtEnd(d.__tbStopAtEnd);
    if ('__tbNoAutoplay' in d) window.__tbNoAutoplay(d.__tbNoAutoplay);
    if (d.__tbPauseAll) window.__tbPauseAll();
    if (d.__tbSleepDone && window.top === window) tellApp();
  });
  document.addEventListener('ended', function (e) {
    if (!stopAtEnd || !(e.target instanceof HTMLMediaElement)) return;
    stopAtEnd = false;
    stoppedAtEnd = true;
    tellApp();
  }, true);
  document.addEventListener('play', function (e) {
    var v = e.target;
    if (!(v instanceof HTMLMediaElement)) return;
    if ((noAutoplay || stoppedAtEnd) && Date.now() - lastGesture > 4000) { try { v.pause(); } catch (x) {} }
  }, true);
  document.addEventListener('DOMContentLoaded', function () {
    if (!noAutoplay) return;
    var vs = document.querySelectorAll('video[autoplay],audio[autoplay]');
    for (var i = 0; i < vs.length; i++) { vs[i].autoplay = false; try { vs[i].pause(); } catch (x) {} }
  });
})();
