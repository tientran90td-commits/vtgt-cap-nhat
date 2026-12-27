'use strict';
/*
 * MỞ BÀI NHẠC TRONG APP TRÊN MÁY (module riêng của Order nhạc).
 *  - openSong: mở trang tìm bài (mặc định YouTube) bằng app đã chọn (vd TBrowser), không chọn thì dùng trình duyệt mặc định.
 *  - checkApp: kiểm tra đường dẫn app (.exe, hoặc lối tắt .lnk -> tự đọc ra file .exe).
 *  - findApp: tự tìm app theo tên (vd "tbrowser") trong các thư mục cài đặt thường gặp + lối tắt ngoài màn hình / menu Start.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const IS_WIN = process.platform === 'win32';

function songUrl(song, tpl) {
  return String(tpl || '').replace('{q}', encodeURIComponent(song));
}

/** Lấy đường dẫn .exe nằm trong file lối tắt .lnk. */
function lnkTarget(file) {
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch (e) {
    return null;
  }
  const re = /[A-Za-z]:\\[^\u0000-\u001f"<>|*?]{2,250}?\.exe/gi;
  for (const txt of [buf.toString('utf16le'), buf.toString('latin1')]) {
    for (const m of txt.match(re) || []) {
      try {
        if (fs.statSync(m).isFile()) return m;
      } catch (e) {
        /* thử cái khác */
      }
    }
  }
  return null;
}

function checkApp(p) {
  let f = String(p || '').trim().replace(/^"+|"+$/g, '');
  if (!f) return { ok: true, path: '' }; // trống = trình duyệt mặc định
  if (!path.isAbsolute(f)) return { ok: false, msg: 'Đường dẫn phải đầy đủ, ví dụ C:\\...\\TBrowser.exe' };
  if (/\.lnk$/i.test(f)) {
    const t = lnkTarget(f);
    if (!t) return { ok: false, msg: 'Không đọc được lối tắt này. Hãy chọn file .exe của app.' };
    f = t;
  }
  if (!/\.exe$/i.test(f)) return { ok: false, msg: 'Cần file .exe của app (hoặc lối tắt .lnk).' };
  try {
    if (!fs.statSync(f).isFile()) throw new Error();
  } catch (e) {
    return { ok: false, msg: 'Không thấy file này trên máy: ' + f };
  }
  return { ok: true, path: f };
}

function openSong(song, s) {
  return openUrl(songUrl(song, s.urlTpl), s);
}

/** Mở 1 địa chỉ https bằng app đã chọn (không chọn thì trình duyệt mặc định). */
function openUrl(url, s) {
  const local = /^http:\/\/localhost:\d{2,5}\/nhac\.html$/.test(url); // trang phát nhạc của game
  if (!local && !/^https:\/\/[^\s"]+$/i.test(url)) return { ok: false, msg: 'Địa chỉ bài không hợp lệ' };
  if (!IS_WIN) return { ok: true, msg: 'Chế độ thử (không phải Windows): không mở app', url };
  try {
    const app = s.appPath && checkApp(s.appPath);
    const child = app && app.ok && app.path
      ? spawn(app.path, [url], { detached: true, stdio: 'ignore' })
      : spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return { ok: true, msg: app && app.path ? 'Đã mở bằng ' + path.basename(app.path) : 'Đã mở bằng trình duyệt mặc định', url };
  } catch (e) {
    return { ok: false, msg: 'Không mở được app nhạc: ' + e.message };
  }
}

const SKIP_DIR = /^(node_modules|\$recycle\.bin|windows|temp|cache|caches|crashpad|logs?|packages|microsoft\.net)$/i;
const SKIP_EXE = /(unins|update|updater|crash|helper|setup|install|elevat|notif|report|proxy)/i;

/** Tự tìm app theo tên. Trả về { ok, path, found:[...] }. */
async function findApp(name) {
  const want = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (want.length < 3) return { ok: false, msg: 'Tên app quá ngắn' };
  if (!IS_WIN) return { ok: false, msg: 'Chỉ tìm được trên Windows' };
  const env = process.env;
  const home = env.USERPROFILE || '';
  const roots = [
    [path.join(home, 'Desktop'), 1],
    ['C:\\Users\\Public\\Desktop', 1],
    [path.join(env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'), 3],
    [path.join(env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'), 3],
    [path.join(env.LOCALAPPDATA || '', 'Programs'), 3],
    [env.LOCALAPPDATA || '', 2],
    [env.APPDATA || '', 2],
    [env.ProgramFiles || 'C:\\Program Files', 2],
    [env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 2],
  ].filter(([r]) => r && path.isAbsolute(r));
  const exes = [];
  const lnks = [];
  let budget = 8000;
  const t0 = Date.now();
  async function walk(dir, depth) {
    if (budget-- <= 0 || Date.now() - t0 > 15000) return;
    let ents;
    try {
      ents = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const d of ents) {
      const full = path.join(dir, d.name);
      const flat = d.name.toLowerCase().replace(/[^a-z0-9.]/g, '');
      if (d.isFile()) {
        if (!flat.includes(want)) continue;
        if (/\.exe$/i.test(d.name) && !SKIP_EXE.test(d.name)) exes.push(full);
        else if (/\.lnk$/i.test(d.name)) lnks.push(full);
      } else if (d.isDirectory() && depth > 0 && !SKIP_DIR.test(d.name)) {
        // thư mục có tên app: vào sâu hơn
        await walk(full, flat.includes(want) ? Math.max(depth - 1, 2) : depth - 1);
      }
    }
  }
  for (const [r, depth] of roots) await walk(r, depth);
  for (const l of lnks) {
    const t = lnkTarget(l);
    if (t && !exes.includes(t)) exes.push(t);
  }
  exes.sort((a, b) => a.length - b.length);
  if (!exes.length) return { ok: false, msg: `Không tìm thấy app "${name}" trên máy. Hãy dán đường dẫn app vào ô bên dưới.` };
  return { ok: true, path: exes[0], found: exes.slice(0, 5) };
}

module.exports = { openSong, openUrl, checkApp, findApp, songUrl };
