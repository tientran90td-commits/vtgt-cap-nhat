'use strict';
/*
 * CHỐNG GIAN LẬN CỜ VUA (dựa theo cách Chess.com đã công bố: thống kê + nhiều tín hiệu + người thật quyết định).
 * Chỉ BÁO RIÊNG cho chủ phòng trên bảng điều khiển, KHÔNG tự phạt ai, không hiện trên màn hình LIVE.
 *
 * Mỗi nước đi được Stockfish chấm (engine.js). Với từng người chơi, trong ván:
 *  1. Trùng nước máy: % nước GẦN NHƯ TỐT NHẤT (kém nước máy <= 15 điểm, đỡ lệch khi máy chấm nghĩ nông hơn máy của người gian lận)
 *     (chỉ tính nước "có suy nghĩ": bỏ 5 nước khai cuộc đầu,
 *     nước bắt buộc, thế cờ đã thắng/thua rõ, và nước dễ = chỉ có 1 nước tốt hẳn).
 *  2. Độ chính xác: công thức Lichess (đổi điểm máy ra % thắng, mỗi nước mất bao nhiêu % thắng).
 *  3. Nhịp gõ: thời gian các nước đều đều bất thường, nước khó không nghĩ lâu hơn nước dễ.
 *  4. So với sức cờ (Elo) của chính người đó: chính xác hơn hẳn mức thường thấy ở Elo đó.
 *  5. So với lịch sử: ván này chính xác vọt hẳn so với các ván trước.
 * Gộp thành ĐIỂM NGHI NGỜ 0-100. Thêm: phát hiện CỐ TÌNH THUA để tụt Elo (nhiều ván thua mà đi rất ẩu / bỏ cuộc sớm).
 * Lịch sử lưu data/fair-play.json.
 */
const fs = require('fs');
const path = require('path');
const { Engine } = require('./engine');

const BOOK = 5; // 5 nước đầu của mỗi bên không tính (khai cuộc ai cũng thuộc)
const MIN_RELEVANT = 8; // cần ít nhất 8 nước "có suy nghĩ" mới chấm điểm nghi ngờ
const DECIDED = 800; // máy chấm lệch >= 8 tốt: coi như đã rõ thắng thua
const GOOD_CPL = 15; // kém nước máy tốt nhất <= 15 điểm (0.15 tốt): coi là "trùng máy"
const EASY_GAP = 200; // nước tốt nhất hơn nước thứ 2 >= 2 tốt: nước dễ, ai cũng thấy
const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, cp)))) - 1);
const moveAcc = (before, after) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, before - after)) - 3.1669));
const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

