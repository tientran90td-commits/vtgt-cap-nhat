'use strict';
/*
 * NHỚ NGƯỜI XEM (học theo "sổ tay fan" của open-yoki). Lưu ở data/nho-nguoi-xem.json, giữ qua các lần LIVE.
 *  - đến bao nhiêu lần (cách nhau > 30 phút mới tính lần mới), lần đầu / lần trước
 *  - đã bình luận bao nhiêu câu, câu gần nhất
 *  - tổng kim cương đã tặng, món quà to nhất
 *  - tối đa 6 điều đáng nhớ (AI tự ghi bằng dòng "Nhớ: ...")
 * Thành tích cờ (thắng/thua, Elo, chuỗi thắng) đã có ở stats.js - MC ảo đọc ở đó.
 */
const fs = require('fs');

const DAY = 86400000;
const SAME_VISIT = 30 * 60000;
const KEEP_FACTS = 6;
const MAX_PEOPLE = 3000;

const trim = (s, n) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

function ago(ms) {
  const d = Math.floor(ms / DAY);
  if (d <= 0) return 'hôm nay';
  if (d === 1) return 'hôm qua';
  return `${d} ngày trước`;
}

class Nho {
  constructor(file, log) {
    this.file = file;
    this.log = log || (() => {});
    this.people = {};
    this.timer = null;
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (d && d.people) this.people = d.people;
    } catch (e) {
      /* chưa có sổ */
    }
  }

  saveSoon() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.save();
    }, 5000);
  }

  save() {
    try {
      const ids = Object.keys(this.people);
      if (ids.length > MAX_PEOPLE) {
        ids.sort((a, b) => (this.people[b].last || 0) - (this.people[a].last || 0));
        for (const id of ids.slice(MAX_PEOPLE)) delete this.people[id];
      }
      fs.writeFileSync(this.file + '.tmp', JSON.stringify({ v: 1, people: this.people }));
      fs.renameSync(this.file + '.tmp', this.file);
    } catch (e) {
      this.log('MC ảo: không lưu được sổ nhớ người xem: ' + e.message);
    }
  }

  get(user, create = true) {
    if (!user || !user.id) return null;
    let p = this.people[user.id];
    if (!p && create) p = this.people[user.id] = { name: trim(user.name, 40), first: Date.now(), last: null, visits: 0, chats: 0, diamonds: 0, bigGift: null, facts: [], lastSaid: null };
    if (p && user.name) p.name = trim(user.name, 40);
    return p;
  }

  /** Có người xuất hiện. Trả về { p, newVisit }. */
  seen(user, now = Date.now()) {
    const p = this.get(user);
    if (!p) return { p: null, newVisit: false };
    const newVisit = p.last == null || now - p.last > SAME_VISIT;
    if (newVisit) {
      if (p.last != null) p.prev = p.last;
      p.visits++;
    }
    p.last = now;
    this.saveSoon();
    return { p, newVisit };
  }

  chat(user, text, now = Date.now()) {
    const { p } = this.seen(user, now);
    if (!p) return;
    p.chats++;
    p.lastSaid = trim(text, 60);
    this.saveSoon();
  }

  gift(user, name, diamonds, now = Date.now()) {
    const { p } = this.seen(user, now);
    if (!p) return;
    const d = Math.max(0, Number(diamonds) || 0);
    p.diamonds += d;
    if (d && (!p.bigGift || d >= p.bigGift.d)) p.bigGift = { name: trim(name, 30), d };
    this.saveSoon();
  }

  note(user, fact) {
    fact = trim(fact, 60);
    const p = this.get(user, false) || this.get(user);
    if (!p || !fact) return;
    p.facts = [{ t: fact, at: Date.now() }, ...p.facts.filter((f) => f.t !== fact)].slice(0, KEEP_FACTS);
    this.saveSoon();
    this.log(`MC ảo nhớ về ${p.name}: ${fact}`);
  }

  known(p) {
    return !!p && (p.visits >= 2 || p.facts.length > 0 || p.diamonds >= 100);
  }

  /** Đoạn ngắn đưa cho AI để nhận ra người quen. Người lạ -> '' (không bịa). rec = thành tích cờ từ stats.js */
  lineFor(user, rec, now = Date.now()) {
    const p = this.get(user, false);
    const bits = [];
    if (this.known(p)) {
      bits.push(`đã ghé ${p.visits} lần`, `lần đầu ${ago(now - p.first)}`);
      if (p.prev) bits.push(`lần trước ${ago(now - p.prev)}`);
      if (p.diamonds) bits.push(`đã tặng tổng ${p.diamonds} kim cương` + (p.bigGift ? ` (to nhất: ${p.bigGift.name})` : ''));
      if (p.facts.length) bits.push('bạn nhớ về họ: ' + p.facts.slice(0, 3).map((f) => f.t).join('; '));
    }
    if (rec && rec.g > 0) bits.push(`cờ: đã đánh ${rec.g} ván, thắng ${rec.w}` + (rec.elo ? `, Elo ${rec.elo}` : '') + (rec.streak > 1 ? `, đang chuỗi thắng ${rec.streak}` : ''));
    if (!bits.length) return '';
    return `[Người quen] ${p ? p.name : user.name}: ${bits.join(', ')}. Nhận ra họ như người quen, nhắc tự nhiên 1 chuyện cũ, đừng đọc lại danh sách này.`;
  }

  /** Câu chào khi người quen quay lại (không cần AI). */
  welcomeBack(user, now = Date.now()) {
    const p = this.get(user, false);
    if (!this.known(p) || p.visits < 2) return null;
    const name = p.name || 'bạn';
    if (p.facts.length) return `A, ${name} quay lại rồi! Lần trước bạn kể ${p.facts[0].t}, giờ sao rồi?`;
    if (p.prev && now - p.prev > DAY) return `${name} ơi, ${ago(now - p.prev)} mới thấy bạn ghé, nhớ bạn ghê!`;
    if (p.visits >= 5) return `${name} lại tới rồi, khách quen lần thứ ${p.visits} đó nha!`;
    return `Chào mừng ${name} quay lại nha!`;
  }

  count() {
    return Object.keys(this.people).length;
  }

  clear() {
    this.people = {};
    this.save();
  }
}

module.exports = { Nho };
