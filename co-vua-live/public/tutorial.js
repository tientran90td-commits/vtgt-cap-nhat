/*
 * ĐOẠN HƯỚNG DẪN NGẮN MỖI VÁN (~11 giây): hiện ở khung cảnh 3D lúc tung đồng xu / đầu ván.
 * Giống một clip nhỏ: 1 bình luận được gõ ra từng chữ ("53 37"), bàn cờ mini sáng ô đi -> ô đến, quân trượt sang ô mới.
 * Bật "Số ô": chỉ hướng dẫn bằng SỐ ("53 37", đi mã "63 46", mẹo "@@53 37"). Tắt "Số ô": dùng tên ô ("e2 e4", "mã f3").
 * Mỗi cảnh có LỜI ĐỌC (say) đọc bằng giọng điều phối viên đúng lúc cảnh bắt đầu.
 * Chỉ VẼ, không đụng luật chơi. Tắt/bật: ô "Đoạn hướng dẫn cách đi quân mỗi ván" (setting tutorialOn).
 * Muốn đổi nội dung: sửa mảng SCENES bên dưới.
 */
import { drawPiece } from './chesspiece2d.js';

const FILES = 'abcdefgh';
const num = (sq) => (8 - Number(sq[1])) * 8 + FILES.indexOf(sq[0]) + 1;
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// mỗi cảnh: tiêu đề, chữ gõ trong bình luận, nước đi minh họa, thời lượng (giây), lời đọc
function scenes(numbers) {
  if (numbers) {
    return [
      { title: 'Gõ SỐ ô có quân, rồi SỐ ô muốn đến', text: '53 37', mv: ['e2', 'e4', 'p'], dur: 7.2, nums: true, delay: 3.4,
        say: 'Cách đi quân: tới lượt, bạn bình luận số của ô có quân, rồi số của ô muốn đến. Ví dụ, năm mươi ba, ba mươi bảy.' },
      { title: 'Đi mã cũng vậy', text: '63 46', mv: ['g1', 'f3', 'n'], dur: 4, nums: true,
        say: 'Đi mã cũng vậy: sáu mươi ba, bốn mươi sáu.' },
      { title: 'Không bình luận / không đi quân được? Thêm @ ở trước', text: '@@53 37', mv: ['e2', 'e4', 'p'], dur: 8, nums: true, delay: 3.6,
        say: 'Nếu bình luận không hiện, hoặc không đi quân được, hãy thêm dấu a còng ở phía trước. Ví dụ, a còng a còng, năm mươi ba, ba mươi bảy.' },
    ];
  }
  return [
    { title: 'Gõ tên ô đi rồi ô đến', text: 'e2 e4', mv: ['e2', 'e4', 'p'], dur: 6, delay: 2.8,
      say: 'Cách đi quân: tới lượt, bạn bình luận tên ô có quân, rồi tên ô muốn đến. Ví dụ, e hai, e bốn.' },
    { title: 'Hoặc gõ tên quân + ô đến', text: 'mã f3', mv: ['g1', 'f3', 'n'], dur: 3.8, say: 'Hoặc gõ tên quân và ô đến, ví dụ mã f ba.' },
    { title: 'Không bình luận / không đi quân được? Thêm @ ở trước', text: '@@e2 e4', mv: ['e2', 'e4', 'p'], dur: 8, delay: 3.6,
      say: 'Nếu bình luận không hiện, hoặc không đi quân được, hãy thêm dấu a còng ở phía trước. Ví dụ, a còng a còng, e hai, e bốn.' },
  ];
}

// bàn cờ mini: chỉ 4 hàng dưới (hàng 1-4) cho to, rõ
const ROWS = [4, 3, 2, 1];
const START = { a1: 'r', b1: 'n', c1: 'b', d1: 'q', e1: 'k', f1: 'b', g1: 'n', h1: 'r' };
for (const f of FILES) START[f + '2'] = 'p';

export class Tutorial {
  /** say(text): hàm đọc lời hướng dẫn (live.js nối vào giọng đọc). */
  constructor(host, say = null) {
    this.say = say;
    this.spokeIdx = -1;
    this.el = document.createElement('div');
    this.el.id = 'tutorial';
    this.el.className = 'hidden';
    this.el.innerHTML = '<header>📺 CÁCH ĐI QUÂN</header><div class="tt"></div><canvas></canvas><div class="cm"><img alt=""><span class="nm">Bạn</span><span class="tx"></span><i class="caret"></i></div><div class="dots"></div>';
    host.appendChild(this.el);
    this.cv = this.el.querySelector('canvas');
    this.g = this.cv.getContext('2d');
    this.shownGame = null;
    this.t0 = 0;
    this.list = [];
    this.total = 0;
    this.on = false;
  }

