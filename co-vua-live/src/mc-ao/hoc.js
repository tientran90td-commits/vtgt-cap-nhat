'use strict';
/*
 * MC ẢO HỌC DẦN (module riêng): gom dữ liệu trên máy để MC khôn hơn theo thời gian, sau này dùng lại được.
 *
 *  data/mc-ao-hoc/hoi-dap.jsonl  mỗi dòng 1 lượt: người xem nói gì -> MC trả lời gì, lúc nào, đang ở pha nào của ván,
 *                                người đó có nói tiếp không (dấu hiệu câu trả lời "trúng"), chủ kênh chấm 👍 / 👎.
 *                                Dạng JSONL chuẩn: sau này dùng dạy (fine-tune) AI khác hoặc phân tích được.
 *  data/mc-ao-hoc/kien-thuc.json  điều chủ kênh DẠY MC (lịch LIVE, tên admin, luật riêng của kênh...).
 *
 *  Dùng ngay khi trò chuyện:
 *   - kiến thức chủ kênh dạy luôn được nhắc cho AI (ngắn gọn);
 *   - tìm 1-2 lượt hỏi đáp cũ GIỐNG câu đang hỏi mà đã được 👍 hoặc người xem nói tiếp -> làm ví dụ cho AI trả lời;
 *   - câu bị 👎 không bao giờ dùng làm ví dụ.
 * Chế độ thử (khán giả ảo) không ghi gì.
 */
const fs = require('fs');
const path = require('path');

const KEEP = 4000; // số lượt giữ trong bộ nhớ (file vẫn giữ hết, tự cắt khi quá 20000 dòng)
const MAX_FACTS = 40;

