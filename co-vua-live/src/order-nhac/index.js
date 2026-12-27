'use strict';
/*
 * ORDER NHẠC (module riêng, không đụng tới phần chơi cờ).
 *  - Người xem bình luận:  ms: tên bài + tác giả   (vd: "ms: Nơi này có anh + Sơn Tùng", "ms: Hoa nở không màu remix")
 *  - Bài vào hàng chờ, hiện trên màn hình LIVE (góc phải). Tới lượt thì máy tự mở bài trong app nghe nhạc (TBrowser...).
 *  - Order bằng BÌNH LUẬN, không liên quan tới quà.
 * Cài đặt lưu ở data/order-nhac.json. Mở app: mo-nhac.js. Đường dẫn web chỉ cho máy này: http.js.
 */
const fs = require('fs');
const path = require('path');
const { norm } = require('../safety');
const mo = require('./mo-nhac');

const LENH = /^\s*(?:ms|nhac|nhạc|music)\s*[:：]\s*(.+)$/iu;
const BAD = /(?<![\p{L}\d])(địt|đụ|đéo|cặc|lồn|buồi|cứt|đĩ|đm+|dmm+|dcm|dkm|vcl|vkl|đcm|đkm|fuck\w*|shit\w*|bitch\w*|porn\w*|sex|xxx)(?![\p{L}\d])/iu;
const LINK = /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|vn|net|org|me|ly|io|xyz|club|top|info|tv|app)\b|t\.me\/|bit\.ly/i;
const PHONE = /(?:\+?84|0)\d{9,10}/;

const MAC_DINH = {
  on: true, // nhận order
  perUser: 1, // mỗi người được chờ tối đa mấy bài
  max: 15, // hàng chờ dài nhất
  auto: true, // tới lượt thì tự mở bài
  autoNext: 0, // tự chuyển bài sau mấy phút (0 = bấm "Bài tiếp" bằng tay)
  readOut: true, // MC đọc "bài tiếp theo... theo yêu cầu của..."
  hushBgm: true, // tắt nhạc nền game khi đang phát bài order
  showLive: true, // hiện bảng order trên màn hình LIVE
  lyricOn: true, // ô lời bài hát trên cùng màn hình LIVE (thay chữ "CỜ VUA LIVE")
  lyricSec: 4, // mấy giây đổi dòng lời
  appName: 'tbrowser', // tên app để tự tìm
  appPath: '', // đường dẫn app mở nhạc (trống = trình duyệt mặc định)
  urlTpl: 'https://www.youtube.com/results?search_query={q}', // trang tìm bài ({q} = tên bài)
};

function clampInt(v, lo, hi, d) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}

