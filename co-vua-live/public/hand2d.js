/*
 * BÀN TAY TRÊN BÀN CỜ 2D (CỜ VUA): khi nhân vật đi quân, một bàn tay hoạt hình thò vào bàn cờ chính,
 * 2 ngón (cái + trỏ) KẸP quân ở ô đi, nhấc lên mang sang ô đến, đặt xuống, nhả ngón, rồi rút tay về.
 * Bám đúng các giai đoạn đi quân của nhân vật 3D (character.js: idea -> lift -> down -> hold -> return).
 * Chép từ game Caro LIVE (hand2d.js) rồi sửa cho cờ vua. Chỉ VẼ, không đụng luật. Tắt/bật bằng setting "handOn".
 */

const DUR = { idea: 0.38, lift: 0.5, down: 0.26, hold: 0.22, return: 0.65 }; // khớp character.js
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const lerp = (a, b, k) => a + (b - a) * k;

const HAND_K = 1.05; // bàn tay to gấp bấy nhiêu lần 1 ô cờ (nhỏ, vừa với quân cờ)
const SLEEVE = { X: '#d8d2c2', O: '#2b2b38' }; // tay áo theo màu quân: trắng ngà / đen
const CUFF = { X: '#9c8f72', O: '#5a5a74' }; // viền cổ tay áo

/**
 * Tư thế tay: pos 0 = ngoài bàn, 1 = ô đi, 2 = ô đến. h = độ nhấc cao, open = độ mở ngón, holding = đang kẹp quân.
 *  idea: thò tay tới ô đi, ngón mở ra   lift: kẹp quân, nhấc lên, mang sang ô đến   down: hạ xuống
 *  hold: nhả ngón                      return: rút tay về
 */
export function handPose(phase, t) {
  const p = clamp01(t / (DUR[phase] || 0.3));
  switch (phase) {
    case 'idea':
      return { pos: lerp(0.15, 1, ease(p)), h: lerp(0.8, 0.1, ease(p)), open: lerp(0.4, 0.9, ease(p)), holding: false, alpha: ease(p * 1.8) };
    case 'lift':
      return { pos: lerp(1, 1.92, ease((p - 0.15) / 0.85)), h: p < 0.15 ? 0.1 : lerp(0.1, 0.55, ease((p - 0.15) / 0.5)), open: p < 0.15 ? lerp(0.9, 0, p / 0.15) : 0, holding: p >= 0.08, alpha: 1 };
    case 'down':
      return { pos: lerp(1.92, 2, ease(p)), h: lerp(0.55, 0, ease(p)), open: 0, holding: true, alpha: 1 };
    case 'hold':
      return { pos: 2, h: 0, open: ease(p * 1.4), holding: false, alpha: 1 };
    default: // return
      return { pos: 2, back: ease(p), h: lerp(0, 1, ease(p)), open: lerp(1, 0.4, ease(p)), holding: false, alpha: 1 - ease((p - 0.35) / 0.65) };
  }
}

/** Ô đi đang bị tay nhấc quân lên (bàn cờ không vẽ quân ở ô đó nữa). */
export function handLifting(hand) {
  return !!hand && (hand.phase === 'down' || (hand.phase === 'lift' && hand.t >= 0.04));
}

// màu da (sáng ở giữa, tối dần ra mép để trông tròn khối)
const SKIN_HI = '#ffe3d0';
const SKIN_MID = '#f4c3a6';
const SKIN_LO = '#d99474';
const LINE = 'rgba(140,80,58,0.55)';

/** Điểm lệch sang 2 bên của đường gấp khúc (tạo viền ngón tay có bề rộng thu nhỏ dần). */
function outlinePts(pts, w0, w1) {
  const L = [], R = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    const w = lerp(w0, w1, i / (n - 1)) / 2;
    L.push([pts[i][0] - dy * w, pts[i][1] + dx * w]);
    R.push([pts[i][0] + dy * w, pts[i][1] - dx * w]);
  }
  return { L, R };
}

/**
 * Ngón tay / thân tay là MỘT KHỐI LIỀN: viền cong mượt, đầu ngón tròn, tô dải sáng ở giữa - tối 2 mép.
 * pts: các khớp từ gốc tới đầu ngón. w0 / w1: bề rộng ở gốc / đầu.
 */
