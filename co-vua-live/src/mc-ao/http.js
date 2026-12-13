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
  if (!['/mc-ao/giong', '/mc-ao/nv/', '/mc-ao/vieneu/', '/mc-ao/cuoi/'].some((p) => url.pathname.startsWith(p))) return false;
  if (!isLocal(req)) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }
  // Tiếng cười thật (cuoi.js): /mc-ao/cuoi/f/<file> (phát), POST /mc-ao/cuoi/add (WAV), POST /mc-ao/cuoi/remove?name=
  if (url.pathname.startsWith('/mc-ao/cuoi/')) {
    const send = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(obj));
    };
    const act = url.pathname.slice('/mc-ao/cuoi/'.length);
    if (act.startsWith('f/')) {
      const f = mc.cuoi.file(decodeURIComponent(act.slice(2)));
      if (!f) {
        res.writeHead(404);
        res.end();
        return true;
      }
      const ext = path.extname(f).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || (ext === '.m4a' ? 'audio/mp4' : ext === '.webm' ? 'audio/webm' : 'application/octet-stream'), 'Cache-Control': 'no-cache' });
      fs.createReadStream(f).pipe(res);
      return true;
    }
    if (req.method !== 'POST') {
      send(405, { ok: false });
      return true;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (d) => {
      size += d.length;
      if (size <= 5 * 1024 * 1024) chunks.push(d);
    });
    req.on('end', () => {
      try {
        if (size > 5 * 1024 * 1024) throw new Error('File quá lớn');
        if (act === 'add') return send(200, { ok: true, name: mc.cuoi.add(Buffer.concat(chunks)) });
        if (act === 'remove') {
          mc.cuoi.remove(url.searchParams.get('name'));
          return send(200, { ok: true });
        }
        send(404, { ok: false });
      } catch (e) {
        send(400, { ok: false, error: e.message });
      }
    });
    return true;
  }
  // Giọng MC VieNeu (bảng điều khiển: thu giọng / clone / xoá giọng clone)
  if (url.pathname.startsWith('/mc-ao/vieneu/')) {
    const send = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(obj));
    };
    const act = url.pathname.slice('/mc-ao/vieneu/'.length);
    if (act === 'status') {
      if (url.searchParams.get('start')) {
        mc.vieneu.wanted = true;
        mc.vieneu.manualUntil = Date.now() + 10 * 60 * 1000;
      } // chỉ bật chương trình giọng khi người dùng cần
      mc.vieneu.poll(true).then(() => send(200, { ok: true, ...mc.vieneu.view() }));
      return true;
    }
    if (req.method !== 'POST') {
      send(405, { ok: false });
      return true;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (d) => {
      size += d.length;
      if (size <= 20 * 1024 * 1024) chunks.push(d);
    });
    req.on('end', () => {
      const name = String(url.searchParams.get('name') || 'Giọng của tôi').slice(0, 40);
      const job = act === 'clone' ? mc.vieneu.clone(name, Buffer.concat(chunks)) : act === 'remove' ? mc.vieneu.remove(name) : Promise.reject(new Error('Không rõ lệnh'));
      job.then((j) => send(200, { ok: true, ...j })).catch((e) => send(500, { ok: false, error: (e && e.message) || String(e) }));
    });
    return true;
  }
  if (url.pathname === '/mc-ao/giong') {
    const role = url.searchParams.get('r') === 'ref' ? 'ref' : 'mc';
    const text = url.searchParams.get('t') || '';
    const voice = url.searchParams.get('v') || (role === 'ref' ? mc.s.voiceRef : mc.s.voiceMc);
    mc.giong
      .doc(text, voice, url.searchParams.get('c') || null)
      .then((buf) => {
        const wav = buf.length > 4 && buf.toString('latin1', 0, 4) === 'RIFF'; // giọng VieNeu trả WAV, Edge trả mp3
        res.writeHead(200, { 'Content-Type': wav ? 'audio/wav' : 'audio/mpeg', 'Content-Length': buf.length, 'Cache-Control': 'max-age=600' });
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