const bare = (t) =>
  String(t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const STOP = new Set('a ah ak ad oi o i e la va thi ma nha nhe ne co khong ko k di de cho voi cua minh ban toi tui em anh chi may cai nay do kia roi vay the sao gi ha hi hu uh um ok oke'.split(' '));
const words = (t) => new Set(bare(t).split(' ').filter((w) => w.length > 1 && !STOP.has(w)));

class Hoc {
  constructor(dir, log) {
    this.dir = dir;
    this.log = log || (() => {});
    this.file = path.join(dir, 'hoi-dap.jsonl');
    this.factFile = path.join(dir, 'kien-thuc.json');
    this.rows = [];
    this.facts = [];
    this.seq = 0;
    this.load();
  }

  load() {
    try {
      const lines = fs.readFileSync(this.file, 'utf8').trim().split('\n');
      if (lines.length > 20000) {
        fs.writeFileSync(this.file, lines.slice(-15000).join('\n') + '\n');
        lines.splice(0, lines.length - 15000);
      }
      for (const l of lines.slice(-KEEP)) {
        try {
          const r = JSON.parse(l);
          if (r && r.id) this.rows.push(r);
        } catch (e) {
          /* dòng hỏng */
        }
      }
      this.seq = this.rows.length ? Math.max(...this.rows.map((r) => Number(String(r.id).split('-')[1]) || 0)) : 0;
    } catch (e) {
      /* chưa có dữ liệu */
    }
    try {
      this.facts = JSON.parse(fs.readFileSync(this.factFile, 'utf8')).filter((x) => typeof x === 'string');
    } catch (e) {
      this.facts = [];
    }
  }

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true });
  }

  /** Viết lại cả file (khi sửa 👍 / 👎 / có người nói tiếp). Gom lại, ghi trễ 3 giây. */
  flushSoon() {
    clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => {
      try {
        this.ensureDir();
        let old = [];
        try {
          old = fs.readFileSync(this.file, 'utf8').trim().split('\n');
        } catch (e) {
          /* chưa có */
        }
        const mine = new Map(this.rows.map((r) => [r.id, r]));
        const out = old
          .map((l) => {
            try {
              const r = JSON.parse(l);
              return mine.has(r.id) ? JSON.stringify(mine.get(r.id)) : l;
            } catch (e) {
              return l;
            }
          })
          .filter(Boolean);
        fs.writeFileSync(this.file, out.join('\n') + '\n');
      } catch (e) {
        this.log('MC ảo: không ghi được dữ liệu học: ' + e.message);
      }
    }, 3000);
  }

  /** Ghi 1 lượt hỏi đáp. ctx = { phase, game } */
  record(user, text, reply, ctx = {}) {
    if (!user || !text || !reply) return null;
    const r = {
      id: `${Date.now().toString(36)}-${++this.seq}`,
      t: new Date().toISOString(),
      uid: String(user.id),
      ten: String(user.name || '').slice(0, 40),
      hoi: String(text).slice(0, 300),
      dap: String(reply).slice(0, 300),
      pha: ctx.phase || '',
      noiTiep: false, // người đó nói tiếp trong 90 giây
      cham: 0, // chủ kênh chấm: 1 = 👍, -1 = 👎
    };
    this.rows.push(r);
    if (this.rows.length > KEEP) this.rows.shift();
    this.dirty = true;
    try {
      this.ensureDir();
      fs.appendFileSync(this.file, JSON.stringify(r) + '\n');
    } catch (e) {
      this.log('MC ảo: không ghi được dữ liệu học: ' + e.message);
    }
    return r;
  }

  /** Người xem bình luận tiếp ngay sau khi MC trả lời họ: câu trả lời đó có vẻ "trúng". */
  followUp(userId, now = Date.now()) {
    for (let i = this.rows.length - 1; i >= Math.max(0, this.rows.length - 30); i--) {
      const r = this.rows[i];
      if (r.uid !== String(userId)) continue;
      if (!r.noiTiep && now - Date.parse(r.t) < 90000) {
        r.noiTiep = true;
        this.dirty = true;
        this.flushSoon();
      }
      return;
    }
  }

  rate(id, v) {
    const r = this.rows.find((x) => x.id === id);
    if (!r) return;
    r.cham = v > 0 ? 1 : v < 0 ? -1 : 0;
    this.dirty = true;
    this.flushSoon();
  }

  /** 1-2 lượt cũ giống câu đang hỏi, đã được 👍 hoặc người xem nói tiếp (không lấy câu 👎). */
  examples(text, k = 2) {
    const q = words(text);
    if (q.size < 2) return [];
    const scored = [];
    for (const r of this.rows) {
      if (r.cham < 0 || !(r.cham > 0 || r.noiTiep)) continue;
      const w = words(r.hoi);
      let common = 0;
      for (const x of q) if (w.has(x)) common++;
      const score = common / Math.sqrt(q.size * Math.max(1, w.size)) + (r.cham > 0 ? 0.15 : 0);
      if (common >= 2 && score >= 0.45) scored.push([score, r]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    const seen = new Set();
    const out = [];
    for (const [, r] of scored) {
      const key = bare(r.dap);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
      if (out.length >= k) break;
    }
    return out;
  }

  addFact(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!t || this.facts.includes(t)) return;
    this.facts.push(t);
    if (this.facts.length > MAX_FACTS) this.facts.shift();
    this.saveFacts();
  }

  removeFact(i) {
    this.facts.splice(Number(i), 1);
    this.saveFacts();
  }

  saveFacts() {
    this.dirty = true;
    try {
      this.ensureDir();
      fs.writeFileSync(this.factFile, JSON.stringify(this.facts, null, 1));
    } catch (e) {
      this.log('MC ảo: không lưu được điều đã dạy: ' + e.message);
    }
  }

  /** Dòng nhắc AI (ngắn, đỡ tốn token). */
  factLine() {
    return this.facts.length ? 'Điều chủ kênh dặn (luôn đúng, dùng khi liên quan): ' + this.facts.join(' | ') : '';
  }

  view() {
    const now = Date.now();
    if (this.viewCache && now - this.viewAt < 2000 && !this.dirty) return this.viewCache;
    this.viewAt = now;
    this.dirty = false;
    this.viewCache = this.buildView();
    return this.viewCache;
  }

  buildView() {
    const good = this.rows.filter((r) => r.cham > 0).length;
    const bad = this.rows.filter((r) => r.cham < 0).length;
    const eng = this.rows.filter((r) => r.noiTiep).length;
    return {
      total: this.rows.length,
      good,
      bad,
      engaged: eng,
      facts: this.facts,
      recent: this.rows.slice(-8).reverse().map((r) => ({ id: r.id, ten: r.ten, hoi: r.hoi.slice(0, 90), dap: r.dap.slice(0, 120), cham: r.cham, noiTiep: r.noiTiep })),
      dir: this.dir,
    };
  }
}

module.exports = { Hoc, words, bare };