function finger(ctx, pts, w0, w1, opt = {}) {
  const { L, R } = outlinePts(pts, w0, w1);
  const n = pts.length;
  const tip = pts[n - 1], prev = pts[n - 2];
  const ang = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]);
  ctx.beginPath();
  ctx.moveTo(L[0][0], L[0][1]);
  for (let i = 1; i < n; i++) {
    const m = [(L[i - 1][0] + L[i][0]) / 2, (L[i - 1][1] + L[i][1]) / 2];
    ctx.quadraticCurveTo(L[i - 1][0], L[i - 1][1], m[0], m[1]);
  }
  ctx.lineTo(L[n - 1][0], L[n - 1][1]);
  ctx.arc(tip[0], tip[1], w1 / 2, ang + Math.PI / 2, ang - Math.PI / 2, true); // đầu ngón tròn
  for (let i = n - 1; i > 0; i--) {
    const m = [(R[i][0] + R[i - 1][0]) / 2, (R[i][1] + R[i - 1][1]) / 2];
    ctx.quadraticCurveTo(R[i][0], R[i][1], m[0], m[1]);
  }
  const a0 = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]);
  ctx.arc(pts[0][0], pts[0][1], w0 / 2, a0 - Math.PI / 2, a0 + Math.PI / 2, true); // gốc ngón cũng tròn
  ctx.closePath();
  // dải sáng vuông góc với hướng ngón
  const mid = pts[Math.floor(n / 2)];
  const base = Math.atan2(tip[1] - pts[0][1], tip[0] - pts[0][0]) + Math.PI / 2;
  const w = (w0 + w1) / 2;
  const g = ctx.createLinearGradient(mid[0] - Math.cos(base) * w * 0.6, mid[1] - Math.sin(base) * w * 0.6, mid[0] + Math.cos(base) * w * 0.6, mid[1] + Math.sin(base) * w * 0.6);
  g.addColorStop(0, opt.lo || SKIN_LO);
  g.addColorStop(0.38, opt.hi || SKIN_HI);
  g.addColorStop(0.62, opt.mid || SKIN_MID);
  g.addColorStop(1, opt.lo || SKIN_LO);
  ctx.fillStyle = opt.fill || g;
  ctx.fill();
  ctx.strokeStyle = opt.line || LINE;
  ctx.lineWidth = Math.max(0.7, w * 0.05);
  ctx.stroke();
}

