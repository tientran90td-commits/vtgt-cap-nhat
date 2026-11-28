/*
 * HOA ANH ĐÀO / LÁ THU BAY QUA BÀN CỜ CHÍNH (2D) cho bàn cờ đỡ tĩnh.
 * Gió thổi chéo từ góc trên-trái xuống dưới-phải, thỉnh thoảng có đợt gió mạnh; mỗi cánh hoa / chiếc lá xoay, lật, chao nghiêng.
 * Mỗi ván đổi một kiểu (không lặp kiểu vừa rồi): hoa anh đào, lá phong đỏ, lá thu (phong + bạch quả + sồi), bạch quả vàng.
 * Vẽ mờ nhẹ, nhỏ, nằm dưới bàn tay và vạch thắng nên không che nước cờ. Tắt bằng ô "Hoa / lá bay trên bàn cờ".
 * Muốn thêm kiểu mới: thêm 1 mục vào KINDS (và 1 hàm vẽ nếu cần dáng mới).
 */

const TAU = Math.PI * 2;

// ---- các dáng (vẽ ở toạ độ chuẩn, bán kính ~1, gốc ở giữa)
function pathPetal(g) {
  g.beginPath();
  g.moveTo(0, 1);
  g.bezierCurveTo(1.05, 0.55, 0.95, -0.7, 0.18, -1);
  g.lineTo(0, -0.74);
  g.lineTo(-0.18, -1);
  g.bezierCurveTo(-0.95, -0.7, -1.05, 0.55, 0, 1);
  g.closePath();
}
function pathMaple(g) {
  const pts = [[0, -1], [0.22, -0.55], [0.62, -0.78], [0.5, -0.3], [0.98, -0.18], [0.6, 0.12], [0.72, 0.42], [0.22, 0.3], [0.1, 0.62], [-0.1, 0.62], [-0.22, 0.3], [-0.72, 0.42], [-0.6, 0.12], [-0.98, -0.18], [-0.5, -0.3], [-0.62, -0.78], [-0.22, -0.55]];
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
}
function pathGinkgo(g) {
  g.beginPath();
  g.moveTo(0, 0.9);
  g.lineTo(-0.95, -0.55);
  g.quadraticCurveTo(-0.55, -1.05, -0.1, -0.7);
  g.lineTo(0, -0.55);
  g.lineTo(0.1, -0.7);
  g.quadraticCurveTo(0.55, -1.05, 0.95, -0.55);
  g.closePath();
}
function pathOak(g) {
  g.beginPath();
  g.moveTo(0, -1);
  g.bezierCurveTo(0.9, -0.5, 0.8, 0.5, 0, 1);
  g.bezierCurveTo(-0.8, 0.5, -0.9, -0.5, 0, -1);
  g.closePath();
}
const SHAPES = { petal: pathPetal, maple: pathMaple, ginkgo: pathGinkgo, oak: pathOak };

// ---- các kiểu (mỗi variant: dáng + màu chính + màu mép/gân)
const KINDS = {
  sakura: { n: 30, size: 0.5, variants: [['petal', '#ffd0dd', '#ff9fbc'], ['petal', '#ffe0e8', '#ffb3c9'], ['petal', '#ffc2d3', '#f58aae']], rib: false },
  maple: { n: 24, size: 0.62, variants: [['maple', '#e0401f', '#8f1d10'], ['maple', '#f26a1b', '#a8420c'], ['maple', '#c8301c', '#7a160c']], rib: true },
  autumn: { n: 26, size: 0.6, variants: [['maple', '#e8541d', '#9a2d0e'], ['ginkgo', '#f4d445', '#b8921a'], ['oak', '#b9722a', '#6f4018'], ['maple', '#f0a21f', '#a96a0c'], ['oak', '#d6a335', '#8a6218']], rib: true },
  ginkgo: { n: 26, size: 0.6, variants: [['ginkgo', '#f7dc4e', '#c29a1a'], ['ginkgo', '#ffe97a', '#d2a820'], ['ginkgo', '#eccb3a', '#b98a12']], rib: true },
};
export const DRIFT_KINDS = Object.keys(KINDS);