  /** Gọi mỗi khung hình. enabled: công tắc; s: trạng thái game; numbers: game đang bật "Số ô". */
  tick(enabled, s, numbers, now = performance.now() / 1000) {
    if (!enabled || !s) return this.hide();
    const start = (s.phase === 'coin' || (s.phase === 'playing' && (s.moves || []).length === 0)) && this.shownGame !== s.gameNo;
    if (start) {
      this.shownGame = s.gameNo;
      this.list = scenes(numbers);
      this.total = this.list.reduce((a, c) => a + c.dur, 0);
      this.t0 = now;
      this.on = true;
      this.spokeIdx = -1;
      this.el.classList.remove('hidden');
      this.el.querySelector('.dots').innerHTML = this.list.map(() => '<b></b>').join('');
    }
    if (!this.on) return;
    const t = now - this.t0;
    // hết giờ, hoặc ván đã đi được vài nước / sang bước khác thì tắt
    if (t > this.total || (s.moves || []).length >= 2 || !['coin', 'playing'].includes(s.phase)) return this.hide();
    let acc = 0;
    let i = 0;
    while (i < this.list.length - 1 && t > acc + this.list[i].dur) acc += this.list[i++].dur;
    if (i !== this.spokeIdx) {
      this.spokeIdx = i;
      if (this.say && this.list[i].say) this.say(this.list[i].say);
    }
    this.draw(this.list[i], i, t - acc);
    this.el.style.opacity = String(Math.min(1, t * 3, (this.total - t) * 3));
  }

  hide() {
    if (!this.on && this.el.classList.contains('hidden')) return;
    this.on = false;
    this.el.classList.add('hidden');
  }

  draw(sc, idx, t0) {
    const t = t0 - (sc.delay || 0); // delay: chờ giọng đọc nói tới "ví dụ" rồi mới gõ
    const el = this.el;
    el.querySelector('.tt').textContent = sc.title;
    // gõ bình luận từng chữ
    const typeEnd = 0.25 + sc.text.length * 0.09;
    const n = Math.max(0, Math.min(sc.text.length, Math.floor((t - 0.25) / 0.09) + 1));
    el.querySelector('.tx').textContent = t < 0.25 ? '' : sc.text.slice(0, n);
    el.querySelector('.cm').classList.toggle('sent', t > typeEnd + 0.15);
    el.querySelectorAll('.dots b').forEach((b, k) => b.classList.toggle('on', k === idx));

    // bàn cờ mini
    const cv = this.cv;
    const css = cv.clientWidth || 300;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(css * dpr);
    const H = Math.round(W / 2);
    if (cv.width !== W) { cv.width = W; cv.height = H; }
    const g = this.g;
    const cell = W / 8;
    const [from, to, piece] = sc.mv;
    const hiFrom = t > typeEnd + 0.1;
    const moveT = ease((t - typeEnd - 0.55) / 0.6);
    const sqXY = (sq) => ({ x: FILES.indexOf(sq[0]) * cell, y: ROWS.indexOf(Number(sq[1])) * cell });
    for (const r of ROWS) {
      for (let f = 0; f < 8; f++) {
        const sq = FILES[f] + r;
        const { x, y } = sqXY(sq);
        const dark = (f + r) % 2 === 1;
        g.fillStyle = dark ? '#a8794f' : '#ecd7ae';
        if (hiFrom && sq === from) g.fillStyle = '#f2d24a';
        if (moveT > 0 && sq === to) g.fillStyle = dark ? '#8fc46a' : '#b8e08f';
        g.fillRect(x, y, cell + 0.5, cell + 0.5);
        g.font = `800 ${Math.round(cell * (sc.nums ? 0.27 : 0.22))}px system-ui, sans-serif`;
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.fillStyle = dark ? '#fff4d6' : '#6b3a14';
        g.fillText(sc.nums ? String(num(sq)) : sq, x + cell * 0.05, y + cell * 0.04);
      }
    }
    // khoanh ô đi + ô đến cho rõ
    const ring = (sq, color, a) => {
      const { x, y } = sqXY(sq);
      g.save();
      g.globalAlpha = a;
      g.strokeStyle = color;
      g.lineWidth = cell * 0.08;
      g.strokeRect(x + cell * 0.05, y + cell * 0.05, cell * 0.9, cell * 0.9);
      g.restore();
    };
    const pulse = 0.6 + 0.4 * Math.sin(t * 9);
    if (hiFrom) ring(from, '#ff4d4d', pulse);
    if (t > typeEnd + 0.3) ring(to, '#1e9cff', moveT > 0 ? 1 : pulse);
    // quân cờ
    for (const [sq, p] of Object.entries(START)) {
      if (!ROWS.includes(Number(sq[1])) || sq === from) continue;
      const { x, y } = sqXY(sq);
      drawPiece(g, p, 'w', x + cell / 2, y + cell * 0.55, cell * 0.9);
    }
    const a = sqXY(from);
    const b = sqXY(to);
    const lift = Math.sin(Math.PI * moveT) * cell * 0.25;
    drawPiece(g, piece, 'w', a.x + (b.x - a.x) * moveT + cell / 2, a.y + (b.y - a.y) * moveT + cell * 0.55 - lift, cell * (0.9 + lift / cell * 0.4));
    // dấu ✓ khi xong
    if (moveT >= 1) {
      g.save();
      g.globalAlpha = Math.min(1, (t - typeEnd - 1.2) * 4);
      g.fillStyle = '#2ecc71';
      g.beginPath();
      g.arc(b.x + cell * 0.82, b.y + cell * 0.2, cell * 0.17, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#fff';
      g.lineWidth = cell * 0.05;
      g.beginPath();
      g.moveTo(b.x + cell * 0.74, b.y + cell * 0.2);
      g.lineTo(b.x + cell * 0.8, b.y + cell * 0.27);
      g.lineTo(b.x + cell * 0.91, b.y + cell * 0.13);
      g.stroke();
      g.restore();
    }
  }
}