/** Móng tay ở đốt cuối: hình bầu dục hơi vuông, bóng nhẹ, xoay theo hướng ngón. */
function nail(ctx, a, b, w) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  ctx.save();
  ctx.translate(lerp(a[0], b[0], 0.62), lerp(a[1], b[1], 0.62));
  ctx.rotate(ang);
  const g = ctx.createLinearGradient(0, -w * 0.3, 0, w * 0.3);
  g.addColorStop(0, '#f6d3c8');
  g.addColorStop(0.5, '#fff1ec');
  g.addColorStop(1, '#ecbcae');
  ctx.fillStyle = g;
  ctx.strokeStyle = 'rgba(170,105,88,0.55)';
  ctx.lineWidth = Math.max(0.5, w * 0.05);
  ctx.beginPath();
  ctx.ellipse(0, 0, w * 0.4, w * 0.29, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.55)'; // ánh sáng trên móng
  ctx.beginPath();
  ctx.ellipse(-w * 0.08, -w * 0.1, w * 0.14, w * 0.05, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Nếp nhăn ở khớp ngón (2 vạch cong mảnh) + đốm sáng khớp xương. */
function knuckle(ctx, p, ang, w) {
  ctx.save();
  ctx.translate(p[0], p[1]);
  ctx.rotate(ang);
  ctx.strokeStyle = 'rgba(160,92,68,0.45)';
  ctx.lineWidth = Math.max(0.5, w * 0.045);
  for (const k of [-0.07, 0.05]) {
    ctx.beginPath();
    ctx.moveTo(-w * 0.26, k * w);
    ctx.quadraticCurveTo(0, k * w - w * 0.07, w * 0.26, k * w);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,240,230,0.45)';
  ctx.beginPath();
  ctx.ellipse(0, -w * 0.12, w * 0.18, w * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const dirOf = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2;

/**
 * Vẽ bàn tay người (nhìn từ trên xuống, mu bàn tay, tay phải). Gốc toạ độ = điểm KẸP giữa đầu ngón cái và ngón trỏ;
 * tay chỉ về phía -y, cổ tay ở +y. u = cỡ bàn tay, u0 = cỡ 1 ô. open: 0 = kẹp chặt .. 1 = nhả rộng.
 */
function drawHandShape(ctx, u, u0, mark, open, holding, drawHeld) {
  const gap = lerp(0.26, 0.6, open) * u0;
  const sleeve = SLEEVE[mark] || SLEEVE.X;
  const P = (x, y) => [x * u, y * u];

  // tay áo (ống vải có nếp) + viền cổ tay
  const band = (y0, y1, w0, w1, fill, line) => {
    ctx.fillStyle = fill;
    ctx.strokeStyle = line;
    ctx.lineWidth = Math.max(1, 0.025 * u);
    ctx.beginPath();
    ctx.moveTo(-w0 * u, y0 * u);
    ctx.lineTo(w0 * u, y0 * u);
    ctx.lineTo(w1 * u, y1 * u);
    ctx.lineTo(-w1 * u, y1 * u);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };
  // cổ tay + cẳng tay (khối da)
  finger(ctx, [P(0.0, 2.0), P(0.0, 1.6), P(0.0, 1.32)], 0.46 * u, 0.42 * u);
  band(1.82, 3.6, 0.35, 0.41, sleeve, 'rgba(0,0,0,0.35)');
  ctx.strokeStyle = 'rgba(0,0,0,0.18)'; // nếp vải
  ctx.lineWidth = Math.max(0.7, 0.02 * u);
  for (const x of [-0.18, 0.12]) { ctx.beginPath(); ctx.moveTo(x * u, 2.0 * u); ctx.quadraticCurveTo((x + 0.05) * u, 2.6 * u, (x - 0.02) * u, 3.3 * u); ctx.stroke(); }
  band(1.76, 1.92, 0.36, 0.37, CUFF[mark] || CUFF.X, 'rgba(0,0,0,0.35)');

  // ngón út + áp út: co lại dưới lòng bàn tay, chỉ thấy đốt gập
  finger(ctx, [P(-0.36, 0.82), P(-0.44, 0.66), P(-0.42, 0.56)], 0.15 * u, 0.13 * u);
  finger(ctx, [P(-0.22, 0.72), P(-0.3, 0.52), P(-0.28, 0.42)], 0.17 * u, 0.15 * u);
  // ngón giữa: hơi co, nằm sát sau ngón trỏ
  const mid = [P(-0.07, 0.66), P(-0.14, 0.38), P(-0.13, 0.24)];
  finger(ctx, mid, 0.19 * u, 0.16 * u);
  knuckle(ctx, mid[1], dirOf(mid[0], mid[1]), 0.18 * u);

  // quân cờ đang kẹp (vẽ trước 2 ngón kẹp để ngón đè lên mép quân như cầm thật)
  if (holding && drawHeld) drawHeld(ctx, 0, -0.04 * u0, u0 * 0.86);

  // bóng mờ của 2 ngón kẹp đổ lên quân / bàn
  ctx.save();
  ctx.fillStyle = 'rgba(60,30,15,0.18)';
  ctx.beginPath();
  ctx.ellipse(-gap + 0.04 * u, 0.06 * u, 0.08 * u, 0.05 * u, 0, 0, Math.PI * 2);
  ctx.ellipse(gap + 0.04 * u, 0.12 * u, 0.09 * u, 0.05 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // ngón trỏ: 3 đốt, cong xuống, đầu ngón chạm mép trái quân
  const idx = [P(0.04, 0.6), [-gap * 0.4 - 0.05 * u, 0.34 * u], [-gap - 0.03 * u, 0.13 * u], [-gap, 0.0]];
  finger(ctx, idx, 0.2 * u, 0.15 * u);
  knuckle(ctx, idx[1], dirOf(idx[0], idx[1]), 0.19 * u);
  knuckle(ctx, idx[2], dirOf(idx[1], idx[2]), 0.16 * u);
  nail(ctx, idx[2], idx[3], 0.15 * u);
  // ngón cái: mọc từ cạnh cổ tay, 2 đốt, đầu ngón chạm mép phải quân
  const th = [P(0.18, 1.0), [gap + 0.1 * u, 0.52 * u], [gap + 0.03 * u, 0.24 * u], [gap, 0.08 * u]];
  finger(ctx, th, 0.28 * u, 0.19 * u);
  knuckle(ctx, th[2], dirOf(th[1], th[2]), 0.18 * u);
  nail(ctx, th[2], th[3], 0.17 * u);
  // mu bàn tay vẽ SAU CÙNG: che gốc các ngón như tay thật
  ctx.save();
  const pg = ctx.createRadialGradient(-0.05 * u, 0.9 * u, 0.05 * u, -0.05 * u, 0.9 * u, 0.62 * u);
  pg.addColorStop(0, SKIN_HI);
  pg.addColorStop(0.6, SKIN_MID);
  pg.addColorStop(1, SKIN_LO);
  ctx.fillStyle = pg;
  ctx.strokeStyle = LINE;
  ctx.lineWidth = Math.max(0.8, 0.02 * u);
  ctx.beginPath();
  ctx.moveTo(-0.25 * u, 1.42 * u);
  ctx.bezierCurveTo(-0.42 * u, 1.16 * u, -0.5 * u, 0.92 * u, -0.43 * u, 0.76 * u);
  ctx.bezierCurveTo(-0.34 * u, 0.6 * u, -0.12 * u, 0.55 * u, 0.06 * u, 0.57 * u);
  ctx.bezierCurveTo(0.22 * u, 0.6 * u, 0.32 * u, 0.8 * u, 0.3 * u, 0.98 * u);
  ctx.bezierCurveTo(0.29 * u, 1.18 * u, 0.28 * u, 1.32 * u, 0.25 * u, 1.42 * u);
  ctx.fill();
  ctx.stroke(); // không khép đường viền: chỗ nối cổ tay liền mạch, không có vạch ngang
  // gân xương bàn tay (rất mờ) + đốm khớp gốc ngón
  ctx.strokeStyle = 'rgba(190,120,95,0.28)';
  ctx.lineWidth = Math.max(0.6, 0.022 * u);
  for (const [x1, x2] of [[-0.12, -0.32], [-0.04, -0.17], [0.03, -0.04]]) {
    ctx.beginPath();
    ctx.moveTo(x1 * u * 0.7, 1.28 * u);
    ctx.quadraticCurveTo(x1 * u, 0.98 * u, x2 * u, 0.7 * u);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,236,224,0.5)';
  for (const [x, y] of [[-0.36, 0.78], [-0.22, 0.67], [-0.06, 0.62]]) {
    ctx.beginPath();
    ctx.ellipse(x * u, y * u, 0.06 * u, 0.035 * u, -0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

}

/**
 * Vẽ lên bàn cờ. hand = { m, from:{x,y}, to:{x,y}, p (loại quân), c (màu), phase, t }.
 * cellCenter(L,x,y) -> { cx, cy }. drawPiece(ctx, loại, màu, cx, cy, cỡ) vẽ quân đang kẹp.
 */
export function drawHand(ctx, L, hand, px, cellCenter, drawPiece) {
  if (!hand) return;
  const pose = handPose(hand.phase, hand.t);
  if (pose.alpha <= 0.01) return;
  const F = cellCenter(L, hand.from.x, hand.from.y);
  const T = cellCenter(L, hand.to.x, hand.to.y);
  // điểm vào: quân trắng từ cạnh dưới, quân đen từ cạnh trên (2 người ngồi 2 phía)
  const E = hand.m === 'X' ? { cx: F.cx * 0.6 + px * 0.2, cy: 1.12 * px } : { cx: F.cx * 0.6 + px * 0.2, cy: -0.12 * px };
  let x, y;
  if (pose.pos <= 1) { x = lerp(E.cx, F.cx, pose.pos); y = lerp(E.cy, F.cy, pose.pos); }
  else { x = lerp(F.cx, T.cx, pose.pos - 1); y = lerp(F.cy, T.cy, pose.pos - 1); }
  if (pose.back) { x = lerp(T.cx, E.cx, pose.back); y = lerp(T.cy, E.cy, pose.back); }
  const ang = hand.m === 'X' ? 0 : Math.PI; // trắng: tay từ dưới thò lên; đen: từ trên thò xuống
  const u0 = L.cell;
  const u = u0 * HAND_K;
  const sc = 1 + pose.h * 0.18; // tay giơ cao thì to hơn (gần ống kính)
  const held = (g, cx, cy, s) => {
    g.save();
    g.rotate(-ang); // quân cờ luôn đứng thẳng dù tay quay ngược
    drawPiece(g, hand.p, hand.c, cx, cy, s);
    g.restore();
  };
  ctx.save();
  ctx.globalAlpha = pose.alpha;
  ctx.fillStyle = `rgba(0,0,0,${0.17 - pose.h * 0.08})`;
  ctx.beginPath();
  ctx.ellipse(x + pose.h * u * 0.35, y + pose.h * u * 0.45 + (hand.m === 'X' ? u * 0.9 : -u * 0.9), u * 0.4 * sc, u * 0.62 * sc, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(x, y - pose.h * u * 0.4);
  ctx.rotate(ang);
  ctx.scale(sc, sc);
  drawHandShape(ctx, u, u0, hand.m, pose.open, pose.holding, held);
  ctx.restore();
}