class FairPlay {
  constructor(dataDir, log) {
    this.file = path.join(dataDir, 'fair-play.json');
    this.log = log || (() => {});
    this.engine = new Engine(log);
    this.on = false;
    this.data = {}; // id -> { name, games: [...], flags, sandbag }
    try {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (e) {
      /* chưa có */
    }
    this.cur = null; // ván đang chấm
    this.pending = 0;
    this.rev = 0;
    this.alert = null; // cảnh báo mới nhất cho bảng điều khiển
    process.on('exit', () => {
      try {
        if (this.engine.proc) this.engine.proc.kill();
      } catch (e) {
        /* đã tắt */
      }
    });
  }

  setOn(on) {
    if (on === this.on) return;
    this.on = on;
    if (on) this.engine.start();
    else {
      this.engine.stop();
      this.cur = null;
    }
    this.rev++;
  }

  /** Mỗi nước đi (match.js gọi). e = { seq, mark, user, fenBefore, fenAfter, uci, legal, ms, ply, elo } */
  onMove(e) {
    if (!this.on) return;
    if (!this.cur || this.cur.seq !== e.seq) this.cur = { seq: e.seq, players: {}, moves: { X: [], O: [] }, done: false };
    const c = this.cur;
    c.players[e.mark] = { id: e.user.id, name: e.user.name, elo: e.elo };
    const side = Math.ceil(e.ply / 2); // nước thứ mấy của bên này
    if (side <= BOOK || e.legal <= 1) return; // khai cuộc / nước bắt buộc: không chấm
    this.pending++;
    this.score(e)
      .then((m) => {
        if (this.cur === c && m) {
          c.moves[e.mark].push(m);
          this.rev++;
        }
      })
      .catch(() => {})
      .finally(() => {
        this.pending--;
        if (c.endInfo && !this.pending) this.finish(c);
      });
  }

  async score(e) {
    const pre = await this.engine.analyse(e.fenBefore, { ms: 300, multipv: 3 });
    const best = pre.lines[0];
    if (!best) return null;
    const second = pre.lines[1];
    let played = pre.lines.find((l) => l.move === e.uci);
    let playedCp;
    if (played) playedCp = played.cp;
    else {
      const post = await this.engine.analyse(e.fenAfter, { ms: 200, multipv: 1 });
      playedCp = post.lines[0] ? -post.lines[0].cp : best.cp;
    }
    const cpl = Math.max(0, Math.min(1000, best.cp - playedCp));
    const decided = Math.abs(best.cp) >= DECIDED; // thế cờ đã rõ thắng thua: không tính độ chính xác / trùng máy
    const easy = !!second && best.cp - second.cp >= EASY_GAP; // chỉ có 1 nước tốt hẳn (ăn lại quân, nước bắt buộc về chiến thuật)
    return {
      top1: e.uci === best.move,
      top3: !!played,
      cpl,
      acc: moveAcc(winPct(best.cp), winPct(playedCp)),
      relevant: !decided && !easy,
      decided,
      easy,
      ms: e.ms,
    };
  }

  /** Số liệu 1 người trong ván. */
  stats(moves, info) {
    const rel = moves.filter((m) => m.relevant);
    const live = moves.filter((m) => !m.decided); // thế cờ chưa rõ thắng thua
    const n = moves.length;
    const out = { n, rel: rel.length, acc: null, acpl: null, good: null, top1: null, top3: null, timing: null, score: null, reasons: [] };
    if (!n) return out;
    if (live.length) {
      out.acc = Math.round(live.reduce((s, m) => s + m.acc, 0) / live.length);
      out.acpl = Math.round(live.reduce((s, m) => s + Math.min(300, m.cpl), 0) / live.length);
    }
    if (rel.length) {
      out.good = Math.round((rel.filter((m) => m.cpl <= GOOD_CPL).length / rel.length) * 100); // nước gần như tốt nhất
      out.top1 = Math.round((rel.filter((m) => m.top1).length / rel.length) * 100);
      out.top3 = Math.round((rel.filter((m) => m.top3).length / rel.length) * 100);
    }
    const ts = moves.map((m) => m.ms).filter((x) => x > 0);
    if (ts.length >= 8) {
      const mean = ts.reduce((a, b) => a + b, 0) / ts.length;
      const sd = Math.sqrt(ts.reduce((a, b) => a + (b - mean) ** 2, 0) / ts.length);
      const hard = median(rel.map((m) => m.ms));
      const easy = median(moves.filter((m) => m.easy).map((m) => m.ms));
      out.timing = { med: Math.round(median(ts) / 1000), cv: Math.round((sd / mean) * 100) / 100, hardVsEasy: easy ? Math.round((hard / easy) * 10) / 10 : null };
    }
    if (rel.length < MIN_RELEVANT) return out; // chưa đủ dữ liệu
    let s = 0;
    const R = out.reasons;
    const elo = (info && info.elo) || 1200;
    const expAcc = Math.max(60, Math.min(94, 70 + (elo - 1000) * 0.0175)); // độ chính xác thường thấy ở Elo này
    if (out.acc >= 95) (s += 40), R.push(`độ chính xác ${out.acc}% (gần như máy)`);
    else if (out.acc > expAcc + 5) {
      const add = Math.min(30, Math.round((out.acc - expAcc) * 2));
      s += add;
      if (add >= 10) R.push(`chính xác ${out.acc}%, cao hơn hẳn mức thường của Elo ${elo} (~${Math.round(expAcc)}%)`);
    }
    if (out.good >= 85) (s += 30), R.push(`${out.good}% nước khó đi đúng như máy`);
    else if (out.good >= 75) (s += 20), R.push(`${out.good}% nước khó đi đúng như máy`);
    else if (out.good >= 65) s += 10;
    if (out.acpl != null && out.acpl <= 15 && rel.length >= 10) (s += 15), R.push(`mỗi nước chỉ mất trung bình ${out.acpl} điểm máy`);
    else if (out.acpl != null && out.acpl <= 25 && rel.length >= 10) s += 8;
    if (out.timing && out.timing.med >= 3 && out.timing.cv < 0.25) (s += 15), R.push(`nhịp gõ đều bất thường (~${out.timing.med}s mỗi nước)`);
    if (out.timing && out.timing.hardVsEasy != null && out.timing.hardVsEasy < 1.1 && out.good >= 65) (s += 5), R.push('nước khó không nghĩ lâu hơn nước dễ');
    const hist = (this.data[info && info.id] || {}).games || [];
    const prev = hist.filter((g) => g.acc != null && g.rel >= MIN_RELEVANT);
    if (prev.length >= 3) {
      const avg = prev.reduce((a, g) => a + g.acc, 0) / prev.length;
      if (out.acc >= avg + 12) (s += 10), R.push(`chính xác vọt lên so với các ván trước (trước ~${Math.round(avg)}%)`);
    }
    out.score = Math.min(100, s);
    return out;
  }

  /** Hết ván (match.js gọi): { seq, result: 'X' | 'O' | 'draw', reason } */
  endGame(info) {
    const c = this.cur;
    if (!this.on || !c || c.seq !== info.seq) return;
    c.endInfo = info;
    if (!this.pending) this.finish(c);
  }

  finish(c) {
    if (c.done) return;
    c.done = true;
    const info = c.endInfo;
    for (const mark of ['X', 'O']) {
      const p = c.players[mark];
      if (!p || String(p.id).startsWith('demo:')) continue;
      const st = this.stats(c.moves[mark], p);
      const lost = info.result !== 'draw' && info.result !== mark;
      const d = (this.data[p.id] = this.data[p.id] || { name: p.name, games: [], flags: 0 });
      d.name = p.name;
      d.games.push({ at: Date.now(), acc: st.acc, acpl: st.acpl, top1: st.top1, rel: st.rel, n: st.n, score: st.score, lost, plies: c.moves[mark].length, elo: p.elo, early: lost && /bỏ cuộc|đầu hàng/i.test(info.reason || '') && st.n < 4 });
      if (d.games.length > 20) d.games.splice(0, d.games.length - 20);
      if (st.score >= 70) {
        d.flags = (d.flags || 0) + 1;
        this.alert = { id: Date.now(), text: `⚠️ Nghi dùng máy: ${p.name} (điểm ${st.score}/100) — ${st.reasons.join('; ')}` };
      }
      // CỐ TÌNH THUA: trong 8 ván gần nhất có >= 3 ván thua mà đi rất ẩu (chính xác < 40%) hoặc bỏ cuộc ngay đầu ván
      const last = d.games.slice(-8);
      const bad = last.filter((g) => g.lost && ((g.acc != null && g.acc < 40 && g.n >= 6) || g.early)).length;
      const was = d.sandbag;
      d.sandbag = bad >= 3 && (p.elo || 1200) >= 1250;
      if (d.sandbag && !was) this.alert = { id: Date.now(), text: `⚠️ Nghi cố tình thua để tụt Elo: ${p.name} (${bad} ván thua đi rất ẩu / bỏ cuộc sớm gần đây)` };
    }
    this.save();
    this.rev++;
  }

  save() {
    try {
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.data));
      fs.renameSync(this.file + '.tmp', this.file);
    } catch (e) {
      /* lần sau lưu */
    }
  }

  clear(id) {
    if (id) delete this.data[id];
    else this.data = {};
    this.save();
    this.rev++;
  }

  /** Dữ liệu cho màn hình LIVE: chỉ độ chính xác + số nước đã chấm (không có điểm nghi ngờ). */
  liveView() {
    if (!this.on || !this.cur) return null;
    const out = { seq: this.cur.seq };
    for (const mark of ['X', 'O']) {
      const p = this.cur.players[mark];
      if (!p) continue;
      const st = this.stats(this.cur.moves[mark], p);
      const ms = this.cur.moves[mark];
      // thế cờ đã rõ thắng thua hết (đang thắng/thua đậm): nhãn trên LIVE tính trên mọi nước đã chấm
      const acc = st.acc != null ? st.acc : ms.length ? Math.round(ms.reduce((a, m) => a + m.acc, 0) / ms.length) : null;
      out[mark] = { id: p.id, acc, n: st.n };
    }
    return out;
  }

  /** Dữ liệu cho bảng điều khiển. */
  view() {
    if (!this.on) return { on: false };
    const c = this.cur;
    const cur = {};
    if (c)
      for (const mark of ['X', 'O']) {
        const p = c.players[mark];
        if (p) cur[mark] = { name: p.name, elo: p.elo, ...this.stats(c.moves[mark], p) };
      }
    const flagged = Object.entries(this.data)
      .filter(([, d]) => d.flags || d.sandbag)
      .map(([id, d]) => {
        const g = d.games.filter((x) => x.score != null);
        return { id, name: d.name, flags: d.flags || 0, sandbag: !!d.sandbag, games: d.games.length, maxScore: g.length ? Math.max(...g.map((x) => x.score)) : null };
      })
      .sort((a, b) => b.flags - a.flags || (b.maxScore || 0) - (a.maxScore || 0))
      .slice(0, 12);
    return { on: true, engine: this.engine.state, pending: this.pending, ended: !!(c && c.done), cur, flagged, alert: this.alert };
  }
}

module.exports = { FairPlay };
