'use strict';
/*
 * ĐƯỜNG DẪN WEB CỦA MC ẢO (server.js gọi):
 *   /mc-ao/giong?r=mc|ref&t=<câu>&v=<giọng>&c=<cảm xúc> -> file tiếng mp3 (giọng Edge). Lỗi -> 503, màn hình tự dùng giọng máy.
 *   /mc-ao/nv/<thư mục>/<file>                -> file nhân vật tự thêm (data/nhan-vat)
 * Chỉ trả cho trang chạy trên chính máy này.
 */
const fs = require('fs');
const path = require('path');

const MIME = { '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.moc3': 'application/octet-stream', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg' };

function handle(mc, req, res, url, isLocal) {
  if (!url.pathname.startsWith('/mc-ao/giong') && !url.pathname.startsWith('/mc-ao/nv/')) return false;
  if (!isLocal(req)) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }
  if (url.pathname === '/mc-ao/giong') {
    const role = url.searchParams.get('r') === 'ref' ? 'ref' : 'mc';
    const text = url.searchParams.get('t') || '';
    const voice = url.searchParams.get('v') || (role === 'ref' ? mc.s.voiceRef : mc.s.voiceMc);
    mc.giong
      .doc(text, voice, url.searchParams.get('c') || null)
      .then((buf) => {
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.length, 'Cache-Control': 'max-age=600' });
        res.end(buf);
      })
      .catch((e) => {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Chưa lấy được giọng đọc: ' + ((e && e.message) || e));
      });
    return true;
  }
  let rel;
  try {
    rel = decodeURIComponent(url.pathname.slice('/mc-ao/nv/'.length));
  } catch (e) {
    res.writeHead(400);
    res.end('Bad request');
    return true;
  }
  const file = path.normalize(path.join(mc.userDir, rel));
  if (!file.startsWith(mc.userDir + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'max-age=3600' });
    res.end(buf);
  });
  return true;
}

module.exports = { handle };
