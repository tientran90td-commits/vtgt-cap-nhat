/*
 * HOẠT ẢNH BÀN CỜ CHÍNH: THU LẠI khi hết ván, MỞ RA khi sang ván mới (cho màn hình đỡ tĩnh).
 *  - Thu: ngay trước khi hết thời gian hiện kết quả, bàn cờ xoay nhẹ, co nhỏ dần rồi mờ đi.
 *  - Mở: ngay sau khi thu (sang bước chọn người / xác nhận / tung xu) và lúc ván bắt đầu, bàn cờ bung ra từ giữa, nảy nhẹ rồi vào chỗ.
 * Chỉ làm việc trên khung #boardBox bằng Web Animations API; không đụng vào cách vẽ bàn (board.js) hay luật chơi.
 * Tắt bằng ô "Bàn cờ thu / mở khi hết ván và bắt đầu ván" (settings.boardAnim). Muốn đổi thời gian / kiểu: sửa mục CLOSE / OPEN bên dưới.
 */

const CLOSE = { ms: 650, leadMs: 750, scale: 0.06, rotate: 14 }; // leadMs: bắt đầu thu khi còn chừng này ms nữa là hết ván
const OPEN = { ms: 900, from: 0.06, over: 1.045, rotate: -14 };

export class BoardAnim {
  constructor(box) {
    this.box = box;
    this.prevEff = null;
    this.prevGame = null;
    this.closing = false; // đã thu lại, đang chờ sang bước kế
    this.anim = null;
    this.reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  stop() {
    if (this.anim) {
      try { this.anim.cancel(); } catch (e) { /* bỏ qua */ }
      this.anim = null;
    }
  }

  close() {
    this.stop();
    this.closing = true;
    const a = this.box.animate(
      [
        { transform: 'scale(1) rotate(0deg)', opacity: 1, offset: 0 },
        { transform: 'scale(' + CLOSE.scale + ') rotate(' + CLOSE.rotate + 'deg)', opacity: 0, offset: 1 },
      ],
      { duration: CLOSE.ms, easing: 'cubic-bezier(0.55, 0, 0.9, 0.4)', fill: 'forwards' }
    );
    this.anim = a;
  }

  open() {
    this.stop();
    this.closing = false;
    const a = this.box.animate(
      [
        { transform: 'scale(' + OPEN.from + ') rotate(' + OPEN.rotate + 'deg)', opacity: 0, offset: 0 },
        { transform: 'scale(' + OPEN.over + ') rotate(2deg)', opacity: 1, offset: 0.62 },
        { transform: 'scale(1) rotate(0deg)', opacity: 1, offset: 1 },
      ],
      { duration: OPEN.ms, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' }
    );
    this.anim = a;
  }

  /** Gọi mỗi khung hình. eff = bước hiệu lực (lobby/confirm/coin/playing/finished); msLeft = ms còn lại của bước hiện tại. */
  tick(on, eff, gameNo, msLeft) {
    if (!on || this.reduce) {
      if (this.anim || this.closing) { this.stop(); this.closing = false; }
      this.prevEff = eff;
      this.prevGame = gameNo;
      return;
    }
    const first = this.prevEff === null; // vừa mở trang giữa chừng: đừng diễn
    if (!first) {
      const gameChanged = gameNo !== this.prevGame;
      if (this.closing) {
        // đã thu lại: sang bước kế (hoặc ván mới) thì mở ra ngay, không để bàn cờ biến mất
        if (eff !== 'finished' || gameChanged) this.open();
      } else if (eff === 'playing' && (this.prevEff !== 'playing' || gameChanged)) {
        this.open(); // ván bắt đầu: bàn cờ trống bung ra
      } else if (eff === 'finished' && Number.isFinite(msLeft) && msLeft > 0 && msLeft <= CLOSE.leadMs) {
        this.close(); // sắp hết thời gian hiện kết quả
      }
    }
    this.prevEff = eff;
    this.prevGame = gameNo;
  }
}
