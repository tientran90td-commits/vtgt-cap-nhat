'use strict';
/*
 * TIẾNG CƯỜI THẬT của MC ảo (module riêng).
 *  - Câu có "haha / hì hì / hehe / khà khà / kkk / 😂": giọng đọc BỎ chữ cười đi (không đọc "hì hì" như máy),
 *    màn hình LIVE phát 1 file tiếng cười thật (thu bằng micro hoặc tự thêm) trước / sau câu.
 *  - File tiếng cười để ở data/tieng-cuoi (wav, mp3, ogg, m4a, webm). Cập nhật game không mất.
 * Màn hình LIVE: public/mc-ao/cuoi.js (cùng quy tắc nhận chữ cười).
 */
const fs = require('fs');
const path = require('path');

// Chữ cười: lặp ít nhất 2 lần (ha ha, hì hì, hehe, hô hô...), khà khà, kkk, hoặc biểu tượng cười.
const SYL = 'h(?:[aàáảãạ]|[iìíỉĩị]|[eèéẻẽẹêềếểễệ])';
const LAUGH_SRC = `(?<!\\p{L})(?:${SYL}(?:[\\s-]*${SYL})+|kh[aà](?:[\\s-]*kh[aà])+|k{3,})(?!\\p{L})|[😂🤣😆😹]`;
const laughRe = () => new RegExp(LAUGH_SRC, 'giu');

function hasLaugh(text) {
  return laughRe().test(String(text || ''));
}

/** Bỏ chữ cười khỏi câu cho giọng đọc (dọn dấu câu thừa). */
function stripLaugh(text) {
  return String(text || '')
    .replace(laughRe(), ' ')
    .replace(/\s+([,.!?…])/g, '$1')
    .replace(/^[\s,.!…]+/, '')
    .replace(/([,!?.])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

const EXT = /\.(wav|mp3|ogg|m4a|webm)$/i;
const MAX_FILES = 30;

// Bộ tiếng cười có sẵn: tiếng cười NGƯỜI THẬT (VocalSound, CC BY-SA 4.0 - xem public/mc-ao/tieng-cuoi/GHI-CONG.txt)
const BUILTIN = path.join(__dirname, '..', '..', 'public', 'mc-ao', 'tieng-cuoi');
// Cao độ trung bình (Hz) của các giọng MC, đo sẵn - để chọn tiếng cười hợp giọng (tiếng cười thường cao hơn giọng nói ~1,5 lần).
// nu: giọng nữ; giọng nam / giọng tự clone thì không dùng bộ cười nữ (trừ khi chọn "Bộ tiếng cười nữ").
const VOICE_F0 = {
  'vi-VN-HoaiMyNeural': [225, true],
  'vi-VN-NamMinhNeural': [120, false],
  'vn:Trúc Ly': [252, true],
  'vn:Mai Anh': [202, true],
  'vn:Thùy Dung': [219, true],
  'vn:Ngọc Huyền': [206, true],
  'vn:Ngọc Trân': [191, true],
  'vn:Ngọc Linh': [194, true],
  'vn:Đoan Trang': [243, true],
  'vn:Thục Đoan': [247, true],
  'vn:Mỹ Duyên': [241, true],
  'vn:Quỳnh Anh': [212, true],
  'vn:Kim Thanh': [228, true],
};
const PICK = 6; // số tiếng cười hợp giọng nhất được dùng

function builtin(gioi) {
  const dir = path.join(BUILTIN, gioi);
  let meta = [];
  try {
    meta = JSON.parse(fs.readFileSync(path.join(dir, 'nguon.json'), 'utf8'));
  } catch (e) {
    /* không có bảng cao độ */
  }
  try {
    return fs
      .readdirSync(dir)
      .filter((f) => EXT.test(f))
      .sort()
      .map((f) => ({ url: `/mc-ao/tieng-cuoi/${gioi}/${encodeURIComponent(f)}`, f0: (meta.find((m) => m.file === f) || {}).f0 || 0 }));
  } catch (e) {
    return [];
  }
}
const BUILTIN_CACHE = {};

class TiengCuoi {
  constructor(dir, log) {
    this.dir = dir;
    this.log = log || (() => {});
    this.cache = null;
    this.cacheAt = 0;
  }

  list() {
    const now = Date.now();
    if (this.cache && now - this.cacheAt < 5000) return this.cache;
    let out = [];
    try {
      out = fs
        .readdirSync(this.dir)
        .filter((f) => EXT.test(f))
        .sort()
        .slice(0, MAX_FILES);
    } catch (e) {
      /* chưa có thư mục */
    }
    this.cache = out;
    this.cacheAt = now;
    return out;
  }

  has() {
    return this.list().length > 0;
  }

  /**
   * Tiếng cười màn hình LIVE dùng: { kind: 'rieng' | 'nu' | 'nam' | '', urls }.
   * Có tiếng tự thu -> dùng tiếng tự thu. Không có -> bộ có sẵn: mode nu / nam, hoặc tu-dong theo giọng MC
   * (giọng nữ -> bộ cười nữ hợp cao độ; giọng nam / giọng tự clone -> không dùng), tat = không dùng.
   */
  pack(mode, voiceMc) {
    const own = this.list();
    if (own.length) return { kind: 'rieng', urls: own.map((f) => '/mc-ao/cuoi/f/' + encodeURIComponent(f)) };
    const info = VOICE_F0[voiceMc];
    let gioi = mode;
    if (mode === 'tu-dong') gioi = info && info[1] ? 'nu' : '';
    if (gioi !== 'nu') return { kind: '', urls: [] };
    const all = BUILTIN_CACHE[gioi] || (BUILTIN_CACHE[gioi] = builtin(gioi));
    if (!all.length) return { kind: '', urls: [] };
    // chọn các tiếng cười có cao độ gần với giọng MC nhất
    const target = (info && info[1] ? info[0] : 225) * 1.5;
    const urls = all
      .slice()
      .sort((a, b) => Math.abs((a.f0 || 9999) - target) - Math.abs((b.f0 || 9999) - target))
      .slice(0, PICK)
      .map((x) => x.url);
    return { kind: gioi, urls };
  }

  file(name) {
    const n = path.basename(String(name || ''));
    if (!EXT.test(n)) return null;
    const p = path.join(this.dir, n);
    return fs.existsSync(p) ? p : null;
  }

  add(buf) {
    if (!buf || buf.length < 1000 || buf.toString('latin1', 0, 4) !== 'RIFF') throw new Error('File tiếng cười không hợp lệ');
    if (this.list().length >= MAX_FILES) throw new Error(`Đã có ${MAX_FILES} tiếng cười - xoá bớt rồi thu thêm`);
    fs.mkdirSync(this.dir, { recursive: true });
    let i = 1;
    while (fs.existsSync(path.join(this.dir, `cuoi-${i}.wav`))) i++;
    const name = `cuoi-${i}.wav`;
    fs.writeFileSync(path.join(this.dir, name), buf);
    this.cache = null;
    this.log('MC ảo: thêm tiếng cười ' + name);
    return name;
  }

  remove(name) {
    const p = this.file(name);
    if (p) fs.unlinkSync(p);
    this.cache = null;
  }
}

module.exports = { TiengCuoi, hasLaugh, stripLaugh, LAUGH_SRC };
