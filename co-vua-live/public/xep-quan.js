/*
 * HIỆU ỨNG XẾP QUÂN NHANH lúc bắt đầu ván (module riêng, board.js chỉ hỏi vị trí từng quân).
 *  - Quân trắng bay từ dưới lên, quân đen bay từ trên xuống, xếp lần lượt từng cột rất nhanh (~1 giây).
 *  - Quân chạm ô thì nảy nhẹ + vòng sáng nhỏ.
 * Muốn chỉnh: DUR = thời gian bay 1 quân, GAP = khoảng cách giữa 2 quân liền nhau, FROM = bay từ xa bao nhiêu ô.
 */
import { sqXY } from './chessmodel.js';

const DUR = 0.55;
const GAP = 0.13; // 16 lượt x GAP + DUR ≈ 2,5 giây cho cả bàn
const FROM = 2.6;
const RING = 0.28; // thời gian vòng sáng khi quân chạm ô

function easeOutBack(x) {
  const c1 = 1.5;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

export class XepQuan {
  constructor() {
    this.t0 = -1e9;
    this.on = true;
  }

  /** Bắt đầu xếp quân (t = thời gian vẽ hiện tại, giây). */
  start(t) {
    this.t0 = t;
  }

  /** Đang trong lúc xếp quân? */
  running(t) {
    return this.on && t - this.t0 < 16 * GAP + DUR + RING;
  }

  /** Thứ tự xuất hiện: hàng sau trước, hàng tốt sau; trắng và đen cùng lúc, từng cột a -> h. */
  order(sq, p) {
    const { x } = sqXY(sq);
    return (p.t === 'p' ? 8 : 0) + x;
  }

  /**
   * Vị trí vẽ 1 quân trong lúc xếp: { show, dy (theo ô), scale, alpha, ring (0..1 hoặc -1) }.
   * dy > 0: đang ở thấp hơn ô thật (quân trắng bay lên), dy < 0: cao hơn (quân đen bay xuống).
   */
  pose(sq, p, t) {
    const k = (t - this.t0 - this.order(sq, p) * GAP) / DUR;
    if (k <= 0) return { show: false };
    const dir = p.c === 'w' ? 1 : -1;
    if (k >= 1) {
      const r = (t - this.t0 - this.order(sq, p) * GAP - DUR) / RING;
      return { show: true, dy: 0, scale: 1, alpha: 1, ring: r < 1 ? r : -1 };
    }
    const e = easeOutBack(k);
    return { show: true, dy: dir * FROM * (1 - e), scale: 0.55 + 0.45 * Math.min(1.08, e), alpha: Math.min(1, k * 2.5), ring: -1 };
  }
}
