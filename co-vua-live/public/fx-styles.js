/*
 * CÁC KIỂU ĂN MỪNG CHIẾN THẮNG (màn hình 2D): pháo hoa, mưa hoa anh đào, mưa xu vàng, mưa sao, dải ruy băng.
 * Fx.fireworks() chọn ngẫu nhiên một kiểu, khác kiểu ván trước. Muốn thêm kiểu: thêm 1 mục vào STYLES.
 */
export const WIN_STYLES = ['fireworks', 'sakura', 'coins', 'stars', 'ribbons'];
let last = '';

export function pickWinStyle() {
  const names = WIN_STYLES.filter((n) => n !== last);
  last = names[Math.floor(Math.random() * names.length)];
  return last;
}

function star(c, r, pts = 5) {
  c.beginPath();
  for (let i = 0; i < pts * 2; i++) {
    const a = (i * Math.PI) / pts - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  c.closePath();
  c.fill();
}

const DRAW = {
  petal(c, p, k) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    c.scale(1, 0.55 + 0.45 * Math.abs(Math.cos(p.rot * 1.7)));
    c.fillStyle = `hsl(${p.hue},85%,${78 - 8 * Math.abs(Math.sin(p.rot))}%)`;
    c.beginPath();
    c.ellipse(0, 0, p.size * k * 0.5, p.size * k * 1.0, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  },
  coin(c, p, k) {
    c.save();
    c.translate(p.x, p.y);
    const w = Math.abs(Math.cos(p.rot)) * p.size * k * 0.9 + 1;
    c.fillStyle = '#ffd54a';
    c.beginPath();
    c.ellipse(0, 0, w, p.size * k * 0.9, 0, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#c98a00';
    c.lineWidth = Math.max(1, k);
    c.stroke();
    c.fillStyle = 'rgba(255,255,255,0.55)';
    c.beginPath();
    c.ellipse(-w * 0.25, -p.size * k * 0.25, w * 0.25, p.size * k * 0.3, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  },
  star(c, p, k) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    c.fillStyle = `hsl(${p.hue},100%,70%)`;
    star(c, p.size * k * 1.1);
    c.restore();
  },
  ribbon(c, p, k) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot * 0.4);
    c.strokeStyle = `hsl(${p.hue},90%,60%)`;
    c.lineWidth = Math.max(2, 3 * k);
    c.lineCap = 'round';
    c.beginPath();
    const L = p.size * k * 5;
    for (let i = 0; i <= 8; i++) {
      const u = i / 8;
      const y = u * L;
      const x = Math.sin(u * 5 + p.rot * 2) * p.size * k * 0.9;
      if (i) c.lineTo(x, y);
      else c.moveTo(x, y);
    }
    c.stroke();
    c.restore();
  },
};

const MAKE = {
  sakura: (W) => ({ x: Math.random() * W, y: -12, vx: (Math.random() - 0.3) * 1.4, vy: 1.2 + Math.random() * 1.8, g: 0.004, hue: 335 + Math.random() * 20, size: 7 + Math.random() * 6, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.12, decay: 0.0028, life: 1, draw: DRAW.petal }),
  coins: (W) => ({ x: Math.random() * W, y: -12, vx: (Math.random() - 0.5) * 1.2, vy: 2.5 + Math.random() * 2.5, g: 0.03, hue: 45, size: 8 + Math.random() * 5, rot: Math.random() * 6, vr: 0.12 + Math.random() * 0.2, decay: 0.0032, life: 1, draw: DRAW.coin }),
  stars: (W) => ({ x: Math.random() * W, y: -12, vx: (Math.random() - 0.5) * 1.6, vy: 2 + Math.random() * 3, g: 0.015, hue: 40 + Math.random() * 40, size: 7 + Math.random() * 7, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.18, decay: 0.0034, life: 1, draw: DRAW.star }),
  ribbons: (W) => ({ x: Math.random() * W, y: -40, vx: (Math.random() - 0.5) * 1.2, vy: 2 + Math.random() * 2.4, g: 0.01, hue: Math.random() * 360, size: 6 + Math.random() * 5, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.1, decay: 0.0034, life: 1, draw: DRAW.ribbon }),
};

/** Chạy kiểu ăn mừng `style` (khác 'fireworks') trên đối tượng Fx trong ms mili giây. */
export function runWinStyle(fx, style, ms = 6000) {
  const make = MAKE[style];
  if (!make) return false;
  fx.stopBursts();
  fx.resize();
  const W = fx.cv.width;
  const waves = Math.floor(ms / 260);
  for (let i = 0; i < waves; i++) {
    fx.burstTimers.push(
      setTimeout(() => {
        for (let k = 0; k < 7; k++) fx.parts.push(make(W));
        fx.start();
      }, i * 260 + Math.random() * 120)
    );
  }
  fx.burst(); // một quả pháo hoa mở màn cho có không khí
  fx.start();
  return true;
}
