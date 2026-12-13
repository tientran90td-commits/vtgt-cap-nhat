'use strict';
/*
 * DANH SÁCH NHÂN VẬT LIVE2D cho MC ảo.
 *  - có sẵn: public/mc-ao/nhan-vat/<tên>/   (Hiyori - mẫu miễn phí của Live2D Inc.)
 *  - tự thêm: data/nhan-vat/<tên>/          (giải nén nhân vật tải về vào đây, vd Noya; file .model3.json ở đâu bên trong cũng được)
 * Ghi công: file ghi-cong.txt trong thư mục nhân vật, hoặc tự tìm "@tên" trong file hướng dẫn (Readme) của tác giả.
 */
const fs = require('fs');
const path = require('path');

const BUILTIN_CREDIT = { Hiyori: 'Hiyori © Live2D Inc.' };
// Chi tiết có thể ẩn của 1 số nhân vật quen (nhận theo tên file .moc3). an = mã các mảnh hình (ArtMesh) cần ẩn.
//   Noya bản miễn phí (kyokiStudio): mặt nạ đen + sừng che nửa mặt - bản trả phí mới có nút bật/tắt.
const PRESETS = {
  'hb_free.moc3': { label: 'Bỏ mặt nạ đen che nửa mặt', an: ['ArtMesh123', 'ArtMesh108', 'ArtMesh104', 'ArtMesh37'] },
};

function presetOf(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const moc = path.basename(String((j.FileReferences && j.FileReferences.Moc) || ''));
    return PRESETS[moc] || null;
  } catch (e) {
    return null;
  }
}

function findModel(dir, depth = 0) {
  let ents = [];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return null;
  }
  const f = ents.find((e) => e.isFile() && e.name.toLowerCase().endsWith('.model3.json'));
  if (f) return path.join(dir, f.name);
  if (depth >= 3) return null;
  for (const e of ents) if (e.isDirectory() && !e.name.startsWith('.')) {
    const r = findModel(path.join(dir, e.name), depth + 1);
    if (r) return r;
  }
  return null;
}

function guessCredit(dir, name) {
  try {
    const own = path.join(dir, 'ghi-cong.txt');
    if (fs.existsSync(own)) return fs.readFileSync(own, 'utf8').trim().split(/\r?\n/)[0].slice(0, 60);
    const txts = fs.readdirSync(dir).filter((f) => /\.txt$/i.test(f)).slice(0, 4);
    for (const t of txts) {
      const lines = fs.readFileSync(path.join(dir, t), 'utf8').split(/\r?\n/);
      for (const l of lines) {
        const m = l.match(/(mark|credit|tag|ghi công|ghi cong)[^@]{0,80}(@[A-Za-z0-9_]{3,30})/i);
        if (m) return `${name} - ${m[2]}`;
      }
    }
  } catch (e) {
    /* bỏ qua */
  }
  return '';
}

const enc = (p) => p.split(/[\\/]/).map(encodeURIComponent).join('/');

function listModels(builtinDir, userDir) {
  const out = [];
  for (const [base, prefix, user] of [[builtinDir, '/mc-ao/nhan-vat/', false], [userDir, '/mc-ao/nv/', true]]) {
    let dirs = [];
    try {
      dirs = fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.'));
    } catch (e) {
      continue;
    }
    for (const d of dirs) {
      const dir = path.join(base, d.name);
      const file = findModel(dir);
      if (!file) continue;
      out.push({
        id: (user ? 'nv:' : '') + d.name,
        name: d.name,
        user,
        url: prefix + enc(path.relative(base, file)),
        credit: user ? guessCredit(dir, d.name) : BUILTIN_CREDIT[d.name] || '',
        preset: presetOf(file),
      });
    }
  }
  return out;
}

module.exports = { listModels };
