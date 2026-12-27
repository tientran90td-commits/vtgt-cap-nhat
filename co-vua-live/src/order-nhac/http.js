'use strict';
/*
 * ĐƯỜNG DẪN WEB CỦA ORDER NHẠC (server.js gọi). Chỉ trang trên CHÍNH MÁY NÀY dùng được
 * (chọn app mở nhạc là việc trên máy, điện thoại / máy khác không được đổi).
 *   POST /order-nhac/app?path=<đường dẫn .exe hoặc .lnk>   -> lưu app mở nhạc (trống = trình duyệt mặc định)
 *   POST /order-nhac/tim?name=<tên app>                    -> tự tìm app trên máy rồi lưu
 *   POST /order-nhac/thu                                   -> mở thử 1 bài
 *   POST /order-nhac/trang                                 -> mở trang phát nhạc (nhac.html) trong app
 */
const mo = require('./mo-nhac');

/** Chặn trang web lạ (mở trong trình duyệt của máy này) gọi lén vào đây: chỉ nhận từ bảng điều khiển của game. */
function sameSite(req) {
  const h = req.headers || {};
  if (h['sec-fetch-site'] && !['same-origin', 'none'].includes(h['sec-fetch-site'])) return false;
  if (!h.origin) return true;
  try {
    const o = new URL(h.origin);
    return ['localhost', '127.0.0.1', '[::1]'].includes(o.hostname) && o.host === String(h.host || '');
  } catch (e) {
    return false;
  }
}

function handle(nhac, req, res, url, isLocal) {
  if (!url.pathname.startsWith('/order-nhac/')) return false;
  const send = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  };
  if (!isLocal(req) || !sameSite(req)) return send(403, { ok: false, msg: 'Chỉ chỉnh được trên máy chạy game' }), true;
  if (req.method !== 'POST') return send(405, { ok: false }), true;
  const act = url.pathname.slice('/order-nhac/'.length);
  if (act === 'app') {
    const r = nhac.setApp(url.searchParams.get('path') || '');
    send(200, r);
    return true;
  }
  if (act === 'tim') {
    const name = String(url.searchParams.get('name') || nhac.s.appName || '').slice(0, 40);
    mo.findApp(name)
      .then((r) => {
        if (r.ok) {
          nhac.s.appName = name;
          const s = nhac.setApp(r.path);
          return send(200, { ...s, found: r.found });
        }
        send(200, r);
      })
      .catch((e) => send(200, { ok: false, msg: e.message }));
    return true;
  }
  if (act === 'trang') { // mở trang phát nhạc của game trong app nghe nhạc
    const r = mo.openUrl(`http://localhost:${(nhac.hub.cfg && nhac.hub.cfg.port) || 3000}/nhac.html`, nhac.s);
    send(200, r);
    return true;
  }
  if (act === 'thu') {
    const r = mo.openSong('Lạc Trôi - Sơn Tùng M-TP', nhac.s);
    nhac.last = { ...r, at: Date.now() };
    send(200, r);
    return true;
  }
  send(404, { ok: false });
  return true;
}

module.exports = { handle };