function key(s) {
  return norm(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
}

class OrderNhac {
  constructor(hub, dataDir, log = () => {}) {
    this.hub = hub;
    this.log = log;
    this.file = path.join(dataDir, 'order-nhac.json');
    this.s = { ...MAC_DINH };
    try {
      Object.assign(this.s, JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch (e) {
      /* chưa có file */
    }
    this.queue = [];
    this.playing = null;
    this.seq = 0;
    this.last = null; // lần mở app gần nhất { ok, msg, at }
    // lời bài hát chủ phòng tự dán vào (nhớ theo tên bài, lần sau có người order lại bài đó thì tự hiện)
    this.lyricFile = path.join(dataDir, 'loi-bai-hat.json');
    this.lyrics = {};
    try {
      this.lyrics = JSON.parse(fs.readFileSync(this.lyricFile, 'utf8')) || {};
    } catch (e) {
      /* chưa có */
    }
  }

  saveLyrics() {
    try {
      fs.writeFileSync(this.lyricFile, JSON.stringify(this.lyrics, null, 1));
    } catch (e) {
      this.log('Order nhạc: không lưu được lời bài hát: ' + e.message);
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.s, null, 2));
    } catch (e) {
      this.log('Order nhạc: không lưu được cài đặt: ' + e.message);
    }
  }

  /** Bình luận là lệnh order? Trả về true nếu đã xử lý (để game không coi là nước cờ / MC không trả lời). */
  onComment(user, text, now = Date.now()) {
    const m = LENH.exec(String(text || ''));
    if (!m) return false;
    if (!this.s.on) return true;
    let song = norm(m[1]).replace(/\s*\+\s*/g, ' - ').replace(/\s{2,}/g, ' ').slice(0, 80);
    if (song.length < 2) return true;
    const who = (user && user.name) || 'Khán giả';
    const feed = (t) => this.hub.match.feed(t, 'info');
    if (BAD.test(song) || LINK.test(song) || PHONE.test(song.replace(/[\s.\-]/g, ''))) {
      feed(`🎵 ${who}: tên bài không hợp lệ, không nhận order`);
      return true;
    }
    const uid = String((user && user.id) || who);
    const mine = this.queue.filter((q) => q.uid === uid).length;
    if (mine >= this.s.perUser) {
      feed(`🎵 ${who} đã có bài đang chờ, đợi tới lượt rồi order tiếp nhé`);
      return true;
    }
    const k = key(song);
    if ((this.playing && this.playing.k === k) || this.queue.some((q) => q.k === k)) {
      feed(`🎵 Bài "${song}" đã có trong danh sách rồi`);
      return true;
    }
    if (this.queue.length >= this.s.max) {
      feed('🎵 Hàng chờ order nhạc đã đầy, lát nữa order lại nhé');
      return true;
    }
    this.queue.push({ id: ++this.seq, uid, name: who, avatar: (user && user.avatar) || '', song, k, at: now });
    feed(`🎵 ${who} order: ${song} (thứ ${this.queue.length + (this.playing ? 1 : 0)})`);
    if (!this.playing && this.s.auto) this.next(now);
    return true;
  }

  /** Mở bài trong app (gọi mo-nhac.js). */
  open(item, now = Date.now()) {
    if (!item) return { ok: false, error: 'Chưa có bài nào' };
    const r = mo.openSong(item.song, this.s);
    this.last = { ...r, at: now };
    if (!r.ok) this.hub.notice = { id: now, text: 'Order nhạc: ' + r.msg, kind: 'warn' };
    return r.ok ? { ok: true } : { ok: false, error: r.msg };
  }

  next(now = Date.now()) {
    this.playing = this.queue.shift() || null;
    if (!this.playing) return { ok: true };
    this.playing.startedAt = now;
    if (this.s.readOut) {
      try {
        const cue = this.hub.match.voice.push('mc', `Bài tiếp theo: ${this.playing.song}, theo yêu cầu của ${this.playing.name}.`, { at: now, prio: 1 });
        if (cue) cue.noCaption = true;
      } catch (e) {
        /* bỏ qua */
      }
    }
    return this.s.auto ? this.open(this.playing, now) : { ok: true };
  }

  tick(now = Date.now()) {
    const mins = Number(this.s.autoNext) || 0;
    if (mins > 0 && this.playing && now - this.playing.startedAt > mins * 60000) this.next(now);
  }

  /** Lệnh từ bảng điều khiển: { act: 'next'|'open'|'stop'|'remove'|'up'|'clear'|'set', id, patch } */
  command(msg, now = Date.now()) {
    switch (msg && msg.act) {
      case 'next':
        return this.next(now);
      case 'open':
        return this.open(this.playing, now);
      case 'stop':
        this.playing = null;
        return { ok: true };
      case 'remove':
        this.queue = this.queue.filter((q) => q.id !== Number(msg.id));
        return { ok: true };
      case 'up': {
        const i = this.queue.findIndex((q) => q.id === Number(msg.id));
        if (i > 0) this.queue.unshift(...this.queue.splice(i, 1));
        return { ok: true };
      }
      case 'clear':
        this.queue = [];
        return { ok: true };
      case 'lyrics': {
        if (!this.playing) return { ok: false, error: 'Chưa có bài nào đang phát để gắn lời.' };
        const t = String((msg && msg.text) || '').replace(/\r/g, '').split('\n').map((l) => norm(l)).filter(Boolean).join('\n').slice(0, 5000);
        if (LINK.test(t) || PHONE.test(t.replace(/[\s.\-]/g, ''))) return { ok: false, error: 'Lời bài hát không được có link / số điện thoại.' };
        if (t) this.lyrics[this.playing.k] = t;
        else delete this.lyrics[this.playing.k];
        this.playing.lyricAt = now;
        this.saveLyrics();
        return { ok: true };
      }
      case 'set': {
        const p = (msg && msg.patch) || {};
        const s = this.s;
        for (const k of ['on', 'auto', 'readOut', 'hushBgm', 'showLive', 'lyricOn']) if (p[k] !== undefined) s[k] = !!p[k];
        if (p.lyricSec !== undefined) s.lyricSec = clampInt(p.lyricSec, 2, 15, 4);
        if (p.perUser !== undefined) s.perUser = clampInt(p.perUser, 1, 5, 1);
        if (p.max !== undefined) s.max = clampInt(p.max, 1, 50, 15);
        if (p.autoNext !== undefined) s.autoNext = clampInt(p.autoNext, 0, 15, 0);
        if (p.urlTpl !== undefined) {
          const t = String(p.urlTpl).trim();
          if (!/^https:\/\/[^\s"'<>]+$/i.test(t) || !t.includes('{q}')) return { ok: false, error: 'Trang tìm bài phải bắt đầu bằng https:// và có chữ {q} (chỗ điền tên bài).' };
          s.urlTpl = t.slice(0, 300);
        }
        // đường dẫn app chỉ đổi được từ chính máy này (http.js), không đổi qua đây
        this.save();
        return { ok: true };
      }
      default:
        return { ok: false, error: 'Lệnh order nhạc không hợp lệ' };
    }
  }

  /** Đổi app mở nhạc (chỉ gọi từ http.js - trang trên chính máy này). */
  setApp(p) {
    const r = mo.checkApp(p);
    if (!r.ok) return r;
    this.s.appPath = r.path;
    this.save();
    return { ok: true, path: r.path };
  }

  view() {
    const s = this.s;
    const it = (q) => ({ id: q.id, name: q.name, avatar: q.avatar, song: q.song });
    return {
      on: s.on, perUser: s.perUser, max: s.max, auto: s.auto, autoNext: s.autoNext, readOut: s.readOut, hushBgm: s.hushBgm, showLive: s.showLive,
      lyricOn: s.lyricOn !== false, lyricSec: s.lyricSec || 4,
      appName: s.appName, appPath: s.appPath, urlTpl: s.urlTpl,
      playing: this.playing ? { ...it(this.playing), startedAt: this.playing.startedAt, lyricAt: this.playing.lyricAt || this.playing.startedAt, lyrics: this.lyrics[this.playing.k] || '' } : null,
      queue: this.queue.map(it),
      last: this.last,
    };
  }
}

module.exports = { OrderNhac, LENH };
