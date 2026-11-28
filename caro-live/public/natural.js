/**
 * CHUYỂN ĐỘNG TỰ NHIÊN cho nhân vật: thở, đầu lắc nhẹ không đều, thỉnh thoảng liếc sang bên, chớp mắt đôi,
 * tay hơi nhúc nhích khi chờ. Mỗi nhân vật có "tính cách" riêng (nhanh/chậm, nhiều/ít cử động, hay nghiêng đầu).
 * Chỉ CỘNG thêm số rất nhỏ vào mục tiêu đầu / thân / tay do character.js đã tính; tắt cùng ô "Đa dạng hoạt ảnh".
 */
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

export class NaturalMotion {
  constructor() {
    this.setPersonality('');
    this.glance = { y: 0, x: 0, goalY: 0, goalX: 0, t: 2 + Math.random() * 3, hold: 0 };
    this.out = { hx: 0, hy: 0, hz: 0, lean: 0, hand: [0, 0, 0], hand2: [0, 0, 0] };
  }

  /** key: tên file model, để cùng một nhân vật luôn có cùng tính cách. */
  setPersonality(key) {
    const r = (n) => hash(key + ':' + n);
    this.speed = 0.8 + r(1) * 0.45; // nhịp thở / lắc đầu
    this.amp = 0.7 + r(2) * 0.7; // biên độ cử động
    this.tilt = (r(3) - 0.5) * 0.09; // thói quen nghiêng đầu
    this.glanceEvery = 2.5 + r(4) * 4; // hay liếc hay không
    this.doubleBlink = 0.1 + r(5) * 0.25;
    this.seed = r(6) * 100;
  }

  /** calm: 1 = đang chờ (cử động đầy đủ), nhỏ hơn = đang suy nghĩ / đặt quân (chỉ chút ít). */
  step(dt, time, calm = 1) {
    const t = time * this.speed + this.seed;
    const a = this.amp * calm;
    const g = this.glance;
    g.t -= dt;
    if (g.t <= 0) {
      if (g.hold > 0 || Math.abs(g.goalY) < 0.01) {
        // liếc sang một bên hoặc nhìn xuống bàn rồi quay lại
        g.goalY = (Math.random() - 0.5) * 0.7;
        g.goalX = (Math.random() - 0.4) * 0.14;
        g.hold = 0;
        g.t = 0.7 + Math.random() * 1.3;
      } else {
        g.goalY = 0;
        g.goalX = 0;
        g.t = this.glanceEvery * (0.6 + Math.random() * 0.8);
        g.hold = 1;
      }
    }
    const k = 1 - Math.exp(-3.2 * dt);
    g.y += (g.goalY - g.y) * k;
    g.x += (g.goalX - g.x) * k;
    const o = this.out;
    // thở: chậm, ngực phập phồng nhẹ
    const breath = Math.sin(t * 1.55);
    o.lean = breath * 0.011 * a;
    // đầu lắc không đều (tổng vài sóng lệch nhịp) + liếc + thói quen nghiêng
    o.hy = (Math.sin(t * 0.63) * 0.05 + Math.sin(t * 1.37 + 1.3) * 0.022) * a + g.y * calm;
    o.hx = (Math.sin(t * 0.81 + 0.6) * 0.03 + Math.sin(t * 1.9) * 0.012) * a + g.x * calm + breath * 0.008 * a;
    o.hz = (Math.sin(t * 0.47 + 2.1) * 0.03 + this.tilt) * a;
    // tay nhúc nhích rất nhẹ (chỉ khi chờ)
    const h = calm > 0.9 ? 0.012 * this.amp : 0;
    o.hand[0] = Math.sin(t * 1.1) * h;
    o.hand[1] = Math.sin(t * 0.9 + 1) * h * 0.6 + breath * h * 0.5;
    o.hand[2] = Math.sin(t * 0.7 + 2) * h;
    o.hand2[0] = Math.sin(t * 0.95 + 3) * h;
    o.hand2[1] = Math.sin(t * 1.2 + 4) * h * 0.6 + breath * h * 0.5;
    o.hand2[2] = Math.sin(t * 0.8 + 5) * h;
    return o;
  }

  /** Thời gian tới lần chớp mắt kế; đôi khi chớp 2 lần liên tiếp. */
  nextBlink() {
    if (Math.random() < this.doubleBlink) return 0.16;
    return 2 + Math.random() * 3.5;
  }
}