function makeSprite(shape, fill, edge, rib, px) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d');
  g.translate(px / 2, px / 2);
  g.scale(px * 0.44, px * 0.44);
  const gr = g.createRadialGradient(0, 0.1, 0.05, 0, 0, 1.05);
  gr.addColorStop(0, fill);
  gr.addColorStop(1, edge);
  g.fillStyle = gr;
  SHAPES[shape](g);
  g.fill();
  g.lineWidth = 0.05;
  g.strokeStyle = edge;
  g.stroke();
  if (rib) {
    g.beginPath();
    g.moveTo(0, shape === 'oak' ? -0.9 : -0.2);
    g.lineTo(0, 1.05);
    g.lineWidth = 0.06;
    g.strokeStyle = 'rgba(70,30,10,0.55)';
    g.stroke();
  }
  return c;
}

export class BoardDrift {
  constructor() {
    this.kind = 'sakura';
    this.sprites = [];
    this.parts = [];
    this.last = null;
    this.gust = 0; // 0..1 đợt gió mạnh
    this.gustT = 3 + Math.random() * 4;
    this.gameKey = null;
    this.size = 0;
  }

  /** Sang ván mới thì đổi kiểu (không lặp kiểu vừa rồi). */
  setGame(key) {
    if (key === this.gameKey) return;
    this.gameKey = key;
    const names = DRIFT_KINDS.filter((k) => k !== this.kind);
    this.setKind(names[Math.floor(Math.random() * names.length)]);
  }

  setKind(name) {
    const k = KINDS[name] || KINDS.sakura;
    this.kind = name;
    this.sprites = k.variants.map(([shape, fill, edge]) => makeSprite(shape, fill, edge, k.rib, 64));
    this.parts = [];
    this.size = 0; // dựng lại hạt ở khung kế (theo kích thước bàn)
  }

  spawn(p, px, anywhere) {
    const k = KINDS[this.kind];
    p.v = Math.floor(Math.random() * this.sprites.length);
    p.s = px * 0.022 * k.size * (0.6 + Math.random() * 0.9) * 2.2; // bán kính (px)
    if (anywhere) {
      p.x = Math.random() * px * 1.2 - px * 0.1;
      p.y = Math.random() * px * 1.2 - px * 0.1;
    } else if (Math.random() < 0.55) {
      p.x = -p.s * 2; // vào từ mép trái
      p.y = Math.random() * px * 0.9 - px * 0.05;
    } else {
      p.x = Math.random() * px * 0.9 - px * 0.05; // vào từ mép trên
      p.y = -p.s * 2;
    }
    const sp = px * (0.05 + Math.random() * 0.08); // tốc độ gió ngang (px/giây)
    p.vx = sp;
    p.vy = px * (0.035 + Math.random() * 0.06); // rơi chầm chậm
    p.rot = Math.random() * TAU;
    p.vr = (Math.random() - 0.5) * 2.2;
    p.ph = Math.random() * TAU; // pha lắc / lật
    p.fr = 0.8 + Math.random() * 1.4; // tần số lắc
    p.a = 0.55 + Math.random() * 0.35;
  }

  /** Vẽ lên ctx của bàn cờ (kích thước px x px). t: giây. */
  draw(ctx, px, t) {
    const k = KINDS[this.kind];
    if (!this.sprites.length) this.setKind(this.kind);
    if (this.size !== px) {
      this.size = px;
      this.parts = Array.from({ length: k.n }, () => {
        const p = {};
        this.spawn(p, px, true);
        return p;
      });
    }
    const dt = this.last === null ? 0 : Math.min(0.1, Math.max(0, t - this.last));
    this.last = t;
    // gió: thỉnh thoảng có đợt mạnh lên rồi dịu xuống
    this.gustT -= dt;
    if (this.gustT <= 0) {
      this.gust = 1;
      this.gustT = 5 + Math.random() * 7;
    }
    this.gust = Math.max(0, this.gust - dt * 0.28);
    const wind = 1 + this.gust * 2.4;
    for (const p of this.parts) {
      p.ph += dt * p.fr;
      p.x += (p.vx * wind + Math.sin(p.ph) * px * 0.025) * dt;
      p.y += (p.vy * (0.8 + this.gust * 0.5) + Math.cos(p.ph * 0.8) * px * 0.02) * dt;
      p.rot += p.vr * dt * (1 + this.gust);
      if (p.x > px + p.s * 2 || p.y > px + p.s * 2) this.spawn(p, px, false);
    }
    for (const p of this.parts) {
      const flip = 0.35 + 0.65 * Math.abs(Math.cos(p.ph * 1.3)); // lật mặt lá
      ctx.save();
      ctx.globalAlpha = p.a;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(1, flip);
      ctx.drawImage(this.sprites[p.v], -p.s, -p.s, p.s * 2, p.s * 2);
      ctx.restore();
    }
  }
}
