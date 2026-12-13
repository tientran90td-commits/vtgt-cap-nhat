'use strict';
/*
 * BÌNH LUẬN VÁN CỜ: sau mỗi nước, Stockfish (máy chấm có sẵn trong game) đánh giá nước vừa đi.
 * Chỉ báo những khoảnh khắc đáng nói, để MC ảo không nói liên tục:
 *   'ho'      nước hớ nặng (mất >= 3 tốt so với nước tốt nhất, khi thế cờ chưa ngã ngũ)
 *   'sai'     sai lầm (mất >= 1.5 tốt)
 *   'hay'     nước hay: tìm đúng nước duy nhất tốt hơn hẳn các nước khác
 *   'lat'     lật thế cờ: bên đang thua chuyển sang thắng thế (hoặc ngược lại)
 *   'tot'     nước tốt: đúng nước máy chọn, ăn quân / chiếu / hơn hẳn nước khác (nói ít hơn các loại trên)
 * Kết quả gửi về qua onMoment(moment). Máy chấm riêng (không dùng chung với máy chống gian lận).
 */
const { Chess } = require('chess.js');
const { Engine } = require('../fairplay/engine');
const sqn = require('../square-numbers');

const PIECE = { p: 'tốt', n: 'mã', b: 'tượng', r: 'xe', q: 'hậu', k: 'vua' };

function sanOf(fen, uci) {
  try {
    const c = new Chess(fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
    return m ? m : null;
  } catch (e) {
    return null;
  }
}

/** "mã f3", "hậu ăn h7, chiếu" */
function sayMove(m) {
  if (!m) return '';
  if (m.san === 'O-O') return 'nhập thành ngắn';
  if (m.san === 'O-O-O') return 'nhập thành dài';
  // bàn đang dùng số ô (1..64): đọc như người chơi gõ, vd "mã 63 46"; không thì "mã f3"
  let t = sqn.getSquareNumbers()
    ? `${PIECE[m.piece] || ''} ${sqn.numberOfSquare(m.from)} ${m.captured ? 'ăn ' : ''}${sqn.numberOfSquare(m.to)}`
    : `${PIECE[m.piece] || ''} ${m.captured ? 'ăn ' : ''}${m.to}`;
  if (m.promotion) t += ` phong ${PIECE[m.promotion]}`;
  if (m.san.includes('#')) t += ', chiếu hết';
  else if (m.san.includes('+')) t += ', chiếu';
  return t.trim();
}

class BanCo {
  constructor(log) {
    this.log = log || (() => {});
    this.engine = new Engine(log);
    this.on = false;
    this.seq = null;
    this.evalW = 0; // điểm thế cờ theo phía TRẮNG (đơn vị 1/100 tốt)
    this.onMoment = () => {};
    this.pending = 0;
  }

  setOn(on) {
    on = !!on;
    if (on === this.on) return;
    this.on = on;
    if (on) this.engine.start();
    else this.engine.stop();
  }

  /** e = { seq, mark, user, fenBefore, fenAfter, uci, ply } (match.js) */
  onMove(e) {
    if (!this.on || !e || !e.fenBefore) return;
    if (this.seq !== e.seq) {
      this.seq = e.seq;
      this.evalW = 0;
    }
    if (this.pending > 2) return; // máy đang chậm: bỏ bớt, không dồn
    this.pending++;
    this.judge(e)
      .then((m) => m && this.onMoment(m))
      .catch(() => {})
      .finally(() => this.pending--);
  }

  async judge(e) {
    const white = e.fenBefore.split(' ')[1] === 'w';
    const pre = await this.engine.analyse(e.fenBefore, { ms: 260, multipv: 2 });
    const best = pre.lines[0];
    if (!best) return null;
    const second = pre.lines[1];
    const playedLine = pre.lines.find((l) => l.move === e.uci);
    let played;
    if (playedLine) played = playedLine.cp;
    else {
      const post = await this.engine.analyse(e.fenAfter, { ms: 220, multipv: 1 });
      played = post.lines[0] ? -post.lines[0].cp : best.cp;
    }
    const loss = Math.max(0, best.cp - played);
    const before = this.evalW;
    const afterW = white ? played : -played;
    this.evalW = afterW;
    if (this.seq !== e.seq) return null;
    const mv = sanOf(e.fenBefore, e.uci);
    const bestMv = sanOf(e.fenBefore, best.move);
    if (mv && mv.san.includes('#')) return null; // chiếu hết: game tự đọc kết quả
    const base = {
      seq: e.seq,
      mark: e.mark,
      name: (e.user && e.user.name) || '?',
      color: white ? 'trắng' : 'đen',
      move: sayMove(mv),
      best: bestMv && best.move !== e.uci ? sayMove(bestMv) : '',
      loss,
      evalW: afterW,
      ply: e.ply,
    };
    const decidedBefore = Math.abs(best.cp) >= 600; // thế cờ đã quá rõ: không bắt lỗi nhỏ
    if (loss >= 300 && best.cp > -300 && !decidedBefore) return { ...base, kind: 'ho', weight: 3 };
    if (loss >= 150 && !decidedBefore && e.ply > 6) return { ...base, kind: 'sai', weight: 2 };
    if (playedLine && best.move === e.uci && second && best.cp - second.cp >= 200 && best.cp >= 120 && e.ply > 8) return { ...base, kind: 'hay', weight: 2 };
    if (Math.abs(before) < 600 && Math.sign(before) !== Math.sign(afterW) && Math.abs(before) >= 250 && Math.abs(afterW) >= 250) return { ...base, kind: 'lat', weight: 2 };
    // nước tốt: đúng nước máy chọn, ăn quân / chiếu / hơn hẳn nước thứ 2 (không cần "duy nhất" như 'hay')
    const sharp = mv && (mv.captured || mv.san.includes('+'));
    if (playedLine && best.move === e.uci && e.ply > 6 && !decidedBefore && ((second && best.cp - second.cp >= 120) || (sharp && best.cp >= 80))) return { ...base, kind: 'tot', weight: 1 };
    return null;
  }

  /** Ai đang hơn, nói bằng lời (cho AI biết bối cảnh). */
  standing(names) {
    const v = this.evalW;
    if (Math.abs(v) < 80) return 'thế cờ đang cân bằng';
    const who = v > 0 ? names.X : names.O;
    if (Math.abs(v) >= 900) return `${who} gần như đã thắng`;
    if (Math.abs(v) >= 300) return `${who} đang ưu thế rõ`;
    return `${who} nhỉnh hơn một chút`;
  }
}

module.exports = { BanCo, sayMove };
