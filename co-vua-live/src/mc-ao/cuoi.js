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
